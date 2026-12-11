# Infrastructure handover — evidence (2026-12-09)

The raw findings behind `docs/INFRASTRUCTURE-HANDOVER.md`. Three read-only agents
re-verified `docs/SELF-HOSTING-MIGRATION.md` (written 2026-09-10) against HEAD `1515eed`,
and the lead read the live platforms through their read-only APIs. Nothing was changed
on any platform. No secret value was read: variable **names** only.

Caveat that applies to every git date below: this clone is shallow
(`git rev-parse --is-shallow-repository` = true), so "last changed" dates are unverified.

---

## A. Live platform inventory — deliberately not in this file

This repository is public. The read-only inventory of the running platforms (service
settings, which variables are set in production, database and bucket sizes, pending
platform changes) is operational detail that does not belong in public history. It is in
the private handover pack the owner holds (`VenueOS-Handover-Private-Inventory.md`,
produced 2026-12-09) and can be regenerated at any time from the three platform
dashboards. What matters for the public record:

- The platform facts differ from the September study: there are now **8** storage buckets
  (it counted 5), **175** applied migrations (it counted 115), and row-level security is
  **enabled on every table in `public`** with no policies (it recorded "zero RLS"). The
  application connects as the owning role, which bypasses RLS; the setting denies the
  Supabase `anon` / `authenticated` API roles by default.
- Production Postgres is **17.6**; a target must be 17 or newer to restore a dump.
- The API has **no custom domain**: screens and the web app address the Railway-generated
  hostname directly. That hostname cannot be moved to another provider.

---

## B. Agent report 1 — host coupling at HEAD `1515eed`

Overall: most of the coupling the 2026-09-10 document described is still there, with
three differences. **Changed:** the API's own Supabase trust checks now read
`SUPABASE_URL` (since 2026-10-10). **Changed:** APK bytes can now come from Supabase
storage; the version list and digest still come from GitHub. **New:** the product domain
is `venue-os.app` (hyphenated) — a search for `venueos` / `educms` misses it.

### B1. Hardcoded production hostnames — still present

Search: `grep -rEoh '[a-zA-Z0-9.-]+\.(up\.railway\.app|vercel\.app|supabase\.co)'` and the
same for `venueos|educms|venue-os`, over apps, packages, scripts, .github, infrastructure,
tools and root config; `node_modules`, `.git`, `.next`, `dist`, `build`, `.gradle` excluded.

| Hostname | Files: source / tests / docs | Most important source files | What the code does with it |
|---|---|---|---|
| `api-production-39a1.up.railway.app` | 14 / 7 / 9 | `apps/player/.../security/HostAllowlist.kt` (`STATIC_HOSTS`, `apiHosts`); `apps/player/.../bootstrap/ManagerBootstrap.kt` (`downloadManagerApk`); `apps/web/src/app/player/trustGuards.ts` (`BUILT_IN_ALLOWED_API_HOSTS`); `apps/edge/wrangler.toml` (`ORIGIN_URL`); `.github/workflows/{prod-smoke,keep-warm,deploy-reliability}.yml` | Allowlist (Android and web player trust it whatever the build flags say); hard fallback URL for the Manager APK download; edge-worker origin; CI smoke and warm targets. Also `scripts/ops-sweep.mjs` (default, overridable by `OPS_API_BASE`), `scripts/supabase-rotation.mjs` and `scripts/venueos.cjs` (fixed), `apps/web/scripts/beta/*.mjs`. |
| `bhdaxzfalaycfopvcopm.supabase.co` | 5 / 20 / 3 | `apps/api/src/storage/supabase-origin.ts` (`DEFAULT_SUPABASE_HOST`); `apps/web/src/app/cdn/assets/assetProxy.ts` (`SUPABASE_BASE`); `apps/web/src/app/player/nativeSharedVideo.ts` and `nativeZones.ts` (`STORAGE_HOST`); `apps/player/.../media/SharedVideoPolicy.kt` (`allowed()`) | API: fallback default, used only when `SUPABASE_URL` is unset. Web CDN proxy: fallback origin. Web player and Android native video: **hard allowlist with no override** (exact host match on storage URLs). |
| `educms-five.vercel.app` | 1 / 1 / 1 | `apps/web/src/lib/brand.ts` (`primaryDomain` of the educms brand) | Brand config value. |
| `venue-os.app` (+ `api.`, `staging-api.`, `app.`, `www.`) | 51 / 38 / 35 | `apps/player/app/build.gradle.kts` (default `PLAYER_BASE_URL`); `apps/player/manager/build.gradle.kts` (default `API_ROOT`); `HostAllowlist.kt` `STATIC_HOSTS`; `apps/web/src/components/screens/connectPaths.ts` (`CANONICAL_WEB_ORIGIN`); `apps/web/src/lib/brand.ts`; `.github/workflows/android-player-apk.yml`; `scripts/wait-for-web-deploy.cjs` | Build defaults, allowlist suffix, canonical link origin. Also email text (`support@venue-os.app`), User-Agent strings, i18n strings, `public/.well-known/security.txt`. |
| `educms.app` / `api.educms.app` / `cdn.educms.app` | 0 live | commented out in `apps/edge/wrangler.toml`; a User-Agent string in `screens.controller.ts` | Comments and examples only. |

`*.supabase.co` also appears as a wildcard in `apps/web/next.config.ts`
(`images.remotePatterns`, the dashboard report-only CSP `frame-src`). `.vercel.app`
appears as a wildcard only in the API's development-only CORS fallback (`main.ts`).

### B2. Web build-time API origin — still baked in at build; no runtime configuration

- `apps/web/src/lib/api-url.ts`: `export const API_URL = process.env.NEXT_PUBLIC_API_URL || FALLBACK`
  with `FALLBACK = 'http://localhost:8080/api/v1'`. 57 non-test files under `apps/web/src`
  read `process.env.NEXT_PUBLIC_API_URL` directly; many widgets carry their own
  `localhost:8080` fallback.
