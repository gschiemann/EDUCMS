/**
 * THE INVARIANT (2026-09-26): every path that makes a Schedule row active goes
 * through MediaPublicationService.prepare first.
 *
 * POST /schedules and the approval path already did. The three doors here did
 * not — "Play everywhere" (PUT /playlists/:id/active), the per-screen switch
 * (PUT /playlists/:id/screens/:screenId/active) and the fleet publish
 * (PlaylistDistributionService) switched rules straight on, so a paused 1080p
 * screen was handed the 4K original again. The product rule behind all of it
 * (Greg, 2026-09-26): renditions exist only so a 1080p SCREEN gets its
 * right-sized file; a bigger screen never plays a lower-resolution stand-in.
 *
 * These drive the REAL controller / service AND the REAL MediaPublicationService
 * (its sweep included) over one in-memory database with real filter semantics,
 * so each door is proven three ways: the rule is HELD (pending, not active, a
 * copy queued), the SWEEP activates it once the copy exists, and the refusals
 * that already existed still hold. Asserting mock call shapes would not have
 * caught a door that skipped the gate — this asserts what the screens get.
 */
import 'reflect-metadata';
import { HttpException } from '@nestjs/common';
import { PlaylistsController } from './playlists.controller';
import { PlaylistDistributionService } from './playlist-distribution.service';
import { MediaPublicationService } from '../schedules/media-publication.service';
import { MediaOptimizationService } from '../storage/media-optimization.service';

type Row = Record<string, any>;

const PUBLIC = 'https://example.com/storage/v1/object/public/assets/';
const T1 = 't1';
const CHILD = 'c1';
const req = { user: { id: 'u1', tenantId: T1 } };

/** Prisma-shaped filter: equality, {not}, {in}, {notIn}, {contains}, OR, AND, and the one relation filter used here. */
function matches(row: Row, where: Row | undefined): boolean {
  if (!where) return true;
  return Object.entries(where).every(([k, v]) => {
    if (k === 'OR') return (v as Row[]).some((w) => matches(row, w));
    if (k === 'AND') return (v as Row[]).every((w) => matches(row, w));
    if (k === 'tenant') return row.tenantParentId === (v as Row).parentId;
    if (v && typeof v === 'object' && !(v instanceof Date)) {
      if ('not' in v) return row[k] !== v.not;
      if ('in' in v) return (v.in as any[]).includes(row[k]);
      if ('notIn' in v) return !(v.notIn as any[]).includes(row[k]);
      if ('contains' in v) return String(row[k] ?? '').includes(v.contains);
    }
    return (row[k] ?? null) === (v ?? null);
  });
}

let seq = 0;
const rule = (over: Row): Row => ({
  id: `r${++seq}`,
  tenantId: T1,
  playlistId: 'P',
  screenId: null,
  screenGroupId: null,
  startTime: new Date('2026-09-01T00:00:00Z'),
  endTime: null,
  daysOfWeek: null,
  timeStart: null,
  timeEnd: null,
  priority: 0,
  mode: 'replace',
  mutedOverride: null,
  isActive: false,
  pendingMedia: false,
  pendingMediaError: null,
  ...over,
});

const V4K = {
  id: 'v4k', tenantId: T1, mimeType: 'video/mp4', fileUrl: `${PUBLIC}${T1}/4k.mp4`, fileSize: 141_000_000,
  fileHash: 'c'.repeat(64), processingMeta: { processedDimensions: { w: 3840, h: 2160 } } as Row | null,
  status: 'PUBLISHED',
};
const RENDITION = { url: `${PUBLIC}${T1}/optimized/renditions/1080.mp4`, sha256: 'a'.repeat(64), size: 40_000_000 };

interface World {
  schedules: Row[];
  screens: Row[];
  groups: Row[];
  playlists: Row[];
  items: Row[];
  assets: Row[];
  jobs: Row[];
  audit: Row[];
  submissions: Row[];
  tenants: Row[];
}

function makeWorld(opts: { schedules?: Row[]; assets?: Row[]; playlists?: Row[]; items?: Row[]; screens?: Row[] } = {}): World {
  return {
    schedules: (opts.schedules ?? []).map((s) => ({ ...s })),
    screens: opts.screens ?? [
      { id: 'lcd', tenantId: T1, name: 'Lobby LCD', resolution: '1920x1080', screenGroupId: null },
      { id: 'wall', tenantId: T1, name: '4K wall', resolution: '3840x2160', screenGroupId: null },
      { id: 'g1', tenantId: T1, name: 'Hall 1', resolution: '1920 x 1080', screenGroupId: 'G' },
      { id: 'g2', tenantId: T1, name: 'Hall 2', resolution: '3840x2160', screenGroupId: 'G' },
      { id: 'c-lcd', tenantId: CHILD, name: 'Store LCD', resolution: '1920x1080', screenGroupId: null },
      { id: 'c-wall', tenantId: CHILD, name: 'Store wall', resolution: '3840x2160', screenGroupId: null },
    ],
    groups: [{ id: 'G', tenantId: T1, name: 'Hallway' }],
    playlists: opts.playlists ?? [
      { id: 'P', tenantId: T1, name: 'Promo 4K', isProtected: false, protectedKind: null, sourcePlaylistId: null, templateId: null, template: null },
    ],
    items: opts.items ?? [{ id: 'i1', playlistId: 'P', assetId: 'v4k', sequenceOrder: 0, durationMs: 10_000 }],
    assets: (opts.assets ?? [V4K]).map((a) => ({ ...a, processingMeta: a.processingMeta ? { ...a.processingMeta } : a.processingMeta })),
    jobs: [],
    audit: [],
    submissions: [],
    tenants: [{ id: CHILD, name: 'Store 1', parentId: T1, archivedAt: null }, { id: T1, name: 'HQ', parentId: null, archivedAt: null }],
  };
}

