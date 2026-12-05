/**
 * The manifest serves a screen its OWN organisation's alert (2026-12-02).
 *
 * Driven through the real `getManifest` over a mocked database holding two
 * unrelated organisations (A and B) and, for the hierarchy cases, a district
 * with a school under it. The screen belongs to B (or the school); the rows
 * it still carries name A.
 *
 * Claims proven:
 *   1. a per-screen alert row raised by an organisation the screen no longer
 *      belongs to is not this screen's alert: with B quiet the manifest is
 *      not an emergency, with B in alert it is B's alert with B's board;
 *   2. a per-screen column that names A's board is answered with B's own
 *      alert board, or with the system board when B has none - the screen is
 *      still in alert, never blank;
 *   3. a row and a board of the screen's own organisation, and of an
 *      organisation above it, are served exactly as before;
 *   4. when the ownership check cannot run, the alert and its board stay.
 */
import * as jwt from 'jsonwebtoken';
import { ScreensController } from './screens.controller';
import { resetManifestCacheForTests } from './manifest-hot-cache';
import { resetEmergencyRevForTests } from './emergency-rev';
import { invalidateDeviceCredentialCache } from './device-auth';
import { clearDisplayManifestCache } from '../display/display-manifest';
import { invalidateAncestorTenantIds } from '../emergency/tenant-ancestors';

jest.mock('../security/required-secret', () => ({
  requireSecret: (_name: string, opts?: { devFallback?: string }) =>
    opts?.devFallback ?? 'test_secret_32_chars_padded_here_ok',
}));
jest.mock('./manifest-hot-cache', () => {
  const actual = jest.requireActual('./manifest-hot-cache');
  return {
    ...actual,
    shouldSkipEmergencyAudit: () => true,
    markEmergencyAuditWritten: () => undefined,
  };
});

const DEVICE_JWT_SECRET = 'dev_only_device_jwt_secret_CHANGE_ME';
const ORG_A = 'org-a';
const ORG_B = 'org-b';
const DISTRICT = 'district-1';
const SCHOOL = 'school-1';
const A_BOARD = 'pl-a-lockdown';
const B_BOARD = 'pl-b-alert';
const DISTRICT_BOARD = 'pl-district-alert';

type Row = Record<string, any>;

function tenantRow(id: string, over: Row = {}): Row {
  return {
    id,
    name: id,
    parentId: null,
    archivedAt: null,
    posterStandardW: null,
    posterStandardH: null,
    locationBasedEmergencyEnabled: false,
    emergencyStatus: 'INACTIVE',
    emergencyType: null,
    emergencyIsDrill: false,
    emergencyPlaylistId: null,
    emergencyPortraitPlaylistId: null,
    ...over,
  };
}

const IN_ALERT = { emergencyStatus: 'CRITICAL', emergencyType: 'MEDICAL' };

function board(id: string, tenantId: string): Row {
  return {
    id,
    tenantId,
    name: id,
    items: [
      {
        id: `item-${id}`,
        assetId: `asset-${id}`,
        durationMs: 10_000,
        sequenceOrder: 0,
        transitionType: null,
        asset: {
          fileUrl: `https://cdn.invalid/${tenantId}/${id}.png`,
          fileHash: `hash-${id}`,
          mimeType: 'image/png',
          fileSize: 1000,
          status: 'PUBLISHED',
        },
      },
    ],
  };
}

const BOARDS: Record<string, Row> = {
  [A_BOARD]: board(A_BOARD, ORG_A),
  [B_BOARD]: board(B_BOARD, ORG_B),
  [DISTRICT_BOARD]: board(DISTRICT_BOARD, DISTRICT),
};

function alertRow(tenantId: string, over: Row = {}): Row {
  return {
    id: `ovr-${tenantId}`,
    screenId: 'screen-1',
    tenantId,
    type: 'LOCKDOWN',
    severity: 'CRITICAL',
    playlistId: null,
    mediaUrl: null,
    textBlob: null,
    expiresAt: null,
    isDrill: false,
    ...over,
  };
}

