/**
 * Every route-scoped body parser matches every spelling of its route the
 * router accepts, OVER REAL HTTP (2026-11-27).
 *
 * main.ts mounts a small parser for each device route below ahead of the global
 * 5 MB one. The parser paths are regular expressions; the router ignores case
 * and accepts one trailing slash. Three of the first four patterns were
 * case-sensitive, so `/API/V1/SCREENS/<id>/TELEMETRY` reached the handler
 * through the 5 MB parser (and an upper-cased player-logs upload arrived with
 * no body at all).
 *
 * The app here is wired like the parser section of main.ts: the global filter,
 * the route mounts (the same functions main.ts calls), the global
 * parsers, then the body-parser error handler (main.ts's other middleware,
 * such as compression and helmet, is not mounted here). That main.ts really
 * makes those calls, in that order, is read from its syntax tree at the end. The controllers are stand-ins declared with the
 * real routes' paths (checked against the real controllers' source below);
 * what is under test is the parser layer in front of them.
 *
 * For each spelling: a small body must reach the handler (proof the router
 * accepts it), and a body one byte over the route's limit must be refused 413
 * with the handler never running.
 */
import 'reflect-metadata';
import * as fs from 'fs';
import * as http from 'http';
import * as path from 'path';
import type { AddressInfo } from 'net';
import * as zlib from 'zlib';
import request from 'supertest';
import { json, urlencoded } from 'express';
import { Test } from '@nestjs/testing';
import { Body, Controller, Post, type INestApplication } from '@nestjs/common';
import { AllExceptionsFilter } from './all-exceptions.filter';
import { bodyParserErrorHandler } from './body-parser-errors';
import {
  PLAY_LOG_ROUTE,
  TELEMETRY_ROUTE,
  mountPlayLogBodyParser,
  mountTelemetryBodyParser,
} from './route-body-parsers';
import {
  GAME_STATE_ROUTE,
  mountGameStateBodyParser,
} from '../screens/game-state-body';
import {
  PLAYER_LOGS_ROUTE,
  mountPlayerLogsBodyParser,
} from '../player-logs/player-logs-body';
import {
  UPDATE_CHECK_MAX_BODY_BYTES,
  UPDATE_CHECK_ROUTE,
  mountUpdateCheckBodyParser,
} from '../player-ota/update-check-body';
import { TELEMETRY_MAX_BODY_BYTES } from '../telemetry/telemetry.schema';
import { PLAY_LOG_MAX_BODY_BYTES } from '../play-log/play-log.policy';
import { GAME_STATE_MAX_BODY_BYTES } from '../screens/game-state';
import {
  REGISTER_MAX_BODY_BYTES,
  SCREEN_REGISTER_ROUTE,
  mountScreenRegisterBodyParser,
} from '../screens/registration-limits';
import {
  isPatternArgument,
  readMainBootstrap,
} from '../../test/main-bootstrap';

jest.mock('@sentry/nestjs', () => ({
  withScope: jest.fn(),
  captureException: jest.fn(),
}));
// eslint-disable-next-line @typescript-eslint/no-require-imports
const sentry = require('@sentry/nestjs') as { withScope: jest.Mock };

const PLAYER_LOGS_MAX_BODY_BYTES = 1_048_576;

/** What each stand-in handler saw, so a test can prove it did or did not run. */
const reached: { route: string; bodyType: string }[] = [];
function record(route: string, body: unknown) {
  reached.push({ route, bodyType: typeof body });
  return { reached: route, bodyType: typeof body };
}

@Controller('api/v1/screens')
class ScreensStandIn {
  @Post(':id/telemetry')
  telemetry(@Body() body: unknown) {
    return record('telemetry', body);
  }
  @Post(':id/play-log')
  playLog(@Body() body: unknown) {
    return record('play-log', body);
  }
  @Post(':id/game-state')
  gameState(@Body() body: unknown) {
    return record('game-state', body);
  }
  @Post('register')
  register(@Body() body: unknown) {
    return record('register', body);
  }
}

@Controller('api/v1/player-logs')
class PlayerLogsStandIn {
  @Post(':screenId')
  upload(@Body() body: unknown) {
    return record('player-logs', body);
  }
}

