/**
 * WHAT REGISTRATION TAKES, OVER REAL HTTP (2026-12-25, registration-limits.ts).
 *
 * One rule stands over every limit here: a real screen is never refused and
 * never loses its pairing. So the largest registration a player really sends is
 * proved to go through untouched (new, waiting to be paired, and paired) next
 * to the proof that each limit holds.
 *
 * The real ScreensController behind main.ts's parsers. Only the database is a
 * double: a few rows in memory.
 */
import 'reflect-metadata';
import request from 'supertest';
import { json, urlencoded } from 'express';
import * as jwt from 'jsonwebtoken';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';

jest.mock('../security/required-secret', () => ({
  requireSecret: (_name: string, opts?: { devFallback?: string }) =>
    opts?.devFallback ?? 'test_secret_32_chars_padded_here_ok',
}));

import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RbacGuard } from '../auth/rbac.guard';
import { StripeService } from '../billing/stripe.service';
import { AllExceptionsFilter } from '../common/all-exceptions.filter';
import { LicenseService } from '../license/license.service';
import { MenuService } from '../pos/menu.service';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../realtime/redis.service';
import { WebsocketSignerService } from '../security/websocket-signer.service';
import {
  FINGERPRINT_MAX_LENGTH,
  REGISTER_MAX_BODY_BYTES,
  REPEATED_DOWNGRADE_WINDOW_MS,
  mountScreenRegisterBodyParser,
} from './registration-limits';
import { ScreensController, _registerFpCooldown } from './screens.controller';

const SECRET = 'dev_only_device_jwt_secret_CHANGE_ME';
const UUID = 'f81d4fae-7dec-11d0-a765-00a0c91e6bf6';
/** The longest fingerprint a player makes for itself (a browser's). */
const FINGERPRINT = `device-${UUID}`;
/** An Android WebView, 188 characters with our own suffix. */
const USER_AGENT =
  'Mozilla/5.0 (Linux; Android 11; rk356x_box Build/RQ2A.210505.003; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/83.0.4103.120 Safari/537.36 EduCmsPlayer/1.1.12 (Android 11)';

/** Every field the player page sends (`registerDeviceCredential` and
 *  `getDeviceInfo` in apps/web/src/app/player/page.tsx), each at its longest. */
const playerBody = {
  deviceFingerprint: FINGERPRINT,
  deviceTimeZone: 'America/Argentina/Buenos_Aires',
  resolution: '2160×3840',
  resolutionSource: 'device',
  osInfo: 'Android',
  browserInfo: 'Chrome zh-Hans-CN',
  userAgent: USER_AGENT,
  chromiumVersion: 83,
  capabilities: Object.fromEntries(
    [
      'modernChromium',
      'containerQueries',
      'backdropFilter',
      'hasSelector',
      'oklchColors',
      'colorMix',
      'subgrid',
      'codecH264',
      'codecH265',
      'codecVp9',
      'codecAv1',
      'imageWebp',
      'imageAvif',
    ].map((name) => [name, false]),
  ),
};

type Row = Record<string, any>;
let rows: Row[];
let audit: Row[];
let commitFails: boolean;
/** Never used twice: the controller remembers a screen from test to test. */
let ids = 0;
let app: INestApplication;
let server: Parameters<typeof request>[0];

const find = (where: Row) =>
  rows.find((r) => Object.entries(where).every(([k, v]) => r[k] === v));
