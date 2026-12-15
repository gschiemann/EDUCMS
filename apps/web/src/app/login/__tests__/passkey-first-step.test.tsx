/**
 * Step 2 knows whether you have a passkey — this device's note (2026-12-11).
 *
 * Owner: "login should start with just email and then next page knows if u
 * got passkey or needs password".
 *
 *   STEP 1   the email and Continue.
 *   STEP 2   single sign-on when the DOMAIN has it (unchanged); otherwise
 *            • this browser can do passkeys AND this device remembers a
 *              passkey for that email → "Use your passkey" (passwordless),
 *              with "Use your password instead" under it;
 *            • otherwise → the password form, exactly as before.
 *
 * WHAT THIS FILE PINS: the passkey step chosen by the DEVICE NOTE, and its
 * TAP. Its two neighbours are switched OFF here (mocked below): the email
 * field's autofill + "Sign in with a passkey" button
 * (`PASSKEY_AUTOFILL_AND_SIGN_IN_BUTTONS`), and the step's prompt opening by
 * itself (`PASSKEY_STEP_OPENS_ITSELF`) — so every test here is also the path a
 * browser takes when it refuses a prompt nobody tapped for. Since 2026-12-15
 * all three are on as shipped, and the server's `passkey: true` chooses the
 * step too; `passkey-account-step.test.tsx` covers that with the real
 * switches.
 *
 * The rules that must never move: the sign-in-options request is exactly
 * `{ email }`; the passkey options request sends nothing about the person.
 *
 * `fetch` is mocked by URL; `@simplewebauthn/browser` is mocked (jsdom has no
 * authenticator); WebCrypto is installed so the device memory is the real one.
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

const clogInfo = jest.fn();
jest.mock('@/lib/client-logger', () => ({
  clog: { info: (...a: unknown[]) => clogInfo(...a), warn: jest.fn(), error: jest.fn() },
}));

jest.mock('@/lib/session-client', () => ({
  adoptRememberedSession: () => Promise.resolve(true),
  hasRememberMarker: () => false,
  refreshRememberedSession: () => Promise.resolve(false),
}));

const browserSupportsWebAuthn = jest.fn();
const startAuthentication = jest.fn();
const startRegistration = jest.fn();
const platformAuthenticatorIsAvailable = jest.fn();
const cancelCeremony = jest.fn();
jest.mock('@simplewebauthn/browser', () => ({
  browserSupportsWebAuthn: (...a: unknown[]) => browserSupportsWebAuthn(...a),
  browserSupportsWebAuthnAutofill: () => Promise.resolve(false),
  startAuthentication: (...a: unknown[]) => startAuthentication(...a),
  startRegistration: (...a: unknown[]) => startRegistration(...a),
  platformAuthenticatorIsAvailable: (...a: unknown[]) => platformAuthenticatorIsAvailable(...a),
  WebAuthnAbortService: { cancelCeremony: (...a: unknown[]) => cancelCeremony(...a) },
}));

// The three switches (lib/passkey-sign-in-mode.ts). The passkey step is on as
// shipped; the autofill/button and the prompt opening by itself are OFF in
// this file (see the header) unless a test says otherwise.
let mockPasskeyFirst = true;
let mockOldEntry = false;
let mockOpensItself = false;
jest.mock('@/lib/passkey-sign-in-mode', () => ({
  get PASSKEY_FIRST_ON_KNOWN_DEVICE() { return mockPasskeyFirst; },
  get PASSKEY_AUTOFILL_AND_SIGN_IN_BUTTONS() { return mockOldEntry; },
  get PASSKEY_STEP_OPENS_ITSELF() { return mockOpensItself; },
}));

import LoginPage from '../page';
import { useUIStore } from '@/store/ui-store';
import { API_URL } from '@/lib/api-url';
import { passkeyOnDeviceRecord, passkeyRememberedOnDevice, rememberPasskeyOnDevice } from '@/lib/passkey-on-device';
import { KEEP_SIGNED_IN_KEY, passkeyUserHandleFor } from '@/lib/keep-signed-in';

type Reply = { ok?: boolean; status?: number; body?: unknown };
type Call = { url: string; body: Record<string, unknown> | undefined };

/** Route replies by URL suffix, longest match first; a route may be a queue. */
function mockFetchByPath(routes: Record<string, Reply | Reply[]>): Call[] {
  const calls: Call[] = [];
  const keys = Object.keys(routes).sort((a, b) => b.length - a.length);
  (global as unknown as { fetch: unknown }).fetch = jest.fn((url: string, init?: RequestInit) => {
    calls.push({ url: String(url), body: init?.body ? JSON.parse(String(init.body)) : undefined });
    const key = keys.find((k) => String(url).endsWith(k));
    const route = key ? routes[key] : undefined;
    const r: Reply = Array.isArray(route) ? (route.length > 1 ? route.shift()! : route[0]) : route ?? { ok: false, status: 404, body: {} };
    return Promise.resolve({
      ok: r.ok ?? true,
      status: r.status ?? 200,
      json: () => Promise.resolve(r.body ?? {}),
    });
  });
  return calls;
}

