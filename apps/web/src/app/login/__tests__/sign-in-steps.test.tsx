/**
 * Identifier-first sign-in — the page (2026-10-04).
 *
 * Owner: "the sign in seems so confusing, so many options… can't you just show
 * what's enabled for the user". These tests are the standard:
 *
 *   STEP 1   one field (the email) and Continue. Nothing else to decide.
 *   STEP 2   what applies to that email's DOMAIN — the password form, or a
 *            single sign-on button with the password one link away.
 *
 * and the four things that must not regress with it: the lookup can never
 * block a sign-in, the EULA click-through is exactly as binding as before for
 * a browser that has not accepted, the passkey autofill request never gets in
 * the way of anything, and the typed address stays out of the URL and out of
 * localStorage.
 *
 * The page talks to the API through the global `fetch`; it is mocked here and
 * asserted by exact URL + body. `@simplewebauthn/browser` is mocked because
 * jsdom has no authenticator.
 */
import { createHash, webcrypto } from 'crypto';
import { TextEncoder as NodeTextEncoder } from 'util';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';

const push = jest.fn();
const replace = jest.fn();
let search = '';
jest.mock('next/navigation', () => ({
  useRouter: () => ({ push, replace }),
  useSearchParams: () => new URLSearchParams(search),
}));

jest.mock('@/lib/client-logger', () => ({
  clog: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

const adoptRememberedSession = jest.fn();
jest.mock('@/lib/session-client', () => ({
  adoptRememberedSession: (...a: unknown[]) => adoptRememberedSession(...a),
  hasRememberMarker: () => false,
  refreshRememberedSession: () => Promise.resolve(false),
}));

const browserSupportsWebAuthn = jest.fn();
const browserSupportsWebAuthnAutofill = jest.fn();
const startAuthentication = jest.fn();
const cancelCeremony = jest.fn();
jest.mock('@simplewebauthn/browser', () => ({
  browserSupportsWebAuthn: (...a: unknown[]) => browserSupportsWebAuthn(...a),
  browserSupportsWebAuthnAutofill: (...a: unknown[]) => browserSupportsWebAuthnAutofill(...a),
  startAuthentication: (...a: unknown[]) => startAuthentication(...a),
  startRegistration: jest.fn(),
  platformAuthenticatorIsAvailable: () => Promise.resolve(false),
  WebAuthnAbortService: { cancelCeremony: (...a: unknown[]) => cancelCeremony(...a) },
}));

// jsdom cannot navigate; observe the one place the page leaves for the
// identity provider. Everything else in the module is the real thing.
const leaveForSingleSignOn = jest.fn();
jest.mock('@/lib/sign-in-steps', () => ({
  ...jest.requireActual('@/lib/sign-in-steps'),
  leaveForSingleSignOn: (...a: unknown[]) => leaveForSingleSignOn(...a),
}));

import LoginPage from '../page';
import { useUIStore } from '@/store/ui-store';
import { API_URL } from '@/lib/api-url';
import { markSignInFormAsked } from '@/lib/panic-auth';

// The email field's passkey autofill and the "Sign in with a passkey" button
// (PASSKEY_AUTOFILL_AND_SIGN_IN_BUTTONS, lib/passkey-sign-in-mode.ts) are OFF as
// shipped (the owner's choice, 2026-12-15: email, then passkey). This file keeps
// them off by default and the describes that cover them switch them on for
// their own tests; passkey-account-step.test.tsx pins the shipped value. The
// passkey step's prompt opening by itself is off here (not mocked = undefined).
let mockPasswordlessPasskey = false;
jest.mock('@/lib/passkey-sign-in-mode', () => ({
  get PASSKEY_AUTOFILL_AND_SIGN_IN_BUTTONS() { return mockPasswordlessPasskey; },
  // As shipped. The passkey step it adds is covered by passkey-first-step.test.tsx.
  PASSKEY_FIRST_ON_KNOWN_DEVICE: true,
}));
const withPasswordlessPasskey = () => {
  beforeEach(() => { mockPasswordlessPasskey = true; });
  afterEach(() => { mockPasswordlessPasskey = false; });
};


type Reply = { ok?: boolean; status?: number; body?: unknown; reject?: boolean; hang?: boolean };
type Call = { url: string; body: Record<string, unknown> };

function mockFetchByPath(routes: Record<string, Reply>): Call[] {
  const calls: Call[] = [];
  (global as unknown as { fetch: unknown }).fetch = jest.fn((url: string, init?: { body?: string }) => {
    calls.push({ url: String(url), body: init?.body ? (JSON.parse(init.body) as Record<string, unknown>) : {} });
    const key = Object.keys(routes).find((k) => String(url).endsWith(k));
    const r: Reply = key ? routes[key] : { ok: false, status: 404, body: {} };
    if (r.reject) return Promise.reject(new TypeError('Failed to fetch'));
    if (r.hang) return new Promise(() => undefined);
    return Promise.resolve({
      ok: r.ok ?? true,
      status: r.status ?? 200,
      json: () => Promise.resolve(r.body ?? {}),
    });
  });
  return calls;
}

const EULA_KEY = 'edu_cms_eula_accepted_v1.0';
const EULA_PENDING_KEY = 'venueos_eula_pending_v1.0';
const KEEP_KEY = 'venueos_keep_signed_in.v1';
/** The account's WebAuthn user handle, as the API mints it and an assertion reports it. */
const userHandle = (userId: string) => createHash('sha256').update(userId).digest('base64url');

// jsdom has neither WebCrypto's `subtle` nor TextEncoder; a real browser on a
// secure origin has both (`lib/keep-signed-in.ts` hashes the user id with them).
beforeAll(() => {
  Object.defineProperty(globalThis.crypto, 'subtle', { value: webcrypto.subtle, configurable: true });
  (globalThis as { TextEncoder?: unknown }).TextEncoder = NodeTextEncoder;
});
const SESSION = {
  access_token: 'tok-1',
  user: { id: 'u1', email: 'pat@elsewhere.example', role: 'SCHOOL_ADMIN', tenantSlug: 'lincoln', tenantId: 't1' },
};
const NO_SSO: Reply = { body: { password: true, sso: null } };
const SSO_GOOGLE: Reply = {
  body: { password: true, sso: { tenantSlug: 'northfield', provider: 'oidc', label: 'Google' } },
};
const optionsCalls = (calls: Call[]) => calls.filter((c) => c.url.endsWith('/auth/sign-in-options'));
const loginCalls = (calls: Call[]) => calls.filter((c) => c.url.endsWith('/auth/login'));

async function renderPage() {
  await act(async () => { render(<LoginPage />); });
}

async function continueWith(email: string) {
  fireEvent.change(screen.getByLabelText('Email'), { target: { value: email } });
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: /^Continue$/ }));
  });
}

// A finished sign-in records its "Keep me signed in" choice in the background
// (`completeLogin` → `rememberKeepSignedInChoice`, a WebCrypto digest, not
// awaited — the page is leaving). Under a loaded run that write could land in
// the NEXT test, after it seeded KEEP_KEY, and remove the handle it seeded:
// "…and keeps the account signed in when it last chose that" then saw
// rememberMe: false (seen 2026-12-11, about one run in two under memory
// pressure). Drain it before the next test starts.
afterEach(async () => {
  await act(async () => {
    for (let i = 0; i < 3; i += 1) {
      await webcrypto.subtle.digest('SHA-256', new Uint8Array(1));
      await new Promise((r) => setTimeout(r, 0));
    }
  });
});

beforeEach(() => {
  search = '';
  push.mockReset();
  replace.mockReset();
  leaveForSingleSignOn.mockReset();
  adoptRememberedSession.mockReset();
  adoptRememberedSession.mockResolvedValue(true);
  browserSupportsWebAuthn.mockReset();
  browserSupportsWebAuthn.mockReturnValue(true);
  browserSupportsWebAuthnAutofill.mockReset();
  browserSupportsWebAuthnAutofill.mockResolvedValue(false);
  startAuthentication.mockReset();
  cancelCeremony.mockReset();
  useUIStore.setState({ token: null, user: null });
  localStorage.clear();
  sessionStorage.clear();
  markSignInFormAsked(false);
  // A returning browser unless a test says otherwise.
  localStorage.setItem(EULA_KEY, 'yes');
});

