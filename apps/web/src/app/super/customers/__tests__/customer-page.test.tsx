/**
 * The customer's page answers what the owner asks of it (2026-12-26): a way
 * into the dashboard once the customer said yes, and out again; what is true
 * about the set-up link; changes in sentences; and a word when something was
 * saved. Rendered for real over a fake API.
 */
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { CustomerDetail } from '@/lib/customer-console';
import type { SupportAccessState, SupportGrant } from '@/lib/support-access';

const calls: Array<{ path: string; method: string; body?: any }> = [];
let detail: CustomerDetail;
let support: SupportAccessState;
let tenants: any[];
let user: any;
let emailDelivered = true;
let invoiceRows: any[] = [];
const sent = (method: string) => calls.filter((c) => c.method === method);

const apiFetch = jest.fn(async (path: string, opts: any = {}) => {
  calls.push({ path, method: opts.method ?? 'GET', body: opts.body ? JSON.parse(opts.body) : undefined });
  if (path === '/tenants/accessible') return { current: user.tenantId, tenants };
  if (path.endsWith('/support-access')) return support;
  if (path.startsWith('/super/customers/invoices')) return { rows: invoiceRows, total: invoiceRows.length, page: 1, pageSize: 25, pages: 1 };
  if (path === '/super/customers/c1') return detail;
  if (path.endsWith('/starter-link/email') || path.includes('invite')) return { url: 'https://app.test/claim-account/T', expiresAt: '2027-01-02T00:00:00Z', emailDelivered };
  return { ok: true };
});
jest.mock('@/lib/api-client', () => ({ apiFetch: (p: string, o?: any) => apiFetch(p, o) }));
jest.mock('@/lib/store', () => ({ useAppStore: (sel: (s: unknown) => unknown) => sel({ user, activeTenant: 'venueos' }) }));
const appConfirm = jest.fn(async (_o?: any) => true);
jest.mock('@/components/ui/app-dialog', () => ({ appConfirm: (o: any) => appConfirm(o), appPrompt: jest.fn() }));
const switchToTenant = jest.fn(async (..._a: any[]): Promise<any> => ({ ok: true }));
jest.mock('@/hooks/use-tenant-switch', () => ({ useTenantSwitch: () => ({ switchToTenant, switchingId: null, error: null }) }));
jest.mock('next/link', () => ({ __esModule: true, default: ({ href, children, ...rest }: any) => <a href={href} {...rest}>{children}</a> }));

import { CustomerView } from '@/components/super/customers/CustomerDetailView';
import InvoicesPage from '@/app/super/invoices/page';
import { CustomerActivity } from '@/components/super/customers/CustomerActivity';
import { SupportAccessCard } from '@/components/super/customers/SupportAccessCard';
import StaffInsideBar from '@/components/super/StaffInsideBar';
import { placeToLeaveTo, rememberStaffPlace } from '@/lib/staff-inside';

const invoice = (over: any = {}) => ({
  id: 'i1', number: 'ARC-1', amountCents: 12000, currency: 'usd', poNumber: null, periodStart: null, periodEnd: null,
  sentAt: '2026-12-01T00:00:00Z', dueAt: null, paidAt: null, status: 'SENT', overdue: false, notes: null, ...over,
});
const base = (): CustomerDetail => ({
  id: 'c1', name: 'Alpha Diner', slug: 'alpha', vertical: 'QSR', createdAt: '2026-12-01T00:00:00Z', archived: false, status: 'active', seatsUsed: 1,
  license: { plan: 'ANNUAL', status: 'ACTIVE', billingMode: 'INVOICE', seatLimit: 10, monthlyPriceCents: 2000, renewalDate: null, contractRenewalDate: null, expiresAt: null, poNumber: null, notes: null, suspendedAt: null, suspendReason: null, stripeManaged: false, pooledSeats: true },
  cardCheckout: false, admins: [], locations: [{ id: 'l1', name: 'North', slug: 'north', archived: false, seatsUsed: 1, allocatedSeats: null }],
  starterLogin: { state: 'pending', createdAt: '2026-12-20T10:00:00.000Z', expiresAt: '2026-12-27T00:00:00Z', claimedAt: null, ownerEmail: null },
  invoices: [], branding: null, activity: [],
}) as unknown as CustomerDetail;
const grant = (over: Partial<SupportGrant> = {}): SupportGrant => ({
  id: 'g1', tenantId: 'c1', kind: 'REQUEST', status: 'ACTIVE', active: true, reason: 'x', note: null, scopeTenantIds: [], requestedDurationMinutes: 60,
  requestedByEmail: null, decidedByEmail: null, revokedByEmail: null, createdAt: null, decidedAt: null, startsAt: '2026-12-26T10:00:00Z', expiresAt: '2026-12-26T23:40:00Z', revokedAt: null, ...over,
});
const none = (): SupportAccessState => ({ tenantId: 'c1', active: null, pending: [], history: [], locations: [{ id: 'l1', name: 'North', slug: 'north' }, { id: 'l2', name: 'South', slug: 'south' }], reach: null, internal: false });