const EMAIL = 'pat@lincoln.example';
const EULA_KEY = 'edu_cms_eula_accepted_v1.0';
const USER = { id: 'u1', email: EMAIL, role: 'SCHOOL_ADMIN', tenantSlug: 'lincoln', tenantId: 't1' };
const SESSION = { access_token: 'tok-passkey', user: USER };
const GET_OPTIONS = { challenge: 'Y2hhbGw', rpId: 'venue-os.app' };
const ASSERTION = { id: 'cred-1', rawId: 'cred-1', type: 'public-key', response: {}, authenticatorAttachment: 'platform' };
const NO_SSO: Reply = { body: { password: true, sso: null } };
const SSO_GOOGLE: Reply = { body: { password: true, sso: { tenantSlug: 'lincoln', provider: 'oidc', label: 'Google' } } };

const ROUTES = (): Record<string, Reply | Reply[]> => ({
  '/auth/sign-in-options': NO_SSO,
  '/auth/passkeys/login/options': { body: { options: GET_OPTIONS, challengeId: 'ch-1' } },
  '/auth/passkeys/login/verify': { body: SESSION },
  '/auth/login': { body: { ...SESSION, access_token: 'tok-password' } },
});

const callsTo = (calls: Call[], path: string) => calls.filter((c) => c.url === `${API_URL}${path}`);
const navigatedTo = () => [...push.mock.calls, ...replace.mock.calls].map((c) => c[0]);

function domError(name: string): Error {
  const e = new Error(`${name} raised`);
  e.name = name;
  return e;
}

async function continueWith(email = EMAIL) {
  await act(async () => { render(<LoginPage />); });
  fireEvent.change(screen.getByLabelText('Email'), { target: { value: email } });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^Continue$/ })); });
}

/** Find, then tap inside act() (never `findBy` inside act). */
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
  mockPasskeyFirst = true;
  mockOldEntry = false;
  mockOpensItself = false;
  push.mockReset();
  replace.mockReset();
  clogInfo.mockReset();
  browserSupportsWebAuthn.mockReset();
  browserSupportsWebAuthn.mockReturnValue(true);
  startAuthentication.mockReset();
  startRegistration.mockReset();
  platformAuthenticatorIsAvailable.mockReset();
  platformAuthenticatorIsAvailable.mockResolvedValue(false);
  cancelCeremony.mockReset();
  useUIStore.setState({ token: null, user: null });
  localStorage.clear();
  sessionStorage.clear();
  localStorage.setItem(EULA_KEY, 'yes');
});

// ───────────────────────────────────────────────────────────────────────
describe('PASSKEY_AUTOFILL_AND_SIGN_IN_BUTTONS = false (its kill switch): step 1 is the email and Continue only', () => {
  it('no passkey autofill and no passkey button, even on a device that remembers a passkey', async () => {
    await rememberPasskeyOnDevice(EMAIL);
    const calls = mockFetchByPath(ROUTES());
    await act(async () => { render(<LoginPage />); });
    expect(screen.getByLabelText('Email')).toHaveAttribute('autocomplete', 'username');
    expect(screen.queryByRole('button', { name: /passkey/i })).not.toBeInTheDocument();
    // Nothing is fetched before Continue.
    expect(calls).toEqual([]);
  });
});

