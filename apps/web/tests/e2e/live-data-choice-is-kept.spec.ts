/**
 * BUILDER + PLAYER — a template's live-data choice is kept, and says what the
 * screen does.
 *
 * Properties → "Live data" offers Not connected / CTS / POS / Custom. The
 * editor sent the choice as three top-level keys of a save (`dataSource`,
 * `dataUrl`, `dataFormat`) that the API does not keep, and read it back from
 * the same missing keys. The widgets carry their own settings — and those are
 * what a screen plays:
 *
 *   Custom → a TICKER's `customSync` / `customUrl` / `customFormat`
 *   POS    → a menu board's `posSync` (a packaged HTML menu board with its own
 *            menu runtime polls whatever `posSync` says)
 *   CTS    → a scoreboard element's `gameId` (the game it reads); with no game
 *            the screen shows no live score at all
 *
 * So: the picker reopened as "Not connected" over a ticker that still played
 * its feed; "CTS — live" was claimed with no game for a screen to read; and a
 * menu board set to "Not connected" kept polling the menu on the screen.
 *
 * The fake API here keeps what the real one keeps (apps/api/src/templates/
 * template-live-data.postgres.spec.ts proves it against Postgres): the zones
 * exactly as sent, and none of the three top-level keys. Save may arrive as
 * the one-request document write or the older settings + layout pair.
 */
import { test, expect, type Page, type Route } from '@playwright/test';
import { E2E_ORIGIN } from './helpers/e2e-origin';

const SCHOOL_ID = 'e2e-school';
const CORS: Record<string, string> = {
  'Access-Control-Allow-Origin': E2E_ORIGIN,
  'Access-Control-Allow-Credentials': 'true',
  'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
  'Access-Control-Allow-Headers': 'authorization,content-type,x-csrf-token,x-requested-with',
};
const FEED = 'https://docs.example.test/spreadsheets/d/e/abc/pub?output=csv';
const GAME = '6f0c1d2e-0000-4000-8000-00000000c75a';
const MENU_BOARD = '/templates/signage/qsr/25-super-taco-tacos.html';

type Zone = { name: string; widgetType: string; x: number; y: number; width: number; height: number; defaultConfig: Record<string, unknown> };
type Row = { id: string; name: string; zones: Zone[]; rev: number };

const TICKER: Zone = { name: 'News ticker', widgetType: 'TICKER', x: 0, y: 85, width: 100, height: 15, defaultConfig: { messages: ['Welcome to the lobby'] } };
const SCORE: Zone = { name: 'Home score', widgetType: 'SCORE_HOME', x: 30, y: 20, width: 40, height: 40, defaultConfig: {} };
const MENU: Zone = { name: 'Menu', widgetType: 'EXTERNAL_HTML', x: 0, y: 0, width: 100, height: 100, defaultConfig: { url: MENU_BOARD } };

/** A fake template API with the real API's memory: zones kept, top-level picker keys dropped. */
class FakeApi {
  rows = new Map<string, Row>();
  saves: Array<Record<string, unknown>> = [];
  private n = 0;
  add(id: string, zones: Zone[]) {
    this.rows.set(id, { id, name: `Live data ${id}`, zones: structuredClone(zones), rev: Date.parse('2026-12-14T08:00:00.000Z') });
  }
  row(id: string) {
    const r = this.rows.get(id)!;
    return {
      id: r.id, name: r.name, description: null, tenantId: SCHOOL_ID, isSystem: false, isTouchEnabled: false,
      screenWidth: 1920, screenHeight: 1080, bgColor: '#ffffff', bgImage: null, bgGradient: null,
      updatedAt: new Date(r.rev).toISOString(),
      zones: r.zones.map((z, i) => ({ ...z, id: `${r.id}-zone-${i + 1}`, templateId: r.id, zIndex: i + 1, sortOrder: i, sceneId: null, touchAction: null, locked: false })),
      scenes: [],
    };
  }
  write(id: string, body: Record<string, any>, kind: 'settings' | 'zones' | 'document') {
    const r = this.rows.get(id)!;
    this.saves.push(body);
    if (kind !== 'zones' && typeof body.name === 'string' && body.name) r.name = body.name;
    if (kind !== 'settings' && Array.isArray(body.zones)) {
      r.zones = body.zones.map((z: any) => ({
        name: z.name, widgetType: z.widgetType, x: z.x, y: z.y, width: z.width, height: z.height,
        defaultConfig: (typeof z.defaultConfig === 'string' ? JSON.parse(z.defaultConfig) : z.defaultConfig) ?? {},
      }));
    }
    r.rev = Math.max(Date.now(), r.rev + 1);
    return this.row(id);
  }
  create(body: Record<string, any>) {
    const id = `e2e-live-copy-${++this.n}`;
    this.add(id, (body.zones ?? []).map((z: any) => ({ ...z, defaultConfig: z.defaultConfig ?? {} })));
    if (typeof body.name === 'string') this.rows.get(id)!.name = body.name;
    return this.row(id);
  }
}

