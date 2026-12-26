/**
 * /panic, rendered (2026-11-14) — the emergency home-screen app must never
 * hold a teacher at a password form while a remembered session could still be
 * restored. The owner, 2026-11-10: "last thing we need is a login holding back
 * an emergency trigger for a teacher".
 *
 * The real page, the real store, the real single-flight refresh client; only
 * the network (`fetch`), the two emergency sends and the router are doubles.
 * The four cases the change was made for:
 *
 *   1. restore before login — no token in the tab, a remembered session in
 *      the cookie jar: the grid is there from the first frame, the restore
 *      runs, and no route to /login is ever taken;
 *   2. 401 then restore — the tab's token is dead: restored, not redirected;
 *      and a trigger that 401s is restored and re-sent exactly once;
 *   3. a press during the restore — waits for it (bounded) and then sends;
 *      a restore that never answers ends in "NOT broadcast", never a send;
 *   4. no remembered session at all — the panic sign-in screen, which says
 *      what it is for; sign-in only on a tap.
 */
import { render, screen, act, fireEvent, waitFor, within } from '@testing-library/react';
import { __setTestLocale } from '../../../../test-mocks/next-intl';
import es from '../../../i18n/messages/es.json';

const push = jest.fn();
const replace = jest.fn();
jest.mock('next/navigation', () => ({ useRouter: () => ({ push, replace }) }));

const broadcastEmergency = jest.fn();
const allClearEmergency = jest.fn();
jest.mock('@/lib/emergency-send', () => ({
  broadcastEmergency: (...a: unknown[]) => broadcastEmergency(...a),
  allClearEmergency: (...a: unknown[]) => allClearEmergency(...a),
}));

const TARGETS = { tenantId: 't1', tenantName: 'Lincoln High', allScreensCount: 24, groups: [], screens: [] };
// Once an alert has been sent, the server lists it as live (so the page's
// all-clear watch sees it on, exactly as in production).
// Typed as the API's shape so a case can add the newer fields (confirmedCount).
const LIVE_TENANT_ALERT: ActiveAlert = {
  alertId: null, scopeType: 'tenant', scopeId: 't1', targetName: 'Lincoln High', tenantId: 't1',
  tenantName: 'Lincoln High', type: 'LOCKDOWN', severity: 'CRITICAL', isDrill: false,
  screenCount: 24, showingCount: null, triggeredAt: null,
};
const fetchActiveAlerts = jest.fn(async () =>
  broadcastEmergency.mock.results.some((r) => r.type === 'return') ? [LIVE_TENANT_ALERT] : [],
);
const fetchEmergencyTargets = jest.fn(async () => TARGETS);
jest.mock('@/lib/emergency-api', () => ({
  fetchActiveAlerts: (...a: unknown[]) => (fetchActiveAlerts as any)(...a),
  fetchEmergencyTargets: (...a: unknown[]) => (fetchEmergencyTargets as any)(...a),
}));

// The person's own organisations, and the switch call: the real switch hook runs.
let mockOrgs: Record<string, unknown>[] = [];
jest.mock('@/hooks/use-api', () => ({
  useAccessibleTenants: () => ({ data: { current: 't1', tenants: mockOrgs } }),
}));
const apiFetch = jest.fn();
jest.mock('@/lib/api-client', () => ({ apiFetch: (...a: unknown[]) => apiFetch(...a) }));
const mockQueryClient = { clear: jest.fn() };
jest.mock('@tanstack/react-query', () => ({
  ...jest.requireActual('@tanstack/react-query'),
  useQueryClient: () => mockQueryClient,
}));

// The setup step's exits through sign-in are full navigations (jsdom has none).
const hardNavigate = jest.fn();
jest.mock('@/lib/hard-navigate', () => ({ hardNavigate: (url: string) => hardNavigate(url) }));

import MobilePanicPage from '../page';
import { usePanicLayout, PANIC_WIDE_LANDSCAPE_QUERY, type PanicLayout } from '@/hooks/use-panic-layout';
import { SHORT_LANDSCAPE_QUERY } from '@/hooks/use-short-landscape';
import { SHORT_PANIC_SCREEN_QUERY } from '@/hooks/use-short-panic-screen';
import { useUIStore } from '@/store/ui-store';
import type { ActiveAlert } from '@/lib/emergency-target';
import { PRACTICE_HANDOFF_MS, askForPracticeOpen, newPracticeKey, practiceHref } from '@/lib/emergency-target';
import { __resetSessionRefreshState } from '@/lib/session-client';
import { isSignInFormAsked } from '@/lib/panic-auth';

const TEACHER = {
  id: 'u-teacher',
  email: 'teacher@lincoln.test',
  role: 'CONTRIBUTOR',
  tenantId: 't1',
  tenantSlug: 'lincoln',
  canTriggerPanic: true,
};

type Handler = () => Promise<any> | any;
let onRefresh: Handler;
/** `GET /users/me`; gets the bearer it was asked with. */
let onMe: (bearer: string | null) => Promise<any> | any;
let onPanic: (action: string, init: any) => any;
/** The two first-login setup calls: asking for the emailed code, and saving. */
let onSetup: (call: 'email-code' | 'save', body: any) => Promise<any> | any;
const res = (status: number, body: unknown = {}) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body,
});

function routeFetch() {
  (global as any).fetch = jest.fn(async (input: any, init?: any) => {
    const url = String(input);
    if (url === '/api/session/refresh') return onRefresh();
    if (url.startsWith('/api/panic/')) return onPanic(url.slice('/api/panic/'.length), init);
    if (url.endsWith('/users/me')) return onMe(String(init?.headers?.Authorization ?? '').replace(/^Bearer /, '') || null);
    if (url.endsWith('/security/csrf')) return res(200, { token: 'csrf' });
    if (url.endsWith('/auth/complete-setup/email-code')) return onSetup('email-code', JSON.parse(init.body));
    if (url.endsWith('/auth/complete-setup')) return onSetup('save', JSON.parse(init.body));
    throw new Error(`unexpected fetch ${url}`);
  });
}

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

const refreshed = (token: string, user = TEACHER) => res(200, { refreshed: true, access_token: token, user });
const lockdown = () => screen.getByRole('button', { name: /Trigger Lockdown emergency/i });

/** Space-bar hold on a trigger button — the same code path as a finger (WCAG 2.1.1). */
async function hold(button: HTMLElement) {
  fireEvent.keyDown(button, { key: ' ' });
  await act(async () => {
    jest.advanceTimersByTime(3000);
  });
}

/** Let pending promise chains run (fake timers do not advance them). */
async function flush(times = 6) {
  for (let i = 0; i < times; i++) {
    // eslint-disable-next-line no-await-in-loop
    await act(async () => {
      await Promise.resolve();
    });
  }
}

beforeEach(() => {
  jest.useFakeTimers();
  push.mockReset();
  replace.mockReset();
  broadcastEmergency.mockReset();
  allClearEmergency.mockReset();
  fetchActiveAlerts.mockClear();
  fetchEmergencyTargets.mockClear();
  __resetSessionRefreshState();
  window.sessionStorage.clear();
  window.localStorage.clear();
  document.cookie = 'venueos_rm=; Max-Age=0; Path=/';
  document.cookie = 'venueos_pm=; Max-Age=0; Path=/';
  onPanic = () => res(401, { ok: false, reason: 'no-cookie' });
  act(() => {
    useUIStore.setState({ token: null, user: null, authRestoring: false });
  });
  onMe = () => res(200, TEACHER);
  onRefresh = () => res(401, { refreshed: false, reason: 'no-cookie' });
  onSetup = (call) => {
    throw new Error(`unexpected setup call ${call}`);
  };
  hardNavigate.mockReset();
  routeFetch();
});

afterEach(() => {
  jest.useRealTimers();
});

describe('1 — cold start: the remembered session is restored before any sign-in', () => {
  it('shows the grid from the first frame, restores from the cookie, and never routes to /login', async () => {
    const gate = deferred<any>();
    onRefresh = () => gate.promise;
    render(<MobilePanicPage />);

    // The panel is there before the restore has answered.
    expect(screen.getByTestId('panic-title')).toBeInTheDocument();
    expect(lockdown()).toBeInTheDocument();
    expect(screen.getByTestId('panic-identity')).toHaveTextContent(/Checking sign-in/i);
    expect(screen.getByTestId('panic-auth-status')).toBeInTheDocument();

    await act(async () => {
      gate.resolve(refreshed('restored.jwt'));
    });
    await flush();

    expect(screen.getByTestId('panic-identity')).toHaveTextContent(TEACHER.email);
    expect(screen.queryByTestId('panic-auth-status')).toBeNull();
    expect(screen.queryByTestId('panic-sign-in')).toBeNull();
    expect(push).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
    // The restored session lands in the store, remembered.
    expect(useUIStore.getState().token).toBe('restored.jwt');
    expect((global.fetch as jest.Mock).mock.calls.map((c) => String(c[0]))).toEqual(['/api/session/refresh']);
  });

  it('offline is NOT "signed out": the grid stays, with one honest line, and no sign-in screen', async () => {
    onRefresh = () => {
      throw new TypeError('Failed to fetch');
    };
    render(<MobilePanicPage />);
    await flush();
    expect(lockdown()).toBeInTheDocument();
    expect(screen.getByTestId('panic-auth-status')).toHaveTextContent(/Can’t reach VenueOS/);
    expect(screen.queryByTestId('panic-sign-in')).toBeNull();
    expect(push).not.toHaveBeenCalled();
  });
});

describe('2 — a 401 restores; it never redirects', () => {
  it('a dead tab token is replaced by the remembered session, and the alert goes out with the NEW token', async () => {
    act(() => {
      useUIStore.setState({ token: 'expired.jwt', user: TEACHER as never });
    });
    onMe = () => res(401, { message: 'Unauthorized' });
    onRefresh = () => refreshed('second.jwt');
    broadcastEmergency.mockResolvedValue({ success: true, overrideId: 'ovr_1' });

    render(<MobilePanicPage />);
    await flush();
    expect(push).not.toHaveBeenCalled();
    expect(screen.getByTestId('panic-identity')).toHaveTextContent(TEACHER.email);

    await hold(lockdown());
    await flush();
    expect(broadcastEmergency).toHaveBeenCalledTimes(1);
    expect(broadcastEmergency.mock.calls[0][0]).toMatchObject({ token: 'second.jwt', schoolId: 't1', type: 'lockdown' });
    expect(screen.getByText(/Broadcasted/i)).toBeInTheDocument();
  });

  it('a trigger that 401s is restored and re-sent EXACTLY once — never twice', async () => {
    act(() => {
      useUIStore.setState({ token: 'tab.jwt', user: TEACHER as never });
    });
    onRefresh = () => refreshed('fresh.jwt');
    broadcastEmergency
      .mockResolvedValueOnce({ success: false, error: 'Emergency broadcast failed: 401 — Unauthorized' })
      .mockResolvedValueOnce({ success: true, overrideId: 'ovr_2' });

    render(<MobilePanicPage />);
    await flush();
    await hold(lockdown());
    await flush(10);

    expect(broadcastEmergency).toHaveBeenCalledTimes(2);
    expect(broadcastEmergency.mock.calls[0][0].token).toBe('tab.jwt');
    expect(broadcastEmergency.mock.calls[1][0].token).toBe('fresh.jwt');
    expect(screen.getByText(/Broadcasted/i)).toBeInTheDocument();
    expect(push).not.toHaveBeenCalled();
  });

  it('a 401 with nothing to restore is reported NOT sent — and says sign-in, not "no authority"', async () => {
    act(() => {
      useUIStore.setState({ token: 'tab.jwt', user: TEACHER as never });
    });
    onRefresh = () => res(401, { refreshed: false, reason: 'rejected' });
    broadcastEmergency.mockResolvedValue({ success: false, error: 'Emergency broadcast failed: 401 — Unauthorized' });

    render(<MobilePanicPage />);
    await flush();
    await hold(lockdown());
    await flush(10);

    expect(broadcastEmergency).toHaveBeenCalledTimes(1);
    expect(screen.getByText('FAILED')).toBeInTheDocument();
    expect(screen.getAllByText(/This phone isn’t signed in\. NOTIFY SECURITY MANUALLY now — your alert was NOT broadcast/).length).toBeGreaterThan(0);
  });
});

describe('3 — a press while the restore is still running', () => {
  it('waits for the restore, then sends — the press is never dropped', async () => {
    const gate = deferred<any>();
    onRefresh = () => gate.promise;
    broadcastEmergency.mockResolvedValue({ success: true, overrideId: 'ovr_3' });

    render(<MobilePanicPage />);
    await hold(lockdown());
    await flush();
    // Held for 3 s; the restore has not answered: nothing sent yet, nothing claimed.
    expect(broadcastEmergency).not.toHaveBeenCalled();
    expect(screen.queryByText(/Broadcasted/i)).toBeNull();

    await act(async () => {
      jest.advanceTimersByTime(2000);
      gate.resolve(refreshed('late.jwt'));
    });
    await flush(10);

    expect(broadcastEmergency).toHaveBeenCalledTimes(1);
    expect(broadcastEmergency.mock.calls[0][0]).toMatchObject({ token: 'late.jwt', schoolId: 't1' });
    // All screens = the restored person's own tenant (the target captured at
    // hold start predated knowing who was signed in).
    expect(screen.getByTestId('panic-sent-summary')).toHaveTextContent(/all/i);
    expect(screen.getByText(/Broadcasted/i)).toBeInTheDocument();
  });

  it('is bounded: a restore that never answers ends in "NOT broadcast", and nothing is sent', async () => {
    onRefresh = () => new Promise(() => undefined);
    render(<MobilePanicPage />);
    await hold(lockdown());
    await act(async () => {
      jest.advanceTimersByTime(6000);
    });
    await flush(10);

    expect(broadcastEmergency).not.toHaveBeenCalled();
    expect(screen.getByText('FAILED')).toBeInTheDocument();
    expect(screen.getAllByText(/could not be checked in time\. NOTIFY SECURITY MANUALLY now — your alert was NOT broadcast/).length).toBeGreaterThan(0);
  });

  it('an account restored WITHOUT authority is shown that — the held alert is not sent', async () => {
    const gate = deferred<any>();
    onRefresh = () => gate.promise;
    render(<MobilePanicPage />);
    await hold(lockdown());
    await act(async () => {
      gate.resolve(refreshed('viewer.jwt', { ...TEACHER, canTriggerPanic: false }));
    });
    await flush(10);
    expect(broadcastEmergency).not.toHaveBeenCalled();
    expect(screen.getByText(/No Trigger Authority/i)).toBeInTheDocument();
  });
});

describe('4 — no remembered session at all: sign-in, made clear it is for the panic button', () => {
  it('shows the panic sign-in screen only after the restore said "none", and routes only on a tap', async () => {
    onRefresh = () => res(401, { refreshed: false, reason: 'no-cookie' });
    render(<MobilePanicPage />);
    await flush();

    expect(screen.getByTestId('panic-sign-in')).toBeInTheDocument();
    expect(screen.getByText('Sign in to use the emergency button')).toBeInTheDocument();
    expect(screen.getByText(/NOTIFY SECURITY MANUALLY\. Then sign in once/)).toBeInTheDocument();
    // Never an automatic redirect.
    expect(push).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('panic-sign-in-button'));
    expect(push).toHaveBeenCalledWith('/login?redirect=/panic&reason=panic');
  });

  it('the tap asks /login for its form, until this page opens again', async () => {
    const { unmount } = render(<MobilePanicPage />);
    await flush();
    expect(isSignInFormAsked()).toBe(false);
    fireEvent.click(screen.getByTestId('panic-sign-in-button'));
    unmount();
    expect(isSignInFormAsked()).toBe(true);
    render(<MobilePanicPage />);
    expect(isSignInFormAsked()).toBe(false);
  });
});

