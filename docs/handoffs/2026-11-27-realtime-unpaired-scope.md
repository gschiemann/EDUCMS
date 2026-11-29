# What a device credential with no tenant can reach, and one throttle-bucket change (2026-11-27)

**Status.** Branch `claude/realtime-unpaired-scope`, cut from `origin/master` at `4234dde0f`. Not pushed, not on `master`, not deployed: everything here is unverified on the fleet. One behaviour change, in `apps/api/src/security/device-throttle-key.ts`. Nothing in `apps/api/src/realtime/`, the signer, `verifyWsHmac`, `AUTH_OK`, the manifest or any emergency route was edited. Seven further observations are written up as designs only (P1, S1, S2, W2, W1, T2, the stream ticket), because their fixes sit in the push transports or in the exchange a screen uses to obtain its credential.

**Before this branch is pushed.** The repository is public and the sections on P1, S1, S2, W2 and T2 describe behaviour that is still open. `AGENTS.md` sends a document that maps a weakness to the private standard repository; this session has no access to it. The Lead decides whether those sections stay here or move there before any push (owner decision 8 below).

Model: Claude Fable 5.2, Claude Code cloud session, dispatched by a workflow script as the author. Two independent review rounds are recorded in Review.

## Situation

The question was what a device that holds a valid device credential but has no tenant can do: on the WebSocket gateway, on the SSE fallback, and on the HTTP device routes that pass `allowUnpaired: true`; and which device routes are limited per device and which per client address.

Two facts frame every answer.

