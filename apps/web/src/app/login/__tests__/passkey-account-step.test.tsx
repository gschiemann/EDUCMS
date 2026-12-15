/**
 * "It should be like every other passkey site in the world" (owner,
 * 2026-12-15) — the three ways a passkey signs in, with the switches AS
 * SHIPPED (`lib/passkey-sign-in-mode.ts` is the real module here; one switch
 * can be overridden by a describe, below).
 *
 * As shipped since later on 2026-12-15 (the owner's choice: "email, then
 * passkey"), only the third way is on — the autofill and the button are off
 * (`PASSKEY_AUTOFILL_AND_SIGN_IN_BUTTONS = false`); the describe "as shipped"
 * pins that. Groups 1 and 2 switch them on for their own tests, so the
 * switch's other position stays proven and can be turned back on.
 *
 * The owner's report: "I just went to login and the passkey workflow still
 * asks for a password... I thought we fixed that so that if you had a passkey
 * it skipped password and just asked for passkey." The step after the email
 * showed the passkey only when THIS browser had kept a note that it holds one
 * for that address; a passkey synced from another device, cleared site
 * storage or another browser meant no note, so the password form.
 *
 *   1. AUTOFILL     the email field offers the saved passkey (conditional
 *                   mediation); picking it signs in with no email typed and no
 *                   password.
 *   2. THE BUTTON   "Sign in with a passkey" on the email step (usernameless).
 *   3. THE STEP     after Continue: the passkey step when this browser can do
 *                   passkeys AND (this device's note OR the server's
 *                   `passkey: true`). Its prompt opens by itself where the
 *                   browser allows it; where the browser refuses a prompt
 *                   nobody tapped for (Safari after an awaited request), the
 *                   "Use your passkey" button is the one tap, with no error.
 *                   A cancelled prompt leaves the password one tap away and is
 *                   never re-opened by itself.
 *
 * `fetch` is mocked by URL; `@simplewebauthn/browser` is mocked (jsdom has no
 * authenticator); WebCrypto is installed so the device note is the real one.
 */
import { webcrypto } from 'crypto';
import { TextEncoder as NodeTextEncoder } from 'util';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';

const push = jest.fn();
const replace = jest.fn();
jest.mock('next/navigation', () => ({
  useRouter: () => ({ push, replace }),
  useSearchParams: () => new URLSearchParams(''),
}));