describe('2026-11-14 — panic phones on the page', () => {
  const DEVICE_STATUS = { device: { id: 'pd-1', label: 'iPhone · Safari' }, user: TEACHER };

  it('a ready phone is used FIRST on a cold start; the alert goes through /api/panic/trigger, never the session action', async () => {
    document.cookie = 'venueos_pm=1; Path=/';
    const panicCalls: Array<{ action: string; body: any }> = [];
    onPanic = (action, init) => {
      panicCalls.push({ action, body: init?.body ? JSON.parse(init.body) : null });
      if (action === 'status') return res(200, DEVICE_STATUS);
      if (action === 'trigger') return res(200, { success: true, overrideId: 'ovr_pd' });
      if (action === 'active') return res(200, { alerts: panicCalls.some((c) => c.action === 'trigger') ? [LIVE_TENANT_ALERT] : [] });
      if (action === 'targets') return res(200, TARGETS);
      return res(404, {});
    };
    const refresh = jest.fn(() => res(200, {}));
    onRefresh = refresh;
    render(<MobilePanicPage />);
    await flush();
    expect(screen.getByTestId('panic-phone-ready')).toHaveTextContent('iPhone · Safari');
    expect(refresh).not.toHaveBeenCalled();

    await hold(lockdown());
    await flush(10);
    expect(broadcastEmergency).not.toHaveBeenCalled();
    expect(panicCalls.find((c) => c.action === 'trigger')?.body).toEqual({ type: 'lockdown' });
    expect(screen.getByText(/Broadcasted/i)).toBeInTheDocument();
  });

  it('a signed-in person with authority is offered "Keep this phone ready"; one tap enrols with the page’s own session', async () => {
    act(() => {
      useUIStore.setState({ token: 'fresh.jwt', user: TEACHER as never });
    });
    let enrollAuth: string | null = null;
    onPanic = (action, init) => {
      if (action === 'enroll') {
        enrollAuth = init?.headers?.Authorization ?? null;
        document.cookie = 'venueos_pm=1; Path=/';
        return res(200, { enrolled: true, device: { id: 'pd-2', label: 'iPhone · Safari' } });
      }
      return res(401, { ok: false, reason: 'no-cookie' });
    };
    render(<MobilePanicPage />);
    await flush();
    expect(screen.getByTestId('panic-keep-ready')).toHaveTextContent(/Keep this phone ready for emergencies/);
    await act(async () => {
      fireEvent.click(screen.getByTestId('panic-keep-ready-button'));
    });
    await flush();
    expect(enrollAuth).toBe('Bearer fresh.jwt');
    expect(screen.queryByTestId('panic-keep-ready')).toBeNull();
  });

  it('an old sign-in is sent through a FRESH sign-in before a phone can be kept ready', async () => {
    act(() => {
      useUIStore.setState({ token: 'old.jwt', user: TEACHER as never });
    });
    onPanic = (action) => (action === 'enroll' ? res(403, { enrolled: false, reason: 'stale-login' }) : res(401, { reason: 'no-cookie' }));
    render(<MobilePanicPage />);
    await flush();
    await act(async () => {
      fireEvent.click(screen.getByTestId('panic-keep-ready-button'));
    });
    await flush();
    fireEvent.click(screen.getByText('Sign in'));
    expect(push).toHaveBeenCalledWith('/login?redirect=/panic&reason=panic-enroll');
  });
});

// EMG-01 (2026-11-21) — the tenant-wide alert carries an id. Ending it from
// /panic sends that id; if another operator replaced the alert in the
// meantime the server refuses (409 ALERT_CHANGED) and clears NOTHING, and the
// page must say so, re-read the list, and leave the newer alert to its own hold.
describe('6 — ending an alert that was replaced meanwhile', () => {
  const tenantAlert = (alertId: string, type: string) => ({ ...LIVE_TENANT_ALERT, alertId, type });
  it('sends the listed id, says a newer alert is active, and shows it for review', async () => {
    const defaultActive = fetchActiveAlerts.getMockImplementation();
    let serverHolds: 'hold' | 'lockdown' = 'hold';
    (fetchActiveAlerts as jest.Mock).mockImplementation(async () => [
      serverHolds === 'hold' ? tenantAlert('ovr_hold', 'HOLD') : tenantAlert('ovr_lockdown', 'LOCKDOWN'),
    ]);
    allClearEmergency.mockImplementation(async () => {
      serverHolds = 'lockdown';
      return { success: false, error: 'All clear failed: 409', code: 'ALERT_CHANGED', currentAlertType: 'LOCKDOWN' };
    });
    try {
      act(() => {
        useUIStore.setState({ token: 'tab.jwt', user: TEACHER as never });
      });
      render(<MobilePanicPage />);
      await flush();
      expect(screen.getByTestId('panic-active-alerts')).toHaveTextContent(/Hold/);

      fireEvent.click(screen.getByTestId('panic-active-alerts'));
      const end = screen.getByTestId('panic-hold-to-end');
      fireEvent.keyDown(end, { key: ' ' });
      await act(async () => {
        jest.advanceTimersByTime(3000);
      });
      await flush(10);

      expect(allClearEmergency).toHaveBeenCalledTimes(1);
      expect(allClearEmergency.mock.calls[0][0]).toMatchObject({ overrideId: 'ovr_hold', scopeType: 'tenant', scopeId: 't1', token: 'tab.jwt' });
      const sheet = screen.getByTestId('panic-alerts-sheet');
      expect(sheet).toHaveTextContent('All-clear was NOT sent — the alert is still on screens.');
      expect(sheet).toHaveTextContent('A newer alert is now active (Lockdown), so nothing was cleared.');
      // The list was re-read: the Lockdown is what the sheet now offers to end.
      expect(screen.getByTestId('panic-active-alerts')).toHaveTextContent(/Lockdown/);
      expect(sheet).toHaveTextContent(/Lockdown/);
    } finally {
      if (defaultActive) fetchActiveAlerts.mockImplementation(defaultActive);
      allClearEmergency.mockReset();
    }
  });

  // Review round 1 — a 409 without the type (an API older than the filter
  // fix, a proxy that stripped the body) still names the newer alert, from
  // the list the page just re-read.
  it('names the newer alert from the re-read list when the 409 carries no type', async () => {
    const defaultActive = fetchActiveAlerts.getMockImplementation();
    let serverHolds: 'hold' | 'lockdown' = 'hold';
    (fetchActiveAlerts as jest.Mock).mockImplementation(async () => [
      serverHolds === 'hold' ? tenantAlert('ovr_hold', 'HOLD') : tenantAlert('ovr_lockdown', 'LOCKDOWN'),
    ]);
    allClearEmergency.mockImplementation(async () => {
      serverHolds = 'lockdown';
      return { success: false, error: 'All clear failed: 409', code: 'ALERT_CHANGED' };
    });
    try {
      act(() => {
        useUIStore.setState({ token: 'tab.jwt', user: TEACHER as never });
      });
      render(<MobilePanicPage />);
      await flush();
      fireEvent.click(screen.getByTestId('panic-active-alerts'));
      const end = screen.getByTestId('panic-hold-to-end');
      fireEvent.keyDown(end, { key: ' ' });
      await act(async () => {
        jest.advanceTimersByTime(3000);
      });
      await flush(10);
      expect(screen.getByTestId('panic-alerts-sheet')).toHaveTextContent('A newer alert is now active (Lockdown), so nothing was cleared.');
    } finally {
      if (defaultActive) fetchActiveAlerts.mockImplementation(defaultActive);
      allClearEmergency.mockReset();
    }
  });

  // Review round 2 — the re-read after the 409 FAILS. The sheet must not keep
  // offering the replaced alert (every hold would get another 409): it shows
  // the alert the 409 named, and the next hold ends that one by its id.
  it('a 409 whose list re-read fails does not loop: the next hold ends the alert the 409 named', async () => {
    const defaultActive = fetchActiveAlerts.getMockImplementation();
    let listDown = false;
    (fetchActiveAlerts as jest.Mock).mockImplementation(async () => {
      if (listDown) throw new Error('/emergency/active failed: 503');
      return [tenantAlert('ovr_hold', 'HOLD')];
    });
    allClearEmergency
      .mockImplementationOnce(async () => {
        listDown = true;
        return {
          success: false,
          error: 'All clear failed: 409',
          code: 'ALERT_CHANGED',
          currentAlertType: 'LOCKDOWN',
          currentAlert: { alertId: 'ovr_lockdown', scopeId: 't1', type: 'LOCKDOWN', isDrill: false },
        };
      })
      .mockImplementation(async () => ({ success: true }));
    try {
      act(() => {
        useUIStore.setState({ token: 'tab.jwt', user: TEACHER as never });
      });
      render(<MobilePanicPage />);
      await flush();
      fireEvent.click(screen.getByTestId('panic-active-alerts'));
      const holdToEnd = async () => {
        fireEvent.keyDown(screen.getByTestId('panic-hold-to-end'), { key: ' ' });
        await act(async () => {
          jest.advanceTimersByTime(3000);
        });
        await flush(10);
      };
      await holdToEnd();
      expect(allClearEmergency.mock.calls[0][0]).toMatchObject({ overrideId: 'ovr_hold', scopeType: 'tenant', scopeId: 't1' });
      const sheet = screen.getByTestId('panic-alerts-sheet');
      expect(sheet).toHaveTextContent('A newer alert is now active (Lockdown), so nothing was cleared.');
      // The re-read failed, but the sheet now offers the Lockdown, not the Hold.
      expect(sheet).toHaveTextContent(/Lockdown/);
      expect(screen.getByTestId('panic-active-alerts')).toHaveTextContent(/Lockdown/);

      await holdToEnd();
      expect(allClearEmergency).toHaveBeenCalledTimes(2);
      expect(allClearEmergency.mock.calls[1][0]).toMatchObject({ overrideId: 'ovr_lockdown', scopeType: 'tenant', scopeId: 't1' });
      expect(allClearEmergency.mock.calls[1][0]).not.toHaveProperty('isDrill');
    } finally {
      if (defaultActive) fetchActiveAlerts.mockImplementation(defaultActive);
      allClearEmergency.mockReset();
    }
  });

  // Review round 3 — the id an entry names, and the aim after a 409, are
  // computed from the SAME tenant the request is sent under. After a 401 the
  // resend may run under a restored session of another tenant; the fallback
  // id this page remembers belongs to the tenant it was sent from, so the
  // resend must not carry it, and the bookkeeping follows what was sent.
  // (This pins the rule; before round 3 the request already followed it and
  // only the 409 bookkeeping read the first session's tenant.)
  it('a resend after a 401 names what the restored session’s tenant names, never the first session’s fallback id', async () => {
    act(() => {
      useUIStore.setState({ token: 'tab.jwt', user: TEACHER as never });
    });
    broadcastEmergency.mockResolvedValue({ success: true, overrideId: 'ovr_mine' });
    onRefresh = () => refreshed('other.jwt', { ...TEACHER, id: 'u-other', email: 'other@lincoln.test', tenantId: 't2' });
    allClearEmergency
      .mockResolvedValueOnce({ success: false, error: 'All clear failed: 401' })
      .mockResolvedValue({ success: true });
    render(<MobilePanicPage />);
    await flush();
    // This page sends the All-screens alert (it remembers its id), and the
    // server lists it without one (an alert from before alert identity).
    await hold(lockdown());
    await flush(10);
    fireEvent.click(screen.getByTestId('panic-back-to-panel'));
    await flush(10);
    fireEvent.click(screen.getByTestId('panic-active-alerts'));
    fireEvent.keyDown(screen.getByTestId('panic-hold-to-end'), { key: ' ' });
    await act(async () => {
      jest.advanceTimersByTime(3000);
    });
    await flush(10);

    expect(allClearEmergency).toHaveBeenCalledTimes(2);
    expect(allClearEmergency.mock.calls[0][0]).toMatchObject({ token: 'tab.jwt', scopeId: 't1', overrideId: 'ovr_mine' });
    expect(allClearEmergency.mock.calls[1][0]).toMatchObject({ token: 'other.jwt', scopeId: 't1' });
    expect(allClearEmergency.mock.calls[1][0].overrideId).toBeUndefined();
  });
});


