/**
 * EMG-01 (2026-11-21) — the dashboard overlay names the tenant-wide alert it
 * is ending, and handles the server's refusal when that alert was replaced.
 *
 *   • the all-clear sends the tenant-wide alert's REAL id (from the active
 *     list; with the list down, from GET /tenants) — not a stale id from this
 *     browser's store;
 *   • a 409 ALERT_CHANGED says in plain words that a newer alert of type X is
 *     active and that nothing was cleared, keeps the lock up, re-reads the
 *     list and asks for a fresh CLEAR — which then ends the CURRENT alert by
 *     its own id;
 *   • if the list refreshes to a different alert while CLEAR is typed, the
 *     typed CLEAR does not carry over to it — and (review round 1) a refresh
 *     with the box empty says nothing, and a picked alert that is simply gone
 *     is not called "a newer alert";
 *   • a 409 that does not carry the newer alert's type still names it, from
 *     the list it re-reads (review round 1);
 *   • review round 2: a 409 whose list re-read FAILS does not loop — the next
 *     fresh CLEAR ends the alert the 409 named; two tenant entries that share
 *     an id never share a key; a district clear that left locations in their
 *     own alert says so in a toast that outlives the overlay.
 */
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const allClearEmergency = jest.fn();
jest.mock('@/lib/emergency-send', () => ({
  broadcastEmergency: jest.fn(),
  allClearEmergency: (...args: unknown[]) => allClearEmergency(...args),
}));
const fetchActiveAlerts = jest.fn();
jest.mock('@/lib/emergency-api', () => ({
  fetchActiveAlerts: (...args: unknown[]) => fetchActiveAlerts(...args),
  fetchEmergencyTargets: jest.fn(async () => ({ tenantId: 't1', tenantName: null, allScreensCount: 0, groups: [], screens: [] })),
}));
const SCHOOL_ORG = { id: 't1', name: 'Lincoln High', slug: 'lincoln-high', parentId: 'd1' };
const DISTRICT_ORG = { id: 'd1', name: 'Lincoln District', slug: 'lincoln-district', parentId: null };
let mockAccessible: () => { data?: { current: string; tenants: Record<string, unknown>[] } };
/** When GET /tenants last answered, for the newest-answer rule. */
let mockTenantAt = 0;
let mockTenant: Record<string, unknown> = { emergencyStatus: 'CRITICAL', emergencyIsDrill: false };
jest.mock('@/hooks/use-api', () => ({
  useTenantStatus: () => ({ data: mockTenant, dataUpdatedAt: mockTenantAt }),
  useAccessibleTenants: () => mockAccessible(),
}));
const switchToTenant = jest.fn();
let mockSwitch: { switchingId: string | null; error: string | null } = { switchingId: null, error: null };
jest.mock('@/hooks/use-tenant-switch', () => ({
  useTenantSwitch: () => ({ switchToTenant, clearError: jest.fn(), ...mockSwitch }),
}));
jest.mock('@sentry/nextjs', () => ({ captureException: jest.fn() }));
const toastWarning = jest.fn();
jest.mock('sonner', () => ({
  toast: Object.assign(jest.fn(), {
    warning: (...a: unknown[]) => toastWarning(...a),
    error: jest.fn(),
    success: jest.fn(),
    info: jest.fn(),
  }),
  Toaster: () => null,
}));
// "Send another alert", reduced to what the view gets back from it.
jest.mock('@/components/emergency/EmergencyTriggerModal', () => ({
  EmergencyTriggerModal: ({ announceOutcome, onClose }: { announceOutcome: (text: string) => void; onClose: () => void }) => (
    <button type="button" onClick={() => { announceOutcome('Sent: Hold on all 24 screens.'); onClose(); }}>send it</button>
  ),
}));

import { EmergencyOverlay } from '@/components/layout/EmergencyOverlay';
import { useUIStore } from '@/store/ui-store';

const tenantAlert = (alertId: string | null, type: string) => ({
  alertId, scopeType: 'tenant', scopeId: 't1', targetName: 'Lincoln High', tenantId: 't1', tenantName: 'Lincoln High',
  type, severity: 'CRITICAL', isDrill: false, screenCount: 24, showingCount: null, triggeredAt: '2026-11-21T10:00:00.000Z',
});
const HOLD = tenantAlert('ovr_hold', 'HOLD');
const LOCKDOWN = tenantAlert('ovr_lockdown', 'LOCKDOWN');

let qc: QueryClient;
/** Draw the overlay again, with whatever GET /tenants answers now. */
let rerender: () => Promise<void>;
async function renderOverlay() {
  qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = () => (
    <QueryClientProvider client={qc}>
      <EmergencyOverlay />
    </QueryClientProvider>
  );
  await act(async () => {
    const page = render(view());
    rerender = () => act(async () => page.rerender(view()));
  });
}

const typeClear = () => fireEvent.change(screen.getByPlaceholderText('Type CLEAR'), { target: { value: 'clear' } });
const terminate = async () => {
  await act(async () => {
    fireEvent.click(screen.getByTestId('emergency-overlay-terminate'));
  });
};

beforeEach(() => {
  allClearEmergency.mockReset();
  fetchActiveAlerts.mockReset();
  toastWarning.mockReset();
  switchToTenant.mockReset().mockResolvedValue({ ok: true });
  mockSwitch = { switchingId: null, error: null };
  mockAccessible = () => ({ data: { current: 't1', tenants: [SCHOOL_ORG] } });
  mockTenant = { emergencyStatus: 'CRITICAL', emergencyIsDrill: false };
  mockTenantAt = 0;
  useUIStore.setState({
    token: 'tok',
    user: { id: 'u1', email: 'a@b.test', role: 'SCHOOL_ADMIN', tenantId: 't1' } as never,
    isEmergencyActive: true,
    // This browser sent a Hold earlier; another operator has since escalated.
    activeEmergencyOverrideId: 'ovr_hold',
  });
});