function makeHarness(opts: {
  screenTenantId: string;
  tenants: Row[];
  screen?: Row;
  override?: Row | null;
  parentReadFails?: boolean;
}) {
  const tenants = new Map(opts.tenants.map((t) => [t.id, t]));
  const screen: Row = {
    id: 'screen-1',
    tenantId: opts.screenTenantId,
    screenGroupId: null,
    status: 'ONLINE',
    name: 'Lobby',
    orientation: 'LANDSCAPE',
    resolution: '1920x1080',
    canvasW: null,
    canvasH: null,
    repeats: 1,
    config: null,
    hardwareModel: null,
    displayCapabilities: null,
    activeBoardGameId: null,
    syncOffsetMs: 0,
    pendingRefreshAt: null,
    credentialEpoch: 0,
    credentialEpochRotatedAt: null,
    faceOfScreenId: null,
    faceIndex: null,
    faceContentMode: null,
    ...opts.screen,
    tenant: tenants.get(opts.screenTenantId),
  };
  const client: Record<string, any> = {
    screen: {
      findUnique: jest.fn(async () => screen),
      update: jest.fn(async () => ({ id: 'x' })),
      findMany: jest.fn(async () => []),
    },
    screenGroup: { findUnique: jest.fn(async () => null) },
    tenant: {
      findUnique: jest.fn(async (args: any) => {
        // The ancestor walk is the only read that selects `parentId` alone.
        const keys = Object.keys(args?.select ?? {});
        if (opts.parentReadFails && keys.length === 1 && keys[0] === 'parentId') {
          throw new Error('db down');
        }
        return tenants.get(args?.where?.id) ?? null;
      }),
    },
    screenEmergencyOverride: { findUnique: jest.fn(async () => opts.override ?? null) },
    game: { findFirst: jest.fn(async () => null) },
    playlist: {
      findUnique: jest.fn(async (args: any) => BOARDS[args?.where?.id] ?? null),
      findMany: jest.fn(async () => []),
    },
    asset: { findMany: jest.fn(async () => []) },
    schedule: { findMany: jest.fn(async () => []), findFirst: jest.fn(async () => null) },
    displaySchedule: { findMany: jest.fn(async () => []) },
    displayVendorRecipe: { findMany: jest.fn(async () => []) },
    auditLog: { create: jest.fn(async () => ({})) },
  };
  const redis = {
    isConnected: () => false,
    getString: jest.fn(async () => null),
    setString: jest.fn(async () => true),
    delKey: jest.fn(async () => true),
    publish: jest.fn(async () => undefined),
  };
  const controller = new ScreensController({ client } as any, redis as any, {} as any, {} as any, {} as any, {} as any);
  return { controller, client };
}

async function manifest(h: ReturnType<typeof makeHarness>) {
  const res: any = { statusCode: null, body: undefined, headers: {} };
  res.setHeader = (k: string, v: string) => ((res.headers[k.toLowerCase()] = v), res);
  res.status = (c: number) => ((res.statusCode = c), res);
  res.json = (p: any) => ((res.body = p), res);
  res.send = () => res;
  res.end = () => res;
  const req: any = {
    headers: {
      authorization: `Bearer ${jwt.sign({ sub: 'screen-1', kind: 'device', ep: 0, fp: 'fp-test' }, DEVICE_JWT_SECRET, { expiresIn: '180d' })}`,
    },
    ip: '10.0.0.1',
    socket: { remoteAddress: '10.0.0.1' },
    user: { id: 'screen-1', sub: 'screen-1', kind: 'device' },
  };
  await h.controller.getManifest('screen-1', req, res);
  return res.body;
}

