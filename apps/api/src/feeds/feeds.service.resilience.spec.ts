/**
 * What one feed address may cost, and what one address may do to another:
 * the per-address allowance, the failure hold, the last good copy and the
 * single shared fetch. safeFetch is mocked (no network); the limiter and the
 * cache are the real ones; the clock is moved by hand.
 */
import { HttpException, Logger } from '@nestjs/common';

jest.mock('../branding/safe-fetch', () => {
  const actual = jest.requireActual('../branding/safe-fetch');
  return { __esModule: true, ...actual, safeFetch: jest.fn() };
});

import { safeFetch, SsrfError } from '../branding/safe-fetch';
import {
  FeedsService,
  FAILURE_TTL_SECONDS,
  ICS_LAST_GOOD_SECONDS,
  RSS_LAST_GOOD_SECONDS,
  FeedParseError,
  IcsParseError,
} from './feeds.service';
import { FeedsRateLimiter, FEED_HOST_CEILING, PER_ADDRESS } from './feeds-rate-limiter';
import { RedisService } from '../realtime/redis.service';

const mockedFetch = safeFetch as unknown as jest.Mock;
const MINUTE = 60_000;

const ICS_DTSTART = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000)
  .toISOString()
  .replace(/[-:]/g, '')
  .replace(/\.\d{3}Z$/, 'Z');
const SAMPLE_ICS =
  `BEGIN:VCALENDAR\r\nVERSION:2.0\r\n` +
  `BEGIN:VEVENT\r\nDTSTART:${ICS_DTSTART}\r\nSUMMARY:Meeting\r\nEND:VEVENT\r\n` +
  `END:VCALENDAR\r\n`;
const SAMPLE_RSS = `<rss version="2.0"><channel><title>Sample</title>
  <item><title>Hello</title><link>https://example.com/a</link></item>
</channel></rss>`;

const ok = (body: string) => ({ body: Buffer.from(body, 'utf8'), contentType: 'text/calendar', finalUrl: '', status: 200 });

/** Routes the mocked outbound fetch by address: a string is a 200 body, an
 *  Error is thrown, a number is that HTTP status. */
function upstream(routes: Record<string, string | Error | number>) {
  mockedFetch.mockImplementation(async (url: string) => {
    const route = routes[url];
    if (route === undefined) throw new Error(`unexpected fetch of ${url}`);
    if (route instanceof Error) throw route;
    if (typeof route === 'number') return { ...ok(''), status: route };
    return ok(route);
  });
}
const fetchesOf = (url: string) => mockedFetch.mock.calls.filter((c) => c[0] === url).length;

// The cache is module-level, so every test uses its own host, and the clock
// only ever moves forward.
let clock = Date.now();
let hostSeq = 0;
const host = () => `host-${++hostSeq}.resilience.test`;
const advance = (ms: number) => {
  clock += ms;
};
const service = () => new FeedsService({ publisher: null } as RedisService, new FeedsRateLimiter());

beforeAll(() => {
  jest.spyOn(Logger.prototype, 'debug').mockImplementation(() => undefined as any);
  jest.spyOn(Date, 'now').mockImplementation(() => clock);
});
afterEach(() => mockedFetch.mockReset());
afterAll(() => jest.restoreAllMocks());

