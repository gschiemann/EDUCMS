/**
 * Step 2 knows whether you have a passkey — decided by THIS DEVICE
 * (2026-12-11).
 *
 * Owner: "login should start with just email and then next page knows if u
 * got passkey or needs password".
 *
 *   STEP 1   the email and Continue. Nothing else (no autofill, no passkey
 *            button — `PASSKEY_AUTOFILL_AND_SIGN_IN_BUTTONS` stays off).
 *   STEP 2   single sign-on when the DOMAIN has it (unchanged); otherwise
 *            • this browser can do passkeys AND this device remembers a
 *              passkey for that email → "Use your passkey" (passwordless),
 *              with "Use your password instead" under it;
 *            • otherwise → the password form, exactly as before.
 *
 * The rule that must never move: the sign-in-options lookup is not an account
 * oracle. Its request is `{ email }` and its answer is read the same way
 * whatever this device remembers; the passkey options request sends nothing
 * about the person at all.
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
const cancelCeremony = jest.fn();
jest.mock('@simplewebauthn/browser', () => ({
  browserSupportsWebAuthn: (...a: unknown[]) => browserSupportsWebAuthn(...a),
  browserSupportsWebAuthnAutofill: () => Promise.resolve(false),
  startAuthentication: (...a: unknown[]) => startAuthentication(...a),
  startRegistration: jest.fn(),
  platformAuthenticatorIsAvailable: () => Promise.resolve(false),
  WebAuthnAbortService: { cancelCeremony: (...a: unknown[]) => cancelCeremony(...a) },
}));

// The two switches (lib/passkey-sign-in-mode.ts), as shipped unless a test
// says otherwise.
let mockPasskeyFirst = true;
let mockOldEntry = false;
jest.mock('@/lib/passkey-sign-in-mode', () => ({
  get PASSKEY_FIRST_ON_KNOWN_DEVICE() { return mockPasskeyFirst; },
  get PASSKEY_AUTOFILL_AND_SIGN_IN_BUTTONS() { return mockOldEntry; },
}));

import LoginPage from '../page';
import { useUIStore } from '@/store/ui-store';
import { API_URL } from '@/lib/api-url';
import { passkeyRememberedOnDevice, rememberPasskeyOnDevice } from '@/lib/passkey-on-device';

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
  push.mockReset();
  replace.mockReset();
  clogInfo.mockReset();
  browserSupportsWebAuthn.mockReset();
  browserSupportsWebAuthn.mockReturnValue(true);
  startAuthentication.mockReset();
  cancelCeremony.mockReset();
  useUIStore.setState({ token: null, user: null });
  localStorage.clear();
  sessionStorage.clear();
  localStorage.setItem(EULA_KEY, 'yes');
});

// ───────────────────────────────────────────────────────────────────────
describe('step 1 is the email and Continue only', () => {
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
    expect(screen.getByTestId('sign-in-step-announcement')).toHaveTextContent(`Use your passkey to sign in as ${EMAIL}.`);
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
    expect(screen.getByTestId('sign-in-step-announcement')).toHaveTextContent(`Enter the password for ${EMAIL}.`);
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
    const box = screen.getByRole('checkbox');
    expect(document.activeElement).toBe(box);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Use your passkey' })); });
    expect(startAuthentication).not.toHaveBeenCalled();
    expect(await screen.findByRole('alert')).toBeInTheDocument();
  });

  it('a passkey for ANOTHER account: the existing passwordless verify decides (that account is signed in), the device remembers the account it really was, and it is logged', async () => {
    await rememberPasskeyOnDevice(EMAIL);
    const other = { ...USER, id: 'u2', email: 'casey@lincoln.example' };
    mockFetchByPath({ ...ROUTES(), '/auth/passkeys/login/verify': { body: { access_token: 'tok-other', user: other } } });
    startAuthentication.mockResolvedValue(ASSERTION);
    await continueWith();
    await tap('Use your passkey');
    await waitFor(() => { expect(useUIStore.getState().token).toBe('tok-other'); });
    expect(await passkeyRememberedOnDevice('casey@lincoln.example')).toBe(true);
    expect(clogInfo).toHaveBeenCalledWith('auth', 'Passkey signed in a different account than the address typed', {});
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
    expect(screen.getByTestId('sign-in-step-announcement')).toHaveTextContent(`Enter the password for ${EMAIL}.`);
  });
});

// ───────────────────────────────────────────────────────────────────────
describe('no server lookup gains an account-dependent field', () => {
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

  it('the answer is read for its domain fields only: an extra account-ish field in the reply changes nothing', async () => {
    mockFetchByPath({ ...ROUTES(), '/auth/sign-in-options': { body: { password: true, sso: null, passkey: true, hasPasskey: true } } });
    await continueWith();
    // Nothing remembered on this device → the password form, whatever the reply claimed.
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
    await waitFor(() => { expect(useUIStore.getState().token).toBe('tok-other'); });
    expect(await passkeyRememberedOnDevice('casey@lincoln.example')).toBe(false);
  });
});