function makeClient(w: World) {
  const withRelations = (s: Row, include?: Row) => {
    if (!include) return { ...s };
    const out: Row = { ...s };
    if (include.playlist) {
      const p = w.playlists.find((x) => x.id === s.playlistId);
      out.playlist = p ? { ...p, items: w.items.filter((i) => i.playlistId === p.id).map((i) => ({ ...i, asset: w.assets.find((a) => a.id === i.assetId) })) } : null;
    }
    if (include.screen) out.screen = w.screens.find((x) => x.id === s.screenId) ?? null;
    if (include.screenGroup) {
      const g = w.groups.find((x) => x.id === s.screenGroupId);
      out.screenGroup = g ? { ...g, screens: w.screens.filter((x) => x.screenGroupId === g.id) } : null;
    }
    return out;
  };
  const client: any = {
    playlist: {
      findFirst: jest.fn(async ({ where, include }: any) => {
        const p = w.playlists.find((x) => matches(x, where));
        if (!p) return null;
        return include?.items
          ? { ...p, items: w.items.filter((i) => i.playlistId === p.id).map((i) => ({ ...i, asset: w.assets.find((a) => a.id === i.assetId) })) }
          : { ...p };
      }),
      findMany: jest.fn(async ({ where }: any) => w.playlists.filter((x) => matches(x, where)).map((x) => ({ ...x }))),
      create: jest.fn(async ({ data }: any) => {
        const items = data.items?.create ?? [];
        const created = { id: `pl${++seq}`, ...data, items: undefined };
        delete created.items;
        w.playlists.push(created);
        for (const it of items) w.items.push({ id: `i${++seq}`, playlistId: created.id, ...it });
        return { id: created.id };
      }),
      update: jest.fn(async ({ where, data }: any) => {
        const p = w.playlists.find((x) => matches(x, where));
        if (!p) throw new Error('playlist not found');
        const items = data.items?.create ?? [];
        for (const it of items) w.items.push({ id: `i${++seq}`, playlistId: p.id, ...it });
        return { ...p };
      }),
    },
    playlistItem: {
      deleteMany: jest.fn(async ({ where }: any) => {
        const before = w.items.length;
        for (let i = w.items.length - 1; i >= 0; i--) if (matches(w.items[i], where)) w.items.splice(i, 1);
        return { count: before - w.items.length };
      }),
    },
    tenant: {
      findMany: jest.fn(async ({ where }: any) => w.tenants.filter((x) => matches(x, where)).map((x) => ({ id: x.id, name: x.name }))),
      findUnique: jest.fn(async ({ where }: any) => w.tenants.find((x) => x.id === where.id) ?? null),
    },
    screen: {
      findFirst: jest.fn(async ({ where }: any) => w.screens.find((s) => matches(s, where)) ?? null),
      findMany: jest.fn(async ({ where }: any) => w.screens.filter((s) => matches(s, where)).map((s) => ({ ...s }))),
    },
    screenGroup: { findFirst: jest.fn(async ({ where }: any) => w.groups.find((g) => matches(g, where)) ?? null) },
    submission: {
      findFirst: jest.fn(async ({ where }: any) => w.submissions.find((s) => matches(s, where)) ?? null),
      findMany: jest.fn(async ({ where }: any) => w.submissions.filter((s) => matches(s, where)).map((s) => ({ ...s }))),
    },
    asset: {
      findFirst: jest.fn(async ({ where }: any) => w.assets.find((a) => matches(a, where)) ?? null),
      findMany: jest.fn(async ({ where }: any) => w.assets.filter((a) => matches(a, where)).map((a) => ({ ...a }))),
      create: jest.fn(async ({ data }: any) => { const a = { id: `a${++seq}`, ...data }; w.assets.push(a); return { id: a.id }; }),
      updateMany: jest.fn(async ({ where, data }: any) => {
        const hits = w.assets.filter((a) => matches(a, where));
        for (const a of hits) Object.assign(a, data);
        return { count: hits.length };
      }),
    },
    schedule: {
      count: jest.fn(async ({ where }: any) => w.schedules.filter((r) => matches(r, where)).length),
      findMany: jest.fn(async ({ where, include, orderBy }: any) => {
        const hits = w.schedules.filter((r) => matches(r, where)).map((r) => withRelations(r, include));
        if (orderBy?.startTime) hits.sort((a, b) => (+new Date(a.startTime) - +new Date(b.startTime)) * (orderBy.startTime === 'asc' ? 1 : -1));
        return hits;
      }),
      findFirst: jest.fn(async ({ where, orderBy }: any) => {
        const hits = w.schedules.filter((r) => matches(r, where));
        if (orderBy) hits.sort((a, b) => b.priority - a.priority || +new Date(b.startTime) - +new Date(a.startTime));
        return hits[0] ? { ...hits[0] } : null;
      }),
      update: jest.fn(async ({ where, data }: any) => {
        const r = w.schedules.find((x) => matches(x, where));
        if (!r) throw new Error(`update: row not found for ${JSON.stringify(where)}`);
        Object.assign(r, data);
        return { ...r };
      }),
      updateMany: jest.fn(async ({ where, data }: any) => {
        const hits = w.schedules.filter((x) => matches(x, where));
        for (const r of hits) Object.assign(r, data);
        return { count: hits.length };
      }),
      create: jest.fn(async ({ data }: any) => {
        const r = rule({ ...data });
        w.schedules.push(r);
        return { ...r };
      }),
      createMany: jest.fn(async ({ data }: any) => {
        for (const d of data) w.schedules.push(rule({ ...d }));
        return { count: data.length };
      }),
      delete: jest.fn(async ({ where }: any) => {
        const i = w.schedules.findIndex((x) => matches(x, where));
        if (i < 0) throw new Error(`delete: row not found for ${JSON.stringify(where)}`);
        return w.schedules.splice(i, 1)[0];
      }),
      deleteMany: jest.fn(async ({ where }: any) => {
        const before = w.schedules.length;
        for (let i = w.schedules.length - 1; i >= 0; i--) if (matches(w.schedules[i], where)) w.schedules.splice(i, 1);
        return { count: before - w.schedules.length };
      }),
    },
    videoTranscodeJob: {
      findMany: jest.fn(async ({ where }: any) => w.jobs.filter((j) => matches(j, where)).map((j) => ({ ...j }))),
      findFirst: jest.fn(async ({ where }: any) => w.jobs.find((j) => matches(j, where)) ?? null),
    },
    auditLog: {
      create: jest.fn(async ({ data }: any) => { w.audit.push(data); return data; }),
      findFirst: jest.fn(async ({ where }: any) => w.audit.find((a) => matches(a, where)) ?? null),
      // `unapprovedDrafts` asks who created a rule: `userRole` stands for the join.
      findMany: jest.fn(async ({ where: { user, ...where } }: any) =>
        w.audit.filter((a) => matches(a, where) && (!user || a.userRole === user.role)).map((a) => ({ ...a }))),
    },
  };
  client.$transaction = jest.fn(async (arg: any) => (typeof arg === 'function' ? arg(client) : Promise.all(arg)));
  return client;
}

