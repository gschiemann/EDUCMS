/**
 * Self-serve trial → paid (2026-10-11): the dashboard trial line, the Add
 * payment sheet and the pairing dialog's inline fix — the REAL components over
 * a fake API. Card entry is never on our pages: the sheet only ever POSTs
 * /billing/checkout and follows Stripe's URL.
 */
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

let summary: any = null;
let retryAnswer: any = { result: 'paid' };
const calls: Array<{ path: string; init?: any }> = [];
const apiFetch = jest.fn(async (path: string, init?: any) => {
  calls.push({ path, init });
  if (path === '/billing/summary') return summary;
  if (path === '/billing/checkout') return { url: 'https://checkout.stripe.test/s' };
  if (path === '/billing/portal') return { url: 'https://portal.stripe.test/p' };
  if (path === '/billing/seats') return { ok: true, seatLimit: 4 };
  if (path === '/billing/retry-payment') return retryAnswer;
  throw new Error(`fake API: unexpected ${path}`);
});
jest.mock('@/lib/api-client', () => ({ apiFetch: (path: string, init?: any) => apiFetch(path, init) }));
jest.mock('next/navigation', () => ({ useParams: () => ({ schoolId: 'taco' }), usePathname: () => '/taco/dashboard' }));

import { __setTestLocale } from '../../../../test-mocks/next-intl';
import en from '@/i18n/messages/en.json';
import es from '@/i18n/messages/es.json';
import zh from '@/i18n/messages/zh.json';
import { TrialStatusBar } from '../TrialStatusBar';
import { SeatLimitNotice } from '../SeatLimitNotice';
import { BillingStatusCard } from '../BillingStatusCard';

const base = {
  billingReady: true,
  canManage: true,
  canCheckout: true,
  seatsUsed: 2,
  seatLimit: 3,
  // 2026-10-12 pricing: VenueOS $20 / $200 per screen (no AI prices on this deploy unless a test adds them).
  prices: { monthlyCents: 2000, annualCents: 20000 },
};
const inDays = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString();

