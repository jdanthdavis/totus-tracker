import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { categories } from "../shared/data";
import { makeBackup } from "../shared/transfer";
import type { Task, Value } from "../shared/types";
import worker, { type Env } from "../worker/index";
import { createD1 } from "./d1";
import { done, fakeBucket, PNG, groupAt, proofRequest, taskAt } from "./helpers";

const WEBHOOK = "https://discord.invalid/api/webhooks/test";

let d1: ReturnType<typeof createD1>;
let env: Env;
let posts: string[];
let files: (File | null)[];
let discordStatus: number;
let background: Promise<unknown>[];

beforeEach(() => {
  d1 = createD1();
  env = {
    TOTUS_DB: d1.db,
    TOTUS_PROOFS: fakeBucket().bucket,
    ASSETS: { fetch: async () => new Response("asset") } as unknown as Fetcher,
    DISCORD_WEBHOOK_URL: WEBHOOK,
    DISCORD_ENABLED: "true",
  };
  // Player 1 comes from the first migration.
  d1.query("UPDATE profiles SET name = 'Alice', announce = 1");
  d1.query("INSERT INTO profiles (id, name, created_at) VALUES (2, 'Bob', 0)");
  posts = [];
  files = [];
  discordStatus = 204;
  background = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    expect(url).toBe(WEBHOOK);
    if (discordStatus < 300) {
      const form = init.body instanceof FormData ? init.body : null;
      const message = String(form ? form.get("payload_json") : init.body);
      expect(JSON.parse(message).allowed_mentions).toEqual({ parse: [] });
      posts.push(JSON.parse(message).content);
      files.push((form?.get("files[0]") as File | undefined) ?? null);
    }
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
/** Completes a task the only way there is: by uploading proof. */
async function prove(task: Task, value: Value = done(task), id = ALICE, updatedAt?: number) {
  const { path, init } = proofRequest(id, task, value, updatedAt);
  const ctx = { waitUntil: (p: Promise<unknown>) => void background.push(p) };
  const request = new Request(`https://tracker.test${path}`, init);
  const response = await worker.fetch(request, env, ctx as unknown as ExecutionContext);
  await Promise.all(background);
  return response;
}
const finish = async (tasks: Task[], id = ALICE) => {
  for (const task of tasks) await prove(task, done(task), id);
};
const stored = async (id = ALICE) =>
  ((await (await as(id, "/progress")).json()) as { values: Record<string, Value> }).values;

describe("players", () => {
  const task = taskAt(10);
  const everyone = async () =>
    (await (await call("/api/players")).json()) as {
      players: { id: number; name: string; values: Record<string, Value> }[];
    };
  const names = async () => (await everyone()).players.map((p) => p.name);

  it("lists everyone without needing a password", async () => {
    await prove(task);
    expect(await everyone()).toEqual({
      players: [
        { id: 1, name: "Alice", values: { [task.id]: true } },
        { id: 2, name: "Bob", values: {} },
      ],
    });
  });

  it("writes only to the player named in the address", async () => {
    await prove(task);
    await put(task, false, undefined, BOB);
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
    for (const path of ["/api/players", "/api/players/1/proofs"]) {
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

  it("will not complete a task without proof", async () => {
    const response = await (await put(task, true)).json();
    expect(response).toEqual({ taskId: task.id, value: false, applied: false });
    expect(await stored()).toEqual({});
  });

  it("will not raise a level or count without proof", async () => {
    const count = taskAt(1058);
    const skill = taskAt(1164);
    if (skill.type !== "dropdown") throw new Error("expected a dropdown");
    await prove(count, 10);
    await prove(skill, skill.options[1]);
    await put(count, 11);
    await put(skill, skill.options[2]);
    expect(await stored()).toEqual({ [count.id]: 10, [skill.id]: skill.options[1] });
    await put(count, 4);
    expect((await stored())[count.id]).toBe(4);
  });

  it("takes a task back freely, and needs proof to complete it again", async () => {
    await prove(task);
    await prove(taskAt(11));
    await put(task, false);
    await put(task, true);
    expect(await stored()).toEqual({ [task.id]: false, [taskAt(11).id]: true });
  });

  it("no longer imports backups", async () => {
    expect((await as(ALICE, "/import", "POST", makeBackup({}))).status).toBe(404);
  });

  it("validates the task and value", async () => {
    expect((await as(ALICE, "/progress/t_nope", "PUT", { value: true })).status).toBe(404);
    expect((await put(task, "yes")).status).toBe(400);
    expect((await put(taskAt(1058), -1)).status).toBe(400);
    expect((await put(taskAt(1164), "15M")).status).toBe(400);
  });

  it("ignores an edit older than the proof", async () => {
    await prove(task, true, ALICE, 2000);
    const response = await (await put(task, false, 1000)).json();
    expect(response).toMatchObject({ value: true, applied: false });
  });

  it("exports a full snapshot", async () => {
    await prove(task);
    const backup = (await (await as(ALICE, "/export")).json()) as ReturnType<typeof makeBackup>;
    expect(Object.keys(backup.values)).toHaveLength(1106);
    expect(backup.values[task.id]).toBe(true);
  });
});

describe("removing proof", () => {
  const task = taskAt(10);
  const remove = (proofId: number) => as(ALICE, `/proofs/${proofId}`, "DELETE");

  it("makes a task incomplete only when no other screenshot shows it", async () => {
    await prove(task);
    await prove(task);
    expect(await (await remove(1)).json()).toEqual({ removed: 1, values: {} });
    expect((await stored())[task.id]).toBe(true);
    expect(await (await remove(2)).json()).toEqual({ removed: 2, values: { [task.id]: false } });
    expect((await stored())[task.id]).toBe(false);
  });

  it("drops a count to what the other screenshots show", async () => {
    const count = taskAt(1058);
    await prove(count, 100);
    await prove(count, 500);
    await prove(count, 300);
    expect((await stored())[count.id]).toBe(500);
    await remove(2);
    expect((await stored())[count.id]).toBe(300);
  });
});

describe("Discord", () => {
  const group = groupAt(97); // two tasks

  it("posts once when a group becomes finished, never per task", async () => {
    await prove(group.children[0]);
    expect(posts).toEqual([]);
    await prove(group.children[1]);
    expect(posts).toHaveLength(1);
    expect(posts[0]).toContain(group.title);
    expect(posts[0]).toContain("skilling equipment & perks");
    expect(posts[0]).toMatch(/Points: [\d.]+\/100/);

    await put(group.children[1], false);
    await prove(group.children[1]);
    expect(posts).toHaveLength(1);
    expect(d1.query("SELECT kind, ref_id FROM events")).toEqual([
      { kind: "group_finished", ref_id: group.id },
    ]);
  });

  it("attaches the screenshot that finished the group", async () => {
    await finish(group.children);
    expect(files).toHaveLength(1);
    expect(files[0]!.name).toBe("proof.png");
    expect(files[0]!.type).toBe("image/png");
    expect(new Uint8Array(await files[0]!.arrayBuffer())).toEqual(PNG);
  });

  it("keeps a name from being read as formatting", async () => {
    d1.query("UPDATE profiles SET name = '_Al_' WHERE id = 1");
    await finish(group.children);
    expect(posts[0]).toContain(String.raw`**\_Al\_**`);
  });

  it("posts when a category reaches 100%", async () => {
    const log = categories.find((c) => c.name === "collection log entries")!;
    await finish(log.groups.flatMap((g) => g.children));
    expect(posts).toHaveLength(2);
    expect(posts[1]).toContain("completed a category: collection log entries");
    expect(files.map(Boolean)).toEqual([true, false]);
  });

  it("records but does not post while disabled, including later", async () => {
    env.DISCORD_ENABLED = "false";
    await finish(group.children);
    env.DISCORD_ENABLED = "true";
    await prove(group.children[0]);
    expect(posts).toEqual([]);
    expect(d1.query("SELECT * FROM events")).toHaveLength(1);
  });

  it("names the player and records each player separately", async () => {
    await finish(group.children);
    expect(posts[0]).toContain("**Alice**");
    await as(BOB, "", "PUT", { announce: true });
    await finish(group.children, BOB);
    expect(posts).toHaveLength(2);
    expect(posts[1]).toContain("**Bob**");
  });

  it("stays quiet for a player who has posts off, then and afterwards", async () => {
    await finish(group.children, BOB);
    await as(BOB, "", "PUT", { announce: true });
    await prove(group.children[0], true, BOB);
    expect(posts).toEqual([]);
  });

  it("allows a retry after a failed post", async () => {
    discordStatus = 500;
    await finish(group.children);
    expect(d1.query("SELECT * FROM events")).toEqual([]);
    discordStatus = 204;
    await prove(group.children[0]);
    expect(posts).toHaveLength(1);
  });
});