// ───────────────────────────────────────────────────────────────────────
describe('STEP 1 — one field', () => {
  it('shows the email and Continue — and none of what used to crowd the page', async () => {
    mockFetchByPath({});
    await renderPage();

    const email = screen.getByLabelText('Email');
    expect(email).toHaveAttribute('type', 'email');
    // A plain username field: the browser is not asked to list passkeys here,
    // because a passkey comes after the password (lib/passkey-sign-in-mode.ts).
    expect(email).toHaveAttribute('autocomplete', 'username');
    expect(document.activeElement).toBe(email);
    expect(screen.getByRole('button', { name: /^Continue$/ })).toHaveAttribute('type', 'submit');
    expect(screen.getByRole('link', { name: 'Request info' })).toBeInTheDocument();

    expect(screen.queryByLabelText('Password')).not.toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Forgot password/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Sign in$/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /SSO|single sign-on/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/End User License Agreement/i)).not.toBeInTheDocument();
    // Exactly one submit control on the step.
    expect(document.querySelectorAll('button[type="submit"]')).toHaveLength(1);
  });

  it('first-time browser: step 1 is identical — no EULA checkbox, no passkey link', async () => {
    localStorage.removeItem(EULA_KEY);
    mockFetchByPath({});
    await renderPage();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /passkey/i })).not.toBeInTheDocument();
    // The card holds exactly one control to press.
    expect(document.querySelectorAll('.rounded-2xl button')).toHaveLength(1);
  });

  it('Continue with nothing typed asks nobody anything', async () => {
    const calls = mockFetchByPath({});
    await renderPage();
    await act(async () => { fireEvent.submit(screen.getByTestId('sign-in-step-email')); });
    // The only request is the "Sign in with a passkey" link's options,
    // fetched when step 1 renders so a tap can open Safari's sheet at once
    // (2026-10-11) — the same anonymous request for every visitor. Continue
    // itself asked nobody anything.
    expect(calls.filter((c) => !c.url.endsWith('/auth/passkeys/login/options'))).toHaveLength(0);
    expect(screen.getByLabelText('Email')).toBeInTheDocument();
  });

  it('Enter in the field is Continue', async () => {
    const calls = mockFetchByPath({ '/auth/sign-in-options': NO_SSO });
    await renderPage();
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'pat@elsewhere.example' } });
    await act(async () => { fireEvent.submit(screen.getByLabelText('Email').closest('form')!); });
    expect(optionsCalls(calls)).toHaveLength(1);
    expect(await screen.findByLabelText('Password')).toBeInTheDocument();
  });
});

// ───────────────────────────────────────────────────────────────────────
describe('STEP 2 — password', () => {
  it('asks the API about the address (normalised) and opens the password form', async () => {
    const calls = mockFetchByPath({ '/auth/sign-in-options': NO_SSO, '/auth/login': { body: SESSION } });
    await renderPage();
    await continueWith('  Pat@Elsewhere.Example ');

    expect(optionsCalls(calls)).toEqual([
      { url: `${API_URL}/auth/sign-in-options`, body: { email: 'pat@elsewhere.example' } },
    ]);

    const password = await screen.findByLabelText('Password');
    expect(password).toHaveAttribute('autocomplete', 'current-password');
    expect(document.activeElement).toBe(password);
    // The address, read-only, with the way back.
    expect(screen.getByTestId('sign-in-email')).toHaveTextContent('pat@elsewhere.example');
    expect(screen.queryByLabelText('Email')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Change email address' })).toHaveTextContent('Change');
    expect(screen.getByRole('checkbox', { name: 'Keep me signed in' })).not.toBeChecked();
    expect(screen.getByRole('link', { name: 'Forgot password?' })).toHaveAttribute('href', '/reset-password/request');
    // One primary action; step 1's extras are gone.
    expect(document.querySelectorAll('button[type="submit"]')).toHaveLength(1);
    expect(screen.getByRole('button', { name: /^Sign in$/ })).toHaveAttribute('type', 'submit');
    expect(screen.queryByRole('link', { name: 'Request info' })).not.toBeInTheDocument();
    // The change is announced politely.
    expect(screen.getByTestId('sign-in-step-announcement')).toHaveAttribute('aria-live', 'polite');
    expect(screen.getByTestId('sign-in-step-announcement')).toHaveTextContent(
      'Enter the password for pat@elsewhere.example.',
    );

    fireEvent.change(password, { target: { value: 'hunter2hunter2' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^Sign in$/ })); });

    await waitFor(() => { expect(useUIStore.getState().token).toBe('tok-1'); });
    expect(loginCalls(calls)).toEqual([
      {
        url: `${API_URL}/auth/login`,
        body: { email: 'pat@elsewhere.example', password: 'hunter2hunter2', rememberMe: false },
      },
    ]);
    expect(push).toHaveBeenCalledWith('/lincoln/dashboard');
  });

  it('"Keep me signed in" starts unticked every visit, and a finished sign-in remembers the choice for THAT account', async () => {
    // Even on a browser where someone chose it before.
    localStorage.setItem(KEEP_KEY, JSON.stringify([userHandle('someone-else')]));
    const calls = mockFetchByPath({ '/auth/sign-in-options': NO_SSO, '/auth/login': { body: SESSION } });
    await renderPage();
    await continueWith('pat@elsewhere.example');
    fireEvent.change(await screen.findByLabelText('Password'), { target: { value: 'hunter2hunter2' } });
    const keep = screen.getByRole('checkbox', { name: 'Keep me signed in' });
    expect(keep).not.toBeChecked();
    fireEvent.click(keep);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^Sign in$/ })); });

    await waitFor(() => { expect(useUIStore.getState().token).toBe('tok-1'); });
    expect(loginCalls(calls)[0].body.rememberMe).toBe(true);
    expect(adoptRememberedSession).toHaveBeenCalledWith('tok-1');
    await waitFor(() => {
      expect(JSON.parse(localStorage.getItem(KEEP_KEY) as string)).toEqual([
        userHandle('u1'),
        userHandle('someone-else'),
      ]);
    });
    // A hash of the id — never the id or the address.
    expect(localStorage.getItem(KEEP_KEY)).not.toContain('pat@');
  });

  it('signing in with the box left unticked forgets that account\'s earlier choice', async () => {
    localStorage.setItem(KEEP_KEY, JSON.stringify([userHandle('u1')]));
    mockFetchByPath({ '/auth/sign-in-options': NO_SSO, '/auth/login': { body: SESSION } });
    await renderPage();
    await continueWith('pat@elsewhere.example');
    fireEvent.change(await screen.findByLabelText('Password'), { target: { value: 'hunter2hunter2' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^Sign in$/ })); });
    await waitFor(() => { expect(useUIStore.getState().token).toBe('tok-1'); });
    await waitFor(() => { expect(localStorage.getItem(KEEP_KEY)).toBeNull(); });
    expect(adoptRememberedSession).not.toHaveBeenCalled();
  });

  it('a wrong password is announced (role="alert") and stays on the password step', async () => {
    mockFetchByPath({
      '/auth/sign-in-options': NO_SSO,
      '/auth/login': { ok: false, status: 401, body: { code: 'AUTH_INVALID_CREDENTIALS', message: 'Invalid credentials' } },
    });
    await renderPage();
    await continueWith('pat@elsewhere.example');
    fireEvent.change(await screen.findByLabelText('Password'), { target: { value: 'nope-nope' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^Sign in$/ })); });

    expect(await screen.findByRole('alert')).toHaveTextContent('Invalid credentials');
    expect(screen.getByLabelText('Password')).toBeInTheDocument();
    expect(useUIStore.getState().token).toBeNull();
  });

  it('"Forgot password?" carries the address to the reset page — through sessionStorage, not the URL', async () => {
    mockFetchByPath({ '/auth/sign-in-options': NO_SSO });
    await renderPage();
    await continueWith('pat@elsewhere.example');
    const link = await screen.findByRole('link', { name: 'Forgot password?' });
    expect(link.getAttribute('href')).not.toContain('pat');
    fireEvent.click(link);
    expect(sessionStorage.getItem('venueos_reset_email')).toBe('pat@elsewhere.example');
  });

  it('"Change" returns to step 1 with the address still in the field, and the password gone', async () => {
    mockFetchByPath({ '/auth/sign-in-options': NO_SSO });
    await renderPage();
    await continueWith('pat@elsewhere.example');
    fireEvent.change(await screen.findByLabelText('Password'), { target: { value: 'typed-then-left' } });

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Change email address' })); });

    const email = screen.getByLabelText('Email');
    expect(email).toHaveValue('pat@elsewhere.example');
    expect(document.activeElement).toBe(email);
    expect(screen.queryByLabelText('Password')).not.toBeInTheDocument();

    // …and going forward again starts with an empty password.
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^Continue$/ })); });
    expect(await screen.findByLabelText('Password')).toHaveValue('');
  });

  it("the browser's Back returns to step 1 — one history entry, no URL change", async () => {
    mockFetchByPath({ '/auth/sign-in-options': NO_SSO });
    const pushState = jest.spyOn(window.history, 'pushState');
    try {
      await renderPage();
      expect(pushState).not.toHaveBeenCalled();
      await continueWith('pat@elsewhere.example');
      await screen.findByLabelText('Password');
      expect(pushState).toHaveBeenCalledTimes(1);
      // (state, unused) — no third argument: the URL is not touched.
      expect(pushState.mock.calls[0]).toHaveLength(2);

      act(() => { window.dispatchEvent(new PopStateEvent('popstate', { state: null })); });
      expect(screen.getByLabelText('Email')).toHaveValue('pat@elsewhere.example');
      expect(screen.queryByLabelText('Password')).not.toBeInTheDocument();
    } finally {
      pushState.mockRestore();
    }
  });

  // "Change" drops step 2's entry with history.back(), whose popstate arrives
  // LATER. A Continue that reached step 2 first had its new entry undone by
  // that traversal, and the next Back left the page (the e2e "Change and Back"
  // test lost this race in both engines).
  it("Change, then a Continue faster than Change's own Back: step 2 keeps its entry and Back still returns to step 1", async () => {
    mockFetchByPath({ '/auth/sign-in-options': NO_SSO });
    const pushState = jest.spyOn(window.history, 'pushState');
    const back = jest.spyOn(window.history, 'back').mockImplementation(() => undefined);
    try {
      await renderPage();
      await continueWith('pat@elsewhere.example');
      await screen.findByLabelText('Password');
      expect(pushState).toHaveBeenCalledTimes(1);

      await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Change email address' })); });
      expect(back).toHaveBeenCalledTimes(1);
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^Continue$/ })); });
      await screen.findByLabelText('Password');
      // Change's traversal has not landed: no entry yet, so it cannot be undone.
      expect(pushState).toHaveBeenCalledTimes(1);

      // It lands now — not the person's Back: step 2 stays and takes its entry.
      act(() => { window.dispatchEvent(new PopStateEvent('popstate', { state: null })); });
      expect(screen.getByLabelText('Password')).toBeInTheDocument();
      expect(pushState).toHaveBeenCalledTimes(2);

      // The person's Back returns to step 1 with the address kept.
      act(() => { window.dispatchEvent(new PopStateEvent('popstate', { state: null })); });
      expect(screen.getByLabelText('Email')).toHaveValue('pat@elsewhere.example');
      expect(screen.queryByLabelText('Password')).not.toBeInTheDocument();
    } finally {
      pushState.mockRestore();
      back.mockRestore();
    }
  });
});

