# Who may hold a screen's credential, and when (2026-12-02, repair round 2026-12-04)

**Status.** Branch `claude/realtime-unpaired-scope`. Not pushed, not on `master`, not deployed: everything below is unverified on the fleet. Life-safety CHANGE class (it decides which credential reaches the hardware-input route, the alert polling routes and the push channels) and consequential (device credentials, the claim endpoint, two schema columns): the owner's written go, a different-vendor review and the on-glass drill below come before merge. Detailed review notes are held outside this public repository.

Model: Claude Opus 5.5, Claude Code cloud session, dispatched by a workflow script as the author, in both rounds. The throttle-bucket change is in `docs/handoffs/2026-11-27-realtime-unpaired-scope.md`.

## Situation

A device credential is a JWT signed with the device key, bound to one screen id and a credential epoch. There are three classes:

| Class | Lifetime | Issued by `register` to | Tenant claim |
|---|---|---|---|
| paired | 180 days | a paired screen that shows its previous credential | yes |
| pre-pair | 15 minutes | an unpaired screen, together with its pairing code | no |
| temporary ("unproven", `requiresRePair`) | 1 hour | a paired screen that cannot show its previous credential | no |

The rule this branch enforces: only the screen whose pairing code or restore code an operator read off its glass obtains a paired credential, and a pre-pair, temporary or tenantless credential reaches no route or channel that changes what a paired screen shows or what an alert does. Content and the alert polling backstop keep working for every class.

## What changed

### Rule 1. The pairing code belongs to one holder

