/**
 * /[schoolId]/settings/emergency — the three behaviors that are load-bearing
 * for a life-safety configuration surface:
 *
 *   1. A K-12 organization NEVER sees a "turn it off" control (always-on
 *      contract). The old page decided this from a localStorage read; it is
 *      now the server's `emergencyEnabledLocked`.
 *   2. A non-K-12 organization DOES see the control.
 *   3. A failed save keeps the state the SERVER last confirmed and says so —
 *      never an optimistic flip to the value that was clicked (§13.2).
 */
import * as React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const push = jest.fn();
/** Audit rows by action, for the drill log. */
let mockAudit: Record<string, unknown[]> = {};
jest.mock('next/navigation', () => ({
  useParams: () => ({ schoolId: 'springfield' }),
  usePathname: () => '/springfield/settings/emergency',
  useRouter: () => ({ push, replace: jest.fn(), back: jest.fn() }),
}));

jest.mock('@/store/ui-store', () => ({
  useUIStore: (selector: (s: unknown) => unknown) =>
    selector({ user: { role: 'DISTRICT_ADMIN' } }),
}));

jest.mock('@/components/ui/app-dialog', () => ({
  appConfirm: jest.fn(async () => true),
  appAlert: jest.fn(async () => undefined),
}));

jest.mock('@/components/settings/PanicContentEditor', () => ({
  PanicContentEditor: ({ label, mode }: { label: string; mode?: string }) => <div>panic-editor:{mode ?? 'live'}:{label}</div>,
}));
jest.mock('@/components/floor-plans/EmbeddedFloorPlanView', () => ({
  EmbeddedFloorPlanView: () => <div>floor-plan-view</div>,
}));
let mockReadiness: unknown = undefined;
jest.mock('@/components/emergency/EmergencyReadinessCard', () => ({
  EmergencyReadinessCard: () => <div>readiness-card</div>,
  useEmergencyReadiness: () => ({ data: mockReadiness, isLoading: false }),
}));

const mutateAsync = jest.fn<Promise<{ ok: boolean; next?: boolean | { enabled: boolean; applyToAllLocations?: boolean }; locationsEnabled?: number; locationsInitialized?: number; defaultBucketsLoaded?: number }>, [boolean | { enabled: boolean; applyToAllLocations?: boolean }]>(async (next: boolean | { enabled: boolean; applyToAllLocations?: boolean }) => ({ ok: true, next }));
let enablement: {
  enabled: boolean;
  stored: boolean | null;
  locked: boolean;
  isLoading: boolean;
  isError: boolean;
} = { enabled: true, stored: true, locked: false, isLoading: false, isError: false };

jest.mock('@/hooks/use-api', () => ({
  useTenant: () => ({ data: { id: 't1', name: 'Springfield' } }),
  useAuditLog: (q: { action: string }) => ({ data: mockAudit[q.action] ? { items: mockAudit[q.action] } : undefined }),
  useFloorPlans: () => ({ data: [], isLoading: false }),
  useUploadFloorPlan: () => ({ mutateAsync: jest.fn(), isPending: false }),
  usePanicContent: () => ({ data: { items: [] }, isLoading: false }),
  useEmergencyEnablement: () => enablement,
  useSetEmergencyEnabled: () => ({ mutateAsync, isPending: false }),
  useLocationBasedEmergencyConfig: () => ({ data: { enabled: false }, isLoading: false, isError: false }),
  useToggleLocationBasedEmergency: () => ({ mutateAsync: jest.fn(), isPending: false }),
}));

import { SettingsShellProvider } from '@/components/settings/shell/SettingsShellContext';
import EmergencySettingsPage from '../page';
import { takePracticeOpen } from '@/lib/emergency-target';

function renderPage() {
  return render(
    <SettingsShellProvider>
      <EmergencySettingsPage />
    </SettingsShellProvider>,
  );
}

beforeEach(() => {
  jest.clearAllMocks();
  mutateAsync.mockImplementation(async (next: boolean | { enabled: boolean; applyToAllLocations?: boolean }) => ({ ok: true, next }));
  enablement = { enabled: true, stored: true, locked: false, isLoading: false, isError: false };
  mockReadiness = undefined;
  window.localStorage.clear();
});

