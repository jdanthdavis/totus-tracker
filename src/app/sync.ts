/** Sends queued writes one task at a time, then pulls the server's state. */
import { taskById } from "../../shared/data";
import { isComplete } from "../../shared/rules";
import { makeBackup } from "../../shared/transfer";
import type { Value } from "../../shared/types";
import type { PendingWrite, Store } from "./store";

export type SyncStatus = "local" | "syncing" | "synced" | "offline" | "removed" | "error";

class SyncError extends Error {
  constructor(readonly status: SyncStatus) {
    super(status);
  }
}

export interface Me {
  id: number;
  name: string;
  announce: boolean;
}

export function createSync(
  store: Store,
  /** The player picked in this browser, or "" if none. */
  getPlayer: () => string,
  fetcher: typeof fetch = (...args) => fetch(...args),
  /** Called with the player once the server confirms them, or null if removed. */
  onMe: (me: Me | null) => void = () => {},
) {
  let status: SyncStatus = getPlayer() ? "syncing" : "local";
  let running: Promise<void> | null = null;
  let again = false;
  let pullWanted = false;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let delay = 2000;
  const listeners = new Set<() => void>();

  const setStatus = (next: SyncStatus) => {
    if (next === status) return;
    status = next;
    listeners.forEach((listener) => listener());
  };

  /** Fixed for the length of a run, so one run never writes to two lists. */
  let player = "";

  async function call(path: string, init: RequestInit = {}): Promise<Response> {
    let response: Response;
    try {
      response = await fetcher(`/api/players/${player}${path}`, {
        ...init,
        headers: { "content-type": "application/json" },
      });
    } catch {
      throw new SyncError("offline");
    }
    if (response.status === 410) throw new SyncError("removed");
    if (response.status >= 500) throw new SyncError("error");
    return response;
  }

  async function sendImports() {
    const bulk = Object.entries(store.getPending()).filter(([, write]) => write.bulk);
    if (!bulk.length) return;
    const body = {
      ...makeBackup({}),
      values: Object.fromEntries(bulk.map(([id, write]) => [id, write.value])),
      updatedAt: Math.max(...bulk.map(([, write]) => write.updatedAt)),
    };
    const response = await call("/import", { method: "POST", body: JSON.stringify(body) });
    if (!response.ok) throw new SyncError("error");
    for (const [id, write] of bulk) store.acknowledge(id, write);
  }

  /**
   * Writes that undo progress go first. The server therefore never sees a
   * combination more complete than the final one, which would announce a group
   * that is not really finished.
   */
  function nextWrite(): [string, PendingWrite] | undefined {
    const queue = Object.entries(store.getPending()).filter(([, write]) => !write.bulk);
    return queue.find(([id, write]) => !isComplete(taskById.get(id)!, write.value)) ?? queue[0];
  }

  async function sendEdits() {
    for (let next = nextWrite(); next; next = nextWrite()) {
      const [id, write] = next;
      const response = await call(`/progress/${id}`, {
        method: "PUT",
        body: JSON.stringify({ value: write.value, updatedAt: write.updatedAt }),
      });
      if (response.ok) {
        const result = (await response.json()) as { value: Value };
        store.acknowledge(id, write, result.value);
      } else if (response.status === 400 || response.status === 404) {
        // The server will never accept this one; do not block the queue.
        store.acknowledge(id, write);
      } else {
        throw new SyncError("error");
      }
    }
  }

  /** Must happen before sending anything: it settles whose cache this is. */
  async function identify() {
    const response = await call("");
    if (!response.ok) throw new SyncError("error");
    const me = (await response.json()) as Me;
    store.claim(me.id);
    onMe(me);
  }

  /** The last player the server confirmed. */
  let identified = "";

  async function run() {
    do {
      again = false;
      player = getPlayer();
      if (!player) return;
      if (player !== identified || pullWanted) {
        await identify();
        identified = player;
      }
      await sendImports();
      await sendEdits();
      if (pullWanted) {
        const response = await call("/progress");
        if (!response.ok) throw new SyncError("error");
        const body = (await response.json()) as { values: Record<string, unknown> };
        store.replaceFromServer(body.values);
        pullWanted = false;
      }
    } while (again || nextWrite());
  }

  function sync(options: { pull?: boolean } = {}): Promise<void> {
    if (options.pull) pullWanted = true;
    if (!getPlayer()) {
      setStatus("local");
      return Promise.resolve();
    }
    if (running) {
      again = true;
      return running;
    }
    clearTimeout(retry);
    setStatus("syncing");
    running = run()
      .then(() => {
        delay = 2000;
        setStatus(getPlayer() ? "synced" : "local");
      })
      .catch((error: unknown) => {
        const next = error instanceof SyncError ? error.status : "error";
        setStatus(next);
        if (next === "removed") onMe(null);
        if (next !== "removed") {
          retry = setTimeout(() => void sync(), delay);
          delay = Math.min(delay * 2, 60_000);
        }
      })
      .finally(() => {
        running = null;
      });
    return running;
  }

  /** Turns this player's Discord posts on or off. Needs a connection. */
  async function setAnnounce(announce: boolean): Promise<boolean> {
    // Anything already ticked must reach the server first, or it would be posted.
    await sync();
    if (status !== "synced") return false;
    try {
      const response = await call("", { method: "PUT", body: JSON.stringify({ announce }) });
      if (!response.ok) return false;
      onMe((await response.json()) as Me);
      return true;
    } catch {
      return false;
    }
  }

  return {
    sync,
    setAnnounce,
    getStatus: () => status,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}