describe('EmergencyOverlay — the tenant-wide alert’s identity (EMG-01)', () => {
  it('ends the tenant-wide alert by the id the server lists, not the one this browser remembers', async () => {
    fetchActiveAlerts.mockResolvedValueOnce([LOCKDOWN]).mockResolvedValue([]);
    allClearEmergency.mockResolvedValue({ success: true });
    await renderOverlay();
    await screen.findByTestId('emergency-active-alerts');
    typeClear();
    await terminate();
    expect(allClearEmergency).toHaveBeenCalledWith(
      expect.objectContaining({ overrideId: 'ovr_lockdown', scopeType: 'tenant', scopeId: 't1' }),
    );
  });

  it('a 409 ALERT_CHANGED says a newer alert is active, clears nothing locally, and the next CLEAR ends the CURRENT alert', async () => {
    // The list still shows the Hold when the operator confirms; the server
    // already holds the Lockdown.
    fetchActiveAlerts.mockResolvedValueOnce([HOLD]).mockResolvedValueOnce([LOCKDOWN]).mockResolvedValue([]);
    allClearEmergency
      .mockResolvedValueOnce({ success: false, error: 'All clear failed: 409', code: 'ALERT_CHANGED', currentAlertType: 'LOCKDOWN' })
      .mockResolvedValue({ success: true });
    await renderOverlay();
    await screen.findByTestId('emergency-active-alerts');
    typeClear();
    await terminate();

    expect(allClearEmergency).toHaveBeenNthCalledWith(1, expect.objectContaining({ overrideId: 'ovr_hold' }));
    // Plain words, naming the alert that is live now.
    const alert = await screen.findByText(/Nothing was cleared: a newer alert is now active \(Lockdown\)/);
    expect(alert).toHaveAttribute('role', 'alert');
    // The lock stays up and the typed CLEAR is gone: a fresh confirmation is needed.
    expect(useUIStore.getState().isEmergencyActive).toBe(true);
    expect(screen.getByTestId('emergency-overlay')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('Type CLEAR')).toHaveValue('');
    expect(screen.getByTestId('emergency-overlay-terminate')).toBeDisabled();
    // The list was re-read and now shows the Lockdown for review.
    await waitFor(() => expect(screen.getByTestId('emergency-active-alerts')).toHaveTextContent('Lockdown'));
    expect(fetchActiveAlerts.mock.calls.length).toBeGreaterThanOrEqual(2);

    // The operator confirms again — this time for the Lockdown, by its own id.
    typeClear();
    await terminate();
    expect(allClearEmergency).toHaveBeenNthCalledWith(2, expect.objectContaining({ overrideId: 'ovr_lockdown', scopeType: 'tenant' }));
  });

  it('a typed CLEAR does not carry over when the list refreshes to a different alert', async () => {
    fetchActiveAlerts.mockResolvedValueOnce([HOLD]).mockResolvedValue([LOCKDOWN]);
    await renderOverlay();
    await screen.findByTestId('emergency-active-alerts');
    typeClear();
    expect(screen.getByTestId('emergency-overlay-terminate')).not.toBeDisabled();

    await act(async () => {
      await qc.refetchQueries({ queryKey: ['emergency-active'] });
    });

    await waitFor(() => expect(screen.getByTestId('emergency-active-alerts')).toHaveTextContent('Lockdown'));
    expect(screen.getByPlaceholderText('Type CLEAR')).toHaveValue('');
    expect(screen.getByTestId('emergency-overlay-terminate')).toBeDisabled();
    expect(screen.getByText(/a newer alert is now active \(Lockdown\)/)).toBeInTheDocument();
    expect(allClearEmergency).not.toHaveBeenCalled();
  });

  it('a refresh to a different alert with NO CLEAR typed says nothing (review round 1)', async () => {
    fetchActiveAlerts.mockResolvedValueOnce([HOLD]).mockResolvedValue([LOCKDOWN]);
    await renderOverlay();
    await screen.findByTestId('emergency-active-alerts');
    await act(async () => {
      await qc.refetchQueries({ queryKey: ['emergency-active'] });
    });
    await waitFor(() => expect(screen.getByTestId('emergency-active-alerts')).toHaveTextContent('Lockdown'));
    expect(screen.queryByText(/a newer alert is now active/)).toBeNull();
    expect(screen.queryByText(/no longer listed/)).toBeNull();
  });

  it('a picked alert that disappears drops the typed CLEAR without calling the remaining alert newer (review round 1)', async () => {
    const GROUP = {
      ...tenantAlert('ovr_group', 'MEDICAL'),
      scopeType: 'group', scopeId: 'g1', targetName: 'Gym', triggeredAt: '2026-11-21T09:00:00.000Z',
      clearScopeType: 'group', clearScopeId: 'g1',
    };
    fetchActiveAlerts.mockResolvedValueOnce([HOLD, GROUP]).mockResolvedValue([HOLD]);
    await renderOverlay();
    await screen.findByTestId('emergency-active-alerts');
    await act(async () => {
      fireEvent.click(screen.getByText(/Gym/));
    });
    typeClear();
    await act(async () => {
      await qc.refetchQueries({ queryKey: ['emergency-active'] });
    });
    await waitFor(() => expect(screen.getByPlaceholderText('Type CLEAR')).toHaveValue(''));
    expect(screen.getByText(/The alert you picked is no longer listed, so nothing was cleared/)).toBeInTheDocument();
    expect(screen.queryByText(/a newer alert is now active/)).toBeNull();
    expect(allClearEmergency).not.toHaveBeenCalled();
  });

  it('a 409 without the newer alert’s type names it from the list it re-reads (review round 1)', async () => {
    // Two alerts after the re-read, so nothing is auto-selected: the type can
    // only come from the re-read list's entry for the same target.
    const GROUP = {
      ...tenantAlert('ovr_group', 'MEDICAL'),
      scopeType: 'group', scopeId: 'g1', targetName: 'Gym', clearScopeType: 'group', clearScopeId: 'g1',
    };
    fetchActiveAlerts.mockResolvedValueOnce([HOLD]).mockResolvedValue([LOCKDOWN, GROUP]);
    allClearEmergency.mockResolvedValueOnce({ success: false, error: 'All clear failed: 409', code: 'ALERT_CHANGED' });
    await renderOverlay();
    await screen.findByTestId('emergency-active-alerts');
    typeClear();
    await terminate();
    expect(await screen.findByText(/Nothing was cleared: a newer alert is now active \(Lockdown\)/)).toBeInTheDocument();
  });

  it('with the alert list down, names the alert GET /tenants reports (not this browser’s remembered id)', async () => {
    fetchActiveAlerts.mockRejectedValue(new Error('/emergency/active failed: 503'));
    mockTenant = { emergencyStatus: 'CRITICAL', emergencyIsDrill: false, emergencyAlertId: 'ovr_lockdown' };
    allClearEmergency.mockResolvedValue({ success: true });
    await renderOverlay();
    await screen.findByText(/Couldn’t load the list of alerts/);
    typeClear();
    await terminate();
    expect(allClearEmergency).toHaveBeenCalledWith(expect.objectContaining({ overrideId: 'ovr_lockdown', schoolId: 't1' }));
  });

  it('an alert from before alert identity (no id anywhere) still clears with the remembered id, as before', async () => {
    fetchActiveAlerts.mockResolvedValueOnce([tenantAlert(null, 'HOLD')]).mockResolvedValue([]);
    allClearEmergency.mockResolvedValue({ success: true });
    await renderOverlay();
    await screen.findByTestId('emergency-active-alerts');
    typeClear();
    await terminate();
    expect(allClearEmergency).toHaveBeenCalledWith(expect.objectContaining({ overrideId: 'ovr_hold', scopeType: 'tenant' }));
  });
});

