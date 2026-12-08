---
name: totus-tracker
description: How the Totus tracker app works, how to run and ship it (including on Windows), the owner's decisions and what is left to do. Use before changing code, data, the database, deployment or Discord in this repository.
---

# Totus tracker

A shared checklist for a small group of friends, built from the "Totus V3.0.1"
Old School RuneScape completionist spreadsheet. `README.md` has the full detail;
this is the working context. Written 2026-12-08, so check it against the code.

## Rules for working here

- **This repository is public.** Never commit or print the live site address,
  Cloudflare account ID, API tokens, the Discord webhook URL or player names. The
  address is the only thing keeping strangers out. Ask the owner if you need it.
- **Merging to `main` deploys to production**, including database migrations.
  Work on a branch and open a pull request. Do not push to `main` directly.
- Ask before deploying by hand or writing to the Cloudflare account (remote D1,
  secrets, `players ... --remote` changes). The account holds other projects:
  touch only `totus-tracker`, `totus-tracker-db` and `totus-tracker-proofs`, and
  say so before creating anything that could clash.
- Do not invent or edit task text or hours. They must match the spreadsheet.

## Decisions already made by the owner

Do not reopen these unless asked.

- **No passwords, tokens or invite links.** People pick their name. A token
  version and an invite-link version were built and rejected.
- Each player edits their own list in the UI and can view everyone's. Friends are
  trusted; the server does not stop a deliberate edit of another list.
- Default scoring is by task count, with "by hours" and "by finished groups" as
  toggles. The original author's formula is unknown.
- The broken sparklines in the sheet and their target numbers are not used.
- Discord posts every finished group and category, never single tasks. Standalone
  items count as groups. Posts carry the screenshot that finished them, and the
  points total is by task count.
- Completing anything requires an uploaded screenshot. One screenshot can cover
  several tasks. No approval step. Screenshots only.

## Layout

| Path | What it is |
|---|---|
| `data/totus.xlsx` | The source spreadsheet |
| `scripts/extract.py` | Spreadsheet to `src/data/totus.json`; aborts on unknown formulas |
| `scripts/evaluate.py` | Separately evaluates the sheet's formulas into `tests/fixtures/` |
| `shared/` | Types, rules engine, scoring, export format. Used by browser and Worker |
| `worker/` | API (`index.ts`), proofs, progress writes, Discord posting |
| `src/app/` | `store.ts` (state), `sync.ts` (unsent edit queue), `proofs.ts`, `session.ts` (who you are, other players) |
| `src/components/` | React UI |
| `migrations/` | D1 schema, applied in order. Never edit an applied one; add a new file |
| `scripts/players.mjs` | List, add, rename, remove players |
| `.github/workflows/deploy.yml` | Tests pull requests; tests, migrates and deploys `main` |

Stack: Vite, React, TypeScript, plain CSS, one Cloudflare Worker with static
assets, D1, R2.

## How it works

**Data.** 9 categories, 100 headings (88 groups and 12 standalone checkboxes),
1,106 tasks, 20,595 hours. Ids are hashes of category, group and task text, so
inserted rows keep progress but reworded text starts unchecked. Category weights
add to 100 and equal each category's heading count.

**Rules** (`shared/rules.ts`). Group state is always computed, never stored.
Task types: checkbox; one number (collection log, finished only at exactly 1717);
24 XP dropdowns whose hours come from a per-skill constant. Each group carries its
own hours rule because several formulas in the sheet are irregular. Keep the
`+ 1e-9` in `xpHours`; without it some skills come out an hour short at 200M.

**Players and sync.** The browser stores the picked player id in `localStorage`
(`totus.player`). Rows only take progress away; those edits apply at once, queue
per task and send one at a time. The server ignores an edit older than the stored
one and refuses to raise anything through `PUT`.
The cache belongs to one player and is cleared when a different one is picked.
Removed players are only flagged, so ids are never reused. The app does not work
offline, by choice; `public/sw.js` only removes the service worker it once had.

**Screens.** `Home.tsx` is the landing page. The tracker is `Workspace.tsx`:
headings, tasks and upload side by side. "Standings" is `Everyone.tsx`. Upload
state is shared through `components/upload.tsx`; `Proofs.tsx` is the compact form
used by "Hours remaining" and "Quick wins". The look is dark only, with tokens at
the top of `styles.css`. Fonts are bundled: never load them (or anything else) from
another host, which could pass on the private site address.

