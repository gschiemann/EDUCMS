/**
 * CARD BILLING READINESS — "could a customer actually pay the advertised price on this deploy?"
 *
 * `cardBillingReady()` used to mean "STRIPE_SECRET_KEY and both price ids are set". That is
 * necessary, not sufficient: the ids can point at a price that charges something other than what
 * the dashboard quotes (price-config-check.ts finds that after boot), and a production deploy can
 * be carrying a test-mode key, under which nobody is really charged. Either way checkout, the
 * self-serve trial, the payment reminders and the read-only lock all treated billing as live.
 *
 * It now FAILS CLOSED. Billing is ready only when all of these hold:
 *
 *   1. STRIPE_SECRET_KEY, STRIPE_PRICE_MONTHLY and STRIPE_PRICE_ANNUAL are set (as before);
 *   2. the key is not a test-mode key while NODE_ENV is `production`
 *      (escape for a non-customer deploy: BILLING_ALLOW_TEST_KEY=1);
 *   3. the most recent price check did not fail
 *      (escape: BILLING_PRICE_CHECK_DISABLED=1 — the result is then never consulted).
 *
 * "Not ready" is the lenient direction for a customer: no trial clock starts, nothing is locked
 * read-only, no payment reminder is sent — and no new checkout can be opened. See
 * `billingStateOf` (trial-policy.ts) for the full table; every caller reads this one function.
 *
 * A price check that has NOT RUN (the first seconds after boot, NODE_ENV=test, the check switched
 * off) is not a failed one: rule 3 only acts on a result. The result lives in this process's
 * memory; the API runs as one replica, and every replica runs its own check after boot.
 *
 * No Nest, no Prisma, no Stripe SDK, and no import from the other billing modules (they import
 * this one).
 */

/** Secret-key mode from its prefix. Never logs or returns the key itself. */
export function keyModeOf(secretKey: string | null | undefined): 'test' | 'live' | 'unknown' {
  const k = (secretKey ?? '').trim();
  if (/^(sk|rk)_live_/.test(k)) return 'live';
  if (/^(sk|rk)_test_/.test(k)) return 'test';
  return 'unknown';
}

export type BillingBlockerCode =
  /** STRIPE_SECRET_KEY or one of the two required price ids is unset. */
  | 'BILLING_NOT_CONFIGURED'
  /** NODE_ENV=production with a test-mode STRIPE_SECRET_KEY. */
  | 'BILLING_TEST_KEY_IN_PRODUCTION'
  /** The most recent price check found a price that does not match what is advertised. */
  | 'BILLING_PRICE_CHECK_FAILED';

export interface BillingBlocker {
  code: BillingBlockerCode;
  /** For VenueOS staff (GET /billing/config-check, the log). Never shown to a customer. */
  detail: string;
}

/** What the last price check concluded — only the verdict, never a price id or a key. */
export interface PriceCheckVerdict {
  ok: boolean;
  at: Date;
}

let lastPriceCheck: PriceCheckVerdict | null = null;

/** StripeService.verifyPriceConfig calls this with every result it produces. */
export function recordPriceCheck(ok: boolean, at: Date = new Date()): void {
  lastPriceCheck = { ok, at };
}

export function lastPriceCheckVerdict(): PriceCheckVerdict | null {
  return lastPriceCheck;
}

/** Specs only: forget the recorded verdict. */
export function resetPriceCheckForTests(): void {
  lastPriceCheck = null;
}

/** Why card billing is not ready on this deploy, or `null` when it is. */
export function cardBillingBlocker(env: NodeJS.ProcessEnv = process.env): BillingBlocker | null {
  if (!(env.STRIPE_SECRET_KEY && env.STRIPE_PRICE_MONTHLY && env.STRIPE_PRICE_ANNUAL)) {
    return {
      code: 'BILLING_NOT_CONFIGURED',
      detail: 'STRIPE_SECRET_KEY, STRIPE_PRICE_MONTHLY and STRIPE_PRICE_ANNUAL must all be set.',
    };
  }
  if (env.NODE_ENV === 'production' && keyModeOf(env.STRIPE_SECRET_KEY) === 'test' && env.BILLING_ALLOW_TEST_KEY !== '1') {
    return {
      code: 'BILLING_TEST_KEY_IN_PRODUCTION',
      detail:
        'STRIPE_SECRET_KEY is a test-mode key and NODE_ENV is production. Set the live key, or ' +
        'BILLING_ALLOW_TEST_KEY=1 on a deploy that serves no customers.',
    };
  }
  if (env.BILLING_PRICE_CHECK_DISABLED !== '1' && lastPriceCheck && !lastPriceCheck.ok) {
    return {
      code: 'BILLING_PRICE_CHECK_FAILED',
      detail:
        `The price check at ${lastPriceCheck.at.toISOString()} failed: a configured STRIPE_PRICE_* does not match ` +
        'the advertised price. GET /api/v1/billing/config-check lists each problem and re-runs the check.',
    };
  }
  return null;
}

/** True when a customer could actually pay by card, at the advertised price, on this deploy. */
export function cardBillingReady(env: NodeJS.ProcessEnv = process.env): boolean {
  return cardBillingBlocker(env) === null;
}

/** Thrown by checkout when card billing is not ready; the controller answers 503 BILLING_NOT_READY. */
export class BillingNotReadyError extends Error {
  readonly code = 'BILLING_NOT_READY' as const;
  constructor(public readonly reason: BillingBlockerCode) {
    super('Online payments are not available right now. Nothing was charged. Please try again later.');
  }
}