const LOCKDOWN_409 = {
  success: false,
  error: 'All clear failed: 409',
  code: 'ALERT_CHANGED',
  currentAlertType: 'LOCKDOWN',
  currentAlert: { alertId: 'ovr_lockdown', scopeId: 't1', type: 'LOCKDOWN', isDrill: false },
};

describe('EmergencyOverlay — review round 2', () => {
  it('a 409 whose list re-read FAILS does not loop: the list shows the alert the 409 named, and the next CLEAR ends it by its id', async () => {
    fetchActiveAlerts.mockResolvedValueOnce([HOLD]).mockRejectedValue(new Error('/emergency/active failed: 503'));
    allClearEmergency.mockResolvedValueOnce(LOCKDOWN_409).mockResolvedValue({ success: true });
    await renderOverlay();
    await screen.findByTestId('emergency-active-alerts');
    typeClear();
    await terminate();
    expect(allClearEmergency).toHaveBeenNthCalledWith(1, expect.objectContaining({ overrideId: 'ovr_hold' }));
    expect(await screen.findByText(/Nothing was cleared: a newer alert is now active \(Lockdown\)/)).toBeInTheDocument();
    // The re-read failed, yet the list no longer offers the replaced Hold.
    await waitFor(() => expect(screen.getByTestId('emergency-active-alerts')).toHaveTextContent('Lockdown'));
    expect(screen.getByTestId('emergency-active-alerts')).not.toHaveTextContent('Hold');

    typeClear();
    await terminate();
    expect(allClearEmergency).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ overrideId: 'ovr_lockdown', scopeType: 'tenant', scopeId: 't1' }),
    );
    expect(allClearEmergency.mock.calls[1][0]).not.toHaveProperty('isDrill');
  });

  it('with the alert list down and a stale tenant status, the CLEAR after a 409 names the alert the 409 named', async () => {
    fetchActiveAlerts.mockRejectedValue(new Error('/emergency/active failed: 503'));
    // GET /tenants still reports the Hold (its re-read also fails or lags).
    mockTenant = { emergencyStatus: 'CRITICAL', emergencyIsDrill: false, emergencyAlertId: 'ovr_hold' };
    allClearEmergency.mockResolvedValueOnce(LOCKDOWN_409).mockResolvedValue({ success: true });
    await renderOverlay();
    await screen.findByText(/Couldn’t load the list of alerts/);
    typeClear();
    await terminate();
    expect(allClearEmergency).toHaveBeenNthCalledWith(1, expect.objectContaining({ overrideId: 'ovr_hold', schoolId: 't1' }));
    expect(await screen.findByText(/Nothing was cleared: a newer alert is now active \(Lockdown\)/)).toBeInTheDocument();
    expect(screen.getByPlaceholderText('Type CLEAR')).toHaveValue('');

    typeClear();
    await terminate();
    expect(allClearEmergency).toHaveBeenNthCalledWith(2, expect.objectContaining({ overrideId: 'ovr_lockdown', schoolId: 't1' }));
  });

  it('…and a drill that a live alert replaced is no longer drawn, or ended, as a drill', async () => {
    fetchActiveAlerts.mockRejectedValue(new Error('/emergency/active failed: 503'));
    mockTenant = { emergencyStatus: 'CRITICAL', emergencyIsDrill: true, emergencyAlertId: 'ovr_hold' };
    allClearEmergency.mockResolvedValueOnce(LOCKDOWN_409).mockResolvedValue({ success: true });
    await renderOverlay();
    await screen.findByText(/Couldn’t load the list of alerts/);
    const view = screen.getByTestId('emergency-overlay');
    expect(view).toHaveAttribute('data-drill', 'true');
    typeClear();
    await terminate();
    expect(allClearEmergency.mock.calls[0][0]).toMatchObject({ overrideId: 'ovr_hold', isDrill: true });
    expect(await screen.findByText(/a newer alert is now active \(Lockdown\)/)).toBeInTheDocument();
    expect(view).toHaveAttribute('data-drill', 'false');
    expect(screen.getByTestId('emergency-overlay-terminate')).not.toHaveTextContent(/drill/i);
    expect(useUIStore.getState().emergencyDrillOnly).toBe(false);

    typeClear();
    // The status catches up with what the refusal said: the same alert, so the CLEAR stays.
    mockTenant = { emergencyStatus: 'CRITICAL', emergencyIsDrill: false, emergencyAlertId: 'ovr_lockdown' };
    await rerender();
    expect(screen.getByPlaceholderText('Type CLEAR')).toHaveValue('clear');
    await terminate();
    expect(allClearEmergency.mock.calls[1][0]).toMatchObject({ overrideId: 'ovr_lockdown', schoolId: 't1' });
    expect(allClearEmergency.mock.calls[1][0]).not.toHaveProperty('isDrill');
  });

  describe('"a newer alert is now active" names the alert the next CLEAR ends', () => {
    const MEDICAL = {
      ...tenantAlert('ovr_group', 'MEDICAL'),
      scopeType: 'group', scopeId: 'g1', targetName: 'Gym', clearScopeType: 'group', clearScopeId: 'g1',
    };
    const refusedWithTheList = async (before: unknown[], after: unknown[], answer: unknown) => {
      fetchActiveAlerts.mockResolvedValueOnce(before).mockResolvedValue(after);
      allClearEmergency.mockResolvedValueOnce(answer).mockResolvedValue({ success: true });
      await renderOverlay();
      const list = await screen.findByTestId('emergency-active-alerts');
      if (before.length > 1) fireEvent.click(within(list).getAllByRole('button')[0]);
      typeClear();
      await terminate();
    };
    const FIRE = tenantAlert('ovr_fire', 'EVACUATE');
    const refused = async () => {
      fetchActiveAlerts.mockRejectedValue(new Error('/emergency/active failed: 503'));
      mockTenant = { emergencyStatus: 'CRITICAL', emergencyIsDrill: false, emergencyAlertId: 'ovr_hold' };
      allClearEmergency.mockResolvedValueOnce(LOCKDOWN_409).mockResolvedValue({ success: true });
      await renderOverlay();
      await screen.findByText(/Couldn’t load the list of alerts/);
      typeClear();
      await terminate();
      await screen.findByText(/a newer alert is now active \(Lockdown\)/);
    };
    const readAgain = () => act(async () => { await qc.refetchQueries({ queryKey: ['emergency-active'] }); });

    it('named by GET /tenants, with the list still down', async () => {
      await refused();
      mockTenant = { emergencyStatus: 'CRITICAL', emergencyIsDrill: false, emergencyAlertId: 'ovr_fire' };
      await rerender();
      expect(screen.queryByText(/\(Lockdown\)/)).toBeNull();
      expect(screen.getByText(/Nothing was cleared: a newer alert is now active/)).toBeInTheDocument();
      typeClear();
      await terminate();
      expect(allClearEmergency.mock.calls[1][0]).toMatchObject({ overrideId: 'ovr_fire', schoolId: 't1' });
    });

    it('in the list, which can be read again: it is named', async () => {
      await refused();
      fetchActiveAlerts.mockResolvedValue([FIRE]);
      await readAgain();
      expect(await screen.findByText(/a newer alert is now active \(Fire \/ Evacuate\)/)).toBeInTheDocument();
      expect(screen.queryByText(/\(Lockdown\)/)).toBeNull();
    });

    it('the list moved on to a third one before the refusal for the second came back', async () => {
      let answer!: (v: unknown) => void;
      allClearEmergency.mockReturnValueOnce(new Promise((r) => { answer = r; })).mockResolvedValue({ success: true });
      fetchActiveAlerts.mockResolvedValueOnce([HOLD]).mockResolvedValue([FIRE]);
      await renderOverlay();
      await screen.findByTestId('emergency-active-alerts');
      typeClear();
      await terminate();
      await readAgain();
      await waitFor(() => expect(screen.getByTestId('emergency-active-alerts')).toHaveTextContent(/Fire/));
      await act(async () => { answer(LOCKDOWN_409); });
      expect(await screen.findByText(/a newer alert is now active \(Fire \/ Evacuate\)/)).toBeInTheDocument();
      typeClear();
      await terminate();
      expect(allClearEmergency.mock.calls[1][0]).toMatchObject({ overrideId: 'ovr_fire' });
    });

    it('a refusal without the id of the newer one (an older server): the list names it, and the one after it', async () => {
      await refusedWithTheList([HOLD], [LOCKDOWN], { ...LOCKDOWN_409, currentAlert: undefined });
      expect(await screen.findByText(/a newer alert is now active \(Lockdown\)/)).toBeInTheDocument();
      fetchActiveAlerts.mockResolvedValue([FIRE]);
      await readAgain();
      expect(await screen.findByText(/a newer alert is now active \(Fire \/ Evacuate\)/)).toBeInTheDocument();
    });

    it('a refusal without a type, and a list that still has the replaced alert: its type is not given to the newer one', async () => {
      await refusedWithTheList([HOLD], [HOLD], {
        ...LOCKDOWN_409, currentAlertType: null, currentAlert: { ...LOCKDOWN_409.currentAlert, type: null },
      });
      expect(await screen.findByText(/a newer alert is now active/)).not.toHaveTextContent(/Hold/);
    });

    it('two alerts on: the refusal stays while none is picked, and says so when that one is gone', async () => {
      await refusedWithTheList([HOLD, MEDICAL], [LOCKDOWN, MEDICAL], LOCKDOWN_409);
      expect(await screen.findByText(/a newer alert is now active \(Lockdown\)/)).toBeInTheDocument();
      expect(screen.getByPlaceholderText('Type CLEAR')).toHaveValue('');
      fetchActiveAlerts.mockResolvedValue([MEDICAL]);
      await readAgain();
      expect(await screen.findByText(/The alert you picked is no longer listed, so nothing was cleared/)).toBeInTheDocument();
      expect(screen.queryByText(/a newer alert is now active/)).toBeNull();
    });

    it('only an alert raised above is left: nothing here to type CLEAR for', async () => {
      await refusedWithTheList([HOLD], [LOCKDOWN], LOCKDOWN_409);
      expect(await screen.findByText(/a newer alert is now active \(Lockdown\)/)).toBeInTheDocument();
      fetchActiveAlerts.mockResolvedValue([{ ...MEDICAL, raisedAbove: { tenantId: 'd1', tenantName: 'Lincoln District' } }]);
      await readAgain();
      expect(await screen.findByTestId('emergency-overlay-not-yours')).toHaveTextContent(/Lincoln District/);
      expect(screen.queryByText(/Nothing was cleared/)).toBeNull();
    });

    it('the list still shows the second one: the message stays', async () => {
      await refused();
      fetchActiveAlerts.mockResolvedValue([LOCKDOWN]);
      await readAgain();
      await waitFor(() => expect(screen.getByTestId('emergency-active-alerts')).toHaveTextContent(/Lockdown/));
      expect(screen.getByText(/a newer alert is now active \(Lockdown\)/)).toBeInTheDocument();
    });
  });

  it('two tenant entries that share an id (an older server) are two rows, and picking the second ends the second', async () => {
    const ANNEX = { ...LOCKDOWN, scopeId: 'annex', tenantId: 'annex', targetName: 'Annex', tenantName: 'Annex' };
    fetchActiveAlerts.mockResolvedValueOnce([LOCKDOWN, ANNEX]).mockResolvedValue([]);
    allClearEmergency.mockResolvedValue({ success: true });
    const consoleError = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      await renderOverlay();
      const list = await screen.findByTestId('emergency-active-alerts');
      expect(list.querySelectorAll('li')).toHaveLength(2);
      // React never saw a duplicate key.
      expect(
        consoleError.mock.calls.some((c) => String(c[0]).includes('same key')),
      ).toBe(false);
      // Tenant-wide entries are labelled by type and screen count, so pick
      // the second row by position.
      const rows = list.querySelectorAll('li button');
      await act(async () => {
        fireEvent.click(rows[1]);
      });
      // Only the picked row reads as selected.
      expect(rows[1]).toHaveAttribute('aria-pressed', 'true');
      expect(rows[0]).toHaveAttribute('aria-pressed', 'false');
      typeClear();
      await terminate();
      expect(allClearEmergency).toHaveBeenCalledWith(
        expect.objectContaining({ schoolId: 'annex', scopeId: 'annex', overrideId: 'ovr_lockdown' }),
      );
    } finally {
      consoleError.mockRestore();
    }
  });

  it('a district clear that left locations in their own alert says so, in a toast that outlives the overlay', async () => {
    fetchActiveAlerts.mockResolvedValueOnce([LOCKDOWN]).mockResolvedValue([]);
    allClearEmergency.mockResolvedValue({ success: true, keptTenantIds: ['s1', 's2'], keptListedForCaller: true });
    await renderOverlay();
    await screen.findByTestId('emergency-active-alerts');
    typeClear();
    await terminate();
    expect(toastWarning).toHaveBeenCalledTimes(1);
    expect(String(toastWarning.mock.calls[0][0])).toMatch(/2 locations keep their own alerts/);
    expect(String(toastWarning.mock.calls[0][0])).toMatch(/open Emergency Trigger, where each is listed/);
  });

  // Review round 3 — the count is of ALERTS (the server sends one entry per
  // kept alert), and "where it is listed" is said only to an operator whose
  // own list shows it.
  it('one kept alert reads "1 location", and says where it is listed when the server says this list shows it', async () => {
    fetchActiveAlerts.mockResolvedValueOnce([LOCKDOWN]).mockResolvedValue([]);
    allClearEmergency.mockResolvedValue({ success: true, keptTenantIds: ['school', 'school'], keptListedForCaller: true });
    await renderOverlay();
    await screen.findByTestId('emergency-active-alerts');
    typeClear();
    await terminate();
    const text = String(toastWarning.mock.calls[0][0]);
    expect(text).toMatch(/1 location keeps its own alert/);
    expect(text).toMatch(/open Emergency Trigger, where it is listed/);
  });

  it('a school admin whose list does not show the kept alert is told who can end it, never that it is listed', async () => {
    fetchActiveAlerts.mockResolvedValueOnce([LOCKDOWN]).mockResolvedValue([]);
    allClearEmergency.mockResolvedValue({ success: true, keptTenantIds: ['annex'], keptListedForCaller: false });
    await renderOverlay();
    await screen.findByTestId('emergency-active-alerts');
    typeClear();
    await terminate();
    expect(toastWarning).toHaveBeenCalledTimes(1);
    const text = String(toastWarning.mock.calls[0][0]);
    expect(text).toMatch(/1 location keeps its own alert/);
    expect(text).toMatch(/It is not in your alert list: that location’s own operators or a district administrator must end it\./);
    expect(text).not.toMatch(/where it is listed/);
  });

  it('a reply without the flag (an older server) gets the wording that claims less', async () => {
    fetchActiveAlerts.mockResolvedValueOnce([LOCKDOWN]).mockResolvedValue([]);
    allClearEmergency.mockResolvedValue({ success: true, keptTenantIds: ['s1', 's2'] });
    await renderOverlay();
    await screen.findByTestId('emergency-active-alerts');
    typeClear();
    await terminate();
    const text = String(toastWarning.mock.calls[0][0]);
    expect(text).toMatch(/2 locations keep their own alerts/);
    expect(text).toMatch(/They are not in your alert list/);
  });

  it('two tenant-wide alerts in the list are each named by their location; one alone reads as before', async () => {
    const SCHOOL_OWN = { ...LOCKDOWN, alertId: 'ovr_school_lockdown', scopeId: 'school', tenantId: 'school', targetName: 'Washington Elementary', tenantName: 'Washington Elementary', screenCount: 6 };
    fetchActiveAlerts.mockResolvedValue([{ ...LOCKDOWN, targetName: 'Lincoln District' }, SCHOOL_OWN]);
    await renderOverlay();
    const list = await screen.findByTestId('emergency-active-alerts');
    expect(list).toHaveTextContent('Lockdown — Lincoln District, 24 screens');
    expect(list).toHaveTextContent('Lockdown — Washington Elementary, 6 screens');
    expect(list).not.toHaveTextContent('all 24 screens');
  });

  it('a clear that kept nobody shows no toast', async () => {
    fetchActiveAlerts.mockResolvedValueOnce([LOCKDOWN]).mockResolvedValue([]);
    allClearEmergency.mockResolvedValue({ success: true });
    await renderOverlay();
    await screen.findByTestId('emergency-active-alerts');
    typeClear();
    await terminate();
    expect(toastWarning).not.toHaveBeenCalled();
  });
});

