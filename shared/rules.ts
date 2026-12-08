import type { Category, DropdownTask, Group, Task, Value, Values } from "./types";

/** Largest number accepted for numeric inputs. */
export const MAX_NUMBER = 1_000_000;

export function defaultValue(task: Task): Value {
  if (task.type === "checkbox") return false;
  if (task.type === "number") return 0;
  return task.options[0];
}

export function isValidValue(task: Task, value: unknown): value is Value {
  if (task.type === "checkbox") return typeof value === "boolean";
  if (task.type === "number") {
    return Number.isInteger(value) && (value as number) >= 0 && (value as number) <= MAX_NUMBER;
  }
  return typeof value === "string" && task.options.includes(value);
}

export function valueOf(task: Task, values: Values): Value {
  const value = values[task.id];
  return isValidValue(task, value) ? value : defaultValue(task);
}

/** How far along a value is, so that raising and lowering can be told apart. */
export function rank(task: Task, value: Value): number {
  if (task.type === "checkbox") return value === true ? 1 : 0;
  if (task.type === "number") return value as number;
  return task.options.indexOf(value as string);
}

export function isComplete(task: Task, value: Value): boolean {
  if (task.type === "checkbox") return value === true;
  if (task.type === "number") return value === task.target;
  return value === task.completeValue;
}

/** ROUNDDOWN(MAX(0, k/divisor * (xp - offset))); an unparseable option means 0. */
export function xpHours(task: DropdownTask, value: Value): number {
  if (!task.xp) return 0;
  const match = /^(\d+)M$/.exec(String(value));
  if (!match) return 0;
  const { k, divisor, offset } = task.xp;
  const hours = Math.max(0, (k / divisor) * (Number(match[1]) * 1_000_000 - offset));
  // At 200M the exact result is k, but floating point can land just below it
  // (189.99999999999997). Non-integer results are never this close to an integer.
  return Math.floor(hours + 1e-9);
}

/** The value of the row's column F cell. Only XP rows depend on the input. */
function cellHours(task: Task, values: Values): number {
  return task.type === "dropdown" ? xpHours(task, valueOf(task, values)) : task.hours;
}

/** Hours this single row has earned. */
export function earnedHours(task: Task, value: Value): number {
  if (task.type === "dropdown") return xpHours(task, value);
  return isComplete(task, value) ? task.hours : 0;
}

export interface Stats {
  completedTasks: number;
  totalTasks: number;
  completedHours: number;
  totalHours: number;
}

export interface GroupStats extends Stats {
  finished: boolean;
}

export interface CategoryStats extends Stats {
  finishedGroups: number;
  totalGroups: number;
}

export function groupStats(group: Group, values: Values): GroupStats {
  const byId = new Map(group.children.map((t) => [t.id, t]));
  const completedTasks = group.children.filter((t) => isComplete(t, valueOf(t, values))).length;
  const finished = completedTasks === group.children.length;
  const rule = group.hoursRule;

  let completedHours: number;
  let totalHours: number;
  if (rule.type === "constant") {
    completedHours = totalHours = rule.hours;
  } else if (rule.type === "fixed") {
    totalHours = rule.hours;
    completedHours = finished ? rule.hours : 0;
  } else {
    const sum = (ids: string[]) =>
      ids.reduce((total, id) => total + cellHours(byId.get(id)!, values), 0);
    totalHours = rule.finished.reduce((total, id) => total + byId.get(id)!.hours, 0);
    completedHours = finished
      ? sum(rule.finished)
      : sum(rule.partial.filter((id) => valueOf(byId.get(id)!, values) === true)) +
        sum(rule.always);
  }

  return {
    finished,
    completedTasks,
    totalTasks: group.children.length,
    completedHours,
    totalHours,
  };
}

export function sumStats(parts: GroupStats[]): CategoryStats {
  const total: CategoryStats = {
    finishedGroups: 0,
    totalGroups: parts.length,
    completedTasks: 0,
    totalTasks: 0,
    completedHours: 0,
    totalHours: 0,
  };
  for (const part of parts) {
    if (part.finished) total.finishedGroups += 1;
    total.completedTasks += part.completedTasks;
    total.totalTasks += part.totalTasks;
    total.completedHours += part.completedHours;
    total.totalHours += part.totalHours;
  }
  return total;
}

export function categoryStats(category: Category, values: Values): CategoryStats {
  return sumStats(category.groups.map((g) => groupStats(g, values)));
}

export function isCategoryComplete(stats: CategoryStats): boolean {
  return stats.finishedGroups === stats.totalGroups;
}