// 2026-11-23 — on a short screen the six trigger buttons own the space. The
// 2026-11-16 train put the panic-phone row ABOVE the `flex-1 min-h-0` grid,
// so its height came off the buttons (65 px at 390 × 664, under the 88 px
// floor emergency-targeting.spec.ts holds them to). Under 800 px tall the row
// now follows the grid; 800 px and taller is unchanged. jsdom has no layout,
// so this pins the DOM order; the geometry is the e2e spec's.
// 2026-12-25 — an alert an organisation ABOVE raised: listed, never offered to
// end, and "All Clear" is never said for it.
describe('6b — an alert raised by an organisation above', () => {
  const DISTRICT_ALERT: ActiveAlert = {
    ...LIVE_TENANT_ALERT, alertId: 'ovr_district', type: 'WEATHER', raisedAbove: { tenantId: 'd1', tenantName: 'Lincoln District' },
  };
  const OWN: ActiveAlert = { ...LIVE_TENANT_ALERT, alertId: 'ovr_own', type: 'HOLD' };
  const NOT_YOURS = 'Raised by Lincoln District. Only they can end it.';
  let defaultActive: ReturnType<typeof fetchActiveAlerts.getMockImplementation>;
  let listed: ActiveAlert[];
  beforeEach(() => {
    defaultActive = fetchActiveAlerts.getMockImplementation();
    (fetchActiveAlerts as jest.Mock).mockImplementation(async () => listed);
  });
  afterEach(() => {
    if (defaultActive) fetchActiveAlerts.mockImplementation(defaultActive);
  });
  async function open() {
    act(() => {
      useUIStore.setState({ token: 'tab.jwt', user: TEACHER as never });
    });
    render(<MobilePanicPage />);
    await flush();
  }
  async function holdToEnd() {
    fireEvent.keyDown(screen.getByTestId('panic-hold-to-end'), { key: ' ' });
    await act(async () => {
      jest.advanceTimersByTime(3000);
    });
    await flush(10);
  }

  it('shows who raised it and no control to end it', async () => {
    listed = [DISTRICT_ALERT];
    await open();
    expect(screen.getByTestId('panic-active-alerts')).toHaveTextContent('Shelter');
    expect(screen.getByTestId('panic-active-alerts')).not.toHaveTextContent('End alert');
    fireEvent.click(screen.getByTestId('panic-active-alerts'));
    expect(screen.getByTestId('panic-alerts-sheet')).toHaveTextContent(NOT_YOURS);
    expect(screen.queryByTestId('panic-hold-to-end')).toBeNull();
  });

  it('with the school’s own alert also on: only that one is offered, and the district’s stays listed after it ends', async () => {
    listed = [OWN, DISTRICT_ALERT];
    await open();
    fireEvent.click(screen.getByTestId('panic-active-alerts'));
    allClearEmergency.mockImplementation(async () => {
      listed = [DISTRICT_ALERT];
      return { success: true };
    });
    await holdToEnd();
    expect(allClearEmergency).toHaveBeenCalledTimes(1);
    expect(allClearEmergency.mock.calls[0][0]).toMatchObject({ overrideId: 'ovr_own' });
    expect(screen.getByTestId('panic-active-alerts')).toHaveTextContent('Shelter');
    expect(screen.queryByText(/^All Clear$/i)).toBeNull();
  });

  it.each([
    ['the list says so when it is read again', true],
    ['the list cannot be read again', false],
  ])('a refused attempt says who must end it and takes the control away: %s', async (_n, readable) => {
    // An older list: it did not say yet who raised the alert.
    listed = [{ ...DISTRICT_ALERT, raisedAbove: undefined }];
    await open();
    fireEvent.click(screen.getByTestId('panic-active-alerts'));
    allClearEmergency.mockImplementation(async () => {
      listed = [DISTRICT_ALERT];
      if (!readable) (fetchActiveAlerts as jest.Mock).mockRejectedValue(new Error('offline'));
      return { success: false, error: 'All clear failed: 403', code: 'ALERT_RAISED_ABOVE', raisedByName: 'Lincoln District', raisedById: 'd1' };
    });
    await holdToEnd();
    const sheet = screen.getByTestId('panic-alerts-sheet');
    expect(within(sheet).getByRole('alert')).toHaveTextContent(
      `All-clear was NOT sent — the alert is still on screens. ${NOT_YOURS}`,
    );
    expect(screen.queryByTestId('panic-hold-to-end')).toBeNull();
    expect(screen.queryByText(/^All Clear$/i)).toBeNull();
    expect(screen.getByTestId('panic-active-alerts')).toHaveTextContent('Shelter');
  });

  describe('the way to the organisation that raised it', () => {
    const SCHOOL_ORG = { id: 't1', name: 'Lincoln High', slug: 'lincoln', parentId: 'd1' };
    const DISTRICT_ORG = { id: 'd1', name: 'Lincoln District', slug: 'district', parentId: null };
    const LOBBY = { id: 's1', name: 'Lobby', location: null, tenantId: 't1', tenantName: 'Lincoln High', online: true };
    const buttons = () => screen.queryAllByTestId('emergency-switch-to-raiser');
    beforeEach(() => {
      mockOrgs = [SCHOOL_ORG, DISTRICT_ORG];
      apiFetch.mockReset();
      listed = [DISTRICT_ALERT];
    });
    afterEach(() => {
      mockOrgs = [];
      fetchEmergencyTargets.mockImplementation(async () => TARGETS);
    });
    const openSheet = async () => {
      await open();
      fireEvent.click(screen.getByTestId('panic-active-alerts'));
    };

    it('switches here, stays on /panic, and the alert is then theirs to end', async () => {
      fetchEmergencyTargets.mockResolvedValue({ ...TARGETS, screens: [LOBBY] } as never);
      await open();
      // A screen chosen in the school does not follow to the district.
      fireEvent.click(screen.getByTestId('emergency-choose-screens'));
      fireEvent.click(screen.getByTestId('target-option-screen-s1'));
      await flush();
      expect(screen.getByTestId('emergency-target-label')).toHaveTextContent('Lobby');
      fireEvent.click(screen.getByTestId('panic-active-alerts'));
      expect(buttons()).toHaveLength(1);
      expect(buttons()[0]).toHaveAccessibleName('Switch to Lincoln District');

      const answer = deferred<any>();
      apiFetch.mockReturnValue(answer.promise);
      fireEvent.click(buttons()[0]);
      await flush();
      expect(buttons()[0]).toBeDisabled();
      expect(buttons()[0]).toHaveTextContent('Opening Lincoln District');
      expect(apiFetch).toHaveBeenCalledWith('/tenants/switch', expect.objectContaining({ body: JSON.stringify({ tenantId: 'd1' }) }));

      const OWN_NOW: ActiveAlert = { ...DISTRICT_ALERT, scopeId: 'd1', tenantId: 'd1', tenantName: 'Lincoln District', raisedAbove: undefined };
      listed = [OWN_NOW];
      fetchEmergencyTargets.mockResolvedValue({ ...TARGETS, tenantId: 'd1', tenantName: 'Lincoln District', allScreensCount: 90 } as never);
      await act(async () => {
        answer.resolve({ access_token: 'district.jwt', user: { ...TEACHER, tenantId: 'd1', tenantSlug: 'district' } });
      });
      await flush(10);

      // The same page, never a dashboard and never sign-in.
      expect(push).not.toHaveBeenCalled();
      expect(replace.mock.calls.map((c) => c[0])).toEqual(['/panic']);
      expect(fetchActiveAlerts).toHaveBeenLastCalledWith('district.jwt', expect.anything());
      expect(buttons()).toHaveLength(0);
      const sheet = screen.getByTestId('panic-alerts-sheet');
      expect(sheet).not.toHaveTextContent(NOT_YOURS);
      expect(sheet).toHaveFocus();
      expect(allClearEmergency).not.toHaveBeenCalled();
      expect(screen.getByTestId('emergency-target-label')).toHaveTextContent('All screens (90)');

      // Ending it still takes its own hold.
      allClearEmergency.mockImplementation(async () => { listed = []; return { success: true }; });
      await holdToEnd();
      expect(allClearEmergency.mock.calls[0][0]).toMatchObject({ overrideId: 'ovr_district', schoolId: 'd1', token: 'district.jwt' });
    });

    it('someone who does not work there sees the sentence only', async () => {
      mockOrgs = [SCHOOL_ORG];
      await openSheet();
      expect(screen.getByTestId('panic-alerts-sheet')).toHaveTextContent(NOT_YOURS);
      expect(buttons()).toHaveLength(0);
    });

    it('two alerts of the same organisation: one button; another organisation has its own', async () => {
      mockOrgs = [SCHOOL_ORG, DISTRICT_ORG, { id: 'st1', name: 'State Office', slug: 'state', parentId: null }];
      listed = [
        OWN,
        DISTRICT_ALERT,
        { ...DISTRICT_ALERT, alertId: 'ovr_district_2' },
        { ...DISTRICT_ALERT, alertId: 'ovr_state', raisedAbove: { tenantId: 'st1', tenantName: 'State Office' } },
      ];
      await openSheet();
      expect(screen.getAllByTestId('panic-alert-raised-above')).toHaveLength(3);
      expect(buttons().map((b) => b.textContent)).toEqual(['Switch to Lincoln District', 'Switch to State Office']);
      expect(screen.getByTestId('panic-hold-to-end')).toBeInTheDocument();
    });

    it('a refusal whose organisation the list does not offer: the button stands beside the error', async () => {
      listed = [{ ...DISTRICT_ALERT, raisedAbove: undefined }];
      await openSheet();
      allClearEmergency.mockImplementation(async () => ({
        // The list read again still does not say who raised it.
        success: false, error: 'All clear failed: 403', code: 'ALERT_RAISED_ABOVE', raisedByName: 'Lincoln District', raisedById: 'd1',
      }));
      await holdToEnd();
      const said = within(screen.getByTestId('panic-alerts-sheet')).getByRole('alert');
      expect(buttons()).toHaveLength(1);
      expect(said.compareDocumentPosition(buttons()[0])).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    });

    it('after a refused attempt the button is in the list, not beside the error as well', async () => {
      listed = [{ ...DISTRICT_ALERT, raisedAbove: undefined }];
      await openSheet();
      expect(buttons()).toHaveLength(0);
      allClearEmergency.mockImplementation(async () => {
        listed = [DISTRICT_ALERT];
        return { success: false, error: 'All clear failed: 403', code: 'ALERT_RAISED_ABOVE', raisedByName: 'Lincoln District', raisedById: 'd1' };
      });
      await holdToEnd();
      expect(within(screen.getByTestId('panic-alerts-sheet')).getByRole('alert')).toHaveTextContent('NOT sent');
      expect(buttons()).toHaveLength(1);
      expect(screen.getByTestId('panic-alert-raised-above')).toContainElement(buttons()[0]);
    });

    it('a refused switch says so and changes nothing: same session, same page', async () => {
      apiFetch.mockRejectedValue(new Error('Forbidden'));
      await openSheet();
      fireEvent.click(buttons()[0]);
      await flush(10);
      expect(screen.getByTestId('emergency-switch-to-raiser-failed')).toHaveTextContent('Lincoln High');
      expect(buttons()[0]).toBeEnabled();
      expect(useUIStore.getState().token).toBe('tab.jwt');
      expect(replace).not.toHaveBeenCalled();
    });

    it('the sheet closed before the answer came: the session stays where it was', async () => {
      const answer = deferred<any>();
      apiFetch.mockReturnValue(answer.promise);
      await openSheet();
      fireEvent.click(buttons()[0]);
      fireEvent.keyDown(document, { key: 'Escape' });
      expect(screen.queryByTestId('panic-alerts-sheet')).toBeNull();
      await act(async () => {
        answer.resolve({ access_token: 'district.jwt', user: { ...TEACHER, tenantId: 'd1' } });
      });
      await flush();
      expect(useUIStore.getState().token).toBe('tab.jwt');
      expect(replace).not.toHaveBeenCalled();
    });
  });

  it('the alert sent from this phone ended while the district’s is on: back to the panel, never "All Clear"', async () => {
    listed = [];
    broadcastEmergency.mockResolvedValue({ success: true, overrideId: 'ovr_own' });
    await open();
    listed = [OWN, DISTRICT_ALERT];
    await hold(lockdown());
    await flush();
    expect(screen.getByText(/Broadcasted/i)).toBeInTheDocument();
    listed = [DISTRICT_ALERT];
    for (let i = 0; i < 4; i++) {
      // eslint-disable-next-line no-await-in-loop
      await act(async () => {
        jest.advanceTimersByTime(5000);
      });
      // eslint-disable-next-line no-await-in-loop
      await flush();
      // It shows for 2.5 s only: look after every poll, not at the end.
      expect(document.body).not.toHaveTextContent(/all clear/i);
    }
    expect(screen.queryByText(/^All Clear$/i)).toBeNull();
    expect(screen.queryByText(/Broadcasted/i)).toBeNull();
    expect(lockdown()).toBeInTheDocument();
    expect(screen.getByTestId('panic-active-alerts')).toHaveTextContent('Shelter');
  });

  it('the same for a one-screen alert sent from this phone: that screen goes back to the district’s, not to "All Clear"', async () => {
    const LOBBY = { id: 's1', name: 'Lobby', location: null, tenantId: 't1', tenantName: 'Lincoln High', online: true };
    fetchEmergencyTargets.mockResolvedValue({ ...TARGETS, screens: [LOBBY] } as never);
    const OWN_LOBBY: ActiveAlert = { ...OWN, alertId: 'ovr_lobby', type: 'LOCKDOWN', scopeType: 'device', scopeId: 's1', targetName: 'Lobby', screenCount: 1 };
    listed = [DISTRICT_ALERT];
    broadcastEmergency.mockResolvedValue({ success: true, overrideId: 'ovr_lobby' });
    try {
      await open();
      fireEvent.click(screen.getByTestId('emergency-choose-screens'));
      fireEvent.click(screen.getByTestId('target-option-screen-s1'));
      await flush();
      listed = [OWN_LOBBY, DISTRICT_ALERT];
      await hold(lockdown());
      await flush();
      expect(broadcastEmergency.mock.calls[0][0]).toMatchObject({ target: { scopeType: 'device', scopeId: 's1' } });
      expect(screen.getByText(/Broadcasted/i)).toBeInTheDocument();
      listed = [DISTRICT_ALERT];
      for (let i = 0; i < 4; i++) {
        // eslint-disable-next-line no-await-in-loop
        await act(async () => {
          jest.advanceTimersByTime(5000);
        });
        // eslint-disable-next-line no-await-in-loop
        await flush();
        // It shows for 2.5 s only: look after every poll, not at the end.
        expect(document.body).not.toHaveTextContent(/all clear/i);
      }
      expect(screen.queryByText(/^All Clear$/i)).toBeNull();
      expect(screen.queryByText(/Broadcasted/i)).toBeNull();
      expect(screen.getByTestId('panic-active-alerts')).toHaveTextContent('Shelter');
    } finally {
      fetchEmergencyTargets.mockImplementation(async () => TARGETS);
    }
  });
});

// 2026-12-25 — the confirm step names the organisation the action reaches.
describe('6c — the confirm step names the organisation', () => {
  const signIn = async () => {
    act(() => {
      useUIStore.setState({ token: 'tab.jwt', user: TEACHER as never });
    });
    render(<MobilePanicPage />);
    await flush();
  };

  describe('before a button is pressed', () => {
    const LOBBY = { id: 's1', name: 'Lobby', location: null, tenantId: 't1', tenantName: 'Lincoln High', online: true, displayScreenCount: 1 };
    const AT_CEDAR = { ...LOBBY, id: 's2', name: 'Office', tenantId: 'c1', tenantName: 'Cedar Elementary' };
    const GYM = { id: 'g1', name: 'Gym', tenantId: 't1', tenantName: 'Lincoln High', screenCount: 6 };
    const line = () => screen.queryByTestId('panic-reach');
    afterEach(() => {
      fetchEmergencyTargets.mockImplementation(async () => TARGETS);
    });

    it('the page names the organisation and the screens, and follows the choice of screens', async () => {
      fetchEmergencyTargets.mockResolvedValue({ ...TARGETS, groups: [GYM], screens: [LOBBY, AT_CEDAR] } as never);
      await signIn();
      expect(line()).toHaveTextContent('Goes to Lincoln High: all 24 screens');
      expect(screen.getByTestId('emergency-target-bar')).toContainElement(line());
      const choose = async (option: string) => {
        fireEvent.click(screen.getByTestId('emergency-choose-screens'));
        fireEvent.click(screen.getByTestId(option));
        await flush();
      };
      await choose('target-option-group-g1');
      expect(line()).toHaveTextContent('Goes to Lincoln High: Gym group · 6 screens');
      await choose('target-option-screen-s2');
      expect(line()).toHaveTextContent('Goes to Lincoln High: Office · 1 screen, at Cedar Elementary');
      // The line that shows while a button is held says the same thing.
      fireEvent.keyDown(lockdown(), { key: ' ' });
      expect(screen.getByTestId('panic-hold-reach').textContent).toBe(line()!.textContent);
      fireEvent.keyUp(lockdown(), { key: ' ' });
      fireEvent.click(screen.getByTestId('emergency-target-reset'));
      expect(line()).toHaveTextContent('Goes to Lincoln High: all 24 screens');
    });

    it('screens that cannot be read: no line, and the alert still sends', async () => {
      fetchEmergencyTargets.mockRejectedValue(new Error('offline'));
      broadcastEmergency.mockResolvedValue({ success: true, overrideId: 'ovr_1' });
      await signIn();
      expect(line()).toBeNull();
      expect(document.body).not.toHaveTextContent('Goes to');
      await hold(lockdown());
      await flush();
      expect(broadcastEmergency).toHaveBeenCalledTimes(1);
    });

    it('after a switch of organisation: no name until the new one’s screens are read, and a late answer for the old one changes nothing', async () => {
      const late = deferred<unknown>();
      const district = deferred<unknown>();
      await signIn();
      expect(line()).toHaveTextContent('Lincoln High');
      const switchTo = async (tenantId: string, token: string) => {
        onMe = () => res(200, { ...TEACHER, tenantId });
        act(() => {
          useUIStore.setState({ token, user: { ...TEACHER, tenantId } as never });
        });
        await flush();
      };
      fetchEmergencyTargets.mockReturnValueOnce(late.promise as never);
      await switchTo('c1', 'cedar.jwt');
      expect(line()).toBeNull();
      fetchEmergencyTargets.mockReturnValueOnce(district.promise as never);
      await switchTo('d1', 'district.jwt');
      expect(line()).toBeNull();
      expect(document.body).not.toHaveTextContent('Goes to');
      await act(async () => {
        district.resolve({ ...TARGETS, tenantId: 'd1', tenantName: 'Lincoln District', allScreensCount: 90 });
      });
      expect(line()).toHaveTextContent('Goes to Lincoln District: all 90 screens');
      await act(async () => {
        late.resolve({ ...TARGETS, tenantId: 'c1', tenantName: 'Cedar Elementary', allScreensCount: 3 });
      });
      expect(line()).toHaveTextContent('Goes to Lincoln District: all 90 screens');
      expect(screen.getByTestId('emergency-target-label')).toHaveTextContent('All screens (90)');
    });
  });

  it('while a button is held, the hint’s place says where the alert goes; released, the hint is back', async () => {
    await signIn();
    const hint = screen.getByTestId('panic-hold-hint');
    const idle = hint.innerHTML;
    fireEvent.keyDown(lockdown(), { key: ' ' });
    expect(screen.getByTestId('panic-hold-reach')).toHaveTextContent('Goes to Lincoln High: all 24 screens');
    fireEvent.keyUp(lockdown(), { key: ' ' });
    expect(hint.innerHTML).toBe(idle);
    expect(broadcastEmergency).not.toHaveBeenCalled();
  });

  it('the confirmation a screen reader opens names it, and reads it out', async () => {
    await signIn();
    fireEvent.click(lockdown());
    expect(screen.getByTestId('panic-confirm-reach')).toHaveTextContent('Goes to Lincoln High: all 24 screens');
    expect(screen.getByRole('alertdialog')).toHaveAccessibleDescription(/Goes to Lincoln High: all 24 screens/);
  });

  it('with no targets answer nothing is claimed, and the hold still sends', async () => {
    fetchEmergencyTargets.mockRejectedValueOnce(new Error('offline'));
    broadcastEmergency.mockResolvedValue({ success: true, overrideId: 'ovr_1' });
    await signIn();
    fireEvent.keyDown(lockdown(), { key: ' ' });
    expect(screen.queryByTestId('panic-hold-reach')).toBeNull();
    await act(async () => {
      jest.advanceTimersByTime(3000);
    });
    await flush();
    expect(broadcastEmergency).toHaveBeenCalledTimes(1);
  });

  it('ending names it too, in the sheet and in its confirmation', async () => {
    const defaultActive = fetchActiveAlerts.getMockImplementation();
    (fetchActiveAlerts as jest.Mock).mockImplementation(async () => [{ ...LIVE_TENANT_ALERT, alertId: 'ovr_1' }]);
    try {
      await signIn();
      fireEvent.click(screen.getByTestId('panic-active-alerts'));
      expect(screen.getByTestId('panic-end-reach')).toHaveTextContent('Ends at Lincoln High: all 24 screens');
      fireEvent.click(screen.getByTestId('panic-hold-to-end'));
      expect(screen.getByTestId('panic-end-confirm-reach')).toHaveTextContent('Ends at Lincoln High: all 24 screens');
    } finally {
      if (defaultActive) fetchActiveAlerts.mockImplementation(defaultActive);
    }
  });
});

