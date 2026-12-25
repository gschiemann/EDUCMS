/**
 * The organisation's colours on a screen (2026-12-25).
 *
 * The template editor's "Brand primary" / "Brand accent" buttons store
 * `var(--brand-primary)` and `var(--brand-accent)`. The dashboard sets those
 * variables; a screen was handed nothing to set them from, so every branded
 * template played in the player's own default colours. The manifest now carries
 * the palette. Pinned here against the REAL manifest handler and the REAL
 * Prisma cache hook:
 *
 *   1. `brandPalette` is there for content that holds a template (a template
 *      playlist, a template slide) and nowhere else, so no other screen's
 *      payload or ETag moves;
 *   2. it is this screen's organisation only, colours only;
 *   3. it is a stable value: an unchanged poll is a 304 that reads nothing;
 *   4. a branding write reaches the screen on its next poll, and does not
 *      restart what is playing (`contentRev` stays);
 *   5. a template with a brand of its own carries that one; a copy of the
 *      organisation's brand on a template is not a brand of its own;
 *   6. the alert manifest never carries it.
 */
import * as jwt from 'jsonwebtoken';
import { ScreensController } from './screens.controller';
import {
  currentManifestContentRev,
  getManifestCache,
  resetManifestCacheForTests,
} from './manifest-hot-cache';
import { resetEmergencyRevForTests } from './emergency-rev';
import { invalidateDeviceCredentialCache, setDeviceCredentialSharedStore } from './device-auth';
import { clearDisplayManifestCache } from '../display/display-manifest';
import { PrismaService } from '../prisma/prisma.service';

jest.mock('../security/required-secret', () => ({
  requireSecret: (_name: string, opts?: { devFallback?: string }) =>
    opts?.devFallback ?? 'test_secret_32_chars_padded_here_ok',
}));

const DEVICE_JWT_SECRET = 'dev_only_device_jwt_secret_CHANGE_ME';
const TENANT = 'tenant-tpl';
const SCREEN = 'screen-lobby';
const SUPA = 'https://example.supabase.co/storage/v1/object/public/assets/';
const HASH = (c: string) => c.repeat(64).slice(0, 64);

let nowMs = 1_790_000_000_000;
beforeAll(() => {
  jest.spyOn(Date, 'now').mockImplementation(() => nowMs);
});
afterAll(() => {
  jest.restoreAllMocks();
});

type Row = Record<string, any>;

function asset(id: string, over: Row = {}): Row {
  return {
    id,
    tenantId: TENANT,
    fileUrl: `${SUPA}${TENANT}/${id}.png`,
    mimeType: 'image/png',
    fileSize: 1_000_000,
    fileHash: HASH('a'),
    status: 'PUBLISHED',
    processingMeta: null,
    ...over,
  };
}

interface World {
  assets: Record<string, Row>;
  templates: Record<string, Row>;
  /** Normal schedules: one playlist each; an entry `tpl:<id>` is a template slide. */
  playlists: Array<{ id: string; name: string; assetIds: string[]; template?: string; sync?: boolean }>;
  emergency?: { playlistId: string; assetIds: string[] };
  /** TenantBranding rows by tenant id. */
  branding?: Record<string, Row>;
}

/**
 * A fake database behind a REAL PrismaService: `onModuleInit` installs the
 * production `$use` mutation hook on it, and the fake routes Asset writes
 * through that hook exactly as Prisma's middleware chain does.
 */