1. **A credential with no tenant can be obtained without proving anything.** `POST /api/v1/screens/register` with a device fingerprint the API has not seen creates a `Screen` row and returns a 15-minute device token for it. The same call for an existing unpaired screen, with nothing but its fingerprint, returns a fresh one at the row's live epoch **and the screen's pairing code** (the status route withholds the code from a caller that has not proved the device credential; `register` does not). The route is limited to 120 a minute per client address, plus a 5-second cooldown per fingerprint while the row is unpaired (which a second caller also imposes on the screen's own re-register). So "a device with a valid credential and no tenant" is, for threat purposes, any caller, and for an existing unpaired screen it is anyone who knows the fingerprint. A fingerprint survives an unpair and is visible to the users of the tenant the screen was last paired to.
2. **A paired screen can be named by three tokens that are not its current credential:** the bootstrap credential (`unproven`), which `register` issues for a paired screen from its fingerprint alone; a credential from an earlier credential epoch (superseded or revoked); and a 15-minute token issued while the screen was unpaired. Device auth refuses or restricts each of them on every route, with one exception that is the subject of P1: the 15-minute token, for 24 hours after an operator pairs the screen.
3. **"No tenant" is a property of the screen row at the moment of the check, not of the token.** Every scope statement below holds while the row has no tenant. A token issued while the row had none carries no tenant claim, and what it reaches is decided from the live row each time it is presented.

## Evidence

### 1. WebSocket gateway (`apps/api/src/realtime/realtime.gateway.ts`)

Measured with the real gateway class and a live-row double (scratch spec, not committed; commands at the end).

| Question | Answer |
|---|---|
| Is a tenantless credential admitted? | Yes, on purpose (`allowUnpaired: true` at HELLO): the pairing splash holds a socket for its own device-scoped commands. Context after admission: `tenantId=null`, `groupId=undefined`. |
| Which scopes can it receive? | While the screen row has no tenant: only `device:<its own screen id>`. Eight broadcasts to other scopes (`tenant:<real>`, `tenant:null`, `tenant:undefined`, `tenant:` empty, `group:<real>`, `group:undefined`, `group:null`, `device:<other>`) delivered 0 frames; one to its own device scope delivered 1. |
| Can it subscribe to anything? | No. There is no subscribe frame. Scope is set by the server from the live row at admission. |
| What can it send? | `HEARTBEAT` (writes its own `device:<id>:status` hash, payload capped at 4 KB, token bucket 1/s), `ACK` (publishes on `metrics:ack`, which the fan-out gate drops as a non-scope channel), `TIME_PING` (a clock reply). None of them reaches another screen. |
| A token minted while paired, after the screen unpaired? | Refused at HELLO (`authenticated=false`, socket closed): the token's tenant claim no longer matches the live row. A socket already open is closed by the 30 s re-validation sweep for the same reason. |
| A token minted while **unpaired**, after an operator pairs the screen? | Admitted with the new tenant's scope: see P1 below. A socket that was already open before the pair is closed by the sweep (closed 1 of 1, tenant changed); a new HELLO with the same token is admitted. |
| A bootstrap credential? | Refused at HELLO before any Redis or Postgres work (existing behaviour, `sec-001-realtime-admission.spec.ts`). |

Observation P1 (design only): **a token issued before the pair is a full principal of the new tenant after it.** Found by the independent security review, then re-measured here with the real `ScreensController.register`, `RealtimeGateway.processHello`, `broadcastToScope`, `tickCredentialRevalidation` and `verifyDeviceForScreen` on one shared row double (scratch spec, not committed; 4 cases, run twice).

| Step | Measured |
|---|---|
| `register` with the fingerprint only, row unpaired at epoch 4 | pairing code returned; token `ep` 4, no tenant claim, not a bootstrap credential, 900 s |
| HELLO with it before the pair | admitted, tenant none, group none; a tenant and a group broadcast delivered 0 frames |
| Operator pairs (tenant set, epoch 5, rotated now); sweep on the socket opened before the pair | closed 1 of 1 |
| New HELLO with the same token after the pair | admitted with the new tenant and its group; 2 of 2 broadcasts for that tenant and group delivered, 0 of 1 for another tenant |
| Sweep on that socket | closed 0 |
| `verifyDeviceForScreen` with `allowUnpaired: false` | admitted in the new tenant |
| `register` with that token as `priorDeviceToken` | 180-day credential, current epoch, the new tenant's claim, no re-pair flag |
| Three HELLOs with it while the screen's own socket is open | the screen's own socket is evicted (3 per screen, oldest first) |
| The socket from the fourth row, 16 minutes after the token was issued (token expired) | sweep closed 0; a tenant broadcast still delivered |
| The same socket, 25 hours after the pair | sweep closed 0; a tenant broadcast still delivered |
| Controls | pair rotation 25 hours old: HELLO refused. Epoch moved by two: refused. Fingerprint-only `register` after the pair: bootstrap credential, no pairing code, HELLO refused. |

Why it holds: `isEpochAcceptable` accepts the previous epoch for 24 hours after a rotation, and pairing is a rotation; the tenant comparison at HELLO runs only when the token carries a tenant claim, and this one carries none; identity then comes from the live row, which is now paired; and the sweep keeps a socket on plain token expiry (the same property as W2), so the socket outlives both the token and the grace window until it disconnects. The guard surface (`DeviceIdentityInterceptor`) also reads the tenant from the live row; that was read from the code, not measured.

The screen's own first-pair exchange is exactly this sequence: the pairing splash holds the 15-minute token, the operator pairs, the player presents the token to `register` and receives its long-lived credential. So the server cannot tell the splash from another caller that registered the same fingerprint before the pair. Who that can be: anyone the fingerprint has reached (Situation point 1). What they gain is the new tenant's realtime scope including its signed alert frames, a slot in the screen's socket cap, the device routes, and a long-lived credential. What they cannot do: act after the pair without having registered before it (control row), choose the tenant, or cause the pair, which is still an operator typing the code.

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

While the screen row has no tenant, no route in either table returns another screen's or another tenant's data to a credential for it. After an operator pairs the screen, a token issued before the pair is admitted on both surfaces as the paired screen (P1 in section 1): it reads what that screen reads, in the tenant it was paired into. It still names one screen only; it reaches no other screen's routes.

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
| `GET /api/v1/assets/file/:filename` | none (`@SkipThrottle`) | nothing |
| `/api/v1/panic-device/*` | its own limiter (`panic-rate-limit.ts`), global one skipped | the phone credential's device row and the forwarded phone address |

Every HTTP route that takes a device credential has a ceiling. One route screens drive does not: `GET /api/v1/assets/file/:filename` is anonymous (it serves `<img>` and `<video>` tags, which send no credential) and skips the limiter, so media fetches have no application-level ceiling for any caller. It carries no device credential and is outside the question asked here; it is listed so the map is complete, and no change is proposed. The panic-phone routes use a separate credential and their own limiter and are also outside this question.

Two observations about what the ceiling is keyed on:

**T1 (fixed here).** The limiter runs before a route's device auth and reads only the token's signature, `kind` and subject. So the three tokens in "Situation" point 2 counted in the same bucket as the screen's current credential. Measured through the real guard and the real throttler: after 300 requests in a minute made with any one of them from another address, the screen's own next `emergency-rev` or `manifest` poll, with its current credential from its own address, got 429 (6 of 6 cases). Those two polls are the polling backstop for an alert, and a bootstrap credential needs only the fingerprint. Revoking a credential did not stop it spending the screen's budget. The same held on `POST /screens/:id/gpio-event`, the hardware-button route, whose own ceiling of 30 a minute is the lowest of the listed routes: after 30 requests with any one of the three tokens from another address, the screen's own next button event got 429 (3 of 3 cases; the independent life-safety review measured the bootstrap case first).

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
- Each of the other tokens keeps the same ceiling in its own bucket (300 admitted, the next 20 refused; on the hardware-button route 30 admitted, the next 5 refused), so no single token is admitted more often than before. This is a per-token statement, not a per-screen ceiling: the total admitted for one screen in a window is now the route ceiling times the number of distinct epoch-and-class buckets in use. That number is bounded by what can be issued for the screen (three classes, and the epochs for which a signed token exists), and it is small next to T2, where the count of screens is unbounded.
- Two tokens of the same class and epoch share one bucket; a renewal inside the rotation window is not a second bucket.
- Routes not in the list, and requests with no valid device token, keep the address key exactly as before.

Not covered, by construction: a copy of the screen's current credential is the screen as far as the limiter can tell. The remedy is the existing one (revoke the screen's credentials, which moves the epoch). A token-string revocation with no epoch change leaves that token in the bucket of its epoch. 

