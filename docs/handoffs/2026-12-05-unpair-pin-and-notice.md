# The on-screen unpair: a PIN by default, a plain warning, and an admin notice

2026-12-05 · branch `claude/unpair-pin-and-notice` · emergency-adjacent (an unpaired screen receives no alerts): the owner merges, a different vendor reviews, a bench drill before the fleet sees it.

## Situation

A screen's on-screen menu offered "Unpair device". With no screen PIN set for the location (the default for every tenant), two presses on a remote or a USB keyboard unpaired the screen: the server cleared its tenant, deleted its schedules and rotated its credential. From that moment the screen received no emergency alerts. The question did not say so, and nobody in the dashboard was told.

The rules now enforced:

1. **A PIN by default.** With no PIN set, the on-screen unpair is refused, except in a short install window and for a screen that already needs repair.
2. **A plain warning.** The question says the screen will stop receiving emergency alerts, in en, es and zh.
3. **The admins are told.** A device-initiated unpair writes an audit row, rings the in-app bell and goes through the customer alert email path.

## What changed

### API

- `apps/api/src/screens/screen-pin.ts`
  - `enforceDeviceUnpairPin` now handles a tenant with **no PIN row**:
    - inside the install window it allows the unpair;
    - for a `REPAIR_REQUIRED` screen it allows the unpair;
    - otherwise it answers 403 `SCREEN_UNPAIR_PIN_NOT_SET` and writes a rate-limited `SCREEN_UNPAIR_PIN_REFUSED` audit row (`reason: not-set`).
  - It returns how the unpair was allowed (`pin`, `install-window`, `repair-required`, `default-off`, `no-tenant`), and that value is recorded on the audit row.
  - `noPinUnpairAllowance` is the pure rule: the install window is the first 24 h after `Screen.pairedAt` (`SCREEN_UNPAIR_INSTALL_WINDOW_MS`). A missing `pairedAt`, or one more than a minute in the future, gets no window.
  - `manifestUnpairPin` adds `unpairPinDefault: 'off'` only when the kill switch is set. Unset, the manifest is byte-identical to before, so no screen's ETag moves.
- `apps/api/src/screens/screens.controller.ts` (`deviceInitiatedUnpair`)
  - The `SCREEN_DEVICE_UNPAIRED` audit row carries the screen, the tenant, `unpairVia` and the caller's IP.
  - The row is now written inside the unpair transaction **without** a swallowed error: if the row cannot be written, the unpair does not happen.
  - After the transaction commits, `noticeDeviceUnpair` runs.
- `apps/api/src/screens/device-unpair-notice.ts` (new) does two things after the response, and never throws:
  - **The bell:** `NotificationsService.notify` (the existing path), one per unpair, with kind `INFO`, linking to `/screens`. The English sentence is localised on the web by `notificationCopy.ts`.
  - **The email:** `CustomerAlertEmailsService.recordScreenUnpaired`, the existing customer alert path. It covers the location's admins and its organisation's admins, in each reader's language, with kind `SCREEN_UNPAIRED`. It follows `CUSTOMER_ALERT_EMAILS_MODE`: in `shadow` (today's default) only the platform owner receives it; `on` sends to customers; `off` sends nothing. No new sender was added.
- `apps/api/src/config/env-schema.ts` adds `SCREEN_UNPAIR_PIN_DEFAULT_DISABLED`, the subtractive kill switch. Failure direction: closed. `docs/ENVIRONMENT.md` and `.env.example` were regenerated.
- **Tenancy:** every query keeps `tenantId`. The PIN lookup is by the screen's own `tenantId`; the audit rows carry it; the email loader reads the one tenant.
- **No schema change:** `Screen.pairedAt` and `Screen.authState` already exist.

### Web player (`apps/web/src/app/player/`)

- **The question:**
  - Its body is now "This screen will stop receiving emergency alerts and stop showing your content. It needs a new pairing code from the dashboard to come back."
  - The copy comes from `playerMenu.unpairConfirm.*` in en, es and zh.
- **The answer:** `unpairPin.ts` has a new decision, `pin-not-set`, and a mode, `unpairMode`:
  - `pin`: the keypad opens first, as before.
  - `server-first`: no PIN is known, and the default is closed.
  - `legacy`: only under the kill switch.
- **When the server refuses** (`SCREEN_UNPAIR_PIN_NOT_SET`), or cannot be reached in server-first mode:
  - Nothing is torn down and the device credential stays.
  - A one-answer `RemoteDialog` (`unpair-blocked`) says the screen is still paired and still receives alerts, and that an admin can remove it from Screens or set a PIN.
  - The dialog is parked on OK, visibly. OK, Back, Escape and the APK's Back event close it, and focus returns to "Unpair device".
