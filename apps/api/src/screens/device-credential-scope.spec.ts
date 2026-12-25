/**
 * Who may hold a screen's credential, and when (2026-12-02).
 *
 * Three rules, each driven through the REAL handlers against ONE stateful
 * screen row, so a sequence of calls behaves like the endpoints do against a
 * database row:
 *
 *   1. THE PAIRING CODE BELONGS TO ONE HOLDER. `register` issues the code
 *      together with a pre-pair credential. A caller that shows that
 *      credential keeps the code; any other caller gets a new code and the
 *      row's epoch moves. After the operator pairs, only the credential that
 *      was issued with the code they typed is exchanged for a paired one.
 *
 *   2. A PRE-PAIR CREDENTIAL IS NOT A DEVICE CREDENTIAL FOR A PAIRED SCREEN.
 *      The shared admission (HTTP device routes, the socket, the event
 *      stream) refuses it once the row has a tenant; the guard surface lets
 *      it read and never write. A stream ticket carries the epoch of the
 *      credential that asked for it.
 *
 *   3. "RESTORE TRUST" NAMES ONE CREDENTIAL. The renewal goes to the
 *      temporary credential that carries the restore code the operator typed.
 *
 * Every legitimate flow is here beside the refusal next to it: first pair,
 * the splash that sat overnight, a re-pair, the hourly renewal of a temporary
 * credential, and the restore itself.
 */

import * as jwt from 'jsonwebtoken';
import { lastValueFrom, of } from 'rxjs';

jest.mock('../security/required-secret', () => ({
  requireSecret: (_n: string, o?: { devFallback?: string }) => o?.devFallback ?? 'test_secret',
}));

import { ScreensController, _registerFpCooldown } from './screens.controller';
import { GpioController } from './gpio.controller';
import { SseController } from '../realtime/sse.controller';
import { DeviceIdentityInterceptor } from '../security/device-identity.interceptor';
import {
  admitDeviceCredential,
  CREDENTIAL_EPOCH_GRACE_MS,
  DEVICE_AUTH_REASON_PREPAIR,
  DEVICE_AUTH_REASON_UNPROVEN,
  invalidateDeviceCredentialCache,
  isMarkedPrePairDeviceClaim,
  isPrePairDeviceClaim,
  isRetiredDeviceCredentialReason,
  isUnprovenDeviceClaim,
  verifyDeviceForScreen,
} from './device-auth';
import { mintStreamTicket, verifyStreamTicket } from './stream-ticket';
import { SseService } from '../realtime/sse.service';
import { hashRestoreCode, normalizeRestoreCode, restoreCodeMatches } from './trust-restore-code';
import { SCREEN_TELEMETRY_ONLY_FIELDS } from './manifest-hot-cache';

const SECRET = 'dev_only_device_jwt_secret_CHANGE_ME';
const SCREEN = 'screen-scope-001';
const FP = 'fp-scope-001';
const TENANT = 'tenant-scope';
const HOUR = 60 * 60 * 1000;

type Row = Record<string, any>;

/** One screen row, the handlers' Prisma surface over it, and the controller. */
function setup(initial: Row = {}) {
  const row: Row = {
    id: SCREEN,
    deviceFingerprint: FP,
    pairingCode: 'START1',
    tenantId: null,
    screenGroupId: null,
    status: 'PENDING',
    name: 'Front office',
    credentialEpoch: 4,
    credentialEpochRotatedAt: null,
    authState: null,
    trustRestoreCodeHash: null,
    hardwareModel: 'goodview-ep6n',
    config: { wiring: { gpio_in1: 'panic_button' } },
    resolution: null,
    osInfo: null,
    browserInfo: null,
    userAgent: null,
    ...initial,
  };
  const audit: Array<Record<string, any>> = [];

  const matches = (where: Row): boolean => {
    if (where.id !== undefined && where.id !== row.id) return false;
    if (where.deviceFingerprint !== undefined && where.deviceFingerprint !== row.deviceFingerprint) return false;
    if (where.pairingCode !== undefined && where.pairingCode !== row.pairingCode) return false;
    if ('tenantId' in where) {
      const t = where.tenantId;
      if (t && typeof t === 'object' && Array.isArray(t.in)) {
        if (!t.in.includes(row.tenantId)) return false;
      } else if (t !== row.tenantId) return false;
    }
    if (where.credentialEpoch !== undefined && where.credentialEpoch !== row.credentialEpoch) return false;
    return true;
  };
  const apply = (data: Row) => {
    for (const [k, v] of Object.entries(data)) {
      if (v && typeof v === 'object' && !(v instanceof Date) && 'increment' in (v as Row)) {
        row[k] = Number(row[k] ?? 0) + Number((v as Row).increment);
      } else if (v !== undefined) {
        row[k] = v;
      }
    }
  };

  const client: Row = {
    screen: {
      findUnique: jest.fn(async ({ where }: any) => (matches(where) ? { ...row } : null)),
      findFirst: jest.fn(async ({ where }: any) => (matches(where) ? { ...row } : null)),
      update: jest.fn(async ({ where, data }: any) => {
        // Prisma's answer when an update's `where` matches no row.
        if (!matches(where)) throw Object.assign(new Error('Record to update not found.'), { code: 'P2025' });
        apply(data);
        return { ...row };
      }),
      updateMany: jest.fn(async ({ where, data }: any) => {
        if (!matches(where)) return { count: 0 };
        apply(data);
        return { count: 1 };
      }),
    },
    tenant: { findMany: jest.fn(async () => []) },
    auditLog: {
      create: jest.fn(async ({ data }: any) => {
        audit.push({ action: data.action, tenantId: data.tenantId, ...(JSON.parse(data.details) as Row) });
        return {};
      }),
    },
    screenEvent: { create: jest.fn(async () => ({})) },
    // A claim by a new owner starts the row clean (screen-ownership-reset.ts):
    // it removes the per-screen alert row raised by another organisation and
    // the previous owner's device inventory report. Neither exists here.
    screenEmergencyOverride: { deleteMany: jest.fn(async () => ({ count: 0 })) },
    screenDeviceInventory: { deleteMany: jest.fn(async () => ({ count: 0 })) },
    $queryRaw: jest.fn(async () => (row.tenantId ? [{ id: row.id }] : [])),
  };
  client.$transaction = jest.fn((work: (tx: any) => Promise<unknown>) => work(client));
  const prisma: any = { client };
  const redis: any = { publish: jest.fn(), sismember: jest.fn(async () => false) };

  // `assertSeatAvailable` runs inside the claim's transaction, after the
  // pairing-code lookup: a test can make another request land in between.
  const license = { assertSeatAvailable: jest.fn(async () => undefined) };
  const controller = new ScreensController(
    prisma, redis, { signMessage: jest.fn(() => 'signed') } as any, license as any,
    { syncSubscriptionQuantity: jest.fn(async () => undefined) } as any, {} as any,
  );

  /** The real `POST /screens/register`. */
  const register = async (prior?: string) => {
    _registerFpCooldown.clear();
    const res: any = await controller.register(
      { deviceFingerprint: FP, ...(prior ? { priorDeviceToken: prior } : {}) },
      { ip: '10.0.0.7', socket: { remoteAddress: '10.0.0.7' }, headers: {} } as any,
    );
    await new Promise((r) => setImmediate(r));
    invalidateDeviceCredentialCache();
    return {
      ...res,
      claims: jwt.decode(res.deviceToken) as Row,
      lifetimeSeconds: (() => {
        const c = jwt.decode(res.deviceToken) as Row;
        return c.exp - c.iat;
      })(),
    };
  };

  /**
   * The real `POST /screens/pair`: an operator types `code`. `true` when the
   * screen was claimed; `false` when the code was refused as invalid (404).
   */
  const operatorPairs = async (code: string): Promise<boolean> => {
    try {
      await controller.pair(
        { user: { tenantId: TENANT, role: 'SCHOOL_ADMIN', id: 'user-1' } } as any,
        { pairingCode: code },
      );
      return true;
    } catch (e: any) {
      if (e?.status === 404) return false;
      throw e;
    } finally {
      invalidateDeviceCredentialCache();
    }
  };

  /** The real `POST /screens/:id/restore-trust`. */
  const restoreTrust = async (restoreCode?: string) => {
    const res = await (controller as any).restoreTrust(
      { user: { tenantId: TENANT, role: 'SCHOOL_ADMIN', id: 'user-1' } } as any,
      SCREEN,
      restoreCode === undefined ? undefined : { restoreCode },
    );
    invalidateDeviceCredentialCache();
    return res;
  };

  const admit = (token: string, opts: Row = {}) => {
    invalidateDeviceCredentialCache();
    return admitDeviceCredential({ prisma, redis }, token, { expectedScreenId: SCREEN, ...opts });
  };

  return { row, audit, prisma, redis, license, controller, register, operatorPairs, restoreTrust, admit };
}