**Remaining after this change, unchanged from before it (design 6 below).** A paired screen in the re-pair-required state plays on 1-hour bootstrap credentials. A bootstrap credential is refused at the WebSocket HELLO, so that screen has no push channel and its manifest poll is its main route to an alert. It shares the `b` bucket of its epoch with every other bootstrap credential issued for it, and one is issued to anyone who presents its fingerprint. 300 manifest requests in a minute with such a credential make that screen's own manifest poll answer 429. The independent life-safety review measured it: 429 on this branch and on `origin/master` alike, so the change neither causes nor cures it. The player's `/emergency/status` reconcile poll is keyed on the address and may still reach such a screen; that was not measured.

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

No web or player code changed, so there is nothing to exercise in WebKit or Chromium for this branch.

The measurements in "Evidence" sections 1, 2 and T2 came from a scratch spec that drove the real `RealtimeGateway`, `SseService` and throttler guard with doubles for Prisma and Redis. It was run once from `apps/api/src/realtime/` and removed; it is not committed. The P1 measurements came from a second scratch spec of the same kind (`npx jest src/realtime/<scratch> --runInBand`, 4 passed, run twice), also removed.

## Investigation 2: why our system let it through

- The specs for the per-device key proved "a valid token moves the key to the screen" and "junk keeps the address key". None asked which tokens are valid for a screen besides its current one, although the route inventory spec exists precisely because those tokens exist. The two files did not share a fixture.
- The comment beside the key reasoned about authorization outcomes for a control that runs before authorization. A limiter placed ahead of auth needs its own statement of who can spend each bucket; the header now carries one.
- For W2 and T2 the written assumption was "the credentialed caller is the only one that reaches this code". The register route makes a tenantless credential free, and no document tied those two facts together. This handoff does; the device-route inventory would be the right place for a permanent line.
- For P1, the first investigation asked the question in one direction only (paired, then unpaired) and stated the tenantless scope without its condition. The route inventory and the admission specs are organised the same way: each asks what a token can do against a row in a fixed state, and none moves the row under a token that was issued earlier. The independent review asked the other direction.
- A comment beside the first-pair exchange in `register` records the behaviour as an accepted equivalence: the operator's pair is the authorizer, and the token proves only "the same caller who was already talking to us as this screen". The bootstrap-credential reasoning in `device-auth.ts` says the opposite about a fingerprint (it is not a secret and proves nothing), and the 15-minute token is issued for a fingerprint alone. The two statements were written in different months for different flows and nothing compared them. The equivalence was written down in code and never as a risk in a document the owner reads.
- For S1 and S2 the WebSocket sweep gained the tenant and group checks and the SSE sweep did not. The two sweeps are separate implementations of one rule.

