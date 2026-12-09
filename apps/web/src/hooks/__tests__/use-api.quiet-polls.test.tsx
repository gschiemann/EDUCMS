/**
 * Idle dashboard polling (2026-12-09).
 *
 * TanStack Query runs one interval timer per observer, so every component
 * that calls a polling hook adds its own poll of the same URL. An idle phone
 * on Playlists made about 20 requests a minute: the screens and groups reads
 * at 10s each (twice, with the always-mounted create wizard) plus one
 * tenant-status poll per shell component.
 *
 * - useTenantStatus({ poll: false }) reads the shared cache without a timer.
 * - useScreens / useScreenGroups accept a slower interval (the Playlists list).
 * - A closed (but mounted) consumer can pass enabled: false and adds nothing.
 */
import { act, render } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const apiFetch = jest.fn();
jest.mock('@/lib/api-client', () => ({
  apiFetch: (path: string) => apiFetch(path),
}));

import { SLOW_POLL_MS, useScreenGroups, useScreens, useTenantStatus } from '../use-api';

function calls(path: string) {
  return apiFetch.mock.calls.filter(([p]) => p === path).length;
}

function mount(children: React.ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const utils = render(<QueryClientProvider client={qc}>{children}</QueryClientProvider>);
  return { qc, ...utils };
}

// Step one second at a time so each fetch settles before the next tick (an
// interval tick that lands while a fetch is in flight is deduplicated).
async function advance(ms: number) {
  const steps = Math.max(1, Math.ceil(ms / 1000));
  for (let i = 0; i < steps; i++) {
    await act(async () => {
      jest.advanceTimersByTime(Math.min(1000, ms));
      await Promise.resolve();
    });
  }
}

beforeEach(() => {
  jest.useFakeTimers();
  apiFetch.mockReset();
  apiFetch.mockImplementation(async (path: string) => (path === '/tenants' ? { id: 't1' } : []));
});

afterEach(() => {
  jest.useRealTimers();
});

describe('tenant status: one poller in the shell, readers without timers', () => {
  function Poller() { useTenantStatus(); return null; }
  function Reader() { useTenantStatus({ poll: false }); return null; }

  it('a shell poller plus three readers polls once per interval', async () => {
    mount(<><Poller /><Reader /><Reader /><Reader /></>);
    await advance(0);
    const initial = calls('/tenants');
    expect(initial).toBe(1);
    await advance(SLOW_POLL_MS * 2);
    expect(calls('/tenants') - initial).toBe(2);
  });

  it('readers still see the polled data', async () => {
    let seen: unknown;
    function Probe() { seen = useTenantStatus({ poll: false }).data; return null; }
    mount(<><Poller /><Probe /></>);
    await advance(3000);
    expect(calls('/tenants')).toBe(1);
    expect(seen).toEqual({ id: 't1' });
  });
});

describe('screens and groups on the Playlists list', () => {
  function ListReads() {
    useScreens({ refetchInterval: SLOW_POLL_MS });
    useScreenGroups({ refetchInterval: SLOW_POLL_MS });
    return null;
  }
  function ClosedWizardReads() {
    useScreens({ enabled: false });
    useScreenGroups({ enabled: false });
    return null;
  }

  it('poll at the slow cadence, and a closed wizard adds no polls', async () => {
    mount(<><ListReads /><ClosedWizardReads /></>);
    await advance(0);
    expect(calls('/screens')).toBe(1);
    expect(calls('/screen-groups')).toBe(1);
    await advance(60_000);
    // 2 polls a minute each (was 6 each from the list, plus 6 each from the
    // always-mounted wizard).
    expect(calls('/screens')).toBe(3);
    expect(calls('/screen-groups')).toBe(3);
  });

  it('the default cadence elsewhere stays 10s', async () => {
    function Live() { useScreens(); return null; }
    mount(<Live />);
    await advance(0);
    await advance(30_000);
    expect(calls('/screens')).toBe(4);
  });
});
