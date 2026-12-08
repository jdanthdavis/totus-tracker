import { describe, expect, it } from "vitest";
import { defaultFilters, visibleGroups } from "../src/app/filters";
import { createSession } from "../src/app/session";
import { createStore } from "../src/app/store";
import { createSync } from "../src/app/sync";
import { allDone, groupAt, taskAt } from "./helpers";

function memory() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
  };
}

function server() {
  const log: string[] = [];
  const values: Record<string, unknown> = {};
  let online = true;
  const fetcher = (async (path: string, init: RequestInit = {}) => {
    if (!online) throw new TypeError("offline");
    const method = init.method ?? "GET";
    log.push(`${method} ${path}`);
    const bare = /^\/api\/players\/(\d+)$/.exec(path);
    if (bare) return Response.json({ id: Number(bare[1]), name: "x", announce: false });
    if (method === "PUT") {
      const id = path.split("/").pop()!;
      values[id] = JSON.parse(String(init.body)).value;
      return Response.json({ value: values[id] });
    }
    if (method === "POST") Object.assign(values, JSON.parse(String(init.body)).values);
    return Response.json({ values });
  }) as typeof fetch;
  return { fetcher, log, values, setOnline: (v: boolean) => (online = v) };
}

const a = taskAt(10);
const b = taskAt(11);

describe("store", () => {
  it("persists edits and recalculates only the edited group", () => {
    const storage = memory();
    const store = createStore(storage);
    const other = store.getGroupStats(groupAt(18));
    const before = store.getGroupStats(groupAt(9));
    store.set(a, true);
    expect(store.getGroupStats(groupAt(9))).not.toBe(before);
    expect(store.getGroupStats(groupAt(18))).toBe(other);
    expect(createStore(storage).getValue(a)).toBe(true);
  });

  it("survives a corrupt cache", () => {
    const storage = memory();
    storage.setItem("totus.cache.v1", "{nope");
    expect(createStore(storage).getValue(a)).toBe(false);
  });
});

describe("session", () => {
  const me = JSON.stringify({ id: 1, name: "x", announce: false });

  it("asks who you are when an older version left a name but no pick", () => {
    const storage = memory();
    storage.setItem("totus.me", me);
    expect(createSession(storage).getMe()).toBeNull();
  });

  it("remembers a picked player", () => {
    const storage = memory();
    storage.setItem("totus.me", me);
    storage.setItem("totus.player", "1");
    expect(createSession(storage).getMe()).toMatchObject({ id: 1 });
  });
});

describe("sync", () => {
  it("keeps edits while offline and sends them on reconnect", async () => {
    const store = createStore(memory());
    const api = server();
    const sync = createSync(store, () => "1", api.fetcher);
    api.setOnline(false);
    store.set(a, true);
    await sync.sync({ pull: true });
    expect(sync.getStatus()).toBe("offline");
    expect(store.getValue(a)).toBe(true);

    api.setOnline(true);
    await sync.sync();
    expect(api.values[a.id]).toBe(true);
    expect(store.getPending()).toEqual({});
    expect(sync.getStatus()).toBe("synced");
  });

  it("sends writes that undo progress first", async () => {
    const store = createStore(memory());
    store.set(a, true, 1);
    store.set(b, true, 2);
    store.set(b, false, 3);
    const api = server();
    await createSync(store, () => "1", api.fetcher).sync();
    expect(api.log).toEqual([
      "GET /api/players/1",
      `PUT /api/players/1/progress/${b.id}`,
      `PUT /api/players/1/progress/${a.id}`,
    ]);
  });

  it("sends an import in one request", async () => {
    const store = createStore(memory());
    store.importValues(allDone([a, b]) as Record<string, boolean>);
    const api = server();
    await createSync(store, () => "1", api.fetcher).sync();
    expect(api.log).toEqual(["GET /api/players/1", "POST /api/players/1/import"]);
    expect(store.getPending()).toEqual({});
  });

  it("sends nothing until a name is picked", async () => {
    const store = createStore(memory());
    const api = server();
    store.set(a, true);
    const sync = createSync(store, () => "", api.fetcher);
    await sync.sync({ pull: true });
    expect(api.log).toEqual([]);
    expect(sync.getStatus()).toBe("local");
    expect(Object.keys(store.getPending())).toHaveLength(1);
  });

  it("never sends one player's unsent edits as another", async () => {
    const store = createStore(memory());
    const api = server();
    let player = "1";
    const sync = createSync(store, () => player, api.fetcher);
    await sync.sync({ pull: true });
    api.setOnline(false);
    store.set(a, true);
    await sync.sync();

    api.setOnline(true);
    api.log.length = 0;
    player = "2";
    await sync.sync({ pull: true });
    expect(api.log).toEqual(["GET /api/players/2", "GET /api/players/2/progress"]);
    expect(store.getPending()).toEqual({});
  });

  it("confirms the player once, not before every edit", async () => {
    const store = createStore(memory());
    const api = server();
    const sync = createSync(store, () => "1", api.fetcher);
    store.set(a, true);
    await sync.sync();
    store.set(b, true);
    await sync.sync();
    expect(api.log.filter((l) => l === "GET /api/players/1")).toHaveLength(1);
  });

  it("lets unsent edits win over pulled values", () => {
    const store = createStore(memory());
    store.set(a, true);
    store.replaceFromServer({ [a.id]: false, [b.id]: true });
    expect(store.getValue(a)).toBe(true);
    expect(store.getValue(b)).toBe(true);
  });
});

describe("filters", () => {
  const list = [groupAt(9), groupAt(18)];

  it("searches group titles and task text, and hides finished groups", () => {
    const store = createStore(memory());
    const show = (patch: Partial<typeof defaultFilters>) =>
      visibleGroups(list, { ...defaultFilters, ...patch }, store.getValue, store.getGroupStats).map(
        (g) => g.row,
      );
    expect(show({ query: "hallowed" })).toEqual([18]);
    expect(show({ query: groupAt(9).children[0].text })).toContain(9);
    expect(show({ status: "complete" })).toEqual([]);
    for (const t of groupAt(9).children) store.set(t, true);
    expect(show({ hideFinished: true })).toEqual([18]);
  });
});