// ───────────────────────────────────────────────────────────────────────
describe('STEP 2 — single sign-on, decided by the domain alone', () => {
  it('names the provider, starts SSO at the API, and keeps the password one link away', async () => {
    const calls = mockFetchByPath({ '/auth/sign-in-options': SSO_GOOGLE });
    await renderPage();
    await continueWith('teacher@northfield.example');

    const sso = await screen.findByRole('button', { name: 'Continue with Google' });
    expect(sso).toHaveAttribute('type', 'submit');
    expect(document.activeElement).toBe(sso);
    expect(document.querySelectorAll('button[type="submit"]')).toHaveLength(1);
    expect(screen.queryByLabelText('Password')).not.toBeInTheDocument();
    expect(screen.getByTestId('sign-in-email')).toHaveTextContent('teacher@northfield.example');
    expect(screen.getByTestId('sign-in-step-announcement')).toHaveTextContent(
      'Single sign-on is available for teacher@northfield.example.',
    );

    await act(async () => { fireEvent.click(sso); });
    expect(leaveForSingleSignOn).toHaveBeenCalledWith(`${API_URL}/auth/sso/northfield/oidc/login`);
    expect(loginCalls(calls)).toHaveLength(0);
  });

  it('a provider the server cannot name gets the plain wording', async () => {
    mockFetchByPath({
      '/auth/sign-in-options': { body: { password: true, sso: { tenantSlug: 'northfield', provider: 'saml', label: null } } },
    });
    await renderPage();
    await continueWith('teacher@northfield.example');
    const sso = await screen.findByRole('button', { name: 'Continue with single sign-on' });
    await act(async () => { fireEvent.click(sso); });
    expect(leaveForSingleSignOn).toHaveBeenCalledWith(`${API_URL}/auth/sso/northfield/saml/login`);
  });

  it('"Use a password instead" reveals the password form, which signs in as usual', async () => {
    const calls = mockFetchByPath({ '/auth/sign-in-options': SSO_GOOGLE, '/auth/login': { body: SESSION } });
    await renderPage();
    await continueWith('teacher@northfield.example');
    await act(async () => {
      fireEvent.click(await screen.findByRole('button', { name: 'Use a password instead' }));
    });

    const password = screen.getByLabelText('Password');
    expect(document.activeElement).toBe(password);
    // Still one primary action.
    expect(screen.queryByRole('button', { name: /Continue with/ })).not.toBeInTheDocument();
    expect(document.querySelectorAll('button[type="submit"]')).toHaveLength(1);

    fireEvent.change(password, { target: { value: 'hunter2hunter2' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^Sign in$/ })); });
    await waitFor(() => { expect(useUIStore.getState().token).toBe('tok-1'); });
    expect(loginCalls(calls)[0].body.email).toBe('teacher@northfield.example');
    expect(leaveForSingleSignOn).not.toHaveBeenCalled();
  });

  it('an organization that does not allow a password: single sign-on only, no link to a form that cannot work', async () => {
    mockFetchByPath({
      '/auth/sign-in-options': {
        body: { password: false, sso: { tenantSlug: 'northfield', provider: 'oidc', label: 'Google' } },
      },
    });
    await renderPage();
    await continueWith('teacher@northfield.example');
    await screen.findByRole('button', { name: 'Continue with Google' });
    expect(screen.queryByRole('button', { name: 'Use a password instead' })).not.toBeInTheDocument();
    // "Change" is still the way back.
    expect(screen.getByRole('button', { name: 'Change email address' })).toBeInTheDocument();
  });

  it('an answer that is not the documented shape is "no single sign-on", not a broken step', async () => {
    mockFetchByPath({
      '/auth/sign-in-options': { body: { password: true, sso: { tenantSlug: '../../evil', provider: 'oidc' } } },
    });
    await renderPage();
    await continueWith('teacher@northfield.example');
    expect(await screen.findByLabelText('Password')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Continue with/ })).not.toBeInTheDocument();
  });
});

// ───────────────────────────────────────────────────────────────────────
describe('the lookup can never block a sign-in', () => {
  it.each<[string, Reply]>([
    ['a network failure', { reject: true }],
    ['a 500', { ok: false, status: 500 }],
    ['a 429 from the throttle', { ok: false, status: 429 }],
    ['an API that predates the endpoint (404)', { ok: false, status: 404 }],
  ])('%s → the password form', async (_name, reply) => {
    const calls = mockFetchByPath({ '/auth/sign-in-options': reply, '/auth/login': { body: SESSION } });
    await renderPage();
    await continueWith('pat@elsewhere.example');

    const password = await screen.findByLabelText('Password');
    // Nothing red: the operator did nothing wrong.
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    fireEvent.change(password, { target: { value: 'hunter2hunter2' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^Sign in$/ })); });
    await waitFor(() => { expect(useUIStore.getState().token).toBe('tok-1'); });
    expect(loginCalls(calls)).toHaveLength(1);
  });

  it('a lookup that never answers gives way to the password form after 3 seconds', async () => {
    jest.useFakeTimers();
    try {
      mockFetchByPath({ '/auth/sign-in-options': { hang: true } });
      await renderPage();
      await continueWith('pat@elsewhere.example');

      // Waiting: still step 1, Continue busy, nothing to type a password into
      // — and nothing on the page jumps (the field keeps focus, the line
      // under the card stays).
      expect(screen.getByRole('button', { name: /^Continue$/ })).toBeDisabled();
      expect(screen.queryByLabelText('Password')).not.toBeInTheDocument();
      expect(screen.getByLabelText('Email')).not.toHaveAttribute('readonly');
      expect(document.activeElement).toBe(screen.getByLabelText('Email'));
      expect(screen.getByRole('link', { name: 'Request info' })).toBeInTheDocument();
      // Edits are ignored while it is in flight: the answer is for THIS address.
      fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'someone.else@elsewhere.example' } });
      expect(screen.getByLabelText('Email')).toHaveValue('pat@elsewhere.example');

      await act(async () => { await jest.advanceTimersByTimeAsync(2_999); });
      expect(screen.queryByLabelText('Password')).not.toBeInTheDocument();
      await act(async () => { await jest.advanceTimersByTimeAsync(1); });
      expect(screen.getByLabelText('Password')).toBeInTheDocument();
    } finally {
      jest.useRealTimers();
    }
  });
});

