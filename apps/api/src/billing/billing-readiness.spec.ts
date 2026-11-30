/**
 * "Card billing ready" fails closed (billing-readiness.ts).
 *
 * Ready used to mean "a key and two price ids are set". It now also needs the key not to be a
 * test-mode key in production and the most recent price check not to have failed. These pin the
 * signal itself, where it is recorded, what checkout answers, what the config check reports, and
 * the callers that follow the signal (trial at sign-up, the read-only lock).
 */
import 'reflect-metadata';
import { HttpException } from '@nestjs/common';
import { AppRole } from '@cms/database';
import {
  BillingNotReadyError,
  cardBillingBlocker,
  keyModeOf,
  recordPriceCheck,
  resetPriceCheckForTests,
} from './billing-readiness';
import { billingStateOf, cardBillingReady } from './trial-policy';
import { keyModeOf as keyModeOfFromPriceCheck } from './price-config-check';
import { BillingController } from './billing.controller';
import { BillingReadOnlyGate } from './billing-gate.interceptor';
import { PRICE_RECHECK_MS, StripeService } from './stripe.service';
import { AllExceptionsFilter } from '../common/all-exceptions.filter';

/** The body a client receives: the thrown exception passed through the real global filter. */
function onTheWire(exception: unknown): { status: number; body: Record<string, unknown> } {
  const json = jest.fn();
  const res: any = { headersSent: false, status: jest.fn(() => ({ json })) };
  const host: any = { switchToHttp: () => ({ getRequest: () => ({ method: 'POST', url: '/api/v1/billing/checkout' }), getResponse: () => res }) };
  const filter = new AllExceptionsFilter();
  (filter as any).logger = { error: jest.fn() };
  filter.catch(exception, host);
  return { status: res.status.mock.calls[0][0], body: json.mock.calls[0][0] };
}

const LIVE = { STRIPE_SECRET_KEY: 'sk_live_unit', STRIPE_PRICE_MONTHLY: 'price_m', STRIPE_PRICE_ANNUAL: 'price_y' };
const TEST = { ...LIVE, STRIPE_SECRET_KEY: 'sk_test_unit' };
const ENV_KEYS = [
  'STRIPE_SECRET_KEY', 'STRIPE_PRICE_MONTHLY', 'STRIPE_PRICE_ANNUAL', 'STRIPE_PRICE_MONTHLY_AI', 'STRIPE_PRICE_ANNUAL_AI',
  'NODE_ENV', 'BILLING_ALLOW_TEST_KEY', 'BILLING_PRICE_CHECK_DISABLED',
];
const savedEnv: Record<string, string | undefined> = {};
beforeAll(() => ENV_KEYS.forEach((k) => (savedEnv[k] = process.env[k])));
// Every test states its own environment: nothing the shell carries reaches a test.
beforeEach(() => {
  for (const k of ENV_KEYS) delete process.env[k];
  process.env.NODE_ENV = 'test';
  resetPriceCheckForTests();
});
afterEach(() => {
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
  resetPriceCheckForTests();
  jest.useRealTimers();
});

const goodPrice = (unit: number, interval: 'month' | 'year', livemode = true) => ({
  active: true, livemode, currency: 'usd', type: 'recurring', billing_scheme: 'per_unit', unit_amount: unit,
  recurring: { interval, interval_count: 1, usage_type: 'licensed' },
});

/** A StripeService whose Stripe client returns `prices` and records every session it is asked for. */
function stripeService(prices: Record<string, any>) {
  const license = { findUnique: jest.fn(async () => null) };
  const svc = new StripeService({ client: { license } } as any);
  const sessionsCreate = jest.fn(async () => ({ url: 'https://checkout.stripe.test/s' }));
  const retrieve = jest.fn(async (id: string) => {
    const p = prices[id];
    if (!p) throw new Error('No such price');
    return p;
  });
  (svc as any).client = { prices: { retrieve }, checkout: { sessions: { create: sessionsCreate } } };
  return { svc, sessionsCreate, retrieve, license };
}