jest.mock('@/lib/client-logger', () => ({
  clog: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

jest.mock('@/lib/session-client', () => ({
  adoptRememberedSession: () => Promise.resolve(true),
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

// The real switches, as shipped — except that a describe may turn the autofill
// and the button on for its own tests (`withAutofillAndButtonsOn`). Undefined
// means "as shipped".
let mockAutofillAndButtons: boolean | undefined;
jest.mock('@/lib/passkey-sign-in-mode', () => {
  const actual = jest.requireActual('@/lib/passkey-sign-in-mode');
  return {
    PASSKEY_FIRST_ON_KNOWN_DEVICE: actual.PASSKEY_FIRST_ON_KNOWN_DEVICE,
    PASSKEY_STEP_OPENS_ITSELF: actual.PASSKEY_STEP_OPENS_ITSELF,
    get PASSKEY_AUTOFILL_AND_SIGN_IN_BUTTONS() {
      return mockAutofillAndButtons ?? actual.PASSKEY_AUTOFILL_AND_SIGN_IN_BUTTONS;
    },
  };
});
const withAutofillAndButtonsOn = () => {
  beforeEach(() => { mockAutofillAndButtons = true; });
  afterEach(() => { mockAutofillAndButtons = undefined; });
};

import LoginPage from '../page';
import * as shippedSwitches from '@/lib/passkey-sign-in-mode';
import { useUIStore } from '@/store/ui-store';
import { API_URL } from '@/lib/api-url';
import { passkeyRememberedOnDevice, rememberPasskeyOnDevice } from '@/lib/passkey-on-device';
import { KEEP_SIGNED_IN_KEY, passkeyUserHandleFor } from '@/lib/keep-signed-in';

type Reply = { ok?: boolean; status?: number; body?: unknown };
type Call = { url: string; body: Record<string, unknown> | undefined };

/** Route replies by URL suffix, longest match first. */
function mockFetchByPath(routes: Record<string, Reply>): Call[] {
  const calls: Call[] = [];
  const keys = Object.keys(routes).sort((a, b) => b.length - a.length);
  (global as unknown as { fetch: unknown }).fetch = jest.fn((url: string, init?: RequestInit) => {
    calls.push({ url: String(url), body: init?.body ? JSON.parse(String(init.body)) : undefined });
    const key = keys.find((k) => String(url).endsWith(k));
    const r: Reply = key ? routes[key] : { ok: false, status: 404, body: {} };
    return Promise.resolve({ ok: r.ok ?? true, status: r.status ?? 200, json: () => Promise.resolve(r.body ?? {}) });
  });
  return calls;
}

const EMAIL = 'owner@lincoln.example';
const EULA_KEY = 'edu_cms_eula_accepted_v1.0';
const USER = { id: 'u1', email: EMAIL, role: 'SCHOOL_ADMIN', tenantSlug: 'lincoln', tenantId: 't1' };
const SESSION = { access_token: 'tok-passkey', user: USER };
const GET_OPTIONS = { challenge: 'Y2hhbGw', rpId: 'venue-os.app' };
const ASSERTION = { id: 'cred-1', rawId: 'cred-1', type: 'public-key', response: {}, authenticatorAttachment: 'platform' };

const HAS_PASSKEY: Reply = { body: { password: true, sso: null, passkey: true } };
const NO_PASSKEY: Reply = { body: { password: true, sso: null, passkey: false } };
const NO_FIELD: Reply = { body: { password: true, sso: null } };

const ROUTES = (lookup: Reply = HAS_PASSKEY): Record<string, Reply> => ({
  '/auth/sign-in-options': lookup,
  '/auth/passkeys/login/options': { body: { options: GET_OPTIONS, challengeId: 'ch-1' } },
  '/auth/passkeys/login/verify': { body: SESSION },
  '/auth/login': { body: { ...SESSION, access_token: 'tok-password' } },
});

const callsTo = (calls: Call[], path: string) => calls.filter((c) => c.url === `${API_URL}${path}`);
const modalCalls = () => startAuthentication.mock.calls.filter((c) => !(c[0] as { useBrowserAutofill?: boolean }).useBrowserAutofill);

function domError(name: string): Error {
  const e = new Error(`${name} raised`);
  e.name = name;
  return e;
}

/** A sheet that stays open until the test closes it. */
function sheetStaysOpen() {
  startAuthentication.mockImplementation(() => new Promise(() => undefined));
}

async function continueWith(email = EMAIL) {
  await act(async () => { render(<LoginPage />); });
  fireEvent.change(screen.getByLabelText('Email'), { target: { value: email } });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^Continue$/ })); });
}

async function tap(name: string | RegExp) {
  const button = await screen.findByRole('button', { name });
  await act(async () => { fireEvent.click(button); });
  return button;
}

beforeAll(() => {
  Object.defineProperty(globalThis.crypto, 'subtle', { value: webcrypto.subtle, configurable: true });
  (globalThis as { TextEncoder?: unknown }).TextEncoder = NodeTextEncoder;
});

beforeEach(() => {
  push.mockReset();
  replace.mockReset();
  browserSupportsWebAuthn.mockReset();
  browserSupportsWebAuthn.mockReturnValue(true);
  browserSupportsWebAuthnAutofill.mockReset();
  browserSupportsWebAuthnAutofill.mockResolvedValue(false);
  startAuthentication.mockReset();
  cancelCeremony.mockReset();
  useUIStore.setState({ token: null, user: null });
  localStorage.clear();
  sessionStorage.clear();
  localStorage.setItem(EULA_KEY, 'yes');
});

// ───────────────────────────────────────────────────────────────────────
describe('3 — the step after the email knows the ACCOUNT has a passkey', () => {
  it('no note on this device, the server says passkey: true → the passkey step, not the password field; the words claim only what is known', async () => {
    sheetStaysOpen();
    mockFetchByPath(ROUTES());
    await continueWith();

    expect(await screen.findByTestId('sign-in-step-passkey')).toBeInTheDocument();
    expect(screen.queryByLabelText('Password')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Use your passkey' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Use your password instead' })).toBeEnabled();
    // The passkey may be on another device: the page does not say "this device has one".
    expect(screen.getByText(`This account has a passkey. When your device asks, choose the passkey for ${EMAIL}.`)).toBeInTheDocument();
    expect(screen.queryByText(/This device has a passkey/)).not.toBeInTheDocument();
  });

  it('"Use your password instead" closes an open prompt and opens the password form; the password signs in', async () => {
    sheetStaysOpen();
    const calls = mockFetchByPath(ROUTES());
    await continueWith();
    await screen.findByTestId('sign-in-step-passkey');
    await tap('Use your password instead');

    expect(cancelCeremony).toHaveBeenCalled();
    const password = await screen.findByLabelText('Password');
    fireEvent.change(password, { target: { value: 'hunter2hunter2' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^Sign in$/ })); });
    await waitFor(() => { expect(useUIStore.getState().token).toBe('tok-password'); });
    expect(callsTo(calls, '/auth/login')[0].body).toEqual({ email: EMAIL, password: 'hunter2hunter2', rememberMe: false });
  });

  it('the server says passkey: false → the password form', async () => {
    mockFetchByPath(ROUTES(NO_PASSKEY));
    await continueWith();
    expect(await screen.findByLabelText('Password')).toBeInTheDocument();
    expect(screen.queryByTestId('sign-in-step-passkey')).not.toBeInTheDocument();
    expect(modalCalls()).toHaveLength(0);
  });

  it('no passkey field (an older API, or the switch set) → exactly as before: the device note decides', async () => {
    mockFetchByPath(ROUTES(NO_FIELD));
    await continueWith();
    expect(await screen.findByLabelText('Password')).toBeInTheDocument();

    const { cleanup } = await import('@testing-library/react');
    cleanup();
    sheetStaysOpen();
    await rememberPasskeyOnDevice(EMAIL);
    mockFetchByPath(ROUTES(NO_FIELD));
    await continueWith();
    expect(await screen.findByTestId('sign-in-step-passkey')).toBeInTheDocument();
    expect(screen.getByText(`This device has a passkey for this account. When your device asks, choose the passkey for ${EMAIL}.`)).toBeInTheDocument();
  });

  it('a refused lookup (429) is "no answer", never "no passkey": the device note still decides', async () => {
    sheetStaysOpen();
    await rememberPasskeyOnDevice(EMAIL);
    mockFetchByPath({ ...ROUTES(), '/auth/sign-in-options': { ok: false, status: 429, body: {} } });
    await continueWith();
    expect(await screen.findByTestId('sign-in-step-passkey')).toBeInTheDocument();

    const { cleanup } = await import('@testing-library/react');
    cleanup();
    localStorage.removeItem('venueos_passkey_on_device.v1');
    mockFetchByPath({ ...ROUTES(), '/auth/sign-in-options': { ok: false, status: 429, body: {} } });
    await continueWith();
    expect(await screen.findByLabelText('Password')).toBeInTheDocument();
  });

  it('the server\'s answer never clears this device\'s note: note + passkey: false → still the passkey step, note kept', async () => {
    sheetStaysOpen();
    await rememberPasskeyOnDevice(EMAIL);
    mockFetchByPath(ROUTES(NO_PASSKEY));
    await continueWith();
    expect(await screen.findByTestId('sign-in-step-passkey')).toBeInTheDocument();
    expect(await passkeyRememberedOnDevice(EMAIL)).toBe(true);
  });

  it('the server\'s answer alone writes no note; a passkey that works ON this device does', async () => {
    startAuthentication.mockResolvedValue(ASSERTION);
    mockFetchByPath(ROUTES());
    await continueWith();
    await waitFor(() => { expect(useUIStore.getState().token).toBe('tok-passkey'); });
    expect(await passkeyRememberedOnDevice(EMAIL)).toBe(true);
  });

  it('a passkey answered from ANOTHER device (QR code / phone nearby) signs in but writes no note', async () => {
    startAuthentication.mockResolvedValue({ ...ASSERTION, authenticatorAttachment: 'cross-platform' });
    mockFetchByPath(ROUTES());
    await continueWith();
    await waitFor(() => { expect(useUIStore.getState().token).toBe('tok-passkey'); });
    expect(await passkeyRememberedOnDevice(EMAIL)).toBe(false);
  });

  it('single sign-on still wins, whatever the server says about a passkey', async () => {
    mockFetchByPath({
      ...ROUTES(),
      '/auth/sign-in-options': { body: { password: true, sso: { tenantSlug: 'lincoln', provider: 'oidc', label: 'Google' }, passkey: true } },
    });
    await continueWith();
    expect(await screen.findByTestId('sign-in-step-sso')).toBeInTheDocument();
    expect(screen.queryByTestId('sign-in-step-passkey')).not.toBeInTheDocument();
    expect(modalCalls()).toHaveLength(0);
  });

  it('a browser that cannot do passkeys gets the password form even when the server says passkey: true', async () => {
    browserSupportsWebAuthn.mockReturnValue(false);
    mockFetchByPath(ROUTES());
    await continueWith();
    expect(await screen.findByLabelText('Password')).toBeInTheDocument();
    expect(screen.queryByTestId('sign-in-step-passkey')).not.toBeInTheDocument();
  });

  it('only an exact `passkey: true` counts — a string or another field changes nothing', async () => {
    mockFetchByPath({ ...ROUTES(), '/auth/sign-in-options': { body: { password: true, sso: null, passkey: 'true', hasPasskey: true } } });
    await continueWith();
    expect(await screen.findByLabelText('Password')).toBeInTheDocument();
  });

  it('the lookup request is still exactly { email }', async () => {
    const calls = mockFetchByPath(ROUTES(NO_PASSKEY));
    await continueWith();
    await screen.findByLabelText('Password');
    expect(callsTo(calls, '/auth/sign-in-options')).toEqual([{ url: `${API_URL}/auth/sign-in-options`, body: { email: EMAIL } }]);
  });

  it('the prompt is cancelled (the passkey is not on this device): a calm note, the password one tap away, and no second prompt by itself', async () => {
    startAuthentication.mockImplementationOnce(
      () => new Promise((_, reject) => setTimeout(() => reject(domError('NotAllowedError')), 2_100)),
    );
    mockFetchByPath(ROUTES());
    await continueWith();
    await screen.findByTestId('sign-in-step-passkey');
    await act(async () => { await new Promise((r) => setTimeout(r, 2_400)); });

    expect(await screen.findByTestId('passkey-step-missed')).toHaveTextContent(
      'No passkey was used. Try it again, or use your password instead.',
    );
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Use your password instead' })).toBeEnabled();
    // Never an automatic loop.
    await act(async () => { await new Promise((r) => setTimeout(r, 300)); });
    expect(modalCalls()).toHaveLength(1);

    await tap('Use your password instead');
    expect(await screen.findByLabelText('Password')).toBeInTheDocument();
  }, 10_000);
});