describe.each([
  ['calendar', 'ics', (s: FeedsService, u: string) => s.getIcsFeed(u), SAMPLE_ICS, ICS_LAST_GOOD_SECONDS, IcsParseError],
  ['RSS', 'rss', (s: FeedsService, u: string) => s.getRssFeed(u), SAMPLE_RSS, RSS_LAST_GOOD_SECONDS, FeedParseError],
] as const)('%s feeds', (_label, ext, get, sample, lastGoodSeconds, ParseError) => {
  const freshTtlMs = (ext === 'ics' ? 15 : 5) * MINUTE;

  it('an address that keeps failing does not use up the allowance of another address on the same host', async () => {
    const h = host();
    const broken = `https://${h}/broken.${ext}`;
    const healthy = `https://${h}/healthy.${ext}`;
    upstream({ [broken]: new Error('ECONNREFUSED'), [healthy]: sample });
    const svc = service();

    // Three screens show the broken address and each retries about once a
    // minute: 90 requests in half an hour, more than a whole host was once
    // allowed in an hour.
    for (let minute = 0; minute < 30; minute++) {
      for (let screen = 0; screen < 3; screen++) await expect(get(svc, broken)).rejects.toThrow();
      advance(MINUTE);
    }

    // The other customer's address on that host is fetched, and is fresh.
    const result = await get(svc, healthy);
    expect(result.stale).toBeUndefined();
    expect(result.cached).toBeUndefined();
    expect(fetchesOf(healthy)).toBe(1);
  });

  it('an address that keeps failing is fetched once per failure hold, however often it is asked for', async () => {
    const url = `https://${host()}/broken.${ext}`;
    upstream({ [url]: new Error('ECONNREFUSED') });
    const svc = service();

    // A screen retries about once a minute; three hours of that.
    for (let i = 0; i < 180; i++) {
      await expect(get(svc, url)).rejects.toThrow();
      advance(MINUTE + 1);
    }
    // 180 minutes at one attempt per 10-minute hold.
    expect(fetchesOf(url)).toBe(18);
  });

  it('asks the allowance per address: the same key for one address, another key for another on the same host', async () => {
    const h = host();
    const a = `https://${h}/school-a.${ext}`;
    const b = `https://${h}/school-b.${ext}`;
    upstream({ [a]: sample, [b]: sample });
    const limiter = new FeedsRateLimiter();
    const check = jest.spyOn(limiter, 'check');
    const svc = new FeedsService({ publisher: null } as RedisService, limiter);

    await get(svc, a);
    await get(svc, b);
    advance(freshTtlMs + 1000);
    await get(svc, a);

    expect(check).toHaveBeenCalledTimes(3);
    const [first, second, third] = check.mock.calls;
    for (const call of [first, second, third]) {
      expect(call[0]).toBe(h);
      expect(call[1]).toBe(600);
      expect(typeof call[2]).toBe('string');
      expect((call[2] as string).length).toBeGreaterThan(0);
      expect(call[2]).not.toContain(h); // a digest, not the address itself
    }
    expect(third[2]).toBe(first[2]);
    expect(second[2]).not.toBe(first[2]);
  });

  it('one address over its own allowance is refused without holding up another on the same host', async () => {
    const h = host();
    const busy = `https://${h}/busy.${ext}`;
    const other = `https://${h}/other.${ext}`;
    upstream({ [busy]: sample, [other]: sample });
    const limiter = new FeedsRateLimiter();
    const check = jest.spyOn(limiter, 'check'); // calls through
    const svc = new FeedsService({ publisher: null } as RedisService, limiter);

    await get(svc, busy);
    // 19 more fetches of the same address inside the hour, counted under the
    // key the service itself used: its allowance of 20 is now spent.
    const key = check.mock.calls[0][2] as string;
    for (let i = 0; i < 19; i++) limiter.check(h, 600, key);
    advance(freshTtlMs + 1000);

    // Its next refresh is refused, so the last good copy is served…
    const refused = await get(svc, busy);
    expect(refused.stale).toBe(true);
    expect(fetchesOf(busy)).toBe(1);
    // …and another address on the same host is fetched as usual.
    const fine = await get(svc, other);
    expect(fine.stale).toBeUndefined();
    expect(fetchesOf(other)).toBe(1);
  });

  it('many healthy addresses on one host all keep refreshing', async () => {
    const h = host();
    const urls = Array.from({ length: 30 }, (_, i) => `https://${h}/school-${i}.${ext}`);
    upstream(Object.fromEntries(urls.map((u) => [u, sample])));
    const svc = service();

    // Four refresh rounds inside one hour: 120 fetches of one host.
    for (let round = 0; round < 4; round++) {
      for (const u of urls) {
        const result = await get(svc, u);
        expect(result.stale).toBeUndefined();
      }
      advance(freshTtlMs + 1000);
    }
    expect(mockedFetch).toHaveBeenCalledTimes(120);
  });

  it('a failure is not fetched again until the failure hold has passed, and answers the same way meanwhile', async () => {
    const url = `https://${host()}/missing.${ext}`;
    upstream({ [url]: 404 });
    const svc = service();

    const first = await get(svc, url).catch((e) => e);
    expect(first).toBeInstanceOf(ParseError);
    expect(first.message).toMatch(/404/);
    expect(fetchesOf(url)).toBe(1);

    for (let i = 0; i < 9; i++) {
      advance(MINUTE);
      const again = await get(svc, url).catch((e) => e);
      expect(again).toBeInstanceOf(ParseError);
      expect(again.message).toBe(first.message);
    }
    expect(fetchesOf(url)).toBe(1); // nine minutes later: still one

    advance(FAILURE_TTL_SECONDS * 1000 - 9 * MINUTE + 1000);
    await expect(get(svc, url)).rejects.toBeInstanceOf(ParseError);
    expect(fetchesOf(url)).toBe(2);
  });

  it('serves the last good copy, marked stale, while the source is failing — and recovers', async () => {
    const url = `https://${host()}/flaky.${ext}`;
    const svc = service();

    upstream({ [url]: sample });
    const good = await get(svc, url);
    expect(good.stale).toBeUndefined();

    advance(freshTtlMs + 1000); // the fresh copy has expired
    upstream({ [url]: new Error('ETIMEDOUT') });
    const during = await get(svc, url);
    expect(during).toEqual({ ...good, cached: true, stale: true });

    // Still failing a few minutes on: same copy, and no further fetch.
    advance(3 * MINUTE);
    expect(await get(svc, url)).toEqual({ ...good, cached: true, stale: true });
    expect(fetchesOf(url)).toBe(2); // the good fetch and the one failed attempt

    advance(FAILURE_TTL_SECONDS * 1000);
    upstream({ [url]: sample });
    const after = await get(svc, url);
    expect(after.stale).toBeUndefined();
    expect(after.cached).toBeUndefined();
  });

  it('stops serving the last good copy once it is older than the web would have kept it', async () => {
    const url = `https://${host()}/gone.${ext}`;
    const svc = service();
    upstream({ [url]: sample });
    await get(svc, url);

    advance(lastGoodSeconds * 1000 + MINUTE);
    upstream({ [url]: new Error('ENOTFOUND') });
    await expect(get(svc, url)).rejects.toThrow('ENOTFOUND');
  });

  it('concurrent requests for one address make one outbound call', async () => {
    const url = `https://${host()}/popular.${ext}`;
    upstream({ [url]: sample });
    const svc = service();
    const results = await Promise.all(Array.from({ length: 100 }, () => get(svc, url)));
    expect(results).toHaveLength(100);
    expect(fetchesOf(url)).toBe(1);
  });

  it('concurrent requests for one failing address make one outbound call', async () => {
    const url = `https://${host()}/popular-broken.${ext}`;
    upstream({ [url]: new Error('ECONNRESET') });
    const svc = service();
    const results = await Promise.allSettled(Array.from({ length: 100 }, () => get(svc, url)));
    expect(results.every((r) => r.status === 'rejected')).toBe(true);
    expect(fetchesOf(url)).toBe(1);
  });

  it('serves the last good copy when the allowance refuses a refresh, and does not hold the address back for it', async () => {
    const url = `https://${host()}/limited.${ext}`;
    upstream({ [url]: sample });
    const check = jest.fn();
    const svc = new FeedsService({ publisher: null } as RedisService, { check } as unknown as FeedsRateLimiter);
    const good = await get(svc, url);

    advance(freshTtlMs + 1000);
    check.mockImplementationOnce(() => {
      throw new HttpException({ code: 'FEEDS_RATE_LIMIT_ADDRESS' }, 429);
    });
    expect(await get(svc, url)).toEqual({ ...good, cached: true, stale: true });
    expect(fetchesOf(url)).toBe(1);

    // The allowance is open again on the very next request: it fetches.
    const next = await get(svc, url);
    expect(next.stale).toBeUndefined();
    expect(fetchesOf(url)).toBe(2);
  });

  it('answers a held refusal of the destination with the same error class, without detail', async () => {
    const url = `https://${host()}/internal.${ext}`;
    upstream({ [url]: new SsrfError('resolved to 10.0.0.1') });
    const svc = service();
    await expect(get(svc, url)).rejects.toBeInstanceOf(SsrfError);
    const held = await get(svc, url).catch((e) => e);
    expect(held).toBeInstanceOf(SsrfError);
    expect(held.message).not.toMatch(/10\.0\.0\.1/);
    expect(fetchesOf(url)).toBe(1);
  });
});

