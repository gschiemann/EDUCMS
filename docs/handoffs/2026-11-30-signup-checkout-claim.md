# Handoff — server sign-up switch, fail-closed "card billing ready", claim link in the email log

Date: 2026-11-30 · Branch: `claude/signup-switch-checkout-gate` · Author: Claude Fable 5.2 (Claude Code)
Class: **consequential** (auth, billing) — the owner merges. Nothing here touches the emergency path, the player, a CI workflow, the schema or production.

## Situation

Three server-side gaps, each small:

1. Closing sign-up was a web setting only (`NEXT_PUBLIC_SIGNUP_OPEN`). The API route behind the form kept its own behaviour whatever the page showed.
2. "Card billing ready" meant "a Stripe key and two price ids are set". It stayed true when the price check after boot had failed, and when a test-mode key sat in a production deploy. Checkout, the self-serve trial, payment reminders and the read-only lock all follow that one signal.
3. The one-time "set up your organization" link the owner console emails to a new customer was written to `email_logs` exactly as sent. Reset and invitation links were already stored with the token replaced by `[redacted]`.

## What changed

### (a) `SIGNUP_DISABLED` — the API's own sign-up switch

- `apps/api/src/onboarding/signup-switch.ts` (new): `signupDisabled()`, `assertSignupOpen()`, `SignupOpenGuard`. `SIGNUP_DISABLED=1` → 403 `{ code: "SIGNUP_DISABLED" }`. Any other value, or unset, changes nothing.
- `POST /api/v1/signup` carries the guard (the refusal comes before body validation) and `OnboardingService.signup` makes the same check for any other caller.
- Declared in `apps/api/src/config/env-schema.ts`; `docs/ENVIRONMENT.md` and `.env.example` regenerated.
- Web: `apps/web/src/app/signup/` — when the API answers 403 with that code, the page shows its existing closed panel (`signup.closed.*`, already in en + es + zh). No new string.

**Routes that create an organisation, a tenant, a trial or a first owner — the full list and how it was found**

Searches (run in `apps/api/src`, spec files excluded):

- `grep -rnE "tenant\.create\(|organization\.create\(|organisation\.create\("` and `tenant\.(upsert|createMany)\(`
- `grep -rnE "user\.create\("` and `(tenant|user|license)\.upsert\(`
- `grep -rnE "license\.create\(|FREE_TRIAL"`
- `grep -n "@Post\|@Get"` over `auth/auth.controller.ts`, `auth/verify-email.controller.ts`, `sso/*.controller.ts`, `integrations/clever/*.controller.ts`, `onboarding/onboarding.controller.ts`

| Writer | Reached by | Self-serve? | Under the switch |
|---|---|---|---|
| `onboarding.service.ts` `signup` — Tenant + first DISTRICT_ADMIN + FREE_TRIAL License | `POST /api/v1/signup`, no account needed | **yes** | **closed (403)** |
| `customers/customer-console.service.ts` — new customer, its License, its starter owner | `/api/v1/super/customers`, platform owner only | no | untouched |
| `customers/customer-business.service.ts` — a location under an existing customer | owner console | no | untouched |
| `tenants/tenants.controller.ts` — a child location | a signed-in admin of that organisation | no (existing account) | untouched |
| `security/system-tenant.ts` — the internal system tenant | boot | no | untouched |
| `onboarding.service.ts` `createInvite` / `createUserDirect` / `acceptInvite` — a user in an existing tenant | a signed-in admin; the invited person | no | untouched |
| `users/users.controller.ts` — a user in the caller's tenant | a signed-in admin | no | untouched |
| `sso/sso.service.ts` — first SSO sign-in creates a user | only into an existing tenant whose email domain is verified, at that tenant's configured role | no new organisation, trial or owner | untouched |
| `integrations/clever/clever.service.ts` — roster sync creates users | a connected, existing tenant | no | untouched |
| `billing/stripe.service.ts`, `license/super-license.controller.ts` — License upsert | Stripe webhook for an existing customer; platform owner | no | untouched |
| `billing/trial-reminder.cron.ts` | reads FREE_TRIAL licences, creates none | — | untouched |

There is no Google or Microsoft sign-in that provisions an organisation: the only first-login provisioning is the SSO row above. So the switch covers exactly one route. `signup-switch.spec.ts` pins the list of Tenant writers, so a new one turns the spec red and its author has to decide.

