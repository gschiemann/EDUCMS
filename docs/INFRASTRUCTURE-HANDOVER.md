# Infrastructure handover

**Written 2026-12-09 against `master` at `1515eed`.** This is the document to hand to whoever
moves VenueOS to new infrastructure, and the one the owner decides from. It says what runs
where, what a move may change and what it must never change, the order to move in, the
runbook for each step with its verification and rollback, and the decisions that are the
owner's. The evidence — file by file, with the searches that proved each absence — is in
`docs/handoffs/2026-12-09-infrastructure-handover-evidence.md`. The tool that checks the
work is the handover kit, `tools/handover-kit/` (`venueos-handover.exe`), described in §7.

It supersedes the numbers in `docs/SELF-HOSTING-MIGRATION.md` (September 2026); that
study's reasoning still stands and its conclusion is sharpened here.

**Counts re-read 2026-12-26** (`f5968dd17`): 179 migration files, 31 workflows, three open pull
requests. Statements dated 2026-12-09 in §12 describe that day's run.

How to read the confidence of a statement: **proven** means it was run and observed on
2026-12-09 (§12 lists every such run); **read from code** means the code says so and nobody
has watched it happen; **unverified** means exactly that. Nothing was changed on any
platform to write this.

**Revised the same day, at `d87dbd9`, after the owner's decision: the product leaves
Supabase entirely — database and storage — for the receiving team's own PostgreSQL, and
the paired demo screens must not need pairing again.** That decision is answered in three
sections added at the end, which override the earlier "keep storage where it is" advice
wherever the two disagree: **§14** the data move, **§15** the clean-up, **§16** what stands
between today and a product that is ready to hand to a buyer. The one-page version for the
receiving developers is `docs/HANDOVER-ONE-PAGE.md`.

---

## 1. The six things that decide whether a move goes well

1. **Screens trust hostnames, not us.** Every APK in the field and every web-player build
   carries a short, hardcoded list of hosts it will accept as "the API" and as "storage".
   A move that puts the API on a hostname outside that list strands the fleet until each
   screen installs a new APK — over an update channel that runs through the API it can no
   longer reach. The list already includes **any subdomain of `venue-os.app`**. That is
   the door (§3).
2. **The API has no hostname of its own.** Screens and the web app address the
   Railway-generated name `api-production-39a1.up.railway.app`. That name cannot be pointed
   at another provider. So the first step is not a move at all: give the API the name
   `api.venue-os.app` while it is still on Railway. After that, every later move is a DNS
   change we control (§4, "step zero").
3. **Six secrets must be carried, never regenerated.** `DEVICE_JWT_SECRET` signs every
   paired screen's 180-day token: change it and the whole fleet answers 401 and needs
   re-pairing by hand. `DEVICE_SECRET_KEY` is the encryption key for stored credentials,
   MFA secrets, AI keys and Wi-Fi passwords, and signs the alert fan-out: change it and
   that data is unreadable. §5 has the full list and the kit proves the carry-over without
   printing a value.
4. **The old hostnames must stay ours after we leave.** Builds in the field keep trusting
   the Railway hostname and the Supabase project hostname until an APK that drops them has
   reached every screen. If either name is released and someone else obtains it, those
   screens would accept that party as the API. Do not delete the Railway service or the
   Supabase project at the end of a move; park them (§10, risk R1).
5. **Storage is the expensive part; leave it for last or leave it.** About 25 database
   columns (of 54 candidates), some of them JSON, store absolute URLs on the Supabase
   project host, the players hard-pin that host for native video, the rewrite (`db rehost`,
   §7) has not run on real data and no backup of the buckets has been taken. Compute and the database can both move
   without touching storage (§4).
6. **A cut-over is a life-safety event.** While the API is stopped, or while two API
   processes run against two different Redis instances, an alert may reach screens late.
   Screens keep playing what they have; raising a new alert is what is at risk. Every
   cut-over in §8 is therefore a hard switch in an agreed window with schools closed, with
   a drill on a bench screen before the window is declared over.

---

## 2. What runs where today

| Part | Where | Addressed as | Built from | Holds state |
|---|---|---|---|---|
| API (NestJS 11, Node 22, one replica) | Railway | `https://api-production-39a1.up.railway.app` — base path `/api/v1`, WebSocket at `/realtime` (API root, no prefix) | root `Dockerfile`, start `scripts/railway-start.sh` (applies migrations, then starts) | none on disk |
| Renderer (headless Chromium) | Railway, private network only | `RENDERER_URL` from the API | `apps/renderer/Dockerfile` | none |
| Redis | Railway, private network only | `REDIS_URL` | stock image | sessions, leases, caches, alert revision counters — nothing that exists only there (§8.2) |
| Web app and web player (Next.js 16) | Vercel | `https://venue-os.app` (player at `/player`) | `apps/web`, built by Vercel on push to `master` | none |
| Database | Supabase Postgres 17 | `DATABASE_URL` (Supavisor session mode, port 5432) and `DIRECT_URL` | 179 migration files in `packages/database/prisma/migrations` | everything |
| Object storage | Supabase Storage (REST, not S3) | `https://bhdaxzfalaycfopvcopm.supabase.co/storage/v1/…` | 8 buckets; settings re-asserted by the API at boot | every uploaded asset, APK copies |
| Android player APK and Manager APK | customer screens | loads `https://venue-os.app/player` | `apps/player`, tag `player-vX.Y.Z` → `android-player-apk.yml` | the device credential, cached content |
| Update catalogue (OTA) | GitHub Releases of this repository | read by the API, never by a screen | the same workflow | APK files |
| CI, backups, smoke tests | GitHub Actions (31 workflows) | — | `.github/workflows` | nightly encrypted database dump (30 days) |
| Mail, billing, errors | Resend, Stripe, Sentry | — | — | provider-side |

Not running, and not a starting point: `infrastructure/*.tf` (an AWS design production never
ran on, referenced by no workflow), `apps/edge` (a Cloudflare worker nothing deploys), and
`docker-compose.yml` (a development file: it overrides the start command, so migrations do
not run, and it runs `NODE_ENV=development`).

The live inventory — service settings, which variables are set in production, sizes,
regions, a platform change that has been staged and never applied — is deliberately not in
this public repository. The owner holds it as `VenueOS-Handover-Private-Inventory.md`.

---

## 3. What screens will and will not accept

This table is the constraint everything else is planned around. It is **read from code**;
the on-glass proof is the validation step of §8.1.

| Client | What it accepts as the API | What it accepts as storage (native video) | Where |
|---|---|---|---|
| Android APK (every build in the field) | the host of its build-time `PLAYER_BASE_URL` (`venue-os.app`) **or any subdomain of it, on a dot boundary**; plus the Railway hostname, hardcoded | exactly `bhdaxzfalaycfopvcopm.supabase.co`, path under `/storage/v1/object/{public,sign}/assets/` | `HostAllowlist.kt` (`apiHosts`, `isApiHost`), `SharedVideoPolicy.kt` |
| Web player (the bundle Vercel serves) | the host of the build-time `NEXT_PUBLIC_API_URL`; the page's own origin; `NEXT_PUBLIC_API_ROOT_ALLOWLIST`; plus the Railway hostname, hardcoded | exactly `bhdaxzfalaycfopvcopm.supabase.co` | `trustGuards.ts` (`BUILT_IN_ALLOWED_API_HOSTS`), `nativeSharedVideo.ts`, `nativeZones.ts` |
| Manager APK | `venue-os.app` by default; falls back to the Railway hostname for its own download | — | `ManagerBootstrap.kt` |

What follows from it:

- `api.venue-os.app` is accepted by every APK in the field **today**, with no release. A
  hostname on any other domain is accepted by none of them.
- The web player learns a new API host only by being **rebuilt**: `NEXT_PUBLIC_API_URL` is
  compiled into the bundle from more than 50 source files and there is no runtime configuration. A rebuild is a
  Vercel deploy and reaches a screen on its next reload.
- If the screens' own page (`venue-os.app`) keeps its name, the web app can move providers
  without the fleet noticing. Passkeys are bound to that hostname too, so they survive.
- Storage has no door. Changing the storage host needs a web release **and** an APK
  release that has reached every screen **before** the first URL changes.
