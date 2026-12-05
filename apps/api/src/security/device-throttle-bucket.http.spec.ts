/**
 * THE PER-DEVICE THROTTLE BUCKET, OVER REAL HTTP (2026-11-27).
 *
 * On the routes in `DEVICE_THROTTLE_ROUTES` the limiter counts per screen
 * instead of per client address (`device-throttle-key.ts`). The limiter runs
 * before a route's own device auth, and it reads only the token: signature,
 * `kind`, subject. So every validly signed token naming one screen used to
 * count in ONE bucket, whatever the route would then decide about it.
 *
 * Three kinds of token name a screen without being the credential that screen
 * is using right now, and every route here refuses or restricts them:
 *   - a bootstrap credential (`unproven`), issued for a paired screen from its
 *     device fingerprint alone;
 *   - a credential from an earlier credential epoch (superseded or revoked);
 *   - a credential issued while the screen had no tenant.
 * Sharing a bucket meant requests made with any of them counted against the
 * screen's own polls: the revision poll and the manifest poll, which are the
 * polling backstop for an alert.
 *
 * What this file proves, through the real `ClientIpThrottlerGuard` and the real
 * @nestjs/throttler, on handlers named exactly as the listed routes are:
 *   1. requests made with one of those three do not count against the
 *      screen's current credential;
 *   2. each of them is still bounded, at the same ceiling, in its own bucket;
 *   3. the screen's own credential keeps one bucket across client addresses,
 *      and its ceiling is unchanged.
 */
import 'reflect-metadata';
import request from 'supertest';
import * as jwt from 'jsonwebtoken';
import { Test } from '@nestjs/testing';
import {
  Controller,
  Get,
  Param,
  Post,
  type INestApplication,
} from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Throttle, ThrottlerModule } from '@nestjs/throttler';

jest.mock('./required-secret', () => ({
  requireSecret: (_name: string, opts?: { devFallback?: string }) =>
    opts?.devFallback ?? 'test_secret_32_chars_padded_here_ok',
}));

import { ClientIpThrottlerGuard } from './client-ip-throttler.guard';
import {
  DEVICE_ROUTE_LIMIT,
  DEVICE_THROTTLE_ROUTES,
  __resetDeviceThrottleMemo,
} from './device-throttle-key';
import { DEVICE_TOKEN_AUD_BOOTSTRAP } from '../screens/device-auth';

const DEVICE_JWT_SECRET = 'dev_only_device_jwt_secret_CHANGE_ME';
const SCREEN = 'screen-bucket-001';
const TENANT = 'tenant-bucket';
/** The screen's live credential epoch in these cases. */
const LIVE_EPOCH = 3;

/**
 * Named as the real controller and handlers are, because the limiter keys on
 * `Class#handler`. The handlers answer 200 to everything: the limiter runs
 * before a handler, so what a handler would decide cannot change the count.
 */
@Controller('api/v1/screens')
class ScreensController {
  @Get(':id/emergency-rev')
  getEmergencyRev(@Param('id') id: string) {
    return { id };
  }

  @Get(':id/manifest')
  getManifest(@Param('id') id: string) {
    return { id };
  }
}

/** The route's own ceiling in `gpio.controller.ts`; lower than the device ceiling. */
const GPIO_EVENT_LIMIT = 30;

/**
 * The hardware-button route (a wired panic button reports here). Its own
 * ceiling is the lowest of the listed device routes, so its bucket is the
 * cheapest one to spend.
 */
@Controller('api/v1/screens')
class GpioController {
  @Post(':id/gpio-event')
  @Throttle({ default: { limit: GPIO_EVENT_LIMIT, ttl: 60_000 } })
  gpioEvent(@Param('id') id: string) {
    return { id };
  }
}

/** The credential the paired screen is using now. */
const current = () =>
  jwt.sign(
    {
      sub: SCREEN,
      deviceId: SCREEN,
      kind: 'device',
      ep: LIVE_EPOCH,
      tenantId: TENANT,
    },
    DEVICE_JWT_SECRET,
    { expiresIn: '180d' },
  );