// 2026-12-25 — the list of alerts that are on, and what it does once one ends.
describe('6c — what happened to the alert this page sent (2026-12-26)', () => {
  const SENT: ActiveAlert = { ...LIVE_TENANT_ALERT, alertId: 'ovr_sent', type: 'LOCKDOWN' };
  const GYM: ActiveAlert = { ...SENT, alertId: 'ovr_gym', scopeType: 'group', scopeId: 'g1', targetName: 'Gym', type: 'HOLD', screenCount: 6 };
  let defaultActive: ReturnType<typeof fetchActiveAlerts.getMockImplementation>;
  let read: () => Promise<ActiveAlert[]>;
  beforeEach(() => {
    defaultActive = fetchActiveAlerts.getMockImplementation();
    read = async () => [];
    (fetchActiveAlerts as jest.Mock).mockImplementation(() => read());
  });
  afterEach(() => {
    if (defaultActive) fetchActiveAlerts.mockImplementation(defaultActive);
  });
  const poll = async () => {
    await act(async () => {
      jest.advanceTimersByTime(5000);
    });
    await flush();
  };
  async function send() {
    broadcastEmergency.mockResolvedValue({ success: true, overrideId: 'ovr_sent' });
    act(() => {
      useUIStore.setState({ token: 'tab.jwt', user: TEACHER as never });
    });
    render(<MobilePanicPage />);
    await flush();
    read = async () => [SENT];
    await hold(lockdown());
    await flush();
    expect(screen.getByText(/Broadcasted/i)).toBeInTheDocument();
  }

  it.each([
    ['a drill', { ...SENT, alertId: 'ovr_new', type: 'EVACUATE', isDrill: true }, 'Drill on now', true],
    ['a live alert of another type', { ...SENT, alertId: 'ovr_new', type: 'EVACUATE', isDrill: false }, 'Live alert on now', false],
  ])('another alert took its place, %s: shown as what it is, never "All Clear"', async (_n, now, words, drill) => {
    await send();
    read = async () => [now];
    await poll();
    expect(document.body).not.toHaveTextContent(/all clear/i);
    const title = screen.getByRole('heading', { level: 1 });
    expect(title).toHaveTextContent('Evacuate');
    expect(title).toHaveTextContent(words);
    expect(screen.queryByText(/Broadcasted/i)).toBeNull();
    expect(screen.getByTestId('panic-sent-replaced')).toHaveTextContent('The alert you sent was replaced by this one.');
    expect(!!screen.queryByTestId('panic-drill-badge')).toBe(drill);
    // Announced once, and it is this one's end that is waited for.
    read = async () => [];
    await poll();
    expect(screen.getByText(/^All Clear$/i)).toBeInTheDocument();
    expect(document.body).toHaveTextContent(/evacuate/i);
  });

  it('a read that could not finish says nothing: no "All Clear", the page stays', async () => {
    await send();
    read = async () => { throw new Error('/emergency/active: what is on above is unknown'); };
    await poll();
    expect(document.body).not.toHaveTextContent(/all clear/i);
    expect(screen.getByText(/Broadcasted/i)).toBeInTheDocument();
    read = async () => [];
    await poll();
    expect(screen.getByText(/^All Clear$/i)).toBeInTheDocument();
  });

  it('an answer to an older request than the last one applied is dropped', async () => {
    await send();
    const old = deferred<ActiveAlert[]>();
    read = () => old.promise;
    await poll();
    read = async () => [SENT];
    await poll();
    await act(async () => old.resolve([]));
    await flush();
    expect(document.body).not.toHaveTextContent(/all clear/i);
    expect(screen.getByText(/Broadcasted/i)).toBeInTheDocument();
  });

  it('a list with the alert in it takes back an "All Clear" still on the screen', async () => {
    await send();
    read = async () => [];
    await poll();
    expect(screen.getByText(/^All Clear$/i)).toBeInTheDocument();
    read = async () => [SENT];
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await flush();
    // Neither on the page nor in what a screen reader was told last.
    expect(document.body).not.toHaveTextContent(/all clear/i);
    expect(document.body).toHaveTextContent(/Lockdown.*Live alert on now/);
    await act(async () => {
      jest.advanceTimersByTime(2600);
    });
    await flush();
    expect(screen.getByText(/Broadcasted/i)).toBeInTheDocument();
  });

  it('the session is renewed while "All Clear" shows, and the alert is on: "All Clear" goes', async () => {
    await send();
    read = async () => [];
    await poll();
    expect(screen.getByText(/^All Clear$/i)).toBeInTheDocument();
    read = async () => [SENT];
    act(() => {
      useUIStore.setState({ token: 'tab-renewed.jwt', user: TEACHER as never });
    });
    await flush();
    await poll();
    expect(document.body).not.toHaveTextContent(/all clear/i);
    expect(document.body).toHaveTextContent(/Lockdown.*Live alert on now/);
    expect(screen.getByText(/Broadcasted/i)).toBeInTheDocument();
  });

  it('a list asked for before the refusal does not bring the replaced drill back', async () => {
    const DRILL: ActiveAlert = { ...GYM, isDrill: true };
    read = async () => [DRILL];
    act(() => {
      useUIStore.setState({ token: 'tab.jwt', user: TEACHER as never });
    });
    render(<MobilePanicPage />);
    await flush();
    fireEvent.click(screen.getByTestId('panic-active-alerts'));
    const old = deferred<ActiveAlert[]>();
    read = () => old.promise;
    await poll();
    allClearEmergency
      .mockImplementationOnce(async () => {
        read = async () => { throw new Error('/emergency/active failed: 503'); };
        return {
          success: false, error: 'All clear failed: 409', code: 'ALERT_CHANGED', currentAlertType: 'LOCKDOWN',
          currentAlert: { alertId: 'ovr_gym_2', scopeId: 'g1', type: 'LOCKDOWN', isDrill: false },
        };
      })
      .mockResolvedValue({ success: true });
    const holdToEnd = async () => {
      fireEvent.keyDown(screen.getByTestId('panic-hold-to-end'), { key: ' ' });
      await act(async () => {
        jest.advanceTimersByTime(3000);
      });
      await flush(10);
    };
    await holdToEnd();
    await act(async () => old.resolve([DRILL]));
    await flush();
    expect(screen.getByTestId('panic-active-alerts')).toHaveTextContent(/Lockdown/);
    await holdToEnd();
    expect(allClearEmergency.mock.calls[1][0]).toMatchObject({ overrideId: 'ovr_gym_2', scopeType: 'group', scopeId: 'g1' });
    expect(allClearEmergency.mock.calls[1][0]).not.toHaveProperty('isDrill');
  });

  it.each([true, false])('a group alert replaced by another (409): the sheet shows it, and the next hold ends that one (list readable: %s)', async (readable) => {
    const NEW: ActiveAlert = { ...GYM, alertId: 'ovr_gym_2', type: 'LOCKDOWN' };
    read = async () => [GYM];
    act(() => {
      useUIStore.setState({ token: 'tab.jwt', user: TEACHER as never });
    });
    render(<MobilePanicPage />);
    await flush();
    fireEvent.click(screen.getByTestId('panic-active-alerts'));
    allClearEmergency
      .mockImplementationOnce(async () => {
        read = async () => { if (!readable) throw new Error('/emergency/active failed: 503'); return [NEW]; };
        return {
          success: false, error: 'All clear failed: 409', code: 'ALERT_CHANGED', currentAlertType: 'LOCKDOWN',
          currentAlert: { alertId: 'ovr_gym_2', scopeId: 'g1', type: 'LOCKDOWN', isDrill: false },
        };
      })
      .mockResolvedValue({ success: true });
    const holdToEnd = async () => {
      fireEvent.keyDown(screen.getByTestId('panic-hold-to-end'), { key: ' ' });
      await act(async () => {
        jest.advanceTimersByTime(3000);
      });
      await flush(10);
    };
    await holdToEnd();
    expect(screen.getByTestId('panic-alerts-sheet')).toHaveTextContent('A newer alert is now active (Lockdown), so nothing was cleared.');
    await holdToEnd();
    expect(allClearEmergency).toHaveBeenCalledTimes(2);
    expect(allClearEmergency.mock.calls[1][0]).toMatchObject({ overrideId: 'ovr_gym_2', scopeType: 'group', scopeId: 'g1' });
  });

  it('it ended while another alert is on: says that, back to the panel, never "All Clear"', async () => {
    await send();
    read = async () => [GYM];
    await poll();
    expect(document.body).not.toHaveTextContent(/all clear/i);
    expect(lockdown()).toBeInTheDocument();
    expect(screen.getByTestId('panic-own-ended')).toHaveTextContent('The alert you sent has ended. Still on: Hold — Gym group, 6 screens');
    await poll();
    await poll();
    expect(screen.queryByTestId('panic-own-ended')).toBeNull();
  });

  it('the server could not confirm who raised an alert: plain words, and it stays listed', async () => {
    read = async () => [SENT];
    act(() => {
      useUIStore.setState({ token: 'tab.jwt', user: TEACHER as never });
    });
    render(<MobilePanicPage />);
    await flush();
    fireEvent.click(screen.getByTestId('panic-active-alerts'));
    allClearEmergency.mockResolvedValue({ success: false, error: 'All clear failed: 503', code: 'ALERT_RAISER_UNKNOWN' });
    fireEvent.keyDown(screen.getByTestId('panic-hold-to-end'), { key: ' ' });
    await act(async () => {
      jest.advanceTimersByTime(3000);
    });
    await flush(10);
    expect(screen.getByTestId('panic-alerts-sheet')).toHaveTextContent('Could not confirm who raised this alert. Try again.');
  });

  it('an end that throws instead of answering: says it was not sent, and the control works again', async () => {
    read = async () => [SENT];
    act(() => {
      useUIStore.setState({ token: 'tab.jwt', user: TEACHER as never });
    });
    render(<MobilePanicPage />);
    await flush();
    fireEvent.click(screen.getByTestId('panic-active-alerts'));
    allClearEmergency.mockRejectedValue(new Error('Failed to fetch'));
    fireEvent.keyDown(screen.getByTestId('panic-hold-to-end'), { key: ' ' });
    await act(async () => {
      jest.advanceTimersByTime(3000);
    });
    await flush(10);
    expect(screen.getByTestId('panic-alerts-sheet')).toHaveTextContent('All-clear was NOT sent');
    expect(screen.getByTestId('panic-hold-to-end')).toBeEnabled();
  });
});

describe('6d — the active alerts: ended, drawn as what they are, and named', () => {
  const OWN: ActiveAlert = { ...LIVE_TENANT_ALERT, alertId: 'ovr_own' };
  const GYM: ActiveAlert = {
    ...LIVE_TENANT_ALERT, alertId: 'ovr_gym', scopeType: 'group', scopeId: 'g1', targetName: 'Gym', type: 'HOLD', screenCount: 6,
  };
  const FROM_ABOVE: ActiveAlert = { ...OWN, alertId: 'ovr_d', type: 'WEATHER', raisedAbove: { tenantId: 'd1', tenantName: 'Lincoln District' } };
  let defaultActive: ReturnType<typeof fetchActiveAlerts.getMockImplementation>;
  let listed: ActiveAlert[];
  beforeEach(() => {
    defaultActive = fetchActiveAlerts.getMockImplementation();
    (fetchActiveAlerts as jest.Mock).mockImplementation(async () => listed);
  });
  afterEach(() => {
    if (defaultActive) fetchActiveAlerts.mockImplementation(defaultActive);
  });
  const banner = () => screen.getByTestId('panic-active-alerts');
  const sheet = () => screen.queryByTestId('panic-alerts-sheet');
  const wait = async (ms: number) => {
    await act(async () => {
      jest.advanceTimersByTime(ms);
    });
    await flush(10);
  };
  async function open(alerts: ActiveAlert[], user: Record<string, unknown> = TEACHER) {
    listed = alerts;
    onMe = () => res(200, user);
    act(() => {
      useUIStore.setState({ token: 'tab.jwt', user: user as never });
    });
    render(<MobilePanicPage />);
    await flush();
    fireEvent.click(banner());
  }
  const endByKey = async () => {
    fireEvent.keyDown(screen.getByTestId('panic-hold-to-end'), { key: ' ' });
    await wait(3000);
  };
  const ends = (left: ActiveAlert[]) =>
    allClearEmergency.mockImplementation(async () => {
      listed = left;
      return { success: true };
    });

  describe('ending', () => {
    it('the last alert ended: the sheet closes, the page says what ended, and the panel is usable at once', async () => {
      await open([OWN]);
      ends([]);
      await endByKey();
      expect(allClearEmergency).toHaveBeenCalledTimes(1);
      expect(sheet()).toBeNull();
      expect(screen.getByTestId('panic-ended')).toHaveTextContent('All-clear sent: Lockdown — all 24 screens');
      expect(screen.getAllByRole('status').some((el) => el.textContent === 'All-clear sent: Lockdown — all 24 screens')).toBe(true);
      fireEvent.click(screen.getByTestId('emergency-mode-drill'));
      expect(screen.getByTestId('emergency-mode-switch')).toHaveAttribute('data-mode', 'drill');
      expect(screen.queryByTestId('panic-ended')).toBeNull();
    });

    it('the note goes by itself, and a press on a button takes its place', async () => {
      await open([OWN]);
      ends([]);
      await endByKey();
      fireEvent.keyDown(lockdown(), { key: ' ' });
      expect(screen.queryByTestId('panic-ended')).toBeNull();
      expect(screen.getByTestId('panic-hold-reach')).toBeInTheDocument();
      fireEvent.keyUp(lockdown(), { key: ' ' });
      expect(screen.queryByTestId('panic-ended')).toBeNull();
    });

    it.each([
      ['another alert of this organisation', GYM],
      ['an alert raised above', FROM_ABOVE],
    ])('%s is still on: the sheet stays and lists it', async (_n, left) => {
      await open([OWN, left]);
      if (!left.raisedAbove) fireEvent.click(screen.getByTestId('panic-alert-tenant:t1:ovr_own'));
      ends([left]);
      await endByKey();
      expect(allClearEmergency).toHaveBeenCalledTimes(1);
      expect(sheet()).toHaveTextContent(left.raisedAbove ? 'Raised by Lincoln District' : 'Gym group');
      expect(screen.queryByTestId('panic-ended')).toBeNull();
    });

    it.each([
      ['a refusal', async () => ({ success: false, error: 'All clear failed: 403' })],
      ['a network error', async () => ({ success: false, error: 'Network error' })],
    ])('%s keeps it open, also when the list then comes back empty', async (_n, answer) => {
      await open([OWN]);
      allClearEmergency.mockImplementation(answer);
      await endByKey();
      expect(within(sheet()!).getByRole('alert')).toHaveTextContent('NOT sent');
      listed = [];
      await wait(5000);
      expect(sheet()).toBeInTheDocument();
      expect(screen.queryByTestId('panic-ended')).toBeNull();
    });

    it('the list cannot be read after the end: it closes only once a read says the alert is gone', async () => {
      await open([OWN]);
      allClearEmergency.mockImplementation(async () => {
        (fetchActiveAlerts as jest.Mock).mockRejectedValue(new Error('offline'));
        return { success: true };
      });
      await endByKey();
      expect(sheet()).toBeInTheDocument();
      (fetchActiveAlerts as jest.Mock).mockImplementation(async () => []);
      await wait(5000);
      expect(sheet()).toBeNull();
      expect(screen.getByTestId('panic-ended')).toBeInTheDocument();
    });

    it('the finger that held it lifts over a trigger button: nothing is armed; the next real click is', async () => {
      await open([OWN]);
      ends([]);
      fireEvent.pointerDown(screen.getByTestId('panic-hold-to-end'), { pointerId: 1 });
      await wait(3000);
      expect(sheet()).toBeNull();
      await wait(2000);
      fireEvent.pointerUp(lockdown(), { pointerId: 1 });
      fireEvent.click(lockdown());
      expect(screen.queryByTestId('panic-confirm')).toBeNull();
      fireEvent.click(lockdown());
      expect(screen.getByTestId('panic-confirm')).toBeInTheDocument();
    });

    it('…and a press right after it is never dropped', async () => {
      await open([OWN]);
      ends([]);
      fireEvent.pointerDown(screen.getByTestId('panic-hold-to-end'), { pointerId: 1 });
      await wait(3000);
      const drill = screen.getByTestId('emergency-mode-drill');
      fireEvent.pointerDown(drill, { pointerId: 2 });
      fireEvent.click(drill);
      expect(screen.getByTestId('emergency-mode-switch')).toHaveAttribute('data-mode', 'drill');
    });
  });

  it('a drill has the drill colour, a live alert the live one, and both together are live', async () => {
    await open([{ ...OWN, isDrill: true }]);
    expect(banner()).toHaveAttribute('data-drill', 'true');
    expect(banner().style.background).toBe('rgba(99, 102, 241, 0.18)');
    const item = () => screen.getByTestId('panic-alert-tenant:t1:ovr_own');
    expect(item().style.background).toBe('rgba(99, 102, 241, 0.22)');
    listed = [{ ...OWN, isDrill: true }, GYM];
    await wait(5000);
    expect(banner()).toHaveAttribute('data-drill', 'false');
    expect(banner().style.background).toBe('rgba(239, 68, 68, 0.14)');
    expect(item()).toHaveAttribute('data-drill', 'true');
    expect(screen.getByTestId('panic-alert-ovr_gym')).toHaveAttribute('data-drill', 'false');
    listed = [OWN];
    await wait(5000);
    expect(banner()).toHaveAttribute('data-drill', 'false');
    expect(item().style.background).toBe('rgba(239, 68, 68, 0.18)');
  });

  describe('named, seen from the district', () => {
    const DANA = { ...TEACHER, role: 'DISTRICT_ADMIN', tenantId: 'd1' };
    it('a school’s only alert carries the school’s name, in the banner and in the list', async () => {
      await open([{ ...OWN, isDrill: true, screenCount: 1 }], DANA);
      expect(banner()).toHaveTextContent('Drill: Lockdown — Lincoln High, 1 screen');
      expect(screen.getByTestId('panic-alert-tenant:t1:ovr_own')).toHaveTextContent('Drill: Lockdown — Lincoln High, 1 screen');
    });

    it('so does a school’s group alert beside the district’s own', async () => {
      await open([{ ...OWN, alertId: 'ovr_d', scopeId: 'd1', tenantId: 'd1', tenantName: 'Lincoln District', targetName: 'Lincoln District' }, GYM], DANA);
      expect(screen.getByTestId('panic-alert-ovr_gym')).toHaveTextContent('Hold — Gym group (Lincoln High), 6 screens');
      expect(screen.getByTestId('panic-alert-tenant:d1:ovr_d')).toHaveTextContent('Lockdown — all 24 screens');
    });

    it('at the school itself the words are as before', async () => {
      await open([OWN, GYM]);
      expect(screen.getByTestId('panic-alert-tenant:t1:ovr_own')).toHaveTextContent('Lockdown — all 24 screens');
      expect(screen.getByTestId('panic-alert-ovr_gym')).toHaveTextContent('Hold — Gym group, 6 screens');
    });
  });
});

