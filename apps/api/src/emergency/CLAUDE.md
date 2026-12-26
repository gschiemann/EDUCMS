**Scope:** this file governs `apps/api/src/emergency/` and carries the emergency-path rules wherever the old single-file `CLAUDE.md` kept them; `/CLAUDE.md` and `/AGENTS.md` are the core it refines — where they disagree, the core wins. The text below moved here verbatim on 2026-11-01 (move map: `docs/governance/decisions/2026-11-01-rulebook-restructure-map.md`).

# Emergency rulebook (life safety)

## Emergency System (Load-Bearing)

This system triggers immediate lockdown/weather/evacuation alerts across screens. Design is defensive against both technical failure and social engineering.

### Controller Endpoints
- **POST `/api/v1/emergency/trigger`** — Dispatch emergency alert
  - Body: `{ scopeType: 'tenant'|'group'|'device', scopeId, overridePayload: { type, severity, mediaUrl, textBlob, expiresAt, playlistId, ... } }`
  - Returns: `{ success: true, overrideId, message }`
  - Roles: SUPER_ADMIN, DISTRICT_ADMIN, SCHOOL_ADMIN (`@RequireRoles`); `@AllowPanicBypass()` additionally admits any non-`RESTRICTED_VIEWER` user whose `canTriggerPanic` flag is true, without the role check (Key Safeguards 1)
  - Effects:
    - Updates Tenant.emergencyStatus and Tenant.emergencyPlaylistId
    - Creates immutable AuditLog entry
    - Signs message with WebsocketSignerService and publishes to Redis channel `${scopeType}:${scopeId}`
    - Falls back to HTTP polling if Redis unavailable

