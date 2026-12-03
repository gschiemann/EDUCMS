/**
 * The dashboard trigger modal — locations below with their own alert
 * (2026-12-02, district/school alert stacking).
 *
 * Before an operator sends an alert to All screens, the confirm step names
 * every location below theirs that already holds its own tenant-wide alert,
 * and says what happens to it. Words only, so this also proves:
 *   - the request the trigger sends is exactly the one it sent before;
 *   - a failed read shows nothing and never blocks the trigger;
 *   - a group / one-screen target shows no note (it does not reach them);
 *   - the operator's own tenant's alert is not listed.
 */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const broadcastEmergency = jest.fn();
jest.mock('@/actions/trigger-emergency', () => ({
  broadcastEmergency: (...args: unknown[]) => broadcastEmergency(...args),
  allClearEmergency: jest.fn(),
}));
const fetchEmergencyTargets = jest.fn();
const fetchActiveAlertsForConfirm = jest.fn();
jest.mock('@/lib/emergency-api', () => ({
  fetchEmergencyTargets: (...args: unknown[]) => fetchEmergencyTargets(...args),
  fetchActiveAlerts: jest.fn(async () => []),
  fetchActiveAlertsForConfirm: (...args: unknown[]) => fetchActiveAlertsForConfirm(...args),
}));
jest.mock('@sentry/nextjs', () => ({ captureException: jest.fn() }));

import { EmergencyTriggerModal } from '@/components/emergency/EmergencyTriggerModal';
import { useUIStore } from '@/store/ui-store';

const TARGETS = {
  tenantId: 'district',
  tenantName: 'Unified District',
  allScreensCount: 40,
  groups: [{ id: 'g-gym', name: 'Gym', tenantId: 'district', tenantName: 'Unified District', screenCount: 6 }],
  screens: [],
};

const alertAt = (tenantId: string, tenantName: string, type: string, extra: Record<string, unknown> = {}) => ({
  alertId: `ovr_${tenantId}_${type}`,
  scopeType: 'tenant',
  scopeId: tenantId,
  targetName: tenantName,
  tenantId,
  tenantName,
  type,
  severity: 'CRITICAL',
  screenCount: 4,
  showingCount: null,
  triggeredAt: '2026-12-02T10:00:00.000Z',
  ...extra,
});

async function renderModal() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    render(
      <QueryClientProvider client={qc}>
        <EmergencyTriggerModal onClose={jest.fn()} />
      </QueryClientProvider>,
    );
  });
}

function pickLockdownAndConfirm() {
  fireEvent.click(screen.getByRole('button', { name: /^Lockdown/ }));
  fireEvent.change(screen.getByPlaceholderText('LOCKDOWN'), { target: { value: 'lockdown' } });
}

beforeEach(() => {
  broadcastEmergency.mockReset();
  broadcastEmergency.mockResolvedValue({ success: true, overrideId: 'ovr_new' });
  fetchEmergencyTargets.mockReset();
  fetchEmergencyTargets.mockResolvedValue(TARGETS);
  fetchActiveAlertsForConfirm.mockReset();
  useUIStore.setState({
    token: 'tok',
    user: { id: 'u1', role: 'DISTRICT_ADMIN', tenantId: 'district' } as unknown as ReturnType<typeof useUIStore.getState>['user'],
    isEmergencyActive: false,
    activeEmergencyOverrideId: null,
  });
});

