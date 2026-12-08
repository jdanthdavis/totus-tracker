import { groups, tasks } from "../shared/data";
import type { Group, Task, Value } from "../shared/types";

export const groupAt = (row: number): Group => groups.find((g) => g.row === row)!;
export const taskAt = (row: number): Task => tasks.find((t) => t.row === row)!;

export const done = (task: Task): Value =>
  task.type === "checkbox" ? true : task.type === "number" ? task.target : task.completeValue;

export const allDone = (list: Task[]): Record<string, Value> =>
  Object.fromEntries(list.map((t) => [t.id, done(t)]));
