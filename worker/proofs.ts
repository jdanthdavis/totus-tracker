import { groupById } from "../shared/data";
import {
  MAX_PROOF_BYTES,
  MAX_PROOFS_PER_PLAYER,
  PROOF_TYPES,
  sniffImage,
  type Proof,
  type ProofType,
} from "../shared/proofs";
import { isValidValue, rank, valueOf } from "../shared/rules";
import type { Group, Value } from "../shared/types";
import { HttpError, json } from "./http";
import { recordMilestones, type DiscordEnv } from "./milestones";
import { editTime, loadValues, saveValues } from "./progress";

export async function listProofs(db: D1Database, playerId: number): Promise<Response> {
  const { results } = await db
    .prepare(
      `SELECT id, group_id, task_ids, created_at FROM proofs
       WHERE profile_id = ?1 AND removed_at IS NULL ORDER BY id`,
    )
    .bind(playerId)
    .all<{ id: number; group_id: string; task_ids: string; created_at: number }>();
  const proofs: Proof[] = results.map((r) => ({
    id: r.id,
    groupId: r.group_id,
    taskIds: JSON.parse(r.task_ids) as string[],
    createdAt: r.created_at,
  }));
  return json({ proofs });
}

/**
 * What a screenshot is said to show: "id" for a checkbox, "id:value" for an XP
 * level or a count, separated by commas.
 */
function parseClaims(group: Group, input: string): Record<string, Value> {
  const claims: Record<string, Value> = {};
  for (const entry of input.split(",").filter(Boolean)) {
    const [id, text] = entry.split(":");
    const task = group.children.find((t) => t.id === id);
    if (!task) throw new HttpError(400, "Pick tasks from this group");
    let value: Value | undefined = text;
    if (task.type === "checkbox") value = text === undefined ? true : undefined;
    else if (task.type === "number") value = Number(text);
    if (!isValidValue(task, value) || rank(task, value) <= 0) {
      throw new HttpError(400, "Say what level or count the screenshot shows");
    }
    claims[id] = value;
  }
  if (!Object.keys(claims).length) throw new HttpError(400, "Pick tasks from this group");
  return claims;
}

/**
 * Stores a screenshot and completes what it shows. This is the only way
 * progress goes up.
 *
 * The body is the image itself. Like JSON, an image type cannot be sent by
 * another website without permission we never grant.
 */
export async function addProof(
  request: Request,
  env: DiscordEnv & { TOTUS_PROOFS: R2Bucket },
  ctx: ExecutionContext,
  player: { id: number; name: string; announce: boolean },
): Promise<Response> {
  const { TOTUS_DB: db, TOTUS_PROOFS: bucket } = env;
  const playerId = player.id;
  const type = request.headers.get("content-type") ?? "";
  if (!(PROOF_TYPES as readonly string[]).includes(type)) {
    throw new HttpError(415, "Send a PNG, JPEG or WebP image");
  }
  const query = new URL(request.url).searchParams;
  const group = groupById.get(query.get("group") ?? "");
  if (!group) throw new HttpError(404, "Unknown group");
  const claims = parseClaims(group, query.get("tasks") ?? "");
  const taskIds = Object.keys(claims);

  const tooBig = () => new HttpError(413, "That image is too large");
  // Checked before reading, so a huge upload is not buffered first.
  if (Number(request.headers.get("content-length")) > MAX_PROOF_BYTES) throw tooBig();
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.byteLength > MAX_PROOF_BYTES) throw tooBig();
  if (sniffImage(bytes) !== type) throw new HttpError(400, "That file is not the image it claims");

  const key = `${playerId}/${crypto.randomUUID()}`;
  const createdAt = Date.now();
  await bucket.put(key, bytes, { httpMetadata: { contentType: type } });
  // One statement, so uploads at the same moment cannot get past the limit.
  const row = await db
    .prepare(
      `INSERT INTO proofs
         (profile_id, group_id, task_ids, object_key, content_type, size, created_at, proven)
       SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?9
       WHERE (SELECT count(*) FROM proofs WHERE profile_id = ?1) < ?8
       RETURNING id`,
    )
    .bind(
      playerId,
      group.id,
      JSON.stringify(taskIds),
      key,
      type,
      bytes.byteLength,
      createdAt,
      MAX_PROOFS_PER_PLAYER,
      JSON.stringify(claims),
    )
    .first<{ id: number }>();
  if (!row) {
    await bucket.delete(key);
    throw new HttpError(409, `You have reached ${MAX_PROOFS_PER_PLAYER} screenshots`);
  }
  // A screenshot of an earlier level never lowers a later one.
  const values = await loadValues(db, playerId);
  const changed: Record<string, Value> = {};
  for (const task of group.children) {
    const claimed = claims[task.id];
    if (claimed !== undefined && rank(task, claimed) > rank(task, valueOf(task, values))) {
      changed[task.id] = claimed;
    }
  }
  await saveValues(db, playerId, changed, editTime(Number(query.get("updatedAt"))));
  const screenshot = { bytes, type: type as ProofType };
  await recordMilestones(env, ctx, player, group, { ...values, ...changed }, screenshot);

  const proof: Proof = { id: row.id, groupId: group.id, taskIds, createdAt };
  return json({ ...proof, values: changed }, 201);
}

