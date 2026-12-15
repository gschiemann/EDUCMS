/**
 * BUILDER — retrying "Save as copy" never writes over work somebody else saved
 * into that copy (an owner-reported defect, 2026-12-14).
 *
 * The reproduction: "Save as copy" on a design with a clock at x = 10 %. The
 * create succeeds; the copy's design write fails with 503, and the error bar
 * offers "Try again". A second tab opens the new copy, moves the clock to
 * 18 % and saves (guarded, accepted). The first tab presses "Try again". It
 * used to fetch the copy, use only its id, and send 10 % with no revision
 * check: the 18 % was gone, silently.
 *
 * Now: the retry sees the copy changed since this operation last wrote it,
 * writes nothing, and asks. Each answer does what it says. A plain 503 retry
 * with nobody else involved still finishes the one copy without a question.
 *
 * The fake server enforces `expectedUpdatedAt` the way the API does (a write
 * naming an older revision is refused 409 TEMPLATE_STALE; a write naming none
 * is accepted — that is the hole), moves the revision strictly forward on every
 * design write, and keeps ONE record per idempotency key (a repeated create
 * answers with the copy as it is now, `createdAt` and `updatedAt` included).
 * A mock that imitates the server proves the editor only; the server's rules
 * are proven by apps/api/src/templates/template-copy-revision.postgres.spec.ts.
 *
 * A write whose ANSWER is lost (a defect found in review, 2026-12-15): the
 * copy's design write commits, the response never reaches the only tab. The
 * client used to send the same write again by itself with the old revision,
 * the server refused it as stale, and the editor said someone else had
 * changed the copy — while the copy held exactly this tab's edit. Now an
 * unanswered guarded write is read back and judged before anything is written
 * again or asked: the copy as this operation was given it → the write did not
 * land, it is sent once; moved and holding exactly what was sent → it landed,
 * the operation finishes; moved and different → ask; unreadable → "could not
 * confirm", never "changed somewhere else". The second describe block holds
 * those cases, the multi-page one and the plain Save of a template (the same
 * write, the same loss).
 *
 * The mock stores what the API stores for each write (apps/api/src/templates/
 * templates.controller.ts: `settingsData`, `commitDesign`, the create): the
 * settings a design write sends (trimmed, the background filled in when none
 * is stated, the idle reset clamped), zones as rows (an empty create config
 * is no config, a lock is `=== true`), pages that do not move the revision —
 * so a test that passes is not passing on a fixture that forgets a field.
 *
 * Unit coverage: src/lib/__tests__/copy-operation.test.ts,
 * src/lib/__tests__/guarded-write.test.ts,
 * src/components/template-builder/__tests__/save-as-copy-retry-keeps-newer-work.test.tsx.
 */
import { test, expect, type BrowserContext, type Page, type Route } from '@playwright/test';
import { E2E_ORIGIN } from './helpers/e2e-origin';

const SCHOOL_ID = 'e2e-school';
const SOURCE_ID = 'e2e-retry-source';
const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': E2E_ORIGIN,
  'Access-Control-Allow-Credentials': 'true',
  'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
  'Access-Control-Allow-Headers': 'authorization,content-type,x-csrf-token,x-requested-with',
};
const FAKE_USER = { id: 'u1', email: 'e2e@example.com', role: 'SCHOOL_ADMIN', tenantId: SCHOOL_ID, canTriggerPanic: false };

type ZoneRow = { name: string; widgetType: string; x: number; y: number; width: number; height: number; [k: string]: unknown };
type Scene = { id: string; templateId: string; name: string; sortOrder: number; isDefault: boolean };
/** A request body as the editor sends it. */
type Body = {
  name?: string; idempotencyKey?: string; expectedUpdatedAt?: string; zones?: ZoneRow[];
  description?: string | null; orientation?: string; screenWidth?: number; screenHeight?: number;
  bgColor?: string | null; bgGradient?: string | null; bgImage?: string | null; isTouchEnabled?: boolean; idleResetMs?: number;
};
type Settings = {
  description: string | null; orientation: string; screenWidth: number; screenHeight: number;
  bgColor: string | null; bgGradient: string | null; bgImage: string | null; isTouchEnabled: boolean; idleResetMs: number;
};
type Row = { id: string; name: string; zones: ZoneRow[]; createdAt: number; rev: number; isSource?: boolean; settings: Settings; scenes: Scene[] };
type Faults = {
  /** Design writes to a COPY (or to the source) that are dropped before they reach the server. */
  drop: { copy: number; source: number };
  /** Design writes to a COPY (or to the source) that commit and whose answer is lost. */
  lose: { copy: number; source: number };
  /** Reads of a copy fail (no answer at all) while this is set. */
  copyReadsFail: boolean;
};
type Server = {
  rows: Map<string, Row>;
  /** idempotency key → the copy's id: one record per key, as the API derives it. */
  byKey: Map<string, string>;
  creates: Body[];
  /** Every design write, as asked: which record, with which guard, what x. */
  writes: Array<{ id: string; expectedUpdatedAt?: string; x: number; outcome: 'ok' | 'stale' | 'failed' | 'dropped' }>;
  deletes: string[];
  /** Pages made through POST /templates/:id/scenes. */
  pagesMade: Array<{ templateId: string; name: string }>;
  /** How many design writes to a COPY still fail with 503. */
  failCopyWrites: number;
  faults: Faults;
};
let clockTick = Date.parse('2026-12-14T08:00:00.000Z');
const tick = () => (clockTick += 1000);

