/**
 * MfaCard settings enroll flow — RTL proof (2026-05-28).
 *
 * Proves (b): the settings 2FA card walks enroll → verify → backup codes,
 * hitting the REAL backend endpoints (apps/api/src/auth/mfa.controller.ts):
 *
 *   POST /auth/mfa/enroll  { password } → { secret, otpauthUrl, ... } (QR + manual key)
 *   POST /auth/mfa/verify  { code } → { success, backupCodes[] }
 *
 * We mock the network at `apiFetch` so the REAL use-api MFA hooks execute
 * with their REAL URLs (that's what proves the endpoints are hit), then
 * assert against the rendered DOM. `qrcode` is stubbed because jsdom has
 * no <canvas>.
 */
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

// Mock the network layer, NOT the hooks — real use-api hooks run with
// their real URLs; we assert the exact paths called.
const apiFetch = jest.fn();
jest.mock('@/lib/api-client', () => ({
  apiFetch: (path: string, opts?: any) => apiFetch(path, opts),
}));

// jsdom has no canvas; stub the QR renderer to a deterministic data URL.
jest.mock('qrcode', () => ({
  __esModule: true,
  default: { toDataURL: jest.fn().mockResolvedValue('data:image/png;base64,STUBQR') },
}));

import { MfaCard } from '../MfaCard';
import en from '@/i18n/messages/en.json';
import es from '@/i18n/messages/es.json';
import { isGlobalErrorSuppressed } from '@/lib/mutation-error-toast';
import { __setTestLocale } from '../../../../test-mocks/next-intl';

const ENROLL = {
  secret: 'JBSWY3DPEHPK3PXP',
  otpauthUrl: 'otpauth://totp/VenueOS:admin@school.edu?secret=JBSWY3DPEHPK3PXP&issuer=VenueOS',
  qrSvg: null,
  issuer: 'VenueOS',
  label: 'admin@school.edu',
};
const BACKUP_CODES = ['AAAA-1111', 'BBBB-2222', 'CCCC-3333', 'DDDD-4444', 'EEEE-5555'];

function renderCard() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const view = render(
    <QueryClientProvider client={qc}>
      <MfaCard />
    </QueryClientProvider>,
  );
  return { ...view, qc };
}

/** Press Enable, once the card knows how this account signs in. */
async function pressEnable(name = en.mfaCard.enable2fa) {
  await waitFor(() => expect(screen.getByRole('button', { name })).toBeEnabled());
  await act(async () => { fireEvent.click(screen.getByRole('button', { name })); });
}

/** Press Enable, type the password, continue — in the language the card is in. */
async function startSetup(m: Pick<typeof en, 'mfaCard' | 'passkeys'> = en) {
  await pressEnable(m.mfaCard.enable2fa);
  fireEvent.change(screen.getByLabelText(m.mfaCard.yourPassword), { target: { value: 'my-password' } });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: m.passkeys.continueAdd })); });
}