/** `expiresIn: null` when the claims carry their own `iat` / `exp`. */
const sign = (claims: Row, expiresIn: string | null = '15m') =>
  jwt.sign(
    { sub: SCREEN, deviceId: SCREEN, kind: 'device', ...claims },
    SECRET,
    expiresIn === null ? {} : { expiresIn: expiresIn as any },
  );
const bearer = (token: string, extra: Row = {}) => ({ headers: { authorization: `Bearer ${token}` }, ...extra }) as any;

const PAIRED_LIFETIME = 180 * 24 * 3600;

beforeEach(() => {
  invalidateDeviceCredentialCache();
  _registerFpCooldown.clear();
});

// ─────────────────────────────────────────────────────────────────────────
describe('1. the pairing code belongs to one holder', () => {
  it('a first register for an unpaired screen issues a code and a pre-pair credential at the epoch it wrote', async () => {
    const t = setup();
    const first = await t.register();

    expect(first.paired).toBe(false);
    expect(first.pairingCode).toBe(t.row.pairingCode);
    expect(first.pairingCode).not.toBe('START1');
    expect(t.row.credentialEpoch).toBe(5);
    expect(first.claims.ep).toBe(5);
    expect(first.claims.prepair).toBe(true);
    expect(first.claims.tenantId).toBeUndefined();
    expect(isPrePairDeviceClaim(first.claims)).toBe(true);
    expect(first.lifetimeSeconds).toBe(15 * 60);
  });

  it('the holder keeps its code: re-registering with the credential it was issued changes nothing', async () => {
    const t = setup();
    const first = await t.register();
    const again = await t.register(first.deviceToken);
    const third = await t.register(again.deviceToken);

    expect([again.pairingCode, third.pairingCode]).toEqual([first.pairingCode, first.pairingCode]);
    expect([again.claims.ep, third.claims.ep]).toEqual([5, 5]);
    expect(t.row.credentialEpoch).toBe(5);
  });

  it('a splash that sat past its credential lifetime is still the holder (expiry is ignored for this test only)', async () => {
    const t = setup({ credentialEpoch: 5, pairingCode: 'HOLD55' });
    const lapsed = sign({ ep: 5, prepair: true, exp: Math.floor(Date.now() / 1000) - 3600, iat: Math.floor(Date.now() / 1000) - 4500 }, null);
    const res = await t.register(lapsed);

    expect(res.pairingCode).toBe('HOLD55');
    expect(res.claims.ep).toBe(5);
    expect(t.row.credentialEpoch).toBe(5);
  });

  it('a pre-pair credential minted before the marker existed is recognised by its shape, but does not keep the code', async () => {
    const t = setup({ credentialEpoch: 5, pairingCode: 'HOLD55' });
    const legacy = sign({ ep: 5 });
    // Refused like any pre-pair credential once the screen is paired…
    expect(isPrePairDeviceClaim(jwt.decode(legacy))).toBe(true);
    // …but it was minted before the one-holder rule, so it does not name
    // the holder of the code.
    expect(isMarkedPrePairDeviceClaim(jwt.decode(legacy))).toBe(false);

    const res = await t.register(legacy);
    expect(res.pairingCode).not.toBe('HOLD55');
    expect(t.row.pairingCode).toBe(res.pairingCode);
    expect(t.row.credentialEpoch).toBe(6);
    expect(res.claims.prepair).toBe(true);
    // Once: the marked credential it was just issued keeps the new code.
    const again = await t.register(res.deviceToken);
    expect(again.pairingCode).toBe(res.pairingCode);
    expect(t.row.credentialEpoch).toBe(6);
  });

  it('a screen paired while still holding an unmarked credential exchanges it inside its lifetime (screens mid-pair at deploy)', async () => {
    const t = setup({ credentialEpoch: 5, pairingCode: 'HOLD55' });
    const legacy = sign({ ep: 5 });
    expect(await t.operatorPairs('HOLD55')).toBe(true);
    const exchanged = await t.register(legacy);
    expect(exchanged.requiresRePair).toBeUndefined();
    expect(exchanged.lifetimeSeconds).toBe(PAIRED_LIFETIME);
  });

  it('a code replaced between the operator\'s lookup and the claim is not paired, and the newer code\'s credential is not exchanged', async () => {
    const t = setup();
    const screen = await t.register();                 // the code on the glass, epoch 5
    let interloper: Awaited<ReturnType<typeof t.register>> | null = null;
    // Another register for the fingerprint lands while the claim is in flight.
    t.license.assertSeatAvailable.mockImplementationOnce(async () => {
      interloper = await t.register();                 // new code, epoch 6
    });
    expect(await t.operatorPairs(screen.pairingCode)).toBe(false);
    expect(t.row.tenantId).toBeNull();
    expect(t.row.credentialEpoch).toBe(6);
    expect(t.audit.some((a) => a.action === 'SCREEN_PAIRED')).toBe(false);

    // Neither credential is anything but a pre-pair credential of an unpaired screen.
    const late = await t.register(interloper!.deviceToken);
    expect(late.paired).toBe(false);
    expect(late.claims.tenantId).toBeUndefined();
  });

  it.each([
    ['no prior credential', () => undefined],
    ['a credential for an earlier epoch', () => sign({ ep: 4, prepair: true })],
    ['a credential signed with another key', () => jwt.sign({ sub: SCREEN, kind: 'device', ep: 5, prepair: true }, 'some-other-key-entirely', { expiresIn: '15m' })],
    ['a credential for another screen', () => jwt.sign({ sub: 'screen-other', kind: 'device', ep: 5, prepair: true }, SECRET, { expiresIn: '15m' })],
    ['a paired-shape credential at the same epoch', () => sign({ ep: 5, tenantId: 'tenant-old' }, '180d')],
  ])('a caller with %s becomes the holder of a NEW code; the row epoch moves', async (_n, prior) => {
    const t = setup();
    const holder = await t.register();
    const other = await t.register(prior());

    expect(other.pairingCode).not.toBe(holder.pairingCode);
    expect(t.row.pairingCode).toBe(other.pairingCode);
    expect(other.claims.ep).toBe(6);
    expect(t.row.credentialEpoch).toBe(6);
  });

  it('LEGITIMATE FIRST PAIR: the operator types the code on the glass and that screen gets the paired credential', async () => {
    const t = setup();
    const screen = await t.register();
    expect(await t.operatorPairs(screen.pairingCode)).toBe(true);

    const exchanged = await t.register(screen.deviceToken);
    expect(exchanged.paired).toBe(true);
    expect(exchanged.requiresRePair).toBeUndefined();
    expect(exchanged.lifetimeSeconds).toBe(PAIRED_LIFETIME);
    expect(exchanged.claims.tenantId).toBe(TENANT);
    expect(exchanged.claims.prepair).toBeUndefined();
    expect(isUnprovenDeviceClaim(exchanged.claims)).toBe(false);
    expect(t.row.authState).toBe('PROVEN');
    // A row with no known owner starts clean on its claim (screen-ownership-reset.ts),
    // which writes its own audit row before the pair.
    expect(t.audit.map((a) => a.action)).toEqual(['SCREEN_OWNER_STATE_RESET', 'SCREEN_PAIRED', 'SCREEN_TOKEN_RENEWED']);
    expect(t.audit[2]).toMatchObject({ tenantId: TENANT, priorTokenStatus: 'valid-grace', presentedCredentialEpoch: 5 });

    // …and the credential it now holds is admitted as the paired screen.
    await expect(t.admit(exchanged.deviceToken)).resolves.toMatchObject({ ok: true, tenantId: TENANT });
  });

  it('a splash that waited longer than its credential lifetime still exchanges once it is paired', async () => {
    const t = setup({ credentialEpoch: 5, pairingCode: 'HOLD55' });
    const iat = Math.floor(Date.now() / 1000) - 2 * 3600;
    const lapsed = sign({ ep: 5, prepair: true, iat, exp: iat + 900 }, null);
    expect(await t.operatorPairs('HOLD55')).toBe(true);

    const exchanged = await t.register(lapsed);
    expect(exchanged.requiresRePair).toBeUndefined();
    expect(exchanged.lifetimeSeconds).toBe(PAIRED_LIFETIME);
    expect(t.row.authState).toBe('PROVEN');
    expect(t.audit.at(-1)).toMatchObject({ action: 'SCREEN_TOKEN_RENEWED', priorTokenStatus: 'valid-grace', presentedCredentialEpoch: 5 });
  });

  it('a lapsed credential of any other class, or from any other epoch, is not exchanged', async () => {
    const iat = Math.floor(Date.now() / 1000) - 2 * 3600;
    for (const claims of [
      { ep: 4, prepair: true, iat, exp: iat + 900 },                      // an earlier holder
      { ep: 6, prepair: true, iat, exp: iat + 900 },                      // not before the pair
      { ep: 5, unproven: true, aud: 'bootstrap', iat, exp: iat + 3600 },  // a temporary credential
      { ep: 5, iat, exp: iat + 900 },                                     // an unmarked pre-pair credential
      { ep: 5, tenantId: TENANT, iat: iat - 200 * 86400, exp: iat },      // a paired credential, expired
    ]) {
      const t = setup({ credentialEpoch: 5, pairingCode: 'HOLD55' });
      await t.operatorPairs('HOLD55');
      const res = await t.register(sign(claims, null));
      expect(res.requiresRePair).toBe(true);
      expect(res.lifetimeSeconds).toBe(3600);
    }
    // …and outside the rotation window the holder's lapsed credential is not either.
    const t = setup({ credentialEpoch: 5, pairingCode: 'HOLD55' });
    await t.operatorPairs('HOLD55');
    t.row.credentialEpochRotatedAt = new Date(Date.now() - CREDENTIAL_EPOCH_GRACE_MS - 60_000);
    expect((await t.register(sign({ ep: 5, prepair: true, iat, exp: iat + 900 }, null))).requiresRePair).toBe(true);
  });

  it('after the pair, a credential that was NOT issued with the paired code is not exchanged', async () => {
    const t = setup();
    const earlier = await t.register();            // code A, epoch 5
    const screen = await t.register();             // code B, epoch 6 — the glass the operator reads
    expect(await t.operatorPairs(earlier.pairingCode)).toBe(false); // code A no longer pairs
    expect(await t.operatorPairs(screen.pairingCode)).toBe(true);   // epoch 7

    const refused = await t.register(earlier.deviceToken);
    expect(refused.requiresRePair).toBe(true);
    expect(refused.lifetimeSeconds).toBe(3600);
    expect(isUnprovenDeviceClaim(refused.claims)).toBe(true);
    expect(refused.claims.tenantId).toBeUndefined();
    expect(t.audit.at(-1)).toMatchObject({ action: 'SCREEN_TOKEN_DOWNGRADED', priorTokenStatus: 'stale' });

    // The screen whose code was typed still exchanges afterwards.
    const exchanged = await t.register(screen.deviceToken);
    expect(exchanged.requiresRePair).toBeUndefined();
    expect(exchanged.lifetimeSeconds).toBe(PAIRED_LIFETIME);
    expect(t.row.authState).toBe('PROVEN');
  });

  it('after the pair, a caller with the fingerprint alone gets a temporary credential, never a paired one', async () => {
    const t = setup();
    const screen = await t.register();
    await t.operatorPairs(screen.pairingCode);

    const res = await t.register();
    expect(res.requiresRePair).toBe(true);
    expect(isUnprovenDeviceClaim(res.claims)).toBe(true);
    // …and presenting THAT credential back does not upgrade it.
    const again = await t.register(res.deviceToken);
    expect(again.requiresRePair).toBe(true);
    expect(again.lifetimeSeconds).toBe(3600);
  });

  it('the pre-pair exchange closes with the rotation window', async () => {
    const t = setup();
    const screen = await t.register();
    await t.operatorPairs(screen.pairingCode);
    t.row.credentialEpochRotatedAt = new Date(Date.now() - CREDENTIAL_EPOCH_GRACE_MS - 60_000);

    const late = await t.register(screen.deviceToken);
    expect(late.requiresRePair).toBe(true);
  });

  it('a register that raced another write for the same row is told to retry and mints nothing', async () => {
    const t = setup();
    // The row moves between this request's read and its write.
    t.prisma.client.screen.findUnique.mockImplementationOnce(async () => ({ ...t.row, credentialEpoch: 3 }));
    await expect(t.register()).rejects.toMatchObject({ status: 409 });
    expect(t.row.credentialEpoch).toBe(4);
    expect(t.row.pairingCode).toBe('START1');
  });

  it('RE-PAIR: a screen unpaired and paired again exchanges with the credential issued for the new code', async () => {
    const t = setup();
    const first = await t.register();
    await t.operatorPairs(first.pairingCode);
    const paired = await t.register(first.deviceToken);

    // An unpair clears the tenant, issues a new code and moves the epoch.
    Object.assign(t.row, { tenantId: null, pairingCode: 'UNPAIR', status: 'PENDING', credentialEpoch: t.row.credentialEpoch + 1, credentialEpochRotatedAt: new Date() });
    invalidateDeviceCredentialCache();

    // The screen comes back with its old paired credential: not the holder
    // of the new code, so it is issued its own.
    const splash = await t.register(paired.deviceToken);
    expect(splash.paired).toBe(false);
    expect(splash.pairingCode).not.toBe('UNPAIR');
    expect(splash.claims.prepair).toBe(true);

    expect(await t.operatorPairs(splash.pairingCode)).toBe(true);
    const again = await t.register(splash.deviceToken);
    expect(again.requiresRePair).toBeUndefined();
    expect(again.lifetimeSeconds).toBe(PAIRED_LIFETIME);
  });

  it('RENEWAL is unchanged: a paired screen presenting its current credential gets a new one and the epoch rotates', async () => {
    const t = setup();
    const screen = await t.register();
    await t.operatorPairs(screen.pairingCode);
    const paired = await t.register(screen.deviceToken);
    const epochAfterPair = t.row.credentialEpoch;
    // Outside the one-rotation-per-window interval.
    t.row.credentialEpochRotatedAt = new Date(Date.now() - 2 * HOUR);

    const renewed = await t.register(paired.deviceToken);
    expect(renewed.requiresRePair).toBeUndefined();
    expect(renewed.lifetimeSeconds).toBe(PAIRED_LIFETIME);
    expect(t.row.credentialEpoch).toBe(epochAfterPair + 1);
    expect(renewed.claims.ep).toBe(epochAfterPair + 1);
    // 401 recovery inside the window: the superseded credential converges.
    const recovered = await t.register(paired.deviceToken);
    expect(recovered.requiresRePair).toBeUndefined();
    expect(recovered.claims.ep).toBe(epochAfterPair + 1);
  });
});

