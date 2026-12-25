/**
 * "Can't reach the server" messages are for customers: they never show the
 * API address, a hosting provider or an environment variable. Developers
 * keep the address in the console log (clog), where it always was.
 */
jest.mock('@/store/ui-store', () => ({
  useUIStore: { getState: () => ({ token: null, setToken: jest.fn(), logout: jest.fn() }) },
}));
jest.mock('../csrf', () => ({ ensureCsrfToken: jest.fn(async () => 'csrf'), invalidateCsrfToken: jest.fn() }));
jest.mock('../api-url', () => ({ API_URL: 'https://api-secret-host.example.test/api/v1', warnIfMisconfigured: jest.fn() }));
const clog = { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() };
jest.mock('../client-logger', () => ({ clog }));
jest.mock('../auth-events', () => ({ emitAuthEvent: jest.fn(), subscribeAuthEvents: jest.fn(() => () => {}) }));

import { apiFetch } from '../api-client';
import { humanizeMutationError, OFFLINE_ERROR_MESSAGE } from '../mutation-error-toast';
import { isNetworkFailure } from '../game-op-queue';
import en from '../../i18n/messages/en.json';
import es from '../../i18n/messages/es.json';
import zh from '../../i18n/messages/zh.json';

afterEach(() => { jest.clearAllMocks(); });

describe('apiFetch network failure', () => {
  async function failure(): Promise<Error> {
    global.fetch = jest.fn(async () => { throw new TypeError('Failed to fetch'); }) as unknown as typeof fetch;
    try {
      await apiFetch('/users', { _noRetry: true } as never);
    } catch (e) {
      return e as Error;
    }
    throw new Error('expected a rejection');
  }

  it('says it plainly, without the API address', async () => {
    const err = await failure();
    expect(err.message).not.toMatch(/api-secret-host|https?:\/\//);
    expect(err.message).toBe(OFFLINE_ERROR_MESSAGE);
  });

  it('keeps the address in the console log for developers', async () => {
    await failure();
    expect(clog.error).toHaveBeenCalledWith(
      'api',
      'API unreachable after retries',
      expect.objectContaining({ url: 'https://api-secret-host.example.test/api/v1/users' }),
    );
  });

  it('is still recognised as a network failure by its consumers', async () => {
    const err = await failure();
    expect(humanizeMutationError(err)).toBe(OFFLINE_ERROR_MESSAGE);
    expect(isNetworkFailure(err)).toBe(true);
  });
});

describe('sign-in, set-up and sign-up "unreachable" copy', () => {
  type Catalog = Record<string, any>;
  const pick = (c: Catalog): Record<string, string> => ({
    'auth.serverUnreachableAt': c.auth.serverUnreachableAt,
    'auth.serverMissingApiUrl': c.auth.serverMissingApiUrl,
    'credentialSetup.unreachable': c.credentialSetup.unreachable,
    'accountSetupLink.unreachable': c.accountSetupLink.unreachable,
    'signup.errors.unreachable': c.signup.errors.unreachable,
  });

  it.each([['en', en], ['es', es], ['zh', zh]] as const)('%s: no address, provider or variable name', (_locale, catalog) => {
    for (const [key, text] of Object.entries(pick(catalog as Catalog))) {
      expect({ key, leaks: /\{url\}|vercel|railway|NEXT_PUBLIC|\/api\/v1/i.test(text) }).toEqual({ key, leaks: false });
      expect(text.trim()).not.toBe('');
    }
  });
});