function show(ui: React.ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrap = (el: React.ReactElement) => <QueryClientProvider client={qc}>{el}</QueryClientProvider>;
  const view = render(wrap(ui));
  return { ...view, update: (el: React.ReactElement) => view.rerender(wrap(el)) };
}
const tab = (name: string) => fireEvent.click(screen.getByRole('tab', { name }));

beforeEach(() => {
  calls.length = 0;
  detail = base();
  support = none();
  emailDelivered = true;
  user = { id: 'u', role: 'SUPER_ADMIN', tenantId: 'v', tenantSlug: 'venueos' };
  tenants = [
    { id: 'v', name: 'VenueOS', slug: 'venueos', parentId: null, supportAccess: 'internal' },
    { id: 'c1', name: 'Alpha Diner', slug: 'alpha', parentId: null, supportAccess: 'grant' },
    { id: 'l1', name: 'North', slug: 'north', parentId: 'c1', supportAccess: 'grant' },
    { id: 'c2', name: 'Beta', slug: 'beta', parentId: null, supportAccess: null },
  ];
  sessionStorage.clear();
  window.history.replaceState(null, '', '/');
  appConfirm.mockClear().mockResolvedValue(true);
  switchToTenant.mockClear().mockResolvedValue({ ok: true });
});
afterEach(cleanup);

describe('into the customer’s dashboard', () => {
  const card = () => show(<SupportAccessCard orgId="c1" orgName="Alpha Diner" orgSlug="alpha" />);

  it('no button without the customer’s yes, one for the organisation with it', async () => {
    card();
    await screen.findByText(/No access right now/);
    expect(screen.queryByTestId('open-customer-dashboard')).toBeNull();
    cleanup();
    support = { ...none(), active: grant() };
    card();
    fireEvent.click(await screen.findByRole('button', { name: 'Open their dashboard' }));
    await waitFor(() => expect(switchToTenant).toHaveBeenCalledWith(expect.objectContaining({ id: 'c1', slug: 'alpha' })));
  });

  it('offers only the locations the customer named', async () => {
    support = { ...none(), active: grant({ scopeTenantIds: ['l2'] }) };
    card();
    expect((await screen.findAllByTestId('open-customer-dashboard')).map((b) => b.textContent)).toEqual(['Open South']);
  });

  it('a missing second sign-in step says where to set it up; an ended access says so', async () => {
    support = { ...none(), active: grant() };
    switchToTenant.mockResolvedValueOnce({ ok: false, code: 'TENANT_SWITCH_MFA_REQUIRED' }).mockResolvedValueOnce({ ok: false, code: 'SUPPORT_ACCESS_REQUIRED' });
    card();
    fireEvent.click(await screen.findByTestId('open-customer-dashboard'));
    expect((await screen.findByRole('link', { name: 'Set it up on your account page' })).getAttribute('href')).toBe('/venueos/account#sec-mfa');
    fireEvent.click(screen.getByTestId('open-customer-dashboard'));
    await screen.findByText(/The access has ended/);
    expect(screen.queryByRole('link', { name: 'Set it up on your account page' })).toBeNull();
  });
});

