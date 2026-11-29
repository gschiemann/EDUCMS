# What a device credential with no tenant can reach, and one throttle-bucket change (2026-11-27)

**Status.** Branch `claude/realtime-unpaired-scope`, cut from `origin/master` at `4234dde0f`. Not pushed, not on `master`, not deployed: everything here is unverified on the fleet. One behaviour change, in `apps/api/src/security/device-throttle-key.ts`. Nothing in `apps/api/src/realtime/`, the signer, `verifyWsHmac`, `AUTH_OK`, the manifest or any emergency route was edited. Four further observations are written up as designs only, because their fixes sit in the push transports.

Model: Claude Fable 5.2, Claude Code cloud session, dispatched by a workflow script as the author. No independent review has run yet (see Review).

## Situation

The question was what a device that holds a valid device credential but has no tenant can do: on the WebSocket gateway, on the SSE fallback, and on the HTTP device routes that pass `allowUnpaired: true`; and which device routes are limited per device and which per client address.

Two facts frame every answer.

1. **A credential with no tenant can be obtained without proving anything.** `POST /api/v1/screens/register` with a device fingerprint the API has not seen creates a `Screen` row and returns a 15-minute device token for it. The same call for an existing unpaired screen returns a fresh one. The route is limited to 120 a minute per client address. So "a device with a valid credential and no tenant" is, for threat purposes, any caller.
2. **A paired screen can be named by three tokens that are not its current credential:** the bootstrap credential (`unproven`), which `register` issues for a paired screen from its fingerprint alone; a credential from an earlier credential epoch (superseded or revoked); and a 15-minute token issued while the screen was unpaired. Device auth refuses or restricts each of them on every route.

## Evidence

### 1. WebSocket gateway (`apps/api/src/realtime/realtime.gateway.ts`)

Measured with the real gateway class and a live-row double (scratch spec, not committed; commands at the end).

| Question | Answer |
|---|---|
| Is a tenantless credential admitted? | Yes, on purpose (`allowUnpaired: true` at HELLO): the pairing splash holds a socket for its own device-scoped commands. Context after admission: `tenantId=null`, `groupId=undefined`. |
| Which scopes can it receive? | Only `device:<its own screen id>`. Eight broadcasts to other scopes (`tenant:<real>`, `tenant:null`, `tenant:undefined`, `tenant:` empty, `group:<real>`, `group:undefined`, `group:null`, `device:<other>`) delivered 0 frames; one to its own device scope delivered 1. |
| Can it subscribe to anything? | No. There is no subscribe frame. Scope is set by the server from the live row at admission. |
| What can it send? | `HEARTBEAT` (writes its own `device:<id>:status` hash, payload capped at 4 KB, token bucket 1/s), `ACK` (publishes on `metrics:ack`, which the fan-out gate drops as a non-scope channel), `TIME_PING` (a clock reply). None of them reaches another screen. |
| A token minted while paired, after the screen unpaired? | Refused at HELLO (`authenticated=false`, socket closed): the token's tenant claim no longer matches the live row. A socket already open is closed by the 30 s re-validation sweep for the same reason. |
| A bootstrap credential? | Refused at HELLO before any Redis or Postgres work (existing behaviour, `sec-001-realtime-admission.spec.ts`). |

Observation W1 (design only): admission of a tenantless socket writes the Redis set key `tenant:null:devices`. Nothing reads it; it is one unbounded-lifetime key holding screen ids.

Observation W2 (design only): authenticated sockets held with tenantless credentials have no ceiling other than three per screen, and a screen row costs one anonymous `register` call. Measured: 500 screens registered from one address held 1,500 authenticated sockets; after their tokens expired the re-validation sweep closed 0 of them and all 1,500 stayed open (the sweep keeps a socket on plain token expiry, deliberately, so a paired screen is never dropped by a clock). The silent pre-auth caps (32 per address, 512 total) do not count a socket once it has authenticated.

### 2. SSE fallback (`apps/api/src/realtime/sse.controller.ts`, `sse.service.ts`)