// ───────────────────────────────────────────────────────────────────────
describe('NOT AN ORACLE — step 2 is the same for any address at a domain', () => {
  it('two different addresses at one domain render byte-identical step 2 (apart from the address itself)', async () => {
    const stepTwo = async (email: string) => {
      mockFetchByPath({ '/auth/sign-in-options': NO_SSO });
      const { container, unmount } = render(<LoginPage />);
      await act(async () => { await Promise.resolve(); });
      await continueWith(email);
      await screen.findByLabelText('Password');
      const html = container.querySelector('.rounded-2xl')!.innerHTML.split(email).join('<EMAIL>');
      unmount();
      return html;
    };
    const known = await stepTwo('real.admin@elsewhere.example');
    const unknown = await stepTwo('nobody-000@elsewhere.example');
    expect(unknown).toBe(known);
  });

  it('sends the lookup nothing but the address', async () => {
    const calls = mockFetchByPath({ '/auth/sign-in-options': NO_SSO });
    await renderPage();
    await continueWith('pat@elsewhere.example');
    await screen.findByLabelText('Password');
    expect(Object.keys(optionsCalls(calls)[0].body)).toEqual(['email']);
  });
});

// ───────────────────────────────────────────────────────────────────────
describe('the address stays in memory', () => {
  it('no field on either step has a `name` — a submit that beats hydration must carry nothing into the URL', async () => {
    // A form submitted before React hydrates is a NATIVE GET to this URL, and
    // a GET serialises every NAMED control into the query string. Unnamed
    // fields are how a typed address (or password) can never end up in the
    // address bar, the history or a server log that way.
    mockFetchByPath({ '/auth/sign-in-options': NO_SSO });
    localStorage.removeItem(EULA_KEY);
    await renderPage();
    const named = () => Array.from(document.querySelectorAll('form input[name], form button[name]'));
    expect(named()).toEqual([]);
    expect(screen.getByTestId('sign-in-step-email')).not.toHaveAttribute('action');
    await continueWith('pat@elsewhere.example');
    await screen.findByLabelText('Password');
    expect(named()).toEqual([]);
    expect(screen.getByTestId('sign-in-step-password')).not.toHaveAttribute('action');
  });

  it('is never written to the URL or to localStorage on the way to step 2', async () => {
    mockFetchByPath({ '/auth/sign-in-options': NO_SSO });
    const before = window.location.href;
    await renderPage();
    await continueWith('pat@elsewhere.example');
    await screen.findByLabelText('Password');

    expect(window.location.href).toBe(before);
    const stored = Object.keys(localStorage).map((k) => `${k}=${localStorage.getItem(k)}`).join('\n');
    expect(stored).not.toContain('pat@elsewhere.example');
    expect(sessionStorage.length).toBe(0);
  });
});

// ───────────────────────────────────────────────────────────────────────
describe('EULA — as binding as before for a new browser, not repeated for a returning one', () => {
  it('FIRST TIME: the checkbox is on step 2, unticked, and nothing signs in without it', async () => {
    localStorage.removeItem(EULA_KEY);
    const calls = mockFetchByPath({ '/auth/sign-in-options': NO_SSO, '/auth/login': { body: SESSION } });
    await renderPage();
    await continueWith('pat@elsewhere.example');
    fireEvent.change(await screen.findByLabelText('Password'), { target: { value: 'hunter2hunter2' } });

    const box = screen.getByRole('checkbox', { name: /End User License Agreement/i });
    expect(box).not.toBeChecked();
    // LOCK 1 — the browser itself will not submit the form without it.
    expect(box).toBeRequired();
    expect(screen.queryByTestId('eula-accepted-note')).not.toBeInTheDocument();

    // Pressing the button (the browser validates, the form does not submit):
    // OUR message, announced — not the browser's bubble, and not silence.
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^Sign in$/ })); });
    expect(await screen.findByRole('alert')).toHaveTextContent(/must accept the End User License Agreement/i);
    expect(loginCalls(calls)).toHaveLength(0);
    expect(localStorage.getItem(EULA_KEY)).toBeNull();

    // Ticking it clears the message…
    fireEvent.click(box);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    // …and the sign-in goes through.
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^Sign in$/ })); });
    await waitFor(() => { expect(useUIStore.getState().token).toBe('tok-1'); });
    expect(loginCalls(calls)).toHaveLength(1);
    // Recorded only once the sign-in actually finished — the same three keys as ever.
    expect(localStorage.getItem(EULA_KEY)).toBe('yes');
    expect(localStorage.getItem(`${EULA_KEY}_by`)).toBe('pat@elsewhere.example');
    expect(localStorage.getItem(`${EULA_KEY}_at`)).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it('FIRST TIME: LOCK 2 — a submit that gets past the browser is still refused by the handler', async () => {
    localStorage.removeItem(EULA_KEY);
    const calls = mockFetchByPath({ '/auth/sign-in-options': NO_SSO, '/auth/login': { body: SESSION } });
    await renderPage();
    await continueWith('pat@elsewhere.example');
    fireEvent.change(await screen.findByLabelText('Password'), { target: { value: 'hunter2hunter2' } });

    // `fireEvent.submit` dispatches the submit event directly — no constraint
    // validation — which is what a script or a `novalidate` form would do.
    await act(async () => { fireEvent.submit(screen.getByTestId('sign-in-step-password')); });
    expect(await screen.findByRole('alert')).toHaveTextContent(/must accept the End User License Agreement/i);
    expect(loginCalls(calls)).toHaveLength(0);
    expect(useUIStore.getState().token).toBeNull();
  });

  it('FIRST TIME: a failed sign-in records no acceptance', async () => {
    localStorage.removeItem(EULA_KEY);
    mockFetchByPath({
      '/auth/sign-in-options': NO_SSO,
      '/auth/login': { ok: false, status: 401, body: { message: 'Invalid credentials' } },
    });
    await renderPage();
    await continueWith('pat@elsewhere.example');
    fireEvent.change(await screen.findByLabelText('Password'), { target: { value: 'wrong-wrong' } });
    fireEvent.click(screen.getByRole('checkbox', { name: /End User License Agreement/i }));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^Sign in$/ })); });
    await screen.findByRole('alert');
    expect(localStorage.getItem(EULA_KEY)).toBeNull();
  });

  it('FIRST TIME, single sign-on: the same checkbox gates leaving for the provider', async () => {
    localStorage.removeItem(EULA_KEY);
    mockFetchByPath({ '/auth/sign-in-options': SSO_GOOGLE });
    await renderPage();
    await continueWith('teacher@northfield.example');
    const sso = await screen.findByRole('button', { name: 'Continue with Google' });
    const eula = screen.getByRole('checkbox', { name: /End User License Agreement/i });
    expect(eula).toBeRequired();
    // The step's first field: it takes the focus (there is nothing to type here).
    expect(document.activeElement).toBe(eula);

    await act(async () => { fireEvent.click(sso); });
    expect(await screen.findByRole('alert')).toHaveTextContent(/must accept the End User License Agreement/i);
    expect(leaveForSingleSignOn).not.toHaveBeenCalled();
    // The handler's own lock, for a submit that gets past the browser.
    await act(async () => { fireEvent.submit(screen.getByTestId('sign-in-step-sso')); });
    expect(leaveForSingleSignOn).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(EULA_PENDING_KEY)).toBeNull();

    fireEvent.click(screen.getByRole('checkbox', { name: /End User License Agreement/i }));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Continue with Google' })); });
    expect(leaveForSingleSignOn).toHaveBeenCalledTimes(1);
    // The sign-in has NOT finished yet — it finishes on /login/sso-complete,
    // after the identity provider. The tick is parked for that page; nothing
    // is recorded here.
    expect(sessionStorage.getItem(EULA_PENDING_KEY)).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(localStorage.getItem(EULA_KEY)).toBeNull();
  });

  it('RETURNING, single sign-on: nothing to park — the quiet line, and straight on', async () => {
    mockFetchByPath({ '/auth/sign-in-options': SSO_GOOGLE });
    await renderPage();
    await continueWith('teacher@northfield.example');
    const sso = await screen.findByRole('button', { name: 'Continue with Google' });
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(screen.getByTestId('eula-accepted-note')).toBeInTheDocument();
    await act(async () => { fireEvent.click(sso); });
    expect(leaveForSingleSignOn).toHaveBeenCalledTimes(1);
    expect(sessionStorage.getItem(EULA_PENDING_KEY)).toBeNull();
  });

  it('a tick parked by a single sign-on that never finished is dropped on the next visit', async () => {
    localStorage.removeItem(EULA_KEY);
    sessionStorage.setItem(EULA_PENDING_KEY, '2026-10-04T12:00:00.000Z');
    mockFetchByPath({});
    await renderPage();
    expect(sessionStorage.getItem(EULA_PENDING_KEY)).toBeNull();
  });

  it('RETURNING: no checkbox at all — one quiet line with the link, under the button', async () => {
    const calls = mockFetchByPath({ '/auth/sign-in-options': NO_SSO, '/auth/login': { body: SESSION } });
    await renderPage();
    await continueWith('pat@elsewhere.example');
    await screen.findByLabelText('Password');

    expect(screen.queryByRole('checkbox', { name: /End User License Agreement/i })).not.toBeInTheDocument();
    const note = screen.getByTestId('eula-accepted-note');
    // (The link inside the sentence is asserted in the browser — the jest
    // next-intl stub renders rich text without its tag handlers.)
    expect(note).toHaveTextContent('You agreed to the End User License Agreement on this device.');
    const button = screen.getByRole('button', { name: /^Sign in$/ });
    expect(button.compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'hunter2hunter2' } });
    await act(async () => { fireEvent.click(button); });
    await waitFor(() => { expect(loginCalls(calls)).toHaveLength(1); });
  });

  it('a different EULA version on this browser is not an acceptance', async () => {
    localStorage.clear();
    localStorage.setItem('edu_cms_eula_accepted_v0.9', 'yes');
    mockFetchByPath({ '/auth/sign-in-options': NO_SSO });
    await renderPage();
    await continueWith('pat@elsewhere.example');
    await screen.findByLabelText('Password');
    expect(screen.getByRole('checkbox', { name: /End User License Agreement/i })).not.toBeChecked();
  });
});

