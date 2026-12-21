/**
 * Single sign-on landing page — a token is used only by the browser that
 * started the sign-in.
 *
 * The visit to the identity provider ends with the API redirecting to
 * `/login/sso-complete#token=…`. A defect found in review: the page signed the
 * browser into WHATEVER token the address carried, so a link built by someone
 * else put the person who opened it inside that someone's organization, on
 * the real site, without a prompt — and everything they then uploaded or
 * typed landed there.
 *
 * The page now asks this origin whether this browser started a single
 * sign-on (`POST /api/session/sso-finish`, which reads and clears an HttpOnly
 * cookie set when the flow began) and uses the token only on a yes. Anything
 * else — no, an error, no answer — is a refusal.
 */
import { render, waitFor, act, screen } from '@testing-library/react';

const replace = jest.fn();
jest.mock('next/navigation', () => ({
  useRouter: () => ({ replace, push: jest.fn() }),
}));
jest.mock('@/lib/client-logger', () => ({
  clog: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

import SsoCompletePage from '../page';
import { useUIStore } from '@/store/ui-store';

const VICTIM = { id: 'admin-1', email: 'admin@northfield.example', role: 'DISTRICT_ADMIN', tenantId: 't-north', tenantSlug: 'northfield' };
const OTHER = { id: 'someone-9', email: 'owner@elsewhere.example', role: 'DISTRICT_ADMIN', tenantId: 't-else', tenantSlug: 'elsewhere' };
const REFUSED = 'This sign-in was not started in this browser, so it was not used. Start again from the sign-in page.';
const OTHER_ACCOUNT = 'This browser tab is already signed in to a different account. Sign out first, then sign in again.';

type Finish = 'started' | 'not-started' | 'error' | 'unreachable';
const calls: string[] = [];

function answers(finish: Finish, me: unknown = OTHER) {
  calls.length = 0;
  (global as unknown as { fetch: unknown }).fetch = jest.fn((url: string, init?: { headers?: Record<string, string> }) => {
    calls.push(String(url));
    if (String(url).includes('/api/session/sso-finish')) {
      expect(init?.headers?.['x-venueos-session']).toBe('1');
      if (finish === 'unreachable') return Promise.reject(new TypeError('offline'));
      if (finish === 'error') return Promise.resolve({ ok: false, status: 500, json: () => Promise.resolve({}) });
      return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ started: finish === 'started' }) });
    }
    return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(me) });
  });
}

beforeEach(() => {
  replace.mockReset();
  localStorage.clear();
  sessionStorage.clear();
  useUIStore.setState({ token: null, user: null });
  window.location.hash = '';
});

it('a token this browser never asked for is NOT used: no session, no dashboard, the token leaves the address', async () => {
  window.location.hash = '#token=someone.elses.token&tenant=elsewhere';
  answers('not-started');

  await act(async () => { render(<SsoCompletePage />); });

  expect(await screen.findByText(REFUSED)).toBeInTheDocument();
  expect(useUIStore.getState().token).toBeNull();
  expect(useUIStore.getState().user).toBeNull();
  expect(sessionStorage.getItem('edu_cms_token')).toBeNull();
  expect(replace).not.toHaveBeenCalled();
  expect(window.location.hash).toBe('');
  // The token is never even presented to the API.
  expect(calls.some((u) => u.includes('/auth/me'))).toBe(false);
});

it.each<Finish>(['error', 'unreachable'])('fails closed when the check cannot be made (%s)', async (finish) => {
  window.location.hash = '#token=someone.elses.token&tenant=elsewhere';
  answers(finish);

  await act(async () => { render(<SsoCompletePage />); });

  expect(await screen.findByText(REFUSED)).toBeInTheDocument();
  expect(useUIStore.getState().token).toBeNull();
  expect(replace).not.toHaveBeenCalled();
});

it('an unsolicited token never replaces the session this tab already holds', async () => {
  useUIStore.setState({ token: 'the.admins.token', user: VICTIM });
  window.location.hash = '#token=someone.elses.token&tenant=elsewhere';
  answers('not-started');

  await act(async () => { render(<SsoCompletePage />); });

  expect(await screen.findByText(REFUSED)).toBeInTheDocument();
  expect(useUIStore.getState().token).toBe('the.admins.token');
  expect(useUIStore.getState().user).toEqual(VICTIM);
});

it('even with a flow started, a tab signed in as someone else is not switched to another account', async () => {
  useUIStore.setState({ token: 'the.admins.token', user: VICTIM });
  window.location.hash = '#token=someone.elses.token&tenant=elsewhere';
  answers('started', OTHER);

  await act(async () => { render(<SsoCompletePage />); });

  expect(await screen.findByText(OTHER_ACCOUNT)).toBeInTheDocument();
  expect(useUIStore.getState().token).toBe('the.admins.token');
  expect(useUIStore.getState().user).toEqual(VICTIM);
  expect(replace).not.toHaveBeenCalled();
  expect(window.location.hash).toBe('');
});

it('the browser that started the sign-in is signed in as before', async () => {
  window.location.hash = '#token=my.own.token&tenant=northfield';
  answers('started', VICTIM);

  await act(async () => { render(<SsoCompletePage />); });

  await waitFor(() => { expect(replace).toHaveBeenCalledWith('/northfield/dashboard'); });
  expect(useUIStore.getState().token).toBe('my.own.token');
  // The flow is spent before the token is presented anywhere.
  expect(calls[0]).toContain('/api/session/sso-finish');
});

it('the same account signing in again in its own tab is let through', async () => {
  useUIStore.setState({ token: 'my.old.token', user: VICTIM });
  window.location.hash = '#token=my.new.token&tenant=northfield';
  answers('started', VICTIM);

  await act(async () => { render(<SsoCompletePage />); });

  await waitFor(() => { expect(replace).toHaveBeenCalledWith('/northfield/dashboard'); });
  expect(useUIStore.getState().token).toBe('my.new.token');
});