describe('the figures the rest of this file is computed from', () => {
  // Written out here on purpose: the specs above use the exported names, so
  // without this a hold of an hour, or a last good copy kept for a month,
  // would pass every one of them.
  it('holds a failed address back for 10 minutes — inside the 5 to 15 the design allows', () => {
    expect(FAILURE_TTL_SECONDS).toBe(600);
    expect(FAILURE_TTL_SECONDS).toBeGreaterThanOrEqual(300);
    expect(FAILURE_TTL_SECONDS).toBeLessThanOrEqual(900);
  });

  it('serves a last good calendar for at most a day and last good headlines for at most an hour', () => {
    expect(ICS_LAST_GOOD_SECONDS).toBe(24 * 60 * 60);
    expect(RSS_LAST_GOOD_SECONDS).toBe(60 * 60);
  });

  it('allows one address 20 fetches an hour and one outside host 600', () => {
    expect(PER_ADDRESS).toBe(20);
    expect(FEED_HOST_CEILING).toBe(600);
  });
});

describe('FeedsRateLimiter — per-address allowance', () => {
  const codeOf = (fn: () => void) => {
    try {
      fn();
    } catch (e) {
      return (e as HttpException).getStatus() === 429 ? ((e as HttpException).getResponse() as { code: string }).code : 'other';
    }
    return null;
  };

  it('limits one address without touching another on the same host', () => {
    const limiter = new FeedsRateLimiter();
    const h = host();
    for (let i = 0; i < PER_ADDRESS; i++) expect(codeOf(() => limiter.check(h, FEED_HOST_CEILING, 'a'))).toBeNull();
    expect(codeOf(() => limiter.check(h, FEED_HOST_CEILING, 'a'))).toBe('FEEDS_RATE_LIMIT_ADDRESS');
    expect(codeOf(() => limiter.check(h, FEED_HOST_CEILING, 'b'))).toBeNull();
  });

  it('a refused attempt does not count against the host', () => {
    const limiter = new FeedsRateLimiter();
    const h = host();
    for (let i = 0; i < PER_ADDRESS; i++) limiter.check(h, PER_ADDRESS + 1, 'a');
    for (let i = 0; i < 50; i++) expect(codeOf(() => limiter.check(h, PER_ADDRESS + 1, 'a'))).toBe('FEEDS_RATE_LIMIT_ADDRESS');
    expect(codeOf(() => limiter.check(h, PER_ADDRESS + 1, 'b'))).toBeNull(); // the host's last slot
    expect(codeOf(() => limiter.check(h, PER_ADDRESS + 1, 'c'))).toBe('FEEDS_RATE_LIMIT_HOST');
  });

  it('still caps everything fetched from one host', () => {
    const limiter = new FeedsRateLimiter();
    const h = host();
    for (let i = 0; i < FEED_HOST_CEILING; i++) expect(codeOf(() => limiter.check(h, FEED_HOST_CEILING, `addr-${i}`))).toBeNull();
    expect(codeOf(() => limiter.check(h, FEED_HOST_CEILING, 'one-more'))).toBe('FEEDS_RATE_LIMIT_HOST');
  });

  it('gives an address its allowance back after an hour', () => {
    const limiter = new FeedsRateLimiter();
    const h = host();
    for (let i = 0; i < PER_ADDRESS; i++) limiter.check(h, FEED_HOST_CEILING, 'a');
    advance(60 * MINUTE + 1000);
    expect(codeOf(() => limiter.check(h, FEED_HOST_CEILING, 'a'))).toBeNull();
  });
});