describe('inside, and out again', () => {
  it('says whose dashboard it is and until when; Leave goes home and back to the customer’s page', async () => {
    user = { ...user, tenantId: 'l1' };
    support = { ...none(), active: grant() };
    show(<StaffInsideBar />);
    const bar = await screen.findByTestId('staff-inside-bar');
    await waitFor(() => expect(bar.textContent).toMatch(/You are in North as VenueOS support, until .*2026/));
    expect(calls.some((c) => c.path === '/super/customers/c1/support-access')).toBe(true);
    fireEvent.click(within(bar).getByRole('button', { name: 'Leave' }));
    await waitFor(() => expect(switchToTenant).toHaveBeenCalledWith({ id: 'v', slug: 'venueos' }, '/super/customers/c1#customer-access'));
  });

  it('a refused way out says so and keeps the line', async () => {
    user = { ...user, tenantId: 'c1' };
    switchToTenant.mockResolvedValueOnce({ ok: false });
    show(<StaffInsideBar />);
    fireEvent.click(await screen.findByRole('button', { name: 'Leave' }));
    await screen.findByText('You are still in Alpha Diner. Try again.');
  });

  it.each([['our own organisation', { tenantId: 'v' }], ['a customer’s own administrator', { tenantId: 'c1', role: 'DISTRICT_ADMIN' }]])('no line for %s, and nothing asked', async (_n, over) => {
    user = { ...user, ...over };
    show(<StaffInsideBar />);
    await waitFor(() => expect(calls.some((c) => c.path === '/tenants/accessible')).toBe(true));
    await act(async () => {});
    expect(screen.queryByTestId('staff-inside-bar')).toBeNull();
    expect(calls.some((c) => c.path.startsWith('/super/'))).toBe(false);
  });

  it('never leaves to another customer, whatever was remembered', () => {
    rememberStaffPlace({ id: 'c2', slug: 'beta' });
    expect(placeToLeaveTo(tenants)?.id).toBe('v');
    const two = [...tenants, { id: 'w', name: 'ARC', slug: 'arc', parentId: null, supportAccess: 'home' as const }];
    expect(placeToLeaveTo(two)?.id).toBe('w');
    rememberStaffPlace({ id: 'v', slug: 'venueos' });
    expect(placeToLeaveTo(two)?.id).toBe('v');
    expect(placeToLeaveTo([tenants[3]])).toBeNull();
  });
});

describe('the set-up link says what is true', () => {
  const mail = (at: string, email = 'owner@alpha.example') => ({ id: `m${at}`, action: 'CUSTOMER_STARTER_EMAIL_REQUESTED', at, by: null, details: { email } });
  const people = () => { show(<CustomerView c={detail} />); tab('People'); };

  it('nothing was sent: it does not claim so', () => {
    people();
    expect(screen.getByText(/There is a set-up link. Nobody has used it yet./)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/was made for|link sent/i);
  });

  it('names whom the current link was made for and fills the box; an older mail does not count', () => {
    detail.activity = [mail('2026-12-20T10:00:01.000Z')] as any;
    people();
    expect(screen.getByText(/made for owner@alpha.example on/)).toBeTruthy();
    expect((screen.getByLabelText('Email of the person who will run the account') as HTMLInputElement).value).toBe('owner@alpha.example');
    cleanup();
    detail.activity = [mail('2026-12-19T10:00:00.000Z')] as any;
    people();
    expect(screen.getByText(/There is a set-up link/)).toBeTruthy();
  });

  it.each([[true, 'status', 'Sent to new@alpha.example.'], [false, 'alert', 'The email to new@alpha.example could not be delivered. Copy the link below and send it yourself.']])('delivered %s', async (ok, role, text) => {
    emailDelivered = ok as boolean;
    people();
    const box = screen.getByLabelText('Email of the person who will run the account');
    fireEvent.change(box, { target: { value: 'new@alpha.example' } });
    fireEvent.submit(box.closest('form')!);
    const said = await screen.findByText(text as string);
    expect(said.getAttribute('role')).toBe(role);
  });
});

describe('billing', () => {
  it('an invoice added a moment ago is the one “Paid - 12 months” settles', () => {
    const view = show(<CustomerView c={detail} />);
    expect(screen.queryByLabelText('Pays invoice')).toBeNull();
    detail = { ...detail, invoices: [invoice({ id: 'i9', number: 'ARC-9' })] as any };
    view.update(<CustomerView c={detail} />);
    expect((screen.getByLabelText('Pays invoice') as HTMLSelectElement).value).toBe('i9');
    fireEvent.change(screen.getByLabelText('Pays invoice'), { target: { value: '' } });
    expect((screen.getByLabelText('Pays invoice') as HTMLSelectElement).value).toBe('');
    detail = { ...detail, invoices: [invoice({ id: 'i9', number: 'ARC-9' }), invoice({ id: 'i10', number: 'ARC-10' })] as any };
    view.update(<CustomerView c={detail} />);
    expect((screen.getByLabelText('Pays invoice') as HTMLSelectElement).value).toBe('i10');
  });

  it('cancelling the license asks first, and No changes nothing', async () => {
    show(<CustomerView c={detail} />);
    const status = screen.getAllByRole('combobox').find((s) => within(s).queryByRole('option', { name: 'Cancelled' }))!;
    fireEvent.change(status, { target: { value: 'CANCELLED' } });
    appConfirm.mockResolvedValueOnce(false);
    await act(async () => { fireEvent.submit(status.closest('form')!); });
    expect(appConfirm).toHaveBeenCalledWith(expect.objectContaining({ title: 'Cancel the license of Alpha Diner?', tone: 'danger' }));
    expect(sent('PATCH')).toEqual([]);
    await act(async () => { fireEvent.submit(status.closest('form')!); });
    await waitFor(() => expect(sent('PATCH')[0]?.body.status).toBe('CANCELLED'));
  });
});

