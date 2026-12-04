# A screen that changes organisation starts clean

Branch `claude/screen-repair-tenant-reset`. Life-safety CHANGE class and tenant isolation: the owner merges, after a different vendor's review and an on-glass drill. API only; no schema change, no new environment variable, no player or web change.

## Situation

A `Screen` row outlives its owner. When a device is unpaired at the screen, the row keeps everything except its organisation, and the next organisation that enters the pairing code claims that same row. Nothing on the claim cleared what the previous organisation had put on the row:

- the 48 per-screen emergency and drill playlist / single-file columns,
- a per-screen alert row (`ScreenEmergencyOverride`, keyed by the screen alone and stamped with the organisation that raised it),
- the screen's name, location, address, coordinates, time zone, photo, floor-plan pin and point-of-sale location,
- the device inventory report (`screen_device_inventory`), still filed under the previous organisation until the device next reported,
- the pointer to the game the previous organisation last pushed to the screen (`activeBoardGameId` / `activeBoardSurface`), which the new organisation's game console then labelled with that game's teams,
- the screen's event history, which was read by screen id alone.

So a screen that moved could show alert content chosen by its previous organisation, could keep a per-screen alert that its new organisation's all-clear did not end (the all-clear finds alert rows by organisation, and the row still named the old one), and listed history from before the move.

## What changed

1. `POST /screens/pair` (`apps/api/src/screens/screens.controller.ts`). When the claim changes the row's organisation (the stored one differs, or an unpair cleared it so the previous one is unknown), the claim's own transaction now also:
   - nulls all 48 per-screen alert content columns, the ten placement fields and the two game-pointer fields,
   - removes the screen's `ScreenEmergencyOverride` row when another organisation raised it. A row raised by the claiming organisation, or by one above it, is that organisation's own live alert and stays: the claim is never an all-clear (repair round; see Review). The organisations to keep are read before the transaction from the same ancestor memo the manifest uses; if that read fails, no alert row is removed and the manifest's own check decides what the glass shows,
   - removes the screen's device inventory report. Everything in it is what the device said about itself, but it was filed under the previous organisation; the player sends a fresh report as soon as the claim lets it in (its capability report is keyed on the pairing transition, `apps/web/src/app/player/page.tsx`), and until then every reader of it already treats "no report" conservatively (no lock-family display trial, silent-update readiness unknown),
   - replaces a typed name with the admin's name, or `Screen-<last six of the id>` when none was typed (a name the device was registered with, `Screen-<code>`, is kept, so a brand-new screen pairs as before),
   - writes a `SCREEN_OWNER_STATE_RESET` audit row under the claiming organisation with counts only (`alertContentFieldsCleared`, `placementFieldsCleared`, `gameBoardFieldsCleared`, `alertRowsRemoved`, `inventoryRowsRemoved`, `nameReset`), beside the existing `SCREEN_PAIRED` row. No row when there was nothing to reset.
   A re-pair inside the organisation that already owns the row sends none of those columns and removes nothing. If another organisation's alert row or the inventory report cannot be removed, the claim fails and nothing is written.
2. The manifest (`getManifest`, same file).
   - A per-screen alert row whose organisation is neither the screen's nor one above it is ignored; the screen resolves from its own organisation, so its own alert still shows.
   - The alert playlist about to be served is checked the same way. When it belongs elsewhere the manifest loads the organisation's own alert playlist instead, and falls through to the single-file board and then the system board as it always did for a missing playlist. The screen stays in alert in every case.
   - "Own" includes ancestors because a district's trigger writes rows and playlists of the district onto its schools' screens. The ancestor chain comes from the existing 30 s memo (`emergency/tenant-ancestors.ts`).
   - Failure direction: when the check cannot run, the row and the playlist are kept. When the content is the screen's own (the normal case) the check compares two ids already in memory and reads nothing.
