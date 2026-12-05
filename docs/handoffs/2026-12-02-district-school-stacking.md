# District and school tenant alerts stack (2026-12-02)

Branch `claude/district-school-alert-stack`, cut from `origin/master` at `d38ca8853` (master has since moved to `1b304d572`; the branch merges onto it cleanly). Life-safety CHANGE class: a different vendor's review, the owner's go and an on-glass drill before merge. Schema change (three additive columns). Author: Claude Opus 5.5 (Claude Code, workflow agent).

## Situation

A tenant-wide alert lived in one set of columns on the `Tenant` row. A district alert fans out by writing every school's row, so:

- a district alert **replaced** a school's own live alert on that school's row, and the district all-clear then ended the school's incident;
- a school's own alert replaced the district's on its row the same way, and with no precedence a school HOLD could take a district LOCKDOWN off that school's screens;
- nothing ranked two tenant alerts against each other.

EMG-01 (2026-11-21) had already made the all-clear a compare-and-set on the alert's identity, so a district all-clear naming the district's alert left a school that held its own, different alert alone ("a district clear keeps a school's own newer alert"). It covered that one order. A district alert raised over a school's alert still overwrote it, the covered alert was never brought back, and a school ending its own alert under a district alert ended the district's alert on that school's row. Measured on master with the new spec: 15 of its 20 cases fail (Evidence).

## What changed

**The model (`apps/api/src/emergency/tenant-alert-stack.ts`, new, pure).** The row's alert columns stay the alert its screens show, so the manifest, the revision poll, the holds and every status reader read exactly what they read. Three columns are added: `emergencyOriginTenantId` (whose alert is shown), `emergencyDisplaced` (the alerts covered under it, ranked, at most 8) and `emergencyStackRev` (moves on every write; every planned write is a compare-and-set on it). `compareTenantAlerts` is the one precedence: live before drill, then severity (CRITICAL > HIGH > MODERATE > LOW), then incident type (LOCKDOWN > EVACUATE > WEATHER > SECURE > HOLD > MEDICAL > none), then the newer, then the id. `placeTenantAlert`, `removeTenantAlert` and `planTenantClear` are pure and unit-tested. A damaged covered list reads as "covering nothing"; a row whose columns say calm covers nothing.

