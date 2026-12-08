import { taskById } from "../shared/data";
import { MAX_PLAYERS, NAME_PATTERN } from "../shared/players";
import { isValidValue, rank, valueOf } from "../shared/rules";
import { makeBackup } from "../shared/transfer";
import type { Value } from "../shared/types";
import { HttpError, json } from "./http";
import { editTime, loadValues } from "./progress";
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

/**
 * Only takes progress away. Completing or raising a value happens by uploading
 * proof; such a request is answered with what is stored, which puts an
 * out-of-date browser right.
 */
async function putTask(
  request: Request,
  db: D1Database,
  playerId: number,
  taskId: string,
): Promise<Response> {
  const task = taskById.get(taskId);
  if (!task) throw new HttpError(404, "Unknown task");
  const body = await readJson(request);
  if (!isValidValue(task, body.value)) throw new HttpError(400, "Invalid value for this task");

  const current = valueOf(task, await loadValues(db, playerId));
  if (rank(task, body.value) > rank(task, current)) {
    return json({ taskId, value: current, applied: false });
  }
  const write = await db
    .prepare(
      `INSERT INTO progress (profile_id, task_id, value, updated_at) VALUES (?1, ?2, ?3, ?4)
       ON CONFLICT (profile_id, task_id) DO UPDATE
       SET value = excluded.value, updated_at = excluded.updated_at
       WHERE excluded.updated_at >= progress.updated_at`,
    )
    .bind(playerId, taskId, JSON.stringify(body.value), editTime(body.updatedAt))
    .run();

  const stored: Value = valueOf(task, await loadValues(db, playerId));
  return json({ taskId, value: stored, applied: write.meta.changes > 0 });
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
    if (single && method === "PUT") return putTask(request, env.TOTUS_DB, player.id, single[1]);
    if (rest === "/export" && method === "GET") {
      return json(makeBackup(await loadValues(env.TOTUS_DB, player.id)));
    }
    if (rest === "/proofs" && method === "GET") return listProofs(env.TOTUS_DB, player.id);
    if (rest === "/proofs" && method === "POST") {
      return addProof(request, env, ctx, player);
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