| Question | Answer |
|---|---|
| Can a tenantless credential open a stream? | No. The ticket path answers 404 when the live row has no tenant; the legacy `?token=` path calls the shared admission without `allowUnpaired` and answers 404 (`screen_unpaired`). `POST /screens/:id/stream-ticket` does mint a ticket for an unpaired screen, and that ticket then cannot open a stream. |
| Scope of an admitted stream | `tenant:<live tenant>`, `group:<live group>`, `device:<id>`, fixed when the stream opens. |

Observation S1 (design only): the SSE sweep re-checks deletion, `REVOKED` and the credential epoch (with the 24-hour rotation grace), but not the tenant or the group. Measured with the real `SseService`: a stream opened while paired, after a device-initiated unpair (tenant cleared, epoch + 1): sweep closed 0, and events for the former tenant and former group were still written (4 of 4). The same stream is closed once the rotation is more than 24 hours old. The WebSocket sweep closes on a tenant change within 30 s; SSE does not.

Observation S2 (design only): a stream keeps the group it had when it opened. After a group move from `g1` to `g2`: events for `g2` written 0, events for `g1` written 2. On SSE a moved screen misses a group-scoped push until it reconnects (the manifest poll still carries the alert). The WebSocket sweep follows the live row.

### 3. HTTP device routes

Explicit device auth (`verifyDeviceForScreen`). The decision table with the reason for each is `DEVICE_AUTH_SITES` in `apps/api/src/screens/device-route-inventory.spec.ts`, which scans the source and fails when a call site is missing from it. Summary of the `allowUnpaired` column as it stands at `4234dde0f`:

| Route | Unpaired | Why it needs it (or why not) |
|---|---|---|
| `GET /screens/status/:fp` (+ `crash-report`, `boot-diagnostic`) | allowed | The pairing poll and heartbeat; the splash runs before any tenant exists. |
| `POST /screens/status/:fp/ota-state` | allowed | An unpaired box still takes OTA. |
| `POST /screens/unpair/:fp` | allowed | Idempotent for a screen already unpaired. |
| `POST /screens/:id/stream-ticket` | allowed | The source says the pairing splash opens its stream before it is claimed; the stream itself refuses an unpaired screen (above), so the ticket is unusable there. A candidate to narrow. |
| `PUT /screens/:id/orientation/device` | allowed | Rotation is set on the splash, before pairing. |
| `POST /screens/:id/cache-status`, `render-proof`, `telemetry`, `refresh-ack` | allowed | Device health for a box that is installed but not yet claimed (the splash's online dot); each writes the screen's own row. |
| `GET /screens/:id/emergency-assets` | allowed | Kept as prior behaviour (the source states no pairing-time caller). Reads the screen's own row and its tenant relation, which is absent when unpaired. A candidate to narrow. |
| `GET /screens/:id/menu` | allowed | Kept as prior behaviour. The handler answers 404 when the row has no tenant, so the flag has no effect. A candidate to narrow. |
| `POST /player-logs/:screenId` | allowed | A verified device attributes the log; without a tenant it is the unattributed path. |
| `POST /player/update-check`, `manager-update-check` | allowed | Returns a trust boolean, not a gate. |
| `POST /screens/:id/game-state`, `GET emergency-rev`, `GET usb-key`, `POST gpio-event`, `POST display-capabilities`, `POST play-log`, `POST /notifications/help`, the five diagnostics routes, `beacon-capability`, `scoreboard-console snapshot` | refused | Each reads or writes tenant data; an unpaired box has none. |

Guard surface (`JwtAuthGuard` + `DeviceIdentityInterceptor`): a device principal with no tenant is refused everywhere except three routes marked `@AllowUnpairedDevice()`: `GET /screens/:id/manifest`, `GET /emergency/messages`, `GET /emergency/status`. The table and the reasons are `UNPAIRED_ALLOWED` in `apps/api/src/screens/device-principal-routes.spec.ts` (handoff `2026-11-23-sdw-01-device-tenant.md`).

No route in either table returns another screen's or another tenant's data to a tenantless credential.

### 4. Throttling map

Global limiter: 600 a minute per handler, keyed on the client address (`ClientIpThrottlerGuard`). On the routes in `DEVICE_THROTTLE_ROUTES` a request carrying a validly signed device token is keyed on the device instead, at `min(route limit, 300)`.

| Route (handler) | Limit / min | Keyed on |
|---|---|---|
| `register` | 120 | address |
| `deviceStatus` | 600 → 300 with a token; plus 60 per fingerprint without one | device, else address |
| `getEmergencyRev`, `getManifest`, `reportCacheStatus`, `getEmergencyAssets`, `getMenu`, `setOrientationFromDevice` | 300 | device, else address at 600 |
| `telemetry report`, `reportRenderProof` | 300 | device, else address at 600 |
| `issueStreamTicket` | 60 | device, else address |
| `gpioEvent`, `display reportCapabilities` | 30 | device, else address |
| `player-logs ingestLog` | 6 | device, else address |
| `updateCheck`, `managerUpdateCheck` | 120 | device, else address |
| `postGameState` | 1,200, plus a 16 Hz per-screen floor | address |
| `scoreboard-console snapshot` | 1,200 | address |
| `play-log ingest` | 300 | address |
| `refresh-ack` | 600 | address |
| `reportOtaState` | 30 | address |
| `deviceInitiatedUnpair` | 5 | address |
| `notifications help` | 10 | address |
| diagnostics `native` / `page` 10, `logs` 4, `storage-health` 6 | as listed | address |
| `getUsbKey`, `beacon-capability`, `emergency/status`, `emergency/messages`, `realtime/sse` | 600 (global) | address |
| `realtime/time` | 1,200 | address |
| WebSocket frames | HELLO guards per socket; `HEARTBEAT`/`ACK` 1/s per socket; 3 sockets per screen | socket / device |

Every HTTP device route has a ceiling. Two observations about what the ceiling is keyed on:

**T1 (fixed here).** The limiter runs before a route's device auth and reads only the token's signature, `kind` and subject. So the three tokens in "Situation" point 2 counted in the same bucket as the screen's current credential. Measured through the real guard and the real throttler: after 300 requests in a minute made with any one of them from another address, the screen's own next `emergency-rev` or `manifest` poll, with its current credential from its own address, got 429 (6 of 6 cases). Those two polls are the polling backstop for an alert, and a bootstrap credential needs only the fingerprint. Revoking a credential did not stop it spending the screen's budget.

**T2 (design only).** With credentials that anyone can obtain (Situation point 1), the listed routes have no ceiling per client address. Measured: one address, 20 tenantless credentials, 300 requests each on the `deviceStatus` stand-in: 6,000 of 6,000 answered 200 in one window; the same address with no credential: 600 answered 200 and 100 answered 429. The count of credentials grows by up to 120 a minute per address.

## Investigation 1: why the product behaved this way

The per-device key was introduced so a building behind one address is not capped by the sum of its screens. Its bucket was the token subject alone. The reasoning written beside it was that only a holder of a real credential gets a device key, and that a revoked credential is harmless there because its requests fail. Both are true of what the route answers and neither is true of what the limiter counts: the limiter counts before the route decides, and it counted every signed token for a screen together.

### The change (T1)

`deviceThrottleTracker` now returns `dev:<screenId>|e<ep>|<class>`, all read from the verified payload:

- `p`: the token carries a tenant claim (issued to a paired screen);
- `n`: no tenant claim (issued while unpaired);
- `b`: bootstrap, decided by `isUnprovenDeviceClaim`, the same predicate the shared admission uses.

A revocation and a rotation both move the epoch, so a retired credential lands in a bucket of its own. `verifiedDeviceSubject` (used by the status-poll floor) still returns the subject only.

Properties, each held by a test:

- It only splits a bucket. A screen's requests on one credential land in one bucket with the same ceiling as before, so no request that was admitted before is refused now.
- Each of the other tokens keeps the same ceiling in its own bucket (300 admitted, the next 20 refused), so none is admitted more often than before.
- Two tokens of the same class and epoch share one bucket; a renewal inside the rotation window is not a second bucket.
- Routes not in the list, and requests with no valid device token, keep the address key exactly as before.

Not covered, by construction: a copy of the screen's current credential is the screen as far as the limiter can tell. The remedy is the existing one (revoke the screen's credentials, which moves the epoch). A token-string revocation with no epoch change leaves that token in the bucket of its epoch. A paired screen that is itself running on a bootstrap credential (re-pair required) still shares the `b` bucket with any other bootstrap credential issued for it, as it did before; that case is part of design 5 below.

