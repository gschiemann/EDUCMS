/**
 * Regression tests for OTA-01 — unauthenticated `/player/update-check`
 * silently cancelled an operator's pending APK push.
 *
 * The attack: `POST /api/v1/player/update-check` takes no authentication of
 * any kind, and `persistReportedVersion` is what clears
 * `forceApkUpdatePendingAt`. Anyone who knew ONE device fingerprint — a
 * value `GET /screen-groups` handed to every CONTRIBUTOR (and, via the RBAC
 * GET pass-through, every RESTRICTED_VIEWER), and that 60 seconds of adb on
 * any single kiosk yields — could POST a fabricated version bump and cancel
 * the push. Looped, that holds a whole tenant fleet off the patch channel
 * indefinitely while the dashboard's "push pending" chip clears as if the
 * install had succeeded. That is the exact channel that would ship the fix
 * for the confirmed debuggable-APK / stolen-device-token CRITICALs.
 *
 * The constraint the fix had to respect: the SHIPPED Kotlin OTA worker sends
 * no Authorization header, and no APK can ship with this change. Requiring
 * auth outright would have taken the entire live fleet off updates — the
 * very outcome being defended against. So the read path stays open and the
 * one destructive write is gated.
 */

import * as jwt from 'jsonwebtoken';

jest.mock('../security/required-secret', () => ({
  requireSecret: (_n: string, o?: { devFallback?: string }) => o?.devFallback ?? 'test_secret',
}));

import { PlayerOtaController } from './player-ota.controller';
import { invalidateDeviceCredentialCache } from '../screens/device-auth';

// ⚠️ HERMETIC FETCH — this spec used to hit the LIVE GitHub API (2026-08-17).
//
// The harness mocks Prisma, Redis and required-secret, but `updateCheck`'s
// release lookup calls raw `fetch('https://api.github.com/...releases...')`,
// which nothing here intercepted. So every run of this file made a real
// network call and pulled the repo's ACTUAL latest release — the CI log
// literally showed `decision=install-gh target=v1.1.2` the day v1.1.2
// shipped. It stayed green only while GitHub answered inside Jest's 5s
// budget. On 2026-08-17 the shared Actions runners were rate-limited and the
// same test timed out twice in a row (run 32037673294 + its rerun), turning
// `Build, Lint & Test` — a BLOCKING job — red on a web-only commit that
// could not have caused it. Locally the same call left an undici keep-alive
// socket open and Jest hung at exit.
//
// A unit test that depends on api.github.com's mood is not a test. The
// controller reads exactly `resp.ok`, `resp.status` and `resp.json()` (an
// array of releases); an empty array is the "no release found" path, which
// is irrelevant to what THIS spec asserts — it exercises the AUTHZ split
// (anonymous read stays open, the destructive clear is gated), not release
// resolution. Release-resolution behaviour has its own coverage; if a future
// spec needs a populated catalog, extend the mock — do not remove it.
const realFetch = global.fetch;
beforeAll(() => {
  global.fetch = jest.fn().mockResolvedValue({
    ok: true,
    status: 200,
    json: async () => [],
  }) as unknown as typeof fetch;
});
afterAll(() => {
  global.fetch = realFetch;
});

const SECRET = 'dev_only_device_jwt_secret_CHANGE_ME';
const SCREEN_ID = 'screen-ota-1';
const FP = 'android-abcdef123456';