- Player: `apps/web/src/app/player/page.tsx` `apiRootPolicy()` builds its trust root from
  build-time env (`NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_API_ROOT_ALLOWLIST`) plus
  `window.location.origin`. `?api=` is accepted at runtime only if its host is on that
  allowlist or on `BUILT_IN_ALLOWED_API_HOSTS` (the Railway host).
- Same-origin gateway: `apps/web/src/app/player/apiOrigin.ts` — after 3 network-class
  failures the player moves to the page's own origin; `onDirectOriginProven` moves it back
  after a 5-minute dwell, at most 2 failed returns per session. The gateway is
  `apps/web/src/proxy.ts` (matcher `/api/v1/:path*`, allowlisted control-plane paths only,
  adds `GATEWAY_SHARED_SECRET` and client-IP headers). Whether Next inlines
  `NEXT_PUBLIC_*` into that server bundle is **unverified**.
- `next.config.ts` has no `rewrites()`. `apiOriginForCsp()` is evaluated at build time and
  feeds only the report-only CSPs; the enforced baseline CSP names no API host.
- `apps/web/vercel.json` holds only the `ignoreCommand`.
- No runtime-config endpoint: `grep "runtime-config|runtimeConfig|__RUNTIME|window.__ENV|publicRuntimeConfig"`
  and `grep "env-runtime|/api/config|/config.json|runtime-env"` over `apps/web/src` and
  `apps/api/src` returned nothing.

Verdict: a built web bundle cannot be pointed at a different API host at run time.

### B3. Dockerfiles — no web Dockerfile

`find . -name 'Dockerfile*'` (outside `node_modules`) finds only `./Dockerfile` (the API:
builder → proddeps → runner) and `./apps/renderer/Dockerfile`. `next.config.ts` does not
set `output: 'standalone'`. `railway.json` holds only the deploy section.

### B4. Android player base URL and pinned hosts — still pinned

- `apps/player/app/build.gradle.kts`: `-PplayerBaseUrl` → env `PLAYER_BASE_URL` →
  `"https://venue-os.app/player"`. Manager: `-PmanagerApiRoot` → env `MANAGER_API_ROOT` →
  `"https://venue-os.app"`.
- Pinned whatever the flags say (`HostAllowlist.kt`):
  `STATIC_HOSTS = ("venue-os.app", "api-production-39a1.up.railway.app", "github.com")`;
  `apiHosts` = the `PLAYER_BASE_URL` host plus the Railway host, hardcoded.
- `SharedVideoPolicy.allowed()` requires host `bhdaxzfalaycfopvcopm.supabase.co` and a path
  under `/storage/v1/object/{public,sign}/assets/`.
- `ManagerBootstrap.downloadManagerApk()` falls back to
  `https://api-production-39a1.up.railway.app/api/v1/player/manager-apk/latest`.
- `ApiRoot.resolve(saved, playerBaseUrl, isApiRootAllowed)` returns `playerBaseUrl` minus
  `/player` when the saved root is blank or fails `HostAllowlist::isApiHost`; it logs a
  warning once when it overrides a persisted value.

### B5. OTA — changed: bytes can come from storage; the catalogue is still GitHub

- The device posts to `$apiRoot/api/v1/player/update-check`; it never queries GitHub itself.
- `player-ota.controller.ts` `resolveLatestReleaseInfo()` reads
  `https://api.github.com/repos/${PLAYER_APK_GITHUB_REPO || 'gschiemann/EDUCMS'}/releases`.
- New: `apps/api/src/player-ota/apk-storage.ts` — `/apk/v/:vc` answers 302 to a 1-hour
  signed URL in the private bucket (`PLAYER_APK_STORAGE_BUCKET`, default `apks`; kill
  switch `PLAYER_APK_STORAGE_REDIRECT`), else the API proxies the GitHub asset.
  `scripts/upload-apks-to-storage.mjs` is wired into `android-player-apk.yml`.
- No independent catalogue endpoint (`grep -i catalog apps/api/src/player-ota`).
- **Still true:** when GitHub is unreachable the API answers `{ uptoDate: true }`
  (non-OK response and thrown error both), logged at warn level only.

### B6. Asset CDN proxy — still falls back to the production Supabase project

`apps/web/src/app/cdn/assets/assetProxy.ts`:
`SUPABASE_BASE = process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://bhdaxzfalaycfopvcopm.supabase.co'`.
`NEXT_PUBLIC_SUPABASE_URL` is declared nowhere: absent from `env-schema.ts`,
`docs/ENVIRONMENT.md` and `.env.example` (`grep -rln NEXT_PUBLIC_SUPABASE_URL` finds only
this file and the September document).

### B7. Cookies under `NODE_ENV=production` — unchanged; nothing configurable

- API session cookie `edu_cms_sid` (`apps/api/src/main.ts`): `httpOnly`, `secure`,
  `sameSite: 'none'`, 8 h rolling. CSRF cookie (`security/csrf.middleware.ts`): `secure`,
  `sameSite: 'none'`. OAuth binding and Clever state cookies the same; OIDC `lax`.
- Web BFF (`apps/web/src/lib/session-bff.ts`, `panic-bff.ts`): `lax` / `strict`, `secure`
  when the request is https.
- No `domain:` on any cookie; no env var controls SameSite, Secure or Domain.

### B8. Reverse-proxy requirements

- WebSocket gateway: `/realtime` **at the API root** (`realtime.gateway.ts`
  `@WebSocketGateway({ path: '/realtime' })`); there is no global prefix, each controller
  carries `api/v1`. SSE and time are `/api/v1/realtime/sse`, `/api/v1/realtime/time`.
- `TRUSTED_PROXY_HOPS` default 2 ("the measured Railway chain"), read in
  `security/client-ip.ts` `trustedProxyHopCount()`; values below 1 fall back to 2.
  Separately `main.ts` hardcodes `set('trust proxy', 1)`.
- CORS: `ALLOWED_ORIGINS` (csv, exact origins, credentials on). Production refuses to boot
  without it. Its first entry also seeds web links
  (`PUBLIC_WEB_URL` → `NEXT_PUBLIC_WEB_URL` → first `ALLOWED_ORIGINS` entry).

