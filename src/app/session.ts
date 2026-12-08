/** Who this browser's user says they are, and everyone's latest progress. */
import { createStore, type KeyValueStorage, type Store } from "./store";
import type { Me } from "./sync";

export const PLAYER_KEY = "totus.player";
export const ME_KEY = "totus.me";

export interface Player {
  id: number;
  name: string;
  /** A read-only copy, never synced back. */
  store: Store;
}

const nowhere: KeyValueStorage = { getItem: () => null, setItem: () => {} };

export function createSession(
  storage: KeyValueStorage,
  fetcher: typeof fetch = (...args) => fetch(...args),
) {
  const listeners = new Set<() => void>();
  const emit = () => listeners.forEach((listener) => listener());
  const readMe = (): Me | null => {
    try {
      const saved = JSON.parse(storage.getItem(ME_KEY) ?? "null") as Me | null;
      // Only trusted if this browser has picked that player. Otherwise the list
      // would look editable while nothing was ever sent.
      return saved && String(saved.id) === storage.getItem(PLAYER_KEY) ? saved : null;
    } catch {
      return null;
    }
  };
  // Remembered so your own list stays editable offline.
  let me = readMe();
  let players: Player[] | null = null;

  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    getMe: () => me,
    getPlayers: () => players,
    setMe(next: Me | null) {
      if (JSON.stringify(next) === JSON.stringify(me)) return;
      me = next;
      storage.setItem(ME_KEY, JSON.stringify(me));
      emit();
    },
    reload() {
      me = readMe();
      emit();
    },
    /** Adds a new player and returns their id, or an error message. */
    async addPlayer(name: string): Promise<{ id: number } | { error: string }> {
      try {
        const response = await fetcher("/api/players", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ name }),
        });
        const body = (await response.json()) as { id: number; error?: string };
        return response.ok ? { id: body.id } : { error: body.error ?? "Could not add that name" };
      } catch {
        return { error: "Could not reach the server. Check your connection." };
      }
    },
    async loadPlayers() {
      try {
        const response = await fetcher("/api/players");
        if (!response.ok) return;
        const body = (await response.json()) as {
          players: { id: number; name: string; values: Record<string, unknown> }[];
        };
        players = body.players.map(({ id, name, values }) => {
          // Reuse the store so open sections stay as they are.
          const store = players?.find((p) => p.id === id)?.store ?? createStore(nowhere);
          store.replaceFromServer(values);
          return { id, name, store };
        });
        emit();
      } catch {
        // Offline: keep whatever was loaded before.
      }
    },
  };
}
