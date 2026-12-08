import { groupById } from "../shared/data";
import {
  MAX_PROOF_BYTES,
  MAX_PROOFS_PER_PLAYER,
  PROOF_TYPES,
  sniffImage,
  type Proof,
} from "../shared/proofs";
import { HttpError, json } from "./http";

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
 * The body is the image itself. Like JSON, an image type cannot be sent by
 * another website without permission we never grant.
 */
export async function addProof(
  request: Request,
  db: D1Database,
  bucket: R2Bucket,
  playerId: number,
): Promise<Response> {
  const type = request.headers.get("content-type") ?? "";
  if (!(PROOF_TYPES as readonly string[]).includes(type)) {
    throw new HttpError(415, "Send a PNG, JPEG or WebP image");
  }
  const query = new URL(request.url).searchParams;
  const group = groupById.get(query.get("group") ?? "");
  if (!group) throw new HttpError(404, "Unknown group");
  const taskIds = [...new Set((query.get("tasks") ?? "").split(",").filter(Boolean))];
  if (!taskIds.length || !taskIds.every((id) => group.children.some((t) => t.id === id))) {
    throw new HttpError(400, "Pick tasks from this group");
  }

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
         (profile_id, group_id, task_ids, object_key, content_type, size, created_at)
       SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7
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
    )
    .first<{ id: number }>();
  if (!row) {
    await bucket.delete(key);
    throw new HttpError(409, `You have reached ${MAX_PROOFS_PER_PLAYER} screenshots`);
  }
  const proof: Proof = { id: row.id, groupId: group.id, taskIds, createdAt };
  return json(proof, 201);
}

export async function removeProof(
  db: D1Database,
  playerId: number,
  proofId: number,
): Promise<Response> {
  const { meta } = await db
    .prepare(
      `UPDATE proofs SET removed_at = ?3
       WHERE id = ?1 AND profile_id = ?2 AND removed_at IS NULL`,
    )
    .bind(proofId, playerId, Date.now())
    .run();
  if (!meta.changes) throw new HttpError(404, "No such screenshot");
  return json({ removed: proofId });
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
