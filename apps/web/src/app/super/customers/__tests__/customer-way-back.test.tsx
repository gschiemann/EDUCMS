/**
 * Back from a customer's page is the list as it was left: filters, search words, sorting and page.
 * The menu's "Customers" still shows everyone. The browser's history is the real one (jsdom).
 */
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { CustomerDetail } from '@/lib/customer-console';

const asked: string[] = [];
let query = '';
jest.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(query), useRouter: () => ({ push: jest.fn() }), usePathname: () => '/super/customers' }));
jest.mock('@/lib/api-client', () => ({
  apiFetch: async (path: string) => {
    asked.push(path);
    if (path.endsWith('/support-access')) return { tenantId: 'c1', active: null, pending: [], history: [], locations: [], reach: null };
    return { rows: [], total: 0, page: 1, pageSize: 25, pages: 1 };
  },
}));
jest.mock('@/lib/store', () => ({ useAppStore: (sel: (s: unknown) => unknown) => sel({ user: { id: 'u', role: 'SUPER_ADMIN' }, activeTenant: 'venueos' }) }));
jest.mock('@/hooks/use-tenant-switch', () => ({ useTenantSwitch: () => ({ switchToTenant: jest.fn(), switchingId: null, error: null }) }));
jest.mock('next/link', () => ({ __esModule: true, default: ({ href, children, ...rest }: any) => <a href={href} {...rest}>{children}</a> }));

import CustomersPage from '../page';
import { CustomerView } from '@/components/super/customers/CustomerDetailView';

const customer = { id: 'c1', name: 'Alpha Diner', slug: 'alpha', createdAt: null, status: 'active', seatsUsed: 0, license: null, admins: [], locations: [], starterLogin: null, invoices: [], branding: null, activity: [] } as unknown as CustomerDetail;
const page = (ui: React.ReactElement) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);
const lists = () => asked.filter((p) => p.startsWith('/super/customers?') || p === '/super/customers');
const lastList = () => new URLSearchParams(lists().at(-1)?.split('?')[1] ?? '');

/** A link inside the app: the new page is drawn first and gets its own entry in the history after. */
function open(ui: React.ReactElement, address: string) {
  cleanup();
  const view = page(ui);
  window.history.pushState(null, '', address);
  return view;
}
async function narrowTheList() {
  page(<CustomersPage />);
  fireEvent.change(await screen.findByRole('combobox', { name: 'Status' }), { target: { value: 'past_due' } });
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'north' } });
  await waitFor(() => expect(lastList().get('q')).toBe('north'));
  expect(lastList().get('status')).toBe('past_due');
}

beforeEach(() => {
  asked.length = 0;
  query = '';
  window.history.pushState(null, '', '/super/customers');
});
afterEach(cleanup);

it('the browser’s Back finds the filters and the search words again', async () => {
  await narrowTheList();
  open(<CustomerView c={customer} />, '/super/customers/c1');
  cleanup();
  asked.length = 0;
  window.history.back();
  await waitFor(() => expect(window.location.pathname).toBe('/super/customers'));
  page(<CustomersPage />);
  await waitFor(() => expect(lists().length).toBeGreaterThan(0));
  expect(lastList().get('status')).toBe('past_due');
  expect(lastList().get('q')).toBe('north');
  expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('north');
});

it('"All customers" on the customer’s page leads to the same list', async () => {
  await narrowTheList();
  open(<CustomerView c={customer} />, '/super/customers/c1');
  asked.length = 0;
  fireEvent.click(screen.getByRole('link', { name: /All customers/ }), { ctrlKey: false });
  open(<CustomersPage />, '/super/customers');
  await waitFor(() => expect(lists().length).toBeGreaterThan(0));
  expect(lastList().get('status')).toBe('past_due');
  expect(lastList().get('q')).toBe('north');
});

it('a list opened by a tile of the first page is the one "All customers" names', async () => {
  query = 'status=past_due';
  page(<CustomersPage />);
  await waitFor(() => expect(lists().length).toBeGreaterThan(0));
  open(<CustomerView c={customer} />, '/super/customers/c1');
  expect(screen.getByRole('link', { name: /All customers/ }).getAttribute('href')).toBe('/super/customers?status=past_due');
});

it('the menu’s "Customers" shows everyone', async () => {
  await narrowTheList();
  open(<CustomerView c={customer} />, '/super/customers/c1');
  asked.length = 0;
  open(<CustomersPage />, '/super/customers');
  await waitFor(() => expect(lists().length).toBeGreaterThan(0));
  expect(lastList().get('status')).toBeNull();
  expect(lastList().get('q')).toBeNull();
});

it('a link to another list is never answered with the filters of the one before', async () => {
  await narrowTheList();
  asked.length = 0;
  query = 'seats=over';
  open(<CustomersPage />, '/super/customers?seats=over');
  await waitFor(() => expect(lists().length).toBeGreaterThan(0));
  expect(lastList().get('seats')).toBe('over');
  expect(lastList().get('q')).toBeNull();
});