describe('the list of all invoices', () => {
  it('settles an open one where it is listed, naming the customer first; a paid one has no such buttons', async () => {
    invoiceRows = [
      { ...invoice(), customerId: 'c1', customerName: 'Alpha Diner' },
      { ...invoice({ id: 'i2', number: 'ARC-2', status: 'PAID', paidAt: '2026-12-02T00:00:00Z' }), customerId: 'c2', customerName: 'Beta' },
      { ...invoice({ id: 'i3', number: 'ARC-3', status: 'PAST_DUE' }), customerId: 'c2', customerName: 'Beta' },
    ];
    show(<InvoicesPage />);
    const row = (number: string) => screen.getByText(number).closest('article')!;
    await screen.findByText('ARC-1');
    expect(within(row('ARC-2')).queryByRole('button', { name: 'Mark paid' })).toBeNull();
    expect(within(row('ARC-3')).queryByRole('button', { name: 'Mark past due' })).toBeNull();
    appConfirm.mockResolvedValueOnce(false);
    await act(async () => { fireEvent.click(within(row('ARC-1')).getByRole('button', { name: 'Mark paid' })); });
    expect(appConfirm).toHaveBeenCalledWith(expect.objectContaining({ title: 'Mark paid: ARC-1', message: expect.stringMatching(/^Alpha Diner, \$120\.00\n/) }));
    expect(sent('PATCH')).toEqual([]);
    await act(async () => { fireEvent.click(within(row('ARC-3')).getByRole('button', { name: 'Mark paid' })); });
    await waitFor(() => expect(sent('PATCH')).toEqual([{ path: '/super/customers/c2/invoices/i3', method: 'PATCH', body: { status: 'PAID' } }]));
  });
});

describe('locations', () => {
  it('says that a location was added and how many screens were saved', async () => {
    show(<CustomerView c={detail} />);
    tab('Locations');
    const share = screen.getByLabelText('Screen allowance for North');
    fireEvent.change(share, { target: { value: '5' } });
    fireEvent.submit(share.closest('form')!);
    await screen.findByText('Saved: North may use 5 screens.');
    const name = screen.getByLabelText('Location name');
    fireEvent.change(name, { target: { value: 'Harbor' } });
    fireEvent.submit(name.closest('form')!);
    await screen.findByText('Harbor was added.');
  });
});

describe('recent changes', () => {
  const rows: Array<[string, any, string | RegExp]> = [
    ['CUSTOMER_LICENSE_UPDATED', { before: { seatLimit: 5, status: 'ACTIVE' }, after: { seatLimit: 10, status: 'ACTIVE', poNumber: 'P1' }, changed: ['poNumber', 'seatLimit'] }, 'License changed: PO number, screen licenses 5 → 10.'],
    ['CUSTOMER_SUSPENDED', { reason: 'Unpaid' }, 'Suspended. Reason: Unpaid'],
    ['CUSTOMER_SUSPENDED', {}, 'Suspended.'],
    ['CUSTOMER_INVOICE_CREATED', { before: null, after: { number: 'A-1', amountCents: 50000, currency: 'usd', status: 'SENT' } }, 'Invoice A-1 added: $500.00.'],
    ['CUSTOMER_INVOICE_UPDATED', { before: { number: 'A-1', status: 'SENT' }, after: { number: 'A-1', status: 'PAID' } }, 'Invoice A-1: Unpaid → Paid.'],
    ['CUSTOMER_PAID_YEAR', { termEnd: '2027-12-26T12:00:00.000Z', invoice: 'A-1' }, /^Paid for 12 months, until .*2027, with invoice A-1\.$/],
    ['CUSTOMER_ALLOCATION_UPDATED', { before: null, after: 5 }, 'Screens for one location: shared → 5.'],
    ['CUSTOMER_STARTER_EMAIL_REQUESTED', { email: 'o@a.example' }, 'An e-mail with the set-up link was requested for o@a.example.'],
    ['LICENSE_STATUS_CHANGED', { status: 'PAST_DUE' }, 'License status: Past due.'],
    ['CUSTOMER_SOMETHING_NEW', null, 'Another change (CUSTOMER_SOMETHING_NEW).'],
  ];
  it.each(rows)('%s reads as a sentence', (action, details, text) => {
    show(<CustomerActivity rows={[{ id: 'a', action, at: '2026-12-26T10:00:00.000Z', by: 'me@v.example', details }] as any} />);
    const item = screen.getByRole('listitem');
    expect(within(item).getByText(text)).toBeTruthy();
    expect(item.textContent).toMatch(/Dec 26, 2026.*(AM|PM).*me@v\.example/);
  });
});