let warn: jest.SpyInstance;
beforeEach(() => {
  resetManifestCacheForTests();
  resetEmergencyRevForTests();
  invalidateDeviceCredentialCache();
  clearDisplayManifestCache();
  invalidateAncestorTenantIds();
  warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => warn.mockRestore());

const text = (m: any) => JSON.stringify(m);

describe('a per-screen alert row raised by an organisation the screen no longer belongs to', () => {
  it('is not an alert on this screen while its own organisation is quiet', async () => {
    const m = await manifest(
      makeHarness({
        screenTenantId: ORG_B,
        tenants: [tenantRow(ORG_A), tenantRow(ORG_B)],
        override: alertRow(ORG_A, { playlistId: A_BOARD }),
      }),
    );
    expect(m.isEmergency).not.toBe(true);
    expect(text(m)).not.toContain(A_BOARD);
    expect(text(m)).not.toContain(`cdn.invalid/${ORG_A}`);
  });

  it("gives way to the screen's own organisation's alert, type and board", async () => {
    const m = await manifest(
      makeHarness({
        screenTenantId: ORG_B,
        tenants: [tenantRow(ORG_A), tenantRow(ORG_B, { ...IN_ALERT, emergencyPlaylistId: B_BOARD })],
        override: alertRow(ORG_A, { playlistId: A_BOARD }),
      }),
    );
    expect(m.isEmergency).toBe(true);
    expect(m.emergencyType).toBe('MEDICAL');
    expect(m.playlists.map((p: any) => p.id)).toEqual([B_BOARD]);
    expect(text(m)).not.toContain(A_BOARD);
  });
});

describe("a per-screen column that names another organisation's board", () => {
  const screenWithAColumn = { emergencyMedicalPlaylistId: A_BOARD };

  it("is answered with the screen's own organisation's alert board", async () => {
    const m = await manifest(
      makeHarness({
        screenTenantId: ORG_B,
        tenants: [
          tenantRow(ORG_A),
          tenantRow(ORG_B, { ...IN_ALERT, locationBasedEmergencyEnabled: true, emergencyPlaylistId: B_BOARD }),
        ],
        screen: screenWithAColumn,
      }),
    );
    expect(m.isEmergency).toBe(true);
    expect(m.playlists.map((p: any) => p.id)).toEqual([B_BOARD]);
    expect(text(m)).not.toContain(`cdn.invalid/${ORG_A}`);
  });

  it('is answered with the system alert board when the organisation has none of its own: still an alert, never blank', async () => {
    const m = await manifest(
      makeHarness({
        screenTenantId: ORG_B,
        tenants: [tenantRow(ORG_A), tenantRow(ORG_B, { ...IN_ALERT, locationBasedEmergencyEnabled: true })],
        screen: screenWithAColumn,
      }),
    );
    expect(m.isEmergency).toBe(true);
    expect(m.emergencyType).toBe('MEDICAL');
    expect(m.playlists).toHaveLength(1);
    expect(m.playlists[0].id).toBe('DEFAULT_EMERGENCY');
    expect(text(m)).not.toContain(A_BOARD);
    expect(text(m)).not.toContain(`cdn.invalid/${ORG_A}`);
  });
});

describe('content of the screen\'s own organisation, and of one above it, is served as before', () => {
  it('its own per-screen alert row and board', async () => {
    const m = await manifest(
      makeHarness({
        screenTenantId: ORG_B,
        tenants: [tenantRow(ORG_B)],
        override: alertRow(ORG_B, { playlistId: B_BOARD }),
      }),
    );
    expect(m.isEmergency).toBe(true);
    expect(m.emergencyType).toBe('LOCKDOWN');
    expect(m.playlists.map((p: any) => p.id)).toEqual([B_BOARD]);
  });

  it("a school's screen under a per-screen alert row and a board that belong to its district", async () => {
    const h = makeHarness({
      screenTenantId: SCHOOL,
      tenants: [tenantRow(DISTRICT), tenantRow(SCHOOL, { parentId: DISTRICT })],
      override: alertRow(DISTRICT, { playlistId: DISTRICT_BOARD }),
    });
    const m = await manifest(h);
    expect(m.isEmergency).toBe(true);
    expect(m.emergencyType).toBe('LOCKDOWN');
    expect(m.playlists.map((p: any) => p.id)).toEqual([DISTRICT_BOARD]);
  });

  it("a school in its own alert whose alert board belongs to its district", async () => {
    const m = await manifest(
      makeHarness({
        screenTenantId: SCHOOL,
        tenants: [
          tenantRow(DISTRICT),
          tenantRow(SCHOOL, { parentId: DISTRICT, ...IN_ALERT, emergencyPlaylistId: DISTRICT_BOARD }),
        ],
      }),
    );
    expect(m.isEmergency).toBe(true);
    expect(m.playlists.map((p: any) => p.id)).toEqual([DISTRICT_BOARD]);
  });

  it("a district's screen does not take a row raised by one of its schools", async () => {
    const m = await manifest(
      makeHarness({
        screenTenantId: DISTRICT,
        tenants: [tenantRow(DISTRICT), tenantRow(SCHOOL, { parentId: DISTRICT })],
        override: alertRow(SCHOOL),
      }),
    );
    expect(m.isEmergency).not.toBe(true);
  });
});

describe('when the ownership check cannot run, the alert stays', () => {
  it('keeps a per-screen alert row and its board when the organisation tree cannot be read', async () => {
    const m = await manifest(
      makeHarness({
        screenTenantId: ORG_B,
        tenants: [tenantRow(ORG_A), tenantRow(ORG_B)],
        override: alertRow(ORG_A, { playlistId: A_BOARD }),
        parentReadFails: true,
      }),
    );
    expect(m.isEmergency).toBe(true);
    expect(m.emergencyType).toBe('LOCKDOWN');
    expect(m.playlists.map((p: any) => p.id)).toEqual([A_BOARD]);
  });
});

describe('cost: the check reads nothing extra for a screen showing its own content', () => {
  it('no organisation-tree read on an own-organisation alert', async () => {
    const h = makeHarness({
      screenTenantId: ORG_B,
      tenants: [tenantRow(ORG_B, { ...IN_ALERT, emergencyPlaylistId: B_BOARD })],
      override: alertRow(ORG_B, { playlistId: B_BOARD }),
    });
    await manifest(h);
    const parentOnlyReads = h.client.tenant.findUnique.mock.calls.filter((c: any[]) => {
      const keys = Object.keys(c[0]?.select ?? {});
      return keys.length === 1 && keys[0] === 'parentId';
    });
    expect(parentOnlyReads).toHaveLength(0);
    expect(h.client.playlist.findUnique).toHaveBeenCalledTimes(1);
  });
});
