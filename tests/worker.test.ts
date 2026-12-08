import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { categories } from "../shared/data";
import { makeBackup } from "../shared/transfer";
import type { Task, Value } from "../shared/types";
import worker, { type Env } from "../worker/index";
import { createD1 } from "./d1";
import { allDone, done, groupAt, taskAt } from "./helpers";

const WEBHOOK = "https://discord.invalid/api/webhooks/test";

let d1: ReturnType<typeof createD1>;
let env: Env;
let posts: string[];
let discordStatus: number;
let background: Promise<unknown>[];

beforeEach(() => {
  d1 = createD1();
  env = {
    TOTUS_DB: d1.db,
    TOTUS_PROOFS: {} as R2Bucket,
    ASSETS: { fetch: async () => new Response("asset") } as unknown as Fetcher,
    DISCORD_WEBHOOK_URL: WEBHOOK,
    DISCORD_ENABLED: "true",
  };
  // Player 1 comes from the first migration.
  d1.query("UPDATE profiles SET name = 'Alice', announce = 1");
  d1.query("INSERT INTO profiles (id, name, created_at) VALUES (2, 'Bob', 0)");
  posts = [];
  discordStatus = 204;
  background = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    expect(url).toBe(WEBHOOK);
    if (discordStatus < 300) posts.push(JSON.parse(String(init.body)).content);
    return new Response(null, { status: discordStatus });
  });
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const ALICE = 1;
const BOB = 2;

