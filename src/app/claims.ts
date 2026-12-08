/** What a screenshot is said to show, as picked before uploading it. */
import { isComplete, valueOf } from "../../shared/rules";
import type { Group, Values } from "../../shared/types";

/**
 * Checkboxes selected to begin with: `only` if given, otherwise those still
 * unproven, or all of them when adding a further screenshot to a proven heading.
 * Headings with levels or counts start empty, because an image of one level
 * should not also complete the checkboxes beside it.
 */
export function initialPicks(group: Group, values: Values, only?: string): Set<string> {
  const boxes = group.children.filter((t) => t.type === "checkbox");
  if (only !== undefined) return new Set(boxes.filter((t) => t.id === only).map((t) => t.id));
  if (boxes.length !== group.children.length) return new Set();
  const unproven = boxes.filter((t) => !isComplete(t, valueOf(t, values)));
  return new Set((unproven.length ? unproven : boxes).map((t) => t.id));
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
