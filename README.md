# Totus tracker

A web app version of the "Totus V3.0" Old School RuneScape completionist sheet
(V3.0.1, November 2026). React and Vite in the browser, a Cloudflare Worker with
static assets and D1 behind it. Built for a small group of friends: pick your
name, add screenshots to complete your own list and view everyone else's.

## Run it locally

```sh
npm install
cp .dev.vars.example .dev.vars     # only needed to try Discord
npm run db:migrate:local
npm run build                      # the Worker serves dist/
npm run dev:worker                 # app and API on http://localhost:8787
```

For hot reload, keep `dev:worker` running and also run `npm run dev`; Vite
proxies `/api` to the Worker.

Open the app and pick a name, or add one.

```sh
npm test            # unit, sheet-comparison, Worker and sync tests (Node 24+)
npm run typecheck
```

## Deploying

`.github/workflows/deploy.yml` tests every pull request to `main`. A push to
`main` runs the tests, applies new database migrations, then deploys. It can also
be run by hand from the Actions tab.

It needs two repository secrets (Settings, then Secrets and variables, Actions):

- `CLOUDFLARE_ACCOUNT_ID`
- `CLOUDFLARE_API_TOKEN`, limited to your account with Workers Scripts: Edit,
  D1: Edit and Account Settings: Read

Turn off Cloudflare's own Git builds for the Worker, or every push deploys twice.

Migrations run just before the new code goes live, so each one should be safe for
the version already running. If the deploy step fails, the migration stays
applied.

The Discord webhook is a Worker secret, set once from your machine with
`npx wrangler secret put DISCORD_WEBHOOK_URL`.

Names used: Worker `totus-tracker`, D1 database `totus-tracker-db`, R2 bucket
`totus-tracker-proofs`, bindings `TOTUS_DB`, `TOTUS_PROOFS` and `ASSETS`.

The bucket must exist before the first deploy that uses it. With R2 enabled on
the account, create it once and leave public access off:

```sh
npx wrangler r2 bucket create totus-tracker-proofs
```

To turn Discord on, set `DISCORD_ENABLED` to `"true"` in `wrangler.jsonc` and
merge to `main`. Each player also turns on their own posts under "Settings and
export".

## Players

People add themselves in the app. To tidy the list:

```sh
npm run players -- list --remote
npm run players -- add "NAME" --remote
npm run players -- rename "OLD" "NEW" --remote
npm run players -- remove "NAME" --remote    # also deletes progress and screenshots
```

## Access

**There are no passwords, by choice.** Anyone who can reach the site can view
every list, pick any name and change it, add players, upload or remove proof
screenshots and trigger Discord posts.
The app only offers editing for the name picked in that browser, which prevents
accidents but not deliberate edits. Keep the site address within the group; it is
deliberately not written in this repository.