describe('EmergencyOverlay — whose alert it is, seen from the district (2026-12-25)', () => {
  const GYM = { ...tenantAlert('ovr_gym', 'LOCKDOWN'), scopeType: 'group', scopeId: 'g1', targetName: 'Gym', screenCount: 6 };
  const OF_DISTRICT = { ...HOLD, alertId: 'ovr_d', scopeId: 'd1', targetName: 'Lincoln District', tenantId: 'd1', tenantName: 'Lincoln District', screenCount: 90 };
  const listed = async (alerts: unknown[], tenantId: string) => {
    useUIStore.setState({ user: { id: 'u1', email: 'a@b.test', role: 'DISTRICT_ADMIN', tenantId } as never });
    fetchActiveAlerts.mockResolvedValue(alerts as never);
    await renderOverlay();
    return screen.findByTestId('emergency-active-alerts');
  };

  it('a school’s alert carries the school’s name', async () => {
    expect(await listed([LOCKDOWN], 'd1')).toHaveTextContent('Lockdown — Lincoln High, 24 screens');
  });

  it('so does its group alert, beside the group', async () => {
    expect(await listed([GYM], 'd1')).toHaveTextContent('Lockdown — Gym group (Lincoln High), 6 screens');
  });

  it('an alert of the reader’s own organisation reads as before', async () => {
    expect(await listed([OF_DISTRICT], 'd1')).toHaveTextContent('Hold — all 90 screens');
    expect(screen.getByTestId('emergency-active-alerts')).not.toHaveTextContent('Lincoln District');
  });

  it('one raised above is unchanged: its own words, and who raised it', async () => {
    const list = await listed([{ ...LOCKDOWN, raisedAbove: { tenantId: 'd1', tenantName: 'Lincoln District' } }], 't1');
    expect(list).toHaveTextContent('Lockdown — all 24 screens');
    expect(list).toHaveTextContent('Raised by Lincoln District. Only they can end it.');
  });
});

