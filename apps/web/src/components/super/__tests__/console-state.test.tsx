/** @jest-environment jsdom */
/**
 * What a console page says while its data is loading, when the server did not
 * answer and when the address names nothing. Real pages over a fake API.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

let mockParams: Record<string, string> = {};
const mockFetch = jest.fn();
jest.mock('@/lib/api-client', () => ({ apiFetch: (path: string, options?: unknown) => mockFetch(path, options) }));
jest.mock('next/navigation', () => ({
  useParams: () => mockParams,
  useRouter: () => ({ push: jest.fn(), back: jest.fn(), replace: jest.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
jest.mock('@/lib/store', () => ({
  useAppStore: Object.assign((pick: (s: unknown) => unknown) => pick({ user: { role: 'SUPER_ADMIN' } }), { getState: () => ({}) }),
}));
jest.mock('@/components/super/customers/CustomerDetailView', () => ({ CustomerView: ({ c }: { c: { name: string } }) => <p>{c.name}</p> }));
jest.mock('@/components/super/BusinessOverview', () => ({ BusinessOverview: () => null }));

import CustomersPage from '@/app/super/customers/page';
import CustomerPage from '@/app/super/customers/[id]/page';
import BugsPage from '@/app/super/bugs/page';
import BugReportLayout from '@/app/super/bugs/[id]/layout';
import SuperPage from '@/app/super/page';
import CtsSimulatorPage from '@/app/super/cts-simulator/page';
import { useBugDetail } from '@/hooks/use-bugs';

const failure = (status: number) => Object.assign(new Error(`API ${status}`), { status });
// The app's own client: three quiet retries unless a read says otherwise.
const show = (page: React.ReactElement) => render(<QueryClientProvider client={new QueryClient()}>{page}</QueryClientProvider>);
const asked = (path: string) => mockFetch.mock.calls.filter(([p]) => String(p).split('?')[0] === path).length;

/** Stands for the report's own page: it reads the same report. */
function Report() {
  const { data } = useBugDetail('b1');
  return <p>{data ? data.description : 'reading'}</p>;
}

beforeEach(() => { mockFetch.mockReset(); mockParams = {}; });

it.each([
  ['the customer list', <CustomersPage key="c" />, '/super/customers'],
  ['the bug list', <BugsPage key="b" />, '/bugs'],
  ['the simulator', <CtsSimulatorPage key="s" />, '/sports/games'],
  ['the organizations under Platform tools', <SuperPage key="p" />, '/super/tenants'],
])('%s that did not load says so, and Try again asks again', async (_, page, path) => {
  mockFetch.mockImplementation(async (p: string) => {
    if (p.split('?')[0] === path) throw failure(500);
    if (p === '/super/activation-funnel') {
      const rate = { reached: 0, total: 0, pct: null };
      return { customersNotStarted: [], recentTenants: [], aggregate: { totalTenants: 0, excludedTenants: 0, stageCounts: {}, medianHoursToMilestone: { boardCreated: null, screenPaired: null, published: null, renderProven: null }, activationRate: { overall: rate, last30Days: rate } }, excluded: { count: 0, note: '' }, meta: { generatedAt: '', definition: '' } };
    }
    return { rows: [] };
  });
  show(page);
  const retry = (await screen.findAllByRole('button', { name: 'Try again', hidden: true }, { timeout: 4500 })).at(-1)!;
  expect(screen.queryByText(/No tenants match|No games|No bugs/)).toBeNull();
  const before = asked(path);
  fireEvent.click(retry);
  await waitFor(() => expect(asked(path)).toBe(before + 1));
}, 10_000);

it('an address that names no customer answers after one question, with the way back', async () => {
  mockParams = { id: 'does-not-exist' };
  mockFetch.mockRejectedValue(failure(404));
  show(<CustomerPage />);
  expect(await screen.findByText('There is no customer at this address')).toBeTruthy();
  expect(screen.getByRole('link', { name: 'See all customers' }).getAttribute('href')).toBe('/super/customers');
  expect(mockFetch).toHaveBeenCalledTimes(1);
});

it('an address that names no bug report answers after one question, with the way back', async () => {
  mockParams = { id: 'b1' };
  mockFetch.mockRejectedValue(failure(404));
  show(<BugReportLayout><Report /></BugReportLayout>);
  expect(await screen.findByText('There is no bug report at this address')).toBeTruthy();
  expect(screen.getByRole('link', { name: 'See all bug reports' }).getAttribute('href')).toBe('/super/bugs');
  expect(mockFetch).toHaveBeenCalledTimes(1);
});

it('a bug report the server did not send comes back with Try again', async () => {
  mockParams = { id: 'b1' };
  mockFetch.mockRejectedValueOnce(failure(503)).mockResolvedValue({ id: 'b1', status: 'SHIPPED', description: 'Clock is wrong' });
  show(<BugReportLayout><Report /></BugReportLayout>);
  fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
  expect(await screen.findByText('Clock is wrong')).toBeTruthy();
});