describe('the ready signal', () => {
  it('one keyModeOf, shared with the price check', () => {
    expect(keyModeOfFromPriceCheck).toBe(keyModeOf);
  });

  it('unconfigured: not ready, as before', () => {
    expect(cardBillingReady({})).toBe(false);
    expect(cardBillingBlocker({})?.code).toBe('BILLING_NOT_CONFIGURED');
    expect(cardBillingBlocker({ STRIPE_SECRET_KEY: 'sk_live_x', STRIPE_PRICE_MONTHLY: 'p' })?.code).toBe('BILLING_NOT_CONFIGURED');
  });

  it('configured, no check result yet: ready, as before', () => {
    expect(cardBillingReady({ ...LIVE, NODE_ENV: 'production' })).toBe(true);
    expect(cardBillingReady({ ...TEST })).toBe(true);
    expect(cardBillingReady({ ...TEST, NODE_ENV: 'development' })).toBe(true);
  });

  it('a test-mode key in production is not ready', () => {
    expect(cardBillingReady({ ...TEST, NODE_ENV: 'production' })).toBe(false);
    expect(cardBillingBlocker({ ...TEST, NODE_ENV: 'production' })?.code).toBe('BILLING_TEST_KEY_IN_PRODUCTION');
    expect(cardBillingReady({ ...TEST, STRIPE_SECRET_KEY: 'rk_test_unit', NODE_ENV: 'production' })).toBe(false);
    // The named escape, for a deploy that serves no customers.
    expect(cardBillingReady({ ...TEST, NODE_ENV: 'production', BILLING_ALLOW_TEST_KEY: '1' })).toBe(true);
    expect(cardBillingReady({ ...TEST, NODE_ENV: 'production', BILLING_ALLOW_TEST_KEY: 'true' })).toBe(false);
  });

  it('a failed price check is not ready until a later check passes', () => {
    recordPriceCheck(false, new Date('2026-11-30T10:00:00Z'));
    expect(cardBillingReady(LIVE)).toBe(false);
    const blocker = cardBillingBlocker(LIVE)!;
    expect(blocker.code).toBe('BILLING_PRICE_CHECK_FAILED');
    expect(blocker.detail).toContain('2026-11-30T10:00:00.000Z');
    expect(JSON.stringify(blocker)).not.toContain('sk_live_unit');
    // The check's own kill switch: the result is never consulted.
    expect(cardBillingReady({ ...LIVE, BILLING_PRICE_CHECK_DISABLED: '1' })).toBe(true);
    recordPriceCheck(true);
    expect(cardBillingReady(LIVE)).toBe(true);
  });
});