function harness(priorScreen: any) {
  const prisma: any = {
    client: {
      // No alert anywhere: the OTA emergency hold (FLT-04, ota-emergency-hold.ts)
      // reads these before an install offer, and holds when it cannot.
      screenEmergencyOverride: { findUnique: jest.fn().mockResolvedValue(null) },
      tenant: { findUnique: jest.fn(async ({ where }: any) => ({ id: where.id, parentId: null, archivedAt: null, emergencyStatus: 'INACTIVE' })) },
      emergencyMessage: { findFirst: jest.fn().mockResolvedValue(null) },
      screen: {
        findFirst: jest.fn().mockResolvedValue(priorScreen),
        // FLT-04: a single-sided screen — no other side of a unit for the hold to read.
        findMany: jest.fn().mockResolvedValue([]),
        findUnique: jest.fn().mockResolvedValue(priorScreen),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      auditLog: { create: jest.fn().mockResolvedValue({}) },
    },
  };
  const redis: any = { sismember: jest.fn().mockResolvedValue(false) };
  return { controller: new PlayerOtaController(prisma, redis), prisma };
}

const screenWithPendingPush = () => ({
  id: SCREEN_ID,
  tenantId: 'tenant-1',
  screenGroupId: null,
  status: 'ONLINE',
  credentialEpoch: 0,
  credentialEpochRotatedAt: null,
  playerVersionCode: 63,
  forceApkUpdatePendingAt: new Date(),
});

const deviceReq = () => ({
  headers: {
    authorization: `Bearer ${jwt.sign({ sub: SCREEN_ID, kind: 'device', ep: 0 }, SECRET, { expiresIn: '180d' })}`,
  },
}) as any;

const anonReq = () => ({ headers: {} }) as any;

const bumpBody = { fingerprint: FP, versionName: '1.0.64', versionCode: 64 };

/** The `data` object of the single updateMany the persist path performs. */
const persistedData = (prisma: any) => prisma.client.screen.updateMany.mock.calls[0][0].data;

beforeEach(() => invalidateDeviceCredentialCache());

describe('OTA-01 — clearing a pending push is privileged', () => {
  it('an UNAUTHENTICATED version bump does NOT clear the operator’s pending push', async () => {
    const { controller, prisma } = harness(screenWithPendingPush());
    await (controller as any).persistReportedVersion(bumpBody, { deviceAuthenticated: false });
    // Nothing is written at all for an anonymous report (2026-11-16).
    expect(prisma.client.screen.updateMany).not.toHaveBeenCalled();
  });

  it('an unauthenticated install claim leaves a forensic AuditLog row', async () => {
    // The audit specifically called out that this cancellation left no
    // record anywhere. Now the refusal is recorded.
    const { controller, prisma } = harness(screenWithPendingPush());
    await (controller as any).persistReportedVersion(bumpBody, { deviceAuthenticated: false });
    const row = prisma.client.auditLog.create.mock.calls[0][0].data;
    expect(row.action).toBe('OTA_UNAUTHENTICATED_INSTALL_CLAIM');
    expect(row.targetId).toBe(SCREEN_ID);
    expect(JSON.parse(row.details).claimedVersionCode).toBe(64);
  });

  it('a DEVICE-AUTHENTICATED version bump still clears the push exactly as before', async () => {
    const { controller, prisma } = harness(screenWithPendingPush());
    await (controller as any).persistReportedVersion(bumpBody, { deviceAuthenticated: true });
    const data = persistedData(prisma);
    expect(data.forceApkUpdatePendingAt).toBeNull();
    expect(data.forceApkUpdateOverrideWindow).toBe(false);
    // …and clears the sticky OTA failure stamp: a real install IS resolution.
    expect(data.lastOtaErrorAt).toBeNull();
    expect(prisma.client.auditLog.create).not.toHaveBeenCalled();
  });

  it('tracked pushes (2026-10-18): the OFFERED build clears the push even when the stored version already moved', async () => {
    // The Manager's anonymous check stored 64 first; no increase is visible
    // to the Player's own authenticated report — only the recorded target.
    const already = { ...screenWithPendingPush(), playerVersionCode: 64, forceApkUpdateTargetVersionCode: 64 };
    const authed = harness(already);
    await (authed.controller as any).persistReportedVersion(bumpBody, { deviceAuthenticated: true });
    expect(persistedData(authed.prisma).forceApkUpdatePendingAt).toBeNull();
    // OTA-01 still holds: the same claim, unauthenticated, clears nothing.
    const anon = harness(already);
    await (anon.controller as any).persistReportedVersion(bumpBody, { deviceAuthenticated: false });
    expect(anon.prisma.client.screen.updateMany).not.toHaveBeenCalled();
  });

  it('a DEVICE-AUTHENTICATED report records the version (name, code, time)', async () => {
    const { controller, prisma } = harness(screenWithPendingPush());
    await (controller as any).persistReportedVersion(bumpBody, { deviceAuthenticated: true });
    const data = persistedData(prisma);
    expect(data.playerVersion).toBe('1.0.64');
    expect(data.playerVersionCode).toBe(64);
    expect(data.playerVersionAt).toBeInstanceOf(Date);
  });

  it('an ANONYMOUS report never writes playerVersion / playerVersionCode / playerVersionAt (2026-11-16)', async () => {
    // The stored version feeds push tracking and canary promotion; only a
    // caller that proves it is the screen may set it. The current Player
    // sends its device token on update-check, and every screen also reports
    // its version on the device-authenticated heartbeat and telemetry.
    const { controller, prisma } = harness({ ...screenWithPendingPush(), forceApkUpdatePendingAt: null });
    await (controller as any).persistReportedVersion(bumpBody, { deviceAuthenticated: false });
    expect(prisma.client.screen.updateMany).not.toHaveBeenCalled();
  });

  it('through the route: an anonymous update-check gets the same answer and writes no version', async () => {
    delete process.env.OTA_REQUIRE_DEVICE_AUTH;
    const anon = harness({ ...screenWithPendingPush(), forceApkUpdatePendingAt: null });
    const anonAnswer = await anon.controller.updateCheck(bumpBody, anonReq());
    await new Promise((r) => setImmediate(r));
    expect(anon.prisma.client.screen.updateMany).not.toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ playerVersionCode: 64 }) }),
    );

    invalidateDeviceCredentialCache();
    const authed = harness({ ...screenWithPendingPush(), forceApkUpdatePendingAt: null });
    const authedAnswer = await authed.controller.updateCheck(bumpBody, deviceReq());
    await new Promise((r) => setImmediate(r));
    expect(authed.prisma.client.screen.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ playerVersionCode: 64 }) }),
    );
    // The update answer itself does not depend on who asked here.
    expect(anonAnswer).toEqual(authedAnswer);
  });

  it('isDeviceAuthenticated: true for a valid credential bound to the fingerprint’s screen', async () => {
    const { controller } = harness(screenWithPendingPush());
    await expect((controller as any).isDeviceAuthenticated(deviceReq(), FP)).resolves.toBe(true);
  });

  it('isDeviceAuthenticated: false with no Authorization header (the shipped APK)', async () => {
    const { controller } = harness(screenWithPendingPush());
    await expect((controller as any).isDeviceAuthenticated(anonReq(), FP)).resolves.toBe(false);
  });

  it('isDeviceAuthenticated: false for a REVOKED screen, even with a signed token', async () => {
    // Not merely "wrong screen" — a revoked credential counts as
    // unauthenticated here too, so a compromised kiosk cannot cancel pushes.
    const { controller } = harness({ ...screenWithPendingPush(), status: 'REVOKED' });
    await expect((controller as any).isDeviceAuthenticated(deviceReq(), FP)).resolves.toBe(false);
  });

  it('isDeviceAuthenticated: false when the fingerprint resolves to no screen', async () => {
    const { controller } = harness(null);
    await expect((controller as any).isDeviceAuthenticated(deviceReq(), FP)).resolves.toBe(false);
  });

  it('OTA_REQUIRE_DEVICE_AUTH=true turns the route into a hard gate (post-fleet-update)', async () => {
    const { controller } = harness(screenWithPendingPush());
    process.env.OTA_REQUIRE_DEVICE_AUTH = 'true';
    try {
      await expect(controller.updateCheck(bumpBody, anonReq())).rejects.toMatchObject({ status: 401 });
    } finally {
      delete process.env.OTA_REQUIRE_DEVICE_AUTH;
    }
  });

  it('is OFF by default — enabling it must be a deliberate act taken with knowledge of the fleet', async () => {
    const { controller } = harness(screenWithPendingPush());
    delete process.env.OTA_REQUIRE_DEVICE_AUTH;
    // Resolves (to uptoDate or a release offer) rather than throwing 401.
    await expect(controller.updateCheck(bumpBody, anonReq())).resolves.toBeDefined();
  });
});