- **Offline is refused by default.** A local-only teardown cannot be re-paired without the server and drops the screen off the alert channel. Only the kill switch (the manifest's `unpairPinDefault: 'off'`, persisted per screen) restores the old offline teardown.
- **A dead credential** (401) still tears down locally, as before. `deviceAuth` answers 401 before any PIN check, so a screen that must re-pair is never stranded.
- **One dialog never closes the next** (`RemoteDialog.tsx`, `remoteConfirm.ts`).
  - When a drawn dialog unmounts, it reports "surface gone" one task later. That report now names the kind of dialog it drew, and the state machine ignores it if a different dialog is open by then.
  - Before this, when the server answered fast, the question's late report closed the "Unpair from the dashboard" notice about 20 ms after it opened. The WebKit e2e caught it.
  - A report from the page, which names no kind, still closes whatever dialog is open.
- **Taurus:** none of this code uses `inset` or flex `gap`.

### Dashboard

- `apps/web/src/components/screens/ScreenPinPrompt.tsx` (new) is mounted on the Screens page.
  - SUPER_ADMIN and DISTRICT_ADMIN see it when no PIN is set; it links to Settings → Screens.
  - "Not now" hides it in that browser.
  - It adds no periodic call: it reuses the existing `useScreenPin` query.
- `screenPin.desc` now explains the default.

### APK coverage

- **What the APK offers:** the Android player has **no native unpair surface**.
  - The setup surface, the Manager APK and the native menus offer no unpair. There is no unpair string in the app's resources.
  - `OperatorPinGate.kt` stays detached by design (`screen-pin.ts` header).
- **How a native unpair runs:** the native `unpairAndRestart` runs only through the WebAppBridge `unpair()`. That call is nonce-gated, and the web player calls it only after the server has said yes (`handleUnpair` → `nativeFire('unpair')`).
- **So the server gate covers the APK:** the refusal happens at `POST /api/v1/screens/unpair/:fp`, before any native call.
- **Not covered:** a native UI that calls `unpairAndRestart` without the server would bypass the gate. None exists today. If one is added, it must go through the same server call.

## Evidence

- **API unit tests, red then green**
  - `apps/api/src/screens/screen-pin.spec.ts`:
    - with the previous `screen-pin.ts` and `screens.controller.ts` (from `origin/master`) in place, **11 of 33 fail**;
    - with this change, **33 of 33 pass**.
    - It covers:
      - the NOT_SET refusal with its audit row, a stray PIN, a null or future `pairedAt`, the install window and its end, REPAIR_REQUIRED, and the kill switch with its manifest key;
      - that the bell and the email are sent only after the commit, are not sent when the screen is already unpaired, and do not fail the unpair when they themselves fail;
      - that a failed audit write fails the unpair;
      - two-tenant isolation.
  - `customer-alert-emails.service.spec.ts`: new "a screen unpaired at the screen" cases (on, shadow, off, dedupe).
  - Together these suites run 264 of 264 green.
- **Web unit tests, red then green** (plus the dialog-race cases in `remoteConfirm.test.ts` and `RemoteDialog.test.tsx`)
  - The six touched suites, run with the previous sources of `unpairPin.ts`, `RemoteDialog.tsx`, `page.tsx`, `remoteConfirm.ts`, `notificationCopy.ts` and the Screens page: **20 tests in 6 suites fail**.
  - With this change: **1331 of 1331 pass** (55 suites).
  - The suites: `unpairPin`, `unpairPinWiring`, `remoteDialogWiring`, `RemoteDialog` (the en/es/zh alert wording), `notificationCopy` (including the contract test that reads the API sentence), `ScreenPinPrompt` and `ScreensPageSwitch` (mount).
- **Player e2e:** `apps/web/tests/e2e/player-unpair-pin.spec.ts` (new), run on chromium and webkit against a production build. Results are under Validation.
- **Gates**
  - Pass: API `tsc -p tsconfig.build.json`, web `tsc`, `check-i18n-parity`, `check-rulebook`, `check-schema-has-migration`, `check-inset-serialization`, `check-taurus-safety`, `check-request-budget`, `check-mobile-perf`, `generate-env-docs --check` and `check-env-declared`.
  - API `tsc -p tsconfig.json`, which includes the specs: its errors are in spec files this change does not touch. None are in the files this change touches.

## Recommendation (owner decisions)

1. **The no-PIN default is closed, with a 24 h install window after pairing and a repair exemption** (recommended, and built).
   - An installer at a new venue can undo a wrong pairing at the glass on day one.
   - After that, the screen is unpaired from the dashboard, which is never gated and is the recovery path for a forgotten PIN.
   - The rejected alternatives:
     - (a) a PIN only once an admin sets one, plus the dashboard prompt: this leaves every tenant open today;
     - (b) always closed without a PIN: an installer who paired the wrong screen would have to reach a dashboard admin.
2. **Kill switch:** `SCREEN_UNPAIR_PIN_DEFAULT_DISABLED=1` on the API restores the previous behaviour. That means no gate without a PIN, and the player's offline teardown.
3. **Email recipients:** the email rides `CUSTOMER_ALERT_EMAILS_MODE`. While that is `shadow`, customers see the bell but receive **no email**; the platform owner receives the would-be copy. Turning `on` is the existing decision for all customer alert emails, not a new one.
4. **Offline unpair is refused by default** (above). The player now needs the server to unpair.
5. **The `SCREEN_DEVICE_UNPAIRED` audit row is now mandatory.** An unpair whose row cannot be written does not happen.

## Risk

- **An installer past 24 h**, in a location with no PIN, can no longer unpair at the glass.
  - The notice tells them to use the dashboard or set a PIN.
  - Mitigation: the dashboard's Remove screen, or a PIN, or the kill switch.
- **A screen with a null `pairedAt`** (old rows) gets no install window and is closed by default. This is intended; the dashboard still works.
- **A stale player bundle** (before this change) treats a 403 NOT_SET as a generic refusal. Such a player keeps its credential, because the server refused before anything was torn down. The only cost is that its message is generic until the bundle updates.
- **Email noise:** at most one email per unpair, deduped by screen and time.

## Validation — drill on bench screens (test tenant, never production alerts)

Before you start:
- Use a test tenant with **no** screen PIN.
- Use one bench APK screen and one browser player (`/player` in desktop Chrome or Safari).
- Pair both, then change one screen's `pairedAt` to more than 24 h ago. On a bench database, either wait a day or pair it the day before.

1. **Warning.**
   - Open the menu: Back on the APK, Escape on the browser.
   - Choose "Unpair device".
   - The question must say the screen will stop receiving emergency alerts. Check es and zh by switching the device language.
2. **Closed by default** (the screen paired more than 24 h ago).
   - Confirm "Unpair".
   - The "Unpair from the dashboard" notice must appear, parked on OK.
   - Back closes it. The screen is still listed as paired in the dashboard.
   - Fire a **drill** to that screen: it must paint.
   - The audit log has a `SCREEN_UNPAIR_PIN_REFUSED` row.
3. **Install window** (the screen paired within 24 h).
   - Unpair at the glass. It succeeds, and the pairing code shows.
   - Within seconds, the bell shows "A screen was unpaired from its on-screen menu".
   - The audit log has `SCREEN_DEVICE_UNPAIRED` with `unpairVia: install-window`.
   - The platform owner inbox has the shadow copy of the email.
4. **PIN set.**
   - Set a PIN in Settings → Screens; the Screens page prompt disappears.
   - On a paired screen, open Unpair. The keypad must open first.
   - Walk it with the D-pad; Back escapes with nothing sent.
   - Enter a wrong PIN: it is refused. Enter the right PIN: the screen unpairs.
   - The audit row has `unpairVia: pin`, and the bell rings.
5. **Offline.**
   - Pull the network on the browser player and unpair.
   - The notice must say the server cannot be reached.
   - Reconnect: the screen is still paired.
6. **Kill switch** (bench API only).
   - Set `SCREEN_UNPAIR_PIN_DEFAULT_DISABLED=1`; step 2 now unpairs.
   - Unset it.

### Results from this session

- **Player e2e** (production `next build`, `--trace off`, chromium and webkit): **48 of 48 pass**.
  - `player-unpair-pin` (new): 4 tests × 2 browsers. They cover the warning, the NOT_SET notice with the D-pad, Back and the APK Back, the offline case, and the PIN pad walk with Back escape, a wrong PIN and the right PIN.
  - Also passing: `player-unpair-confirm` (7 × 2), `player-credential-holder` (6 × 2), `credential-lifecycle` (5 × 2), `player-pairing-splash-spacing` (1 × 2) and `player-poster-paired-card` (2 × 2).
  - The first webkit run failed 3 notice tests: the notice closed about 20 ms after it opened. The cause was the dialog race described above. After the fix, the new `remoteConfirm` and `RemoteDialog` unit cases are red without it and green with it.
- **Unverified:**
  - no on-glass drill on an APK or browser bench screen;
  - no live email sent (shadow and on modes are proven by unit tests only);
  - no CI run (committed locally, not pushed).

## Rollback

- Revert the commit; no migration is involved.
- For an immediate effect without a deploy of code, set `SCREEN_UNPAIR_PIN_DEFAULT_DISABLED=1` on the API. On their next poll, screens learn `unpairPinDefault: off` and behave as before.

## Decision

The owner:
- confirms the no-PIN default (24 h install window + repair exemption);
- confirms the mandatory audit row and the offline refusal;
- chooses whether to turn `CUSTOMER_ALERT_EMAILS_MODE` on, so customers receive the email.
