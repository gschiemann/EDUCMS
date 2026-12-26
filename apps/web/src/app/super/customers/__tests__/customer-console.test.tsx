/**
 * Customer management console (2026-10-10) — the roster and the customer page, rendered for real
 * over a fake API. Proves: owner-only gate, server-side filters reach the query string (no
 * client-side filtering of a full list), no polling, license edit sends the right PATCH, suspend
 * goes through the confirm dialog, invoices only offered for invoice-billed customers, and the
 * one-time owner link is shown with a copy button.
 */
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { CustomerDetail, CustomerListResponse } from '@/lib/customer-console';
import { formatCents, listQueryString, DEFAULT_FILTERS, parseDollarsToCents, monthlyBillCents, seatTone } from '@/lib/customer-console';

const calls: Array<{ path: string; method: string; body?: any }> = [];
let role = 'SUPER_ADMIN';
const LIST: CustomerListResponse = {
  total: 2, page: 1, pageSize: 25, pages: 1,
  rows: [
    { id: 'c1', name: 'Acme Schools', slug: 'acme', vertical: 'K12', createdAt: '2026-01-01T00:00:00Z', archived: false, plan: 'ANNUAL', billingMode: 'INVOICE', licenseStatus: 'ACTIVE', status: 'past_due', seatLimit: 5, seatsUsed: 6, locations: 2, monthlyPriceCents: 2000, renewalDate: '2027-07-01T00:00:00Z', lastActivityAt: null, openInvoiceCents: 5000, overdueInvoices: 1 },
    { id: 'c2', name: 'Card Cafe', slug: 'card-cafe', vertical: 'QSR', createdAt: '2026-01-01T00:00:00Z', archived: false, plan: 'MONTHLY', billingMode: 'CARD', licenseStatus: 'ACTIVE', status: 'active', seatLimit: 10, seatsUsed: 2, locations: 0, monthlyPriceCents: 2500, renewalDate: null, lastActivityAt: '2026-10-01T00:00:00Z', openInvoiceCents: 0, overdueInvoices: 0 },
  ],
};
const DETAIL: CustomerDetail = {
  id: 'c1', name: 'Acme Schools', slug: 'acme', vertical: 'K12', createdAt: '2026-01-01T00:00:00Z', archived: false, status: 'active', seatsUsed: 6,
  license: { plan: 'ANNUAL', status: 'ACTIVE', billingMode: 'INVOICE', seatLimit: 5, monthlyPriceCents: 2000, renewalDate: null, contractRenewalDate: null, expiresAt: null, poNumber: 'PO-1', notes: null, suspendedAt: null, suspendReason: null, stripeManaged: false },
  cardCheckout: false, locations: [], admins: [],
  starterLogin: { state: 'pending', createdAt: null, expiresAt: '2026-10-17T00:00:00Z', claimedAt: null, ownerEmail: null },
  invoices: [{ id: 'i1', number: 'ARC-1', amountCents: 12000, currency: 'usd', poNumber: 'PO-1', periodStart: null, periodEnd: null, sentAt: '2026-10-01T00:00:00Z', dueAt: '2026-10-05T00:00:00Z', paidAt: null, status: 'SENT', overdue: true, notes: null }],
  branding: null, activity: [],
};