// ───────────────────────────────────────────────────────────────────────
describe('a device that remembers a passkey for that email → the passkey step', () => {
  it('"Use your passkey" is the primary, focused control; the password is one tap away; the step is announced', async () => {
    await rememberPasskeyOnDevice(EMAIL);
    mockFetchByPath(ROUTES());
    await continueWith();

    expect(await screen.findByTestId('sign-in-step-passkey')).toBeInTheDocument();
    const primary = screen.getByRole('button', { name: 'Use your passkey' });
    expect(document.activeElement).toBe(primary);
    expect(screen.getByRole('button', { name: 'Use your password instead' })).toBeEnabled();
    expect(screen.queryByLabelText('Password')).not.toBeInTheDocument();
    expect(screen.getByTestId('sign-in-email')).toHaveTextContent(EMAIL);
    // Says which passkey to choose, so a sheet that lists several accounts is not a guess.
    expect(screen.getByText(`This device has a passkey for this account. When your device asks, choose the passkey for ${EMAIL}.`)).toBeInTheDocument();
    await waitFor(() => { expect(screen.getByTestId('sign-in-step-announcement')).toHaveTextContent(`Use your passkey to sign in as ${EMAIL}.`); });
  });

  it('the options are in hand BEFORE the tap, and the passkey signs in with no password', async () => {
    await rememberPasskeyOnDevice(EMAIL);
    const calls = mockFetchByPath(ROUTES());
    startAuthentication.mockResolvedValue(ASSERTION);
    await continueWith();
    await screen.findByTestId('sign-in-step-passkey');

    // Prefetched as the step opened — and the request carries nothing about the person.
    await waitFor(() => { expect(callsTo(calls, '/auth/passkeys/login/options')).toHaveLength(1); });
    expect(callsTo(calls, '/auth/passkeys/login/options')[0].body).toEqual({});

    const before = calls.length;
    const primary = screen.getByRole('button', { name: 'Use your passkey' });
    act(() => { fireEvent.click(primary); });
    // SAFARI USER GESTURE: the ceremony started inside the tap, before any request.
    expect(startAuthentication).toHaveBeenCalledWith({ optionsJSON: GET_OPTIONS });
    expect(calls.length).toBe(before);

    await waitFor(() => { expect(useUIStore.getState().token).toBe('tok-passkey'); });
    await waitFor(() => { expect(navigatedTo()).toContain('/lincoln/dashboard'); });
    expect(callsTo(calls, '/auth/passkeys/login/verify')[0].body).toEqual({ challengeId: 'ch-1', response: ASSERTION, rememberMe: false });
    expect(callsTo(calls, '/auth/login')).toHaveLength(0);
  });

  it('"Use your password instead" opens the normal password form, and the password signs in', async () => {
    await rememberPasskeyOnDevice(EMAIL);
    const calls = mockFetchByPath(ROUTES());
    await continueWith();
    await tap('Use your password instead');

    const password = await screen.findByLabelText('Password');
    expect(document.activeElement).toBe(password);
    expect(screen.getByTestId('sign-in-step-password')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Use your passkey' })).not.toBeInTheDocument();
    await waitFor(() => { expect(screen.getByTestId('sign-in-step-announcement')).toHaveTextContent(`Enter the password for ${EMAIL}.`); });
    expect(startAuthentication).not.toHaveBeenCalled();

    fireEvent.change(password, { target: { value: 'hunter2hunter2' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^Sign in$/ })); });
    await waitFor(() => { expect(useUIStore.getState().token).toBe('tok-password'); });
    expect(callsTo(calls, '/auth/login')[0].body).toEqual({ email: EMAIL, password: 'hunter2hunter2', rememberMe: false });
  });

  it('a dismissed sheet keeps the person on the step: a calm note, both choices, and a fresh set of options for the next tap', async () => {
    await rememberPasskeyOnDevice(EMAIL);
    const calls = mockFetchByPath(ROUTES());
    startAuthentication.mockImplementationOnce(
      () => new Promise((_, reject) => setTimeout(() => reject(domError('NotAllowedError')), 2_100)),
    );
    await continueWith();
    await screen.findByTestId('sign-in-step-passkey');
    await waitFor(() => { expect(callsTo(calls, '/auth/passkeys/login/options')).toHaveLength(1); });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Use your passkey' }));
      await new Promise((r) => setTimeout(r, 2_200));
    });

    expect(await screen.findByTestId('passkey-step-missed')).toHaveTextContent(
      'No passkey was used. Try it again, or use your password instead.',
    );
    expect(screen.queryByRole('alert')).not.toBeInTheDocument(); // a cancel is a decision, not an error
    expect(screen.getByTestId('sign-in-step-passkey')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Use your passkey' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Use your password instead' })).toBeEnabled();
    await waitFor(() => { expect(callsTo(calls, '/auth/passkeys/login/options')).toHaveLength(2); });

    // And the password is still right there.
    await tap('Use your password instead');
    expect(await screen.findByLabelText('Password')).toBeInTheDocument();
  }, 10_000);

  it('a refused verify keeps both choices too', async () => {
    await rememberPasskeyOnDevice(EMAIL);
    mockFetchByPath({ ...ROUTES(), '/auth/passkeys/login/verify': { ok: false, status: 401, body: { code: 'PASSKEY_VERIFICATION_FAILED' } } });
    startAuthentication.mockResolvedValue(ASSERTION);
    await continueWith();
    await tap('Use your passkey');
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Use your passkey' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Use your password instead' })).toBeEnabled();
    expect(useUIStore.getState().token).toBeNull();
  });

  it('"Use your password instead" works even while a sheet is still pending (it is abandoned)', async () => {
    await rememberPasskeyOnDevice(EMAIL);
    mockFetchByPath(ROUTES());
    startAuthentication.mockReturnValue(new Promise(() => undefined));
    await continueWith();
    await tap('Use your passkey');
    await tap('Use your password instead');
    expect(cancelCeremony).toHaveBeenCalled();
    expect(await screen.findByLabelText('Password')).toBeInTheDocument();
  });

  it('the browser\'s Back returns to step 1 with the address kept', async () => {
    await rememberPasskeyOnDevice(EMAIL);
    mockFetchByPath(ROUTES());
    await continueWith();
    await screen.findByTestId('sign-in-step-passkey');
    await act(async () => { window.dispatchEvent(new PopStateEvent('popstate')); });
    expect(screen.getByTestId('sign-in-step-email')).toBeInTheDocument();
    expect(screen.getByLabelText('Email')).toHaveValue(EMAIL);
  });

  it('the EULA gates it like the password: a browser that has not accepted gets the checkbox, and no ceremony without it', async () => {
    await rememberPasskeyOnDevice(EMAIL);
    localStorage.removeItem(EULA_KEY);
    mockFetchByPath(ROUTES());
    await continueWith();
    await screen.findByTestId('sign-in-step-passkey');
    const box = screen.getByRole('checkbox', { name: /End User License Agreement/ });
    expect(document.activeElement).toBe(box);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Use your passkey' })); });
    expect(startAuthentication).not.toHaveBeenCalled();
    expect(await screen.findByRole('alert')).toBeInTheDocument();
  });

  it('a passkey for ANOTHER account on an entry with no stored handle: the existing verify decides who it is, the device remembers that account, it is logged — and the person is TOLD before going on', async () => {
    await rememberPasskeyOnDevice(EMAIL);
    const other = { ...USER, id: 'u2', email: 'casey@lincoln.example' };
    mockFetchByPath({ ...ROUTES(), '/auth/passkeys/login/verify': { body: { access_token: 'tok-other', user: other } } });
    startAuthentication.mockResolvedValue(ASSERTION);
    await continueWith();
    await tap('Use your passkey');
    expect(await screen.findByTestId('passkey-other-account')).toHaveTextContent(
      `You're signed in as casey@lincoln.example, not ${EMAIL}.`,
    );
    expect(useUIStore.getState().token).toBeNull();
    expect(navigatedTo()).toEqual([]);
    expect(await passkeyRememberedOnDevice('casey@lincoln.example')).toBe(true);
    expect(clogInfo).toHaveBeenCalledWith('auth', 'Passkey signed in a different account than the address typed', {});
    const go = screen.getByRole('button', { name: 'Continue as casey@lincoln.example' });
    expect(document.activeElement).toBe(go);
    await act(async () => { fireEvent.click(go); });
    await waitFor(() => { expect(useUIStore.getState().token).toBe('tok-other'); });
    // The EULA is recorded for the account that signed in, not the address typed.
    expect(localStorage.getItem(`${EULA_KEY}_by`)).toBe('casey@lincoln.example');
  });
});

