/** The sentences said outside React follow the language on screen, and no caller depends on their English. */
import en from '../messages/en.json';
import es from '../messages/es.json';
import zh from '../messages/zh.json';
import { REQUEST_ERRORS_EN, requestErrorText, setRequestErrorCatalog } from '../request-errors';
import { humanizeMutationError } from '@/lib/mutation-error-toast';
import { isNetworkFailure } from '@/lib/game-op-queue';
import { apiFetch } from '@/lib/api-client';

const realFetch = global.fetch;
afterEach(() => { setRequestErrorCatalog(null); global.fetch = realFetch; });

const failWith = async (respond: () => Promise<Response>) => {
  global.fetch = jest.fn(respond) as unknown as typeof fetch;
  // A write: sent once, no retry delays.
  return apiFetch('/screens/pair', { method: 'POST', body: '{}' }).then(() => null, (e: unknown) => e as Error);
};
const busy = async () => ({
  ok: false, status: 503, headers: new Headers(), clone() { return this; }, text: async () => '',
  json: async () => ({ statusCode: 503, code: 'DATABASE_BUSY', message: REQUEST_ERRORS_EN.busy }),
}) as unknown as Response;

it('the built-in English is the English catalog', () => {
  expect(en.requestErrors).toEqual(REQUEST_ERRORS_EN);
});

it('falls back to English before a catalog arrives and for a sentence it lacks', () => {
  expect(requestErrorText('burst')).toBe(REQUEST_ERRORS_EN.burst);
  setRequestErrorCatalog({ requestErrors: { busy: 'x' } });
  expect(requestErrorText('burst')).toBe(REQUEST_ERRORS_EN.burst);
});

it('an overloaded API is reported in Chinese, on the page and in the toast', async () => {
  setRequestErrorCatalog(zh);
  const err = await failWith(busy);
  expect(err!.message).toBe(zh.requestErrors.busy);
  expect(humanizeMutationError(err)).toBe(zh.requestErrors.busy);
  expect(err).toMatchObject({ status: 503, code: 'DATABASE_BUSY' });
});

it('no answer at all is reported in Spanish and still counts as a network failure', async () => {
  setRequestErrorCatalog(es);
  const err = Object.assign(new Error(requestErrorText('offline')), { unanswered: true });
  expect(humanizeMutationError(err)).toBe(es.requestErrors.offline);
  expect(isNetworkFailure(err)).toBe(true);
  expect(humanizeMutationError(null)).toBe(es.requestErrors.notSaved);
  expect(humanizeMutationError({ status: 401 })).toBe(es.requestErrors.session);
  expect(humanizeMutationError({ status: 500 })).toBe(es.requestErrors.server);
});
