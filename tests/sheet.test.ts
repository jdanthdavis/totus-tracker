/**
 * Compares the rules engine with scripts/evaluate.py, which evaluates the
 * spreadsheet's own formulas. Regenerate the fixture with `npm run extract`.
 */
import { describe, expect, it } from "vitest";
import { groups, tasks } from "../shared/data";
import { groupStats, xpHours } from "../shared/rules";
import type { Value } from "../shared/types";
import fixture from "./fixtures/sheet-expected.json";

type State = (typeof fixture.states)[number];

describe("matches the spreadsheet", () => {
  it("agreed with the cached values in the file", () => {
    expect(fixture.cachedMismatches).toEqual([]);
  });

  it("keeps task text and hours exactly", () => {
    const rows = fixture.rows as Record<string, { text: string; hours: number | string }>;
    for (const [row, expected] of Object.entries(rows)) {
      const task = tasks.find((t) => t.row === Number(row))!;
      expect(task.text, `row ${row}`).toBe(expected.text);
      if (typeof expected.hours === "number") expect(task.hours, `row ${row}`).toBe(expected.hours);
    }
  });

  it.each(fixture.states.map((s) => [s.name, s] as [string, State]))("state %s", (_name, state) => {
    const inputs = state.inputs as unknown as Record<string, Value>;
    const values = Object.fromEntries(tasks.map((t) => [t.id, inputs[String(t.row)]]));
    const expected = state.groups as Record<string, { finished: boolean; hours: number }>;
    expect(Object.keys(expected)).toHaveLength(groups.length);

    let finished = 0;
    let hours = 0;
    for (const group of groups) {
      const stats = groupStats(group, values);
      expect(
        { finished: stats.finished, hours: stats.completedHours },
        `row ${group.row}`,
      ).toEqual(expected[group.row]);
      finished += Number(stats.finished);
      hours += stats.completedHours;
    }
    // The sheet's own header totals, cells F2 and G2.
    expect({ finished, hours }).toEqual(state.header);

    for (const [row, rowHours] of Object.entries(state.dropdownHours)) {
      const task = tasks.find((t) => t.row === Number(row))!;
      if (task.type !== "dropdown") throw new Error(`row ${row} is not a dropdown`);
      expect(xpHours(task, values[task.id]!), `row ${row}`).toBe(rowHours);
    }
  });
});