describe('7 — short screens: the panic-phone row follows the buttons', () => {
  const SHORT = '(max-height: 799px)';
  const DEVICE_STATUS = { device: { id: 'pd-1', label: 'iPhone · Safari' }, user: TEACHER };
  let shortMatches: boolean;
  let listeners: Array<() => void>;
  // jsdom has no matchMedia (the hook then reads false, today's layout).
  const realMatchMedia: unknown = window.matchMedia;
  const setMatchMedia = (value: unknown) =>
    Object.defineProperty(window, 'matchMedia', { configurable: true, writable: true, value });

  beforeEach(() => {
    shortMatches = false;
    listeners = [];
    setMatchMedia(
      jest.fn(
        (query: string) =>
          ({
            get matches() {
              return query === SHORT && shortMatches;
            },
            media: query,
            onchange: null,
            addEventListener: (_: string, fn: () => void) => listeners.push(fn),
            removeEventListener: (_: string, fn: () => void) => {
              listeners = listeners.filter((l) => l !== fn);
            },
            addListener: (fn: () => void) => listeners.push(fn),
            removeListener: (fn: () => void) => {
              listeners = listeners.filter((l) => l !== fn);
            },
            dispatchEvent: () => true,
          }) as unknown as MediaQueryList,
      ),
    );
  });

  afterEach(() => {
    setMatchMedia(realMatchMedia);
  });

  const triggerButtons = () => screen.getAllByRole('button', { name: /^Trigger .* emergency/ });
  const follows = (a: Node, b: Node) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;

  /** A signed-in admin without a ready phone: the keep-ready card shows. */
  async function renderSignedIn() {
    act(() => {
      useUIStore.setState({ token: 'fresh.jwt', user: TEACHER as never });
    });
    render(<MobilePanicPage />);
    await flush();
    expect(triggerButtons()).toHaveLength(6);
    return screen.getByTestId('panic-keep-ready');
  }

  it('matching (max-height: 799px): the keep-ready card comes AFTER all six buttons, inside the below-grid row', async () => {
    shortMatches = true;
    const card = await renderSignedIn();
    for (const b of triggerButtons()) expect(follows(b, card)).toBe(true);
    expect(screen.getByTestId('panic-phone-row-below')).toContainElement(card);
    // Same card, same copy, same handlers.
    expect(card).toHaveTextContent(/Keep this phone ready for emergencies/);
    expect(screen.getByTestId('panic-keep-ready-button')).toBeEnabled();
    // The root scrolls so the card is reachable.
    expect(card.closest('.fixed')?.className).toContain('overflow-y-auto');
  });

  it('not matching: today’s order — the card comes BEFORE the buttons, no below-grid row, no scrolling root', async () => {
    shortMatches = false;
    const card = await renderSignedIn();
    for (const b of triggerButtons()) expect(follows(card, b)).toBe(true);
    expect(screen.queryByTestId('panic-phone-row-below')).toBeNull();
    expect(card.closest('.fixed')?.className).not.toContain('overflow-y-auto');
  });

  it('no below-grid row is rendered when no panic-phone row shows (the card dismissed)', async () => {
    shortMatches = true;
    await renderSignedIn();
    expect(screen.getByTestId('panic-phone-row-below')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Not now/i }));
    expect(screen.queryByTestId('panic-keep-ready')).toBeNull();
    expect(screen.queryByTestId('panic-phone-row-below')).toBeNull();
    expect(triggerButtons()).toHaveLength(6);
  });

  it('a set-up phone on a short screen: the ready line follows the buttons, with its Turn off control', async () => {
    shortMatches = true;
    document.cookie = 'venueos_pm=1; Path=/';
    onPanic = (action) => {
      if (action === 'status') return res(200, DEVICE_STATUS);
      if (action === 'active') return res(200, { alerts: [] });
      if (action === 'targets') return res(200, TARGETS);
      return res(404, {});
    };
    render(<MobilePanicPage />);
    await flush();
    const line = screen.getByTestId('panic-phone-ready');
    expect(line).toHaveTextContent('iPhone · Safari');
    for (const b of triggerButtons()) expect(follows(b, line)).toBe(true);
    expect(screen.getByTestId('panic-phone-row-below')).toContainElement(screen.getByTestId('panic-phone-turn-off'));
  });

  it('crossing 800 px mid-hold moves the card but never remounts a trigger button: an early release still cancels', async () => {
    shortMatches = false;
    const card = await renderSignedIn();
    const before = triggerButtons();
    expect(follows(card, before[0])).toBe(true);

    // Start a hold, then the screen gets shorter (a rotation) one second in.
    const pressed = lockdown();
    fireEvent.keyDown(pressed, { key: ' ' });
    await act(async () => {
      jest.advanceTimersByTime(1000);
    });
    shortMatches = true;
    act(() => {
      for (const l of listeners) l();
    });
    const after = triggerButtons();
    after.forEach((b, i) => expect(b).toBe(before[i]));
    const moved = screen.getByTestId('panic-keep-ready');
    for (const b of after) expect(follows(b, moved)).toBe(true);

    // Released before 3 s on the SAME element: nothing is sent.
    fireEvent.keyUp(pressed, { key: ' ' });
    await act(async () => {
      jest.advanceTimersByTime(4000);
    });
    await flush();
    expect(broadcastEmergency).not.toHaveBeenCalled();
    expect(screen.queryByText(/Broadcasted/i)).toBeNull();
  });
});

