# District and school tenant alerts stack (2026-12-02)

Branch `claude/district-school-alert-stack`, cut from `origin/master` at `d38ca8853`. Life-safety CHANGE class: a different vendor's review, the owner's go and an on-glass drill before merge. Schema change (three additive columns). Author: Claude Opus 5.5 (Claude Code, workflow agent).

## Situation

A tenant-wide alert lived in one set of columns on the `Tenant` row. A district alert fans out by writing every school's row, so:

- a district alert **replaced** a school's own live alert on that school's row, and the district all-clear then ended the school's incident;
- a school's own alert replaced the district's on its row the same way, and with no precedence a school HOLD could take a district LOCKDOWN off that school's screens;
- nothing ranked two tenant alerts against each other.

EMG-01 (2026-11-21) had already made the all-clear a compare-and-set on the alert's identity, so a district all-clear naming the district's alert left a school that held its own, different alert alone ("a district clear keeps a school's own newer alert"). It covered that one order. A district alert raised over a school's alert still overwrote it, the covered alert was never brought back, and a school ending its own alert under a district alert ended the district's alert on that school's row. Measured on master with the new spec: 15 of its 20 cases fail (Evidence).

## What changed

**The model (`apps/api/src/emergency/tenant-alert-stack.ts`, new, pure).** The row's alert columns stay the alert its screens show, so the manifest, the revision poll, the holds and every status reader read exactly what they read. Three columns are added: `emergencyOriginTenantId` (whose alert is shown), `emergencyDisplaced` (the alerts covered under it, ranked, at most 8) and `emergencyStackRev` (moves on every write; every planned write is a compare-and-set on it). `compareTenantAlerts` is the one precedence: live before drill, then severity (CRITICAL > HIGH > MODERATE > LOW), then incident type (LOCKDOWN > EVACUATE > WEATHER > SECURE > HOLD > MEDICAL > none), then the newer, then the id. `placeTenantAlert`, `removeTenantAlert` and `planTenantClear` are pure and unit-tested. A damaged covered list reads as "covering nothing"; a row whose columns say calm covers nothing.

**Trigger, tenant scope (`emergency.controller.ts`).** The root row is read beside the existing descendant walk, and the walk returns full rows (`collectDescendantTenantRows`), so the two-level case gains no round trip. A new alert from the same origin replaces that origin's alert (an escalation); other origins stack; a live alert ends every drill the tenant holds. The signed OVERRIDE is pushed only to tenants where the new alert is now on the glass (to every tenant if the root read failed); a covered tenant's revision carries the alert it still shows. Each tenant write is a compare-and-set on the row as read (`emergencyStackRev` and the shown alert id), re-planned on a fresh read up to 3 times, the last attempt unconditional (in doubt, the alert goes up). A tenant where the alert turned out to be on top only at commit gets the push then. The response adds `coveredTenantIds`; each tenant's `TRIGGER_EMERGENCY` row says whether the alert is on its glass, what covers it and what it replaced or ended.

**All-clear naming an alert.** The alert is removed wherever it is held, shown or covered. Each tenant is planned as released (nothing left: signed ALL_CLEAR, before the writes, as before), restored (another alert comes back: that alert's signed OVERRIDE after the commit, and the manifest shows it), unchanged (it was covered there: no push) or kept (never held it: EMG-01's kept school, untouched). Per-tenant compare-and-set writes; a write that keeps losing ends nothing and returns the error, with every tenant's revision saying what its row holds. Every tenant that held the alert gets its own `CLEAR_EMERGENCY` row with `change` and `stillShowing`. The response adds `restoredTenantIds`; `keptTenantIds` keeps its EMG-01 meaning. An all-clear with no id clears the whole subtree as before.

**Location-mode schools.** Per-screen rows take a covered tenant-wide alert under the one the tenant shows (`placeAlertUnder`), so a rebooted screen shows the same thing and gets the covered alert back.

**Manifest (`apps/api/src/screens/tenant-emergency-state.ts`).** When a tenant's own alert is active, an ancestor's active alert that strictly outranks it (live/drill, severity, type) is shown instead: one cached ancestor read per hop, only while the tenant's own alert is up. A school therefore cannot take a district-wide alert off its own screens by ending it at its building, which the existing walk already ensured for a calm school.

**`GET /emergency/active`.** Every alert a tenant holds is listed once, at the topmost visible holder, with `onGlass: false` for a covered one so its own operators can end it; the response adds `alertStack: 'on' | 'off'`.

**Web.** The trigger modal's confirm step names each location below the operator's own that holds its own alert, a drill marked as one, and what will happen to it: kept and ranked; a school's drill ended by a live alert; a drill refused while a live alert is up; or, on a server that replaces, replaced. One read of `GET active` per open, no polling, no refetch on focus; a failed read shows nothing and never blocks the trigger; the request sent is unchanged. The overlay and `/panic` label a covered alert "held under a higher alert, not on screens" (`activeAlertLabel`). Strings in en, es, zh.

