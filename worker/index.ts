import { categories, categoryOfGroup, groupOfTask, groups, taskById } from "../shared/data";
import { MAX_PLAYERS, NAME_PATTERN } from "../shared/players";
import { categoryStats, groupStats, isCategoryComplete, isValidValue } from "../shared/rules";
import { categoryPoints, formatPoints, isScoringMode } from "../shared/scoring";
import { makeBackup, parseBackup } from "../shared/transfer";
import type { Value, Values } from "../shared/types";
import { announce, type Announcement } from "./discord";
import { HttpError, json } from "./http";
import { addProof, listProofs, proofImage, removeProof } from "./proofs";

export interface Env {
  TOTUS_DB: D1Database;
  TOTUS_PROOFS: R2Bucket;
  ASSETS: Fetcher;
  DISCORD_WEBHOOK_URL?: string;
  DISCORD_ENABLED?: string;
  DISCORD_SCORING_MODE?: string;
}

const MAX_BODY_BYTES = 256 * 1024;

export interface Player {
  id: number;
  name: string;
  announce: boolean;
}

type EventKind = "group_finished" | "category_complete";

/**
 * There are no passwords: whoever can reach the site can pick any player. The
 * app only offers editing for the name picked in that browser.
 */
async function findPlayer(db: D1Database, id: number): Promise<Player> {
  const row = await db
    .prepare("SELECT id, name, announce FROM profiles WHERE id = ?1 AND removed = 0")
    .bind(id)
    .first<{ id: number; name: string; announce: number }>();
  // 410 rather than 404, so the app can tell a removed player from a bad request.
  if (!row) throw new HttpError(410, "No such player");
  return { id: row.id, name: row.name, announce: row.announce === 1 };
}

async function readJson(request: Request): Promise<Record<string, unknown>> {
  // Other websites cannot send this type without permission we never grant, so
  // they cannot make a visitor's browser change anything here.
  if (!request.headers.get("content-type")?.startsWith("application/json")) {
    throw new HttpError(415, "Expected application/json");
  }
  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) throw new HttpError(413, "Body too large");
  try {
    const body: unknown = JSON.parse(text);
    if (body && typeof body === "object" && !Array.isArray(body)) {
      return body as Record<string, unknown>;
    }
  } catch {
    // handled below
  }
  throw new HttpError(400, "Expected a JSON object");
}

/** Client edit time, used so a late offline sync cannot undo a newer edit. */
function editTime(input: unknown): number {
  const now = Date.now();
  return Number.isInteger(input) && (input as number) > 0 ? Math.min(input as number, now) : now;
}

async function loadValues(db: D1Database, playerId: number): Promise<Record<string, Value>> {
  const { results } = await db
    .prepare("SELECT task_id, value FROM progress WHERE profile_id = ?1")
    .bind(playerId)
    .all<{ task_id: string; value: string }>();
  return Object.fromEntries(results.map((r) => [r.task_id, JSON.parse(r.value) as Value]));
}

const UPSERT_TAIL = `ON CONFLICT (profile_id, task_id) DO UPDATE
  SET value = excluded.value, updated_at = excluded.updated_at
  WHERE excluded.updated_at >= progress.updated_at`;

/** Records a transition and returns its id, or null if it was recorded before. */
async function claim(
  db: D1Database,
  playerId: number,
  kind: EventKind,
  refId: string,
): Promise<number | null> {
  const row = await db
    .prepare(
      `INSERT OR IGNORE INTO events (profile_id, kind, ref_id, created_at)
       VALUES (?1, ?2, ?3, ?4) RETURNING id`,
    )
    .bind(playerId, kind, refId, Date.now())
    .first<{ id: number }>();
  return row?.id ?? null;
}

function totalPoints(values: Values, env: Env): string {
  const mode = isScoringMode(env.DISCORD_SCORING_MODE) ? env.DISCORD_SCORING_MODE : "tasks";
  const total = categories.reduce(
    (sum, c) => sum + categoryPoints(c.points, categoryStats(c, values), mode),
    0,
  );
  return formatPoints(total);
}