// ─────────────────────────────────────────────────────────────────────────
// 2026-08-25 — the panel's own Update button must WORK (operator, L55VEC:
// "it needs to work from a button push"). A device-authenticated check
// carrying source='user' is honored as explicit operator authorization —
// equal to a dashboard push — bypassing tenant auto-off AND the canary
// hold. Spoof-proof: without the device token it stays gated (OTA-01
// posture), so an attacker with a bare fingerprint cannot pull a
// rollout-held build or write audit rows.
// ─────────────────────────────────────────────────────────────────────────
describe('panel-user-tap — an authenticated human tap is authorization', () => {
  const gatedScreen = (canaryPct: number | null = null) => ({
    id: SCREEN_ID,
    tenantId: 'tenant-1',
    name: 'L55VEC',
    status: 'ONLINE',
    credentialEpoch: 0,
    credentialEpochRotatedAt: null,
    playerVersionCode: 10102,
    forceApkUpdatePendingAt: null, // no dashboard push
    lastOtaState: 'UP_TO_DATE',
    lastOtaAt: new Date(),
    tenant: {
      autoUpdatePlayerEnabled: false, // rollout held back
      otaWindowStart: null,
      otaWindowEnd: null,
      otaWindowTimezone: null,
      canaryFleetPercent: canaryPct,
    },
  });
  const tapBody = { fingerprint: FP, versionName: '1.1.2', versionCode: 10102, source: 'user' } as any;
  const clearDedup = () => ((PlayerOtaController as any).userTapAuditAt as Map<string, number>).clear();

  beforeEach(clearDedup);

  it('DEVICE-AUTHENTICATED tap → offer granted (reason=panel-user-tap) + PANEL_USER_UPDATE audit row', async () => {
    const { controller, prisma } = harness(gatedScreen());
    const lines: string[] = [];
    jest.spyOn((controller as any).logger, 'log').mockImplementation((m: any) => { lines.push(String(m)); });
    await controller.updateCheck(tapBody, deviceReq());
    expect(lines.join('\n')).toContain('reason=panel-user-tap');
    expect(lines.join('\n')).toContain('decision=offer-latest');
    const audit = prisma.client.auditLog.create.mock.calls
      .map((c: any) => c[0].data)
      .find((d: any) => d.action === 'PANEL_USER_UPDATE');
    expect(audit).toBeDefined();
    expect(audit.targetId).toBe(SCREEN_ID);
    expect(audit.tenantId).toBe('tenant-1');
    expect(JSON.parse(audit.details).screenName).toBe('L55VEC');
  });

  it('UNAUTHENTICATED source=user stays gated — no offer, no audit row (no spoofed pacing bypass)', async () => {
    const { controller, prisma } = harness(gatedScreen());
    const lines: string[] = [];
    jest.spyOn((controller as any).logger, 'log').mockImplementation((m: any) => { lines.push(String(m)); });
    await controller.updateCheck(tapBody, anonReq());
    expect(lines.join('\n')).toContain('decision=uptoDate');
    expect(lines.join('\n')).not.toContain('panel-user-tap');
    const audit = prisma.client.auditLog.create.mock.calls
      .map((c: any) => c[0].data)
      .find((d: any) => d.action === 'PANEL_USER_UPDATE');
    expect(audit).toBeUndefined();
  });

  it('canary hold (0%) does NOT block an authenticated tap — a human asked', async () => {
    const { controller } = harness(gatedScreen(0));
    const lines: string[] = [];
    jest.spyOn((controller as any).logger, 'log').mockImplementation((m: any) => { lines.push(String(m)); });
    await controller.updateCheck(tapBody, deviceReq());
    expect(lines.join('\n')).toContain('decision=offer-latest');
    expect(lines.join('\n')).toContain('reason=panel-user-tap');
    expect(lines.join('\n')).not.toContain('canary-gate-blocked');
  });

  it('audit rows dedupe per screen within 10 minutes (retry noise stays bounded)', async () => {
    const { controller, prisma } = harness(gatedScreen());
    jest.spyOn((controller as any).logger, 'log').mockImplementation(() => {});
    await controller.updateCheck(tapBody, deviceReq());
    await controller.updateCheck(tapBody, deviceReq());
    const audits = prisma.client.auditLog.create.mock.calls
      .map((c: any) => c[0].data)
      .filter((d: any) => d.action === 'PANEL_USER_UPDATE');
    expect(audits).toHaveLength(1);
  });

  it('the audit row names the version the panel reported, or "?" when the text is not a version', async () => {
    for (const [versionName, kept] of [['1.1.2', '1.1.2'], ['1.1.2 (special build)', '?']]) {
      clearDedup();
      const { controller, prisma } = harness(gatedScreen());
      await controller.updateCheck({ ...tapBody, versionName }, deviceReq());
      const audit = prisma.client.auditLog.create.mock.calls
        .map((c: any) => c[0].data)
        .find((d: any) => d.action === 'PANEL_USER_UPDATE');
      expect(JSON.parse(audit.details).fromVersion).toBe(kept);
    }
  });

  it('a periodic (sourceless) authenticated check is UNCHANGED — still gated when rollout is held', async () => {
    const { controller } = harness(gatedScreen());
    const lines: string[] = [];
    jest.spyOn((controller as any).logger, 'log').mockImplementation((m: any) => { lines.push(String(m)); });
    await controller.updateCheck({ fingerprint: FP, versionName: '1.1.2', versionCode: 10102 } as any, deviceReq());
    expect(lines.join('\n')).toContain('decision=uptoDate');
  });
});

