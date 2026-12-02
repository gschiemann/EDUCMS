# Who may hold a screen's credential, and when (2026-12-02)

**Status.** Branch `claude/realtime-unpaired-scope`. Not pushed, not on `master`, not deployed: everything below is unverified on the fleet. Life-safety CHANGE class (it decides which credential reaches the hardware-input route, the alert polling routes and the push channels) and consequential (device credentials, the claim endpoint, one schema column): the owner's written go, a different-vendor review and the on-glass drill below come before merge.

Model: Claude Opus 5.5, Claude Code cloud session, dispatched by a workflow script as the author. It continued uncommitted work an interrupted author had left in the same worktree, reviewed that work line by line, kept what held, and changed it in four places ("What changed", items 7 to 10). The throttle-bucket change and the correction of the first write-up are in `docs/handoffs/2026-11-27-realtime-unpaired-scope.md`.

## Situation

A device credential is a JWT signed with the device key, bound to one screen id and a credential epoch. There are three classes:

| Class | Lifetime | Issued by `register` to | Tenant claim |
|---|---|---|---|
| paired | 180 days | a paired screen that shows its previous credential | yes |
| pre-pair | 15 minutes | an unpaired screen, together with its pairing code | no |
| temporary ("unproven", `requiresRePair`) | 1 hour | a paired screen that cannot show its previous credential | no |

Before this branch, three decisions read the screen row and not the credential:

1. `register` handed an unpaired screen's pairing code, and an equivalent pre-pair credential, to every caller that named the device fingerprint. After the operator's pair, the exchange accepted any pre-pair credential issued at the epoch before the pair. Nothing tied the paired credential to the screen whose code the operator typed.
2. After the pair, the shared admission accepted a pre-pair credential as the paired screen for up to 24 hours (the rotation window) on every transport: the device HTTP routes (including the hardware-input route, which raises a live alert from a wired input, and the device-initiated unpair), the socket, the stream ticket and the legacy event-stream leg.
3. "Restore trust" renewed any temporary credential issued for the row before the operator's click.

Two transport gaps sat beside them: a stream ticket was stamped with the row's live epoch instead of the presenting credential's, and the event-stream sweep did not re-check the tenant. The socket sweep stopped re-checking a credential once it had expired, because expiry is reported before anything else.

The goal of this branch: only the screen whose pairing code or restore code an operator read off its glass can obtain a paired credential, and no pre-pair, temporary or tenantless credential reaches a route or channel that changes what a paired screen shows or what an alert does.

## What changed

### Rule 1. The pairing code belongs to one holder