// ───────────────────────────────────────────────────────────────────────
describe('otherwise → the password form, exactly as before', () => {
  it('a device that remembers nothing for this email gets the password form — and no passkey request', async () => {
    await rememberPasskeyOnDevice('someone-else@lincoln.example');
    const calls = mockFetchByPath(ROUTES());
    await continueWith();
    expect(await screen.findByLabelText('Password')).toBeInTheDocument();
    expect(screen.queryByTestId('sign-in-step-passkey')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /passkey/i })).not.toBeInTheDocument();
    expect(callsTo(calls, '/auth/passkeys/login/options')).toHaveLength(0);
  });

  it('a browser that cannot do passkeys gets the password form even on a remembered device', async () => {
    await rememberPasskeyOnDevice(EMAIL);
    browserSupportsWebAuthn.mockReturnValue(false);
    mockFetchByPath(ROUTES());
    await continueWith();
    expect(await screen.findByLabelText('Password')).toBeInTheDocument();
    expect(screen.queryByTestId('sign-in-step-passkey')).not.toBeInTheDocument();
  });

  it('single sign-on still wins: a domain with SSO shows the SSO step, whatever this device remembers', async () => {
    await rememberPasskeyOnDevice(EMAIL);
    mockFetchByPath({ ...ROUTES(), '/auth/sign-in-options': SSO_GOOGLE });
    await continueWith();
    expect(await screen.findByTestId('sign-in-step-sso')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Continue with Google' })).toBeInTheDocument();
    expect(screen.queryByTestId('sign-in-step-passkey')).not.toBeInTheDocument();
  });
});

// ───────────────────────────────────────────────────────────────────────
describe('the switch off gives the old behaviour', () => {
  it('PASSKEY_FIRST_ON_KNOWN_DEVICE = false: a remembered device gets the password form, and no passkey request is made', async () => {
    mockPasskeyFirst = false;
    await rememberPasskeyOnDevice(EMAIL);
    const calls = mockFetchByPath(ROUTES());
    await continueWith();
    expect(await screen.findByLabelText('Password')).toBeInTheDocument();
    expect(screen.queryByTestId('sign-in-step-passkey')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /passkey/i })).not.toBeInTheDocument();
    expect(callsTo(calls, '/auth/passkeys/login/options')).toHaveLength(0);
    await waitFor(() => { expect(screen.getByTestId('sign-in-step-announcement')).toHaveTextContent(`Enter the password for ${EMAIL}.`); });
  });
  it('PASSKEY_FIRST_ON_KNOWN_DEVICE = false: a password sign-in clears nothing on this device (the memory is written and kept as before)', async () => {
    mockPasskeyFirst = false;
    await rememberPasskeyOnDevice(EMAIL);
    mockFetchByPath(ROUTES());
    await continueWith();
    fireEvent.change(await screen.findByLabelText('Password'), { target: { value: 'hunter2hunter2' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^Sign in$/ })); });
    await waitFor(() => { expect(useUIStore.getState().token).toBe('tok-password'); });
    expect(await passkeyRememberedOnDevice(EMAIL)).toBe(true);
    // The EULA is recorded for the address typed, as before.
    expect(localStorage.getItem(`${EULA_KEY}_by`)).toBe(EMAIL);
  });
});