### B9. `apps/edge` — not deployed by anything in the repository

`wrangler.toml` has `workers_dev = true`, `ORIGIN_URL` = the Railway host, and the
production route commented out. No workflow or script calls `wrangler deploy`
(`grep -rln "apps/edge|wrangler"` over `.github`, root `package.json`, `turbo.json`,
`scripts` finds only `dependabot.yml` and a source-scan root).

### B10. `infrastructure/*.tf` — stale and unused

AWS provider `~> 5.0`: VPC and subnets, ECS cluster and task behind an ALB with WAF, RDS
Postgres, ElastiCache Redis, S3 asset and object-locked audit buckets, CloudFront,
CloudWatch alarms and IAM roles. No workflow references Terraform; the only documents
that mention it are under `docs/archive/2026-04-original-design/`. It describes a target
(ECS + RDS) that production never ran on.

---

## C. Agent report 2 — everything that holds or moves data, at HEAD `1515eed`

Read-only: every runtime claim below comes from reading code or documents, not from
running anything. The September document's numbers are stale; use these.

### C1. Object storage

- `apps/api/src/storage/supabase-storage.service.ts`, class `SupabaseStorageService`:
  **1 264 lines, 33 public members**, imported by **28 non-spec files** (September said
  808 / 22 / 18). Helpers: `storage-transport.ts`, `storage-stream.ts`.
- Two more clients bypass it: `customers/customer-invoice-storage.service.ts`
  (supabase-js directly) and `player-ota/apk-storage.ts` (raw REST + signed URLs).
- Protocol: **Supabase Storage REST, not S3** — `POST ${url}/storage/v1/object/${bucket}/${path}`
  with the service key; signed URLs and bucket management through `@supabase/supabase-js`;
  resumable uploads through Supabase's TUS endpoint (6 MB chunks). Bucket
  `allowedMimeTypes` / `fileSizeLimit` are re-asserted on every boot (`onModuleInit`).
- No abstraction: `grep "S3Client|@aws-sdk|minio|MinIO|StorageProvider|IStorage|interface .*Storage"`
  under `apps/api/src` finds no storage interface and no S3 implementation.
- Buckets named in code: `assets` (public), `branding-logos` (public), `floor-plans`,
  `import-staging`, `bug-screenshots-private`, `bug-screenshots` (public, legacy),
  `device-logs-private`, `customer-invoices` (the service refuses to run if it is public),
  `apks` (override `PLAYER_APK_STORAGE_BUCKET`).
  *Lead's note:* the live project has eight buckets and **no `customer-invoices` bucket**
  — it has never been created in production.
- Environment: API `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`; web
  `NEXT_PUBLIC_SUPABASE_URL` (one use, `assetProxy.ts`).

### C2. Persisted absolute URLs

- Every stored value carries the host: `uploadToBucket` returns
  `${SUPABASE_URL}/storage/v1/object/public/<bucket>/<path>` (public buckets) or
  `${SUPABASE_URL}/storage/v1/object/<bucket>/<path>` (private, re-signed on read).
- About **54 String columns** are candidates (which hold storage URLs rather than external
  URLs is unverified per column): `Asset.fileUrl`, `Asset.posterUrl`, `Template.bgImage`,
  `Template.thumbnail`, `Screen.photoUrl`, the 24 `Screen.emergency*AssetUrl` /
  `Screen.drill*AssetUrl` columns, `TenantBranding.{logoUrl,faviconUrl,ogImageUrl,fontHeadingUrl,fontBodyUrl}`,
  `FloorPlan.imageUrl`, `EmergencyMessage.{mediaUrls,audioUrl}`,
  `ScreenEmergencyOverride.mediaUrl`, `ScreenFilePlayback.fileUrl`,
  `VideoTranscodeJob.{sourceUrl,outputUrl}`, `StreamChannel.thumbnailUrl`,
  `PosMenuItem.imageUrl`, `MenuItem.imageUrl`, `Game.{homeLogoUrl,awayLogoUrl}`,
  `RosterPlayer.photoUrl`, `Sponsor.logoUrl`, `CustomCue.mediaUrl`, `Bug.screenshotUrl`,
  `Team.logoUrl`, `SportsPerson.photoUrl`, `SocialPost.{mediaUrl,thumbnailUrl}`.
- There are also 51 `Json` columns; asset URLs are embedded in zone configurations
  (`apps/api/scripts/optimize-existing-assets.ts`). Not counted.
- Paths rather than URLs (survive a host move): `CustomerInvoice.pdfStoragePath`,
  `ScreenDiagnosticsRequest.logObjectKey`.
- **No script rewrites hosts** (searched `scripts/`, `apps/api/scripts/`,
  `packages/database` for `rewrite.*url|old_host|new_host|replace(.*supabase|STORAGE_PUBLIC_BASE`).

### C3. Supabase-only image transform

`apps/web/src/lib/asset-image.ts` `transformedImageUrl()` rewrites
`/storage/v1/object/public/` to `/storage/v1/render/image/public/…`; 22 call sites in 14
files. On failure `installThumbTransformFallback()` (`components/providers.tsx`) silently
swaps back to the full-resolution original.

### C4. Database

- 175 migration directories; `migration_lock.toml` pins `postgresql`; Prisma resolves 5.22.0.
- No `CREATE EXTENSION` in any migration. RLS in migrations: one table
  (`platform_costs`, in `20261018180000_customer_business_domain`), no `CREATE POLICY`.
  *Lead's note:* production has RLS enabled on all 112 tables and a function
  `rls_auto_enable` that no migration creates — **production differs from what the
  migrations alone build.** A dump-and-restore carries it; a database built from
  migrations does not have it.
- Triggers and plpgsql functions, all for audit-log immutability:
  `20260526010000_audit_log_immutability`, `20260531000000_audit_logs_immutable`,
  `20260609000000_dedupe_audit_immutability_triggers`, `20260717120000_audit_logs_block_truncate`.
