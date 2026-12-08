import { createContext, useContext, useSyncExternalStore } from "react";
import { createProofs } from "./proofs";
import { createSession, ME_KEY, PLAYER_KEY } from "./session";
import { createStore, CACHE_KEY, type Store } from "./store";
import { createSync } from "./sync";

export const SETTINGS_KEY = "totus.settings.v1";

/** This browser's own list. */
export const myStore = createStore(localStorage);
export const session = createSession(localStorage);
export const proofs = createProofs();
export const sync = createSync(
  myStore,
  () => localStorage.getItem(PLAYER_KEY) ?? "",
  undefined,
  session.setMe,
);

/** The list on screen: your own, or a read-only copy of someone else's. */
export interface Board {
  store: Store;
  readOnly: boolean;
  /** Whose list it is; null before anyone is chosen. */
  playerId: number | null;
}
export const BoardContext = createContext<Board>({ store: myStore, readOnly: true, playerId: null });
export const useBoard = () => useContext(BoardContext);

/** Selectors must return primitives or cached objects. */
export function useStore<T>(selector: (store: Store) => T): T {
  const { store } = useBoard();
  return useSyncExternalStore(store.subscribe, () => selector(store));
}

export const useMine = <T>(selector: () => T) => useSyncExternalStore(myStore.subscribe, selector);
export const useMe = () => useSyncExternalStore(session.subscribe, session.getMe);
export const usePlayers = () => useSyncExternalStore(session.subscribe, session.getPlayers);

/** Remembers which player this browser belongs to. */
export function pickPlayer(id: number) {
  localStorage.setItem(PLAYER_KEY, String(id));
  session.setMe(null);
  void sync.sync({ pull: true });
}

export function forgetPlayer() {
  localStorage.removeItem(PLAYER_KEY);
  session.setMe(null);
  void sync.sync();
}

export function start() {
  myStore.onEdit(() => void sync.sync());
  const refresh = () => {
    void sync.sync({ pull: true });
    void session.loadPlayers();
  };
  window.addEventListener("online", refresh);
  window.addEventListener("storage", (event) => {
    if (event.key === CACHE_KEY) myStore.reload();
    if (event.key === ME_KEY) session.reload();
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") refresh();
  });
  refresh();
}
