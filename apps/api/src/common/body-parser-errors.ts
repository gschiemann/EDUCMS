/**
 * Body-parser refusals as the 4xx they are (2026-11-27).
 *
 * `express.json()` / `text()` / `raw()` / `urlencoded()` refuse a request with
 * a plain error that carries `type` and `status` (413 for an oversize body,
 * 400 for one that does not parse, 415 for an encoding or charset the server
 * does not read). None of them is an `HttpException`, so the global
 * `AllExceptionsFilter` answered 500 and reported each one to Sentry as a
 * server fault. A client that treats 5xx as "try again" then re-sent the same
 * refused body for ever.
 *
 * Two places use `classifyBodyParserError`:
 *   - `bodyParserErrorHandler`, an Express error middleware main.ts mounts
 *     right after the parsers. It re-raises the refusal as an `HttpException`
 *     with a fixed code and message, BEFORE Nest's own mapping runs (Nest
 *     turns a JSON `SyntaxError` into a 400 whose message is the parser's,
 *     and that message quotes the start of the request body).
 *   - `AllExceptionsFilter`, as the backstop for a parser error that reaches
 *     it by any other road.
 *
 * Only the listed `type`s are mapped, and only when the error itself carries a
 * 4xx status. An error that merely has a `status` field (an upstream HTTP
 * client's, say) is NOT a body-parser refusal and stays a 500. The answer
 * never includes the parser's message, the request body, or a stack.
 */
import { HttpException } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';

export interface BodyParserRefusal {
  status: number;
  code: string;
  message: string;
}

/** body-parser / raw-body `type` → the stable code and fixed message we answer with. */
const BODY_PARSER_REFUSALS: Record<string, { code: string; message: string }> =
  {
    'entity.too.large': {
      code: 'REQUEST_BODY_TOO_LARGE',
      message: 'Request body is too large',
    },
    'entity.parse.failed': {
      code: 'REQUEST_BODY_MALFORMED',
      message: 'Request body could not be parsed',
    },
    'encoding.unsupported': {
      code: 'REQUEST_BODY_ENCODING_UNSUPPORTED',
      message: 'Unsupported content encoding',
    },
    'charset.unsupported': {
      code: 'REQUEST_BODY_CHARSET_UNSUPPORTED',
      message: 'Unsupported charset',
    },
    'parameters.too.many': {
      code: 'REQUEST_BODY_TOO_MANY_PARAMETERS',
      message: 'Request body has too many parameters',
    },
    'request.size.invalid': {
      code: 'REQUEST_BODY_SIZE_MISMATCH',
      message: 'Request body did not match its Content-Length',
    },
    'request.aborted': {
      code: 'REQUEST_ABORTED',
      message: 'Request was aborted before the body arrived',
    },
  };

/**
 * The refusal a body-parser error stands for, or `null` when `err` is not a
 * listed body-parser error with a 4xx status of its own.
 */
export function classifyBodyParserError(
  err: unknown,
): BodyParserRefusal | null {
  if (!err || typeof err !== 'object' || err instanceof HttpException)
    return null;
  const e = err as { type?: unknown; status?: unknown; statusCode?: unknown };
  if (typeof e.type !== 'string') return null;
  if (!Object.prototype.hasOwnProperty.call(BODY_PARSER_REFUSALS, e.type))
    return null;
  const status = typeof e.status === 'number' ? e.status : e.statusCode;
  if (typeof status !== 'number' || !Number.isInteger(status)) return null;
  if (status < 400 || status > 499) return null;
  return { status, ...BODY_PARSER_REFUSALS[e.type] };
}

/** The refusal as an `HttpException` the global filter renders as-is. */
export function bodyParserHttpException(
  refusal: BodyParserRefusal,
): HttpException {
  return new HttpException(
    { code: refusal.code, message: refusal.message },
    refusal.status,
  );
}

/**
 * Express error middleware: mount it AFTER the body parsers. A body-parser
 * refusal continues as an `HttpException`; every other error passes through
 * untouched.
 */
export function bodyParserErrorHandler(
  err: unknown,
  _req: Request,
  _res: Response,
  next: NextFunction,
): void {
  const refusal = classifyBodyParserError(err);
  next(refusal ? bodyParserHttpException(refusal) : err);
}