- Datasource: `url = env("DATABASE_URL")` (runtime pool — Supavisor session mode, port
  5432, `connection_limit=10&pool_timeout=20`; production refuses to boot when it is unset
  or asks for `pgbouncer=true`); `directUrl = env("DIRECT_URL")` (what `migrate deploy`
  uses at boot).
- **Database TLS is pinned to Supabase's CA**: the image ships
  `/etc/ssl/venueos/supabase-prod-ca-2021.crt` and the build fails on a digest mismatch or
  an expiry inside 180 days. Production URLs use `sslaccept=strict&sslcert=<that path>`.
  A new database host needs its own CA or different URL parameters.
- Whether the migrations build an empty database from scratch was contested in the
  repository (`docker-compose.loadtest.yml` says no; `20260422999999_repair_baseline_drift`
  exists to fix it). *Lead's note:* settled by the rehearsal recorded in
  `docs/INFRASTRUCTURE-HANDOVER.md`.

### C5. Boot sequence

- Image: three stages on `node:22.23.5-alpine` pinned by digest, `USER node`,
  `EXPOSE 8080`, `CMD ["./scripts/railway-start.sh"]`.
- `scripts/railway-start.sh`: exits 1 without `DATABASE_URL`; unless `SKIP_MIGRATE` is
  set, runs `prisma migrate deploy` with 6 attempts and 15/30/45/60/75 s backoff; then
  `exec node apps/api/dist/main.js`.
- `main.ts`: `assertRequiredSecretsAtBoot()` and `assertKeyRingsAtBoot()`; Redis session
  store or the memory store; `app.listen`; then a guarded schema safety net,
  `ensureSystemPresets(prisma)` and `backfillManagedAssetHashes` in the background.
- Deploy gate `GET /api/v1/health/started`: a one-way latch, 503 until the database has
  answered a real query and Redis has settled, with a 45 s ceiling.
- Minimum environment: `DATABASE_URL`, `DIRECT_URL`, `JWT_SECRET`, `SESSION_SECRET`,
  `DEVICE_SECRET_KEY` (≥ 64 hex for the envelope master key), `DEVICE_JWT_SECRET`,
  `ALLOWED_ORIGINS`; effectively `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY`; `REDIS_URL`
  optional.

### C6. Compose files

`docker-compose.yml` (api, `postgres:15-alpine`, `redis:7-alpine`, growthbook, mongodb)
sets `command: ["node", "apps/api/dist/main.js"]` on the api service — that bypasses
`railway-start.sh`, so **migrations do not run**, and it runs `NODE_ENV=development`. It
is a development file, not an installer. `docker-compose.loadtest.yml` is a disposable
tmpfs stack that sets `SKIP_MIGRATE` and builds its schema with `db push`.

### C7. `scripts/venueos.cjs`

Subcommands `gates`, `verify`, `status`, `env up [--no-build]`, `env down`. `env up`
creates a network, starts `postgres:16-alpine`, builds the root Dockerfile, generates the
four required secrets with `crypto.randomBytes(32)`, runs the image with
`NODE_ENV=production` on port 18080 with no Redis and no storage, and waits on
`/api/v1/health` (the always-200 liveness answer, not the `started` gate).

### C8. Backups

- `db-backup.yml`: daily `pg_dump -Fc --no-owner --no-privileges` of the whole database
  (secret `SUPABASE_DB_URL`, `postgres:17-alpine`, `PGSSLMODE=verify-full`), encrypted with
  `openssl enc -aes-256-cbc -pbkdf2 -iter 200000` under `BACKUP_ENC_KEY`, stored as an
  Actions artifact for 30 days.
- `db-restore-drill.yml`: weekly restore into a throwaway `postgres:17-alpine`, asserting
  rows in `tenants`, `users`, `screens`, `audit_logs`, `playlists`.
- **The storage buckets have no backup at all** (`grep "rclone|aws s3 sync|s3 cp|mc mirror|storage.*backup|backup.*bucket|bucket.*backup"`
  over `.github`, `scripts`, `infrastructure`: nothing).
- The dump contains the encrypted columns of C11: a restore is unreadable without the
  matching keys.

### C9. Redis

- Uses: signed pub/sub fan-out, leader leases (`venueos:lease:*`), the express-session
  store, throttler storage, login and pairing lockouts, AI rate limits, token revocation
  (mirrored to Postgres `RevokedCredential`), the device-credential cache, emergency
  revision epochs, OTA delivery memo, sports console state, feed pacing.
- `REDIS_BOOT_CAP_MS = 7_000`: boot never waits longer than 7 s for Redis.
- Without Redis: realtime falls back to polling plus local delivery; sessions are held in
  memory; `POST /auth/logout` throws; throttling is per process;
  `/health/emergency-path` reports degraded.
- Losing Redis **contents** at cut-over (read from code, not tested): every operator
  session ends (refresh tokens are durable in Postgres); revocations are restored from
  Postgres; emergency epochs read as 0, costing each screen one manifest fetch; lockouts,
  rate limits, caches and leases reset. No business-critical state lives only in Redis.

### C10. First tenant and administrator

- `POST /api/v1/signup` creates a tenant and its first `DISTRICT_ADMIN`; closed by
  `SIGNUP_DISABLED=1`; works without Stripe or email; never creates a `SUPER_ADMIN`.
- `packages/database/prisma/seed.ts` seeds demonstration tenants; in production it seeds
  a `CONTRIBUTOR`, never a super-admin.
- **No bootstrap path exists** (`grep "SUPER_ADMIN_EMAIL|BOOTSTRAP_TOKEN|BOOTSTRAP_ADMIN|FIRST_ADMIN|SEED_ADMIN|INITIAL_ADMIN|ADMIN_EMAIL|ADMIN_PASSWORD"`):
  the first `SUPER_ADMIN` on an empty database needs a manual database update. A migrated
  database already has one.

### C11. Secrets, sessions and device credentials across a move — the section that matters most