async function mockBuilderApi(page: Page, api: FakeApi) {
  const json = (route: Route, body: unknown, status = 200) =>
    route.fulfill({ status, contentType: 'application/json', headers: CORS, body: JSON.stringify(body) });
  await page.route((url) => !/^(localhost|127\.0\.0\.1|api\.invalid)$/.test(url.hostname), (route) => route.abort());
  await page.addInitScript(() => { try { localStorage.setItem('edu_cms_eula_accepted_v1.0', '1'); } catch { /* ignore */ } });
  await page.route(/(?:http:\/\/api\.invalid\/|\/api\/v1\/)/, (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    const endpoint = new URL(req.url()).pathname.replace('/api/v1', '');
    if (endpoint === '/auth/me') return json(route, { id: 'u1', email: 'e2e@example.com', role: 'SCHOOL_ADMIN', tenantId: SCHOOL_ID, canTriggerPanic: false });
    if (endpoint === '/auth/csrf') return json(route, { token: 'e2e-csrf' });
    if (endpoint === '/tenants' || endpoint === '/tenants/accessible') return json(route, [{ id: SCHOOL_ID, name: 'E2E School', slug: SCHOOL_ID, vertical: 'K12' }]);
    if (endpoint === '/branding/me') return json(route, {});
    if (endpoint === '/sports/games') return json(route, [{ id: GAME, homeTeam: 'Eagles', awayTeam: 'Hawks', status: 'SCHEDULED', createdAt: '2026-12-14T08:00:00.000Z' }]);
    if (endpoint === '/templates' && req.method() === 'POST') return json(route, api.create(req.postDataJSON()), 201);
    if (endpoint === '/templates') return json(route, [...api.rows.keys()].map((id) => api.row(id)));
    const m = /^\/templates\/([^/]+)(?:\/(document|zones|scenes|versions))?$/.exec(endpoint);
    if (m && api.rows.has(m[1])) {
      const [, id, sub] = m;
      if (req.method() === 'PUT' && (!sub || sub === 'document' || sub === 'zones')) {
        return json(route, api.write(id, req.postDataJSON(), sub === 'zones' ? 'zones' : sub === 'document' ? 'document' : 'settings'));
      }
      if (sub === 'scenes' || sub === 'versions') return json(route, []);
      return json(route, api.row(id));
    }
    return json(route, []);
  });
}

