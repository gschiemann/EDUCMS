/** @jest-environment jsdom */
import React from 'react';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { CredentialSetupGate } from '../CredentialSetupGate';

jest.mock('@/store/ui-store', () => {
  // `setupPasswordOnly: false` — what the sign-in answer says for a provisioned
  // (placeholder-email) account; the password-only cases below flip it.
  const state: any = { user: { email: 'riot-houston@riotcolor.com', setupPasswordOnly: false }, token: 't', setToken: jest.fn(), setUser: jest.fn(), logout: jest.fn() };
  const useUIStore: any = (sel: (s: typeof state) => unknown) => sel(state);
  useUIStore.getState = () => state;
  return { useUIStore };
});
jest.mock('@/lib/api-url', () => ({ API_URL: 'http://api.test/api/v1' }));
jest.mock('@/lib/client-logger', () => ({ clog: { info: jest.fn(), warn: jest.fn(), error: jest.fn() } }));
jest.mock('@/lib/brand', () => ({ getClientBrand: () => ({ name: 'VenueOS' }) }));
jest.mock('@/lib/hard-navigate', () => ({ hardNavigate: jest.fn() }));
jest.mock('@/lib/csrf', () => ({ ensureCsrfToken: jest.fn().mockResolvedValue('csrf') }));

const fetchMock = jest.fn();
beforeEach(() => { fetchMock.mockReset(); (global as any).fetch = fetchMock; });

const fill = (label: RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

it('refuses two different email addresses before anything is sent', async () => {
  render(<CredentialSetupGate />);
  fill(/^Your work email/i, 'manager@riotcolor.com');
  fill(/Type your email again/i, 'manger@riotcolor.com'); // the typo this field exists to catch
  fill(/^New password/i, 'a-long-new-password-1');
  fill(/Confirm (new )?password/i, 'a-long-new-password-1');
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: /continue|save|finish|set up|create/i })); });
  expect(screen.getByText(/two email addresses do not match/i)).toBeInTheDocument();
  expect(fetchMock).not.toHaveBeenCalled();
});

it('offers the three languages on the first screen, and choosing one sends no request', async () => {
  render(<CredentialSetupGate />);
  for (const name of ['English', 'Español', '中文']) {
    expect(screen.getByRole('button', { name })).toBeInTheDocument();
  }
  fireEvent.click(screen.getByRole('button', { name: 'Español' }));
  expect(fetchMock).not.toHaveBeenCalled();
});

it('accepts the same address typed twice (case does not matter)', async () => {
  fetchMock.mockResolvedValue({ ok: false, status: 400, json: async () => ({ code: 'SETUP_EMAIL_IN_USE' }) });
  render(<CredentialSetupGate />);
  fill(/^Your work email/i, 'Manager@riotcolor.com');
  fill(/Type your email again/i, 'manager@RIOTCOLOR.com');
  fill(/^New password/i, 'a-long-new-password-1');
  fill(/Confirm (new )?password/i, 'a-long-new-password-1');
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: /continue|save|finish|set up|create/i })); });
  expect(screen.queryByText(/two email addresses do not match/i)).toBeNull();
  expect(fetchMock).toHaveBeenCalled();
});

// ───────────────────────────────────────────────────────────────────────
// EMAIL VERIFICATION (2026-10-06) — the new address is proven with a code.
// ───────────────────────────────────────────────────────────────────────
const store = () => (jest.requireMock('@/store/ui-store') as any).useUIStore.getState();

function route(handlers: Record<string, (body: any) => { ok: boolean; status?: number; body: any }>) {
  fetchMock.mockImplementation(async (url: string, init: any) => {
    const key = Object.keys(handlers).find((k) => String(url).endsWith(k));
    if (!key) throw new Error(`unexpected fetch ${url}`);
    const out = handlers[key](init?.body ? JSON.parse(init.body) : {});
    return { ok: out.ok, status: out.status ?? (out.ok ? 200 : 400), json: async () => out.body };
  });
}

