import { isComplete } from "../../shared/rules";
import type { Group, Task, Value } from "../../shared/types";
import type { GroupStats } from "../../shared/rules";

export interface Filters {
  query: string;
  status: "all" | "incomplete" | "complete";
  hideFinished: boolean;
  sortByRemaining: boolean;
}

export const defaultFilters: Filters = {
  query: "",
  status: "all",
  hideFinished: false,
  sortByRemaining: false,
};

/** Tasks of a group that pass the search and status filter. */
export function visibleTasks(group: Group, filters: Filters, getValue: (t: Task) => Value): Task[] {
  const query = filters.query.trim().toLowerCase();
  const titleMatches = !query || group.title.toLowerCase().includes(query);
  return group.children.filter((task) => {
    if (!titleMatches && !task.text.toLowerCase().includes(query)) return false;
    if (filters.status === "all") return true;
    return isComplete(task, getValue(task)) === (filters.status === "complete");
  });
}

export function visibleGroups(
  list: Group[],
  filters: Filters,
  getValue: (t: Task) => Value,
  getStats: (g: Group) => GroupStats,
): Group[] {
  const shown = list.filter(
    (group) =>
      !(filters.hideFinished && getStats(group).finished) &&
      visibleTasks(group, filters, getValue).length > 0,
  );
  if (!filters.sortByRemaining) return shown;
  const remaining = (g: Group) => getStats(g).totalHours - getStats(g).completedHours;
  return shown.sort((a, b) => remaining(b) - remaining(a) || a.row - b.row);
}