const apiFetch = jest.fn(async (path: string, opts: any = {}) => {
  calls.push({ path, method: opts.method ?? 'GET', body: opts.body instanceof FormData ? opts.body : opts.body ? JSON.parse(opts.body) : undefined });
  if (path.startsWith('/super/customers?') || path === '/super/customers') return LIST;
  if (path === '/super/customers/c1') return DETAIL;
  if (path === '/super/customers/c1/starter-link') return { url: 'https://app.test/claim-account/TOKEN', expiresAt: '2026-10-17T00:00:00Z' };
  return { ok: true };
});
jest.mock('@/lib/api-client', () => ({ apiFetch: (p: string, o?: any) => apiFetch(p, o) }));
jest.mock('@/lib/store', () => ({ useAppStore: (sel: (s: unknown) => unknown) => sel({ user: { id: 'u', role } }) }));
const appConfirm = jest.fn(async (_o?: any) => true);
const appPrompt = jest.fn(async (_o?: any) => 'Unpaid');
jest.mock('@/components/ui/app-dialog', () => ({ appConfirm: (o: any) => appConfirm(o), appPrompt: (o: any) => appPrompt(o) }));
// The address as the ROUTER reports it. `window.location` is left alone on
// purpose: during an in-app link it still shows the page the person came from.
let mockAddressQuery = '';
// The router changes the address inside a transition; a test that needs that
// provides the address through this context instead.
const mockRouterAddress = React.createContext<string | null>(null);
jest.mock('next/navigation', () => ({
  useParams: () => ({ id: 'c1' }),
  useRouter: () => ({ push: jest.fn() }),
  useSearchParams: () => {
    const routed = jest.requireActual<typeof React>('react').useContext(mockRouterAddress);
    return new URLSearchParams(routed ?? mockAddressQuery);
  },
}));
jest.mock('next/link', () => ({ __esModule: true, default: ({ href, children, ...rest }: any) => <a href={href} {...rest}>{children}</a> }));

import CustomersPage from '../page';
import { CustomerView } from '@/components/super/customers/CustomerDetailView';