3. Screen history. `GET /screens/:id/events` adds the caller's readable organisations to both reads (the timeline and the 24 h / 72 h ledger window, `ScreenEventsService.window` takes them as an optional fourth argument).
3a. The game console (`SportsService.listGameScreens`, `apps/api/src/sports/sports.service.ts`) names a screen's current game only when the game is the caller's organisation's. It was the one reader of `activeBoardGameId` that looked the game up by id alone; the screen list and the manifest already apply this rule. A screen whose pointer still names another organisation's game reads "another game".
4. New pure module `apps/api/src/screens/screen-ownership-reset.ts` holds the column lists, the name rule and the ownership check. Rulebook: `apps/api/src/emergency/CLAUDE.md`, "A screen that changes organisation starts clean"; `CHANGELOG.md` 2026-12-02.

Second pass (same day, same branch): the brief also names the inventory fields. The first commit covered the placement fields; the second commit adds the inventory report, the game pointer and the console label read (items 1 and 3a above), with their specs.

Not changed: the trigger, the all-clear, the signed fan-out, `verifyWsHmac`, `@AllowPanicBypass`, the player, the APK, the staged-board route, the unpair route.

## Evidence

All commands from `apps/api`.

RED (the three new specs against `master`'s `screens.controller.ts` and `screen-events.service.ts`, the helper module and specs present):

```
npx jest src/screens/screens.repair-owner-reset.spec.ts src/screens/screens.manifest-alert-owner.spec.ts src/screens/screens.events-owner-scope.spec.ts
Tests: 13 failed, 13 passed, 26 total     (3 suites failed)
```

The 13 failures are the claims themselves: content, alert row, name and placement left on the row; no reset audit row; the stale alert row served by the manifest with its board; another organisation's board served from a per-screen column; both event reads returning the previous organisation's rows.

GREEN (same command, with the change): `Tests: 26 passed, 26 total`.

NEGATIVE CONTROLS (mutations, each reverted):

- ownership check answers "not own" for every mismatch and on a failed read: `screens.manifest-alert-owner.spec.ts` 3 failed / 7 passed (the two district cases and the "check cannot run" case), so the spec holds the change back from hiding a district's alert and from failing closed.
- reset applied on a same-organisation re-pair instead of a change of owner: `screens.repair-owner-reset.spec.ts` 7 failed / 3 passed, including both "keeps its content" cases.

Second pass (inventory report, game pointer, console label), from `apps/api`:

```
# RED: specs extended, reset module already listing the game fields, controller not yet removing the inventory report
npx jest src/screens/screens.repair-owner-reset.spec.ts
Tests: 4 failed, 7 passed, 11 total     (inventory report left; tx order; audit counts; claim not failing when the removal fails)
# RED: console label
npx jest src/sports/sports-screen-claim.spec.ts -t "another organisation"
Tests: 1 failed, 1 passed               (received "Previous Home vs Previous Away")
# GREEN
npx jest src/screens/screens.repair-owner-reset.spec.ts src/sports/sports-screen-claim.spec.ts
Tests: 21 passed, 21 total
```

Negative controls, each reverted: the game fields left out of the reset data, 2 failed / 9 passed; the reset applied on every claim (same-organisation re-pair included), 2 failed / 9 passed (both "keeps its content" cases, now including the inventory report and the game pointer). The console-label control is the RED run above (the fix is the one `tenantId` predicate).

Neighbouring suites after the second pass (`src/screens src/sports src/emergency src/display src/device-settings`): `Test Suites: 2 skipped, 183 passed, 183 of 185 total; Tests: 9 skipped, 3523 passed, 3532 total`. The two skipped suites are `*.pg.spec.ts`, which run only against a Postgres URL.

Neighbouring suites after the first pass:

```
npx jest src/screens src/emergency src/display src/player-ota src/playlists src/device-settings
Test Suites: 182 passed, 182 total   Tests: 3157 passed, 3157 total
```

Four existing specs were updated, none loosened: three hand-built transaction mocks gained the `screenEmergencyOverride.deleteMany` delegate the claim now calls (`screens.pair-retry`, `screens.pair-attempt-limit`, `screens.tenant-changed-scope`), and two exact-`where` assertions on the events read now also require the organisation scope (`screens.fleet-command`, `events/screen-events.writers`).

Gates (final tree): `node apps/api/tools/check-tenant-isolation.cjs` OK (0 unscoped, 137 reviewed-safe; the alert-row and inventory-report removals carry a `ten-ok` with the reason); `node scripts/check-rulebook.cjs` PASS; `tsc -p tsconfig.build.json --noEmit` clean for `apps/api`. No environment variable, no user-facing string, no player or widget code, no periodic call.

Emergency path E2E, from `apps/web`, the five required specs against a prebuilt production server (`NEXT_PUBLIC_API_URL=http://api.invalid/api/v1 pnpm build`, then `E2E_PREBUILT=1 E2E_PORT=3411 npx playwright test tests/e2e/emergency-path.spec.ts tests/e2e/emergency-drill-paint-proof.spec.ts tests/e2e/emergency-instant-board.spec.ts tests/e2e/player-native-dual-video.spec.ts tests/e2e/player-offline-lazy-renderer.spec.ts`). This branch changes no file under `apps/web` or `packages`, so these runs exercise `master`'s web bundle; they are here because the class requires them, not because they test this change.

First pass:

| Engine | Result |
|---|---|
| Chromium | 48 passed, 1 skipped (the spec's own conditional skip), 0 failed, 3.4 min |
| WebKit | 47 passed, 1 skipped, **1 failed**, 4.2 min: `player-native-dual-video.spec.ts` "a solo video's browser element survives descriptor withdrawal and re-admission" - no visible `<video>` within 5 s |
| WebKit, that spec file alone, `--repeat-each=4` | 36 passed, 0 failed (the failed test 4 of 4), 1.9 min |

The WebKit failure is one in five runs of that test, on a web bundle identical to `master`'s. It was not investigated further and is not explained; it is listed under Unverified.

Final tree (second pass, fresh build, same command, port 3411, Chromium on the preinstalled headless shell build 1243):

| Engine | Result |
|---|---|
| Chromium | 48 passed, 1 skipped (`emergency-drill-paint-proof.spec.ts` "a page reloaded under a persisted native hold...", the spec's own engine skip), 0 failed, 3.5 min |
| WebKit | 48 passed, 1 skipped (`player-offline-lazy-renderer.spec.ts` "cached video loops after a cold boot...", the spec's own engine skip), 0 failed, 3.9 min |

## Investigation 1 - why the product failed

Three independent defaults lined up. The unpair route clears the owner and the schedules and nothing else, on the reasoning that the row must survive so the device can be claimed again. The pair route treated a claim as "set the owner" and carried the row forward. And two reads on the alert path trusted where an id came from instead of who owned what it pointed at: the per-screen alert row is looked up by screen id alone, and the alert playlist is loaded by id with a note saying its sources are already organisation-derived, which is true only while the row never changes organisation. Each was reasonable alone. Together a moved screen kept another organisation's alert content, and an alert row nobody who could see the screen was able to end.

## Investigation 2 - why our system let it through

- The static tenant gate reads the top level of a `where`. Both reads carried a reviewed-safe note, so they were out of the baseline and no test exercised the one situation that breaks the note's premise.
- The two-tenant role matrix covers who may call what. It has no case in which a row itself moves between organisations.
- The staged-board route already refused another organisation's playlist and its spec says "the manifest will fall through to the system board". The manifest did not; the two were never compared for that case.
- The pairing specs asserted the claim's credential and audit behaviour with hand-built transaction mocks, so the content of the row after a claim was never looked at.

- Every per-screen table and pointer was added by a different feature, each with its own idea of who owns it (desired device settings re-file themselves on the next heartbeat; telemetry tables are read by screen and organisation; the inventory report and the game pointer had no rule). Nothing lists "what a screen row carries", so nothing asked what happens to each of them when the owner changes.

What is added: a spec that drives a row from one organisation to another through the real claim, a manifest spec with two unrelated organisations and a district / school pair, and a schema-derived check that the reset list holds every per-screen alert column.

- Repair round: the first two passes tested a move (A to B) and a re-pair inside the owner, but not the case between them, an unpair at the device followed by a claim by the same organisation. The row looks like a move there, and the alert row was treated as "the previous owner's" by where it sat rather than by the organisation stamped on it. An independent verifier found it by running the real controller against Postgres. The spec now has that case, and the removal decides by the row's own organisation.

## Risk

- A legitimate alert hidden by the new manifest check. It can only ignore a per-screen row whose organisation is neither the screen's nor an ancestor's. Every writer of that row stamps the screen's own organisation or the triggering ancestor (`emergency.controller.ts`, `screen-emergency.controller.ts`, `gpio.service.ts`); the district cases are pinned. An unreadable organisation tree keeps the alert.
- A board swapped for the organisation's own. Same rule; the screen stays in alert.
- A claimed screen loses per-screen alert boards, name, placement, game pointer and inventory report when one organisation unpairs a screen at the device and claims it again itself: the claim treats a cleared owner as a change. Its own live alert row is NOT removed (it carries the organisation that raised it, and the claim keeps the claimer's own and its ancestors' rows), so the screen comes back from pairing still in alert and only that organisation's all-clear ends it. With the per-screen boards cleared, the alert shows the organisation's own alert board or the system board. See Owner decisions.
- An alert row of another organisation is kept when the organisation tree cannot be read at the claim. That is the in-doubt direction; the manifest ignores such a row on its next read once the tree is readable.
- The claim transaction gains two deletes and, when something was reset, one audit insert. All are single-row writes inside the existing serializable transaction.
- A claimed screen has no inventory report until the player sends one (on the pairing transition, with a three-attempt ladder). Until then the display power trial skips lock-family actions and silent-update readiness reads unknown, the same as a brand-new screen.
- A claimed screen loses the previous organisation's game pointer; the new organisation's console shows it as free.
- The ancestor memo is 30 s. An organisation re-parented within that window is judged by its old chain for at most 30 s.

## Rollback

Revert the pull request. No migration, no data shape change. Rows already reset stay reset (the cleared values belonged to a previous owner); `SCREEN_OWNER_STATE_RESET` audit rows remain and are inert.

## Unverified

- One WebKit failure in the first pass's Emergency path run (see Evidence): `player-native-dual-video.spec.ts`, the solo-video re-admission test, failed once and has since passed five times (four repeats, then the final-tree run). The web code is `master`'s. Cause unknown; CI's WebKit run on the pull request is the next data point.
- Not on `master`, not deployed, no on-glass drill. Everything above is unit-level evidence over mocked databases; nothing ran against Postgres.
- Whether any production screen has already moved between organisations. The queries below answer it; they were not run.
- Per-screen single-file columns (`*AssetUrl`) hold a URL, not an id. The claim clears them. For a screen that moved before this change the manifest has no indexed way to tell whose file a URL is, so those are found with query 3 and cleared by hand.
- These were read and left as they are; each is a follow-up to scope, not part of this change: `GET /emergency/screen/:screenId/override` (`screen-emergency.controller.ts`, returns the row by screen id; for a screen that moved before this change it shows the new organisation the previous one's row, and it is also how that organisation can see and end it with the per-screen all-clear, so hiding it without also changing the hold readers would leave a stale row nobody can see), the staged-board route's precache list (`GET /screens/:id/emergency-assets`), a double-sided unit's linked second face when its primary changes organisation, the other per-screen tables that carry an organisation, the playlist delivery view's acknowledgement read, and the two hold readers of the per-screen alert row (`display/display-emergency-hold.ts`, `player-ota/ota-emergency-hold.ts`). After a claim made with this change none of them has anything of a previous owner to read from the reset columns or the alert row.

## Has any screen already moved? (read-only SQL)

Run against production with a read-only role. Each query only selects.

```sql
-- 1. Per-screen alert rows whose organisation is neither the screen's nor one above it.
WITH RECURSIVE up AS (
  SELECT s.id AS screen_id, s.tenant_id AS ancestor_id FROM screens s WHERE s.tenant_id IS NOT NULL
  UNION ALL
  SELECT up.screen_id, t.parent_id FROM up JOIN tenants t ON t.id = up.ancestor_id WHERE t.parent_id IS NOT NULL
)
SELECT o.screen_id, s.name, s.tenant_id AS screen_org, o.tenant_id AS row_org,
       o.type, o.is_drill, o.triggered_at, o.expires_at
FROM screen_emergency_overrides o
JOIN screens s ON s.id = o.screen_id
WHERE NOT EXISTS (SELECT 1 FROM up WHERE up.screen_id = o.screen_id AND up.ancestor_id = o.tenant_id)
ORDER BY o.triggered_at DESC;

-- 2. Per-screen alert playlist columns that point at a playlist of an organisation
--    that is neither the screen's nor one above it.
WITH RECURSIVE up AS (
  SELECT s.id AS screen_id, s.tenant_id AS ancestor_id FROM screens s WHERE s.tenant_id IS NOT NULL
  UNION ALL
  SELECT up.screen_id, t.parent_id FROM up JOIN tenants t ON t.id = up.ancestor_id WHERE t.parent_id IS NOT NULL
)
SELECT s.id AS screen_id, s.name, s.tenant_id AS screen_org, kv.key AS column_name,
       p.id AS playlist_id, p.tenant_id AS playlist_org
FROM screens s
CROSS JOIN LATERAL jsonb_each_text(to_jsonb(s)) AS kv(key, value)
JOIN playlists p ON p.id = kv.value
WHERE kv.key ~ '^(emergency|drill)_.*playlist_id$'
  AND NOT EXISTS (SELECT 1 FROM up WHERE up.screen_id = s.id AND up.ancestor_id = p.tenant_id)
ORDER BY s.id, kv.key;

-- 3. Screens the audit trail shows under more than one organisation, with how many
--    per-screen single-file columns each still carries (those cannot be attributed by id).
SELECT a.target_id AS screen_id, s.name, s.tenant_id AS screen_org_now,
       array_agg(DISTINCT a.tenant_id) AS orgs_seen,
       min(a.created_at) AS first_seen, max(a.created_at) AS last_seen,
       (SELECT count(*) FROM jsonb_each_text(to_jsonb(s)) kv
         WHERE kv.key ~ '^(emergency|drill)_.*asset_url$' AND kv.value IS NOT NULL) AS single_file_columns_set
FROM audit_logs a
LEFT JOIN screens s ON s.id = a.target_id
WHERE a.target_type = 'Screen'
  AND a.action IN ('SCREEN_PAIRED', 'SCREEN_UNPAIRED_BY_DEVICE')
GROUP BY a.target_id, s.id
HAVING count(DISTINCT a.tenant_id) > 1
ORDER BY last_seen DESC;

-- 4. Screens with history recorded under more than one organisation (bounded by the
--    event retention window, so an older move may no longer show here).
SELECT e.screen_id, s.tenant_id AS screen_org_now,
       array_agg(DISTINCT e.tenant_id) AS orgs_in_history, count(*) AS events
FROM screen_events e
LEFT JOIN screens s ON s.id = e.screen_id
GROUP BY e.screen_id, s.tenant_id
HAVING count(DISTINCT e.tenant_id) > 1;
```

```sql
-- 5. Other traces of a move: an inventory report filed under an organisation other than
--    the screen's, or a game pointer naming another organisation's game.
SELECT s.id AS screen_id, s.tenant_id AS screen_org, 'inventory' AS trace, i.tenant_id AS other_org
FROM screens s JOIN screen_device_inventory i ON i.screen_id = s.id
WHERE i.tenant_id IS DISTINCT FROM s.tenant_id
UNION ALL
SELECT s.id, s.tenant_id, 'game', g.tenant_id
FROM screens s JOIN games g ON g.id = s.active_board_game_id
WHERE g.tenant_id IS DISTINCT FROM s.tenant_id;
```

Reading them: query 1 with a row that has no `expires_at` or a future one is a screen showing an alert its current organisation cannot end; that row should be removed by hand after the owner confirms the screen. Queries 2 and 3 name columns to clear. `SCREEN_PAIRED` rows exist only from 2026-09-21, so query 3 cannot see a claim made before that date; queries 1, 2 and 4 look at current state and do not depend on it. Two schools of one district count as two organisations in queries 3 and 4. A query 5 row whose `screen_org` is empty is a screen unpaired now and not yet claimed; the claim resets it.

## Drill steps (on glass, bench screens of an internal organisation only)

Two internal organisations are needed, A and B, with no parent in common, and one bench screen. Nothing here touches a customer organisation. Use drills, never a live alert.

1. Deploy this branch to the bench API. Confirm `/api/v1/health` reports the commit and `/api/v1/health/emergency-path` is healthy.
2. In A: pair the bench screen and name it "A bench". Give it a location and an address. Turn location-based emergency on and set the screen's own LOCKDOWN board to a recognisable A-only image, and its LOCKDOWN drill board likewise. If A has the sports module, push a test game to the screen and then stop it from the console only after step 4 (so the pointer is still set at the unpair).
3. In A: start a LOCKDOWN drill on that one screen (device scope). Confirm the A board is on the glass with the drill banner. Do not end it.
4. At the screen: unpair from the device menu. The screen shows a pairing code.
5. In B: pair the screen with that code and type no name.
   - Expect: the glass leaves the A drill within one manifest poll and shows B's normal content (or the "no content" state).
   - Expect in B's screen list: the name is `Screen-` plus six characters, no location, no address, no map pin.
   - Expect in B's screen settings, device details: the inventory shows the device's fresh report (reported after the claim), not "never reported" for more than a minute.
   - Expect in B's screen emergency settings: every per-screen board is empty.
   - Expect in B's activity (all events view): `SCREEN_PAIRED` and `SCREEN_OWNER_STATE_RESET` with `alertRowsRemoved: 1` and `inventoryRowsRemoved: 1`.
   - Expect in the screen's history drawer in B: nothing dated before the claim.
6. In B: start an organisation-wide LOCKDOWN drill. Expect B's own lockdown board (or the system board if B has none), with the drill banner, within the usual few seconds. Never the A image.
7. In B: end the drill. Expect the glass back on normal content within one poll, and the `CLEAR_EMERGENCY_DRILL` row.
8. In A: open Emergency. Expect no active alert listed for the screen and that A's all-clear control has nothing left to end. A's own `TRIGGER_EMERGENCY_DRILL` and `SCREEN_UNPAIRED_BY_DEVICE` rows are still in A's activity.
8a. If step 2 pushed a game: in B, open any B game's screen list. Expect the screen listed as free, never with A's team names.
9. Same-organisation control. In B: set a per-screen LOCKDOWN board on the screen. Regenerate its pairing code from the dashboard without unpairing at the device, and pair it again in B. Expect the name, placement and the per-screen board unchanged, and no `SCREEN_OWNER_STATE_RESET` row.
10. District control, if a bench district with a school exists: trigger a district-wide drill with a district-owned board and confirm the school's screen shows that board, then end it.

12. Re-claim control (the claim is never an all-clear). In A, on a second bench screen paired in A: start a LOCKDOWN drill on that one screen (device scope) and confirm it is on the glass. Unpair at the device, then pair it again in A with the new code. Expect the drill back on the glass as soon as the screen's first manifest after pairing lands (A's lockdown board or the system board, with the drill banner), the alert still listed as active in A's Emergency page, and `alertRowsRemoved: 0` in any `SCREEN_OWNER_STATE_RESET` row. Then end it with A's all-clear: expect normal content within one poll and a `CLEAR_EMERGENCY_DRILL` row.

At step 6, watch the first second after B's trigger (the instant board raised from the signed push, before the manifest): the player keeps staged boards per screen, so a leftover A board would show there first. Photograph within one second of the trigger.

Record a photo of the glass at steps 3, 5, 6, 7 and 12.

## Owner decisions

1. Go / no-go to merge (life-safety CHANGE class, tenant isolation).
2. Run the five queries and decide what to do with any hit: an active stale alert row is the urgent one.
3. An organisation that unpairs a screen at the device and claims it again itself now gets a clean screen (per-screen alert boards, name, placement, game pointer and inventory report gone); its own live alert row is kept. The `Screen` row no longer carries the previous owner after an unpair, but the previous owner is recorded elsewhere: the `SCREEN_UNPAIRED_BY_DEVICE` audit row has `previousTenantId`, and the alert row and the inventory report carry `tenantId`. So keeping the rest of the content for a same-organisation re-claim needs no schema change: the claim could read the latest unpair audit row for the screen. Accept the reset, or ask for that follow-up.
4. Whether `SCREEN_OWNER_STATE_RESET` should appear in the customer activity feed. It is not on the allowlist today, so only the all-events view shows it and no customer-facing string was added.
5. Whether to schedule the follow-ups listed under Unverified.
6. The inventory report is removed at the claim (the brief says "clear"), not re-filed under the claiming organisation. Re-filing would keep the device facts visible without waiting for the player's report; removing it leaves nothing filed under the previous organisation. Either is one line; the removal is what ships.

## Review

Author: Claude, in Claude Code, in an isolated worktree (the model is named on the commit and in the pull request). A different vendor's review is required before merge and has not happened. A second Claude session made the second pass in the same worktree. Points worth a second pair of eyes: the ancestor rule in `emergencyContentReadableBy` (is there any writer that stamps a per-screen alert row with an organisation below the screen's own?); the choice to keep the alert when the check cannot run; the name rule for a registered default name.

### Repair round (2026-12-04)

The independent verifier refuted the second pass on one life-safety point: a device-menu unpair clears the screen's organisation but leaves its alert row, so when the same organisation claimed its screen again the claim counted as an owner change and removed that organisation's own live alert row, with no all-clear and no CLEAR audit row. Proven by the verifier on the mocked harness and on the real controller against a throwaway Postgres.

Fix: the claim removes only an alert row raised by an organisation that is neither the claimer nor above it (`tenantId: { notIn: [claimer, ...ancestors] }`, ancestors read before the transaction from the 30 s memo). If the ancestor read fails, no alert row is removed.

Evidence (from `apps/api`):

- RED, controller reverted, new specs in place: `npx jest src/screens/screens.repair-owner-reset.spec.ts` 5 failed, 10 passed (the claimer's own row removed on a bare and on a configured screen, a district row removed, a row removed when the tree is unreadable, the pinned unscoped where).
- GREEN: 15 passed, 15 total.
- Negative control 1, scoping removed (`where: { screenId }`): 4 failed, 11 passed.
- Negative control 2, an unreadable tree falls back to keeping only the claimer's rows: 1 failed, 14 passed.
- Neighbouring suites through `heavy.sh` (`npx jest --maxWorkers=2 src/screens src/tenant-isolation src/sports`): 135 suites passed, 2 skipped (the Postgres-only `*.pg.spec.ts`); 3091 tests passed, 9 skipped.
- `tsc -p tsconfig.build.json --noEmit`: clean. `check-tenant-isolation`: OK (0 unscoped, 137 reviewed-safe). `check-rulebook`: PASS.
- The branch now carries `origin/master` (merged at 1b304d572; no file overlaps this change).
- The five Emergency path E2E specs were not re-run in this round: the change is API-only and those specs run the web bundle against a mocked API, so they cannot exercise it. The previous round's two-engine run (48 passed, 1 engine skip, each) stands, and the pull request's required Chromium and WebKit Emergency path checks run on the merged tree.

Also corrected from the verifier's list: owner decision 2 (five queries, not four), owner decision 3 (the previous owner is recorded in the unpair audit row and on the alert and inventory rows; no schema change needed), and drill steps 6 and 12. Left as follow-ups: the removed alert row's id in the reset audit row and a matching row under the organisation that raised it; the GPIO status lamp state on the screen's config after a move; rate-limiting the manifest's "ignored" warnings for a screen that moved before this change; the playlist delivery view's acknowledgement read by organisation.