### (b) "Card billing ready" fails closed

- `apps/api/src/billing/billing-readiness.ts` (new): `cardBillingBlocker()` returns why billing is not ready, or `null`. Ready needs (1) the key and both price ids, as before; (2) not a test-mode key while `NODE_ENV=production`; (3) the most recent price check not failed. `cardBillingReady()` in `trial-policy.ts` now delegates to it, so every existing caller follows.
- `StripeService.verifyPriceConfig` records each verdict (boot check, repeat, on-demand). After a failed check it repeats every 15 minutes until one passes — a price corrected in Stripe, or a read that failed once at boot, heals without a redeploy. Nothing repeats after a pass.
- `StripeService.checkoutForTenant` refuses before any database read or Stripe call; `POST /api/v1/billing/checkout` answers **503 `BILLING_NOT_READY`** with `reason` (`BILLING_TEST_KEY_IN_PRODUCTION` or `BILLING_PRICE_CHECK_FAILED`) and a message that names nothing internal.
- `GET /api/v1/billing/config-check` (platform owner) adds `notReady: { code, detail } | null`; `cardBillingReady` there is read after the check it just ran.
- Two escapes, both declared: `BILLING_ALLOW_TEST_KEY=1` (new; for a deploy that runs `NODE_ENV=production` but serves no customers) and the existing `BILLING_PRICE_CHECK_DISABLED=1` (the check result is then never consulted — the behaviour before this change).
- A check that has not run (first seconds after boot, `NODE_ENV=test`, check switched off) is not a failed check.

**Everything that keys off "ready", and what this change does to it when ready turns false for one of the two new reasons**

| Caller | Before | Now |
|---|---|---|
| `POST /billing/checkout` → `checkoutForTenant` | opened a Stripe session | 503 `BILLING_NOT_READY`, nothing sent to Stripe |
| `GET /billing/summary` (`billingReady`, `canCheckout`) | offered "Add payment" | `billingReady: false`, `canCheckout: false`; the dashboard shows its existing "billing isn't set up" state |
| Sign-up trial (`onboarding.service.ts`) | started a 14-day / 3-screen trial clock | no License row; the organisation is the no-card pilot default, as on any deploy without billing |
| Read-only lock (`billing-gate.interceptor.ts`) | locked a lapsed trial or a cancelled card plan | never locks; returns when billing is ready again |
| `billingStateOf` via `license.service.ts`, `billing.controller.ts` | lapsed trial → pairing blocked, then locked | stays `trial_ended`, pairing not blocked, not read-only |
| Trial reminder emails (`trial-reminder.cron.ts` `runAll`) | sent | not sent |
| Trial seat cap (`license.service.ts` `effective`) | 3 screens | the pilot ceiling, as on a deploy without billing |
| `LICENSE_EXHAUSTED` hints `canAddSeat` / `canUpgrade` | offered | not offered |
| AI entitlement (`ai-allowance.service.ts` → `aiEntitlementOf`) | followed the billing state | follows the lenient state (a lapsed trial is not `locked`, so AI on an AI plan is kept) |

Every one of these moves in the lenient direction for the customer, except that nothing new can be bought until the cause is fixed.

**Paths that do not key off "ready" — unchanged, named as owner decisions below:** `POST /billing/seats` (`setSeatQuantity`), `POST /billing/ai-plan` (`setAiPlan`), `POST /billing/ai-packs/checkout` (`checkoutBoardPack`), the Customer Portal, the Stripe webhook, and card-failure notices (`runDunning`, gated on the key alone).

### (c) The starter-owner claim link in `email_logs`

- `EmailService.sendStarterOwnerLink` (new) sends the same subject and text as before and stores the body with the link's token replaced by `[redacted]` (`redactLinkToken`, same `REDACTED_TOKEN` and `logBody` mechanism as reset and invitation mail). `CustomerBusinessService.emailStarterLink` uses it instead of the generic `sendBillingNotice`.
- Every other sender was read (search: `grep -rnoE "\.send[A-Z][A-Za-z]*\("` over `apps/api/src`, plus every `#enqueue(` call in `email.service.ts`, plus `grep -rn "api.resend.com"` and `emailLog.create`):

