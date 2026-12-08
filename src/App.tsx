import { useDeferredValue, useEffect, useMemo, useState } from "react";
import { categories } from "../shared/data";
import { isScoringMode } from "../shared/scoring";
import type { ScoringMode } from "../shared/types";
import {
  BoardContext,
  myStore,
  proofs,
  session,
  SETTINGS_KEY,
  useMe,
  usePlayers,
  type Board,
} from "./app/context";
import { defaultFilters, type Filters } from "./app/filters";
import { CategorySection } from "./components/CategorySection";
import { Dashboard } from "./components/Dashboard";
import { Everyone } from "./components/Everyone";
import { QuickWins, TopGroups } from "./components/RemainingViews";
import { Settings, SyncBadge } from "./components/Settings";
import { WhoAreYou } from "./components/WhoAreYou";

const VIEWS = {
  tracker: "Tracker",
  remaining: "Hours remaining",
  quick: "Quick wins",
  everyone: "Everyone",
};
type View = keyof typeof VIEWS;

function loadMode(): ScoringMode {
  const saved = localStorage.getItem(SETTINGS_KEY);
  return isScoringMode(saved) ? saved : "tasks";
}

export function App() {
  const [mode, setMode] = useState(loadMode);
  const [view, setView] = useState<View>("tracker");
  const [filters, setFilters] = useState<Filters>(defaultFilters);
  const deferredQuery = useDeferredValue(filters.query);
  const applied = useMemo(
    () => ({ ...filters, query: deferredQuery }),
    [deferredQuery, filters.status, filters.hideFinished, filters.sortByRemaining],
  );
  const me = useMe();
  const players = usePlayers();
  /** null means your own list, or the first player's until you pick a name. */
  const [chosen, setChosen] = useState<number | null>(null);
  const others = players?.filter((p) => p.id !== me?.id) ?? [];
  const other = others.find((p) => p.id === chosen) ?? (me ? undefined : others[0]);
  const board = useMemo<Board>(
    () =>
      other
        ? { store: other.store, readOnly: true, playerId: other.id }
        : { store: myStore, readOnly: !me, playerId: me?.id ?? null },
    [other?.store, me?.id],
  );
  const boardKey = other?.id ?? "mine";
  const open = (id: number) => {
    setChosen(id === me?.id ? null : id);
    setView("tracker");
  };

  // Fetch the others' latest progress whenever you go to look at it.
  useEffect(() => {
    if (view === "everyone" || chosen !== null) void session.loadPlayers();
  }, [view, chosen]);

  useEffect(() => {
    if (board.playerId === null) return;
    const load = () => {
      if (document.visibilityState === "visible") void proofs.load(board.playerId!);
    };
    load();
    document.addEventListener("visibilitychange", load);
    window.addEventListener("online", load);
    return () => {
      document.removeEventListener("visibilitychange", load);
      window.removeEventListener("online", load);
    };
  }, [board.playerId]);

  const update = (patch: Partial<Filters>) => setFilters((f) => ({ ...f, ...patch }));

  const changeMode = (next: ScoringMode) => {
    localStorage.setItem(SETTINGS_KEY, next);
    setMode(next);
  };

  return (
    <BoardContext.Provider value={board}>
      <main>
        <header>
          <h1>Totus tracker</h1>
          <SyncBadge />
        </header>
        {players && players.length > 0 && (
          <label className="picker">
            Showing
            <select
              value={other?.id ?? "mine"}
              onChange={(e) => setChosen(e.target.value === "mine" ? null : Number(e.target.value))}
            >
              {me && <option value="mine">{me.name} (you)</option>}
              {others.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            {board.readOnly && <span className="badge">Read only</span>}
          </label>
        )}
        {!me && <WhoAreYou />}
        {/* Keyed so open sections and inputs never carry over between players. */}
        <Dashboard key={`dashboard-${boardKey}`} mode={mode} />
        <Settings mode={mode} onMode={changeMode} />

      <nav aria-label="Views">
        {(Object.keys(VIEWS) as View[]).map((key) => (
          <button key={key} type="button" aria-pressed={view === key} onClick={() => setView(key)}>
            {VIEWS[key]}
          </button>
        ))}
      </nav>

      {view === "tracker" && (
        <>
          <div className="controls">
            <input
              type="search"
              placeholder="Search tasks and groups"
              aria-label="Search tasks and groups"
              value={filters.query}
              onChange={(e) => update({ query: e.target.value })}
            />
            <select
              aria-label="Filter tasks"
              value={filters.status}
              onChange={(e) => update({ status: e.target.value as Filters["status"] })}
            >
              <option value="all">All</option>
              <option value="incomplete">Incomplete</option>
              <option value="complete">Complete</option>
            </select>
            <label className="toggle">
              <input
                type="checkbox"
                checked={filters.sortByRemaining}
                onChange={(e) => update({ sortByRemaining: e.target.checked })}
              />
              Sort groups by hours remaining
            </label>
            <label className="toggle">
              <input
                type="checkbox"
                checked={filters.hideFinished}
                onChange={(e) => update({ hideFinished: e.target.checked })}
              />
              Hide finished groups
            </label>
          </div>
          <div className="tree" key={boardKey}>
            {categories.map((category) => (
              <CategorySection key={category.id} category={category} filters={applied} />
            ))}
            <p className="empty">Nothing matches these filters.</p>
          </div>
        </>
      )}
      {view === "remaining" && <TopGroups key={boardKey} />}
      {view === "quick" && <QuickWins key={boardKey} />}
      {view === "everyone" && <Everyone mode={mode} onOpen={open} />}
      </main>
    </BoardContext.Provider>
  );
}