/** What `POST /screens/register {deviceFingerprint}` issues for a paired screen. */
const bootstrap = () =>
  jwt.sign(
    {
      sub: SCREEN,
      deviceId: SCREEN,
      kind: 'device',
      ep: LIVE_EPOCH,
      unproven: true,
      aud: DEVICE_TOKEN_AUD_BOOTSTRAP,
    },
    DEVICE_JWT_SECRET,
    { expiresIn: '1h' },
  );
/** A credential from an earlier epoch: superseded by a rotation, or revoked. */
const superseded = () =>
  jwt.sign(
    {
      sub: SCREEN,
      deviceId: SCREEN,
      kind: 'device',
      ep: LIVE_EPOCH - 2,
      tenantId: TENANT,
    },
    DEVICE_JWT_SECRET,
    { expiresIn: '180d' },
  );
/** Issued while the screen had no tenant (the pairing splash). */
const tenantless = () =>
  jwt.sign(
    { sub: SCREEN, deviceId: SCREEN, kind: 'device', ep: LIVE_EPOCH },
    DEVICE_JWT_SECRET,
    {
      expiresIn: '15m',
    },
  );

let app: INestApplication;
let http: Parameters<typeof request>[0];

beforeEach(async () => {
  __resetDeviceThrottleMemo();
  const moduleRef = await Test.createTestingModule({
    // In-memory storage, same limits as app.module.ts.
    imports: [
      ThrottlerModule.forRoot({ throttlers: [{ ttl: 60_000, limit: 600 }] }),
    ],
    controllers: [ScreensController, GpioController],
    providers: [{ provide: APP_GUARD, useClass: ClientIpThrottlerGuard }],
  }).compile();
  app = moduleRef.createNestApplication({ logger: false });
  await app.listen(0, '127.0.0.1');
  http = app.getHttpServer() as Parameters<typeof request>[0];
});

afterEach(async () => {
  await app.close();
});

type Route = 'emergency-rev' | 'manifest';

async function poll(
  token: string,
  route: Route,
  address: string,
): Promise<number> {
  const res = await request(http)
    .get(`/api/v1/screens/${SCREEN}/${route}`)
    .set('Authorization', `Bearer ${token}`)
    .set('X-Forwarded-For', address);
  return res.status;
}

/** `count` requests, a few at a time; returns how many of each status came back. */
async function burst(
  token: string,
  route: Route,
  address: string,
  count: number,
) {
  const tally: Record<number, number> = {};
  for (let sent = 0; sent < count; sent += 25) {
    const batch = Math.min(25, count - sent);
    const statuses = await Promise.all(
      Array.from({ length: batch }, () => poll(token, route, address)),
    );
    for (const s of statuses) tally[s] = (tally[s] ?? 0) + 1;
  }
  return tally;
}

async function buttonEvent(token: string, address: string): Promise<number> {
  const res = await request(http)
    .post(`/api/v1/screens/${SCREEN}/gpio-event`)
    .set('Authorization', `Bearer ${token}`)
    .set('X-Forwarded-For', address)
    .send({});
  return res.status;
}

async function buttonBurst(token: string, address: string, count: number) {
  const tally: Record<number, number> = {};
  for (let sent = 0; sent < count; sent += 1) {
    const s = await buttonEvent(token, address);
    tally[s] = (tally[s] ?? 0) + 1;
  }
  return tally;
}

const ELSEWHERE = '198.51.100.7';
const THE_VENUE = '203.0.113.20';

it('the stand-in handlers are listed device routes', () => {
  expect(DEVICE_THROTTLE_ROUTES).toContain('ScreensController#getEmergencyRev');
  expect(DEVICE_THROTTLE_ROUTES).toContain('ScreensController#getManifest');
  expect(DEVICE_THROTTLE_ROUTES).toContain('GpioController#gpioEvent');
});

