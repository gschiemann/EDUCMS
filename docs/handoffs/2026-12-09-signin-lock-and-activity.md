# 2026-12-09 — sign-in lock cleared by a password reset; sign-ins in the Activity log

Branch `claude/signin-lock-and-activity`, cut from `origin/master` 2438949ec. Local commits only; not pushed.

## 1. A completed password reset clears the sign-in lock (4f173c09b)

- **Before:** the 429 `AUTH_TEMP_LOCKED` message says "Wait a few minutes and try again, or reset your password". But the lock key `auth:login:lock:<sha256(email)>` was cleared only by the login path, so after a completed reset the user was still refused until the 15-minute lock ran out.
- **Now:** `LoginAttemptLimiter.clearAfterPasswordReset(email)` (`apps/api/src/auth/login-attempt-limiter.ts`) deletes the lock, the backoff and the failure count, using the limiter's own `keyId` normalisation. `OnboardingService.completePasswordReset` calls it after the transaction commits and after session revocation, on the same Redis publisher the controller's limiter uses.
- **Failure direction:** best-effort. If Redis is down, the reset still succeeds, the limiter logs a warning, and the lock lapses on its own.
- **Not changed:** password rules, MFA policy, tokens, sessions, the lock thresholds, the message text. Requesting a reset does not clear the lock, and neither does a refused reset (both pinned by tests).
- **Tests:** `onboarding.service.spec.ts` "a completed reset clears the sign-in lock…": 4 cases, and the first was red before the service change. `login-attempt-limiter.spec.ts`: clear, normalisation, other addresses stay locked, Redis down.

## 2. Sign-ins, failed sign-ins, lockouts and privacy attestations in the customer Activity log (74a77aaed)

- **Allowlist:** `packages/api-types/src/customer-activity.ts`.
  - `AUTH_LOGIN_SUCCESS`, `AUTH_LOGIN_FAILED`, `AUTH_LOGIN_LOCKED` go under `security` with `actor: 'any'`, because AuthController writes these rows with `userId: null` and identifies the account by `emailHash`.
  - `STUDENT_PRIVACY_{NAMES,PHOTOS}_{CONFIRM,REVOKE,HIDE,UNHIDE}` (written by `student-privacy.service.ts`, `setCategory`) go under `settings` as person rows, next to the existing `STUDENT_PRIVACY_SERVES_MINORS_SET`.
- **Home card:** a new rule flag, `onHomeCard: false` (`CUSTOMER_ACTIVITY_OFF_HOME_CARD_ACTIONS`), keeps routine sign-ins and wrong passwords off `GET /audit/recent`. A lockout still shows there. `customerActivityWhere` takes `{ homeCard: true }` for that one caller.
- **Tenancy:**
  - The `tenantId` constraint from `buildWhere` / `{ tenantId }` is unchanged.
  - A failed attempt against an unknown address is written to the sentinel system tenant, so it reaches no customer.
  - To name the account, the feed (`signInAccountNames` in `customer-activity-feed.ts`) reads the emails of users in the tenants already on the page, hashes them and matches on `tenant:hash`. A row is only ever named after its own tenant's user. That read is capped at 5000 users and runs only when the page holds a sign-in row.
- **CSV export:** `GET /audit/export` uses the same `customerActivityWhere`, so the new rows are included. Their raw `details` column carries what AuthController writes: ip, user agent, email hash, and the MFA policy decision on success rows. That is the customer's own data, but the lead should confirm they are happy for customer admins to see the MFA-policy fields.
- **Web:** `apps/web/src/lib/activity/activityFeed.ts` adds 11 rules, with sentences in en/es/zh under `activityFeed.a.*`. Sign-in rows read with the account as `{subject}`, or "a team member", never "VenueOS". Reachability: `apps/web/src/app/[schoolId]/audit/page.tsx` (a route) and `RecentActivityCard` (mounted by `[schoolId]/dashboard/page.tsx`) import `activityLines` directly.
- **Changed test expectation:** `customer-activity.spec.ts` listed `AUTH_LOGIN_SUCCESS` / `AUTH_LOGIN_FAILED` as backend actions that must never reach a customer. That was the old product decision, which this change reverses on request. They were moved out of that list and are now pinned positively: category, any-actor, off the Home card. Every other backend action is still asserted absent.

## Gates run

- API `tsc -p tsconfig.build.json --noEmit`: pass (after building `@cms/api-types`, `@cms/signage-design` and `@cms/scoreboard-cts` in the worktree).
- jest:
  - `apps/api` auth + audit + onboarding + student-privacy: 47 suites, 1103 tests, all pass.
  - `packages/api-types` customer-activity: 11 tests pass.
  - `apps/web` `src/lib/activity`: 21 tests pass.
- `check-tenant-isolation`: OK. Web `tsc --noEmit`: pass. `check-i18n-parity`: OK, 8372 keys. `check-rulebook`: PASS. `mobile-perf-guard`: clean.

## Unverified

- Nothing was run against a live database or in a browser.
- The person filter on the Activity page (`actorId`) matches on `userId`, so sign-in rows, which have no user id, drop out when a person is selected. Left as is.
- Grouping: consecutive wrong passwords for the same account within ten minutes fold into one line without a count.