async function call(path: string, method = "GET", body?: unknown, type = "application/json") {
  const request = new Request(`https://tracker.test${path}`, {
    method,
    headers: body === undefined ? {} : { "content-type": type },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const ctx = { waitUntil: (p: Promise<unknown>) => void background.push(p) };
  const response = await worker.fetch(request, env, ctx as unknown as ExecutionContext);
  await Promise.all(background);
  return response;
}
const as = (id: number, path: string, method = "GET", body?: unknown) =>
  call(`/api/players/${id}${path}`, method, body);
const put = (task: Task, value: Value, updatedAt?: number, id = ALICE) =>
  as(id, `/progress/${task.id}`, "PUT", { value, updatedAt });
const finish = async (tasks: Task[]) => {
  for (const task of tasks) await put(task, done(task));
};

describe("players", () => {
  const task = taskAt(10);
  const everyone = async () =>
    (await (await call("/api/players")).json()) as {
      players: { id: number; name: string; values: Record<string, Value> }[];
    };
  const names = async () => (await everyone()).players.map((p) => p.name);

  it("lists everyone without needing a password", async () => {
    await put(task, true);
    expect(await everyone()).toEqual({
      players: [
        { id: 1, name: "Alice", values: { [task.id]: true } },
        { id: 2, name: "Bob", values: {} },
      ],
    });
  });

  it("writes only to the player named in the address", async () => {
    await put(task, true);
    await put(task, false, undefined, BOB);
    await as(BOB, "/import", "POST", makeBackup({}));
    const [alice, bob] = (await everyone()).players;
    expect(alice.values).toEqual({ [task.id]: true });
    expect(bob.values[task.id]).toBe(false);
  });

  it("lets someone add themselves, with posts off", async () => {
    const response = await call("/api/players", "POST", { name: "Cara Lee" });
    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({ id: 3, name: "Cara Lee", announce: false });
    expect(await names()).toEqual(["Alice", "Bob", "Cara Lee"]);
  });

  it.each(["alice", "", " Dee", "x".repeat(25), "**bold**", 7])("refuses the name %j", async (name) => {
    const response = await call("/api/players", "POST", { name });
    expect([400, 409]).toContain(response.status);
    expect(await names()).toEqual(["Alice", "Bob"]);
  });

  it("stops adding at the limit", async () => {
    for (let i = 3; i <= 30; i += 1) await call("/api/players", "POST", { name: `p${i}` });
    expect((await call("/api/players", "POST", { name: "extra" })).status).toBe(409);
  });

  it("hides a removed player, refuses writes and never reuses the id", async () => {
    d1.query("UPDATE profiles SET removed = 1 WHERE id = 2");
    expect(await names()).toEqual(["Alice"]);
    expect((await put(task, true, undefined, BOB)).status).toBe(410);
    const added = await (await call("/api/players", "POST", { name: "Bob" })).json();
    expect(added).toMatchObject({ id: 3 });
  });

  it("stores the Discord choice", async () => {
    await as(BOB, "", "PUT", { announce: true });
    expect(await (await as(BOB, "")).json()).toEqual({ id: 2, name: "Bob", announce: true });
    expect((await as(BOB, "", "PUT", { announce: "yes" })).status).toBe(400);
  });

  it("ignores writes another website could forge", async () => {
    for (const path of ["/api/players", "/api/players/1/import"]) {
      expect((await call(path, "POST", { name: "Eve" }, "text/plain")).status).toBe(415);
    }
    expect(await names()).toEqual(["Alice", "Bob"]);
  });

  it("serves the app itself", async () => {
    expect(await (await call("/")).text()).toBe("asset");
  });
});

describe("progress API", () => {
  const task = taskAt(10);

  it("writes one task and reads it back", async () => {
    await put(task, true);
    await put(taskAt(11), true);
    await put(task, false);
    const body = await (await as(ALICE, "/progress")).json();
    expect(body).toEqual({ values: { [task.id]: false, [taskAt(11).id]: true } });
  });

  it("validates the task and value", async () => {
    expect((await as(ALICE, "/progress/t_nope", "PUT", { value: true })).status).toBe(404);
    expect((await put(task, "yes")).status).toBe(400);
    expect((await put(taskAt(1058), -1)).status).toBe(400);
    expect((await put(taskAt(1164), "15M")).status).toBe(400);
  });

  it("ignores an edit older than the stored one", async () => {
    await put(task, true, 2000);
    const response = await (await put(task, false, 1000)).json();
    expect(response).toMatchObject({ value: true, applied: false });
  });

  it("exports a full snapshot", async () => {
    await put(task, true);
    const backup = (await (await as(ALICE, "/export")).json()) as ReturnType<typeof makeBackup>;
    expect(Object.keys(backup.values)).toHaveLength(1106);
    expect(backup.values[task.id]).toBe(true);
  });
});

describe("Discord", () => {
  const group = groupAt(97); // two tasks

  it("posts once when a group becomes finished, never per task", async () => {
    await put(group.children[0], true);
    expect(posts).toEqual([]);
    await put(group.children[1], true);
    expect(posts).toHaveLength(1);
    expect(posts[0]).toContain(group.title);
    expect(posts[0]).toContain("skilling equipment & perks");
    expect(posts[0]).toMatch(/Points: [\d.]+\/100/);

    await put(group.children[1], false);
    await put(group.children[1], true);
    expect(posts).toHaveLength(1);
    expect(d1.query("SELECT kind, ref_id FROM events")).toEqual([
      { kind: "group_finished", ref_id: group.id },
    ]);
  });

  it("posts when a category reaches 100%", async () => {
    const log = categories.find((c) => c.name === "collection log entries")!;
    await finish(log.groups.flatMap((g) => g.children));
    expect(posts).toHaveLength(2);
    expect(posts[1]).toContain("completed a category: collection log entries");
  });

  it("records but does not post while disabled, including later", async () => {
    env.DISCORD_ENABLED = "false";
    await finish(group.children);
    env.DISCORD_ENABLED = "true";
    await put(group.children[0], false);
    await put(group.children[0], true);
    expect(posts).toEqual([]);
    expect(d1.query("SELECT * FROM events")).toHaveLength(1);
  });

  it("names the player and records each player separately", async () => {
    await finish(group.children);
    expect(posts[0]).toContain("**Alice**");
    await as(BOB, "", "PUT", { announce: true });
    for (const t of group.children) {
      await put(t, true, undefined, BOB);
    }
    expect(posts).toHaveLength(2);
    expect(posts[1]).toContain("**Bob**");
  });

  it("stays quiet for a player who has posts off, then and afterwards", async () => {
    for (const t of group.children) {
      await put(t, true, undefined, BOB);
    }
    await as(BOB, "", "PUT", { announce: true });
    await put(group.children[0], true, undefined, BOB);
    expect(posts).toEqual([]);
  });

  it("allows a retry after a failed post", async () => {
    discordStatus = 500;
    await finish(group.children);
    expect(d1.query("SELECT * FROM events")).toEqual([]);
    discordStatus = 204;
    await put(group.children[0], false);
    await put(group.children[0], true);
    expect(posts).toHaveLength(1);
  });

  it("never posts for an import, then or afterwards", async () => {
    const backup = makeBackup(allDone(group.children));
    const response = await as(ALICE, "/import", "POST", backup);
    expect(await response.json()).toEqual({ imported: 1106, skipped: 0 });
    await put(group.children[0], false);
    await put(group.children[0], true);
    expect(posts).toEqual([]);
  });
});

describe("import", () => {
  it("upserts only what the file holds and respects newer edits", async () => {
    await put(taskAt(10), true, 5000);
    await put(taskAt(11), true, 5000);
    const partial = { ...makeBackup({}), values: { [taskAt(10).id]: false }, updatedAt: 1000 };
    await as(ALICE, "/import", "POST", partial);
    const body = await (await as(ALICE, "/progress")).json();
    expect(body).toEqual({ values: { [taskAt(10).id]: true, [taskAt(11).id]: true } });
  });

  it("rejects a file that is not a backup", async () => {
    expect((await as(ALICE, "/import", "POST", { values: {} })).status).toBe(400);
  });
});