Boot-required: `JWT_SECRET`, `SESSION_SECRET`, `DEVICE_SECRET_KEY`, `DEVICE_JWT_SECRET`
(`apps/api/src/security/required-secret.ts`). Rotation windows exist only for
`DEVICE_JWT_SECRET_PREVIOUS` and `DEVICE_SECRET_KEY_PREVIOUS` (`security/key-ring.ts`).

**Encrypted at rest under an environment-held key — the key must move with the data:**

| Key | Columns |
|---|---|
| `DEVICE_SECRET_KEY` (first 64 hex = AES-256-GCM master key) | `StreamProviderConnection`, `PosProviderConnection`, `AdNetworkConnection`, `SocialProviderConnection` (`encryptedCreds` + `encryptedDataKey`); `DesiredDeviceSettings.wifiSecret`; `Tenant.aiKeyEncrypted`; `User.mfaTotpSecret` |
| `SSO_ENCRYPTION_KEY` | `TenantSSOConfig.x509Cert`, `TenantSSOConfig.oidcClientSecret` |
| `CLEVER_ENCRYPTION_KEY` | `Tenant.cleverAccessToken` |

`KeyRotationRewrapService` re-wraps rows onto a new `DEVICE_SECRET_KEY` during a window;
nothing equivalent exists for the SSO or Clever keys.

Signed with environment keys and held by clients (a change invalidates them):
`JWT_SECRET` (operator JWTs, MFA challenges, upload tickets, the email-code HMAC);
`SESSION_SECRET` (session cookies); `DEVICE_JWT_SECRET` (**every paired screen's 180-day
device token — a change answers 401 to the whole fleet**); `DEVICE_SECRET_KEY` as an HMAC
key (the WebSocket fan-out envelopes, stream tickets, `X-Device-Auth`, OTA download tags);
`PROXY_RENDER_SECRET`; `SPORTS_FEED_SECRET` (bearer tokens held by score-feed vendors);
`SPORTS_CONSOLE_SECRET`; `SPORTS_BEACON_SECRET`. `GATEWAY_SHARED_SECRET` and
`SESSION_BFF_SECRET` must be identical on web and API.

Plain in the database (move with the data): `TenantWebhook.signingSecret`,
`Tenant.usbIngestKey`. Hashed without a key (portable): refresh tokens, API keys, panic
devices, invites, reset tokens; `User.passwordHash` is Argon2.

`docs/SECRET-ROTATION.md` does not list `SSO_ENCRYPTION_KEY` or `CLEVER_ENCRYPTION_KEY` in
its consumer map. Whether production has them set is unverified by the agent.
*Lead's note:* neither name is among the variables set on the production API service, so
SSO and Clever are not configured there today; nothing is encrypted under them.

---

## D. Agent report 3 — everything outside the code the product depends on

### D1. Environment variables

- `apps/api/src/config/env-schema.ts`: **286 declared entries** (3 retired, 76 kill
  switches; 41 of type `secret`). The file is documentation that CI checks, not a runtime
  import. There is no `required` field — "production refuses to boot" is prose in `note` —
  and no machine-readable export; `apps/api/tools/env-scan.cjs` `loadEnvSchema()`
  transpiles the TypeScript in memory.
- Refuses to boot in production without: `DATABASE_URL`, `ALLOWED_ORIGINS`, `JWT_SECRET`,
  `SESSION_SECRET`, `DEVICE_SECRET_KEY`, `DEVICE_JWT_SECRET`.
- Needed but not boot-fatal: `SSO_ENCRYPTION_KEY` (first SSO use), `RESEND_API_KEY`
  (sending mail), `PUBLIC_API_BASE_URL` (OAuth answers 503), `SUPABASE_URL` +
  `SUPABASE_SERVICE_ROLE_KEY` (storage), `APP_PUBLIC_URL` / `WEB_PUBLIC_URL` (default to
  localhost).
- **Undeclared in the schema:** `WEBAUTHN_RP_ID`, `WEBAUTHN_ORIGINS`
  (`apps/api/src/auth/webauthn-config.ts`), `SKIP_MIGRATE` (`scripts/railway-start.sh`).
- The web app has no declaration file. Its production variables: `NEXT_PUBLIC_API_URL`,
  `NEXT_PUBLIC_API_ROOT_ALLOWLIST`, `NEXT_PUBLIC_ASSET_CDN`, `NEXT_PUBLIC_SENTRY_DSN`,
  `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_GROWTHBOOK_*`, `NEXT_PUBLIC_SIGNUP_OPEN`,
  `NEXT_PUBLIC_FF_*`, `NEXT_PUBLIC_CMS_BRAND`; server-side `SENTRY_DSN`,
  `GATEWAY_SHARED_SECRET`, `SESSION_BFF_SECRET`, `INTERNAL_API_URL`, `CRON_SECRET`,
  `CSP_SCRIPT_SRC_ENFORCE`, `CSP_REPORTING_DISABLED`.
- The renderer reads only `apps/renderer/src/config.ts` (`PORT`, `RENDERER_*`,
  `PUPPETEER_EXECUTABLE_PATH`, `CHROME_PATH`) and needs no secret.
