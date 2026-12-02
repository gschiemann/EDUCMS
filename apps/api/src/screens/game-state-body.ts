/**
 * The body parser for `POST /api/v1/screens/:id/game-state` (2026-11-23, SDW-02).
 *
 * A real scoreboard snapshot body is 311-579 bytes (measurements in
 * `game-state.ts`), and every accepted one is signed and published on the
 * Redis bus that also carries alerts, so the route has its own 16 KB parser
 * (`GAME_STATE_MAX_BODY_BYTES`) ahead of the global 5 MB JSON one, which the
 * bug reporter needs.
 *
 * ORDER: call it BEFORE the global `json()` / `urlencoded()` in main.ts, like
 * the telemetry, play-log and player-logs mounts there. Whichever parser reads
 * the stream first wins, so a larger body is refused here before it is
 * buffered and never reaches the global parser.
 *
 * STATUS: body-parser reports an oversize body as a plain error carrying
 * `status: 413`. It is re-raised here as a 413 `HttpException` with the
 * route's own code, the one the handler's Content-Length backstop sends.
 * (Since 2026-11-27 a body-parser refusal that is NOT re-raised by its route
 * also answers its own 4xx, with a generic code: `common/body-parser-errors.ts`.)
 *
 * Exported as a function so main.ts and the HTTP spec mount the SAME thing.
 */
import {
  jsonRouteParsers,
  mountRouteBodyParser,
  type RouteParserHost,
} from '../common/route-body-parsers';
import { GAME_STATE_MAX_BODY_BYTES, gameStateBodyTooLarge } from './game-state';

/**
 * The route, with or without a trailing slash; the id is one path segment.
 * Case-insensitive because Express routing is, so a differently cased path
 * that reaches the handler is also bounded here.
 */
export const GAME_STATE_ROUTE = /^\/api\/v1\/screens\/[^/]+\/game-state\/?$/i;

export function mountGameStateBodyParser(app: RouteParserHost): void {
  mountRouteBodyParser(
    app,
    GAME_STATE_ROUTE,
    jsonRouteParsers(GAME_STATE_MAX_BODY_BYTES),
    gameStateBodyTooLarge,
  );
}