function write(row: Row, data: Row) {
  for (const [k, v] of Object.entries(data)) {
    row[k] = v?.increment ? row[k] + v.increment : v;
  }
  return { ...row };
}
const client: Row = {
  screen: {
    findUnique: ({ where }: Row) => {
      const row = find(where);
      return Promise.resolve(row ? { ...row } : null);
    },
    create: ({ data }: Row) => {
      const row = {
        id: `screen-${ids++}`,
        tenantId: null,
        credentialEpoch: 0,
        ...data,
      };
      rows.push(row);
      return Promise.resolve({ ...row });
    },
    update: ({ where, data }: Row) =>
      Promise.resolve(write(find(where) as Row, data)),
    updateMany: ({ where, data }: Row) => {
      const row = find(where);
      if (row) write(row, data);
      return Promise.resolve({ count: row ? 1 : 0 });
    },
  },
  auditLog: {
    create: ({ data }: Row) => {
      audit.push({ action: data.action, ...JSON.parse(data.details) });
      return Promise.resolve({});
    },
  },
  screenEvent: { create: () => Promise.resolve({}) },
  $queryRaw: (_sql: unknown, id: string) => Promise.resolve([{ id }]),
  $transaction: async (work: (tx: Row) => Promise<unknown>) => {
    const written = audit.length;
    const result = await work(client);
    if (commitFails) {
      audit.length = written;
      throw new Error('could not commit');
    }
    return result;
  },
};

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({
    controllers: [ScreensController],
    providers: [
      { provide: PrismaService, useValue: { client } },
      { provide: RedisService, useValue: { publish: () => undefined } },
      { provide: WebsocketSignerService, useValue: {} },
      { provide: LicenseService, useValue: {} },
      { provide: StripeService, useValue: {} },
      { provide: MenuService, useValue: {} },
    ],
  })
    // The session guards on the controller's OTHER routes; this one has none.
    .overrideGuard(JwtAuthGuard)
    .useValue({ canActivate: () => false })
    .overrideGuard(RbacGuard)
    .useValue({ canActivate: () => false })
    .compile();
  app = moduleRef.createNestApplication({ rawBody: true, logger: false });
  app.useGlobalFilters(new AllExceptionsFilter());
  mountScreenRegisterBodyParser(app);
  app.use(json({ limit: '5mb' }));
  app.use(urlencoded({ limit: '5mb', extended: true }));
  await app.listen(0, '127.0.0.1');
  server = app.getHttpServer() as Parameters<typeof request>[0];
});
afterAll(() => app.close());

let now: number;
beforeEach(() => {
  rows = [];
  audit = [];
  commitFails = false;
  _registerFpCooldown.clear();
  now = new Date().getTime();
  jest.spyOn(Date, 'now').mockImplementation(() => now);
});
afterEach(() => {
  jest.restoreAllMocks();
});

const register = (body: unknown) =>
  request(server)
    .post('/api/v1/screens/register')
    .send(body as object);
/** The same registration again, once the few seconds between two are over. */
const again = (body: unknown) => {
  now += 6_000;
  return register(body);
};

function paired(over: Row = {}): Row {
  const row = {
    id: `screen-${ids++}`,
    name: 'Lobby',
    deviceFingerprint: FINGERPRINT,
    pairingCode: null,
    tenantId: 'tenant-1',
    status: 'ONLINE',
    credentialEpoch: 4,
    credentialEpochRotatedAt: null,
    authState: 'PROVEN',
    ...over,
  };
  rows.push(row);
  return row;
}
const holds = (row: Row, claims: Row = {}) =>
  jwt.sign(
    {
      sub: row.id,
      deviceId: row.id,
      kind: 'device',
      ep: row.credentialEpoch,
      tenantId: row.tenantId,
      ...claims,
    },
    SECRET,
    { expiresIn: '180d' },
  );
const days = (token: string) => {
  const { iat, exp } = jwt.decode(token) as { iat: number; exp: number };
  return (exp - iat) / 86_400;
};