async function putTask(
  request: Request,
  env: Env,
  ctx: ExecutionContext,
  player: Player,
  taskId: string,
): Promise<Response> {
  const task = taskById.get(taskId);
  if (!task) throw new HttpError(404, "Unknown task");
  const body = await readJson(request);
  if (!isValidValue(task, body.value)) throw new HttpError(400, "Invalid value for this task");

  const db = env.TOTUS_DB;
  const updatedAt = editTime(body.updatedAt);
  const write = await db
    .prepare(
      `INSERT INTO progress (profile_id, task_id, value, updated_at) VALUES (?1, ?2, ?3, ?4)
       ${UPSERT_TAIL}`,
    )
    .bind(player.id, taskId, JSON.stringify(body.value), updatedAt)
    .run();

  const values = await loadValues(db, player.id);
  const group = groupOfTask.get(taskId)!;
  const category = categoryOfGroup.get(group.id)!;
  const found: Announcement[] = [];

  if (groupStats(group, values).finished) {
    const eventId = await claim(db, player.id, "group_finished", group.id);
    if (eventId !== null) {
      found.push({
        eventId,
        content: `**${player.name}** finished a group: ${group.title}\nCategory: ${category.name}\nPoints: ${totalPoints(values, env)}/100`,
      });
    }
  }
  if (isCategoryComplete(categoryStats(category, values))) {
    const eventId = await claim(db, player.id, "category_complete", category.id);
    if (eventId !== null) {
      found.push({
        eventId,
        content: `**${player.name}** completed a category: ${category.name}\nPoints: ${totalPoints(values, env)}/100`,
      });
    }
  }

  const posting = env.DISCORD_ENABLED === "true" && player.announce;
  if (found.length && posting && env.DISCORD_WEBHOOK_URL) {
    ctx.waitUntil(announce(db, env.DISCORD_WEBHOOK_URL, found));
  }

  return json({ taskId, value: values[taskId], applied: write.meta.changes > 0 });
}

/**
 * Upserts each value in the file; never deletes. Bulk loads are recorded as
 * events but not posted, so restoring a backup cannot flood the channel.
 */
async function importBackup(request: Request, env: Env, player: Player): Promise<Response> {
  const body = await readJson(request);
  let parsed: ReturnType<typeof parseBackup>;
  try {
    parsed = parseBackup(body);
  } catch (error) {
    throw new HttpError(400, (error as Error).message);
  }

  const db = env.TOTUS_DB;
  const rows = Object.entries(parsed.values).map(([id, value]) => [id, JSON.stringify(value)]);
  await db
    .prepare(
      `INSERT INTO progress (profile_id, task_id, value, updated_at)
       SELECT ?1, json_extract(j.value, '$[0]'), json_extract(j.value, '$[1]'), ?3
       FROM json_each(?2) AS j WHERE true
       ${UPSERT_TAIL}`,
    )
    .bind(player.id, JSON.stringify(rows), editTime(body.updatedAt))
    .run();

  const values = await loadValues(db, player.id);
  const transitions: [EventKind, string][] = [
    ...groups
      .filter((g) => groupStats(g, values).finished)
      .map((g): [EventKind, string] => ["group_finished", g.id]),
    ...categories
      .filter((c) => isCategoryComplete(categoryStats(c, values)))
      .map((c): [EventKind, string] => ["category_complete", c.id]),
  ];
  await db
    .prepare(
      `INSERT OR IGNORE INTO events (profile_id, kind, ref_id, created_at)
       SELECT ?1, json_extract(j.value, '$[0]'), json_extract(j.value, '$[1]'), ?3
       FROM json_each(?2) AS j`,
    )
    .bind(player.id, JSON.stringify(transitions), Date.now())
    .run();

  return json({ imported: rows.length, skipped: parsed.skipped });
}