// ───────────────────────────────────────────────────────────────────────
describe('the lookup request carries nothing but the address', () => {
  it('the sign-in-options request is exactly { email }, and identical whether or not this device remembers a passkey', async () => {
    const known = mockFetchByPath(ROUTES());
    await rememberPasskeyOnDevice(EMAIL);
    await continueWith();
    await screen.findByTestId('sign-in-step-passkey');
    const knownLookup = callsTo(known, '/auth/sign-in-options');

    localStorage.removeItem('venueos_passkey_on_device.v1');
    const { cleanup } = await import('@testing-library/react');
    cleanup();
    const unknown = mockFetchByPath(ROUTES());
    await continueWith();
    await screen.findByLabelText('Password');
    const unknownLookup = callsTo(unknown, '/auth/sign-in-options');

    expect(knownLookup).toEqual([{ url: `${API_URL}/auth/sign-in-options`, body: { email: EMAIL } }]);
    expect(unknownLookup).toEqual(knownLookup);
  });

  it('only the exact `passkey: true` counts (2026-12-15): another account-ish field, or a string, changes nothing', async () => {
    mockFetchByPath({ ...ROUTES(), '/auth/sign-in-options': { body: { password: true, sso: null, passkey: 'yes', hasPasskey: true } } });
    await continueWith();
    // Nothing remembered on this device and no `passkey: true` → the password form.
    expect(await screen.findByLabelText('Password')).toBeInTheDocument();
    expect(screen.queryByTestId('sign-in-step-passkey')).not.toBeInTheDocument();
  });

  it('PASSKEY_FIRST_ON_KNOWN_DEVICE = false: the server\'s `passkey: true` is ignored too — the password form', async () => {
    mockPasskeyFirst = false;
    mockFetchByPath({ ...ROUTES(), '/auth/sign-in-options': { body: { password: true, sso: null, passkey: true } } });
    await continueWith();
    expect(await screen.findByLabelText('Password')).toBeInTheDocument();
    expect(screen.queryByTestId('sign-in-step-passkey')).not.toBeInTheDocument();
  });
});

// ───────────────────────────────────────────────────────────────────────
describe('remembering the device: only where the passkey really is on it', () => {
  const MFA_ROUTES = (): Record<string, Reply | Reply[]> => ({
    ...ROUTES(),
    '/auth/login': { body: { mfaRequired: true, mfaToken: 'mfa-1', mfaMethods: ['passkey'] } },
    '/auth/mfa/challenge/passkey/options': { body: { options: GET_OPTIONS } },
    '/auth/mfa/challenge/passkey': { body: SESSION },
  });

  async function passwordThenPasskey() {
    await continueWith();
    fireEvent.change(await screen.findByLabelText('Password'), { target: { value: 'hunter2hunter2' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^Sign in$/ })); });
    await tap('Use your passkey');
    await waitFor(() => { expect(useUIStore.getState().token).toBe('tok-passkey'); });
  }

  it('a second-factor passkey used ON this device is remembered — the next sign-in here gets the passkey step', async () => {
    mockFetchByPath(MFA_ROUTES());
    startAuthentication.mockResolvedValue(ASSERTION);
    await passwordThenPasskey();
    expect(await passkeyRememberedOnDevice(EMAIL)).toBe(true);
  });

  it('a second-factor passkey answered from ANOTHER device (QR code / phone nearby) is not', async () => {
    mockFetchByPath(MFA_ROUTES());
    startAuthentication.mockResolvedValue({ ...ASSERTION, authenticatorAttachment: 'cross-platform' });
    await passwordThenPasskey();
    expect(await passkeyRememberedOnDevice(EMAIL)).toBe(false);
  });

  it('a passwordless passkey from another device does not mark the account it signed in', async () => {
    await rememberPasskeyOnDevice(EMAIL);
    const other = { ...USER, id: 'u2', email: 'casey@lincoln.example' };
    mockFetchByPath({ ...ROUTES(), '/auth/passkeys/login/verify': { body: { access_token: 'tok-other', user: other } } });
    startAuthentication.mockResolvedValue({ ...ASSERTION, authenticatorAttachment: 'cross-platform' });
    await continueWith();
    await tap('Use your passkey');
    await tap('Continue as casey@lincoln.example');
    await waitFor(() => { expect(useUIStore.getState().token).toBe('tok-other'); });
    expect(await passkeyRememberedOnDevice('casey@lincoln.example')).toBe(false);
  });
});