async function fillAndSubmit() {
  fill(/^Your work email/i, 'manager@riotcolor.com');
  fill(/Type your email again/i, 'manager@riotcolor.com');
  fill(/^New password/i, 'a-long-new-password-1');
  fill(/Confirm (new )?password/i, 'a-long-new-password-1');
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: /save and continue/i })); });
}

describe('proving the new address with an emailed code', () => {
  it('saves straight away when the server says no code is needed (mail not switched on yet)', async () => {
    route({
      '/auth/complete-setup/email-code': () => ({ ok: true, body: { required: false } }),
      '/auth/complete-setup': (b) => {
        expect(b.emailCode).toBeUndefined();
        return { ok: true, body: { access_token: 'tok', user: { id: 'u1', mustSetupCredentials: false } } };
      },
    });
    render(<CredentialSetupGate />);
    await fillAndSubmit();
    expect(store().setToken).toHaveBeenCalledWith('tok');
  });

  it('asks for the code first, then finishes setup with it', async () => {
    let finishBody: any = null;
    route({
      '/auth/complete-setup/email-code': () => ({ ok: true, body: { required: true, sent: true, expiresInSeconds: 600 } }),
      '/auth/complete-setup': (b) => {
        finishBody = b;
        return { ok: true, body: { access_token: 'tok2', user: { id: 'u1', mustSetupCredentials: false } } };
      },
    });
    render(<CredentialSetupGate />);
    await fillAndSubmit();

    expect(await screen.findByText(/We sent a 6-digit code to/i)).toBeInTheDocument();
    expect(screen.getByText('manager@riotcolor.com')).toBeInTheDocument();
    expect(finishBody).toBeNull(); // nothing saved until the code is entered

    fill(/Code from the email/i, '123 456');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /verify and finish/i })); });
    expect(finishBody).toMatchObject({ email: 'manager@riotcolor.com', emailCode: '123456' });
    expect(store().setToken).toHaveBeenCalledWith('tok2');
  });

  it('a wrong code is explained and keeps the step open', async () => {
    route({
      '/auth/complete-setup/email-code': () => ({ ok: true, body: { required: true, sent: true } }),
      '/auth/complete-setup': () => ({ ok: false, body: { code: 'SETUP_EMAIL_CODE_INVALID' } }),
    });
    render(<CredentialSetupGate />);
    await fillAndSubmit();
    fill(/Code from the email/i, '000000');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /verify and finish/i })); });
    expect(screen.getByText(/isn.t right/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Code from the email/i)).toBeInTheDocument();
  });

  it('refuses a code that is not six digits without calling the server', async () => {
    route({ '/auth/complete-setup/email-code': () => ({ ok: true, body: { required: true, sent: true } }) });
    render(<CredentialSetupGate />);
    await fillAndSubmit();
    fill(/Code from the email/i, '12');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /verify and finish/i })); });
    expect(screen.getByText(/Enter the 6-digit code/i)).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1); // only the code request
  });

  it('"Use a different email" goes back to the form, with the password still typed', async () => {
    route({ '/auth/complete-setup/email-code': () => ({ ok: true, body: { required: true, sent: true } }) });
    render(<CredentialSetupGate />);
    await fillAndSubmit();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /use a different email/i })); });
    expect(screen.getByLabelText(/^Your work email/i)).toBeInTheDocument();
    expect((screen.getByLabelText(/^New password/i) as HTMLInputElement).value).toBe('a-long-new-password-1');
  });

  it('if the server starts requiring a code mid-way, the form sends one and shows the step', async () => {
    let asked = 0;
    route({
      '/auth/complete-setup/email-code': () => { asked += 1; return { ok: true, body: asked === 1 ? { required: false } : { required: true, sent: true } }; },
      '/auth/complete-setup': () => ({ ok: false, body: { code: 'SETUP_EMAIL_CODE_REQUIRED' } }),
    });
    render(<CredentialSetupGate />);
    await fillAndSubmit();
    expect(await screen.findByText(/We sent a 6-digit code to/i)).toBeInTheDocument();
  });
});