function renderWithClient(ui: React.ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

const hrefSetter = jest.fn();
// jsdom cannot navigate; observe the hand-off to Stripe instead.
jest.mock('../billing-summary', () => ({
  ...jest.requireActual('../billing-summary'),
  goTo: (url: string) => hrefSetter(url),
}));
beforeEach(() => {
  calls.length = 0;
  hrefSetter.mockReset();
  try { window.localStorage.clear(); } catch { /* */ }
});
afterEach(() => { cleanup(); __setTestLocale('en'); });

describe('TrialStatusBar', () => {
  it('trial: "12 days left · Add payment" → sheet with Annual pre-selected, the saving, trial days kept → Stripe', async () => {
    summary = { ...base, state: 'trial', daysLeft: 12, trialEndsAt: inDays(12) };
    renderWithClient(<TrialStatusBar />);
    expect(await screen.findByText('12 days left in your free trial')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('trial-bar-add-payment'));
    const dialog = await screen.findByTestId('add-payment-dialog');
    expect(dialog).toHaveTextContent('Save $40 per screen');
    expect(screen.getByTestId('add-payment-total')).toHaveTextContent('2 screens × $200 = $400 per year');
    // no AI plan on this deploy → no AI option at all
    expect(screen.queryByTestId('add-payment-ai')).toBeNull();
    expect(screen.getByTestId('add-payment-total')).toHaveTextContent("You won't be charged until");
    fireEvent.click(screen.getByRole('radio', { name: /Monthly/ }));
    expect(screen.getByTestId('add-payment-total')).toHaveTextContent('2 screens × $20 = $40 per month');
    await act(async () => {
      fireEvent.click(screen.getByTestId('add-payment-continue'));
    });
    await waitFor(() => expect(hrefSetter).toHaveBeenCalledWith('https://checkout.stripe.test/s'));
    const co = calls.find((c) => c.path === '/billing/checkout')!;
    expect(JSON.parse(co.init.body)).toEqual({ billingPeriod: 'monthly' });
  });

  it('a quiet trial can be hidden until tomorrow; the last days cannot', async () => {
    summary = { ...base, state: 'trial', daysLeft: 9, trialEndsAt: inDays(9) };
    renderWithClient(<TrialStatusBar />);
    fireEvent.click(await screen.findByRole('button', { name: 'Hide until tomorrow' }));
    expect(screen.queryByTestId('trial-status-bar')).toBeNull();
    cleanup();
    summary = { ...base, state: 'trial', daysLeft: 1, trialEndsAt: inDays(1) };
    renderWithClient(<TrialStatusBar />);
    expect(await screen.findByTestId('trial-status-bar')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Hide until tomorrow' })).toBeNull();
  });

  it('a contributor is told to ask an admin — no button', async () => {
    summary = { ...base, canManage: false, canCheckout: false, state: 'trial', daysLeft: 5, trialEndsAt: inDays(5) };
    renderWithClient(<TrialStatusBar />);
    expect(await screen.findByText('Ask an admin to add payment.')).toBeInTheDocument();
    expect(screen.queryByTestId('trial-bar-add-payment')).toBeNull();
  });

  it('trial ended: says screens keep playing; past due: Update card → what happened + 3 steps → Stripe on the card flow', async () => {
    summary = { ...base, state: 'trial_ended', daysLeft: 0, trialEndsAt: inDays(-1), graceEndsAt: inDays(6) };
    renderWithClient(<TrialStatusBar />);
    expect(await screen.findByTestId('trial-status-bar')).toHaveTextContent('your screens keep playing');
    cleanup();
    summary = { ...base, state: 'past_due', cardOnFile: true, paymentFailedAt: inDays(-1), nextPaymentAttemptAt: inDays(2) };
    renderWithClient(<TrialStatusBar />);
    expect(await screen.findByTestId('trial-status-bar')).toHaveTextContent('Stripe tries again');
    fireEvent.click(await screen.findByTestId('trial-bar-update-card'));
    const dialog = await screen.findByTestId('update-card-dialog');
    expect(screen.getByTestId('update-card-what-happened')).toHaveTextContent('Your card was declined on');
    expect(screen.getByTestId('update-card-what-happened')).toHaveTextContent('Stripe will try again on');
    expect(dialog).toHaveTextContent('emergency alerts keep working');
    expect(screen.getByTestId('update-card-steps').querySelectorAll('li')).toHaveLength(3);
    await act(async () => {
      fireEvent.click(screen.getByTestId('update-card-continue'));
    });
    await waitFor(() => expect(hrefSetter).toHaveBeenCalledWith('https://portal.stripe.test/p'));
    const portal = calls.find((c) => c.path === '/billing/portal')!;
    expect(JSON.parse(portal.init.body)).toEqual({ flow: 'update-card' });
  });

  it('view-only after a card failure: says why, and Restart plan opens the sheet with what happened + 3 steps', async () => {
    summary = { ...base, state: 'cancelled', cardOnFile: true, endedForNonPayment: true, period: 'monthly' };
    renderWithClient(<TrialStatusBar />);
    expect(await screen.findByTestId('trial-status-bar')).toHaveTextContent("Your card couldn't be charged");
    fireEvent.click(screen.getByTestId('trial-bar-add-payment'));
    expect(await screen.findByTestId('restart-guide')).toHaveTextContent('after several tries');
    expect(screen.getByRole('radio', { name: /Monthly/ })).toHaveAttribute('aria-checked', 'true');
  });

  it('nothing for paying, invoice-billed or legacy pilot customers', async () => {
    for (const state of ['active', 'trial_card', 'offline', 'none']) {
      summary = { ...base, state };
      const { container, unmount } = renderWithClient(<TrialStatusBar />);
      await waitFor(() => expect(calls.some((c) => c.path === '/billing/summary')).toBe(true));
      expect(container.querySelector('[data-testid="trial-status-bar"]')).toBeNull();
      unmount();
      calls.length = 0;
    }
  });

  it('billing not set up on this deploy: the sheet says so instead of a dead checkout', async () => {
    summary = { ...base, billingReady: false, canCheckout: false, state: 'trial', daysLeft: 2, trialEndsAt: inDays(2) };
    renderWithClient(<TrialStatusBar />);
    expect(await screen.findByTestId('trial-status-bar')).toBeInTheDocument();
    expect(screen.queryByTestId('trial-bar-add-payment')).toBeNull();
    expect(screen.getByText('Details')).toBeInTheDocument();
  });
});

describe('BillingStatusCard — back from "Update card"', () => {
  it('charges the open invoice ONCE and says "You\'re all set"', async () => {
    summary = { ...base, state: 'past_due', cardOnFile: true };
    retryAnswer = { result: 'paid' };
    renderWithClient(<BillingStatusCard returnedFromCheckout={false} returnedFromCardUpdate />);
    expect(await screen.findByTestId('billing-all-set')).toHaveTextContent("You're all set");
    expect(calls.filter((c) => c.path === '/billing/retry-payment')).toHaveLength(1);
  });

  it('a declined new card says so and offers another try', async () => {
    summary = { ...base, state: 'past_due', cardOnFile: true };
    retryAnswer = { result: 'declined', message: 'Your card was declined.' };
    renderWithClient(<BillingStatusCard returnedFromCheckout={false} returnedFromCardUpdate />);
    expect(await screen.findByTestId('billing-card-declined')).toHaveTextContent('That card was declined too.');
    fireEvent.click(screen.getByTestId('billing-update-card'));
    expect(await screen.findByTestId('update-card-dialog')).toBeInTheDocument();
  });
});

describe('Add payment — VenueOS + AI (2026-10-12)', () => {
  const withAi = { ...base, aiPrices: { monthlyCents: 2500, annualCents: 25000 } };

  it('a trial is offered AI, ON by default: the AI prices, and checkout asks for the AI plan', async () => {
    summary = { ...withAi, state: 'trial', daysLeft: 12, trialEndsAt: inDays(12), aiPlan: 'trial' };
    renderWithClient(<TrialStatusBar />);
    fireEvent.click(await screen.findByTestId('trial-bar-add-payment'));
    const ai = await screen.findByTestId('add-payment-ai');
    expect(ai).toHaveTextContent('Include AI (+$5 per screen a month)');
    expect(screen.getByTestId('add-payment-total')).toHaveTextContent('2 screens × $250 = $500 per year');
    await act(async () => {
      fireEvent.click(screen.getByTestId('add-payment-continue'));
    });
    const co = calls.find((c) => c.path === '/billing/checkout')!;
    expect(JSON.parse(co.init.body)).toEqual({ billingPeriod: 'annual', ai: true });
  });

  it('…one tap turns AI off: the prices drop and checkout asks for the plan without AI', async () => {
    summary = { ...withAi, state: 'trial', daysLeft: 12, trialEndsAt: inDays(12), aiPlan: 'trial' };
    renderWithClient(<TrialStatusBar />);
    fireEvent.click(await screen.findByTestId('trial-bar-add-payment'));
    const box = (await screen.findByTestId('add-payment-ai')).querySelector('input')!;
    fireEvent.click(box);
    fireEvent.click(screen.getByRole('radio', { name: /Monthly/ }));
    expect(screen.getByTestId('add-payment-total')).toHaveTextContent('2 screens × $20 = $40 per month');
    await act(async () => {
      fireEvent.click(screen.getByTestId('add-payment-continue'));
    });
    const co = calls.find((c) => c.path === '/billing/checkout')!;
    expect(JSON.parse(co.init.body)).toEqual({ billingPeriod: 'monthly' });
  });

  it('a full AI plan: one more screen costs the AI price', async () => {
    summary = { ...withAi, state: 'active', period: 'monthly', cardOnFile: true, aiIncluded: true };
    renderWithClient(<SeatLimitNotice error={{ code: 'LICENSE_EXHAUSTED', body: { canAddSeat: true, seatLimit: 3 } }} onRetry={jest.fn()} />);
    await waitFor(() => expect(screen.getByTestId('seat-add-and-pair')).toHaveTextContent('$25/month'));
  });
});

describe('SeatLimitNotice (pairing dialog)', () => {
  it('a full card plan: "Add 1 screen ($25/month) and pair" adds the seat, then retries the pair', async () => {
    summary = { ...base, state: 'active', period: 'monthly', cardOnFile: true };
    const retry = jest.fn();
    renderWithClient(
      <SeatLimitNotice
        error={{ code: 'LICENSE_EXHAUSTED', body: { canAddSeat: true, seatLimit: 3, perScreenMonthlyCents: 2500 } }}
        onRetry={retry}
      />,
    );
    expect(await screen.findByText('Your plan covers 3 screens')).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(await screen.findByTestId('seat-add-and-pair'));
    });
    await waitFor(() => expect(retry).toHaveBeenCalledTimes(1));
    const seats = calls.find((c) => c.path === '/billing/seats')!;
    expect(JSON.parse(seats.init.body)).toEqual({ add: 1 });
  });

  it('trial full or ended: Add payment (no dead end)', async () => {
    summary = { ...base, state: 'trial_ended', daysLeft: 0, trialEndsAt: inDays(-1) };
    renderWithClient(<SeatLimitNotice error={{ code: 'TRIAL_ENDED' }} onRetry={jest.fn()} />);
    expect(await screen.findByText('Your free trial has ended')).toBeInTheDocument();
    fireEvent.click(await screen.findByTestId('seat-add-payment'));
    expect(await screen.findByTestId('add-payment-dialog')).toBeInTheDocument();
  });

  describe('a refusal only a person can settle', () => {
    const show = (code: string, body?: object) =>
      renderWithClient(<SeatLimitNotice error={{ code, body }} onRetry={jest.fn()} />).container;

    beforeEach(() => { summary = { ...base, billingReady: false, canCheckout: false, state: 'none' }; });

    it('an ended plan: the date in words, what keeps working, who to write to', () => {
      const box = show('LICENSE_EXPIRED', { tier: 'ANNUAL', expiresAt: '2026-12-24T00:00:00.000Z' });
      expect(box).toHaveTextContent('Your plan ended on December 24, 2026.');
      expect(box).toHaveTextContent('Screens you already added keep playing, and emergency alerts keep working.');
      expect(screen.getByRole('link', { name: 'support@venue-os.app' })).toHaveAttribute('href', 'mailto:support@venue-os.app');
    });

    it('a full plan with no one-tap fix, organization-wide or for one location', () => {
      expect(show('LICENSE_EXHAUSTED', { tier: 'ANNUAL', seatLimit: 5, seatsUsed: 5 })).toHaveTextContent('Your plan covers 5 screens, and all of them are in use or set aside.');
      expect(show('CUSTOMER_POOL_EXHAUSTED', { seatLimit: 8 })).toHaveTextContent('Your plan covers 8 screens');
      expect(show('LOCATION_ALLOCATION_EXHAUSTED')).toHaveTextContent('ask your organization’s administrator to set aside more screens');
    });

    it('a customer who can pay by card is sent to Plan & billing for a full plan', async () => {
      summary = { ...base, state: 'active', cardOnFile: true, canCheckout: false };
      show('LICENSE_EXHAUSTED', { seatLimit: 5 });
      expect(await screen.findByText(/change your plan on the Plan & billing page/)).toBeInTheDocument();
    });

    it('every refusal is in the person’s language, without license jargon', () => {
      for (const [locale, messages] of [['en', en], ['es', es], ['zh', zh]] as const) {
        __setTestLocale(locale, messages as never);
        for (const code of ['LICENSE_EXPIRED', 'LICENSE_INACTIVE', 'ORG_SUSPENDED', 'LICENSE_EXHAUSTED', 'CUSTOMER_POOL_EXHAUSTED', 'LOCATION_ALLOCATION_EXHAUSTED']) {
          const box = show(code, { tier: 'ANNUAL', status: 'PAST_DUE', seatLimit: 5, expiresAt: '2026-12-24T00:00:00.000Z' });
          expect(box.textContent).not.toMatch(/ANNUAL|claim|licen[sc]|corporate|renew|billingTrial\.|\{/i);
          expect(box.textContent!.length).toBeGreaterThan(20);
          cleanup();
        }
      }
    });
  });

  it('any other pairing error is left to the caller', () => {
    summary = { ...base, state: 'active' };
    const { container } = renderWithClient(<SeatLimitNotice error={{ code: 'SCREEN_PAIRING_CODE_INVALID' }} onRetry={jest.fn()} />);
    expect(container.innerHTML).toBe('');
  });
});
