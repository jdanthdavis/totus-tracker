/**
 * Progress state. Components subscribe through selectors, so a change only
 * re-renders what actually depends on it. Group stats are cached and only the
 * edited group is recalculated.
 */
import { groupOfTask, taskById } from "../../shared/data";
import {
  groupStats,
  isValidValue,
  rank,
  sumStats,
  valueOf,
  type CategoryStats,
  type GroupStats,
} from "../../shared/rules";
import type { Category, Group, Task, Value } from "../../shared/types";

export interface PendingWrite {
  value: Value;
  updatedAt: number;
}

export interface Snapshot {
  /** Player this cache belongs to; null until first connected. */
  owner: number | null;
  values: Record<string, Value>;
  pending: Record<string, PendingWrite>;
}

export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

// v2: progress from before proof was required must not be sent again.
export const CACHE_KEY = "totus.cache.v2";

function sanitize(raw: string | null): Snapshot {
  const snapshot: Snapshot = { owner: null, values: {}, pending: {} };
  if (!raw) return snapshot;
  try {
    const parsed = JSON.parse(raw) as Partial<Snapshot>;
    if (typeof parsed.owner === "number") snapshot.owner = parsed.owner;
    for (const [id, value] of Object.entries(parsed.values ?? {})) {
      const task = taskById.get(id);
      if (task && isValidValue(task, value)) snapshot.values[id] = value;
    }
    for (const [id, write] of Object.entries(parsed.pending ?? {})) {
      const task = taskById.get(id);
      if (task && isValidValue(task, write.value)) snapshot.pending[id] = write;
    }
  } catch {
    // A corrupt cache is ignored; the server copy replaces it on the next sync.
  }
  return snapshot;
}

export function createStore(storage: KeyValueStorage) {
  let state = sanitize(storage.getItem(CACHE_KEY));
  let saveFailed = false;
  let revision = 0;
  const listeners = new Set<() => void>();
  const editListeners = new Set<() => void>();
  const groupCache = new Map<string, GroupStats>();
  const categoryCache = new Map<string, CategoryStats>();

  const emit = () => listeners.forEach((listener) => listener());

  const save = () => {
    try {
      storage.setItem(CACHE_KEY, JSON.stringify(state));
      saveFailed = false;
    } catch {
      saveFailed = true;
    }
  };

  const invalidate = (taskId: string) => {
    const group = groupOfTask.get(taskId)!;
    groupCache.delete(group.id);
    categoryCache.clear();
  };

  const invalidateAll = () => {
    groupCache.clear();
    categoryCache.clear();
  };

  const getGroupStats = (group: Group): GroupStats => {
    let stats = groupCache.get(group.id);
    if (!stats) {
      stats = groupStats(group, state.values);
      groupCache.set(group.id, stats);
    }
    return stats;
  };

  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    /** Called after the user changes something, to trigger a sync. */
    onEdit(listener: () => void) {
      editListeners.add(listener);
      return () => void editListeners.delete(listener);
    },
    getValue: (task: Task): Value => valueOf(task, state.values),
    getValues: () => state.values,
    getPending: () => state.pending,
    getSaveFailed: () => saveFailed,
    /** Changes whenever the server confirms proof, to spot a pull gone stale. */
    getRevision: () => revision,
    getGroupStats,
    getCategoryStats(category: Category): CategoryStats {
      let stats = categoryCache.get(category.id);
      if (!stats) {
        stats = sumStats(category.groups.map(getGroupStats));
        categoryCache.set(category.id, stats);
      }
      return stats;
    },

    /** Takes progress away. Adding it needs proof: see `confirm`. */
    set(task: Task, value: Value, now = Date.now()) {
      if (!isValidValue(task, value) || rank(task, value) >= rank(task, valueOf(task, state.values))) {
        return;
      }
      state = {
        ...state,
        values: { ...state.values, [task.id]: value },
        pending: { ...state.pending, [task.id]: { value, updatedAt: now } },
      };
      invalidate(task.id);
      save();
      emit();
      editListeners.forEach((listener) => listener());
    },

    /** Values the server changed because of a screenshot. */
    confirm(changed: Record<string, Value>) {
      const values = { ...state.values, ...changed };
      const pending = { ...state.pending };
      for (const id of Object.keys(changed)) delete pending[id];
      state = { ...state, values, pending };
      revision += 1;
      Object.keys(changed).forEach(invalidate);
      save();
      emit();
    },

    /** The server acknowledged `sent`. Newer local edits stay queued. */
    acknowledge(taskId: string, sent: PendingWrite, serverValue?: Value) {
      const current = state.pending[taskId];
      if (!current || current.updatedAt !== sent.updatedAt || current.value !== sent.value) return;
      const pending = { ...state.pending };
      delete pending[taskId];
      const values = { ...state.values };
      // The server kept a newer value from another device.
      if (serverValue !== undefined) values[taskId] = serverValue;
      state = { ...state, values, pending };
      invalidate(taskId);
      save();
      emit();
    },

    /** Server values win, except where a local edit has not been sent yet. */
    replaceFromServer(server: Record<string, unknown>) {
      const next = sanitize(JSON.stringify({ values: server })).values;
      for (const [id, write] of Object.entries(state.pending)) next[id] = write.value;
      state = { ...state, values: next };
      invalidateAll();
      save();
      emit();
    },

    /**
     * Hands the cache to a player. Another player's values and unsent edits are
     * discarded, so they can never be written to the wrong list.
     */
    claim(playerId: number) {
      if (state.owner === playerId) return;
      state =
        state.owner === null
          ? { ...state, owner: playerId }
          : { owner: playerId, values: {}, pending: {} };
      invalidateAll();
      save();
      emit();
    },

    /** Another tab changed the cache. */
    reload() {
      state = sanitize(storage.getItem(CACHE_KEY));
      invalidateAll();
      emit();
    },
  };
}

export type Store = ReturnType<typeof createStore>;

