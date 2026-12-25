/**
 * What a screen may send on the two update checks, `POST
 * /api/v1/player/update-check` and `/manager-update-check`. (2026-12-25)
 *
 * THE BODY. Every released Player and Manager sends at most seven short fields,
 * under 500 bytes in all, so both routes share a 16 KB parser ahead of the
 * global 5 MB one, mounted like those of the other device routes
 * (common/route-body-parsers.ts has the ordering and the path rules).
 *
 * THE VERSION TEXT is kept on the screen's row and in the audit log, so only
 * text that looks like a version is kept. Any other text counts as "not
 * reported"; the check itself is answered as it always was.
 */
import { HttpException, HttpStatus } from '@nestjs/common';
import {
  jsonRouteParsers,
  mountRouteBodyParser,
  type RouteParserHost,
} from '../common/route-body-parsers';

/** Both routes, as the router matches them. */
export const UPDATE_CHECK_ROUTE =
  /^\/api\/v1\/player\/(?:manager-)?update-check\/?$/i;

export const UPDATE_CHECK_MAX_BODY_BYTES = 16 * 1024;

export function updateCheckBodyTooLarge(): HttpException {
  return new HttpException(
    {
      code: 'UPDATE_CHECK_BODY_TOO_LARGE',
      message: 'Update check body exceeds 16 KB',
    },
    HttpStatus.PAYLOAD_TOO_LARGE,
  );
}

/** Call it BEFORE the global `json()` / `urlencoded()` in main.ts. */
export function mountUpdateCheckBodyParser(app: RouteParserHost): void {
  mountRouteBodyParser(
    app,
    UPDATE_CHECK_ROUTE,
    jsonRouteParsers(UPDATE_CHECK_MAX_BODY_BYTES),
    updateCheckBodyTooLarge,
  );
}

/** A number, then parts of letters and digits: 1.1.68, 1.1.69-field.2, 1.0.23-debug. */
const VERSION_TEXT = /^\d+(?:[-+._][0-9A-Za-z]+)*$/;
const VERSION_TEXT_MAX = 32;

/** The version a screen reported, or null when it sent none or something else. */
export function reportedVersionName(raw: unknown): string | null {
  const text = typeof raw === 'string' ? raw.trim() : '';
  return text.length <= VERSION_TEXT_MAX && VERSION_TEXT.test(text)
    ? text
    : null;
}
