/**
 * API keys and alert configuration (2026-12-02).
 *
 * `/api/v1/emergency/*` has refused every API key since ACC-06. The routes
 * that decide WHAT an alert shows and WHICH screens it reaches did not: the
 * tenant's alert boards, a screen's own emergency and drill content, the
 * panic-button (GPIO) wiring and relays, floor plans and the screens placed on
 * them, and any playlist or board that is alert content. A key minted for a
 * menu or POS integration (`content:write` / `screens:write`), or an
 * unrestricted one, could write all of them.
 *
 * One case per route: a scoped key that holds the matching family is refused,
 * an unrestricted key is refused, and a signed-in admin still passes the
 * guard. Controls prove ordinary integration writes still work.
 */
import { ForbiddenException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { JwtAuthGuard } from './jwt-auth.guard';
import { apiKeyAlertConfigDenial, alertContentTargetOf, alertContentUse } from './api-key-alert-config';

const TEST_SECRET = 'dev_only_jwt_secret_CHANGE_ME';
const KEY = 'vos_' + 'b'.repeat(32);
const TENANT = 'tenant-7';

function ctxFor(token: string, opts: { path: string; method: string; body?: unknown }) {
  const request: any = {
    headers: { authorization: `Bearer ${token}`, 'user-agent': 'integration/1.0' },
    originalUrl: opts.path,
    method: opts.method,
    body: opts.body,
    ip: '203.0.113.9',
    user: undefined,
  };
  return { ctx: { switchToHttp: () => ({ getRequest: () => request }) } as any, request };
}

/** The tenant's playlists and the screen column that names one as alert content. */
const CHILD = 'tenant-7-school';
const PLAYLISTS: Array<{
  id: string;
  tenantId: string;
  isProtected: boolean;
  templateId: string | null;
  sourcePlaylistId: string | null;
}> = [
  { id: 'pl-alert', tenantId: TENANT, isProtected: true, templateId: 'tpl-board', sourcePlaylistId: null },
  { id: 'pl-screen', tenantId: TENANT, isProtected: false, templateId: null, sourcePlaylistId: null },
  { id: 'pl-menu', tenantId: TENANT, isProtected: false, templateId: 'tpl-menu', sourcePlaylistId: null },
  // An ordinary district playlist published to the fleet. Its copy at a school
  // is that school's lockdown playlist (panic-settings accepts any playlist),
  // and the school re-published the copy to a site of its own.
  { id: 'pl-src', tenantId: TENANT, isProtected: false, templateId: 'tpl-src', sourcePlaylistId: null },
  { id: 'pl-copy-mid', tenantId: CHILD, isProtected: false, templateId: 'tpl-src', sourcePlaylistId: 'pl-src' },
  { id: 'pl-copy', tenantId: 'tenant-7-site', isProtected: false, templateId: 'tpl-src', sourcePlaylistId: 'pl-copy-mid' },
  // Another district playlist on the fleet whose copy is NOT alert content.
  { id: 'pl-news', tenantId: TENANT, isProtected: false, templateId: null, sourcePlaylistId: null },
  { id: 'pl-news-copy', tenantId: CHILD, isProtected: false, templateId: null, sourcePlaylistId: 'pl-news' },
];
const SCREEN_EMERGENCY_PLAYLIST = 'pl-screen';
/** The playlist a location's tenant row names as its lockdown playlist. */
const TENANT_EMERGENCY_PLAYLIST = 'pl-copy';
/** Media files: one inside the protected alert playlist, one only on a menu. */
const ASSETS = [
  { id: 'as-alert', tenantId: TENANT, fileUrl: 'https://cdn.example/alert.mp4', playlistId: 'pl-alert' },
  { id: 'as-menu', tenantId: TENANT, fileUrl: 'https://cdn.example/menu.png', playlistId: 'pl-menu' },
];

function idMatches(where: any, id: string): boolean {
  if (where?.id === undefined) return true;
  if (typeof where.id === 'string') return where.id === id;
  if (Array.isArray(where.id?.in)) return where.id.in.includes(id);
  return false;
}
function playlistMatches(where: any, p: (typeof PLAYLISTS)[number]): boolean {
  if (!idMatches(where, p.id)) return false;
  if (where?.tenantId !== undefined && where.tenantId !== p.tenantId) return false;
  if (where?.isProtected !== undefined && where.isProtected !== p.isProtected) return false;
  if (where?.templateId !== undefined && where.templateId !== p.templateId) return false;
  if (where?.sourcePlaylistId !== undefined) {
    const src = where.sourcePlaylistId;
    const ok = Array.isArray(src?.in) ? src.in.includes(p.sourcePlaylistId) : src === p.sourcePlaylistId;
    if (!ok) return false;
  }
  return true;
}

/** Does a `{ OR: [{ column: { in: [...] } }] }` where name this playlist id? */
function orClauseNames(where: any, id: string): boolean {
  const ors: any[] = where?.OR ?? [];
  return ors.some((clause) => Object.values(clause).some((v: any) => Array.isArray(v?.in) && v.in.includes(id)));
}

function makeDeps(opts: { scopes?: string[] | null; lookupThrows?: boolean } = {}) {
  const auditCreate = jest.fn().mockResolvedValue({});
  const apiKeys = {
    verify: jest.fn().mockResolvedValue({
      id: 'key-9',
      tenantId: TENANT,
      role: 'DISTRICT_ADMIN',
      scopes: opts.scopes === undefined ? null : opts.scopes,
    }),
  };
  const redis = {
    sismember: jest.fn().mockResolvedValue(false),
    getTokenInvalidBefore: jest.fn().mockResolvedValue(null),
  };
  const fail = () => {
    if (opts.lookupThrows) throw new Error('db unavailable');
  };
  const prisma = {
    client: {
      auditLog: { create: auditCreate },
      tenant: {
        findUnique: jest.fn().mockResolvedValue({ archivedAt: null }),
        findFirst: jest.fn(async (args: any) => {
          fail();
          return orClauseNames(args?.where, TENANT_EMERGENCY_PLAYLIST) ? { id: 'tenant-7-site' } : null;
        }),
      },
      playlist: {
        findFirst: jest.fn(async (args: any) => {
          fail();
          const p = PLAYLISTS.find((row) => playlistMatches(args?.where, row));
          return p ? { id: p.id, isProtected: p.isProtected } : null;
        }),
        findMany: jest.fn(async (args: any) => {
          fail();
          return PLAYLISTS.filter((row) => playlistMatches(args?.where, row)).map((p) => ({ id: p.id }));
        }),
      },
      screen: {
        findFirst: jest.fn(async (args: any) => {
          fail();
          return orClauseNames(args?.where, SCREEN_EMERGENCY_PLAYLIST) ? { id: 'scr-1' } : null;
        }),
      },
      screenEmergencyOverride: { findFirst: jest.fn(async () => (fail(), null)) },
      emergencyMessage: { findFirst: jest.fn(async () => (fail(), null)) },
      asset: {
        findFirst: jest.fn(async (args: any) => {
          fail();
          const a = ASSETS.find((row) => row.id === args?.where?.id && row.tenantId === args?.where?.tenantId);
          return a ? { id: a.id, fileUrl: a.fileUrl } : null;
        }),
      },
      playlistItem: {
        findMany: jest.fn(async (args: any) => {
          fail();
          return ASSETS.filter((a) => a.id === args?.where?.assetId).map((a) => ({ playlistId: a.playlistId }));
        }),
      },
    },
  };
  return { apiKeys, redis, prisma, auditCreate };
}

/** Every route that writes alert configuration, with the scope family it sits in. */
const REFUSED: Array<{ name: string; method: string; path: string; body?: unknown; scope: string }> = [
  { name: 'tenant alert board: add', method: 'POST', path: '/api/v1/panic-content/lockdown/assets', body: { assetId: 'a1' }, scope: 'content:write' },
  { name: 'tenant alert board: add (drill)', method: 'POST', path: '/api/v1/panic-content/lockdown/assets?mode=drill', body: { assetId: 'a1' }, scope: 'content:write' },
  { name: 'tenant alert board: remove', method: 'DELETE', path: '/api/v1/panic-content/lockdown/assets/item-1', scope: 'content:write' },
  { name: 'alert media upload', method: 'POST', path: '/api/v1/assets/emergency-upload', scope: 'content:write' },
  { name: 'per-screen emergency and drill content', method: 'PUT', path: '/api/v1/screens/scr-1/emergency-content', body: { lockdownPlaylistId: 'pl-menu' }, scope: 'screens:write' },
  { name: 'GPIO output relay', method: 'POST', path: '/api/v1/screens/scr-1/gpio-set', body: { pin: 'out1', state: 'high' }, scope: 'screens:write' },
  { name: 'panic-button wiring via screen config', method: 'PUT', path: '/api/v1/screens/scr-1', body: { config: { wiring: { gpio: { in1: 'panic_button' } } } }, scope: 'screens:write' },
  { name: 'GPIO state via screen config', method: 'PUT', path: '/api/v1/screens/scr-1', body: { config: { gpioState: { out1: 'high' } } }, scope: 'screens:write' },
  { name: 'wiping the screen config (and its wiring)', method: 'PUT', path: '/api/v1/screens/scr-1', body: { config: null }, scope: 'screens:write' },
  { name: 'hardware model set to one with no GPIO inputs', method: 'PUT', path: '/api/v1/screens/scr-1', body: { hardwareModel: 'goodview-ecbox3576' }, scope: 'screens:write' },
  { name: 'hardware model cleared', method: 'PUT', path: '/api/v1/screens/scr-1', body: { name: 'Lobby', hardwareModel: null }, scope: 'screens:write' },
  { name: 'floor plan: create', method: 'POST', path: '/api/v1/floor-plans', body: { name: 'Main' }, scope: 'screens:write' },
  { name: 'floor plan: update', method: 'PUT', path: '/api/v1/floor-plans/fp-1', body: { name: 'Main' }, scope: 'screens:write' },
  { name: 'floor plan: delete', method: 'DELETE', path: '/api/v1/floor-plans/fp-1', scope: 'screens:write' },
  { name: 'floor plan: place a screen', method: 'PUT', path: '/api/v1/floor-plans/fp-1/screens/scr-1', body: { x: 0.5, y: 0.5 }, scope: 'screens:write' },
  { name: 'floor plan: unplace a screen', method: 'DELETE', path: '/api/v1/floor-plans/fp-1/screens/scr-1', scope: 'screens:write' },
  { name: 'alert type playlists (tenant)', method: 'PUT', path: '/api/v1/tenants/panic-settings', body: { panicLockdownPlaylistId: 'pl-menu' }, scope: 'content:write' },
  { name: 'alerts on/off (tenant)', method: 'PUT', path: '/api/v1/tenants/me/emergency-enabled', body: { enabled: false }, scope: 'content:write' },
  { name: 'location-based alerts (tenant)', method: 'PUT', path: '/api/v1/tenants/me/location-based-emergency', body: { enabled: true }, scope: 'content:write' },
  { name: 'items of a protected alert playlist', method: 'PUT', path: '/api/v1/playlists/pl-alert/items', body: { items: [] }, scope: 'content:write' },
  { name: "items of a playlist a screen uses as alert content", method: 'PUT', path: '/api/v1/playlists/pl-screen/items', body: { items: [] }, scope: 'content:write' },
  { name: "publishing a playlist whose fleet copy is a location's alert playlist", method: 'POST', path: '/api/v1/playlists/pl-src/publish-to-fleet', body: { screenIds: ['scr-9'] }, scope: 'content:write' },
  { name: "items of a playlist whose fleet copy is a location's alert playlist", method: 'PUT', path: '/api/v1/playlists/pl-src/items', body: { items: [] }, scope: 'content:write' },
  { name: "a board carried by a playlist whose fleet copy is a location's alert playlist", method: 'PUT', path: '/api/v1/templates/tpl-src', body: { name: 'x' }, scope: 'content:write' },
  { name: 'an alert board template', method: 'PUT', path: '/api/v1/templates/tpl-board', body: { name: 'x' }, scope: 'content:write' },
  { name: "an alert board template's zones", method: 'PUT', path: '/api/v1/templates/tpl-board/zones', body: { zones: [] }, scope: 'content:write' },
  { name: 'restoring an alert board version', method: 'POST', path: '/api/v1/templates/tpl-board/versions/v1/restore', scope: 'content:write' },
  { name: 'rejecting (archiving) an alert media file', method: 'PUT', path: '/api/v1/assets/as-alert/reject', body: { reason: 'x' }, scope: 'content:write' },
  { name: 'approving a file into an alert playlist', method: 'PUT', path: '/api/v1/assets/as-alert/approve', scope: 'content:write' },
  { name: 'renaming an alert media file', method: 'PUT', path: '/api/v1/assets/as-alert/alt-text', body: { altText: 'x' }, scope: 'content:write' },
];

describe('JwtAuthGuard — API keys cannot change alert configuration', () => {
  const jwt = new JwtService({ secret: TEST_SECRET });
  const prevSecret = process.env.JWT_SECRET;
  beforeAll(() => { process.env.JWT_SECRET = TEST_SECRET; });
  afterAll(() => {
    if (prevSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = prevSecret;
  });

  const adminToken = () =>
    jwt.sign({ sub: 'user-1', role: 'DISTRICT_ADMIN', tenantId: TENANT, msc: false, evv: true });

  describe.each(REFUSED)('$method $path — $name', ({ method, path, body, scope }) => {
    it(`refuses a key scoped ${scope}, before any identity is attached, and records the attempt`, async () => {
      const { apiKeys, redis, prisma, auditCreate } = makeDeps({ scopes: [scope] });
      const guard = new JwtAuthGuard(jwt, redis as any, apiKeys as any, prisma as any);
      const { ctx, request } = ctxFor(KEY, { path, method, body });
      await expect(guard.canActivate(ctx)).rejects.toBeInstanceOf(ForbiddenException);
      expect(request.user).toBeUndefined();
      const row = auditCreate.mock.calls.find((c: any[]) => c[0]?.data?.action === 'API_KEY_REQUEST_DENIED');
      expect(row).toBeDefined();
      expect(row![0].data.apiKeyId).toBe('key-9');
      expect(JSON.parse(row![0].data.details).reason).toBe('alert-config');
      // Never an ALLOWED row for a refused request.
      expect(auditCreate.mock.calls.some((c: any[]) => c[0]?.data?.action === 'API_KEY_REQUEST')).toBe(false);
    });

    it('refuses an unrestricted key (scopes = null)', async () => {
      const { apiKeys, redis, prisma } = makeDeps({ scopes: null });
      const guard = new JwtAuthGuard(jwt, redis as any, apiKeys as any, prisma as any);
      await expect(guard.canActivate(ctxFor(KEY, { path, method, body }).ctx)).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    });

    it('still lets a signed-in admin through', async () => {
      const { redis, prisma } = makeDeps();
      const guard = new JwtAuthGuard(jwt, redis as any, undefined, prisma as any);
      const { ctx, request } = ctxFor(adminToken(), { path, method, body });
      await expect(guard.canActivate(ctx)).resolves.toBe(true);
      expect(request.user).toEqual(expect.objectContaining({ role: 'DISTRICT_ADMIN', tenantId: TENANT }));
    });
  });

  it('answers with a stable code the integration can act on', async () => {
    const { apiKeys, redis, prisma } = makeDeps({ scopes: ['screens:write'] });
    const guard = new JwtAuthGuard(jwt, redis as any, apiKeys as any, prisma as any);
    const err = await guard
      .canActivate(ctxFor(KEY, { path: '/api/v1/screens/scr-1/emergency-content', method: 'PUT', body: {} }).ctx)
      .catch((e) => e);
    expect(err).toBeInstanceOf(ForbiddenException);
    expect((err as ForbiddenException).getResponse()).toEqual(
      expect.objectContaining({ code: 'API_KEY_ALERT_CONFIG_REFUSED' }),
    );
  });

  it('refuses spelling variants of a refused path (case, doubled slashes, escapes)', async () => {
    for (const path of [
      '/api/v1/Floor-Plans/fp-1',
      '/api/v1//panic-content/lockdown/assets',
      '/api/v1/screens/scr-1/emergency%2Dcontent',
      '/api/v1/screens/scr-1/GPIO-SET/',
    ]) {
      const { apiKeys, redis, prisma } = makeDeps({ scopes: null });
      const guard = new JwtAuthGuard(jwt, redis as any, apiKeys as any, prisma as any);
      await expect(
        guard.canActivate(ctxFor(KEY, { path, method: 'PUT', body: {} }).ctx),
      ).rejects.toBeInstanceOf(ForbiddenException);
    }
  });

  it('fails closed: a key is refused on a playlist write when the alert-content check cannot run', async () => {
    const { apiKeys, redis, prisma } = makeDeps({ scopes: ['content:write'], lookupThrows: true });
    const guard = new JwtAuthGuard(jwt, redis as any, apiKeys as any, prisma as any);
    await expect(
      guard.canActivate(ctxFor(KEY, { path: '/api/v1/playlists/pl-menu/items', method: 'PUT', body: { items: [] } }).ctx),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  describe('integration writes that are not alert configuration keep working', () => {
    const ALLOWED: Array<{ name: string; method: string; path: string; body?: unknown; scope: string }> = [
      { name: 'rename a screen', method: 'PUT', path: '/api/v1/screens/scr-1', body: { name: 'Lobby' }, scope: 'screens:write' },
      { name: 'set the scoreboard console profile', method: 'PUT', path: '/api/v1/screens/scr-1', body: { config: { consoleProfile: 'cts-gen6' } }, scope: 'screens:write' },
      { name: 'items of an ordinary menu playlist', method: 'PUT', path: '/api/v1/playlists/pl-menu/items', body: { items: [] }, scope: 'content:write' },
      { name: 'an ordinary menu board', method: 'PUT', path: '/api/v1/templates/tpl-menu', body: { name: 'Menu' }, scope: 'content:write' },
      { name: 'create a playlist', method: 'POST', path: '/api/v1/playlists', body: { name: 'New' }, scope: 'content:write' },
      { name: 'read floor plans', method: 'GET', path: '/api/v1/floor-plans', scope: 'screens:read' },
      { name: 'read an alert board bucket', method: 'GET', path: '/api/v1/panic-content/lockdown/assets', scope: 'content:read' },
      { name: 'upload ordinary media', method: 'POST', path: '/api/v1/assets/upload', scope: 'content:write' },
      { name: 'reject an ordinary menu file', method: 'PUT', path: '/api/v1/assets/as-menu/reject', body: { reason: 'x' }, scope: 'content:write' },
      { name: 'presign an upload', method: 'POST', path: '/api/v1/assets/presign', body: { fileName: 'a.png' }, scope: 'content:write' },
      { name: 'publish an ordinary playlist to the fleet', method: 'POST', path: '/api/v1/playlists/pl-menu/publish-to-fleet', body: { screenIds: ['scr-9'] }, scope: 'content:write' },
      { name: 'publish a playlist whose fleet copy is not alert content', method: 'POST', path: '/api/v1/playlists/pl-news/publish-to-fleet', body: { screenIds: ['scr-9'] }, scope: 'content:write' },
    ];
    it.each(ALLOWED)('$name ($method $path)', async ({ method, path, body, scope }) => {
      const { apiKeys, redis, prisma } = makeDeps({ scopes: [scope] });
      const guard = new JwtAuthGuard(jwt, redis as any, apiKeys as any, prisma as any);
      const { ctx, request } = ctxFor(KEY, { path, method, body });
      await expect(guard.canActivate(ctx)).resolves.toBe(true);
      expect(request.user).toEqual(expect.objectContaining({ kind: 'api-key', apiKeyId: 'key-9' }));
    });
  });

  describe('the pure matchers', () => {
    it('names the content a playlist or template write targets', () => {
      expect(alertContentTargetOf('PUT', '/api/v1/playlists/pl-1/items')).toEqual({ kind: 'playlist', id: 'pl-1' });
      expect(alertContentTargetOf('DELETE', '/api/v1/templates/t-1')).toEqual({ kind: 'template', id: 't-1' });
      expect(alertContentTargetOf('POST', '/api/v1/playlists')).toBeNull();
      expect(alertContentTargetOf('GET', '/api/v1/playlists/pl-1')).toBeNull();
      expect(alertContentTargetOf('PUT', '/api/v1/assets/as-1/reject')).toEqual({ kind: 'asset', id: 'as-1' });
      expect(alertContentTargetOf('DELETE', '/api/v1/Assets/as-1')).toEqual({ kind: 'asset', id: 'as-1' });
      // Route names are not file ids, in any spelling.
      for (const route of ['presign', 'Presign', 'upload', 'complete-upload', 'bulk-delete', 'url', 'folders']) {
        expect(alertContentTargetOf('POST', `/api/v1/assets/${route}`)).toBeNull();
      }
    });
    it('refuses when fleet copies chain deeper than the lookup follows', async () => {
      let n = 0;
      const none = jest.fn(async () => null);
      const db: any = {
        playlist: {
          findFirst: jest.fn(async (args: any) => (args?.where?.tenantId ? { id: 'pl-0' } : null)),
          // Every generation has one more copy: the chain never ends.
          findMany: jest.fn(async () => [{ id: `pl-${++n}` }]),
        },
        playlistItem: { findMany: jest.fn(async () => []) },
        tenant: { findFirst: none },
        screen: { findFirst: none },
        screenEmergencyOverride: { findFirst: none },
        emergencyMessage: { findFirst: none },
        asset: { findFirst: none },
      };
      await expect(alertContentUse(db, TENANT, { kind: 'playlist', id: 'pl-0' })).resolves.toMatch(/fleet copies/);
    });
    it('ignores reads and leaves unrelated paths alone', () => {
      expect(apiKeyAlertConfigDenial('GET', '/api/v1/floor-plans/fp-1', undefined)).toBeNull();
      expect(apiKeyAlertConfigDenial('PUT', '/api/v1/screens/scr-1/orientation', {})).toBeNull();
      expect(apiKeyAlertConfigDenial('PUT', '/api/v1/screens/scr-1', { config: {} })).toBeNull();
      expect(apiKeyAlertConfigDenial('PUT', '/api/v1/screens/scr-1', { config: { wiring: null } })).not.toBeNull();
      expect(apiKeyAlertConfigDenial('PUT', '/api/v1/screens/scr-1', { hardwareModel: 'goodview-ecbox3576' })).not.toBeNull();
      expect(apiKeyAlertConfigDenial('PUT', '/api/v1/screens/scr-1/orientation', { hardwareModel: 'x' })).toBeNull();
    });
  });
});
