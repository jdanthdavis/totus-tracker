import { beforeEach, describe, expect, it } from "vitest";
import { groups } from "../shared/data";
import { MAX_PROOF_BYTES, MAX_PROOFS_PER_PLAYER, sniffImage } from "../shared/proofs";
import { createProofs } from "../src/app/proofs";
import worker, { type Env } from "../worker/index";
import { createD1 } from "./d1";
import { fakeBucket, groupAt, PNG, taskAt } from "./helpers";
const group = groupAt(9);
const [first, second] = group.children;

let d1: ReturnType<typeof createD1>;
let env: Env;
let stored: Map<string, Uint8Array>;

beforeEach(() => {
  d1 = createD1();
  d1.query("INSERT INTO profiles (id, name, created_at) VALUES (2, 'Bob', 0)");
  const fake = fakeBucket();
  stored = fake.stored;
  env = { TOTUS_DB: d1.db, TOTUS_PROOFS: fake.bucket, ASSETS: {} as Fetcher };
});

const call = (path: string, init?: RequestInit) =>
  worker.fetch(new Request(`https://tracker.test${path}`, init), env, {
    waitUntil: () => {},
  } as unknown as ExecutionContext);

const upload = (
  { player = 1, groupId = group.id, tasks = [first.id], type = "image/png", body = PNG } = {},
) =>
  call(`/api/players/${player}/proofs?group=${groupId}&tasks=${tasks.join(",")}`, {
    method: "POST",
    headers: { "content-type": type },
    body: body as BodyInit,
  });

const list = async (player = 1) =>
  ((await (await call(`/api/players/${player}/proofs`)).json()) as { proofs: { id: number }[] })
    .proofs;

describe("image check", () => {
  it("recognizes the three accepted types by their bytes", () => {
    expect(sniffImage(PNG)).toBe("image/png");
    expect(sniffImage(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe("image/jpeg");
    expect(sniffImage(new TextEncoder().encode("RIFF0000WEBP"))).toBe("image/webp");
    expect(sniffImage(new TextEncoder().encode("<svg></svg>"))).toBeNull();
  });
});

describe("proof API", () => {
  it("stores one screenshot covering several tasks and serves it back", async () => {
    const response = await upload({ tasks: [first.id, second.id] });
    expect(response.status).toBe(201);
    expect(await list()).toMatchObject([
      { id: 1, groupId: group.id, taskIds: [first.id, second.id] },
    ]);
    expect(await list(2)).toEqual([]);

    const image = await call("/api/proofs/1");
    expect(image.headers.get("content-type")).toBe("image/png");
    expect(image.headers.get("x-content-type-options")).toBe("nosniff");
    expect(new Uint8Array(await image.arrayBuffer())).toEqual(PNG);
  });

  it("completes exactly what the screenshot shows", async () => {
    const response = await upload({ tasks: [first.id, second.id] });
    expect(await response.json()).toMatchObject({ values: { [first.id]: true, [second.id]: true } });
    expect(d1.query("SELECT task_id FROM progress")).toHaveLength(2);
  });

  it.each([
    ["a count without a number", taskAt(1058).id],
    ["a count of zero", `${taskAt(1058).id}:0`],
    ["a level that does not exist", `${taskAt(1164).id}:15M`],
    ["a checkbox with a value", `${first.id}:true`],
  ])("refuses %s", async (_name, claim) => {
    const owner = groups.find((g) => g.children.some((t) => claim.startsWith(t.id)))!;
    expect((await upload({ groupId: owner.id, tasks: [claim] })).status).toBe(400);
    expect(d1.query("SELECT * FROM progress")).toEqual([]);
  });

  it.each([
    ["a type a web form can send", { type: "text/plain" }, 415],
    ["an SVG", { type: "image/svg+xml" }, 415],
    ["bytes that are not the claimed image", { type: "image/jpeg" }, 400],
    ["no tasks", { tasks: [] }, 400],
    ["a task from another group", { tasks: [groupAt(18).children[0].id] }, 400],
    ["an unknown group", { groupId: "g_nope" }, 404],
    ["an oversized image", { body: new Uint8Array(MAX_PROOF_BYTES + 1) }, 413],
    ["a player who does not exist", { player: 99 }, 410],
  ])("refuses %s", async (_name, options, status) => {
    expect((await upload(options)).status).toBe(status);
    expect(stored.size).toBe(0);
    expect(d1.query("SELECT * FROM proofs")).toEqual([]);
  });

  it("stops at the limit without keeping the image", async () => {
    d1.query(
      `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${MAX_PROOFS_PER_PLAYER})
       INSERT INTO proofs (profile_id, group_id, task_ids, object_key, content_type, size, created_at)
       SELECT 1, 'g', '[]', 'k' || i, 'image/png', 1, 0 FROM n`,
    );
    expect((await upload()).status).toBe(409);
    expect(stored.size).toBe(0);
    expect((await upload({ player: 2 })).status).toBe(201);
  });

  it("hides a removed screenshot but keeps the image", async () => {
    await upload();
    expect((await call("/api/players/2/proofs/1", { method: "DELETE" })).status).toBe(404);
    expect((await call("/api/players/1/proofs/1", { method: "DELETE" })).status).toBe(200);
    expect(await list()).toEqual([]);
    expect((await call("/api/proofs/1")).status).toBe(404);
    expect(stored.size).toBe(1);
  });

  it("stops serving a removed player's screenshots", async () => {
    await upload({ player: 2 });
    d1.query("UPDATE profiles SET removed = 1 WHERE id = 2");
    expect((await call("/api/proofs/1")).status).toBe(404);
  });
});

describe("proofs in the browser", () => {
  const api = () => createProofs(((path: string, init?: RequestInit) => call(path, init)) as typeof fetch);
  const image = new Blob([PNG], { type: "image/png" });

  it("lists, uploads and removes, keeping unchanged groups stable", async () => {
    const proofs = api();
    await proofs.load(1);
    const other = proofs.forGroup(1, groupAt(18).id);
    expect(await proofs.upload(1, group.id, [first.id], image)).toEqual({
      values: { [first.id]: true },
    });
    expect(proofs.forGroup(1, group.id)).toHaveLength(1);
    expect(proofs.forGroup(1, group.id)).toBe(proofs.forGroup(1, group.id));
    expect(proofs.forGroup(1, groupAt(18).id)).toEqual(other);
    expect(await proofs.remove(1, 1)).toEqual({ values: { [first.id]: false } });
    expect(proofs.forGroup(1, group.id)).toEqual([]);
  });

  it("reports why an upload failed", async () => {
    expect(await api().upload(99, group.id, [first.id], image)).toEqual({ error: "No such player" });
  });
});
