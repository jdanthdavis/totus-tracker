/** The tracker: headings on the left, their tasks in the middle, proof beside them. */
import { useState, type ReactNode } from "react";
import { categories, categoryOfGroup, groupById } from "../../shared/data";
import { isComplete } from "../../shared/rules";
import type { Category, Group, Task } from "../../shared/types";
import { useBoard, useStore } from "../app/context";
import { visibleGroups, type Filters } from "../app/filters";
import { number } from "../app/format";
import { ProofList, useProofs } from "./Proofs";
import { ProofLink, TaskRow } from "./TaskRow";
import { DropZone, LevelInput, useUpload, type Upload } from "./upload";

interface Selection {
  selected: string | null;
  onSelect: (id: string | null) => void;
}

function HeadingItem({ group, selected, onSelect }: { group: Group } & Selection) {
  const stats = useStore((store) => store.getGroupStats(group));
  return (
    <li>
      <button
        type="button"
        className={stats.finished ? "done" : undefined}
        aria-current={selected === group.id}
        onClick={() => onSelect(group.id)}
      >
        <span className="title">{group.title}</span>
        <span className="count">
          {stats.finished ? "Finished" : `${stats.completedTasks}/${stats.totalTasks}`}
        </span>
      </button>
    </li>
  );
}

function CategoryList({ category, filters, ...selection }: { category: Category; filters: Filters } & Selection) {
  const stats = useStore((store) => store.getCategoryStats(category));
  const ids = useStore((store) =>
    visibleGroups(category.groups, filters, store.getValue, store.getGroupStats)
      .map((g) => g.id)
      .join(" "),
  );
  const [open, setOpen] = useState(() => category.groups.some((g) => g.id === selection.selected));
  // A search opens every match. Closing one lasts until the search changes.
  const [closedFor, setClosedFor] = useState<string | null>(null);
  const searching = filters.query.trim().length > 1;
  const expanded = searching ? closedFor !== filters.query : open;
  const toggle = () =>
    searching ? setClosedFor(expanded ? filters.query : null) : setOpen(!open);

  if (!ids) return null;

  return (
    <section className="category">
      <h2>
        <button type="button" aria-expanded={expanded} onClick={toggle}>
          <span className="chevron" aria-hidden="true" />
          <span className="title upper">{category.name}</span>
          <span className="count">
            {stats.finishedGroups}/{stats.totalGroups}
          </span>
        </button>
      </h2>
      {expanded && (
        <ul>
          {ids.split(" ").map((id) => (
            <HeadingItem key={id} group={groupById.get(id)!} {...selection} />
          ))}
        </ul>
      )}
    </section>
  );
}

/** A proven checkbox can be taken back; an unproven one is picked for the upload. */
function WorkRow({ task, upload }: { task: Task; upload: Upload }) {
  const { readOnly } = useBoard();
  const done = useStore((store) => isComplete(task, store.getValue(task)));

  if (task.type === "checkbox" && !done && !readOnly) {
    const picked = upload.picked.has(task.id);
    return (
      <li className={`task pick${picked ? " picked" : ""}`}>
        <label>
          <input
            type="checkbox"
            checked={picked}
            disabled={upload.busy}
            onChange={() => upload.toggle(task.id)}
          />
          <span>{task.text}</span>
          <span className="state">{picked ? "In this upload" : "Needs proof"}</span>
          <span className="hours">{number(task.hours)} h</span>
        </label>
      </li>
    );
  }
  return (
    <TaskRow task={task}>
      {done && <span className="state proven">Proven</span>}
      {task.type !== "checkbox" && !readOnly && (
        <label className="shown">
          In this upload
          <LevelInput task={task} upload={upload} />
        </label>
      )}
    </TaskRow>
  );
}

function Detail({ group, onBack, onSaved }: { group: Group; onBack: () => void; onSaved: () => void }) {
  const { readOnly } = useBoard();
  const stats = useStore((store) => store.getGroupStats(group));
  const proofCount = useProofs(group).length;
  const upload = useUpload(group);
  const unproven = useStore((store) =>
    group.children
      .filter((t) => t.type === "checkbox" && !isComplete(t, store.getValue(t)))
      .map((t) => t.id)
      .join(" "),
  );
  const open = unproven ? unproven.split(" ") : [];
  const count = upload.claims.length;

  return (
    <>
      <section className="detail" aria-label={group.title}>
        <header>
          <button type="button" className="back" onClick={onBack}>
            Back to headings
          </button>
          <small className="upper">{categoryOfGroup.get(group.id)!.name}</small>
          <h1>{group.title}</h1>
          <p className="note">
            {stats.completedTasks} of {stats.totalTasks} tasks · {number(stats.completedHours)}/
            {number(stats.totalHours)} h
            {group.proofUrl && <ProofLink url={group.proofUrl} />}
          </p>
          {!readOnly && <p className="note">Pick what your screenshot shows, then add it.</p>}
          <div className="row">
            {!readOnly && (
              <a className="jump" href="#upload">
                Go to upload
              </a>
            )}
            {!readOnly && open.length > 1 && (
              <>
                <button type="button" onClick={() => upload.pick(open)}>
                  Pick all
                </button>
                <button type="button" onClick={() => upload.pick([])}>
                  Pick none
                </button>
              </>
            )}
          </div>
        </header>
        <ul className="list">
          {group.children.map((task) => (
            <WorkRow key={task.id} task={task} upload={upload} />
          ))}
        </ul>
      </section>
      <aside className="panel" id="upload">
        {!readOnly && (
          <>
            <h2>Add proof</h2>
            <DropZone upload={upload} title={group.title} />
            {stats.finished && <p className="note">Already proven. This adds another screenshot.</p>}
            <button
              type="button"
              className="primary"
              disabled={!upload.ready}
              onClick={() => void upload.save().then((saved) => saved && onSaved())}
            >
              {upload.busy
                ? "Uploading…"
                : count
                  ? `Save proof for ${count} ${count === 1 ? "task" : "tasks"}`
                  : "Pick a task first"}
            </button>
            {upload.message && <p role="alert">{upload.message}</p>}
          </>
        )}
        <h2>{readOnly ? "Proof" : "Your proof so far"}</h2>
        {proofCount === 0 && <p className="note">None yet.</p>}
        <ProofList group={group} />
      </aside>
    </>
  );
}

export function Workspace({
  filters,
  selected,
  onSelect,
  children,
}: { filters: Filters; /** The search and filter controls. */ children: ReactNode } & Selection) {
  const { playerId } = useBoard();
  // Starting the picker afresh after a save clears levels and re-picks what is left.
  const [saves, setSaves] = useState(0);
  const group = selected ? groupById.get(selected) : undefined;

  return (
    <div className={`workspace${group ? " selected" : ""}`}>
      <nav className="sidebar headings tree" aria-label="Headings">
        {children}
        {categories.map((category) => (
          <CategoryList
            key={category.id}
            category={category}
            filters={filters}
            selected={selected}
            onSelect={onSelect}
          />
        ))}
        <p className="empty">Nothing matches these filters.</p>
      </nav>
      {group ? (
        <Detail
          key={`${playerId}:${group.id}:${saves}`}
          group={group}
          onBack={() => onSelect(null)}
          onSaved={() => setSaves(saves + 1)}
        />
      ) : (
        <p className="placeholder note">Pick a heading to see its tasks and add proof.</p>
      )}
    </div>
  );
}
