/** What a screenshot is said to show, as picked before uploading it. */
import type { Group } from "../../shared/types";

/**
 * Checkboxes selected to begin with: none, unless the upload was started from one
 * task. A ticked box reads as done, so the player does the ticking.
 */
export function initialPicks(group: Group, only?: string): Set<string> {
  return new Set(group.children.filter((t) => t.type === "checkbox" && t.id === only).map((t) => t.id));
}

/** In the form the server takes: a task id, or "id:value" for a level or count. */
export function buildClaims(
  group: Group,
  picked: ReadonlySet<string>,
  levels: Readonly<Record<string, string>>,
): string[] {
  return group.children.flatMap((t) => {
    if (t.type === "checkbox") return picked.has(t.id) ? [t.id] : [];
    const level = levels[t.id];
    return level && level !== "0" ? [`${t.id}:${level}`] : [];
  });
}
