/**
 * The route-scoped JSON body parsers for the two device routes that post all
 * day: unified telemetry (32 KB) and the play log (64 KB). (2026-11-27; the
 * mounts themselves date from 2026-09-02 and 2026-11-09.)
 *
 * WHY THEY EXIST. The global JSON parser allows 5 MB because the bug reporter
 * ships screenshots. A telemetry report is ~600 bytes and a full play-log
 * batch ~34 KB, so each route has its own parser, mounted BEFORE the global
 * one: an oversize body is refused by the parser, never buffered to 5 MB and
 * then rejected in the handler. Whichever parser reads the stream first wins.
 *
 * THE PATH MUST MATCH WHAT THE ROUTER ACCEPTS. Express routing ignores case
 * and accepts one trailing slash, and the id is any one path segment
 * (percent-encoded or not). A parser path that is narrower than the router
 * leaves a spelling of the route that reaches the handler through the 5 MB
 * parser. So every pattern here is case-insensitive, allows one trailing
 * slash, and takes `[^/]+` for the id. `route-body-parsers.http.spec.ts` sends
 * each spelling the router accepts, with an oversize body, through a real app.
 *
 * THE CONTENT TYPE MUST NOT MATTER EITHER. Each route also mounts a form
 * parser with the route's limit (`jsonRouteParsers`), because the global chain
 * reads form bodies up to 5 MB.
 *
 * THE ANSWER. An oversize body gets the route's own 413 code, the same one the
 * handler's Content-Length backstop sends.
 *
 * Exported as functions so main.ts and the HTTP spec mount the SAME thing.
 */
import { HttpException, HttpStatus } from '@nestjs/common';
import {
  json,
  urlencoded,
  type NextFunction,
  type Request,
  type Response,
} from 'express';
import { TELEMETRY_MAX_BODY_BYTES } from '../telemetry/telemetry.schema';
import { PLAY_LOG_MAX_BODY_BYTES } from '../play-log/play-log.policy';

type Middleware = (req: Request, res: Response, next: NextFunction) => void;

/** Anything with Express's `use(path, handler)` — the Nest app or an Express app. */
export interface RouteParserHost {
  use(path: RegExp, handler: Middleware): unknown;
}

/** `POST /api/v1/screens/:id/telemetry`, as the router matches it. */
export const TELEMETRY_ROUTE = /^\/api\/v1\/screens\/[^/]+\/telemetry\/?$/i;

/** `POST /api/v1/screens/:id/play-log`, as the router matches it. */
export const PLAY_LOG_ROUTE = /^\/api\/v1\/screens\/[^/]+\/play-log\/?$/i;

export function telemetryBodyTooLarge(): HttpException {
  return new HttpException(
    {
      code: 'TELEMETRY_BODY_TOO_LARGE',
      message: 'Telemetry body exceeds 32 KB',
    },
    HttpStatus.PAYLOAD_TOO_LARGE,
  );
}

export function playLogBodyTooLarge(): HttpException {
  return new HttpException(
    { code: 'PLAY_LOG_BODY_TOO_LARGE', message: 'Play log body exceeds 64 KB' },
    HttpStatus.PAYLOAD_TOO_LARGE,
  );
}

function isTooLarge(err: unknown): boolean {
  return (
    !!err &&
    typeof err === 'object' &&
    (err as { type?: unknown }).type === 'entity.too.large'
  );
}

/**
 * Mount `parsers` on `route`, in order. An oversize body continues as
 * `tooLarge()`; every other parser error continues unchanged (main.ts's
 * `bodyParserErrorHandler` and the global filter give those their own 4xx).
 *
 * Each parser reads only its own content type and skips a body another one
 * has already read, exactly as the global chain behaves.
 */
export function mountRouteBodyParser(
  app: RouteParserHost,
  route: RegExp,
  parsers: Middleware[],
  tooLarge: () => HttpException,
): void {
  for (const parse of parsers) {
    app.use(route, (req, res, next) => {
      parse(req, res, (err?: unknown) => {
        if (isTooLarge(err)) {
          next(tooLarge());
          return;
        }
        next(err as Error | undefined);
      });
    });
  }
}

/**
 * The parsers for a JSON route with a `limit`-byte ceiling: JSON, and a form
 * parser with the SAME ceiling. The form parser is there because the global
 * chain has one (5 MB): without it a form-encoded body is not read by the
 * route's JSON parser and reaches the global form parser, so the content type
 * alone would lift the route's limit. A form body within the limit reaches the
 * handler parsed, as it did before.
 */
export function jsonRouteParsers(limit: number): Middleware[] {
  return [json({ limit }), urlencoded({ limit, extended: true })];
}

export function mountTelemetryBodyParser(app: RouteParserHost): void {
  mountRouteBodyParser(
    app,
    TELEMETRY_ROUTE,
    jsonRouteParsers(TELEMETRY_MAX_BODY_BYTES),
    telemetryBodyTooLarge,
  );
}

export function mountPlayLogBodyParser(app: RouteParserHost): void {
  mountRouteBodyParser(
    app,
    PLAY_LOG_ROUTE,
    jsonRouteParsers(PLAY_LOG_MAX_BODY_BYTES),
    playLogBodyTooLarge,
  );
}
