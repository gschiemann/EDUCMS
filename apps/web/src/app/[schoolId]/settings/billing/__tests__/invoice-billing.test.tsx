/**
 * Customer console (2026-10-10): an organisation billed by invoice / PO (through ARC) or comp'd
 * sees "billed by invoice" and NO card checkout on its own Billing page; a CARD customer's page is
 * unchanged. The REAL page over a fake API.
 */
import React from 'react';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { __setTestLocale } from '../../../../../../test-mocks/next-intl';
import es from '@/i18n/messages/es.json';
import zh from '@/i18n/messages/zh.json';

const TIERS = [
  { id: 'MONTHLY', name: 'Monthly', blurb: '', monthlyPriceCents: 2500, annualPriceCents: null, features: [], recommended: false },
  { id: 'ANNUAL', name: 'Annual', blurb: '', monthlyPriceCents: null, annualPriceCents: 24000, features: [], recommended: true },
];
let account: any = null;
let accountGate: Promise<void> | null = null;
let monthlyPriceCents: number | null = 2000;
const apiFetch = jest.fn(async (path: string) => {
  if (path === '/license/current') return { tier: 'ANNUAL', seatLimit: 10, seatsUsed: 3, status: 'ACTIVE', isPilot: false, monthlyPriceCents };
  if (path === '/license/tiers') return TIERS;
  if (path === '/billing/invoices') return { stripeEnabled: true, invoices: [] };
  if (path === '/billing/status') return { stripeEnabled: true };
  if (path === '/billing/account') {
    if (accountGate) await accountGate;
    if (account instanceof Error) throw account;
    return account;
  }
  if (path === '/ai/allowance') return null;
  throw new Error(`fake API: unexpected GET ${path}`);
});
jest.mock('@/lib/api-client', () => ({ apiFetch: (path: string) => apiFetch(path) }));
jest.mock('@/hooks/use-api', () => {
  const actual = jest.requireActual('@/hooks/use-api');
  return { ...actual, useTenant: () => ({ data: { name: 'Acme' } }) };
});
jest.mock('@/components/settings/shell/SettingsPageFrame', () => ({
  SettingsPageFrame: ({ children, context, searchItems }: { children: React.ReactNode; context?: React.ReactNode; searchItems?: Array<{ label: string; anchor?: string }> }) => <div data-testid="frame" data-search={JSON.stringify(searchItems)}><aside data-testid="rail">{context}</aside>{children}</div>,
}));
jest.mock('next/navigation', () => ({ useParams: () => ({ schoolId: 'acme' }) }));
jest.mock('@/components/ui/app-dialog', () => ({ appAlert: jest.fn() }));

import BillingPage from '../page';

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}><BillingPage /></QueryClientProvider>);
}
afterEach(() => {
  cleanup();
  monthlyPriceCents = 2000;
  accountGate = null;
});

it('INVOICE: says billed by invoice, shows PO + ARC invoices, and offers no card checkout', async () => {
  account = {
    billingMode: 'INVOICE', cardCheckout: false, invoiceBilled: true, comp: false, poNumber: 'PO-77', renewalDate: '2027-07-01T00:00:00Z',
    invoices: [{ number: 'ARC-1001', amountCents: 50000, currency: 'usd', sentAt: '2026-10-01T00:00:00Z', dueAt: '2026-10-31T00:00:00Z', paidAt: null, status: 'SENT', overdue: false }],
  };
  renderPage();
  expect(await screen.findByText('Billed by invoice')).toBeInTheDocument();
  expect(screen.getByText('PO-77')).toBeInTheDocument();
  // The invoice is rendered twice: a table from md up, stacked cards on a
  // phone (CSS picks one; jsdom shows both).
  expect(within(screen.getByRole('table')).getByText('ARC-1001')).toBeInTheDocument();
  expect(within(screen.getByTestId('account-invoice-cards')).getByText('ARC-1001')).toBeInTheDocument();
  expect(screen.queryByText(/Choose Monthly|Choose Annual/)).toBeNull();
  expect(screen.queryByText('Manage billing')).toBeNull();
});