describe('a real player', () => {
  it('registers, is given its code, and everything it said is stored as it said it', async () => {
    const res = await register(playerBody);
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ paired: false, screenId: rows[0].id });
    expect(res.body.pairingCode).toBe(rows[0].pairingCode);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      deviceFingerprint: playerBody.deviceFingerprint,
      resolution: playerBody.resolution,
      osInfo: playerBody.osInfo,
      browserInfo: playerBody.browserInfo,
      userAgent: playerBody.userAgent,
      deviceTimeZone: playerBody.deviceTimeZone,
    });

    // …and waiting to be paired it keeps that code.
    const waiting = await again({
      ...playerBody,
      priorDeviceToken: res.body.deviceToken,
    });
    expect(waiting.status).toBe(201);
    expect(waiting.body.pairingCode).toBe(res.body.pairingCode);
    expect(rows).toHaveLength(1);
  });

  it('keeps its pairing and renews its credential', async () => {
    const row = paired();
    const res = await register({
      ...playerBody,
      priorDeviceToken: holds(row),
      restoreCodeShownAck: 1766650000000,
    });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ paired: true, screenId: row.id });
    expect(days(res.body.deviceToken)).toBe(180);
    expect(row).toMatchObject({
      tenantId: 'tenant-1',
      userAgent: USER_AGENT,
      resolution: playerBody.resolution,
    });
  });

  it.each([
    ['an Android player', 'android-0123456789abcdef'],
    ['the second side of one', 'android-0123456789abcdef::face1'],
    ['an early browser player', 'device-1745170000000-k3x9q2ab'],
    ['one with a name typed by hand', 'Front Office TV #2 (north wall)'],
    ['the longest that is given a row', 'x'.repeat(FINGERPRINT_MAX_LENGTH)],
  ])('%s is registered under its own name', async (_who, deviceFingerprint) => {
    const res = await register({ deviceFingerprint });
    expect(res.status).toBe(201);
    expect(rows).toEqual([expect.objectContaining({ deviceFingerprint })]);
  });

  it('is found by a name longer than the limit when it already has a row', async () => {
    const long = 'x'.repeat(FINGERPRINT_MAX_LENGTH + 1);
    const row = paired({ deviceFingerprint: long });
    const res = await register({
      deviceFingerprint: long,
      priorDeviceToken: holds(row),
    });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ paired: true, screenId: row.id });

    row.tenantId = null;
    const waiting = await register({ deviceFingerprint: long });
    expect(waiting.status).toBe(201);
    expect(waiting.body).toMatchObject({ paired: false, screenId: row.id });
  });
});

describe('text longer than the limit', () => {
  const long = {
    resolution: 'r'.repeat(5_000),
    osInfo: 'o'.repeat(5_000),
    browserInfo: 'b'.repeat(5_000),
    userAgent: 'u'.repeat(5_000),
  };
  const cut = {
    resolution: 'r'.repeat(128),
    osInfo: 'o'.repeat(128),
    browserInfo: 'b'.repeat(128),
    userAgent: 'u'.repeat(512),
  };

  it('is stored cut for a new screen, a waiting one and a paired one, and none is refused', async () => {
    const fresh = await register({ deviceFingerprint: FINGERPRINT, ...long });
    expect(fresh.status).toBe(201);
    expect(rows[0]).toMatchObject(cut);

    Object.assign(rows[0], { resolution: null, osInfo: null, userAgent: null });
    const waiting = await again({ deviceFingerprint: FINGERPRINT, ...long });
    expect(waiting.status).toBe(201);
    expect(rows[0]).toMatchObject(cut);

    const row = paired({ deviceFingerprint: 'android-1' });
    const res = await register({ deviceFingerprint: 'android-1', ...long });
    expect(res.status).toBe(201);
    expect(res.body.paired).toBe(true);
    expect(row).toMatchObject({ ...cut, tenantId: 'tenant-1' });
  });

  it('is never cut through a character', async () => {
    const userAgent = `${'u'.repeat(511)}😀 and more`;
    const res = await register({ deviceFingerprint: FINGERPRINT, userAgent });
    expect(res.status).toBe(201);
    expect(rows[0].userAgent).toBe('u'.repeat(511));
  });

  it('a value that is not text counts as not sent', async () => {
    const row = paired({ userAgent: 'known', osInfo: 'Android' });
    const res = await register({
      deviceFingerprint: FINGERPRINT,
      userAgent: { a: 1 },
      osInfo: ['x'],
      browserInfo: 7,
      resolution: true,
    });
    expect(res.status).toBe(201);
    expect(row).toMatchObject({ userAgent: 'known', osInfo: 'Android' });
    expect(row.browserInfo ?? null).toBeNull();
    expect(row.resolution ?? null).toBeNull();
  });
});