function harness(w: World, opts: { queueFails?: boolean; gate?: any } = {}) {
  const client = makeClient(w);
  const prisma = { client, ensurePlaylistMetadataColumns: jest.fn(async () => undefined) } as any;
  // The transcode queue, as the real one behaves: one job per (tenant, asset),
  // a finished job is re-queued on demand.
  const jobs = {
    enqueueForRendition: jest.fn(async ({ tenantId, assetId, sourceUrl }: any) => {
      if (opts.queueFails) return false;
      const existing = w.jobs.find((j) => j.tenantId === tenantId && j.assetId === assetId);
      if (!existing) w.jobs.push({ id: `job${++seq}`, tenantId, assetId, sourceUrl, status: 'queued', reason: null });
      else if (['done', 'skipped', 'failed'].includes(existing.status)) { existing.status = 'queued'; existing.reason = null; }
      return true;
    }),
  };
  const storage = {
    extractPath: (url: string) => (url.startsWith(PUBLIC) ? url.slice(PUBLIC.length) : null),
    publicUrlForPath: (p: string) => `${PUBLIC}${p}`,
    download: jest.fn(), upload: jest.fn().mockResolvedValue('url'), delete: jest.fn(),
  };
  const signer = { signMessage: jest.fn((type: string) => `signed-${type}`) };
  const redis = { publish: jest.fn().mockResolvedValue(undefined) };
  const service = new MediaPublicationService(prisma, jobs as any, redis as any, signer as any, storage as any, new MediaOptimizationService(), undefined, opts.gate);
  (service as any).lastLegacyBackfillAt = Date.now(); // pending publications only; not the 15-minute legacy scan
  const distribution = new PlaylistDistributionService(prisma, service);
  const controller = new PlaylistsController(prisma, redis as any, signer as any, distribution, service);
  const notifySync = jest.fn();
  (controller as any).notifySync = notifySync;
  return { client, service, distribution, controller, jobs, redis, signer, notifySync, w };
}

/** Simulate the encoder finishing: the copy exists on the asset row and the job is terminal. */
function renditionLands(w: World, assetId: string, tenantId = T1) {
  const asset = w.assets.find((a) => a.id === assetId)!;
  asset.processingMeta = { ...(asset.processingMeta ?? {}), renditions: { '1080p': RENDITION } };
  const job = w.jobs.find((j) => j.assetId === assetId && j.tenantId === tenantId);
  if (job) { job.status = 'done'; job.reason = 'rendition-created'; }
}

const byId = (w: World, id: string) => w.schedules.find((r) => r.id === id)!;
const code = async (p: Promise<unknown>) => {
  try { await p; return 'NO THROW'; } catch (e) { return ((e as HttpException).getResponse() as any).code; }
};

beforeEach(() => { seq = 0; });

// ─────────────────────────────────────────────────────────────────────
describe('PUT /playlists/:id/active — "Play everywhere"', () => {
  const parkedFleet = () => [
    rule({ id: 'r-lcd', screenId: 'lcd' }),
    rule({ id: 'r-wall', screenId: 'wall' }),
    rule({ id: 'r-group', screenGroupId: 'G' }),
  ];

  it('holds the rules whose screens need a 1080p copy and switches the rest on', async () => {
    const h = harness(makeWorld({ schedules: parkedFleet() }));
    const res = await h.controller.setActive(req as any, 'P', { active: true } as any);

    // The 4K wall plays its native file NOW; nothing is queued for it.
    expect(byId(h.w, 'r-wall')).toMatchObject({ isActive: true, pendingMedia: false });
    // The 1080p LCD, and the group that CONTAINS a 1080p screen, wait for the copy.
    expect(byId(h.w, 'r-lcd')).toMatchObject({ isActive: false, pendingMedia: true, pendingMediaError: null });
    expect(byId(h.w, 'r-group')).toMatchObject({ isActive: false, pendingMedia: true, pendingMediaError: null });
    // One copy for the one asset, however many rules wait on it.
    expect(h.w.jobs).toEqual([expect.objectContaining({ tenantId: T1, assetId: 'v4k', status: 'queued' })]);
    expect(res).toMatchObject({ count: 1, active: true, heldForPlaybackCopy: 2 });
    // Switched on and playing now: the wall. The two held rules are not named.
    expect((res as any).started).toEqual(['r-wall']);
    const audit = h.w.audit.find((a) => a.action === 'PLAYLIST_SCHEDULES_TOGGLED')!;
    expect(JSON.parse(audit.details)).toMatchObject({ active: true, scheduleCount: 1, heldForPlaybackCopy: 2 });
    expect(h.notifySync).toHaveBeenCalledWith(T1);
  });

  it('the sweep publishes a held rule once its copy exists — displacing what that screen was showing', async () => {
    const h = harness(makeWorld({ schedules: [
      ...parkedFleet(),
      // What the LCD shows meanwhile: another playlist, live. Held rules keep it
      // on glass until the copy is ready, then take over like a fresh publish.
      rule({ id: 'q-lcd', playlistId: 'Q', screenId: 'lcd', isActive: true }),
    ] }));
    await h.controller.setActive(req as any, 'P', { active: true } as any);
    expect(byId(h.w, 'q-lcd').isActive).toBe(true);

    await h.service.sweep();                       // copy not there yet: nothing moves
    expect(byId(h.w, 'r-lcd')).toMatchObject({ isActive: false, pendingMedia: true });
    expect(h.redis.publish).not.toHaveBeenCalled();

    renditionLands(h.w, 'v4k');
    await h.service.sweep();
    expect(byId(h.w, 'r-lcd')).toMatchObject({ isActive: true, pendingMedia: false, pendingMediaError: null });
    expect(byId(h.w, 'r-group')).toMatchObject({ isActive: true, pendingMedia: false });
    expect(byId(h.w, 'q-lcd').isActive).toBe(false);
    expect(h.w.audit.filter((a) => a.action === 'SCHEDULE_MEDIA_READY_PUBLISHED')).toHaveLength(2);
    expect(h.redis.publish).toHaveBeenCalledWith(`tenant:${T1}`, 'signed-SYNC');
  });

  it('a screen that already has the copy is not held at all', async () => {
    const w = makeWorld({ schedules: parkedFleet(), assets: [{ ...V4K, processingMeta: { ...V4K.processingMeta, renditions: { '1080p': RENDITION } } }] });
    const h = harness(w);
    const res = await h.controller.setActive(req as any, 'P', { active: true } as any);
    expect(h.w.schedules.every((r) => r.isActive && !r.pendingMedia)).toBe(true);
    expect(h.w.jobs).toEqual([]);
    expect(res).toMatchObject({ count: 3, heldForPlaybackCopy: 0 });
  });

  it('a 1080p video needs no copy: nothing is held, nothing is queued', async () => {
    const w = makeWorld({ schedules: parkedFleet(), assets: [{ ...V4K, processingMeta: { processedDimensions: { w: 1920, h: 1080 } } }] });
    const h = harness(w);
    await h.controller.setActive(req as any, 'P', { active: true } as any);
    expect(h.w.schedules.every((r) => r.isActive && !r.pendingMedia)).toBe(true);
    expect(h.w.jobs).toEqual([]);
  });

  it('REFUSALS KEPT: no active-true while a copy is pending; a failed copy says so; nothing is written', async () => {
    const h = harness(makeWorld({ schedules: parkedFleet() }));
    await h.controller.setActive(req as any, 'P', { active: true } as any);
    const snapshot = JSON.stringify(h.w.schedules);
    expect(await code(h.controller.setActive(req as any, 'P', { active: true } as any))).toBe('PLAYBACK_COPY_PENDING');
    expect(JSON.stringify(h.w.schedules)).toBe(snapshot);

    byId(h.w, 'r-lcd').pendingMediaError = 'A playback copy could not be prepared. Retry publishing this playlist.';
    expect(await code(h.controller.setActive(req as any, 'P', { active: true } as any))).toBe('PLAYBACK_COPY_FAILED');
  });

  it('turning the playlist off cancels the pending publish — the sweep never revives it', async () => {
    const h = harness(makeWorld({ schedules: parkedFleet() }));
    await h.controller.setActive(req as any, 'P', { active: true } as any);
    await h.controller.setActive(req as any, 'P', { active: false } as any);
    expect(h.w.schedules.every((r) => !r.isActive && !r.pendingMedia && r.pendingMediaError === null)).toBe(true);
    renditionLands(h.w, 'v4k');
    await h.service.sweep();
    expect(h.w.schedules.every((r) => !r.isActive)).toBe(true);
    expect(h.redis.publish).not.toHaveBeenCalled();
  });

  it('a copy that cannot be queued refuses the whole request and changes nothing', async () => {
    const h = harness(makeWorld({ schedules: parkedFleet() }), { queueFails: true });
    const snapshot = JSON.stringify(h.w.schedules);
    expect(await code(h.controller.setActive(req as any, 'P', { active: true } as any))).toBe('VIDEO_PLAYBACK_COPY_QUEUE_FAILED');
    expect(JSON.stringify(h.w.schedules)).toBe(snapshot);
    expect(h.w.audit).toHaveLength(0);
  });

  describe('the cascade to fleet copies asks the same question in each location', () => {
    const childWorld = (ownerMeta: Row | null = V4K.processingMeta) => makeWorld({
      schedules: [
        rule({ id: 'r-wall', screenId: 'wall' }),
        rule({ id: 'cr-lcd', tenantId: CHILD, playlistId: 'CP', screenId: 'c-lcd' }),
        rule({ id: 'cr-wall', tenantId: CHILD, playlistId: 'CP', screenId: 'c-wall' }),
      ],
      playlists: [
        { id: 'P', tenantId: T1, name: 'Promo 4K', isProtected: false, sourcePlaylistId: null },
        { id: 'CP', tenantId: CHILD, tenantParentId: T1, name: 'Promo 4K', isProtected: false, sourcePlaylistId: 'P' },
      ],
      items: [
        { id: 'i1', playlistId: 'P', assetId: 'v4k' },
        { id: 'i2', playlistId: 'CP', assetId: 'cv' },
      ],
      assets: [
        { ...V4K, processingMeta: ownerMeta },
        // The child's copy: the same file, no facts of its own (ensureChildAsset never copied any).
        { ...V4K, id: 'cv', tenantId: CHILD, processingMeta: null },
      ],
    });

    it('holds the child\'s 1080p screen with a copy queued IN THE CHILD, and starts its 4K screen', async () => {
      const h = harness(childWorld());
      const res = await h.controller.setActive(req as any, 'P', { active: true } as any);
      expect(byId(h.w, 'cr-wall')).toMatchObject({ isActive: true, pendingMedia: false });
      expect(byId(h.w, 'cr-lcd')).toMatchObject({ isActive: false, pendingMedia: true });
      expect(h.w.jobs).toEqual([expect.objectContaining({ tenantId: CHILD, assetId: 'cv', status: 'queued' })]);
      expect(res).toMatchObject({ cascadedLocations: 1, cascadedSchedules: 1, cascadedHeldForPlaybackCopy: 1 });
      expect(h.notifySync).toHaveBeenCalledWith(CHILD);

      renditionLands(h.w, 'cv', CHILD);
      await h.service.sweep();
      expect(byId(h.w, 'cr-lcd')).toMatchObject({ isActive: true, pendingMedia: false });
      expect(h.redis.publish).toHaveBeenCalledWith(`tenant:${CHILD}`, 'signed-SYNC');
    });

    it('adopts the owner\'s copy when HQ already has one — the child needs no job and starts now', async () => {
      const h = harness(childWorld({ ...V4K.processingMeta, renditions: { '1080p': RENDITION } }));
      await h.controller.setActive(req as any, 'P', { active: true } as any);
      expect(byId(h.w, 'cr-lcd')).toMatchObject({ isActive: true, pendingMedia: false });
      expect(h.w.jobs).toEqual([]);
      expect(h.w.assets.find((a) => a.id === 'cv')!.processingMeta.renditions['1080p']).toEqual(RENDITION);
    });

    it('turning off cancels the child\'s pending publish too', async () => {
      const h = harness(childWorld());
      await h.controller.setActive(req as any, 'P', { active: true } as any);
      await h.controller.setActive(req as any, 'P', { active: false } as any);
      expect(byId(h.w, 'cr-lcd')).toMatchObject({ isActive: false, pendingMedia: false });
    });
  });
});

