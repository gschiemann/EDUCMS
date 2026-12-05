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

### District and school alerts stack (2026-12-02, `tenant-alert-stack.ts`)

A tenant holds every tenant-wide alert aimed at it, as per-screen overrides already stack. The `Tenant` row's alert columns are the alert its screens show; `emergencyDisplaced` holds the ones covered under it, and `emergencyOriginTenantId` says whose alert it is. So a district alert over a school's own live alert keeps the school's alert underneath, and the district all-clear brings it back on the school's screens (the push and the manifest agree); a school's all-clear of its own alert does not end the district's.

1. **One precedence, `compareTenantAlerts`:** live before drill, then severity (CRITICAL > HIGH > MODERATE > LOW), then type (LOCKDOWN > EVACUATE > WEATHER > SECURE > HOLD > MEDICAL > none), then the newer, then the id. The type order is the owner's decision. Every place that ranks two tenant alerts calls it — the trigger, the all-clear, the manifest's ancestor walk (`screens/tenant-emergency-state.ts`, which ranks on live/drill, severity and type only) and `GET active`.
2. **A new alert from the same origin replaces that origin's alert** (an escalation); other origins' alerts stack. A live alert ends every drill the tenant holds. An alert with no id (from before alert identity) is never covered and is matched by any all-clear.
3. **Every write is a compare-and-set on the row as read** (`emergencyStackRev`, plus the alert on its screens). A trigger retries on a fresh read and writes unconditionally on its last attempt (in doubt, the alert goes up); an all-clear that keeps losing ends nothing and returns the error.
4. **The push follows the row.** A trigger pushes its OVERRIDE only to tenants where it is now on the glass; a covered tenant's screens re-read their manifest. An all-clear sends ALL_CLEAR only where nothing is left, and a signed OVERRIDE of the restored alert where one comes back; the player treats an OVERRIDE it already shows as a manifest re-read, and the manifest decides. Both sides decide what a tenant's screens show by one rule, `glassAlertSource`: an ancestor's alert that outranks the tenant's own (or any ancestor alert over a calm tenant) is what the manifest shows, so such a tenant gets neither a lower alert's push nor an all-clear, and its revision describes the ancestor's alert. **A trigger's dispatch waits for nothing but the descendant walk**, which returns every row it decides from, the root's included (`collectSubtreeTenantRows`). A live alert at the top severity and type (`tenantAlertCanBeOutranked` false) reads no ancestor: it goes to every tenant, bar one that holds an equal alert raised later, which keeps its own. Any other alert uses the ancestors' rows only if they are already known (the manifest cache, or the read's answer); otherwise it goes out at once and, after the commit, a tenant whose manifest shows a higher alert gets that alert's signed OVERRIDE and revision. Unknown never withholds a push: that includes the fresh read after the commit, whose failure discards the cached rows instead of trusting them. An all-clear waits for the ancestors before its dispatch, bounded (`ancestorReadBudgetMs`); past it the all-clear goes out as if there were none, and the manifest decides.
5. **Every trigger and all-clear keeps its immutable rows**: the trigger row names what it covered or was covered by; the all-clear writes a `CLEAR_EMERGENCY` row on every tenant that held the alert, with `change` (released / restored / unchanged) and what is still showing.
6. **Kill switch `EMERGENCY_ALERT_STACK_DISABLED`**: one alert per tenant again, the newest; an all-clear looks only at the alert on the screens; the manifest shows a tenant's own alert whenever one is up and inherits only onto a calm tenant (the behaviour before 2026-12-02), and the push follows the same rule. Covered alerts stay in the row and come back if it is unset before they are cleared. A row whose screens show nothing covers nothing, so a rollback and roll-forward cannot raise a stale alert.
7. **The dashboard says it before sending**: the trigger modal's confirm step lists every location below the operator's own that holds its own alert, and what will happen to it (`GET active` → `alertStack`). Words only; the request is unchanged. An alert held under a higher one is still listed in the overlay and on `/panic` (its own operators end it), labelled as not on the screens (`activeAlertLabel`, `onGlass: false`).

Pinned by `emergency.district-school-stack.spec.ts` (two-tenant district/school, every order, live and drill, races), `tenant-alert-stack.spec.ts` and, in Chromium and WebKit, `apps/web/tests/e2e/emergency-district-stack.spec.ts`. Record: `docs/handoffs/2026-12-02-district-school-stacking.md`.