describe('EmergencyTriggerModal — locations below with their own alert', () => {
  it('names each school holding its own alert, says it is kept, and sends the same request', async () => {
    fetchActiveAlertsForConfirm.mockResolvedValue({
      stacks: true,
      alerts: [
        alertAt('school-a', 'Adams Elementary', 'HOLD'),
        // A covered alert lists too; one line per location.
        alertAt('school-a', 'Adams Elementary', 'MEDICAL', { onGlass: false }),
        alertAt('school-b', 'Baker Middle', 'SECURE'),
        // The operator's own tenant: never listed here.
        alertAt('district', 'Unified District', 'WEATHER'),
      ],
    });
    await renderModal();
    pickLockdownAndConfirm();
    const note = await screen.findByTestId('emergency-confirm-other-alerts');
    expect(note).toHaveTextContent('2 locations below yours have their own alerts up:');
    const lines = screen.getAllByTestId('emergency-confirm-other-alert').map((li) => li.textContent);
    expect(lines).toEqual(['Adams Elementary: Hold', 'Baker Middle: Secure']);
    expect(note).toHaveTextContent('Each keeps its own alert.');
    expect(note).toHaveTextContent('ending yours does not end its own');

    await act(async () => {
      fireEvent.click(screen.getByTestId('emergency-fire'));
    });
    await waitFor(() => expect(broadcastEmergency).toHaveBeenCalledTimes(1));
    // Exactly the All-screens request: no target, no extra key.
    expect(broadcastEmergency.mock.calls[0][0]).toEqual({
      schoolId: 'district',
      type: 'lockdown',
      triggeredBy: 'u1',
      token: 'tok',
    });
  });

  it('says a school’s drill ends when a live alert is sent', async () => {
    fetchActiveAlertsForConfirm.mockResolvedValue({
      stacks: true,
      alerts: [alertAt('school-a', 'Adams Elementary', 'EVACUATE', { isDrill: true })],
    });
    await renderModal();
    pickLockdownAndConfirm();
    const note = await screen.findByTestId('emergency-confirm-other-alerts');
    expect(screen.getByTestId('emergency-confirm-other-alert')).toHaveTextContent('Adams Elementary: Fire / Evacuate (drill)');
    expect(note).toHaveTextContent('ends when you send this live alert');
  });

  it('in DRILL mode, says a drill is not sent while a school has a live alert up', async () => {
    fetchActiveAlertsForConfirm.mockResolvedValue({
      stacks: true,
      alerts: [alertAt('school-a', 'Adams Elementary', 'HOLD')],
    });
    await renderModal();
    fireEvent.click(screen.getByTestId('emergency-mode-drill'));
    pickLockdownAndConfirm();
    const note = await screen.findByTestId('emergency-confirm-other-alerts');
    expect(note).toHaveTextContent('A drill is not sent while a live alert is up anywhere in your organization.');
  });

  it('a server that replaces (its kill switch, or a server from before the stack) is worded as replacing', async () => {
    fetchActiveAlertsForConfirm.mockResolvedValue({
      stacks: false,
      alerts: [alertAt('school-a', 'Adams Elementary', 'HOLD')],
    });
    await renderModal();
    pickLockdownAndConfirm();
    const note = await screen.findByTestId('emergency-confirm-other-alerts');
    expect(note).toHaveTextContent('Sending replaces their alerts on their screens.');
    expect(note).not.toHaveTextContent('Each keeps its own alert.');
  });

  it('a group target does not reach the schools, so there is no note', async () => {
    fetchActiveAlertsForConfirm.mockResolvedValue({
      stacks: true,
      alerts: [alertAt('school-a', 'Adams Elementary', 'HOLD')],
    });
    await renderModal();
    await waitFor(() => expect(screen.getByTestId('emergency-target-label')).toHaveTextContent('All screens (40)'));
    await waitFor(() => expect(fetchActiveAlertsForConfirm).toHaveBeenCalledTimes(1));
    // Negative control: All screens shows the note for the same read.
    pickLockdownAndConfirm();
    expect(await screen.findByTestId('emergency-confirm-other-alerts')).toBeTruthy();
    fireEvent.click(screen.getByTestId('emergency-choose-screens'));
    fireEvent.click(screen.getByTestId('target-option-group-g-gym'));
    pickLockdownAndConfirm();
    expect(screen.queryByTestId('emergency-confirm-other-alerts')).toBeNull();
  });

  it('a failed read shows no note and the alert still sends', async () => {
    fetchActiveAlertsForConfirm.mockRejectedValue(new Error('/emergency/active failed: 503'));
    await renderModal();
    pickLockdownAndConfirm();
    await waitFor(() => expect(fetchActiveAlertsForConfirm).toHaveBeenCalledTimes(1));
    expect(screen.queryByTestId('emergency-confirm-other-alerts')).toBeNull();
    await act(async () => {
      fireEvent.click(screen.getByTestId('emergency-fire'));
    });
    await waitFor(() => expect(broadcastEmergency).toHaveBeenCalledTimes(1));
  });

  it('reads once per open, never again on its own', async () => {
    fetchActiveAlertsForConfirm.mockResolvedValue({ stacks: true, alerts: [] });
    await renderModal();
    pickLockdownAndConfirm();
    await waitFor(() => expect(fetchActiveAlertsForConfirm).toHaveBeenCalledTimes(1));
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(fetchActiveAlertsForConfirm).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('emergency-confirm-other-alerts')).toBeNull();
  });
});