function wrap(ui: React.ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

beforeEach(() => {
  calls.length = 0;
  mockAddressQuery = '';
  window.history.replaceState(null, '', '/');
  role = 'SUPER_ADMIN';
  jest.useRealTimers();
});
afterEach(cleanup);

describe('pure helpers', () => {
  it('sends only non-default filters', () => {
    expect(listQueryString(DEFAULT_FILTERS)).toBe('');
    expect(listQueryString({ ...DEFAULT_FILTERS, q: 'ac', status: 'suspended', page: 2 })).toBe('?q=ac&status=suspended&page=2');
  });
  it('parses dollars, monthly bill and seat tone', () => {
    expect(parseDollarsToCents('$1,200.50')).toBe(120050);
    expect(parseDollarsToCents('')).toBeNull();
    expect(parseDollarsToCents('12.345')).toBe('invalid');
    expect(monthlyBillCents({ seatsUsed: 3, monthlyPriceCents: 2000, billingMode: 'INVOICE' })).toBe(6000);
    expect(monthlyBillCents({ seatsUsed: 3, monthlyPriceCents: 2000, billingMode: 'COMP' })).toBe(0);
    expect(seatTone(6, 5)).toBe('bad');
    expect(seatTone(5, 5)).toBe('warn');
    expect(formatCents(12000)).toBe('$120.00');
  });
});

describe('/super/customers roster', () => {
  it('follows the address of an in-app link while the browser still shows the page before', async () => {
    // A tile on the overview: the router already names the filter, the
    // browser's own address (here '/') does not yet.
    mockAddressQuery = 'renewal=overdue';
    wrap(<CustomersPage />);
    await waitFor(() => expect(calls.some((c) => c.path.includes('renewal=overdue'))).toBe(true));
    // One request, with the filter: never the whole list first.
    expect(calls.filter((c) => c.path.startsWith('/super/customers')).map((c) => c.path)).toEqual(['/super/customers?renewal=overdue']);
  });

  it('starts again from the new address when a link opens this page while it is open', async () => {
    mockAddressQuery = 'renewal=overdue';
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const page = () => <QueryClientProvider client={qc}><CustomersPage /></QueryClientProvider>;
    const view = render(page());
    await waitFor(() => expect(calls.some((c) => c.path.includes('renewal=overdue'))).toBe(true));
    // A word typed into the search box belongs to the old list too.
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'acme' } });
    await waitFor(() => expect(calls.some((c) => c.path.includes('q=acme'))).toBe(true));

    // The menu's "Customers" link: same page, an address without a filter.
    mockAddressQuery = '';
    calls.length = 0;
    view.rerender(page());
    await waitFor(() => expect(calls.length).toBeGreaterThan(0));
    const last = calls[calls.length - 1].path;
    expect(last).not.toContain('renewal=');
    expect(last).not.toContain('q=');
    expect(screen.getByRole('searchbox')).toHaveValue('');
    // And a tile's address reached the same way applies its filter.
    mockAddressQuery = 'seats=over';
    calls.length = 0;
    view.rerender(page());
    await waitFor(() => expect(calls.some((c) => c.path.includes('seats=over'))).toBe(true));
  });

  it('after a typed word, Back and Forward, asks for what the address says', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    let go!: (query: string) => void;
    function Router() {
      const [address, setAddress] = React.useState('renewal=due30');
      go = (query) => act(() => React.startTransition(() => setAddress(query)));
      return <mockRouterAddress.Provider value={address}><CustomersPage /></mockRouterAddress.Provider>;
    }
    render(<QueryClientProvider client={qc}><Router /></QueryClientProvider>);
    const renewal = () => screen.getByLabelText('Renewal');
    const boxDelay = () => act(() => new Promise<void>((r) => { setTimeout(r, 400); }));
    await waitFor(() => expect(renewal()).toHaveValue('due30'));
    go(''); // the menu's "Customers"
    expect(renewal()).toHaveValue('');
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'pine' } });
    await waitFor(() => expect(calls.at(-1)!.path).toBe('/super/customers?q=pine'));
    go('renewal=due30'); // Back
    expect(renewal()).toHaveValue('due30');
    await boxDelay();
    go(''); // Forward
    await boxDelay();
    expect(screen.getByRole('searchbox')).toHaveValue('');
    expect(renewal()).toHaveValue('');
  });

  it('is owner-only and makes no request for anyone else', async () => {
    role = 'DISTRICT_ADMIN';
    wrap(<CustomersPage />);
    expect(await screen.findByText('Owner-only area')).toBeInTheDocument();
    expect(calls).toHaveLength(0);
  });

  it('renders rows with screens vs licenses, status, billing, and an overdue note', async () => {
    wrap(<CustomersPage />);
    const rows = await screen.findAllByTestId('customer-row');
    expect(rows).toHaveLength(2);
    const acme = within(rows[0]);
    expect(acme.getByText('Acme Schools')).toHaveAttribute('href', '/super/customers/c1');
    expect(acme.getByText('6 / 5')).toBeInTheDocument();
    expect(acme.getByText('Past due')).toBeInTheDocument();
    expect(acme.getByText('Invoice')).toBeInTheDocument();
    expect(acme.getByText('1 overdue invoice')).toBeInTheDocument();
    expect(screen.getByText('2 customers')).toBeInTheDocument();
  });

  it('a plan that ended reads "Ended", never a green "Active"', async () => {
    const active = LIST.rows[1];
    LIST.rows[1] = { ...active, status: 'ended', renewalDate: '2026-12-24T00:00:00Z', expiresAt: '2026-12-24T00:00:00Z' };
    try {
      wrap(<CustomersPage />);
      const cell = within((await screen.findAllByTestId('customer-row'))[1]);
      expect(cell.getByText('Ended').className).not.toContain('emerald');
      expect(cell.getByText('Dec 24, 2026')).toBeInTheDocument();
    } finally {
      LIST.rows[1] = active;
    }
  });

  it('an invoiced customer without a paid term reads "Not paid yet", one with a term or a card does not', async () => {
    const [acme, cafe] = LIST.rows;
    LIST.rows = [
      { ...acme, id: 'n1', name: 'New One', status: 'active', expiresAt: null },
      { ...acme, id: 'n2', name: 'Paid One', status: 'active', expiresAt: '2027-12-24T00:00:00Z' },
      { ...cafe, expiresAt: null },
    ];
    try {
      wrap(<CustomersPage />);
      const rows = await screen.findAllByTestId('customer-row');
      expect(rows.map((r) => within(r).queryByText('Not paid yet.') !== null)).toEqual([true, false, false]);
    } finally {
      LIST.rows = [acme, cafe];
    }
  });

  it('filters on the SERVER: a filter change is a new query string, not client filtering', async () => {
    wrap(<CustomersPage />);
    await screen.findAllByTestId('customer-row');
    fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'suspended' } });
    await waitFor(() => expect(calls.at(-1)!.path).toBe('/super/customers?status=suspended'));
    fireEvent.change(screen.getByLabelText('Screens / licenses'), { target: { value: 'over' } });
    await waitFor(() => expect(calls.at(-1)!.path).toBe('/super/customers?status=suspended&seats=over'));
  });

  it('debounces search into one request', async () => {
    jest.useFakeTimers();
    wrap(<CustomersPage />);
    await act(async () => { jest.advanceTimersByTime(0); });
    const box = screen.getByPlaceholderText('Search by name or account URL');
    fireEvent.change(box, { target: { value: 'a' } });
    fireEvent.change(box, { target: { value: 'ac' } });
    fireEvent.change(box, { target: { value: 'acm' } });
    await act(async () => { jest.advanceTimersByTime(350); });
    jest.useRealTimers();
    await waitFor(() => expect(calls.filter((c) => c.path.includes('q=')).map((c) => c.path)).toEqual(['/super/customers?q=acm']));
  });

  it('never polls: no new request after a long wait', async () => {
    jest.useFakeTimers();
    wrap(<CustomersPage />);
    await act(async () => { jest.advanceTimersByTime(1000); });
    const n = calls.length;
    await act(async () => { jest.advanceTimersByTime(10 * 60_000); });
    expect(calls.length).toBe(n);
  });
});