const clock = (x: number): ZoneRow => ({
  name: 'Clock', widgetType: 'CLOCK', x, y: 20, width: 20, height: 20,
  // A config of its own: the copy's first record (the create) then holds the
  // same design as the finished copy, so only the revision tells them apart.
  zIndex: 1, sortOrder: 0, defaultConfig: { format: '12h' }, sceneId: null, touchAction: null, locked: false,
});
const DEFAULT_SETTINGS: Settings = {
  description: null, orientation: 'LANDSCAPE', screenWidth: 1920, screenHeight: 1080,
  bgColor: '#ffffff', bgGradient: null, bgImage: null, isTouchEnabled: false, idleResetMs: 60000,
};

/**
 * The source design. `two-pages`: a kiosk with a start page "Home" (the clock
 * and a locked button that opens "Map") and a page "Map" (a ticker bound to a
 * live feed), with settings of its own.
 */
function newServer(sourceX = 10, shape: 'one-page' | 'two-pages' = 'one-page'): Server {
  const created = tick();
  const rows = new Map<string, Row>();
  const scene = (id: string, name: string, sortOrder: number, isDefault: boolean): Scene => ({ id, templateId: SOURCE_ID, name, sortOrder, isDefault });
  const source: Row = shape === 'one-page'
    ? { id: SOURCE_ID, name: 'E2E lobby', zones: [clock(sourceX)], createdAt: created, rev: created, isSource: true, settings: { ...DEFAULT_SETTINGS }, scenes: [] }
    : {
      id: SOURCE_ID, name: 'E2E kiosk', createdAt: created, rev: created, isSource: true,
      settings: { ...DEFAULT_SETTINGS, description: 'Lobby kiosk', bgColor: '#102030', isTouchEnabled: true, idleResetMs: 30000 },
      scenes: [scene('src-home', 'Home', 0, true), scene('src-map', 'Map', 1, false)],
      zones: [
        { ...clock(sourceX), sceneId: 'src-home' },
        {
          name: 'Go to map', widgetType: 'TEXT', x: 60, y: 60, width: 20, height: 10, zIndex: 2, sortOrder: 1,
          defaultConfig: { text: 'Map' }, touchAction: { type: 'goto-scene', target: 'src-map' }, sceneId: 'src-home', locked: true,
        },
        {
          name: 'Feed', widgetType: 'TICKER', x: 0, y: 85, width: 100, height: 15, zIndex: 1, sortOrder: 2,
          defaultConfig: { customSync: true, customUrl: 'http://api.invalid/feed.json', customFormat: 'json' }, touchAction: null, sceneId: 'src-map', locked: false,
        },
      ],
    };
  rows.set(SOURCE_ID, source);
  return {
    rows, byKey: new Map(), creates: [], writes: [], deletes: [], pagesMade: [], failCopyWrites: 0,
    faults: { drop: { copy: 0, source: 0 }, lose: { copy: 0, source: 0 }, copyReadsFail: false },
  };
}
const copies = (server: Server) => [...server.rows.values()].filter((r) => !r.isSource);
/** The design writes the server accepted for one record. */
const okWrites = (server: Server, id: string) => server.writes.filter((w) => w.id === id && w.outcome === 'ok');

const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const trimmed = (v: unknown) => (typeof v === 'string' ? v.trim() : v);
/**
 * A zone as the API stores it. The create (POST /templates) writes no page,
 * no page link and no touch action, and keeps an empty config as none; a
 * design write keeps every field it is sent (`commitDesign`).
 */
function storedZone(z: ZoneRow, i: number, from: 'create' | 'design'): ZoneRow {
  const cfg = z.defaultConfig as Record<string, unknown> | null | undefined;
  return {
    name: String(trimmed(z.name)), widgetType: String(trimmed(z.widgetType)),
    x: z.x, y: z.y, width: z.width, height: z.height,
    zIndex: (z.zIndex as number | undefined) ?? 0, sortOrder: (z.sortOrder as number | undefined) ?? i,
    defaultConfig: from === 'create' ? (cfg && Object.keys(cfg).length ? clone(cfg) : null) : (cfg ? clone(cfg) : null),
    touchAction: from === 'create' || z.touchAction == null ? null : clone(z.touchAction),
    sceneId: from === 'create' || !z.sceneId ? null : String(trimmed(z.sceneId)),
    locked: z.locked === true,
  };
}
/** The settings a design write stores (`settingsData`): a field left out keeps its value. */
function storeSettings(row: Row, b: Body) {
  const s = row.settings;
  if (typeof b.name === 'string' && b.name.trim()) row.name = b.name.trim();
  if (b.description !== undefined) s.description = b.description == null ? null : b.description.trim();
  if (b.orientation) s.orientation = b.orientation.trim();
  if (b.screenWidth) s.screenWidth = b.screenWidth;
  if (b.screenHeight) s.screenHeight = b.screenHeight;
  for (const k of ['bgColor', 'bgGradient', 'bgImage'] as const) {
    if (b[k] !== undefined) s[k] = b[k] == null ? null : String(b[k]).trim();
  }
  // A template states its background (template-background.ts backgroundToPersist).
  if (!s.bgColor && !s.bgGradient && !s.bgImage) s.bgColor = '#ffffff';
  if (typeof b.isTouchEnabled === 'boolean') s.isTouchEnabled = b.isTouchEnabled;
  if (typeof b.idleResetMs === 'number') s.idleResetMs = Math.max(5_000, Math.min(600_000, b.idleResetMs));
}

