import json from "../src/data/totus.json";
import type { Category, Group, Task, TotusData } from "./types";

export const data = json as unknown as TotusData;

export const categories: Category[] = data.categories;
export const groups: Group[] = categories.flatMap((c) => c.groups);
export const tasks: Task[] = groups.flatMap((g) => g.children);

export const taskById = new Map(tasks.map((t) => [t.id, t]));
export const groupById = new Map(groups.map((g) => [g.id, g]));
export const groupOfTask = new Map(groups.flatMap((g) => g.children.map((t) => [t.id, g] as const)));
export const categoryOfGroup = new Map(
  categories.flatMap((c) => c.groups.map((g) => [g.id, c] as const)),
);