describe('customer page', () => {
  it('saves the license with one PATCH carrying the edited fields', async () => {
    wrap(<CustomerView c={DETAIL} />);
    fireEvent.change(screen.getByLabelText('Screen licenses'), { target: { value: '25' } });
    fireEvent.change(screen.getByLabelText('Price per screen / month (USD)'), { target: { value: '18.50' } });
    fireEvent.change(screen.getByLabelText('PO number'), { target: { value: 'PO-2' } });
    fireEvent.click(screen.getByText('Save changes'));
    await screen.findByText('Saved.');
    const patch = calls.find((c) => c.method === 'PATCH')!;
    expect(patch.path).toBe('/super/customers/c1/license');
    expect(patch.body).toMatchObject({ seatLimit: 25, monthlyPriceCents: 1850, poNumber: 'PO-2', billingMode: 'INVOICE', plan: 'ANNUAL', status: 'ACTIVE' });
  });

  it('refuses a bad price before calling the API', async () => {
    wrap(<CustomerView c={DETAIL} />);
    fireEvent.change(screen.getByLabelText('Price per screen / month (USD)'), { target: { value: 'twenty' } });
    fireEvent.click(screen.getByText('Save changes'));
    expect(await screen.findByText('Enter a price like 20 or 20.50.')).toBeInTheDocument();
    expect(calls.some((c) => c.method === 'PATCH')).toBe(false);
  });

  it('a Stripe-managed card customer cannot edit plan / price / billing method here', () => {
    wrap(<CustomerView c={{ ...DETAIL, license: { ...DETAIL.license!, billingMode: 'CARD', stripeManaged: true } }} />);
    expect(screen.getByLabelText('Price per screen / month (USD)')).toBeDisabled();
    expect(screen.getByLabelText('Billing method')).toBeDisabled();
    expect(screen.getByLabelText('Plan')).toBeDisabled();
  });

  it('suspends only after the confirm prompt, with the reason', async () => {
    wrap(<CustomerView c={DETAIL} />);
    fireEvent.click(screen.getByRole('tab', { name: 'Support access' }));
    fireEvent.click(screen.getByRole('button', { name: /Suspend/ }));
    await waitFor(() => expect(calls.some((c) => c.path === '/super/customers/c1/suspend')).toBe(true));
    expect(appPrompt).toHaveBeenCalled();
    expect(calls.find((c) => c.path === '/super/customers/c1/suspend')!.body).toEqual({ reason: 'Unpaid' });
  });

  it('records an invoice and marks one paid', async () => {
    wrap(<CustomerView c={DETAIL} />);
    expect(screen.getByText('Overdue', { exact: false })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Invoice #'), { target: { value: 'ARC-2' } });
    fireEvent.change(screen.getByLabelText('Amount (USD)'), { target: { value: '1200' } });
    fireEvent.click(screen.getByText('Add invoice'));
    await waitFor(() => expect(calls.find((c) => c.path === '/super/customers/c1/invoices')?.body).toMatchObject({ number: 'ARC-2', amountCents: 120000 }));
    fireEvent.click(screen.getByText('Mark paid'));
    await waitFor(() => expect(calls.find((c) => c.path === '/super/customers/c1/invoices/i1')?.body).toEqual({ status: 'PAID' }));
  });

  it.each([
    ['Mark paid', 'PAID', 'It does not start or renew the 12 months.', true],
    ['Mark past due', 'PAST_DUE', 'sees the invoice as overdue', false],
    ['Void', 'VOID', 'The invoice is cancelled', true],
  ])('"%s" asks first, names the customer, the amount and the effect, and Cancel changes nothing', async (button, status, effect, final) => {
    const change = () => calls.filter((c) => c.path === '/super/customers/c1/invoices/i1');
    wrap(<CustomerView c={DETAIL} />);
    appConfirm.mockClear();
    appConfirm.mockResolvedValueOnce(false);
    fireEvent.click(screen.getByRole('button', { name: button }));
    await waitFor(() => expect(appConfirm).toHaveBeenCalledTimes(1));
    const asked = appConfirm.mock.calls[0][0];
    expect(asked.title).toBe(`${button}: ARC-1`);
    expect(asked.message).toContain('Acme Schools, $120.00');
    expect(asked.message).toContain(effect);
    expect(asked.message.includes('cannot undo')).toBe(final);
    await act(async () => {});
    expect(change()).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: button }));
    await waitFor(() => expect(change().map((c) => c.body)).toEqual([{ status }]));
  });

  it('marks 12 months paid after a confirm, settling the open invoice', async () => {
    wrap(<CustomerView c={DETAIL} />);
    expect(screen.getByText('Not paid yet.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Paid – 12 months' }));
    await waitFor(() => expect(calls.find((c) => c.path === '/super/customers/c1/paid-year')?.body).toEqual({ currentRenewalDate: null, currentExpiresAt: null, invoiceId: 'i1' }));
    expect(appConfirm).toHaveBeenCalled();
  });

  it('renews from the paid-through date, and the license form follows the new date', async () => {
    const paid = (d: string) => ({ ...DETAIL, invoices: [], license: { ...DETAIL.license!, contractRenewalDate: d, expiresAt: d } });
    const qc = new QueryClient();
    const ui = (d: string) => <QueryClientProvider client={qc}><CustomerView c={paid(d)} /></QueryClientProvider>;
    const view = render(ui('2098-03-01T00:00:00.000Z'));
    expect(screen.getByText('Paid through Mar 1, 2098.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Renew 12 months' }));
    await waitFor(() => expect(calls.find((c) => c.path === '/super/customers/c1/paid-year')?.body).toEqual({ currentRenewalDate: '2098-03-01T00:00:00.000Z', currentExpiresAt: '2098-03-01T00:00:00.000Z', invoiceId: null }));
    expect(appConfirm).toHaveBeenLastCalledWith(expect.objectContaining({ message: 'This adds 12 months after Mar 1, 2098.' }));
    view.rerender(ui('2099-03-01T00:00:00.000Z'));
    expect(screen.getByLabelText('Renewal date')).toHaveValue('2099-03-01');
  });

  it('late in a Pacific afternoon, everything pressed today says today, and saving a note leaves the paid term alone', async () => {
    // 16:05 on Dec 25 in Los Angeles is already Dec 26 in UTC.
    const real = Date.prototype.toLocaleDateString;
    const spy = jest.spyOn(Date.prototype, 'toLocaleDateString').mockImplementation(function (this: Date, l?: any, o?: any) {
      return real.call(this, l, { timeZone: 'America/Los_Angeles', ...o });
    });
    try {
      const now = '2026-12-26T00:05:00.000Z';
      const end = '2099-12-26T00:05:00.000Z';
      wrap(<CustomerView c={{
        ...DETAIL,
        license: { ...DETAIL.license!, contractRenewalDate: end, expiresAt: end },
        invoices: [{ ...DETAIL.invoices[0], sentAt: now, dueAt: '2027-01-24T00:00:00.000Z', paidAt: now, status: 'PAID', overdue: false }],
      }} />);
      expect(screen.getByText('Paid through Dec 25, 2099.')).toBeInTheDocument();
      expect(screen.getByLabelText('Renewal date')).toHaveValue('2099-12-25');
      expect(document.body).toHaveTextContent(/Dec 25, 2026/);
      expect(document.body).toHaveTextContent(/· Dec 25, 2026/);
      // A typed due date stays the day that was typed.
      expect(document.body).toHaveTextContent(/Jan 24, 2027/);
      expect(document.body).not.toHaveTextContent(/Dec 26/);
      fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
      await waitFor(() => expect(calls.find((c) => c.method === 'PATCH')?.body.renewalDate).toBe(end));
    } finally {
      spy.mockRestore();
    }
  });

  it('a typed renewal date is not called paid; the button still sends that date', async () => {
    const d = '2098-03-01T00:00:00.000Z';
    wrap(<CustomerView c={{ ...DETAIL, invoices: [], license: { ...DETAIL.license!, contractRenewalDate: d, expiresAt: null } }} />);
    expect(screen.getByText('Renewal date Mar 1, 2098. Not marked paid yet.')).toBeInTheDocument();
    expect(screen.queryByText(/Paid through|new screens cannot be paired/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Paid – 12 months' }));
    await waitFor(() => expect(calls.find((c) => c.path === '/super/customers/c1/paid-year')?.body).toEqual({ currentRenewalDate: d, currentExpiresAt: null, invoiceId: null }));
    // Nothing was paid before, so the 12 months start today, and the confirm says so.
    expect(appConfirm).toHaveBeenLastCalledWith(expect.objectContaining({ message: 'This turns the account on for 12 months, starting today.' }));
  });

  it('a paid term that is over says it ended and starts again today; a past renewal date that was never paid did not end', async () => {
    const d = '2020-03-01T00:00:00.000Z';
    wrap(<CustomerView c={{ ...DETAIL, license: { ...DETAIL.license!, contractRenewalDate: d, expiresAt: d } }} />);
    expect(screen.getByText(/^Ended Mar 1, 2020\./)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Paid – 12 months' }));
    await waitFor(() => expect(appConfirm).toHaveBeenLastCalledWith(expect.objectContaining({ message: expect.stringContaining('This turns the account on for 12 months, starting today.') })));
    cleanup();
    wrap(<CustomerView c={{ ...DETAIL, license: { ...DETAIL.license!, contractRenewalDate: d, expiresAt: null } }} />);
    expect(screen.queryByText(/^Ended/)).toBeNull();
    expect(screen.getByText(/^Renewal date Mar 1, 2020 has passed\. This is a reminder only; it does not stop new screens\./)).toBeInTheDocument();
    expect(screen.queryByText(/cannot be paired/)).toBeNull();
  });

  it('offers no 12-month button to a card subscriber or a complimentary customer', () => {
    wrap(<CustomerView c={{ ...DETAIL, license: { ...DETAIL.license!, billingMode: 'CARD', stripeManaged: true } }} />);
    expect(screen.queryByRole('button', { name: 'Paid – 12 months' })).toBeNull();
    cleanup();
    wrap(<CustomerView c={{ ...DETAIL, license: { ...DETAIL.license!, billingMode: 'COMP' } }} />);
    expect(screen.queryByRole('button', { name: 'Paid – 12 months' })).toBeNull();
  });

  it('a card customer gets no invoice form', () => {
    wrap(<CustomerView c={{ ...DETAIL, invoices: [], license: { ...DETAIL.license!, billingMode: 'CARD' } }} />);
    expect(screen.queryByText('Add invoice')).toBeNull();
    expect(screen.getByText('Invoices are tracked for customers billed by invoice or purchase order.')).toBeInTheDocument();
  });

  it('creates a new one-time owner link and shows it with a copy button', async () => {
    wrap(<CustomerView c={DETAIL} />);
    fireEvent.click(screen.getByRole('tab', { name: 'People' }));
    fireEvent.click(screen.getByText('Create a new set-up link'));
    const box = await screen.findByTestId('one-time-link');
    expect(within(box).getByDisplayValue('https://app.test/claim-account/TOKEN')).toBeInTheDocument();
    expect(within(box).getByText('Copy link')).toBeInTheDocument();
  });
});


describe('business customer workflows', () => {
  it('saves a custom fixed-price package and pooled corporate billing', async () => {
    wrap(<CustomerView c={DETAIL} />);
    fireEvent.change(screen.getByLabelText('Custom package name'), { target: { value: 'Campus Plus' } });
    fireEvent.change(screen.getByLabelText('Fixed package / month (USD)'), { target: { value: '850' } });
    fireEvent.click(screen.getByLabelText('Corporate billing across locations'));
    fireEvent.click(screen.getByText('Save changes'));
    await waitFor(() => expect(calls.find(c => c.path.endsWith('/license'))?.body).toMatchObject({ packageName: 'Campus Plus', packagePriceCents: 85000, pooledSeats: true }));
  });

  it('updates branding through the consent-gated API', async () => {
    wrap(<CustomerView c={DETAIL} />);
    fireEvent.click(screen.getByRole('tab', { name: 'Branding' }));
    fireEvent.change(screen.getByLabelText('Display name'), { target: { value: 'Acme Learning' } });
    fireEvent.change(screen.getByLabelText('Logo URL'), { target: { value: 'https://example.com/logo.png' } });
    fireEvent.click(screen.getByText('Save branding'));
    await waitFor(() => expect(calls.find(c => c.path.endsWith('/branding'))?.body).toMatchObject({ displayName: 'Acme Learning', logoUrl: 'https://example.com/logo.png' }));
  });

  it('creates a child location under the selected parent', async () => {
    wrap(<CustomerView c={{ ...DETAIL, locations: [{ id: 'region', name: 'North region', slug: 'north', archived: false, seatsUsed: 2, depth: 1 }] }} />);
    fireEvent.click(screen.getByRole('tab', { name: 'Locations' }));
    fireEvent.change(screen.getByLabelText('Location name'), { target: { value: 'North school' } });
    fireEvent.change(screen.getByLabelText('Parent organization / location'), { target: { value: 'region' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add a location' }));
    await waitFor(() => expect(calls.find(c => c.path.endsWith('/locations'))?.body).toEqual({ name: 'North school', parentId: 'region' }));
  });

  it('allocates screen allowance for a pooled location without changing the parent contract', async () => {
    wrap(<CustomerView c={{ ...DETAIL, license: { ...DETAIL.license!, pooledSeats: true }, locations: [{ id: 'north', name: 'North school', slug: 'north', archived: false, seatsUsed: 2, depth: 1, allocatedSeats: 3 }] }} />);
    fireEvent.click(screen.getByRole('tab', { name: 'Locations' }));
    fireEvent.change(screen.getByLabelText('Screen allowance for North school'), { target: { value: '4' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(calls.find(c => c.path.endsWith('/north/allocation'))?.body).toEqual({ seatLimit: 4 }));
    expect(calls.some(c => c.path.endsWith('/license'))).toBe(false);
  });

  it('updates Stripe quantity only after explicit proration confirmation', async () => {
    wrap(<CustomerView c={{ ...DETAIL, license: { ...DETAIL.license!, billingMode: 'CARD', stripeManaged: true } }} />);
    fireEvent.change(screen.getByLabelText('Screen licenses'), { target: { value: '12' } });
    fireEvent.click(screen.getByText('Update card subscription screens'));
    await waitFor(() => expect(calls.find(c => c.path.endsWith('/card-seats'))?.body).toEqual({ quantity: 12, confirmProration: true }));
    expect(appConfirm).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining('prorated adjustment on the next invoice') }));
  });

  it('uploads an actual multipart invoice attachment and rejects oversized PDFs locally', async () => {
    wrap(<CustomerView c={DETAIL} />);
    const input = screen.getByLabelText('Upload PDF for ARC-1');
    const file = new File(['%PDF-1.4 test fixture'], 'ARC-1.pdf', { type: 'application/pdf' });
    fireEvent.change(input, { target: { files: [file] } });
    await waitFor(() => expect(calls.some(c => c.path.endsWith('/i1/pdf'))).toBe(true));
    expect(calls.find(c => c.path.endsWith('/i1/pdf'))?.body.get('file')).toBe(file);
    const oversized = new File([new Uint8Array(10 * 1024 * 1024 + 1)], 'large.pdf', { type: 'application/pdf' });
    fireEvent.change(input, { target: { files: [oversized] } });
    expect(await screen.findByText('Choose a PDF file up to 10 MB.')).toBeInTheDocument();
    expect(calls.filter(c => c.path.endsWith('/i1/pdf'))).toHaveLength(1);
  });
});
