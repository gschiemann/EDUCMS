/**
 * Templates mixed into playlists (2026-12-11) — what `GET /screens/:id/manifest`
 * hands a screen for a TEMPLATE SLIDE (PlaylistItem.templateId), pinned
 * against the REAL manifest handler and the REAL Prisma cache hook:
 *
 *   1. the normal-branch query reads a slide (no asset) through its second arm,
 *      with the template's zones + scenes;
 *   2. image → template → video keep their order; the slide carries the
 *      template payload (the same serializer as a template playlist), its
 *      duration and transition, `url: ''`, no hash, no size;
 *   3. a template PLAYLIST's payload keeps its exact keys (no field moved);
 *   4. deterministic: a rebuild of the same content is the same ETag;
 *   5. a template edit busts the hot cache (Template is manifest-fed): new
 *      `template_rev`, new ETag; with no write the poll is a 304.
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

const MIXED: World = {
  assets: {
    photo: asset('photo'),
    clip: asset('clip', { mimeType: 'video/mp4', fileUrl: `${SUPA}${TENANT}/clip.mp4`, fileSize: 2_000_000 }),
  },
  templates: { menu: template('menu') },
  playlists: [{ id: 'pl', name: 'Lobby', assetIds: ['photo', 'tpl:menu', 'clip'] }],
};
const world = (w: World): World => JSON.parse(JSON.stringify(w));

describe('NORMAL manifest: a template slide inside a mixed playlist', () => {
  it('reads template slides with their template (the query carries the second arm)', async () => {
    const h = await makeHarness(world(MIXED));
    await poll(h);
    const args = h.client.schedule.findMany.mock.calls[0][0];
    const items = args.include.playlist.include.items;
    expect(items.where).toEqual({ OR: [{ asset: { status: 'PUBLISHED' } }, { templateId: { not: null } }] });
    expect(items.include.asset).toBe(true);
    expect(items.include.template.include.zones).toEqual({ orderBy: { sortOrder: 'asc' } });
    expect(items.include.template.include.scenes).toEqual({ orderBy: { sortOrder: 'asc' } });
  });

  it('image → template → video, in order; the slide carries the renderable payload and no file', async () => {
    const h = await makeHarness(world(MIXED));
    const res = await poll(h);
    expect(res.statusCode).toBe(200);
    const pl = res.body.playlists[0];
    expect(pl.template).toBeUndefined(); // a mixed playlist is NOT a template takeover
    expect(pl.items.map((i: any) => i.mime_type)).toEqual(['image/png', 'application/x-venueos-template', 'video/mp4']);
    const slide = pl.items[1];
    expect(slide).toMatchObject({
      item_id: 'item-menu-1',
      asset_id: null,
      kind: 'template',
      template_id: 'menu',
      url: '',
      duration_ms: 15_000,
      sequence: 1,
      transition_type: 'SLIDE_LEFT',
    });
    expect(slide.asset_hash).toBeUndefined();
    expect(slide.asset_size).toBeUndefined();
    expect(slide.template_rev).toMatch(/^[0-9a-f]{12}$/);
    expect(slide.template).toEqual({
      id: 'menu',
      name: 'Menu menu',
      screenWidth: 1920,
      screenHeight: 1080,
      bgColor: '#101010',
      bgGradient: null,
      bgImage: null,
      isTouchEnabled: false,
      idleResetMs: undefined,
      zones: [{
        id: 'menu-z1', name: 'Title', widgetType: 'TEXT', x: 0, y: 0, width: 100, height: 20,
        zIndex: 1, sortOrder: 0, touchAction: null, sceneId: null,
        defaultConfig: { content: 'Lunch today' },
      }],
      scenes: [],
    });
    // A slide downloads nothing: totalBytes is the two files only.
    expect(pl.totalBytes).toBe(1_000_000 + 2_000_000);
  });

  it('a template playlist keeps its exact template payload (the shared serializer moved no field)', async () => {
    const h = await makeHarness({
      assets: { photo: asset('photo') },
      templates: { board: template('board', { isTouchEnabled: true, idleResetMs: 30_000 }) },
      playlists: [{ id: 'pl', name: 'Board', assetIds: [], template: 'board' }],
    });
    const res = await poll(h);
    const pl = res.body.playlists[0];
    expect(Object.keys(pl.template)).toEqual([
      'id', 'name', 'screenWidth', 'screenHeight', 'bgColor', 'bgGradient', 'bgImage',
      'isTouchEnabled', 'idleResetMs', 'zones', 'scenes',
    ]);
    expect(Object.keys(pl.template.zones[0])).toEqual([
      'id', 'name', 'widgetType', 'x', 'y', 'width', 'height', 'zIndex', 'sortOrder', 'touchAction', 'sceneId', 'defaultConfig',
    ]);
    expect(pl.template).toMatchObject({ isTouchEnabled: true, idleResetMs: 30_000 });
    expect(pl.items).toEqual([]);
  });

  it('is deterministic: the same content gives the same ETag on a rebuild (no volatile field)', async () => {
    const h = await makeHarness(world(MIXED));
    const first = await poll(h);
    resetManifestCacheForTests();
    const second = await poll(h);
    expect(second.headers.etag).toBe(first.headers.etag);
    expect(stable(second.body)).toEqual(stable(first.body));
  });

  it('a template EDIT busts the cache through the real Prisma hook: new template_rev, new ETag; no edit → 304', async () => {
    const h = await makeHarness(world(MIXED));
    const first = await poll(h);
    const etag = first.headers.etag;
    // Negative control: nothing changed → 304 from the cache.
    expect((await poll(h, etag)).statusCode).toBe(304);
    expect(getManifestCache(SCREEN)).toBeDefined();

    const revBefore = currentManifestContentRev();
    await h.client.template.update({ where: { id: 'menu' }, data: { bgColor: '#ff0000' } });
    expect(currentManifestContentRev()).toBeGreaterThan(revBefore);

    const after = await poll(h, etag);
    expect(after.statusCode).toBe(200);
    expect(after.headers.etag).not.toBe(etag);
    const slide = after.body.playlists[0].items[1];
    expect(slide.template.bgColor).toBe('#ff0000');
    expect(slide.template_rev).not.toBe(first.body.playlists[0].items[1].template_rev);
  });

  it('a sync-locked mixed playlist carries the slide with a fixed duration and no per-request field', async () => {
    const w = world(MIXED);
    w.playlists[0].sync = true;
    const h = await makeHarness(w);
    const a = await poll(h);
    resetManifestCacheForTests();
    const b = await poll(h);
    expect(a.body.playlists[0].items[1].duration_ms).toBe(15_000);
    expect(stable(b.body)).toEqual(stable(a.body));
  });
});
