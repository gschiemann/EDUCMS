/**
 * 2026-12-02 — the overlay says how far each alert got, in the words the
 * screens earned: "Sent to 6 screens · 4 confirmed showing". It reads the
 * list the overlay already polls (visible-only), never a request of its own.
 */
import { act, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

jest.mock('@/actions/trigger-emergency', () => ({ broadcastEmergency: jest.fn(), allClearEmergency: jest.fn() }));
const fetchActiveAlerts = jest.fn();
jest.mock('@/lib/emergency-api', () => ({
  fetchActiveAlerts: (...args: unknown[]) => fetchActiveAlerts(...args),
  fetchEmergencyTargets: jest.fn(async () => ({ tenantId: 't1', tenantName: null, allScreensCount: 0, groups: [], screens: [] })),
}));
jest.mock('@/hooks/use-api', () => ({
  useTenantStatus: () => ({ data: { emergencyStatus: 'INACTIVE', emergencyScopedAlertActive: true } }),
}));
jest.mock('@sentry/nextjs', () => ({ captureException: jest.fn() }));

import { EmergencyOverlay } from '@/components/layout/EmergencyOverlay';
import { useUIStore } from '@/store/ui-store';

const now = new Date().toISOString();
const GYM = {
  alertId: 'ovr_gym', scopeType: 'group', scopeId: 'g-gym', targetName: 'Gym', tenantId: 't1', tenantName: null,
  type: 'LOCKDOWN', severity: 'CRITICAL', screenCount: 6, showingCount: 6, confirmedCount: 4, triggeredAt: now,
};
const LOBBY = {
  alertId: 'ovr_lobby', scopeType: 'device', scopeId: 's-lobby', targetName: 'Lobby', tenantId: 't1', tenantName: null,
  type: 'MEDICAL', severity: 'CRITICAL', screenCount: 1, showingCount: 1, triggeredAt: now,
};

async function renderOverlay() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    render(
      <QueryClientProvider client={qc}>
        <EmergencyOverlay />
      </QueryClientProvider>,
    );
  });
}

beforeEach(() => {
  fetchActiveAlerts.mockReset();
  useUIStore.setState({
    token: 'tok',
    user: { id: 'u1', email: 'a@b.test', role: 'SCHOOL_ADMIN', tenantId: 't1' } as any,
    isEmergencyActive: true,
    activeEmergencyOverrideId: null,
  });
});

it('each listed alert says where it was sent and how many confirmed', async () => {
  fetchActiveAlerts.mockResolvedValue([GYM, LOBBY]);
  await renderOverlay();
  await waitFor(() => expect(screen.getAllByTestId('emergency-alert-delivery')).toHaveLength(2));
  const [gym, lobby] = screen.getAllByTestId('emergency-alert-delivery');
  expect(gym).toHaveTextContent('Sent to 6 screens · 4 confirmed showing');
  // No count from the server for this one: nothing claimed about the glass.
  expect(lobby).toHaveTextContent('Sent to 1 screen');
  expect(lobby).not.toHaveTextContent(/confirmed/);
  // The alert's button keeps its own name; the line sits beside it.
  expect(screen.getByRole('button', { name: /^Lockdown — Gym group, 6 screens/ })).not.toHaveTextContent(/Sent to/);
});

it('once the wait has passed, the unconfirmed screens are ones to check', async () => {
  const late = new Date(Date.now() - 5 * 60_000).toISOString();
  fetchActiveAlerts.mockResolvedValue([{ ...GYM, triggeredAt: late }]);
  await renderOverlay();
  const overdue = await screen.findByTestId('emergency-alert-delivery-overdue');
  expect(overdue).toHaveTextContent("2 screens haven't confirmed — check them on the Screens page");
});

it('the copy no longer claims every screen is locked and showing the alert', async () => {
  fetchActiveAlerts.mockResolvedValue([{ ...GYM, scopeType: 'tenant', scopeId: 't1', targetName: null }]);
  await renderOverlay();
  await screen.findByTestId('emergency-alert-delivery');
  expect(screen.queryByText(/currently locked and displaying/)).toBeNull();
  expect(screen.getByText('The emergency alert was sent to every screen. Normal scheduling is suspended.')).toBeInTheDocument();
});