## Designs not implemented (push transports and the credential exchange; CHANGE class)

Each needs the owner's go, a different-vendor review and an on-glass drill. Ordered by what is at stake.

1. **P1, a token issued before the pair.** Not implemented here: every remedy changes HELLO admission or the exchange a screen uses to obtain its credential, and a mistake leaves a newly paired screen with no credential. Three parts, which can land separately:
   - (a) *Bind the pairing code to one holder.* On `register` for an existing unpaired row, read the prior token the player already sends (`registerDeviceCredential` in the web player always includes it when it has one; today the unpaired branch ignores it). A caller that presents a signature-valid token for this row at its live epoch, expired or not, is the same holder and gets the same code. Any other caller is a new holder: issue a new pairing code and move the epoch with no grace window, so the earlier holder's token and code both stop working. The operator pairs with the code on the physical glass, so only the holder whose code is on the glass can be paired. Failure direction: a second caller can make a pairing attempt fail (the glass re-registers and shows a new code), never be paired in the screen's place. To establish first: whether every shipped player still holds and sends its token after it has expired, and what a screen whose storage was wiped shows (a new code, which is the intended result).
   - (b) *Refuse a token with no tenant claim on a paired row, except at the exchange.* At HELLO, `verifyDeviceForScreen` and the guard surface. This closes the 24-hour window directly but delays a newly paired screen's push channel until its exchange completes, and it must leave `GET /screens/:id/manifest` open for that token or the screen has no alert backstop in that interval. The security review reports that the APK's native alert watch polls with the registration token until the exchange; that was not re-traced here and decides whether (b) is safe at all. It also needs proof that no credential in the fleet belongs to a paired screen and lacks a tenant claim for another reason. Needs an on-glass drill across a first pair.
   - (c) *Close a socket whose token carries no tenant claim when that token expires.* Shared with design 4. It bounds a socket opened in the window to 15 minutes; today it lasts until it disconnects.
   Part (a) is the one that removes the cause; (b) and (c) shorten what remains.
2. **S1, SSE tenant re-check.** In `SseService.revocationVerdict`, select `tenantId` with the row and close the stream when it differs from the stream's tenant, as the WebSocket sweep does. Failure direction unchanged: a failed read keeps the stream.
3. **S2, SSE group follow.** In the same read, select `screenGroupId` and update the stream's group. Routing only; no close. This is the one with a delivery benefit: a moved screen on SSE would receive its new group's pushes without reconnecting.
4. **W2, tenantless sockets.** Count authenticated sockets whose context has no tenant, per address and in total, evict-oldest, and close a tenantless socket when its token has expired. Sockets with a tenant must be exempt from all three so no paired screen can be touched; the test must prove that with a full tenantless population. Needs a measured number for a building where many screens sit on the pairing splash at once.
5. **W1, the `tenant:null:devices` key.** Skip the `sadd` when the context has no tenant. One line, inside the HELLO handler after `AUTH_OK`.
6. **T2 and the shared bootstrap bucket.** Two parts.
   - *The bootstrap bucket (the remainder of T1, first in this item because it is on the alert backstop).* Option: also key class `b` on the token's issue time (`iat`), so each bootstrap credential has its own bucket and one issued to another caller cannot spend the screen's. Issuing them is already bounded by `register` at 120 a minute per address, so the extra buckets are the same amplification T2 already has, and it would land with the per-address ceiling below. Not implemented here: it multiplies the admitted total for one screen by the number of bootstrap credentials issued, which is a capacity decision, and the route it protects is the manifest poll.
   - *Per-address ceiling for obtainable credentials.* Options: (a) class `n` and `b` tokens keep the device bucket and are also counted against a per-address ceiling sized for install day; (b) they fall back to the address key. Option (b) returns a building of more than about 30 unpaired screens (20 polls a minute each on the pairing poll) to the 600-a-minute address cap during installation; option (a) needs a measured ceiling. Class `b` includes a paired screen whose credential was downgraded and which is reading its manifest, so any ceiling there touches the polling backstop and must be sized against a whole building in that state.