// ───────────────────────────────────────────────────────────────────────
// Review fixes (2026-12-11).
const handleOf = async (userId: string) => (await passkeyUserHandleFor(userId))!;

describe('the typed email is bound to the passkey on this device', () => {
  it('a remembered handle that differs from the passkey picked: NO verify, a clear message, both choices', async () => {
    await rememberPasskeyOnDevice(EMAIL, await handleOf('u1'));
    const calls = mockFetchByPath(ROUTES());
    startAuthentication.mockResolvedValue({ ...ASSERTION, response: { userHandle: await handleOf('u2') } });
    await continueWith();
    await tap('Use your passkey');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      `That passkey belongs to a different account. Choose the one for ${EMAIL}, or change the email.`,
    );
    expect(callsTo(calls, '/auth/passkeys/login/verify')).toHaveLength(0);
    expect(useUIStore.getState().token).toBeNull();
    expect(screen.getByRole('button', { name: 'Use your passkey' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Use your password instead' })).toBeEnabled();
  });

  it('the matching handle signs in straight away, and the handle is kept', async () => {
    await rememberPasskeyOnDevice(EMAIL, await handleOf('u1'));
    mockFetchByPath(ROUTES());
    startAuthentication.mockResolvedValue({ ...ASSERTION, response: { userHandle: await handleOf('u1') } });
    await continueWith();
    await tap('Use your passkey');
    await waitFor(() => { expect(useUIStore.getState().token).toBe('tok-passkey'); });
    expect(screen.queryByTestId('passkey-other-account')).not.toBeInTheDocument();
    expect((await passkeyOnDeviceRecord(EMAIL)).userHandle).toBe(await handleOf('u1'));
  });

  it('a passkey sign-in stores the account\'s handle beside an old entry that had none', async () => {
    await rememberPasskeyOnDevice(EMAIL);
    mockFetchByPath(ROUTES());
    startAuthentication.mockResolvedValue(ASSERTION);
    await continueWith();
    await tap('Use your passkey');
    await waitFor(() => { expect(useUIStore.getState().token).toBe('tok-passkey'); });
    expect((await passkeyOnDeviceRecord(EMAIL)).userHandle).toBe(await handleOf('u1'));
  });

  it('the different-account notice can be declined: back to step 1, nobody signed in', async () => {
    await rememberPasskeyOnDevice(EMAIL);
    const other = { ...USER, id: 'u2', email: 'casey@lincoln.example' };
    mockFetchByPath({ ...ROUTES(), '/auth/passkeys/login/verify': { body: { access_token: 'tok-other', user: other } } });
    startAuthentication.mockResolvedValue(ASSERTION);
    await continueWith();
    await tap('Use your passkey');
    await tap('Use a different account');
    expect(screen.getByTestId('sign-in-step-email')).toBeInTheDocument();
    expect(useUIStore.getState().token).toBeNull();
    expect(navigatedTo()).toEqual([]);
  });

  it('the post-sign-in offer remembers the account that signed in, not the address typed', async () => {
    await rememberPasskeyOnDevice(EMAIL);
    platformAuthenticatorIsAvailable.mockResolvedValue(true);
    const other = { ...USER, id: 'u2', email: 'casey@lincoln.example' };
    const GRANT = 'Gr4nt_' + 'x'.repeat(35) + '-9';
    mockFetchByPath({
      ...ROUTES(),
      '/auth/passkeys/login/verify': {
        body: { access_token: 'tok-other', user: other, passkeyEnrollment: { grant: GRANT, expiresAt: '2026-12-11T12:10:00Z' } },
      },
      '/auth/passkeys/register/options': { body: { options: { challenge: 'Y3JlYXRl', rp: { id: 'venue-os.app', name: 'VenueOS' }, user: { id: 'dXNlcg', name: 'a', displayName: 'A' } } } },
      '/auth/passkeys/register/verify': { body: { passkey: { id: 'pk-2' } } },
    });
    // The passkey used to sign in was from another device, so the sign-in itself marks nothing.
    startAuthentication.mockResolvedValue({ ...ASSERTION, authenticatorAttachment: 'cross-platform' });
    startRegistration.mockResolvedValue({ id: 'cred-new', rawId: 'cred-new', type: 'public-key', response: {}, authenticatorAttachment: 'platform' });
    await continueWith();
    await tap('Use your passkey');
    await tap('Continue as casey@lincoln.example');
    await tap(/^Add a passkey/);
    await waitFor(async () => { expect(await passkeyRememberedOnDevice('casey@lincoln.example')).toBe(true); });
    expect((await passkeyOnDeviceRecord('casey@lincoln.example')).userHandle).toBe(await handleOf('u2'));
  });
});

describe('a throttled options request (429) is calm and never retried faster', () => {
  it('the prefetch gets 429: a calm note, the password becomes the primary choice, and nothing re-asks on focus', async () => {
    await rememberPasskeyOnDevice(EMAIL);
    const calls = mockFetchByPath({ ...ROUTES(), '/auth/passkeys/login/options': { ok: false, status: 429, body: { message: 'ThrottlerException: Too Many Requests' } } });
    await continueWith();
    expect(await screen.findByTestId('passkey-step-busy')).toHaveTextContent(
      'Passkey sign-in is busy on this network right now. Use your password, or try your passkey again in a minute.',
    );
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Use your password instead' }).className).toContain('bg-indigo-600');
    expect(screen.getByRole('button', { name: 'Use your passkey' }).className).not.toContain('bg-indigo-600');
    expect(callsTo(calls, '/auth/passkeys/login/options')).toHaveLength(1);

    await act(async () => { window.dispatchEvent(new Event('focus')); });
    expect(callsTo(calls, '/auth/passkeys/login/options')).toHaveLength(1);

    // A tap still tries once (the person asked) — and a second 429 adds no request after it.
    await tap('Use your passkey');
    expect(callsTo(calls, '/auth/passkeys/login/options')).toHaveLength(2);
    expect(startAuthentication).not.toHaveBeenCalled();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    expect(callsTo(calls, '/auth/passkeys/login/options')).toHaveLength(2);

    await tap('Use your password instead');
    expect(await screen.findByLabelText('Password')).toBeInTheDocument();
  });
});

describe('a stale device entry is cleared once a credential proves it wrong', () => {
  async function passwordSignIn(loginReply: Reply) {
    await rememberPasskeyOnDevice(EMAIL);
    mockFetchByPath({ ...ROUTES(), '/auth/login': loginReply });
    await continueWith();
    await tap('Use your password instead');
    fireEvent.change(await screen.findByLabelText('Password'), { target: { value: 'hunter2hunter2' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^Sign in$/ })); });
  }

  it('a password sign-in that completes with no second step → forgotten', async () => {
    await passwordSignIn({ body: { ...SESSION, access_token: 'tok-password' } });
    await waitFor(() => { expect(useUIStore.getState().token).toBe('tok-password'); });
    expect(await passkeyRememberedOnDevice(EMAIL)).toBe(false);
  });

  it('a second step that does not include a passkey → forgotten', async () => {
    await passwordSignIn({ body: { mfaRequired: true, mfaToken: 'mfa-1', mfaMethods: ['totp'] } });
    await waitFor(async () => { expect(await passkeyRememberedOnDevice(EMAIL)).toBe(false); });
  });

  it('a second step that includes a passkey → kept', async () => {
    await passwordSignIn({ body: { mfaRequired: true, mfaToken: 'mfa-1', mfaMethods: ['passkey', 'totp'] } });
    await screen.findByRole('button', { name: 'Use your passkey' });
    expect(await passkeyRememberedOnDevice(EMAIL)).toBe(true);
  });

  it('an older API that sends no mfaMethods → kept (absence proves nothing)', async () => {
    await passwordSignIn({ body: { mfaRequired: true, mfaToken: 'mfa-1' } });
    await screen.findByLabelText(/code/i);
    expect(await passkeyRememberedOnDevice(EMAIL)).toBe(true);
  });

  it('a 401 on the passkey step\'s verify → forgotten', async () => {
    await rememberPasskeyOnDevice(EMAIL);
    mockFetchByPath({ ...ROUTES(), '/auth/passkeys/login/verify': { ok: false, status: 401, body: { code: 'PASSKEY_VERIFICATION_FAILED' } } });
    startAuthentication.mockResolvedValue(ASSERTION);
    await continueWith();
    await tap('Use your passkey');
    await screen.findByRole('alert');
    expect(await passkeyRememberedOnDevice(EMAIL)).toBe(false);
  });
});

