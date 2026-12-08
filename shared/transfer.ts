/** The JSON export format, used by both the browser and the Worker. */
import { tasks } from "./data";
import { valueOf } from "./rules";
import type { Value, Values } from "./types";

export const FORMAT = "totus-progress";

export interface Backup {
  format: typeof FORMAT;
  version: 1;
  exportedAt: string;
  values: Record<string, Value>;
}

/** A full snapshot, including unchecked items. */
export function makeBackup(values: Values): Backup {
  return {
    format: FORMAT,
    version: 1,
    exportedAt: new Date().toISOString(),
    values: Object.fromEntries(tasks.map((t) => [t.id, valueOf(t, values)])),
  };
}
