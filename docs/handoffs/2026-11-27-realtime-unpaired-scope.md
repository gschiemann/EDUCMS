# The device throttle bucket, and a correction to the first tenantless-credential write-up (2026-11-27, corrected 2026-12-02)

**Status.** Branch `claude/realtime-unpaired-scope`. Not on `master`, not deployed: everything here is unverified on the fleet. This file originally carried one behaviour change (the throttle bucket, below) and a set of designs. Two independent reviews found the investigation behind those designs wrong in three places. The corrections are stated here; the designs were replaced by an implementation on the same branch, written up in `docs/handoffs/2026-12-02-device-credential-scope.md`, which is the current record for everything except the throttle bucket.

Model: Claude Fable 5.2, Claude Code cloud session, dispatched by a workflow script as the author. Corrected on 2026-12-02 by Claude Opus 5.5 (Claude Code cloud session), which also finished the implementation described in the 2026-12-02 file.

## Situation

The question was what a device credential can reach when the screen it names has no tenant, on the WebSocket gateway, the event-stream fallback and the HTTP device routes, and which device routes are limited per device and which per client address.

## What the first write-up got wrong

1. **It stated scope for a credential, when scope belongs to the screen row at the moment of each check.** "A credential with no tenant reaches only its own device channel" is true while the row has no tenant. The write-up tested a row that loses its tenant under a credential and did not test a row that gains one. The rule that now holds, and its tests, are in the 2026-12-02 handoff (rule 2).
2. **It said every credential other than a screen's current one is refused or restricted on every route, with one exception.** There were two: the credential issued before a pair, and the temporary credential at the dashboard's "Restore trust". Both exchanges accepted any credential issued for the row before the operator acted. Both now name one credential (rules 1 and 3 there).
3. **It did not trace the event-stream path, and its proposed parts (b) and (c) did not do what the text claimed.** A stream ticket was stamped with the row's live epoch instead of the epoch of the credential that asked for it, and the stream sweep did not re-check the tenant. Parts (b) and (c) left the exchange itself untouched, so neither would have closed anything on their own; the text called them a mitigation. The implemented fix starts from the exchange.

The consequence list in the first write-up was also incomplete. A credential accepted as the paired screen reaches every device route, and three of those consequences bear on alerts: the hardware-input route, which raises a live alert from a wired input on a screen with that wiring (measured by a reviewer through the real route and admission); the device-initiated unpair, which on a tenant with no screen PIN takes the screen out of its tenant and so out of its emergency channel (read from the code); and a renewal, which moves the epoch, so the screen's own credential falls out of the rotation window a day later and the screen continues on temporary credentials with no push channel (read from the code). The 2026-12-02 handoff tests the first two refusals directly; the third needs a paired credential, which only the holder of the typed code can now obtain.

## Evidence

### Throttling map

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
| `GET /api/v1/assets/file/:filename` | none (`@SkipThrottle`) | nothing |
| Guard-surface routes a paired screen also reaches (the `player` kind in `device-principal-routes.spec.ts`): `POST /proxy/render-capability` (60, called on every web-page widget mount), `GET /assets/:id/playback`, `GET /templates/:id/playback`, `POST /analytics/touch-events`, the USB-ingest event, social posts, the two review reads, geocode, `branding/me` | each its own limit or the global 600 (only the first was checked here) | address |

**T1 (fixed here).** The limiter runs before a route's device auth and reads only the token's signature, `kind` and subject, so every signed token for a screen counted in the same bucket as the screen's current credential. A screen's own `emergency-rev`, `manifest` and hardware-input requests could therefore be answered 429 because of requests made with a different token for the same screen (6 of 6 cases on the polling routes, 3 of 3 on the hardware-input route, measured through the real guard and throttler). Those polls are the polling backstop for an alert.

**T2 (open, owner decision).** On the listed routes a request with a signed device token is counted per device, not per client address, and a credential for an unpaired screen is issued by `register` without proof. So those routes have no ceiling per address for such credentials. Not changed here.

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
- Each of the other tokens keeps the same ceiling in its own bucket (300 admitted, the next 20 refused; on the hardware-button route 30 admitted, the next 5 refused), so no single token is admitted more often than before. This is a per-token statement, not a per-screen ceiling: the total admitted for one screen in a window is now the route ceiling times the number of distinct epoch-and-class buckets in use. That number is bounded by what can be issued for the screen (three classes, and the epochs for which a signed token exists), and it is small next to T2, where the count of screens is unbounded.
- Two tokens of the same class and epoch share one bucket; a renewal inside the rotation window is not a second bucket.
- Routes not in the list, and requests with no valid device token, keep the address key exactly as before.

Not covered, by construction: a copy of the screen's current credential is the screen as far as the limiter can tell. The remedy is the existing one (revoke the screen's credentials, which moves the epoch). A token-string revocation with no epoch change leaves that token in the bucket of its epoch. 

**Remaining after this change (open, owner decision).** A paired screen in the re-pair-required state plays on temporary credentials, has no push channel, and relies on its manifest poll for an alert. Temporary credentials of one epoch share one bucket. Measured the same on this branch and on `origin/master`: the change neither causes nor cures it. One option is to key that class on the credential's issue time as well.

### Tests

- New: `apps/api/src/security/device-throttle-bucket.http.spec.ts`, 21 tests (14 in the first round; 7 added in the repair round for the hardware-button route), through the real `ClientIpThrottlerGuard` and @nestjs/throttler on handlers named as the listed routes are.
- Extended: `apps/api/src/security/device-throttle-key.spec.ts`, 9 tests added. Two existing assertions pinned the exact key string (`dev:<id>`); they now pin the new exact string (`dev:<id>|e0|n`). They are as strict as before; nothing was removed.

