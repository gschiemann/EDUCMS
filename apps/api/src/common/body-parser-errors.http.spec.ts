/**
 * A body-parser refusal answers its own 4xx, OVER REAL HTTP (2026-11-27).
 *
 * `express.json()` and friends refuse a request with a plain error carrying
 * `type` and `status`. The global `AllExceptionsFilter` treated anything that
 * is not an `HttpException` as a 500 and reported it to Sentry, so an oversize
 * body, an unsupported encoding or an unsupported charset each looked like a
 * server fault, and a client that retries a 5xx re-sent the refused body.
 *
 * The app here is wired like main.ts: the global filter, the global 5 MB
 * parsers, then `bodyParserErrorHandler`. `boot({ errorHandler: false })`
 * leaves the handler out, to prove the filter is a backstop on its own.
 */
import 'reflect-metadata';
import * as zlib from 'zlib';
import request from 'supertest';
import { json, urlencoded } from 'express';
import { Test } from '@nestjs/testing';
import {
  Body,
  Controller,
  HttpException,
  Post,
  type INestApplication,
} from '@nestjs/common';
import { AllExceptionsFilter } from './all-exceptions.filter';
import {
  bodyParserErrorHandler,
  classifyBodyParserError,
} from './body-parser-errors';

jest.mock('@sentry/nestjs', () => ({
  withScope: jest.fn(() => 'trace-id'),
  captureException: jest.fn(),
}));
// eslint-disable-next-line @typescript-eslint/no-require-imports
const sentry = require('@sentry/nestjs') as { withScope: jest.Mock };

const handler = jest.fn();

@Controller('api/v1/echo')
class EchoController {
  @Post()
  echo(@Body() body: unknown) {
    handler(body);
    return { ok: true };
  }
  @Post('boom')
  boom() {
    throw new Error('database password is hunter2');
  }
  @Post('upstream')
  upstream() {
    // An HTTP client's error: it has a status, and is not a body-parser one.
    throw Object.assign(new Error('upstream said no'), { status: 404 });
  }
}

let app: INestApplication | undefined;
let http: Parameters<typeof request>[0];

async function boot(opts: { errorHandler?: boolean } = {}) {
  const moduleRef = await Test.createTestingModule({
    controllers: [EchoController],
  }).compile();
  app = moduleRef.createNestApplication({ rawBody: true, logger: false });
  app.useGlobalFilters(new AllExceptionsFilter());
  app.use(json({ limit: '5mb' }));
  app.use(urlencoded({ limit: '5mb', extended: true }));
  if (opts.errorHandler !== false) app.use(bodyParserErrorHandler);
  await app.listen(0, '127.0.0.1');
  http = app.getHttpServer() as Parameters<typeof request>[0];
}

beforeEach(() => {
  handler.mockClear();
  sentry.withScope.mockClear();
});
afterEach(async () => {
  await app?.close();
  app = undefined;
});

const MARKER = 'PRIVATE_MARKER_7f3a';

