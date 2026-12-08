import { memo, useState } from "react";
import { taskById } from "../../shared/data";
import type { Group } from "../../shared/types";
import { useStore } from "../app/context";
import { visibleTasks, type Filters } from "../app/filters";
import { number } from "../app/format";
import { Proofs } from "./Proofs";
import { ProofLink, TaskRow } from "./TaskRow";

interface Props {
  group: Group;
  filters: Filters;
  context?: string;
}

export const GroupSection = memo(function GroupSection({ group, filters, context }: Props) {
  const stats = useStore((store) => store.getGroupStats(group));
  const ids = useStore((store) =>
    visibleTasks(group, filters, store.getValue)
      .map((t) => t.id)
      .join(" "),
  );
  const searching = filters.query.trim().length > 1;
  const [open, setOpen] = useState(false);
  const [closedInSearch, setClosedInSearch] = useState(false);
  const expanded = searching ? !closedInSearch : open;

  if (group.kind === "standalone") {
    return (
      <div className="group">
        <ul className="standalone">
          <TaskRow task={group.children[0]} context={context} proofUrl={group.proofUrl} />
        </ul>
        <Proofs group={group} />
      </div>
    );
  }

  return (
    <section className={`group${stats.finished ? " done" : ""}`}>
      <div className="group-head">
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => (searching ? setClosedInSearch(!closedInSearch) : setOpen(!open))}
        >
          <span className="chevron" aria-hidden="true" />
          <span className="title">
            {group.title}
            {context && <small>{context}</small>}
          </span>
          <span className="badge">{stats.finished ? "Finished" : "Unfinished"}</span>
          <span className="count">
            {stats.completedTasks}/{stats.totalTasks} tasks
          </span>
          <span className="hours">
            {number(stats.completedHours)}/{number(stats.totalHours)} h
          </span>
        </button>
        {group.proofUrl && <ProofLink url={group.proofUrl} />}
      </div>
      {expanded && <Proofs group={group} />}
      {expanded && ids && (
        <ul>
          {ids.split(" ").map((id) => (
            <TaskRow key={id} task={taskById.get(id)!} />
          ))}
        </ul>
      )}
    </section>
  );
});