**Trigger, tenant scope (`emergency.controller.ts`).** The walk returns full rows, the root's own row with its first level (`collectSubtreeTenantRows`; one query per level, as on master, and no separate read), so the dispatch waits for nothing but the walk. A new alert from the same origin replaces that origin's alert (an escalation); other origins stack; a live alert ends every drill the tenant holds. The signed OVERRIDE is pushed only to tenants where the new alert is now on the glass (to every tenant if the walk did not return the root's row, and always for an alert nothing can outrank); a covered tenant's revision carries the alert it still shows. Each tenant write is a compare-and-set on the row as read (`emergencyStackRev` and the shown alert id), re-planned on a fresh read up to 3 times, the last attempt unconditional (in doubt, the alert goes up). A tenant where the alert turned out to be on top only at commit gets the push then. The response adds `coveredTenantIds`; each tenant's `TRIGGER_EMERGENCY` row says whether the alert is on its glass, what covers it and what it replaced or ended.

**All-clear naming an alert.** The alert is removed wherever it is held, shown or covered. Each tenant is planned as released (nothing left: signed ALL_CLEAR, before the writes, as before), restored (another alert comes back: that alert's signed OVERRIDE after the commit, and the manifest shows it), unchanged (it was covered there: no push) or kept (never held it: EMG-01's kept school, untouched). Per-tenant compare-and-set writes; a write that keeps losing ends nothing and returns the error, with every tenant's revision saying what its row holds. Every tenant that held the alert gets its own `CLEAR_EMERGENCY` row with `change` and `stillShowing`. The response adds `restoredTenantIds`; `keptTenantIds` keeps its EMG-01 meaning. An all-clear with no id clears the whole subtree as before.

**Location-mode schools.** Per-screen rows take a covered tenant-wide alert under the one the tenant shows (`placeAlertUnder`), so a rebooted screen shows the same thing and gets the covered alert back.

**Manifest (`apps/api/src/screens/tenant-emergency-state.ts`).** When a tenant's own alert is active, an ancestor's active alert that strictly outranks it (live/drill, severity, type) is shown instead: one cached ancestor read per hop, only while the tenant's own alert is up. A school therefore cannot take a district-wide alert off its own screens by ending it at its building, which the existing walk already ensured for a calm school.

**Push follows the manifest (repair round).** `glassAlertSource` (`tenant-alert-stack.ts`) is the one rule for which alert a tenant's screens show given its own row and its ancestors' rows: a calm tenant inherits the nearest ancestor alert; a tenant with its own alert shows an ancestor alert only when that outranks it; with the kill switch the tenant's own alert always shows. The manifest (`resolveTenantEmergencyState`) and the controller (`glassAlertFor`) both call it. The trigger and the named all-clear read the scope's ancestors through the manifest's cache (`readAncestorAlertChain`, bounded by `ancestorReadBudgetMs`, 500 ms), and so a tenant whose manifest shows an ancestor's alert gets neither the lower alert's push nor an all-clear; its revision describes the ancestor's alert. A school that kept its own alert while a district alert showed over it, and whose screens get that alert back when the district's ends, gets that alert's signed OVERRIDE and a `CLEAR_EMERGENCY` row (`change: restored`).

**`GET /emergency/active`.** Every alert a tenant holds is listed once, at the topmost visible holder, with `onGlass: false` for a covered one so its own operators can end it; the response adds `alertStack: 'on' | 'off'`.

**Web.** The trigger modal's confirm step names each location below the operator's own that holds its own alert, a drill marked as one, and what will happen to it: kept and ranked; a school's drill ended by a live alert; a drill refused while a live alert is up; or, on a server that replaces, replaced. One read of `GET active` per open, no polling, no refetch on focus; a failed read shows nothing and never blocks the trigger; the request sent is unchanged. The overlay and `/panic` label a covered alert "held under a higher alert, not on screens" (`activeAlertLabel`). Strings in en, es, zh.

**Kill switch** `EMERGENCY_ALERT_STACK_DISABLED` (`1 | true | yes`, read per request, subtractive; failure direction closed): one alert per tenant, the newest, and an all-clear looks only at the alert on the screens; the manifest shows a tenant's own alert whenever one is up and inherits only onto a calm tenant, as before (repair round), and the push follows the same rule. Covered alerts stay in the row and come back if it is unset before they are cleared.

**Schema.** Migration `20261202120000_tenant_emergency_alert_stack`: one `ALTER` with `ADD COLUMN IF NOT EXISTS`, two nullable columns and one `INTEGER NOT NULL DEFAULT 0`, `lock_timeout = '5s'`. Existing rows read "origin unknown, covering nothing, revision 0".

**Docs.** `apps/api/src/emergency/CLAUDE.md` ("District and school alerts stack"), `packages/database/CLAUDE.md` (Tenant row), `CHANGELOG.md`, `docs/ENVIRONMENT.md` and `.env.example` regenerated.

Existing specs adapted where behaviour changed on purpose (each explained in the first commit's message): `emergency.alert-identity.spec.ts`, `device-messages-rev.writers.spec.ts` (six writers), `screens.emergency-rev-confirmation.spec.ts` (hold point). The lazy/transactional write helper moved from the EMG-01 spec into `emergency.targeting.world.ts`; the world now honours `emergencyStackRev`, `{ increment }` and JSON nulls.

## Evidence

All commands run in the worktree on the branch rebased onto `d38ca8853`. Numbers as printed.

- **Red on master (API).** The new spec against master's controller, manifest resolver, `alert-stack.ts` and `tenant-hierarchy.ts` (`git checkout origin/master -- <those four>`, `npx jest src/emergency/emergency.district-school-stack.spec.ts`): **15 failed, 5 passed, 20 total**. The 5 that pass on master are regression guards of behaviour master already had, by design: EMG-01's "district HOLD, school LOCKDOWN, district clears first", the three live-versus-drill cases and the kill switch (master behaviour). Restored with `git checkout HEAD -- <same four>`.
- **Red on master (web).** `EmergencyTriggerModal.other-alerts.test.tsx` with master's `EmergencyTriggerModal.tsx`: **7 failed, 7 total**. The new `activeAlertLabel` case before the label change: **1 failed** (received the label without "held under a higher alert").
- **Green.** `npx jest src/emergency/emergency.district-school-stack.spec.ts src/emergency/tenant-alert-stack.spec.ts src/emergency/emergency.alert-identity.spec.ts src/emergency/alert-stack.spec.ts` → **4 suites, 105 passed**. Web: `emergency-target.test.ts` **20 passed**; `EmergencyTriggerModal.other-alerts.test.tsx` **7 passed**.
- **Negative controls** (each mutation applied alone, the two stack specs run, the file restored byte for byte; 45 tests):
  - HOLD ranked above LOCKDOWN in `TENANT_ALERT_TYPE_RANK`: **19 failed**;
  - the pure model dropping everything held when a new alert lands: **18 failed**;
  - no restore push after a district all-clear: **3 failed**;
  - trigger writes without the compare-and-set: **1 failed** (the read-to-commit race);
  - the manifest ignoring an outranking ancestor: **1 failed**;
  - `GET active` listing only the shown alert: **1 failed**;
  - web: an absent `onGlass` treated as covered: **4 failed** of 20 in `emergency-target.test.ts`.
- **Real Postgres 16** (throwaway local cluster, removed afterwards). Master's schema via `prisma db push`, then the migration applied twice: the second run skips each column with a NOTICE; `prisma migrate diff --from-url <db> --to-schema-datamodel prisma/schema.prisma` → "This is an empty migration." The compare-and-set as the controller writes it, with the repository's Prisma client: **12 passed, 0 failed** — guarded `update` on a fresh read commits and moves the revision; a stale revision, or the right revision with another shown alert id, throws P2025 (what `isRecordNotFound` matches); a `$transaction` holding one stale guarded write rolls back the other tenant's write and the audit row; `Prisma.DbNull` writes SQL NULL; the covered list keeps its ranking; `updateMany` with `{ increment: 1 }` moves every row.
- **Wider suites.** `heavy.sh npx jest src/emergency src/screens src/tenants src/realtime --silent` → **159 suites, 2709 passed**. Web: `npx jest src/lib/__tests__/emergency-target.test.ts src/components/emergency/__tests__ src/components/layout/__tests__ src/app/panic` → **26 suites, 366 passed**.
- **Types.** `npx tsc --noEmit -p tsconfig.build.json` (API) exit 0. `next build` (with `NEXT_PUBLIC_API_URL=http://api.invalid/api/v1`) ran TypeScript and finished clean.
- **Gates.** `generate-env-docs.cjs --check` ok (docs and `.env.example`); `check-env-declared.cjs` 0 errors; `check-tenant-isolation.cjs` 0 unscoped; `check-i18n-parity.cjs` OK (7704 keys); `check-inset-serialization.cjs` 0 confirmed; `check-request-budget.cjs` OK; `check-mobile-perf.cjs` OK; `check-schema-has-migration.cjs` OK (migration ships); `check-rulebook.cjs` OK. `eslint` on the changed web files: no errors.
- **Browser, prebuilt production server** (`E2E_PREBUILT=1`, `E2E_PORT=3421`; Chromium headless shell 1243, WebKit 2272):
  - `tests/e2e/emergency-district-stack.spec.ts` (new): **4 passed** (2 per engine) — the confirm step names both schools and changes its words with LIVE / DRILL, the drill goes out with exactly the arguments it always had; the overlay labels the covered drill and ending it names exactly that alert.
  - The five Emergency path specs (`emergency-path`, `emergency-drill-paint-proof`, `emergency-instant-board`, `player-native-dual-video`, `player-offline-lazy-renderer`): **96 passed, 2 skipped** (48 per engine). The two skips are the specs' own engine guards on master (a `fixme` on Chromium in the paint-proof spec, an offline service-worker case WebKit cannot run in this harness).

- **Repair round** (on `ee61f8543`; logs in the scratch directory `queue/district-school-stacking/r3/`):
  - **Red:** the four new cases in `emergency.district-school-stack.spec.ts` (section 7: the school ends the district LOCKDOWN at its building with its own HOLD, and with nothing of its own; a later lower school SECURE; section 8: kill switch, district first) against the round-2 controller, `tenant-emergency-state.ts` and `tenant-alert-stack.ts` (`git checkout ee61f8543 -- <three files>`): **4 failed, 19 passed, 23 total**. Observed on the round-2 code: the school got `OVERRIDE:hold` while its manifest said LOCKDOWN; the calm school got `ALL_CLEAR` and an inactive revision; with the kill switch the manifest said LOCKDOWN while the row and push said HOLD.
  - **Green:** `npx jest src/emergency/emergency.district-school-stack.spec.ts src/emergency/tenant-alert-stack.spec.ts src/emergency/emergency.alert-identity.spec.ts src/emergency/alert-stack.spec.ts src/screens/screens.emergency-rev-confirmation.spec.ts` → **5 suites, 125 passed**.
  - **Negative controls** (each alone on the two stack specs, 51 tests, files restored byte for byte): the push ignoring ancestors → **3 failed**; the manifest ignoring the kill switch → **1 failed**; a kept school never handed back → **1 failed**; `glassAlertSource` ignoring the kill switch → **2 failed**.
  - **Wider:** `npx jest src/emergency src/screens src/tenants src/realtime --silent` → **159 suites, 2715 passed**; API `tsc -p tsconfig.build.json` exit 0; `generate-env-docs --check`, `check-env-declared` (0 errors), `check-tenant-isolation` (0 unscoped), `check-rulebook`, `check-schema-has-migration` OK.
  - **E2E** on a fresh prebuilt production server: see Review.

- **Repair round 3** (on `5514718d6` merged with master; round-2 verdict: refuted on two items):
  - **Trigger to the school's signed OVERRIDE, in-memory world, 5 runs each, ms.** District row read hanging (2 s): before **501.1, 503.0, 500.1, 501.1** (first run 886.4) for a school HOLD and **501.2, 503.9, 501.1, 501.1, 500.9** for a school LOCKDOWN; after **0.2 to 0.4** (HOLD) and **0.1 to 0.4** (LOCKDOWN). District read throwing: 0.2 before, 0.1 to 0.3 after. District read healthy: 0.2 to 0.4 (first run 9.3) before, 0.1 to 0.3 (first run 3.0) after. The school's own row read hanging (2 s): before **2000 to 2011** for both (the dispatch waited for it, unbounded); after **0.1 to 0.3** (that read no longer exists; the row comes with the walk).
  - **New specs** (`emergency.district-school-stack.spec.ts` section 10, 13 cases; `tenant-alert-stack.spec.ts` 2; `tenant-hierarchy.spec.ts` 4): the district read throws or hangs and a school trigger still sends its signed OVERRIDE well inside the budget; a top-rank alert reads no ancestor; the walk not returning the root's row sends to every tenant and then the higher alert; dispatch then correct; a fresh read after the commit when an ancestor's alert held the push back; a school all-clear with the district read throwing or hanging still goes out inside the budget, never touches the district's row, and the manifest keeps the district's alert; the revision says so once the read answers.
  - **Negative controls** (each alone, the two stack specs, 65 tests at the time, the controller restored byte for byte):
    - an unknown ancestor read withholds the trigger's push (`push = placed.wins && !glass.fromAncestor && glass.known`, the round-2 survivor): **4 failed**;
    - an unknown ancestor read withholds the all-clear before its dispatch: **1 failed**;
    - the top-rank shortcut removed: **1 failed**;
    - the dispatch waits for the ancestor read again: **3 failed**;
    - no corrective push: **2 failed**;
    - the read after the commit served from the cache: **1 failed**;
    - a root row the walk did not return no longer sends to every tenant: **1 failed** (case added for it).
  - **Green:** `npx jest src/emergency src/screens src/tenants src/realtime --silent` → **159 suites, 2734 passed**. API `tsc -p tsconfig.build.json` exit 0. `check-tenant-isolation` 0 unscoped, `check-rulebook` PASS, `check-schema-has-migration` OK, `generate-env-docs --check` ok, `check-env-declared` 0 errors. No variable added; no web or player code changed, so the browser specs were not re-run.

## Investigation 1 — why the product failed

One alert per tenant row, and the district fan-out writes the school rows. Any second tenant-wide alert aimed at a school, from either level, could only overwrite; the clear then had nothing to restore. EMG-01's identity compare-and-set protected one order (school raises, district clears) by refusing to touch a school holding a different id; it could not protect the school's alert from being overwritten in the first place, and there was no rule for which of two alerts a school's screens should show.

## Investigation 2 — why our system let it through

The test world modelled one alert per tenant, so no spec could express "covered underneath"; the EMG-01 spec pinned the one order that was fixed and none of the others. Precedence was not written down anywhere, so there was nothing for a test to check. The two-tenant matrix exercises authorization, not how alerts from two levels of one organisation interact, and the drill design exercises one alert at a time.

## Risk

- The trigger's dispatch depends on what the walk read (which tenants the new alert wins), and on nothing else: the root's row comes back with the walk's first level, in the walk master already awaited before its dispatch. If the walk does not return the root's row the push goes to every tenant and is corrected after the commit.
- A covered alert restored by a district all-clear reaches the screen by a signed OVERRIDE and by the manifest. A screen already showing an alert answers an OVERRIDE by re-reading its manifest (`raiseFromSignedPush` raises only from calm), so the manifest decides what stays. With the push channel down the restored alert appears on the next manifest poll.
- A school admin who ends the district's alert at the school: the alert comes out of the school's row, but the manifest keeps showing it (an outranking ancestor alert, or inheritance onto a calm school). Since the repair round the push follows the manifest: the school gets neither the lower alert's push nor an all-clear, its revision describes the district alert, and its `CLEAR_EMERGENCY` row records `onScreensFromAbove`. The school's later, lower trigger in that state is not pushed either (its row records `shownOnGlass: false` and the alert that covers it).
- A trigger never waits for the scope's ancestors (round 3). A live alert at the top severity and type reads none. Any other alert uses the ancestors' rows only if they are already known when the walk ends (the manifest's 2 s cache, or the read's answer); otherwise it is pushed at once and, after the commit, a tenant whose manifest shows a higher alert gets that alert's signed OVERRIDE and revision. In that case a lower alert's board can be on a screen until the player's manifest re-read or the corrective push lands. It needs all of: the higher alert on an ancestor's row only (the school ended it at its building, or was attached after it was raised), a lower school alert, and a cold cache.
- An all-clear still waits for the ancestors before its dispatch, bounded at 500 ms (`ancestorReadBudgetMs`): a later release, never a later alert. Past the budget it goes out as if there were none; the manifest decides on the screen. A district (no parent) reads nothing.
- Manifest cost: one cached ancestor read per hop, only while a tenant's own alert is active.
- An all-clear that loses its compare-and-set three times returns an error and ends nothing (the operator retries); a trigger never fails that way.
- A row holds at most 8 covered alerts; past that the lowest-ranked is dropped and named in the trigger's audit row.

## Rollback

Revert the PR, or redeploy the previous build: the migration is additive and the previous build ignores the three columns. **Rolling forward after a rollback** during which tenant alerts were raised or cleared: the previous build does not maintain the new columns. A row it cleared covers nothing (calm columns cover nothing), but a row it wrote a new alert onto keeps whatever covered list and origin it had before. Before rolling forward, the owner resets the new columns where no alert is meant to be covered (`emergency_displaced` and `emergency_origin_tenant_id` to NULL); that is a production write and the owner's step. Alternatively set `EMERGENCY_ALERT_STACK_DISABLED=1` before the roll-forward and unset it once the alerts of that window are cleared.

## Unverified

- No on-glass drill yet (steps below). No player or APK code changed; the player's handling of an OVERRIDE while an alert is up (a manifest re-read) is relied on from code and the existing Emergency path specs, not re-tested on hardware.
- The controller has not run end to end against Postgres: the specs drive it on the in-memory world; the database mechanics it relies on (the guarded `update`, the batch rollback, `{ increment }`, `DbNull`, the migration) were proved separately against Postgres 16 (Evidence).
- `/panic` has no confirm step (hold to trigger), so it does not name the locations below before sending; it does label a covered alert in its list.
- Not deployed; CI not run on the branch.
- Round 3 latency numbers are from the in-memory world (Evidence), not the real pooler. The walk's first query now carries `OR: [{ id }, { parentId, archivedAt: null }]`; its plan and cost on production Postgres were not measured (both branches are indexed: the primary key and `(parentId, archivedAt)`).
- The duration of the lower board on glass in the dispatch-then-correct case was not measured on a screen.

## Drill steps (life-safety)

On bench screens of a test district only (internal organisation, no paying customer under its root), DRILL mode throughout. Two schools A and B under district D, one paired bench screen each, emergency and drill content configured at all three. Film both screens; note the time of each send and of each change on the glass.

0. Check `/api/v1/health/emergency-path` reports the signer chain healthy.
1. As A's admin: Emergency → DRILL → Hold → All screens → type HOLD → send. A shows the Hold drill; B unchanged.
2. As D's admin: Emergency → DRILL → Lockdown. The confirm step lists "School A: Hold (drill)" and says each keeps its own drill. Send. A and B show the Lockdown drill.
3. As D's admin: overlay → End Drill on the district Lockdown. A goes **straight back to the Hold drill** (no flash of normal content); B returns to normal content. Activity: a `CLEAR_EMERGENCY_DRILL` row on D, on A (`change: restored`, still showing Hold) and on B (`released`).
4. As A's admin: End Drill on Hold. A returns to normal content.
5. Reverse order: D drills Hold, then A drills Lockdown. A shows Lockdown, B shows Hold. A ends its Lockdown: A goes back to the district Hold. D ends: both normal.
6. Lower school drill under a district drill: D drills Lockdown, then A drills Hold. A keeps Lockdown; A's overlay lists "Drill: Hold … · held under a higher alert, not on screens". A ends Hold: Lockdown stays on A. D ends: both normal.
6a. A school ending the district's alert at its own building: D drills Lockdown, A drills Hold, then A's admin ends the district Lockdown at A (End Drill on it from A's overlay). A keeps showing the Lockdown drill with no flash of the Hold drill or of normal content. D ends the Lockdown: A goes to its Hold drill (the signed push arrives; time it). A ends Hold.
7. Push off: repeat steps 1–3 with A's bench screen's real-time channel blocked (block the socket host on the bench router for less than a poll interval). At step 3 the Hold drill comes back on A by the manifest within one poll interval.
8. Kill switch (bench API only, never production): set `EMERGENCY_ALERT_STACK_DISABLED=1`, restart, repeat steps 1–3. At step 3 A goes to normal content (the old behaviour). Then D drills Lockdown and A drills Hold: A shows the Hold drill and stays on it (no flip back to Lockdown on the next poll). End both. Unset and restart.
9. Check `/api/v1/health/emergency-path` again.

Live alerts are never triggered from an agent session; a live variant of these steps is the owner's call.

## Owner decisions

1. **Incident-type order** for alerts of equal severity: LOCKDOWN > EVACUATE > WEATHER > SECURE > HOLD > MEDICAL. Every surface sends CRITICAL today, so this order decides in practice (for example a school LOCKDOWN keeps its screens when the district sends WEATHER; the WEATHER comes up there when the LOCKDOWN ends).
2. **A school cannot take a district alert off its own screens** by ending it at its building while it holds a lower alert of its own (the manifest shows the outranking ancestor's alert, as it already did for a calm school). Today such an all-clear still takes the alert out of the school's row and writes its row; the screens, the push and the revision keep the district's alert until the district ends it. Confirm, or choose instead that the server refuses an all-clear at a school for an alert raised above it.
3. Kept from before: a live alert ends every drill it lands on, and a drill is refused while a live alert is up anywhere in the organisation.
4. The roll-forward-after-rollback step above.
5. Whether `/panic` should also name the locations below that hold their own alert before sending.
6. Merge: the owner's go after a different-vendor review and the on-glass drill.

## Review

**Round 1 verifier (same vendor, independent session): refuted** with two life-safety defects, both reproduced through the real controller and manifest, both fixed in the repair round:

1. *Push and manifest disagreed when a school ended the district alert at its own building* (district LOCKDOWN, school HOLD, school ends the LOCKDOWN at the school: the school got a signed `OVERRIDE` for HOLD and a HOLD revision while its manifest showed LOCKDOWN; a later lower school trigger in that state was pushed the same way). Fixed by one rule for both sides (`glassAlertSource`) and the scope's ancestors read before the dispatch: a tenant whose manifest shows an ancestor's alert gets no lower push and no all-clear, and its revision describes that alert. Also covers the verifier's should-fix: a calm school ending the district alert at its building no longer gets an ALL_CLEAR. Spec section 7 now asserts the pushes and the revision, not only the manifest.
2. *The kill switch did not restore the old behaviour* (with `EMERGENCY_ALERT_STACK_DISABLED=1`, district LOCKDOWN then school HOLD: row and push HOLD, manifest LOCKDOWN). Fixed: with the switch on, the manifest shows a tenant's own alert whenever one is up and inherits only onto a calm tenant, as on master; new kill-switch case for the district-first order.

Found while proving fix 1: once the district ended its alert, a school that had kept its own alert under the district's (its own row never held the district's) got no push of its own alert; now it gets that alert's signed OVERRIDE and a `CLEAR_EMERGENCY` row.

Repair-round E2E, fresh `next build` (`NEXT_PUBLIC_API_URL=http://api.invalid/api/v1`), prebuilt server on port 3421, Chromium headless shell 1243 and WebKit 2272: the five Emergency path specs plus `emergency-district-stack.spec.ts` → **100 passed, 2 skipped** (the same two engine guards as before). No web code changed in the repair round.

Owner decision 1 in practice: with every surface sending CRITICAL, a district live EVACUATE does not reach the screens of a school holding its own live LOCKDOWN (LOCKDOWN outranks EVACUATE); the confirm step names that school before sending, but the evacuation is not on its glass until the LOCKDOWN ends.

Still needed: a different-vendor review of `tenant-alert-stack.ts` (`compareTenantAlerts`, `glassAlertSource`), the trigger's tenant branch and the named all-clear path in `emergency.controller.ts` (`glassAlertFor`, `keptButHandedBack`), `GET active`, and `screens/tenant-emergency-state.ts`; then the on-glass drill and the owner's go.

**Round 2 verifier (same vendor, independent session): refuted** on two items, both addressed in round 3:

1. *The fail direction of the push suppression was untested* (a mutation that withheld a school's own push whenever the ancestor read was unknown passed all 51 stack tests). Section 10 of the stack spec now fails under it (4 cases), and under the all-clear equivalent.
2. *Every tenant trigger with a parent waited up to 500 ms on the ancestor read before its signed dispatch.* The trigger no longer waits on any read but the walk: a top-rank live alert reads no ancestor, and any other alert is dispatched with what is already known and corrected after the commit (numbers in Evidence).

Round-2 should-fix items: the ancestors are read again past the cache after the commit when an ancestor's alert held a push back, and the push and revision follow the answer (done); the measured worst case replaces "unmeasured" (done); a unit case pins the tie rule beside `tenantAlertCanBeOutranked` (done).

Left open after round 3:

- **Follow-up, not built:** no audit row for the corrective push. A trigger's `TRIGGER_EMERGENCY` row is written in the commit with what was known then. When the correction happens after the commit (the ancestors' answer arrived later), that tenant's row says `shownOnGlass: true` although a higher alert is on its glass; the response's `coveredTenantIds` and the revision are right. A follow-up row for the correction is not written.
- The corrective push goes out after the commit, not as soon as the ancestors' read answers.
- The all-clear's bounded wait on the ancestors before its dispatch is unchanged.

**Round 3 verifier: not refuted, no must-fix.** Three should-fix items applied afterwards:

1. *A failed fresh read after the commit kept the cached ancestor rows, so a stale cached district alert could keep a school's alert unpushed.* The failed read is now "not known" and the push goes out. New case (cached district LOCKDOWN, district row calm, its read throwing, school SECURE): **1 failed** on the code before, green after.
2. *The post-commit revision moves and the second cache invalidation waited behind the ancestors' read.* The invalidation now runs first after the commit, the revisions move at once from what is known, and move again only if the read changes the answer. No spec pins the order. Latency probe re-run: unchanged (under 1 ms in every case, first run 3 ms).
3. *The `!canBeOutranked ||` clause in the pushed filter.* Deleted. A case can tell it apart (a school holding an equal top-rank alert raised later), and there the clause sent a push the school's manifest does not show and then corrected it; without it the school keeps its own alert with no push. The new case fails (**1 failed**) with the clause put back. Everywhere else the decision already sends a top-rank alert to every tenant from the walk's rows.

Suites after these: the 8 emergency suites → **225 passed**; `src/emergency src/screens src/tenants src/realtime` → **159 suites, 2736 passed**; `tsc -p tsconfig.build.json` exit 0; `check-tenant-isolation` 0 unscoped; `check-rulebook` PASS.