**Proofs** (`worker/proofs.ts`, `src/app/proofs.ts`). Uploading is the only way
progress goes up: the server stores the image in R2, records what it shows in
`proofs.proven` and writes the progress itself. Removing one hides it and takes
back what no other shows. See the README for limits.

**API.** `GET/POST /api/players`; `GET/PUT /api/players/:id`;
`/api/players/:id/progress[/:taskId]`, `/export`,
`/proofs[/:proofId]`; `GET /api/proofs/:proofId` for the image. Writes must be
`application/json` (or an image type for uploads), which blocks forged cross-site requests. There is no
whole-state overwrite. An unknown or removed player returns 410.

**Discord.** Posts need all of: `DISCORD_ENABLED` is `"true"` in
`wrangler.jsonc`, the `DISCORD_WEBHOOK_URL` secret exists, and the player has
turned posts on. Each transition is recorded once per player in `events`, also
while posts are off. Points in messages use
`DISCORD_SCORING_MODE`.

## Working on Windows

Developed on macOS; since 2026-12-08 also on Windows 11, where install, tests,
build, local database, Worker and data extraction all work.

**Tests fail with "failed to find the runner" if the folder's drive letter is
lower case** (`c:\git\...`), which some shells and tools use. Run
`cd C:\git\totus-tracker` (capital C) first.

Needs Git, Node 24+, the GitHub CLI, and Python 3 only for re-extracting data.
In PowerShell:

```powershell
git clone https://github.com/jdanthdavis/totus-tracker.git
cd totus-tracker
npm ci
npm test
npm run db:migrate:local
npm run build          # the Worker serves dist/
npm run dev:worker     # http://localhost:8787
```

- Hot reload: keep `dev:worker` running and run `npm run dev` in a second terminal.
- Discord testing only: `Copy-Item .dev.vars.example .dev.vars`, then set
  `DISCORD_ENABLED=true` and a test webhook in it.
- `--remote` commands need `npx wrangler login` on this machine first.
- Pushing changes under `.github/workflows/` needs `gh auth refresh -s workflow`.
- Re-extracting data needs Python (`winget install Python.Python.3.14`):

```powershell
py -m venv .venv
.venv\Scripts\Activate.ps1
pip install -r scripts/requirements.txt
npm run extract
npm test
```

Several tests assert this sheet version's counts and row numbers.

## Shipping a change

1. Branch from an up-to-date `main`.
2. `npm test` and `npm run build`. For UI or sync changes, also try it in a
   browser, including one that already has data from the current version. A bug
   once slipped through because only fresh browsers were tested.
3. Open a pull request. Merging deploys.

Migrations run just before the new code, so each must be safe for the version
already live, and stays applied if the deploy fails. The workflow uses the
repository secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`. Its logs
are public and the deploy step masks the site address; keep that mask. Cloudflare's
own Git builds should stay off.

Player upkeep (quote names with spaces):

```powershell
npm run players -- list --remote
npm run players -- rename "Old" "New" --remote
npm run players -- remove "Name" --remote   # deletes their progress
```

To recover damaged lists, D1 Time Travel restores the whole database (everyone's)
to an earlier time: `npx wrangler d1 time-travel restore totus-tracker-db
--timestamp=<ISO time>`.

## TODO

1. **Try it on a real phone and Safari.** Only desktop Chrome and Edge, including
   phone-sized windows, have been tested.
2. **Confirm the scoring default** with the group. "By finished groups" matches the
   sheet's own TASKS counter.
3. **Not decided:** a cap on total image storage (the R2 free tier is 10 GB) and
   protecting `main` on GitHub.

Optional ideas, not requested:

- Show the sheet's cell comments (how-to notes) as help on each task.
- Show Totus ranks from the "Requirements" tab. Most need "points" the workbook
  has no formula for.

## Known limits

- Rules were checked against an independent evaluation of the sheet's formulas.
  Only the all-unchecked state was compared with values saved by a spreadsheet app.
- Sync conflicts are decided by the editing device's clock.
- A failed Discord post is retried only if proof is uploaded for that group again.
- Discord is on. Anything finished while it was off, or before a player opted in,
  is never announced.
- Players can be added in the app but renamed or removed only by command.