If a list gets damaged, D1 Time Travel can restore the whole database to an
earlier moment (everyone's lists, not one), for as long as your plan retains:

```sh
npx wrangler d1 time-travel restore totus-tracker-db --timestamp=2026-12-08T12:00:00Z
```

## API

| Method and path | Purpose |
|---|---|
| `GET /api/players` | Every player's name and values |
| `POST /api/players` | Add a player: `{ "name": "..." }` (30 at most) |
| `GET`, `PUT /api/players/:id` | One player; `{ "announce": true }` |
| `GET /api/players/:id/progress` | Their stored values by task id |
| `PUT /api/players/:id/progress/:taskId` | Take progress away, never add it: `{ "value": false, "updatedAt": 1767225600000 }` |
| `GET /api/players/:id/export` | Their full JSON export |
| `GET`, `POST /api/players/:id/proofs` | List their screenshots; add one and complete what it shows: the image is the body, with `?group=…&tasks=id,id:value` |
| `DELETE /api/players/:id/proofs/:proofId` | Hide a screenshot and take back what only it showed |
| `GET /api/proofs/:proofId` | The image |

Writes must be sent as `application/json`, or as the image type for a screenshot. There is no whole-state overwrite. An
edit older than the stored one is ignored, so a device syncing late cannot undo
newer changes.

D1 tables: `profiles` (one per player), `progress` (key `profile_id, task_id`),
`events` and `proofs`.

## Proof screenshots

**A screenshot is the only way to complete anything.** Each heading takes them,
by file, paste or drag and drop. One image can cover several tasks, and nobody
has to approve it.

- Checkboxes: all start selected, except in the two headings that also hold XP
  levels or the collection log count.
- XP levels and the count: you state what the image shows, and each raise needs a
  new screenshot. An image of a lower level never lowers a higher one.
- Taking progress away needs no proof, but getting it back needs a new
  screenshot.
- Removing a screenshot takes back whatever no other screenshot shows.
- The server enforces this. It cannot check what an image actually shows.

- The browser re-encodes each image (longest side 2560 px at most). The server
  accepts PNG, JPEG or WebP up to 2 MB and checks the file's first bytes.
- 1,000 per player, counting removed ones. There is no cap on the bucket as a
  whole.
- Removing hides a screenshot and keeps the image. Removing a player with the
  command above deletes their images for good.
- Uploading needs a connection, and screenshots are not available offline or
  included in JSON exports. Exports cannot be loaded back.
- D1 Time Travel does not restore images.

## Offline behavior

Lists can be viewed offline from the cache, and taking progress away is queued
and sent when the connection returns. Completing anything needs a connection. A
service worker lets the built app open offline.

## Discord

The Worker posts when a group (or standalone item) becomes finished and when
every group in a category is finished, never for single tasks. It uses the same
rules module as the browser (`shared/rules.ts`).

- The post carries the screenshot that finished it. A save with several images
  attaches the first. Removing a screenshot in the app does not remove it from
  Discord.
- Messages name the player. A player's posts are off until they turn them on.
- Each transition is recorded once per player in `events`. Unchecking and rechecking does
  not post again.
- Transitions are recorded while posts are off, so turning them on later does not
  replay them.
- If a post fails, its record is removed, so it can be announced only if proof is
  uploaded for that group again. There is no background retry.
- The points total uses `DISCORD_SCORING_MODE`, not the mode picked in a browser.

## How the data was extracted

`scripts/extract.py` reads `data/totus.xlsx` with openpyxl and writes
`src/data/totus.json`: 9 categories, 88 groups, 12 standalone items and 1,106
tasks, each with its sheet row. Task text and hours are copied unchanged. It
stops on any formula shape it does not recognize.

`scripts/evaluate.py` separately evaluates the sheet's formulas for 29 input
states, including all unchecked and all checked, into a test fixture. The
unchecked state matches the file's cached values with no mismatches. The other
states have no cached values to compare with and were not checked in Excel or
Google Sheets.

After replacing the spreadsheet:

```sh
python3 -m venv .venv && . .venv/bin/activate
pip install -r scripts/requirements.txt
npm run extract && npm test
```

On Windows, install Python first (`winget install Python.Python.3.14`), then in
PowerShell:

```powershell
py -m venv .venv
.venv\Scripts\Activate.ps1
pip install -r scripts/requirements.txt
npm run extract
npm test
```

Several tests assert this version's counts and rows and will need updating.
Task ids are hashes of category, group and task text. Inserted rows keep saved
progress; a reworded task or renamed group starts unchecked.

## Assumptions

### Scoring

The original author's scoring formula is unknown. Each category has a weight N
(they total 100), and the app offers three readings of it:

1. **By task count** (default): `N × completed tasks / tasks`.
2. **By hours**: `N × completed hours / total hours`, using task count where a
   category has no hours (collection log). 770 of 1,106 tasks are 0 hours, so
   they earn nothing in this mode.
3. **By finished groups**: `N × finished groups / groups`. Each N equals the
   number of headings in its category, so this total equals the sheet's own
   "TASKS" count (cell F2).

The sheet's "Requirements" tab mentions ranks at 24,000 to 84,000 "points in
Totus". The workbook has no formula for those and the app does not compute them.

### Data

- Rows 43 and 420 have no checkbox value; both are normal unchecked tasks.
- Rows 128, 129, 160, 218, 388, 430, 453, 465, 472, 473, 615 and 946 are
  standalone items whose checkbox is in column A. They count as groups.
- Total hours (20,595) includes 10,381 from the XP rows at 200M and 616 from
  standalone items. Both read as 0 in the unticked sheet.
- Attack, defence, strength and ranged XP rows are hardcoded 0 hours. Magic has
  a formula with a constant of 1.
- XP hours allow for floating-point error, so 200M gives exactly the constant.
- The collection log number must equal 1717 exactly, as in the sheet.
- Hour formulas are kept as written, including these with no effect today
  because the rows involved are 0 hours: rows 32 and 114 are a plain 0, row 210
  omits rows 211 and 212, and row 868 omits row 883 from its partial sum.
- "Quick wins" hides 0-hour tasks until you tick the box to include them.

### Left out

- Conditional formatting that refers to `#REF!`.
- The broken progress bars in E461 and E1047, and the numbers in them.
- The "Requirements" tab, apart from the note above.

### Sync

- Conflicts are resolved per task by the editing device's clock.