describe('leaving the passkey step', () => {
  it('Change clears the step\'s note (it never leaks onto step 1) and abandons an open sheet', async () => {
    await rememberPasskeyOnDevice(EMAIL);
    mockFetchByPath(ROUTES());
    startAuthentication.mockImplementationOnce(
      () => new Promise((_, reject) => setTimeout(() => reject(domError('NotAllowedError')), 2_100)),
    );
    await continueWith();
    await screen.findByTestId('sign-in-step-passkey');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Use your passkey' }));
      await new Promise((r) => setTimeout(r, 2_200));
    });
    await screen.findByTestId('passkey-step-missed');
    await tap('Change email address');
    expect(screen.getByTestId('sign-in-step-email')).toBeInTheDocument();
    expect(screen.queryByTestId('passkey-none-hint')).not.toBeInTheDocument();
    expect(screen.queryByTestId('passkey-step-missed')).not.toBeInTheDocument();

    // And with a sheet still open, Change abandons it.
    startAuthentication.mockReturnValue(new Promise(() => undefined));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^Continue$/ })); });
    await tap('Use your passkey');
    cancelCeremony.mockReset();
    await tap('Change email address');
    expect(cancelCeremony).toHaveBeenCalled();
    expect(screen.getByRole('button', { name: /^Continue$/ })).toBeEnabled();
  }, 10_000);

  it('a ceremony that settles AFTER "Use your password instead" is not verified, and leaves no note', async () => {
    await rememberPasskeyOnDevice(EMAIL);
    const calls = mockFetchByPath(ROUTES());
    let resolveSheet: (v: unknown) => void = () => undefined;
    startAuthentication.mockImplementation(() => new Promise((r) => { resolveSheet = r; }));
    await continueWith();
    await tap('Use your passkey');
    await tap('Use your password instead');
    const optionsBefore = callsTo(calls, '/auth/passkeys/login/options').length;
    await act(async () => { resolveSheet(ASSERTION); });
    expect(callsTo(calls, '/auth/passkeys/login/verify')).toHaveLength(0);
    expect(useUIStore.getState().token).toBeNull();
    expect(screen.getByLabelText('Password')).toBeInTheDocument();
    // No re-prefetch for a step that is gone.
    expect(callsTo(calls, '/auth/passkeys/login/options')).toHaveLength(optionsBefore);
  });

  it('a verify that lands after the person pressed Change does not sign them in, and Continue is usable', async () => {
    await rememberPasskeyOnDevice(EMAIL);
    let answerVerify: () => void = () => undefined;
    const calls = mockFetchByPath(ROUTES());
    const routed = global.fetch as jest.Mock;
    (global as unknown as { fetch: unknown }).fetch = jest.fn((url: string, init?: RequestInit) => {
      if (String(url).endsWith('/auth/passkeys/login/verify')) {
        calls.push({ url: String(url), body: init?.body ? JSON.parse(String(init.body)) : undefined });
        return new Promise((resolve) => {
          answerVerify = () => resolve({ ok: true, status: 200, json: () => Promise.resolve(SESSION) });
        });
      }
      return routed(url, init);
    });
    startAuthentication.mockResolvedValue(ASSERTION);
    await continueWith();
    await tap('Use your passkey');
    await waitFor(() => { expect(callsTo(calls, '/auth/passkeys/login/verify')).toHaveLength(1); });
    await tap('Change email address');
    await act(async () => { answerVerify(); });
    expect(useUIStore.getState().token).toBeNull();
    expect(navigatedTo()).toEqual([]);
    expect(screen.getByTestId('sign-in-step-email')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Continue$/ })).toBeEnabled();
  });
});

