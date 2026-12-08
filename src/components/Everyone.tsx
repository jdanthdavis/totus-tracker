/** Group standings: a ranked card per player and a shaded category grid. */
import { categories, tasks } from "../../shared/data";
import { formatPoints, fraction } from "../../shared/scoring";
import type { ScoringMode } from "../../shared/types";
import { myStore, useMe, useMine, usePlayers } from "../app/context";
import { number, ordinal, percent } from "../app/format";
import { totals } from "../app/totals";

const shade = (share: number) => (share >= 0.55 ? "h3" : share >= 0.35 ? "h2" : share >= 0.15 ? "h1" : "h0");

export function Everyone({ mode, onOpen }: { mode: ScoringMode; onOpen: (id: number) => void }) {
  const me = useMe();
  const players = usePlayers();
  // Your own column uses this browser's copy, which includes unsent edits.
  useMine(myStore.getValues);

  if (!players) return <p className="empty">Could not load the other players yet.</p>;
  if (!players.length) return <p className="empty">No players yet.</p>;

  const ranked = players
    .map((player) => {
      const store = player.id === me?.id ? myStore : player.store;
      return { ...player, store, ...totals(store, mode) };
    })
    .sort((a, b) => b.points - a.points || a.id - b.id);
  const place = (points: number) => ranked.filter((p) => p.points > points).length + 1;

  return (
    <>
      <h1>Group standings</h1>
      <section className="places">
        {ranked.map((p) => (
          <button
            key={p.id}
            type="button"
            className={`place${p.points > 0 && place(p.points) === 1 ? " first" : ""}`}
            onClick={() => onOpen(p.id)}
          >
            <span className="note">{ordinal(place(p.points))}</span>
            <strong>{p.name}</strong>
            <span className="points">{formatPoints(p.points)}</span>
            <span className="note">
              {p.finished} headings · {percent(p.done / tasks.length)} of tasks · {number(p.hours)} h
            </span>
          </button>
        ))}
      </section>
      <section className="card compare">
        <table>
          <thead>
            <tr>
              <th scope="col">Category</th>
              {ranked.map((p) => (
                <th key={p.id} scope="col">
                  {p.name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {categories.map((category) => (
              <tr key={category.id}>
                <th scope="row" className="upper">
                  {category.name}
                </th>
                {ranked.map((p) => {
                  const share = fraction(p.store.getCategoryStats(category), mode);
                  return (
                    <td key={p.id}>
                      <span className={`heat ${shade(share)}`}>{percent(share)}</span>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <p className="note">Brighter cells are further along. Pick a player to view their list.</p>
    </>
  );
}