/** Hides a screenshot and takes back whatever no other screenshot shows. */
export async function removeProof(
  db: D1Database,
  playerId: number,
  proofId: number,
): Promise<Response> {
  const removed = await db
    .prepare(
      `UPDATE proofs SET removed_at = ?3
       WHERE id = ?1 AND profile_id = ?2 AND removed_at IS NULL
       RETURNING group_id, task_ids`,
    )
    .bind(proofId, playerId, Date.now())
    .first<{ group_id: string; task_ids: string }>();
  if (!removed) throw new HttpError(404, "No such screenshot");

  const group = groupById.get(removed.group_id);
  const covered = new Set(JSON.parse(removed.task_ids) as string[]);
  const { results } = await db
    .prepare(
      `SELECT proven FROM proofs
       WHERE profile_id = ?1 AND group_id = ?2 AND removed_at IS NULL`,
    )
    .bind(playerId, removed.group_id)
    .all<{ proven: string | null }>();
  const others = results.map((r) => JSON.parse(r.proven ?? "{}") as Record<string, Value>);

  const values = await loadValues(db, playerId);
  const changed: Record<string, Value> = {};
  for (const task of group?.children ?? []) {
    if (!covered.has(task.id)) continue;
    // The best the remaining screenshots show, starting from nothing.
    let backed: Value =
      task.type === "checkbox" ? false : task.type === "number" ? 0 : task.options[0];
    for (const proven of others) {
      const value = proven[task.id];
      if (isValidValue(task, value) && rank(task, value) > rank(task, backed)) backed = value;
    }
    if (rank(task, valueOf(task, values)) > rank(task, backed)) changed[task.id] = backed;
  }
  await saveValues(db, playerId, changed, Date.now());
  return json({ removed: proofId, values: changed });
}

export async function proofImage(
  db: D1Database,
  bucket: R2Bucket,
  proofId: number,
): Promise<Response> {
  const row = await db
    .prepare(
      `SELECT p.object_key, p.content_type FROM proofs p
       JOIN profiles ON profiles.id = p.profile_id AND profiles.removed = 0
       WHERE p.id = ?1 AND p.removed_at IS NULL`,
    )
    .bind(proofId)
    .first<{ object_key: string; content_type: string }>();
  const object = row && (await bucket.get(row.object_key));
  if (!row || !object) throw new HttpError(404, "No such screenshot");
  return new Response(object.body, {
    headers: {
      "content-type": row.content_type,
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'",
      "cache-control": "private, max-age=86400",
    },
  });
}
