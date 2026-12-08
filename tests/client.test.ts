import { ago, ordinal } from "../src/app/format";
import { fitting } from "../src/app/planner";
import { describe, expect, it } from "vitest";
import { buildClaims, initialPicks } from "../src/app/claims";
import { defaultFilters, visibleGroups } from "../src/app/filters";
import { createSession } from "../src/app/session";
import { createStore } from "../src/app/store";
import { createSync } from "../src/app/sync";
import { groupAt, taskAt } from "./helpers";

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
    store.confirm({ [a.id]: true });
    expect(store.getGroupStats(groupAt(9))).not.toBe(before);
    expect(store.getGroupStats(groupAt(18))).toBe(other);
    expect(createStore(storage).getValue(a)).toBe(true);
  });

  it("only takes progress away by itself", () => {
    const store = createStore(memory());
    store.set(a, true);
    expect(store.getValue(a)).toBe(false);
    expect(store.getPending()).toEqual({});
  });

  it("survives a corrupt cache", () => {
    const storage = memory();
    storage.setItem("totus.cache.v2", "{nope");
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

/** A store whose tasks were completed by proof, ready to be taken back. */
function proven(...tasks: (typeof a)[]) {
  const store = createStore(memory());
  store.confirm(Object.fromEntries(tasks.map((t) => [t.id, true])));
  return store;
}

describe("sync", () => {
  it("keeps edits while offline and sends them on reconnect", async () => {
    const store = proven(a);
    const api = server();
    const sync = createSync(store, () => "1", api.fetcher);
    api.setOnline(false);
    store.set(a, false);
    await sync.sync({ pull: true });
    expect(sync.getStatus()).toBe("offline");
    expect(store.getValue(a)).toBe(false);

    api.setOnline(true);
    await sync.sync();
    expect(api.values[a.id]).toBe(false);
    expect(store.getPending()).toEqual({});
    expect(sync.getStatus()).toBe("synced");
  });

  it("does not let a pull that started before an upload undo it", async () => {
    const store = createStore(memory());
    const api = server();
    let pulls = 0;
    const fetcher = (async (path: string, init?: RequestInit) => {
      if (!path.endsWith("/progress")) return api.fetcher(path, init);
      if (++pulls > 1) return Response.json({ values: { [a.id]: true } });
      // An upload lands while the first, now outdated, answer is on its way.
      store.confirm({ [a.id]: true });
      return Response.json({ values: {} });
    }) as typeof fetch;
    await createSync(store, () => "1", fetcher).sync({ pull: true });
    expect(pulls).toBe(2);
    expect(store.getValue(a)).toBe(true);
  });

  it("sends nothing until a name is picked", async () => {
    const store = proven(a);
    const api = server();
    store.set(a, false);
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
    store.confirm({ [a.id]: true });
    store.set(a, false);
    await sync.sync();

    api.setOnline(true);
    api.log.length = 0;
    player = "2";
    await sync.sync({ pull: true });
    expect(api.log).toEqual(["GET /api/players/2", "GET /api/players/2/progress"]);
    expect(store.getPending()).toEqual({});
  });

  it("confirms the player once, not before every edit", async () => {
    const store = proven(a, b);
    const api = server();
    const sync = createSync(store, () => "1", api.fetcher);
    store.set(a, false);
    await sync.sync();
    store.set(b, false);
    await sync.sync();
    expect(api.log.filter((l) => l === "GET /api/players/1")).toHaveLength(1);
  });

  it("lets unsent edits win over pulled values", () => {
    const store = proven(a);
    store.set(a, false);
    store.replaceFromServer({ [a.id]: true, [b.id]: true });
    expect(store.getValue(a)).toBe(false);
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
    store.confirm(Object.fromEntries(groupAt(9).children.map((t) => [t.id, true])));
    expect(show({ hideFinished: true })).toEqual([18]);
  });
});

describe("what an upload claims", () => {
  const boxes = groupAt(9);
  const [first, second] = boxes.children;
  const mixed = groupAt(1048); // checkboxes plus the collection log count

  it("starts with the unproven checkboxes, or all once everything is proven", () => {
    expect(initialPicks(boxes, {}).size).toBe(boxes.children.length);
    expect(initialPicks(boxes, { [first.id]: true }).has(first.id)).toBe(false);
    const all = Object.fromEntries(boxes.children.map((t) => [t.id, true]));
    expect(initialPicks(boxes, all).size).toBe(boxes.children.length);
  });

  it("starts with just the task asked for", () => {
    expect([...initialPicks(boxes, {}, second.id)]).toEqual([second.id]);
  });

  it("starts empty where a heading also holds a count", () => {
    expect(mixed.children.some((t) => t.type === "number")).toBe(true);
    expect(initialPicks(mixed, {}).size).toBe(0);
  });

  it("states levels and counts only when given", () => {
    const count = taskAt(1058);
    expect(buildClaims(mixed, new Set(), { [count.id]: "0" })).toEqual([]);
    expect(buildClaims(mixed, new Set(), { [count.id]: "12" })).toEqual([`${count.id}:12`]);
  });
});

describe("planner and wording", () => {
  const hours: Record<string, number> = { a: 0.5, b: 1, c: 2 };

  it("keeps the shortest tasks that fit the time", () => {
    expect(fitting(["a", "b", "c"], (id) => hours[id], 3)).toEqual(["a", "b"]);
    expect(fitting(["a", "b", "c"], (id) => hours[id], 4)).toEqual(["a", "b", "c"]);
    expect(fitting(["c"], (id) => hours[id], 1)).toEqual([]);
  });

  it("words places and ages", () => {
    expect([1, 2, 3, 4, 11, 12, 13, 21].map(ordinal).join(" ")).toBe("1st 2nd 3rd 4th 11th 12th 13th 21st");
    expect(ago(0, 30_000)).toBe("just now");
    expect(ago(0, 60_000)).toBe("1 minute ago");
    expect(ago(0, 3 * 86_400_000)).toBe("3 days ago");
  });
});