function answer(row: Row) {
  return {
    id: row.id, name: row.name, tenantId: SCHOOL_ID, isSystem: false, ...row.settings,
    createdAt: new Date(row.createdAt).toISOString(),
    updatedAt: new Date(row.rev).toISOString(),
    zones: row.zones.map((z, i) => ({ ...clone(z), id: `${row.id}-zone-${i + 1}`, templateId: row.id })),
    scenes: row.scenes.map((sc) => ({ ...sc })),
  };
}

async function mockApi(context: BrowserContext, server: Server) {
  const cors = (route: Route, respond: () => unknown) =>
    route.request().method() === 'OPTIONS'
      ? route.fulfill({ status: 204, headers: CORS_HEADERS, body: '' })
      : respond();
  const json = (route: Route, body: unknown, status = 200) =>
    cors(route, () => route.fulfill({ status, contentType: 'application/json', headers: CORS_HEADERS, body: JSON.stringify(body) }));
  const empty = (route: Route) => cors(route, () => route.fulfill({ status: 204, headers: CORS_HEADERS, body: '' }));

  await context.route(/http:\/\/api\.invalid\/.*/, empty);
  await context.route('**/api/v1/**', empty);
  await context.route('**/auth/me', (route) => json(route, FAKE_USER));
  await context.route('**/tenants', (route) => json(route, [{ id: SCHOOL_ID, name: 'E2E School', slug: SCHOOL_ID, vertical: 'K12' }]));
  await context.route('**/tenants/accessible', (route) => json(route, [{ id: SCHOOL_ID, name: 'E2E School', slug: SCHOOL_ID }]));
  await context.route('**/branding/me', (route) => json(route, {}));
  await context.route('**/screens', (route) => json(route, []));
  await context.route('**/playlists', (route) => json(route, []));
  await context.route('**/assets**', (route) => json(route, []));

  await context.route(/\/api\/v1\/templates(\/[^?]*)?(\?.*)?$/, (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return empty(route);
    const path = new URL(req.url()).pathname.replace(/^.*\/api\/v1/, '');
    const parts = path.split('/').filter(Boolean); // ['templates', id?, sub?, subId?]
    const method = req.method();
    const body = () => JSON.parse(req.postData() || '{}') as Body;

    if (parts.length === 1) {
      if (method !== 'POST') return json(route, [answer(server.rows.get(SOURCE_ID)!)]);
      const b = body();
      server.creates.push(b);
      const key = String(b.idempotencyKey ?? '');
      const existing = key && server.byKey.get(key);
      if (existing && server.rows.has(existing)) return json(route, answer(server.rows.get(existing)!), 201);
      const id = `e2e-copy-${server.byKey.size + 1}`;
      if (key) server.byKey.set(key, id);
      const at = tick();
      const w = b.screenWidth || 3840;
      const h = b.screenHeight || 2160;
      server.rows.set(id, {
        id, name: (b.name ?? '').trim(), createdAt: at, rev: at, scenes: [],
        zones: (b.zones ?? []).map((z, i) => storedZone(z, i, 'create')),
        settings: {
          ...DEFAULT_SETTINGS, description: b.description || null, screenWidth: w, screenHeight: h,
          orientation: b.orientation || (h > w ? 'PORTRAIT' : 'LANDSCAPE'),
          bgColor: b.bgColor || (!b.bgGradient && !b.bgImage ? '#ffffff' : null), bgGradient: b.bgGradient || null, bgImage: b.bgImage || null,
        },
      });
      return json(route, answer(server.rows.get(id)!), 201);
    }
    const id = parts[1];
    const row = server.rows.get(id);
    const sub = parts[2];
    if (['usage-summary', 'backdrops'].includes(id)) return json(route, id === 'usage-summary' ? {} : []);
    if (!row) return json(route, { code: 'TEMPLATE_NOT_FOUND', message: 'Not found' }, 404);
    if (!sub) {
      if (method === 'DELETE') { server.deletes.push(id); server.rows.delete(id); return json(route, { ok: true }); }
      if (method === 'GET') {
        // A read that gets no answer at all.
        if (!row.isSource && server.faults.copyReadsFail) return route.abort('failed');
        return json(route, answer(row));
      }
    }
    // Pages: made, listed and marked as the start page. None of it moves the
    // template's revision (proven against a real database:
    // template-copy-revision.postgres.spec.ts).
    if (sub === 'scenes') {
      if (method === 'GET' && !parts[3]) return json(route, row.scenes.map((sc) => ({ ...sc })));
      if (method === 'POST' && !parts[3]) {
        const name = String(body().name ?? '').trim();
        if (row.scenes.some((sc) => sc.name === name)) return json(route, { code: 'TEMPLATE_SCENE_NAME_TAKEN', message: 'A page with that name exists' }, 409);
        const sc: Scene = { id: `${id}-page-${row.scenes.length + 1}`, templateId: id, name, sortOrder: row.scenes.length, isDefault: false };
        row.scenes.push(sc);
        server.pagesMade.push({ templateId: id, name });
        return json(route, { ...sc }, 201);
      }
      if (method === 'PUT' && parts[3]) {
        const sc = row.scenes.find((p) => p.id === parts[3]);
        if (!sc) return json(route, { code: 'TEMPLATE_SCENE_NOT_FOUND', message: 'Not found' }, 404);
        const b = body() as { isDefault?: boolean; name?: string };
        if (b.isDefault === true) for (const p of row.scenes) p.isDefault = p.id === sc.id;
        if (typeof b.name === 'string' && b.name.trim()) sc.name = b.name.trim();
        return json(route, { ...sc });
      }
      return json(route, []);
    }
    if (sub === 'versions') return json(route, []);
    const isDesignWrite = method === 'PUT' && (sub === 'document' || sub === 'zones' || !sub);
    if (!isDesignWrite) return json(route, []);
    const b = body();
    const x = Array.isArray(b.zones) ? Number(b.zones[0]?.x) : NaN;
    const expected = typeof b.expectedUpdatedAt === 'string' ? b.expectedUpdatedAt : undefined;
    const who = row.isSource ? 'source' : 'copy';
    // Lost on the way: the server never sees it.
    if (server.faults.drop[who] > 0) {
      server.faults.drop[who] -= 1;
      server.writes.push({ id, expectedUpdatedAt: expected, x, outcome: 'dropped' });
      return route.abort('failed');
    }
    if (!row.isSource && server.failCopyWrites > 0) {
      server.failCopyWrites -= 1;
      server.writes.push({ id, expectedUpdatedAt: expected, x, outcome: 'failed' });
      return json(route, { message: 'Service unavailable' }, 503);
    }
    // The API's guard: a named revision older than the row's is refused; no
    // name at all is accepted (assertNotStale opts out).
    if (expected && row.rev > Date.parse(expected)) {
      server.writes.push({ id, expectedUpdatedAt: expected, x, outcome: 'stale' });
      return json(route, { code: 'TEMPLATE_STALE', message: 'Someone else saved', serverUpdatedAt: new Date(row.rev).toISOString() }, 409);
    }
    // A page this layout names must be one of the template's (assertLayoutWritable).
    const pageIds = new Set(row.scenes.map((sc) => sc.id));
    if (Array.isArray(b.zones) && b.zones.some((z) => z.sceneId && !pageIds.has(String(z.sceneId)))) {
      return json(route, { code: 'TEMPLATE_ZONE_SCENE_MISMATCH', message: "Zones reference scene ids that don't belong to this template" }, 400);
    }
    if (sub !== 'zones') storeSettings(row, b);
    if (Array.isArray(b.zones)) row.zones = b.zones.map((z, i) => storedZone(z, i, 'design'));
    row.rev = Math.max(tick(), row.rev + 1);
    server.writes.push({ id, expectedUpdatedAt: expected, x, outcome: 'ok' });
    // Committed — and the answer never reaches the tab.
    if (server.faults.lose[who] > 0) {
      server.faults.lose[who] -= 1;
      return route.abort('failed');
    }
    return json(route, answer(row));
  });
  await context.addInitScript(() => {
    try { localStorage.setItem('edu_cms_eula_accepted_v1.0', '1'); } catch { /* ignore */ }
  });
}