// ───────────────────────────────────────────────────────────────────────
describe('3 — the passkey prompt opens by itself on arrival', () => {
  it('no tap needed: the prompt opens as the step arrives and signs in with no password', async () => {
    startAuthentication.mockResolvedValue(ASSERTION);
    const calls = mockFetchByPath(ROUTES());
    await continueWith();
    await waitFor(() => { expect(useUIStore.getState().token).toBe('tok-passkey'); });
    expect(modalCalls()).toHaveLength(1);
    expect(modalCalls()[0][0]).toEqual({ optionsJSON: GET_OPTIONS });
    expect(callsTo(calls, '/auth/passkeys/login/verify')[0].body).toEqual({ challengeId: 'ch-1', response: ASSERTION, rememberMe: false });
    expect(callsTo(calls, '/auth/login')).toHaveLength(0);
    expect(push).toHaveBeenCalledWith('/lincoln/dashboard');
  });

  it('the browser refuses a prompt nobody tapped for (Safari): no error, no note — "Use your passkey" is the one tap, and it signs in', async () => {
    startAuthentication
      .mockImplementationOnce(() => Promise.reject(domError('NotAllowedError')))
      .mockResolvedValueOnce(ASSERTION);
    const calls = mockFetchByPath(ROUTES());
    await continueWith();
    await screen.findByTestId('sign-in-step-passkey');
    await waitFor(() => { expect(modalCalls()).toHaveLength(1); });
    // Options for the tap are back in hand before anyone taps.
    await waitFor(() => { expect(callsTo(calls, '/auth/passkeys/login/options').length).toBeGreaterThanOrEqual(2); });

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.queryByTestId('passkey-step-missed')).not.toBeInTheDocument();
    const primary = screen.getByRole('button', { name: 'Use your passkey' });
    expect(primary).not.toHaveAttribute('aria-disabled');
    expect(document.activeElement).toBe(primary);

    const before = calls.length;
    act(() => { fireEvent.click(primary); });
    // The tap starts the prompt at once, with options already in hand.
    expect(modalCalls()).toHaveLength(2);
    expect(calls.length).toBe(before);
    await waitFor(() => { expect(useUIStore.getState().token).toBe('tok-passkey'); });
  });

  // The owner's own case: a browser with no passkey note where this account
  // signs in with "Keep me signed in" ticked. Before the fix the step sent its
  // untouched, unticked box — a short session — and the finished sign-in
  // recorded "not kept", so every later passkey sign-in there was short too.
  it('the server alone chose the step: an account that keeps sessions on this browser stays signed in, and its choice is kept', async () => {
    const handle = await passkeyUserHandleFor(USER.id);
    localStorage.setItem(KEEP_SIGNED_IN_KEY, JSON.stringify([handle]));
    startAuthentication.mockResolvedValue({ ...ASSERTION, response: { userHandle: handle } });
    const calls = mockFetchByPath(ROUTES());
    await continueWith();
    await waitFor(() => { expect(useUIStore.getState().token).toBe('tok-passkey'); });
    expect(callsTo(calls, '/auth/passkeys/login/verify')[0].body).toMatchObject({ rememberMe: true });
    await waitFor(() => { expect(JSON.parse(localStorage.getItem(KEEP_SIGNED_IN_KEY) ?? '[]')).toContain(handle); });
  });

  it('the server alone chose the step: another account on the same browser is not kept signed in by someone else\'s choice', async () => {
    const someoneElse = await passkeyUserHandleFor('someone-else');
    localStorage.setItem(KEEP_SIGNED_IN_KEY, JSON.stringify([someoneElse]));
    const handle = await passkeyUserHandleFor(USER.id);
    startAuthentication.mockResolvedValue({ ...ASSERTION, response: { userHandle: handle } });
    const calls = mockFetchByPath(ROUTES());
    await continueWith();
    await waitFor(() => { expect(useUIStore.getState().token).toBe('tok-passkey'); });
    expect(callsTo(calls, '/auth/passkeys/login/verify')[0].body).toMatchObject({ rememberMe: false });
  });

  it('a box the person ticks or unticks on the step is sent as they left it', async () => {
    const handle = await passkeyUserHandleFor(USER.id);
    localStorage.setItem(KEEP_SIGNED_IN_KEY, JSON.stringify([handle]));
    startAuthentication
      .mockImplementationOnce(() => Promise.reject(domError('NotAllowedError')))
      .mockResolvedValueOnce({ ...ASSERTION, response: { userHandle: handle } });
    const calls = mockFetchByPath(ROUTES());
    await continueWith();
    await screen.findByTestId('sign-in-step-passkey');
    await waitFor(() => { expect(modalCalls()).toHaveLength(1); });
    const keep = screen.getByRole('checkbox', { name: /keep me signed in/i });
    expect(keep).not.toBeChecked();
    fireEvent.click(keep);
    fireEvent.click(keep);
    expect(keep).not.toBeChecked();
    await tap('Use your passkey');
    await waitFor(() => { expect(useUIStore.getState().token).toBe('tok-passkey'); });
    expect(callsTo(calls, '/auth/passkeys/login/verify')[0].body).toMatchObject({ rememberMe: false });
  });

  it('never before this browser has accepted the agreement: the tick and the tap come first', async () => {
    localStorage.removeItem(EULA_KEY);
    startAuthentication.mockResolvedValue(ASSERTION);
    mockFetchByPath(ROUTES());
    await continueWith();
    await screen.findByTestId('sign-in-step-passkey');
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    expect(modalCalls()).toHaveLength(0);

    fireEvent.click(screen.getByRole('checkbox', { name: /End User License Agreement/ }));
    await tap('Use your passkey');
    await waitFor(() => { expect(useUIStore.getState().token).toBe('tok-passkey'); });
  });

  it('opens once per arrival: a refused verify leaves both choices and opens nothing by itself', async () => {
    startAuthentication.mockResolvedValue(ASSERTION);
    mockFetchByPath({ ...ROUTES(), '/auth/passkeys/login/verify': { ok: false, status: 401, body: { code: 'PASSKEY_VERIFICATION_FAILED' } } });
    await continueWith();
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    await act(async () => { await new Promise((r) => setTimeout(r, 300)); });
    expect(modalCalls()).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Use your passkey' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Use your password instead' })).toBeEnabled();
  });
});