### Key Safeguards
1. **@AllowPanicBypass Decorator** (`apps/api/src/auth/panic-bypass.decorator.ts`, read by `RbacGuard` in `apps/api/src/auth/rbac.guard.ts`) — it WIDENS access; it does not restrict it. On a route that carries it, a user whose `canTriggerPanic` flag is true is admitted without meeting the route's `@RequireRoles` — that is how a receptionist, security guard or nurse with a wall panic button can fire an alert without admin rights. An admin sets the flag per user; it rides in the JWT claim (`req.user.canTriggerPanic`), and removing it takes effect by rejecting that user's older tokens (`users.controller.ts` records a per-user invalid-before epoch, `jwt-auth.guard.ts` enforces it). `RESTRICTED_VIEWER` is never admitted this way, even with the flag set. The guard returns `true` at that point — before its role check and before its district/school scope check — so tenant scoping on these routes is the controller's job (`emergency.targeting.spec.ts` pins that a delegated staffer is confined to their own tenant). It is meant only for emergency routes and is applied today to ten handlers: in `emergency.controller.ts` `POST trigger`, `POST :overrideId/all-clear`, `POST broadcast`, `POST media-alert`, `POST messages/:messageId/all-clear`, `GET targets` and `GET active`; in `screen-emergency.controller.ts` `POST :screenId/trigger`, `POST :screenId/all-clear` and `POST bulk-trigger`.
2. **Immutable Audit Log** — Every trigger/clear is logged with userId, severity, overrideId, timestamp. No deletion or modification allowed.
3. **Signed WebSocket Messages** — every Redis fan-out is HMAC-verified at the broadcast gate (`apps/api/src/realtime/redis.service.ts` `verifyWsHmac`) before reaching the WS gateway or SSE fallback, so a forged channel message can't enter the broadcast bus. The player checks for the presence of a `signature` field as a smoke test; full per-tenant asymmetric verification on the player itself is a documented follow-up — the primary safeguard is the server-side gate, not the client check.
4. **HTTP Polling Fallback** — If Redis fails, screens fall back to polling their device-authenticated manifest at `/api/v1/screens/:id/manifest` (which carries the live `emergency` field — same `Tenant.emergencyStatus` source of truth).
5. **Hold-to-Trigger UX** — Mobile panic page requires 3-second hold on button to prevent accidental taps.
6. **The panic page never asks for a password it does not need** (2026-11-14; `apps/web/src/lib/panic-auth.ts`, wired by `apps/web/src/app/panic/usePanicAuth.ts`). `/panic` shows the trigger grid from the first frame and finds its credential in the background: the tab's session (checked against `/users/me`), else the remembered session (the HttpOnly cookie, through the shared single-flight refresh — tried even when no remember marker is visible), and only when the browser has no remembered session at all, a sign-in screen that says it is for the emergency button. Offline is never "signed out". A press made while the check runs waits for it (bounded: 6 s after the hold) and then sends; a press with no credential ends on the "NOT broadcast — notify security manually" screen, never on a send. A 401 gets one restore and at most one resend (a 401 is refused before the server acts). The authority gate is unchanged: an account without authority is never sent for.
7. **Panic phones raise, never release** (2026-11-14; `apps/api/src/emergency/panic-device/`, web half `apps/web/src/app/api/panic/[action]/route.ts`). A person with emergency authority may keep a phone ready after a full sign-in made in the last 15 minutes (second factor if the policy requires one; never platform staff). The phone holds a long-lived credential in an HttpOnly, Secure, SameSite=Strict cookie on `/api/panic`; the server stores only its sha256. It can send an emergency (through `triggerEmergency` itself, confined to the phone's organisation) and read the panic page — nothing else: no all-clear route exists, it is not a JWT, and `panic-device.scope.spec.ts` pins both. Every use is checked against the live user row; disabled, removed, authority lost, moved or archived = refused and revoked for good. Admins list and turn phones off on the People page; an admin 2FA reset turns them all off. Every enrol, use, refusal and revoke writes an immutable `PANIC_DEVICE_*` row, and the `TRIGGER_EMERGENCY` row names the phone. Requires `SESSION_BFF_SECRET` on both services (fails closed); kill switch `PANIC_DEVICE_DISABLED` refuses without revoking. Never add a release route to that controller or the BFF.
8. **The typed confirmation compares the word, not the keystrokes** (2026-11-27; `apps/web/src/lib/emergency-confirm.ts`). The dashboard has two typed confirmations: the trigger modal's confirm word (`apps/web/src/components/emergency/EmergencyTriggerModal.tsx`, live and drill) and the all-clear's CLEAR (`apps/web/src/components/layout/EmergencyOverlay.tsx`). `/panic` and the target picker have none (hold-to-trigger). Both fields spread `CONFIRM_INPUT_PROPS` (autocorrect off, capitals, autofill off, `spellCheck={false}` — which is also what keeps the dashboard's focus-time spell-check default off them) and the button, Enter and the handler's own guard go through `typedConfirms`: the value as typed is upper-cased and whitespace at its START and END is ignored, because a phone keyboard appends a space when a suggestion is accepted and the button then stayed disabled with the right word on screen. Nothing else is forgiven: no partial word, no other word, no space inside the word, no look-alike letter. The field never rewrites its own value (the capitals on screen are CSS), so a keyboard still composing the word is left alone. Enter submits only through `isConfirmEnter`: the Enter that commits an IME composition (`isComposing`, or keyCode 229 on Safari) never sends or ends an alert. A new typed confirmation on this path uses all three exports. Pinned by `apps/web/src/components/emergency/__tests__/emergency-confirm-input.test.tsx` and `apps/web/tests/e2e/emergency-confirm-input.spec.ts` (desktop and iPhone profile, Chromium and WebKit).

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
