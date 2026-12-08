import { categories } from "../../shared/data";
import { categoryPoints } from "../../shared/scoring";
import type { ScoringMode } from "../../shared/types";
import type { Store } from "./store";

export function totals(store: Store, mode: ScoringMode) {
  const total = { points: 0, done: 0, finished: 0, hours: 0, total: 0 };
  for (const category of categories) {
    const stats = store.getCategoryStats(category);
    total.points += categoryPoints(category.points, stats, mode);
    total.done += stats.completedTasks;
    total.finished += stats.finishedGroups;
    total.hours += stats.completedHours;
    total.total += stats.totalHours;
  }
  return total;
}