/** The whole answer is the fixed envelope: nothing of the request, no stack. */
function expectRefusal(
  res: request.Response,
  status: number,
  code: string,
  message: string,
) {
  expect(res.status).toBe(status);
  expect(res.body).toEqual({ error: true, code, message });
  expect(res.text).not.toContain(MARKER);
  expect(res.text).not.toMatch(/stack|\bat \S+ \(|node_modules/);
  expect(handler).not.toHaveBeenCalled();
  expect(sentry.withScope).not.toHaveBeenCalled();
}

const JUNK = Buffer.from(`${MARKER} is not a compressed stream, at all`);

/** Bodies whose Content-Encoding the parser reads, and which do not decode. */
const BROKEN_COMPRESSED: {
  name: string;
  encoding: string;
  contentType: string;
  body: () => Buffer;
}[] = [
  {
    name: 'a gzip JSON body that is not gzip',
    encoding: 'gzip',
    contentType: 'application/json',
    body: () => JUNK,
  },
  {
    name: 'a gzip JSON body cut short',
    encoding: 'gzip',
    contentType: 'application/json',
    body: () =>
      zlib
        .gzipSync(Buffer.from(`{"k":"${MARKER.repeat(400)}"}`))
        .subarray(0, 20),
  },
  {
    name: 'a deflate JSON body that is not deflate',
    encoding: 'deflate',
    contentType: 'application/json',
    body: () => JUNK,
  },
  {
    name: 'a zstd JSON body that is not zstd',
    encoding: 'zstd',
    contentType: 'application/json',
    body: () => JUNK,
  },
  {
    name: 'a gzip form body that is not gzip',
    encoding: 'gzip',
    contentType: 'application/x-www-form-urlencoded',
    body: () => JUNK,
  },
];

describe.each([
  { name: 'wired like main.ts', errorHandler: true },
  { name: 'with the global filter alone (backstop)', errorHandler: false },
])('$name', ({ errorHandler }) => {
  beforeEach(() => boot({ errorHandler }));

  it('a JSON body over the 5 MB limit is a 413', async () => {
    const res = await request(http)
      .post('/api/v1/echo')
      .set('Content-Type', 'application/json')
      .send(`{"${MARKER}":"${'x'.repeat(5 * 1024 * 1024)}"}`);
    expectRefusal(
      res,
      413,
      'REQUEST_BODY_TOO_LARGE',
      'Request body is too large',
    );
  });

  it('a form body with more than 1000 parameters is a 413', async () => {
    const params = Array.from({ length: 1001 }, (_, i) => `k${i}=${MARKER}`);
    const res = await request(http)
      .post('/api/v1/echo')
      .set('Content-Type', 'application/x-www-form-urlencoded')
      .send(params.join('&'));
    expectRefusal(
      res,
      413,
      'REQUEST_BODY_TOO_MANY_PARAMETERS',
      'Request body has too many parameters',
    );
  });

  it('an unsupported Content-Encoding is a 415', async () => {
    const res = await request(http)
      .post('/api/v1/echo')
      .set('Content-Type', 'application/json')
      .set('Content-Encoding', 'compress')
      .send(`{"k":"${MARKER}"}`);
    expectRefusal(
      res,
      415,
      'REQUEST_BODY_ENCODING_UNSUPPORTED',
      'Unsupported content encoding',
    );
  });

  it('an unsupported charset is a 415', async () => {
    const res = await request(http)
      .post('/api/v1/echo')
      .set('Content-Type', 'application/json; charset=iso-8859-1')
      .send(`{"k":"${MARKER}"}`);
    expectRefusal(
      res,
      415,
      'REQUEST_BODY_CHARSET_UNSUPPORTED',
      'Unsupported charset',
    );
  });

  // A compressed body that does not decompress. The parser re-raises the
  // decoder's own error with status 400 and NO `type`, only the decoder's
  // `code`; it answered 500 and was reported as a server fault.
  it.each(BROKEN_COMPRESSED)(
    '$name is a 400',
    async ({ encoding, contentType, body }) => {
      const res = await request(http)
        .post('/api/v1/echo')
        .set('Content-Type', contentType)
        .set('Content-Encoding', encoding)
        // Send these exact bytes (superagent would otherwise JSON-encode a
        // Buffer sent as application/json).
        .serialize((b) => b as string)
        .send(body());
      expectRefusal(
        res,
        400,
        'REQUEST_BODY_ENCODING_INVALID',
        'Request body could not be decompressed',
      );
    },
  );

  it('a form nested deeper than the parser allows is a 400', async () => {
    const res = await request(http)
      .post('/api/v1/echo')
      .set('Content-Type', 'application/x-www-form-urlencoded')
      .send(`a${'[b]'.repeat(40)}=${MARKER}`);
    expectRefusal(
      res,
      400,
      'REQUEST_BODY_TOO_DEEP',
      'Request body is nested too deeply',
    );
  });
});

describe('a body that is not valid JSON', () => {
  const send = () =>
    request(http)
      .post('/api/v1/echo')
      .set('Content-Type', 'application/json')
      .send(`${MARKER} is not json`);

  it('is a 400 with a fixed message that quotes nothing of the body', async () => {
    await boot();
    expectRefusal(
      await send(),
      400,
      'REQUEST_BODY_MALFORMED',
      'Request body could not be parsed',
    );
  });

  it('WITHOUT the error handler, Nest answers 400 with the parser message, which quotes the body', async () => {
    // Why the handler is mounted and the filter alone is not enough: Nest maps
    // a SyntaxError to a BadRequestException(err.message) before the filter
    // sees it, and V8's message starts with the offending text.
    await boot({ errorHandler: false });
    const res = await send();
    expect(res.status).toBe(400);
    expect(res.text).toContain(MARKER.slice(0, 6));
  });
});

describe('everything else is unchanged', () => {
  beforeEach(() => boot());

  it('a well-formed body reaches the handler', async () => {
    const res = await request(http).post('/api/v1/echo').send({ a: 1 });
    expect(res.status).toBe(201);
    expect(handler).toHaveBeenCalledWith({ a: 1 });
  });

  it('a handler that throws is still a 500, reported, and its message is not sent in production', async () => {
    const before = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      const res = await request(http).post('/api/v1/echo/boom').send({});
      expect(res.status).toBe(500);
      expect(res.body).toMatchObject({
        code: 'INTERNAL_ERROR',
        message: 'Internal server error',
      });
      expect(res.text).not.toContain('hunter2');
      expect(sentry.withScope).toHaveBeenCalledTimes(1);
    } finally {
      process.env.NODE_ENV = before;
    }
  });

  it('an error that only HAS a 4xx status (not a body-parser one) is still a 500', async () => {
    const res = await request(http).post('/api/v1/echo/upstream').send({});
    expect(res.status).toBe(500);
    expect(res.body).toMatchObject({ code: 'INTERNAL_ERROR' });
    expect(sentry.withScope).toHaveBeenCalledTimes(1);
  });
});