// ─── What a check may leave behind ────────────────────────────────────────
describe('a version text is kept only when it looks like a version', () => {
  const NOT_A_VERSION: Array<[string, unknown]> = [
    ['5,000 characters', `1.1.${'9'.repeat(5_000)}`],
    ['33 characters', `1.0.64-${'x'.repeat(26)}`],
    ['two lines', '1.0.64\n1.0.65'],
    ['markup', '<b>1.0.64</b>'],
    ['a remark', '1.0.64 (special build)'],
    ['no Player installed', 'none'],
    ['a question mark', '?'],
    ['nothing', ''],
    ['null', null],
    ['a number', 1064],
    ['an object', { set: '1.0.64' }],
  ];
  const flush = () => new Promise((r) => setImmediate(r));

  it.each(NOT_A_VERSION)('update-check, %s: nothing on the screen, nothing in the audit log, proven or not', async (_, versionName) => {
    for (const req of [deviceReq(), anonReq()]) {
      invalidateDeviceCredentialCache();
      const { controller, prisma } = harness(screenWithPendingPush());
      await (controller as any).persistReportedVersion(
        { ...bumpBody, versionName },
        { deviceAuthenticated: await (controller as any).isDeviceAuthenticated(req, FP) },
      );
      await flush();
      expect(prisma.client.screen.updateMany).not.toHaveBeenCalled();
      expect(prisma.client.auditLog.create).not.toHaveBeenCalled();
    }
  });

  // Every name a released Player or Manager has reported has one of these shapes.
  it.each(['1.1.68', '1.0.23-debug', '1.1.69-field.12', '1.1.69-field.12-debug', '10024'])('update-check keeps %s', async (versionName) => {
    const { controller, prisma } = harness(screenWithPendingPush());
    await (controller as any).persistReportedVersion({ ...bumpBody, versionName }, { deviceAuthenticated: true });
    expect(persistedData(prisma).playerVersion).toBe(versionName);
  });

  it('manager-update-check keeps a version and leaves the stored one alone for anything else; the answer is the same', async () => {
    const { controller, prisma } = harness(screenWithPendingPush());
    const ask = (versionName: unknown) =>
      controller.managerUpdateCheck({ fingerprint: FP, versionName, versionCode: 10024 } as any, anonReq());
    const answer = await ask('1.0.24');
    expect(answer).toEqual({ uptoDate: true, installVia: 'player' });
    expect(prisma.client.screen.updateMany.mock.calls).toEqual([
      [{ where: { deviceFingerprint: FP }, data: { managerVersion: '1.0.24', managerVersionAt: expect.any(Date) } }],
    ]);
    prisma.client.screen.updateMany.mockClear();
    for (const [, versionName] of NOT_A_VERSION) expect(await ask(versionName)).toEqual(answer);
    expect(prisma.client.screen.updateMany).not.toHaveBeenCalled();
  });
});

