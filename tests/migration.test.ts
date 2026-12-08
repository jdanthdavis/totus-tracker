import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";

describe("the clean start for required proof", () => {
  it("clears progress and events, hides screenshots and keeps players", () => {
    const db = new DatabaseSync(":memory:");
    const folder = new URL("../migrations/", import.meta.url);
    const run = (file: string) => db.exec(readFileSync(new URL(file, folder), "utf8"));
    const files = readdirSync(folder).sort();
    files.filter((f) => f < "0005").forEach(run);
    db.exec(`
      INSERT INTO progress VALUES (1, 't', 'true', 1);
      INSERT INTO events (profile_id, kind, ref_id, created_at) VALUES (1, 'group_finished', 'g', 1);
      INSERT INTO proofs (profile_id, group_id, task_ids, object_key, content_type, size, created_at)
        VALUES (1, 'g', '["t"]', 'k', 'image/png', 1, 1);
    `);
    files.filter((f) => f.startsWith("0005")).forEach(run);

    const count = (sql: string) => (db.prepare(`SELECT count(*) AS n FROM ${sql}`).get() as { n: number }).n;
    expect(count("progress")).toBe(0);
    expect(count("events")).toBe(0);
    expect(count("profiles")).toBe(1);
    expect(count("proofs")).toBe(1);
    expect(count("proofs WHERE removed_at IS NULL")).toBe(0);
  });
});