describe('classifyBodyParserError', () => {
  const bp = (type: string, status: number, extra: object = {}) =>
    Object.assign(new Error(`parser said: ${MARKER}`), {
      type,
      status,
      statusCode: status,
      ...extra,
    });

  it.each([
    ['entity.too.large', 413, 'REQUEST_BODY_TOO_LARGE'],
    ['entity.parse.failed', 400, 'REQUEST_BODY_MALFORMED'],
    ['encoding.unsupported', 415, 'REQUEST_BODY_ENCODING_UNSUPPORTED'],
    ['charset.unsupported', 415, 'REQUEST_BODY_CHARSET_UNSUPPORTED'],
    ['parameters.too.many', 413, 'REQUEST_BODY_TOO_MANY_PARAMETERS'],
    ['request.size.invalid', 400, 'REQUEST_BODY_SIZE_MISMATCH'],
    ['request.aborted', 400, 'REQUEST_ABORTED'],
    ['querystring.parse.rangeError', 400, 'REQUEST_BODY_TOO_DEEP'],
  ])('%s (%i) → %s, with the parser status', (type, status, code) => {
    const refusal = classifyBodyParserError(bp(type, status, { body: MARKER }));
    expect(refusal).toMatchObject({ status, code });
    expect(JSON.stringify(refusal)).not.toContain(MARKER);
  });

  it.each([
    ['a listed type whose status is 5xx', bp('entity.too.large', 500)],
    ['a listed type with no status', { type: 'entity.too.large' }],
    [
      'a listed type with a non-numeric status',
      { type: 'entity.too.large', status: '413' },
    ],
    ['a body-parser 500 (stream.not.readable)', bp('stream.not.readable', 500)],
    ['an unlisted type with a 4xx', bp('entity.verify.failed', 403)],
    ['a prototype key as type', bp('constructor', 400)],
    ['a status and no type', Object.assign(new Error('x'), { status: 404 })],
    [
      'a decoder code with a status that is not 400',
      Object.assign(new Error('x'), { status: 404, code: 'Z_DATA_ERROR' }),
    ],
    [
      'a decoder code with a 5xx status',
      Object.assign(new Error('x'), { status: 500, code: 'Z_DATA_ERROR' }),
    ],
    [
      'a decoder code with no status (our own zlib call failing)',
      Object.assign(new Error('x'), { code: 'Z_DATA_ERROR' }),
    ],
    [
      'a 400 whose code is not a decoder code',
      Object.assign(new Error('x'), { status: 400, code: 'ECONNRESET' }),
    ],
    [
      'a 400 whose code only contains a decoder prefix',
      Object.assign(new Error('x'), { status: 400, code: 'NOT_Z_DATA_ERROR' }),
    ],
    [
      'a 400 with a non-string code',
      Object.assign(new Error('x'), { status: 400, code: -3 }),
    ],
    ['a plain Error', new Error('x')],
    ['an HttpException', new HttpException({ type: 'entity.too.large' }, 413)],
    ['a string', 'entity.too.large'],
    ['null', null],
    ['undefined', undefined],
  ])('%s is not a refusal (stays a 500)', (_name, err) => {
    expect(classifyBodyParserError(err)).toBeNull();
  });
});

