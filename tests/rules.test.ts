import { describe, expect, it } from "vitest";
import { categories, groups, tasks } from "../shared/data";
import { categoryStats, groupStats, xpHours } from "../shared/rules";
import { categoryPoints } from "../shared/scoring";
import { makeBackup, parseBackup } from "../shared/transfer";
import type { DropdownTask } from "../shared/types";
import { allDone, groupAt, taskAt } from "./helpers";

describe("default group rule", () => {
  const group = groupAt(9);

  it("counts only checked hours until every child is checked", () => {
    const withHours = group.children.find((t) => t.hours > 0)!;
    const stats = groupStats(group, { [withHours.id]: true });
    expect(stats).toMatchObject({ finished: false, completedTasks: 1, completedHours: withHours.hours });
  });

  it("is finished with all hours when every child is checked", () => {
    const stats = groupStats(group, allDone(group.children));
    expect(stats.finished).toBe(true);
    expect(stats.completedHours).toBe(stats.totalHours);
  });
});

describe("row 1048, collection log", () => {
  const group = groupAt(1048);
  const slots = taskAt(1058);

  it("has nine checkboxes and a number with target 1717", () => {
    expect(group.children.map((t) => t.type)).toEqual([...Array(9).fill("checkbox"), "number"]);
    expect(slots).toMatchObject({ type: "number", target: 1717 });
  });

  it.each([
    [1716, false],
    [1717, true],
    [1718, false],
  ])("with every box checked and %i slots, finished is %s", (count, finished) => {
    const values = { ...allDone(group.children), [slots.id]: count };
    expect(groupStats(group, values).finished).toBe(finished);
  });

  it("is unfinished if a box is missing", () => {
    const values = { ...allDone(group.children), [group.children[0].id]: false };
    expect(groupStats(group, values).finished).toBe(false);
  });
});

describe("row 1159, XP trackers", () => {
  const group = groupAt(1159);
  const box = taskAt(1160);
  const skills = group.children.filter((t): t is DropdownTask => t.type === "dropdown");
  const skill = (name: string) => skills.find((t) => t.skill === name)!;

  it("has one checkbox and 24 skills", () => {
    expect(skills).toHaveLength(24);
    expect(skills[0].options).toHaveLength(20);
  });

  it("reads each skill's constant from the sheet", () => {
    const k = Object.fromEntries(skills.map((t) => [t.skill, t.hours]));
    expect(k).toMatchObject({
      hitpoints: 1, prayer: 61, cooking: 190, woodcutting: 780, fishing: 1099,
      agility: 1650, mining: 1442, slayer: 1390, magic: 1,
      attack: 0, defence: 0, strength: 0, ranged: 0,
    });
    expect(skill("attack").xp).toBeUndefined();
    expect(skill("magic").xp).toBeDefined();
  });

  it("gives exactly k hours at 200M despite floating point", () => {
    for (const t of skills) expect(xpHours(t, "200M")).toBe(t.hours);
  });

  it("gives 0 under 20M and rounds down in between", () => {
    expect(xpHours(skill("agility"), "Under 20M")).toBe(0);
    expect(xpHours(skill("agility"), "20M")).toBe(61); // 1650 * 6965569 / 186965569 = 61.47
  });

  it("needs the checkbox and every skill at 200M", () => {
    const values = allDone(group.children);
    expect(groupStats(group, values).finished).toBe(true);
    expect(groupStats(group, { ...values, [box.id]: false }).finished).toBe(false);
    expect(groupStats(group, { ...values, [skills[3].id]: "190M" }).finished).toBe(false);
  });

  it("counts dropdown hours before the group is finished", () => {
    const stats = groupStats(group, { [skill("cooking").id]: "200M" });
    expect(stats).toMatchObject({ finished: false, completedHours: 190, totalHours: 10381 });
  });
});

describe("fixed-value (standalone) items", () => {
  it.each([
    [128, 1], [129, 5], [160, 0], [218, 523], [388, 22], [430, 1],
    [453, 0], [465, 30], [472, 15], [473, 0], [615, 9], [946, 10],
  ])("row %i is worth %i hours once checked", (row, hours) => {
    const item = groupAt(row);
    expect(item.kind).toBe("standalone");
    expect(groupStats(item, {})).toMatchObject({ finished: false, completedHours: 0, totalHours: hours });
    expect(groupStats(item, allDone(item.children))).toMatchObject({ finished: true, completedHours: hours });
  });
});

describe("irregular hours formulas", () => {
  const ids = (row: number) => taskAt(row).id;
  const rule = (row: number) => {
    const r = groupAt(row).hoursRule;
    if (r.type !== "sum") throw new Error("expected a sum rule");
    return r;
  };

  it("rows 32 and 114 hold a plain 0", () => {
    expect(groupAt(32).hoursRule).toEqual({ type: "constant", hours: 0 });
    expect(groupAt(114).hoursRule).toEqual({ type: "constant", hours: 0 });
  });

  it("row 210 leaves rows 211 and 212 out of its hours but not its completion", () => {
    expect(rule(210).finished).not.toContain(ids(211));
    expect(rule(210).partial).not.toContain(ids(212));
    const values = { ...allDone(groupAt(210).children), [ids(211)]: false };
    expect(groupStats(groupAt(210), values).finished).toBe(false);
  });

  it("row 868 leaves row 883 out of the partial sum only", () => {
    expect(rule(868).finished).toContain(ids(883));
    expect(rule(868).partial).not.toContain(ids(883));
  });
});

describe("data totals", () => {
  it("has the counts found in the sheet", () => {
    expect(groups.filter((g) => g.kind === "group")).toHaveLength(88);
    expect(groups).toHaveLength(100);
    expect(tasks).toHaveLength(1106);
    expect(new Set(tasks.map((t) => t.id)).size).toBe(1106);
    expect(tasks.reduce((sum, t) => sum + t.hours, 0)).toBe(20595);
    expect(categories.reduce((sum, c) => sum + c.points, 0)).toBe(100);
  });

  it("has as many headings per category as the category's weight", () => {
    for (const c of categories) expect(c.groups).toHaveLength(c.points);
  });
});

describe("scoring", () => {
  const everything = allDone(tasks);

  it.each(["tasks", "hours", "groups"] as const)("goes from 0 to 100 by %s", (mode) => {
    const total = (values: Record<string, unknown>) =>
      categories.reduce(
        (sum, c) => sum + categoryPoints(c.points, categoryStats(c, values as never), mode),
        0,
      );
    expect(total({})).toBe(0);
    expect(total(everything)).toBeCloseTo(100, 9);
  });

  it("falls back to task count for a category without hours", () => {
    const log = categories.find((c) => c.name === "collection log entries")!;
    const first = log.groups[0].children[0];
    const stats = categoryStats(log, { [first.id]: true });
    expect(stats.totalHours).toBe(0);
    expect(categoryPoints(log.points, stats, "hours")).toBeCloseTo(0.1, 9);
  });
});

describe("backup format", () => {
  it("round-trips a full snapshot and skips junk", () => {
    const first = tasks[0];
    const backup = makeBackup({ [first.id]: true });
    expect(Object.keys(backup.values)).toHaveLength(1106);
    backup.values.t_unknown = true;
    backup.values[taskAt(1058).id] = -1;
    const parsed = parseBackup(JSON.parse(JSON.stringify(backup)));
    expect(parsed.skipped).toBe(2);
    expect(parsed.values[first.id]).toBe(true);
  });

  it("rejects other files", () => {
    expect(() => parseBackup({ values: {} })).toThrow();
    expect(() => parseBackup(null)).toThrow();
  });
});
