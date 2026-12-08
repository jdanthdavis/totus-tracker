export type Value = boolean | number | string;
export type Values = Readonly<Record<string, Value | undefined>>;

interface TaskBase {
  id: string;
  /** Row in the "Tasks and points" sheet. */
  row: number;
  text: string;
  /** Hours once complete. For XP rows this is the value at 200M. */
  hours: number;
}

export interface CheckboxTask extends TaskBase {
  type: "checkbox";
  /** The sheet has no checkbox value in this row; treated as unchecked. */
  blankInSheet?: boolean;
}

export interface NumberTask extends TaskBase {
  type: "number";
  target: number;
}

export interface DropdownTask extends TaskBase {
  type: "dropdown";
  options: string[];
  completeValue: string;
  skill: string;
  /** Absent where the sheet hardcodes 0 hours. */
  xp?: { k: number; divisor: number; offset: number };
}

export type Task = CheckboxTask | NumberTask | DropdownTask;

export type HoursRule =
  /** finished: summed once finished. Otherwise checked `partial` plus all of `always`. */
  | { type: "sum"; finished: string[]; partial: string[]; always: string[] }
  /** Standalone item: worth `hours` once checked. */
  | { type: "fixed"; hours: number }
  /** The sheet holds a plain number instead of a formula. */
  | { type: "constant"; hours: number };

export interface Group {
  id: string;
  row: number;
  title: string;
  proofUrl: string | null;
  kind: "group" | "standalone";
  completionRule: { type: "all-complete" };
  hoursRule: HoursRule;
  children: Task[];
}

export interface Category {
  id: string;
  row: number;
  name: string;
  points: number;
  groups: Group[];
}

export interface TotusData {
  sheet: string;
  categories: Category[];
}

export type ScoringMode = "tasks" | "hours" | "groups";
