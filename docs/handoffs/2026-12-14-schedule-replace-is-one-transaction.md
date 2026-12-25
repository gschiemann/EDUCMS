# 2026-12-14 — Publishing a rule onto a screen is one transaction

Branch `claude/schedule-replace-is-one-transaction`. Builder handoff to the Lead; nothing merged.

## Root cause

`POST /api/v1/schedules` (`apps/api/src/schedules/schedules.controller.ts`, `create`) made up to six separate autocommitted writes in order:

1. `keepAlwaysOnAsFallback` (demote an always-on rule to the fallback tier),
2. `displaceCompetingActiveSchedules` (switch off the competing active rules),
3. `schedule.deleteMany` (collapse this playlist's earlier rule on the target),
4. `schedule.create`,
5. the `SCHEDULE_CREATED` audit row (best-effort, swallowed on failure),
6. for an Editor under "require approval": `submission.create` + `SUBMISSION_CREATED`.

Any failure at 4 or later left 1–3 committed: the screen had **no active rule** and its same-playlist rule was **deleted**. Separately, because nothing serialised two publishes for one screen, each read the competing rules before the other's insert existed and both stayed on.

The update, toggle and delete handlers already used `$transaction`; create did not.

Second defect: the web dialog decides "nothing is replaced" from lists that may be stale, then posts `mode: 'replace'`; the server switched off whatever it found, including a rule another operator had just made.

## What changed

| File | Change |
|---|---|
| `apps/api/src/schedules/schedules.controller.ts` | `create`: mode validated before any write; steps 1–6 run in one interactive transaction (`lockScheduleTargets` with `lockTimeoutMs: 5000`, which first sets `SET LOCAL lock_timeout`, `timeout 15 s`, `maxWait 5 s`). Audit rows are written with `tx` (load-bearing, no longer swallowed). `notifySync` and reviewer notifications run only after commit. New `confirmedDisplacedScheduleIds` check → 409 `SCHEDULE_DISPLACEMENT_UNCONFIRMED`. A `lock_timeout` maps to 503 `SCHEDULE_TARGET_BUSY`. `routeScheduleThroughReview` split into `stageScheduleForReview(tx, …)` + `notifyReviewers(…)`. The collapse `deleteMany` now also carries `tenantId`. |
| `apps/api/src/schedules/schedule-displacement.ts` | New `previewCompetingDisplacement` (read-only; the SAME candidate read + `shouldDisplace` filter that the window-aware displacement now uses through `selectDisplacedByWindow`, so preview and write cannot drift). New `lockScheduleTargets`. The no-`incoming` path is unchanged. |
| `apps/api/src/schedules/media-publication.service.ts` | Sweep that activates a held publish takes the same lock first. |
| `apps/api/src/submissions/submissions.controller.ts` | Approval takes the same lock for all its targets in one statement before displacing. |
| `apps/api/src/playlists/playlist-distribution.service.ts` | Fleet go-live (`scheduleLive`, non-held branch) takes the same lock first. |
| `apps/api/src/screens/screens.controller.ts` | `DELETE /screens/:id`: schedule delete + screen delete in one transaction (were two writes; a failed screen delete left a live screen with no rules). Added `tenantId` to that `deleteMany`. |
| `apps/api/src/submissions/live-content-gate.ts` | Comment names the renamed method. |
| `packages/api-types/src/index.ts` | `confirmedDisplacedScheduleIds: z.array(Id).max(1000).optional()` on `ScheduleCreateSchema`, documented; `ScheduleDisplacedRule` and `ScheduleDisplacementUnconfirmedBody` types. |
| `apps/api/src/schedules/schedule-replace-is-atomic.postgres.spec.ts` | New, 20 tests, real Postgres. |
| four unit specs in `apps/api/src/schedules/` | In-memory fake gains `$transaction: fn => fn(client)`; nothing else. |

### The 409 contract as implemented

- Field absent → no check (older bundles unchanged).
- Field present (including `[]`) and the publish replaces (live, or held for a playback copy, in replace mode): inside the transaction, after the fallback demotion, under the lock, the server lists the active rules the displacement switches off, **excluding rules of the playlist being published** ("for another playlist") and **excluding always-on rules kept as the fallback** (they keep playing outside the new window). With `replaceAlwaysOn: true` the always-on rule is not kept, so it IS listed. If any listed id is not confirmed: the transaction rolls back (including the demotion), answer `409 { code, message, displaced: [{ id, playlistId, playlistName, screenId, screenGroupId }] }`.
- A held publish (pending playback copy) is checked against what it will switch off when it goes live — the operator consents now; the sweep later acts without asking.
- A draft switches nothing off: any list passes.
- Ids from another tenant are never read: the list is computed from tenant-scoped queries only, so a foreign id neither satisfies a confirmation nor appears in an answer.
- **For the web builder:** the server lists rules of OTHER playlists only, and does not list kept-as-fallback rules. If the dialog sends more ids than that, it still passes (superset is fine).

## The locking and the measurement

Choice: a transaction-scoped advisory lock (`pg_advisory_xact_lock(7310524, hashtext(key))`), one key per screen a go-live can reach (`s:<screenId>`; for a group, `g:<groupId>` plus every member screen), all keys in **one statement in sorted order** (no deadlock between two callers, one round trip). Not `SELECT … FOR UPDATE` on `screens`: that table takes the fleet's heartbeat UPDATE every 25–30 s and a row lock would block it. Not SERIALIZABLE: it needs a retry loop around a handler with external side effects before it, and Supavisor session mode gives no advantage.

Measured on local PostgreSQL 16 (`schedule-replace-is-atomic.postgres.spec.ts`, two concurrent `create` calls for one screen, 25 rounds):

| Code | Rounds ending with two active replacing rules |
|---|---|
| master (separate writes) | **24 / 25** |
| one transaction, **no lock** (lock line commented out, READ COMMITTED) | **24 / 25** |
| one transaction + advisory lock | **0 / 25** |

So the transaction alone does not fix the race; the lock does. Cost of the lock statement (psql `\timing`, inside a transaction): 0.17 ms for one key; 0.4–0.6 ms for 200 keys; `pg_locks` shows 200 advisory locks held during, 0 after COMMIT. In production it is one extra round trip (~70 ms RTT measured in `packages/database/CLAUDE.md`) plus one `screen.findMany` for a group target.

Group publish racing a member-screen publish: the group rule always survives (a screen publish never displaces its group's rule — today's semantics) and the member never ends with more than one active pin (25 rounds, green on both master and fix: that race was not observed to break before either).

Not measured on a real database: the lock on the approval, media-sweep and fleet-distribution doors (they take the same helper; their existing unit specs pass — see numbers below).

## Red then green

Same spec file, `TEMPLATE_COPY_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:5432/<scratch>` after `prisma migrate deploy` (179 migrations applied cleanly from empty):

- master: **11 failed, 9 passed, 20 total, 0 skipped.** Failures: all four rollback cases (competing rule left off + same-playlist rule deleted; always-on left demoted to priority −1; group member pin left off; Editor draft deleted), the race (24/25), four 409 cases, two protected-playlist cases.
- fixed: **20 passed, 20 total, 0 skipped.**

Whole API Jest suite, `TEMPLATE_COPY_TEST_DATABASE_URL` set, `--maxWorkers=2`:

- **Test Suites: 1 failed, 3 skipped, 715 passed (716 of 719). Tests: 12 failed, 56 skipped, 14595 passed (14663).**
- The one failing suite, `src/assets/assets-accept-containers.controller.spec.ts` (12 tests), fails identically on master with this branch stashed — pre-existing, untouched.
- The real-database specs alone (`jest postgres`): 5 suites passed, 1 skipped (`customer-business.postgres`, which needs `CUSTOMER_DOMAIN_TEST_DATABASE_URL`), 73 tests passed.
- The 3 skipped suites in the full run are gated on variables this run did not set; none is in `schedules/`.
- An earlier full run, before the unit fakes were updated, had 7 more failing suites (`TypeError: this.prisma.client.$transaction is not a function`). Four in-memory fakes got a pass-through `$transaction` (`content-approval-gate`, `schedule-dayparting`, `schedule-group-supersession`, `schedule-publish-manifest` specs); their assertions are unchanged. That run also exposed one real slip, now fixed: reviewer notifications read the reviewer list back from the created row instead of carrying it through.

Other gates: `tsc --noEmit -p apps/api/tsconfig.build.json` exit 0; `tsc -p tsconfig.json` (specs included) 465 errors on both master and this branch (pre-existing, none new); `check-tenant-isolation.cjs` 0 unscoped, 0 grandfathered; `check-env-declared.cjs` 0 errors, 0 warnings. No rulebook file touched, so `check-rulebook.cjs` was not run.

## Other writers of `schedule` rows (searched `apps/api/src` for `schedule\.(create|createMany|update|updateMany|delete|deleteMany|upsert)`, nested `schedules: { create… }`, and raw SQL on `schedules`; no nested or raw writes exist)

| Writer | Multi-write can stop halfway and leave a screen without its rule? | Action |
|---|---|---|
| `schedules.controller` `create` | yes | **fixed** |
| `schedules.controller` `update` (PUT) | no — update + toggle audit + go-dark fallback in one tx. `SCHEDULE_UPDATED` audit is best-effort after commit (a missing audit row, not a dark screen) | unchanged, noted |
| `schedules.controller` `toggle`, `remove` | no — one tx incl. audit + fallback | unchanged |
| `submissions.controller` `decide` | no — displacement + activation in one tx; `submission.update` (status) is after it, so a failure there leaves rules live with the submission still PENDING (not dark) | **lock added** |
| `media-publication.service` sweep activation | no — one tx per rule | **lock added** |
| `media-publication.service` `stampCopyFailure` | no — single guarded update; audit best-effort | unchanged |
| `playlist-distribution.service` `scheduleLive` | no — one tx (creates before it stands down) | **lock added** |
| `playlists.controller` `setActive` (+ copy cascade) | no — one tx per tenant; audit best-effort after | unchanged |
| `playlists.controller` per-screen rules (`changeScreenRules`) | no — one tx incl. audit | unchanged |
| `playlists.controller` delete | no — one tx incl. go-dark fallback | unchanged |
| `assets.controller` (delete playlist with asset) | no — one tx incl. fallback | unchanged |
| `screens.controller` re-register/repurpose (drops schedules) | no — one tx | unchanged |
| `screens.controller` `DELETE /screens/:id` | yes — schedules deleted, then screen delete could fail | **fixed** (one tx) |
| `go-dark-fallback.ts` | always runs inside its caller's tx | unchanged |

## Not changed, and why

- **Emergency path.** Nothing under `apps/api/src/emergency`, the player, `apps/player`, manifest or credential code. Alerts ride the tenant's emergency bindings, not `Schedule` rows; a test proves a publish — committed or rolled back — leaves the tenant row (all panic/drill/emergency bindings) and the protected playlist byte-identical.
- **Protected-playlist rules are NOT exempt from displacement — today and after this change.** The brief asked for a test proving "an emergency playlist's rule is never displaced or collapsed by this handler". That is not today's behaviour: `create` has never checked `isProtected`, and a replace-mode publish switches off a protected playlist's active rule on the same screen like any other. Per "keep exactly their current behaviour" I did not change it; the spec pins it (`TODAY a committed replace-mode publish switches a protected playlist's rule off…`) and the 409 now names such a rule, so it can no longer be switched off unseen. A rolled-back publish restores it exactly. Exempting it is a behaviour change on emergency-adjacent content — owner decision below.
- `mediaPublication.prepare` still runs before the transaction (image copies, transcode queueing — slow, external). A rolled-back publish can leave a queued playback-copy job: harmless, idempotent, and the same as a publish refused today.
- No schema change, migration, CI, dependency, baseline or environment-variable change. The spec reuses `TEMPLATE_COPY_TEST_DATABASE_URL`.

## Decisions for the owner

1. **Exempt protected (`isProtected`) playlists' rules from displacement and collapse by an ordinary publish?** Recommendation: yes, in a separate L1 change with a different-vendor review — but note no alert depends on these rows today.
2. **The approval door's `submission.update` runs after its transaction.** Moving it inside is a small follow-up; not a dark-screen risk.
3. **A database constraint for "one active replace-mode always-on rule per screen"** would make the race impossible without the lock, but cannot express window overlap or the group/member relation; not proposed. The advisory lock covers it at ~0.2 ms.