// ───────────────────────────────────────────────────────────────────────
// FIRST SIGN-IN ORDER (2026-10-10) — two-step setup comes AFTER this screen.
// ───────────────────────────────────────────────────────────────────────
describe('when the role needs two-step sign-in', () => {
  const replace = (jest.requireMock('@/lib/hard-navigate') as any).hardNavigate as jest.Mock;
  beforeEach(() => {
    replace.mockClear();
    sessionStorage.clear();
    store().setToken.mockClear();
    store().logout.mockClear();
  });

  it('saves the email + password, then hands the enrollment step to the sign-in page (no session here)', async () => {
    route({
      '/auth/complete-setup/email-code': () => ({ ok: true, body: { required: false } }),
      '/auth/complete-setup': () => ({
        ok: true,
        body: { success: true, sessionsRevoked: true, email: 'manager@riotcolor.com', mfaRequired: true, mfaEnrollmentRequired: true, mfaMethods: [], mfaToken: 'after-setup' },
      }),
    });
    render(<CredentialSetupGate />);
    await fillAndSubmit();
    expect(store().setToken).not.toHaveBeenCalled();
    expect(store().logout).toHaveBeenCalled();
    expect(replace).toHaveBeenCalledWith('/login?reason=setup-two-step');
    const parked = JSON.parse(sessionStorage.getItem('venueos_setup_two_step') || '{}');
    expect(parked.email).toBe('manager@riotcolor.com');
    expect(parked.envelope.mfaToken).toBe('after-setup');
  });

  it('a fail-closed answer (signInAgain) sends them to sign in with the new credentials', async () => {
    route({
      '/auth/complete-setup/email-code': () => ({ ok: true, body: { required: false } }),
      '/auth/complete-setup': () => ({ ok: true, body: { success: true, signInAgain: true } }),
    });
    render(<CredentialSetupGate />);
    await fillAndSubmit();
    expect(replace).toHaveBeenCalledWith('/login?reason=setup-done');
  });
});

// ───────────────────────────────────────────────────────────────────────
// CLAIM LINK (owner's first sign-in) — the account was opened from a claim
// link and holds a reserved, undeliverable placeholder address (RFC 2606
// `.invalid`). The person was never given an email or a password, so the
// screen neither says they were nor shows that address.
// ───────────────────────────────────────────────────────────────────────
describe('first sign-in from a claim link', () => {
  const placeholder = 'owner-7f3a9c1b2d4e@setup.venueos.invalid';
  let saved: any;
  beforeEach(() => {
    saved = store().user;
    store().user = { email: placeholder, setupPasswordOnly: false };
  });
  afterEach(() => { store().user = saved; });

  it('asks them to choose an email and password, and never shows the placeholder', () => {
    render(<CredentialSetupGate />);
    expect(screen.getByText(/Choose the email and password you.ll sign in with/)).toBeInTheDocument();
    expect(screen.queryByText(/temporary email and a starter password/)).toBeNull();
    expect(screen.queryByTestId('setup-signin-email')).toBeNull();
    expect(document.body.textContent).not.toContain(placeholder);
    expect(screen.getByLabelText(/^Your work email/i)).toBe(document.activeElement);
  });
});

describe('a provisioned per-location account keeps its own explanation', () => {
  it('still names the temporary address it was created with', () => {
    render(<CredentialSetupGate />);
    expect(screen.getByText(/temporary email and a starter password/)).toBeInTheDocument();
    expect(screen.getByTestId('setup-signin-email')).toHaveTextContent('riot-houston@riotcolor.com');
  });
});

