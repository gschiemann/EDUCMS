# Screen detail drawer redesign (2026-12-11)

Branch `claude/screen-drawer-redesign` · Claude Opus 5.5 (Claude Code, dispatched agent) · not pushed. The Lead pushes.

## Situation
The owner reviewed and approved a mock-up of the screen detail drawer (Screens → a screen). This branch builds
that mock-up. It changes only the dashboard: nothing under `apps/web/src/app/player/**`, `apps/api/**` or
`apps/player/**` changed.

## What changed
Reachability, proven through the module graph (static and dynamic imports, BFS from the route, not grep):
- `app/[schoolId]/screens/page.tsx` → `v3/ScreenOperationsV3.tsx` → `v3/ScreenDetailDrawer.tsx`. From the
  drawer: `VerifyScreenFlow.tsx`, `nextAction.ts`, `UpdateQuarantineSection.tsx` and
  `ScreenDiagnosticsSection.tsx`.
- `… → ScreenSettingsMenu.tsx`. From the menu: `ScreenDisplayControls`, `AutoUpdateSection`,
  `ScreenSetupSection`, `ScreenDeviceSettings` and `SettingsRows`.

1. **Overview**
   - The header has one status sentence (`screen-status-sentence`), for example "Online · Content behind · 18
     minutes", "Offline · 2 hours" or "Online and playing". The verify issue is left out of the sentence
     because the card covers it.
   - "Needs you" card (`needs-you-card` / `needs-you-button`). It has ONE button for the most urgent issue,
     chosen by the pure `v3/nextAction.ts` in this order: verify (`authState REPAIR_REQUIRED`) > storage full
     (diagnostics `storage.warning === 'critical'`) > update waiting for a tap (a current NEEDS_TAP hold, or a
     companion report under 15 minutes old with `installTapPendingSince`) > setup steps left. Every other
     issue gets one quiet link to its Settings row (`NEED_ROW_ID`).
   - "Playing" card. It keeps the `screen-content-card` testid.
   - Health strip (`healthFacts`): Connection, Verified, Content, Picture. Each fact is the screen's own
     report.
   - `nextAction.test.ts` has 17 tests.
2. **Verify this screen** (`v3/VerifyScreenFlow.tsx`)
   - Three steps on the existing endpoints: show-code, type the code, then wait for the screen to confirm.
     Step 3 turns green only when the fleet payload's `authState` changes.
   - `alreadyProven: true` from show-code is now honoured: the flow says "already verified" and stops.
   - Step 1 says only "Asked <time>".
   - The old help text that said the button was "below" is gone.
   - One name everywhere in the dashboard: the `screens.status.repairRequired` value is "Needs verifying" and
     `screens.action.repair` is "Verify". The en mirrors in `statusCopy.ts`, `contentDownload.ts` and
     `screenOps.ts` were updated to match.
   - The internal verb id stays `'Re-pair'`. The row's Verify action opens the Overview with the steps open
     (new prop `openVerify`). Set up still opens Settings.
3. **Settings, in four groups**
   - **Basics:** Name, Group, and "Address and time zone". The picker shows only after the row is tapped. With
     no zone, the row reads "using the screen's own clock".
   - **Screen:** sleep/awake, brightness, volume, "Turns off at night", "Which way it faces", "LED size",
     restart.
   - **App and setup:**
     - One update row, "Update available · has X · newest Y · Update now". The tracked-push stage machine and
       Cancel are untouched.
     - "Update automatically overnight".
     - "Finish setup at the screen · N steps left · See steps".
   - **Support tools** (a `<details>`, closed, and nothing mounts until it is opened): Check this screen
     (self-test and storage), Collect logs for support, Network and Wi-Fi, Android settings, Sleep evidence,
     Scoreboard console, Sync trim (when synced), "Device details and measurements", and the held-back update
     row.
     - "Device details and measurements" merges the old Overview "Technical details" with Advanced → Device
       details.
   - Then "Remove this screen".
4. **Quarantine.** The row is renamed "Allow a held-back update again". It renders only when
   `managerHealth.quarantined` is non-empty.
