/**
 * FeedsService — fetch + parse + cache for RSS/Atom and ICS feeds.
 *
 * Every outbound fetch goes through `safeFetch` (the SSRF gate shared with
 * the branding scraper / webhook delivery / data-source proxy) — never a
 * raw `fetch()`. See ../branding/safe-fetch.ts for the full defense
 * (DNS-resolve + private-range rejection, connect-time DNS-rebind pin,
 * byte cap, timeout, bounded redirect re-validation).
 *
 * Caching (feeds-cache.ts): Redis-backed with an in-memory LRU fallback,
 * keyed by the normalized URL. RSS TTL 5 min, ICS TTL 15 min (calendars
 * change far less often than news feeds). A 150-screen fleet showing the
 * same feed therefore hits the origin ~once per TTL, not once per screen —
 * see feeds-cache.ts doc for the full math.
 *
 * What one address may cost, whatever the screens ask for:
 *   - Fresh copy in the cache → answered from memory / Redis, no fetch.
 *   - Many requests while a fetch is under way → they all wait on that one
 *     fetch (one outbound call per address at a time).
 *   - A fetch that fails is remembered for `FAILURE_TTL_SECONDS`; until then
 *     the address is not fetched again. An error slows the next attempt down,
 *     it never speeds it up.
 *   - While an address is failing (or is over its allowance) the last good
 *     copy is served, marked `stale`, instead of an error — for as long as
 *     the web would have kept showing it anyway (a day for a calendar, an
 *     hour for headlines).
 *   - The refresh allowance is per address, under a per-host ceiling
 *     (feeds-rate-limiter.ts), so one address cannot use up another's.
 */

import { createHash } from 'crypto';
import { FeedsRateLimiter, FEED_HOST_CEILING } from './feeds-rate-limiter';
import { HttpException, Injectable, Logger } from '@nestjs/common';
import { safeFetch, SsrfError, FetchTooLargeError } from '../branding/safe-fetch';
import { RedisService } from '../realtime/redis.service';
import { getCachedFeed, setCachedFeed } from './feeds-cache';
import { parseRssOrAtom, FeedParseError } from './rss-parser';
import { parseIcs, IcsParseError } from './ics-parser';
import { RssFeedResult, IcsFeedResult } from './feeds.types';

const RSS_TTL_SECONDS = 5 * 60; // 5 minutes
const ICS_TTL_SECONDS = 15 * 60; // 15 minutes
const MAX_BYTES = 3 * 1024 * 1024; // 3 MB — generous for even a large feed
const TIMEOUT_MS = 8000;

/** How long an address that just failed is left alone. */
export const FAILURE_TTL_SECONDS = 10 * 60;
/** How long the last good copy may stand in for a failing source. These match
 *  how long the web keeps the last good result on screen by itself
 *  (use-live-feed.ts): a day for a calendar, an hour for headlines. */
export const ICS_LAST_GOOD_SECONDS = 24 * 60 * 60;
export const RSS_LAST_GOOD_SECONDS = 60 * 60;

type FeedKind = 'rss' | 'ics';

/** What is remembered about a failed fetch — enough to give the next caller
 *  the same answer without fetching again, and nothing diagnostic. */
interface HeldFailure {
  kind: 'parse' | 'too-large' | 'blocked' | 'fetch';
  message: string;
}

@Injectable()
export class FeedsService {
  private readonly logger = new Logger(FeedsService.name);

  /** One outbound fetch per address at a time, whichever kind. */
  private readonly inFlight = new Map<string, Promise<RssFeedResult | IcsFeedResult>>();
  constructor(private readonly redis: RedisService, private readonly limiter: FeedsRateLimiter = new FeedsRateLimiter()) {}

  /** Normalizes a URL for use as a cache/rate-limit key — strips fragment,
   *  keeps query (some feeds are parametrized), lowercases the host. */
  normalizeUrl(rawUrl: string): { url: string; host: string } {
    const u = new URL(rawUrl);
    u.hash = '';
    return { url: u.toString(), host: u.hostname.toLowerCase() };
  }

  async getRssFeed(rawUrl: string): Promise<RssFeedResult> {
    const { url } = this.normalizeUrl(rawUrl);
    return this.load<RssFeedResult>('rss', url, async () => {
      const upstream = await safeFetch(url, {
        timeoutMs: TIMEOUT_MS,
        maxBytes: MAX_BYTES,
        accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml, */*',
      });
      if (upstream.status < 200 || upstream.status >= 300) {
        throw new FeedParseError(`Upstream returned HTTP ${upstream.status}`);
      }
      const result = parseRssOrAtom(upstream.body.toString('utf8'));
      this.logger.debug(`RSS fetched: ${result.items.length} items from ${new URL(url).hostname}`);
      return result;
    });
  }

  async getIcsFeed(rawUrl: string): Promise<IcsFeedResult> {
    const { url } = this.normalizeUrl(rawUrl);
    return this.load<IcsFeedResult>('ics', url, async () => {
      const upstream = await safeFetch(url, {
        timeoutMs: TIMEOUT_MS,
        maxBytes: MAX_BYTES,
        accept: 'text/calendar, application/octet-stream, */*',
      });
      if (upstream.status < 200 || upstream.status >= 300) {
        throw new IcsParseError(`Upstream returned HTTP ${upstream.status}`);
      }
      const result = parseIcs(upstream.body.toString('utf8'));
      this.logger.debug(
        `ICS fetched: ${result.events.length} events (${result.meta.recurringEventCount} recurring) from ${new URL(url).hostname}`,
      );
      return result;
    });
  }