- Values that contain a hostname and change with the hosts — API: `ALLOWED_ORIGINS`,
  `APP_PUBLIC_URL`, `PUBLIC_WEB_URL`, `WEB_PUBLIC_URL`, `PUBLIC_API_BASE_URL`,
  `RENDERER_URL`, `REDIS_URL`, `DATABASE_URL`, `DIRECT_URL`, `SUPABASE_URL`, `SENTRY_DSN`,
  `CLEVER_REDIRECT_URI`, `CLEVER_POST_CONNECT_URL`, `SPOTIFY_BUSINESS_REDIRECT_URI`,
  `EMERGENCY_MEDIA_ALLOWED_HOSTS`, `PLAYER_APK_HOST_ALLOWLIST`, `PLAYER_APK_URL`,
  `EMAIL_FROM`, `TRUSTED_PROXY_HOPS` (proxy-chain depth), `WEBAUTHN_RP_ID`,
  `WEBAUTHN_ORIGINS`. Web: `NEXT_PUBLIC_API_URL`, `INTERNAL_API_URL`,
  `NEXT_PUBLIC_API_ROOT_ALLOWLIST`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_ASSET_CDN`.
  APK build: `PLAYER_BASE_URL`, `MANAGER_API_ROOT`.

### D2. Third-party services, and what is registered on the provider's side

| Service | Configured by | Registered with the provider and pointing at our host |
|---|---|---|
| Stripe | `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRICE_*` | **Webhook** `POST {API}/api/v1/billing/webhook` (`billing-webhook.controller.ts`); events `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `customer.subscription.{created,updated,deleted}`, `invoice.{paid,payment_succeeded,payment_failed}` |
| Resend | `RESEND_API_KEY`, `EMAIL_FROM`, `EMAIL_REPLY_TO` | Sending-domain DNS (SPF, DKIM); no webhook. The records are documented nowhere in the repository |
| Sentry | `SENTRY_DSN` (API and web), `NEXT_PUBLIC_SENTRY_DSN` | Nothing; source-map upload is disabled |
| Anthropic, OpenAI, Gemini, Pexels | `*_API_KEY`, `AI_*` caps | Nothing |
| Supabase | `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `DATABASE_URL`, `DIRECT_URL` | Nothing |
| GitHub API | `GH_TOKEN` / `GITHUB_TOKEN`, `PLAYER_APK_GITHUB_REPO` | Nothing; the OTA catalogue is the repository's Releases |
| Square | `SQUARE_*` | **OAuth callback** `{API}/api/v1/pos/oauth/square/callback` and **webhook** `{PUBLIC_API_BASE_URL}/api/v1/pos/webhook/square` (the URL is part of Square's HMAC) |
| Clover, Lightspeed, Shopify | `*_CLIENT_ID/SECRET` | **OAuth redirect** `{API}/api/v1/pos/oauth/:provider/callback` |
| Instagram / Facebook | `INSTAGRAM_*`, `META_*` | **OAuth callback** `{API}/api/v1/integrations/social/oauth/:provider/callback` |
| Clever | `CLEVER_*` | **Redirect** `{API}/api/v1/integrations/clever/callback` |
| Spotify, Apple Music | `SPOTIFY_BUSINESS_*`, `APPLE_MUSIC_TEAM_ID` | **Redirects** under `/api/v1/music/oauth/…` |
| Tenant SSO (SAML, OIDC) | `SSO_ENCRYPTION_KEY`, `WEB_PUBLIC_URL` | **On each customer's identity provider:** `{API}/api/v1/auth/sso/:tenantSlug/saml/callback`, `…/oidc/callback` |
| Passkeys (WebAuthn) | `WEBAUTHN_RP_ID` + `WEBAUTHN_ORIGINS`, else derived from `ALLOWED_ORIGINS` | Credentials are bound to the web hostname |
| Google Maps / Places | `GOOGLE_MAPS_API_KEY` | A key restriction by referrer or IP, if one is set |
| Sports score feeds | `SPORTS_FEED_SECRET` | **Vendors hold a feed URL built from our Host header** (`sports.controller.ts`) |
| Weather, geocoding, open data feeds | public URLs | Nothing; outbound only |
| GrowthBook | `GROWTHBOOK_*` | Nothing |
| Google Fonts | none | Nothing; boards load it at run time |
| UptimeRobot | none | **Monitors** point at the API and web hosts (`docs/UPTIME_MONITORING.md` — "unconfirmed, owner action") |

There is no Twilio or push-notification code.

### D3. Security configuration bound to hostnames

WebAuthn RP ID and origins (`auth/webauthn-config.ts`); the CORS allowlist (`main.ts`);
host-only cookies with `Secure` + `SameSite=None` in production; the web CSP
(`apps/web/next.config.ts`, nonce in `src/proxy.ts`); OAuth redirect bases
(`security/public-api-base.ts`); HSTS `max-age=31536000; includeSubDomains` on the web
app; the player service worker `/sw-player.js` with scope `/player`; no Android app links
(`.well-known/assetlinks.json` does not exist) — the APK uses its hardcoded allowlist.

### D4. GitHub Actions

28 workflows. Secrets referenced: `RELEASE_KEYSTORE_BASE64`, `RELEASE_KEY_ALIAS`,
`RELEASE_KEY_PASSWORD`, `RELEASE_STORE_PASSWORD`, `SUPABASE_URL`,
`SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_DB_URL`, `BACKUP_ENC_KEY`, `LHCI_GITHUB_APP_TOKEN`,
`PROD_SMOKE_EMAIL`, `PROD_SMOKE_PASSWORD`, `ROUTINE_FIRE_URL`, `ROUTINE_FIRE_TOKEN`.
Variable: `PROVENANCE_OWNER_EMAILS`.

Production URLs written into CI and scripts:

| Where | Value |
|---|---|
| `.github/workflows/keep-warm.yml` | the Railway API health URL |
| `.github/workflows/prod-smoke.yml` | the Railway API (`API`, `PROD_SMOKE_API`) and `https://venue-os.app` (`WEB_ORIGIN`, `PROD_SMOKE_BASE`, `WEBKIT_NAV_BASE`) |
| `.github/workflows/deploy-reliability.yml` | `NEXT_PUBLIC_API_URL` for the web build test |
| `.github/workflows/android-player-apk.yml` | default `PLAYER_BASE_URL` |
| `scripts/wait-for-web-deploy.cjs` | `WEB_ORIGIN` default |
| `scripts/ops-sweep.mjs` | `OPS_API_BASE` default |
| `scripts/venueos.cjs`, `scripts/supabase-rotation.mjs` | fixed |

### D5. Deploy wiring

Railway and Vercel both deploy from their GitHub integrations on push to `master`
(`checkSuites: false` — neither waits for CI). No deploy hook and no CLI deploy in CI.
`apps/web/vercel.json` holds only the ignore command. The API reaches the renderer over
Railway's private network (`RENDERER_URL=http://renderer.railway.internal:8080`); the
renderer listens on IPv6 `::` by default.