// ───────────────────────────────────────────────────────────────────────
describe('passkeys — from the email field, never in the way', () => {
  withPasswordlessPasskey();
  const GET_OPTIONS = { challenge: 'Y2hhbGw', rpId: 'venue-os.app' };
  // A discoverable credential's assertion names its account by user handle.
  const ASSERTION = { id: 'cred-1', rawId: 'cred-1', type: 'public-key', response: { userHandle: userHandle('u1') } };
  const passkeyOptionCalls = (calls: Call[]) => calls.filter((c) => c.url.endsWith('/auth/passkeys/login/options'));

  /** A conditional request that stays pending until the test settles it. */
  function pendingAutofill() {
    let resolve!: (v: unknown) => void;
    let reject!: (e: unknown) => void;
    startAuthentication.mockImplementation(
      () => new Promise((res, rej) => { resolve = res; reject = rej; }),
    );
    return { pick: (v: unknown) => resolve(v), abort: () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })) };
  }

  it('where the browser has passkey autofill: a pending conditional request AND the passkey button — for ONE options request', async () => {
    browserSupportsWebAuthnAutofill.mockResolvedValue(true);
    pendingAutofill();
    const calls = mockFetchByPath({
      '/auth/passkeys/login/options': { body: { options: GET_OPTIONS, challengeId: 'ch-1' } },
    });
    await renderPage();

    await waitFor(() => { expect(startAuthentication).toHaveBeenCalledTimes(1); });
    // The discoverable request — no email, so it cannot say who has a passkey.
    expect(passkeyOptionCalls(calls)).toEqual([{ url: `${API_URL}/auth/passkeys/login/options`, body: {} }]);
    expect(startAuthentication).toHaveBeenCalledWith({ optionsJSON: GET_OPTIONS, useBrowserAutofill: true });
    // 2026-11-11 — the button is there too: on a phone the autofill is a
    // suggestion above the keyboard that people do not see. It rides the
    // autofill's own options, so the page still asked the server once.
    expect(screen.getByRole('button', { name: 'Sign in with a passkey' })).toBeInTheDocument();
    expect(passkeyOptionCalls(calls)).toHaveLength(1);
    // Nothing was submitted on anyone's behalf.
    expect(calls.some((c) => c.url.endsWith('/auth/passkeys/login/verify'))).toBe(false);
    expect(useUIStore.getState().token).toBeNull();
  });

  it('picking a passkey from the autofill signs in — a normal session unless THIS account chose otherwise', async () => {
    browserSupportsWebAuthnAutofill.mockResolvedValue(true);
    // Someone ELSE ticked "Keep me signed in" on this browser. Not this account.
    localStorage.setItem(KEEP_KEY, JSON.stringify([userHandle('someone-else')]));
    const autofill = pendingAutofill();
    const calls = mockFetchByPath({
      '/auth/passkeys/login/options': { body: { options: GET_OPTIONS, challengeId: 'ch-1' } },
      '/auth/passkeys/login/verify': { body: SESSION },
    });
    await renderPage();
    await waitFor(() => { expect(startAuthentication).toHaveBeenCalledTimes(1); });
    await act(async () => { autofill.pick(ASSERTION); });

    await waitFor(() => { expect(useUIStore.getState().token).toBe('tok-1'); });
    const verify = calls.find((c) => c.url.endsWith('/auth/passkeys/login/verify'))!;
    expect(verify.body).toEqual({ challengeId: 'ch-1', response: ASSERTION, rememberMe: false });
    expect(adoptRememberedSession).not.toHaveBeenCalled();
    expect(push).toHaveBeenCalledWith('/lincoln/dashboard');
    // The session exists — the autofill request is not armed again on the way out.
    expect(startAuthentication).toHaveBeenCalledTimes(1);
  });

  it('…and keeps the account signed in when it last chose that on this browser', async () => {
    browserSupportsWebAuthnAutofill.mockResolvedValue(true);
    localStorage.setItem(KEEP_KEY, JSON.stringify([userHandle('u1')]));
    const autofill = pendingAutofill();
    const calls = mockFetchByPath({
      '/auth/passkeys/login/options': { body: { options: GET_OPTIONS, challengeId: 'ch-1' } },
      '/auth/passkeys/login/verify': { body: SESSION },
    });
    await renderPage();
    await waitFor(() => { expect(startAuthentication).toHaveBeenCalledTimes(1); });

    await act(async () => { autofill.pick(ASSERTION); });

    await waitFor(() => { expect(useUIStore.getState().token).toBe('tok-1'); });
    const verify = calls.find((c) => c.url.endsWith('/auth/passkeys/login/verify'))!;
    expect(verify.body).toEqual({ challengeId: 'ch-1', response: ASSERTION, rememberMe: true });
    expect(adoptRememberedSession).toHaveBeenCalledWith('tok-1');
    expect(push).toHaveBeenCalledWith('/lincoln/dashboard');
    // No email was ever typed, and no lookup was made.
    expect(optionsCalls(calls)).toHaveLength(0);
  });

  it('a password sign-in after a passkey attempt follows the CHECKBOX, not the passkey\'s remembered choice', async () => {
    browserSupportsWebAuthnAutofill.mockResolvedValue(true);
    localStorage.setItem(KEEP_KEY, JSON.stringify([userHandle('u1')]));
    const autofill = pendingAutofill();
    const calls = mockFetchByPath({
      '/auth/passkeys/login/options': { body: { options: GET_OPTIONS, challengeId: 'ch-1' } },
      '/auth/passkeys/login/verify': { ok: false, status: 401, body: { code: 'PASSKEY_VERIFICATION_FAILED' } },
      '/auth/sign-in-options': NO_SSO,
      '/auth/login': { body: SESSION },
    });
    await renderPage();
    await waitFor(() => { expect(startAuthentication).toHaveBeenCalledTimes(1); });
    await act(async () => { autofill.pick(ASSERTION); });
    await screen.findByRole('alert');

    await continueWith('pat@elsewhere.example');
    fireEvent.change(await screen.findByLabelText('Password'), { target: { value: 'hunter2hunter2' } });
    expect(screen.getByRole('checkbox', { name: 'Keep me signed in' })).not.toBeChecked();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^Sign in$/ })); });
    await waitFor(() => { expect(useUIStore.getState().token).toBe('tok-1'); });
    expect(loginCalls(calls)[0].body.rememberMe).toBe(false);
    expect(adoptRememberedSession).not.toHaveBeenCalled();
  });

  it('Continue ABORTS the pending request — it must never sit in front of a later ceremony', async () => {
    browserSupportsWebAuthnAutofill.mockResolvedValue(true);
    pendingAutofill();
    const calls = mockFetchByPath({
      '/auth/passkeys/login/options': { body: { options: GET_OPTIONS, challengeId: 'ch-1' } },
      '/auth/sign-in-options': NO_SSO,
    });
    await renderPage();
    await waitFor(() => { expect(startAuthentication).toHaveBeenCalledTimes(1); });
    expect(cancelCeremony).not.toHaveBeenCalled();

    await continueWith('pat@elsewhere.example');
    await screen.findByLabelText('Password');
    expect(cancelCeremony).toHaveBeenCalledTimes(1);
    // …and it is not re-armed on step 2.
    expect(startAuthentication).toHaveBeenCalledTimes(1);
    expect(passkeyOptionCalls(calls)).toHaveLength(1);
  });

  it('leaving the page aborts it too', async () => {
    browserSupportsWebAuthnAutofill.mockResolvedValue(true);
    pendingAutofill();
    mockFetchByPath({ '/auth/passkeys/login/options': { body: { options: GET_OPTIONS, challengeId: 'ch-1' } } });
    let unmount!: () => void;
    await act(async () => { ({ unmount } = render(<LoginPage />)); });
    await waitFor(() => { expect(startAuthentication).toHaveBeenCalledTimes(1); });
    unmount();
    expect(cancelCeremony).toHaveBeenCalledTimes(1);
  });

  it('an aborted request is silent — no banner, no hint', async () => {
    browserSupportsWebAuthnAutofill.mockResolvedValue(true);
    const autofill = pendingAutofill();
    mockFetchByPath({ '/auth/passkeys/login/options': { body: { options: GET_OPTIONS, challengeId: 'ch-1' } } });
    await renderPage();
    await waitFor(() => { expect(startAuthentication).toHaveBeenCalledTimes(1); });
    await act(async () => { autofill.abort(); });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.queryByTestId('passkey-none-hint')).not.toBeInTheDocument();
  });

  it('a refused or throttled options call means no autofill — and no error on a page nobody has touched', async () => {
    browserSupportsWebAuthnAutofill.mockResolvedValue(true);
    mockFetchByPath({ '/auth/passkeys/login/options': { ok: false, status: 429, body: {} } });
    await renderPage();
    await act(async () => { await Promise.resolve(); });
    expect(startAuthentication).not.toHaveBeenCalled();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('a picked passkey the server refuses says so, and autofill is armed again', async () => {
    browserSupportsWebAuthnAutofill.mockResolvedValue(true);
    const autofill = pendingAutofill();
    const calls = mockFetchByPath({
      '/auth/passkeys/login/options': { body: { options: GET_OPTIONS, challengeId: 'ch-1' } },
      '/auth/passkeys/login/verify': { ok: false, status: 401, body: { code: 'PASSKEY_VERIFICATION_FAILED' } },
    });
    await renderPage();
    await waitFor(() => { expect(startAuthentication).toHaveBeenCalledTimes(1); });
    await act(async () => { autofill.pick(ASSERTION); });

    expect(await screen.findByRole('alert')).toHaveTextContent(/That passkey wasn't accepted/i);
    await waitFor(() => { expect(startAuthentication).toHaveBeenCalledTimes(2); });
    expect(passkeyOptionCalls(calls)).toHaveLength(2);
    expect(useUIStore.getState().token).toBeNull();
  });

  it('FIRST-TIME browser: not armed at all — a passkey is not a way around the EULA', async () => {
    localStorage.removeItem(EULA_KEY);
    browserSupportsWebAuthnAutofill.mockResolvedValue(true);
    const calls = mockFetchByPath({
      '/auth/passkeys/login/options': { body: { options: GET_OPTIONS, challengeId: 'ch-1' } },
    });
    await renderPage();
    await act(async () => { await Promise.resolve(); });
    expect(startAuthentication).not.toHaveBeenCalled();
    expect(calls).toHaveLength(0);
  });

  it('where the browser has NO passkey autofill: the passkey button, and no pending request', async () => {
    browserSupportsWebAuthnAutofill.mockResolvedValue(false);
    const calls = mockFetchByPath({});
    await renderPage();
    const link = await screen.findByRole('button', { name: 'Sign in with a passkey' });
    expect(link).toHaveAttribute('type', 'button');
    // A real button (2026-11-11), but the SECOND one: outlined, never the
    // filled primary — and no explainer.
    expect(link.className).toMatch(/\bborder\b/);
    expect(link.className).not.toMatch(/bg-indigo-600/);
    expect(screen.queryByText(/No passkey on this device/i)).not.toBeInTheDocument();
    // The link's options are fetched ahead of the tap (Safari user gesture,
    // 2026-10-11) — ONE request, and NO ceremony pending.
    await waitFor(() => { expect(calls.map((c) => c.url)).toEqual([`${API_URL}/auth/passkeys/login/options`]); });
    expect(startAuthentication).not.toHaveBeenCalled();
    // Still exactly one primary action.
    expect(document.querySelectorAll('button[type="submit"]')).toHaveLength(1);
  });

  it('a browser with no WebAuthn sees neither', async () => {
    browserSupportsWebAuthn.mockReturnValue(false);
    const calls = mockFetchByPath({});
    await renderPage();
    await act(async () => { await Promise.resolve(); });
    expect(screen.queryByRole('button', { name: /passkey/i })).not.toBeInTheDocument();
    expect(browserSupportsWebAuthnAutofill).not.toHaveBeenCalled();
    expect(calls).toHaveLength(0);
  });
});

// ───────────────────────────────────────────────────────────────────────
describe('the manual single sign-on entry — by URL only', () => {
  it('nothing on the normal page leads to it', async () => {
    mockFetchByPath({});
    await renderPage();
    expect(screen.queryByLabelText('Organization slug')).not.toBeInTheDocument();
    expect(document.querySelector('a[href*="sso"]')).toBeNull();
  });

  it('/login?sso=1 shows the organization entry and starts SSO as it always did', async () => {
    search = 'sso=1';
    const calls = mockFetchByPath({
      '/auth/sso/northfield/config-public': { body: { enabled: true, provider: 'OIDC', tenantSlug: 'northfield' } },
    });
    await renderPage();
    const slug = screen.getByLabelText('Organization slug');
    expect(screen.queryByLabelText('Email')).not.toBeInTheDocument();
    expect(document.querySelectorAll('button[type="submit"]')).toHaveLength(1);

    fireEvent.change(slug, { target: { value: 'northfield' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Continue with SSO' })); });
    expect(calls[0].url).toBe(`${API_URL}/auth/sso/northfield/config-public`);
    await waitFor(() => {
      expect(leaveForSingleSignOn).toHaveBeenCalledWith(`${API_URL}/auth/sso/northfield/oidc/login`);
    });
  });

  it('…behind the same EULA gate as every other way in', async () => {
    search = 'sso=1';
    localStorage.removeItem(EULA_KEY);
    const calls = mockFetchByPath({
      '/auth/sso/northfield/config-public': { body: { enabled: true, provider: 'OIDC', tenantSlug: 'northfield' } },
    });
    await renderPage();
    fireEvent.change(screen.getByLabelText('Organization slug'), { target: { value: 'northfield' } });
    const box = screen.getByRole('checkbox', { name: /End User License Agreement/i });
    expect(box).toBeRequired();

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Continue with SSO' })); });
    expect(await screen.findByRole('alert')).toHaveTextContent(/must accept the End User License Agreement/i);
    await act(async () => { fireEvent.submit(screen.getByLabelText('Organization slug').closest('form')!); });
    expect(calls).toHaveLength(0);
    expect(leaveForSingleSignOn).not.toHaveBeenCalled();

    fireEvent.click(box);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Continue with SSO' })); });
    await waitFor(() => { expect(leaveForSingleSignOn).toHaveBeenCalledTimes(1); });
    expect(sessionStorage.getItem(EULA_PENDING_KEY)).not.toBeNull();
    expect(localStorage.getItem(EULA_KEY)).toBeNull();
  });

  it('an organization with no single sign-on gets a translated, announced message', async () => {
    search = 'sso=1';
    mockFetchByPath({ '/auth/sso/nowhere/config-public': { body: { enabled: false } } });
    await renderPage();
    fireEvent.change(screen.getByLabelText('Organization slug'), { target: { value: 'nowhere' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Continue with SSO' })); });
    expect(await screen.findByRole('alert')).toHaveTextContent('Single sign-on is not set up for “nowhere”.');
    expect(leaveForSingleSignOn).not.toHaveBeenCalled();
  });
});

// ─── The remembered session must actually be in the browser (2026-11-10) ───
describe('remember me survives leaving the browser', () => {
  it('a finished sign-in waits for the remember-me cookie before it leaves the page', async () => {
    let settle: (ok: boolean) => void = () => undefined;
    adoptRememberedSession.mockReturnValue(new Promise<boolean>((resolve) => { settle = resolve; }));
    mockFetchByPath({ '/auth/sign-in-options': NO_SSO, '/auth/login': { body: SESSION } });
    await renderPage();
    await continueWith('pat@elsewhere.example');
    fireEvent.change(await screen.findByLabelText('Password'), { target: { value: 'hunter2hunter2' } });
    fireEvent.click(screen.getByRole('checkbox', { name: 'Keep me signed in' }));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^Sign in$/ })); });
    await waitFor(() => { expect(adoptRememberedSession).toHaveBeenCalledWith('tok-1'); });
    // Signed in, but still here: the cookie has not landed yet.
    expect(useUIStore.getState().token).toBe('tok-1');
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    expect(push).not.toHaveBeenCalled();
    await act(async () => { settle(true); });
    await waitFor(() => { expect(push).toHaveBeenCalledWith('/lincoln/dashboard'); });
  });

  it('without "Keep me signed in" there is nothing to wait for', async () => {
    mockFetchByPath({ '/auth/sign-in-options': NO_SSO, '/auth/login': { body: SESSION } });
    await renderPage();
    await continueWith('pat@elsewhere.example');
    fireEvent.change(await screen.findByLabelText('Password'), { target: { value: 'hunter2hunter2' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^Sign in$/ })); });
    await waitFor(() => { expect(push).toHaveBeenCalledWith('/lincoln/dashboard'); });
    expect(adoptRememberedSession).not.toHaveBeenCalled();
  });

  it('opening the sign-in page with a session already restored goes straight to the dashboard — no form to fill in', async () => {
    useUIStore.setState({ token: 'restored-token', user: { id: 'u1', tenantSlug: 'lincoln', tenantId: 't1' } as never });
    await renderPage();
    await waitFor(() => { expect(replace).toHaveBeenCalledWith('/lincoln/dashboard'); });
    expect(push).not.toHaveBeenCalled();
  });

  it('…and honours a redirect only inside that person\'s own organization', async () => {
    search = 'redirect=/other-org/screens';
    useUIStore.setState({ token: 'restored-token', user: { id: 'u1', tenantSlug: 'lincoln', tenantId: 't1' } as never });
    await renderPage();
    await waitFor(() => { expect(replace).toHaveBeenCalledWith('/lincoln/dashboard'); });
  });

  it('…and returns to the phone pairing page with its code (2026-12-09)', async () => {
    search = 'redirect=%2Fpair%3Fcode%3DABC123';
    useUIStore.setState({ token: 'restored-token', user: { id: 'u1', tenantSlug: 'lincoln', tenantId: 't1' } as never });
    await renderPage();
    await waitFor(() => { expect(replace).toHaveBeenCalledWith('/pair?code=ABC123'); });
  });

  it('…but not to a /pair link with anything extra on it', async () => {
    search = 'redirect=%2Fpair%3Fcode%3DABC123%26next%3D%2F%2Fevil.com';
    useUIStore.setState({ token: 'restored-token', user: { id: 'u1', tenantSlug: 'lincoln', tenantId: 't1' } as never });
    await renderPage();
    await waitFor(() => { expect(replace).toHaveBeenCalledWith('/lincoln/dashboard'); });
  });
});

