/**
 * An open push connection does not outlive the credential that opened it
 * (2026-12-02).
 *
 *   • The WebSocket sweep re-runs the full admission on a token that has
 *     EXPIRED. Expiry alone still keeps the socket; a stale epoch, a tenant
 *     change or a refused class behind an expired token now closes it.
 *   • The event-stream sweep gives the same two answers the socket sweep
 *     gives for the live row: a tenant change closes the stream, a group move
 *     is followed.
 *   • A stream opened with a device token is judged by the epoch that token
 *     carries, not the live epoch at the moment it was admitted.
 *
 * The signed fan-out and its gate are not touched by any of this; these are
 * admission and re-admission only.
 */

import * as jwt from 'jsonwebtoken';
import { WebSocket } from 'ws';

import { RealtimeGateway } from './realtime.gateway';
import { SseController } from './sse.controller';
import { SseService } from './sse.service';
import { CREDENTIAL_EPOCH_GRACE_MS, invalidateDeviceCredentialCache } from '../screens/device-auth';

const DEVICE_JWT_SECRET = 'lifetime_spec_device_jwt_secret_0123456789ab';
const SCREEN = 'screen-lifetime-1';
const TENANT = 'tenant-lifetime';

const prevJwtSecret = process.env.DEVICE_JWT_SECRET;
const prevDeviceSecret = process.env.DEVICE_SECRET_KEY;
beforeAll(() => {
  process.env.DEVICE_JWT_SECRET = DEVICE_JWT_SECRET;
  process.env.DEVICE_SECRET_KEY = 'lifetime_spec_device_secret_0123456789ab';
});
afterAll(() => {
  if (prevJwtSecret === undefined) delete process.env.DEVICE_JWT_SECRET;
  else process.env.DEVICE_JWT_SECRET = prevJwtSecret;
  if (prevDeviceSecret === undefined) delete process.env.DEVICE_SECRET_KEY;
  else process.env.DEVICE_SECRET_KEY = prevDeviceSecret;
});
beforeEach(() => invalidateDeviceCredentialCache());

type Row = Record<string, any>;
const liveRow = (o: Row = {}): Row => ({
  id: SCREEN,
  tenantId: TENANT,
  screenGroupId: 'group-a',
  status: 'ONLINE',
  credentialEpoch: 5,
  credentialEpochRotatedAt: null,
  ...o,
});
const nowS = () => Math.floor(Date.now() / 1000);
/** A paired device token; `expiredAgoS` > 0 makes it already expired. */
const token = (claims: Row = {}, expiredAgoS = 0) =>
  jwt.sign(
    {
      sub: SCREEN, deviceId: SCREEN, kind: 'device', ep: 5, tenantId: TENANT,
      iat: nowS() - 180 * 24 * 3600 + (expiredAgoS ? -expiredAgoS : 3600),
      exp: expiredAgoS ? nowS() - expiredAgoS : nowS() + 3600,
      ...claims,
    },
    DEVICE_JWT_SECRET,
  );

function makeGateway(row: Row) {
  const redis: any = {
    publisher: { sadd: jest.fn().mockResolvedValue(1), hset: jest.fn().mockResolvedValue(1), publish: jest.fn().mockResolvedValue(1) },
    subscriber: {},
    setGateway: jest.fn(),
    publish: jest.fn().mockResolvedValue(undefined),
    sismember: jest.fn(async () => false),
  };
  const prisma: any = {
    client: {
      screen: {
        findUnique: jest.fn(async () => ({ ...row })),
        updateMany: jest.fn(async () => ({ count: 1 })),
        update: jest.fn(async () => ({})),
      },
    },
  };
  const gateway = new RealtimeGateway(redis, prisma, {
    now: () => Date.now(),
    status: () => ({ offsetMs: 0, sampledAt: 0, rttMs: null, source: 'local' as const }),
  } as any);
  (gateway as any).logger = { log: jest.fn(), warn: jest.fn(), debug: jest.fn(), error: jest.fn() };
  return gateway;
}
/** An authenticated socket, as HELLO leaves it, holding `deviceToken`. */
async function openSocket(gateway: RealtimeGateway, deviceToken: string) {
  const ws = { send: jest.fn(), close: jest.fn(), on: jest.fn(), readyState: WebSocket.OPEN } as unknown as WebSocket;
  gateway.handleConnection(ws);
  await (gateway as any).processHello(ws, { token: deviceToken });
  const ctx = (gateway as any).clients.get(ws);
  return { ws, ctx };
}
function drain(gateway: RealtimeGateway) {
  const clients = (gateway as any).clients as Map<unknown, { authTimeout?: NodeJS.Timeout }>;
  for (const ctx of clients.values()) if (ctx.authTimeout) clearTimeout(ctx.authTimeout);
  clients.clear();
  (gateway as any).onModuleDestroy();
}