@Controller('api/v1/player')
class PlayerStandIn {
  @Post('update-check')
  updateCheck(@Body() body: unknown) {
    return record('update-check', body);
  }
  @Post('manager-update-check')
  managerUpdateCheck(@Body() body: unknown) {
    return record('manager-update-check', body);
  }
}

interface RouteCase {
  name: string;
  /** The canonical path; `ID`, where there is one, is replaced by the id segment. */
  template: string;
  limit: number;
  contentType: string;
  tooLargeCode: string;
  /** A body of exactly `bytes` bytes this route's parser reads. */
  body: (bytes: number) => string;
  parsedBodyType: string;
  pattern: RegExp;
  /** Where the real route is declared: file, controller prefix, method path. */
  source: { file: string; controller: string; method: string };
}

const jsonBody = (bytes: number) =>
  `{"pad":"${'x'.repeat(bytes - '{"pad":""}'.length)}"}`;

const ROUTES: RouteCase[] = [
  {
    name: 'telemetry',
    template: '/api/v1/screens/ID/telemetry',
    limit: TELEMETRY_MAX_BODY_BYTES,
    contentType: 'application/json',
    tooLargeCode: 'TELEMETRY_BODY_TOO_LARGE',
    body: jsonBody,
    parsedBodyType: 'object',
    pattern: TELEMETRY_ROUTE,
    source: {
      file: 'telemetry/telemetry.controller.ts',
      controller: "@Controller('api/v1/screens')",
      method: "@Post(':id/telemetry')",
    },
  },
  {
    name: 'play-log',
    template: '/api/v1/screens/ID/play-log',
    limit: PLAY_LOG_MAX_BODY_BYTES,
    contentType: 'application/json',
    tooLargeCode: 'PLAY_LOG_BODY_TOO_LARGE',
    body: jsonBody,
    parsedBodyType: 'object',
    pattern: PLAY_LOG_ROUTE,
    source: {
      file: 'play-log/play-log.controller.ts',
      controller: "@Controller('api/v1/screens')",
      method: "@Post(':id/play-log')",
    },
  },
  {
    name: 'game-state',
    template: '/api/v1/screens/ID/game-state',
    limit: GAME_STATE_MAX_BODY_BYTES,
    contentType: 'application/json',
    tooLargeCode: 'SCREEN_GAME_STATE_BODY_TOO_LARGE',
    body: jsonBody,
    parsedBodyType: 'object',
    pattern: GAME_STATE_ROUTE,
    source: {
      file: 'screens/screens.controller.ts',
      controller: "@Controller('api/v1/screens')",
      method: "@Post(':id/game-state')",
    },
  },
  {
    // No id in this path: the spellings of an id segment leave it as it is.
    name: 'register',
    template: '/api/v1/screens/register',
    limit: REGISTER_MAX_BODY_BYTES,
    contentType: 'application/json',
    tooLargeCode: 'SCREEN_REGISTER_BODY_TOO_LARGE',
    body: jsonBody,
    parsedBodyType: 'object',
    pattern: SCREEN_REGISTER_ROUTE,
    source: {
      file: 'screens/screens.controller.ts',
      controller: "@Controller('api/v1/screens')",
      method: "@Post('register')",
    },
  },
  {
    name: 'player-logs',
    template: '/api/v1/player-logs/ID',
    limit: PLAYER_LOGS_MAX_BODY_BYTES,
    contentType: 'text/plain; charset=utf-8',
    // No route code of its own: the parser's refusal gets the generic one.
    tooLargeCode: 'REQUEST_BODY_TOO_LARGE',
    body: (bytes) => 'x'.repeat(bytes),
    parsedBodyType: 'string',
    pattern: PLAYER_LOGS_ROUTE,
    source: {
      file: 'player-logs/player-logs.controller.ts',
      controller: "@Controller('api/v1/player-logs')",
      method: "@Post(':screenId')",
    },
  },
  ...['update-check', 'manager-update-check'].map((name) => ({
    name,
    template: `/api/v1/player/${name}`,
    limit: UPDATE_CHECK_MAX_BODY_BYTES,
    contentType: 'application/json',
    tooLargeCode: 'UPDATE_CHECK_BODY_TOO_LARGE',
    body: jsonBody,
    parsedBodyType: 'object',
    pattern: UPDATE_CHECK_ROUTE,
    source: {
      file: 'player-ota/player-ota.controller.ts',
      controller: "@Controller('api/v1/player')",
      method: `@Post('${name}')`,
    },
  })),
];