// ─────────────────────────────────────────────────────────────────────
describe('"Play" never wakes an Editor\'s draft nobody approved (2026-12-26)', () => {
  // The files are small pictures: nothing waits for a copy, only approval decides.
  const PHOTO = { id: 'photo', tenantId: T1, mimeType: 'image/jpeg', fileUrl: `${PUBLIC}${T1}/a.jpg`, fileSize: 1000, fileHash: 'd'.repeat(64), processingMeta: null, status: 'PUBLISHED' };
  const world = (schedules: Row[]) => {
    const w = makeWorld({ schedules, assets: [PHOTO], items: [{ id: 'i1', playlistId: 'P', assetId: 'photo', sequenceOrder: 0, durationMs: 8000 }] });
    return w;
  };
  const byEditor = (w: World, id: string, tenantId = T1) =>
    w.audit.push({ tenantId, action: 'SCHEDULE_CREATED', targetId: id, userRole: 'CONTRIBUTOR' });

  it.each([
    ['waiting for review', 'PENDING'],
    ['rejected', 'REJECTED'],
  ])('a draft %s is the only parked rule: 409 SCHEDULE_PENDING_REVIEW, nothing written', async (_n, status) => {
    const h = harness(world([rule({ id: 'draft', screenId: 'wall' })]));
    h.w.submissions.push({ id: 's1', tenantId: T1, status, scheduleIds: 'draft' });
    const before = JSON.stringify(h.w.schedules);
    expect(await code(h.controller.setActive(req as any, 'P', { active: true } as any))).toBe('SCHEDULE_PENDING_REVIEW');
    expect(JSON.stringify(h.w.schedules)).toBe(before);
    expect(h.w.audit.filter((a) => a.action === 'PLAYLIST_SCHEDULES_TOGGLED')).toHaveLength(0);
  });

  it('a draft that was never sent (the request failed after the save) stays off too', async () => {
    const h = harness(world([rule({ id: 'draft', screenId: 'wall' })]));
    byEditor(h.w, 'draft');
    expect(await code(h.controller.setActive(req as any, 'P', { active: true } as any))).toBe('SCHEDULE_PENDING_REVIEW');
    expect(byId(h.w, 'draft').isActive).toBe(false);
  });

  it('the administrator\'s own parked rule goes on, the draft beside it stays exactly as it was', async () => {
    const start = new Date('2026-09-01T00:00:00Z');
    const h = harness(world([rule({ id: 'mine', screenId: 'wall' }), rule({ id: 'draft', screenId: 'g2', startTime: start })]));
    h.w.submissions.push({ id: 's1', tenantId: T1, status: 'PENDING', scheduleIds: 'draft' });
    const res = await h.controller.setActive(req as any, 'P', { active: true } as any);
    expect(res).toMatchObject({ count: 1, active: true, waitingForReview: ['draft'] });
    expect(byId(h.w, 'mine').isActive).toBe(true);
    expect(byId(h.w, 'draft')).toMatchObject({ isActive: false, pendingMedia: false, startTime: start });
  });

  it('a rule already plays and only a draft is parked: no refusal, nothing changes, the draft is named', async () => {
    const h = harness(world([rule({ id: 'mine', screenId: 'wall', isActive: true }), rule({ id: 'draft', screenId: 'g2' })]));
    h.w.submissions.push({ id: 's1', tenantId: T1, status: 'REJECTED', scheduleIds: 'draft' });
    const res = await h.controller.setActive(req as any, 'P', { active: true } as any);
    expect(res).toMatchObject({ count: 1, active: true, waitingForReview: ['draft'] });
    expect(byId(h.w, 'draft').isActive).toBe(false);
  });

  it('no draft: the answer has no waitingForReview key at all', async () => {
    const h = harness(world([rule({ id: 'mine', screenId: 'wall' })]));
    expect(await h.controller.setActive(req as any, 'P', { active: true } as any)).not.toHaveProperty('waitingForReview');
  });

  it('an approved draft that was paused later is an ordinary rule: Play switches it on', async () => {
    const h = harness(world([rule({ id: 'was-approved', screenId: 'wall' })]));
    h.w.submissions.push({ id: 's1', tenantId: T1, status: 'APPROVED', scheduleIds: 'was-approved' });
    byEditor(h.w, 'was-approved');
    await h.controller.setActive(req as any, 'P', { active: true } as any);
    expect(byId(h.w, 'was-approved').isActive).toBe(true);
  });

  it("a draft's file never queues a copy and never refuses the Play of the other rules", async () => {
    // The queue is down: preparing the draft's 1080p copy would answer 503.
    const h = harness(makeWorld({ schedules: [rule({ id: 'mine', screenId: 'wall' }), rule({ id: 'draft', screenId: 'lcd' })] }), { queueFails: true });
    h.w.submissions.push({ id: 's1', tenantId: T1, status: 'PENDING', scheduleIds: 'draft' });
    const res: any = await h.controller.setActive(req as any, 'P', { active: true } as any);
    expect(res).toMatchObject({ count: 1, started: ['mine'], waitingForReview: ['draft'] });
    expect(h.jobs.enqueueForRendition).not.toHaveBeenCalled();
    expect(h.w.jobs).toEqual([]);
  });

  it('a rule moved to another screen after its copy was asked for is left alone, and Stop names nothing as started', async () => {
    const h = harness(makeWorld({ schedules: [rule({ id: 'mine', screenId: 'wall' }), rule({ id: 'moved', screenId: 'g2' })] }));
    // Between the read and the transaction another door moves the rule to the 1080p screen.
    const original = h.client.$transaction;
    h.client.$transaction = jest.fn(async (arg: any) => { byId(h.w, 'moved').screenId = 'lcd'; return original(arg); });
    const res: any = await h.controller.setActive(req as any, 'P', { active: true } as any);
    expect(res.started).toEqual(['mine']);
    expect(byId(h.w, 'moved')).toMatchObject({ isActive: false, pendingMedia: false });
    h.client.$transaction = original;
    expect(await h.controller.setActive(req as any, 'P', { active: false } as any)).not.toHaveProperty('started');
  });

  it('a draft that needs a 1080p copy is not held for it: the sweep would switch it on', async () => {
    const h = harness(makeWorld({ schedules: [rule({ id: 'mine', screenId: 'wall' }), rule({ id: 'draft', screenId: 'lcd' })] }));
    h.w.submissions.push({ id: 's1', tenantId: T1, status: 'PENDING', scheduleIds: 'draft' });
    const res = await h.controller.setActive(req as any, 'P', { active: true } as any);
    expect(res).toMatchObject({ count: 1, heldForPlaybackCopy: 0 });
    expect(byId(h.w, 'draft')).toMatchObject({ isActive: false, pendingMedia: false });
  });

  it('the copy at another location: its Editor\'s draft stays off, its other rule goes on, no refusal', async () => {
    const h = harness(world([
      rule({ id: 'mine', screenId: 'wall' }),
      rule({ id: 'c-mine', tenantId: CHILD, playlistId: 'CP', screenId: 'c-wall' }),
      rule({ id: 'c-draft', tenantId: CHILD, playlistId: 'CP', screenId: 'c-wall', timeStart: '17:00', timeEnd: '21:00' }),
    ]));
    h.w.playlists.push({ id: 'CP', tenantId: CHILD, tenantParentId: T1, name: 'Promo copy', isProtected: false, sourcePlaylistId: 'P', templateId: null });
    h.w.assets.push({ ...PHOTO, id: 'c-photo', tenantId: CHILD });
    h.w.items.push({ id: 'ci1', playlistId: 'CP', assetId: 'c-photo', sequenceOrder: 0, durationMs: 8000 });
    h.w.submissions.push({ id: 's2', tenantId: CHILD, status: 'REJECTED', scheduleIds: 'c-draft' });
    const res = await h.controller.setActive(req as any, 'P', { active: true } as any);
    expect(res).toMatchObject({ count: 1, cascadedLocations: 1, cascadedSchedules: 1 });
    expect(res).not.toHaveProperty('waitingForReview'); // another location's drafts are not counted
    expect(byId(h.w, 'c-mine').isActive).toBe(true);
    expect(byId(h.w, 'c-draft').isActive).toBe(false);
  });

  it('Stop still switches everything off, drafts or not', async () => {
    const h = harness(world([rule({ id: 'mine', screenId: 'wall', isActive: true }), rule({ id: 'draft', screenId: 'g2' })]));
    h.w.submissions.push({ id: 's1', tenantId: T1, status: 'PENDING', scheduleIds: 'draft' });
    expect(await h.controller.setActive(req as any, 'P', { active: false } as any)).toMatchObject({ count: 2, active: false });
  });
});

