/**
 * 2026-12-02 — the dashboard banner's delivery line reads the list the
 * emergency overlay already keeps, and never fetches it itself: no new
 * request on the dashboard.
 */
import { act, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { useUIStore } from '@/store/ui-store';

const fetchActiveAlerts = jest.fn();
jest.mock('@/lib/emergency-api', () => ({ fetchActiveAlerts: (...a: unknown[]) => fetchActiveAlerts(...a) }));

import { ActiveAlertsDelivery } from '../ActiveAlertsDelivery';

const ALERT = {
  alertId: 'ovr_1', scopeType: 'tenant', scopeId: 't1', targetName: null, tenantId: 't1', tenantName: null,
  type: 'LOCKDOWN', severity: 'CRITICAL', screenCount: 24, showingCount: 24, confirmedCount: 21,
  triggeredAt: new Date().toISOString(),
};

beforeEach(() => fetchActiveAlerts.mockReset());

function renderWith(qc: QueryClient, tenantId: string | null = 't1') {
  return render(
    <QueryClientProvider client={qc}>
      <ActiveAlertsDelivery tenantId={tenantId} />
    </QueryClientProvider>,
  );
}

it('shows the overlay\'s list, and follows it when it changes, without fetching', async () => {
  const qc = new QueryClient();
  qc.setQueryData(['emergency-active', 't1'], [ALERT]);
  renderWith(qc);
  expect(screen.getByTestId('dashboard-alert-delivery-line')).toHaveTextContent('Sent to 24 screens · 21 confirmed showing');
  await act(async () => {
    qc.setQueryData(['emergency-active', 't1'], [{ ...ALERT, confirmedCount: 24 }]);
  });
  // React Query notifies observers on its own batched tick.
  await waitFor(() =>
    expect(screen.getByTestId('dashboard-alert-delivery-line')).toHaveTextContent('Sent to 24 screens · 24 confirmed showing'),
  );
  expect(fetchActiveAlerts).not.toHaveBeenCalled();
});

it('with no list yet it renders nothing and fetches nothing', () => {
  const qc = new QueryClient();
  const { container } = renderWith(qc);
  expect(container).toBeEmptyDOMElement();
  expect(fetchActiveAlerts).not.toHaveBeenCalled();
});

it('another tenant\'s list is not read', () => {
  const qc = new QueryClient();
  qc.setQueryData(['emergency-active', 't2'], [ALERT]);
  const { container } = renderWith(qc, 't1');
  expect(container).toBeEmptyDOMElement();
});

// The overlay and this line share one query. TanStack keeps the options of
// the last observer to render, and `invalidateQueries` (the trigger modal
// calls it after a send) refetches with the stored function — so this line's
// function must be the overlay's authenticated read, never one without the
// bearer token.
it('a refetch of the shared list, started elsewhere, still carries the bearer token', async () => {
  act(() => {
    useUIStore.setState({ token: 'tab.jwt' });
  });
  fetchActiveAlerts.mockResolvedValue([ALERT]);
  function OverlayLike() {
    const token = useUIStore((s) => s.token);
    useQuery({ queryKey: ['emergency-active', 't1'], queryFn: () => fetchActiveAlerts(token) });
    return null;
  }
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <OverlayLike />
      <ActiveAlertsDelivery tenantId="t1" />
    </QueryClientProvider>,
  );
  await waitFor(() => expect(screen.getByTestId('dashboard-alert-delivery-line')).toBeInTheDocument());
  fetchActiveAlerts.mockClear();
  await act(async () => {
    await qc.invalidateQueries({ queryKey: ['emergency-active'] });
  });
  expect(fetchActiveAlerts).toHaveBeenCalledTimes(1);
  expect(fetchActiveAlerts).toHaveBeenLastCalledWith('tab.jwt');
});
