# POS sync: retry a failed connection, stop on rejected credentials

Date: 2026-12-05 · Branch: `claude/pos-sync-retry` · Model: Claude Fable 5.2 (Claude Code)

## Situation

One failed catalog sync set a POS connection to `ERROR`, and the scheduled sync selected only `ACTIVE` connections. Nothing automatic brought the connection back, so menu prices stopped following the POS until someone pressed Sync now.

## What changed

- `apps/api/src/pos/pos-sync-retry.ts` (new): the backoff schedule, the retry-due test, the classification of a provider error, the reconnect reason, the kill switch read.
- `apps/api/src/pos/pos-sync.cron.ts`: the hourly run and `runAll` select `ACTIVE` and `ERROR`. An `ERROR` connection is only considered on the hourly run and only when its backoff has elapsed. `runAll` is an explicit run and does not wait for the backoff.
- `apps/api/src/pos/pos.service.ts`: a catalog fetch the provider answers with 401 or 403 gets one token refresh and one more fetch where the provider supports refresh. If that does not help, the connection is marked `EXPIRED` with a reason that asks the customer to reconnect. Everything else still leaves `ERROR`. A successful sync sets `ACTIVE` and a null reason, as before.
- `POS_ERROR_RETRY_DISABLED` declared in `apps/api/src/config/env-schema.ts`; `docs/ENVIRONMENT.md` and `.env.example` regenerated, plus a hand-kept row.

No schema change. Every Prisma write keeps `tenantId` in its `where`.

## Backoff

Measured from the last successful sync (or the creation time if the connection never synced). The last attempt is the row's `updatedAt`, which every failure rewrites. Compared in whole clock hours.

| Failing for | Retried |
|---|---|
| under 6 h | every hourly run |
| 6 h to 24 h | every 3 h |
| over 24 h | every 6 h, with no end |

The healthy cadence is hourly (Toast: a five-minute metadata check). A failed connection is never polled faster than hourly, Toast included; a failed Toast connection gets a full sync instead of the metadata check, because that check compares against `lastSyncedAt` and would not clear every failure.

## Not retried

`EXPIRED` (set here on rejected credentials), `REVOKED` and `PENDING` are not polled. A token refresh that fails for a transient reason (5xx, network) leaves `ERROR`, so the next attempt can complete it. A refresh the provider refuses (400 / 401 / 403) leaves `EXPIRED`.

The status is read from the provider module's error text (`... failed: 401 ...`, `... failed (401).`, `... failed for <name> (403).`). Only the number directly after "failed" is read.

## Kill switch and failure direction

`POS_ERROR_RETRY_DISABLED=1` polls `ACTIVE` connections only, the behaviour before this change. `POS_CRON_DISABLED=1` still stops the whole cron. Failure direction: open. When a retry cannot run, the connection stays in `ERROR` with its reason on the POS settings card, boards keep the last synced prices, and Sync now still works.

The `EXPIRED` classification and the refresh-on-rejection are not behind the switch. With the switch set, neither `ERROR` nor `EXPIRED` is polled.

## Evidence

- `apps/api/src/pos/pos-sync.cron.spec.ts` and `apps/api/src/pos/pos-sync-recovery.spec.ts`: 12 of the new tests failed on the unchanged code and pass with the change.
- `jest src/pos src/integrations src/config`: 28 suites, 427 tests passed.
- `tsc -p tsconfig.build.json --noEmit`, `check-tenant-isolation.cjs` (0 unscoped), `check-env-declared.cjs`, `generate-env-docs.cjs --check`, `check-rulebook.cjs`: all pass locally. CI has not run; the branch is not pushed.

## Not verified

- No run against a real provider or the deployed API. The error-text patterns were read from the provider modules, not observed from live 401 / 403 responses.
- Square, Clover and Lightspeed answer a rejected refresh token with 400 or 401 by their documentation; not exercised here.

## Left for a follow-up

- A provider-bound menu still resolves only `ACTIVE` connections (`apps/api/src/pos/menu.service.ts`, `listMenuItems` in `pos.service.ts`), so a board bound by provider shows its authored text while the connection is in `ERROR` or `EXPIRED`.
- Nobody is notified when a connection fails or expires; the only signal is the status reason on the POS settings card. The reason is server-written English and is not translated.
- A healthy Toast connection whose five-minute metadata check is rejected stays `ACTIVE` and keeps checking every five minutes; that path only logs.
- A decrypt failure stays `ERROR` and is retried on the backoff. It costs no provider call, and it clears by itself if the cause was a key configuration fault.
- The POS settings card shows `EXPIRED` with the generic blocked pill; there is no dedicated Reconnect button beyond disconnect and connect.

## Rollback

Set `POS_ERROR_RETRY_DISABLED=1`, or revert the commit. No data migration either way. A connection already marked `EXPIRED` returns to `ACTIVE` on a reconnect or a successful Sync now.