// ─────────────────────────────────────────────────────────────────────────
describe('2. a pre-pair credential is not a device credential for a paired screen', () => {
  /** A screen that was paired while still holding its pre-pair credential. */
  async function pairedHoldingPrePair(marker = true) {
    const t = setup();
    const screen = await t.register();
    const token = marker ? screen.deviceToken : sign({ ep: screen.claims.ep });
    await t.operatorPairs(screen.pairingCode);
    return { t, token };
  }

  it('while the screen is unpaired the credential works on the pairing-splash routes', async () => {
    const t = setup();
    const screen = await t.register();
    await expect(t.admit(screen.deviceToken, { allowUnpaired: true })).resolves.toMatchObject({ ok: true, tenantId: null });
    await expect(t.admit(screen.deviceToken)).resolves.toMatchObject({ ok: false, reason: 'screen_unpaired' });
  });

  it.each([[true, 'marked'], [false, 'unmarked (minted before the marker)']])(
    'once paired, the shared admission refuses it on every transport — %s',
    async (marker) => {
      const { t, token } = await pairedHoldingPrePair(marker as boolean);
      for (const opts of [{}, { allowUnpaired: true }, { allowUnpaired: true, allowUnproven: true }]) {
        await expect(t.admit(token, opts)).resolves.toEqual({ ok: false, reason: DEVICE_AUTH_REASON_PREPAIR });
      }
      // A socket that was open on it is closed by the sweep's verdict.
      expect(isRetiredDeviceCredentialReason(DEVICE_AUTH_REASON_PREPAIR)).toBe(true);
      await expect(t.admit(token, { allowUnpaired: true, revalidatingOpenConnection: true }))
        .resolves.toEqual({ ok: false, reason: DEVICE_AUTH_REASON_PREPAIR });
    },
  );

  it('the hardware-input route refuses it and the input handler never runs', async () => {
    const { t, token } = await pairedHoldingPrePair();
    const gpio: any = { handleInputEvent: jest.fn().mockResolvedValue({ accepted: true, action: 'logged' }) };
    const controller = new GpioController(t.prisma, gpio, t.redis);

    await expect(controller.gpioEvent(SCREEN, bearer(token), { pin: 'in1', state: 'edge_rising' }))
      .rejects.toMatchObject({ status: 401 });
    expect(gpio.handleInputEvent).not.toHaveBeenCalled();

    // The same screen, after its exchange, reaches the handler with its wiring.
    const exchanged = await t.register(token);
    invalidateDeviceCredentialCache();
    await controller.gpioEvent(SCREEN, bearer(exchanged.deviceToken), { pin: 'in1', state: 'edge_rising' });
    expect(gpio.handleInputEvent).toHaveBeenCalledTimes(1);
  });

  it('the device-initiated unpair refuses it, so it cannot take the screen out of its tenant', async () => {
    const { t, token } = await pairedHoldingPrePair();
    await expect(
      t.controller.deviceInitiatedUnpair(FP, bearer(token, { ip: '10.0.0.7', socket: { remoteAddress: '10.0.0.7' } }), {}),
    ).rejects.toMatchObject({ status: 401 });
    expect(t.row.tenantId).toBe(TENANT);
    expect(t.audit.some((a) => a.action === 'SCREEN_UNPAIRED_BY_DEVICE')).toBe(false);
  });

  it('it cannot obtain a stream ticket, and the legacy stream leg refuses it', async () => {
    const { t, token } = await pairedHoldingPrePair();
    await expect(t.controller.issueStreamTicket(SCREEN, bearer(token))).rejects.toMatchObject({ status: 401 });

    const sse = { register: jest.fn() };
    const res: any = { status: jest.fn().mockReturnThis(), json: jest.fn().mockReturnThis(), setHeader: jest.fn(), flushHeaders: jest.fn() };
    const stream = new SseController(sse as any, t.prisma, t.redis);
    (stream as any).logger = { warn: jest.fn(), log: jest.fn() };
    invalidateDeviceCredentialCache();
    await stream.sseStream(undefined, token, { headers: {} } as any, res);
    expect(res.status).toHaveBeenCalledWith(401);
    expect(sse.register).not.toHaveBeenCalled();
  });

  it('a stream ticket opens for a credential held through the rotation window, and the sweep closes that stream when the window ends; an older credential gets no ticket', async () => {
    const t = setup();
    const screen = await t.register();
    await t.operatorPairs(screen.pairingCode);
    const paired = await t.register(screen.deviceToken);
    const presentedEpoch = paired.claims.ep;

    // A real event-stream service behind the stream leg, so the sweep that
    // judges the opened stream is the production one.
    const sseOpen = async (ticket: string) => {
      const svc = new SseService(t.redis, t.prisma);
      (svc as any).logger = { warn: jest.fn(), log: jest.fn() };
      const register = jest.spyOn(svc, 'register');
      const res: any = {
        status: jest.fn().mockReturnThis(), json: jest.fn().mockReturnThis(), setHeader: jest.fn(),
        flushHeaders: jest.fn(), on: jest.fn(), write: jest.fn(() => true), end: jest.fn(() => { res.ended = true; }), ended: false,
      };
      const stream = new SseController(svc, t.prisma, t.redis);
      (stream as any).logger = { warn: jest.fn(), log: jest.fn() };
      await stream.sseStream(ticket, undefined, { headers: {} } as any, res);
      return { svc, register, res };
    };

    // Current credential: the ticket opens the stream, held at that epoch.
    const current = await t.controller.issueStreamTicket(SCREEN, bearer(paired.deviceToken));
    expect(verifyStreamTicket(current.ticket)).toMatchObject({ ok: true, credentialEpoch: presentedEpoch, heldEpoch: presentedEpoch });
    const opened = await sseOpen(current.ticket);
    expect(opened.register).toHaveBeenCalledTimes(1);
    expect(opened.register.mock.calls[0][0]).toMatchObject({ credentialEpoch: presentedEpoch, tenantId: TENANT });

    // The row rotates (a renewal whose response this screen never received).
    // The credential it still holds is the previous epoch, inside the window:
    // HTTP and the socket accept it, and so does the event stream.
    const rotatedAt = Date.now();
    Object.assign(t.row, { credentialEpoch: presentedEpoch + 1, credentialEpochRotatedAt: new Date(rotatedAt) });
    invalidateDeviceCredentialCache();
    const held = await t.controller.issueStreamTicket(SCREEN, bearer(paired.deviceToken));
    expect(verifyStreamTicket(held.ticket)).toMatchObject({ ok: true, credentialEpoch: presentedEpoch + 1, heldEpoch: presentedEpoch });
    const inWindow = await sseOpen(held.ticket);
    expect(inWindow.res.status).not.toHaveBeenCalled();
    expect(inWindow.register).toHaveBeenCalledTimes(1);
    expect(inWindow.register.mock.calls[0][0]).toMatchObject({ credentialEpoch: presentedEpoch });
    expect(await inWindow.svc.tickRevocation()).toEqual([]);
    expect(inWindow.res.ended).toBe(false);

    // The window ends: the sweep closes the stream it held.
    t.row.credentialEpochRotatedAt = new Date(rotatedAt - CREDENTIAL_EPOCH_GRACE_MS - 1_000);
    expect((await inWindow.svc.tickRevocation()).length).toBe(1);
    expect(inWindow.res.ended).toBe(true);

    // Two epochs behind: no ticket at all.
    Object.assign(t.row, { credentialEpoch: presentedEpoch + 2, credentialEpochRotatedAt: new Date() });
    invalidateDeviceCredentialCache();
    await expect(t.controller.issueStreamTicket(SCREEN, bearer(paired.deviceToken))).rejects.toMatchObject({ status: 401 });
  });

  it('a ticket naming a credential two epochs behind is refused at the stream leg even though its row epoch is current', async () => {
    const t = setup();
    const screen = await t.register();
    await t.operatorPairs(screen.pairingCode);
    const live = Number(t.row.credentialEpoch ?? 0) || 0;
    Object.assign(t.row, { credentialEpoch: live + 2, credentialEpochRotatedAt: new Date() });
    const { ticket } = mintStreamTicket(SCREEN, live + 2, Date.now(), live);
    const sse = { register: jest.fn() };
    const res: any = { status: jest.fn().mockReturnThis(), json: jest.fn().mockReturnThis(), setHeader: jest.fn(), flushHeaders: jest.fn() };
    const stream = new SseController(sse as any, t.prisma, t.redis);
    (stream as any).logger = { warn: jest.fn(), log: jest.fn() };
    await stream.sseStream(ticket, undefined, { headers: {} } as any, res);
    expect(res.status).toHaveBeenCalledWith(401);
    expect(sse.register).not.toHaveBeenCalled();
  });

  describe('the guard surface (the polling backstop)', () => {
    const next = { handle: () => of('handler-ran') } as any;
    const ctx = (req: any) => ({ getType: () => 'http', switchToHttp: () => ({ getRequest: () => req }) }) as any;
    const principal = (token: string, method: string) => ({
      method,
      headers: { authorization: `Bearer ${token}` },
      user: { kind: 'device', sub: SCREEN },
    });

    it('READS stay open to it — the manifest and the emergency reads still reach the screen', async () => {
      const { t, token } = await pairedHoldingPrePair();
      const req: any = principal(token, 'GET');
      await expect(lastValueFrom(new DeviceIdentityInterceptor(t.prisma).intercept(ctx(req), next))).resolves.toBe('handler-ran');
      expect(req.user).toMatchObject({ tenantId: TENANT, prePair: true });
    });

    it.each(['POST', 'PUT', 'PATCH', 'DELETE'])('%s is refused', async (method) => {
      const { t, token } = await pairedHoldingPrePair();
      await expect(
        lastValueFrom(new DeviceIdentityInterceptor(t.prisma).intercept(ctx(principal(token, method)), next)),
      ).rejects.toMatchObject({ status: 401 });
    });

    it('a paired credential is untouched: it reads and writes', async () => {
      const { t, token } = await pairedHoldingPrePair();
      const exchanged = await t.register(token);
      invalidateDeviceCredentialCache();
      for (const method of ['GET', 'POST']) {
        const req: any = principal(exchanged.deviceToken, method);
        await expect(lastValueFrom(new DeviceIdentityInterceptor(t.prisma).intercept(ctx(req), next))).resolves.toBe('handler-ran');
        expect(req.user.prePair).toBe(false);
      }
    });
  });

  it('the paired and the temporary credential keep their own answers', async () => {
    const { t, token } = await pairedHoldingPrePair();
    const exchanged = await t.register(token);
    await expect(t.admit(exchanged.deviceToken)).resolves.toMatchObject({ ok: true });
    const temporary = await t.register();
    await expect(t.admit(temporary.deviceToken)).resolves.toEqual({ ok: false, reason: DEVICE_AUTH_REASON_UNPROVEN });
    // A long-lived credential with no tenant claim (minted before the claim
    // existed) is NOT the pre-pair shape.
    expect(isPrePairDeviceClaim(jwt.decode(sign({ ep: 1 }, '180d')))).toBe(false);
    expect(isPrePairDeviceClaim(jwt.decode(sign({ ep: 1, tenantId: TENANT }, '15m')))).toBe(false);
  });

  it('verifyDeviceForScreen reports the epoch the credential carries', async () => {
    const t = setup();
    const screen = await t.register();
    const res = await verifyDeviceForScreen({ prisma: t.prisma, redis: t.redis }, bearer(screen.deviceToken), SCREEN, { allowUnpaired: true });
    expect(res).toMatchObject({ ok: true, presentedEpoch: 5 });
  });
});

