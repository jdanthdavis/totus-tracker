import type { CategoryStats } from "./rules";
import type { ScoringMode } from "./types";

export const SCORING_MODES: Record<ScoringMode, string> = {
  tasks: "By task count",
  hours: "By hours",
  groups: "By finished groups",
};

export function isScoringMode(value: unknown): value is ScoringMode {
  return typeof value === "string" && Object.hasOwn(SCORING_MODES, value);
}

/** Fraction of a category that counts as done, from 0 to 1. */
export function fraction(stats: CategoryStats, mode: ScoringMode): number {
  if (mode === "groups") return stats.finishedGroups / stats.totalGroups;
  // A category with no hours (collection log) falls back to task count.
  if (mode === "hours" && stats.totalHours > 0) return stats.completedHours / stats.totalHours;
  return stats.completedTasks / stats.totalTasks;
}

/** The one place points are calculated. `weight` is the category's N out of 100. */
export function categoryPoints(weight: number, stats: CategoryStats, mode: ScoringMode): number {
  return weight * fraction(stats, mode);
}

/** Rounds down, so an unfinished tracker never displays as 100. */
export function formatPoints(points: number): string {
  return (Math.floor(points * 100 + 1e-7) / 100).toString();
}