// 2026-11-23 — phone landscape and short portrait screens. In phone landscape
// (844 × 390) the 2 × 3 grid under the ~330 px stack left the buttons about
// 2 px tall. The page now takes one of four shapes from one hook
// (@/hooks/use-panic-layout): 'tall' (800 px and up: exactly as before),
// 'compact' (under 800 px, not phone landscape), and two landscapes with the
// stack as a status column and the grid `fixed` beside it. jsdom has no
// layout, so this pins the classes, the slots, the node identity across
// flips and the hold; the geometry is emergency-targeting.spec.ts's.
describe('8 — phone landscape and short portrait: one panel, four shapes', () => {
  const SHAPES: Record<PanicLayout, string[]> = {
    tall: [],
    compact: [SHORT_PANIC_SCREEN_QUERY],
    // A phone held sideways also matches (max-height: 799px); landscape wins.
    land3x2: [SHORT_LANDSCAPE_QUERY, PANIC_WIDE_LANDSCAPE_QUERY, SHORT_PANIC_SCREEN_QUERY],
    land2x3: [SHORT_LANDSCAPE_QUERY, SHORT_PANIC_SCREEN_QUERY],
  };
  const MEDICAL_ON_LOBBY = {
    alertId: 'ovr_x', scopeType: 'device', scopeId: 's-lobby', targetName: 'Lobby', tenantId: 't1', tenantName: null,
    type: 'MEDICAL', severity: 'CRITICAL', isDrill: false, screenCount: 1, showingCount: 1, triggeredAt: null,
  };
  const DEVICE_STATUS = { device: { id: 'pd-1', label: 'iPhone · Safari' }, user: TEACHER };

  // The panel's classes as they were before this change (claude/panic-short-screen):
  // 'tall' must render exactly these. (drill-palette, later, only sets colours.)
  const TALL = {
    root: 'drill-palette fixed top-0 right-0 bottom-0 left-0 text-white flex flex-col overscroll-none select-none',
    header: 'flex justify-between items-center gap-3 px-5 pt-[max(1.25rem,env(safe-area-inset-top))] pb-2',
    signInLine: 'mx-5 mb-1 flex items-center justify-center gap-2 rounded-xl bg-white/[0.04] ring-1 ring-white/10 px-3 py-2 text-[11px] font-semibold text-white/75',
    titleBlock: 'px-5 pb-1 text-center',
    title: 'text-[1.35rem] font-black tracking-tight text-white',
    hint: 'text-[11px] mt-1 text-white/60',
    controls: 'px-5 pb-1 space-y-2',
    grid: 'flex-1 min-h-0 grid grid-cols-2 grid-rows-3 gap-x-5 gap-y-4 px-5 pt-2 pb-[max(1.5rem,env(safe-area-inset-bottom))] place-items-center',
    // One deliberate change since (2026-12-02): `outline-none` became a
    // visible keyboard focus ring (an outline, on :focus-visible only).
    button:
      'relative aspect-square h-full max-h-[156px] max-w-full rounded-full flex flex-col items-center justify-center\n' +
      `${' '.repeat(16)}transition-all duration-150 focus-visible:outline-solid focus-visible:outline-[3px] focus-visible:outline-offset-4 focus-visible:outline-white\n` +
      `${' '.repeat(16)}\n` +
      `${' '.repeat(16)}\n` +
      ' '.repeat(14),
  };

  let matching: Set<string>;
  let listeners: Array<() => void>;
  let defaultActive: ReturnType<typeof fetchActiveAlerts.getMockImplementation>;
  const realMatchMedia: unknown = window.matchMedia;
  const setMatchMedia = (value: unknown) =>
    Object.defineProperty(window, 'matchMedia', { configurable: true, writable: true, value });

  beforeEach(() => {
    matching = new Set();
    listeners = [];
    defaultActive = fetchActiveAlerts.getMockImplementation();
    setMatchMedia(
      jest.fn(
        (query: string) =>
          ({
            get matches() {
              return matching.has(query);
            },
            media: query,
            onchange: null,
            addEventListener: (_: string, fn: () => void) => listeners.push(fn),
            removeEventListener: (_: string, fn: () => void) => {
              listeners = listeners.filter((l) => l !== fn);
            },
            addListener: (fn: () => void) => listeners.push(fn),
            removeListener: (fn: () => void) => {
              listeners = listeners.filter((l) => l !== fn);
            },
            dispatchEvent: () => true,
          }) as unknown as MediaQueryList,
      ),
    );
  });

  afterEach(() => {
    setMatchMedia(realMatchMedia);
    if (defaultActive) fetchActiveAlerts.mockImplementation(defaultActive);
  });

  /** Change what the media queries answer, and tell the page (a rotation). */
  const setShape = (shape: PanicLayout) => {
    matching = new Set(SHAPES[shape]);
    act(() => {
      for (const l of [...listeners]) l();
    });
  };

  const triggerButtons = () => screen.getAllByRole('button', { name: /^(Trigger .* emergency|Start .* drill)/ });
  const follows = (a: Node, b: Node) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
  const parts = () => {
    const grid = lockdownOrDrill().parentElement as HTMLElement;
    return {
      root: grid.parentElement as HTMLElement,
      header: screen.getByTestId('panic-identity').parentElement!.parentElement as HTMLElement,
      titleBlock: screen.getByTestId('panic-title').parentElement as HTMLElement,
      title: screen.getByTestId('panic-title'),
      hint: screen.getByTestId('panic-hold-hint'),
      controls: screen.getByTestId('emergency-mode-switch').parentElement as HTMLElement,
      grid,
      buttons: triggerButtons(),
    };
  };
  const lockdownOrDrill = () => screen.getByRole('button', { name: /^(Trigger Lockdown emergency|Start Lockdown drill)/ });

  /** Everything a person can see or reach, ignoring order (the below-grid wrapper is layout, not content). */
  const visibleSet = (container: HTMLElement) =>
    Array.from(container.querySelectorAll<HTMLElement>('[data-testid], [role], button, h1, p'))
      .filter((el) => el.getAttribute('data-testid') !== 'panic-phone-row-below')
      .map((el) =>
        [el.tagName, el.getAttribute('role') ?? '', el.getAttribute('data-testid') ?? '', el.getAttribute('aria-label') ?? '', el.textContent?.trim() ?? ''].join('|'),
      )
      .sort();

  /** A signed-in admin without a ready phone (the keep-ready card), optionally with a live alert and the sign-in check held open. */
  async function renderAdmin({ shape = 'tall' as PanicLayout, alert = true, holdSignIn = false } = {}) {
    matching = new Set(SHAPES[shape]);
    act(() => {
      useUIStore.setState({ token: 'fresh.jwt', user: TEACHER as never });
    });
    if (alert) (fetchActiveAlerts as jest.Mock).mockImplementation(async () => [MEDICAL_ON_LOBBY]);
    const gate = deferred<ReturnType<typeof res>>();
    if (holdSignIn) onMe = () => gate.promise;
    const view = render(<MobilePanicPage />);
    await flush();
    const releaseSignIn = async () => {
      await act(async () => {
        gate.resolve(res(200, TEACHER));
      });
      await flush();
    };
    return { view, releaseSignIn };
  }

  it('8.1 tall (800 px and up): the root, header, sign-in line, title, controls, grid and buttons carry exactly the classes they had; the grid has no style', async () => {
    const { releaseSignIn } = await renderAdmin({ holdSignIn: true });
    expect(screen.getByTestId('panic-auth-status').className).toBe(TALL.signInLine);
    await releaseSignIn();
    expect(screen.getByTestId('panic-keep-ready')).toBeInTheDocument();
    expect(screen.getByTestId('panic-active-alerts')).toBeInTheDocument();
    const p = parts();
    expect(p.root.className).toBe(TALL.root);
    expect(p.root.getAttribute('style')).not.toContain('--panic-status-w');
    expect(p.header.className).toBe(TALL.header);
    expect(p.titleBlock.className).toBe(TALL.titleBlock);
    expect(p.title.className).toBe(TALL.title);
    expect(p.hint.className).toBe(TALL.hint);
    expect(p.controls.className).toBe(TALL.controls);
    expect(p.grid.className).toBe(TALL.grid);
    expect(p.grid.hasAttribute('style')).toBe(false);
    expect(p.buttons).toHaveLength(6);
    for (const b of p.buttons) expect(b.className).toBe(TALL.button);
    // The card is before the grid, as it always was at this height.
    for (const b of p.buttons) expect(follows(screen.getByTestId('panic-keep-ready'), b)).toBe(true);
    expect(screen.queryByTestId('panic-phone-row-below')).toBeNull();
  });

  it('8.2 compact (under 800 px, not phone landscape): three across, the column cap, the dense stack; the card and the ready line follow the buttons; nothing visible is lost', async () => {
    const { view, releaseSignIn } = await renderAdmin({ holdSignIn: true });
    // While the sign-in check runs (its line, no card yet).
    const tallChecking = visibleSet(view.container);
    setShape('compact');
    expect(screen.getByTestId('panic-auth-status').className).toBe(
      'mx-5 mb-1 flex items-center justify-center gap-2 rounded-xl bg-white/[0.04] ring-1 ring-white/10 px-3 py-1 text-[11px] font-semibold text-white/75',
    );
    expect(visibleSet(view.container)).toEqual(tallChecking);
    // Signed in: the card and the alert line.
    await releaseSignIn();
    setShape('tall');
    const tallReady = visibleSet(view.container);
    setShape('compact');

    const p = parts();
    expect(p.root.className).toBe(`${TALL.root} overflow-y-auto`);
    expect(p.grid.className).toContain('flex-1 min-h-0 grid grid-cols-3 grid-rows-2');
    expect(p.grid.className).toContain(' px-3 ');
    expect(p.grid.style.getPropertyValue('--panic-btn-max')).toBe('min(156px, calc((100vw - 3.5rem) / 3))');
    for (const b of p.buttons) {
      expect(b.className).toContain('max-h-[var(--panic-btn-max)]');
      expect(b.className).not.toContain('max-h-[156px]');
    }
    expect(p.header.className).toContain('pt-[max(0.5rem,env(safe-area-inset-top))] pb-1');
    expect(p.titleBlock.className).toBe('px-5 pb-0.5 text-center');
    expect(p.title.className).toContain('leading-tight');
    expect(p.hint.className).toContain('mt-0.5');
    expect(p.controls.className).toBe('px-5 pb-1 space-y-1');

    const card = screen.getByTestId('panic-keep-ready');
    for (const b of p.buttons) expect(follows(b, card)).toBe(true);
    expect(screen.getByTestId('panic-phone-row-below')).toContainElement(card);
    expect(visibleSet(view.container)).toEqual(tallReady);
    expect(tallReady).toEqual(expect.arrayContaining([expect.stringContaining('|panic-keep-ready|'), expect.stringContaining('|panic-active-alerts|')]));
  });

  it('8.2 compact, a set-up phone: the ready line and its Turn off control follow the buttons', async () => {
    matching = new Set(SHAPES.compact);
    document.cookie = 'venueos_pm=1; Path=/';
    onPanic = (action) => {
      if (action === 'status') return res(200, DEVICE_STATUS);
      if (action === 'active') return res(200, { alerts: [MEDICAL_ON_LOBBY] });
      if (action === 'targets') return res(200, TARGETS);
      return res(404, {});
    };
    render(<MobilePanicPage />);
    await flush();
    const line = screen.getByTestId('panic-phone-ready');
    for (const b of triggerButtons()) expect(follows(b, line)).toBe(true);
    expect(screen.getByTestId('panic-phone-row-below')).toContainElement(screen.getByTestId('panic-phone-turn-off'));
  });

  for (const shape of ['land3x2', 'land2x3'] as const) {
    it(`8.3 ${shape}: a status column and a fixed grid beside it; the card after "Send to", before the buttons; nothing visible is lost`, async () => {
      const { view } = await renderAdmin();
      const tallSet = visibleSet(view.container);
      setShape(shape);
      const p = parts();
      expect(p.root.className).toBe(`${TALL.root} overflow-y-auto`);
      expect(p.root.style.getPropertyValue('--panic-status-w')).toBe('clamp(340px, 40vw, 400px)');
      expect(p.root.style.paddingRight).toBe('calc(100% - var(--panic-status-w))');
      expect(p.root.style.background).toContain('radial-gradient');
      const cols = shape === 'land3x2' ? 'grid-cols-3 grid-rows-2' : 'grid-cols-2 grid-rows-3';
      expect(p.grid.className).toMatch(new RegExp(`^fixed top-0 right-0 bottom-0 grid ${cols} `));
      // Longhand sides only: no `inset` / `inset-*` utility (the safe-area-inset-* env() names are not one).
      expect(p.grid.className.split(/\s+/).filter((c) => /(^|:)-?inset(-|$)/.test(c))).toEqual([]);
      expect(p.grid.style.left).toBe('var(--panic-status-w)');
      expect(p.grid.style.getPropertyValue('--panic-btn-max')).toBe(
        shape === 'land3x2'
          ? 'min(156px, calc((100vw - var(--panic-status-w) - 0.5rem - max(1.25rem, env(safe-area-inset-right)) - 2rem) / 3))'
          : 'min(156px, calc((100vw - var(--panic-status-w) - 0.5rem - max(1.25rem, env(safe-area-inset-right)) - 1rem) / 2))',
      );
      for (const b of p.buttons) expect(b.className).toContain('max-h-[var(--panic-btn-max)]');
      expect(p.header.className).toContain('pb-1');
      expect(p.controls.className).toBe('px-5 pb-1 space-y-1');

      const card = screen.getByTestId('panic-keep-ready');
      expect(follows(screen.getByTestId('emergency-target-bar'), card)).toBe(true);
      for (const b of p.buttons) expect(follows(card, b)).toBe(true);
      expect(screen.queryByTestId('panic-phone-row-below')).toBeNull();
      expect(visibleSet(view.container)).toEqual(tallSet);
    });
  }

  it('8.4 a keyboard hold on Lockdown across tall → land3x2 → compact → land2x3 → land3x2 → tall: the same six nodes; an early release sends nothing; a full hold sends exactly once', async () => {
    broadcastEmergency.mockResolvedValue({ success: true, overrideId: 'ovr_flip' });
    await renderAdmin({ alert: false });
    const before = triggerButtons();
    expect(before).toHaveLength(6);
    const FLIPS: PanicLayout[] = ['land3x2', 'compact', 'land2x3', 'land3x2', 'tall'];
    const flipEvery400ms = async () => {
      for (const shape of FLIPS) {
        await act(async () => {
          jest.advanceTimersByTime(400);
        });
        setShape(shape);
        triggerButtons().forEach((b, i) => expect(b).toBe(before[i]));
      }
    };

    // Released at 2.4 s, on the same element: nothing is sent.
    const pressed = lockdown();
    fireEvent.keyDown(pressed, { key: ' ' });
    await flipEvery400ms();
    await act(async () => {
      jest.advanceTimersByTime(400);
    });
    fireEvent.keyUp(pressed, { key: ' ' });
    await act(async () => {
      jest.advanceTimersByTime(4000);
    });
    await flush();
    expect(broadcastEmergency).not.toHaveBeenCalled();
    expect(screen.queryByText(/Broadcasted/i)).toBeNull();

    // Held past 3 s across the same flips: sent once, as the hold started it.
    fireEvent.keyDown(lockdown(), { key: ' ' });
    await flipEvery400ms();
    await act(async () => {
      jest.advanceTimersByTime(1000);
    });
    await flush(10);
    expect(broadcastEmergency).toHaveBeenCalledTimes(1);
    expect(broadcastEmergency.mock.calls[0][0]).toEqual({ schoolId: 't1', type: 'lockdown', triggeredBy: 'u-teacher', token: 'fresh.jwt' });
  });

  it('8.5 DRILL chosen, then a rotation: the buttons keep the drill label and a completed hold sends a drill', async () => {
    broadcastEmergency.mockResolvedValue({ success: true, overrideId: 'ovr_drill' });
    await renderAdmin({ alert: false });
    fireEvent.click(screen.getByTestId('emergency-mode-drill'));
    setShape('land3x2');
    const buttons = triggerButtons();
    expect(buttons).toHaveLength(6);
    for (const b of buttons) expect(b.getAttribute('aria-label')).toMatch(/^Start .* drill/);
    fireEvent.keyDown(lockdownOrDrill(), { key: ' ' });
    await act(async () => {
      jest.advanceTimersByTime(1000);
    });
    setShape('compact');
    for (const b of triggerButtons()) expect(b.getAttribute('aria-label')).toMatch(/^Start .* drill/);
    await act(async () => {
      jest.advanceTimersByTime(2000);
    });
    await flush(10);
    expect(broadcastEmergency).toHaveBeenCalledTimes(1);
    expect(broadcastEmergency.mock.calls[0][0]).toEqual({ schoolId: 't1', type: 'lockdown', triggeredBy: 'u-teacher', token: 'fresh.jwt', isDrill: true });
  });

  describe('8.6 usePanicLayout', () => {
    function Probe() {
      return <span data-testid="layout">{usePanicLayout()}</span>;
    }

    it('the three queries are classic media syntax (Safari before 16.4 has no range syntax)', () => {
      expect(SHORT_LANDSCAPE_QUERY).toBe('(orientation: landscape) and (max-height: 540px)');
      expect(PANIC_WIDE_LANDSCAPE_QUERY).toBe('(min-width: 700px), (min-aspect-ratio: 9/4)');
      expect(SHORT_PANIC_SCREEN_QUERY).toBe('(max-height: 799px)');
    });

    it('maps every combination of the three queries to its shape, and follows changes', () => {
      render(<Probe />);
      const cases: Array<[boolean, boolean, boolean, PanicLayout]> = [
        // short landscape, wide, short screen → shape
        [false, false, false, 'tall'],
        [false, true, false, 'tall'],
        [false, false, true, 'compact'],
        [false, true, true, 'compact'],
        [true, false, false, 'land2x3'],
        [true, false, true, 'land2x3'],
        [true, true, false, 'land3x2'],
        [true, true, true, 'land3x2'],
      ];
      for (const [land, wide, short, shape] of cases) {
        matching = new Set([land && SHORT_LANDSCAPE_QUERY, wide && PANIC_WIDE_LANDSCAPE_QUERY, short && SHORT_PANIC_SCREEN_QUERY].filter(Boolean) as string[]);
        act(() => {
          for (const l of [...listeners]) l();
        });
        expect(screen.getByTestId('layout')).toHaveTextContent(new RegExp(`^${shape}$`));
      }
    });

    it("renders 'tall' on the server, whatever the client would match", () => {
      matching = new Set(SHAPES.land3x2);
      // The Node server renderer (the browser build needs MessageChannel, which jsdom lacks).
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { renderToString } = require('react-dom/server.node');
      expect(renderToString(<Probe />)).toContain('>tall<');
    });

    it('adds a listener to each of the three lists and removes all three on unmount', () => {
      const added: string[] = [];
      const removed: string[] = [];
      setMatchMedia(
        jest.fn((query: string) => ({
          matches: false,
          media: query,
          addEventListener: () => added.push(query),
          removeEventListener: () => removed.push(query),
          addListener: () => {
            throw new Error('addListener used although addEventListener exists');
          },
          removeListener: () => {},
        })),
      );
      const { unmount } = render(<Probe />);
      expect(added.sort()).toEqual([SHORT_LANDSCAPE_QUERY, PANIC_WIDE_LANDSCAPE_QUERY, SHORT_PANIC_SCREEN_QUERY].sort());
      unmount();
      expect(removed.sort()).toEqual(added);
    });

    it('falls back to addListener / removeListener (Safari before 14)', () => {
      const old: Array<{ query: string; fn: () => void }> = [];
      let removedOld = 0;
      let landNow = false;
      setMatchMedia(
        jest.fn((query: string) => ({
          get matches() {
            return landNow && (query === SHORT_LANDSCAPE_QUERY || query === PANIC_WIDE_LANDSCAPE_QUERY);
          },
          media: query,
          addListener: (fn: () => void) => old.push({ query, fn }),
          removeListener: () => {
            removedOld += 1;
          },
        })),
      );
      const { unmount } = render(<Probe />);
      expect(screen.getByTestId('layout')).toHaveTextContent('tall');
      expect(old.map((o) => o.query).sort()).toEqual([SHORT_LANDSCAPE_QUERY, PANIC_WIDE_LANDSCAPE_QUERY, SHORT_PANIC_SCREEN_QUERY].sort());
      landNow = true;
      act(() => {
        for (const o of old) o.fn();
      });
      expect(screen.getByTestId('layout')).toHaveTextContent('land3x2');
      unmount();
      expect(removedOld).toBe(3);
    });
  });
});

/**
 * 9 — the press-and-hold's second way in (2026-12-02). A screen reader, switch
 * control or voice control activates a button with one click and no press of
 * its own, so it cannot hold. Such a click ARMS the type; a confirmation that
 * names the alert sends it, and its Confirm does nothing until the same
 * 3 seconds have passed. A finger, a mouse and Space / Enter still hold.
 */