// 2026-10-26 — owner decision 2: every alert type is ready on day 1 with its
// standard message, so setup is two steps, each graded by the server.
describe('Ready in two steps', () => {
  const report = (
    staff: { status: string; count: number },
    verdict = 'NEEDS_ATTENTION',
    screens: { status: string; code: string } = { status: 'ok', code: 'screens.ok' },
  ) => ({
    verdict,
    items: [
      { key: 'content', status: 'ok', code: 'content.allStandard', params: { own: 0, total: 6, standard: 6 } },
      { key: 'screens', status: screens.status, code: screens.code, params: { total: 4, online: 0, fresh: 0 } },
      { key: 'staff', status: staff.status, params: { count: staff.count } },
    ],
  });

  it('messages are done the moment alerts are on; two senders and a READY check make it ready', () => {
    mockReadiness = report({ status: 'ok', count: 3 }, 'READY');
    renderPage();
    const setup = screen.getByTestId('emergency-setup');
    expect(within(setup).getByText('Your alerts are ready.')).toBeInTheDocument();
    expect(screen.getByTestId('emergency-setup-step-messages')).toHaveAttribute('data-done', 'true');
    expect(screen.getByTestId('emergency-setup-step-senders')).toHaveAttribute('data-done', 'true');
    expect(within(setup).getByText('3 people can send an alert.')).toBeInTheDocument();
    expect(within(setup).queryByRole('link', { name: /Choose people/ })).toBeNull();
  });

  // 2026-12-02 — "Your alerts are ready." was printed on senders alone, with
  // no screen online. It now waits for the READY verdict.
  it('both steps done but no screen online: never "Your alerts are ready."', () => {
    mockReadiness = report({ status: 'ok', count: 3 }, 'NOT_CONFIGURED', { status: 'missing', code: 'screens.allOffline' });
    renderPage();
    const setup = screen.getByTestId('emergency-setup');
    expect(within(setup).queryByText('Your alerts are ready.')).toBeNull();
    expect(screen.getByTestId('emergency-setup-step-senders')).toHaveAttribute('data-done', 'true');
    expect(within(setup).getByText(/Both steps are done/)).toBeInTheDocument();
  });

  it('both steps done with gaps left (NEEDS_ATTENTION): not "ready" either', () => {
    mockReadiness = report({ status: 'ok', count: 3 }, 'NEEDS_ATTENTION');
    renderPage();
    expect(within(screen.getByTestId('emergency-setup')).queryByText('Your alerts are ready.')).toBeNull();
  });

  it('a verdict its own items contradict (READY, no screen paired) is read as not ready', () => {
    mockReadiness = report({ status: 'ok', count: 3 }, 'READY', { status: 'missing', code: 'screens.none' });
    renderPage();
    expect(within(screen.getByTestId('emergency-setup')).queryByText('Your alerts are ready.')).toBeNull();
  });

  it('one sender is the step left, with the fix as the button', () => {
    mockReadiness = report({ status: 'warn', count: 1 });
    renderPage();
    const step = screen.getByTestId('emergency-setup-step-senders');
    expect(step).toHaveAttribute('data-done', 'false');
    expect(within(step).getByText(/Only one person can send an alert/)).toBeInTheDocument();
    expect(within(step).getByRole('link', { name: /Choose people/ })).toHaveAttribute('href', '/springfield/settings/people');
  });

  it('alerts off: the on/off card leads the page, and step 1 points up to it', () => {
    enablement = { enabled: false, stored: null, locked: false, isLoading: false, isError: false };
    renderPage();
    const step = screen.getByTestId('emergency-setup-step-messages');
    expect(step).toHaveAttribute('data-done', 'false');
    expect(within(step).getByText('Turn on safety alerts')).toBeInTheDocument();
    expect(within(step).getByText(/at the top of this page/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /turn on emergency alerts/i })).toBeInTheDocument();
    const ids = Array.from(document.querySelectorAll('section[id^="emergency-"]')).map((el) => el.id);
    expect(ids.slice(0, 3)).toEqual(['emergency-enabled', 'emergency-setup', 'emergency-readiness']);
    expect(ids.filter((id) => id === 'emergency-enabled')).toHaveLength(1);
  });

  it('alerts on: the on/off card keeps its place after the readiness check', () => {
    renderPage();
    const ids = Array.from(document.querySelectorAll('section[id^="emergency-"]')).map((el) => el.id);
    expect(ids.indexOf('emergency-enabled')).toBeGreaterThan(ids.indexOf('emergency-readiness'));
    expect(ids.filter((id) => id === 'emergency-enabled')).toHaveLength(1);
  });

  it('a drill is practised from the Emergency page — this page only links there', () => {
    renderPage();
    expect(screen.getByTestId('emergency-practice-link')).toHaveAttribute('href', expect.stringMatching(/^\/panic\?schoolId=springfield(&|$)/));
  });

  it('the practice link asks the Emergency page for DRILL once: the address alone does not', () => {
    window.sessionStorage.clear();
    renderPage();
    const follow = () => window.history.replaceState(null, '', screen.getByTestId('emergency-practice-link').getAttribute('href')!);
    follow();
    expect(takePracticeOpen()).toBe('refused');
    // Nothing navigates in this test: the click is stopped after the page has heard it.
    const link = screen.getByTestId('emergency-practice-link');
    link.addEventListener('click', (e) => e.preventDefault());
    fireEvent.click(link);
    follow();
    expect(takePracticeOpen()).toBe('open');
    expect(takePracticeOpen()).toBe('none');
  });

  it('never claims an alert type with no content "sends nothing"', () => {
    renderPage();
    expect(screen.queryByText(/sends nothing/i)).toBeNull();
    expect(screen.getByText(/ready with a standard message on a red screen/i)).toBeInTheDocument();
  });
});