async function makeHarness(world: World, screenOver: Row = {}) {
  let middleware: ((params: any, next: (p: any) => Promise<any>) => Promise<any>) | null = null;
  const viaHook =
    (model: string, action: string, impl: (args: any) => Promise<any>) =>
    (args: any) =>
      middleware ? middleware({ model, action, args }, (p: any) => impl(p.args)) : impl(args);

  const screenRow: Row = {
    id: SCREEN,
    tenantId: TENANT,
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
    ...screenOver,
  };

  const templateRow = (id: string) => JSON.parse(JSON.stringify(world.templates[id]));
  const itemsOf = (assetIds: string[]) =>
    assetIds.map((key, i) =>
      key.startsWith('tpl:')
        ? {
            id: `item-${key.slice(4)}-${i}`,
            assetId: null,
            templateId: key.slice(4),
            durationMs: 15_000,
            sequenceOrder: i,
            transitionType: 'SLIDE_LEFT',
            muted: true,
            asset: null,
            template: templateRow(key.slice(4)),
          }
        : {
            id: `item-${key}`,
            assetId: key,
            templateId: null,
            durationMs: 10_000,
            sequenceOrder: i,
            transitionType: null,
            muted: true,
            // A COPY: the manifest must see the row as it is at read time.
            asset: { ...world.assets[key] },
            template: null,
          });

  const client: Record<string, any> = {
    $use: (fn: any) => {
      middleware = fn;
    },
    $connect: async () => undefined,
    $executeRawUnsafe: async () => 0,
    $transaction: async (arg: any) => (typeof arg === 'function' ? arg(client) : Promise.all(arg)),
    template: {
      update: jest.fn(
        viaHook('Template', 'update', async ({ where, data }: any) => {
          Object.assign(world.templates[where.id], data);
          return world.templates[where.id];
        }),
      ),
    },
    asset: {
      updateMany: jest.fn(
        viaHook('Asset', 'updateMany', async ({ where, data }: any) => {
          const row = world.assets[where.id];
          if (!row || row.tenantId !== where.tenantId) return { count: 0 };
          if (where.fileUrl !== undefined && where.fileUrl !== row.fileUrl) return { count: 0 };
          Object.assign(row, data);
          return { count: 1 };
        }),
      ),
    },
    screen: {
      findUnique: jest.fn(async (args: any) => (args?.where?.id === SCREEN ? screenRow : null)),
      update: jest.fn(async () => ({ id: SCREEN })),
      findMany: jest.fn(async () => []),
    },
    screenGroup: { findUnique: jest.fn(async () => null) },
    tenant: {
      findUnique: jest.fn(async (args: any) => {
        if (args?.select?.emergencyStatus) {
          const active = !!world.emergency;
          return {
            id: TENANT,
            parentId: null,
            archivedAt: null,
            emergencyStatus: active ? 'CRITICAL' : 'INACTIVE',
            emergencyType: active ? 'LOCKDOWN' : null,
            emergencyPlaylistId: world.emergency?.playlistId ?? null,
            emergencyPortraitPlaylistId: null,
            locationBasedEmergencyEnabled: false,
          };
        }
        return { name: 'Riverside', posterStandardW: null, posterStandardH: null };
      }),
    },
    screenEmergencyOverride: { findUnique: jest.fn(async () => null) },
    game: { findFirst: jest.fn(async () => null) },
    playlist: {
      findUnique: jest.fn(async (args: any) =>
        world.emergency && args?.where?.id === world.emergency.playlistId
          ? { id: world.emergency.playlistId, name: 'Lockdown', items: itemsOf(world.emergency.assetIds) }
          : null,
      ),
    },
    schedule: {
      findMany: jest.fn(async () =>
        world.playlists.map((p, i) => ({
          id: `sch-${p.id}`,
          playlistId: p.id,
          screenId: SCREEN,
          screenGroupId: null,
          priority: 0,
          mode: 'replace',
          startTime: new Date(nowMs - 60_000 - i),
          endTime: null,
          daysOfWeek: null,
          timeStart: null,
          timeEnd: null,
          mutedOverride: null,
          playlist: {
            id: p.id,
            name: p.name,
            template: p.template ? templateRow(p.template) : null,
            syncPlayback: !!p.sync,
            items: itemsOf(p.assetIds),
          },
        })),
      ),
      findFirst: jest.fn(async () => null),
    },
    tenantBranding: {
      findUnique: jest.fn(async (args: any) => {
        const row = world.branding?.[args?.where?.tenantId];
        return row ? JSON.parse(JSON.stringify(row)) : null;
      }),
      upsert: jest.fn(
        viaHook('TenantBranding', 'upsert', async ({ where, create, update }: any) => {
          const all = (world.branding ??= {});
          all[where.tenantId] = { ...(all[where.tenantId] ?? create), ...update };
          return all[where.tenantId];
        }),
      ),
      deleteMany: jest.fn(
        viaHook('TenantBranding', 'deleteMany', async ({ where }: any) => {
          const had = !!world.branding?.[where.tenantId];
          if (world.branding) delete world.branding[where.tenantId];
          return { count: had ? 1 : 0 };
        }),
      ),
    },
    displaySchedule: { findMany: jest.fn(async () => []) },
    displayVendorRecipe: { findMany: jest.fn(async () => []) },
    auditLog: { create: jest.fn(async () => ({})) },
  };

  // The PRODUCTION hook, installed by the production lifecycle method. Its
  // 5-second connect guard is a plain setTimeout; unref it so the suite exits.
  const prismaService = new PrismaService();
  (prismaService as any).client = client;
  const realSetTimeout = global.setTimeout;
  const unref = jest.spyOn(global, 'setTimeout').mockImplementation(((fn: any, ms?: number, ...rest: any[]) => {
    const timer = realSetTimeout(fn, ms, ...rest);
    (timer as any).unref?.();
    return timer;
  }) as any);
  try {
    await prismaService.onModuleInit();
  } finally {
    unref.mockRestore();
  }
  expect(middleware).not.toBeNull();

  const redis = {
    isConnected: () => false,
    getString: jest.fn(async () => null),
    setString: jest.fn(async () => true),
    delKey: jest.fn(async () => true),
    publish: jest.fn(async () => undefined),
  };
  const controller = new ScreensController(
    prismaService as any,
    redis as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
  );
  return { controller, client, world };
}