describe('9 — a click with no press of its own: arm, then confirm', () => {
  const confirmDialog = () => screen.queryByRole('alertdialog');
  const confirmButton = () => screen.getByTestId('panic-confirm-confirm');

  async function renderSignedIn() {
    act(() => {
      useUIStore.setState({ token: 'fresh.jwt', user: TEACHER as never });
    });
    render(<MobilePanicPage />);
    await flush();
    expect(screen.getByTestId('panic-identity')).toHaveTextContent(TEACHER.email);
  }

  /** Advance the clock, letting the page's timers and promises run. */
  async function wait(ms: number) {
    await act(async () => {
      jest.advanceTimersByTime(ms);
    });
  }

  beforeEach(() => {
    broadcastEmergency.mockResolvedValue({ success: true, overrideId: 'ovr_alt' });
  });

  it('9.1 LIVE: names the alert, sends nothing for 3 s, then sends exactly what a hold sends — once', async () => {
    await renderSignedIn();
    fireEvent.click(lockdown());

    const dialog = confirmDialog();
    expect(dialog).not.toBeNull();
    expect(dialog).toHaveAccessibleName('Send this alert?');
    expect(dialog).toHaveTextContent('Lockdown on all 24 screens');
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    await wait(20);
    // Focus starts on the safe control.
    expect(document.activeElement).toBe(screen.getByTestId('panic-confirm-cancel'));

    // Before the 3 seconds: Confirm is announced as unavailable and does nothing.
    expect(confirmButton()).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(confirmButton());
    await wait(2900);
    fireEvent.click(confirmButton());
    await flush();
    expect(broadcastEmergency).not.toHaveBeenCalled();
    expect(confirmDialog()).not.toBeNull();

    await wait(100);
    expect(confirmButton()).toHaveAttribute('aria-disabled', 'false');
    expect(screen.getByTestId('panic-confirm-status')).toHaveTextContent('Ready. Confirm to go ahead, or Cancel.');
    // A double activation sends once: the first one disarms.
    const confirm = confirmButton();
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    await flush(10);

    expect(broadcastEmergency).toHaveBeenCalledTimes(1);
    expect(broadcastEmergency.mock.calls[0][0]).toEqual({ schoolId: 't1', type: 'lockdown', triggeredBy: 'u-teacher', token: 'fresh.jwt' });
    expect(confirmDialog()).toBeNull();
  });

  it('9.2 DRILL: the confirmation says drill and the request carries isDrill — the mode is fixed when it is armed', async () => {
    await renderSignedIn();
    fireEvent.click(screen.getByTestId('emergency-mode-drill'));
    fireEvent.click(screen.getByRole('button', { name: /^Start Hold drill/ }));
    expect(confirmDialog()).toHaveAccessibleName('Start this drill?');
    expect(confirmDialog()).toHaveTextContent('The standard message says DRILL; your own pictures and videos play as they are.');
    await wait(3000);
    fireEvent.click(confirmButton());
    await flush(10);
    expect(broadcastEmergency).toHaveBeenCalledTimes(1);
    expect(broadcastEmergency.mock.calls[0][0]).toEqual({ schoolId: 't1', type: 'hold', triggeredBy: 'u-teacher', token: 'fresh.jwt', isDrill: true });
  });

  it.each([
    ['Cancel', () => fireEvent.click(screen.getByTestId('panic-confirm-cancel'))],
    ['Escape', () => fireEvent.keyDown(document, { key: 'Escape' })],
  ])('9.3 %s closes it with nothing sent, even after the wait', async (_label, close) => {
    await renderSignedIn();
    fireEvent.click(lockdown());
    await wait(3000);
    act(() => {
      close();
    });
    await flush();
    expect(confirmDialog()).toBeNull();
    expect(screen.getByText('Cancelled. Nothing was sent.')).toBeInTheDocument();
    await wait(30_000);
    expect(broadcastEmergency).not.toHaveBeenCalled();
  });

  it('9.4 unanswered, it withdraws itself after 30 s and nothing is sent', async () => {
    await renderSignedIn();
    fireEvent.click(lockdown());
    await wait(29_900);
    expect(confirmDialog()).not.toBeNull();
    await wait(200);
    expect(confirmDialog()).toBeNull();
    expect(screen.getByText('Not sent. The confirmation closed after 30 seconds without an answer.')).toBeInTheDocument();
    expect(broadcastEmergency).not.toHaveBeenCalled();
  });

  it('9.5 a finger or mouse press and a key press still HOLD: their own click arms nothing, a short one sends nothing', async () => {
    await renderSignedIn();
    // A short pointer press, then the click its release produces.
    fireEvent.pointerDown(lockdown(), { pointerId: 1 });
    await wait(500);
    fireEvent.pointerUp(lockdown(), { pointerId: 1 });
    fireEvent.click(lockdown());
    // A short Space press, then (were the browser to send one) its click.
    fireEvent.keyDown(lockdown(), { key: ' ' });
    await wait(500);
    fireEvent.keyUp(lockdown(), { key: ' ' });
    fireEvent.click(lockdown());
    await wait(4000);
    expect(confirmDialog()).toBeNull();
    expect(broadcastEmergency).not.toHaveBeenCalled();

    // A full keyboard hold sends once, with no confirmation in the way.
    await hold(lockdown());
    await flush(10);
    expect(confirmDialog()).toBeNull();
    expect(broadcastEmergency).toHaveBeenCalledTimes(1);
  });

  it('9.6 the all-clear: a click arms it for the chosen alert; it is sent once, only after 3 s', async () => {
    const defaultActive = fetchActiveAlerts.getMockImplementation();
    (fetchActiveAlerts as jest.Mock).mockImplementation(async () => [{ ...LIVE_TENANT_ALERT, alertId: 'ovr_hold', type: 'HOLD' }]);
    allClearEmergency.mockResolvedValue({ success: true });
    try {
      await renderSignedIn();
      fireEvent.click(screen.getByTestId('panic-active-alerts'));
      fireEvent.click(screen.getByTestId('panic-hold-to-end'));
      const dialog = screen.getByRole('alertdialog');
      expect(dialog).toHaveAccessibleName('End this alert?');
      expect(screen.getByTestId('panic-end-confirm-confirm')).toHaveAttribute('aria-disabled', 'true');
      fireEvent.click(screen.getByTestId('panic-end-confirm-confirm'));
      await wait(2900);
      fireEvent.click(screen.getByTestId('panic-end-confirm-confirm'));
      await flush();
      expect(allClearEmergency).not.toHaveBeenCalled();
      await wait(100);
      fireEvent.click(screen.getByTestId('panic-end-confirm-confirm'));
      await flush(10);
      expect(allClearEmergency).toHaveBeenCalledTimes(1);
      expect(allClearEmergency.mock.calls[0][0]).toMatchObject({ overrideId: 'ovr_hold', scopeType: 'tenant', scopeId: 't1', token: 'fresh.jwt' });
    } finally {
      if (defaultActive) fetchActiveAlerts.mockImplementation(defaultActive);
      allClearEmergency.mockReset();
    }
  });

  it('9.7 Escape on the all-clear confirmation cancels it and leaves the sheet open', async () => {
    const defaultActive = fetchActiveAlerts.getMockImplementation();
    (fetchActiveAlerts as jest.Mock).mockImplementation(async () => [{ ...LIVE_TENANT_ALERT, alertId: 'ovr_hold', type: 'HOLD' }]);
    try {
      await renderSignedIn();
      fireEvent.click(screen.getByTestId('panic-active-alerts'));
      fireEvent.click(screen.getByTestId('panic-hold-to-end'));
      expect(screen.getByRole('alertdialog')).toBeInTheDocument();
      fireEvent.keyDown(document, { key: 'Escape' });
      await flush();
      expect(screen.queryByRole('alertdialog')).toBeNull();
      expect(screen.getByTestId('panic-alerts-sheet')).toBeInTheDocument();
      expect(screen.getByText('Cancelled. The alert is still on.')).toBeInTheDocument();
      await wait(30_000);
      expect(allClearEmergency).not.toHaveBeenCalled();
    } finally {
      if (defaultActive) fetchActiveAlerts.mockImplementation(defaultActive);
    }
  });

  it('9.8 the all-clear: a finger kept down after a failed send arms nothing when it lifts', async () => {
    const defaultActive = fetchActiveAlerts.getMockImplementation();
    (fetchActiveAlerts as jest.Mock).mockImplementation(async () => [{ ...LIVE_TENANT_ALERT, alertId: 'ovr_hold', type: 'HOLD' }]);
    allClearEmergency.mockResolvedValue({ success: false, error: 'Network error' });
    try {
      await renderSignedIn();
      fireEvent.click(screen.getByTestId('panic-active-alerts'));
      const end = screen.getByTestId('panic-hold-to-end');
      fireEvent.pointerDown(end, { pointerId: 1 });
      // The hold completes at 3 s, the send fails, and the finger stays down.
      await wait(3000);
      await flush(10);
      expect(allClearEmergency).toHaveBeenCalledTimes(1);
      await wait(5000);
      fireEvent.pointerUp(screen.getByTestId('panic-hold-to-end'), { pointerId: 1 });
      fireEvent.click(screen.getByTestId('panic-hold-to-end'));
      await flush();
      // That click is the end of the hold: no confirmation, and nothing more is sent.
      expect(screen.queryByRole('alertdialog')).toBeNull();
      await wait(4000);
      expect(allClearEmergency).toHaveBeenCalledTimes(1);
    } finally {
      if (defaultActive) fetchActiveAlerts.mockImplementation(defaultActive);
      allClearEmergency.mockReset();
    }
  });
});

// 2026-12-02 — after the send, /panic says how far the alert got, from the
// all-clear read it already makes: "Sent to 24 screens · 21 confirmed
// showing". That read runs only while the page is visible.
describe('10 — how far the alert got', () => {
  const setVisibility = (v: 'visible' | 'hidden') => {
    Object.defineProperty(document, 'visibilityState', { value: v, configurable: true });
  };
  afterEach(() => {
    setVisibility('visible');
    fetchActiveAlerts.mockImplementation(async () =>
      broadcastEmergency.mock.results.some((r) => r.type === 'return') ? [LIVE_TENANT_ALERT] : [],
    );
  });

  async function sendLockdown() {
    act(() => {
      useUIStore.setState({ token: 'tab.jwt', user: TEACHER as never });
    });
    broadcastEmergency.mockResolvedValue({ success: true, overrideId: 'ovr_9' });
    render(<MobilePanicPage />);
    await flush();
    await hold(lockdown());
    await flush();
    expect(screen.getByText(/Broadcasted/i)).toBeInTheDocument();
  }

  it('shows "Sent to N screens · X confirmed showing" for the alert it sent', async () => {
    fetchActiveAlerts.mockImplementation(async () =>
      broadcastEmergency.mock.results.some((r) => r.type === 'return')
        ? [{ ...LIVE_TENANT_ALERT, confirmedCount: 21, triggeredAt: new Date().toISOString() }]
        : [],
    );
    await sendLockdown();
    await act(async () => {
      jest.advanceTimersByTime(5000);
    });
    await flush();
    expect(screen.getByTestId('panic-sent-delivery')).toHaveTextContent('Sent to 24 screens · 21 confirmed showing');
  });

  it('an older server with no count: says where it was sent, claims nothing about the glass', async () => {
    fetchActiveAlerts.mockImplementation(async () =>
      broadcastEmergency.mock.results.some((r) => r.type === 'return') ? [LIVE_TENANT_ALERT] : [],
    );
    await sendLockdown();
    await act(async () => {
      jest.advanceTimersByTime(5000);
    });
    await flush();
    const line = screen.getByTestId('panic-sent-delivery');
    expect(line).toHaveTextContent('Sent to 24 screens');
    expect(line).not.toHaveTextContent(/confirmed/);
  });

  it('a hidden page makes no read; coming back reads at once', async () => {
    fetchActiveAlerts.mockImplementation(async () =>
      broadcastEmergency.mock.results.some((r) => r.type === 'return') ? [LIVE_TENANT_ALERT] : [],
    );
    await sendLockdown();
    setVisibility('hidden');
    fetchActiveAlerts.mockClear();
    await act(async () => {
      jest.advanceTimersByTime(30_000);
    });
    await flush();
    expect(fetchActiveAlerts).not.toHaveBeenCalled();
    setVisibility('visible');
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await flush();
    expect(fetchActiveAlerts).toHaveBeenCalledTimes(1);
  });
});