async function openBuilder(page: Page, id: string, zonesOnScreen = 1) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/${SCHOOL_ID}/templates/builder/${id}`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('tab', { name: /^widgets$/i }).waitFor({ state: 'visible', timeout: 90_000 });
  await expect(page.locator('[data-zone-id]')).toHaveCount(zonesOnScreen);
}

/** The clock's left edge as a percent of the canvas, to the nearest whole. */
async function clockX(page: Page): Promise<number> {
  return page.locator('[data-zone-id]').first().evaluate((el) => {
    const frame = (el as HTMLElement).offsetParent as HTMLElement;
    const a = el.getBoundingClientRect();
    const b = frame.getBoundingClientRect();
    return Math.round(((a.left - b.left) / b.width) * 100);
  });
}

async function nudgeRight(page: Page, times: number) {
  const zone = page.locator('[data-zone-id]').first();
  await zone.click();
  await expect(zone).toHaveAttribute('aria-pressed', 'true');
  for (let i = 0; i < times; i++) await page.keyboard.press('ArrowRight');
}

/** Tab A: "Save as copy" whose design write fails — the error bar offers "Try again". */
async function saveAsCopyThatFails(page: Page, server: Server) {
  server.failCopyWrites = 1;
  await page.locator('[data-zone-id]').first().click();
  await page.keyboard.press('Control+Shift+S');
  await page.getByRole('button', { name: /create copy/i }).click();
  await expect(page.getByTestId('save-error-bar')).toBeVisible();
  expect(copies(server)).toHaveLength(1);
  return copies(server)[0].id;
}

/** Tab B: opens the copy, moves the clock to 18 % and saves (guarded, accepted). */
async function otherTabMovesClockTo18(context: BrowserContext, server: Server, copyId: string) {
  const b = await context.newPage();
  await openBuilder(b, copyId);
  await expect.poll(() => clockX(b)).toBe(10);
  await nudgeRight(b, 8);
  await expect.poll(() => clockX(b)).toBe(18);
  await b.keyboard.press('Control+s');
  await expect.poll(() => server.rows.get(copyId)!.zones[0].x).toBe(18);
  const theirs = server.writes.filter((w) => w.id === copyId && w.outcome === 'ok');
  expect(theirs).toHaveLength(1);
  expect(theirs[0].expectedUpdatedAt).toBeTruthy(); // the other tab's save carried its revision check
  await b.close();
}

const question = (page: Page) => page.getByRole('dialog').filter({ hasText: /changed somewhere else/i });

test.describe('Save as copy — "Try again" keeps work saved into the copy elsewhere', () => {
  test.describe.configure({ timeout: 180_000 });

  test('the reproduction: after "Try again" the copy still holds 18 %, nothing was written, and the question is on screen', async ({ context, page }) => {
    const server = newServer();
    await mockApi(context, server);
    await openBuilder(page, SOURCE_ID);
    const copyId = await saveAsCopyThatFails(page, server);
    await otherTabMovesClockTo18(context, server, copyId);

    const writesBefore = server.writes.length;
    await page.getByTestId('save-error-bar').getByRole('button', { name: /try again/i }).click();
    // The retry has settled: it asked, or it finished and opened the copy.
    await expect.poll(async () => (await question(page).count()) > 0 || page.url().endsWith(`/templates/builder/${copyId}`), { timeout: 30_000 }).toBe(true);
    // The copy still holds the other tab's 18 %, nothing was written to it,
    // and no copy was removed.
    expect(server.rows.get(copyId)!.zones[0].x).toBe(18);
    expect(server.writes.slice(writesBefore).filter((w) => w.id === copyId)).toEqual([]);
    expect(server.deletes).toEqual([]);
    expect(copies(server)).toHaveLength(1);
    await expect(question(page)).toBeVisible();
    await expect(question(page)).toContainText(copies(server)[0].name);
  });

  test('"Save my work as a separate copy": two records, the changed copy untouched', async ({ context, page }) => {
    const server = newServer();
    await mockApi(context, server);
    await openBuilder(page, SOURCE_ID);
    const copyId = await saveAsCopyThatFails(page, server);
    await otherTabMovesClockTo18(context, server, copyId);
    await page.getByTestId('save-error-bar').getByRole('button', { name: /try again/i }).click();
    await question(page).getByRole('button', { name: /separate copy/i }).click();

    await expect.poll(() => copies(server).length, { timeout: 30_000 }).toBe(2);
    const second = copies(server).find((r) => r.id !== copyId)!;
    await expect(page).toHaveURL(new RegExp(`/templates/builder/${second.id}$`), { timeout: 30_000 });
    expect(server.rows.get(copyId)!.zones[0].x).toBe(18);
    expect(second.zones[0].x).toBe(10);
    // A new operation: a new idempotency key.
    expect(server.creates).toHaveLength(2);
    expect(server.creates[1].idempotencyKey).not.toBe(server.creates[0].idempotencyKey);
    expect(server.writes.filter((w) => w.id === copyId && w.outcome !== 'failed').map((w) => w.x)).toEqual([18]);
  });

  test('"Replace that copy with my work": one record at 10 %, written on the revision the question was asked about', async ({ context, page }) => {
    const server = newServer();
    await mockApi(context, server);
    await openBuilder(page, SOURCE_ID);
    const copyId = await saveAsCopyThatFails(page, server);
    await otherTabMovesClockTo18(context, server, copyId);
    const askedAbout = new Date(server.rows.get(copyId)!.rev).toISOString();
    await page.getByTestId('save-error-bar').getByRole('button', { name: /try again/i }).click();
    await question(page).getByRole('button', { name: /replace that copy/i }).click();

    await expect(page).toHaveURL(new RegExp(`/templates/builder/${copyId}$`), { timeout: 30_000 });
    expect(copies(server)).toHaveLength(1);
    expect(server.rows.get(copyId)!.zones[0].x).toBe(10);
    const mine = server.writes.filter((w) => w.id === copyId && w.outcome === 'ok' && w.x === 10);
    expect(mine).toHaveLength(1);
    expect(mine[0].expectedUpdatedAt).toBe(askedAbout); // still guarded
  });

  test('"Replace" when a third change lands meanwhile asks again instead of overwriting it', async ({ context, page }) => {
    const server = newServer();
    await mockApi(context, server);
    await openBuilder(page, SOURCE_ID);
    const copyId = await saveAsCopyThatFails(page, server);
    await otherTabMovesClockTo18(context, server, copyId);
    await page.getByTestId('save-error-bar').getByRole('button', { name: /try again/i }).click();
    await expect(question(page)).toBeVisible({ timeout: 30_000 });
    // A third change, saved while the question is open.
    const row = server.rows.get(copyId)!;
    row.zones = [clock(30)];
    row.rev = Math.max(tick(), row.rev + 1);
    const writesBefore = server.writes.length;
    await question(page).getByRole('button', { name: /replace that copy/i }).click();

    // Asked again (the retry re-reads the copy before writing); nothing sent.
    await expect.poll(() => server.writes.length, { timeout: 5_000 }).toBe(writesBefore);
    await expect(question(page)).toBeVisible({ timeout: 30_000 });
    expect(server.rows.get(copyId)!.zones[0].x).toBe(30);
    expect(server.writes.slice(writesBefore)).toEqual([]);
    await expect(page).toHaveURL(new RegExp(`/templates/builder/${SOURCE_ID}$`));
  });

  test('"Keep editing": nothing is written, one record at 18 %, the source design stays open with its unsaved work', async ({ context, page }) => {
    // The source is saved at 8 %; the operator moves the clock to 10 % and does
    // not save the source — that is the unsaved work that must stay unsaved.
    const server = newServer(8);
    await mockApi(context, server);
    await openBuilder(page, SOURCE_ID);
    await nudgeRight(page, 2);
    await expect.poll(() => clockX(page)).toBe(10);
    const copyId = await saveAsCopyThatFails(page, server);
    expect(server.rows.get(copyId)!.zones[0].x).toBe(10);
    await otherTabMovesClockTo18(context, server, copyId);
    const writesBefore = server.writes.length;
    await page.getByTestId('save-error-bar').getByRole('button', { name: /try again/i }).click();
    await question(page).getByRole('button', { name: /keep editing/i }).click();

    await expect(question(page)).toHaveCount(0);
    await expect(page).toHaveURL(new RegExp(`/templates/builder/${SOURCE_ID}$`));
    expect(await clockX(page)).toBe(10);
    await expect(page.getByText(/^\s*unsaved\s*$/i).first()).toBeVisible();
    expect(server.writes.slice(writesBefore)).toEqual([]);
    expect(server.rows.get(SOURCE_ID)!.zones[0].x).toBe(8); // the source was not saved either
    expect(copies(server)).toHaveLength(1);
    expect(server.rows.get(copyId)!.zones[0].x).toBe(18);
  });

  test('a plain 503 retry with nobody else involved: one record, no question, the design complete and guarded', async ({ page, context }) => {
    const server = newServer();
    await mockApi(context, server);
    await openBuilder(page, SOURCE_ID);
    const copyId = await saveAsCopyThatFails(page, server);
    const createdRev = new Date(server.rows.get(copyId)!.rev).toISOString();
    await page.getByTestId('save-error-bar').getByRole('button', { name: /try again/i }).click();

    await expect(page).toHaveURL(new RegExp(`/templates/builder/${copyId}$`), { timeout: 30_000 });
    await expect(question(page)).toHaveCount(0);
    expect(copies(server)).toHaveLength(1);
    expect(server.creates).toHaveLength(1);
    expect(server.rows.get(copyId)!.zones[0].x).toBe(10);
    const ok = server.writes.filter((w) => w.id === copyId && w.outcome === 'ok');
    expect(ok).toHaveLength(1);
    expect(ok[0].expectedUpdatedAt).toBe(createdRev); // on the revision its own create was given
  });
});

// ── An unanswered write is read back and judged ─────────────────────────────
// (a defect found in review, 2026-12-15). One operator, one tab throughout.

/** The bar that says a save could not be confirmed (never "changed somewhere else"). */
const unconfirmed = (page: Page) => page.getByTestId('save-unconfirmed-bar');
const conflictBar = (page: Page) => page.getByTestId('save-conflict-bar');
const onCopy = (page: Page, id: string) => page.url().endsWith(`/templates/builder/${id}`);

/** "Save as copy" of the design on screen, named as offered. */
async function saveAsCopy(page: Page) {
  await page.keyboard.press('Control+Shift+S');
  await page.getByRole('button', { name: /create copy/i }).click();
}

/** Every request the copy got after it was made: no second write, no stale one, nothing deleted. */
function expectOneCopyOneWrite(server: Server, copyId: string) {
  expect(copies(server)).toHaveLength(1);
  expect(server.creates).toHaveLength(1);
  expect(server.deletes).toEqual([]);
  expect(okWrites(server, copyId)).toHaveLength(1);
  expect(server.writes.filter((w) => w.id === copyId && w.outcome === 'stale')).toEqual([]);
}

test.describe('Save as copy — a write whose answer is lost is read back, never resent blind', () => {
  test.describe.configure({ timeout: 180_000 });

  test('the copy write committed and its answer was lost: the editor finishes on the copy, one write, no question', async ({ page, context }) => {
    const server = newServer(8);
    server.faults.lose.copy = 1;
    await mockApi(context, server);
    await openBuilder(page, SOURCE_ID);
    await nudgeRight(page, 2);
    await expect.poll(() => clockX(page)).toBe(10);
    await saveAsCopy(page);
    await expect.poll(() => copies(server).length).toBe(1);
    const copy = copies(server)[0];
    // The copy's own design write committed. (The create already carries the
    // clock at 10 %, so x alone would be satisfied by the create.)
    await expect.poll(() => okWrites(server, copy.id).length, { timeout: 30_000 }).toBe(1);
    expect(server.faults.lose.copy, 'the answer to that write was really lost').toBe(0);
    expect(copy.rev).toBeGreaterThan(copy.createdAt);
    const landedRev = copy.rev;

    await expect.poll(async () => onCopy(page, copy.id) || await question(page).isVisible(), { timeout: 30_000 }).toBe(true);
    await expect(question(page), 'The only edit is already stored in the copy').toHaveCount(0);
    expect(onCopy(page, copy.id)).toBe(true);
    expectOneCopyOneWrite(server, copy.id);
    // Nothing was sent again: the one write is the only design write the copy saw.
    expect(server.writes.filter((w) => w.id === copy.id)).toHaveLength(1);
    expect(copy.rev, 'no second revision of the same design').toBe(landedRev);
    expect(copy.zones[0].x).toBe(10);
    expect(server.rows.get(SOURCE_ID)!.zones[0].x).toBe(8);
    await expect.poll(() => clockX(page), { timeout: 30_000 }).toBe(10);
    await expect(unconfirmed(page)).toHaveCount(0);

    // The opened copy saves on the revision the server holds: accepted, not stale.
    await nudgeRight(page, 1);
    await expect.poll(() => clockX(page)).toBe(11);
    await page.keyboard.press('Control+s');
    await expect.poll(() => okWrites(server, copy.id).length, { timeout: 30_000 }).toBe(2);
    expect(okWrites(server, copy.id)[1].expectedUpdatedAt).toBe(new Date(landedRev).toISOString());
    expect(server.writes.filter((w) => w.outcome === 'stale')).toEqual([]);
    await expect(conflictBar(page)).toHaveCount(0);
  });

  test('the copy write never reached the server: the copy as made is not taken for a finished copy — written once, guarded', async ({ page, context }) => {
    const server = newServer(8);
    server.faults.drop.copy = 1;
    await mockApi(context, server);
    await openBuilder(page, SOURCE_ID);
    await nudgeRight(page, 2);
    await expect.poll(() => clockX(page)).toBe(10);
    await saveAsCopy(page);
    await expect.poll(() => copies(server).length).toBe(1);
    const copy = copies(server)[0];

    await expect.poll(async () => onCopy(page, copy.id) || await question(page).isVisible(), { timeout: 30_000 }).toBe(true);
    await expect(question(page)).toHaveCount(0);
    expect(onCopy(page, copy.id)).toBe(true);
    expect(server.writes.filter((w) => w.id === copy.id).map((w) => w.outcome)).toEqual(['dropped', 'ok']);
    expectOneCopyOneWrite(server, copy.id);
    // Written on the revision its own create was given, and it moved the copy on.
    expect(okWrites(server, copy.id)[0].expectedUpdatedAt).toBe(new Date(copy.createdAt).toISOString());
    expect(copy.rev).toBeGreaterThan(copy.createdAt);
    expect(copy.zones[0].x).toBe(10);
  });

  test('the copy cannot be read back: "could not confirm", never "changed somewhere else"; checking again finishes the one copy', async ({ page, context }) => {
    const server = newServer(8);
    server.faults.lose.copy = 1;
    server.faults.copyReadsFail = true;
    await mockApi(context, server);
    await openBuilder(page, SOURCE_ID);
    await nudgeRight(page, 2);
    await expect.poll(() => clockX(page)).toBe(10);
    await saveAsCopy(page);
    await expect.poll(() => copies(server).length).toBe(1);
    const copy = copies(server)[0];
    await expect.poll(() => okWrites(server, copy.id).length, { timeout: 30_000 }).toBe(1);

    // Settled: a question, or the neutral bar (the read is retried for ~11 s first).
    await expect.poll(async () => (await question(page).count()) > 0 || (await unconfirmed(page).count()) > 0, { timeout: 60_000 }).toBe(true);
    await expect(question(page), 'nobody else changed the copy, and the editor cannot know otherwise').toHaveCount(0);
    await expect(unconfirmed(page)).toContainText(/could not confirm/i);
    await expect(unconfirmed(page)).toContainText(copy.name);
    await expect(unconfirmed(page).getByRole('button', { name: /check again/i })).toBeVisible();
    await expect(unconfirmed(page).getByRole('button', { name: /open the copy/i })).toBeVisible();
    expect(server.writes.filter((w) => w.id === copy.id), 'nothing was sent again').toHaveLength(1);
    expect(onCopy(page, copy.id)).toBe(false);

    server.faults.copyReadsFail = false;
    await unconfirmed(page).getByRole('button', { name: /check again/i }).click();
    await expect(page).toHaveURL(new RegExp(`/templates/builder/${copy.id}$`), { timeout: 30_000 });
    await expect(question(page)).toHaveCount(0);
    expectOneCopyOneWrite(server, copy.id);
    expect(server.writes.filter((w) => w.id === copy.id)).toHaveLength(1);
    await expect.poll(() => clockX(page), { timeout: 30_000 }).toBe(10);
  });

  test('a two-page kiosk with a page link, a locked button and a live feed: the lost answer is recognised in full — one copy, its two pages, one write', async ({ page, context }) => {
    const server = newServer(8, 'two-pages');
    server.faults.lose.copy = 1;
    await mockApi(context, server);
    await openBuilder(page, SOURCE_ID, 2);
    await nudgeRight(page, 2);
    await expect.poll(() => clockX(page)).toBe(10);
    await saveAsCopy(page);
    await expect.poll(() => copies(server).length).toBe(1);
    const copy = copies(server)[0];
    await expect.poll(() => okWrites(server, copy.id).length, { timeout: 30_000 }).toBe(1);
    expect(server.faults.lose.copy).toBe(0);

    await expect.poll(async () => onCopy(page, copy.id) || await question(page).isVisible(), { timeout: 30_000 }).toBe(true);
    await expect(question(page)).toHaveCount(0);
    expect(onCopy(page, copy.id)).toBe(true);
    expectOneCopyOneWrite(server, copy.id);
    expect(server.writes.filter((w) => w.id === copy.id)).toHaveLength(1);
    // Its pages, made once each; the copy of the start page is the start page.
    expect(server.pagesMade.filter((p) => p.templateId === copy.id).map((p) => p.name)).toEqual(['Home', 'Map']);
    const home = copy.scenes.find((sc) => sc.name === 'Home')!;
    const map = copy.scenes.find((sc) => sc.name === 'Map')!;
    expect(copy.scenes.filter((sc) => sc.isDefault).map((sc) => sc.id)).toEqual([home.id]);
    // The design in full: settings, pages, the link, the lock, the live feed.
    expect(copy.settings).toMatchObject({ description: 'Lobby kiosk', bgColor: '#102030', isTouchEnabled: true, idleResetMs: 30000 });
    const [clk, button, feed] = copy.zones;
    expect(clk).toMatchObject({ x: 10, sceneId: home.id });
    expect(button).toMatchObject({ sceneId: home.id, locked: true, touchAction: { type: 'goto-scene', target: map.id } });
    expect(feed).toMatchObject({ sceneId: map.id, defaultConfig: { customSync: true, customUrl: 'http://api.invalid/feed.json', customFormat: 'json' } });
    expect(server.rows.get(SOURCE_ID)!.zones[0].x).toBe(8);
  });
});

test.describe('Save — the same lost answer on a template\'s own Save', () => {
  test.describe.configure({ timeout: 180_000 });

  /** Settled: a bar (conflict, could-not-confirm, error), or neither "Saving…" nor "Unsaved". */
  async function settled(page: Page) {
    await expect.poll(async () => {
      if ((await conflictBar(page).count()) > 0 || (await unconfirmed(page).count()) > 0 || (await page.getByTestId('save-error-bar').count()) > 0) return true;
      const saving = await page.getByRole('status').filter({ hasText: /saving/i }).count();
      return saving === 0 && (await page.getByText(/^\s*unsaved\s*$/i).count()) === 0;
    }, { timeout: 40_000 }).toBe(true);
  }

  test('Save committed and its answer was lost: no conflict bar, the template is saved, and the next Save goes on the revision found', async ({ page, context }) => {
    const server = newServer(8);
    server.faults.lose.source = 1;
    await mockApi(context, server);
    await openBuilder(page, SOURCE_ID);
    await nudgeRight(page, 2);
    await expect.poll(() => clockX(page)).toBe(10);
    await page.keyboard.press('Control+s');
    await expect.poll(() => okWrites(server, SOURCE_ID).length, { timeout: 30_000 }).toBe(1);
    expect(server.faults.lose.source, 'the answer to that write was really lost').toBe(0);
    const landedRev = server.rows.get(SOURCE_ID)!.rev;
    await settled(page);

    await expect(conflictBar(page), 'the template holds exactly this edit; nobody else saved').toHaveCount(0);
    await expect(unconfirmed(page)).toHaveCount(0);
    await expect(page.getByText(/^\s*unsaved\s*$/i)).toHaveCount(0);
    expect(server.writes.filter((w) => w.id === SOURCE_ID).map((w) => w.outcome)).toEqual(['ok']);
    expect(server.rows.get(SOURCE_ID)!.rev).toBe(landedRev);
    expect(server.rows.get(SOURCE_ID)!.zones[0].x).toBe(10);

    await nudgeRight(page, 1);
    await expect.poll(() => clockX(page)).toBe(11);
    await page.keyboard.press('Control+s');
    await expect.poll(() => okWrites(server, SOURCE_ID).length, { timeout: 30_000 }).toBe(2);
    expect(okWrites(server, SOURCE_ID)[1].expectedUpdatedAt).toBe(new Date(landedRev).toISOString());
    expect(server.writes.filter((w) => w.outcome === 'stale')).toEqual([]);
    await expect(conflictBar(page)).toHaveCount(0);
  });

  test('Save never reached the server: written once more, guarded on the same revision', async ({ page, context }) => {
    const server = newServer(8);
    server.faults.drop.source = 1;
    await mockApi(context, server);
    await openBuilder(page, SOURCE_ID);
    const openedAt = new Date(server.rows.get(SOURCE_ID)!.rev).toISOString();
    await nudgeRight(page, 2);
    await expect.poll(() => clockX(page)).toBe(10);
    await page.keyboard.press('Control+s');
    await expect.poll(() => okWrites(server, SOURCE_ID).length, { timeout: 30_000 }).toBe(1);
    await settled(page);
    await expect(conflictBar(page)).toHaveCount(0);
    expect(server.writes.filter((w) => w.id === SOURCE_ID).map((w) => w.outcome)).toEqual(['dropped', 'ok']);
    expect(okWrites(server, SOURCE_ID)[0].expectedUpdatedAt).toBe(openedAt);
    expect(server.rows.get(SOURCE_ID)!.zones[0].x).toBe(10);
  });
});