**Kill switch** `EMERGENCY_ALERT_STACK_DISABLED` (`1 | true | yes`, read per request, subtractive; failure direction closed): one alert per tenant, the newest, and an all-clear looks only at the alert on the screens. Covered alerts stay in the row and come back if it is unset before they are cleared.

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

## Investigation 1 — why the product failed

One alert per tenant row, and the district fan-out writes the school rows. Any second tenant-wide alert aimed at a school, from either level, could only overwrite; the clear then had nothing to restore. EMG-01's identity compare-and-set protected one order (school raises, district clears) by refusing to touch a school holding a different id; it could not protect the school's alert from being overwritten in the first place, and there was no rule for which of two alerts a school's screens should show.

## Investigation 2 — why our system let it through

The test world modelled one alert per tenant, so no spec could express "covered underneath"; the EMG-01 spec pinned the one order that was fixed and none of the others. Precedence was not written down anywhere, so there was nothing for a test to check. The two-tenant matrix exercises authorization, not how alerts from two levels of one organisation interact, and the drill design exercises one alert at a time.

## Risk

- The trigger's dispatch now depends on a read (which tenants the new alert wins). A failed root read pushes to every tenant and the manifest decides; the root read runs beside the descendant walk that master already awaited before its dispatch, so time to glass gains no round trip in the two-level case.
- A covered alert restored by a district all-clear reaches the screen by a signed OVERRIDE and by the manifest. A screen already showing an alert answers an OVERRIDE by re-reading its manifest (`raiseFromSignedPush` raises only from calm), so the manifest decides what stays. With the push channel down the restored alert appears on the next manifest poll.
- A school admin who ends the district's alert at the school while holding a lower alert of its own: the school's row goes to its own alert and gets that alert's push, while the manifest keeps showing the district's (outranking ancestor). The screen keeps the district alert; its revision descriptor names the school's alert until the next change. Same class as a calm school doing this on master (ALL_CLEAR, then the manifest re-inherits).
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

## Drill steps (life-safety)

On bench screens of a test district only (internal organisation, no paying customer under its root), DRILL mode throughout. Two schools A and B under district D, one paired bench screen each, emergency and drill content configured at all three. Film both screens; note the time of each send and of each change on the glass.

0. Check `/api/v1/health/emergency-path` reports the signer chain healthy.
1. As A's admin: Emergency → DRILL → Hold → All screens → type HOLD → send. A shows the Hold drill; B unchanged.
2. As D's admin: Emergency → DRILL → Lockdown. The confirm step lists "School A: Hold (drill)" and says each keeps its own drill. Send. A and B show the Lockdown drill.
3. As D's admin: overlay → End Drill on the district Lockdown. A goes **straight back to the Hold drill** (no flash of normal content); B returns to normal content. Activity: a `CLEAR_EMERGENCY_DRILL` row on D, on A (`change: restored`, still showing Hold) and on B (`released`).
4. As A's admin: End Drill on Hold. A returns to normal content.
5. Reverse order: D drills Hold, then A drills Lockdown. A shows Lockdown, B shows Hold. A ends its Lockdown: A goes back to the district Hold. D ends: both normal.
6. Lower school drill under a district drill: D drills Lockdown, then A drills Hold. A keeps Lockdown; A's overlay lists "Drill: Hold … · held under a higher alert, not on screens". A ends Hold: Lockdown stays on A. D ends: both normal.
7. Push off: repeat steps 1–3 with A's bench screen's real-time channel blocked (block the socket host on the bench router for less than a poll interval). At step 3 the Hold drill comes back on A by the manifest within one poll interval.
8. Kill switch (bench API only, never production): set `EMERGENCY_ALERT_STACK_DISABLED=1`, restart, repeat steps 1–3. At step 3 A goes to normal content (the old behaviour). Unset and restart.
9. Check `/api/v1/health/emergency-path` again.

Live alerts are never triggered from an agent session; a live variant of these steps is the owner's call.

## Owner decisions

1. **Incident-type order** for alerts of equal severity: LOCKDOWN > EVACUATE > WEATHER > SECURE > HOLD > MEDICAL. Every surface sends CRITICAL today, so this order decides in practice (for example a school LOCKDOWN keeps its screens when the district sends WEATHER; the WEATHER comes up there when the LOCKDOWN ends).
2. **A school cannot take a district alert off its own screens** by ending it at its building while it holds a lower alert of its own (the manifest shows the outranking ancestor's alert, as it already did for a calm school). Confirm.
3. Kept from before: a live alert ends every drill it lands on, and a drill is refused while a live alert is up anywhere in the organisation.
4. The roll-forward-after-rollback step above.
5. Whether `/panic` should also name the locations below that hold their own alert before sending.
6. Merge: the owner's go after a different-vendor review and the on-glass drill.

## Review

Not yet reviewed. Needs a different-vendor review of `tenant-alert-stack.ts`; the trigger's tenant branch and the all-clear's named-alert path in `emergency.controller.ts`; `GET active`'s listing; and `screens/tenant-emergency-state.ts`.