// 2026-12-25 — an account that has not finished its first-login setup (a
// starter password, or a temporary one an admin set). The API refuses every
// alert from it, and goes on doing so. The page used to show buttons that
// could not send, and then said the person had lost their authority. It now
// shows the set-up step first, the dashboard's own screen, and comes back here.
describe('11 — account setup is not finished: the set-up step first, then the buttons', () => {
  // The two fields the sign-in answer and GET /users/me carry (users.controller.ts).
  const UNFINISHED = { ...TEACHER, mustSetupCredentials: true, setupPasswordOnly: true };
  const FINISHED = { ...TEACHER, mustSetupCredentials: false, setupPasswordOnly: false };
  /** What emergency-send makes of the API's refusal (jwt-auth.guard.ts). */
  const SETUP_REFUSAL = {
    success: false,
    error: 'Emergency broadcast failed: 403 — Finish setting up your account before using VenueOS.',
    code: 'SETUP_REQUIRED',
  };
  const setupStep = () => screen.queryByTestId('panic-setup');
  const triggers = () => screen.queryAllByRole('button', { name: /^Trigger .* emergency/ });

  function signedIn(user: Record<string, unknown> = UNFINISHED) {
    act(() => {
      useUIStore.setState({ token: 'starter.jwt', user: user as never });
    });
  }
  async function open() {
    render(<MobilePanicPage />);
    await flush();
  }
  async function wait(ms: number) {
    await act(async () => {
      jest.advanceTimersByTime(ms);
    });
    await flush();
  }
  async function choosePassword(password = 'my-own-password-1') {
    fireEvent.change(screen.getByLabelText('New password'), { target: { value: password } });
    fireEvent.change(screen.getByLabelText('Confirm new password'), { target: { value: password } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save and continue' }));
    });
    await flush(12);
  }
  const setVisibility = (v: 'visible' | 'hidden') => {
    Object.defineProperty(document, 'visibilityState', { value: v, configurable: true });
  };
  async function comeBack() {
    setVisibility('hidden');
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    setVisibility('visible');
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await flush(12);
  }
  afterEach(() => setVisibility('visible'));

  it('11.1 shows the step in place of buttons that cannot send, says what to do in an emergency now, and asks for nothing the server would refuse', async () => {
    signedIn();
    onMe = () => res(200, UNFINISHED);
    await open();

    expect(setupStep()).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Choose your own password' })).toBeInTheDocument();
    expect(triggers()).toHaveLength(0);
    expect(screen.getByTestId('setup-notice')).toHaveTextContent(/In an emergency right now, NOTIFY SECURITY MANUALLY/);
    // The root layout is already this page's main landmark (RootContentFrame).
    expect(screen.queryByRole('main')).toBeNull();
    // The panel is not announced as ready while it is not there.
    expect(screen.queryByText(/Emergency trigger panel ready/)).toBeNull();

    await wait(30_000);
    expect(fetchActiveAlerts).not.toHaveBeenCalled();
    expect(fetchEmergencyTargets).not.toHaveBeenCalled();
    // Never an automatic trip to the sign-in page.
    expect(push).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
    expect(hardNavigate).not.toHaveBeenCalled();
  });

  it('11.2 finishing it brings the buttons back on the same page, and a hold sends with the new session', async () => {
    signedIn();
    onMe = (bearer) => res(200, bearer === 'own.jwt' ? FINISHED : UNFINISHED);
    const saved: unknown[] = [];
    onSetup = (call, body) => {
      saved.push([call, body]);
      return res(200, { success: true, access_token: 'own.jwt', sessionsRevoked: true, user: FINISHED });
    };
    broadcastEmergency.mockResolvedValue({ success: true, overrideId: 'ovr_own' });
    await open();
    await choosePassword();

    expect(saved).toEqual([['save', { password: 'my-own-password-1' }]]);
    expect(setupStep()).toBeNull();
    expect(triggers()).toHaveLength(6);
    expect(screen.getByText(/Emergency trigger panel ready/)).toBeInTheDocument();
    expect(push).not.toHaveBeenCalled();
    expect(hardNavigate).not.toHaveBeenCalled();

    await hold(lockdown());
    await flush(10);
    expect(broadcastEmergency).toHaveBeenCalledTimes(1);
    expect(broadcastEmergency.mock.calls[0][0]).toMatchObject({ token: 'own.jwt', type: 'lockdown', schoolId: 't1' });
    expect(screen.getByText(/Broadcasted/i)).toBeInTheDocument();
  });

  it.each([
    [
      'two-step sign-in comes next',
      { mfaRequired: true, mfaEnrollmentRequired: true, mfaMethods: [], mfaToken: 'after-setup' },
      '/login?redirect=/panic&reason=setup-two-step',
    ],
    ['a new sign-in is needed', { signInAgain: true }, '/login?redirect=/panic&reason=setup-done'],
  ])('11.3 when %s, the sign-in page is told to come back here', async (_name, answer, url) => {
    signedIn();
    onMe = () => res(200, UNFINISHED);
    onSetup = () => res(200, { success: true, sessionsRevoked: true, email: TEACHER.email, ...answer });
    await open();
    await choosePassword();
    expect(hardNavigate.mock.calls).toEqual([[url]]);
    expect(useUIStore.getState().token).toBeNull();
  });

  it('11.4 "Not your account? Sign out" leads to the sign-in for the emergency button, not to the dashboard', async () => {
    signedIn();
    onMe = () => res(200, UNFINISHED);
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Not your account? Sign out' }));
    expect(useUIStore.getState().token).toBeNull();
    expect(hardNavigate.mock.calls).toEqual([['/login?redirect=/panic&reason=panic']]);
  });

  it('11.5 a send the server refuses for this reason says so, and leads to the step instead of a sign-in that comes straight back', async () => {
    // The check at open could not be made (a deploy overlap), and the cached
    // copy of the person says nothing about setup: the buttons are there.
    signedIn(TEACHER);
    onMe = () => res(503, {});
    broadcastEmergency.mockResolvedValue(SETUP_REFUSAL);
    await open();
    expect(triggers()).toHaveLength(6);
    await hold(lockdown());
    await flush(10);

    expect(broadcastEmergency).toHaveBeenCalledTimes(1);
    expect(screen.getByText('FAILED')).toBeInTheDocument();
    expect(
      screen.getAllByText(/Your account isn’t set up yet\. NOTIFY SECURITY MANUALLY now — your alert was NOT broadcast\./).length,
    ).toBeGreaterThan(0);
    expect(screen.queryByText(/no longer has emergency-trigger authority/)).toBeNull();
    expect(screen.queryByRole('button', { name: /Re-Login/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /Try Again/i })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Finish setting up' }));
    await flush();
    expect(setupStep()).toBeInTheDocument();
    expect(push).not.toHaveBeenCalled();
  });

  it('11.6 a cached "not finished" the server did not confirm never hides the buttons, and a press still gets through', async () => {
    // Setup was finished on another device, which ended this tab's session;
    // the copy kept here is old and the server cannot be asked right now.
    signedIn();
    onMe = () => {
      throw new TypeError('offline');
    };
    broadcastEmergency
      .mockResolvedValueOnce({ success: false, error: 'Emergency broadcast failed: 401 — Unauthorized' })
      .mockResolvedValue({ success: true, overrideId: 'ovr_restored' });
    onRefresh = () => refreshed('kept.jwt', FINISHED);
    await open();
    expect(setupStep()).toBeNull();
    expect(triggers()).toHaveLength(6);

    await hold(lockdown());
    await flush(10);
    expect(broadcastEmergency).toHaveBeenCalledTimes(2);
    expect(broadcastEmergency.mock.calls[1][0]).toMatchObject({ token: 'kept.jwt' });
    expect(screen.getByText(/Broadcasted/i)).toBeInTheDocument();
  });

  it('11.7 a button being pressed is never taken away: released early, nothing is sent and only then the step shows', async () => {
    const check = deferred<any>();
    signedIn();
    onMe = () => check.promise;
    await open();
    const pressed = lockdown();
    fireEvent.pointerDown(pressed, { pointerId: 1 });
    await wait(1000);
    await act(async () => {
      check.resolve(res(200, UNFINISHED));
    });
    await flush();
    // The same button, still under the finger.
    expect(lockdown()).toBe(pressed);
    expect(setupStep()).toBeNull();

    fireEvent.pointerUp(pressed, { pointerId: 1 });
    // A phone's browser now clicks whatever has taken the button's place: for
    // a moment the step takes no touches, or that click could be "Sign out".
    expect(setupStep()).toHaveClass('pointer-events-none');
    await wait(500);
    expect(setupStep()).not.toHaveClass('pointer-events-none');
    await wait(4000);
    expect(broadcastEmergency).not.toHaveBeenCalled();
    expect(setupStep()).toBeInTheDocument();
  });

  it('11.8 a press held to the end is sent, and the server is the one that refuses it', async () => {
    const check = deferred<any>();
    signedIn();
    onMe = () => check.promise;
    broadcastEmergency.mockResolvedValue(SETUP_REFUSAL);
    await open();
    fireEvent.keyDown(lockdown(), { key: ' ' });
    await wait(1000);
    await act(async () => {
      check.resolve(res(200, UNFINISHED));
    });
    await flush();
    await wait(2000);
    await flush(10);
    expect(broadcastEmergency).toHaveBeenCalledTimes(1);
    expect(screen.getByText('FAILED')).toBeInTheDocument();
    expect(screen.getAllByText(/Your account isn’t set up yet/).length).toBeGreaterThan(0);
  });

  it('11.9 the confirmation a screen reader opened stays until it is answered', async () => {
    const check = deferred<any>();
    signedIn();
    onMe = () => check.promise;
    await open();
    fireEvent.click(lockdown());
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
    await act(async () => {
      check.resolve(res(200, UNFINISHED));
    });
    await flush();
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
    expect(setupStep()).toBeNull();
    fireEvent.click(screen.getByTestId('panic-confirm-cancel'));
    await wait(1000);
    expect(setupStep()).toBeInTheDocument();
    expect(broadcastEmergency).not.toHaveBeenCalled();
  });

  it('11.10 an account without emergency authority is told that first: setup would not give it any', async () => {
    const viewer = { ...UNFINISHED, canTriggerPanic: false };
    signedIn(viewer);
    onMe = () => res(200, viewer);
    await open();
    expect(screen.getByText(/No Trigger Authority/i)).toBeInTheDocument();
    expect(setupStep()).toBeNull();
  });

  it('11.11 a session that ended while the step was open goes to sign-in, never a form that cannot be saved', async () => {
    let alive = true;
    signedIn();
    onMe = () => (alive ? res(200, UNFINISHED) : res(401, { code: 'UNAUTHORIZED' }));
    onSetup = () => {
      alive = false;
      return res(401, { code: 'UNAUTHORIZED', message: 'Invalid or expired authentication token' });
    };
    await open();
    await choosePassword();
    expect(setupStep()).toBeNull();
    expect(screen.getByTestId('panic-sign-in')).toBeInTheDocument();
    expect(push).not.toHaveBeenCalled();
  });

  it('11.12 setup finished elsewhere: the save says so, and the buttons come back', async () => {
    let done = false;
    signedIn();
    onMe = () => res(200, done ? FINISHED : UNFINISHED);
    onSetup = () => {
      done = true;
      return res(403, { code: 'SETUP_NOT_REQUIRED', message: 'This account is already set up.' });
    };
    await open();
    await choosePassword();
    expect(setupStep()).toBeNull();
    expect(triggers()).toHaveLength(6);
  });

  it('11.13 coming back to the step asks again without losing what was typed, and it steps aside once it is out of date', async () => {
    signedIn();
    onMe = () => res(200, UNFINISHED);
    await open();
    const typed = () => (screen.getByLabelText('New password') as HTMLInputElement).value;
    fireEvent.change(screen.getByLabelText('New password'), { target: { value: 'half-typed' } });

    await comeBack();
    expect(typed()).toBe('half-typed');
    // No signal is not an answer.
    onMe = () => {
      throw new TypeError('offline');
    };
    await comeBack();
    expect(typed()).toBe('half-typed');

    // Finished in another tab, with "Keep me signed in": this tab's session is
    // over and the remembered one takes its place.
    onMe = (bearer) => (bearer === 'starter.jwt' ? res(401, {}) : res(200, FINISHED));
    onRefresh = () => refreshed('kept.jwt', FINISHED);
    await comeBack();
    expect(setupStep()).toBeNull();
    expect(triggers()).toHaveLength(6);
  });

  it('11.14 a screen reader gets the notice in the person’s language, also when that loads after the step', async () => {
    signedIn();
    onMe = () => res(200, UNFINISHED);
    const { rerender } = render(<MobilePanicPage />);
    await flush();
    const said = () => within(setupStep()!).getAllByRole('status')[0].textContent;
    expect(said()).toMatch(/^In an emergency right now/);
    try {
      __setTestLocale('es', es);
      rerender(<MobilePanicPage />);
      await flush();
      expect(said()).toMatch(/^Si hay una emergencia ahora mismo/);
    } finally {
      __setTestLocale('en');
    }
  });
});

// 2026-12-25 — a 403 has more than one reason. Every one of them used to be
// shown as "Your account no longer has emergency-trigger authority".
describe('12 — a refused alert says why it was refused', () => {
  const AUTHORITY = /no longer has emergency-trigger authority/;
  const NOT_SENT = /NOTIFY SECURITY MANUALLY now — your alert was NOT broadcast\./;

  /** Hold Lockdown and get `result` back; returns the reason line's text. */
  async function refusedWith(result: { error: string; code?: string }) {
    act(() => {
      useUIStore.setState({ token: 'tab.jwt', user: TEACHER as never });
    });
    broadcastEmergency.mockResolvedValue({ success: false, ...result });
    render(<MobilePanicPage />);
    await flush();
    await hold(lockdown());
    await flush(10);
    expect(screen.getByText('FAILED')).toBeInTheDocument();
    expect(broadcastEmergency).toHaveBeenCalledTimes(1);
    return screen.getByTestId('panic-error-reason').textContent ?? '';
  }

  // code + message exactly as the API answers them.
  it.each([
    ['an unconfirmed email', 'EMAIL_VERIFICATION_REQUIRED', 'Confirm your email address with the code we sent before using VenueOS.', /^Your email address isn’t confirmed yet\./],
    ['a location taken away', 'LOCATION_ACCESS_REVOKED', 'You no longer have access to this location. Switch to one of your locations.', /^You no longer have access to this location\./],
    ['an archived workspace', 'FORBIDDEN', 'This workspace is archived. Restore it before triggering emergency actions.', /^The server refused it: “This workspace is archived\. Restore it before triggering emergency actions\.”/],
    ['a screen out of reach', 'FORBIDDEN', 'You do not have permission to trigger emergency actions for this scope.', /^The server refused it: “You do not have permission to trigger emergency actions for this scope\.”/],
  ])('%s is named, and nothing claims the authority is gone', async (_name, code, message, expected) => {
    const reason = await refusedWith({ error: `Emergency broadcast failed: 403 — ${message}`, code });
    expect(reason).toMatch(expected);
    expect(reason).toMatch(NOT_SENT);
    expect(reason).not.toMatch(AUTHORITY);
    // Both ways on are still there.
    expect(screen.getByRole('button', { name: /Try Again/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Re-Login/i })).toBeInTheDocument();
  });

  it('the role check’s own refusal still says the authority is gone, in the words it always had', async () => {
    const reason = await refusedWith({
      error: "Emergency broadcast failed: 403 — You don't have permission to do this. Ask an administrator if you need access.",
      code: 'FORBIDDEN',
    });
    expect(reason).toBe(
      'Your account no longer has emergency-trigger authority. NOTIFY SECURITY MANUALLY now — your alert was NOT broadcast.',
    );
  });

  it('a 403 with nothing in it (a web filter in between) is not given a reason nobody stated', async () => {
    const reason = await refusedWith({ error: 'Emergency broadcast failed: 403' });
    expect(reason).toBe('The server refused it and gave no reason. NOTIFY SECURITY MANUALLY now — your alert was NOT broadcast.');
  });

  it('a ready phone whose sending is switched off says so, and that a sign-in sends', async () => {
    document.cookie = 'venueos_pm=1; Path=/';
    onPanic = (action) => {
      if (action === 'status') return res(200, { device: { id: 'pd-1', label: 'iPhone · Safari' }, user: TEACHER });
      if (action === 'trigger') return res(403, { ok: false, reason: 'unavailable' });
      if (action === 'active') return res(200, { alerts: [] });
      return res(200, TARGETS);
    };
    render(<MobilePanicPage />);
    await flush();
    await hold(lockdown());
    await flush(10);
    const reason = screen.getByTestId('panic-error-reason').textContent ?? '';
    expect(reason).toMatch(/^Sending from this phone without signing in isn’t available right now\. Sign in to send\./);
    expect(reason).toMatch(NOT_SENT);
    expect(reason).not.toMatch(AUTHORITY);
  });

  it.each([
    ['refused for one of these reasons names it', { error: 'All clear failed: 403', code: 'LOCATION_ACCESS_REVOKED' }, 'You no longer have access to this location.'],
    ['whose session has ended asks for a new sign-in', { error: 'All clear failed: 401' }, 'Please log in again.'],
  ])('an all-clear %s, and never says an alert was not sent', async (_name, answer, expected) => {
    const defaultActive = fetchActiveAlerts.getMockImplementation();
    (fetchActiveAlerts as jest.Mock).mockImplementation(async () => [{ ...LIVE_TENANT_ALERT, alertId: 'ovr_on' }]);
    // After the 401 the remembered session cannot be asked for either.
    onRefresh = () => {
      throw new TypeError('offline');
    };
    allClearEmergency.mockResolvedValue({ success: false, ...answer });
    try {
      act(() => {
        useUIStore.setState({ token: 'tab.jwt', user: TEACHER as never });
      });
      render(<MobilePanicPage />);
      await flush();
      fireEvent.click(screen.getByTestId('panic-active-alerts'));
      fireEvent.keyDown(screen.getByTestId('panic-hold-to-end'), { key: ' ' });
      await act(async () => {
        jest.advanceTimersByTime(3000);
      });
      await flush(10);
      const sheet = screen.getByTestId('panic-alerts-sheet');
      expect(sheet).toHaveTextContent('All-clear was NOT sent — the alert is still on screens.');
      expect(sheet).toHaveTextContent(expected);
      expect(sheet).not.toHaveTextContent(AUTHORITY);
      expect(sheet).not.toHaveTextContent(/your alert was NOT broadcast/);
    } finally {
      if (defaultActive) fetchActiveAlerts.mockImplementation(defaultActive);
      allClearEmergency.mockReset();
    }
  });
});

describe('2026-12-25 — "Practice with a drill" opens this page in DRILL, once', () => {
  /** What following the practice link does: the request, and the address that carries it. */
  const followPracticeLink = (now?: number) => {
    const key = newPracticeKey();
    askForPracticeOpen(key, now);
    window.history.replaceState(null, '', practiceHref('lincoln', key));
  };
  afterEach(() => window.history.replaceState(null, '', '/'));
  const modeOnPage = () => screen.getByTestId('emergency-mode-switch').getAttribute('data-mode');

  it('nobody asked for practice: the page opens in LIVE', async () => {
    onRefresh = () => refreshed('restored.jwt');
    render(<MobilePanicPage />);
    await flush();
    expect(modeOnPage()).toBe('live');
  });

  it('right after the practice link the page is in DRILL; the next time it opens it is in LIVE', async () => {
    onRefresh = () => refreshed('restored.jwt');
    followPracticeLink();
    const first = render(<MobilePanicPage />);
    await flush();
    expect(modeOnPage()).toBe('drill');
    for (const b of screen.getAllByRole('button', { name: /^Start .* drill/ })) expect(b).toBeInTheDocument();
    first.unmount();

    render(<MobilePanicPage />);
    await flush();
    expect(modeOnPage()).toBe('live');
  });

  it('a practice request more than a minute old is ignored: the page opens in LIVE', async () => {
    onRefresh = () => refreshed('restored.jwt');
    followPracticeLink(Date.now() - PRACTICE_HANDOFF_MS - 1);
    render(<MobilePanicPage />);
    await flush();
    expect(modeOnPage()).toBe('live');
    expect(screen.getByTestId('panic-practice-refused')).toHaveTextContent('This page is LIVE');
    // Gone as soon as the person has chosen.
    fireEvent.click(screen.getByTestId('emergency-mode-drill'));
    expect(screen.queryByTestId('panic-practice-refused')).toBeNull();
  });

  it('a request left behind by an earlier press of the link never turns a plain visit into a drill', async () => {
    onRefresh = () => refreshed('restored.jwt');
    askForPracticeOpen(newPracticeKey());
    render(<MobilePanicPage />);
    await flush();
    expect(modeOnPage()).toBe('live');
    expect(screen.queryByTestId('panic-practice-refused')).toBeNull();
  });

  it('a drill sent from a practice visit goes out as a drill, and the page is back in LIVE after it', async () => {
    onRefresh = () => refreshed('restored.jwt');
    broadcastEmergency.mockResolvedValue({ success: true, overrideId: 'ovr_practice' });
    followPracticeLink();
    render(<MobilePanicPage />);
    await flush();
    await hold(screen.getByRole('button', { name: /^Start Lockdown drill/i }));
    await flush(10);
    expect(broadcastEmergency).toHaveBeenCalledTimes(1);
    expect(broadcastEmergency.mock.calls[0][0]).toMatchObject({ type: 'lockdown', isDrill: true });
  });
});