describe.each([
  ['a bootstrap credential issued from the fingerprint', bootstrap],
  ['a credential from an earlier credential epoch', superseded],
  ['a credential issued while the screen had no tenant', tenantless],
] as const)('%s', (_name, other) => {
  it.each(['emergency-rev', 'manifest'] as const)(
    "does not count against the screen's own %s poll",
    async (route) => {
      // Spend that credential's whole ceiling, from another address.
      const spent = await burst(other(), route, ELSEWHERE, DEVICE_ROUTE_LIMIT);
      expect(spent).toEqual({ 200: DEVICE_ROUTE_LIMIT });

      // The screen, at the venue, with the credential it is using now.
      expect(await poll(current(), route, THE_VENUE)).toBe(200);
    },
  );

  it("does not count against the screen's own hardware-button event", async () => {
    // The route's own ceiling (30 a minute) is the whole bucket here.
    const spent = await buttonBurst(other(), ELSEWHERE, GPIO_EVENT_LIMIT);
    expect(spent).toEqual({ 201: GPIO_EVENT_LIMIT });

    expect(await buttonEvent(current(), THE_VENUE)).toBe(201);
  });

  it("is itself still bounded at the hardware-button route's own ceiling", async () => {
    const tally = await buttonBurst(other(), ELSEWHERE, GPIO_EVENT_LIMIT + 5);
    expect(tally).toEqual({ 201: GPIO_EVENT_LIMIT, 429: 5 });
  });

  it('is itself still bounded at the per-device ceiling', async () => {
    const tally = await burst(
      other(),
      'emergency-rev',
      ELSEWHERE,
      DEVICE_ROUTE_LIMIT + 20,
    );
    expect(tally).toEqual({ 200: DEVICE_ROUTE_LIMIT, 429: 20 });
  });
});

describe("the screen's own credential", () => {
  it('keeps the same ceiling', async () => {
    const tally = await burst(
      current(),
      'emergency-rev',
      THE_VENUE,
      DEVICE_ROUTE_LIMIT + 20,
    );
    expect(tally).toEqual({ 200: DEVICE_ROUTE_LIMIT, 429: 20 });
  });

  it('is one bucket whatever address the request comes from', async () => {
    const half = DEVICE_ROUTE_LIMIT / 2;
    expect(await burst(current(), 'emergency-rev', THE_VENUE, half)).toEqual({
      200: half,
    });
    expect(await burst(current(), 'emergency-rev', ELSEWHERE, half)).toEqual({
      200: half,
    });
    expect(await poll(current(), 'emergency-rev', THE_VENUE)).toBe(429);
    expect(await poll(current(), 'emergency-rev', ELSEWHERE)).toBe(429);
  });

  it("keeps the hardware-button route's own ceiling", async () => {
    const tally = await buttonBurst(current(), THE_VENUE, GPIO_EVENT_LIMIT + 5);
    expect(tally).toEqual({ 201: GPIO_EVENT_LIMIT, 429: 5 });
  });

  it('is counted per route, as before', async () => {
    await burst(current(), 'emergency-rev', THE_VENUE, DEVICE_ROUTE_LIMIT);
    expect(await poll(current(), 'emergency-rev', THE_VENUE)).toBe(429);
    expect(await poll(current(), 'manifest', THE_VENUE)).toBe(200);
  });

  it('two tokens of the same class and epoch share one bucket', async () => {
    // A renewal inside the rotation window mints a new token on the same
    // epoch; it must not be a way to a second bucket.
    const first = current();
    const second = jwt.sign(
      {
        sub: SCREEN,
        deviceId: SCREEN,
        kind: 'device',
        ep: LIVE_EPOCH,
        tenantId: TENANT,
        n: 2,
      },
      DEVICE_JWT_SECRET,
      { expiresIn: '180d' },
    );
    expect(second).not.toBe(first);
    await burst(first, 'emergency-rev', THE_VENUE, DEVICE_ROUTE_LIMIT);
    expect(await poll(second, 'emergency-rev', THE_VENUE)).toBe(429);
  });
});
