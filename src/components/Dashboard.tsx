import { categories, groups, tasks } from "../../shared/data";
import { categoryPoints, formatPoints, fraction, SCORING_MODES } from "../../shared/scoring";
import type { Category, ScoringMode } from "../../shared/types";
import { useStore } from "../app/context";
import { totals } from "../app/totals";
import { number, percent } from "../app/format";

function useTotals(mode: ScoringMode) {
  // A string, so the dashboard only re-renders when a number on it changes.
  const key = useStore((store) => JSON.stringify(totals(store, mode)));
  return JSON.parse(key) as ReturnType<typeof totals>;
}

function CategoryBar({ category, mode }: { category: Category; mode: ScoringMode }) {
  const stats = useStore((store) => store.getCategoryStats(category));
  const share = fraction(stats, mode);
  return (
    <li>
      <span className="name">{category.name}</span>
      <span className="figures">
        {percent(share)} · {formatPoints(categoryPoints(category.points, stats, mode))}/{category.points} pts
      </span>
      <progress value={share} max={1} aria-label={`${category.name} progress`} />
    </li>
  );
}

export function Dashboard({ mode }: { mode: ScoringMode }) {
  const { points, done, finished, hours, total } = useTotals(mode);
  return (
    <section className="dashboard" aria-label="Summary">
      <dl className="tiles">
        <div>
          <dt>Points ({SCORING_MODES[mode].toLowerCase()})</dt>
          <dd>{formatPoints(points)} / 100</dd>
        </div>
        <div>
          <dt>Tasks complete</dt>
          <dd>{percent(done / tasks.length)}</dd>
          <dd className="sub">
            {number(done)} of {number(tasks.length)}
          </dd>
        </div>
        <div>
          <dt>Groups finished</dt>
          <dd>
            {finished} / {groups.length}
          </dd>
        </div>
        <div>
          <dt>Hours completed</dt>
          <dd>{number(hours)}</dd>
          <dd className="sub">
            of {number(total)} · {number(total - hours)} remaining
          </dd>
        </div>
      </dl>
      <ul className="bars">
        {categories.map((category) => (
          <CategoryBar key={category.id} category={category} mode={mode} />
        ))}
      </ul>
    </section>
  );
}