describe('what needs the customer’s approval is said before the form is filled in', () => {
  const needs = /To change the logo, add a location or invite somebody, you need their approval/;
  const runsItsOwnAccount = () => {
    detail = { ...base(), starterLogin: { ...base().starterLogin!, state: 'set_up' } } as CustomerDetail;
  };

  it('once somebody there has signed in: on Locations, People and Branding, with the way to ask', async () => {
    runsItsOwnAccount();
    show(<CustomerView c={detail} />);
    for (const name of ['Locations', 'People', 'Branding']) {
      tab(name);
      const panel = within(screen.getByRole('tabpanel', { name }));
      expect(await panel.findByText(needs)).toBeTruthy();
    }
    fireEvent.click(within(screen.getByRole('tabpanel', { name: 'Branding' })).getByRole('button', { name: 'Ask for support access' }));
    expect(screen.getByRole('tab', { name: 'Support access' }).getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'Support access' }));
  });

  it('says so when they were asked and have not answered', async () => {
    runsItsOwnAccount();
    support = { ...none(), pending: [grant({ status: 'REQUESTED', active: false, startsAt: null, expiresAt: null })] };
    show(<CustomerView c={detail} />);
    tab('Locations');
    const panel = within(screen.getByRole('tabpanel', { name: 'Locations' }));
    expect(await panel.findByText(/Alpha Diner has not answered your request yet/)).toBeTruthy();
    expect(panel.getByRole('button', { name: 'See the request' })).toBeTruthy();
  });

  it.each([
    ['nobody there has signed in yet', () => {}],
    ['they said yes', () => { runsItsOwnAccount(); support = { ...none(), active: grant(), reach: 'grant' }; }],
    ['they said yes for one location', () => { runsItsOwnAccount(); support = { ...none(), active: grant({ scopeTenantIds: ['l1'] }) }; }],
    ['it is one of our own organisations', () => { runsItsOwnAccount(); support = { ...none(), reach: 'internal', internal: true }; }],
  ])('not when %s', async (_why, arrange) => {
    arrange();
    show(<CustomerView c={detail} />);
    await waitFor(() => expect(calls.some((c) => c.path.endsWith('/support-access'))).toBe(true));
    await act(async () => {});
    expect(screen.queryByText(needs)).toBeNull();
  });
});

describe('the invoice list', () => {
  it('says when a paid one was paid, when an open one is due, and no date that nobody set', async () => {
    const row = (over: any) => ({ ...invoice(over), customerId: 'c1', customerName: 'Alpha Diner' });
    invoiceRows = [
      row({ id: 'a', number: 'A-1', status: 'PAID', dueAt: '2026-12-10T00:00:00Z', paidAt: '2026-12-05T12:00:00Z' }),
      row({ id: 'b', number: 'A-2', dueAt: '2027-02-01T12:00:00Z' }),
      row({ id: 'c', number: 'A-3' }),
    ];
    show(<InvoicesPage />);
    await screen.findByText('A-1');
    const line = (number: string) => screen.getByText(number).closest('article')!.textContent!;
    expect(line('A-1')).toContain('Paid · Dec 5, 2026');
    expect(line('A-2')).toContain('Unpaid · Due Feb 1, 2027');
    expect(line('A-3')).toMatch(/Unpaid(?! ·)/);
    for (const n of ['A-1', 'A-2', 'A-3']) expect(line(n)).not.toContain('—');
  });
});

describe('the people of a customer', () => {
  it('names each role as the app does, and never leaves a person without a name', () => {
    detail = { ...base(), admins: [
      { id: 'u1', email: null, name: null, role: 'DISTRICT_ADMIN', status: 'ACTIVE', awaitingSetup: true, atLocation: false },
      { id: 'u2', email: 'north@alpha.example', name: 'N', role: 'SCHOOL_ADMIN', status: 'ACTIVE', awaitingSetup: false, atLocation: true },
    ] } as unknown as CustomerDetail;
    show(<CustomerView c={detail} />);
    tab('People');
    const panel = screen.getByRole('tabpanel', { name: 'People' });
    const people = within(panel).getAllByRole('listitem').map((li) => Array.from(li.children, (e) => e.textContent));
    expect(people).toEqual([['Super Admin', 'Awaiting setup'], ['north@alpha.example', 'Location admin']]);
    expect(panel.textContent).not.toMatch(/_ADMIN|—/);
  });
});