const ID = 'screen-0001';

/** Spellings the Express router dispatches to the handler. */
const ACCEPTED: { name: string; spell: (template: string) => string }[] = [
  { name: 'canonical', spell: (t) => t.replace('ID', ID) },
  { name: 'UPPER CASE', spell: (t) => t.toUpperCase().replace('ID', ID) },
  {
    name: 'mixed case',
    spell: (t) =>
      t
        .split('')
        .map((c, i) => (i % 2 ? c.toUpperCase() : c.toLowerCase()))
        .join('')
        .replace(/id/i, ID),
  },
  { name: 'one trailing slash', spell: (t) => `${t.replace('ID', ID)}/` },
  {
    name: 'UPPER CASE with a trailing slash',
    spell: (t) => `${t.toUpperCase().replace('ID', ID)}/`,
  },
  {
    name: 'a percent-encoded id segment',
    spell: (t) => t.replace('ID', 'screen%2F0001%20x'),
  },
  { name: 'a query string', spell: (t) => `${t.replace('ID', ID)}?a=1&b=2` },
  {
    name: 'UPPER CASE with a trailing slash and a query string',
    spell: (t) => `${t.toUpperCase().replace('ID', ID)}/?a=1`,
  },
];

/** Spellings the router does NOT dispatch (404), so no parser needs to cover them. */
const REFUSED: { name: string; spell: (template: string) => string }[] = [
  { name: 'two trailing slashes', spell: (t) => `${t.replace('ID', ID)}//` },
  {
    name: 'a percent-encoded letter in a fixed segment',
    spell: (t) => t.replace('/api/', '/%61pi/').replace('ID', ID),
  },
  {
    name: 'a doubled slash inside the path',
    spell: (t) => t.replace('/v1/', '/v1//').replace('ID', ID),
  },
  {
    name: 'a percent-encoded slash before the last segment',
    spell: (t) => {
      const p = t.replace('ID', ID);
      const i = p.lastIndexOf('/');
      return `${p.slice(0, i)}%2F${p.slice(i + 1)}`;
    },
  },
];

let app: INestApplication;
let server: Parameters<typeof request>[0];
let port: number;

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({
    controllers: [ScreensStandIn, PlayerLogsStandIn, PlayerStandIn],
  }).compile();
  // main.ts order: global filter, route-scoped parsers, the global parsers,
  // then the body-parser error handler.
  app = moduleRef.createNestApplication({ rawBody: true, logger: false });
  app.useGlobalFilters(new AllExceptionsFilter());
  mountTelemetryBodyParser(app);
  mountPlayLogBodyParser(app);
  mountGameStateBodyParser(app);
  mountUpdateCheckBodyParser(app);
  mountScreenRegisterBodyParser(app);
  mountPlayerLogsBodyParser(app);
  app.use(json({ limit: '5mb' }));
  app.use(urlencoded({ limit: '5mb', extended: true }));
  app.use(bodyParserErrorHandler);
  await app.listen(0, '127.0.0.1');
  server = app.getHttpServer() as Parameters<typeof request>[0];
  port = ((app.getHttpServer() as http.Server).address() as AddressInfo).port;
});

afterAll(async () => {
  await app?.close();
});

beforeEach(() => {
  reached.length = 0;
  sentry.withScope.mockClear();
});

function post(route: RouteCase, url: string, bytes: number) {
  const body = route.body(bytes);
  expect(Buffer.byteLength(body)).toBe(bytes);
  return request(server)
    .post(url)
    .set('Content-Type', route.contentType)
    .send(body);
}

function codeOf(res: request.Response): unknown {
  return (res.body as { code?: unknown }).code;
}

/** A chunked POST: no Content-Length, so only the parser can bound it. */
function postChunked(
  url: string,
  contentType: string,
  body: string,
): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        method: 'POST',
        path: url,
        headers: {
          'Content-Type': contentType,
          'Transfer-Encoding': 'chunked',
        },
      },
      (res) => {
        let text = '';
        res.setEncoding('utf8');
        res.on('data', (d: string) => (text += d));
        res.on('end', () =>
          resolve({ status: res.statusCode ?? 0, body: text }),
        );
      },
    );
    // The server may answer and close before the whole body is written.
    req.on('error', (e: NodeJS.ErrnoException) => {
      if (e.code !== 'EPIPE' && e.code !== 'ECONNRESET') reject(e);
    });
    for (let i = 0; i < body.length; i += 8192) {
      req.write(body.slice(i, i + 8192));
    }
    req.end();
  });
}

