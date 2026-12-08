/** The JSON backup format, used by both the browser and the Worker. */
import { taskById, tasks } from "./data";
import { isValidValue, valueOf } from "./rules";
import type { Value, Values } from "./types";

export const FORMAT = "totus-progress";

export interface Backup {
  format: typeof FORMAT;
  version: 1;
  exportedAt: string;
  values: Record<string, Value>;
}

/** A full snapshot, so restoring it also restores unchecked items. */
export function makeBackup(values: Values): Backup {
  return {
    format: FORMAT,
    version: 1,
    exportedAt: new Date().toISOString(),
    values: Object.fromEntries(tasks.map((t) => [t.id, valueOf(t, values)])),
  };
}

export function parseBackup(input: unknown): { values: Record<string, Value>; skipped: number } {
  const backup = input as Partial<Backup> | null;
  if (
    !backup ||
    backup.format !== FORMAT ||
    backup.version !== 1 ||
    typeof backup.values !== "object" ||
    backup.values === null ||
    Array.isArray(backup.values)
  ) {
    throw new Error("Not a Totus progress backup");
  }
  const values: Record<string, Value> = {};
  let skipped = 0;
  for (const [id, value] of Object.entries(backup.values)) {
    const task = taskById.get(id);
    if (task && isValidValue(task, value)) values[id] = value;
    else skipped += 1;
  }
  return { values, skipped };
}