describe('StripeService records every price check', () => {
  it('a wrong price turns the signal off; the corrected price turns it back on', async () => {
    Object.assign(process.env, LIVE);
    const prices: Record<string, any> = { price_m: goodPrice(2000, 'month'), price_y: goodPrice(24000, 'year') };
    const { svc } = stripeService(prices);
    expect(cardBillingReady()).toBe(true);
    expect((await svc.verifyPriceConfig())!.ok).toBe(false);
    expect(cardBillingReady()).toBe(false);
    expect(cardBillingBlocker()?.code).toBe('BILLING_PRICE_CHECK_FAILED');
    prices.price_y = goodPrice(20000, 'year');
    expect((await svc.verifyPriceConfig())!.ok).toBe(true);
    expect(cardBillingReady()).toBe(true);
  });

  it('after a failed check it looks again, no sooner than PRICE_RECHECK_MS, and stops once it passes', async () => {
    jest.useFakeTimers();
    Object.assign(process.env, LIVE);
    const prices: Record<string, any> = { price_m: goodPrice(2000, 'month') }; // price_y unreadable
    const { svc, retrieve } = stripeService(prices);
    await svc.runPriceCheck();
    expect(cardBillingReady()).toBe(false);
    const readsAfterFirst = retrieve.mock.calls.length;
    expect(PRICE_RECHECK_MS).toBeGreaterThanOrEqual(10 * 60 * 1000);
    await jest.advanceTimersByTimeAsync(PRICE_RECHECK_MS - 1);
    expect(retrieve.mock.calls.length).toBe(readsAfterFirst);
    prices.price_y = goodPrice(20000, 'year');
    await jest.advanceTimersByTimeAsync(1);
    expect(retrieve.mock.calls.length).toBeGreaterThan(readsAfterFirst);
    expect(cardBillingReady()).toBe(true);
    const readsAfterPass = retrieve.mock.calls.length;
    await jest.advanceTimersByTimeAsync(PRICE_RECHECK_MS * 3);
    expect(retrieve.mock.calls.length).toBe(readsAfterPass);
  });

  // GET /billing/config-check calls verifyPriceConfig directly. A failure there (a read that
  // fails once is enough) must heal by itself too, exactly like a failed boot check.
  it('a failed ON-DEMAND check after a passing one also looks again, and stops once it passes', async () => {
    jest.useFakeTimers();
    Object.assign(process.env, LIVE);
    const prices: Record<string, any> = { price_m: goodPrice(2000, 'month'), price_y: goodPrice(20000, 'year') };
    const { svc, retrieve } = stripeService(prices);
    await svc.runPriceCheck();
    expect(cardBillingReady()).toBe(true);
    retrieve.mockRejectedValueOnce(new Error('socket hang up'));
    expect((await svc.verifyPriceConfig())!.ok).toBe(false);
    expect(cardBillingReady()).toBe(false);
    const readsAfterFailure = retrieve.mock.calls.length;
    await jest.advanceTimersByTimeAsync(PRICE_RECHECK_MS - 1);
    expect(retrieve.mock.calls.length).toBe(readsAfterFailure);
    await jest.advanceTimersByTimeAsync(1);
    expect(retrieve.mock.calls.length).toBe(readsAfterFailure + 2);
    expect(cardBillingReady()).toBe(true);
    await jest.advanceTimersByTimeAsync(PRICE_RECHECK_MS * 3);
    expect(retrieve.mock.calls.length).toBe(readsAfterFailure + 2);
  });

  it('two failed on-demand checks in a row leave ONE repeat pending, not two', async () => {
    jest.useFakeTimers();
    Object.assign(process.env, LIVE);
    const prices: Record<string, any> = { price_m: goodPrice(2000, 'month') }; // price_y unreadable
    const { svc, retrieve } = stripeService(prices);
    await svc.verifyPriceConfig();
    await svc.verifyPriceConfig();
    const reads = retrieve.mock.calls.length;
    prices.price_y = goodPrice(20000, 'year');
    await jest.advanceTimersByTimeAsync(PRICE_RECHECK_MS);
    expect(retrieve.mock.calls.length).toBe(reads + 2);
    expect(cardBillingReady()).toBe(true);
  });

  it('an on-demand pass cancels the pending repeat', async () => {
    jest.useFakeTimers();
    Object.assign(process.env, LIVE);
    const prices: Record<string, any> = { price_m: goodPrice(2000, 'month') };
    const { svc, retrieve } = stripeService(prices);
    await svc.verifyPriceConfig();
    prices.price_y = goodPrice(20000, 'year');
    expect((await svc.verifyPriceConfig())!.ok).toBe(true);
    const reads = retrieve.mock.calls.length;
    await jest.advanceTimersByTimeAsync(PRICE_RECHECK_MS * 3);
    expect(retrieve.mock.calls.length).toBe(reads);
  });

  it('with the check switched off, a failed on-demand check schedules nothing', async () => {
    jest.useFakeTimers();
    Object.assign(process.env, LIVE, { BILLING_PRICE_CHECK_DISABLED: '1' });
    const { svc, retrieve } = stripeService({ price_m: goodPrice(2000, 'month') });
    expect((await svc.verifyPriceConfig())!.ok).toBe(false);
    const reads = retrieve.mock.calls.length;
    await jest.advanceTimersByTimeAsync(PRICE_RECHECK_MS * 3);
    expect(retrieve.mock.calls.length).toBe(reads);
    expect(cardBillingReady()).toBe(true);
  });
});