describe.each(ROUTES)('$name', (route) => {
  it('is declared where this spec says it is', () => {
    const src = fs.readFileSync(
      path.join(__dirname, '..', route.source.file),
      'utf8',
    );
    expect(src).toContain(route.source.controller);
    expect(src).toContain(route.source.method);
  });

  it('the limit is exact on the canonical path', async () => {
    const url = route.template.replace('ID', ID);
    const at = await post(route, url, route.limit);
    expect(at.status).toBe(201);
    expect(at.body).toEqual({
      reached: route.name,
      bodyType: route.parsedBodyType,
    });
    const over = await post(route, url, route.limit + 1);
    expect(over.status).toBe(413);
    expect(codeOf(over)).toBe(route.tooLargeCode);
    expect(reached).toHaveLength(1);
  });

  describe.each(ACCEPTED)('spelled with $name', (spelling) => {
    const url = spelling.spell(route.template);

    it('the router accepts it, and the route parser reads the body', async () => {
      const res = await post(route, url, 64);
      expect(res.status).toBe(201);
      // `bodyType` is what the ROUTE's parser produces: for player-logs a
      // string, which only its text parser yields.
      expect(res.body).toEqual({
        reached: route.name,
        bodyType: route.parsedBodyType,
      });
      expect(route.pattern.test(url.split('?')[0])).toBe(true);
    });

    it('a body one byte over the limit is refused 413 and the handler never runs', async () => {
      const res = await post(route, url, route.limit + 1);
      expect(res.status).toBe(413);
      expect(codeOf(res)).toBe(route.tooLargeCode);
      expect(reached).toHaveLength(0);
      // A refusal is the client's error: nothing is reported as a fault.
      expect(sentry.withScope).not.toHaveBeenCalled();
    });

    it('a chunked body over the limit, with no Content-Length, is refused 413 too', async () => {
      const res = await postChunked(
        url,
        route.contentType,
        route.body(route.limit + 1),
      );
      expect(res.status).toBe(413);
      expect((JSON.parse(res.body) as { code: string }).code).toBe(
        route.tooLargeCode,
      );
      expect(reached).toHaveLength(0);
    });
  });

  describe.each(REFUSED)('spelled with $name', (spelling) => {
    it('the router does not dispatch it, so there is nothing to bound', async () => {
      const res = await post(route, spelling.spell(route.template), 64);
      expect(res.status).toBe(404);
      expect(reached).toHaveLength(0);
    });
  });
});

/**
 * A request line in absolute form (`POST http://host/path HTTP/1.1`), which
 * Node accepts and the router matches by its path alone.
 */
function postAbsoluteForm(
  url: string,
  contentType: string,
  body: string,
): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        method: 'POST',
        path: `http://127.0.0.1:${port}${url}`,
        headers: {
          'Content-Type': contentType,
          'Content-Length': Buffer.byteLength(body),
        },
      },
      (res) => {
        let text = '';
        res.setEncoding('utf8');
        res.on('data', (d: string) => (text += d));
        res.on('end', () =>
          resolve({ status: res.statusCode ?? 0, body: text }),
        );
      },
    );
    req.on('error', (e: NodeJS.ErrnoException) => {
      if (e.code !== 'EPIPE' && e.code !== 'ECONNRESET') reject(e);
    });
    req.end(body);
  });
}

describe.each(ROUTES)(
  '$name, with an absolute-form request target',
  (route) => {
    const url = route.template.toUpperCase().replace('ID', ID);

    it('the router accepts it, and the route parser reads the body', async () => {
      const res = await postAbsoluteForm(
        url,
        route.contentType,
        route.body(64),
      );
      expect(res.status).toBe(201);
      expect(JSON.parse(res.body)).toEqual({
        reached: route.name,
        bodyType: route.parsedBodyType,
      });
    });

    it('a body one byte over the limit is refused 413 and the handler never runs', async () => {
      const res = await postAbsoluteForm(
        url,
        route.contentType,
        route.body(route.limit + 1),
      );
      expect(res.status).toBe(413);
      expect((JSON.parse(res.body) as { code: string }).code).toBe(
        route.tooLargeCode,
      );
      expect(reached).toHaveLength(0);
    });
  },
);