// ─────────────────────────────────────────────────────────────────────
describe('PUT /playlists/:id/screens/:screenId/active — one screen', () => {
  const on = (h: ReturnType<typeof harness>, screenId: string) =>
    h.controller.setScreenActive(req as any, 'P', screenId, { active: true } as any);
  const off = (h: ReturnType<typeof harness>, screenId: string) =>
    h.controller.setScreenActive(req as any, 'P', screenId, { active: false } as any);

  it('holds a 1080p screen\'s own rule for its copy; a 4K screen starts at once', async () => {
    const h = harness(makeWorld({ schedules: [rule({ id: 'r-lcd', screenId: 'lcd' }), rule({ id: 'r-wall', screenId: 'wall' })] }));
    expect(await on(h, 'wall')).toMatchObject({ active: true, heldForPlaybackCopy: false });
    expect(byId(h.w, 'r-wall')).toMatchObject({ isActive: true, pendingMedia: false });
    expect(h.w.jobs).toEqual([]);

    expect(await on(h, 'lcd')).toMatchObject({ active: true, heldForPlaybackCopy: true });
    expect(byId(h.w, 'r-lcd')).toMatchObject({ isActive: false, pendingMedia: true, pendingMediaError: null });
    expect(h.w.jobs).toEqual([expect.objectContaining({ assetId: 'v4k', status: 'queued' })]);
    const audit = h.w.audit.filter((a) => a.action === 'PLAYLIST_SCREEN_TOGGLED').pop()!;
    expect(JSON.parse(audit.details)).toMatchObject({ screenId: 'lcd', active: true, heldForPlaybackCopy: true });

    renditionLands(h.w, 'v4k');
    await h.service.sweep();
    expect(byId(h.w, 'r-lcd')).toMatchObject({ isActive: true, pendingMedia: false });
    expect(h.redis.publish).toHaveBeenCalledWith(`tenant:${T1}`, 'signed-SYNC');
  });

  it('a 1080p member switched on out of a PAUSED group publish gets a held rule of its own; the rest stay off', async () => {
    const h = harness(makeWorld({ schedules: [rule({ id: 'g', screenGroupId: 'G' })] }));
    expect(await on(h, 'g1')).toMatchObject({ groupRulesSplit: 1, heldForPlaybackCopy: true });
    expect(h.w.schedules.find((r) => r.id === 'g')).toBeUndefined();
    const mine = h.w.schedules.filter((r) => r.screenId === 'g1');
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ isActive: false, pendingMedia: true, pendingMediaError: null });
    expect(h.w.schedules.filter((r) => r.screenId === 'g2').every((r) => !r.isActive && !r.pendingMedia)).toBe(true);

    renditionLands(h.w, 'v4k');
    await h.service.sweep();
    expect(h.w.schedules.find((r) => r.screenId === 'g1')).toMatchObject({ isActive: true, pendingMedia: false });
    expect(h.w.schedules.filter((r) => r.screenId === 'g2').every((r) => !r.isActive)).toBe(true);
  });

  it('a 4K member switched on out of a paused group publish starts at once — a bigger screen never waits on a smaller file', async () => {
    const h = harness(makeWorld({ schedules: [rule({ id: 'g', screenGroupId: 'G' })] }));
    expect(await on(h, 'g2')).toMatchObject({ heldForPlaybackCopy: false });
    expect(h.w.schedules.find((r) => r.screenId === 'g2')).toMatchObject({ isActive: true, pendingMedia: false });
    expect(h.w.jobs).toEqual([]);
  });

  describe('refusals are about the rows this press would touch', () => {
    const pendingWorld = () => makeWorld({ schedules: [
      rule({ id: 'r-lcd', screenId: 'lcd', pendingMedia: true }),   // preparing
      rule({ id: 'r-wall', screenId: 'wall' }),                     // parked
      rule({ id: 'r-g1', screenId: 'g1', isActive: true }),         // playing
    ] });

    it('a screen whose copy is preparing cannot be switched on early — the message names the screen', async () => {
      const h = harness(pendingWorld());
      const snapshot = JSON.stringify(h.w.schedules);
      let message = '';
      try { await on(h, 'lcd'); } catch (e) {
        const res = (e as HttpException).getResponse() as any;
        expect(res.code).toBe('PLAYBACK_COPY_PENDING');
        message = res.message;
      }
      expect(message).toContain('Lobby LCD');
      expect(JSON.stringify(h.w.schedules)).toBe(snapshot);
      expect(h.w.audit).toHaveLength(0);
    });

    it('OTHER screens are not locked by it: a 4K screen switches on, a playing screen switches off', async () => {
      const h = harness(pendingWorld());
      expect(await code(on(h, 'wall'))).toBe('NO THROW');
      expect(byId(h.w, 'r-wall').isActive).toBe(true);
      expect(await code(off(h, 'g1'))).toBe('NO THROW');
      expect(byId(h.w, 'r-g1').isActive).toBe(false);
      expect(byId(h.w, 'r-lcd')).toMatchObject({ isActive: false, pendingMedia: true }); // untouched
    });

    it('a member of a group whose rule is preparing cannot be changed — the split would go live ungated', async () => {
      const h = harness(makeWorld({ schedules: [rule({ id: 'g', screenGroupId: 'G', pendingMedia: true })] }));
      const snapshot = JSON.stringify(h.w.schedules);
      expect(await code(on(h, 'g2'))).toBe('PLAYBACK_COPY_PENDING');
      expect(await code(off(h, 'g2'))).toBe('PLAYBACK_COPY_PENDING');
      expect(await code(h.controller.removeScreen(req as any, 'P', 'g2'))).toBe('PLAYBACK_COPY_PENDING');
      expect(JSON.stringify(h.w.schedules)).toBe(snapshot);
    });
  });

  it('switching a preparing screen OFF is the per-screen cancel: the sweep never revives it', async () => {
    const h = harness(makeWorld({ schedules: [rule({ id: 'r-lcd', screenId: 'lcd' }), rule({ id: 'r-wall', screenId: 'wall', isActive: true })] }));
    await on(h, 'lcd');
    expect(byId(h.w, 'r-lcd').pendingMedia).toBe(true);

    expect(await off(h, 'lcd')).toMatchObject({ active: false });
    expect(byId(h.w, 'r-lcd')).toMatchObject({ isActive: false, pendingMedia: false, pendingMediaError: null });
    const audit = h.w.audit.filter((a) => a.action === 'PLAYLIST_SCREEN_TOGGLED').pop()!;
    expect(JSON.parse(audit.details)).toMatchObject({ screenId: 'lcd', active: false, pendingPublishesCancelled: 1 });
    expect(byId(h.w, 'r-wall').isActive).toBe(true); // the wall keeps playing

    renditionLands(h.w, 'v4k');
    await h.service.sweep();
    expect(byId(h.w, 'r-lcd').isActive).toBe(false);
    expect(h.redis.publish).not.toHaveBeenCalled();
  });

  it('removing a preparing screen deletes its held rule', async () => {
    const h = harness(makeWorld({ schedules: [rule({ id: 'r-lcd', screenId: 'lcd' })] }));
    await on(h, 'lcd');
    expect(await h.controller.removeScreen(req as any, 'P', 'lcd')).toMatchObject({ removed: true });
    expect(h.w.schedules.find((r) => r.id === 'r-lcd')).toBeUndefined();
  });

  it('switching a FAILED screen on is a fresh attempt: the error clears and it waits for a new copy', async () => {
    const h = harness(makeWorld({ schedules: [
      rule({ id: 'r-lcd', screenId: 'lcd', pendingMedia: true, pendingMediaError: 'A playback copy could not be prepared. Retry publishing this playlist.' }),
    ] }));
    h.w.jobs.push({ id: 'old', tenantId: T1, assetId: 'v4k', status: 'failed', reason: 'ffmpeg-failed' });
    expect(await on(h, 'lcd')).toMatchObject({ heldForPlaybackCopy: true });
    expect(byId(h.w, 'r-lcd')).toMatchObject({ isActive: false, pendingMedia: true, pendingMediaError: null });
    expect(h.w.jobs[0]).toMatchObject({ status: 'queued', reason: null }); // re-queued, as the real enqueue does
    renditionLands(h.w, 'v4k');
    await h.service.sweep();
    expect(byId(h.w, 'r-lcd')).toMatchObject({ isActive: true, pendingMedia: false });
  });

  it('switching a failed screen on when the copy now exists just starts it', async () => {
    const h = harness(makeWorld({
      schedules: [rule({ id: 'r-lcd', screenId: 'lcd', pendingMedia: true, pendingMediaError: 'failed earlier' })],
      assets: [{ ...V4K, processingMeta: { ...V4K.processingMeta, renditions: { '1080p': RENDITION } } }],
    }));
    expect(await on(h, 'lcd')).toMatchObject({ heldForPlaybackCopy: false });
    expect(byId(h.w, 'r-lcd')).toMatchObject({ isActive: true, pendingMedia: false, pendingMediaError: null });
  });
});