- **POST `/api/v1/emergency/:overrideId/all-clear`** — Cancel alert
  - Body: `{ scopeType, scopeId }`
  - Returns: `{ success: true, message }`
  - Effects: Clears emergencyStatus, logs action, publishes ALL_CLEAR message
  - Tenant scope is a compare-and-set on the alert's identity (EMG-01, 2026-11-21; `tenant-alert-identity.ts`): every tenant-level trigger writes its overrideId to `Tenant.emergencyAlertId` with the status, and an all-clear naming a different, identified, active alert is refused before anything is dispatched — 409 `ALERT_CHANGED` with `currentAlert`, plus an immutable `CLEAR_EMERGENCY_REFUSED` row. The 409's facts reach the browser only through the method-scoped `TenantAlertChangedConflictFilter` (`tenant-alert-changed.filter.ts`; the global filter keeps `{ error, code, message }`), pinned over HTTP by `tenant-alert-changed.http.spec.ts`. A district all-clear naming the district's alert leaves a school that holds its own, different alert alone (no push, no row write, no CLEAR row; the descendants' write carries the same compare-and-set), and `GET active` lists that school's alert beside the district's, each alert once (a child holding its listed parent's id is that parent's entry, whether or not the caller's own tenant is in alert). The response's `keptTenantIds` names those schools one per kept alert, and `keptListedForCaller` says whether the caller's own `GET active` lists them; the dashboard words its note from both. The write is a compare-and-set for an "End Drill" too: the drill batch carries a guarded `tenant.update` with `data: {}` that writes nothing and fails only on a newer identified alert, so an End Drill that loses the read-to-commit race is the same 409, with nothing committed. No id, a `clear_<uuid>`, `global_clear`, a stored NULL (an alert raised before the column), or the owner's kill switch `EMERGENCY_ALERT_IDENTITY_DISABLED` clears exactly as before. Pinned by `emergency.alert-identity.spec.ts`.

- **POST `/api/v1/emergency/sos`** — refuses every caller (2026-12-05)
  - Answers 410 Gone (`code: 'SOS_DISABLED'`) before reading the body, and writes, signs and publishes nothing. Nothing in the product sends it. The guards are unchanged (401 without a session, 403 outside its role list).
  - Rendering is kept: an SOS message already stored or pushed is still served by `GET messages` / `GET status`, drawn by the player and ended by `POST messages/:messageId/all-clear`; the `SOS` message type stays.
  - Bringing a staff SOS back is its own emergency-path change: the same authority as `/trigger` (admin roles or `canTriggerPanic` through `@AllowPanicBypass`), the same audit row, and a surface that calls it. Pinned by `emergency.controller.spec.ts` and `emergency.success-path.spec.ts`. Record: `docs/handoffs/2026-12-05-sos-route-scope.md`.

### Key Safeguards
1. **@AllowPanicBypass Decorator** (`apps/api/src/auth/panic-bypass.decorator.ts`, read by `RbacGuard` in `apps/api/src/auth/rbac.guard.ts`) — it WIDENS access; it does not restrict it. On a route that carries it, a user whose `canTriggerPanic` flag is true is admitted without meeting the route's `@RequireRoles` — that is how a receptionist, security guard or nurse with a wall panic button can fire an alert without admin rights. An admin sets the flag per user; it rides in the JWT claim (`req.user.canTriggerPanic`), and removing it takes effect by rejecting that user's older tokens (`users.controller.ts` records a per-user invalid-before epoch, `jwt-auth.guard.ts` enforces it). `RESTRICTED_VIEWER` is never admitted this way, even with the flag set. The guard returns `true` at that point — before its role check and before its district/school scope check — so tenant scoping on these routes is the controller's job (`emergency.targeting.spec.ts` pins that a delegated staffer is confined to their own tenant). It is meant only for emergency routes and is applied today to ten handlers: in `emergency.controller.ts` `POST trigger`, `POST :overrideId/all-clear`, `POST broadcast`, `POST media-alert`, `POST messages/:messageId/all-clear`, `GET targets` and `GET active`; in `screen-emergency.controller.ts` `POST :screenId/trigger`, `POST :screenId/all-clear` and `POST bulk-trigger`.
2. **Immutable Audit Log** — Every trigger/clear is logged with userId, severity, overrideId, timestamp. No deletion or modification allowed.
3. **Signed WebSocket Messages** — every Redis fan-out is HMAC-verified at the broadcast gate (`apps/api/src/realtime/redis.service.ts` `verifyWsHmac`) before reaching the WS gateway or SSE fallback, so a forged channel message can't enter the broadcast bus. The player checks for the presence of a `signature` field as a smoke test; full per-tenant asymmetric verification on the player itself is a documented follow-up — the primary safeguard is the server-side gate, not the client check.
4. **HTTP Polling Fallback** — If Redis fails, screens fall back to polling their device-authenticated manifest at `/api/v1/screens/:id/manifest` (which carries the live `emergency` field — same `Tenant.emergencyStatus` source of truth).
5. **Hold-to-Trigger UX** — Mobile panic page requires 3-second hold on button to prevent accidental taps. Space or Enter held is the same hold. A click with no press of its own on that button (what a screen reader, switch or voice control sends) arms a confirmation instead (2026-12-02; `apps/web/src/components/emergency/HoldAlternative.tsx`): it names the type, the screens and LIVE or DRILL as they were when it was armed, its Confirm does nothing until the same 3 seconds have passed (the button's state and the guard inside `take()`), it withdraws itself unanswered after 30 s, and it calls the page's own send — the same credential check, request and audit row as a completed hold. The all-clear sheet has the same second way in. A finger, a mouse and the keyboard still hold; their own click never arms. `/panic` allows pinch-zoom; every hold button keeps `touch-action: none`. Pinned by `apps/web/src/app/panic/__tests__/panic-page.test.tsx` (section 9), `apps/web/src/components/emergency/__tests__/HoldAlternative.test.tsx` and `apps/web/tests/e2e/emergency-trigger-keyboard.spec.ts`.
6. **The panic page never asks for a password it does not need** (2026-11-14; `apps/web/src/lib/panic-auth.ts`, wired by `apps/web/src/app/panic/usePanicAuth.ts`). `/panic` shows the trigger grid from the first frame and finds its credential in the background: the tab's session (checked against `/users/me`), else the remembered session (the HttpOnly cookie, through the shared single-flight refresh — tried even when no remember marker is visible), and only when the browser has no remembered session at all, a sign-in screen that says it is for the emergency button. Offline is never "signed out". A press made while the check runs waits for it (bounded: 6 s after the hold) and then sends; a press with no credential ends on the "NOT broadcast — notify security manually" screen, never on a send. A 401 gets one restore and at most one resend (a 401 is refused before the server acts). The authority gate is unchanged: an account without authority is never sent for. An account that has not finished its first-login setup is refused by the API until it has, so `/panic` puts the dashboard's own set-up step (`apps/web/src/components/auth/CredentialSetupGate.tsx`) in place of the buttons: only on the server's word, never while a button is pressed, and back to the buttons when it is done (2026-12-25). A refused alert or all-clear names the reason the API gave (`apps/web/src/lib/emergency-refusal.ts`), never a guess. Every way to sign in from `/panic` ends on the sign-in form, whatever session the tab holds; only a session restored after that form opened goes back by itself. Pinned by `apps/web/src/app/panic/__tests__/panic-page.test.tsx` (sections 11 and 12) and `apps/web/tests/e2e/emergency-path.spec.ts` (cases 14 to 22).
7. **Panic phones raise, never release** (2026-11-14; `apps/api/src/emergency/panic-device/`, web half `apps/web/src/app/api/panic/[action]/route.ts`). A person with emergency authority may keep a phone ready after a full sign-in made in the last 15 minutes (second factor if the policy requires one; never platform staff). The phone holds a long-lived credential in an HttpOnly, Secure, SameSite=Strict cookie on `/api/panic`; the server stores only its sha256. It can send an emergency (through `triggerEmergency` itself, confined to the phone's organisation) and read the panic page — nothing else: no all-clear route exists, it is not a JWT, and `panic-device.scope.spec.ts` pins both. Every use is checked against the live user row; disabled, removed, authority lost, moved or archived = refused and revoked for good. Admins list and turn phones off on the People page; an admin 2FA reset turns them all off. Every enrol, use, refusal and revoke writes an immutable `PANIC_DEVICE_*` row, and the `TRIGGER_EMERGENCY` row names the phone. Requires `SESSION_BFF_SECRET` on both services (fails closed); kill switch `PANIC_DEVICE_DISABLED` refuses without revoking. Never add a release route to that controller or the BFF.
8. **The typed confirmation compares the word, not the keystrokes** (2026-11-27; `apps/web/src/lib/emergency-confirm.ts`). The dashboard has two typed confirmations: the trigger modal's confirm word (`apps/web/src/components/emergency/EmergencyTriggerModal.tsx`, live and drill) and the all-clear's CLEAR (`apps/web/src/components/layout/EmergencyOverlay.tsx`). `/panic` and the target picker have none (hold-to-trigger). Both fields spread `CONFIRM_INPUT_PROPS` (autocorrect off, capitals, autofill off, `spellCheck={false}` — which is also what keeps the dashboard's focus-time spell-check default off them) and the button, Enter and the handler's own guard go through `typedConfirms`: the value as typed is upper-cased and whitespace at its START and END is ignored, because a phone keyboard appends a space when a suggestion is accepted and the button then stayed disabled with the right word on screen. Nothing else is forgiven: no partial word, no other word, no space inside the word, no look-alike letter. The field never rewrites its own value (the capitals on screen are CSS), so a keyboard still composing the word is left alone. Enter submits only through `isConfirmEnter`: the Enter that commits an IME composition (`isComposing`, or keyCode 229 on Safari) never sends or ends an alert. Switching LIVE and DRILL empties the typed word (2026-12-02), so a word typed for a drill never leaves the LIVE button armed. A new typed confirmation on this path uses all three exports. Pinned by `apps/web/src/components/emergency/__tests__/emergency-confirm-input.test.tsx` and `apps/web/tests/e2e/emergency-confirm-input.spec.ts` (desktop and iPhone profile, Chromium and WebKit).

### The device poll's 304 from memory (`device-messages-rev.ts`, 2026-11-16)

`GET /api/v1/emergency/messages` is the HTTP backstop for pushed SOS / broadcast / media alerts, and every paired screen polls it every 10 s. With `EMERGENCY_MESSAGES_FAST_304` on for a screen (unset = off, the shipped default; a list of screen ids = those screens only, the bench ring; the exact word `all` = the fleet), the route answers 304 before any query when the screen presents the exact ETag this process last sent it and nothing that could change its answer has moved. Every other case is the live read it always was. The contract is the header of `apps/api/src/emergency/device-messages-rev.ts`; turning the switch on, for a bench list or for the fleet, is the owner's decision after an on-glass drill - never an agent's.

**Invariants - never weaken:**
1. **Every unknown is a database read, never a 304.** No record, another ETag, a moved revision, a change still settling, a reached expiry, a record 60 s old, an identity the interceptor did not verify, a slow Redis.
2. **The revision is taken before the read, and a read that began within 10 s of anything tenant-level moving is never trusted.** A trigger signals before its transaction commits; these two rules are what make a read in that gap harmless.
3. **A writer of `EmergencyMessage` commits, then bumps the tenant emergency epoch for every tenant it wrote a row under; a writer of `Tenant.emergencyStatus` / `emergencyPlaylistId` calls `invalidateTenantState` after its commit.** `apps/api/src/emergency/device-messages-rev.writers.spec.ts` fails on a message writer that does not bump, and on any writer of either kind outside `emergency.controller.ts`. What no guard can see (a console edit, a one-off script) is bounded by the 60 s record age.
4. **It is not a cache of alerts.** Nothing derived from a message is kept except its expiry instant; every 200 is live.
5. **One API process.** The record of what a screen holds lives in the process that sent it. A second replica is safe (a screen that lands on the other one is a database read) but pays for most polls again, and with Redis down it learns of another replica's change only when a record ages out. Decide that design before adding a replica; see `docs/handoffs/2026-11-16-device-messages-fast-304.md`.

### An alert outranks a broadcast banner; its all-clear gives the banner back (2026-11-23)

The owner's demo: a broadcast banner, then a drill; the banner stayed over the drill, and after the all-clear the native website stayed dark until the broadcast was cleared. The rules now:

1. **A tenant alert takes the whole glass.** While a manifest alert (live or drill), a signed OVERRIDE being confirmed or the staged emergency board is up, an INFO / WARN broadcast is HELD but not drawn: no banner, no full-screen broadcast form, no inset (`apps/web/src/app/player/emergencySurface.ts` `tenantAlertOnGlass`, `EmergencyOverlay` `suppressBanner`). Nothing mutates the pushed set, the 12 s reconcile or the overlay poll, so the banner is back by itself at the all-clear. A full-screen SOS / MEDIA_ALERT / CRITICAL text keeps today's draw; which of those outranks a lockdown is the owner's call.
2. **The paint receipt certifies what is drawn**: the alert, never a held banner.
3. **The takeover → banner transition comes only from a LIVE manifest.** The page sends `displayEmergencyHold(true, true, true)` from the manifest handler's live 200, live 304 and unconfirmed-OVERRIDE timeout only — never from a cached manifest, a push, a clear, a reconcile or the paint reassert (`emergencyHold.ts`). It is a partial release, so player rule 11 applies to it as to a release.
4. **The APK honours it only behind its own guards** (`apps/player/app/src/main/java/com/educms/player/media/BroadcastBanner.kt` `hold`): the secure channel, banner posture, a face that held before, no native-watch raise and no posture refusal anywhere in the hold episode. Geometry alone still never downgrades a takeover. In doubt the screen stays a full takeover, and the app says so (`sharedVideoState.broadcastBannerPosture: takeover-kept`). It reaches a screen only in a player release.
5. **Kill switch** `EMERGENCY_BANNER_RESTORE_DISABLED` → `playback.bannerRestore: 'off'`: the third argument is omitted and the app keeps the takeover until the broadcast ends, as before. Rule 1 is not switched off by it. Record: `docs/handoffs/2026-11-23-emergency-over-broadcast.md`.
6. **A granted banner posture is not a takeover for the content under it** (2026-11-27). The manifest apply withholds the native-video descriptor from a playlist it commits under a hold, except when that hold is only a banner the app accepted: content plays under a banner, and a playlist committed there without its descriptor mounted the web video and went native on the next manifest (`apps/web/src/app/player/nativeMediaCommit.ts` `commitUnderTakeover`). A manifest alert, a full-screen message, a pending OVERRIDE and a refused banner posture withhold it as before; the hold itself is not touched. The protective pending "EMERGENCY" words follow the same banner rule whether the banner was pushed or is known only to the overlay's poll (`emergencySurface.ts` `pendingTextHiddenBy`, `polledBannerShown`). Record: `docs/handoffs/2026-11-27-emergency-d5-native-video.md`.

### A screen that changes organisation starts clean (2026-12-02)

A `Screen` row outlives its owner: an unpaired device keeps its row and the next organisation to enter its pairing code claims that row. The rules now (`apps/api/src/screens/screen-ownership-reset.ts`):

1. **The claim resets the row in its own transaction.** When `POST /screens/pair` claims a row for an organisation other than the one it last belonged to (an unpair cleared the owner, so the previous owner is unknown and counts as other), the same transaction nulls all 48 per-screen emergency and drill playlist / single-file columns, removes a per-screen `ScreenEmergencyOverride` row raised by another organisation (a row raised by the claiming organisation or one above it is its own live alert and stays: a claim is never an all-clear; if the organisation tree cannot be read no alert row is removed) and the screen's device inventory report (filed under the previous organisation; the player sends a fresh one on pairing), clears the placement fields and the pointer to the previous organisation's game, and replaces a typed name. A `SCREEN_OWNER_STATE_RESET` row (counts only, never the old values) is written beside `SCREEN_PAIRED`. A re-pair inside the owning organisation keeps everything. If another organisation's alert row or the inventory report cannot be removed the claim fails.
2. **The manifest serves a screen its own organisation's alert.** A per-screen alert row raised by an organisation the screen is not in (or under) is ignored and the screen resolves from its own organisation, which still shows that organisation's alert. A per-screen board owned by another organisation is answered with the organisation's own alert board, then the single file / system board: whose board changes, never whether there is one. "Own" includes every organisation above the screen's (a district's alert and board reach its schools).
3. **Failure direction: the alert stays.** When the ownership check cannot run (the organisation tree cannot be read, an owner is unknown) the row and the board are kept. The check reads nothing extra when the content is the screen's own.
4. **A new per-screen alert column joins the reset.** `screens.events-owner-scope.spec.ts` compares the reset list with `schema.prisma` and fails on a column left out.

Pinned by `screens.repair-owner-reset.spec.ts`, `screens.manifest-alert-owner.spec.ts` and `screens.events-owner-scope.spec.ts` (screen history is read by the caller's organisations, not by screen id alone); `sports-screen-claim.spec.ts` (the game console names only the organisation's own games). Record: `docs/handoffs/2026-12-02-repair-moved-screen.md`.

### WARNING: Emergency System Changes
Any modification to emergency endpoints, payload validation, auth bypass logic, or audit logging requires explicit code review and sign-off. Never weaken the @AllowPanicBypass decorator or skip AuditLog creation. Test trigger/clear flows end-to-end before merging.

### Synthetic drill (`drill/`)

**What it is.** `drill/synthetic-drill.runner.ts` is an in-process, leader-leased (`LEASE.EMERGENCY_DRILL`) timer — no trigger route, webhook, token or new privilege — that drills listed bench screens of **internal** organisations through this controller's own `triggerEmergency` / `clearEmergency` / `broadcastText` / `clearMessage`, resolved via `ModuleRef`. **It has no schedule: a pass runs only under the owner's permission (below).** Per listed display of an approved pass, in series: a device-scoped OVERRIDE drill (`isDrill: true`, `expiresAt` ≤ +180 s), then a pushed TEXT_BROADCAST drill, then a district-copy drill where a bench district exists. It grades three links from the evidence the render-proof handler already records (paint by +5 s, a painted proof dated ≥ +60 s with no drop, release after the all-clear) and writes append-only `EMERGENCY_DRILL_STARTED` / `EMERGENCY_DRILL_RESULT` / `EMERGENCY_DRILL_SWEPT` rows, attributed to a login-disabled `drill-runner` service user per bench location (`EMERGENCY_DRILL_RUNNER_CREATED`). It changes nothing in the trigger, the manifest, the player, the APK or the HMAC gate. Design and build record: `docs/governance/decisions/2026-10-31-synthetic-emergency-drill-design.md`.

**The variables** (rows in `apps/api/src/config/env-schema.ts`, rendered in `docs/ENVIRONMENT.md`; every one only subtracts):
- `EMERGENCY_DRILL_CRON_DISABLED` — `1` / `true` / `yes` = off; beats everything. Fails closed: nothing dispatched.
- `EMERGENCY_DRILL_SCREENS` — bench screen UUIDs, at most 12, no wildcard. Unset = nothing runs. A bad token is ignored and logged; it never widens the list.
- `EMERGENCY_DRILL_MODE` — `shadow` (default: verdicts recorded, no email) · `alert` (owner emails: one per pass listing every FAIL / INCONCLUSIVE, plus a daily dead-man for a display with no PASS in 36 h) · `on` (also: a FAIL holds canary auto-promotion for that hardware class) · `off`. Unknown = `shadow` + an error log.
- `EMERGENCY_DRILL_SCHEDULE` — **retired as a schedule (2026-11-10): no value starts a drill.** Still parsed; invalid = no drills + an error log. Leave it unset. A screen with no known zone is never drilled.

**The owner's permission (2026-11-10, the owner's rule: "I give permission before a test runs, always", and never in the middle of the day on a timer).** A pass runs only when a SUPER_ADMIN approves that pass in the Owner console → Emergency test (`/super/emergency-drill`; API `drill/synthetic-drill-approval.controller.ts`: `GET /api/v1/super/emergency-drill`, `POST …/approve` `{ runAt? }`, `POST …/revoke`). One approval = one pass, starting now or at a chosen time ≤ 24 h ahead, on the listed internal screens the owner was shown, inside a fixed 2 h window. The approval and the revoke are append-only `EMERGENCY_DRILL_APPROVED` / `EMERGENCY_DRILL_APPROVAL_REVOKED` rows naming the approver. The runner reads them fresh as **guard 0** — in the plan, at the top of `runOnce` / `runDistrictCopy`, and again right before dispatch — and checks the approver is still an active SUPER_ADMIN. Absent, expired, revoked, malformed, wrong author, or unreadable = not approved, nothing dispatched. The permission controller cannot send anything to a screen; `synthetic-drill.policy.spec.ts` pins it to those three routes and to never reaching the trigger path. No environment variable turns guard 0 off.

All of it is off under `NODE_ENV=test`; keep `EMERGENCY_DRILL_SCREENS` unset in every test and local run.

**Arming it on bench screens** (the owner's decision; never an agent's): confirm every listed screen's organisation root has `isInternal = true` and that no paying customer sits under that root; set `EMERGENCY_DRILL_SCREENS` to those ids with `EMERGENCY_DRILL_MODE=shadow`; restart. Arming only makes a pass *approvable* — nothing reaches glass until the owner approves one. The first run is camera-witnessed on the glass. Disarm: `EMERGENCY_DRILL_CRON_DISABLED=1` or unset `EMERGENCY_DRILL_SCREENS`, restart.

**Reading a result.** Activity → All events (`?view=all`, SUPER_ADMIN), action `EMERGENCY_DRILL_RESULT`: `verdict` (PASS · FAIL · INCONCLUSIVE · SKIPPED · ABORTED), `reason`, `failedLink` (delivery · render · persistence · release), per-pane times and last hash. The trigger path's own `TRIGGER_EMERGENCY_DRILL`, `PLAYER_EMERGENCY_*` and `CLEAR_EMERGENCY_DRILL` rows sit beside it. The drill's own rows are not on the customer activity allowlist (`packages/api-types/src/customer-activity.ts`).

**Invariants — never weaken:**
1. **In doubt, never trigger.** Every guard (the owner's permission in force for that screen — guard 0; listed inside `runOnce`, organisation root internal read fresh, paired / checked in / not in intended downtime, nothing else on the glass with a fresh content proof, Redis up and no critical platform component) passes or the run is `SKIPPED` with nothing dispatched. No Redis = no drill.
2. **Always clear.** The all-clear (`isDrill: true`, which can only end drill state) runs in `finally` on every exit that may have put anything on glass; the payload's own `expiresAt` and the orphan sweep (one all-clear for a STARTED run without a RESULT) back it up. A run that cannot verify is `INCONCLUSIVE`, still cleared, and alerts the owner.
3. **A live alert aborts the drill.** A 409 from the live-alert refusal, or a live alert ending the drill mid-run, gives `ABORTED` and no email; a drill never hides or delays a live alert. Customer record copies are skipped only for ids this process minted with `isDrill`; nothing in `drill/` emails a customer — owner alerts go through `PlatformAlertMailer` only.

## Emergency rules that lived elsewhere in the old rulebook

### Player Reliability rule 11 — emergency logic runs first; protective caches never clear on absence

11. **Emergency logic runs FIRST in `applyManifest`, and protective caches never clear on
    absence** (deep audit F11/F5/F4): the alert decision precedes every fallible preamble; an
    EMPTY emergency-assets payload is "no data", never "wipe the never-evict tier"; the
    emergency tier never revalidates null-hash assets (an unverifiable refetch must not be able
    to replace alert media); a cached manifest may RAISE an alert but never RELEASE one — and
    since F8 that includes the overlay, not just the native hold.

### Player Reliability rule 17 (f) — the emergency tier, large files only

(f) **the emergency tier, large files
only** (Greg signed off 2026-09-26): every emergency file below 8 MiB stays
byte-for-byte on `precacheEmergency`'s inline path; a file ≥ 8 MiB is
acked `pending` and the page drives it through the same chunk protocol
with `tier: 'emergency'` — its OWN staging namespace (`/__edu_stage_em__/`,
so `precachePlaylist`'s prune can never touch it and vice versa) and
`assembleStaged` writes into the tier named on the message (unknown tier =
refused, absent = playlist). The page re-sends the set afterwards and ONLY
that confirm pass — everything cached — writes the set-hash and returns
`ok`, so `lastEmergencySetHashRef` still commits on full success and
nothing less; an empty list is still "no data", a null-hash emergency file
already in the tier is still never revalidated, and a cached manifest still
raises but never releases (`emergencyInterlock.ts`, the F8 decision as a
pure tested function). `sw-emergency-large-assets.test.ts` holds one case
per guarantee against the real worker. The vm-loaded worker test
(`sw-large-asset-cache.test.ts`, node environment) is the regression gate:
keep it green, and never put a large fetch back inside a single message
event. Same wave: deletion of an asset or playlist now runs the shared
`emergency-content-use.ts` check (tenant panic defaults, per-screen
emergency playlists, live overrides and messages — not just `isProtected`)
inside the transaction, fail-closed; the media-publication sweep is
leader-leased and never re-activates a row stamped with an error.

### Never re-mux emergency content

See the `VIDEO_FASTSTART_REMUX_DISABLED` row of `docs/ENVIRONMENT.md`: its "Never re-muxed" list names emergency content first.

### Deleting content

See the "Deletion follow-up" paragraph under rule 16 in `apps/web/src/app/player/CLAUDE.md`.

### Never weaken emergency safeguards (item 3 of the old "For AI Assistants" list)

3. **Never weaken emergency safeguards** without the owner's written approval (`AGENTS.md`: changing the emergency path is a consequential change). Emergency system changes also require a review by a different vendor.