/**
 * A route-scoped parser refuses more than oversize bodies. Every OTHER
 * refusal must leave the route's parser as an error too: if the route's
 * wrapper swallowed it, the body would already be consumed, the global parser
 * would skip it, and the handler would run with no body at all.
 */
const MARKER = 'PRIVATE_MARKER_c41d';
const JUNK = Buffer.from(`${MARKER} is not a compressed stream, at all`);

const PARSER_REFUSALS: {
  name: string;
  status: number;
  code: string;
  message: string;
  /** Headers and body for `route`; `contentType` defaults to the route's own. */
  build: (route: RouteCase) => {
    contentType: string;
    encoding?: string;
    body: Buffer;
  };
}[] = [
  {
    name: 'a JSON body that is not valid JSON',
    status: 400,
    code: 'REQUEST_BODY_MALFORMED',
    message: 'Request body could not be parsed',
    build: () => ({
      contentType: 'application/json',
      body: Buffer.from(`${MARKER} is not json`),
    }),
  },
  {
    name: 'a Content-Encoding the server does not read',
    status: 415,
    code: 'REQUEST_BODY_ENCODING_UNSUPPORTED',
    message: 'Unsupported content encoding',
    build: (route) => ({
      contentType: route.contentType,
      encoding: 'compress',
      body: Buffer.from(route.body(64)),
    }),
  },
  {
    name: 'a gzip body that is not gzip',
    status: 400,
    code: 'REQUEST_BODY_ENCODING_INVALID',
    message: 'Request body could not be decompressed',
    build: (route) => ({
      contentType: route.contentType,
      encoding: 'gzip',
      body: JUNK,
    }),
  },
  {
    name: 'a gzip body cut short',
    status: 400,
    code: 'REQUEST_BODY_ENCODING_INVALID',
    message: 'Request body could not be decompressed',
    build: (route) => ({
      contentType: route.contentType,
      encoding: 'gzip',
      body: zlib.gzipSync(Buffer.from(route.body(4096))).subarray(0, 20),
    }),
  },
  {
    name: 'a deflate body that is not deflate',
    status: 400,
    code: 'REQUEST_BODY_ENCODING_INVALID',
    message: 'Request body could not be decompressed',
    build: (route) => ({
      contentType: route.contentType,
      encoding: 'deflate',
      body: JUNK,
    }),
  },
  {
    name: 'a zstd body that is not zstd',
    status: 400,
    code: 'REQUEST_BODY_ENCODING_INVALID',
    message: 'Request body could not be decompressed',
    build: (route) => ({
      contentType: route.contentType,
      encoding: 'zstd',
      body: JUNK,
    }),
  },
  {
    name: 'a form nested deeper than the parser allows',
    status: 400,
    code: 'REQUEST_BODY_TOO_DEEP',
    message: 'Request body is nested too deeply',
    build: () => ({
      contentType: 'application/x-www-form-urlencoded',
      body: Buffer.from(`a${'[b]'.repeat(40)}=${MARKER}`),
    }),
  },
];

describe.each(ROUTES)('$name, sent', (route) => {
  describe.each(PARSER_REFUSALS)('$name', (refusal) => {
    it.each([
      ['canonical', route.template.replace('ID', ID)],
      ['UPPER CASE', route.template.toUpperCase().replace('ID', ID)],
    ])(
      'on the %s path it is refused with its own 4xx, and the handler never runs',
      async (_spelling, url) => {
        const { contentType, encoding, body } = refusal.build(route);
        let req = request(server).post(url).set('Content-Type', contentType);
        if (encoding) req = req.set('Content-Encoding', encoding);
        // `serialize`: send these exact bytes (superagent would otherwise
        // JSON-encode a Buffer sent as application/json).
        const res = await req.serialize((b) => b as string).send(body);
        expect(res.status).toBe(refusal.status);
        expect(res.body).toEqual({
          error: true,
          code: refusal.code,
          message: refusal.message,
        });
        expect(res.text).not.toContain(MARKER);
        expect(reached).toHaveLength(0);
        expect(sentry.withScope).not.toHaveBeenCalled();
      },
    );
  });
});

/**
 * Content types a GLOBAL parser reads. A route's own parser claims one type;
 * a body of another type the global JSON or form parser reads must meet the
 * route's limit as well, or the type is a way round it.
 */