function makeRes() {
  const res: any = { statusCode: null, body: undefined, headers: {} };
  res.setHeader = (k: string, v: string) => {
    res.headers[k.toLowerCase()] = v;
    return res;
  };
  res.status = (c: number) => {
    res.statusCode = c;
    return res;
  };
  res.json = (p: any) => {
    res.body = p;
    return res;
  };
  res.send = () => res;
  res.end = () => res;
  return res;
}

function makeReq(ifNoneMatch?: string) {
  return {
    headers: {
      authorization: `Bearer ${jwt.sign({ sub: SCREEN, kind: 'device', ep: 0, fp: 'fp-test' }, DEVICE_JWT_SECRET, {
        expiresIn: '180d',
      })}`,
      ...(ifNoneMatch ? { 'if-none-match': ifNoneMatch } : {}),
    },
    ip: '10.0.0.1',
    socket: { remoteAddress: '10.0.0.1' },
    user: { id: SCREEN, sub: SCREEN, kind: 'device', tenantId: TENANT },
  } as any;
}

async function poll(h: Awaited<ReturnType<typeof makeHarness>>, ifNoneMatch?: string) {
  const res = makeRes();
  await h.controller.getManifest(SCREEN, makeReq(ifNoneMatch), res as any);
  return res;
}

/** The body with its one per-request field removed, for whole-body comparisons. */
const stable = (body: any) => {
  const { generatedAt: _ts, ...rest } = body;
  return rest;
};

beforeEach(() => {
  nowMs += 3_600_000; // monotonic: TTL caches must never see a rewound clock
  resetManifestCacheForTests();
  resetEmergencyRevForTests();
  clearDisplayManifestCache();
  invalidateDeviceCredentialCache();
  setDeviceCredentialSharedStore(null);
});

function template(id: string, over: Row = {}): Row {
  return {
    id,
    tenantId: TENANT,
    name: `Menu ${id}`,
    screenWidth: 1920,
    screenHeight: 1080,
    bgColor: '#101010',
    bgGradient: null,
    bgImage: null,
    isTouchEnabled: false,
    idleResetMs: null,
    zones: [
      {
        id: `${id}-z1`, name: 'Title', widgetType: 'TEXT', x: 0, y: 0, width: 100, height: 20,
        zIndex: 1, sortOrder: 0, touchAction: null, sceneId: null,
        defaultConfig: JSON.stringify({ content: 'Lunch today' }),
      },
    ],
    scenes: [],
    ...over,
  };
}

/** What Settings > Brand stores: colours plus notes the screen has no use for. */
const PALETTE = {
  primary: '#0b6e4f',
  primaryHover: '#095c42',
  primaryInk: '#ffffff',
  accent: '#f2a900',
  accentInk: '#0f172a',
  ink: '#10231c',
  surface: '#ffffff',
  success: '#16a34a',
  logoBackground: 'tile',
  ramp: { '50': '#eefaf5' },
  contrastReport: { ok: true },
  border: 'red; } body { display: none',
};
const ON_THE_WIRE = {
  primary: '#0b6e4f',
  primaryHover: '#095c42',
  primaryInk: '#ffffff',
  accent: '#f2a900',
  accentInk: '#0f172a',
  ink: '#10231c',
  surface: '#ffffff',
};
const brandedText = (id: string): Row =>
  template(id, {
    zones: [
      {
        id: `${id}-z1`, name: 'Title', widgetType: 'TEXT', x: 0, y: 0, width: 100, height: 20,
        zIndex: 1, sortOrder: 0, touchAction: null, sceneId: null,
        defaultConfig: JSON.stringify({ content: 'Lunch today', color: 'var(--brand-primary)' }),
      },
    ],
  });
