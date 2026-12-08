/** Overall progress, the headings closest to done, and a tile per category. */
import { categories, categoryOfGroup, groupById, groups, tasks } from "../../shared/data";
import { categoryPoints, formatPoints, fraction, SCORING_MODES } from "../../shared/scoring";
import type { Category, ScoringMode } from "../../shared/types";
import { myStore, useBoard, useMe, usePlayers, useStore } from "../app/context";
import { number, ordinal } from "../app/format";
import type { Store } from "../app/store";
import { totals } from "../app/totals";

const left = (store: Store, id: string) => {
  const stats = store.getGroupStats(groupById.get(id)!);
  return { tasks: stats.totalTasks - stats.completedTasks, hours: stats.totalHours - stats.completedHours };
};

/** Started headings with the fewest tasks to go, or short ones if none is started. */
function closest(store: Store): string {
  const open = groups
    .map((g) => ({ id: g.id, row: g.row, started: store.getGroupStats(g).completedTasks > 0, ...left(store, g.id) }))
    .filter((g) => g.tasks > 0);
  const started = open
    .filter((g) => g.started)
    .sort((a, b) => a.tasks - b.tasks || a.hours - b.hours || a.row - b.row);
  const fresh = open
    .filter((g) => !g.started && g.hours > 0)
    .sort((a, b) => a.hours - b.hours || a.row - b.row);
  return (started.length ? started : fresh)
    .slice(0, 3)
    .map((g) => g.id)
    .join(" ");
}

const RING = 2 * Math.PI * 70;

function CategoryTile({ category, mode, onOpen }: { category: Category; mode: ScoringMode; onOpen: () => void }) {
  const stats = useStore((store) => store.getCategoryStats(category));
  return (
    <button type="button" className="tile" onClick={onOpen}>
      <strong className="upper">{category.name}</strong>
      <span className="bar">
        <span style={{ width: `${fraction(stats, mode) * 100}%` }} />
      </span>
      <span className="count">
        <span>
          {formatPoints(categoryPoints(category.points, stats, mode))} of {category.points} pts
        </span>
        <span>
          {number(stats.completedHours)}/{number(stats.totalHours)} h
        </span>
      </span>
    </button>
  );
}

export function Home({ mode, onOpen }: { mode: ScoringMode; onOpen: (groupId: string) => void }) {
  const { playerId } = useBoard();
  const me = useMe();
  const players = usePlayers();
  // A string, so the page only re-renders when a number on it changes.
  const summary = JSON.parse(useStore((store) => JSON.stringify(totals(store, mode)))) as ReturnType<
    typeof totals
  >;
  const next = useStore(closest);
  const anyStarted = useStore((store) =>
    groups.some((g) => {
      const stats = store.getGroupStats(g);
      return stats.completedTasks > 0 && !stats.finished;
    }),
  );
  const shown = players?.find((p) => p.id === playerId);

  const scores = (players ?? []).map((p) => ({
    id: p.id,
    points: totals(p.id === me?.id ? myStore : p.store, mode).points,
  }));
  const mine = scores.find((s) => s.id === playerId);
  const rank = mine && scores.filter((s) => s.points > mine.points).length + 1;
  const title = playerId === me?.id || !shown ? "Your Totus" : `${shown.name}'s Totus`;

  const { store } = useBoard();
  const openCategory = (category: Category) =>
    onOpen((category.groups.find((g) => !store.getGroupStats(g).finished) ?? category.groups[0]).id);

  return (
    <>
      <section className="hero" aria-label="Summary">
        <div className="card score">
          <svg width="168" height="168" viewBox="0 0 168 168" role="img" aria-label={`${formatPoints(summary.points)} of 100 points`}>
            <circle cx="84" cy="84" r="70" fill="none" stroke="var(--line)" strokeWidth="16" />
            {summary.points > 0 && (
              <circle cx="84" cy="84" r="70" fill="none" stroke="var(--accent)" strokeWidth="16" strokeLinecap="round" strokeDasharray={`${(summary.points / 100) * RING} ${RING}`} transform="rotate(-90 84 84)" />
            )}
            <text x="84" y="88" textAnchor="middle" fill="var(--text)" fontFamily="var(--heading)" fontSize="32" fontWeight="700">
              {formatPoints(summary.points)}
            </text>
            <text x="84" y="110" textAnchor="middle" fill="var(--muted)" fontSize="13">
              of 100
            </text>
          </svg>
          <div>
            <h1>{title}</h1>
            <span>
              <strong>{summary.finished}</strong> of {groups.length} headings finished
            </span>
            <span>
              <strong>{number(summary.done)}</strong> of {number(tasks.length)} tasks proven
            </span>
            <span>
              <strong>{number(summary.hours)}</strong> of {number(summary.total)} hours
            </span>
            <span className="note">
              {rank ? `${ordinal(rank)} of ${scores.length} in your group · ` : ""}
              Points {SCORING_MODES[mode].toLowerCase()}
            </span>
          </div>
        </div>
        <div className="card almost">
          <h2>{anyStarted ? "Almost there" : "Good places to start"}</h2>
          <ul>
            {next
              .split(" ")
              .filter(Boolean)
              .map((id, i) => (
                <NextItem key={id} id={id} first={i === 0} onOpen={onOpen} />
              ))}
          </ul>
        </div>
      </section>
      <h2>Categories</h2>
      <section className="tiles">
        {categories.map((category) => (
          <CategoryTile key={category.id} category={category} mode={mode} onOpen={() => openCategory(category)} />
        ))}
      </section>
    </>
  );
}

function NextItem({ id, first, onOpen }: { id: string; first: boolean; onOpen: (id: string) => void }) {
  const { readOnly } = useBoard();
  const count = useStore((store) => left(store, id).tasks);
  const hours = useStore((store) => left(store, id).hours);
  const group = groupById.get(id)!;
  return (
    <li>
      <span>
        {group.title}
        <small>
          {categoryOfGroup.get(id)!.name} · {count} {count === 1 ? "task" : "tasks"} left · {number(hours)} h
        </small>
      </span>
      <button type="button" className={first ? "primary" : "ghost"} onClick={() => onOpen(id)}>
        {readOnly ? "View" : "Add proof"}
      </button>
    </li>
  );
}