### D6. Background work and the single leader

13 `*.cron.ts` files and about 25 further interval services under `apps/api/src`.
Leadership is a **Redis lease** (`realtime/leader-lease.service.ts`: key
`venueos:lease:<name>`, atomic SET NX PX with a fencing token, 30 s TTL renewed every
third). **If Redis is unreachable every replica assumes leadership** — with more than one
replica and no Redis, jobs run twice (the synthetic emergency drill is the exception: it
does not run degraded). Replica count is a platform setting, not an environment variable.

### D7. The API container

`node:22.23.5-alpine` pinned by digest; runtime packages `openssl chromium nss freetype
harfbuzz ca-certificates ttf-freefont font-noto ffmpeg libheif-tools`; runs as `node`;
listens on `0.0.0.0:$PORT` (default 8080). Build-time assertions: Chromium present;
ffmpeg with libx264, the `scale` filter's `out_transfer` option (ffmpeg 8 or newer) and
bwdif; a HEIC self-test; the pinned CA's digest and expiry. No memory limit is stated for
the API (the capacity watcher assumes 8 GiB when `NODE_OPTIONS` sets no heap size); the
renderer wants 1–2 GB.

### D8. Domains and DNS

No DNS record set is written down anywhere in the repository. In use: web
`https://venue-os.app` (player at `/player`); API on Railway's generated hostname, base
path `/api/v1`, realtime at `/realtime`; storage on the Supabase project host. These
exact hosts are published to customers' IT departments in
`apps/web/src/content/help/network-requirements.md` — **customer firewalls are configured
to them, so changing a host is a customer-facing change.** Mail addresses
`support@venue-os.app` and `sales@venue-os.app` mean MX records matter for the apex.

### D9. Android release and signing

The release keystore lives only in the repository secret `RELEASE_KEYSTORE_BASE64` (with
its three passwords and alias) and in the owner's offline copies
(`apps/player/RELEASE_SIGNING.md`). GitHub secrets cannot be read back. **The keystore
must travel with a handover, or installed screens can never accept another update.**
Releases are a tag `player-vX.Y.Z` → `android-player-apk.yml` → a GitHub Release (the
catalogue) and a copy in the private `apks` bucket.

---

## Addendum, same day — the data move (database and storage leave Supabase)

Written after the owner decided the product leaves Supabase entirely and the paired demo
screens must not need pairing again. Everything below was run in throwaway containers on
the build machine; nothing was changed on any platform. Production was only read (catalogue
queries and counts through the read-only database tool); the figures from those reads are
in the owner's private inventory, not here.

### E. What "paired" depends on — read from code, then run

- `apps/api/src/screens/device-auth.ts` and `screens.controller.ts` (`register`, `pair`):
  the device credential is a JWT signed with `DEVICE_JWT_SECRET`; its claims are the screen
  id, the account id, a credential counter and an expiry. No issuer, audience or host is
  bound to the deployment.
- `apps/web/src/app/player/trustGuards.ts`, `deviceTokenSession.ts`: the web player keeps
  the credential in the page origin's `localStorage` (`edu_device_token`).
- `apps/player/.../face/FaceTokenStore.kt`: the APK keeps it natively
  (`edu_player` / `device_token`); `HeartbeatService`, `OtaUpdateWorker` and
  `UsbIngestActivity` read the same slot.
- `apps/player/.../media/SharedVideoPolicy.kt`, `apps/web/src/app/player/nativeZones.ts`,
  `nativeSharedVideo.ts`: the storage host is an exact-match constant.
- `apps/api/src/storage/supabase-origin.ts`: the API's trusted storage origin is derived
  from `SUPABASE_URL` (any bare `https://` origin), not hardcoded.
- `apps/api/src/config/env-schema.ts`: `PLAYER_APK_GITHUB_REPO` names the repository whose
  releases are the update catalogue.
- `packages/database/prisma/schema.prisma` (the `archivedAt` note on `Tenant`): an account
  with audit history cannot be hard-deleted; archiving is the supported retirement.

### F. `rehearse --move` — 27 passed, 0 failed

