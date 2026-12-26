/**
 * The bug pages ask again only while an AI analysis may still arrive. A report without one used to
 * be asked for every five seconds for as long as its page was open.
 */
import React from 'react';
import { act, cleanup, renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

let report: Record<string, unknown>;
const apiFetch = jest.fn(async (path: string) => (path === '/bugs' ? [report] : report));
jest.mock('@/lib/api-client', () => ({ apiFetch: (p: string) => apiFetch(p) }));

import { useBugDetail, useBugList } from '../use-bugs';

const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000).toISOString();
async function askedInAMinute(hook: () => unknown) {
  const qc = new QueryClient();
  renderHook(hook, { wrapper: ({ children }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider> });
  await act(async () => { await jest.advanceTimersByTimeAsync(10); });
  const first = apiFetch.mock.calls.length;
  await act(async () => { await jest.advanceTimersByTimeAsync(60_000); });
  return apiFetch.mock.calls.length - first;
}

beforeEach(() => {
  jest.useFakeTimers();
  apiFetch.mockClear();
});
afterEach(() => {
  cleanup();
  jest.useRealTimers();
});

it.each([
  ['a report of this minute', { status: 'NEW', createdAt: 1, aiAnalysis: null }, true],
  ['one that is being analysed again, whatever its age', { status: 'ANALYZING', createdAt: 9000, aiAnalysis: { kind: 'x' } }, true],
  ['one nobody analysed, from an hour ago', { status: 'NEW', createdAt: 60, aiAnalysis: null }, false],
  ['one reopened without an analysis', { status: 'NEW', createdAt: 1, aiAnalysis: { kind: 'none', error: 'closed before' } }, false],
  ['a closed one', { status: 'SHIPPED', createdAt: 1, aiAnalysis: null }, false],
] as const)('%s', async (_what, given, again) => {
  report = { id: 'b1', ...given, createdAt: minutesAgo(given.createdAt) };
  const asked = await askedInAMinute(() => useBugDetail('b1'));
  expect(asked > 0).toBe(again);
});

it('the list stops too once nothing can change by itself', async () => {
  report = { id: 'b1', status: 'NEW', createdAt: minutesAgo(60) };
  expect(await askedInAMinute(() => useBugList())).toBe(0);
  cleanup();
  report = { id: 'b1', status: 'NEW', createdAt: minutesAgo(1) };
  expect(await askedInAMinute(() => useBugList())).toBeGreaterThan(0);
});