it('INVOICE: the renewal, issued and due dates are the calendar days that were entered, west of Greenwich too', async () => {
  const real = Date.prototype.toLocaleDateString;
  // A browser on Pacific time: any call that names no zone gets it.
  const spy = jest.spyOn(Date.prototype, 'toLocaleDateString').mockImplementation(function (this: Date, l?: any, o?: any) {
    return real.call(this, l, { timeZone: 'America/Los_Angeles', ...o });
  });
  try {
    account = {
      billingMode: 'INVOICE', cardCheckout: false, invoiceBilled: true, comp: false, poNumber: null, renewalDate: '2027-12-25T00:00:00.000Z',
      invoices: [{ number: 'INV-1', amountCents: 48000, currency: 'usd', sentAt: '2026-12-25T00:00:00.000Z', dueAt: '2027-01-24T00:00:00.000Z', paidAt: null, status: 'SENT', overdue: false }],
    };
    renderPage();
    const box = await screen.findByTestId('offline-billing');
    expect(within(box).getByText('Dec 25, 2027')).toBeInTheDocument();
    expect(within(box).getByText('Dec 25, 2026')).toBeInTheDocument();
    expect(within(box).getByText('Jan 24, 2027')).toBeInTheDocument();
    expect(within(box).getByTestId('account-invoice-cards')).toHaveTextContent('Dec 25, 2026 · Due Jan 24, 2027');
  } finally {
    spy.mockRestore();
  }
});

it('INVOICE: one renewal date everywhere, the price per screen, and no monthly spend or card wording', async () => {
  account = {
    billingMode: 'INVOICE', cardCheckout: false, invoiceBilled: true, comp: false, poNumber: null, renewalDate: '2027-12-25T00:00:00.000Z', invoices: [],
  };
  const { container } = renderPage();
  await screen.findByTestId('offline-billing');
  await screen.findByText('$20.00');
  expect(container).toHaveTextContent('$20.00 / screen / month');
  // The account box, the plan card and the rail say the same thing.
  expect(screen.getAllByText('Dec 25, 2027')).toHaveLength(3);
  expect(within(screen.getByTestId('rail')).getByText('Dec 25, 2027')).toBeInTheDocument();
  expect(container).not.toHaveTextContent(/This month|No billing date|Next invoice|Payment service|Stripe|monthly bill|customer portal/i);
  expect(container).toHaveTextContent('Questions about your plan or an invoice?');
});

it('INVOICE: nothing about cards or Stripe while the account answer is on its way', async () => {
  let open = () => {};
  accountGate = new Promise<void>((resolve) => { open = resolve; });
  account = { billingMode: 'INVOICE', cardCheckout: false, invoiceBilled: true, comp: false, poNumber: null, renewalDate: '2027-12-25T00:00:00.000Z', invoices: [] };
  const { container } = renderPage();
  // Everything else has answered: the seats in the rail come from the license.
  await waitFor(() => expect(screen.getByTestId('rail')).toHaveTextContent('3 / 10'));
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
  const cardWords = /Stripe|This month|Next invoice|Payment service|Choose (Monthly|Annual)|Manage billing|monthly bill|\$/i;
  expect(container).not.toHaveTextContent(cardWords);
  // A link to the plans section still has its target while it loads.
  expect(document.getElementById('bill-plans')).not.toBeNull();
  await act(async () => { open(); });
  await screen.findByTestId('offline-billing');
  expect(document.getElementById('bill-plans')).toBeNull();
});

it('a failed account request: the page is the card version, as before', async () => {
  account = new Error('unavailable');
  renderPage();
  expect(await screen.findByText('Choose Monthly')).toBeInTheDocument();
  expect(screen.getByText('This month')).toBeInTheDocument();
});