describe('WebSocket sweep — an expired token no longer hides the other answers', () => {
  /** Open on a valid token, then swap in the same claims already expired. */
  async function socketWhoseTokenExpired(row: Row, claims: Row = {}) {
    const gateway = makeGateway(row);
    const { ws, ctx } = await openSocket(gateway, token(claims));
    expect(ctx?.isAuthenticated).toBe(true);
    ctx.deviceToken = token(claims, 60);
    invalidateDeviceCredentialCache();
    return { gateway, ws, ctx };
  }

  it('expiry alone keeps the socket (unchanged)', async () => {
    const row = liveRow();
    const { gateway, ws } = await socketWhoseTokenExpired(row);
    expect(await gateway.tickCredentialRevalidation()).toEqual([]);
    expect(ws.close).not.toHaveBeenCalled();
    drain(gateway);
  });

  it('an expired token whose epoch fell out of the rotation window closes the socket', async () => {
    const row = liveRow();
    const { gateway, ws, ctx } = await socketWhoseTokenExpired(row);
    Object.assign(row, { credentialEpoch: 7, credentialEpochRotatedAt: new Date(Date.now() - CREDENTIAL_EPOCH_GRACE_MS - 60_000) });
    invalidateDeviceCredentialCache();
    expect(await gateway.tickCredentialRevalidation()).toEqual([ctx.connectionId]);
    expect(ws.close).toHaveBeenCalled();
    drain(gateway);
  });

  it('an expired token on a screen that changed tenant closes the socket', async () => {
    const row = liveRow();
    const { gateway, ws, ctx } = await socketWhoseTokenExpired(row);
    row.tenantId = 'tenant-elsewhere';
    invalidateDeviceCredentialCache();
    expect(await gateway.tickCredentialRevalidation()).toEqual([ctx.connectionId]);
    expect(ws.close).toHaveBeenCalled();
    drain(gateway);
  });

  it('a pre-pair socket is closed once the screen is paired, expired token or not', async () => {
    const row = liveRow({ tenantId: null, screenGroupId: null });
    const prePair = { tenantId: undefined, prepair: true, iat: nowS() - 60, exp: nowS() + 840 };
    const gateway = makeGateway(row);
    const { ws, ctx } = await openSocket(gateway, token(prePair));
    expect(ctx?.isAuthenticated).toBe(true);
    // Paired; the pair moves the epoch. Then the 15-minute token lapses.
    Object.assign(row, { tenantId: TENANT, credentialEpoch: 6, credentialEpochRotatedAt: new Date() });
    ctx.deviceToken = token({ ...prePair, iat: nowS() - 960, exp: nowS() - 60 });
    invalidateDeviceCredentialCache();
    expect(await gateway.tickCredentialRevalidation()).toEqual([ctx.connectionId]);
    expect(ws.close).toHaveBeenCalled();
    drain(gateway);
  });

  it('an expired token never OPENS a socket', async () => {
    const gateway = makeGateway(liveRow());
    const { ctx } = await openSocket(gateway, token({}, 60));
    expect(ctx?.isAuthenticated ?? false).toBe(false);
    drain(gateway);
  });
});

