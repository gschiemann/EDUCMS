# Web player update: hide a waiting update, show a missed one (2026-12-11)

Branch `claude/web-player-update-quiet` · Claude Opus 5.5 (Claude Code, dispatched agent) · not pushed.

## Situation
After a day of web deploys the owner saw "Web player update available" on almost every screen and asked
that the web player update on its own and never show that it needs to.

## Evidence (production, read-only, 2026-12-11 ~16:20 UTC)
- Screens alive in the last 10 minutes: 22 on bundle ae0eb63cbfe4 (commit 3dd366d22e0a), 21 on e59f67d94489
  (be4f5a10eba5, replaced by 7cf82c11 at 14:24 UTC today), 1 Foldable LED.
- The auto-update works. `screen_events.update-applied` shows every running screen took yesterday's build
  in its own window: display-off windows minutes after the deploy, 03:00 local otherwise (Chicago 09:01 UTC,
  Los Angeles 11:04 UTC, New York 08:08 UTC). Every row says converged.
- The 7 "stragglers" are not failed updates:
  - 6 of them (ARC IR 55in Kiosk, A-FRAME Alhambra, NON TOUCH 55 KIOSK, FOOD MENU BOARD, E6NP, Venue-OS Media
    Player) have not pinged since 12-09, 11-16, 11-13, 11-13, 11-10 and 10-23. `screens.status` = 'ONLINE' is a
    stale stored column. The API works out the real status from `lastPingAt`, so the dashboard already shows
    them Offline. They are off, not stuck.
  - Foldable LED pings today but is `REPAIR_REQUIRED`. The server refuses its telemetry writes, so its bundle
    report has been frozen since 12-04. Its actual bundle is unknown. The dashboard shows "Device trust needs
    repair", which ranks above any bundle status.
  - The 51 ONLINE rows with no bundle id last pinged on 09-18, so they are also stale stored status.
- One screen applied a nightly update at 03:xx UTC with zone source `utc`. That is about 19:00 Pacific, so a
  screen with no time zone updates in the evening. Wrong hour, but it does update.

## What changed
1. **Build history.** `apps/web/scripts/build-info.cjs` walks first-parent history (21 days, at most 400
   commits) and stamps `NEXT_PUBLIC_BUNDLE_HISTORY`: for each commit, when its bundle was replaced, meaning the
   time of the next commit that touched the same inputs `computeBundleId` hashes. It also stamps an
   "older than window" bound. On Vercel only, it first runs a `--shallow-since` fetch, capped at 45 s, from the
   repository URL. The checkout is depth-10 with no remote. If the fetch fails, it uses the local window.
   Shallow-boundary commits are never counted as bundle changes. If anything fails, the history is empty and
   the page stays quiet.
2. `/api/build-info?history=1` returns `bundleHistory`. Only the dashboard asks for it. A screen's 15-minute
   check never sends the parameter.
3. `useDeployedBundle` parses the history. StaleBundleWatcher's existing check now fires `venueos:deployed-build`,
   and the hook reads the build again once per deploy. Without this, an open tab holding old history would
   mark screens that already updated as "missed". No new timer.
4. **Status rule** (`bundleSkew.ts` `missedBundleUpdateSinceMs`, `UPDATE_MISSED_AFTER_MS` = 30 h, measured from
   when the screen's own build was replaced):
   - A screen whose newer build is still waiting gets no status. The drawer shows one calm fact line with no
     warning colour.
   - A screen past the 30 h allowance gets a new `update-missed` status: "Hasn't taken the last player update"
     with its age, amber, in Needs attention, with a Resync action.
   - `app-updating` is removed. The fleet map tile and summary also count missed updates only.
   - Copy is in en, es and zh.
5. **Player overdue fallback** (`offHoursUpdate.ts`, `UPDATE_OVERDUE_AFTER_MS` = 48 h). The time a bundle first
   saw a newer one is stored in localStorage per own bundle. Once overdue:
   - `not-prepared` no longer blocks. Shell preparation can wedge forever because `prepareShellForUpdate`
     awaits the service-worker registration before its own timeout is armed.
   - `clock-unverified` falls back to the device clock for the 03:00–04:00 window.
   - Emergency/drill, large download, operator pause, sync-locked group and the reload floor still block
     every window.

## Conditions that can block an update forever (per decideUpdateApply and helpers)
- sync-locked group playing all day and night. **Still blocks, on purpose.** The dashboard will show it as missed.
- large download that never finishes (`largeDownloadRef`). Still blocks, on purpose.
- operator-paused screen. Still blocks.
- clock never verified. Fixed by the overdue fallback.
- shell preparation wedged at attempt 1. Fixed by the overdue fallback.
- `nativeFire('reload')` is fire-and-forget. If the APK drops the message, `updateApplyingRef` stays true and that
  document never evaluates again. **Not fixed.** Proposed fix: a watchdog that clears the flag after about 2 minutes.
- missing zone: falls back to device zone, then UTC. Updates at the wrong local hour but does not block.
- bundles built before 2026-10-06 get null from build-info and never update on their own. No live screen is on one.
- Fixes only reach a screen after it takes this build. Old bundles run their old decide logic.

## Gates (local)
- `tsc` for apps/web: pass.
- jest, about 1,640 tests across offHoursUpdate, updateClock, screens/**, fleet-map, dashboard/**, StaleBundleWatcher
  and the build-info route: pass.
- `check-i18n-parity`, `check-inset-serialization`, `check-request-budget`, `check-rulebook`: pass.

## Unverified
- The Vercel `--shallow-since` fetch and build time. It could not be run here, so check the next build log for
  the `[build-info] history fetch` line.
- Not tested on real glass or in WebKit. Not deployed.
- Whether the fleet takes tonight's update under the new code.

## Rollback
Revert the PR. Without a history, every pending update stays quiet; nothing becomes a false alarm.