// ─────────────────────────────────────────────────────────────────────
describe('POST /playlists/:id/publish-to-fleet — copies in each location', () => {
  const publish = (h: ReturnType<typeof harness>, screenIds: string[]) =>
    h.distribution.publishToFleet({ parentTenantId: T1, actorUserId: 'u1', sourcePlaylistId: 'P', screenIds });
  const childCopyOf = (w: World, sourceId: string) => w.playlists.find((p) => p.sourcePlaylistId === sourceId)!;
  const childAsset = (w: World) => w.assets.find((a) => a.tenantId === CHILD && a.fileUrl === V4K.fileUrl)!;
  const rowOn = (w: World, screenId: string) => w.schedules.filter((r) => r.screenId === screenId);

  it('holds the location\'s 1080p screen (previous content stays on it) and starts its 4K screen', async () => {
    const h = harness(makeWorld({ schedules: [rule({ id: 'q-store', tenantId: CHILD, playlistId: 'Q', screenId: 'c-lcd', isActive: true })] }));
    const out = await publish(h, ['c-lcd', 'c-wall']);

    expect(out).toMatchObject({ ok: true, totalLocations: 1, screensScheduled: 1, screensPending: 1 });
    expect(out.perLocation[0]).toMatchObject({ tenantId: CHILD, screensScheduled: 1, screensPending: 1, pendingScreenIds: ['c-lcd'], isParent: false });
    const copy = childCopyOf(h.w, 'P');
    expect(rowOn(h.w, 'c-wall')).toEqual([expect.objectContaining({ tenantId: CHILD, playlistId: copy.id, isActive: true, pendingMedia: false })]);
    const heldRows = rowOn(h.w, 'c-lcd').filter((r) => r.playlistId === copy.id);
    expect(heldRows).toEqual([expect.objectContaining({ tenantId: CHILD, isActive: false, pendingMedia: true, pendingMediaError: null })]);
    expect(byId(h.w, 'q-store').isActive).toBe(true);           // NO dark window, nothing displaced yet
    // The copy is queued under the CHILD, for the child's own row of the shared file.
    expect(h.w.jobs).toEqual([expect.objectContaining({ tenantId: CHILD, assetId: childAsset(h.w).id, status: 'queued' })]);
    expect(childAsset(h.w).processingMeta.processedDimensions).toEqual({ w: 3840, h: 2160 }); // adopted from HQ
    const audit = h.w.audit.find((a) => a.action === 'PLAYLIST_FLEET_PUBLISHED')!;
    expect(JSON.parse(audit.details)).toMatchObject({ screenIds: ['c-wall'], heldForPlaybackCopy: ['c-lcd'] });

    renditionLands(h.w, childAsset(h.w).id, CHILD);
    await h.service.sweep();
    expect(rowOn(h.w, 'c-lcd').find((r) => r.playlistId === copy.id)).toMatchObject({ isActive: true, pendingMedia: false });
    expect(byId(h.w, 'q-store').isActive).toBe(false);          // displaced by the sweep, like a fresh publish
    expect(h.redis.publish).toHaveBeenCalledWith(`tenant:${CHILD}`, 'signed-SYNC');
  });

  it('when HQ already has the 1080p copy the location adopts it and every screen starts now', async () => {
    const h = harness(makeWorld({ assets: [{ ...V4K, processingMeta: { ...V4K.processingMeta, renditions: { '1080p': RENDITION } } }] }));
    const out = await publish(h, ['c-lcd', 'c-wall']);
    expect(out).toMatchObject({ screensScheduled: 2, screensPending: 0 });
    expect(h.w.schedules.filter((r) => r.tenantId === CHILD).every((r) => r.isActive && !r.pendingMedia)).toBe(true);
    expect(h.w.jobs).toEqual([]);
    expect(childAsset(h.w).processingMeta.renditions['1080p']).toEqual(RENDITION);
  });

  it('HQ\'s own screens go through the same gate', async () => {
    const h = harness(makeWorld());
    const out = await publish(h, ['lcd', 'wall']);
    expect(out.perLocation[0]).toMatchObject({ isParent: true, playlistId: 'P', screensScheduled: 1, pendingScreenIds: ['lcd'] });
    expect(rowOn(h.w, 'wall')[0]).toMatchObject({ isActive: true });
    expect(rowOn(h.w, 'lcd')[0]).toMatchObject({ isActive: false, pendingMedia: true });
  });

  it('a re-publish while the copy is still preparing replaces the held row and keeps the live one', async () => {
    const h = harness(makeWorld({ schedules: [rule({ id: 'q-store', tenantId: CHILD, playlistId: 'Q', screenId: 'c-lcd', isActive: true })] }));
    await publish(h, ['c-lcd']);
    const first = rowOn(h.w, 'c-lcd').find((r) => r.pendingMedia)!.id;
    await publish(h, ['c-lcd']);
    const held = rowOn(h.w, 'c-lcd').filter((r) => r.pendingMedia);
    expect(held).toHaveLength(1);
    expect(held[0].id).not.toBe(first);
    expect(byId(h.w, 'q-store').isActive).toBe(true);
  });

  it('a copy that cannot be queued is that screen\'s failure, reported honestly — the location still publishes its other screen', async () => {
    const h = harness(makeWorld(), { queueFails: true });
    const out = await publish(h, ['c-lcd', 'c-wall']);
    expect(out.perLocation[0]).toMatchObject({ screensScheduled: 1, screensPending: 0 });
    // The failure NAMES the file (2026-10-05) and says publishing again can work.
    expect(out.perLocation[0].screenFailures).toEqual([expect.objectContaining({ screenId: 'c-lcd', error: expect.stringMatching(/^The 1080p copy of “4k\.mp4” couldn't be made just now\..*publish again/) })]);
    expect(rowOn(h.w, 'c-lcd')).toEqual([]);
    expect(rowOn(h.w, 'c-wall')[0]).toMatchObject({ isActive: true });
  });
});


// ─────────────────────────────────────────────────────────────────────
// Video gate (step 5, 2026-10-12): every door carries the gate's warnings,
// and an enforce refusal writes nothing. The gate itself is unit-tested in
// schedules/playback-gate.service.spec.ts; here it is a stub so each DOOR is
// proven to consult it.
describe('publishing to other locations never copies a file nobody approved (2026-12-26)', () => {
  const publish = (h: ReturnType<typeof harness>, screenIds: string[]) =>
    h.controller.publishToFleet(req as any, 'P', { screenIds });

  it.each(['PENDING_APPROVAL', 'REJECTED'])('a %s file: refused with a sentence, and no copy, playlist or rule is written', async (status) => {
    const h = harness(makeWorld({ assets: [{ ...V4K, status, originalName: 'patio.mp4' }] }));
    const before = JSON.stringify([h.w.assets, h.w.playlists, h.w.schedules, h.w.items]);
    let res: any = null;
    try { await publish(h, ['c-wall', 'wall']); } catch (e) { res = (e as HttpException).getResponse(); expect((e as HttpException).getStatus()).toBe(409); }
    expect(res).toMatchObject({ code: 'PLAYLIST_FILES_NOT_APPROVED', files: [{ assetId: 'v4k', name: 'patio.mp4' }] });
    expect(res.message).toContain('patio.mp4');
    expect(JSON.stringify([h.w.assets, h.w.playlists, h.w.schedules, h.w.items])).toBe(before);
  });

  it('a file rejected while the locations are being copied: that location is refused, nothing is copied there', async () => {
    const h = harness(makeWorld());
    const copy = (h.distribution as any).copyPlaylistIntoChild.bind(h.distribution);
    (h.distribution as any).copyPlaylistIntoChild = async (...args: any[]) => {
      h.w.assets.find((a) => a.id === 'v4k')!.status = 'REJECTED'; // after the check at the start
      return copy(...args);
    };
    let message = '';
    try { await publish(h, ['c-wall']); } catch (e) { message = (e as Error).message; }
    expect(message).toContain('Store 1');
    expect(message).toContain('no longer approved');
    expect(h.w.assets.filter((a) => a.tenantId === CHILD)).toEqual([]);
    expect(h.w.playlists.filter((p) => p.tenantId === CHILD)).toEqual([]);
    expect(h.w.schedules.filter((r) => r.tenantId === CHILD)).toEqual([]);
  });

  it('approved files copy and play at the location exactly as before', async () => {
    const h = harness(makeWorld());
    const res = await publish(h, ['c-wall']);
    expect(res).toMatchObject({ ok: true, screensScheduled: 1 });
    expect(h.w.assets.find((a) => a.tenantId === CHILD)).toMatchObject({ status: 'PUBLISHED', fileUrl: V4K.fileUrl });
  });
});

describe('the video gate rides every playlist door', () => {
  const W = (screenId: string) => ({
    code: 'VIDEO_MAY_STUTTER', reason: 'capability', assetId: 'v4k', file: 'Promo 4K', screens: [{ id: screenId, name: screenId }], hasLighterCopy: true, message: 'm',
  });
  const warnGate = () => ({
    evaluate: jest.fn(async (_t: string, _p: string, screenId: string | null, groupId: string | null) => ({
      mode: 'warn', warnings: [W(screenId ?? groupId ?? '?')], copyWanted: [],
    })),
  });
  const refuseGate = () => ({
    evaluate: jest.fn(async () => { throw new HttpException({ code: 'VIDEO_SCREEN_CANNOT_PLAY' }, 422); }),
  });

  it('Play everywhere: warnings for every rule switched on, merged per file', async () => {
    const gate = warnGate();
    const h = harness(makeWorld({ schedules: [rule({ id: 'r-wall', screenId: 'wall' }), rule({ id: 'r-g', screenGroupId: 'G' })] }), { gate });
    const res: any = await h.controller.setActive(req as any, 'P', { active: true } as any);
    expect(gate.evaluate).toHaveBeenCalledTimes(2);
    expect(res.playbackWarnings).toHaveLength(1);
    expect(res.playbackWarnings[0].screens.map((x: any) => x.id)).toEqual(['wall', 'G']);
    expect(byId(h.w, 'r-wall').isActive).toBe(true); // warn never blocks
  });

  it('per-screen switch: the warning rides the response; the screen still starts', async () => {
    const h = harness(makeWorld({ schedules: [rule({ id: 'r-wall', screenId: 'wall' })] }), { gate: warnGate() });
    const res: any = await h.controller.setScreenActive(req as any, 'P', 'wall', { active: true } as any);
    expect(res.playbackWarnings).toEqual([expect.objectContaining({ assetId: 'v4k', screens: [{ id: 'wall', name: 'wall' }] })]);
    expect(byId(h.w, 'r-wall').isActive).toBe(true);
  });

  it('no warning: the response has no playbackWarnings field at all (unchanged shape)', async () => {
    const gate = { evaluate: jest.fn(async () => ({ mode: 'warn', warnings: [], copyWanted: [] })) };
    const h = harness(makeWorld({ schedules: [rule({ id: 'r-wall', screenId: 'wall' })] }), { gate });
    const res: any = await h.controller.setActive(req as any, 'P', { active: true } as any);
    expect('playbackWarnings' in res).toBe(false);
  });

  it('enforce refusal on Play everywhere and on the per-screen switch writes nothing', async () => {
    const h = harness(makeWorld({ schedules: [rule({ id: 'r-wall', screenId: 'wall' })] }), { gate: refuseGate() });
    expect(await code(h.controller.setActive(req as any, 'P', { active: true } as any))).toBe('VIDEO_SCREEN_CANNOT_PLAY');
    expect(byId(h.w, 'r-wall')).toMatchObject({ isActive: false, pendingMedia: false });
    expect(await code(h.controller.setScreenActive(req as any, 'P', 'wall', { active: true } as any))).toBe('VIDEO_SCREEN_CANNOT_PLAY');
    expect(byId(h.w, 'r-wall')).toMatchObject({ isActive: false, pendingMedia: false });
    expect(h.w.jobs).toEqual([]);
  });
});