it.each([null, 0])('INVOICE with no price set (%s): no price line at all', async (price) => {
  monthlyPriceCents = price;
  account = { billingMode: 'INVOICE', cardCheckout: false, invoiceBilled: true, comp: false, poNumber: null, renewalDate: null, invoices: [] };
  const { container } = renderPage();
  await screen.findByTestId('offline-billing');
  await screen.findByText('Screens in use');
  expect(container).not.toHaveTextContent(/\$|\/ month|No charge|free trial/i);
});

it('INVOICE without a renewal date: no empty renewal line', async () => {
  account = { billingMode: 'INVOICE', cardCheckout: false, invoiceBilled: true, comp: false, poNumber: null, renewalDate: null, invoices: [] };
  const { container } = renderPage();
  await screen.findByText('$20.00');
  await screen.findByTestId('offline-billing');
  expect(container).not.toHaveTextContent(/Renew|Paid through|No billing date/);
});

const invoiceAccount = (over: Record<string, unknown>) => ({
  billingMode: 'INVOICE', cardCheckout: false, invoiceBilled: true, comp: false, poNumber: null, renewalDate: null, expiresAt: null, invoices: [], ...over,
});

it('INVOICE, plan ended: says so in plain words, what still works, what does not, and whom to write to', async () => {
  account = invoiceAccount({ renewalDate: '2020-12-24T00:00:00.000Z', expiresAt: '2020-12-24T00:00:00.000Z' });
  const { container } = renderPage();
  const notice = await screen.findByTestId('plan-ended');
  expect(notice).toHaveTextContent('Your plan ended on Dec 24, 2020.');
  expect(notice).toHaveTextContent('Your screens keep playing and emergency alerts keep working. New screens cannot be added until the plan is renewed.');
  expect(within(notice).getByRole('link', { name: 'support@venue-os.app' })).toHaveAttribute('href', 'mailto:support@venue-os.app');
  await screen.findByText('Screens in use');
  expect(within(screen.getByTestId('rail')).getByText('Ended')).toBeInTheDocument();
  expect(container).not.toHaveTextContent(/Renews|Paid through|\bActive\b/);
});

it('INVOICE, plan running: "Paid through" its end date, and no notice', async () => {
  account = invoiceAccount({ renewalDate: '2098-12-24T00:00:00.000Z', expiresAt: '2098-12-24T00:00:00.000Z' });
  const { container } = renderPage();
  await screen.findByText('Screens in use');
  expect(screen.getAllByText('Paid through')).toHaveLength(3);
  expect(screen.getByText('Active')).toBeInTheDocument();
  expect(screen.queryByTestId('plan-ended')).toBeNull();
  expect(container).not.toHaveTextContent('Renews');
});

it('INVOICE, a typed renewal date that passed with no end date: the plan did not end', async () => {
  account = invoiceAccount({ renewalDate: '2020-12-24T00:00:00.000Z' });
  const { container } = renderPage();
  await screen.findByText('Screens in use');
  expect(screen.getAllByText('Renewal date')).toHaveLength(3);
  expect(screen.queryByTestId('plan-ended')).toBeNull();
  expect(container).not.toHaveTextContent(/Renews|Ended/);
});

it('settings search: "Invoices" lands on the invoice list, and is not offered to a complimentary customer', async () => {
  const anchors = () => (JSON.parse(screen.getByTestId('frame').getAttribute('data-search')!) as Array<{ anchor: string }>).map((i) => i.anchor);
  account = { billingMode: 'INVOICE', cardCheckout: false, invoiceBilled: true, comp: false, poNumber: null, renewalDate: null, invoices: [] };
  renderPage();
  const box = await screen.findByTestId('offline-billing');
  expect(anchors()).toContain('bill-invoices');
  expect(box.querySelector('#bill-invoices')).toHaveTextContent('No invoices yet.');
  cleanup();
  account = { billingMode: 'COMP', cardCheckout: false, invoiceBilled: false, comp: true, poNumber: null, renewalDate: null, invoices: [] };
  renderPage();
  await screen.findByText('Complimentary account');
  expect(anchors()).not.toContain('bill-invoices');
});