describe('event-stream sweep — tenant and group follow the live row', () => {
  const fakeRes = () => {
    const res: any = { ended: false, chunks: [] as string[], on: jest.fn(), write: jest.fn((c: string) => { res.chunks.push(c); return true; }), end: jest.fn(() => { res.ended = true; }) };
    return res;
  };
  function make(row: Row | null) {
    const prisma: any = { client: { screen: { findUnique: jest.fn(async () => (row ? { ...row } : null)), updateMany: jest.fn(async () => ({ count: 0 })) } } };
    const svc = new SseService({ sismember: jest.fn(async () => false) } as any, prisma);
    return svc;
  }
  const open = (svc: SseService, res: any, o: Row = {}) =>
    svc.register({ tenantId: TENANT, groupId: 'group-a', deviceId: SCREEN, res, credentialEpoch: 5, ...o });

  it('keeps a stream whose screen is unchanged', async () => {
    const svc = make(liveRow());
    const res = fakeRes();
    open(svc, res);
    expect(await svc.tickRevocation()).toEqual([]);
    expect(res.ended).toBe(false);
  });

  it.each([
    ['unpaired', { tenantId: null }],
    ['claimed by another tenant', { tenantId: 'tenant-elsewhere' }],
  ])('closes a stream whose screen was %s', async (_n, change) => {
    const svc = make(liveRow(change));
    const res = fakeRes();
    open(svc, res);
    expect((await svc.tickRevocation()).length).toBe(1);
    expect(res.ended).toBe(true);
    expect(res.chunks.join('')).toContain('TOKEN_REVOKED');
    // A closed stream receives nothing further for the tenant it had.
    res.chunks.length = 0;
    svc.broadcastToScope('tenant', TENANT, { type: 'OVERRIDE', x: 1 });
    expect(res.chunks).toEqual([]);
  });

  it('follows a group move inside the tenant: the stream stays open and is routed by the new group', async () => {
    const svc = make(liveRow({ screenGroupId: 'group-b' }));
    const res = fakeRes();
    open(svc, res);
    expect(await svc.tickRevocation()).toEqual([]);
    expect(res.ended).toBe(false);
    res.chunks.length = 0;
    svc.broadcastToScope('group', 'group-a', { type: 'OVERRIDE', x: 1 });
    expect(res.chunks).toEqual([]);
    svc.broadcastToScope('group', 'group-b', { type: 'OVERRIDE', x: 2 });
    expect(res.chunks.join('')).toContain('OVERRIDE');
    // The tenant channel reaches it throughout.
    res.chunks.length = 0;
    svc.broadcastToScope('tenant', TENANT, { type: 'OVERRIDE', x: 3 });
    expect(res.chunks.join('')).toContain('OVERRIDE');
  });

  it('a stream admitted on a superseded epoch closes when the rotation window does', async () => {
    const row = liveRow({ credentialEpoch: 6, credentialEpochRotatedAt: new Date() });
    const svc = make(row);
    const res = fakeRes();
    open(svc, res, { credentialEpoch: 5 });
    expect(await svc.tickRevocation()).toEqual([]);
    row.credentialEpochRotatedAt = new Date(Date.now() - CREDENTIAL_EPOCH_GRACE_MS - 60_000);
    expect((await svc.tickRevocation()).length).toBe(1);
    expect(res.ended).toBe(true);
  });
});

describe('event-stream admission with a device token', () => {
  it('registers the stream at the epoch the TOKEN carries, not the live one', async () => {
    // Live epoch 6, rotated just now; the token carries 5 (rotation window).
    const row = liveRow({ credentialEpoch: 6, credentialEpochRotatedAt: new Date() });
    const sse = { register: jest.fn() };
    const prisma: any = { client: { screen: { findUnique: jest.fn(async () => ({ ...row })) } } };
    const controller = new SseController(sse as any, prisma, { sismember: jest.fn(async () => false) } as any);
    (controller as any).logger = { warn: jest.fn(), log: jest.fn() };
    const res: any = { status: jest.fn().mockReturnThis(), json: jest.fn().mockReturnThis(), setHeader: jest.fn(), flushHeaders: jest.fn() };

    await controller.sseStream(undefined, token(), { headers: {} } as any, res);

    expect(sse.register).toHaveBeenCalledTimes(1);
    expect(sse.register.mock.calls[0][0]).toMatchObject({ tenantId: TENANT, deviceId: SCREEN, credentialEpoch: 5 });
  });
});