describe('MfaCard — settings enroll flow', () => {
  beforeEach(() => {
    apiFetch.mockReset();
  });

  it('(b) Enable 2FA → password → enroll → shows QR + key → verify → surfaces backup codes', async () => {
    apiFetch.mockImplementation((path: string) => {
      if (path === '/auth/mfa/enroll') return Promise.resolve(ENROLL);
      if (path === '/auth/mfa/verify') return Promise.resolve({ success: true, backupCodes: BACKUP_CODES });
      return Promise.resolve(null);
    });

    await act(async () => { renderCard(); });

    // Start enrollment.
    await startSetup();

    // It called the REAL enroll endpoint, once, with the password.
    expect(apiFetch.mock.calls.filter(([path]) => path === '/auth/mfa/enroll')).toEqual([
      ['/auth/mfa/enroll', { method: 'POST', body: JSON.stringify({ password: 'my-password' }) }],
    ]);

    // QR + manual entry key are shown.
    expect(await screen.findByText('JBSWY3DPEHPK3PXP')).toBeInTheDocument();
    expect(screen.getByAltText('Two-factor QR code')).toBeInTheDocument();

    // Enter the code and verify.
    fireEvent.change(screen.getByLabelText('Enter the 6-digit code'), { target: { value: '654321' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Verify & turn on/i }));
    });

    // It called the REAL verify endpoint with the code.
    await waitFor(() => {
      expect(apiFetch).toHaveBeenCalledWith('/auth/mfa/verify', {
        method: 'POST',
        body: JSON.stringify({ code: '654321' }),
      });
    });

    // Backup codes are surfaced (shown once).
    expect(await screen.findByText('AAAA-1111')).toBeInTheDocument();
    expect(screen.getByText('EEEE-5555')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Copy codes/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Download/i })).toBeInTheDocument();
  });

  it('an invalid verify code surfaces the backend error without losing the QR step', async () => {
    apiFetch.mockImplementation((path: string) => {
      if (path === '/auth/mfa/enroll') return Promise.resolve(ENROLL);
      if (path === '/auth/mfa/verify') {
        const err: any = new Error('Code does not match. Try again from your Authenticator app.');
        err.code = 'MFA_INVALID_CODE';
        err.status = 401;
        return Promise.reject(err);
      }
      return Promise.resolve(null);
    });

    await act(async () => { renderCard(); });
    await startSetup();
    await screen.findByText('JBSWY3DPEHPK3PXP');

    fireEvent.change(screen.getByLabelText('Enter the 6-digit code'), { target: { value: '000000' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Verify & turn on/i }));
    });

    expect(await screen.findByText(/Code does not match/i)).toBeInTheDocument();
    // Still in the enrolling step — the manual key is still visible.
    expect(screen.getByText('JBSWY3DPEHPK3PXP')).toBeInTheDocument();
  });

  it('a code that was already used is said in the person\'s language, once', async () => {
    __setTestLocale('es', es as Record<string, unknown>);
    try {
      apiFetch.mockImplementation((path: string) => {
        if (path === '/auth/mfa/enroll') return Promise.resolve(ENROLL);
        if (path === '/auth/mfa/verify') {
          return Promise.reject(Object.assign(new Error('server words'), { code: 'MFA_CODE_ALREADY_USED', status: 409 }));
        }
        return Promise.resolve(null);
      });
      const qc = await act(async () => renderCard().qc);
      await startSetup(es);
      await screen.findByText('JBSWY3DPEHPK3PXP');
      fireEvent.change(screen.getByLabelText(es.mfaCard.enterCodeLabel), { target: { value: '123456' } });
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: es.mfaCard.verifyTurnOn })); });

      expect(await screen.findByText('Ese código ya se usó. Espera el siguiente.')).toBeInTheDocument();
      expect(screen.queryByText('server words')).not.toBeInTheDocument();
      // The card says it; the app-wide toast (server English) must not say it again.
      expect(isGlobalErrorSuppressed(qc.getMutationCache().getAll().at(-1)!.options.meta)).toBe(true);
    } finally {
      __setTestLocale('en');
    }
  });

  it('reflects already-enrolled state when enroll returns MFA_ALREADY_ENABLED', async () => {
    apiFetch.mockImplementation((path: string) => {
      if (path === '/auth/mfa/enroll') {
        const err: any = new Error('MFA is already enabled. Disable it first to re-enroll.');
        err.code = 'MFA_ALREADY_ENABLED';
        err.status = 400;
        return Promise.reject(err);
      }
      return Promise.resolve(null);
    });

    await act(async () => { renderCard(); });
    await startSetup();

    // Flips to the manage view (Disable available) instead of a dead end.
    expect(await screen.findByRole('button', { name: /Disable 2FA/i })).toBeInTheDocument();
  });

  it('(status) reflects enrolled state on cold load when GET /auth/mfa/status returns enabled', async () => {
    apiFetch.mockImplementation((path: string) => {
      if (path === '/auth/mfa/status') return Promise.resolve({ enabled: true });
      return Promise.resolve(null);
    });

    await act(async () => { renderCard(); });

    // No user action — the mount-time status query flips the card to the
    // enabled/manage view (closes the cold-load wart the audit flagged).
    expect(await screen.findByText(/Two-factor authentication is on/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Disable 2FA/i })).toBeInTheDocument();
  });
});