// ─────────────────────────────────────────────────────────────────────────
describe('3. Restore trust names one credential', () => {
  /** A paired screen at `PROVEN`, then two temporary credentials for it. */
  async function repairRequired() {
    const t = setup({ tenantId: TENANT, pairingCode: null, status: 'ONLINE', authState: 'PROVEN', credentialEpoch: 9 });
    const screen = await t.register();   // the screen itself, credential lost
    const other = await t.register();    // another caller naming the same fingerprint
    expect(t.row.authState).toBe('REPAIR_REQUIRED');
    return { t, screen, other };
  }

  it('a temporary credential carries a restore code and the response hands it to the player', async () => {
    const { screen, other } = await repairRequired();
    expect(screen.requiresRePair).toBe(true);
    expect(normalizeRestoreCode(screen.restoreCode)).toBe(screen.restoreCode);
    expect(screen.claims.rc).toBe(screen.restoreCode);
    expect(other.restoreCode).not.toBe(screen.restoreCode);
  });

  it('the code is stable across the hourly renewal of the same temporary credential', async () => {
    const { t, screen } = await repairRequired();
    const renewed = await t.register(screen.deviceToken);
    expect(renewed.requiresRePair).toBe(true);
    expect(renewed.restoreCode).toBe(screen.restoreCode);
    // …including once the credential it shows has expired.
    const lapsed = sign({ ep: 9, unproven: true, aud: 'bootstrap', rc: screen.restoreCode, exp: Math.floor(Date.now() / 1000) - 60, iat: Math.floor(Date.now() / 1000) - 3660 }, null);
    const afterLapse = await t.register(lapsed);
    expect(afterLapse.restoreCode).toBe(screen.restoreCode);
  });

  it('without a well-formed code Restore trust changes nothing', async () => {
    const { t } = await repairRequired();
    for (const code of [undefined, '', 'abc', 'TOO-LONG-CODE-1', '12 34']) {
      await expect(t.restoreTrust(code as any)).rejects.toMatchObject({ status: 400 });
    }
    expect(t.row.credentialEpoch).toBe(9);
    expect(t.row.trustRestoreCodeHash).toBeNull();
    expect(t.audit.some((a) => a.action === 'SCREEN_TRUST_RESTORED')).toBe(false);
  });

  it('LEGITIMATE RESTORE: the operator types the code on the glass and that screen is renewed, once', async () => {
    const { t, screen } = await repairRequired();
    await t.restoreTrust(` ${screen.restoreCode.toLowerCase()} `);

    expect(t.row.credentialEpoch).toBe(10);
    expect(t.row.trustRestoreCodeHash).toBe(hashRestoreCode(SCREEN, screen.restoreCode));
    expect(t.audit.at(-1)).toMatchObject({ action: 'SCREEN_TRUST_RESTORED', priorAuthState: 'REPAIR_REQUIRED', rearmed: false });
    // The audit row never carries the code or its hash.
    expect(JSON.stringify(t.audit.at(-1))).not.toContain(screen.restoreCode);

    const renewed = await t.register(screen.deviceToken);
    expect(renewed.requiresRePair).toBeUndefined();
    expect(renewed.lifetimeSeconds).toBe(PAIRED_LIFETIME);
    expect(renewed.claims.tenantId).toBe(TENANT);
    expect(t.row.authState).toBe('PROVEN');
    expect(t.row.credentialEpoch).toBe(11);
    expect(t.row.trustRestoreCodeHash).toBeNull();
    expect(t.audit.at(-1)).toMatchObject({ action: 'SCREEN_TOKEN_RENEWED', priorTokenStatus: 'unproven-restorable' });

    // One-shot: the same temporary credential presented again is not renewed.
    const replay = await t.register(screen.deviceToken);
    expect(replay.requiresRePair).toBe(true);
  });

  it('a temporary credential that does not carry the typed code is not renewed', async () => {
    const { t, screen, other } = await repairRequired();
    await t.restoreTrust(screen.restoreCode);

    const refused = await t.register(other.deviceToken);
    expect(refused.requiresRePair).toBe(true);
    expect(refused.lifetimeSeconds).toBe(3600);
    expect(isUnprovenDeviceClaim(refused.claims)).toBe(true);
    expect(t.audit.at(-1)).toMatchObject({ action: 'SCREEN_TOKEN_DOWNGRADED', priorTokenStatus: 'stale' });

    // That refusal does not cancel the operator's restore: the screen whose
    // code was typed is still renewed afterwards.
    expect(t.row.authState).toBe('REPAIR_REQUIRED');
    const renewed = await t.register(screen.deviceToken);
    expect(renewed.requiresRePair).toBeUndefined();
    expect(renewed.lifetimeSeconds).toBe(PAIRED_LIFETIME);
  });

  it('a temporary credential with no code (minted before codes existed) is not renewed', async () => {
    const { t, screen } = await repairRequired();
    const codeless = sign({ ep: 9, unproven: true, aud: 'bootstrap' }, '1h');
    await t.restoreTrust(screen.restoreCode);
    const res = await t.register(codeless);
    expect(res.requiresRePair).toBe(true);
    // Its replacement carries a code, so the next restore can name it.
    expect(normalizeRestoreCode(res.restoreCode)).toBe(res.restoreCode);
  });

  it('a caller that registers AFTER the operator acted gets a code of its own and is not renewed', async () => {
    const { t, screen } = await repairRequired();
    await t.restoreTrust(screen.restoreCode);
    const late = await t.register();
    expect(late.restoreCode).not.toBe(screen.restoreCode);
    const refused = await t.register(late.deviceToken);
    expect(refused.requiresRePair).toBe(true);
    // The screen whose code was typed is still renewed.
    expect((await t.register(screen.deviceToken)).requiresRePair).toBeUndefined();
  });

  it('a screen that checked in between a mistyped code and its correction is renewed once the code is corrected', async () => {
    const { t, screen } = await repairRequired();
    await t.restoreTrust('WRONG1');
    // Its next check-in does not match, and is re-issued at the live epoch
    // with the same code (the hourly renewal, or a 401 recovery).
    const checkedIn = await t.register(screen.deviceToken);
    expect(checkedIn.requiresRePair).toBe(true);
    expect(checkedIn.restoreCode).toBe(screen.restoreCode);
    expect(checkedIn.claims.ep).toBe(t.row.credentialEpoch);

    await t.restoreTrust(screen.restoreCode);
    const renewed = await t.register(checkedIn.deviceToken);
    expect(renewed.requiresRePair).toBeUndefined();
    expect(renewed.lifetimeSeconds).toBe(PAIRED_LIFETIME);
    expect(t.row.authState).toBe('PROVEN');
    expect(t.row.trustRestoreCodeHash).toBeNull();
  });

  it('the restore closes with the rotation window, whichever epoch the credential carries', async () => {
    const { t, screen } = await repairRequired();
    await t.restoreTrust('WRONG1');
    const checkedIn = await t.register(screen.deviceToken);   // re-issued at the live epoch
    await t.restoreTrust(screen.restoreCode);
    t.row.credentialEpochRotatedAt = new Date(Date.now() - CREDENTIAL_EPOCH_GRACE_MS - 60_000);
    expect((await t.register(screen.deviceToken)).requiresRePair).toBe(true);
    expect((await t.register(checkedIn.deviceToken)).requiresRePair).toBe(true);
  });

  it('a mistyped code is corrected without a second rotation', async () => {
    const { t, screen } = await repairRequired();
    await t.restoreTrust('WRONG1');
    expect(t.row.credentialEpoch).toBe(10);

    const res = await t.restoreTrust(screen.restoreCode);
    expect(res).toMatchObject({ success: true });
    expect(t.row.credentialEpoch).toBe(10);           // not 11
    expect(t.audit.at(-1)).toMatchObject({ action: 'SCREEN_TRUST_RESTORED', rearmed: true });

    const renewed = await t.register(screen.deviceToken);
    expect(renewed.requiresRePair).toBeUndefined();
  });

  it('an already-trusted screen with nothing waiting is left alone, with or without a code', async () => {
    const t = setup({ tenantId: TENANT, pairingCode: null, status: 'ONLINE', authState: 'PROVEN', credentialEpoch: 9 });
    await expect(t.restoreTrust()).resolves.toMatchObject({ alreadyProven: true });
    await expect(t.restoreTrust('ABC123')).resolves.toMatchObject({ alreadyProven: true });
    expect(t.row.credentialEpoch).toBe(9);
    expect(t.row.trustRestoreCodeHash).toBeNull();
  });

  it('a pair clears a waiting restore, so a pair alone never renews a temporary credential', async () => {
    const { t, screen } = await repairRequired();
    await t.restoreTrust(screen.restoreCode);
    // Unpaired and paired again with a code from the glass.
    Object.assign(t.row, { tenantId: null, pairingCode: 'AGAIN1' });
    await t.operatorPairs('AGAIN1');
    expect(t.row.trustRestoreCodeHash).toBeNull();
    expect((await t.register(screen.deviceToken)).requiresRePair).toBe(true);
  });

  describe('a request to show the code ends with the restore it was for', () => {
    /** The `data` of every `screen.update` since `from`. */
    const writesSince = (t: ReturnType<typeof setup>, from: number): Row[] =>
      t.prisma.client.screen.update.mock.calls.slice(from).map((c: any[]) => c[0].data as Row);

    it('the renewal that uses the restore code clears the request', async () => {
      const { t, screen } = await repairRequired();
      await t.restoreTrust(screen.restoreCode);
      t.row.trustRestoreCodeShownAt = new Date();

      const renewed = await t.register(screen.deviceToken);
      expect(renewed.requiresRePair).toBeUndefined();
      expect(t.row.trustRestoreCodeHash).toBeNull();
      expect(t.row.trustRestoreCodeShownAt).toBeNull();
    });

    it('any proven renewal clears a request left on a row with no restore waiting', async () => {
      const t = setup();
      const screen = await t.register();
      await t.operatorPairs(screen.pairingCode);
      const paired = await t.register(screen.deviceToken);
      t.row.credentialEpochRotatedAt = new Date(Date.now() - 2 * HOUR);
      Object.assign(t.row, { trustRestoreCodeHash: null, trustRestoreCodeShownAt: new Date() });

      const renewed = await t.register(paired.deviceToken);
      expect(renewed.requiresRePair).toBeUndefined();
      expect(t.row.trustRestoreCodeShownAt).toBeNull();
    });

    it('a renewal with nothing to clear writes neither column (no manifest-cache write)', async () => {
      const t = setup();
      const screen = await t.register();
      await t.operatorPairs(screen.pairingCode);
      const paired = await t.register(screen.deviceToken);
      t.row.credentialEpochRotatedAt = new Date(Date.now() - 2 * HOUR);
      Object.assign(t.row, { trustRestoreCodeHash: null, trustRestoreCodeShownAt: null });

      const from = t.prisma.client.screen.update.mock.calls.length;
      await t.register(paired.deviceToken);
      const writes = writesSince(t, from);
      expect(writes.length).toBeGreaterThan(0);
      for (const data of writes) {
        expect(data).not.toHaveProperty('trustRestoreCodeHash');
        expect(data).not.toHaveProperty('trustRestoreCodeShownAt');
      }
    });

    it('a temporary renewal leaves the request in place: the code is still wanted', async () => {
      const { t, screen } = await repairRequired();
      const shownAt = new Date();
      t.row.trustRestoreCodeShownAt = shownAt;
      expect((await t.register(screen.deviceToken)).requiresRePair).toBe(true);
      expect(t.row.trustRestoreCodeShownAt).toBe(shownAt);
    });

    it('a pair clears the request', async () => {
      const { t } = await repairRequired();
      Object.assign(t.row, { tenantId: null, pairingCode: 'AGAIN2', trustRestoreCodeShownAt: new Date() });
      expect(await t.operatorPairs('AGAIN2')).toBe(true);
      expect(t.row.trustRestoreCodeShownAt).toBeNull();
    });
  });

  it('restoreCodeMatches is false whenever either side is missing or malformed', () => {
    const hash = hashRestoreCode(SCREEN, 'ABC123');
    expect(restoreCodeMatches(SCREEN, { rc: 'ABC123' }, hash)).toBe(true);
    expect(restoreCodeMatches('screen-other', { rc: 'ABC123' }, hash)).toBe(false);
    expect(restoreCodeMatches(SCREEN, { rc: 'ABC124' }, hash)).toBe(false);
    expect(restoreCodeMatches(SCREEN, {}, hash)).toBe(false);
    expect(restoreCodeMatches(SCREEN, { rc: 'ABC123' }, null)).toBe(false);
    expect(restoreCodeMatches(SCREEN, { rc: 'ABC123' }, 'short')).toBe(false);
  });

  it('the stored hash is not manifest content (no cache churn) ', () => {
    expect(SCREEN_TELEMETRY_ONLY_FIELDS.has('trustRestoreCodeHash')).toBe(true);
  });
});