7. **Stream ticket for an unpaired screen.** `issueStreamTicket` could pass `allowUnpaired: false`; the ticket is unusable today. Left alone because it sits on the SSE open path.

## Risk

- The change cannot refuse a request that was admitted before (it only splits buckets). The limiter's fail-safe is unchanged: any error deriving the key falls back to the address key.
- A screen whose credential rotates starts a fresh bucket at the rotation. Rotations are bounded by the existing minimum interval, so the extra allowance is at most one route window per rotation.
- Redis key cardinality for the throttler grows from one key per screen per route to one per screen, epoch and class per route. Keys expire with the 60 s window (and the block), so the steady state is unchanged for a screen that uses one credential.
- `device-throttle-key.ts` now imports two pure helpers from `screens/device-auth.ts`. No import cycle (the neighbours run above loads both directions).
- Consequential class (device credentials, and the limiter in front of the alert polling routes and the hardware-button route): needs the owner's written approval and a different-vendor review before merge. Treat it as life-safety CHANGE class for the drill: see After deploy.
- P1 and the shared bootstrap bucket are open and predate this branch. Merging this branch does not change either.
- This file describes open behaviour in a public repository (see the note under Status).

## Rollback

Revert the commit. The previous key format returns; in-flight throttle counters under the new keys simply expire within a minute. No schema, no migration, no environment variable, no client change.

## Unverified

- The full API suite had 12 failures in one video-conversion spec in this sandbox (table above); not re-run in isolation.
- Nothing here has run against a deployed API, a real Redis-backed throttler store, or a physical screen. The HTTP spec uses the in-memory store with the same limits as `app.module.ts`.
- That production evaluates the global limiter before each device route's own auth is read from the code (`APP_GUARD`), not measured on the deployed service.
- Whether stale unpaired `Screen` rows are ever cleaned up was not checked; it bounds how far W2 and T2 can accumulate.
- Whether the installed players ever open SSE with a stream ticket, and how often a screen is on SSE at all, was not measured; it sets how much S1 and S2 matter in the field.
- P1 was measured against doubles for Prisma and Redis, not a deployed API. The guard-surface half (`DeviceIdentityInterceptor`) was read, not measured. How the APK's native alert watch obtains its token between the pair and the exchange was not traced. Whether a shipped player still sends an expired token as `priorDeviceToken` was not checked.
- Whether any paired screen in the fleet holds a credential without a tenant claim (other than a bootstrap credential) was not checked; design 1(b) depends on it.
- Whether `/emergency/status`, keyed on the address, still reaches a screen whose manifest poll is answering 429 was not measured.
- No on-glass drill was run. No emergency file was edited, but the bench drill in After deploy step 4 is asked for this change, and a drill is required for any of the designs above.

## After deploy (bench only)

1. `/api/v1/health` reports `commit` equal to the merge SHA.
2. A paired bench screen keeps polling: no 429 on `emergency-rev` or `manifest` in the API logs over ten minutes.
3. On a bench screen in a test tenant only: from another network, request `emergency-rev` for it 300 times in a minute with a bootstrap credential obtained for it; the bench screen's own polls stay 200/304 throughout. **Obtaining that credential changes the screen's row**, so expect it and do not read it as a fault: a fingerprint-only `register` for a paired screen sets `authState` to `REPAIR_REQUIRED` and `status` to `ONLINE`, overwrites `ipAddress` with the tester's address, writes a `SCREEN_TOKEN_DOWNGRADED` audit row and a repair-required timeline event, and may raise a fleet alarm. The row returns to `PROVEN` at the screen's next proven register (its renewal, or a reload). Never run this step against a customer screen.
4. A drill on that bench screen (test tenant), with paint proof (`PLAYER_EMERGENCY_PAINTED`), then the all-clear: the limiter sits in front of the polling backstop and the hardware-button route, so the release is treated as CHANGE class even though no emergency file was edited.