describe('EmergencyOverlay — an alert raised by an organisation above (2026-12-25)', () => {
  const NOT_YOURS = 'Raised by Lincoln District. Only they can end it.';
  const DISTRICT_ALERT = { ...tenantAlert('ovr_district', 'WEATHER'), raisedAbove: { tenantId: 'd1', tenantName: 'Lincoln District' } };

  it('says who raised it and offers no way to end it', async () => {
    fetchActiveAlerts.mockResolvedValue([DISTRICT_ALERT]);
    await renderOverlay();
    expect(await screen.findByTestId('emergency-alert-raised-above')).toHaveTextContent(NOT_YOURS);
    expect(screen.queryByPlaceholderText('Type CLEAR')).toBeNull();
    expect(screen.queryByTestId('emergency-overlay-terminate')).toBeNull();
    expect(screen.getByTestId('emergency-overlay')).toBeInTheDocument();
  });

  it('CLEAR ends the school’s own alert only, and says the district’s is still on', async () => {
    fetchActiveAlerts.mockResolvedValueOnce([HOLD, DISTRICT_ALERT]).mockResolvedValue([DISTRICT_ALERT]);
    allClearEmergency.mockResolvedValue({ success: true });
    await renderOverlay();
    await screen.findByTestId('emergency-alert-raised-above');
    typeClear();
    await terminate();
    expect(allClearEmergency).toHaveBeenCalledTimes(1);
    expect(allClearEmergency).toHaveBeenCalledWith(expect.objectContaining({ overrideId: 'ovr_hold' }));
    // In the view itself: it stays up, and a toast would lie under it.
    const note = await screen.findByTestId('emergency-own-ended');
    expect(note).toHaveTextContent('Your alert has ended. Still on your screens:');
    expect(note).toHaveTextContent(NOT_YOURS);
    expect(screen.getAllByRole('status').filter((el) => el.textContent?.includes('Your alert has ended.'))).toHaveLength(1);
    expect(toastWarning).not.toHaveBeenCalled();
    expect(useUIStore.getState().isEmergencyActive).toBe(true);
    fireEvent.click(within(note).getByRole('button', { name: 'Close' }));
    expect(screen.queryByTestId('emergency-own-ended')).toBeNull();
    expect(screen.getByTestId('emergency-overlay')).toHaveFocus();
  });

  it('the screen-reader text drops "Sent: …" once that alert has ended, and a new alert drops "Your alert has ended"', async () => {
    fetchActiveAlerts.mockResolvedValueOnce([DISTRICT_ALERT]).mockResolvedValueOnce([HOLD, DISTRICT_ALERT]).mockResolvedValue([DISTRICT_ALERT]);
    allClearEmergency.mockResolvedValue({ success: true });
    await renderOverlay();
    await screen.findByTestId('emergency-alert-raised-above');
    const sendIt = async () => {
      fireEvent.click(screen.getByTestId('emergency-overlay-send-another'));
      await act(async () => { fireEvent.click(screen.getByText('send it')); });
    };
    await sendIt();
    expect(screen.getByText('Sent: Hold on all 24 screens.')).toBeInTheDocument();
    await screen.findByPlaceholderText('Type CLEAR');
    expect(screen.getByText('Sent: Hold on all 24 screens.')).toBeInTheDocument();
    typeClear();
    await terminate();
    await screen.findByTestId('emergency-own-ended');
    expect(screen.queryByText(/^Sent:/)).toBeNull();
    await sendIt();
    expect(screen.queryByTestId('emergency-own-ended')).toBeNull();
    expect(screen.getByText('Sent: Hold on all 24 screens.')).toBeInTheDocument();
  });

  it.each([true, false])('a refusal says who must end it, keeps the lock and takes the control away (list readable: %s)', async (readable) => {
    fetchActiveAlerts.mockResolvedValueOnce([{ ...DISTRICT_ALERT, raisedAbove: undefined }]);
    if (readable) fetchActiveAlerts.mockResolvedValue([DISTRICT_ALERT]);
    else fetchActiveAlerts.mockRejectedValue(new Error('offline'));
    allClearEmergency.mockResolvedValue({
      success: false, error: 'All clear failed: 403', code: 'ALERT_RAISED_ABOVE', raisedByName: 'Lincoln District', raisedById: 'd1',
    });
    await renderOverlay();
    await screen.findByTestId('emergency-active-alerts');
    typeClear();
    await terminate();
    expect(await screen.findByText(`All-clear was NOT sent — the alert is still on screens. ${NOT_YOURS}`)).toHaveAttribute('role', 'alert');
    expect(screen.queryByPlaceholderText('Type CLEAR')).toBeNull();
    expect(useUIStore.getState().isEmergencyActive).toBe(true);
  });

  describe('the way to the organisation that raised it', () => {
    const alsoInDistrict = (extra: Record<string, unknown> = {}) => {
      mockAccessible = () => ({ data: { current: 't1', tenants: [SCHOOL_ORG, { ...DISTRICT_ORG, ...extra }] } });
    };
    const buttons = () => screen.queryAllByTestId('emergency-switch-to-raiser');

    it('someone who also works there gets a button after the sentence, and lands on that dashboard', async () => {
      alsoInDistrict();
      fetchActiveAlerts.mockResolvedValue([DISTRICT_ALERT]);
      await renderOverlay();
      const item = await screen.findByTestId('emergency-alert-raised-above');
      // Once: where the all-clear control would stand, not in the list as well.
      expect(buttons()).toHaveLength(1);
      const [inBlock] = buttons();
      expect(item).not.toContainElement(inBlock);
      expect(inBlock).toHaveAccessibleName('Switch to Lincoln District');
      expect(screen.getByTestId('emergency-overlay-not-yours').compareDocumentPosition(inBlock)).toBe(
        Node.DOCUMENT_POSITION_FOLLOWING,
      );
      expect(inBlock.tabIndex).toBe(0);
      // Nothing outside the dialog has the keyboard.
      expect(screen.getByTestId('emergency-overlay').contains(document.activeElement)).toBe(true);

      await act(async () => {
        fireEvent.click(inBlock);
      });
      expect(switchToTenant).toHaveBeenCalledTimes(1);
      const [org, destination] = switchToTenant.mock.calls[0];
      expect(org).toEqual({ id: 'd1', slug: 'lincoln-district' });
      expect(destination()).toBe('/lincoln-district/dashboard');
      expect(allClearEmergency).not.toHaveBeenCalled();
    });

    it.each([
      ['the organisation is not in their list', () => undefined],
      ['the list says the switch would be refused', () => alsoInDistrict({ supportAccess: null })],
      ['the list could not be read', () => { mockAccessible = () => ({}); }],
      ['the button cannot be drawn', () => { mockAccessible = () => { throw new Error('no list'); }; }],
    ])('the sentence only, when %s', async (_n, arrange) => {
      const quiet = jest.spyOn(console, 'error').mockImplementation(() => undefined);
      arrange();
      fetchActiveAlerts.mockResolvedValue([DISTRICT_ALERT]);
      await renderOverlay();
      expect(await screen.findByTestId('emergency-alert-raised-above')).toHaveTextContent(NOT_YOURS);
      expect(buttons()).toHaveLength(0);
      quiet.mockRestore();
    });

    it('the sentence only, from an API that does not send the id', async () => {
      alsoInDistrict();
      fetchActiveAlerts.mockResolvedValue([{ ...DISTRICT_ALERT, raisedAbove: { tenantName: 'Lincoln District' } }]);
      await renderOverlay();
      await screen.findByTestId('emergency-alert-raised-above');
      expect(buttons()).toHaveLength(0);
    });

    it('beside the school’s own alert, CLEAR stays and the button is in the list', async () => {
      alsoInDistrict();
      fetchActiveAlerts.mockResolvedValue([HOLD, DISTRICT_ALERT]);
      await renderOverlay();
      await screen.findByTestId('emergency-alert-raised-above');
      expect(buttons()).toHaveLength(1);
      expect(screen.getByPlaceholderText('Type CLEAR')).toBeInTheDocument();
    });

    describe('one button per organisation', () => {
      const STATE_ORG = { id: 'st1', name: 'State Office', slug: 'state', parentId: null };
      const SECOND = { ...tenantAlert('ovr_district_2', 'HOLD'), raisedAbove: DISTRICT_ALERT.raisedAbove };
      const STATE_ALERT = { ...tenantAlert('ovr_state', 'EVACUATE'), raisedAbove: { tenantId: 'st1', tenantName: 'State Office' } };
      const names = () => buttons().map((b) => b.textContent);
      const show = async (alerts: unknown[]) => {
        mockAccessible = () => ({ data: { current: 't1', tenants: [SCHOOL_ORG, DISTRICT_ORG, STATE_ORG] } });
        fetchActiveAlerts.mockResolvedValue(alerts as never);
        await renderOverlay();
        return screen.findAllByTestId('emergency-alert-raised-above');
      };

      it('two alerts of the same organisation: one button, in the block below', async () => {
        const items = await show([DISTRICT_ALERT, SECOND]);
        expect(names()).toEqual(['Switch to Lincoln District']);
        for (const item of items) expect(item).not.toContainElement(buttons()[0]);
      });

      it('two organisations: the first in the block below, the other with its own alert', async () => {
        const items = await show([DISTRICT_ALERT, STATE_ALERT]);
        expect(names().sort()).toEqual(['Switch to Lincoln District', 'Switch to State Office']);
        expect(items[0]).not.toHaveTextContent('Switch to');
        expect(items[1]).toHaveTextContent('Switch to State Office');
      });

      it('beside an alert this organisation can end, each organisation has its button in the list', async () => {
        const items = await show([HOLD, DISTRICT_ALERT, STATE_ALERT]);
        expect(names()).toEqual(['Switch to Lincoln District', 'Switch to State Office']);
        expect(items[0]).toHaveTextContent('Switch to Lincoln District');
        expect(items[1]).toHaveTextContent('Switch to State Office');
        expect(screen.getByPlaceholderText('Type CLEAR')).toBeInTheDocument();
      });
    });

    it('after a refused all-clear whose list cannot be read again, the button is there', async () => {
      alsoInDistrict();
      fetchActiveAlerts.mockResolvedValueOnce([{ ...DISTRICT_ALERT, raisedAbove: undefined }]).mockRejectedValue(new Error('offline'));
      allClearEmergency.mockResolvedValue({
        success: false, error: 'All clear failed: 403', code: 'ALERT_RAISED_ABOVE', raisedByName: 'Lincoln District', raisedById: 'd1',
      });
      await renderOverlay();
      await screen.findByTestId('emergency-active-alerts');
      expect(buttons()).toHaveLength(0);
      typeClear();
      await terminate();
      expect(buttons()).toHaveLength(1);
    });

    it('while the switch runs every such button is disabled, and it says so', async () => {
      alsoInDistrict();
      fetchActiveAlerts.mockResolvedValue([DISTRICT_ALERT]);
      mockSwitch = { switchingId: 'd1', error: null };
      await renderOverlay();
      await screen.findByTestId('emergency-alert-raised-above');
      for (const b of buttons()) {
        expect(b).toBeDisabled();
        expect(b).toHaveTextContent('Opening Lincoln District');
      }
    });

    it('a switch that did not go through says where the person still is', async () => {
      alsoInDistrict();
      fetchActiveAlerts.mockResolvedValue([DISTRICT_ALERT]);
      mockSwitch = { switchingId: null, error: 'Forbidden' };
      await renderOverlay();
      await screen.findByTestId('emergency-alert-raised-above');
      const said = screen.getAllByTestId('emergency-switch-to-raiser-failed')[0];
      expect(said).toHaveAttribute('role', 'alert');
      expect(said).toHaveTextContent('Lincoln High');
      expect(buttons()[0]).toBeEnabled();
    });
  });
});