describe('checkout refuses while card billing is not ready', () => {
  const opts = { tenantId: 't1', period: 'monthly' as const, successUrl: 's', cancelUrl: 'c' };

  it('StripeService.checkoutForTenant: a failed price check opens no session', async () => {
    Object.assign(process.env, LIVE);
    const { svc, sessionsCreate, license } = stripeService({});
    recordPriceCheck(false);
    const err = await svc.checkoutForTenant(opts).catch((e) => e);
    expect(err).toBeInstanceOf(BillingNotReadyError);
    expect(err).toMatchObject({ code: 'BILLING_NOT_READY', reason: 'BILLING_PRICE_CHECK_FAILED' });
    expect(sessionsCreate).not.toHaveBeenCalled();
    expect(license.findUnique).not.toHaveBeenCalled();
  });

  it('StripeService.checkoutForTenant: a test-mode key in production opens no session', async () => {
    Object.assign(process.env, TEST, { NODE_ENV: 'production' });
    const { svc, sessionsCreate } = stripeService({});
    await expect(svc.checkoutForTenant(opts)).rejects.toMatchObject({ code: 'BILLING_NOT_READY', reason: 'BILLING_TEST_KEY_IN_PRODUCTION' });
    expect(sessionsCreate).not.toHaveBeenCalled();
  });

  it('the message a customer could see names no key, price or reason', () => {
    const e = new BillingNotReadyError('BILLING_TEST_KEY_IN_PRODUCTION');
    expect(e.message).not.toMatch(/key|price|stripe|test/i);
  });

  function controller(stripeOverrides: Record<string, any> = {}) {
    const governing = { tier: 'FREE_TRIAL', status: 'ACTIVE', billingMode: 'CARD', seatLimit: 3, stripeSubscriptionId: null, trialEndsAt: new Date(Date.now() + 5 * 86_400_000) };
    const license = { orgAccount: jest.fn(async () => ({ rootTenantId: 't1', governing, suspended: false })), usedSeats: jest.fn(async () => 1) };
    const prisma = { client: { license: { findUnique: jest.fn(async () => governing) }, user: { findUnique: jest.fn(async () => ({ email: 'owner@taco.test' })) }, tenant: { findUnique: jest.fn(async () => ({ slug: 'taco' })) } } };
    const stripe = {
      enabled: () => !!process.env.STRIPE_SECRET_KEY,
      checkoutForTenant: jest.fn(async () => {
        const b = cardBillingBlocker();
        if (b && b.code !== 'BILLING_NOT_CONFIGURED') throw new BillingNotReadyError(b.code);
        return { url: 'https://checkout.stripe.test/x' };
      }),
      verifyPriceConfig: jest.fn(async () => ({ ok: true, keyMode: 'live', aiPlanOffered: false, slots: [], problems: [] })),
      ...stripeOverrides,
    };
    const c = new BillingController(stripe as any, license as any, prisma as any, { invalidateEntitlement: jest.fn() } as any);
    return { c, stripe };
  }
  const req = { headers: { origin: 'https://app.example' }, protocol: 'https', user: { id: 'u1', tenantId: 't1', tenantSlug: 'taco', role: AppRole.DISTRICT_ADMIN } };

  // The controller tests below use a stand-in checkoutForTenant (see controller()): they cover the
  // controller's mapping only. The real refusal is covered by the two StripeService tests above.
  it('POST /billing/checkout answers 503 BILLING_NOT_READY, not a provider error; the client gets the code and a safe message only', async () => {
    Object.assign(process.env, LIVE);
    recordPriceCheck(false);
    const { c } = controller();
    const err = (await c.checkout(req, { billingPeriod: 'monthly' }).catch((e) => e)) as HttpException;
    expect(err).toBeInstanceOf(HttpException);
    expect(err.getStatus()).toBe(503);
    // What is thrown carries nothing the client does not receive: the reason is in the server
    // log and in GET /billing/config-check, never in this answer.
    expect(err.getResponse()).toEqual({
      code: 'BILLING_NOT_READY',
      message: 'Online payments are not available right now. Nothing was charged. Please try again later.',
    });
    // The body on the wire, after the global filter.
    const wire = onTheWire(err);
    expect(wire.status).toBe(503);
    const { traceId: _traceId, ...body } = wire.body;
    expect(body).toEqual({
      error: true,
      code: 'BILLING_NOT_READY',
      message: 'Online payments are not available right now. Nothing was charged. Please try again later.',
    });
    expect(JSON.stringify(wire.body)).not.toMatch(/sk_live_unit|PRICE_CHECK|TEST_KEY/);
  });

  it('POST /billing/checkout still works when billing is ready', async () => {
    Object.assign(process.env, LIVE);
    const { c } = controller();
    await expect(c.checkout(req, { billingPeriod: 'monthly' })).resolves.toEqual({ url: 'https://checkout.stripe.test/x' });
  });

  it('GET /billing/summary stops offering checkout', async () => {
    Object.assign(process.env, TEST, { NODE_ENV: 'production' });
    const { c } = controller();
    expect(await c.summary(req)).toMatchObject({ billingReady: false, canCheckout: false });
  });

  it('GET /billing/config-check reports ready=false and why', async () => {
    Object.assign(process.env, TEST, { NODE_ENV: 'production' });
    const { c } = controller();
    const r: any = await c.configCheck();
    expect(r.cardBillingReady).toBe(false);
    expect(r.notReady).toMatchObject({ code: 'BILLING_TEST_KEY_IN_PRODUCTION' });
    expect(typeof r.notReady.detail).toBe('string');
    expect(JSON.stringify(r)).not.toContain('sk_test_unit');
  });

  it('GET /billing/config-check reads the signal AFTER the check it just ran', async () => {
    Object.assign(process.env, LIVE);
    // Ready before the call; the check this call runs is the one that fails.
    const { c } = controller({
      verifyPriceConfig: jest.fn(async () => {
        recordPriceCheck(false);
        return { ok: false, keyMode: 'live', aiPlanOffered: false, slots: [], problems: ['x'] };
      }),
    });
    expect(cardBillingReady()).toBe(true);
    const r: any = await c.configCheck();
    expect(r.ok).toBe(false);
    expect(r.cardBillingReady).toBe(false);
    expect(r.notReady).toMatchObject({ code: 'BILLING_PRICE_CHECK_FAILED' });
  });

  it('GET /billing/config-check reports notReady=null when ready', async () => {
    Object.assign(process.env, LIVE);
    const { c } = controller();
    const r: any = await c.configCheck();
    expect(r).toMatchObject({ cardBillingReady: true, notReady: null });
  });
});

