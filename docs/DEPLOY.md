**Scope:** deploy, health, CI gates, repository visibility and rollback — the part of the old single-file `CLAUDE.md` that is about getting a change to production and knowing it arrived. `/CLAUDE.md` §10 is the always-loaded summary; `/AGENTS.md` is the front door. Moved verbatim on 2026-11-01 (move map: `docs/governance/decisions/2026-11-01-rulebook-restructure-map.md`).

# Deploying VenueOS — health, deploy proof, CI gates, rollback

## Deploy reliability (Railway + Vercel)

Every Railway redeploy must come up without hand-holding. Below is how to verify and recover.

**Health endpoints** (the API has no global prefix, so write the paths in full — the bare `/health` is only the root controller's `{ status, uptime, timestamp }` with no `commit`, and `/health/started` or `/health/ready` is a 404):
- `GET /api/v1/health` — liveness. Always 200 (even if DB/Redis degraded — the truth is in the body). Returns `{ status, db, redis, uptime, version, commit, timestamp }`. The external monitor (`docs/UPTIME_MONITORING.md`; unconfirmed, owner action), `node scripts/venueos.cjs status`, `node scripts/ops-sweep.mjs` and the best-effort `keep-warm.yml` read it; Railway's deploy healthcheck does NOT.
- `GET /api/v1/health/started` — the Railway deploy healthcheck (`healthcheckPath` in `railway.json`). A one-way latch: 503 until the DB has served a real query and Redis has settled (or a ceiling of about 45 s passes), 200 forever after — it can never fail a running pod.
- `GET /api/v1/health/ready` — readiness. 503 when DB unreachable. Use for monitoring, NOT Railway.
- `GET /api/v1/health/emergency-path` — verifies DB + WS signer chain before a drill. 503 only when the DB or the signer fails. While instant push to screens is down (Redis away, or its push subscription lost) it answers 200 with `status: "degraded"`, `checks.push: "degraded"` and a plain `push_reason`; the API reconnects by itself and delivers to its own screens meanwhile.

**Verify a deploy succeeded:**
1. `curl https://<railway-api>/api/v1/health` returns 200 with `db:"ok"` **and a `commit` equal to the merge commit's SHA.** `/api/v1/health` is 200 even when degraded, and the previous container keeps answering until the new one takes over, so the `commit` field is the proof of a deploy (`node scripts/venueos.cjs status` shows local, origin, DEPLOYED and CI in one view). A `commit` of `dev` or the previous SHA means it is not deployed.
2. Railway dashboard: deployment shows "Healthy" (green) — it passed `/api/v1/health/started` (`healthcheckPath` in `railway.json`).
3. There is no Vercel cron: `.github/workflows/keep-warm.yml` (per its header it replaced the Vercel cron, which the Hobby plan limits to daily) pings `/api/v1/health` (the body must contain `"db":"ok"`), `/api/v1/health/ready` and `/api/v1/health/emergency-path` and fails if any does not answer. Its cron says every 5 minutes, but GitHub delays and drops scheduled runs: it runs about 1 to 4 times a day. Treat it as best-effort warmth, **not monitoring** and not deploy proof; step 1 is the proof. Outside-in outage detection is the external monitor in `docs/UPTIME_MONITORING.md`, which is still unconfirmed (owner action). `apps/web/vercel.json` schedules no cron.

**If the demo breaks:**
- API unreachable → Railway → Deployments → Restart latest. Auto-restart covers most blips (restart policy `ON_FAILURE`, up to 10 retries; the 300 s in `railway.json` is `healthcheckTimeout` — how long a new deploy gets to pass `/api/v1/health/started` — not a restart window).
- UI says "Can't reach the server" → check `NEXT_PUBLIC_API_URL` in Vercel env. If unset the frontend falls back to localhost — set it and redeploy web.
- DB errors in Railway logs → Supabase pooler hiccup. Boot warm-up logs `Prisma pool warm (Nms)`; if consistently >2s, check `DATABASE_URL` / `DIRECT_URL` split.
- Redis missing → API boots anyway (HTTP-polling realtime fallback). Emergency trigger still works.
- Redis restarted empty or flushed → revocations (logouts, role downgrades, removed panic permission) stay enforced from the Postgres mirror and are copied back into Redis automatically; the log shows `Revocation continuity marker absent` then `Revocation continuity restored`. The marker key is `revocation:continuity` (`redis.service.ts`). Redis must run `maxmemory-policy noeviction`: under any other policy it can evict single revocation keys without notice, and the API logs an ERROR at boot when it can read a different policy.

**Never do:** weaken the 10-retry restart policy, add DB checks to liveness, or remove the 7s Redis hard-cap in `redis.service.ts`. Those three keep Railway from pod-thrashing.

**Hosting the web app somewhere other than Vercel:** `docs/WEB-CONTAINER.md`.

**Railway config-as-code is DEPRECATED (learned 2026-09-23).** New services cannot use a
`railway.json`, and existing files stop being read on **2026-12-01** (hard cutoff). The root
`railway.json` keeps ONLY its `deploy` section for the API; its `build` section was removed because
Railway applied it to every service building from the repo root (the new `renderer` service built
the API image three times). The API's dashboard settings mirror the file exactly, and a second
service points at its own Dockerfile through **Settings → Build → Dockerfile path** plus the
variable `RAILWAY_DOCKERFILE_PATH` — never a per-service `railway.json`, never a Root Directory
(`apps/renderer/README.md`, "Deploying on Railway"). The platform configuration is versioned as
Infrastructure as Code in `.railway/railway.ts` (generated from the live dashboard on 2026-11-01, the
renderer healthcheck corrected by hand). `railway config plan` — Railway CLI logged in, Node 22, the
`railway` dev dependency installed — reported "already up to date" on 2026-11-08: the file equals
production. Run the plan before and after any dashboard change; a diff is drift, to be fixed in one
direction or the other. `railway config migrate status` confirms no service reads `railway.json` or
`railway.toml` any more, so the 2026-12-01 config-as-code cutoff is a non-event here. The first
`railway config apply` (a no-op today; it only makes the file authoritative) is the owner's own run:
the agent-side guard refuses it (L2).

**Multi-replica (2026-09-03).** Every cluster-singleton background worker now takes a Redis leader lease before its tick (`LEASE` in `apps/api/src/realtime/leader-lease.service.ts`; 25 leased, 12 deliberately not — each un-leased one carries a `NO LEADER LEASE, DELIBERATELY` comment at the site that gives the reason). Two rules: a replica that cannot reach Redis **assumes leadership and logs it** (degraded == today's single-replica behaviour, never worse), and a health/liveness probe is never leased — a replica that has lost Postgres cannot take a lease, so leasing its probe would silence the page exactly when it should fire. Express sessions are in Redis for the same reason; they fail SOFT (a store error must never 500 the dashboard).

**Finding one request (request id).** Every API response carries an `x-request-id` header, and every error body carries the same value as `requestId` (next to the Sentry `traceId` on 5xx). A client or proxy may send its own `x-request-id` (8–128 characters of `A-Za-z0-9._-`); anything else is replaced with a fresh UUID. To follow a request: in Sentry, search `request_id:<id>` (a tag on every 5xx event); in Railway logs, search for the id — the central error line reads `[METHOD /path] [rid=<id>] 500 CODE: …` and the mutation breadcrumb JSON carries `"requestId"`. Railway log retention is short and there is no log drain yet (decision record: `docs/governance/decisions/2026-11-09-log-drain-options.md`). The id is a correlation string only; never put a token or user data in it.

## Backup & Rollback

Refer to `docs/BACKUP_AND_ROLLBACK.md` for full procedures: rolling back is a revert PR or a redeploy of the previous build (never `git reset --hard` or a force-push on `master`), and the database is backed up daily by `.github/workflows/db-backup.yml` (restore-drilled weekly by `.github/workflows/db-restore-drill.yml`) and by Supabase's own Pro-plan daily backups. The production recovery procedure, with its honest RPO and RTO, is the first section of that file.
Uploaded files are not in the database backup. They are backed up only when someone runs `scripts/storage-copy.mjs` (`docs/STORAGE-BACKUP.md`).

`DATABASE_CA_PEM` (optional) is for a host that cannot mount a certificate file: the start script writes it to `/tmp/venueos/database-ca.pem`, and `sslcert=` names that path. Unset changes nothing. An unusable or expired certificate stops the boot.

Before a risky change, tag and push that one tag; a tarball never contains `.env` files.

## Deploy Reliability — CI gates

The `.github/workflows/deploy-reliability.yml` pipeline runs on every push
to master + every PR (one that touches only `docs/**`, root `*.md`, `.claude/**`,
`scratch/**` or `LICENSE` skips it) with eight parallel jobs: `APK version is tagged`,
`pnpm lockfile drift`, `schema change ships a migration`, `API + workspace packages build`,
`Web Jest (unit)`, `Web typecheck + build`, `Docker build + boot smoke test` and
`Renderer image build + render smoke test`. They detect the build failures we hit in production debugging on 2026-04-19. Incident: `docs/incidents/2026-04-19-alpine-native-build-failures.md`.

**What blocks a merge, and what does not.** The ruleset "Master deploy safety" requires a
pull request and the nine status checks listed in `/CLAUDE.md` §10, under the strict
up-to-date policy (decision record:
`docs/governance/decisions/2026-10-31-required-checks-ruleset.md`). Everything else
(cross-browser, mobile-perf, taurus-safety, a11y, the supply-chain scans, the E2E shards)
runs and reports but does NOT block. The admin role can still bypass the ruleset.
**Railway and Vercel deploy on push, not on CI success** — a merge to master is a deploy.
**Never merge on red: wait for the PR's checks to finish green before the Lead merges.**

### Launch-week merge rule (from 2026-12-05 until the owner lifts it)

A merge is a deploy, and an API deploy restarts the single replica, so every screen's push
channel reconnects at once (screens keep playing; the manifest poll and the APK's native alert
watch cover emergency delivery meanwhile). During launch week:

1. **Merges that touch `apps/api`, `scripts/` or any `package.json` land outside customer
   hours** (school and venue hours in the customers' time zones, and never during a scheduled
   game or event). The one exception is a fix for a live incident.
2. **The Lead waits for the PR's full suite**, not only the nine required checks: the advisory
   jobs (E2E shards, cross-browser, Taurus, a11y, mobile perf) must have finished, and any red
   one is explained in the PR before merging.
3. **No admin bypass of the ruleset.** If a required check is stuck, fix or re-run it; do not
   merge around it.

### Build failure modes we've seen, and how the CI catches them

1. **argon2 fails to native-compile on Alpine** (`bcrypt`, which did too, is no
   longer a dependency).
   The Dockerfile builder stage is `node:22.24.0-alpine3.24` (pinned by digest in
   `ARG NODE_IMAGE`), which ships without a
   C/C++ toolchain. Without `apk add python3 make g++ openssl libc6-compat`
   before `pnpm install`, the package fails its `node-gyp` build with
   a cryptic `ELIFECYCLE` and Railway shows "Application failed to
   respond." → Caught by the **`docker-build`** job which runs the same
   image Railway will run.

2. **Prisma schema not present at install time.**
   The root `postinstall` runs `pnpm db:generate` which calls
   `prisma generate`, which needs `packages/database/prisma/schema.prisma`
   on disk. Dockerfile must `COPY packages/database/prisma` BEFORE
   `pnpm install`. → Caught by **`docker-build`**.

3. **Workspace TS packages need a build step.**
   `packages/{api-types,scoreboard-cts,signage-design}` have `package.json`
   `main` pointing at `dist/index.js`. The Dockerfile must build them before the
   API or `node apps/api/dist/main.js` crashes with `SyntaxError:
   Unexpected token 'export'` when it tries to require a raw `.ts` file.
   (This used to name `auth-core` and `ws-events`; both are gone — see the
   monorepo layout note above. Do not re-add them to the Dockerfile.)
   → Caught by **`api-build`** and **`docker-build`**.

4. **Lockfile drift.** Adding a devDep to a package.json without re-running
   `pnpm install` breaks `pnpm install --frozen-lockfile` on Railway with
   `ERR_PNPM_OUTDATED_LOCKFILE`. → Caught by **`lockfile-check`**, AND
   pre-emptively blocked locally by `.husky/pre-commit`.

5. **TypeScript errors in `apps/web`.** Next.js fails the production
   build on type errors (`morning-news.tsx` hit this with a stale
   `'dayperiod'` type). → Caught by **`web-build`**.

### Local preflight

Before pushing, run `pnpm preflight` from the repo root. It runs the same
non-Docker checks the CI does (lockfile + workspace builds + API + web)
in under 90 seconds. The Docker check is slower locally but not CI-only:
`node scripts/venueos.cjs env up` builds the real API image and boots it against an
isolated Postgres, and `node scripts/venueos.cjs verify` runs every CI-wired gate locally.

### The rehearsal: a customer's first day on the real server

```bash
node scripts/venueos.cjs rehearsal
```

Every spec in `apps/web/tests/e2e` answers the API itself, so a page and a server that both pass their
own tests can still disagree: the owner console went out on 2026-12-26 saying 42 customers had nothing
on a screen where there was one. This command mocks nothing. It builds the API and the web app, starts
them with a throwaway PostgreSQL and Redis, and a browser walks `apps/web/tests/real/first-customer.spec.ts`:
create a customer, invoice them, mark 12 months as paid, set up their sign-in from the link, pair a
screen, put a board on it, add a location, let support in and out. It takes about two minutes.

It needs Playwright's WebKit once (`pnpm --filter web exec playwright install webkit`). The script is
not marked executable: call it through `venueos.cjs`, or as `bash scripts/rehearsal.sh`.

Run it before a release that touches sign-in, customer set-up, the owner console, pairing or publishing.
`up`, `walk` and `down` do one part each. It needs PostgreSQL 16 and Redis on the machine, uses its own
ports, gives every process an empty environment, and refuses to start where a settings file (`.env`)
is present, because on the lead's machine those point at production. It is not part of CI.

Uploads work there too: `scripts/rehearsal-storage.cjs` stands in for Supabase Storage and keeps the files
in `.rehearsal/files`. After `up`, the copy stays at http://localhost:3210 for walking by hand. A second copy
beside the first, from another worktree: `REHEARSAL_PORT_SHIFT=1`, for `build` as well as for `up`.

### Post-push: WATCH CI TO GREEN — do not declare "done" before it resolves (2026-05-31)

`pnpm preflight` is NOT proof CI will pass. It skips Docker AND it runs on
*your* machine, where native modules (argon2; `bcrypt` is no longer a dependency) are already built and
cached. The raw GitHub runner is a fresh `pnpm install --frozen-lockfile`
that does **not** rebuild those bindings for the Jest job — so a suite that's
green locally can have 5 suites *fail to load* in CI (`Cannot find module
.../argon2.node`). Incident: `docs/incidents/2026-05-31-jest-gate-green-locally-red-in-ci.md`.

**Standing rule:** after EVERY `git push` of a branch, watch the PR's checks to completion and
react to red BEFORE telling the user anything shipped. The agent has `gh` — there is no excuse
to make the user your CI monitor. Backgroundable, so the harness re-invokes you on completion
(it exits non-zero if any check failed):

```bash
gh pr checks <PR-number> --watch      # add --required to see only the checks that can block the merge
```

After the Lead merges, the merge commit's SHA is NOT your local HEAD (a merge or squash makes a
new commit), so key the follow-up on it — the push run on master, then the deploy:

```bash
sha=<merge commit SHA>
gh run list --commit "$sha" --json workflowName,status,conclusion -q '.[]|"\(.status) \(.conclusion) \(.workflowName)"'
curl -s https://<railway-api>/api/v1/health   # "commit" must equal $sha  (or: node scripts/venueos.cjs status)
```

**A merge that changes nothing the API ships does not move that `commit`.** Railway builds a
service only when the push touches its `watchPatterns` (`.railway/railway.ts`). A web-only or
docs-only merge is recorded there as SKIPPED for both services and `/api/v1/health` keeps
reporting the previous build — that is the platform working, not a stuck deploy (seen on
2026-12-14: a web-and-docs merge, both services SKIPPED, the web deployment READY). For such a
merge the proof is the Vercel production deployment for `$sha` being READY; a docs-only merge
deploys nothing at all (`apps/web/scripts/vercel-ignore-build.sh` skips the web build too) and
its proof is the commit on `master` with CI green. Say which of the three it was.

"Pushed, CI watch running" is honest. "Done / shipped" before CI is green is
the exact over-claim the operator has banned repeatedly.

### Pre-commit hook (husky)

`.husky/pre-commit` blocks any commit that would drift `pnpm-lock.yaml`, and any staged
player/widget file containing `inset: 0` (For AI Assistants #10). `.husky/pre-push` runs
`pnpm preflight` (the api + web builds) and prints non-blocking workspace-hygiene warnings;
neither hook scans for secrets — gitleaks runs in CI (`secret-scan.yml`).
Activates automatically after `pnpm install` (via the `prepare` script).
On Windows, Git for Windows runs the hook through its bundled `sh.exe`;
no extra config needed.

### When the demo breaks despite all this

Check **Railway dashboard → Deployments → latest → Build Logs**, then
**Deploy Logs**. Build Logs show Dockerfile failures; Deploy Logs show
runtime crashes. The /api/v1/health endpoint always returns 200 even
when DB or Redis are degraded — so if you get 502 "Application failed to
respond," the container itself is down (not a downstream service).

### What never to do

- Change `healthcheckPath` in `railway.json` (today `/api/v1/health/started`) without
  first confirming the container actually boots and that endpoint responds. The
  healthcheck GATES the deploy — a never-responding endpoint blocks all new code.
- Bump the `argon2` major version without testing on Alpine
  Docker locally first (`node scripts/venueos.cjs env up`). It has changed its
  build requirements multiple times.
- Add a workspace package without a `tsconfig.json` and `dist/index.js`
  in its `main`. The API's CommonJS `require()` cannot parse raw
  TypeScript at runtime.

## Repository visibility (item 5 of the old "For AI Assistants" list)

5. **Repo is PUBLIC again on GitHub** (`https://github.com/gschiemann/EDUCMS`) as of 2026-09-14 — public 2026-04→08-01, private 08-01→09-14. It went back for cost: the private Free plan's Actions spending limit was refusing every job (nightly backups included) while Railway still deployed each push, and its 2-vCPU runners OOM-killed the e2e gate. Public = unlimited standard-runner minutes, the 4-vCPU class back, branch protection / rulesets back, GitHub secret scanning + push protection on. **Public is NOT open source** — `LICENSE` is a source-available, all-rights-reserved notice. **Every commit, PR and issue is world-readable, so: no hardcoded credentials, API keys, customer names or PII, ever**; the CI gitleaks gate + `.gitleaksignore` (per-fingerprint, never per-path) are the mechanical floor. A full-history `gitleaks` scan on 2026-09-14 (3,442 commits) found only doc examples, React `key=` props, the SEC-006 canary and two pre-August hex values whose secrets were rotated on 2026-09-04.

   If it ever goes private again, remember what that removes (learned 2026-08→09): **no branch protection and no rulesets** on Free + private (`403 Upgrade to GitHub Pro`), so nothing would gate a merge at all (even while public, an admin can bypass the ruleset, and Railway and Vercel deploy on push, not on CI success — see Deploy Reliability); **runners halve** to 2 vCPU / 7 GB (heavy suites need `--maxWorkers=2` + `NODE_OPTIONS=--max-old-space-size=4096`); and a **spending limit** that refuses every job with 0 steps — including the nightly DB backup — while pushes still deploy. Either way: watch CI to green after every push, and never call something shipped before it resolves.

### Before the repository goes private (prepared 2026-12-24)

Do these in order. The first one is a hard stop.

1. **`GH_TOKEN` on the Railway API service.** It was removed after the October breach and is not set today (names checked 2026-12-24). Update offers read GitHub's release list; on a private repository an unauthenticated read is a 404, so no screen would be offered an update. Use a fine-grained token for this repository only, **Contents: read** and **Actions: read**, with an expiry date in the calendar. Prove it before the flip: `/api/v1/player/latest-version` still names the current release and the API log has no `authed=false`.
2. **A plan that keeps the ruleset.** Free + private has no rulesets: nothing would gate a merge. GitHub Pro on this account, or Team / Enterprise in the new owner's organization.
3. **Actions minutes.** Measured 2026-11-24 to 2026-12-24: about 84,500 job-minutes, free only because the repository is public (about $500 a month at GitHub's $0.006 per Linux minute, before the smaller private runners slow the heavy jobs). Set the repository variable `CI_LEAN` to `1`: the end-to-end matrix (about 47,000 of those minutes) leaves pull requests and pushes and runs weekly and on demand (`gh workflow run ci.yml`, before every release). About 28,000 to 37,000 minutes a month remain at the same pace of work, CodeQL being off or on. Set an Actions spending limit above that figure, or every job is refused, the nightly database backup included.
4. **CodeQL and secret scanning** are free on public repositories only; private needs GitHub's paid security products. The gitleaks gate and Security Watch keep running.
5. **Offline copies** of the Android signing keystore with its passwords and of `BACKUP_ENC_KEY`. GitHub never shows a secret again, and secrets do not follow every kind of transfer.
6. Flip it, then prove: a pull request reports all nine required checks, Railway and Vercel both deploy the merge, the nightly backup runs, one bench screen sees an update offer, and 15 minutes after the flip `checks.updates` on `/api/v1/health` is still `ok`. `unknown` means the token is missing or wrong (reads without a token work while the repository is public, so step 1 cannot prove it); fixed within two hours of the flip, no screen misses an update.

The guide for moving to another owner is `docs/GITHUB-TRANSFER.md`. Moving to another owner (a transfer) also needs: the Railway and Vercel GitHub apps installed on the new organization and both projects re-linked, and `PLAYER_APK_GITHUB_REPO` set to the new `owner/name` with a token issued there. The public pages, `security.txt` and `SECURITY.md` no longer link into the repository, so nothing public breaks.