/** What the API answers `POST /auth/mfa/enroll` with; the rest answers nothing. */
function enrollAnswers(answer: () => Promise<unknown>, status: object | null = null) {
  apiFetch.mockImplementation((path: string) => {
    if (path === '/auth/mfa/enroll') return answer();
    return Promise.resolve(path === '/auth/mfa/status' ? status : null);
  });
}
const refused = (code: string, status: number) => () =>
  Promise.reject(Object.assign(new Error('server words'), { code, status }));

describe('MfaCard — who is adding the app', () => {
  beforeEach(() => {
    apiFetch.mockReset();
    __setTestLocale('es', es as Record<string, unknown>);
  });
  afterEach(() => __setTestLocale('en'));

  it('a wrong password is said once, in the person\'s language, and the box stays open', async () => {
    enrollAnswers(refused('MFA_BAD_PASSWORD', 403));
    const { qc } = await act(async () => renderCard());
    await startSetup(es);

    expect(screen.getByText(es.passkeys.errWrongPassword)).toBeInTheDocument();
    expect(screen.queryByText('server words')).not.toBeInTheDocument();
    expect(screen.getByLabelText(es.mfaCard.yourPassword)).toBeInTheDocument();
    // The card says it; the app-wide toast (server English) must not say it again.
    expect(isGlobalErrorSuppressed(qc.getMutationCache().getAll().at(-1)!.options.meta)).toBe(true);
  });

  it('sends nothing until something is typed, and Cancel forgets what was', async () => {
    enrollAnswers(() => Promise.resolve(ENROLL));
    await act(async () => { renderCard(); });
    await pressEnable(es.mfaCard.enable2fa);
    fireEvent.click(screen.getByRole('button', { name: es.passkeys.continueAdd }));
    expect(screen.getByText(es.passkeys.enterPasswordToAdd)).toBeInTheDocument();
    expect(apiFetch).not.toHaveBeenCalledWith('/auth/mfa/enroll', expect.anything());

    fireEvent.change(screen.getByLabelText(es.mfaCard.yourPassword), { target: { value: 'typed' } });
    fireEvent.click(screen.getByRole('button', { name: es.mfaCard.cancel }));
    expect(screen.queryByLabelText(es.mfaCard.yourPassword)).not.toBeInTheDocument();
    await pressEnable(es.mfaCard.enable2fa);
    expect(screen.getByLabelText(es.mfaCard.yourPassword)).toHaveValue('');
  });

  it('an account without a password is not asked for one', async () => {
    enrollAnswers(() => Promise.resolve(ENROLL), { enabled: false, passkeyCount: 0, hasPassword: false });
    await act(async () => { renderCard(); });
    await pressEnable(es.mfaCard.enable2fa);

    expect(await screen.findByText('JBSWY3DPEHPK3PXP')).toBeInTheDocument();
    expect(apiFetch).toHaveBeenCalledWith('/auth/mfa/enroll', { method: 'POST', body: '{}' });
    expect(screen.queryByLabelText(es.mfaCard.yourPassword)).not.toBeInTheDocument();
  });

  it('and is told to sign in again when its sign-in is not recent', async () => {
    enrollAnswers(refused('MFA_SIGN_IN_AGAIN', 403), { enabled: false, passkeyCount: 0, hasPassword: false });
    await act(async () => { renderCard(); });
    await pressEnable(es.mfaCard.enable2fa);

    expect(await screen.findByText(es.mfaCard.signInAgain)).toBeInTheDocument();
    expect(screen.queryByText('server words')).not.toBeInTheDocument();
  });

  it('opens the box when the server wants a password after all', async () => {
    enrollAnswers(refused('MFA_PASSWORD_REQUIRED', 403), { enabled: false, passkeyCount: 0, hasPassword: false });
    await act(async () => { renderCard(); });
    await pressEnable(es.mfaCard.enable2fa);

    expect(await screen.findByLabelText(es.mfaCard.yourPassword)).toBeInTheDocument();
  });
});