| Sender | Link in the body | Stored |
|---|---|---|
| `sendPasswordReset`, `sendUserInvite` | one-time token link | already redacted |
| `sendSignInCode`, `sendSetupEmailCode`, `sendEmailChangeCode` | a code, no link | already redacted |
| `sendStarterOwnerLink` | one-time token link | **redacted by this change** |
| `sendWelcome`, `sendBugFiledOwnerAlert`, `sendSupportAccessRequested`, `sendSupportAccessBreakGlass` | a dashboard page address, no token | as sent |
| `sendBillingNotice` (trial and card-failure notices), `sendCustomerAlert` | billing / screens / emergency / account page addresses, no token | as sent |
| `sendMfaReset`, `sendNewSignInNotice`, `sendEmailChangedNotice`, asset and bug notices | no link | as sent |
| `PlatformAlertMailerService.sendAlert` | operational text to the platform owner, no token | as sent |

  No other sender carries a one-time link. `email.service.spec.ts` now fails if a caller passes a token or claim link to one of the two generic senders.

## Evidence

Commands run from the worktree; heavy ones through the machine lock.

| Step | Command | Result |
|---|---|---|
| Red (fix lines removed, new specs and helper modules in place) | `npx jest src/onboarding/signup-switch.spec.ts src/billing/billing-readiness.spec.ts src/email/email.service.spec.ts src/customers/customer-business.service.spec.ts` (in `apps/api`) | **17 failed**, 61 passed, 78 total; 4 of 4 suites failed |
| Green | same command | **78 passed**, 78 total; 4 of 4 suites |
| Negative control (fix lines removed again, after the last edit) | same command | **17 failed**, 61 passed, 78 total |
| Touched areas | `npx jest src/billing src/onboarding src/customers src/email src/license src/config src/ai/ai-allowance src/common` | 628 passed, 12 skipped (one suite needs a live Postgres), 36 of 37 suites |
| Web red (page change removed) | `npx jest src/app/signup` (in `apps/web`) | 1 failed, 9 passed |
| Web green | same | 10 passed |
| Gates | `node apps/api/tools/check-env-declared.cjs` · `node apps/api/tools/generate-env-docs.cjs --check` · `node apps/api/tools/check-tenant-isolation.cjs` · `node apps/web/tools/check-i18n-parity.cjs` · `node scripts/check-rulebook.cjs` | see "Gates" below |
| Builds | `pnpm build` in `apps/api` · `npx tsc --noEmit -p tsconfig.json` in `apps/web` | see "Gates" below |

The 17 red tests, by item: sign-up switch 3 (route carries the guard; service refuses and touches nothing; who reads the switch) · ready signal 11 (test key in production; failed check; verdict recorded; repeat after failure; two checkout refusals in the service; 503 in the controller; summary; two config-check; the read-only lock) · claim link 3 (stored body redacted; no generic sender carries a one-time link; the console calls the redacting sender).

### Negative control

Only the fix lines were removed (the route guard and the service check; the ready signal put back to "key + two price ids"; the verdict recording, the repeat after a failure and the checkout refusal; the 503 mapping and `notReady`; the console put back on the generic sender; the redacted stored body). The new specs and helper modules stayed.

- API, same four-suite command: **17 failed**, 61 passed, 78 total; 4 of 4 suites failed — the same 17 as the first red.
- Web, `npx jest src/app/signup` with the page change removed: **1 failed**, 9 passed.
- Fix lines restored: API **78 passed** of 78; web **10 passed** of 10; `git status` clean against the committed tree.

### Gates

| Command | Result |
|---|---|
| `node apps/api/tools/check-env-declared.cjs` | exit 0 — 283 declared, 0 errors, 0 warnings |
| `node apps/api/tools/generate-env-docs.cjs --check` | exit 0 — `docs/ENVIRONMENT.md` and `.env.example` match the schema |
| `node apps/api/tools/check-tenant-isolation.cjs` | exit 0 — 0 unscoped accesses, baseline 0/0 |
| `node apps/web/tools/check-i18n-parity.cjs` | exit 0 — en, es, zh agree on 7691 keys (no string added) |
| `node scripts/check-rulebook.cjs` | PASS |
| `pnpm build` in `apps/api` (`nest build`) | exit 0 |
| `npx tsc --noEmit -p tsconfig.json` in `apps/web` | exit 0, no output |

## Investigation 1 — why the product behaved this way