describe('classifyBodyParserError, a body that did not decompress', () => {
  it.each([['Z_DATA_ERROR'], ['Z_BUF_ERROR'], ['ZSTD_error_prefix_unknown']])(
    'status 400, no type, code %s → REQUEST_BODY_ENCODING_INVALID',
    (code) => {
      const err = Object.assign(new Error(`decoder said: ${MARKER}`), {
        status: 400,
        statusCode: 400,
        expose: true,
        code,
      });
      const refusal = classifyBodyParserError(err);
      expect(refusal).toEqual({
        status: 400,
        code: 'REQUEST_BODY_ENCODING_INVALID',
        message: 'Request body could not be decompressed',
      });
    },
  );
});

describe('AllExceptionsFilter, called directly', () => {
  function run(exception: unknown) {
    const send = jest.fn<void, [Record<string, unknown>]>();
    const res = { headersSent: false, status: jest.fn(() => ({ json: send })) };
    const host = {
      switchToHttp: () => ({
        getRequest: () => ({ method: 'POST', url: '/x', requestId: 'req-1' }),
        getResponse: () => res,
      }),
    };
    new AllExceptionsFilter().catch(exception, host as never);
    return {
      status: res.status.mock.calls[0] as unknown[],
      body: send.mock.calls[0][0],
    };
  }

  it('a client that hung up mid-body (request.aborted) is a 400, not a reported 500', () => {
    // No real client reads this answer; what matters is that it is not a 5xx
    // in the logs and not a Sentry event.
    const { status, body } = run(
      Object.assign(new Error('request aborted'), {
        type: 'request.aborted',
        status: 400,
        received: 12,
        expected: 500,
      }),
    );
    expect(status).toEqual([400]);
    expect(body).toEqual({
      error: true,
      code: 'REQUEST_ABORTED',
      message: 'Request was aborted before the body arrived',
      requestId: 'req-1',
    });
    expect(sentry.withScope).not.toHaveBeenCalled();
  });

  it('a body-parser 500 (stream.not.readable) is still a reported 500', () => {
    const { status, body } = run(
      Object.assign(new Error('stream is not readable'), {
        type: 'stream.not.readable',
        status: 500,
      }),
    );
    expect(status).toEqual([500]);
    expect(body.code).toBe('INTERNAL_ERROR');
    expect(sentry.withScope).toHaveBeenCalledTimes(1);
  });
});

describe('bodyParserErrorHandler', () => {
  it('passes any other error through untouched', () => {
    const err = new Error('x');
    const next = jest.fn();
    bodyParserErrorHandler(err, {} as never, {} as never, next);
    expect(next).toHaveBeenCalledWith(err);
  });

  it('re-raises a refusal as an HttpException with the fixed code and message', () => {
    const next = jest.fn<void, [unknown]>();
    bodyParserErrorHandler(
      Object.assign(new Error(MARKER), {
        type: 'entity.too.large',
        status: 413,
      }),
      {} as never,
      {} as never,
      next,
    );
    const raised = next.mock.calls[0][0] as HttpException;
    expect(raised).toBeInstanceOf(HttpException);
    expect(raised.getStatus()).toBe(413);
    expect(raised.getResponse()).toEqual({
      code: 'REQUEST_BODY_TOO_LARGE',
      message: 'Request body is too large',
    });
  });
});