describe('"Keep me signed in" is on the passkey step', () => {
  it('shown, and what it says is what the verify sends', async () => {
    await rememberPasskeyOnDevice(EMAIL);
    const calls = mockFetchByPath(ROUTES());
    startAuthentication.mockResolvedValue(ASSERTION);
    await continueWith();
    const box = await screen.findByRole('checkbox', { name: 'Keep me signed in' });
    expect(box).not.toBeChecked();
    fireEvent.click(box);
    await tap('Use your passkey');
    await waitFor(() => { expect(useUIStore.getState().token).toBe('tok-passkey'); });
    expect(callsTo(calls, '/auth/passkeys/login/verify')[0].body!.rememberMe).toBe(true);
  });

  it('starts ticked when that account chose it last time on this browser (visible, not silent)', async () => {
    const handle = await handleOf('u1');
    await rememberPasskeyOnDevice(EMAIL, handle);
    localStorage.setItem(KEEP_SIGNED_IN_KEY, JSON.stringify([handle]));
    mockFetchByPath(ROUTES());
    await continueWith();
    expect(await screen.findByRole('checkbox', { name: 'Keep me signed in' })).toBeChecked();
  });
});

describe('PASSKEY_STEP_OPENS_ITSELF = false (its kill switch): the step waits for the tap', () => {
  it('arrival opens no prompt; the tap does', async () => {
    await rememberPasskeyOnDevice(EMAIL);
    mockFetchByPath(ROUTES());
    startAuthentication.mockResolvedValue(ASSERTION);
    await continueWith();
    await screen.findByTestId('sign-in-step-passkey');
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    expect(startAuthentication).not.toHaveBeenCalled();
    await tap('Use your passkey');
    await waitFor(() => { expect(useUIStore.getState().token).toBe('tok-passkey'); });
  });
});

describe('focus', () => {
  it('the primary button is never `disabled` while busy (it would drop focus) — aria-disabled instead', async () => {
    await rememberPasskeyOnDevice(EMAIL);
    mockFetchByPath(ROUTES());
    startAuthentication.mockReturnValue(new Promise(() => undefined));
    await continueWith();
    const primary = await screen.findByRole('button', { name: 'Use your passkey' });
    await act(async () => { fireEvent.click(primary); });
    expect(primary).not.toHaveAttribute('disabled');
    expect(primary).toHaveAttribute('aria-disabled', 'true');
    expect(document.activeElement).toBe(primary);
    // A second tap while busy starts nothing.
    await act(async () => { fireEvent.click(primary); });
    expect(startAuthentication).toHaveBeenCalledTimes(1);
  });
});
