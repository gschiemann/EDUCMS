# The device throttle bucket (2026-11-27, rewritten 2026-12-04)

**Status.** Branch `claude/realtime-unpaired-scope`. Not on `master`, not deployed: everything here is unverified on the fleet. This file records one change: how the per-device rate-limit bucket is keyed. Everything else on the branch (who may hold a screen's credential, and when) is in `docs/handoffs/2026-12-02-device-credential-scope.md`, which is the current record for it. Detailed review notes and follow-up items are held outside this public repository.

Model: Claude Fable 5.2, Claude Code cloud session, dispatched by a workflow script as the author. Corrected on 2026-12-02 and rewritten in neutral form on 2026-12-04 by Claude Opus 5.5 (Claude Code cloud session).

## Situation

The global limiter (`ClientIpThrottlerGuard`, 600 a minute per handler, keyed on the client address) moves a request onto a per-device key on the routes listed in `DEVICE_THROTTLE_ROUTES` when the request carries a validly signed device token. That key was the token's subject alone, so every signed token for one screen counted in one bucket.

## What changed

`deviceThrottleTracker` (`apps/api/src/security/device-throttle-key.ts`) now returns `dev:<screenId>|e<ep>|<class>`, read from the verified payload:

- `p`: the token carries a tenant claim (issued to a paired screen);
- `n`: no tenant claim (issued while unpaired);
- `b`: temporary, decided by `isUnprovenDeviceClaim`, the same predicate the shared admission uses.

A revocation and a rotation both move the epoch, so a retired credential lands in a bucket of its own. `verifiedDeviceSubject` (used by the status-poll floor) still returns the subject only.

Properties, each held by a test:

- It only splits a bucket. A screen's requests on one credential land in one bucket with the same ceiling as before, so no request that was admitted before is refused now.
- Each other token keeps the same ceiling in its own bucket (300 admitted, the next 20 refused; on the hardware-button route 30 admitted, the next 5 refused).
- Two tokens of the same class and epoch share one bucket; a renewal inside the rotation window is not a second bucket.
- Routes not in the list, and requests with no valid device token, keep the address key exactly as before.

Why it matters for alerts: a screen's own `emergency-rev`, `manifest` and hardware-input requests are the polling backstop, and they now count only against the screen's own credential.

## Evidence

| Run | Command (from `apps/api`, through the machine lock) | Result |
|---|---|---|
| Red (new HTTP spec, `device-throttle-key.ts` as on `origin/master`) | `npx jest src/security/device-throttle-bucket.http --runInBand` | 9 failed, 12 passed, 21 total |
| Green | `npx jest src/security/device-throttle-bucket.http src/security/device-throttle-key --runInBand` | 54 passed, 54 total |
| Negative control (only `device-throttle-key.ts` reverted) | same command | 18 failed, 36 passed, 54 total |
| Green again | same command | 54 passed, 54 total |
| Neighbours | `npx jest src/security/device-throttle src/security/client-ip-throttler src/security/key-ring-consumers src/screens/game-state.http src/screens/status-poll src/screens/device-route-inventory src/screens/device-auth.spec src/screens/device-principal --runInBand` | 8 suites, 366 passed |
| Build | `pnpm --filter @cms/database db:generate`, then `npx nest build` | exit 0 |
| Gates | `check-tenant-isolation.cjs`, `check-env-declared.cjs`, `check-rulebook.cjs` | 0 unscoped; 0 errors; PASS |

Tests: `apps/api/src/security/device-throttle-bucket.http.spec.ts` (21 tests, through the real guard and @nestjs/throttler) and 9 added to `device-throttle-key.spec.ts`. Two existing assertions pinned the exact key string (`dev:<id>`); they now pin the new exact string (`dev:<id>|e0|n`), as strict as before.

## Investigation 1: why the product behaved this way

The per-device key was introduced so a building behind one address is not capped by the sum of its screens. Its bucket was the token subject alone, and the comment beside it reasoned about what a route answers, while the limiter counts before the route decides.

## Investigation 2: why our system let it through

The specs for the per-device key proved "a valid token moves the key to the screen" and "junk keeps the address key"; none asked which tokens count as the same screen. The new HTTP spec does, through the real guard.

## Risk

The change cannot refuse a request that was admitted before (it only splits buckets). Any error deriving the key falls back to the address key. A screen whose credential rotates starts a fresh bucket at the rotation. Consequential class (the limiter in front of the alert polling routes): owner's written approval and a different-vendor review before merge.

## Rollback

Revert the commit that changed `apps/api/src/security/device-throttle-key.ts`. The previous key format returns; counters under the new keys expire within a minute. No schema, environment variable or client change belongs to this part.

## Unverified

- Nothing here ran against a deployed API, a Redis-backed throttler store or a physical screen. The HTTP spec uses the in-memory store with the same limits as `app.module.ts`.
- That production evaluates the global limiter before each device route's own auth is read from the code (`APP_GUARD`), not measured.

## Owner decisions

1. Merge approval for the throttle-bucket change.
2. The rate-limit follow-up items from review, held outside this repository.

## Review

Two review rounds, each with two independent reviewers (security, life safety), reproduced this change's green and its negative control and did not refute it.