5. **Dead code and duplicates**
   - `ScreenAdvancedSection.tsx` was deleted; nothing imported it.
   - Removed from the drawer: `applyOrientation`, `orient`/`setOrient`, `setOrientation` and `forceApk`.
     ESLint on the old file flags `applyOrientation` and `forceApk` as unused, and a grep found no callers.
   - Android's own Brightness and Volume are now labelled "· Android's own setting".
6. **i18n.** Added in en, es and zh:
   - `screens.verify.*` and `screens.panel.{groups,support,sides,orientation,led,console,syncTrim}.*`
   - the drawer's labels, announcements, `needs.*` and `health.*`
   - the new `apk`, `autoUpdate`, `settingsTab`, `deviceSettings`, `diagnostics`, `display` and `quarantine`
     keys

Kept as they were: the `actions` tab key, the deep link, and the testids `v3-drawer-name`, `v3-drawer-group`,
`screen-time-zone`, `screen-technical-details`, `restore-trust-*`, `apk-*`, `led-canvas-section` and
`update-quarantine-section`.

## Tests updated, because the labels or placement legitimately changed
- `ScreenOperationsV3.test.tsx`:
  - The status sentence replaces "Online" and the banner, and "Playing" replaces "Content".
  - The Settings groups replace Configuration/Disruptive.
  - Rows are now opened before their controls are queried.
  - The Restore trust describe was rewritten as Verify. It adds an `alreadyProven`-from-show-code case and
    counts only `/restore-trust` calls.
  - The mock answers the diagnostics GET.
- `ScreenDetailDrawer.{endUser,displayFacts,timeZone}.test.tsx` and `companionHealth.test.tsx`: technical
  details are now at Settings → Support tools, and the time zone sits behind the address row.
- `ScreenSettingsMenu.test.tsx`: the push button names, "Update now", the support-device-details row, opening
  the LED row first, and a display-controls mock that renders `beforeRestart`.
- `AutoUpdateSection`, `ScreenSetupSection`, `ScreenDeviceSettings` and `UpdateQuarantineSection` tests, plus
  a new "hidden unless a held-back build is reported" case.
- `screenOps.test.ts`: the new copy.

## Gates (run after merging origin/master)
| Gate | Result |
|---|---|
| tsc (`apps/web`) | PASS |
| jest: screens + playlists + district + i18n, `--maxWorkers=2` | PASS (93 suites, 2,020 tests) |
| `check-i18n-parity.cjs` | PASS (8,926 keys) |
| `pnpm mobile-perf-guard` | PASS |
| `scripts/check-rulebook.cjs` | PASS |
| `next build` + `check-bundle-budget.cjs` | PASS (20.29 MB total, largest chunk 0.83 MB) |
| eslint on touched files | No new errors. Drawer 6→5, menu 41→40; the remaining ones existed before. |

Screenshots are in `/tmp/claude-0/s/668378419442/scratchpad/`:
- Before: `drawer-before-{overview,settings}-{desktop,iphone}.png`
- After: `drawer-after-{overview,verify,settings,settings-support}-{desktop,iphone}.png`

The after shots were taken in Chromium at 1325 px and 390 px, against a mocked API. There is no horizontal
scroll at 390 px.

## Unverified / left undone
- **WebKit:** not run, because only Chromium is installed in this container.
- **Not seen against the real API or on a real REPAIR_REQUIRED screen.** That includes step 3 turning green
  after a real check-in.
- **The Overview now makes one admin-only `GET /screens/:id/diagnostics` per drawer open.** It is used for the
  storage grade. It polls only while a self-test or logs request is running, and never in the background.
- **Two other surfaces still say "Re-pair required" and need their own pass:** `RenderTrustChip.tsx` and the
  playlists DeliveryPanel/PlaylistWorkspace. They are outside the drawer, so I left them.
- **The ScreenPlaybackCard error in the harness was not looked into.** Next's dev overlay showed one issue, a
  MISSING_MESSAGE on `undefined`, coming from `ScreenPlaybackCard`. I think the cause is my harness's
  `/playback-capability` mock leaving `capability.evidence` out, but I did not check that, and that card is
  not changed in this branch.
- **This is a user-facing UI change, so it needs the owner's go before merge.**