describe('EmergencyOverlay — a typed CLEAR belongs to one alert (2026-12-26)', () => {
  const GYM = {
    ...tenantAlert('ovr_gym', 'MEDICAL'),
    scopeType: 'group', scopeId: 'g1', targetName: 'Gym', clearScopeType: 'group', clearScopeId: 'g1',
  };
  const CAFE = { ...GYM, alertId: 'ovr_cafe', scopeId: 'g2', targetName: 'Cafe', clearScopeId: 'g2' };
  const refresh = () => act(async () => {
    await qc.refetchQueries({ queryKey: ['emergency-active'] });
  });
  const box = () => screen.getByPlaceholderText('Type CLEAR');

  it.each([
    ['two others remain, so none is selected', [GYM, CAFE], [GYM]],
    ['none is listed for a moment', [], [GYM]],
  ])('the alert it was typed for goes and %s: the box is emptied, and stays so when one is selected again', async (_n, between, after) => {
    fetchActiveAlerts.mockResolvedValueOnce([HOLD]).mockResolvedValueOnce(between).mockResolvedValue(after);
    await renderOverlay();
    await screen.findByTestId('emergency-active-alerts');
    typeClear();
    await refresh();
    await waitFor(() => expect(box()).toHaveValue(''));
    expect(screen.getByText(/The alert you picked is no longer listed, so nothing was cleared/)).toBeInTheDocument();
    await refresh();
    await waitFor(() => expect(screen.getByTestId('emergency-active-alerts')).toHaveTextContent('Gym'));
    expect(box()).toHaveValue('');
    expect(screen.getByTestId('emergency-overlay-terminate')).toBeDisabled();
    expect(allClearEmergency).not.toHaveBeenCalled();
  });

  it('typed before the list came, for the alert GET /tenants names: kept for that one, dropped for another', async () => {
    mockTenant = { emergencyStatus: 'CRITICAL', emergencyIsDrill: false, emergencyAlertId: 'ovr_hold' };
    fetchActiveAlerts.mockRejectedValueOnce(new Error('503')).mockResolvedValueOnce([HOLD]);
    await renderOverlay();
    typeClear();
    await refresh();
    await screen.findByTestId('emergency-active-alerts');
    expect(box()).toHaveValue('clear');
  });

  it('the operator picks another alert: the CLEAR typed for the first one does not go with it', async () => {
    fetchActiveAlerts.mockResolvedValue([GYM, CAFE]);
    await renderOverlay();
    await screen.findByTestId('emergency-active-alerts');
    fireEvent.click(screen.getByText(/Gym/));
    typeClear();
    fireEvent.click(screen.getByText(/Cafe/));
    expect(box()).toHaveValue('');
    expect(screen.getByTestId('emergency-overlay-terminate')).toBeDisabled();
  });

  it('typed before the list came, and the list holds another alert: emptied', async () => {
    mockTenant = { emergencyStatus: 'CRITICAL', emergencyIsDrill: false, emergencyAlertId: 'ovr_hold' };
    fetchActiveAlerts.mockRejectedValueOnce(new Error('503')).mockResolvedValue([LOCKDOWN]);
    await renderOverlay();
    typeClear();
    await refresh();
    await screen.findByTestId('emergency-active-alerts');
    expect(box()).toHaveValue('');
  });

  it('with the list failing throughout, GET /tenants moves on to another alert: emptied, and nothing is sent', async () => {
    mockTenant = { emergencyStatus: 'CRITICAL', emergencyIsDrill: false, emergencyAlertId: 'ovr_a' };
    fetchActiveAlerts.mockRejectedValue(new Error('503'));
    await renderOverlay();
    typeClear();
    await refresh();
    expect(box()).toHaveValue('clear');
    mockTenant = { ...mockTenant, emergencyAlertId: 'ovr_b' };
    await rerender();
    expect(box()).toHaveValue('');
    expect(screen.getByText(/Nothing was cleared: a newer alert is now active/)).toBeInTheDocument();
    expect(screen.getByTestId('emergency-overlay-terminate')).toBeDisabled();
    // Typed again, it is for the one that is on.
    allClearEmergency.mockResolvedValue({ success: true });
    typeClear();
    await terminate();
    expect(allClearEmergency.mock.calls).toEqual([[expect.objectContaining({ overrideId: 'ovr_b' })]]);
  });

  it.each([true, false])('a group alert replaced by another (409): shown, asked again, and the next CLEAR ends that one (list readable: %s)', async (readable) => {
    const NEW = { ...GYM, alertId: 'ovr_gym_2', type: 'LOCKDOWN' };
    fetchActiveAlerts.mockResolvedValueOnce([GYM]);
    if (readable) fetchActiveAlerts.mockResolvedValue([NEW]);
    else fetchActiveAlerts.mockRejectedValue(new Error('503'));
    allClearEmergency
      .mockResolvedValueOnce({
        success: false, error: 'All clear failed: 409', code: 'ALERT_CHANGED', currentAlertType: 'LOCKDOWN',
        currentAlert: { alertId: 'ovr_gym_2', scopeId: 'g1', type: 'LOCKDOWN', isDrill: false },
      })
      .mockResolvedValue({ success: true });
    await renderOverlay();
    await screen.findByTestId('emergency-active-alerts');
    typeClear();
    await terminate();
    expect(box()).toHaveValue('');
    expect(screen.getByText(/Nothing was cleared: a newer alert is now active \(Lockdown\)/)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('emergency-active-alerts')).toHaveTextContent('Lockdown'));
    typeClear();
    await terminate();
    expect(allClearEmergency).toHaveBeenNthCalledWith(2, expect.objectContaining({ overrideId: 'ovr_gym_2', scopeType: 'group', scopeId: 'g1' }));
  });

  it('while the all-clear is on its way, the list losing that alert says nothing false', async () => {
    let answer!: (v: unknown) => void;
    allClearEmergency.mockReturnValue(new Promise((r) => { answer = r; }));
    fetchActiveAlerts.mockResolvedValueOnce([HOLD]).mockResolvedValue([GYM, CAFE]);
    await renderOverlay();
    await screen.findByTestId('emergency-active-alerts');
    typeClear();
    await terminate();
    await refresh();
    expect(screen.queryByText(/nothing was cleared/i)).toBeNull();
    await act(async () => { answer({ success: true }); });
    expect(screen.queryByText(/nothing was cleared/i)).toBeNull();
  });
});