- `register`, unpaired branch (`apps/api/src/screens/screens.controller.ts`): a caller that shows the marked pre-pair credential issued at the row's current epoch is the holder and keeps the code. Any other caller (no credential, an older epoch, another screen's, another key's, an unmarked one) is issued a new code, and the row's epoch moves in the same write. The write is a compare on `tenantId: null` and the epoch it read, so a pair or another register landing in between makes it answer 409 and mint nothing. Expiry is ignored for the holder test only.
- Every pre-pair credential now carries `prepair: true`. One minted before this branch is still recognised by its shape (no tenant claim, not temporary, lifetime at most 16 minutes) and refused once the screen is paired (`isPrePairDeviceClaim`), but it does not keep the code (`isMarkedPrePairDeviceClaim`).
- The status poll of an unpaired row carries `pairingEpoch`, the epoch the current code was issued at. The web splash compares it with its own credential and registers again when they differ, or once when its credential has no marker (`apps/web/src/app/player/pairingCodeFreshness.ts`, asked on the pairing poll's existing tick, at most once per 15 s). The status answer gives the code itself only to the current holder.
- `POST /screens/pair` lands only on the row as its lookup saw it: the same code and the same epoch, inside the claim's transaction. A code replaced in between answers 404 "Invalid pairing code" and is not counted against the operator's wrong-code limit.
- The exchange accepts a pre-pair credential only at the epoch immediately before the pair, inside the rotation window, and mints the paired credential at the live epoch without rotating. A marked credential whose 15 minutes lapsed while the splash waited still exchanges under the same test.

### Rule 2. A pre-pair credential is not a device credential for a paired screen

- `admitDeviceCredential` (`apps/api/src/screens/device-auth.ts`) refuses it once the row has a tenant (`credential_prepair`), whatever the route opts into. That covers every `verifyDeviceForScreen` route, the socket HELLO, the stream ticket and the legacy event-stream leg. The reason is in the retired set, so the socket sweep closes a socket that was open on it.
- `DeviceIdentityInterceptor` lets it READ on the guard surface (`/screens/:id/manifest`, `/emergency/status`, `/emergency/messages`) and refuses every write (`DEVICE_CREDENTIAL_PREPAIR`), the same split a temporary credential gets.
- The socket sweep re-validates an expired credential with every other check still running (`revalidatingOpenConnection`). Expiry alone still keeps the socket; an expired credential that also fails the epoch, tenant or class check closes it. Admission never ignores expiry.
- A stream ticket is stamped with the epoch of the credential that asked for it, and the legacy `?token=` leg registers the stream at the token's epoch. The stream leg requires that epoch to equal the live one.
- The event-stream sweep closes a stream whose screen no longer has the tenant it was admitted with, and follows a group move inside the tenant, as the socket sweep does.

What each class reaches after the change:

| Surface | paired | pre-pair, row unpaired | pre-pair, row paired | temporary |
|---|---|---|---|---|
| Guard-surface reads (manifest, emergency status and messages) | yes | no (no tenant) | yes, read only | yes, read only |
| Guard-surface writes | yes | no | no | no |
| `verifyDeviceForScreen` routes (emergency-rev, emergency-assets, gpio-event, device unpair, telemetry, render proof, stream ticket) | yes | only routes that allow an unpaired screen | no | no |
| Socket | yes | its own device channel only | no; an open one is closed | no |
| Event stream | yes | no | no | no |
| Exchange in `register` | renewal | n/a | only the credential issued with the typed code | only with the typed restore code |

### Rule 3. "Restore trust" names one credential

- Every temporary credential carries a restore code (`rc`), and the register response hands the same code to the player. A caller that shows a temporary credential the server signed for this screen keeps its code across the hourly renewals; any other caller gets its own (`apps/api/src/screens/trust-restore-code.ts`).
- The player shows the code next to "Re-pair required" on its operator surface (Back on the remote), never over live content.
- The dashboard's Restore trust asks for the code (`ScreenDetailDrawer.tsx`, en + es + zh). The server stores a SHA-256 of `<screenId>:<code>` in `screens.trust_restore_code_hash` (new nullable column, migration `20261202120000_screen_trust_restore_code`, in `SCREEN_TELEMETRY_ONLY_FIELDS`). Without a well-formed code the endpoint writes nothing (400). The audit row never carries the code or its hash.
- The renewal goes only to a temporary credential whose code matches, at an acceptable epoch, while the restore is waiting (inside the rotation window that followed the operator's action). It is one-shot: the renewal and every pair clear the hash. A corrected code re-arms a waiting restore without a second rotation.

### This round's changes to the interrupted work

7. **The claim binds to the code and the epoch it looked up** (above). Before, a code replaced between the claim's lookup and its write still let the claim land, and the exchange would then have gone to the holder of the newer code.
8. **Keeping the code requires the marker.** Before, a credential minted before this branch was accepted as the holder's by shape, and those were handed to every caller, so a screen sitting on the splash across the deploy could have shared its code. The lapsed-lifetime exchange needs the marker for the same reason.
9. **The restore code, not the epoch, names the holder.** Before, the renewal also required the credential to be minted before the operator's action. That added nothing to the binding (the server copies `rc` only from a credential it signed for the same screen) and made a corrected code impossible for up to 24 hours once the screen had checked in (every 10 minutes) between the mistyped code and the correction. The restore is now bounded by the rotation window instead (`restoreIsWaiting`, shared by the endpoint and the renewal).
10. A comment in `apps/api/src/screens/status-poll-throttle.ts` no longer says that every credential which skips the per-fingerprint floor can be revoked by an operator.

No APK change. The APK hosts the web player, which performs every register, exchange and restore; the APK has no native register or pairing code (searched `apps/player` for `screens/register`, `pairingCode`, `requiresRePair`: the only register mention is a comment). Its native alert watch polls `GET /screens/:id/manifest` with the stored token, which stays readable for every class above; the web player writes the exchanged credential to the native store on every accepted register (`persistNative`).

## Evidence

All API commands from `apps/api`, web commands from `apps/web`. Heavy runs went through the machine lock.

| Run | Command | Result |
|---|---|---|
| Green, the four specs this branch adds or extends | `npx jest src/screens/device-credential-scope src/realtime/realtime-credential-lifetime src/screens/screens.status-heartbeat-forgery src/screens/screens.restore-trust --runInBand` | 4 suites, 98 passed (49, 11, 21, 17) |
| Red: the seven production files as on `origin/master`, the specs as on this branch | same command | 50 failed, 48 passed, 98 total. The 48 are the flows meant to be unchanged (renewal, expiry alone keeps a socket, a temporary credential keeps its answers, and so on) |
| Neighbours | `npx jest 'src/screens\|src/realtime\|src/security\|src/tenant-isolation\|src/devices\|src/emergency' --maxWorkers=2` | 181 suites, 3,713 passed, 0 failed (run before the device-unpair case was added to the scope spec; that spec alone afterwards: 49 passed) |
| Web units | `npx jest --ci src/app/player/__tests__/{pairingCodeFreshness,deviceCredential,pairingLoop,repairChipPolicy,deviceTokenSession} src/components/screens/v3/__tests__/ScreenOperationsV3 --runInBand` | 7 suites, 157 passed |
| Web red: the drawer as on `origin/master`, the tests as on this branch | `npx jest --ci src/components/screens/v3/__tests__/ScreenOperationsV3.test.tsx --runInBand` | 8 failed, 88 passed, 96 total (restored: 96 passed) |
| Web negative control: the splash's marker check removed from `pairingCodeFreshness.ts` | `npx jest --ci src/app/player/__tests__/pairingCodeFreshness --runInBand` | 1 failed, 9 passed, 10 total (restored: 10 passed) |
| E2E, prebuilt production server (`NEXT_PUBLIC_API_URL=http://api.invalid/api/v1`, `E2E_PREBUILT=1`, `E2E_PORT=3401`), Chromium (headless shell 1243) and WebKit 2272 | `npx playwright test` with the five required Emergency path specs (`emergency-path`, `emergency-drill-paint-proof`, `emergency-instant-board`, `player-native-dual-video`, `player-offline-lazy-renderer`) plus `player-credential-holder`, `credential-lifecycle` and `player-splash-network-status`, `--project=chromium --project=webkit` | 118 passed, 2 skipped, 0 failed (9.1 min). Per engine: emergency-path 27 and 27; emergency-drill-paint-proof 3 and 4; emergency-instant-board 6 and 6; player-native-dual-video 9 and 9; player-offline-lazy-renderer 3 and 2; player-credential-holder 2 and 2; credential-lifecycle 5 and 5; player-splash-network-status 4 and 4. The two skips are conditions already on `origin/master` (one test quarantined on Chromium in the paint-proof spec, one Chromium-only offline test); neither spec file is changed here |
| Web build | `NEXT_PUBLIC_API_URL=http://api.invalid/api/v1 npx next build` | exit 0 (includes the TypeScript check); the server the E2E row used |
| API build | `npx nest build` | exit 0 |
| Suites of every other module that imports a changed file | `npx jest 'src/(display\|field-builds\|notifications\|play-log\|player-logs\|player-ota\|prisma\|screen-diagnostics\|sports\|sso\|telemetry\|usb-export\|proxy\|analytics\|gpio)/' --maxWorkers=2` | 124 suites passed, 2 skipped by their own conditions; 2,739 passed, 12 skipped, 0 failed |
| a11y lint (the CI count gate) on the two changed components | `npx eslint` on `ScreenDetailDrawer.tsx` and `player/page.tsx`, `origin/master` versions through `--stdin` | jsx-a11y errors 1 → 1 and 5 → 5 (none added) |
| Gates | `check-tenant-isolation.cjs`, `check-env-declared.cjs`, `check-i18n-parity.cjs`, `check-inset-serialization.cjs`, `check-request-budget.cjs`, `check-rulebook.cjs`, `check-schema-has-migration.cjs` | 0 unscoped; 0 errors; 7,694 keys in en, es and zh; 0 landmines; timers 44 of 44 and 8 of 8, OK; PASS; "schema DDL changed and a migration ships with it" |

Negative controls: one behaviour removed at a time (a scripted one-line edit), the three API specs above run (81 tests), the file restored. Every removal turns at least one named test red; all 81 pass again afterwards.

| Behaviour removed | Failed | Test that catches it |
|---|---|---|
| The claim's compare on code and epoch | 1 | a code replaced between the operator's lookup and the claim is not paired |
| The marker in the holder test | 1 | an unmarked pre-pair credential does not keep the code |
| The marker in the lapsed-lifetime exchange | 1 | a lapsed credential of any other class, or from any other epoch, is not exchanged |
| The restore code names the holder (back to "epoch before the action") | 1 | a screen that checked in between a mistyped code and its correction is renewed |
| The restore window | 1 | the restore closes with the rotation window, whichever epoch the credential carries |
| The admission refusal of a pre-pair credential on a paired row | 5 | every transport; hardware-input route; device unpair; stream ticket and legacy leg |
| One holder per code in `register` | 13 | first pair, re-pair, every "becomes the holder of a NEW code" case, the claim race |
| The restore-code match | 5 | every Restore trust refusal |
| The stream ticket's presented epoch | 1 | a superseded credential cannot open a stream |
| The socket sweep's re-validation of an expired credential | 3 | epoch out of window, tenant changed, pre-pair after the pair |
| The event-stream tenant check | 2 | stream closed when its screen is unpaired or claimed by another tenant |
| The guard surface's write refusal | 4 | POST, PUT, PATCH, DELETE |
| The status code only to the current holder | 1 | a credential one epoch behind does not read the code that replaced its own |
| The compare on the unpaired write | 1 | a register that raced another write is told to retry and mints nothing |

Legitimate flows, each pinned beside its refusal in `device-credential-scope.spec.ts`: first pair; a splash that waited past its credential lifetime; a screen paired while holding an unmarked credential (screens mid-pair at deploy); re-pair after an unpair; renewal of a paired credential and the 401 recovery inside the rotation window; the hourly renewal of a temporary credential keeping its code; Restore trust, once; a corrected code. The web wiring is pinned by `player-credential-holder.spec.ts`: the splash follows a replaced code with one register and no loop, the exchange presents the credential issued with the code on the glass, and the restore code appears on the operator surface and never over content.

Carried forward: `src/assets/assets-accept-containers.controller.spec.ts` run alone on this branch gives 12 failed, 31 passed, 43 total, every failure a real-file transcode reporting `ffmpeg-failed`. No file under `apps/api/src/assets` differs from `origin/master` (`git diff --stat origin/master -- apps/api/src/assets` is empty), so the suite runs the same code on both. The cause in this machine's ffmpeg build is not established.

## Investigation 1: why the product behaved this way

The pairing code was designed as the operator's proof and the pre-pair credential as the splash's way to heartbeat. The link between them, which credential belongs to the code the operator typed, was never written down, and the exchange rule ("the epoch before the pair") assumed that only the screen registers between two pairs. Restore trust inherited the same assumption: "minted before this rotation" named a row, not a device. The event stream was a second implementation of the socket's admission and sweep and had drifted from it. The socket sweep treated expiry as inconclusive, which was right on its own, but the JWT library reports expiry before any other check, so an expired credential's other refusals were never seen.

## Investigation 2: why our system let it through

- The admission specs asked what a credential can do against a row in a fixed state. None moved the row under a credential (unpaired to paired, proven to repair-required), which is where all three decisions above went wrong. `device-credential-scope.spec.ts` drives one stateful row through the real handlers in sequence: `register`, `pair`, `restore-trust`, the shared admission, the hardware-input route, the device unpair, the stream ticket, the legacy stream leg and the guard-surface interceptor.
- The register specs used one caller per screen; none had a second caller name the same fingerprint, and none ran a register inside the claim.
- The two sweeps had no shared specification; `realtime-credential-lifetime.spec.ts` now holds them to the same answers.
- The first write-up stated a scope without its condition and was corrected by review, not by a test. The interrupted round then implemented rules whose restore half could not recover from a typing mistake, which no test covered because every restore test typed the right code first.

## Risk

- **Pairing availability.** A register that names an unpaired screen's fingerprint without the holder's credential replaces the code. The splash shows the new code within one status poll plus at most 15 s; an operator who typed the old code gets "Invalid pairing code". While such registers keep arriving (one per fingerprint per 5 s, 120 a minute per address), pairing that screen is delayed. They cannot obtain its paired credential. Failure direction: pairing delayed, never a credential for the wrong holder. An unpaired screen carries no alert.
- **At deploy.** Every splash holding an unmarked credential shows a new code once, within about 15 s of the API deploy. An operator typing a code at that moment may be told it is invalid once.
- **Between the pair and the exchange** (normally one 3 s pairing poll): the socket is closed or refused; `emergency-rev`, `emergency-assets` and the other `verifyDeviceForScreen` routes answer 401, and the player's single recovery is the exchange itself; the manifest, `emergency/status` and `emergency/messages` reads stay open, so an alert raised in that gap is still delivered by the polling backstop. The web player polls `emergency-rev` only in the playing phase, which it reaches after a successful exchange. The APK's native heartbeat sends the stored token and can get one 401 in that gap (logged, counted as one failed tick, no other action); its native alert watch keeps reading the manifest.
- **Restore trust now needs the code from the glass.** A screen running a page bundle older than this branch shows no code until its page reloads, and until then the only way back is a re-pair. Closing a device-key rotation window with screens still on the old key costs one look at each of them (`docs/SECRET-ROTATION.md` updated). The second side of a double-sided display earns its first proven credential through Restore trust, so the operator reads that side's code.
- **Socket sweep.** An open socket whose expired credential also fails the epoch, tenant or class check is now closed. The screen reconnects with its current credential.
- **Schema.** One nullable column, no default, no backfill, `lock_timeout` 5 s. The previous build ignores it.

## Rollback

Revert the branch's commits and redeploy API and web together. The column stays (additive; the previous build ignores it). Credentials minted with `prepair` or `rc` are accepted by the previous build, which ignores both claims. Rolling back only the API leaves the new dashboard sending a restore code the previous API ignores, so the previous Restore trust behaviour returns. Rolling back only the web leaves the previous dashboard with no code field, and the new API answers its Restore trust with 400. So revert web and API together. No environment variable is added.

## Unverified

- Nothing ran against a deployed API, Postgres, Redis or a physical screen. The specs drive the real handlers over a row double. The claim's compare relies on Prisma 5 accepting non-unique fields in an update's `where` and on the claim's serializable transaction; the double models the outcome, Postgres was not run.
- The APK's single native-heartbeat 401 after a pair, and the push-channel reconnect gap after the pair, are read from the code, not measured.
- Restore trust with a code on a double-sided display's second side, and on an APK build, was not exercised.
- How many fleet screens sit on temporary credentials, or on a page bundle that does not show a restore code, was not measured.
- The cause of the 12 transcode failures above.
- The screens list strips the stored restore hash from its rows; whether any other admin response returns the full screen row (and so the hash, while a restore is waiting) was not enumerated.
- This round's implementation has not been reviewed.

## Drill steps (bench screens and the test tenant only; never a live alert)

Before: `/api/v1/health` reports `commit` equal to the merge SHA, and `/api/v1/health/emergency-path` reports the signer chain healthy.

1. **First pair.** Put a bench web-player screen on the pairing splash and note its code. Clear that screen's stored player data (Back → Reset) so it registers again: the glass shows a new code within about 20 s. In the dashboard, type the old code: "Invalid pairing code". Type the new code: the screen leaves the splash and plays its assigned content within about 10 s; the dashboard shows the screen trusted (no re-pair badge). Note how long the push channel takes to show connected after the pair.
2. **Drill right after the pair.** Trigger a lockdown DRILL on the test tenant targeting that screen. The board paints, the dashboard shows the paint proof (`PLAYER_EMERGENCY_PAINTED`), and the AuditLog has the drill's trigger row. All-clear the drill: content returns and the AuditLog has the all-clear row.
3. **Restore trust.** On a paired bench screen, clear its stored player data and reload: within one check-in (up to 10 minutes) the dashboard shows "re-pair required" and content keeps playing. Press Back on the remote: the operator surface shows "Restore code: XXXXXX". In the drawer, type a wrong code and press Restore trust; wait for one check-in: the badge stays. Type the code from the glass and press Restore trust again: within one check-in the badge clears. Repeat step 2's drill on this screen.
4. **APK, one hardware class.** Repeat step 1 on one APK bench screen, off-hours. In its log, the native heartbeat shows at most one 401 right after the pair and the native alert watch keeps reading the manifest. Repeat step 2's drill.
5. **Double-sided bench unit, if one is available.** Add a side; read that side's restore code; Restore trust; the side shows trusted; a drill paints on both sides.

## Owner decisions

1. Merge approval: CHANGE class and consequential (device credentials, the claim endpoint, a schema column). Needs a different-vendor review and the drill above.
2. Accept the pairing-availability trade in Risk: a register without the holder's credential replaces the code, which can delay pairing but never mis-assign it.
3. Accept that Restore trust needs someone to read the code off the glass, including after a device-key rotation window closes, and that a screen on an older page bundle needs a reload or a re-pair.
4. The open items recorded in `docs/handoffs/2026-11-27-realtime-unpaired-scope.md` (a per-address ceiling for credentials issued without proof, the temporary-credential bucket, a ceiling on tenantless sockets, the presence write) are not changed here.
5. Whether the consequence statements in this file and the 2026-11-27 file (what a credential accepted as the paired screen reached before this branch) stay in this public repository or move to the private standard repository. They are written as closed behaviour with no steps; decide before the push.

## Review

Round 2 had two independent reviewers (security, life safety). Their must-fix items and this branch's disposition:

| Item | Disposition |
|---|---|
| A temporary credential obtainable from a paired screen's fingerprint was renewed by Restore trust | Rule 3; tests in section 3 of the scope spec |
| The event-stream path: ticket epoch, legacy leg, sweep | Rule 2; tests in section 2 and the lifetime spec |
| The consequence list omitted the hardware-input route, the device unpair and the epoch move | All three are reached only through a credential accepted as the paired screen, which a pre-pair credential no longer is; the hardware-input and unpair refusals are tested directly; the epoch move needs a paired credential, which only the code's holder can obtain |
| Parts (b) and (c) of the earlier design did not close the exchange | Replaced: the exchange itself now names one credential (Rule 1) |
| Should-fix: stream-ticket epoch | Done (Rule 2) |
| Should-fix: the status-poll throttle comment | Done (item 10) |
| Should-fix: the throttling map's guard-surface routes | Added to the 2026-11-27 file |
| Should-fix: the native alert watch's token | Cited above (No APK change) |
| Should-fix: the "accepted equivalence" comments in the restore branch and the endpoint | Rewritten in both places |
| Should-fix: re-run the 12 transcode failures | Done; same code as `origin/master`, cause not established |

This round's implementation has not been reviewed.