const branding = (palette: unknown): Row => ({ tenantId: TENANT, displayName: 'Riverside', palette });

const BOARD: World = {
  assets: { photo: asset('photo') },
  templates: { board: brandedText('board') },
  playlists: [{ id: 'pl', name: 'Board', assetIds: [], template: 'board' }],
  branding: { [TENANT]: branding(PALETTE) },
};
const MIXED: World = {
  assets: { photo: asset('photo') },
  templates: { menu: brandedText('menu') },
  playlists: [{ id: 'pl', name: 'Lobby', assetIds: ['photo', 'tpl:menu'] }],
  branding: { [TENANT]: branding(PALETTE) },
};
const PHOTOS: World = {
  assets: { photo: asset('photo') },
  templates: {},
  playlists: [{ id: 'pl', name: 'Photos', assetIds: ['photo'] }],
  branding: { [TENANT]: branding(PALETTE) },
};
const world = (w: World): World => JSON.parse(JSON.stringify(w));

describe('manifest: the organisation\'s colours for a template', () => {
  it('a template playlist carries the organisation\'s palette: its colours, nothing else', async () => {
    const h = await makeHarness(world(BOARD));
    const res = await poll(h);
    expect(res.statusCode).toBe(200);
    expect(res.body.brandPalette).toEqual(ON_THE_WIRE);
    expect(h.client.tenantBranding.findUnique.mock.calls[0][0]).toEqual({
      where: { tenantId: TENANT },
      select: { palette: true },
    });
  });

  it('a template slide inside a mixed playlist gets it too', async () => {
    const h = await makeHarness(world(MIXED));
    expect((await poll(h)).body.brandPalette).toEqual(ON_THE_WIRE);
  });

  it('content without a template: no key, no extra read, the same payload as an organisation with no brand', async () => {
    const h = await makeHarness(world(PHOTOS));
    const res = await poll(h);
    expect(res.body).not.toHaveProperty('brandPalette');
    expect(h.client.tenantBranding.findUnique).not.toHaveBeenCalled();
  });

  it.each([
    ['no branding row', undefined],
    ['a row with no palette (only a logo was set)', branding(null)],
    ['a palette without a usable primary colour', branding({ primary: 'indigo', accent: '#f2a900' })],
  ])('%s: the key is absent and the payload is the one a screen gets today', async (_name, row) => {
    const w = world(BOARD);
    w.branding = row ? { [TENANT]: row } : {};
    const h = await makeHarness(w);
    const res = await poll(h);
    expect(res.statusCode).toBe(200);
    expect(Object.keys(res.body)).not.toContain('brandPalette');
    // Exactly the branded payload minus the one key (and the hash that covers it).
    const { brandPalette: _palette, hash: _branded, ...rest } = stable((await poll(await makeHarness(world(BOARD)))).body);
    const { hash: _plain, ...plain } = stable(res.body);
    expect(plain).toEqual(rest);
  });

  it('never another organisation\'s: a palette under a different tenant id is not served', async () => {
    const w = world(BOARD);
    w.branding = { 'tenant-other': { ...branding(PALETTE), tenantId: 'tenant-other' } };
    expect((await poll(await makeHarness(w))).body).not.toHaveProperty('brandPalette');
  });

  it('is a stable value: an unchanged poll is a 304 that reads no branding, a rebuild is the same ETag', async () => {
    const h = await makeHarness(world(BOARD));
    const first = await poll(h);
    h.client.tenantBranding.findUnique.mockClear();
    expect((await poll(h, first.headers.etag)).statusCode).toBe(304);
    expect(h.client.tenantBranding.findUnique).not.toHaveBeenCalled();
    resetManifestCacheForTests();
    const rebuilt = await poll(h);
    expect(rebuilt.headers.etag).toBe(first.headers.etag);
    expect(stable(rebuilt.body)).toEqual(stable(first.body));
  });

  it('new colours reach the screen on its next poll and do not restart what is playing', async () => {
    const h = await makeHarness(world(MIXED));
    const first = await poll(h);
    const before = currentManifestContentRev();
    await h.client.tenantBranding.upsert({
      where: { tenantId: TENANT },
      create: branding(PALETTE),
      update: { palette: { ...PALETTE, primary: '#7a1fa2' } },
    });
    expect(currentManifestContentRev()).toBeGreaterThan(before);

    const next = await poll(h, first.headers.etag);
    expect(next.statusCode).toBe(200);
    expect(next.headers.etag).not.toBe(first.headers.etag);
    expect(next.body.brandPalette.primary).toBe('#7a1fa2');
    expect(next.body.playlists).toEqual(first.body.playlists); // same contentRev, same template_rev
  });

  it('resetting the brand takes the colours off the screen on its next poll', async () => {
    const h = await makeHarness(world(BOARD));
    const first = await poll(h);
    await h.client.tenantBranding.deleteMany({ where: { tenantId: TENANT } });
    const next = await poll(h, first.headers.etag);
    expect(next.statusCode).toBe(200);
    expect(next.body).not.toHaveProperty('brandPalette');
  });

  it('a branding read that fails keeps the last colours, never breaks the manifest, and is tried again within a minute, not on every poll', async () => {
    const h = await makeHarness(world(BOARD));
    await poll(h);
    resetManifestCacheForTests();
    const { findUnique } = h.client.tenantBranding;
    findUnique.mockClear();
    findUnique.mockRejectedValue(new Error('pool timeout'));
    const failed = await poll(h);
    expect(failed.statusCode).toBe(200);
    expect(failed.body.brandPalette).toEqual(ON_THE_WIRE);
    await poll(h);
    await poll(h);
    expect(findUnique).toHaveBeenCalledTimes(1);
    const readAgainIn = (getManifestCache(SCREEN)?.boundaryAt ?? Infinity) - Date.now();
    expect(readAgainIn).toBeGreaterThan(0);
    expect(readAgainIn).toBeLessThanOrEqual(60_000);
  });

  it('an alert manifest never carries colours', async () => {
    const w = world(BOARD);
    w.emergency = { playlistId: 'panic', assetIds: ['photo'] };
    const h = await makeHarness(w);
    const res = await poll(h);
    expect(res.body.isEmergency).toBe(true);
    expect(res.body).not.toHaveProperty('brandPalette');
    expect(h.client.tenantBranding.findUnique).not.toHaveBeenCalled();
  });
});

