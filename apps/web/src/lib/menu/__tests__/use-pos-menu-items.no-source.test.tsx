/**
 * A screen with no point-of-sale connection asks for a menu rarely; a screen
 * with one keeps the normal interval, also after the connection is made later.
 */
import { act, renderHook } from '@testing-library/react';

const apiFetch = jest.fn();
jest.mock('@/lib/api-client', () => ({ apiFetch: (...a: unknown[]) => apiFetch(...a) }));

import { usePosMenuItems } from '../use-pos-menu-items';
import { MENU_NO_SOURCE_RETRY_MS, MENU_POLL_INTERVAL_MS } from '../device-menu';

const realFetch = global.fetch;
const fetchMock = jest.fn();
const notFound = { ok: false, status: 404 };
const answer = (sourceConfigured: boolean, items: unknown[]) => ({ ok: true, status: 200, json: async () => ({ sourceConfigured, items }) });
const wait = (ms: number) => act(async () => { await jest.advanceTimersByTimeAsync(ms); });

beforeEach(() => {
  jest.useFakeTimers();
  fetchMock.mockReset();
  apiFetch.mockReset();
  global.fetch = fetchMock as unknown as typeof fetch;
  localStorage.setItem('edu_device_token', 'tok_test');
  localStorage.setItem('edu_manifest_cache_v1', JSON.stringify({ m: { screenId: 'scr_test' } }));
  window.history.pushState({}, '', '/player');
});
afterEach(() => {
  jest.useRealTimers();
  global.fetch = realFetch;
  localStorage.clear();
  window.history.pushState({}, '', '/');
});

it.each([
  ['a 404', notFound],
  ['an answer that says no source is configured', answer(false, [])],
])('%s: the next ask is 15 minutes later, and never on the user route', async (_name, res) => {
  fetchMock.mockResolvedValue(res);
  renderHook(() => usePosMenuItems(true));
  await wait(0);
  await wait(MENU_NO_SOURCE_RETRY_MS - 1000);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  await wait(1000);
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(MENU_NO_SOURCE_RETRY_MS).toBe(15 * 60_000);
  expect(apiFetch).not.toHaveBeenCalled();
});

it('a source that appears returns the screen to the normal interval; a later 404 does not slow it down', async () => {
  fetchMock.mockResolvedValueOnce(notFound).mockResolvedValueOnce(answer(true, [{ name: 'Taco', priceCents: 300 }])).mockResolvedValue(notFound);
  const { result } = renderHook(() => usePosMenuItems(true));
  await wait(0);
  await wait(MENU_NO_SOURCE_RETRY_MS);
  expect(result.current).toHaveLength(1);
  await wait(MENU_POLL_INTERVAL_MS);
  expect(fetchMock).toHaveBeenCalledTimes(3);
  await wait(MENU_POLL_INTERVAL_MS);
  expect(fetchMock).toHaveBeenCalledTimes(4);
  expect(result.current).toHaveLength(1);
});
