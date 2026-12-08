#!/usr/bin/env node
/**
 * Tidy up the player list. Players can add themselves in the app; renaming and
 * removing are done here. Run from the project folder:
 *
 *   npm run players -- list --remote
 *   npm run players -- add NAME --remote
 *   npm run players -- rename OLD NEW --remote
 *   npm run players -- remove NAME --remote     deletes progress and screenshots
 *
 * Quote names that contain spaces. Use --local for the development database.
 */
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const DATABASE = "totus-tracker-db";
const BUCKET = "totus-tracker-proofs";
// Run Wrangler with Node directly: on Windows "npx" is a .cmd file, which
// execFileSync cannot start without a shell.
const WRANGLER = fileURLToPath(new URL("../node_modules/wrangler/bin/wrangler.js", import.meta.url));
// Same rule as shared/players.ts. Names go into SQL, so nothing else is allowed.
const NAME_PATTERN = /^[A-Za-z0-9_-](?:[A-Za-z0-9 _-]{0,22}[A-Za-z0-9_-])?$/;

function fail(message) {
  console.error(message);
  process.exit(1);
}

const args = process.argv.slice(2);
const targets = args.filter((a) => a === "--local" || a === "--remote");
if (targets.length !== 1) fail("Say which database: --remote (live) or --local.");
const target = targets[0];
const [command, ...names] = args.filter((a) => a !== target);

for (const name of names) {
  if (!NAME_PATTERN.test(name)) {
    fail(`Invalid name "${name}": use up to 24 letters, digits, spaces, - or _.`);
  }
}

function query(sql) {
  let output;
  try {
    output = execFileSync(
      process.execPath,
      [WRANGLER, "d1", "execute", DATABASE, target, "--json", "--command", sql],
      { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] },
    );
  } catch (error) {
    fail(`The database command failed.\n${error.stdout ?? ""}`);
  }
  return JSON.parse(output.slice(output.indexOf("["))).at(-1).results;
}

function deleteImage(key) {
  try {
    execFileSync(
      process.execPath,
      [WRANGLER, "r2", "object", "delete", `${BUCKET}/${key}`, target],
      { stdio: ["ignore", "ignore", "inherit"] },
    );
  } catch {
    // Rows are kept until every image is gone, so running this again finishes.
    fail("Could not delete a screenshot. Nothing else was removed; try again.");
  }
}

const find = (name) =>
  query(`SELECT id, name FROM profiles WHERE removed = 0 AND lower(name) = lower('${name}')`)[0];
const existing = (name) => find(name) ?? fail(`No player called "${name}".`);
const expect = (count) =>
  names.length === count ||
  fail(`"${command}" needs ${count} name(s). Put quotes around names with spaces.`);

if (command === "list") {
  expect(0);
  console.table(
    query("SELECT name, announce AS discord_posts FROM profiles WHERE removed = 0 ORDER BY id"),
  );
} else if (command === "add") {
  expect(1);
  if (find(names[0])) fail(`"${names[0]}" already exists.`);
  query(`INSERT INTO profiles (name, created_at) VALUES ('${names[0]}', ${Date.now()})`);
  console.log(`Added ${names[0]}.`);
} else if (command === "rename") {
  expect(2);
  const player = existing(names[0]);
  const clash = find(names[1]);
  if (clash && clash.id !== player.id) fail(`"${names[1]}" already exists.`);
  query(`UPDATE profiles SET name = '${names[1]}' WHERE id = ${player.id}`);
  console.log(`Renamed ${player.name} to ${names[1]}.`);
} else if (command === "remove") {
  expect(1);
  const player = existing(names[0]);
  const images = query(`SELECT object_key FROM proofs WHERE profile_id = ${player.id}`);
  for (const { object_key } of images) deleteImage(object_key);
  query(
    `DELETE FROM proofs WHERE profile_id = ${player.id};
     DELETE FROM progress WHERE profile_id = ${player.id};
     DELETE FROM events WHERE profile_id = ${player.id};
     UPDATE profiles SET removed = 1 WHERE id = ${player.id};`,
  );
  console.log(`Removed ${player.name} with their progress and screenshots.`);
} else {
  fail("Commands: list, add NAME, rename OLD NEW, remove NAME");
}
