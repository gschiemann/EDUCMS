/**
 * "Show code on screen" acknowledged BY VALUE (2026-12-11).
 *
 * The repair-required screen's credential is temporary (`unproven`) and every
 * device write route refuses it (SEC-001, device-route-inventory.spec.ts —
 * unchanged: no route gains `allowUnproven`). The acknowledgement therefore
 * rides `POST /screens/register`, the one route that credential reaches, and
 * this pins what it may write there: ONE column, only for the live request,
 * only from a temporary credential of THIS screen that carries a restore code.
 */

import * as jwt from 'jsonwebtoken';
import { ScreensController, _registerFpCooldown } from './screens.controller';
import { SCREEN_TELEMETRY_ONLY_FIELDS } from './manifest-hot-cache';
import { invalidateDeviceCredentialCache } from './device-auth';

jest.mock('../security/required-secret', () => ({
  requireSecret: (_name: string, opts?: { devFallback?: string }) =>
    opts?.devFallback ?? 'test_secret_32_chars_padded_here_ok',
}));

const SECRET = 'dev_only_device_jwt_secret_CHANGE_ME';
const SCREEN = 'screen-ack-001';
const FP = 'fp-ack-001';
const SHOWN = new Date('2026-12-11T09:30:00.000Z');

function setup(row: Record<string, unknown> = {}) {
  const state: Record<string, any> = {
    id: SCREEN,
    deviceFingerprint: FP,
    pairingCode: null,
    tenantId: 'tenant-ack',
    status: 'ONLINE',
    name: 'Folded poster',
    credentialEpoch: 3,
    credentialEpochRotatedAt: new Date(Date.now() - 30 * 24 * 3600_000),
    authState: 'REPAIR_REQUIRED',
    trustRestoreCodeShownAt: SHOWN,
    trustRestoreCodeShownAck: null,
    resolution: null,
    osInfo: null,
    browserInfo: null,
    userAgent: null,
    ...row,
  };
  const updates: Array<Record<string, unknown>> = [];
  const audits: Array<{ action: string; details: any }> = [];
  const prisma: any = {
    client: {
      screen: {
        findUnique: jest.fn(() => Promise.resolve({ ...state })),
        update: jest.fn(({ data }: { data: Record<string, any> }) => {
          updates.push(data);
          if (data.credentialEpoch?.increment) {
            state.credentialEpoch += data.credentialEpoch.increment;
            return Promise.resolve({ credentialEpoch: state.credentialEpoch });
          }
          return Promise.resolve({ ...state, ...data });
        }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      auditLog: {
        create: jest.fn(({ data }: any) => {
          audits.push({ action: data.action, details: JSON.parse(data.details) });
          return Promise.resolve({});
        }),
      },
      screenEvent: { create: jest.fn().mockResolvedValue({}) },
    },
  };
  prisma.client.$transaction = jest.fn((fn: (tx: any) => Promise<unknown>) => fn(prisma.client));
  prisma.client.$queryRaw = jest.fn().mockResolvedValue([{ id: SCREEN }]);
  const controller = new ScreensController(
    ...([prisma, { publish: jest.fn() }, { signMessage: jest.fn() }, { assertSeatAvailable: jest.fn() }, {}, {}] as unknown as ConstructorParameters<typeof ScreensController>),
  );
  const register = async (extra: Record<string, unknown>) => {
    const res = await controller.register(
      { deviceFingerprint: FP, ...extra } as any,
      { ip: '10.0.0.9', socket: { remoteAddress: '10.0.0.9' }, headers: {} } as any,
    );
    await new Promise((r) => setImmediate(r));
    return res as any;
  };
  /** The register's own row write (not the epoch rotation). */
  const rowWrite = () => updates.find((d) => !('credentialEpoch' in d)) ?? {};
  return { state, updates, audits, register, rowWrite };
}

const token = (claims: Record<string, unknown>, expiresIn = '1h') =>
  jwt.sign({ sub: SCREEN, deviceId: SCREEN, kind: 'device', ep: 3, ...claims }, SECRET, { expiresIn: expiresIn as any });
const temporary = () => token({ unproven: true, aud: 'venueos:device-bootstrap', rc: 'RST0R3' });

beforeEach(() => {
  jest.clearAllMocks();
  _registerFpCooldown.clear();
  invalidateDeviceCredentialCache();
});

describe('register carries the restore-code acknowledgement, by value', () => {
  it('a temporary credential of this screen that painted the live request stores exactly that value, with an audit row', async () => {
    const t = setup();
    const res = await t.register({ priorDeviceToken: temporary(), restoreCodeShownAck: SHOWN.getTime() });
    expect(res.requiresRePair).toBe(true); // nothing about the credential changed
    expect(t.rowWrite().trustRestoreCodeShownAck).toEqual(SHOWN);
    const audit = t.audits.find((a) => a.action === 'SCREEN_RESTORE_CODE_ON_GLASS');
    expect(audit?.details).toMatchObject({ restoreCodeShownAt: SHOWN.toISOString() });
  });

  it('the ONLY column the acknowledgement adds to the register write is the acknowledgement', async () => {
    const without = setup();
    await without.register({ priorDeviceToken: temporary() });
    const withAck = setup();
    await withAck.register({ priorDeviceToken: temporary(), restoreCodeShownAck: SHOWN.getTime() });
    const extra = Object.keys(withAck.rowWrite()).filter((k) => !(k in without.rowWrite()));
    expect(extra).toEqual(['trustRestoreCodeShownAck']);
    // …and it can never thrash the manifest cache.
    expect(SCREEN_TELEMETRY_ONLY_FIELDS.has('trustRestoreCodeShownAck')).toBe(true);
    expect(SCREEN_TELEMETRY_ONLY_FIELDS.has('trustRestoreCodeShownAt')).toBe(false);
  });

  it('a fingerprint alone (no credential of this screen) acknowledges nothing', async () => {
    const t = setup();
    await t.register({ restoreCodeShownAck: SHOWN.getTime() });
    expect(t.rowWrite()).not.toHaveProperty('trustRestoreCodeShownAck');
    expect(t.audits.map((a) => a.action)).not.toContain('SCREEN_RESTORE_CODE_ON_GLASS');
  });

  it('a credential for a DIFFERENT screen is refused outright and writes nothing', async () => {
    const t = setup();
    const other = jwt.sign({ sub: 'screen-other', deviceId: 'screen-other', kind: 'device', ep: 3, unproven: true, rc: 'RST0R3' }, SECRET, { expiresIn: '1h' });
    await expect(t.register({ priorDeviceToken: other, restoreCodeShownAck: SHOWN.getTime() })).rejects.toMatchObject({ status: 401 });
    expect(t.updates).toEqual([]);
  });

  it('an old request value never vouches for the live one', async () => {
    const t = setup();
    await t.register({ priorDeviceToken: temporary(), restoreCodeShownAck: SHOWN.getTime() - 60_000 });
    expect(t.rowWrite()).not.toHaveProperty('trustRestoreCodeShownAck');
  });

  it('a proven credential is unaffected: it renews as before and the request and its acknowledgement are cleared', async () => {
    const t = setup({ authState: 'PROVEN', trustRestoreCodeShownAck: SHOWN });
    const res = await t.register({ priorDeviceToken: token({}, '180d'), restoreCodeShownAck: SHOWN.getTime() });
    expect(res.requiresRePair).toBeUndefined();
    expect(t.rowWrite()).toMatchObject({ trustRestoreCodeShownAt: null, trustRestoreCodeShownAck: null });
    expect(t.audits.map((a) => a.action)).toContain('SCREEN_TOKEN_RENEWED');
    expect(t.audits.map((a) => a.action)).not.toContain('SCREEN_RESTORE_CODE_ON_GLASS');
  });
});