describe('install claims nobody proved', () => {
  const claims = (prisma: any) =>
    prisma.client.auditLog.create.mock.calls
      .map((c: any) => c[0].data)
      .filter((d: any) => d.action === 'OTA_UNAUTHENTICATED_INSTALL_CLAIM');
  let now: number;
  beforeEach(() => {
    now = Date.UTC(2026, 11, 28, 6, 0, 0);
    jest.spyOn(Date, 'now').mockImplementation(() => now);
  });
  afterEach(() => jest.restoreAllMocks());

  it('leave one audit row per screen per ten minutes, and never clear the pending push', async () => {
    const { controller, prisma } = harness(screenWithPendingPush());
    const claim = () => (controller as any).persistReportedVersion(bumpBody, { deviceAuthenticated: false });
    for (let i = 0; i < 50; i++) await claim();
    expect(claims(prisma)).toHaveLength(1);
    now += 10 * 60_000 - 1;
    await claim();
    expect(claims(prisma)).toHaveLength(1);
    now += 1;
    await claim();
    expect(claims(prisma)).toHaveLength(2);

    prisma.client.screen.findFirst.mockResolvedValue({ ...screenWithPendingPush(), id: 'screen-ota-2' });
    await claim();
    expect(claims(prisma).map((d: any) => d.targetId)).toEqual([SCREEN_ID, SCREEN_ID, 'screen-ota-2']);
    expect(prisma.client.screen.updateMany).not.toHaveBeenCalled();
  });

  it('a row that could not be written is written by the next claim', async () => {
    const { controller, prisma } = harness(screenWithPendingPush());
    prisma.client.auditLog.create.mockRejectedValueOnce(new Error('database away'));
    for (let i = 0; i < 3; i++) {
      await (controller as any).persistReportedVersion(bumpBody, { deviceAuthenticated: false });
      await new Promise((r) => setImmediate(r));
    }
    expect(claims(prisma)).toHaveLength(2);
  });
});