// ───────────────────────────────────────────────────────────────────────
// PASSWORD-ONLY (2026-10-24, launch QA S1) — an admin set this person's
// password ("Set password now"), so it is temporary; the email is their own.
// ───────────────────────────────────────────────────────────────────────
describe('password-only setup (an admin-set temporary password)', () => {
  const ownEmail = 'pat@school.example';
  let saved: any;
  beforeEach(() => {
    saved = store().user;
    store().user = { email: ownEmail, setupPasswordOnly: true };
    store().setToken.mockClear();
    store().setUser.mockClear();
  });
  afterEach(() => { store().user = saved; });

  it('asks for a new password only, shows the email they sign in with, and never asks for an email', () => {
    render(<CredentialSetupGate />);
    expect(screen.getByRole('heading', { name: 'Choose your own password' })).toBeInTheDocument();
    expect(screen.getByTestId('setup-signin-email')).toHaveTextContent(`You sign in as ${ownEmail}`);
    expect(screen.queryByLabelText(/^Your work email/i)).toBeNull();
    expect(screen.queryByLabelText(/Type your email again/i)).toBeNull();
    expect(screen.getByLabelText(/^New password/i)).toBe(document.activeElement);
  });

  it('sends only the password — no email, no code — and swaps the session', async () => {
    route({
      '/auth/complete-setup': (b) => {
        expect(b).toEqual({ password: 'my-own-password-1' });
        return { ok: true, body: { access_token: 'tok-own', user: { id: 'u1', email: ownEmail, mustSetupCredentials: false } } };
      },
    });
    render(<CredentialSetupGate />);
    fill(/^New password/i, 'my-own-password-1');
    fill(/Confirm (new )?password/i, 'my-own-password-1');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /save and continue/i })); });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toMatch(/\/auth\/complete-setup$/);
    expect(store().setToken).toHaveBeenCalledWith('tok-own');
  });

  it('keeping the temporary password is refused in its own words', async () => {
    route({ '/auth/complete-setup': () => ({ ok: false, status: 400, body: { code: 'SETUP_PASSWORD_UNCHANGED' } }) });
    render(<CredentialSetupGate />);
    fill(/^New password/i, 'the-temp-password');
    fill(/Confirm (new )?password/i, 'the-temp-password');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /save and continue/i })); });
    expect(screen.getByText('Choose a new password — this is the temporary password you were given.')).toBeInTheDocument();
  });

  it('a cached session that does not say asks GET /users/me first', async () => {
    store().user = { email: ownEmail };
    route({ '/users/me': () => ({ ok: true, body: { setupPasswordOnly: true } }) });
    render(<CredentialSetupGate />);
    expect(await screen.findByRole('heading', { name: 'Choose your own password' })).toBeInTheDocument();
    expect(screen.queryByLabelText(/^Your work email/i)).toBeNull();
  });

  it('a GET /users/me that never answers does not leave the screen on a spinner', async () => {
    jest.useFakeTimers();
    try {
      store().user = { email: ownEmail };
      // Answers only by being aborted — a stalled connection.
      fetchMock.mockImplementation((_url: string, init: any) => new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
      }));
      render(<CredentialSetupGate />);
      expect(screen.queryByLabelText(/^New password/i)).toBeNull();
      await act(async () => { jest.advanceTimersByTime(8_000); });
      // The full form, as before this existed: the server keeps an
      // admin-entered email whatever the screen sends.
      expect(screen.getByLabelText(/^New password/i)).toBeInTheDocument();
      expect(screen.getByLabelText(/^Your work email/i)).toBeInTheDocument();
    } finally {
      jest.useRealTimers();
    }
  });
});

