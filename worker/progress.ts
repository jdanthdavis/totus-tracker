import type { Value } from "../shared/types";

export async function loadValues(
  db: D1Database,
  playerId: number,
): Promise<Record<string, Value>> {
  const { results } = await db
    .prepare("SELECT task_id, value FROM progress WHERE profile_id = ?1")
    .bind(playerId)
    .all<{ task_id: string; value: string }>();
  return Object.fromEntries(results.map((r) => [r.task_id, JSON.parse(r.value) as Value]));
}

/**
 * Writes values decided by the server from proof, so they apply whatever is
 * stored. The time only moves forward, so a late offline edit cannot undo them.
 */
export async function saveValues(
  db: D1Database,
  playerId: number,
  values: Record<string, Value>,
  updatedAt: number,
): Promise<void> {
  const rows = Object.entries(values).map(([id, value]) => [id, JSON.stringify(value)]);
  if (!rows.length) return;
  await db
    .prepare(
      `INSERT INTO progress (profile_id, task_id, value, updated_at)
       SELECT ?1, json_extract(j.value, '$[0]'), json_extract(j.value, '$[1]'), ?3
       FROM json_each(?2) AS j WHERE true
       ON CONFLICT (profile_id, task_id) DO UPDATE
       SET value = excluded.value, updated_at = max(excluded.updated_at, progress.updated_at)`,
    )
    .bind(playerId, JSON.stringify(rows), updatedAt)
    .run();
}

/** Client edit time, used so a late offline sync cannot undo a newer edit. */
export function editTime(input: unknown): number {
  const now = Date.now();
  return Number.isInteger(input) && (input as number) > 0 ? Math.min(input as number, now) : now;
}
