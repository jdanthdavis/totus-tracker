import { groupOfTask, groups, tasks } from "../shared/data";
import type { Group, Task, Value } from "../shared/types";

export const groupAt = (row: number): Group => groups.find((g) => g.row === row)!;
export const taskAt = (row: number): Task => tasks.find((t) => t.row === row)!;

export const done = (task: Task): Value =>
  task.type === "checkbox" ? true : task.type === "number" ? task.target : task.completeValue;

export const allDone = (list: Task[]): Record<string, Value> =>
  Object.fromEntries(list.map((t) => [t.id, done(t)]));

export const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

export function fakeBucket() {
  const stored = new Map<string, Uint8Array>();
  const bucket = {
    put: async (key: string, value: Uint8Array) => void stored.set(key, value),
    get: async (key: string) => (stored.has(key) ? { body: stored.get(key) } : null),
    delete: async (key: string) => void stored.delete(key),
  };
  return { stored, bucket: bucket as unknown as R2Bucket };
}

/** The upload request that proves one task has this value. */
export function proofRequest(player: number, task: Task, value: Value = done(task), updatedAt?: number) {
  const claim = task.type === "checkbox" ? task.id : `${task.id}:${value}`;
  const query = new URLSearchParams({ group: groupOfTask.get(task.id)!.id, tasks: claim });
  if (updatedAt !== undefined) query.set("updatedAt", String(updatedAt));
  return {
    path: `/api/players/${player}/proofs?${query}`,
    init: { method: "POST", headers: { "content-type": "image/png" }, body: PNG as BodyInit },
  };
}