- `register`, unpaired branch (`apps/api/src/screens/screens.controller.ts`): a caller that shows the marked pre-pair credential issued at the row's current epoch is the holder and keeps the code. Any other caller is issued a new code, and the row's epoch moves in the same write. The write is a compare on `tenantId: null` and the epoch it read, so a pair or another register landing in between makes it answer 409 and mint nothing. Expiry is ignored for the holder test only.
- Every pre-pair credential carries `prepair: true`. One minted before this branch is recognised by its shape and refused once the screen is paired (`isPrePairDeviceClaim`); it does not keep the code (`isMarkedPrePairDeviceClaim`), so its holder gets a new code once.
- The status poll of an unpaired row carries `pairingEpoch`. The web splash registers again when it differs from its own credential, or once when its credential has no marker (`apps/web/src/app/player/pairingCodeFreshness.ts`, on the pairing poll's existing tick, at most once per 15 s). The status answer gives the code itself only to the current holder.
- `POST /screens/pair` lands only on the row as its lookup saw it: the same code and the same epoch, inside the claim's transaction. A code replaced in between answers 404 "Invalid pairing code" and is not counted against the operator's wrong-code limit.
- The exchange accepts a pre-pair credential only at the epoch immediately before the pair, inside the rotation window, and mints the paired credential at the live epoch without rotating.

### Rule 2. A pre-pair credential is not a device credential for a paired screen

- `admitDeviceCredential` (`apps/api/src/screens/device-auth.ts`) refuses it once the row has a tenant (`credential_prepair`) on every `verifyDeviceForScreen` route, the socket HELLO, the stream ticket and the legacy event-stream leg. The socket sweep closes a socket that was open on it.
- `DeviceIdentityInterceptor` lets it READ on the guard surface and refuses every write (`DEVICE_CREDENTIAL_PREPAIR`), the same split a temporary credential gets.
- The socket sweep re-validates an expired credential with every other check still running (`revalidatingOpenConnection`). Expiry alone still keeps the socket.
- **Stream tickets (changed in the 2026-12-04 round).** A ticket now carries two epochs under its signature (`stream-ticket.ts`, version `st2`): the row's live epoch when it was minted, which the stream leg still requires to equal the current one (strict, unchanged), and the epoch of the credential that asked. The stream is registered under the second. So a screen that still holds the previous epoch inside the 24 h rotation window (a renewal response that never arrived) opens its event stream, exactly as it is admitted on HTTP and the socket, and the existing sweep closes that stream when the window ends. A ticket whose credential epoch is no longer acceptable is refused. A six-part `st1` ticket from the previous build still verifies (it lives 60 s).
- The legacy `?token=` leg registers the stream at the token's epoch.
- The event-stream sweep closes a stream whose screen no longer has the tenant it was admitted with, and follows a group move inside the tenant, as the socket sweep does.

What each class reaches after the change:

| Surface | paired | pre-pair, row unpaired | pre-pair, row paired | temporary |
|---|---|---|---|---|
| Guard-surface reads (every `GET` behind `DeviceIdentityInterceptor`, which includes the manifest and emergency status and messages) | yes | no (no tenant) | yes, read only | yes, read only |
| Guard-surface writes | yes | no | no | no |
| `verifyDeviceForScreen` routes (emergency-rev, emergency-assets, gpio-event, device unpair, telemetry, render proof, stream ticket) | yes | only routes that allow an unpaired screen | no | no |
| Socket | yes | its own device channel only | no; an open one is closed | no |
| Event stream | yes, including the previous epoch inside the rotation window | no | no | no |
| Exchange in `register` | renewal | n/a | only the credential issued with the typed code | only with the typed restore code |

### Rule 3. "Restore trust" names one credential

- Every temporary credential carries a restore code (`rc`), and the register response hands the same code to the player. A caller that shows a temporary credential the server signed for this screen keeps its code across the hourly renewals (`apps/api/src/screens/trust-restore-code.ts`).
- The dashboard's Restore trust asks for the code (`ScreenDetailDrawer.tsx`, en + es + zh). The server stores a SHA-256 of `<screenId>:<code>` in `screens.trust_restore_code_hash`. Without a well-formed code the endpoint writes nothing (400). The audit row never carries the code or its hash.
- The renewal goes only to a temporary credential whose code matches, while the restore is waiting (inside the rotation window that followed the operator's action). It is one-shot: the renewal and every pair clear the hash. A corrected code re-arms a waiting restore without a second rotation.

### Rule 4 (2026-12-04). The code reaches the glass without a remote

The repair chip that carries the code paints on operator surfaces (the splash, the Back menu) and in the first five minutes after boot; on public content it stays off the glass. A screen with no remote, or the second side of a double-sided unit (whose window receives no key events), had no way to show it.

- **Show code on screen** in the drawer (`POST /screens/:id/restore-trust/show-code`, same roles and tenant scope as Restore trust; 404 out of scope, 409 revoked, no-op when trusted with nothing waiting) writes a `SCREEN_RESTORE_CODE_SHOWN` audit row and then stamps `screens.trust_restore_code_shown_at`; an audit write that fails fails the request and nothing is stamped. It renews and rotates nothing. A pair, and any proven renewal, clears the stamp (each column is written only when it holds a value, so an ordinary renewal adds no manifest-cache write).
- Every manifest body (normal, nothing-scheduled, live board) carries it as `restoreCodeShownAt`, a stable column value inside the ETag-hashed payload, like `refreshRequestedAt`. It is not a telemetry-only column, so the write reaches the next poll.
- The web player (`apps/web/src/app/player/restoreCodeRequest.ts`) opens a 10-minute window when it first sees a NEW value, timed on `performance.now()`; it never compares the device clock with the server's. When the window runs out the value is stored, so a reload does not show it again (if storage fails: one more window, an operator chip, never content loss). The chip shows over content and through quiet glass only with a restore code from the screen's own register answer, never in an admin preview.
- **One gate for the chip.** The chip sits above the alert overlay in the stacking order, and a banner alert is drawn over running content on the render exits the chip uses. `repairChipPaints` (`repairChipPolicy.ts`) is the only way the chip reaches the glass, and it refuses while the page's alert verdict (`emergencyUp`: manifest alert, pushed message, polled message, display hold, emergency phase, emergency playlist) is true, for the operator's request and for the placement policy alike. The takeover and hold surface renders no chip at all. This also changes the existing chip: on an operator surface or inside the five-minute boot window it now steps off the glass while an alert is up and returns when the alert clears (before this, a pushed banner inside the boot window was drawn with the chip above it).
- Each face of a double-sided unit is its own screen row and its own web player page, so the drawer of that side asks that side to show its own code.
- The 400 for a missing code and the drawer help text now name Show code on screen.

No APK change. The APK hosts the web player, which performs every register, exchange and restore and renders the chip; each face is a web player page in its own `Presentation` window. The native alert watch polls `GET /screens/:id/manifest`, which stays readable for every class above.

## Evidence

All API commands from `apps/api`, web commands from `apps/web`. Heavy runs went through the machine lock. Round 1 numbers are kept where nothing in the round changed them.

### 2026-12-04 round

| Run | Command | Result |
|---|---|---|
| Green, targeted | `npx jest src/screens/device-credential-scope src/realtime/realtime-credential-lifetime src/screens/screens.status-heartbeat-forgery src/screens/screens.restore-trust src/screens/screens.scoreboard-console-manifest src/screens/stream-ticket src/realtime/sse.controller.spec src/realtime/sec-001-realtime-admission src/tenant-isolation/realtime-tenant-scope src/security/key-ring-consumers --runInBand` | 10 suites, 227 passed (225 before the two stream-ticket format tests; `stream-ticket` alone 9 passed) |
| Red, stream ticket: `sse.controller.ts` and `screens.controller.ts` as at the round's start, specs as now | `npx jest src/screens/device-credential-scope -t "stream" --runInBand` | 2 failed, 1 passed |
| Negative control: held-epoch check removed from the ticket leg | same | 1 failed (the two-epochs-behind ticket opens) |
| Negative control: stream registered at the live epoch instead of the held one | same | 1 failed (the sweep never closes the window's stream) |
| Red, show code: `screens.controller.ts` as at the round's start | `npx jest src/screens/screens.scoreboard-console-manifest src/screens/screens.restore-trust --runInBand` | 8 failed, 25 passed, 33 total (5 endpoint, 3 manifest bodies) |
| Negative control: `restoreCodeShownAt` removed from the normal manifest body only | `npx jest src/screens/screens.scoreboard-console-manifest --runInBand` | 1 failed, 9 passed |
| Web units | `npx jest src/app/player/__tests__/restoreCodeRequest src/app/player/__tests__/repairChipPolicy src/components/screens/v3/__tests__/ScreenOperationsV3` | 121 passed (`restoreCodeRequest` 10) |
| Web red: the drawer as at the round's start | `npx jest src/components/screens/v3/__tests__/ScreenOperationsV3` | 1 failed, 110 passed |
| Web negative controls on `restoreCodeRequest.ts` | alert check removed; stored-ack check removed | 1 failed of 10 each; restored 10 passed |
| API neighbours | `npx jest 'src/(screens\|realtime\|security\|tenant-isolation\|devices\|emergency\|display\|telemetry)/' --maxWorkers=2 --silent` | 201 suites, 4,244 passed, 0 failed |
| E2E, prebuilt production server (`NEXT_PUBLIC_API_URL=http://api.invalid/api/v1`, `E2E_PREBUILT=1`, `E2E_PORT=3401`), Chromium headless shell 1243 and WebKit 2272 | the five required Emergency path specs plus `player-credential-holder`, `credential-lifecycle`, `player-splash-network-status` | 120 passed, 2 skipped, 0 failed (9.7 min). Chromium / WebKit: emergency-path 27 / 27; emergency-drill-paint-proof 3 / 4; emergency-instant-board 6 / 6; player-native-dual-video 9 / 9; player-offline-lazy-renderer 3 / 2; player-credential-holder 3 / 3; credential-lifecycle 5 / 5; player-splash-network-status 4 / 4. The two skips are conditions already on `origin/master` in specs this branch does not change. The new E2E test 3 was not run against the previous build (red not measured; the previous player has no reader for the field) |
| Builds | `NEXT_PUBLIC_API_URL=http://api.invalid/api/v1 npx next build`; `npx nest build` | exit 0; exit 0 |
| Gates | `check-tenant-isolation`, `check-env-declared`, `check-i18n-parity`, `check-inset-serialization`, `check-request-budget`, `check-schema-has-migration`, `check-rulebook` | 0 unscoped; 0 errors; 7,875 keys in en, es and zh; 0 landmines; OK; "a migration ships with it"; PASS |

New tests this round: `device-credential-scope.spec.ts` (a ticket held through the rotation window opens and is swept closed when the window ends, an older credential gets no ticket; a ticket naming a credential two epochs behind is refused); `stream-ticket.spec.ts` (two epochs under the signature; the `st1` form still verifies); `screens.restore-trust.spec.ts` (6 for show-code); `screens.scoreboard-console-manifest.spec.ts` (3, one per manifest body); `restoreCodeRequest.test.ts` (10); `ScreenOperationsV3.test.tsx` (1); `player-credential-holder.spec.ts` test 3 (the code over content with no key event). The existing `sse.controller.spec.ts` case "REJECTS a ticket whose epoch is one behind the live row — NO grace window" is unchanged and still passes: the strict check on the row epoch stays.

### 2026-12-04 round, second pass (the chip and alerts; the request's lifetime)

| Check | Command | Result |
|---|---|---|
| Red, on the glass: the page as at the pass's start (gate only on the request path) | `player-credential-holder.spec.ts` tests 4 to 6, prebuilt server, Chromium and WebKit | test 4 failed on both engines (`player-restore-code` count 1 with a pushed banner up, inside the boot window); tests 5 and 6 passed |
| Green | same spec, both engines | 6 / 6 Chromium, 6 / 6 WebKit |
| Negative control: `alertUp: false` at the gate (`page.tsx`), rebuilt | same spec, both engines | tests 4 and 5 failed on both engines (count 1 while the banner is up); 1, 2, 3, 6 passed. `restoreCodeAlertWiring` 1 failed of 4 |
| Negative control: `alertUp: false` and the chip added to the takeover surface, rebuilt (run on the page as at the pass's start) | test 6, both engines | failed on both engines. `restoreCodeAlertWiring` 2 failed of 4 |
| Negative control: `!!pushedEmergencyMessage` dropped from `emergencyUp` | `npx jest src/app/player/__tests__/restoreCodeAlertWiring` | 1 failed of 4 |
| Negative control: the alert line removed from `repairChipPaints` | `npx jest src/app/player/__tests__/repairChipPolicy` | 1 failed of 13 |
| Negative controls, API: the renewal no longer clears the stamp; clears it only when a hash is stored; writes it on every renewal; the pair no longer clears it; the audit failure swallowed | `npx jest src/screens/device-credential-scope src/screens/screens.restore-trust --runInBand` (79 tests) | 2 failed; 1 failed; 1 failed; 1 failed; 1 failed. Restored: 79 passed |
| Web units | `npx jest src/app/player --runInBand`; `ScreenOperationsV3` | 140 suites, 2,132 passed; 111 passed |
| API targeted | `device-credential-scope`, `stream-ticket`, `sse.controller`, `realtime-credential-lifetime`, `screens.restore-trust`, `screens.scoreboard-console-manifest`, `screens.register` | 14 suites, 231 passed |
| API neighbours | as in the first pass | 201 suites, 4,250 passed, 0 failed |
| E2E, same server settings and browsers | `player-credential-holder`, `credential-lifecycle`, `player-splash-network-status`, `broadcast-banner-style`; then the five required Emergency path specs | 45 passed, 1 failed in the parallel run (`broadcast-banner-style` 3840x2160 scroll-speed measurement on WebKit read NaN; the file alone on WebKit: 8 / 8). Emergency path set: 96 passed, 2 skipped, 0 failed, per-spec counts as in the first pass |
| Gates | `check-inset-serialization`, `check-taurus-safety`, `check-i18n-parity`, `check-request-budget`, `check-rulebook`, `check-schema-has-migration`, `check-tenant-isolation`, `check-env-declared`; `tsc --noEmit` (web; API build config) | 0 landmines; within baseline; 7,875 keys; OK; PASS; "a migration ships with it"; 0 unscoped; 0 errors; exit 0 |

New tests this pass: `player-credential-holder.spec.ts` tests 4 (pushed banner), 5 (banner known only from the poll) and 6 (full-screen message), each asserting the code is off the glass while the alert is up and back when it clears; `restoreCodeAlertWiring.test.ts` (4: one gate call with the page's alert verdict, the verdict's six sources, the chip and the code reachable only through the gate, no chip on the takeover surface); `repairChipPolicy.test.ts` (2 for `repairChipPaints`); `device-credential-scope.spec.ts` (5 for the stamp's lifetime); `screens.restore-trust.spec.ts` (1 for the audit failure).

### 2026-12-02 round (unchanged by this round except where named)

| Run | Command | Result |
|---|---|---|
| Green, the four specs the branch adds or extends | `npx jest src/screens/device-credential-scope src/realtime/realtime-credential-lifetime src/screens/screens.status-heartbeat-forgery src/screens/screens.restore-trust --runInBand` | 98 passed |
| Red: the seven production files as on `origin/master` | same command | 50 failed, 48 passed, 98 total |
| Negative controls: 14 behaviours removed one at a time | the three API specs (81 tests) | every removal turns named tests red; restored 81 passed |

## Investigation 1: why the product behaved this way

The pairing code was designed as the operator's proof and the pre-pair credential as the splash's way to heartbeat; the link between them was never written down. Restore trust inherited the assumption that "minted before this rotation" names a device. The event stream was a second implementation of the socket's admission and sweep. In the first round of this branch, the stream ticket was bound to the presenting credential with a strict equality meant for the row epoch, so one value served two purposes; this round splits them. The restore code was placed on the repair chip, whose placement rule (operator surfaces only, `repairChipPolicy.ts`) predates it and assumes a remote.

## Investigation 2: why our system let it through

- The admission specs asked what a credential can do against a row in a fixed state; `device-credential-scope.spec.ts` drives one stateful row through the real handlers in sequence.
- The first-round stream test asserted the refusal of a credential inside the rotation window, so it encoded the regression as the expected behaviour; nothing compared the stream leg's answer with the HTTP and socket answers for the same credential. The new test asserts all three agree and that the sweep ends the window.
- No test asked whether a screen without key input can show its restore code; the face window's lack of key routing lives in the APK and was not cross-checked against the web chip's placement rule.

## Risk

- **Pairing availability.** A register without the holder's credential replaces an unpaired screen's code: pairing that screen can be delayed (one register per fingerprint per 5 s, 120 a minute per address), never mis-assigned. An unpaired screen carries no alert.
- **At deploy.** Every splash holding an unmarked credential shows a new code once, within about 15 s.
- **Between the pair and the exchange** (normally one 3 s pairing poll): the socket and the `verifyDeviceForScreen` routes refuse the pre-pair credential; the manifest, `emergency/status` and `emergency/messages` reads stay open, so an alert in that gap still arrives by the polling backstop.
- **Show code on screen** puts an amber chip over public content for up to 10 minutes after an operator asks for it. It never paints over an alert. The chip and its copy ("Re-pair required") are the existing ones.
- **Restore trust needs the code.** A screen running a page bundle older than this branch shows no code until its page reloads; until then the way back is a re-pair.
- **Stream tickets.** The ticket format changes (`st2`); the verifier accepts both forms, so a deploy loses no stream.
- **Schema.** Two nullable columns, no default, no backfill, `lock_timeout` 5 s, in one unapplied migration of this branch. The previous build ignores them.

## Rollback

Revert the branch's commits and redeploy API and web together. The columns stay (additive). Credentials minted with `prepair` or `rc` are accepted by the previous build, which ignores both claims. An `st2` stream ticket minted just before a rollback fails verification on the previous build for at most 60 s; the player mints a new one. Rolling back only the web leaves the previous dashboard with no code field, and the new API answers its Restore trust with 400, so revert both. No environment variable is added.

## Unverified

- Nothing ran against a deployed API, Postgres, Redis or a physical screen. The specs drive the real handlers over a row double. The claim's compare relies on Prisma 5 accepting non-unique fields in an update's `where`; Postgres was not run.
- Show code on screen on a double-sided unit's second side and on an APK build was not exercised; that each face's page registers on its own and receives `requiresRePair` and a restore code is read from the code, not measured.
- The APK's single native-heartbeat 401 after a pair, and the push-channel reconnect gap after the pair, are read from the code.
- How many fleet screens sit on temporary credentials, or on a page bundle that does not show a restore code, was not measured.
- The screens list strips the stored restore hash; no test pins that, and other admin responses that return a full screen row were not enumerated.
- The customer alert copy (`customer-alert-copy.ts`, `fleet-alarm-copy.ts`) still says "Restore trust" without naming the code; customer-facing copy, left for the owner.
- The 12 `assets-accept-containers` transcode failures on this machine's ffmpeg (same code as `origin/master`).
- The chip's alert gate is pinned by unit tests and by the E2E above against mocked alerts (a pushed `TEXT_BROADCAST`, a polled one, a pushed CRITICAL message). A manifest tenant alert, a per-screen override and the APK's display hold are covered by the gate's verdict and by the takeover surface having no chip, read from the code and the wiring test; they were not driven on the glass with the chip up.
- The overlay's own poll paints a polled banner one render before the page's verdict includes it; the E2E saw the chip gone within its 5 s assertion, the overlap was not measured.
- The existing chip now also steps off operator surfaces (the splash, the Back menu) while an alert is up. No E2E drives the Back menu during an alert.
- `broadcast-banner-style` 3840x2160 on WebKit failed once in a two-worker run (speed measurement NaN) and passed alone; this branch does not change the banner.
- The restore-code wrong-code limit and the screens-list hash test remain unchanged (as in the first pass).
- Neither round's implementation has been reviewed by a different vendor.

## Drill steps (bench screens and the test tenant only; never a live alert)

Before: `/api/v1/health` reports `commit` equal to the merge SHA, and `/api/v1/health/emergency-path` reports the signer chain healthy.

1. **First pair.** Put a bench web-player screen on the pairing splash and note its code. Clear that screen's stored player data (Back → Reset): the glass shows a new code within about 20 s. In the dashboard, type the old code: "Invalid pairing code". Type the new code: the screen leaves the splash and plays its content within about 10 s and shows as trusted. Note how long the push channel takes to show connected.
2. **Drill right after the pair.** Trigger a lockdown DRILL on the test tenant targeting that screen. The board paints, the dashboard shows `PLAYER_EMERGENCY_PAINTED`, and the AuditLog has the drill row. All-clear the drill: content returns and the AuditLog has the all-clear row.
3. **Restore trust with a remote.** On a paired bench screen, clear its stored player data and reload: within one check-in (up to 10 minutes) the dashboard shows "re-pair required" and content keeps playing. Press Back: the operator surface shows "Restore code: XXXXXX". Type a wrong code and press Restore trust; wait one check-in: the badge stays. Type the code from the glass: within one check-in the badge clears. Repeat step 2's drill.
4. **Restore trust without a remote.** Put a second bench screen into "re-pair required" the same way and do not touch its remote. Press Show code on screen in its drawer: the AuditLog has `SCREEN_RESTORE_CODE_SHOWN`, and within one check-in the amber chip with "Restore code: XXXXXX" appears over its content. Send an INFO text broadcast to that screen while the chip is up: the banner shows and the chip is gone; clear the broadcast: the chip returns. Trigger a DRILL while the chip is up: the chip is gone while the board is up. All-clear: content returns and, if the 10 minutes have not run out, the chip returns. Type the code and press Restore trust: within one check-in the badge clears. After 10 minutes the chip is gone; reload the page: it does not come back.
5. **Event stream after a renewal.** On a paired web bench screen whose network blocks the WebSocket path (so it falls back to the event stream), let it renew its credential (or restore trust on it as in step 3). In the API log there is no `[SSE] ticket rejected` for that screen after the renewal, and a DRILL triggered then paints as fast as before the renewal (push latency, not the 5 s poll).
6. **APK, one hardware class, off-hours.** Repeat steps 1 and 4 on one APK bench screen. The device log shows at most one native heartbeat 401 right after the pair, and the native alert watch keeps reading the manifest. Repeat the drill.
7. **Double-sided bench unit, if one is available.** Add a side. In that side's drawer press Show code on screen: the code appears on that side's glass only. Restore trust with it; the side shows trusted; a drill paints on both sides.

## Owner decisions

1. Merge approval: CHANGE class and consequential (device credentials, the claim endpoint, two schema columns). Needs a different-vendor review and the drill above.
2. Accept the pairing-availability trade in Risk.
3. Accept that Restore trust needs someone to read the code off the glass (now possible without a remote), and that a screen on an older page bundle needs a reload or a re-pair.
4. Accept the operator-requested chip over public content for up to 10 minutes, and that the "Re-pair required" chip (on any surface) is off the glass while an alert is up.
5. The customer alert copy that names Restore trust (customer-facing; en, es, zh).
6. The follow-up items from review, held outside this repository.

## Review

Round 3 (2026-12-04) review, three must-fix items:

| Item | Disposition |
|---|---|
| The ticketed event stream refused a screen holding the previous epoch inside the rotation window, which HTTP and the socket admit | Fixed: two epochs in the ticket; strict on the row epoch, the stream held at the credential's epoch and swept at the window's end. Red, green and two negative controls above |
| Restore trust had no path for a screen with no remote or a second side | Fixed: Show code on screen (API, manifest, web player, drawer, en/es/zh). Drill steps 4 and 7 |
| Wording in the public repository | Both handoffs rewritten as statements of the rules now enforced; the throttle comment and four code comments reduced to the rule; review detail moved out of the repository |

Should-fix items: `origin/master` merged (clean; i18n parity re-run, 7,875 keys); the guard-surface read row in the table above now says every `GET`; the missing-code message names Show code on screen (still English, like the other operator errors on that controller); the restore-code wrong-code limit and the screens-list hash test are not changed in this round (see Unverified); the customer copy is an owner decision.

Second pass (2026-12-04):

| Item | Disposition |
|---|---|
| The chip's alert gate had no test that fails when it is removed | Fixed: one gate (`repairChipPaints`) for every chip path, a page wiring test, and E2E tests 4 to 6 on both engines; red, green and negative controls in Evidence. The E2E also showed the placement-policy path painting the chip with a pushed banner inside the boot window; the one gate closes that path too |
| The stamp's clears on renewal and on pair were untested; a stamp could outlive its restore on a row proven another way | Fixed: any proven renewal clears it; five tests with negative controls |
| Show code on screen did not fail on an audit write failure | Fixed: the audit row is written first and its failure fails the request |

Not changed in this pass: the restore-code wrong-code limit; the screens-list hash test; the customer alert copy (owner decision).

Neither round's implementation has been reviewed by a different vendor.