it('INVOICE: a moment pressed late in a Pacific afternoon is that day, as on the owner console', async () => {
  const real = Date.prototype.toLocaleDateString;
  const spy = jest.spyOn(Date.prototype, 'toLocaleDateString').mockImplementation(function (this: Date, l?: any, o?: any) {
    return real.call(this, l, { timeZone: 'America/Los_Angeles', ...o });
  });
  try {
    account = {
      billingMode: 'INVOICE', cardCheckout: false, invoiceBilled: true, comp: false, poNumber: null, renewalDate: '2099-12-26T00:05:00.000Z', expiresAt: '2099-12-26T00:05:00.000Z',
      invoices: [{ number: 'INV-1', amountCents: 48000, currency: 'usd', sentAt: '2026-12-26T00:05:00.000Z', dueAt: '2027-01-24T00:00:00.000Z', paidAt: '2026-12-26T00:05:00.000Z', status: 'PAID', overdue: false }],
    };
    renderPage();
    const box = await screen.findByTestId('offline-billing');
    expect(within(box).getByText('Dec 25, 2099')).toBeInTheDocument();
    expect(within(box).getByText('Dec 25, 2026')).toBeInTheDocument();
    expect(within(box).getByText('Jan 24, 2027')).toBeInTheDocument();
    expect(box).not.toHaveTextContent('Dec 26');
  } finally {
    spy.mockRestore();
  }
});

it('COMP: complimentary, no checkout', async () => {
  account = { billingMode: 'COMP', cardCheckout: false, invoiceBilled: false, comp: true, poNumber: null, renewalDate: null, invoices: [] };
  renderPage();
  expect(await screen.findByText('Complimentary account')).toBeInTheDocument();
  await screen.findByText('Screens in use');
  expect(document.body).not.toHaveTextContent(/\$20\.00|free trial|Stripe/i);
  expect(screen.queryByText(/Choose Monthly|Choose Annual/)).toBeNull();
});

it('CARD: the existing Stripe checkout is still offered', async () => {
  account = { billingMode: 'CARD', cardCheckout: true, invoiceBilled: false, comp: false, poNumber: null, renewalDate: null, invoices: [] };
  renderPage();
  expect(await screen.findByText('Choose Monthly')).toBeInTheDocument();
  expect(screen.queryByTestId('offline-billing')).toBeNull();
  expect(await screen.findByText('This month')).toBeInTheDocument();
  expect(screen.getByText('$60.00', { selector: 'strong' })).toBeInTheDocument();
  expect(within(screen.getByTestId('rail')).getByText('Payment service')).toBeInTheDocument();
  expect(screen.getByText(/handled securely by Stripe/)).toBeInTheDocument();
});

it.each([
  ['es', es, 'Anual', '10 dic 2026'],
  ['zh', zh, '年付', '2026年12月10日'],
] as const)('%s: the plan name and the date it ended are in the page language', async (locale, messages, plan, date) => {
  // A browser in Los Angeles, where that midnight UTC is still Dec 9: the plan ends on the day that was typed.
  const real = Date.prototype.toLocaleDateString;
  const spy = jest.spyOn(Date.prototype, 'toLocaleDateString').mockImplementation(function (this: Date, l?: any, o?: any) {
    return real.call(this, l, { timeZone: 'America/Los_Angeles', ...o });
  });
  __setTestLocale(locale, messages);
  try {
    account = { billingMode: 'INVOICE', cardCheckout: false, invoiceBilled: true, comp: false, poNumber: null, renewalDate: null, expiresAt: '2026-12-10T00:00:00.000Z', invoices: [] };
    const now = jest.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-25T12:00:00Z'));
    renderPage();
    expect(await screen.findByTestId('plan-ended')).toHaveTextContent(date);
    expect(screen.getAllByText(plan).length).toBeGreaterThan(0);
    expect(screen.queryByText('Annual')).toBeNull();
    // es-US is month-first in some browsers, so the page must not ask for it.
    expect(spy.mock.calls.map((c) => c[0])).not.toContain('es-US');
    now.mockRestore();
  } finally {
    spy.mockRestore();
    __setTestLocale('en');
  }
});