describe('EmergencyOverlay — the newest answer decides DRILL or live (2026-12-26)', () => {
  const DRILL = { ...HOLD, isDrill: true };
  const isDrill = () => screen.getByTestId('emergency-overlay').getAttribute('data-drill');

  it('the list says drill, then GET /tenants says a live alert is on: never drawn as a drill', async () => {
    fetchActiveAlerts.mockResolvedValue([DRILL]);
    mockTenantAt = Date.now() + 60_000;
    await renderOverlay();
    await screen.findByTestId('emergency-active-alerts');
    expect(isDrill()).toBe('false');
    expect(useUIStore.getState().emergencyDrillOnly).toBe(false);
  });

  it.each([
    ['GET /tenants is the older answer', -60_000, { emergencyStatus: 'CRITICAL', emergencyIsDrill: false }],
    ['both say drill', 60_000, { emergencyStatus: 'CRITICAL', emergencyIsDrill: true }],
    ['a one-group drill: GET /tenants has no alert of its own to describe', 60_000, { emergencyStatus: 'INACTIVE', emergencyScopedAlertActive: true }],
  ])('%s: still a drill', async (_n, ahead, tenant) => {
    fetchActiveAlerts.mockResolvedValue([DRILL]);
    mockTenant = tenant;
    mockTenantAt = Date.now() + ahead;
    await renderOverlay();
    await screen.findByTestId('emergency-active-alerts');
    expect(isDrill()).toBe('true');
  });
});

describe('EmergencyOverlay — the server could not confirm who raised the alert (2026-12-26)', () => {
  it('says so in plain words, and the view stays', async () => {
    fetchActiveAlerts.mockResolvedValue([HOLD]);
    allClearEmergency.mockResolvedValue({ success: false, error: 'All clear failed: 503', code: 'ALERT_RAISER_UNKNOWN' });
    await renderOverlay();
    await screen.findByTestId('emergency-active-alerts');
    typeClear();
    await terminate();
    expect(await screen.findByText('All-clear was NOT sent — the alert is still on screens. Could not confirm who raised this alert. Try again.')).toBeInTheDocument();
    expect(useUIStore.getState().isEmergencyActive).toBe(true);
  });
});
