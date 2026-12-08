/** Just enough of the D1 API over Node's SQLite to run the Worker in tests. */
import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

export function createD1() {
  const sqlite = new DatabaseSync(":memory:");
  const migrations = new URL("../migrations/", import.meta.url);
  for (const file of readdirSync(migrations).sort()) {
    sqlite.exec(readFileSync(new URL(file, migrations), "utf8"));
  }

  const prepare = (sql: string) => {
    let args: (string | number)[] = [];
    // node:sqlite binds ?1-style placeholders by name.
    const named = () => Object.fromEntries(args.map((v, i) => [`?${i + 1}`, v]));
    const statement = {
      bind(...values: (string | number)[]) {
        args = values;
        return statement;
      },
      async run() {
        const result = sqlite.prepare(sql).run(named());
        return { meta: { changes: Number(result.changes) } };
      },
      async all() {
        return { results: sqlite.prepare(sql).all(named()) };
      },
      async first() {
        return sqlite.prepare(sql).get(named()) ?? null;
      },
    };
    return statement;
  };

  return {
    db: { prepare } as unknown as D1Database,
    query: (sql: string) => sqlite.prepare(sql).all() as Record<string, unknown>[],
  };
}