const OTHER_TYPES: {
  name: string;
  contentType: string;
  body: (bytes: number) => string;
}[] = [
  { name: 'a JSON body', contentType: 'application/json', body: jsonBody },
  {
    name: 'a form body',
    contentType: 'application/x-www-form-urlencoded',
    body: (bytes) => `pad=${'x'.repeat(bytes - 'pad='.length)}`,
  },
];

describe.each(ROUTES)('$name, sent as', (route) => {
  describe.each(OTHER_TYPES)('$name', (type) => {
    const url = route.template.replace('ID', ID).toUpperCase();

    it('a small one still reaches the handler, parsed', async () => {
      const res = await request(server)
        .post(url)
        .set('Content-Type', type.contentType)
        .send(type.body(64));
      expect(res.status).toBe(201);
      expect(res.body).toEqual({ reached: route.name, bodyType: 'object' });
    });

    it('one byte over the route limit is refused 413 and the handler never runs', async () => {
      const body = type.body(route.limit + 1);
      expect(Buffer.byteLength(body)).toBe(route.limit + 1);
      const res = await request(server)
        .post(url)
        .set('Content-Type', type.contentType)
        .send(body);
      expect(res.status).toBe(413);
      expect(codeOf(res)).toBe(route.tooLargeCode);
      expect(reached).toHaveLength(0);
      expect(sentry.withScope).not.toHaveBeenCalled();
    });

    it('chunked, with no Content-Length, it is refused 413 too', async () => {
      const res = await postChunked(
        url,
        type.contentType,
        type.body(route.limit + 1),
      );
      expect(res.status).toBe(413);
      expect((JSON.parse(res.body) as { code: string }).code).toBe(
        route.tooLargeCode,
      );
      expect(reached).toHaveLength(0);
    });
  });
});

/**
 * main.ts really makes the calls this spec mounts, in this order. Read from
 * the syntax tree (test/main-bootstrap.ts), not the text: a commented-out
 * call, or one inside a branch, is not a direct statement of bootstrap().
 */
describe('main.ts', () => {
  const main = readMainBootstrap();
  const GLOBAL_JSON = "app.use(expressBody.json({ limit: '5mb' }))";
  const GLOBAL_FORM =
    "app.use(expressBody.urlencoded({ limit: '5mb', extended: true }))";
  const ERROR_HANDLER = 'app.use(bodyParserErrorHandler)';
  const MOUNTS = [
    'mountTelemetryBodyParser',
    'mountPlayLogBodyParser',
    'mountGameStateBodyParser',
    'mountUpdateCheckBodyParser',
    'mountScreenRegisterBodyParser',
    'mountPlayerLogsBodyParser',
  ];
  /** A call that puts a body parser on the app. */
  const isParserCall = (callee: string) =>
    /^expressBody\.(json|urlencoded|raw|text)$/.test(callee) ||
    /(^|\.)useBodyParser$/.test(callee) ||
    /^mount\w*BodyParser$/.test(callee);

  it.each(MOUNTS)(
    'calls %s(app) once, as a statement of bootstrap(), BEFORE the global JSON parser',
    (mount) => {
      expect(main.indexOfCall(`${mount}(app)`)).toBeLessThan(
        main.indexOfCall(GLOBAL_JSON),
      );
      // …and nowhere else (not a second time inside a branch or a callback).
      expect(main.calls.filter((c) => c.callee === mount)).toHaveLength(1);
    },
  );

  it('mounts the body-parser error handler once, as a statement of bootstrap(), AFTER the last parser', () => {
    const handler = main.indexOfCall(ERROR_HANDLER);
    expect(main.indexOfCall(GLOBAL_FORM)).toBeGreaterThan(
      main.indexOfCall(GLOBAL_JSON),
    );
    expect(handler).toBeGreaterThan(main.indexOfCall(GLOBAL_FORM));
    expect(
      main.calls.filter((c) => c.args.includes('bodyParserErrorHandler')),
    ).toHaveLength(1);
    // No parser anywhere in the file is mounted after it (or outside
    // bootstrap()): its refusals would never reach the handler.
    const parsers = main.calls.filter((c) => isParserCall(c.callee));
    expect(parsers.length).toBeGreaterThanOrEqual(MOUNTS.length + 2);
    for (const parser of parsers) {
      expect({
        callee: parser.callee,
        beforeHandler:
          parser.statementIndex >= 0 && parser.statementIndex < handler,
      }).toEqual({ callee: parser.callee, beforeHandler: true });
    }
  });

  it('nothing ends bootstrap() before the error handler is mounted', () => {
    // A `return` or `throw` placed above the mounts would leave them dead.
    const handler = main.indexOfCall(ERROR_HANDLER);
    const exits = main.statements
      .slice(0, handler)
      .filter((s) => /^(return|throw)\b/.test(s.text));
    expect(exits).toEqual([]);
  });

  it('has no inline route-scoped parser left with a hand-written pattern', () => {
    // Every route-scoped JSON/text parser goes through a mount function whose
    // pattern this spec exercises; a RegExp (a literal or `new RegExp`) handed
    // to app.use() here would be one it does not.
    const uses = main.calls.filter((c) => c.callee === 'app.use');
    expect(uses.length).toBeGreaterThan(0);
    expect(
      uses.filter((c) => isPatternArgument(c.firstArgKind)).map((c) => c.args),
    ).toEqual([]);
  });
});