// ─── Sent here by the emergency button (2026-11-14) ────────────────────────
describe('reason=panic — the sign-in says it is for the emergency button', () => {
  it('shows what the sign-in is for and how to keep the phone ready', async () => {
    search = 'redirect=/panic&reason=panic';
    mockFetchByPath({ '/auth/sign-in-options': NO_SSO });
    await renderPage();
    expect(screen.getByTestId('login-reason-panic')).toHaveTextContent(
      'You’re signing in to use the emergency button on this phone. Tick “Keep me signed in” so it stays ready.',
    );
  });

  it('a session restored on this page goes straight back to /panic', async () => {
    search = 'redirect=/panic&reason=panic';
    useUIStore.setState({ token: 'restored-token', user: { id: 'u1', tenantSlug: 'lincoln', tenantId: 't1' } as never });
    await renderPage();
    await waitFor(() => { expect(replace).toHaveBeenCalledWith('/panic'); });
  });

  // 2026-12-25: a tap on "Sign in", "Switch account" or "Re-Login" on /panic.
  // The session in the tab had ended, or was the one to change, and this page
  // sent the person straight back to the button they had tapped.
  it('asked for with a tap: the session the tab already held does not skip the form, refreshed or not', async () => {
    search = 'redirect=/panic&reason=panic';
    markSignInFormAsked(true);
    mockFetchByPath({ '/auth/sign-in-options': NO_SSO, '/auth/login': { body: SESSION } });
    useUIStore.setState({ token: 'tab-token', user: { id: 'u9', tenantSlug: 'lincoln', tenantId: 't1' } as never });
    await renderPage();
    expect(screen.getByLabelText('Email')).toBeInTheDocument();
    // The API client's silent refresh is the same session, not a new one.
    act(() => { useUIStore.getState().setToken('tab-token-refreshed'); });
    expect(replace).not.toHaveBeenCalled();
    // Asking signs nobody out: until the new sign-in, the tab keeps its session.
    expect(useUIStore.getState().token).toBe('tab-token-refreshed');

    await continueWith('pat@elsewhere.example');
    fireEvent.change(await screen.findByLabelText('Password'), { target: { value: 'hunter2hunter2' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^Sign in$/ })); });
    await waitFor(() => { expect(push).toHaveBeenCalledWith('/panic'); });
    expect(useUIStore.getState().user?.id).toBe('u1');
    expect(replace).not.toHaveBeenCalled();
  });

  it('asked for with a tap: a session restored after the form opened goes back to /panic', async () => {
    search = 'redirect=/panic&reason=panic';
    markSignInFormAsked(true);
    mockFetchByPath({ '/auth/sign-in-options': NO_SSO });
    await renderPage();
    expect(replace).not.toHaveBeenCalled();
    act(() => { useUIStore.setState({ token: 'restored-token', user: { id: 'u1', tenantSlug: 'lincoln', tenantId: 't1' } as never }); });
    await waitFor(() => { expect(replace).toHaveBeenCalledWith('/panic'); });
  });

  it('no banner without the reason', async () => {
    search = 'redirect=/panic';
    mockFetchByPath({ '/auth/sign-in-options': NO_SSO });
    await renderPage();
    expect(screen.queryByTestId('login-reason-panic')).not.toBeInTheDocument();
  });
});

