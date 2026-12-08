import { useDeferredValue, useEffect, useMemo, useState } from "react";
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
import { Everyone } from "./components/Everyone";
import { Home } from "./components/Home";
import { QuickWins, TopGroups } from "./components/RemainingViews";
import { Settings, SyncBadge } from "./components/Settings";
import { WhoAreYou } from "./components/WhoAreYou";
import { Workspace } from "./components/Workspace";

const VIEWS = {
  home: "Home",
  tracker: "Tracker",
  remaining: "Hours remaining",
  quick: "Quick wins",
  everyone: "Standings",
  settings: "Settings",
};
type View = keyof typeof VIEWS;

function loadMode(): ScoringMode {
  const saved = localStorage.getItem(SETTINGS_KEY);
  return isScoringMode(saved) ? saved : "tasks";
}

export function App() {
  const [mode, setMode] = useState(loadMode);
  const [view, setView] = useState<View>("home");
  const [filters, setFilters] = useState<Filters>(defaultFilters);
  /** The heading open in the tracker. */
  const [heading, setHeading] = useState<string | null>(null);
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

  const openHeading = (id: string) => {
    setHeading(id);
    setView("tracker");
  };

  // Fetch the others' latest progress whenever you go to look at it.
  useEffect(() => {
    if (view === "everyone" || view === "home" || chosen !== null) void session.loadPlayers();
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
      <header className="topbar">
        <span className="brand">Totus</span>
        <nav aria-label="Views">
          {(Object.keys(VIEWS) as View[]).map((key) => (
            <button key={key} type="button" aria-pressed={view === key} onClick={() => setView(key)}>
              {VIEWS[key]}
            </button>
          ))}
        </nav>
        <div className="who-am-i">
          {players && players.length > 0 && (
            <label className="toggle">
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
            </label>
          )}
          {board.readOnly && <span className="badge">Read only</span>}
          <SyncBadge />
        </div>
      </header>

      <main className={view === "tracker" ? "wide" : undefined}>
        {!me && <WhoAreYou />}
        {view === "home" && <Home key={boardKey} mode={mode} onOpen={openHeading} />}
        {view === "tracker" && (
          <Workspace key={boardKey} filters={applied} selected={heading} onSelect={setHeading}>
            <input
              type="search"
              placeholder="Search tasks and groups"
              aria-label="Search tasks and groups"
              value={filters.query}
              onChange={(e) => update({ query: e.target.value })}
            />
            <select
              aria-label="Filter headings"
              value={filters.status}
              onChange={(e) => update({ status: e.target.value as Filters["status"] })}
            >
              <option value="all">All</option>
              <option value="incomplete">With incomplete tasks</option>
              <option value="complete">With completed tasks</option>
            </select>
            <label className="toggle">
              <input
                type="checkbox"
                checked={filters.sortByRemaining}
                onChange={(e) => update({ sortByRemaining: e.target.checked })}
              />
              Sort by hours remaining
            </label>
            <label className="toggle">
              <input
                type="checkbox"
                checked={filters.hideFinished}
                onChange={(e) => update({ hideFinished: e.target.checked })}
              />
              Hide finished
            </label>
          </Workspace>
        )}
        {view === "remaining" && <TopGroups key={boardKey} />}
        {view === "quick" && <QuickWins key={boardKey} />}
        {view === "everyone" && <Everyone mode={mode} onOpen={open} />}
        {view === "settings" && <Settings mode={mode} onMode={changeMode} />}
      </main>
    </BoardContext.Provider>
  );
}