// ───────────────────────────────────────────────────────────────────────
// ON THE EMERGENCY PAGE (2026-12-25) — /panic shows this same step, because
// the API refuses every alert until setup is done, and brings the person back
// there. Without the props it is the dashboard's step, as before.
// ───────────────────────────────────────────────────────────────────────
describe('opened by the emergency page', () => {
  const replace = (jest.requireMock('@/lib/hard-navigate') as any).hardNavigate as jest.Mock;
  const NOT_SAVED = 'We could not save that. Please try again.';
  let saved: any;
  let onSettled: jest.Mock;
  beforeEach(() => {
    saved = store().user;
    store().user = { email: 'pat@school.example', setupPasswordOnly: true };
    onSettled = jest.fn();
    replace.mockClear();
    sessionStorage.clear();
    store().setToken.mockClear();
    store().setUser.mockClear();
    store().logout.mockClear();
  });
  afterEach(() => { store().user = saved; });

  const onPanic = () => render(<CredentialSetupGate returnTo="/panic" notice={<p>Notify security</p>} onSettled={onSettled} />);
  const savePassword = async () => {
    fill(/^New password/i, 'my-own-password-1');
    fill(/Confirm (new )?password/i, 'my-own-password-1');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /save and continue/i })); });
  };
  const answers = (body: any, status = 200) => route({ '/auth/complete-setup': () => ({ ok: status === 200, status, body }) });

  it('shows the notice above the form, and leaves the main landmark to the page around it', () => {
    onPanic();
    const firstField = screen.getByLabelText(/^New password/i);
    expect(screen.getByText('Notify security').compareDocumentPosition(firstField)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(screen.queryByRole('main')).toBeNull();
  });

  it('the first field takes focus without scrolling the notice away (a small phone)', () => {
    const focus = jest.spyOn(HTMLElement.prototype, 'focus');
    onPanic();
    expect(focus.mock.calls).toEqual([[{ preventScroll: true }]]);
    expect(screen.getByLabelText(/^New password/i)).toBe(document.activeElement);
    focus.mockRestore();
  });

  it('saved: the new session is in the store before the page is told', async () => {
    onSettled.mockImplementation(() => {
      expect(store().setToken).toHaveBeenCalledWith('tok-own');
      expect(store().setUser).toHaveBeenCalledWith({ id: 'u1', mustSetupCredentials: false });
    });
    answers({ access_token: 'tok-own', user: { id: 'u1', mustSetupCredentials: false } });
    onPanic();
    await savePassword();
    expect(onSettled).toHaveBeenCalledTimes(1);
    expect(replace).not.toHaveBeenCalled();
  });

  it.each([
    ['two-step sign-in comes next', { mfaRequired: true, mfaEnrollmentRequired: true, mfaMethods: [], mfaToken: 'after-setup' }, 'setup-two-step'],
    ['sign in again', { success: true, signInAgain: true }, 'setup-done'],
  ])('%s: the sign-in page is told to come back to /panic', async (_name, body, reason) => {
    answers(body);
    onPanic();
    await savePassword();
    expect(store().logout).toHaveBeenCalledTimes(1);
    expect(replace).toHaveBeenCalledWith(`/login?redirect=/panic&reason=${reason}`);
    expect(onSettled).not.toHaveBeenCalled();
  });

  it('"Not your account?" signs out, and the next person comes back to /panic', () => {
    onPanic();
    fireEvent.click(screen.getByRole('button', { name: /not your account/i }));
    expect(store().logout).toHaveBeenCalledTimes(1);
    expect(replace).toHaveBeenCalledWith('/login?redirect=/panic&reason=panic');
  });

  it.each([
    ['set up already, elsewhere', 403, { code: 'SETUP_NOT_REQUIRED' }],
    ['the session has ended', 401, { code: 'UNAUTHORIZED' }],
  ])('%s: the page is told, with no error on the form', async (_name, status, body) => {
    answers(body, status);
    onPanic();
    await savePassword();
    expect(onSettled).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(NOT_SAVED)).toBeNull();
  });

  it.each([
    ['set up already, elsewhere', 403, { code: 'SETUP_NOT_REQUIRED' }],
    ['the session has ended', 401, { code: 'UNAUTHORIZED' }],
  ])('%s, at the email code: the page is told', async (_name, status, body) => {
    store().user = { email: 'temporary@setup.venueos.invalid', setupPasswordOnly: false };
    route({ '/auth/complete-setup/email-code': () => ({ ok: false, status, body }) });
    onPanic();
    await fillAndSubmit();
    expect(onSettled).toHaveBeenCalledTimes(1);
  });

  describe('without the props: the dashboard’s step', () => {
    it('is the main landmark, and "Not your account?" goes to the plain sign-in page', () => {
      render(<CredentialSetupGate />);
      expect(screen.getByRole('main')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: /not your account/i }));
      expect(store().logout).toHaveBeenCalledTimes(1);
      expect(replace).toHaveBeenCalledWith('/login');
    });

    it('a session that has ended is still shown on the form', async () => {
      answers({ code: 'UNAUTHORIZED' }, 401);
      render(<CredentialSetupGate />);
      await savePassword();
      expect(screen.getByText(NOT_SAVED)).toBeInTheDocument();
    });
  });
});
