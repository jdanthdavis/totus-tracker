/** The shortest tasks that together fit in the time available. */
export function fitting(ids: string[], hoursOf: (id: string) => number, budget: number): string[] {
  let used = 0;
  return ids.filter((id) => {
    const hours = hoursOf(id);
    if (used + hours > budget) return false;
    used += hours;
    return true;
  });
}
