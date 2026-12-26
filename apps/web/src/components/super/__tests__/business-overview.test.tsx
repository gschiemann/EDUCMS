/**
 * The owner's Overview: a plan whose end date has passed is the first thing to follow up on.
 * The real component over a fake API that answers each list filter separately.
 */
import React from 'react';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const row = (over: Record<string, unknown>) => ({
  id: 'x', name: 'X', slug: 'x', vertical: 'K12', createdAt: '2026-01-01T00:00:00Z', archived: false, plan: 'ANNUAL', billingMode: 'INVOICE',
  licenseStatus: 'ACTIVE', status: 'active', seatLimit: 5, seatsUsed: 1, locations: 0, monthlyPriceCents: 2000, renewalDate: null, expiresAt: null,
  lastActivityAt: null, openInvoiceCents: 0, overdueInvoices: 0, ...over,
});
let passed: any[] = [];
let soon: any[] = [];
const paths: string[] = [];
jest.mock('@/lib/api-client', () => ({
  apiFetch: async (path: string) => {
    paths.push(path);
    if (path === '/super/business') return { revenue: { committedMonthlyCents: 0 }, receivables: { overdueCents: 0 }, profit: { monthlyCostCents: 0, estimatedMonthlyProfitCents: 0, marginPercent: null, coverage: 'complete' } };
    const renewal = new URLSearchParams(path.split('?')[1]).get('renewal');
    const rows = renewal === 'overdue' ? passed : renewal === 'due30' ? soon : [];
    return { rows, total: rows.length, page: 1, pageSize: 5, pages: 1 };
  },
}));
jest.mock('next/link', () => ({ __esModule: true, default: ({ href, children, ...rest }: any) => <a href={href} {...rest}>{children}</a> }));

import { BusinessOverview } from '../BusinessOverview';

const wrap = () => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><BusinessOverview /></QueryClientProvider>,
);
const section = (title: string) => screen.getByRole('heading', { name: title }).parentElement!.parentElement!;
beforeEach(() => { passed = []; soon = []; paths.length = 0; });
afterEach(cleanup);

it('lists a customer whose plan has ended, with the date and a link, and counts it', async () => {
  passed = [row({ id: 'c1', name: 'First Church', status: 'ended', renewalDate: '2026-12-24T00:00:00Z', expiresAt: '2026-12-24T00:00:00Z' })];
  soon = [row({ id: 'c2', name: 'Soon School', renewalDate: '2027-01-10T00:00:00Z', expiresAt: '2027-01-10T00:00:00Z' })];
  wrap();
  const link = await screen.findByRole('link', { name: /First Church/ });
  expect(link).toHaveAttribute('href', '/super/customers/c1');
  expect(link).toHaveTextContent('Ended Dec 24, 2026');
  expect(await screen.findByRole('link', { name: /Soon School/ })).toHaveTextContent('Ends Jan 10, 2027');
  expect(screen.getByRole('link', { name: /1\s*Plan ended or renewal due/ })).toHaveAttribute('href', '/super/customers?renewal=overdue');
  // What ended comes before everything else in the list, oldest end first (the server sorts).
  expect(screen.getAllByRole('heading', { level: 3 })[0]).toHaveTextContent('Renew plans that ended or are due');
  expect(paths).toContain('/super/customers?renewal=overdue&sort=renewal&pageSize=5');
});

it('nothing ended: that section says so', async () => {
  wrap();
  await waitFor(() => expect(within(section('Renew plans that ended or are due')).getByText('Nothing to follow up on.')).toBeInTheDocument());
});

it('a typed renewal date that passed, with no end date, is a reminder that is due: counted, never "Ended"', async () => {
  passed = [row({ id: 'c3', name: 'Typed Gym', renewalDate: '2026-12-24T00:00:00Z', expiresAt: null })];
  wrap();
  const link = await screen.findByRole('link', { name: /Typed Gym/ });
  expect(link).toHaveTextContent('Renewal date passed: Dec 24, 2026');
  expect(link).not.toHaveTextContent('Ended');
  expect(screen.getByRole('link', { name: /1\s*Plan ended or renewal due/ })).toBeInTheDocument();
});
