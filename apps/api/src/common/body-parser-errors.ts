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
 * 4xx status. One refusal has no `type`: a compressed body that does not
 * decompress (see `DECODER_ERROR_CODE`). An error that merely has a `status`
 * field (an upstream HTTP client's, say) is NOT a body-parser refusal and
 * stays a 500. The answer never includes the parser's message, the request
 * body, or a stack.
 *
 * Deliberately NOT mapped: `entity.verify.failed` (403). The parser raises it
 * when a `verify` callback throws; the only such callbacks (the two webhook
 * raw parsers in main.ts) store the bytes and never throw, so reaching it
 * would be a fault in our own callback, and that should stay a reported 500.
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
    // The form parser's nesting-depth limit (`a[b][b]…`, deeper than 32).
    'querystring.parse.rangeError': {
      code: 'REQUEST_BODY_TOO_DEEP',
      message: 'Request body is nested too deeply',
    },
  };

/**
 * A compressed body (`Content-Encoding: gzip`, `deflate` or `zstd`) that does
 * not decompress. The parser re-raises the decoder's own stream error with
 * status 400 and no `type`; all it carries is the decoder's `code`: zlib's
 * `Z_DATA_ERROR` / `Z_BUF_ERROR` / …, or zstd's `ZSTD_error_*`. (Brotli never
 * reaches a parser: main.ts refuses it first.)
 */
const DECODER_ERROR_CODE = /^(Z_|ZSTD_error_)/;
const DECODER_REFUSAL: BodyParserRefusal = {
  status: 400,
  code: 'REQUEST_BODY_ENCODING_INVALID',
  message: 'Request body could not be decompressed',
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
  const e = err as {
    type?: unknown;
    status?: unknown;
    statusCode?: unknown;
    code?: unknown;
  };
  const status = typeof e.status === 'number' ? e.status : e.statusCode;
  if (e.type === undefined) {
    // Exactly the parser's shape: status 400 and a decoder code. A decoder
    // error from our own code has no status, and stays a 500.
    return status === 400 &&
      typeof e.code === 'string' &&
      DECODER_ERROR_CODE.test(e.code)
      ? { ...DECODER_REFUSAL }
      : null;
  }
  if (typeof e.type !== 'string') return null;
  if (!Object.prototype.hasOwnProperty.call(BODY_PARSER_REFUSALS, e.type))
    return null;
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
