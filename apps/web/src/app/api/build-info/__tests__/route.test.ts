/** @jest-environment node */
import { GET } from '../route';

const saved = process.env.NEXT_PUBLIC_BUILD_SHA;
const savedId = process.env.NEXT_PUBLIC_BUNDLE_ID;
beforeEach(() => {
  process.env.NEXT_PUBLIC_BUILD_SHA = '123456789abc123456789abc123456789abc12345678';
  process.env.NEXT_PUBLIC_BUNDLE_ID = 'fedcba987654';
});
afterEach(() => {
  if (saved === undefined) delete process.env.NEXT_PUBLIC_BUILD_SHA; else process.env.NEXT_PUBLIC_BUILD_SHA = saved;
  if (savedId === undefined) delete process.env.NEXT_PUBLIC_BUNDLE_ID; else process.env.NEXT_PUBLIC_BUNDLE_ID = savedId;
});

test('an older running player receives no deployment-triggered reload identity, without losing diagnostic evidence', async () => {
  const res = await GET(new Request('https://signage.example/api/build-info', {
    headers: { referer: 'https://signage.example/player?fp=test-device' },
  }));
  expect(await res.json()).toMatchObject({ sha: null, bundleId: null,
    shaFull: '123456789abc123456789abc123456789abc12345678', playerActivation: 'idle-or-operator' });
  expect(res.headers.get('cache-control')).toBe('private, no-store');
});

test.each([
  ['https://signage.example/api/build-info', 'https://signage.example/screens'],
  ['https://signage.example/api/build-info?playerPolicy=idle', 'https://signage.example/player'],
  ['https://signage.example/api/build-info', 'https://other.example/player'],
  ['https://signage.example/api/build-info', ''],
])('dashboard and idle-aware callers still see the actual deployed identity: %s %s', async (url, referer) => {
  const res = await GET(new Request(url, { headers: { referer } }));
  expect(await res.json()).toMatchObject({ sha: '123456789abc', bundleId: 'fedcba987654' });
});

describe('bundle history (2026-12-11)', () => {
  const savedHistory = process.env.NEXT_PUBLIC_BUNDLE_HISTORY;
  beforeEach(() => { process.env.NEXT_PUBLIC_BUNDLE_HISTORY = 'v1;1795394656;be4f5a10eba5:1796999045'; });
  afterEach(() => {
    if (savedHistory === undefined) delete process.env.NEXT_PUBLIC_BUNDLE_HISTORY; else process.env.NEXT_PUBLIC_BUNDLE_HISTORY = savedHistory;
  });

  test('the dashboard asks with history=1 and gets the stamped line', async () => {
    const res = await GET(new Request('https://signage.example/api/build-info?history=1', { headers: { referer: 'https://signage.example/screens' } }));
    expect((await res.json()).bundleHistory).toBe('v1;1795394656;be4f5a10eba5:1796999045');
  });

  test("a screen's 15-minute check never carries it", async () => {
    const res = await GET(new Request('https://signage.example/api/build-info?playerPolicy=idle', { headers: { referer: 'https://signage.example/player' } }));
    expect(await res.json()).not.toHaveProperty('bundleHistory');
  });

  test('a build that stamped none answers null, never a guess', async () => {
    delete process.env.NEXT_PUBLIC_BUNDLE_HISTORY;
    const res = await GET(new Request('https://signage.example/api/build-info?history=1'));
    expect((await res.json()).bundleHistory).toBeNull();
  });
});