## Owner decisions

1. Merge approval for the throttle-bucket change (consequential; different-vendor review; bench drill above).
2. P1: approve design 1, and in which order its three parts land. Part (a) changes `register` for an unpaired row; parts (b) and (c) change HELLO admission and the sweep.
3. S1 and S2: change the SSE sweep to close on a tenant change and follow the live group.
4. W2: a ceiling on authenticated tenantless sockets and a close on token expiry, paired sockets exempt; needs the number of screens that may sit on the pairing splash behind one address.
5. T2 and the bootstrap bucket: choose the per-address option, and whether class `b` is also keyed on issue time.
6. Whether to narrow `allowUnpaired` on `stream-ticket`, `emergency-assets` and `menu`.
7. W1: the one-line skip of the `tenant:null:devices` write.
8. Whether the open-item sections of this file (P1, S1, S2, W2, T2 and their measured numbers) stay in this public repository or move to the private standard repository before the branch is pushed.

## Review

Round 1: two independent reviewers (security lens; life-safety lens), each in its own worktree at `af2b1c4ca`. Both reproduced green (47 of 47) and the negative control (15 failed, 32 passed). The throttle change was not refuted by either. The security reviewer refuted part of the investigation (finding 1).

| # | Lens | Finding | Disposition |
|---|---|---|---|
| 1 | security (must fix) | The scope statements covered only the paired-to-unpaired direction. A token issued before the pair is a principal of the new tenant for 24 hours after it, on the socket, on HTTP and at the exchange. | Re-investigated and re-measured here (P1 table in Evidence 1; it also showed the socket outliving the token and the 24 hours). Scope statements qualified in Situation, Evidence 1 and Evidence 3. Design 1 added, Investigation 2 extended, owner decision 2 added. Not implemented, as the reviewer directed: the remedy is in HELLO admission and the credential exchange. |
| 2 | security | `register` returns the pairing code of an existing unpaired screen for its fingerprint alone. | Added to Situation point 1; covered by design 1(a). |
| 3 | security, life safety | After-deploy step 3 changes the bench screen's row and the text did not say so. | Step 3 rewritten with each side effect and the recovery; restricted to a bench screen in a test tenant. |
| 4 | security | "None is admitted more often" is per token, not per screen. | Stated explicitly in the change properties. |
| 5 | security | The throttling map omitted the anonymous asset file route and the panic-phone routes. | Both added to the map with an out-of-scope line. No change proposed. |
| 6 | security, life safety | The shared bootstrap bucket (a re-pair-required screen's manifest poll) should be stated plainly and ranked. | Stated under the change as the remaining case, with the reviewer's measurement; design 6 now leads with it and gives the issue-time option. Ranked second after P1 rather than first, because P1 is about who receives an alert frame and this is about one screen's backstop. Not implemented: capacity decision on the manifest poll. |
| 7 | life safety | Add a hardware-button (`GpioController#gpioEvent`) case to the HTTP spec and name it in T1. | Done: 7 tests added; 3 of them (one per token class) fail with the key file as on `origin/master` and pass with the change; numbers in the Tests table; named in T1. |
| 8 | life safety | Status line said four designs; six were listed. | Corrected; seven with P1. |
| 9 | life safety | Treat the release as CHANGE class and add a bench drill with paint proof. | After-deploy step 4 added; Risk updated. |
| 10 | life safety | Public repository: the open items carry reproducible numbers. | Left to the Lead as owner decision 8, with a note under Status. Nothing removed in this round, because the security reviewer required the measured numbers for finding 1 in this file. |
| 11 | life safety | Re-run the 12 failing tests of `assets-accept-containers.controller.spec.ts` on `origin/master`. | Not done in this round (see Unverified); the spec does not load any changed file. Named for the Lead before relying on the Build, Lint & Test job. |