describe('what is not taken', () => {
  it('a new row under a name longer than the limit: 400, in words', async () => {
    const res = await register({
      deviceFingerprint: 'x'.repeat(FINGERPRINT_MAX_LENGTH + 1),
    });
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({
      code: 'SCREEN_FINGERPRINT_TOO_LONG',
      message: 'Device fingerprint is longer than 128 characters',
    });
    expect(rows).toHaveLength(0);
  });

  it.each([[{ a: 1 }], [['x']], [42], [true]])(
    'a fingerprint that is not text (%j): 400',
    async (deviceFingerprint) => {
      const res = await register({ deviceFingerprint });
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('SCREEN_FINGERPRINT_REQUIRED');
      expect(rows).toHaveLength(0);
    },
  );

  it('a body over 64 KB: 413 and no row', async () => {
    const res = await register({
      ...playerBody,
      userAgent: 'u'.repeat(REGISTER_MAX_BODY_BYTES),
    });
    expect(res.status).toBe(413);
    expect(res.body.code).toBe('SCREEN_REGISTER_BODY_TOO_LARGE');
    expect(rows).toHaveLength(0);
  });
});

describe('the audit row of a screen that cannot prove itself', () => {
  const unproven = { deviceFingerprint: FINGERPRINT };

  it('is written once per ten minutes for the same claim, and then says how many came between', async () => {
    const row = paired();
    for (let i = 0; i < 5; i++) {
      const res = await register(unproven);
      // The row is what is bounded, never the screen: it is answered each time.
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({
        paired: true,
        screenId: row.id,
        requiresRePair: true,
      });
      now += 60_000;
    }
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      action: 'SCREEN_TOKEN_DOWNGRADED',
      priorTokenStatus: 'absent',
    });
    expect(audit[0]).not.toHaveProperty('repeatsNotRecorded');

    now += REPEATED_DOWNGRADE_WINDOW_MS;
    await register(unproven);
    await register(unproven);
    expect(audit).toHaveLength(2);
    expect(audit[1]).toEqual({ ...audit[0], repeatsNotRecorded: 4 });
  });

  it('another claim, another screen or another address is a row of its own', async () => {
    const row = paired();
    paired({ deviceFingerprint: 'android-2' });
    const older = holds(row, { ep: 1 });
    for (let i = 0; i < 2; i++) {
      await register(unproven);
      await register({ ...unproven, priorDeviceToken: older });
      await register({ deviceFingerprint: 'android-2' });
    }
    expect(audit.map((a) => a.priorTokenStatus)).toEqual([
      'absent',
      'stale',
      'absent',
    ]);
  });

  it('a renewal is always written, and so is the first downgrade after it', async () => {
    const row = paired();
    await register(unproven);
    // Proven twice in a minute: the second one keeps the credential's number,
    // so the downgrade after it repeats an earlier row to the letter.
    for (let i = 0; i < 2; i++) {
      now += 1_000;
      await register({ ...unproven, priorDeviceToken: holds(row) });
      await register(unproven);
      await register(unproven);
    }
    expect(audit.map((a) => a.action)).toEqual([
      'SCREEN_TOKEN_DOWNGRADED',
      'SCREEN_TOKEN_RENEWED',
      'SCREEN_TOKEN_DOWNGRADED',
      'SCREEN_TOKEN_RENEWED',
      'SCREEN_TOKEN_DOWNGRADED',
    ]);
    expect(audit.map((a) => a.credentialEpoch)).toEqual([4, 5, 5, 5, 5]);
  });

  it('a row that was not committed is written by the next one', async () => {
    paired();
    commitFails = true;
    expect((await register(unproven)).status).toBe(500);
    expect(audit).toHaveLength(0);
    commitFails = false;
    expect((await register(unproven)).status).toBe(201);
    expect(audit).toHaveLength(1);
  });
});