| Run | Command (from `apps/api`, through the machine lock) | Result |
|---|---|---|
| Red (new HTTP spec, `device-throttle-key.ts` as on `origin/master`) | `npx jest src/security/device-throttle-bucket.http --runInBand` | 9 failed, 12 passed, 21 total (first round, before the hardware-button cases: 6 failed, 8 passed, 14 total) |
| Green | `npx jest src/security/device-throttle-bucket.http src/security/device-throttle-key --runInBand` | 54 passed, 54 total (first round: 47) |
| Negative control (only `device-throttle-key.ts` reverted: `git checkout origin/master -- apps/api/src/security/device-throttle-key.ts`) | same command | 18 failed, 36 passed, 54 total (first round: 15 failed, 32 passed, 47 total; both reviewers reproduced that) |
| Green again (change restored) | same command | 54 passed, 54 total |
| Neighbours (first round; the repair round changed one spec file only) | `npx jest src/security/device-throttle src/security/client-ip-throttler src/security/key-ring-consumers src/screens/game-state.http src/screens/status-poll src/screens/device-route-inventory src/screens/device-auth.spec src/screens/device-principal --runInBand` | 8 suites, 366 passed |
| Full API suite | `npx jest --silent` | 671 suites passed, 1 failed, 3 skipped; 13,411 tests passed, 12 failed, 56 skipped. All 12 failures are in `src/assets/assets-accept-containers.controller.spec.ts` (real-file video conversion; the local `ffmpeg` run reported `ffmpeg-failed`). That spec does not load the throttle module. It was not re-run alone or on `origin/master`, so the cause is unverified. |
| Build | `pnpm --filter @cms/database db:generate`, then `npx nest build` | exit 0. (An earlier `npx tsc --noEmit -p tsconfig.json` ran before the Prisma client was generated and reported 465 errors, none in the three changed files; it is not evidence either way.) |
| Tenant isolation | `node apps/api/tools/check-tenant-isolation.cjs` | OK, 0 unscoped |
| Env declared | `node apps/api/tools/check-env-declared.cjs` | 0 errors |
| Rulebook | `node scripts/check-rulebook.cjs` | PASS, no offences |
| Lint (not a CI gate for the API) | `npx eslint` on the three files | the new spec: 0 problems. The two edited files keep their existing formatting and `no-unsafe-*` findings (10 errors in `device-throttle-key.ts`, 11 before); they were not reformatted. |

The throttle change touches no web or player code. The browser runs for the rest of the branch are in the 2026-12-02 handoff.

## Investigation 2: why our system let it through

- The specs for the per-device key proved "a valid token moves the key to the screen" and "junk keeps the address key". None asked which tokens are valid for a screen besides its current one.
- The comment beside the key reasoned about authorization outcomes for a control that runs before authorization.
- The first investigation asked its question in one direction and stated a scope without its condition; the review, not the author, found it. The admission specs were organised the same way: each asks what a token can do against a row in a fixed state, and none moved the row under a token. `device-credential-scope.spec.ts` now does.
- The two sweeps (socket, event stream) were separate implementations of one rule and had drifted.

## Risk

- The throttle change cannot refuse a request that was admitted before (it only splits buckets). Any error deriving the key falls back to the address key.
- A screen whose credential rotates starts a fresh bucket at the rotation; rotations are bounded by the existing minimum interval.
- Consequential class (device credentials, and the limiter in front of the alert polling routes and the hardware-input route): owner's written approval and a different-vendor review before merge.

## Rollback

Revert the commit that changed `apps/api/src/security/device-throttle-key.ts`. The previous key format returns; counters under the new keys expire within a minute. No schema, environment variable or client change belongs to this part.

## Unverified

- Nothing here ran against a deployed API, a Redis-backed throttler store or a physical screen. The HTTP spec uses the in-memory store with the same limits as `app.module.ts`.
- That production evaluates the global limiter before each device route's own auth is read from the code (`APP_GUARD`), not measured on the deployed service.
- The 12 failures in `src/assets/assets-accept-containers.controller.spec.ts` in the first-round full run were not re-run alone or on `origin/master`.
- Whether `/emergency/status`, keyed on the address, still reaches a screen whose manifest poll is answering 429 was not measured.

## Owner decisions (this file's part)

1. Merge approval for the throttle-bucket change.
2. T2: a per-address ceiling for credentials that are issued without proof, sized for install day, or a fall-back to the address key for those classes.
3. The temporary-credential bucket: whether to key it on issue time.
4. A ceiling on authenticated sockets that have no tenant, with paired sockets exempt; needs the number of screens that may sit on the pairing splash behind one address.
5. Skipping the presence write for a socket with no tenant (one line in the HELLO handler).

The decisions the first version listed for the pre-pair credential, the event-stream sweep and the stream ticket are no longer open: they are implemented on this branch and listed for approval in the 2026-12-02 handoff.

## Review

Round 1 and round 2 each had two independent reviewers (security, life safety) in their own worktrees. Both rounds reproduced the throttle change's green and its negative control and did not refute it. Round 1 found correction 1. Round 2 found corrections 2 and 3 and the incomplete consequence list, and required that the designs be rewritten; the author of the 2026-12-02 handoff implemented them instead and re-traced each path against the code first. That implementation has not been reviewed.