/**
 * The reader itself: it must not count what is not a statement. Each case is
 * main.ts with one edit that the old text search could not see.
 */
describe('reading main.ts from its syntax tree', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'main.ts'), 'utf8');
  const edit = (from: string, to: string) => {
    expect(source.split(from)).toHaveLength(2);
    return readMainBootstrap(source.replace(from, to));
  };

  it.each([
    'mountTelemetryBodyParser(app);',
    'mountPlayLogBodyParser(app);',
    'mountGameStateBodyParser(app);',
    'mountUpdateCheckBodyParser(app);',
    'mountScreenRegisterBodyParser(app);',
    'mountPlayerLogsBodyParser(app);',
    'app.use(bodyParserErrorHandler);',
  ])('does not find `%s` once it is commented out', (call) => {
    const edited = edit(call, `// ${call}`);
    expect(() => edited.indexOfCall(call.replace(/;$/, ''))).toThrow(/found 0/);
  });

  it.each([
    'mountTelemetryBodyParser(app);',
    'app.use(bodyParserErrorHandler);',
  ])('does not find `%s` inside a block comment either', (call) => {
    const edited = edit(call, `/* ${call} */`);
    expect(() => edited.indexOfCall(call.replace(/;$/, ''))).toThrow(/found 0/);
  });

  it.each([
    'mountTelemetryBodyParser(app);',
    'app.use(bodyParserErrorHandler);',
  ])('does not count `%s` inside a branch as a statement', (call) => {
    const edited = edit(call, `if (process.env.NEVER_SET) ${call}`);
    expect(() => edited.indexOfCall(call.replace(/;$/, ''))).toThrow(/found 0/);
  });

  it('refuses a call that appears twice', () => {
    const call = 'mountTelemetryBodyParser(app);';
    const edited = edit(call, `${call}\n  ${call}`);
    expect(() => edited.indexOfCall(call.replace(/;$/, ''))).toThrow(/found 2/);
  });

  it("is not confused by the `'*/*'` in main.ts's raw parsers", () => {
    expect(source).toContain("type: '*/*'");
    expect(readMainBootstrap(source).statements.length).toBeGreaterThan(20);
  });

  it('sees a RegExp handed to app.use(), literal or constructed', () => {
    const call = 'mountTelemetryBodyParser(app);';
    for (const first of ['/\\/api\\/x/i', "new RegExp('/api/x')"]) {
      const edited = edit(call, `app.use(${first}, expressBody.json());`);
      expect(
        edited.calls.filter(
          (c) => c.callee === 'app.use' && isPatternArgument(c.firstArgKind),
        ),
      ).toHaveLength(1);
    }
  });
});

describe('every route pattern', () => {
  it.each([
    ['telemetry', TELEMETRY_ROUTE],
    ['play-log', PLAY_LOG_ROUTE],
    ['game-state', GAME_STATE_ROUTE],
    ['update-check', UPDATE_CHECK_ROUTE],
    ['register', SCREEN_REGISTER_ROUTE],
    ['player-logs', PLAYER_LOGS_ROUTE],
  ])('%s ignores case, as the router does', (_name, pattern) => {
    expect(pattern.flags).toContain('i');
  });
});