### Tests

- New: `apps/api/src/security/device-throttle-bucket.http.spec.ts`, 14 tests, through the real `ClientIpThrottlerGuard` and @nestjs/throttler on handlers named as the listed routes are.
- Extended: `apps/api/src/security/device-throttle-key.spec.ts`, 9 tests added. Two existing assertions pinned the exact key string (`dev:<id>`); they now pin the new exact string (`dev:<id>|e0|n`). They are as strict as before; nothing was removed.

| Run | Command (from `apps/api`, through the machine lock) | Result |
|---|---|---|
| Red (new HTTP spec, before the change) | `npx jest src/security/device-throttle-bucket.http.spec.ts --runInBand` | 6 failed, 8 passed, 14 total |
| Green | `npx jest src/security/device-throttle-bucket.http src/security/device-throttle-key --runInBand` | 47 passed, 47 total |
| Negative control (only `device-throttle-key.ts` reverted) | same command | 15 failed, 32 passed, 47 total |
| Green again (change restored) | same command | 47 passed, 47 total |
| Neighbours | `npx jest src/security/device-throttle src/security/client-ip-throttler src/security/key-ring-consumers src/screens/game-state.http src/screens/status-poll src/screens/device-route-inventory src/screens/device-auth.spec src/screens/device-principal --runInBand` | 8 suites, 366 passed |
| Full API suite | `npx jest --silent` | 671 suites passed, 1 failed, 3 skipped; 13,411 tests passed, 12 failed, 56 skipped. All 12 failures are in `src/assets/assets-accept-containers.controller.spec.ts` (real-file video conversion; the local `ffmpeg` run reported `ffmpeg-failed`). That spec does not load the throttle module. It was not re-run alone or on `origin/master`, so the cause is unverified. |
| Build | `pnpm --filter @cms/database db:generate`, then `npx nest build` | exit 0. (An earlier `npx tsc --noEmit -p tsconfig.json` ran before the Prisma client was generated and reported 465 errors, none in the three changed files; it is not evidence either way.) |
| Tenant isolation | `node apps/api/tools/check-tenant-isolation.cjs` | OK, 0 unscoped |
| Env declared | `node apps/api/tools/check-env-declared.cjs` | 0 errors |
| Rulebook | `node scripts/check-rulebook.cjs` | PASS, no offences |
| Lint (not a CI gate for the API) | `npx eslint` on the three files | the new spec: 0 problems. The two edited files keep their existing formatting and `no-unsafe-*` findings (10 errors in `device-throttle-key.ts`, 11 before); they were not reformatted. |

No web or player code changed, so there is nothing to exercise in WebKit or Chromium for this branch.

The measurements in "Evidence" sections 1, 2 and T2 came from a scratch spec that drove the real `RealtimeGateway`, `SseService` and throttler guard with doubles for Prisma and Redis. It was run once from `apps/api/src/realtime/` and removed; it is not committed.

## Investigation 2: why our system let it through

- The specs for the per-device key proved "a valid token moves the key to the screen" and "junk keeps the address key". None asked which tokens are valid for a screen besides its current one, although the route inventory spec exists precisely because those tokens exist. The two files did not share a fixture.
- The comment beside the key reasoned about authorization outcomes for a control that runs before authorization. A limiter placed ahead of auth needs its own statement of who can spend each bucket; the header now carries one.
- For W2 and T2 the written assumption was "the credentialed caller is the only one that reaches this code". The register route makes a tenantless credential free, and no document tied those two facts together. This handoff does; the device-route inventory would be the right place for a permanent line.
- For S1 and S2 the WebSocket sweep gained the tenant and group checks and the SSE sweep did not. The two sweeps are separate implementations of one rule.