- Customers were given these hostnames for their firewalls
  (`apps/web/src/content/help/network-requirements.md`, in three languages). A new host is
  a customer-facing change: the page must be updated and the districts told **before** the
  cut-over, or a school's firewall blocks the new API and its screens go quiet while every
  one of our checks is green.

---

## 4. The plan: one preparation, then up to four independent moves

```
step zero   api.venue-os.app in front of the API, still on Railway      no move; reversible in minutes
   │
   ├── move A   compute: API + renderer + Redis → new platform          DNS change; data untouched
   ├── move B   web app → new platform                                  only if leaving Vercel
   ├── move C   database → new Postgres                                 dump, restore, two variables
   └── move D   storage → new object store                              a player release first — §14.3
```

The moves do not depend on one another. A compute-only move keeps `DATABASE_URL`,
`DIRECT_URL`, `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` exactly as they are. Do them
one at a time, each in its own window, each verified and declared over before the next.
Never combine two: when something is wrong afterwards, "which change did it" must have one
answer.

| | Step zero | A · compute | B · web | C · database | D · storage |
|---|---|---|---|---|---|
| Code change needed first | none | none | a web image (none exists) | a CA decision for database TLS | none in the API if the new storage speaks the same dialect (§14.3, proven); a player release that trusts the new name; `db rehost` |
| Fleet-visible | no (proved on a bench screen first) | no, after step zero | no, if `venue-os.app` stays | no | yes |
| Alert path affected during the window | no | yes — hard switch | no | yes — API stopped | no, if done by dual-read |
| Rollback | point the web build back | DNS back, start the old API | DNS back | old `DATABASE_URL` (data written since is lost — see §8.4) | old URLs still resolve while the old buckets exist |
| Effort | hours | a day, plus a rehearsal | days (new build path) | a day, plus two rehearsals | weeks |

**Recommendation.** Do step zero now, whatever the destination: it costs nothing, it is
reversible, and it converts the one irreversible coupling (a provider's hostname baked
into the fleet) into a DNS record we own. Then move compute if there is a reason to. Move
the database and the storage when the receiving team's servers exist — the owner has decided
both leave Supabase, and with no customers yet this is the cheapest moment there will ever
be. §14 is that plan.

---

## 5. What must be carried, and what changes

`venueos-handover env template --mode migrate` writes a file with exactly this split;
`env check` judges the result; `env compare OLD NEW` proves the carry-over by fingerprint,
printing names and "same / different" only.

### 5.1 Carried unchanged — a new value breaks something that cannot be repaired from our side

