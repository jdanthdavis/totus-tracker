import { useState } from "react";
import { categoryOfGroup, groupById, groupOfTask, groups, taskById, tasks } from "../../shared/data";
import { earnedHours, isComplete } from "../../shared/rules";
import type { Task } from "../../shared/types";
import type { Store } from "../app/store";
import { useStore } from "../app/context";
import { defaultFilters } from "../app/filters";
import { number } from "../app/format";
import { GroupSection } from "./GroupSection";
import { TaskRow } from "./TaskRow";

const remainingInGroup = (store: Store, id: string) => {
  const stats = store.getGroupStats(groupById.get(id)!);
  return stats.totalHours - stats.completedHours;
};

export function TopGroups() {
  // "id:hours" pairs, so the list updates when any figure on it changes.
  const key = useStore((store) =>
    groups
      .map((g) => [g, remainingInGroup(store, g.id)] as const)
      .filter(([, hours]) => hours > 0)
      .sort(([a, x], [b, y]) => y - x || a.row - b.row)
      .slice(0, 20)
      .map(([g, hours]) => `${g.id}:${hours}`)
      .join(" "),
  );
  if (!key) return <p className="empty">No hours remaining.</p>;
  return (
    <section>
      <p className="note">The 20 groups with the most hours left.</p>
      <ol className="ranked">
        {key.split(" ").map((entry) => entry.split(":")).map(([id, hours]) => (
          <li key={id}>
            <strong>{number(Number(hours))} h left</strong>
            <GroupSection
              group={groupById.get(id)!}
              filters={defaultFilters}
              context={categoryOfGroup.get(id)!.name}
            />
          </li>
        ))}
      </ol>
    </section>
  );
}

const hoursLeft = (store: Store, task: Task) =>
  task.hours - earnedHours(task, store.getValue(task));
const incomplete = (store: Store, task: Task) => !isComplete(task, store.getValue(task));
const PAGE = 50;

export function QuickWins() {
  const [includeZero, setIncludeZero] = useState(false);
  const [limit, setLimit] = useState(PAGE);
  const zeroCount = useStore(
    (store) => tasks.filter((t) => incomplete(store, t) && t.hours === 0).length,
  );
  const matches = useStore((store) =>
    tasks
      .filter((t) => incomplete(store, t) && (includeZero || t.hours > 0))
      .sort((a, b) => hoursLeft(store, a) - hoursLeft(store, b) || a.row - b.row)
      .map((t) => t.id)
      .join(" "),
  );
  const ids = matches ? matches.split(" ") : [];

  return (
    <section>
      <p className="note">Incomplete tasks with the fewest hours left.</p>
      <label className="toggle">
        <input type="checkbox" checked={includeZero} onChange={(e) => setIncludeZero(e.target.checked)} />
        Include the {number(zeroCount)} tasks the sheet lists as 0 hours
      </label>
      <ul className="flat">
        {ids.slice(0, limit).map((id) => (
          <TaskRow key={id} task={taskById.get(id)!} context={groupOfTask.get(id)!.title} />
        ))}
      </ul>
      {ids.length === 0 && <p className="empty">Nothing left here.</p>}
      {ids.length > limit && (
        <button type="button" className="more" onClick={() => setLimit(limit + PAGE)}>
          Show more ({number(ids.length - limit)} left)
        </button>
      )}
    </section>
  );
}