// ─── "Sign in with a passkey" is a button you can see (2026-11-11) ─────────
describe('PASSKEY_AUTOFILL_AND_SIGN_IN_BUTTONS = false (its kill switch): no autofill, no passkey button', () => {
  it('a returning, passkey-capable browser: no passkey autofill, no passkey button on step 1 or on the password step', async () => {
    browserSupportsWebAuthnAutofill.mockResolvedValue(true);
    const calls = mockFetchByPath({ '/auth/sign-in-options': NO_SSO });
    await renderPage();

    expect(screen.getByLabelText('Email')).toHaveAttribute('autocomplete', 'username');
    expect(screen.queryByRole('button', { name: 'Sign in with a passkey' })).not.toBeInTheDocument();

    await continueWith('ada@lincoln.edu');
    expect(await screen.findByLabelText('Password')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Sign in with a passkey' })).not.toBeInTheDocument();

    // No passwordless ceremony was started or prepared.
    expect(startAuthentication).not.toHaveBeenCalled();
    expect(calls.some((c) => c.url.endsWith('/auth/passkeys/login/options'))).toBe(false);
  });
});

describe('the passkey button — no password needed', () => {
  withPasswordlessPasskey();
  const GET_OPTIONS = { challenge: 'Y2hhbGw', rpId: 'venue-os.app' };
  const ASSERTION = { id: 'cred-1', rawId: 'cred-1', type: 'public-key', response: { userHandle: userHandle('u1') } };
  const optionCalls = (calls: Call[]) => calls.filter((c) => c.url.endsWith('/auth/passkeys/login/options'));
  const verifyCalls = (calls: Call[]) => calls.filter((c) => c.url.endsWith('/auth/passkeys/login/verify'));
  const ROUTES = {
    '/auth/sign-in-options': NO_SSO,
    '/auth/passkeys/login/options': { body: { options: GET_OPTIONS, challengeId: 'ch-1' } },
    '/auth/passkeys/login/verify': { body: SESSION },
  };
  /** The autofill request stays pending; the button's own sheet answers. */
  function autofillPendingThenButton(answer: () => Promise<unknown>) {
    startAuthentication.mockImplementation((arg: { useBrowserAutofill?: boolean }) =>
      arg?.useBrowserAutofill ? new Promise(() => undefined) : answer(),
    );
  }

  it('iPhone-like browser (autofill available): the button signs in with NO password and NO second options request', async () => {
    browserSupportsWebAuthnAutofill.mockResolvedValue(true);
    autofillPendingThenButton(async () => ASSERTION);
    const calls = mockFetchByPath(ROUTES);
    await renderPage();
    await waitFor(() => { expect(startAuthentication).toHaveBeenCalledTimes(1); });

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Sign in with a passkey' })); });
    await waitFor(() => { expect(useUIStore.getState().token).toBe('tok-1'); });
    // The sheet opened with the options already in hand (the autofill's set).
    expect(startAuthentication).toHaveBeenLastCalledWith({ optionsJSON: GET_OPTIONS });
    expect(optionCalls(calls)).toHaveLength(1);
    expect(verifyCalls(calls)).toHaveLength(1);
    expect(verifyCalls(calls)[0].body.challengeId).toBe('ch-1');
    // No password was ever asked for or sent.
    expect(calls.some((c) => c.url.endsWith('/auth/login'))).toBe(false);
    expect(screen.queryByLabelText('Password')).not.toBeInTheDocument();
    await waitFor(() => { expect(push).toHaveBeenCalledWith('/lincoln/dashboard'); });
  });

  it('a cancelled sheet is not an error, and the autofill is armed again with a fresh request', async () => {
    browserSupportsWebAuthnAutofill.mockResolvedValue(true);
    autofillPendingThenButton(async () => { throw Object.assign(new Error('cancelled'), { name: 'NotAllowedError' }); });
    const calls = mockFetchByPath(ROUTES);
    const { container } = await (async () => { await renderPage(); return { container: document.body }; })();
    await waitFor(() => { expect(startAuthentication).toHaveBeenCalledTimes(1); });

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Sign in with a passkey' })); });
    await waitFor(() => { expect(startAuthentication).toHaveBeenCalledTimes(3); });
    expect(startAuthentication.mock.calls[2][0]).toEqual({ optionsJSON: GET_OPTIONS, useBrowserAutofill: true });
    expect(optionCalls(calls)).toHaveLength(2);
    expect(container.querySelector('.bg-rose-50')).toBeNull();
    expect(useUIStore.getState().token).toBeNull();
    expect(screen.getByRole('button', { name: 'Sign in with a passkey' })).toBeEnabled();
  });

  it('on the password step too: typed the email, pressed Continue, then the passkey — following the "Keep me signed in" box', async () => {
    browserSupportsWebAuthnAutofill.mockResolvedValue(true);
    autofillPendingThenButton(async () => ASSERTION);
    const calls = mockFetchByPath(ROUTES);
    await renderPage();
    await waitFor(() => { expect(startAuthentication).toHaveBeenCalledTimes(1); });
    await continueWith('pat@elsewhere.example');
    await screen.findByLabelText('Password');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Keep me signed in' }));

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Sign in with a passkey' })); });
    await waitFor(() => { expect(useUIStore.getState().token).toBe('tok-1'); });
    // The autofill's unspent options again — the password step asked for none.
    expect(optionCalls(calls)).toHaveLength(1);
    expect(verifyCalls(calls)[0].body).toMatchObject({ challengeId: 'ch-1', rememberMe: true });
    expect(adoptRememberedSession).toHaveBeenCalledWith('tok-1');
    expect(calls.some((c) => c.url.endsWith('/auth/login'))).toBe(false);
  });

  it('…and with the box left unticked the session is a normal one, whatever this account chose before', async () => {
    localStorage.setItem(KEEP_KEY, JSON.stringify([userHandle('u1')]));
    browserSupportsWebAuthnAutofill.mockResolvedValue(false);
    startAuthentication.mockResolvedValue(ASSERTION);
    const calls = mockFetchByPath(ROUTES);
    await renderPage();
    await continueWith('pat@elsewhere.example');
    await screen.findByLabelText('Password');

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Sign in with a passkey' })); });
    await waitFor(() => { expect(useUIStore.getState().token).toBe('tok-1'); });
    expect(verifyCalls(calls)[0].body.rememberMe).toBe(false);
    expect(adoptRememberedSession).not.toHaveBeenCalled();
    // No autofill here, so the button brought its own options — once, kept across Continue.
    expect(optionCalls(calls)).toHaveLength(1);
  });

  it('the password step still has exactly one primary action, and the password form works as before', async () => {
    browserSupportsWebAuthnAutofill.mockResolvedValue(false);
    const calls = mockFetchByPath({ ...ROUTES, '/auth/login': { body: SESSION } });
    await renderPage();
    await continueWith('pat@elsewhere.example');
    fireEvent.change(await screen.findByLabelText('Password'), { target: { value: 'hunter2hunter2' } });
    expect(document.querySelectorAll('button[type="submit"]')).toHaveLength(1);
    const passkey = screen.getByRole('button', { name: 'Sign in with a passkey' });
    expect(passkey).toHaveAttribute('type', 'button');
    expect(passkey.className).not.toMatch(/bg-indigo-600/);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^Sign in$/ })); });
    await waitFor(() => { expect(useUIStore.getState().token).toBe('tok-1'); });
    expect(loginCalls(calls)).toHaveLength(1);
    expect(startAuthentication).not.toHaveBeenCalled();
  });

  it('FIRST-TIME browser on the password step: the passkey button will not go around the agreement', async () => {
    localStorage.removeItem(EULA_KEY);
    browserSupportsWebAuthnAutofill.mockResolvedValue(false);
    startAuthentication.mockResolvedValue(ASSERTION);
    const calls = mockFetchByPath(ROUTES);
    await renderPage();
    // Step 1 has no checkbox to tick, so no passkey button there.
    expect(screen.queryByRole('button', { name: 'Sign in with a passkey' })).not.toBeInTheDocument();
    await continueWith('pat@elsewhere.example');
    await screen.findByLabelText('Password');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Sign in with a passkey' })); });
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(startAuthentication).not.toHaveBeenCalled();
    expect(verifyCalls(calls)).toHaveLength(0);
    expect(useUIStore.getState().token).toBeNull();
  });

  it('a browser that cannot do passkeys sees no button on either step', async () => {
    browserSupportsWebAuthn.mockReturnValue(false);
    mockFetchByPath(ROUTES);
    await renderPage();
    expect(screen.queryByRole('button', { name: /passkey/i })).not.toBeInTheDocument();
    await continueWith('pat@elsewhere.example');
    await screen.findByLabelText('Password');
    expect(screen.queryByRole('button', { name: /passkey/i })).not.toBeInTheDocument();
  });
});