- Sign-up: the switch was added where the request for it arose — the public site — as a build-time flag on the web app. The API route was not part of that change.
- Ready: the price check was introduced as a log line ("the check only logs; it never changes billing"), a deliberate first step. The ready signal was written earlier and never learned about it. The key's mode was compared with each price's mode, never with the deploy's environment.
- Claim link: the email was added with the generic "caller writes the body" sender, which stores what it sends. The redaction lives in the dedicated senders, so a new one-time link sent through a generic sender silently skipped it.

## Investigation 2 — why our system let it ship

- No spec asserted the API's answer when sign-up is closed; the only test of the switch was on the page.
- The ready signal had one unit test ("needs the key and both prices") and no test tying it to the price check, so the two could drift without a red.
- The redaction spec covered the two senders that existed when it was written; nothing failed when a third one-time link appeared elsewhere. The new spec scans callers of the generic senders so the next one does fail.
- The sign-up spec now pins the set of files that create a Tenant, for the same reason.

## Risk

- **Ready turning false on a live deploy.** A price read that fails at boot (network, a mistyped id) now pauses new checkouts, trial starts, reminders and the lock until a check passes (repeat every 15 minutes, or `GET /billing/config-check`). Existing subscriptions, the portal, invoices and the webhook are unaffected. Direction: lenient for customers, closed for new purchases.
- **A staging deploy with `NODE_ENV=production` and a test key** loses card billing until `BILLING_ALLOW_TEST_KEY=1` is set there.
- **The verdict is per process.** One replica today; each replica runs its own boot check.
- **Sign-up switch.** Unset in every environment after merge, so nothing changes until the owner sets it.
- **Email text.** The claim email's subject and body are the same words as before; only the stored copy differs.
- The page change is one state flag in a client component; it was not driven in a browser (see Unverified).

## Rollback

Revert the commit (one commit carries all three items). No schema change, no migration, no data written in a new shape (`email_logs` rows written meanwhile simply hold `[redacted]`). Without reverting: leave `SIGNUP_DISABLED` unset; set `BILLING_PRICE_CHECK_DISABLED=1` and, if needed, `BILLING_ALLOW_TEST_KEY=1` to get the previous ready signal.

## Unverified

- Nothing was run against a deployed API, a real Stripe account or a real mail provider. No email was sent; the provider is mocked in the specs.
- The sign-up page's closed panel after a refused submission was not exercised in WebKit or Chromium: it is covered by a unit test of the decision function and a source assertion on the page, plus the web typecheck. The panel itself is the existing one.
- Whether production currently carries a test-mode key or a failing price check is not known from here. **Check `GET /api/v1/billing/config-check` right after deploy** — if `notReady` is non-null, card billing will be paused by this change.
- Rows already in `email_logs` with kind `CUSTOMER_OWNER_INVITE` are not changed by this commit (see Owner decisions).
- Not on `master`, CI not run on this branch.

## Owner decisions

1. **Set `SIGNUP_DISABLED=1` on the API** to match the closed public site. Not set by this change.
2. **Existing `email_logs` rows** of kind `CUSTOMER_OWNER_INVITE` still hold the links as sent. They expire 7 days after issue and are single-use; whether to rewrite or delete those rows is a production data change and was not done.
3. **Seat and plan changes while not ready.** `POST /billing/seats` and `POST /billing/ai-plan` change an existing subscription and do not consult the ready signal. A failed price check for a slot the customer is already subscribed to would still bill at that price. Left unchanged; say if these should refuse too.
4. **AI board packs while not ready.** `POST /billing/ai-packs/checkout` opens a one-time payment session and does not consult the ready signal; under a test-mode key in production it would grant credits without a real charge. Left unchanged.
5. **Card-failure notices** (`runDunning`) are gated on the key alone and still send while not ready. They concern invoices Stripe already issued, so they were left alone.
6. **Customers already inside a trial when ready turns false** keep the lenient state (no lock, no reminder) until it is fixed; their trial end date does not move.
7. **Staging**: if any non-customer deploy runs `NODE_ENV=production` with a test key, set `BILLING_ALLOW_TEST_KEY=1` there before or with this deploy.
8. **Sign-ups that arrive while not ready.** An organisation that signs up during a not-ready window (for example the minutes between a price read failing at boot and the repeat check passing) gets no trial licence and stays on the no-card pilot default after billing is ready again — the same outcome as signing up on a deploy without billing. Nothing converts it later. Left as is; say if such organisations should be given a trial once billing is ready.

## Review

No verifier has reviewed this change yet. Findings and their dispositions go here.

| Finding | Disposition |
|---|---|
| — | — |
