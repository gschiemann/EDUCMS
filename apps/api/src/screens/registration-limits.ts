/**
 * What `POST /api/v1/screens/register` takes (2026-12-25).
 *
 * A screen registers before it has any credential, so this route has to answer
 * a caller it knows nothing about. These are its limits, and one rule stands
 * over all of them: A REAL SCREEN IS NEVER REFUSED AND NEVER LOSES ITS PAIRING.
 *   - The body limit is fifty times the largest body a player sends.
 *   - What a device says about itself is cut to a length, never a reason to
 *     refuse it. A value that is not text counts as not sent.
 *   - A fingerprint longer than any player makes is refused only when it would
 *     create a NEW row; a screen that already has a row is found by it as before.
 *
 * What players really send, from every version in this repository's history,
 * web and Android (both register through the same page; no native code calls
 * this route):
 *   fingerprint  `device-<uuid>` 43 characters (browser, the longest),
 *                `android-<ANDROID_ID>::face1` 31, `device-<ms>-<8>` 29,
 *                `android-<ANDROID_ID>` 24. `?deviceId=` is typed by hand.
 *   user agent   188 characters (an Android WebView with our own suffix)
 *   other text   under 40 characters
 *   whole body   1188 bytes, the device's current token included
 */
import { HttpException, HttpStatus } from '@nestjs/common';
import {
  jsonRouteParsers,
  mountRouteBodyParser,
  type RouteParserHost,
} from '../common/route-body-parsers';

export const REGISTER_MAX_BODY_BYTES = 64 * 1024;
export const FINGERPRINT_MAX_LENGTH = 128;
export const USER_AGENT_MAX_LENGTH = 512;
export const DEVICE_TEXT_MAX_LENGTH = 128;

/** The route as the router matches it: any case, one trailing slash. */
export const SCREEN_REGISTER_ROUTE = /^\/api\/v1\/screens\/register\/?$/i;

export function registerBodyTooLarge(): HttpException {
  return new HttpException(
    {
      code: 'SCREEN_REGISTER_BODY_TOO_LARGE',
      message: 'Registration body exceeds 64 KB',
    },
    HttpStatus.PAYLOAD_TOO_LARGE,
  );
}

/** Mounted in main.ts BEFORE the global parsers (common/route-body-parsers.ts). */
export function mountScreenRegisterBodyParser(app: RouteParserHost): void {
  mountRouteBodyParser(
    app,
    SCREEN_REGISTER_ROUTE,
    jsonRouteParsers(REGISTER_MAX_BODY_BYTES),
    registerBodyTooLarge,
  );
}

function cut(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  // Never half of a character: the database refuses the whole row for one, and
  // the screen would be refused with it.
  return value.slice(0, max).replace(/[\uD800-\uDBFF]$/, '');
}

/** The four free-text fields, as they may be stored. */
export function deviceText(body: {
  resolution?: unknown;
  osInfo?: unknown;
  browserInfo?: unknown;
  userAgent?: unknown;
}) {
  return {
    resolution: cut(body.resolution, DEVICE_TEXT_MAX_LENGTH),
    osInfo: cut(body.osInfo, DEVICE_TEXT_MAX_LENGTH),
    browserInfo: cut(body.browserInfo, DEVICE_TEXT_MAX_LENGTH),
    userAgent: cut(body.userAgent, USER_AGENT_MAX_LENGTH),
  };
}

export const REPEATED_DOWNGRADE_WINDOW_MS = 10 * 60_000;

/**
 * Which downgrade rows were written to the audit log just now.
 *
 * The first is always written. The same one again (same screen, address, claim,
 * epoch and signing key, so word for word the same row) is written once per ten
 * minutes, and that next row says how many came in between. Anything different
 * is a row of its own, and so is the first one after a renewal.
 *
 * Failure direction: write the row. It is remembered only once it is committed,
 * and only by this process.
 */
export class RecentDowngrades {
  private readonly rows = new Map<string, { at: number; repeats: number }>();

  /** True when this row was written inside the window; counts the repeat. */
  isRepeat(row: string): boolean {
    const last = this.rows.get(row);
    if (!last || Date.now() - last.at >= REPEATED_DOWNGRADE_WINDOW_MS) {
      return false;
    }
    last.repeats += 1;
    return true;
  }

  /** How many repeats were not written since the row last was. */
  repeatsOf(row: string): number {
    return this.rows.get(row)?.repeats ?? 0;
  }

  /** The row is in the database. */
  committed(row: string): void {
    if (this.rows.size >= 5_000) this.rows.clear();
    this.rows.set(row, { at: Date.now(), repeats: 0 });
  }

  /** The screen renewed: whatever it is given next is news again. */
  forget(screenId: string): void {
    for (const row of this.rows.keys()) {
      if (row.startsWith(`${screenId} `)) this.rows.delete(row);
    }
  }
}