| Variable | What a new value does |
|---|---|
| `DEVICE_JWT_SECRET` | Every paired screen's token is rejected. The fleet answers 401 and each screen needs re-pairing at the glass. |
| `DEVICE_SECRET_KEY` | Stored provider credentials, tenant AI keys, MFA secrets and device Wi-Fi passwords cannot be decrypted; the signed alert fan-out, stream tickets and OTA download tags stop verifying. Must be at least 64 hexadecimal characters — the first 64 are the AES-256 key. |
| `JWT_SECRET` | Operators are signed out; pending MFA challenges, upload tickets and emailed codes die. |
| `SESSION_SECRET` | Operator sessions end. |
| `DEVICE_JWT_SECRET_PREVIOUS`, `DEVICE_SECRET_KEY_PREVIOUS` | If a rotation window is open, dropping these strands whatever still holds the previous key. |
| `SSO_ENCRYPTION_KEY`, `CLEVER_ENCRYPTION_KEY` | Tenant SSO certificates and Clever tokens become unreadable. No re-wrap tool exists for these two. (Neither is set in production today, so nothing is encrypted under them yet.) |
| `GATEWAY_SHARED_SECRET`, `SESSION_BFF_SECRET` | Must be **identical on the web app and the API**; a mismatch breaks the same-origin gateway and the web sign-in path. |
| `PROXY_RENDER_SECRET`, `SPORTS_FEED_SECRET`, `SPORTS_CONSOLE_SECRET`, `SPORTS_BEACON_SECRET` | Signed links held by screens and by score-feed vendors stop working. |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRICE_*`, `RESEND_API_KEY`, provider keys | Not ours to regenerate casually; the webhook secret stays valid if the existing endpoint's URL is **edited** rather than a new endpoint created. |

Outside the API's environment, and just as binding:

- **The Android release keystore** (`RELEASE_KEYSTORE_BASE64`, its alias and two passwords).
  It lives in GitHub Actions secrets, which cannot be read back, and in the owner's offline
  copies (`apps/player/RELEASE_SIGNING.md`). Without it no installed screen can ever accept
  another update. Before any change of repository, organisation or CI system: prove an
  offline copy signs an APK that a bench screen accepts as an update.
- **`BACKUP_ENC_KEY`.** The nightly dumps are useless without it, and it too cannot be read
  back from GitHub.
- Every other Actions secret in the evidence file, §D4.

### 5.2 Changes with the host

| Variable | New value |
|---|---|
| `PUBLIC_API_BASE_URL` | the API's public origin. OAuth redirects and the Square webhook signature are built from it. |
| `ALLOWED_ORIGINS` | the web app's exact origin(s). Unchanged while the web stays at `venue-os.app`. Its first entry also seeds links and the passkey relying-party id — keep the order. |
| `APP_PUBLIC_URL`, `PUBLIC_WEB_URL`, `WEB_PUBLIC_URL` | the web origin; two of them default to `localhost` when unset. |
| `REDIS_URL`, `RENDERER_URL` | the new platform's private addresses. The current values are Railway-internal names and resolve nowhere else. |
| `TRUSTED_PROXY_HOPS` | the number of proxies between a client and the API **on the new platform**. The default, 2, is Railway's measured chain. Wrong in one direction, every audit row records the load balancer's address; wrong in the other, a client can forge its own address into the audit log and past rate limits. Measure it (§8.2, step 9). |
| `GIT_COMMIT_SHA` | the deployed commit, set by the deploy step. Railway injects its own variable; **anywhere else the API reports `commit: "dev"`** and nothing can prove which build is live (`health.controller.ts`). |
| `DATABASE_URL`, `DIRECT_URL` | only in move C. Session mode, port 5432, `connection_limit=10&pool_timeout=20`, never `pgbouncer=true`; `DIRECT_URL` is required because the boot-time migration reads it. |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | only in move D. |
| Web build: `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_API_ROOT_ALLOWLIST`, `INTERNAL_API_URL` | compiled in — changing them means a rebuild. |

### 5.3 Registered with someone else, pointing at our hostname

Each of these keeps pointing at the old host until a person changes it in the provider's
console. Step zero is the moment to change them all, once, to `api.venue-os.app` — after
that no later move touches them.

| Who | What is registered | Path |
|---|---|---|
| Stripe | the webhook endpoint | `/api/v1/billing/webhook` — edit the URL of the existing endpoint |
| Square | OAuth callback and webhook (the URL is inside its signature) | `/api/v1/pos/oauth/square/callback`, `/api/v1/pos/webhook/square` |
| Clover, Lightspeed, Shopify | OAuth redirect | `/api/v1/pos/oauth/:provider/callback` |
| Instagram / Facebook | OAuth callback | `/api/v1/integrations/social/oauth/:provider/callback` |
| Clever | redirect | `/api/v1/integrations/clever/callback` |
| Spotify, Apple Music | redirects | `/api/v1/music/oauth/…` |
| **Each customer's identity provider** (SAML, OIDC) | the callback, set by the customer's IT | `/api/v1/auth/sso/:tenantSlug/{saml,oidc}/callback` |
| Score-feed vendors | a feed URL built from our Host header | — |
| UptimeRobot | monitors on the API and web hosts | `docs/UPTIME_MONITORING.md` |
| Customers' firewalls | the published host list | `network-requirements.md` |
| Resend | SPF and DKIM records for the sending domain — DNS, so they move only if DNS hosting moves | — |

Which of these are actually in use in production is in the private inventory (a provider
whose key is not set has nothing registered).

### 5.4 Written into the repository

Production URLs are hardcoded in `.github/workflows/{keep-warm,prod-smoke,deploy-reliability,android-player-apk}.yml`,
`scripts/{ops-sweep.mjs,venueos.cjs,supabase-rotation.mjs,wait-for-web-deploy.cjs}`,
`apps/edge/wrangler.toml` and the two player allowlists. Changing a workflow is a CI/CD
change and needs the owner's go; until they are changed, the nightly smoke test keeps
testing the platform we left and reporting green.

---

## 6. What the new platform must provide

**For the API container** (the image is the contract — it is the same image Railway runs):

- Runs a Linux/amd64 container as a non-root user, listening on `0.0.0.0:$PORT` (default
  8080). Stateless: no volume. Scratch disk for video transcoding.
- Runs the image's own start command (`./scripts/railway-start.sh`). Do not override it:
  it applies the migrations and then starts the server. Overriding it is how
  `docker-compose.yml` ends up with an unmigrated database.
- Health-gated deploys on `GET /api/v1/health/started` (503 until the database has answered
  a real query; allow 300 s). `/api/v1/health` is liveness and is always 200 — it must
  never be the deploy gate.
- A restart policy that restarts on failure. Never weaken it.
- **Exactly one replica**, or more than one **with** Redis. Background jobs elect a leader
  through a Redis lease; without Redis every replica believes it leads and jobs run twice.
- TLS termination with a publicly trusted certificate, and a proxy that passes
  **WebSocket upgrades at `/realtime`** and does not buffer **server-sent events** at
  `/api/v1/realtime/sse`. The WebSocket path is at the API root, outside `/api/v1` — a
  proxy rule that forwards only `/api/*` silently breaks real-time delivery and leaves
  every other check green. `venueos-handover verify` performs a real upgrade for this
  reason.
- Outbound HTTPS to the database, storage, `api.github.com` and `github.com` (the update
  catalogue), Resend, Stripe, Sentry and the AI providers. If GitHub is unreachable
  for more than two hours no screen is offered an update (§10, R6), so check egress before, not after.
- Memory: the API image carries Chromium and ffmpeg; the renderer wants 1–2 GB. 8 GB for
  API, renderer and Redis together is a working figure, not a measurement.
- A way to set `GIT_COMMIT_SHA` at deploy time.

**For the renderer:** its own container from `apps/renderer/Dockerfile`, reachable from the
API only (no public address), no secrets. It listens on IPv6 `::` by default, which
matters on a network that is IPv4-only.

**For Redis:** version 7 or newer, a password, reachable from the API only,
`maxmemory-policy noeviction`. Persistence is optional (§8.2).

**For a new database (move C only):** PostgreSQL 17 or newer (production is 17; a dump does
not restore into an older major). Connection headroom for the API's pool of 10 plus the
migration step and the backup job. TLS: the image pins Supabase's certificate authority, so a
different host needs its own CA made available to the container or different URL
parameters — a decision in §9.

---

## 7. The handover kit — `venueos-handover.exe`

One self-contained program (Windows, Linux and macOS builds; no installer, no
dependencies, no network access except the checks you ask for). It carries this document
set and checks the three things a person gets wrong in a move: the environment file, the
host, and the result. It never prints, stores or transmits a secret's value; it makes no
change to any running platform; its checks of a live deployment use `GET` and `OPTIONS`
only. Two commands write, and only to the **new** database before it goes live: `db copy`
(into an empty database) and `db rehost --apply`. The three `db` commands and `rehearse` need
Docker, because they run PostgreSQL's own tools from the official image instead of
re-implementing them.

Double-click it for a menu, or:

| Command | What it does |
|---|---|
| `venueos-handover docs` | Writes this pack as a small offline website (and the Markdown) and opens it. |
| `venueos-handover preflight` | Judges this machine as a host: CPU, memory, disk, Docker in Linux-container mode, the port, outbound reachability of every service the API calls, clock. |
| `venueos-handover env template --mode migrate --api-url … --web-url …` | Writes a starting environment file: carried secrets as "copy unchanged" markers, host-bound values filled in, everything explained. `--mode fresh` generates new secrets, for an empty installation only. |
| `venueos-handover env check FILE` | About thirty rules: the boot-required variables, placeholder values left in, `DEVICE_SECRET_KEY` length and alphabet, the forbidden pooler settings, a certificate authority pinned for the wrong database host, origins with trailing slashes or wildcards, links defaulting to localhost, the old platform's private addresses, misspelt or retired variable names (against the API's own schema). |
| `venueos-handover env compare OLD NEW` | Proves no carried secret was lost or regenerated and no production switch was dropped. Names and same/different only. |
| `venueos-handover verify --api … --web … --baseline … --expect-commit …` | Black-box check of a running deployment: health, certificate chain and expiry, the commit, the deploy gate, readiness, the alert path's own self-check, clock, a real WebSocket upgrade, CORS for the web origin and against a stranger, that the web build was compiled against this API, the service worker, and that the same-origin gateway reaches the same process. |
| `venueos-handover rehearse --image …` | Boots an API image exactly as production does against an empty throwaway PostgreSQL and Redis on this machine, proves every migration applies, runs `verify`, and removes everything. |
| `venueos-handover rehearse --move --image …` | The whole data move on this machine: pairs a screen, copies the database to a second server, boots the API there with the same secrets and an empty Redis, and proves the screen is still paired — then shows the two ways it breaks (a database role that does not own the tables; a regenerated device secret). |
| `venueos-handover db copy --from OLD.env --to NEW.env` | Copies the application's schema to a new, **empty** PostgreSQL and proves the copy: every table, every row count, a fingerprint of every row, indexes, constraints, the audit log's triggers, the migration history, and that the application's role can see the rows. The source is only read; a non-empty target is refused; the restore is one transaction. `--source-live` is a practice copy while the API still runs. |
| `venueos-handover db compare --from OLD.env --to NEW.env` | The proof alone. Changes nothing on either server. |
| `venueos-handover db rehost --to NEW.env --old-host … --new-host …` | After the files are on the new storage: rewrites the storage host in every stored address on the **new** database. A dry run unless `--apply`; then one transaction. Never touches the audit log; refuses the old platform's database. |

Exit code 0 when nothing failed, 1 when something did; `--report FILE` saves a Markdown or
JSON record for the change log.

Build it from a commit with `node tools/handover-kit/build.cjs` (needs Node 22, Go 1.22+,
`pnpm install`). The build renders the variable list from `apps/api/src/config/env-schema.ts`
and refuses to produce a binary if the kit's move catalogue names a variable the schema no
longer declares, so a kit can not be built that disagrees with the API it describes. The
binaries are not committed and not signed: Windows SmartScreen will ask before the first
run ("More info" → "Run anyway"), or check the file against `SHA256SUMS`. `.github/workflows/handover-kit.yml`
tests the kit and builds every target when the kit or the settings list changes; run it by hand
before a move.

What the kit cannot see, and a person must check (§8.5): whether `TRUSTED_PROXY_HOPS` is
right, outgoing mail, the payment webhook, third-party redirects, a customer's firewall,
and an alert on real glass.

---

## 8. Runbooks

Common to every step: the owner's written go for that step (each one touches a class the
governance documents call consequential); a named person who can roll back; the window
agreed with schools closed; `node scripts/ops-sweep.mjs` clean before starting; **no
release, no OTA push and no other platform change in the same window.**

### 8.1 Step zero — give the API its own name

*Purpose: after this, the API's address is ours. Nothing moves.*

1. On the Railway API service, add the custom domain `api.venue-os.app` (target port 8080);
   create the DNS records Railway asks for. Reflect it in `.railway/railway.ts` so
   `railway config plan` still reports "already up to date" (rulebook §10).
2. Verify the new name reaches the same process, before anything uses it:
   `venueos-handover verify --api https://api.venue-os.app --baseline https://api-production-39a1.up.railway.app`
   — expect every line to pass and the baseline line to report the same commit.
3. **Bench screens first.** Get one bench screen of each hardware class talking to the
   new name before the fleet does. Two ways, neither tried here — use the one the bench
   setup supports: add the new host to `NEXT_PUBLIC_API_ROOT_ALLOWLIST` (additive: it
   trusts a second name for the same process) and use the player's `?api=` override on the
   bench screens; or serve a web build compiled with
   `NEXT_PUBLIC_API_URL=https://api.venue-os.app/api/v1` from a subdomain of `venue-os.app`
   (an APK will not load a player page from any other domain). Prove the four player
   facts (process alive, credential valid, manifest applied, content on the glass), then
   run a **drill** on those screens and see it painted. This is the on-glass proof of §3;
   do not skip it because the code reads correctly.
4. Register the new addresses with every provider in §5.3 **in addition to** the old ones
   where the provider allows two (OAuth redirect lists do; a Stripe endpoint URL is
   edited at the switch).
5. Update `network-requirements.md` (en, es, zh) to list `api.venue-os.app` alongside the
   current host, and tell customers' IT contacts ahead of the switch. This is a customer
   message: the owner sends it or approves it.
6. Switch: set `PUBLIC_API_BASE_URL=https://api.venue-os.app` on the API; set
   `NEXT_PUBLIC_API_URL=https://api.venue-os.app/api/v1` on the web project, keep the old
   host in `NEXT_PUBLIC_API_ROOT_ALLOWLIST`, and deploy the web app. Edit the Stripe
   endpoint URL.
7. Verify: `venueos-handover verify --api https://api.venue-os.app --web https://venue-os.app`.
   Watch the fleet's check-ins for an hour; the count of screens checking in must not
   fall. Operators will be asked to sign in once (the session cookie belonged to the old
   hostname).
8. Leave the Railway hostname working. It is still the fallback inside every build.

**Rollback:** set the two variables back and redeploy the web app. The old hostname never
stopped working, so nothing is lost. **Not affected:** the alert path — both names reach
one process and one Redis throughout.

### 8.2 Move A — compute (API, renderer, Redis)

*Prerequisite: step zero is done and has been quiet for at least a week.*

Preparation, days ahead:

1. On the new host: `venueos-handover preflight`.
2. Build the API image from the **same commit production runs** (`/api/v1/health` reports
   it). Rehearse it: `venueos-handover rehearse --image <that image>`. This proves the
   image boots as production and applies every migration on this host, with nothing real
   at stake.
3. `venueos-handover env template --mode migrate --api-url https://api.venue-os.app --web-url https://venue-os.app`.
   Fill the "copy unchanged" markers from the current platform's variables. Do this on one
   trusted machine; the file is a production credential — never in chat, a ticket or a
   commit; delete it when the platform's own secret store holds the values.
4. `venueos-handover env check venueos-api.env` until nothing fails, then export the
   current platform's variables to a second file and run
   `venueos-handover env compare old.env venueos-api.env`. Every carried secret must read
   "same".
5. Bring up the renderer and Redis on the new platform; set `RENDERER_URL` and `REDIS_URL`
   to their private addresses.
6. Lower the DNS time-to-live of `api.venue-os.app` to 60 seconds, at least two days ahead.
7. Allow the new platform's outbound addresses wherever the database or a provider
   restricts by address.

The switch — a **hard** one, because the new API has its own Redis:

> Why not run both and drift across: the alert fan-out, the alert revision counters and
> the leader leases all live in Redis (read from code). Two API processes on two Redis
> instances against one database means a screen connected to one side hears of an alert
> raised on the other only at its next manifest reconcile, and every background job runs
> twice. So one API serves at a time.

8. In the window: stop the old API (stop, do not delete). Start the new API. It applies
   no migrations (same commit) and passes its deploy gate.
9. Before DNS moves, check it by its platform address:
   `venueos-handover verify --api <new platform address> --expect-commit <sha>`.
   The CORS and certificate lines apply to the final name; everything else must pass.
   Measure `TRUSTED_PROXY_HOPS` now: sign in through the new address and read the newest
   audit row's recorded client address — it must be yours, not a load balancer's.
10. Point `api.venue-os.app` at the new platform. Then:
    `venueos-handover verify --api https://api.venue-os.app --web https://venue-os.app --expect-commit <sha>`.
11. The checks of §8.5, ending with a drill on bench screens.

Losing Redis's **contents** is expected and safe (read from code, not tested): operators
sign in again, revocations reload from the database, each screen makes one extra manifest
fetch, rate limits and caches reset. No business state exists only in Redis.

**Rollback:** stop the new API, start the old one, point the DNS record back. Both sides
used the same database and the same secrets, so nothing diverges. Keep the old platform
intact for at least two weeks; after that, park it (§10, R1) — do not delete it.

### 8.3 Move B — the web app (only if leaving Vercel)

Build the web container as `docs/WEB-CONTAINER.md` describes (`apps/web/Dockerfile`); a host
that runs Node 22 can also start it without a container. What the new home must reproduce:

- the same hostname, `venue-os.app` — screens load `/player` from it, and passkeys and the
  service worker (`/sw-player.js`, scope `/player`) are bound to it;
- the same-origin gateway (`apps/web/src/proxy.ts`): screens fall back to it when they
  cannot reach the API directly, so it must forward `/api/v1/*` and carry
  `GATEWAY_SHARED_SECRET`;
- the response headers `next.config.ts` sets, including HSTS and the policies the player
  page reports under;
- a build per environment, because the API origin is compiled in.

Verify with `venueos-handover verify --api … --web https://venue-os.app` (the web checks),
then WebKit and a bench screen by eye. **Rollback:** DNS back to Vercel; keep the Vercel
project deployed and current until the new home has served a full school week.

Cost note: Vercel bills per request and a screen polls all day; `docs/COST.md` has the
budget. A new web host changes that arithmetic, in either direction.

### 8.4 Move C — the database

*The only step where a mistake loses data. The method below was run end to end on
2026-12-09 (§12); rehearse it against the real target before the window.*

**What the new server must be:** PostgreSQL 17 or newer, UTF-8, an empty database, and
**one login role that owns that database** — the application connects as that role for
both `DATABASE_URL` and `DIRECT_URL`. No superuser is needed and no extension.

1. **Practice, any day, with production still running:**
   `venueos-handover db copy --from old.env --to new.env --source-live`. It reads production
   (a dump and some counts) and fills the empty target. Differences in busy tables are
   expected and reported as warnings. Note how long it took: that is the window. Afterwards
   the DBA drops and recreates the target database so it is empty again.
2. **Practice the boot:** start the API image on the new host against a practice copy, with
   a **copy** of the production secrets, and run `venueos-handover verify`. The log must say
   "No pending migrations to apply". Sign in.
3. Decide the TLS parameters for the new host (§9, item 3).
4. **In the window:** stop the API — screens keep playing what they have; **no alert can be
   raised until it is back**, which is why the window is short, announced, and outside
   school hours. Then `venueos-handover db copy --from old.env --to new.env` (no
   `--source-live`). Every line must pass, including "Every row is identical".
5. Set `DATABASE_URL` and `DIRECT_URL` to the new server, **change no other variable**,
   start the API; `venueos-handover verify`; then §8.5. A paired screen's next check-in
   succeeds with the credential it already holds — nobody touches a screen.
6. Repoint the backup: the secret `SUPABASE_DB_URL` in GitHub Actions. Run the backup and
   the restore drill by hand the same day and see both pass against the new server.

Three things the rehearsal taught, each of which fails silently if ignored:

- **The application's role must own the tables.** Row-level security is switched on for
  every table in production (with no policies). It travels with the data. A role that was
  merely granted access sees **zero rows** with no error — the API boots, every screen
  looks unpaired. `db copy` checks this and says so.
- **Only schema `public` moves.** A dump of the whole Supabase database does not restore on
  a plain PostgreSQL (its platform schemas and event triggers need roles that do not exist
  there). `db copy` takes `public` only and filters the two entries that would collide.
- **Redis starts empty and that is fine.** Pairing lives in the database row and the signed
  credential, not in Redis.

**Rollback:** set the two variables back to the old database. Anything written to the new
database after the switch is not in the old one — so decide to roll back **before**
operators are let back in, and keep the old database untouched and running until then.

### 8.5 The checks no tool can make — every window ends with these

- [ ] `venueos-handover verify` passes with `--expect-commit`, report saved.
- [ ] Sign in, with MFA, on Chrome and on Safari. A passkey sign-in works.
- [ ] The newest audit row shows a real client address.
- [ ] A test email arrives (sign-in code or invite).
- [ ] Stripe's dashboard shows the endpoint delivering (send a test event).
- [ ] One OAuth integration that is in use reconnects.
- [ ] A bench screen of each hardware class shows new content pushed after the switch —
      seen on the glass, not in the dashboard.
- [ ] **A drill on bench screens is painted within the expected time, and its audit row
      and paint proof are present.** A live alert is never triggered to test a move.
- [ ] Fleet check-in count an hour later is what it was an hour before.
- [ ] `node scripts/ops-sweep.mjs` — after the hardcoded URLs of §5.4 have been updated.
- [ ] The update catalogue answers: `/api/v1/health` shows `"updates":"ok"` under `checks`, and
      `update-check` for a bench screen returns the real latest version.

---

## 9. Code changes a move needs first

Items 3, 4, 5 (the code), 6, 7 and 9 (the tool) were done on 2026-12-24 and 25. The others are listed so
they can be scoped: each touches a class of change that needs the owner's written go (and,
for the player and the emergency path, a different vendor's review and an on-glass check).

| # | Change | Needed before | Class |
|---|---|---|---|
| 1 | Update the hardcoded production URLs in workflows and scripts (§5.4) to `api.venue-os.app`. | the old hostname stops answering | CI/CD definitions |
| 2 | APK and web player: keep the Railway hostname in the allowlists for now; remove it only in a release that has reached the whole fleet, and only then let the name go (R1). | parking ends | player, release |
| 3 | **Done.** Database TLS for a non-Supabase host: mount the CA file, or set `DATABASE_CA_PEM` (PEM or base64). The start script writes it to `/tmp/venueos/database-ca.pem`; name that path in `sslcert=`, with `sslaccept=strict`, in `DATABASE_URL` and `DIRECT_URL`. One CA, not a bundle. The connection still has to be proven on the new host's Linux. | move C | CI/CD, schema-adjacent |
| 4 | **Done.** A web container: `apps/web/Dockerfile`, notes in `docs/WEB-CONTAINER.md`, one build per environment. GitHub Actions builds it, starts it and asks it for the main pages whenever the container changes (`.github/workflows/web-container.yml`). Not yet run behind a real proxy or in front of a real screen. | move B | CI/CD |
| 5 | Storage. **If the new storage speaks the same REST dialect (§14.3 — the open-source storage server does; proven), the API needs no code change**: `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are variables. What does need a release: the storage host is a constant in the APK (`SharedVideoPolicy.kt`) and in the web player (`nativeMediaHosts.ts`), and in the customer firewall page in three languages. **The code now accepts `storage.venue-os.app` beside today's host (PR #422); no player release carries it yet**, and the firewall page is still to do. Only if the receiving team insists on plain S3 with nothing in front: a storage interface (three clients, 28 importers), an S3 implementation and a replacement for the image transform (22 call sites) — weeks. | move D | player, release |
| 6 | **Done.** `WEBAUTHN_RP_ID`, `WEBAUTHN_ORIGINS`, `SKIP_MIGRATE`, the web app's and the renderer's settings are declared, and the check that catches an undeclared setting covers the API, the web app, the renderer and the start script. | any move (hygiene) | configuration |
| 7 | **Done.** When the release list cannot be read, the last good one stands in for two hours. After that no screen is offered an update, every screen keeps its version, and the update check and the dashboard say "could not check". `checks.updates` on `/api/v1/health` says "unknown" from the first failed read; the owner is mailed after two hours (`UPDATE_LIST_ALARM_DISABLED` turns the mail off). Updates still need egress to GitHub. | a platform with restricted egress | fleet |
| 8 | A first-administrator bootstrap. An empty database has no way to create a `SUPER_ADMIN` except a manual database update. | a fresh installation only — a migrated database already has one | auth |
| 9 | Back up the storage buckets. **The tool exists** (`scripts/storage-copy.mjs`, `docs/STORAGE-BACKUP.md`); no backup has been taken and it has not been run against a real server. | move D; arguably now | operations |

---

## 10. Risks and known gaps

| # | Risk | Why it is real | What to do |
|---|---|---|---|
| R1 | **A released hostname is claimed by someone else.** | Builds in the field hardcode the Railway hostname as a trusted API and the Supabase project host as trusted storage, and the player checks that an alert carries a signature, not whose. Whether Railway re-issues a released generated name to another account is **unverified** — the safe course does not depend on the answer. | After a move, keep the Railway service (a stopped or minimal one that holds the domain) and the Supabase project until an APK without those names has reached every screen. Write the parking down as a recurring cost with an owner. |
| R2 | Alert delivery during a cut-over. | §8.2, §8.4. | Hard switch, schools closed, announced, drill before closing the window. |
| R3 | A carried secret is regenerated "to be safe". | It is what a careful engineer does on a new platform. Here it bricks the fleet or the encrypted data. | `env compare`; the rule is in §5.1; rotation is a separate, later procedure (`docs/SECRET-ROTATION.md`). |
| R4 | The keystore or `BACKUP_ENC_KEY` does not survive a change of repository or CI. | Actions secrets cannot be read back. | Prove the offline copies before anything else (§5.1). |
| R5 | A customer's firewall blocks the new API. | The host list was published to IT departments. | Publish first, switch later (§8.1, step 5); the gateway fallback through `venue-os.app` softens it but is a fallback, not a home (`docs/COST.md`). |
| R6 | When the release list cannot be read for more than two hours, no screen gets an update. | The API reads GitHub's release list. Without egress, without `GH_TOKEN` on a private repository, or with an expired token, there is none. Screens keep playing and alerts are not affected, so nothing else looks wrong. | `/api/v1/health` must show `"updates":"ok"` under `checks` (absent for about 90 seconds after a start). On "unknown", the owner console (Player updates) names the cause and since when. Check egress to GitHub in `preflight` before a move, and put the token's expiry date in the calendar. |
| R7 | The storage buckets have no scheduled backup. | `scripts/storage-copy.mjs` can take one by hand; nothing runs it, and it is unproven against the real server. | Take one, restore one bucket to prove it, then weekly (`docs/STORAGE-BACKUP.md`). |
| R8 | Production differs from what the migrations build. | Row-level security on every table and `rls_auto_enable`, created outside the migrations; one migration recorded as rolled back. | Dump-and-restore carries it; a rebuild from migrations does not. Decide which is wanted (§8.4). |
| R9 | `commit: "dev"` on the new platform. | Railway injects the commit; nobody else does. | `GIT_COMMIT_SHA` in the deploy step; `verify` fails without it. |
| R10 | Real-time silently broken behind a new proxy. | `/realtime` is outside `/api/v1`. | `verify` performs the upgrade. |
| R11 | The audit log records the wrong client address. | `TRUSTED_PROXY_HOPS` is a property of the proxy chain. | Measure it (§8.2, step 9). |
| R12 | The nightly smoke test targets hardcoded hosts. | The two failures this row used to name are fixed: the two-stream test plays files from this repository (PR #386), and the browser matrix was split so no part reaches its time limit. | Do not start a window on a red `master`; update the smoke test's targets with the move. |
| R13 | A platform change staged months ago and never applied sits on the current platform. | Private inventory. | Apply or discard it knowingly before step zero; do not let a domain change sweep it in. |
| R14 | Compute and database are in different regions today. | Private inventory. | A chance to fix it in move A: place compute next to the database, and re-measure the `DATABASE_URL` settings if latency changes. |
| R15 | **After the database move every screen looks unpaired, with no error anywhere.** | Row-level security travels with the data; a role that does not own the tables reads zero rows. Reproduced on 2026-12-09. | The application's role owns the database. `db copy` and `db compare` check it; `rehearse --move` demonstrates it. |
| R16 | Files are stored as absolute addresses. | About 25 columns — text, JSON and JSON-in-text — hold the storage host, including four per-screen emergency images. Copying the files without rewriting the addresses leaves every screen fetching from the old storage until the day it is switched off. | `db rehost` (dry run first). The audit log keeps the old addresses on purpose. |
| R17 | The capacity alarm cried wolf hourly. | It counted every screen ever paired — mostly dead test devices — against a fleet-size limit. | **Fixed and live** (PR #413, deployed 2026-12-09): it counts screens seen in the last 7 days in accounts that are not archived. §15.1. |
| R18 | A new GitHub home loses things a `git push` does not carry. | Releases (the APK catalogue screens update from), Actions secrets (two of which cannot be re-created: the Android signing keystore and `BACKUP_ENC_KEY`), the ruleset, open pull requests. | Prefer GitHub's **Transfer ownership** over a fresh push; either way set `PLAYER_APK_GITHUB_REPO` to the new `owner/name` and check every secret against the offline copies. The steps: `docs/GITHUB-TRANSFER.md`. |

---

## 11. Accounts and things that are not in the repository

A handover of infrastructure is also a handover of access. None of these is written down
in the repository, and each is needed:

1. **DNS for `venue-os.app`** — where the zone is hosted and who can edit it. The whole
   plan runs through it. Export the full record set (apex, `www`, mail records for
   `support@` and `sales@`, the Resend SPF/DKIM records) before changing anything; no
   record set is written down anywhere in the repository.
2. The domain's registrar account and its renewal date.
3. Railway, Vercel and Supabase — ownership, billing, and the unrelated projects that share
   those accounts and must not travel with this product (named in the private inventory).
4. GitHub — the repository, its Actions secrets (§5.1), its releases (the update
   catalogue), the ruleset.
5. Stripe, Resend, Sentry, the AI providers, Google Maps, UptimeRobot.
6. The Android keystore's offline copies and who holds them.
7. The current values of every variable on the API and web projects — exported by the
   owner straight into the new platform's secret store, never through a document.

---

## 12. What was proven on 2026-12-09, and what was not

**Proven (run and observed):**

- **The migrations build an empty database from scratch.** An image built from `1515eed`
  with the unmodified root `Dockerfile` stages, booted with `NODE_ENV=production` against
  an empty PostgreSQL 17.12 and Redis 8: 175 of 175 migrations applied, 112 tables, the
  deploy gate answered in 4–6 s, the two audit-log triggers refused an attempt to empty the
  table, `/api/v1/health/emergency-path` reported `db`, `redis`, `push` and `ws_signer` ok,
  the WebSocket upgrade at `/realtime` answered 101, CORS accepted the configured origin
  and refused a stranger, and the API reported the commit it was given through
  `GIT_COMMIT_SHA`. 15 checks passed, none failed. This settles a question the repository
  disagreed with itself about (`docker-compose.loadtest.yml` says the migrations do not
  build from empty).
- Without `GIT_COMMIT_SHA` the same image reports `commit: "dev"`.
- Without `DIRECT_URL` the boot-time migration fails (`P1012`, environment variable not
  found) and retries; the API does not start.
- **Production passes the kit's read-only verification**: 15 of 15, including the
  certificate chains, the WebSocket upgrade, CORS in both directions, the web build naming
  this API, and the same-origin gateway reaching the same process. Production runs
  `1515eed`, the commit this document was written against.
- The kit: its 62 test cases pass (environment rules, carry-over comparison, no secret value
  in any report, verification against stand-in servers including a real WebSocket
  handshake and each failure mode); it builds for Windows, Linux and macOS.

- **A database move keeps a paired screen paired** (`rehearse --move`, 27 checks passed,
  none failed). A screen was registered, paired and given its 180-day credential on server
  A; the database was copied to a second PostgreSQL server owned by an ordinary role; the
  API was started there with the same secrets, an empty Redis and a different origin. The
  credential issued **before** the move fetched the screen's manifest (200) and renewed
  itself without a pairing code. 112 of 112 tables, every row identical by fingerprint, 346
  indexes, 235 constraints, both audit-log triggers, 175 migrations recorded and "No pending
  migrations to apply" at boot. Controls: a role without ownership saw zero rows; an API
  with a regenerated `DEVICE_JWT_SECRET` answered 401.
- **`db copy`, `db compare` and `db rehost` behave as §7 says when run on their own**: a
  practice copy with the API running (warnings, not failures); a real copy (10 of 10); a
  second copy into the now non-empty target refused; one changed row caught by `compare`;
  the same database as source and target refused; `rehost` dry run changed nothing, refused
  the old platform's database and a URL in place of a hostname, applied 9 values across a
  text column, a JSON column and a JSON-in-text column in one transaction, left the
  audit-log row alone, and found nothing to do when run again.
- **The unmodified API runs against a storage server that is not Supabase.** The
  open-source storage server (`supabase/storage-api`, Apache-2.0, image `v1.25.7`) on a
  plain PostgreSQL and a local disk, behind a proxy that maps `/storage/v1/`: the API
  created its six boot-time buckets there with the right visibility, size caps and MIME
  lists, and upload, public read, byte-range read, listing, signed upload URL, resumable
  (TUS) upload creation and delete all answered as the product expects.
- Production's public schema does not depend on any Supabase schema: no default, foreign
  key, type or view leaves `public`, and there are no row-level-security policies.
- The kit's unit tests cover the new commands (connection-string handling, that a password
  never reaches a message, the refusals, the generated statements).

**Not proven:**

- **The storage move itself.** No file was copied. The copy tool
  (`scripts/storage-copy.mjs`) against either real server, the image-transform endpoint (it answered 404 with the
  transformer switched off — 22 call sites use it), the resumable upload's `Location`
  header behind a prefixing proxy (it came back without the `/storage/v1` prefix), and the
  current storage server release (the image tested is from July 2025) all need the real
  target. Its global upload limit must be at least 2 GiB or the `assets` bucket is refused.
- What a screen does with a video whose address is on a storage host its build does not
  trust (read from code: the native path refuses it). This is why the player release goes
  out first (§14.3).
- **A change of the product's domain.** Nothing here was tested against another domain; §14.5.
- That a bench screen accepts `api.venue-os.app` on the glass. The allowlist code says it
  will; §8.1 step 3 is the proof.
- The Windows build was cross-compiled and not executed on Windows. `preflight`'s memory,
  disk and console code for Windows is compiled, not exercised.
- Every "read from code" statement about Redis loss, the split between two Redis
  instances, and the 54 URL columns.
- Whether a released Railway hostname can be re-issued (R1).
- Restore time for the production database on a given target, and every cut-over step
  itself — nothing was moved.
- The rehearsal ran in a sandbox whose image build needed a proxy certificate added to the
  build stages; the application layers are those of the root `Dockerfile`.

---

## 13. Decisions for the owner

**D1 — Step zero.**
*Situation:* the API is reachable only at a provider's generated hostname that the fleet
has hardcoded. *Evidence:* §3; `HostAllowlist.kt` accepts any subdomain of `venue-os.app`.
*Recommendation:* approve §8.1 now, independent of any destination. *Risk:* low — both
names reach one process; the exposure is the web rebuild, which is an ordinary deploy, and
operators signing in once. *Validation:* bench screens of each class, a drill on them,
`verify` with `--baseline`, fleet check-in count. *Rollback:* two variables and a web
redeploy; minutes. *Decision:* go / not yet.

**D2 — The destination and the scope.**
*Situation:* "new infrastructure" has not been named; the plan works for any container
platform or a single Linux host. *Evidence:* §6 lists what it must provide; `preflight`
and `rehearse` test a candidate in an afternoon. *Recommendation:* decide compute first
(move A); treat the database (C) and the web (B) as separate decisions with their own
reasons; state the reason for each move — cost, control, a customer requirement, data
residency — because the reason picks the target. *Risk:* choosing all four at once.
*Validation:* a `preflight` and `rehearse` report from the candidate. *Rollback:* not
applicable until a move starts. *Decision:* which moves, to where, why.

**D3 — Storage (revised: the owner has decided to leave Supabase).**
*Situation:* the files must move too, and three places in the players name the storage
host. *Evidence:* §14.3; the unmodified API ran against a self-hosted storage server on
2026-12-09. *Recommendation:* ask the receiving team to run the open-source storage server
in front of their own disk or S3 bucket, at a name under the product's domain
(`storage.venue-os.app`); ship one player release that trusts that name **before** anything
moves; then copy, `db rehost`, switch. *Risk:* insisting on raw S3 with nothing in front
turns a configuration change into weeks of code. *Validation:* a bench screen of each class
plays a video and shows an emergency image from the new storage. *Rollback:* the old
bucket stays readable until decommissioned; `db rehost` with the hosts swapped.
*Decision:* storage server in front (recommended) / native S3 layer.
**Decided by the owner, 2026-12-09:** the receiving team provides the storage, in whatever
form is best for the product. That form is §14.3: an S3-compatible bucket with versioning
and a backup, the open-source storage server in front of it at `storage.venue-os.app`, and
the image transformer beside it.

**D4 — The window and the notice.**
*Situation:* moves A and C have a period in which a new alert may be late or cannot be
raised. *Evidence:* §8.2, §8.4. *Recommendation:* a window with schools closed; written
notice to each district's contact a week ahead that names the window and the new hostname
for their firewall. *Risk:* an unannounced window is the worst hour to discover a
district's firewall. *Validation:* the drill that closes the window. *Rollback:* per step.
*Decision:* the date, and who sends the notice.

**D5 — How the kit is distributed.**
*Situation:* the kit builds from the repository and is not published anywhere; the binary
is unsigned. *Evidence:* §7. *Recommendation:* hand the binary directly to the people doing
the move, with its SHA-256; do not publish it as a release or add a workflow for it unless
it will be used more than once. *Risk:* an unsigned executable trains people to click
through a warning — the checksum is the mitigation. *Validation:* `venueos-handover
version` prints the commit it was built from. *Rollback:* delete it. *Decision:* direct
hand-off / publish and sign.

**D6 — What travels: everything, or only what is alive.**
*Situation:* most of what is in production is test residue (§15), and the product cannot
hard-delete an account that has audit history — by design. *Evidence:* §15. *Recommendation:*
copy everything (it is the proven path and it is what keeps the screens paired), archive
the remaining dead accounts on the new side, and copy only the live accounts' files. A true
purge of test accounts is a separate, scoped piece of work (§15.3); buy it only if "the
rows exist but nobody sees them" is not clean enough. *Risk:* a hand-written purge on a
112-table schema is how a clean handover becomes a data incident. *Validation:* `db compare`
after the copy; the fleet page shows only live screens. *Rollback:* archiving is reversible.
*Decision:* copy-and-archive / commission the purge.
**Decided by the owner, 2026-12-09:** archive. Copy everything, archive the dead accounts
on the new side, copy only the live accounts' files. No purge.

**D7 — Ship the capacity-alarm fix.**
*Situation:* the hourly "CAPACITY CRITICAL: paired screens" email was a false alarm (§15.1).
*Evidence:* the count included every screen ever paired. *Recommendation:* open a pull request for the three files under
`apps/api/src/capacity/` and merge it through the normal gates. *Risk:* low — the alarm
still fires, on real load. *Validation:* the next hourly sample reads the live fleet.
*Rollback:* revert. *Decision:* open the pull request / raise the limit by hand meanwhile.
**Closed, 2026-12-09:** the fix reached `master` as PR #413 and is deployed; nothing further
to decide.

**D8 — The domain (not yet).**
*Situation:* the product may later live under another domain. *Evidence:* §14.5.
*Recommendation:* move the infrastructure first with `venue-os.app` unchanged; treat a
domain change as its own later project with its own player release. *Risk:* combining them
is the one way to make the demo screens need pairing again. *Decision:* later.

---

## 14. Leaving Supabase: the data move

The owner's requirement: a different database, a different storage, **and the demo screens
keep working without anyone pairing them again.** It can be met. This is how.

### 14.1 What "paired" is made of

A screen is paired when two things agree: a row in the `screens` table (its id, its
account, when it was paired, a credential counter), and a signed credential on the device
that names that row. The credential is signed with `DEVICE_JWT_SECRET`. It contains the
screen id, the account id and an expiry — **no hostname, no database name, no provider**.
So:

| If this travels unchanged… | …then |
|---|---|
| the `screens` rows (with everything else in schema `public`) | the server still knows each screen |
| `DEVICE_JWT_SECRET` | the server still believes each screen's credential |
| `DEVICE_SECRET_KEY`, `JWT_SECRET`, `SESSION_SECRET` and the rest of §5.1 | stored integration credentials still decrypt; operators stay signed in |
| the names the screens call (`venue-os.app`, and after step zero `api.venue-os.app`) | the screens still find the server |

Nothing else matters to pairing. Redis can start empty. The database can be a different
product on a different continent. This was run, not reasoned: §12.

### 14.2 The database — one command, proven

§8.4 is the runbook. In one line: stop the API, `venueos-handover db copy`, change two
variables, start the API. On the day it was rehearsed the copy of a fresh installation took
seconds; production's database is a few hundred megabytes, most of it audit history, so
expect minutes — the practice run measures it.

### 14.3 The files — three steps, in this order

Production holds a few gigabytes of uploads in eight buckets. The API talks to storage
through two variables (`SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`) and derives its trusted
storage origin from the first; it has no other tie to Supabase's storage.

**What to ask the receiving team for** (the owner's decision: they provide it, in the form
that is best for the product). Three things, all ordinary:

- an **S3-compatible bucket** with versioning switched on and a backup — this is where the
  bytes live, and it gives the files the backup they have never had (R7);
- **one container** for the storage server described below, with a small PostgreSQL schema
  for its index (their database server can host it, in a separate database);
- **one more container** for the image transformer the storage server calls (`imgproxy`),
  because 22 places in the product ask storage for a resized image. Its behaviour against
  the product is **unverified** — it was switched off in the rehearsal.

Not "an S3 bucket" alone — a small storage *server* in front of the bucket: the open-source `supabase/storage-api` (Apache-2.0,
**v1.77.1 or newer**: older ones let a second file over 6 MB replace the first at one upload address, which
`.github/workflows/storage-upload.yml` checks; one container, one small PostgreSQL schema of its own, an S3 bucket or a disk behind it),
reachable at `https://storage.venue-os.app/storage/v1/…`. It speaks the exact dialect the
API, the web app and the players already speak, so no API code changes and the stored
addresses keep their shape — only the hostname in front changes. The unmodified API ran
against exactly this on 2026-12-09 (§12). If they will only offer raw S3, that is item 5 of
§9: weeks, not days.

1. **First, a player release that trusts the new name.** The storage host is a constant in
   two places: `SharedVideoPolicy.kt` in the APK and `nativeMediaHosts.ts` in the web player.
   Both already accept `storage.venue-os.app` beside the current host (PR #422). What is left:
   update the firewall help page in three languages, ship a player release through the normal
   ladder, and wait until every demo screen runs it. Nothing has
   moved yet; this release is harmless on its own. It is a player-class change: the owner's
   go, a different vendor's review, and a bench screen.
2. **Copy the files** while the old storage keeps serving:
   `node scripts/storage-copy.mjs copy --from prod.env --to new.env` (a dry run), the same
   with `--apply`, then `verify --deep`. It never writes to the old storage. **Tested only
   against a stand-in server**; prove it on one bucket first. It takes `assets`,
   `branding-logos`, `floor-plans`, `customer-invoices` and `apks`; the staging and log
   buckets hold nothing worth carrying (§15.2). The manual is `docs/STORAGE-BACKUP.md`.
3. **Switch.** In the same window as the database move, or a later one: set `SUPABASE_URL`
   and the service key to the new server, run `venueos-handover db rehost --to new.env
   --old-host <old> --new-host storage.venue-os.app` (read the dry run, then `--apply`),
   rebuild the web app with `NEXT_PUBLIC_SUPABASE_URL` set, start the API. Check on a bench
   screen: a video plays, an image shows, an emergency drill shows its image.

Keep the old buckets readable until the owner declares the move over. They are the
rollback, and the only backup the files have ever had (R7).

### 14.4 The order of the whole thing

```
now        step zero: api.venue-os.app                  (§8.1)   screens never see a provider's name again
now        player release: trusts storage.venue-os.app  (§14.3)  harmless until used
any day    practice: db copy --source-live, boot, verify         measures the window
window 1   compute + database                           (§8.2, §8.4)
window 2   files + db rehost                            (§14.3)  may be the same night if practised
after      repoint backups; decommission the old side only when the owner says the move is over
```

### 14.5 If the domain changes later

Not now — the owner said so — but it shapes one decision today, so here is what is known.

- **Read from code:** an APK accepts as its server only the domain it was built for and
  that domain's subdomains. A screen running today's APK will not talk to another domain.
  The APK keeps its credential in its own native store, not in the page, so an **updated**
  APK built for the new domain still holds it.
- **Read from code:** a screen that is just a browser tab keeps its credential in that
  site's browser storage. A different domain is a different site; that screen must be
  paired again. There is no way around this for browser-only screens.
- **So the safe sequence, when the day comes:** build the APK for the new domain, deliver
  it through the *old* domain's update channel, wait for the fleet, and only then move the
  names — keeping the old domain answering for as long as any screen still runs the old
  build. **Unverified end to end**; it must be rehearsed on a bench screen before it is
  promised.
- Passkeys are bound to the domain and must be re-enrolled; every third-party registration
  in §5.3 changes.

This is why §14.3 puts storage at `storage.venue-os.app` and step zero puts the API at
`api.venue-os.app`: names under a domain the owner controls can be repointed forever
without a player release. A provider's hostname cannot.

### 14.6 A new GitHub home

The repository is also infrastructure: it builds the APK, holds the releases screens update
from, runs the backups, and gates every merge. **The step-by-step guide is
`docs/GITHUB-TRANSFER.md`.** The table says why a transfer is used and not a push.

| Thing | Does a plain `git push` to a new repository carry it? | What to do |
|---|---|---|
| Code and history | yes | — |
| Releases (`player-v*`, with the APK files) | **no** | Screens ask the API for updates; the API reads the releases of `PLAYER_APK_GITHUB_REPO` (default: the current repository). With no releases there, no screen is ever offered an update and the dashboard shows the latest version as unknown. Use GitHub's **Transfer ownership**, which keeps releases, issues, pull requests and redirects — or re-publish the current release and set the variable. |
| Actions secrets | **no** (they can never be read back) | Re-enter each from the owner's offline copy. Two cannot be regenerated: the Android signing keystore (a new key means every screen must be re-installed by hand) and `BACKUP_ENC_KEY` (a new key cannot open old backups). Prove the offline copies exist **before** anything else. |
| The merge ruleset and required checks | no | Recreate from `docs/governance/decisions/2026-10-31-required-checks-ruleset.md`. |
| Railway / Vercel deploy hooks | no | They follow the repository connection in each platform; reconnect or replace. |
| The old address, where it is written down | no | The public pages no longer link to the repository. A search for the old `owner/name` finds the defaults in scripts, `.railway/railway.ts` and the documents. |

GitHub's documentation says secrets "remain associated" with a transferred repository. Not
tried here: check each name after the transfer, and keep the offline copies.

---

## 15. Cleaning up before the handover

The owner asked for a handover with nothing extra in it. This is what is extra, what was
fixed, and what cleaning honestly costs. Exact figures are in the private inventory; the
proportions are what matter here.

### 15.1 The "too many screens" alarm — found and fixed

The hourly email "CAPACITY CRITICAL: Paired screens past 85% of plan limit" was not a
licence limit and no screen was ever refused. It is the capacity early-warning
(`apps/api/src/capacity/`), which judged *every screen that was ever paired and still
belongs to an account* against a fleet-size number set in production's `CAPACITY_LIMITS`.
Roughly four in five of those screens are test devices that have not checked in for more
than a month. The limit exists to warn when the telemetry load outgrows the database; a
silent screen is not load.

**Fixed and live.** PR #413 (merged and deployed on 2026-12-09, while this document was
being written — the same fix was reached independently here and dropped in favour of it):
the metric counts screens that are paired, not revoked, **seen in the last 7 days**, and in
an account that is not archived, and the email says "Active screens". The first samples
after the deploy read under a third of the limit, where the one before read well over it.
The email stops by itself; no setting needs changing.

### 15.2 What is extra

| Where | What | Clean-up |
|---|---|---|
| Accounts | Almost all are tests: a handful have a screen that checked in this month; about three quarters are already archived; over fifty are empty shells. | Archive the rest on the new side (the product's own, reversible feature). |
| Screens | About one in six is alive. The rest are dead test devices, plus a few dozen registrations that were never paired. | They stop counting with the fix above. Never-paired registrations are inert rows; they hold no credential that can fetch content. |
| Files | The main bucket holds nearly twice as many objects as there are asset records; roughly a quarter of its bytes are referenced by no record at all (an upper bound — JSON references were not followed), and nearly half of what remains belongs to accounts with no live screen. | Copy everything: it is a few gigabytes, and `scripts/storage-copy.mjs` copies whole buckets so that nothing a screen needs is missed. Clean up later, on the new side. |
| Buckets | A staging bucket with a few files from one September import; two private buckets that are empty; an old public screenshot bucket that a private one replaced. | Do not carry them. The API recreates the ones it needs at boot (proven). |
| Database | A few hundred megabytes, about 40% of it the audit log. Over a hundred indexes have never been used and about a third of the tables are empty — features that exist but have no data yet. | Leave it. The whole database is smaller than one video; removing indexes is a schema change with no measurable gain at this size. |
| Platforms | A change staged on the hosting platform months ago and never applied (R13); unrelated projects in the same provider accounts. | Discard or apply the staged change knowingly; the unrelated projects do not travel. |
| Repository | Several hundred branches, most of them merged; open pull requests (three on 2026-12-26: #380, #384, #528); `infrastructure/*.tf` (an AWS plan from an earlier idea that nothing uses); `design-incoming/`, `design-lab/`. | Delete merged branches (the owner's click, or on request); decide each open pull request; the directories are the owner's call — none is deployed. |

### 15.3 Why "just delete the test accounts" is not on offer

An account that has audit history cannot be hard-deleted: the audit log is append-only at
the database level and refuses to let its account go. That is a safety property of the
product, written into the schema, not an oversight — archiving is the supported way to
retire an account. A real purge would mean: on a scratch copy only, suspend the audit
log's protection, delete across 17 tables that block an account's removal and 44 more that
carry an account id with no link the database enforces, restore the protection, and prove
nothing belonging to a live account went with it. It can be built and rehearsed — two or
three days — but it deliberately discards audit history, so it needs the owner's written go
and should be done once, before the first customer, or never (D6). **Nothing was deleted
from production to write this, and nothing should be: the old system is the rollback until
the move is declared over, and it is switched off whole.**

---

## 16. Ready to sell: where it stands

Asked plainly: is this a finished product that can be handed to a buyer today? **The
product runs and the move is prepared and rehearsed. It is not yet "nothing left to do".**
This is the whole list.

**Done and proven**

- The API builds from the repository's `Dockerfile`, boots from an empty database, and
  passes its own checks (15 of 15); production passes the same checks.
- The database can move to another server with the screens still paired (27 of 27).
- The API runs against storage that is not Supabase with no code change.
- One tool checks the host, the settings, the copy and the result, and never shows a secret.

- The kit's commands, these documents and the capacity-alarm fix (§15.1) are merged.
- A new database server's certificate can be given as a file or as one setting (§9, item 3).
- Every setting the code reads is in the configuration reference (§9, item 6).
- There is a tool that backs up, copies and verifies the uploaded files, tested against a
  stand-in server only (§9, item 9).

**Open — before any move**

- `api.venue-os.app` does not exist yet. Step zero (§8.1) creates it on today's servers and
  proves it on a bench screen; every later step assumes it.
- A different database needs its own CA given to the API (§9, item 3), or the connection is
  encrypted but unverified.

**Open — small**

- The storage host and the old API hostname are constants in the players (§9, items 2 and 5).
- The Windows build of the kit has not been run on Windows.

**Open — needs a decision or real work**

- **Every player release so far shipped on a hardware-qualification override.** The rulebook
  calls this the Phase 1 gap. A buyer's engineers will ask; the honest answer is the
  override log, and the fix is a bench pass per hardware class.
- **No backup of the files has been taken** (R7). The tool is ready; the first run and one
  test restore are still to do.
- **The web app's container has not served a real screen.** It runs on Vercel today. The
  image builds and starts in GitHub Actions; a real proxy, WebKit and a bench screen are
  still to be checked (`docs/WEB-CONTAINER.md`).
- **No first-administrator bootstrap** for an empty installation (§9, item 8) — irrelevant
  to this move, which carries the existing administrator.
- Alert signing is symmetric; the next design (asymmetric, key held in a KMS) is written
  down in the rulebook and not built.
- The storage move and any domain change are planned, not rehearsed on the real target (§12).

