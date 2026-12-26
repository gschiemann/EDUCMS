# The first week (receiving team), and the page for auditors

Written 2026-12-26. Read `docs/HANDOVER-ONE-PAGE.md` first. Commands run from the repository root.
Where an answer below says "expected", it is what the code says; the notes say what was run.

## Day 1: access, look only

Ask the owner for: read access to the GitHub repository; a sign-in for the dashboard in a test
organisation; the private handover notes (accounts, open decisions). **No production password,
key or database address is needed this week.**

```bash
git clone https://github.com/gschiemann/EDUCMS.git && cd EDUCMS
curl -s https://api-production-39a1.up.railway.app/api/v1/health
curl -s https://api-production-39a1.up.railway.app/api/v1/health/emergency-path
```

Expected: JSON with `"status":"ok"`, `"db":"ok"` and a `commit`; the second also says
`"status":"ok"`. `commit` is the last merge that changed something the API ships, so it can be
older than `master` (`docs/DEPLOY.md`, "Post-push"). After a transfer the clone address changes.

Read: `CLAUDE.md`, `AGENTS.md`, `apps/api/src/emergency/CLAUDE.md`, `docs/DEPLOY.md`.

## Day 2: run it on your own machine

Needs Node 22, pnpm 10.34.9 (`corepack enable`), PostgreSQL 16 (`initdb`, `pg_ctl`, `psql`),
`redis-server`, `lsof`, `curl` on the `PATH`. Use a fresh clone with **no `.env` file**: the
rehearsal refuses to start beside one, on purpose.

```bash
pnpm install --frozen-lockfile
pnpm --filter web exec playwright install webkit
node scripts/venueos.cjs rehearsal
```

It builds the API and the web app, starts them with a throwaway database and Redis, and a browser
creates a customer, invoices them, pairs a screen and puts a board on it. Expected: a few minutes,
`rehearsal: ready: http://localhost:3210`, then `1 passed`, then `rehearsal: stopped`.

To click around yourself:

```bash
bash scripts/rehearsal.sh build
bash scripts/rehearsal.sh up     # sign in as admin@springfield.edu; password in .rehearsal/owner-password
bash scripts/rehearsal.sh down
```

`rehearsal: port 3210 is in use` means a copy is already running. It uses ports 3210, 8110, 55440
and 6391 and nothing outside your machine.

## Day 3: one small change through the checks

Change one sentence in a file under `docs/`. A merge to `master` **is a deploy**, so start with a
change that ships nothing.

```bash
git checkout -b <yourname>/first-change
node scripts/check-rulebook.cjs          # expected: PASS - no offences
pnpm preflight                           # builds API and web; expected: no errors
git push -u origin HEAD && gh pr create
gh pr checks <number> --watch            # expected: the nine required checks pass
```

A docs-only pull request skips the build jobs, which report as skipped. The named approver merges;
never push to `master`, never use `--no-verify`.

`node scripts/venueos.cjs verify` runs the repository's gates locally. On a fresh clone some fail
for lack of inputs, not because of your change: `bundle-budget`, `client-sentry`, `csp-prerender`
and `help-prerender` need a web build; `player-test-execution` needs Android test results;
`doc-age` reports documents not touched in a long time.

## Day 4: restore rehearsal

**The database, on GitHub** (restores the newest nightly backup into a throwaway PostgreSQL on the
runner; production is not touched). Needs write access to the repository and the owner's yes:

```bash
gh workflow run db-restore-drill.yml
gh run list --workflow db-restore-drill.yml --limit 1
gh run watch <run id>
```

Expected: green, and the log says `All five tables restored with rows.`

**The move, on one machine** (needs Docker and Go 1.22+; uses a fresh empty installation, no
production data):

```bash
docker build -t venueos-api .
node tools/handover-kit/build.cjs
./tools/handover-kit/dist/venueos-handover-linux-amd64 rehearse --move --image venueos-api
```

(On a Mac use `venueos-handover-macos-arm64`.) Expected: every line passes and the exit code is 0.

**Uploaded files** are not in the database backup. No backup of them has been taken yet; the first
one and a test restore are on the list (`docs/STORAGE-BACKUP.md`).

## Day 5: one drill on a bench screen

A **drill**, on **one bench screen** that the owner names, in a test organisation, with everyone
near it told first. Never the LIVE side.

1. Check the screen is online and showing its normal content.
2. Dashboard, the emergency page: switch to **Drill**, pick a type, set "who sees it" to that one
   screen. Read the names on the button before holding it.
3. Expected: the screen shows the drill board marked "THIS IS A DRILL"; the page reads
   "Sent to 1 screen · 1 confirmed showing".
4. End it with the drill's all-clear. Expected: the screen returns to its content, and the
   **Drill log** (Settings, Emergency) has the start and the end with your name.

If any other screen shows the drill: end it at once and treat it as an incident
(`docs/spec/INCIDENT_RESPONSE.md`).

---

## For security auditors

**What you get:** a test organisation with sign-ins as a location administrator (the first sign-in
asks you to set up a second step: an authenticator app or a passkey), and this public
repository (source-available, all rights reserved: read it, do not reuse it; see `LICENSE`).
Self-service sign-up is closed. Ask if you need a second organisation to test separation.

**In scope:** what `SECURITY.md` lists (the dashboard and screen page, the API, the Android apps,
this repository and its build pipeline), and the written scope you were given. Where the two
differ, the written scope wins.

**Never:**

- raise a live alert, or any alert or drill on a screen you were not told is yours;
- load, stress or flood testing, or automated scanning at volume, against production;
- touch another organisation's data: if you reach it by accident, stop and say so;
- change or delete anything that is not yours, keep access, or go further than proof;
- social engineering of staff or customers, or physical access to anyone's screens;
- report a finding in a public issue, pull request or discussion.

**Report** privately, as `SECURITY.md` says (security@venue-os.app), or to the contact named in
your scope. Say what you did, what you saw, the address or version, and whether you read or kept
any data.