describe('manifest: a template with a brand of its own', () => {
  const OWN = { palette: { primary: '#c2185b', accent: '#00897b' }, displayName: 'Snack bar', stamped: [] };

  it('carries its own colours beside the organisation\'s, in a playlist and as a slide', async () => {
    const board = world(BOARD);
    board.templates.board.brandKit = OWN;
    const pl = (await poll(await makeHarness(board))).body;
    expect(pl.playlists[0].template.brandPalette).toEqual(OWN.palette);
    expect(pl.brandPalette).toEqual(ON_THE_WIRE);

    resetManifestCacheForTests();
    const mixed = world(MIXED);
    mixed.templates.menu.brandKit = OWN;
    const slide = (await poll(await makeHarness(mixed))).body.playlists[0].items[1];
    expect(slide.template.brandPalette).toEqual(OWN.palette);
  });

  it.each([
    ['a copy of the organisation\'s brand', { palette: { primary: '#123456' }, inheritedFrom: 'tenant-branding' }],
    ['a history with no colours', { stamped: [{ displayName: 'Riverside' }] }],
    ['nothing', null],
  ])('%s is not a brand of its own: the template payload is unchanged', async (_name, kit) => {
    const w = world(BOARD);
    w.templates.board.brandKit = kit;
    const res = await poll(await makeHarness(w));
    expect(Object.keys(res.body.playlists[0].template)).toEqual([
      'id', 'name', 'screenWidth', 'screenHeight', 'bgColor', 'bgGradient', 'bgImage',
      'isTouchEnabled', 'idleResetMs', 'zones', 'scenes',
    ]);
  });
});