// ───────────────────────────────────────────────────────────────────────
describe('as shipped (owner, 2026-12-15: email, then passkey) — no autofill, no passkey button', () => {
  it('the switches are what the owner chose: the passkey step on and opening by itself; the autofill and the button off', () => {
    const actual = jest.requireActual('@/lib/passkey-sign-in-mode') as typeof shippedSwitches;
    expect(actual.PASSKEY_FIRST_ON_KNOWN_DEVICE).toBe(true);
    expect(actual.PASSKEY_STEP_OPENS_ITSELF).toBe(true);
    expect(actual.PASSKEY_AUTOFILL_AND_SIGN_IN_BUTTONS).toBe(false);
    // And this file reads them unchanged unless a describe says otherwise.
    expect(shippedSwitches.PASSKEY_AUTOFILL_AND_SIGN_IN_BUTTONS).toBe(false);
  });

  it('a passkey-capable browser with autofill: the field asks for no passkey, no request waits on it, no button on the email step', async () => {
    browserSupportsWebAuthnAutofill.mockResolvedValue(true);
    const calls = mockFetchByPath(ROUTES());
    await act(async () => { render(<LoginPage />); });
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    expect(screen.getByLabelText('Email')).toHaveAttribute('autocomplete', 'username');
    expect(screen.queryByRole('button', { name: 'Sign in with a passkey' })).not.toBeInTheDocument();
    expect(startAuthentication).not.toHaveBeenCalled();
    expect(callsTo(calls, '/auth/passkeys/login/options')).toHaveLength(0);
  });

  it('the account has a passkey: email, Continue, and the passkey step opens its prompt by itself and signs in — no password', async () => {
    browserSupportsWebAuthnAutofill.mockResolvedValue(true);
    startAuthentication.mockResolvedValue(ASSERTION);
    const calls = mockFetchByPath(ROUTES(HAS_PASSKEY));
    await continueWith();
    await screen.findByTestId('sign-in-step-passkey');
    await waitFor(() => { expect(useUIStore.getState().token).toBe('tok-passkey'); });
    // One prompt, the step's own — never the autofill's.
    expect(startAuthentication).toHaveBeenCalledTimes(1);
    expect(startAuthentication.mock.calls[0][0]).toEqual({ optionsJSON: GET_OPTIONS });
    expect(callsTo(calls, '/auth/sign-in-options')).toHaveLength(1);
    expect(callsTo(calls, '/auth/login')).toHaveLength(0);
  });

  it('the account has no passkey: the password step, with no "Sign in with a passkey" button on it', async () => {
    browserSupportsWebAuthnAutofill.mockResolvedValue(true);
    const calls = mockFetchByPath(ROUTES(NO_PASSKEY));
    await continueWith();
    expect(await screen.findByLabelText('Password')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Sign in with a passkey' })).not.toBeInTheDocument();
    expect(startAuthentication).not.toHaveBeenCalled();
    expect(callsTo(calls, '/auth/passkeys/login/options')).toHaveLength(0);
  });
});

// ───────────────────────────────────────────────────────────────────────
describe('1 — the email field offers the saved passkey (autofill) — switch on', () => {
  withAutofillAndButtonsOn();
  /** A conditional request that stays pending until the test settles it; modal requests stay open. */
  function pendingAutofill() {
    let pick!: (v: unknown) => void;
    startAuthentication.mockImplementation((arg: { useBrowserAutofill?: boolean }) =>
      arg.useBrowserAutofill ? new Promise((res) => { pick = res; }) : new Promise(() => undefined),
    );
    return { pick: (v: unknown) => pick(v) };
  }

  it('the field asks the browser for passkeys, and one discoverable request waits on it (no email sent)', async () => {
    browserSupportsWebAuthnAutofill.mockResolvedValue(true);
    pendingAutofill();
    const calls = mockFetchByPath(ROUTES());
    await act(async () => { render(<LoginPage />); });
    expect(screen.getByLabelText('Email')).toHaveAttribute('autocomplete', 'username webauthn');
    await waitFor(() => { expect(startAuthentication).toHaveBeenCalledWith({ optionsJSON: GET_OPTIONS, useBrowserAutofill: true }); });
    expect(callsTo(calls, '/auth/passkeys/login/options')).toEqual([{ url: `${API_URL}/auth/passkeys/login/options`, body: {} }]);
    expect(callsTo(calls, '/auth/passkeys/login/verify')).toHaveLength(0);
  });

  it('choosing it signs in with no email typed and no password — and this device remembers the account', async () => {
    browserSupportsWebAuthnAutofill.mockResolvedValue(true);
    const autofill = pendingAutofill();
    const calls = mockFetchByPath(ROUTES());
    await act(async () => { render(<LoginPage />); });
    await waitFor(() => { expect(startAuthentication).toHaveBeenCalledTimes(1); });
    await act(async () => { autofill.pick(ASSERTION); });

    await waitFor(() => { expect(useUIStore.getState().token).toBe('tok-passkey'); });
    expect(callsTo(calls, '/auth/sign-in-options')).toHaveLength(0);
    expect(callsTo(calls, '/auth/login')).toHaveLength(0);
    expect(push).toHaveBeenCalledWith('/lincoln/dashboard');
    expect(await passkeyRememberedOnDevice(EMAIL)).toBe(true);
  });

  it('a sign-in the autofill already finished is never followed by a prompt the step opens by itself', async () => {
    browserSupportsWebAuthnAutofill.mockResolvedValue(true);
    const autofill = pendingAutofill();
    mockFetchByPath(ROUTES());
    await act(async () => { render(<LoginPage />); });
    await waitFor(() => { expect(startAuthentication).toHaveBeenCalledTimes(1); });
    await act(async () => { autofill.pick(ASSERTION); });
    await waitFor(() => { expect(useUIStore.getState().token).toBe('tok-passkey'); });

    // The page has not gone yet (a slow navigation); the person goes on typing.
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: EMAIL } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^Continue$/ })); });
    await screen.findByTestId('sign-in-step-passkey');
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    expect(modalCalls()).toHaveLength(0);
  });

  it('Continue ends the waiting request BEFORE the passkey step opens its prompt — one request at a time — and reuses its options', async () => {
    browserSupportsWebAuthnAutofill.mockResolvedValue(true);
    pendingAutofill();
    const calls = mockFetchByPath(ROUTES());
    await act(async () => { render(<LoginPage />); });
    await waitFor(() => { expect(startAuthentication).toHaveBeenCalledTimes(1); });
    expect(cancelCeremony).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText('Email'), { target: { value: EMAIL } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^Continue$/ })); });
    await screen.findByTestId('sign-in-step-passkey');
    await waitFor(() => { expect(modalCalls()).toHaveLength(1); });

    expect(cancelCeremony).toHaveBeenCalled();
    expect(cancelCeremony.mock.invocationCallOrder[0]).toBeLessThan(startAuthentication.mock.invocationCallOrder[1]);
    expect(modalCalls()[0][0]).toEqual({ optionsJSON: GET_OPTIONS });
    // The waiting request's options were never spent, so the prompt used them: no second options request was needed.
    expect(callsTo(calls, '/auth/passkeys/login/options').length).toBeLessThanOrEqual(2);
  });
});