  /** Cache → one shared fetch → last good copy. See the file header. */
  private async load<T extends RssFeedResult | IcsFeedResult>(
    kind: FeedKind,
    url: string,
    fetchAndParse: () => Promise<T>,
  ): Promise<T> {
    const cached = await this.readJson<T>(kind, url);
    if (cached) return { ...cached, cached: true };

    const flightKey = `${kind}:${url}`;
    const existing = this.inFlight.get(flightKey);
    if (existing) return existing as Promise<T>;
    const request = this.refresh(kind, url, fetchAndParse).finally(() => this.inFlight.delete(flightKey));
    this.inFlight.set(flightKey, request);
    return request;
  }

  private async refresh<T extends RssFeedResult | IcsFeedResult>(
    kind: FeedKind,
    url: string,
    fetchAndParse: () => Promise<T>,
  ): Promise<T> {
    const failureKey = `${kind}:${url}`;
    const lastGoodKind = kind === 'rss' ? 'rss-last-good' : 'ics-last-good';
    const lastGood = async (): Promise<T | null> => {
      const copy = await this.readJson<T>(lastGoodKind, url);
      return copy ? { ...copy, cached: true, stale: true } : null;
    };

    // Failed a moment ago: do not fetch again yet.
    const held = await this.readJson<HeldFailure>('feed-failure', failureKey);
    if (held) {
      const copy = await lastGood();
      if (copy) return copy;
      throw this.rebuild(kind, held);
    }

    try {
      const host = new URL(url).hostname;
      this.limiter.check(host, FEED_HOST_CEILING, createHash('sha256').update(failureKey).digest('hex'));
      const result = await fetchAndParse();
      const payload = JSON.stringify(result);
      await setCachedFeed(this.redis.publisher, kind, url, payload, kind === 'rss' ? RSS_TTL_SECONDS : ICS_TTL_SECONDS);
      await setCachedFeed(
        this.redis.publisher,
        lastGoodKind,
        url,
        payload,
        kind === 'rss' ? RSS_LAST_GOOD_SECONDS : ICS_LAST_GOOD_SECONDS,
      );
      return result;
    } catch (err) {
      // The limiter's own refusal is not a failure of the source and is not
      // remembered as one; everything else holds the address back.
      if (!(err instanceof HttpException)) {
        await setCachedFeed(
          this.redis.publisher,
          'feed-failure',
          failureKey,
          JSON.stringify(this.describe(err)),
          FAILURE_TTL_SECONDS,
        );
      }
      const copy = await lastGood();
      if (copy) {
        this.logger.debug(`${kind} refresh failed for ${new URL(url).hostname}; serving the last good copy`);
        return copy;
      }
      throw err;
    }
  }

  private async readJson<T>(kind: Parameters<typeof getCachedFeed>[1], key: string): Promise<T | null> {
    const raw = await getCachedFeed(this.redis.publisher, kind, key);
    if (!raw) return null;
    try {
      return JSON.parse(raw) as T;
    } catch {
      // Corrupt cache entry — treated as absent rather than failing the request.
      return null;
    }
  }

  private describe(err: unknown): HeldFailure {
    if (err instanceof SsrfError) return { kind: 'blocked', message: '' };
    if (err instanceof FetchTooLargeError) return { kind: 'too-large', message: '' };
    const message = (err instanceof Error ? err.message : 'Could not fetch that feed').slice(0, 200);
    if (err instanceof FeedParseError || err instanceof IcsParseError) return { kind: 'parse', message };
    return { kind: 'fetch', message };
  }

  /** The same class of error the first caller got, so the controller answers
   *  a held failure exactly as it answered the original one. */
  private rebuild(kind: FeedKind, held: HeldFailure): Error {
    switch (held.kind) {
      case 'blocked':
        return new SsrfError('Destination refused earlier; not retried yet');
      case 'too-large':
        return new FetchTooLargeError('Response was too large earlier; not retried yet');
      case 'parse':
        return kind === 'rss' ? new FeedParseError(held.message) : new IcsParseError(held.message);
      default:
        return new Error(held.message);
    }
  }
}

// Re-export so the controller's catch block can `instanceof` these without
// importing from three different files.
export { SsrfError, FetchTooLargeError, FeedParseError, IcsParseError };