```
# VenueOS handover kit - rehearse --move

- Target: `venueos-api:rehearsal-local`
- Run: 2026-12-09T16:35:52Z (kit dev (unknown, unknown))
- Result: 27 passed, 0 warnings, 0 failed

| Result | Check | Observed | Action |
|---|---|---|---|
| PASS | Today's platform, in miniature | API on database A after 8s; row-level security enabled on every table with no policy, as in production |  |
| PASS | Pair a screen through the real endpoints | device registers, an administrator claims its code, the device receives its long-lived credential and fetches its manifest (HTTP 200) |  |
| PASS | An empty database on the new server | owned by an ordinary role - no superuser is used for the copy or by the application |  |
| INFO | The old API is stopped before the final copy | as at a real cut-over: nothing can be written between the dump and the switch |  |
| INFO | Source (read only) | postgres@venueos-rehearsal-8a295978-old-pg:5432/venueos - PostgreSQL 17.12, UTF8, collation en_US.utf8, 112 tables, 15 MB, connected as postgres |  |
| INFO | Target | venueos_app@venueos-rehearsal-8a295978-new-pg:5432/venueos_new - PostgreSQL 17.12, UTF8, collation en_US.utf8, 0 tables, 7 MB, connected as venueos_app |  |
| PASS | The target is empty | no tables in schema public - nothing can be overwritten |  |
| PASS | The target is not older than the source | source 17.12, target 17.12 |  |
| PASS | Dump the source | schema public, 0.4 MB compressed; the source was only read |  |
| PASS | Restore into the target | one transaction, first error fatal - it landed whole |  |
| PASS | Every table exists on the target | 112 of 112 |  |
| PASS | Every table has the same number of rows | 1544 rows in 112 tables, counted exactly on both servers |  |
| PASS | Every row is identical | a fingerprint of every row of every table matches (112 tables) |  |
| PASS | Indexes, constraints, triggers and sequences match | 346 indexes, 235 constraints, 2 triggers, 0 sequences |  |
| PASS | The audit log is still append-only | 2 protecting triggers travelled with the data |  |
| INFO | Migration history on the target | 175 applied, newest 20261202120000_screen_trust_restore_code - the API will apply only what is newer than this when it boots |  |
| PASS | The connecting role can see the rows | row-level security is enabled on 112 tables (it travelled with the data; there are no policies); venueos_app owns the tables or bypasses it |  |
| PASS | Trap reproduced: the wrong database role sees no screens | a second role with every privilege granted reads 0 of 1 screens, because row-level security travels with the data. The application must connect as the tables' owner; `db copy` checks this. |  |
| PASS | The API boots on the copied database | deploy gate passed after 6s; the boot-time migration step found nothing to apply |  |
| PASS | The screen is still paired after the move | the credential issued BEFORE the move fetched its manifest from the NEW API (HTTP 200), and re-registration answered paired with no pairing code - new database server, new database role, empty Redis, different web origin |  |
| PASS | The operator's account still signs in | same email and password, against the copied database |  |
| PASS | GET /api/v1/health | HTTP 200, status=ok db=ok redis=ok |  |
| SKIP | API certificate | plain http on this machine (a rehearsal) |  |
| PASS | The API runs the expected commit | 0000000reh |  |
| PASS | Deploy gate /api/v1/health/started | boot=ok |  |
| PASS | Readiness /api/v1/health/ready | db=ok |  |
| PASS | Alert path /api/v1/health/emergency-path | db=ok redis=ok push=ok ws_signer=ok |  |
| PASS | Clock agreement | server and this machine differ by 0s |  |
| PASS | Real-time channel: WebSocket upgrade at /realtime | HTTP 101 Switching Protocols with a valid handshake; the socket was closed without sending anything |  |
| PASS | The API accepts the web app's origin | https://new.rehearsal.venueos.invalid, with credentials |  |
| PASS | The API refuses an unknown origin | no allow header for a stranger's origin |  |
| INFO | What this cannot see from outside | TRUSTED_PROXY_HOPS (whether the audit log records the real client address), outgoing mail, payment webhooks, third-party redirect addresses and an alert on real glass. The handover document's cut-over checklist covers each. |  |
| PASS | Trap reproduced: a regenerated DEVICE_JWT_SECRET unpairs the screen | same data, new secret: the same credential is refused (HTTP 401). This is the mistake that would mean adding every screen again - and why `env compare` exists. |  |
```

### G. `db copy`, `db compare`, `db rehost` run on their own

Six cases for copy/compare (practice copy with the API running: 8 passed, 1 warning naming
the two tables still being seeded; real copy: 10 of 10; second copy into the non-empty
target: refused; compare alone: 6 of 6; one row changed on the target: caught as "same
count, different content in 1: tenants"; same database as source and target: refused).
Five cases for rehost (dry run changed nothing; a target that looks like the old platform's
database refused; a URL in place of a hostname refused; apply rewrote 9 values in 3 columns
— text, JSON, JSON-in-text — in one transaction and left the audit-log row alone; a second
run found nothing to do).

### H. The unmodified API against a storage server that is not Supabase

`supabase/storage-api` image `v1.25.7` (created 2025-07), plain PostgreSQL 17, local-disk
backend, an nginx in front mapping `/storage/v1/` to the server's root, a self-signed
service-role key. The API image under test was the one from section D (built from
`1515eed`), started with `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` pointing at it.

```
storage server up after ~3s: status 200
api started after ~8s
--- API log lines about storage/buckets
LOG [SupabaseStorageService] Supabase Storage bucket "assets" ready (cap 2048MB)
LOG [SupabaseStorageService] Supabase Storage bucket "branding-logos" ready (cap 2MB, SVG allowed)
LOG [SupabaseStorageService] Supabase Storage bucket "bug-screenshots-private" ready (private)
LOG [SupabaseStorageService] Supabase Storage bucket "device-logs-private" ready (private)
LOG [SupabaseStorageService] Supabase Storage bucket "floor-plans" ready (private, cap 25MB)
LOG [SupabaseStorageService] Supabase Storage bucket "import-staging" ready (private, cap 50MB)
--- buckets on the self-hosted server (as the API left them)
assets public=true limit=2147483648 mime=24 types
floor-plans public=false limit=26214400 mime=3 types
import-staging public=false limit=52428800 mime=5 types
bug-screenshots-private public=false limit=2097152 mime=3 types
device-logs-private public=false limit=4194304 mime=1 types
branding-logos public=true limit=2097152 mime=7 types
--- the REST dialect the API and players use
upload object            200
public read, no key      200 2008 bytes
  bytes identical
public range read        206 100 bytes
private bucket, no key   400
[{"name":"test.png","id":"09652bc7-129d-41db-b120-672df443f16a","updated_at":"2026-12-09T16:54:23.977Z","created_at":"2026-12-09T16:54:23.977Z","last_accessed_a
list                     200
{"url":"/object/upload/sign/assets/t/tenant-1/signed.png?token=<redacted throwaway token>
signed upload url        200
{"statusCode":"404","error":"not_found","message":"Object not found"}
signed read url (apks)   400
HTTP/1.1 201 Created
Location: http://127.0.0.1/upload/resumable/YXNzZXRzL3QvdGVuYW50LTEvYmlnLmJpbi8yZWYyNDUzZC03MjY3LTRjZjktODFmMS1kMDEwZGVjY2NmNGM
resumable (TUS) create   201
image transform          404
delete object            200
```

Notes: with the server's global upload limit at 500 MB the `assets` bucket was refused
("The object exceeded the maximum allowed size") because the API asks for a 2048 MB cap;
raising the limit fixed it. The resumable upload's `Location` header came back without the
`/storage/v1` prefix. Image transformation was switched off and answered 404. `apks` is not
created at boot. `SUPABASE_URL` was `http://` here, which the bucket calls accept; the two
exact-host checks in the API require a bare `https://` origin.

