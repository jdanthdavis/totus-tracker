import { categories, tasks } from "../../shared/data";
import { categoryPoints, formatPoints, fraction } from "../../shared/scoring";
import type { ScoringMode } from "../../shared/types";
import { myStore, useMe, useMine, usePlayers } from "../app/context";
import { number, percent } from "../app/format";
import { totals } from "../app/totals";

export function Everyone({ mode, onOpen }: { mode: ScoringMode; onOpen: (id: number) => void }) {
  const me = useMe();
  const players = usePlayers();
  // Your own column uses this browser's copy, which includes unsent edits.
  useMine(myStore.getValues);

  if (!players) return <p className="empty">Could not load the other players yet.</p>;
  if (!players.length) return <p className="empty">No players yet.</p>;

  const columns = players.map((player) => ({
    ...player,
    store: player.id === me?.id ? myStore : player.store,
  }));
  const rows = columns.map((c) => totals(c.store, mode));

  return (
    <div className="compare">
      <table>
        <thead>
          <tr>
            <th scope="col">
              <span className="sr-only">Measure</span>
            </th>
            {columns.map((c) => (
              <th key={c.id} scope="col">
                <button type="button" onClick={() => onOpen(c.id)}>
                  {c.name}
                </button>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          <tr>
            <th scope="row">Points / 100</th>
            {rows.map((r, i) => (
              <td key={columns[i].id}>{formatPoints(r.points)}</td>
            ))}
          </tr>
          <tr>
            <th scope="row">Groups finished</th>
            {rows.map((r, i) => (
              <td key={columns[i].id}>{r.finished}</td>
            ))}
          </tr>
          <tr>
            <th scope="row">Tasks complete</th>
            {rows.map((r, i) => (
              <td key={columns[i].id}>{percent(r.done / tasks.length)}</td>
            ))}
          </tr>
          <tr>
            <th scope="row">Hours completed</th>
            {rows.map((r, i) => (
              <td key={columns[i].id}>{number(r.hours)}</td>
            ))}
          </tr>
          {categories.map((category) => (
            <tr key={category.id}>
              <th scope="row">{category.name}</th>
              {columns.map((c) => {
                const stats = c.store.getCategoryStats(category);
                return (
                  <td key={c.id}>
                    {percent(fraction(stats, mode))}
                    <small>
                      {formatPoints(categoryPoints(category.points, stats, mode))}/{category.points}
                    </small>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
