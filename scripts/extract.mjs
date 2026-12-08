#!/usr/bin/env node
/**
 * Runs extract.py, then evaluate.py, with whichever Python 3 this machine has.
 * Activate the virtual environment holding scripts/requirements.txt first.
 */
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

// Windows has no "python3" by default: the name usually opens the Microsoft Store.
const CANDIDATES = process.platform === "win32" ? ["python", "py"] : ["python3", "python"];

const python = CANDIDATES.find(
  (name) =>
    spawnSync(name, ["-c", "import sys; sys.exit(sys.version_info[0] != 3)"], { stdio: "ignore" })
      .status === 0,
);
if (!python) {
  console.error(`Python 3 was not found (tried ${CANDIDATES.join(", ")}).`);
  process.exit(1);
}

for (const script of ["extract.py", "evaluate.py"]) {
  const path = fileURLToPath(new URL(script, import.meta.url));
  const { status } = spawnSync(python, [path], { stdio: "inherit" });
  if (status !== 0) process.exit(status ?? 1);
}