describe('Emergency settings page', () => {
  it('hides the off control for a K-12 organization and says why', () => {
    enablement = { enabled: true, stored: null, locked: true, isLoading: false, isError: false };
    renderPage();
    expect(screen.getByText('Emergency alerts are on')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /turn off emergency alerts/i })).not.toBeInTheDocument();
    expect(screen.getByText(/stay on and cannot be turned off here/i)).toBeInTheDocument();
  });

  it('offers the off control for a non-K-12 organization', () => {
    renderPage();
    expect(screen.getByRole('button', { name: /turn off emergency alerts/i })).toBeInTheDocument();
  });

  it('keeps the last server-confirmed state and explains a failed save', async () => {
    mutateAsync.mockRejectedValueOnce(new Error('Network request failed'));
    renderPage();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /turn off emergency alerts/i }));
    });

    await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument());
    expect(screen.getByText('Network request failed')).toBeInTheDocument();
    expect(
      screen.getByText(/last setting the server confirmed is still in effect/i),
    ).toBeInTheDocument();
    // Not optimistically flipped: the capability still reads ON, because the
    // server never confirmed anything else.
    expect(screen.getByText('Emergency alerts are on')).toBeInTheDocument();
    expect(screen.queryByText(/server confirms emergency alerts are off/i)).not.toBeInTheDocument();
  });

  it('shows the server confirmation only after the write resolves', async () => {
    renderPage();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /turn off emergency alerts/i }));
    });
    await waitFor(() =>
      expect(screen.getByText('Saved. The server confirms emergency alerts are off.')).toBeInTheDocument(),
    );
    expect(mutateAsync).toHaveBeenCalledWith(false);
  });

  it('explains corporate initialization and reports the server counts without claiming all locations are ready', async () => {
    enablement = { enabled: false, stored: false, locked: false, isLoading: false, isError: false };
    mutateAsync.mockResolvedValueOnce({ ok: true, locationsEnabled: 3, locationsInitialized: 2, defaultBucketsLoaded: 12 });
    renderPage();
    const applyAll = screen.getByRole('checkbox', { name: /Apply to all current locations/i });
    expect(applyAll).not.toBeChecked();
    fireEvent.click(applyAll);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /turn on emergency alerts/i }));
    });
    const { appConfirm } = jest.requireMock('@/components/ui/app-dialog');
    expect(appConfirm).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining('including locations without screens') }));
    expect(await screen.findByText(/setup enabled for 3 locations; initial alert content loaded for 2 locations/i)).toBeInTheDocument();
    expect(screen.getByText(/Existing local content was kept/i)).toBeInTheDocument();
    expect(mutateAsync).toHaveBeenCalledWith({ enabled: true, applyToAllLocations: true });
  });

  it('enables only the corporate account unless all locations is explicitly selected', async () => {
    enablement = { enabled: false, stored: false, locked: false, isLoading: false, isError: false };
    renderPage();
    expect(screen.getByRole('checkbox', { name: /Apply to all current locations/i })).not.toBeChecked();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /turn on emergency alerts/i })); });
    expect(mutateAsync).toHaveBeenCalledWith(true);
    const { appConfirm } = jest.requireMock('@/components/ui/app-dialog');
    expect(appConfirm).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining('this account only') }));
  });

  it('lets an already enabled corporate account explicitly initialize its locations', async () => {
    renderPage();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Apply setup to all locations' })); });
    expect(mutateAsync).toHaveBeenCalledWith({ enabled: true, applyToAllLocations: true });
  });

  it('migrates a leftover localStorage answer to the server once, then deletes the key', async () => {
    enablement = { enabled: false, stored: null, locked: false, isLoading: false, isError: false };
    window.localStorage.setItem('emergencyEnabled:t1', 'true');
    renderPage();
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith(true));
    await waitFor(() => expect(window.localStorage.getItem('emergencyEnabled:t1')).toBeNull());
  });

  it('never overwrites a server value that already exists', async () => {
    window.localStorage.setItem('emergencyEnabled:t1', 'false');
    renderPage();
    await waitFor(() => expect(window.localStorage.getItem('emergencyEnabled:t1')).toBeNull());
    expect(mutateAsync).not.toHaveBeenCalled();
  });

  // 2026-10-10 — drills exist now. The content section has LIVE | DRILL tabs
  // (authoring, never a trigger): the Drill tab edits the drill buckets and
  // shows the drill log; nothing here can start a drill.
  it('the drill log says a replaced drill was replaced, and when; only the newest is in progress', () => {
    const drill = (id: string, createdAt: string) => ({
      id, action: 'TRIGGER_EMERGENCY_DRILL', targetType: 'tenant', targetId: 't1', createdAt,
      details: JSON.stringify({ overrideId: id, type: 'HOLD' }),
    });
    mockAudit = { TRIGGER_EMERGENCY_DRILL: [drill('ovr_b', '2026-12-25T10:10:00.000Z'), drill('ovr_a', '2026-12-25T10:00:00.000Z')] };
    try {
      renderPage();
      fireEvent.click(screen.getByTestId('emergency-content-tab-drill'));
      const [newest, older] = screen.getAllByTestId('emergency-drill-log-row');
      expect(newest).toHaveTextContent('In progress');
      expect(older).not.toHaveTextContent('In progress');
      expect(older).toHaveTextContent('Replaced by a newer drill');
      expect(older).toHaveTextContent(new Date('2026-12-25T10:10:00.000Z').toLocaleString());
      expect(older).toHaveTextContent('10m 00s');
    } finally {
      mockAudit = {};
    }
  });

  it('has Live | Drill content tabs — the Drill tab edits drill buckets and shows the drill log, and nothing triggers', () => {
    renderPage();
    expect(screen.getByTestId('emergency-content-tab-live')).toHaveAttribute('aria-selected', 'true');
    expect(screen.getAllByText(/^panic-editor:live:/)).toHaveLength(6);
    expect(screen.queryByTestId('emergency-drill-log')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('emergency-content-tab-drill'));
    expect(screen.getByTestId('emergency-content-tab-drill')).toHaveAttribute('aria-selected', 'true');
    expect(screen.getAllByText(/^panic-editor:drill:/)).toHaveLength(6);
    // One sentence up front; the detail is one tap away (2026-10-12 settings copy pass).
    const note = screen.getByTestId('emergency-content-mode-note');
    expect(note).toHaveTextContent('What screens show during a practice drill.');
    expect(note).not.toHaveTextContent('The standard message is marked DRILL');
    fireEvent.click(within(note).getByRole('button', { name: 'Learn more' }));
    expect(note).toHaveTextContent('The standard message is marked DRILL; your own pictures and videos play as they are.');
    expect(screen.getByTestId('emergency-drill-log')).toBeInTheDocument();
    expect(screen.getByTestId('emergency-drill-log-empty')).toBeInTheDocument();

    // Configuration only: no control on this page starts a drill or a test.
    expect(screen.queryByRole('button', { name: /run a drill|start a drill|run a test|send a test/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/coming soon/i)).not.toBeInTheDocument();
  });
});