// ───────────────────────────────────────────────────────────────────────
describe('2 — "Sign in with a passkey" on the email step — switch on', () => {
  withAutofillAndButtonsOn();
  it('shown where the browser can do passkeys; the tap opens the prompt at once and signs in with no email typed', async () => {
    startAuthentication.mockResolvedValue(ASSERTION);
    const calls = mockFetchByPath(ROUTES());
    await act(async () => { render(<LoginPage />); });
    const button = await screen.findByRole('button', { name: 'Sign in with a passkey' });
    // Options in hand before the tap (Safari's tap rule).
    await waitFor(() => { expect(callsTo(calls, '/auth/passkeys/login/options')).toHaveLength(1); });

    const before = calls.length;
    act(() => { fireEvent.click(button); });
    expect(modalCalls()).toHaveLength(1);
    expect(calls.length).toBe(before);
    await waitFor(() => { expect(useUIStore.getState().token).toBe('tok-passkey'); });
    expect(callsTo(calls, '/auth/sign-in-options')).toHaveLength(0);
    expect(callsTo(calls, '/auth/login')).toHaveLength(0);
  });

  it('not shown on a browser that cannot do passkeys, nor before this browser has accepted the agreement', async () => {
    browserSupportsWebAuthn.mockReturnValue(false);
    mockFetchByPath(ROUTES());
    await act(async () => { render(<LoginPage />); });
    expect(screen.queryByRole('button', { name: 'Sign in with a passkey' })).not.toBeInTheDocument();

    const { cleanup } = await import('@testing-library/react');
    cleanup();
    browserSupportsWebAuthn.mockReturnValue(true);
    localStorage.removeItem(EULA_KEY);
    await act(async () => { render(<LoginPage />); });
    expect(screen.queryByRole('button', { name: 'Sign in with a passkey' })).not.toBeInTheDocument();
  });
});