## Designs not implemented (they change the push transports; CHANGE class)

Each needs the owner's go, a different-vendor review and an on-glass drill.

1. **S1, SSE tenant re-check.** In `SseService.revocationVerdict`, select `tenantId` with the row and close the stream when it differs from the stream's tenant, as the WebSocket sweep does. Failure direction unchanged: a failed read keeps the stream.
2. **S2, SSE group follow.** In the same read, select `screenGroupId` and update the stream's group. Routing only; no close. This is the one with a delivery benefit: a moved screen on SSE would receive its new group's pushes without reconnecting.
3. **W2, tenantless sockets.** Count authenticated sockets whose context has no tenant, per address and in total, evict-oldest, and close a tenantless socket when its token has expired. Sockets with a tenant must be exempt from all three so no paired screen can be touched; the test must prove that with a full tenantless population. Needs a measured number for a building where many screens sit on the pairing splash at once.
4. **W1, the `tenant:null:devices` key.** Skip the `sadd` when the context has no tenant. One line, inside the HELLO handler after `AUTH_OK`.
5. **T2, per-address ceiling for obtainable credentials.** Options: (a) class `n` and `b` tokens keep the device bucket and are also counted against a per-address ceiling sized for install day; (b) they fall back to the address key. Option (b) returns a building of more than about 30 unpaired screens (20 polls a minute each on the pairing poll) to the 600-a-minute address cap during installation; option (a) needs a measured ceiling. Class `b` includes a paired screen whose credential was downgraded and which is reading its manifest, so any ceiling there touches the polling backstop and must be sized against a whole building in that state. Not implemented because the number is a capacity decision and the `b` class is on the alert backstop.
6. **Stream ticket for an unpaired screen.** `issueStreamTicket` could pass `allowUnpaired: false`; the ticket is unusable today. Left alone because it sits on the SSE open path.

## Risk

- The change cannot refuse a request that was admitted before (it only splits buckets). The limiter's fail-safe is unchanged: any error deriving the key falls back to the address key.
- A screen whose credential rotates starts a fresh bucket at the rotation. Rotations are bounded by the existing minimum interval, so the extra allowance is at most one route window per rotation.
- Redis key cardinality for the throttler grows from one key per screen per route to one per screen, epoch and class per route. Keys expire with the 60 s window (and the block), so the steady state is unchanged for a screen that uses one credential.
- `device-throttle-key.ts` now imports two pure helpers from `screens/device-auth.ts`. No import cycle (the neighbours run above loads both directions).
- Consequential class (device credentials, and the limiter in front of the alert polling routes): needs the owner's written approval and a different-vendor review before merge.

## Rollback

Revert the commit. The previous key format returns; in-flight throttle counters under the new keys simply expire within a minute. No schema, no migration, no environment variable, no client change.

## Unverified

- The full API suite had 12 failures in one video-conversion spec in this sandbox (table above); not re-run in isolation.
- Nothing here has run against a deployed API, a real Redis-backed throttler store, or a physical screen. The HTTP spec uses the in-memory store with the same limits as `app.module.ts`.
- That production evaluates the global limiter before each device route's own auth is read from the code (`APP_GUARD`), not measured on the deployed service.
- Whether stale unpaired `Screen` rows are ever cleaned up was not checked; it bounds how far W2 and T2 can accumulate.
- Whether the installed players ever open SSE with a stream ticket, and how often a screen is on SSE at all, was not measured; it sets how much S1 and S2 matter in the field.
- No on-glass drill was run. One is not required by the change itself (no emergency file was edited); it is required for any of the designs above.

## After deploy (bench only)

1. `/api/v1/health` reports `commit` equal to the merge SHA.
2. A paired bench screen keeps polling: no 429 on `emergency-rev` or `manifest` in the API logs over ten minutes.
3. From another network, request `emergency-rev` for that bench screen 300 times in a minute with a bootstrap credential obtained for it; the bench screen's own polls stay 200/304 throughout.

## Review

No review round has run on this branch yet.

| # | Finding | Disposition |
|---|---|---|
| - | (none yet) | - |
