import { Fragment, useState } from "react";
import { categoryOfGroup, groupById, groupOfTask, groups, taskById, tasks } from "../../shared/data";
import { earnedHours, isComplete } from "../../shared/rules";
import type { Task } from "../../shared/types";
import type { Store } from "../app/store";
import { useBoard, useStore } from "../app/context";
import { defaultFilters } from "../app/filters";
import { number } from "../app/format";
import { GroupSection } from "./GroupSection";
import { AddForm } from "./Proofs";
import { TaskRow } from "./TaskRow";
import { fitting } from "../app/planner";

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

const BUDGETS = [1, 3, 8];

export function QuickWins() {
  /** Hours to spare, or null for the whole list. */
  const [budget, setBudget] = useState<number | null>(3);
  const [includeZero, setIncludeZero] = useState(false);
  const [limit, setLimit] = useState(PAGE);
  const [adding, setAdding] = useState<string | null>(null);
  const { readOnly, store } = useBoard();
  const zeroCount = useStore(
    (s) => tasks.filter((t) => incomplete(s, t) && t.hours === 0).length,
  );
  const matches = useStore((s) => {
    const open = tasks
      .filter((t) => incomplete(s, t) && (t.hours > 0 || (budget === null && includeZero)))
      .sort((a, b) => hoursLeft(s, a) - hoursLeft(s, b) || a.row - b.row)
      .map((t) => t.id);
    const list =
      budget === null ? open : fitting(open, (id) => hoursLeft(s, taskById.get(id)!), budget);
    // The row being proven stays until its upload is over, even once complete.
    if (adding && !list.includes(adding)) list.unshift(adding);
    return list.join(" ");
  });
  const ids = matches ? matches.split(" ") : [];
  const used = ids.reduce((sum, id) => sum + hoursLeft(store, taskById.get(id)!), 0);

  return (
    <>
      <h1>How long have you got?</h1>
      <div className="row budgets">
        {[...BUDGETS, null].map((hours) => (
          <button key={String(hours)} type="button" aria-pressed={budget === hours} onClick={() => setBudget(hours)}>
            {hours === null ? "Everything" : `${hours} ${hours === 1 ? "hour" : "hours"}`}
          </button>
        ))}
      </div>
      {budget === null ? (
        <label className="toggle">
          <input type="checkbox" checked={includeZero} onChange={(e) => setIncludeZero(e.target.checked)} />
          Include the {number(zeroCount)} tasks the sheet lists as 0 hours
        </label>
      ) : (
        <p className="note">
          {ids.length} {ids.length === 1 ? "task fits" : "tasks fit"}, using {number(used)} of {budget} hours.
        </p>
      )}
      <ul className="wins">
        {ids.slice(0, limit).map((id) => (
          <Fragment key={id}>
            <TaskRow task={taskById.get(id)!} context={groupOfTask.get(id)!.title}>
              {!readOnly && (
                <button type="button" className="outline" aria-expanded={adding === id} onClick={() => setAdding(adding === id ? null : id)}>
                  Add proof
                </button>
              )}
            </TaskRow>
            {adding === id && (
              <li className="proofs">
                <AddForm group={groupOfTask.get(id)!} only={id} onDone={() => setAdding(null)} />
              </li>
            )}
          </Fragment>
        ))}
      </ul>
      {ids.length === 0 && <p className="empty">Nothing left here.</p>}
      {ids.length > limit && (
        <button type="button" onClick={() => setLimit(limit + PAGE)}>
          Show more ({number(ids.length - limit)} left)
        </button>
      )}
    </>
  );
}