async function openBuilder(page: Page, id: string) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/${SCHOOL_ID}/templates/builder/${id}`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('tab', { name: /^widgets$/i }).waitFor({ state: 'visible', timeout: 90_000 });
  await expect(page.locator('[data-zone-id]').first()).toBeVisible({ timeout: 30_000 });
}

/** Properties → the template's own settings (nothing selected). */
async function templateProperties(page: Page) {
  // Escape from the editor's own document clears the selection. (A press on
  // the canvas would land in a full-canvas board's frame, and in WebKit the
  // key would then go to the frame.)
  await page.getByRole('tab', { name: /^properties$/i }).click();
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-zone-id][aria-pressed="true"]')).toHaveCount(0);
  const section = page.locator('section', { has: page.getByRole('heading', { name: /^live data$/i }) });
  await expect(section).toBeVisible({ timeout: 15_000 });
  return section;
}

const picker = (section: ReturnType<Page['locator']>) => section.getByLabel(/^driven by$/i);
/** The status line of the Live data card (the first line of text in it). */
const statusLine = async (section: ReturnType<Page['locator']>) =>
  ((await section.locator('span').filter({ hasText: /[A-Z]{3}/ }).first().textContent()) ?? '').trim();

async function save(page: Page, api: FakeApi) {
  const before = api.saves.length;
  await page.getByRole('button', { name: /^save$/i }).click();
  await expect.poll(() => api.saves.length).toBeGreaterThan(before);
  // The editor settles to "saved" before a reload is fair.
  await page.waitForTimeout(500);
}

async function chooseCustomFeed(page: Page) {
  const section = await templateProperties(page);
  await picker(section).selectOption('CUSTOM');
  await section.getByLabel(/^feed url$/i).fill(FEED);
  await section.getByLabel(/^format$/i).selectOption('csv');
  return section;
}

async function expectCustomFeedShown(page: Page) {
  const section = await templateProperties(page);
  await expect(picker(section)).toHaveValue('CUSTOM');
  await expect(section.getByLabel(/^feed url$/i)).toHaveValue(FEED);
  await expect(section.getByLabel(/^format$/i)).toHaveValue('csv');
}

test.describe('builder — the live-data choice is kept and reads the widgets', () => {
  test.describe.configure({ timeout: 240_000 });

  test('Custom feed on a ticker: save, reload — the picker shows Custom, the address and CSV', async ({ page }) => {
    const api = new FakeApi();
    api.add('e2e-live-ticker', [TICKER]);
    await mockBuilderApi(page, api);
    await openBuilder(page, 'e2e-live-ticker');
    await chooseCustomFeed(page);
    await save(page, api);
    // What a screen will play: the ticker's own settings, as saved.
    const saved = api.rows.get('e2e-live-ticker')!.zones[0].defaultConfig;
    expect(saved).toMatchObject({ customSync: true, customUrl: FEED, customFormat: 'csv' });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await openBuilderReady(page);
    await expectCustomFeedShown(page);
  });

  test('Custom feed on a ticker: "Save as copy" — the copy opens showing Custom, the address and CSV', async ({ page }) => {
    const api = new FakeApi();
    api.add('e2e-live-ticker', [TICKER]);
    await mockBuilderApi(page, api);
    await openBuilder(page, 'e2e-live-ticker');
    await chooseCustomFeed(page);
    await page.getByRole('button', { name: /^save as copy$/i }).click();
    await page.getByRole('button', { name: /^create copy$/i }).click();
    await page.waitForURL(/\/templates\/builder\/e2e-live-copy-/, { timeout: 60_000 });
    await openBuilderReady(page);
    await expectCustomFeedShown(page);
  });

  test('a template whose ticker carries a feed (a duplicate, a restored version, an older save) opens showing that feed', async ({ page }) => {
    const api = new FakeApi();
    api.add('e2e-live-older', [{ ...TICKER, defaultConfig: { ...TICKER.defaultConfig, customSync: true, customUrl: FEED, customFormat: 'csv' } }]);
    await mockBuilderApi(page, api);
    await openBuilder(page, 'e2e-live-older');
    await expectCustomFeedShown(page);
  });

  test('Custom feed → Not connected: saved, the ticker stops reading the feed and the picker says so after a reload', async ({ page }) => {
    const api = new FakeApi();
    api.add('e2e-live-older', [{ ...TICKER, defaultConfig: { ...TICKER.defaultConfig, customSync: true, customUrl: FEED, customFormat: 'csv' } }]);
    await mockBuilderApi(page, api);
    await openBuilder(page, 'e2e-live-older');
    const section = await templateProperties(page);
    await picker(section).selectOption('NONE');
    await save(page, api);
    expect(api.rows.get('e2e-live-older')!.zones[0].defaultConfig.customSync).toBe(false);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await openBuilderReady(page);
    await expect(picker(await templateProperties(page))).toHaveValue('NONE');
  });

  test('CTS on a scoreboard with no game to read: the picker claims no live feed, before and after save and reload', async ({ page }) => {
    const api = new FakeApi();
    api.add('e2e-live-score', [SCORE]);
    await mockBuilderApi(page, api);
    await openBuilder(page, 'e2e-live-score');
    const section = await templateProperties(page);
    await picker(section).selectOption('CTS');
    // No zone names a game, so a screen shows no live score: "live" would be untrue.
    const before = await statusLine(section);
    expect(before).not.toMatch(/live/i);
    // Choosing CTS without a game changes no widget, so there is nothing to save.
    await expect(page.getByRole('button', { name: /^save$/i })).toBeDisabled();
    expect(api.saves).toHaveLength(0);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await openBuilderReady(page);
    expect(await statusLine(await templateProperties(page))).toBe(before);
  });

  test('CTS with a game: every scoreboard element reads it, saved, and a reload shows it; Not connected unbinds them', async ({ page }) => {
    const CLOCK: Zone = { name: 'Clock', widgetType: 'GAME_CLOCK', x: 30, y: 65, width: 40, height: 20, defaultConfig: {} };
    const api = new FakeApi();
    api.add('e2e-live-score', [SCORE, CLOCK]);
    await mockBuilderApi(page, api);
    await openBuilder(page, 'e2e-live-score');
    let section = await templateProperties(page);
    await picker(section).selectOption('CTS');
    await section.getByLabel(/^game$/i).selectOption(GAME);
    await expect.poll(() => statusLine(section)).toBe('CTS — READS EAGLES VS HAWKS');
    await save(page, api);
    expect(api.rows.get('e2e-live-score')!.zones.map((z) => z.defaultConfig.gameId)).toEqual([GAME, GAME]);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await openBuilderReady(page);
    section = await templateProperties(page);
    await expect(picker(section)).toHaveValue('CTS');
    await expect(section.getByLabel(/^game$/i)).toHaveValue(GAME);
    await picker(section).selectOption('NONE');
    await save(page, api);
    expect(api.rows.get('e2e-live-score')!.zones.map((z) => z.defaultConfig.gameId)).toEqual([undefined, undefined]);
  });

  test('a scoreboard bound to a game opens showing CTS as its source', async ({ page }) => {
    const api = new FakeApi();
    api.add('e2e-live-bound', [{ ...SCORE, defaultConfig: { gameId: GAME, ctsField: 'homeScore' } }]);
    await mockBuilderApi(page, api);
    await openBuilder(page, 'e2e-live-bound');
    await expect(picker(await templateProperties(page))).toHaveValue('CTS');
  });

  test('a packaged menu board that reads the menu on a screen opens showing POS as its source', async ({ page }) => {
    // No posSync key at all — an older save of a packaged board. The screen
    // polls its menu (see the player test below), so the picker must say so.
    const api = new FakeApi();
    api.add('e2e-live-menu', [MENU]);
    await mockBuilderApi(page, api);
    await openBuilder(page, 'e2e-live-menu');
    await expect(picker(await templateProperties(page))).toHaveValue('POS');
  });
});

test.describe('builder — disconnecting a packaged menu board', () => {
  test.describe.configure({ timeout: 240_000 });

  test('POS → Not connected on a packaged menu board: saved off, and the picker says so after a reload', async ({ page }) => {
    const api = new FakeApi();
    api.add('e2e-live-menu', [{ ...MENU, defaultConfig: { ...MENU.defaultConfig, posSync: true, dataSource: 'POS' } }]);
    await mockBuilderApi(page, api);
    await openBuilder(page, 'e2e-live-menu');
    const section = await templateProperties(page);
    await expect(picker(section)).toHaveValue('POS');
    await picker(section).selectOption('NONE');
    await save(page, api);
    expect(api.rows.get('e2e-live-menu')!.zones[0].defaultConfig).toMatchObject({ posSync: false, dataSource: 'NONE' });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await openBuilderReady(page);
    await expect(picker(await templateProperties(page))).toHaveValue('NONE');
  });
});

async function openBuilderReady(page: Page) {
  await page.getByRole('tab', { name: /^widgets$/i }).waitFor({ state: 'visible', timeout: 90_000 });
  await expect(page.locator('[data-zone-id]').first()).toBeVisible({ timeout: 30_000 });
}

// ── The screen ────────────────────────────────────────────────────────────

const FAKE_SCREEN_ID = '00000000-0000-4000-8000-00000000da7a';
const FAKE_TENANT_ID = '00000000-0000-4000-8000-0000000000e2';
const BOOT_TOKEN = `test.${Buffer.from(JSON.stringify({ kind: 'device', sub: FAKE_SCREEN_ID, tenantId: FAKE_TENANT_ID, exp: 4_102_444_800 })).toString('base64url')}.not-a-real-signature`;

type Seen = { feed: Array<{ auth: boolean }>; menu: number };

/** A paired screen playing one template, every request mocked; counts feed and menu requests. */
async function bootScreen(page: Page, zones: Zone[], kind: 'template' | 'slide', menu: (nth: number) => unknown = () => []): Promise<Seen> {
  const seen: Seen = { feed: [], menu: 0 };
  const ok = (route: Route, body: unknown, status = 200) =>
    route.fulfill({ status, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify(body) });
  await page.addInitScript(({ token }) => {
    try { localStorage.setItem('edu_device_token', token); } catch { /* ignore */ }
    const RealWS = window.WebSocket;
    function StubOrReal(url: string, protocols?: string | string[]): unknown {
      if (!String(url).includes('/realtime')) return new RealWS(url, protocols);
      const inst: any = {
        url, readyState: RealWS.CONNECTING, onopen: null, onmessage: null, onerror: null, onclose: null,
        send() { /* swallow */ }, close() { inst.readyState = RealWS.CLOSED; },
        addEventListener() { /* none */ }, removeEventListener() { /* none */ },
      };
      setTimeout(() => {
        inst.readyState = RealWS.OPEN; inst.onopen?.({});
        setTimeout(() => inst.onmessage?.({ data: JSON.stringify({ type: 'AUTH_OK', payload: { serverTime: Date.now() }, idempotencyKey: 'auth-ok-live', timestamp: Date.now() }) }), 10);
      }, 5);
      return inst;
    }
    Object.assign(StubOrReal, { CONNECTING: RealWS.CONNECTING, OPEN: RealWS.OPEN, CLOSING: RealWS.CLOSING, CLOSED: RealWS.CLOSED });
    (window as unknown as { WebSocket: unknown }).WebSocket = StubOrReal;
  }, { token: BOOT_TOKEN });
  const template = {
    id: 'tpl-live', name: 'Live data probe', isTouchEnabled: false, scenes: [], bgColor: '#000000', bgImage: null, bgGradient: null,
    screenWidth: 1920, screenHeight: 1080,
    zones: zones.map((z, i) => ({ ...z, id: `zone-live-${i + 1}`, sceneId: null, zIndex: i + 1 })),
  };
  await page.route(/http:\/\/api\.invalid\/.*/, (route) => route.fulfill({ status: 204, headers: { 'Access-Control-Allow-Origin': '*' }, body: '' }));
  await page.route('**/api/v1/data-source/fetch', (route) => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    seen.feed.push({ auth: /^Bearer\s+\S+/.test(route.request().headers()['authorization'] || '') });
    return ok(route, { rows: [{ headline: 'From the feed' }], columns: ['headline'], totalRows: 1, format: 'csv' });
  });
  await page.route('**/api/v1/auth/csrf', (route) => ok(route, { token: 'e2e-csrf' }));
  await page.route(`**/api/v1/screens/${FAKE_SCREEN_ID}/menu*`, (route) => { seen.menu += 1; return ok(route, menu(seen.menu)); });
  await page.route('**/api/v1/pos/menu*', (route) => { seen.menu += 1; return ok(route, []); });
  await page.route('**/api/v1/screens/register', (route) => ok(route, { screenId: FAKE_SCREEN_ID, deviceToken: BOOT_TOKEN, paired: true, tenantId: FAKE_TENANT_ID, tenantName: 'Live Tenant', status: 'ONLINE' }));
  await page.route(`**/api/v1/screens/${FAKE_SCREEN_ID}/manifest*`, (route) => ok(route, {
    screenId: FAKE_SCREEN_ID, screenName: 'Live Screen', tenantId: FAKE_TENANT_ID, tenantName: 'Live Tenant',
    orientation: 'LANDSCAPE', isEmergency: false,
    playlists: [kind === 'template'
      ? { id: 'pl-live', name: 'Live probe', contentRev: 'r1', template, items: [] }
      : {
        id: 'pl-live-mixed', name: 'Live probe, mixed', contentRev: 'r1',
        items: [{
          item_id: 'item-live-slide', asset_id: null, kind: 'template', template_id: 'tpl-live', template_rev: 'r1',
          url: '', duration_ms: 3_600_000, sequence: 0, mime_type: 'application/x-venueos-template', transition_type: 'NONE', template,
        }],
      }],
  }));
  await page.route(`**/api/v1/screens/${FAKE_SCREEN_ID}/status`, (route) => ok(route, { ok: true }));
  await page.route(`**/api/v1/screens/${FAKE_SCREEN_ID}/cache-status`, (route) => route.fulfill({ status: 204, body: '' }));
  await page.route(`**/api/v1/screens/${FAKE_SCREEN_ID}/render-proof`, (route) => ok(route, { ok: true }, 201));
  await page.route(`**/api/v1/screens/${FAKE_SCREEN_ID}/telemetry`, (route) => ok(route, { ok: true }));
  await page.route(`**/api/v1/screens/${FAKE_SCREEN_ID}/emergency-rev*`, (route) => ok(route, { rev: 'live' }));
  await page.route('**/api/v1/emergency/status*', (route) => ok(route, { active: [] }));
  await page.route('**/api/v1/emergency/messages*', (route) => ok(route, { active: [] }));
  await page.route('**/api/v1/analytics/**', (route) => route.fulfill({ status: 204, body: '' }));
  await page.route('**/api/v1/notifications/**', (route) => route.fulfill({ status: 204, body: '' }));
  await page.route('**/api/v1/player/latest-version-public', (route) => ok(route, {}));
  await page.route('**/api/v1/player/update-check', (route) => ok(route, { available: false }));
  await page.route('**/api/v1/realtime/time*', (route) => ok(route, { serverTime: Date.now() }));
  await page.goto('/player?fp=test-fp-live-data&client=android&w=1920&h=1080');
  await expect(page.locator(kind === 'template' ? '[data-edu-player-root="template"]' : '[data-slide-kind="template"]')).toBeVisible({ timeout: 90_000 });
  return seen;
}

/** Long enough for a first request and for the menu's 30-s poll to come round once. */
const WATCH_MS = 35_000;

test.describe('screen — a disconnected source is not polled', () => {
  test.describe.configure({ timeout: 240_000 });

  for (const kind of ['template', 'slide'] as const) {
    const suffix = kind === 'slide' ? ' — as a slide of a mixed playlist' : '';

    test(`a ticker whose feed is connected asks for it (control)${suffix}`, async ({ page }) => {
      const seen = await bootScreen(page, [{ ...TICKER, defaultConfig: { ...TICKER.defaultConfig, customSync: true, customUrl: FEED, customFormat: 'csv' } }], kind);
      await expect.poll(() => seen.feed.length, { timeout: 30_000 }).toBeGreaterThan(0);
      test.info().annotations.push({ type: 'feed request carried a bearer credential', description: String(seen.feed[0].auth) });
    });

    test(`a ticker set to Not connected (its address kept) never asks for the feed${suffix}`, async ({ page }) => {
      const seen = await bootScreen(page, [{ ...TICKER, defaultConfig: { ...TICKER.defaultConfig, customSync: false, customUrl: FEED, customFormat: 'csv' } }], kind);
      await page.waitForTimeout(WATCH_MS);
      expect(seen.feed).toHaveLength(0);
    });

    test(`a packaged menu board reads the menu when nothing turned it off (control)${suffix}`, async ({ page }) => {
      const seen = await bootScreen(page, [MENU], kind);
      await expect.poll(() => seen.menu, { timeout: 30_000 }).toBeGreaterThan(0);
    });

    test(`a packaged menu board set to Not connected never asks for the menu${suffix}`, async ({ page }) => {
      const seen = await bootScreen(page, [{ ...MENU, defaultConfig: { ...MENU.defaultConfig, posSync: false } }], kind);
      await page.waitForTimeout(WATCH_MS);
      expect(seen.menu).toBe(0);
    });
  }
});

test.describe('screen — a live price leaves the board with its item', () => {
  test.describe.configure({ timeout: 240_000 });
  const PRICE = '[data-field="i.0.0.p"]';
  const OYSTERS = { name: 'Carolina oysters', externalId: 'oy', priceCents: 2688 };
  const OTHER = { name: 'Harbor Slaw', externalId: 'sl', priceCents: 415 };
  const live = (...items: unknown[]) => ({ sourceConfigured: true, items });

  for (const [what, later] of [['another source remains', live(OTHER)], ['the menu is empty', live()]] as const) {
    test(`${what}: the board's own price is back within one poll, by one load of the frame`, async ({ page }) => {
      const board: Zone = { ...MENU, defaultConfig: { url: '/templates/signage/menus-pos/01-fullservice-menu.html', posSync: true } };
      await bootScreen(page, [board], 'template', (nth) => (nth === 1 ? live(OYSTERS, OTHER) : later));
      const price = page.frameLocator('iframe[title="Signage template"]').locator(PRICE);
      const own = '$22';
      await expect(price).toHaveText('$26.88', { timeout: 30_000 });
      let loads = 0;
      page.on('framenavigated', (f) => { if (f.url().includes('01-fullservice-menu')) loads += 1; });
      await expect(price).toHaveText(own, { timeout: 40_000 });
      expect(loads).toBe(1);
      // The next answers change nothing: no second load.
      await page.waitForTimeout(WATCH_MS);
      await expect(price).toHaveText(own);
      expect(loads).toBe(1);
    });
  }
});