/** Everyone's progress. */
async function listPlayers(db: D1Database): Promise<Response> {
  const [players, progress] = await Promise.all([
    db
      .prepare("SELECT id, name FROM profiles WHERE removed = 0 ORDER BY id")
      .all<{ id: number; name: string }>(),
    db
      .prepare("SELECT profile_id, task_id, value FROM progress")
      .all<{ profile_id: number; task_id: string; value: string }>(),
  ]);
  const values = new Map(players.results.map((p) => [p.id, {} as Record<string, Value>]));
  for (const row of progress.results) {
    const theirs = values.get(row.profile_id);
    if (theirs) theirs[row.task_id] = JSON.parse(row.value) as Value;
  }
  return json({
    players: players.results.map((p) => ({ id: p.id, name: p.name, values: values.get(p.id) })),
  });
}

async function addPlayer(request: Request, db: D1Database): Promise<Response> {
  const { name } = await readJson(request);
  if (typeof name !== "string" || !NAME_PATTERN.test(name)) {
    throw new HttpError(400, "Use up to 24 letters, digits, spaces, hyphens or underscores");
  }
  // One statement, so two people adding at once cannot get past either check.
  const row = await db
    .prepare(
      `INSERT OR IGNORE INTO profiles (name, created_at)
       SELECT ?1, ?2 WHERE (SELECT count(*) FROM profiles WHERE removed = 0) < ?3
       RETURNING id`,
    )
    .bind(name, Date.now(), MAX_PLAYERS)
    .first<{ id: number }>();
  if (!row) throw new HttpError(409, "That name is taken, or the player list is full");
  return json({ id: row.id, name, announce: false }, 201);
}

async function updatePlayer(request: Request, env: Env, player: Player): Promise<Response> {
  const { announce: wanted } = await readJson(request);
  if (typeof wanted !== "boolean") throw new HttpError(400, "Expected announce to be true or false");
  await env.TOTUS_DB.prepare("UPDATE profiles SET announce = ?2 WHERE id = ?1")
    .bind(player.id, wanted ? 1 : 0)
    .run();
  return json({ ...player, announce: wanted });
}

async function route(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const { pathname } = new URL(request.url);
  if (!pathname.startsWith("/api/")) return env.ASSETS.fetch(request);
  const { method } = request;

  if (pathname === "/api/players") {
    if (method === "GET") return listPlayers(env.TOTUS_DB);
    if (method === "POST") return addPlayer(request, env.TOTUS_DB);
  }

  const image = /^\/api\/proofs\/(\d{1,9})$/.exec(pathname);
  if (image && method === "GET") {
    return proofImage(env.TOTUS_DB, env.TOTUS_PROOFS, Number(image[1]));
  }

  const match = /^\/api\/players\/(\d{1,9})(\/.*)?$/.exec(pathname);
  if (match) {
    const player = await findPlayer(env.TOTUS_DB, Number(match[1]));
    const rest = match[2] ?? "";
    if (rest === "" && method === "GET") return json(player);
    if (rest === "" && method === "PUT") return updatePlayer(request, env, player);
    if (rest === "/progress" && method === "GET") {
      return json({ values: await loadValues(env.TOTUS_DB, player.id) });
    }
    const single = /^\/progress\/([\w-]+)$/.exec(rest);
    if (single && method === "PUT") return putTask(request, env, ctx, player, single[1]);
    if (rest === "/export" && method === "GET") {
      return json(makeBackup(await loadValues(env.TOTUS_DB, player.id)));
    }
    if (rest === "/import" && method === "POST") return importBackup(request, env, player);
    if (rest === "/proofs" && method === "GET") return listProofs(env.TOTUS_DB, player.id);
    if (rest === "/proofs" && method === "POST") {
      return addProof(request, env.TOTUS_DB, env.TOTUS_PROOFS, player.id);
    }
    const proof = /^\/proofs\/(\d{1,9})$/.exec(rest);
    if (proof && method === "DELETE") {
      return removeProof(env.TOTUS_DB, player.id, Number(proof[1]));
    }
  }

  throw new HttpError(404, "Not found");
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    try {
      return await route(request, env, ctx);
    } catch (error) {
      if (error instanceof HttpError) return json({ error: error.message }, error.status);
      console.error(error);
      return json({ error: "Internal error" }, 500);
    }
  },
} satisfies ExportedHandler<Env>;