describe('what follows the signal', () => {
  const lockedTrial = { tier: 'FREE_TRIAL', status: 'ACTIVE', billingMode: 'CARD', stripeSubscriptionId: null, trialEndsAt: new Date(Date.now() - 30 * 86_400_000) };

  it('the read-only lock releases while billing is not ready, and returns with it', async () => {
    Object.assign(process.env, LIVE);
    const license = { orgAccount: jest.fn(async () => ({ governing: lockedTrial })) };
    expect(await new BillingReadOnlyGate(license as any).isReadOnly('t1')).toBe(true);
    recordPriceCheck(false);
    expect(await new BillingReadOnlyGate(license as any).isReadOnly('t1')).toBe(false);
    recordPriceCheck(true);
    expect(await new BillingReadOnlyGate(license as any).isReadOnly('t1')).toBe(true);
  });

  it('an ended trial is never locked, and a cancelled card plan never read-only, while not ready', () => {
    const now = new Date();
    expect(billingStateOf(lockedTrial, now, false)).toMatchObject({ state: 'trial_ended', readOnly: false, pairingBlocked: false });
    expect(billingStateOf({ ...lockedTrial, tier: 'MONTHLY', status: 'CANCELLED', stripeSubscriptionId: 'sub_1' }, now, false)).toMatchObject({ state: 'cancelled', readOnly: false });
  });
});
