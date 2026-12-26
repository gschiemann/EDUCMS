/**
 * A basic user builds a TOUCH template from scratch — the whole journey, the
 * way a person does it, and then the screen itself (2026-12-02).
 *
 * The owner's words: "building a touch template from scratch and that it's
 * easy, it works, and any basic user could do it." A walkthrough of exactly
 * that found a first-time user could not get there without tricks. This spec
 * is that walkthrough as a test:
 *
 *   New template → "Will people touch this screen?" → a blank portrait board
 *   that already has a Home page → a real Button with a label → "When tapped →
 *   Go to page" → three pages with Home / Back buttons that are already linked
 *   → Save → Preview that shows ONE page and follows taps → close, reopen,
 *   nothing lost and no false "you have unsaved changes" → the template on a
 *   screen with touch: tap through every page, walk away, it returns Home.
 *
 * The first test is the journey end to end. The tests after it pin one fix
 * each, so a regression names the thing that broke instead of "the journey".
 *
 * Harness: the real dashboard and the real player against a STATEFUL mocked
 * API (create / save / pages round-trip like the server), same pattern as
 * builder-pages-strip.spec.ts and helpers/mock-player.ts.
 */
import { test, expect, type Browser, type Page, type Route } from '@playwright/test';
import { E2E_ORIGIN } from './helpers/e2e-origin';
import { bootMockPlayer, playerIds, playerManifest } from './helpers/mock-player';
// The palette's own catalog, read in Node, so the bottom-bar test below covers
// every widget type a person can add without a hand-kept list.
import '../../src/components/widgets/variants-register';
import { listVariants } from '../../src/components/widgets/variants';

const SCHOOL_ID = 'e2e-school';
const TPL = 'tpl-touch-scratch';
const CORS: Record<string, string> = {
  'Access-Control-Allow-Origin': E2E_ORIGIN,
  'Access-Control-Allow-Credentials': 'true',
  'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
  'Access-Control-Allow-Headers': 'authorization,content-type,x-csrf-token,x-requested-with',
};
const USER = { id: 'u1', email: 'e2e-user', role: 'SCHOOL_ADMIN', tenantId: SCHOOL_ID, canTriggerPanic: false };
const PNG_1PX = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

type Scene = { id: string; templateId: string; name: string; sortOrder: number; isDefault: boolean };
type ZoneRow = {
  id: string; name: string; widgetType: string;
  x: number; y: number; width: number; height: number; zIndex: number; sortOrder: number;
  defaultConfig: Record<string, unknown> | null; sceneId: string | null; touchAction: { type: string; target?: string } | null;
  locked?: boolean;
};
type TemplateRow = {
  id: string; name: string; tenantId: string; isSystem: boolean; category: string;
  screenWidth: number; screenHeight: number; orientation: string; bgColor: string;
  isTouchEnabled: boolean; idleResetMs: number; updatedAt: string; createdAt: string;
};
/** The mocked server: one template, its pages, its zones, and what was asked of it. */
type Server = {
  template: TemplateRow | null;
  scenes: Scene[];
  zones: ZoneRow[];
  seq: number;
  calls: { templateDeletes: number; sceneDeletes: string[]; zoneSaves: number; metaSaves: Array<Record<string, unknown>> };
};

function newServer(): Server {
  return { template: null, scenes: [], zones: [], seq: 0, calls: { templateDeletes: 0, sceneDeletes: [], zoneSaves: 0, metaSaves: [] } };
}

/** A saved portrait template, for the tests that start in the builder. */
function seed(s: Server, opts: { touch: boolean; scenes?: Array<Partial<Scene> & { id: string; name: string }>; zones?: Array<Partial<ZoneRow> & { id: string; widgetType: string }> }) {
  s.template = {
    id: TPL, name: 'Front lobby', tenantId: SCHOOL_ID, isSystem: false, category: 'CUSTOM',
    screenWidth: 1080, screenHeight: 1920, orientation: 'PORTRAIT', bgColor: '#ffffff',
    isTouchEnabled: opts.touch, idleResetMs: 60000,
    updatedAt: '2026-12-01T10:00:00.000Z', createdAt: '2026-12-01T09:00:00.000Z',
  };
  s.scenes = (opts.scenes ?? []).map((p, i) => ({ templateId: TPL, sortOrder: i, isDefault: i === 0, ...p }));
  s.zones = (opts.zones ?? []).map((z, i) => ({
    name: `Zone ${i + 1}`, x: 10, y: 10 + i * 12, width: 40, height: 10, zIndex: i + 1, sortOrder: i,
    defaultConfig: {}, sceneId: null, touchAction: null, ...z,
  }));
}

const detail = (s: Server) => ({ ...s.template, zones: s.zones, scenes: s.scenes.slice().sort((a, b) => a.sortOrder - b.sortOrder) });

async function mockApi(page: Page, s: Server) {
  const json = (route: Route, body: unknown, status = 200) =>
    route.fulfill({ status, contentType: 'application/json', headers: CORS, body: JSON.stringify(body) });
  const none = (route: Route) => route.fulfill({ status: 204, headers: CORS, body: '' });

  await page.route(/http:\/\/api\.invalid\/.*/, async (route) => {
    const req = route.request();
    const method = req.method();
    if (method === 'OPTIONS') return none(route);
    const url = new URL(req.url());
    const path = url.pathname.replace(/^.*\/api\/v1/, '');
    const body = (): Record<string, any> => { try { return JSON.parse(req.postData() || '{}'); } catch { return {}; } };

    if (path === '/auth/me') return json(route, USER);
    if (path === '/tenants') return json(route, [{ id: SCHOOL_ID, name: 'E2E School', slug: SCHOOL_ID, vertical: 'K12' }]);
    if (path === '/tenants/accessible') return json(route, [{ id: SCHOOL_ID, name: 'E2E School', slug: SCHOOL_ID }]);
    if (path === '/branding/me') return json(route, {});
    if (path === '/assets/pic.png') return route.fulfill({ status: 200, contentType: 'image/png', headers: { 'Access-Control-Allow-Origin': '*' }, body: PNG_1PX });
    if (['/screens', '/playlists', '/schedules'].includes(path) || path.startsWith('/assets')) return json(route, []);
    if (path === '/templates/usage-summary') return json(route, {});

    if (path === '/templates' && method === 'GET') return json(route, s.template ? [detail(s)] : []);
    if (path === '/templates' && method === 'POST') {
      const b = body();
      const now = new Date().toISOString();
      s.template = {
        id: TPL, name: b.name, tenantId: SCHOOL_ID, isSystem: false, category: b.category || 'CUSTOM',
        screenWidth: b.screenWidth, screenHeight: b.screenHeight, orientation: b.orientation, bgColor: '#ffffff',
        isTouchEnabled: false, idleResetMs: 60000, updatedAt: now, createdAt: now,
      };
      s.zones = (b.zones || []).map((z: any, i: number) => ({
        id: `z-${++s.seq}`, name: z.name, widgetType: z.widgetType, x: z.x, y: z.y, width: z.width, height: z.height,
        zIndex: i + 1, sortOrder: i, defaultConfig: z.defaultConfig ?? null, sceneId: null, touchAction: null,
      }));
      s.scenes = [];
      return json(route, detail(s), 201);
    }
    if (!s.template) return none(route);

    if (path === `/templates/${TPL}` && method === 'GET') return json(route, detail(s));
    if (path === `/templates/${TPL}` && method === 'DELETE') { s.calls.templateDeletes += 1; return json(route, { deleted: true }); }
    if (path === `/templates/${TPL}` && method === 'PUT') {
      const { expectedUpdatedAt: _ignored, id: _id, ...patch } = body();
      s.calls.metaSaves.push(patch);
      Object.assign(s.template, patch, { updatedAt: new Date().toISOString() });
      return json(route, detail(s));
    }
    // Save is one request since 2026-12-12 (…/document: settings + layout); …/zones is the older-API fallback.
    const isDocument = path === `/templates/${TPL}/document` && method === 'PUT';
    if (isDocument) {
      const { expectedUpdatedAt: _ignored, id: _id, zones: _zones, ...patch } = body();
      s.calls.metaSaves.push(patch);
      Object.assign(s.template, patch);
    }
    if ((path === `/templates/${TPL}/zones` && method === 'PUT') || isDocument) {
      // Delete-all-and-recreate, like the server: every save hands out new ids.
      s.calls.zoneSaves += 1;
      s.zones = (body().zones || []).map((z: any, i: number) => ({
        id: `z-${++s.seq}`, name: z.name, widgetType: z.widgetType, x: z.x, y: z.y, width: z.width, height: z.height,
        zIndex: z.zIndex ?? i, sortOrder: i, defaultConfig: z.defaultConfig ?? null,
        sceneId: z.sceneId ?? null, touchAction: z.touchAction ?? null, locked: !!z.locked,
      }));
      s.template.updatedAt = new Date().toISOString();
      return json(route, detail(s));
    }
    if (path === `/templates/${TPL}/scenes` && method === 'GET') return json(route, detail(s).scenes);
    if (path === `/templates/${TPL}/scenes` && method === 'POST') {
      const made: Scene = { id: `scene-${++s.seq}`, templateId: TPL, name: body().name || 'Page', sortOrder: s.scenes.length, isDefault: false };
      s.scenes.push(made);
      return json(route, made, 201);
    }
    const one = path.match(new RegExp(`^/templates/${TPL}/scenes/([^/]+)$`));
    if (one) {
      const i = s.scenes.findIndex((p) => p.id === one[1]);
      if (i < 0) return json(route, { code: 'TEMPLATE_SCENE_NOT_FOUND' }, 404);
      if (method === 'PUT') {
        const patch = body();
        if (patch.isDefault) s.scenes.forEach((p) => { p.isDefault = false; });
        Object.assign(s.scenes[i], patch);
        return json(route, s.scenes[i]);
      }
      if (method === 'DELETE') {
        // The server's contract: `zones=delete` removes the page's widgets,
        // otherwise they move to the default page; links to it are cleared.
        const id = one[1];
        s.calls.sceneDeletes.push(`${id}${url.search}`);
        const def = s.scenes.find((p) => p.isDefault) ?? null;
        s.scenes.splice(i, 1);
        if (url.searchParams.get('zones') === 'delete') s.zones = s.zones.filter((z) => z.sceneId !== id);
        else s.zones.forEach((z) => { if (z.sceneId === id) z.sceneId = def?.id ?? null; });
        s.zones.forEach((z) => { if (z.touchAction?.type === 'goto-scene' && z.touchAction.target === id) z.touchAction = null; });
        // …and the same link kept inside a Button list row or an older Button
        // (apps/api/src/templates/scene-links.ts).
        const dead = (a: unknown) => {
          const x = a as { type?: unknown; target?: unknown } | null | undefined;
          return !!x && x.type === 'goto-scene' && x.target === id;
        };
        s.zones.forEach((z) => {
          const cfg = z.defaultConfig;
          if (!cfg) return;
          const next: Record<string, unknown> = { ...cfg };
          if (dead(next.action)) delete next.action;
          if (Array.isArray(next.buttons)) next.buttons = (next.buttons as unknown[]).map((b) => {
            if (!b || typeof b !== 'object') return b;
            const row: Record<string, unknown> = { ...(b as Record<string, unknown>) };
            if (dead(row.action)) delete row.action;
            if (row.goToPage === id) delete row.goToPage;
            return row;
          });
          z.defaultConfig = next;
        });
        return json(route, { ok: true });
      }
    }
    return none(route);
  });
  await page.addInitScript((user) => {
    try { localStorage.setItem('edu_cms_eula_accepted_v1.0', '1'); } catch { /* ignore */ }
    // The gallery is behind the session gate (the builder route is not): seed what the client reads.
    try {
      const b64 = (o: unknown) => btoa(JSON.stringify(o)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
      const token = `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ sub: user.id, tenantId: user.tenantId, role: user.role, exp: Math.floor(Date.now() / 1000) + 3600 })}.sig`;
      sessionStorage.setItem('edu_cms_token', token);
      sessionStorage.setItem('edu_cms_user', JSON.stringify(user));
    } catch { /* ignore */ }
  }, USER);
  await page.setViewportSize({ width: 1440, height: 900 }); // the laptop the walkthrough used
}

// ── What a person does in the builder ─────────────────────────────────────

const canvas = (page: Page) => page.locator('[data-template-canvas]').first();
const strip = (page: Page) => page.locator('[data-page-strip]');
const tab = (page: Page, name: RegExp) => page.getByRole('tab', { name });
const zoneOfType = (page: Page, type: string) => canvas(page).locator(`[data-zone-id][data-widget-type="${type}"]`);

async function openBuilder(page: Page) {
  await page.goto(`/${SCHOOL_ID}/templates/builder/${TPL}`, { waitUntil: 'domcontentloaded' });
  await tab(page, /^widgets$/i).waitFor({ state: 'visible', timeout: 60_000 });
  await canvas(page).waitFor({ state: 'visible', timeout: 60_000 });
}

/** Widgets → search → click the tile, like a person looking for "button". */
async function addWidget(page: Page, search: string, tileName: string) {
  await tab(page, /^widgets$/i).click();
  const box = page.getByRole('searchbox', { name: /search widgets/i });
  await box.fill(search);
  const tile = page.getByRole('button', { name: new RegExp(`^Add ${tileName}( to your empty board)?$`, 'i') }).first();
  await tile.scrollIntoViewIfNeeded();
  await tile.click();
}

async function openPage(page: Page, name: string) {
  await strip(page).getByRole('button', { name: new RegExp(`^Open page ${name}$`, 'i') }).click();
  await expect(strip(page).locator('[data-page-active="true"]')).toContainText(name);
}

async function renameOpenPage(page: Page, to: string) {
  await strip(page).getByRole('button', { name: /^Rename page$/i }).click();
  const input = strip(page).getByLabel(/Rename page/i);
  await input.fill(to);
  await input.press('Enter');
  await expect(strip(page).locator('[data-page-active="true"]')).toContainText(to);
}

/** Add a button, name it, and send it to a brand-new page — three steps, no jargon. */
async function addButtonToNewPage(page: Page, label: string) {
  await addWidget(page, 'button', 'Button');
  await tab(page, /^properties$/i).click();
  // A short wait of its own: when the Button tile is broken there is no such
  // field, and the journey should say so in seconds, not at its 5-minute limit.
  await expect(page.getByLabel('Button label')).toBeVisible({ timeout: 15_000 });
  await page.getByLabel('Button label').fill(label, { timeout: 15_000 });
  await expect(zoneOfType(page, 'TOUCH_BUTTON').filter({ hasText: label })).toBeVisible();
  const before = await strip(page).locator('[data-page-id]').count();
  await page.locator('[data-when-tapped] select').selectOption({ label: '+ New page…' });
  await expect(strip(page).locator('[data-page-id]')).toHaveCount(before + 1);
}

async function addText(page: Page, text: string) {
  await addWidget(page, 'text', 'Text');
  await tab(page, /^properties$/i).click();
  await page.getByPlaceholder('Your headline…').fill(text);
  await expect(canvas(page).getByText(text, { exact: true }).first()).toBeVisible();
}

async function save(page: Page, s: Server) {
  const before = s.calls.zoneSaves;
  await page.getByRole('button', { name: /^Save$/ }).click();
  await expect.poll(() => s.calls.zoneSaves, { timeout: 20_000 }).toBe(before + 1);
  await expect(page.getByRole('button', { name: /^Save$/ })).toBeDisabled();
}

/** The template on a screen: a paired, touch-capable portrait panel. */
async function openOnScreen(browser: Browser, s: Server, tag: string, viewport = { width: 540, height: 960 }) {
  const context = await browser.newContext({
    baseURL: E2E_ORIGIN, viewport, hasTouch: true, serviceWorkers: 'block',
  });
  const screen = await context.newPage();
  const ids = playerIds(tag);
  const manifest = {
    ...playerManifest(ids.screenId, 'images'),
    orientation: 'PORTRAIT',
    playlists: [{
      id: 'pl-touch', name: 'Front lobby', contentRev: `rev-${s.template!.updatedAt}`,
      schedule: { daysOfWeek: null, timeStart: null, timeEnd: null, mutedOverride: null },
      template: { ...detail(s) },
      items: [],
    }],
  };
  await bootMockPlayer(screen, { tag, kind: 'images', manifest: manifest as never });
  return { context, screen };
}

test.describe('a basic user builds a touch template from scratch', () => {
  test('the whole journey: create, three pages, buttons, save, preview, reopen, tap through on a screen, idle returns Home', async ({ page, browser }) => {
    test.setTimeout(300_000);
    const s = newServer();
    await mockApi(page, s);

    await test.step('New template asks whether people will touch the screen', async () => {
      await page.goto(`/${SCHOOL_ID}/templates`, { waitUntil: 'domcontentloaded' });
      await page.getByRole('button', { name: /new template/i }).first().click({ timeout: 60_000 });
      await page.locator('#new-template-name').fill('Front lobby');
      // The window covers the page to its last line. Opened from a space-y-* list it ended 32 px above it.
      expect(await page.locator('#new-template-name').evaluate((el) => window.innerHeight - el.closest('.fixed')!.getBoundingClientRect().bottom)).toBe(0);
      await page.getByRole('button', { name: /^Portrait/ }).click();
      await page.getByRole('button', { name: /Advanced/ }).click();
      await page.getByRole('button', { name: /Full HD.*Portrait.*1080×1920/ }).click();
      const touch = page.locator('[data-create-touch]');
      await expect(touch).toContainText('Will people touch this screen?');
      const yes = touch.getByRole('radio', { name: /Yes, a touch screen/ });
      await yes.click();
      await expect(yes).toBeChecked();
      await page.getByRole('button', { name: /^Continue/ }).click();
      await page.getByRole('button', { name: /Start from blank/ }).click();
      await page.waitForURL(new RegExp(`/templates/builder/${TPL}`), { timeout: 60_000 });
      expect(s.template).toMatchObject({ screenWidth: 1080, screenHeight: 1920, isTouchEnabled: true });
    });

    await test.step('the blank touch board already has a Home page, and says so', async () => {
      await tab(page, /^widgets$/i).waitFor({ state: 'visible', timeout: 60_000 });
      await expect(strip(page).locator('[data-page-id]')).toHaveCount(1);
      await expect(strip(page).locator('[data-page-start="true"]')).toContainText('Home');
      await expect(page.locator('[data-empty-page-hint="home"]')).toContainText('the page your screen starts on');
      await expect(page.locator('[data-touch-toggle]')).toHaveAttribute('aria-checked', 'true');
      expect(s.scenes.map((p) => [p.name, p.isDefault])).toEqual([['Home', true]]);
    });

    await test.step('Home: two buttons, each sent to a new page', async () => {
      await addButtonToNewPage(page, 'Lunch Menu');
      // The first button is a button, not a full-screen slab and not an invisible box.
      const first = await zoneOfType(page, 'TOUCH_BUTTON').first().boundingBox();
      const board = await canvas(page).boundingBox();
      expect(first!.width).toBeGreaterThan(board!.width * 0.25);
      expect(first!.height).toBeLessThan(board!.height * 0.2);
      await addButtonToNewPage(page, 'Staff');
      await addText(page, 'Welcome');
      await expect(zoneOfType(page, 'TOUCH_BUTTON')).toHaveCount(2);
    });

    await test.step('the other two pages: a line of text and a way back that is already linked', async () => {
      await openPage(page, 'Page 2');
      await renameOpenPage(page, 'Lunch');
      await addText(page, 'Today: pizza');
      await addWidget(page, 'home', 'Home Button');
      await expect(zoneOfType(page, 'TOUCH_POINT')).toContainText('→ Home');

      await openPage(page, 'Page 3');
      await renameOpenPage(page, 'Staff');
      await addText(page, 'Front office');
      await addWidget(page, 'back', 'Back Chip');
      await expect(zoneOfType(page, 'TOUCH_POINT')).toContainText('→ Home');
    });

    await test.step('go back Home after 5 seconds without a touch', async () => {
      await openPage(page, 'Home'); // opening a page clears the selection: Properties shows the template
      await tab(page, /^properties$/i).click();
      const idle = page.locator('#tpl-idle-return');
      await idle.scrollIntoViewIfNeeded();
      await idle.fill('5');
      await idle.press('Enter');
    });

    await test.step('Save keeps every page, widget and link', async () => {
      await save(page, s);
      expect(s.template).toMatchObject({ isTouchEnabled: true, idleResetMs: 5000 });
      const pageId = (name: string) => s.scenes.find((p) => p.name === name)!.id;
      expect(s.scenes.map((p) => p.name).sort()).toEqual(['Home', 'Lunch', 'Staff']);
      const button = (label: string) => s.zones.find((z) => z.widgetType === 'TOUCH_BUTTON' && z.defaultConfig?.label === label)!;
      expect(button('Lunch Menu')).toMatchObject({ sceneId: pageId('Home'), touchAction: { type: 'goto-scene', target: pageId('Lunch') } });
      expect(button('Staff')).toMatchObject({ sceneId: pageId('Home'), touchAction: { type: 'goto-scene', target: pageId('Staff') } });
      const backs = s.zones.filter((z) => z.widgetType === 'TOUCH_POINT');
      expect(backs.map((z) => z.sceneId).sort()).toEqual([pageId('Lunch'), pageId('Staff')].sort());
      for (const z of backs) expect(z.touchAction).toEqual({ type: 'goto-scene', target: pageId('Home') });
      expect(s.zones.every((z) => z.sceneId !== null)).toBe(true);
    });

    await test.step('Preview shows one page and follows the taps', async () => {
      await page.getByRole('button', { name: /fullscreen preview/i }).click();
      const preview = page.getByRole('dialog', { name: /^Preview:/ });
      await expect(preview.getByText('Welcome', { exact: true })).toBeVisible();
      await expect(preview.getByText('Today: pizza', { exact: true })).toHaveCount(0);
      await expect(preview.getByText('Front office', { exact: true })).toHaveCount(0);
      await expect(preview.locator('[data-preview-page-name]')).toHaveText('Home');

      await preview.getByRole('button', { name: 'Lunch Menu' }).click();
      await expect(preview.getByText('Today: pizza', { exact: true })).toBeVisible();
      await expect(preview.getByText('Welcome', { exact: true })).toHaveCount(0);
      await expect(preview.locator('[data-preview-page-name]')).toHaveText('Lunch');

      await preview.locator('[data-preview-home]').click();
      await expect(preview.getByText('Welcome', { exact: true })).toBeVisible();
      await preview.getByRole('button', { name: 'Staff' }).click();
      await expect(preview.getByText('Front office', { exact: true })).toBeVisible();
      await preview.getByRole('button', { name: /close preview/i }).click();
      await expect(preview).toHaveCount(0);
    });

    await test.step('close and reopen: everything is there, and nothing claims a crash', async () => {
      // Longer than the local-draft timer (3 s) that a pre-Save edit armed.
      await page.waitForTimeout(4_000);
      await page.getByRole('button', { name: /^Close$/ }).click();
      await page.waitForURL(new RegExp(`/${SCHOOL_ID}/templates$`), { timeout: 60_000 });
      // Back in the gallery, the way a person reopens it: the card's Edit.
      await page.getByRole('button', { name: /^Edit\b/ }).first().click({ timeout: 60_000 });
      await page.waitForURL(new RegExp(`/templates/builder/${TPL}`), { timeout: 60_000 });
      await tab(page, /^widgets$/i).waitFor({ state: 'visible', timeout: 60_000 });
      await expect(strip(page).locator('[data-page-id]')).toHaveCount(3);
      await expect(page.getByText(/You have unsaved changes/)).toHaveCount(0);
      await expect(zoneOfType(page, 'TOUCH_BUTTON')).toHaveCount(2);
      await expect(canvas(page).getByText('Welcome', { exact: true })).toBeVisible();
    });

    await test.step('on a screen with touch: tap through every page, then walk away', async () => {
      const { context, screen } = await openOnScreen(browser, s, 'touch-journey');
      try {
        const glass = screen.locator('[data-edu-player-root="template"]');
        await expect(glass.getByText('Welcome', { exact: true })).toBeVisible({ timeout: 60_000 });
        await expect(glass.getByText('Today: pizza', { exact: true })).toHaveCount(0);
        const backOn = (name: string) => {
          const id = s.scenes.find((p) => p.name === name)!.id;
          return glass.locator(`[data-zone-id="${s.zones.find((z) => z.widgetType === 'TOUCH_POINT' && z.sceneId === id)!.id}"]`);
        };

        await glass.getByRole('button', { name: 'Lunch Menu' }).tap();
        await expect(glass.getByText('Today: pizza', { exact: true })).toBeVisible();
        await expect(glass.getByText('Welcome', { exact: true })).toHaveCount(0);
        await backOn('Lunch').tap();
        await expect(glass.getByText('Welcome', { exact: true })).toBeVisible();

        await glass.getByRole('button', { name: 'Staff' }).tap();
        await expect(glass.getByText('Front office', { exact: true })).toBeVisible();
        await backOn('Staff').tap();
        await expect(glass.getByText('Welcome', { exact: true })).toBeVisible();

        // Walk away from a detail page: the 5 s the builder was told brings Home back.
        await glass.getByRole('button', { name: 'Staff' }).tap();
        await expect(glass.getByText('Front office', { exact: true })).toBeVisible();
        const left = Date.now();
        await expect(glass.getByText('Welcome', { exact: true })).toBeVisible({ timeout: 15_000 });
        expect(Date.now() - left).toBeGreaterThan(3_500);
      } finally {
        await context.close();
      }
    });
  });

  test('turning the Touch switch on in a plain template makes a Home start page and moves the widgets onto it', async ({ page }) => {
    const s = newServer();
    seed(s, { touch: false, zones: [{ id: 'z-title', widgetType: 'TEXT', defaultConfig: { content: 'Hello', fontSize: 48 } }] });
    await mockApi(page, s);
    await openBuilder(page);
    await expect(strip(page)).toHaveCount(0);

    const toggle = page.locator('[data-touch-toggle]');
    await expect(toggle).toHaveAttribute('aria-checked', 'false');
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-checked', 'true');

    await expect(strip(page).locator('[data-page-start="true"]')).toContainText('Home');
    expect(s.scenes).toEqual([expect.objectContaining({ name: 'Home', isDefault: true })]);
    // The widget that was already there is on Home, so the next page starts empty.
    await strip(page).getByRole('button', { name: /Add page/i }).click();
    await expect(strip(page).locator('[data-page-active="true"]')).toContainText('Page 2');
    await expect(canvas(page).getByText('Hello', { exact: true })).toHaveCount(0);
    await expect(page.locator('[data-empty-page-hint="true"]')).toContainText('Home');
  });

  test('opening an existing touch template that has widgets and no pages changes nothing', async ({ page }) => {
    // The Home page is made for a blank board or when touch is switched on
    // here — never by merely opening an older kiosk built before pages.
    const s = newServer();
    seed(s, { touch: true, zones: [{ id: 'z-title', widgetType: 'TEXT', defaultConfig: { content: 'Hello', fontSize: 48 } }] });
    await mockApi(page, s);
    await openBuilder(page);
    await expect(strip(page)).toBeVisible();
    await expect(canvas(page).getByText('Hello', { exact: true })).toBeVisible();
    await page.waitForTimeout(2_000); // the page list has long since loaded
    expect(s.scenes).toEqual([]);
    await expect(strip(page).locator('[data-page-id]')).toHaveCount(0);
    await expect(page.getByRole('button', { name: /^Save$/ })).toBeDisabled();
  });

  test('the "Button" and "Button list" tiles make a visible, labelled widget (not an invisible hotspot)', async ({ page }) => {
    const s = newServer();
    seed(s, { touch: true, scenes: [{ id: 'scene-home', name: 'Home' }, { id: 'scene-menu', name: 'Menu' }], zones: [{ id: 'z-title', widgetType: 'TEXT', sceneId: 'scene-home', defaultConfig: { content: 'Hello', fontSize: 48 } }] });
    await mockApi(page, s);
    await openBuilder(page);

    await addWidget(page, 'button', 'Button');
    const button = zoneOfType(page, 'TOUCH_BUTTON');
    await expect(button).toHaveCount(1);
    await expect(button.getByTestId('touch-button')).toBeVisible();
    await expect(button.getByTestId('touch-button')).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await tab(page, /^properties$/i).click();
    await expect(page.getByLabel('Button label')).toHaveValue('Button');
    await expect(page.locator('[data-when-tapped] select')).toBeVisible();
    // Named in plain words, not "TOUCH_BUTTON 2".
    await tab(page, /^layers$/i).click();
    await expect(page.getByText(/TOUCH_BUTTON/)).toHaveCount(0);

    await addWidget(page, 'button list', 'Button list');
    const list = zoneOfType(page, 'TOUCH_MENU');
    await expect(list.getByTestId('touch-menu-item-0')).toBeVisible();
    await tab(page, /^properties$/i).click();
    await expect(page.getByText('Opens page').first()).toBeVisible();
  });

  test('text on the canvas is drawn to scale: 48 px on a 1080 px-wide template is 48/1080 of the canvas width', async ({ page }) => {
    const s = newServer();
    seed(s, { touch: true, scenes: [{ id: 'scene-home', name: 'Home' }], zones: [{ id: 'z-title', widgetType: 'TEXT', sceneId: 'scene-home', width: 80, height: 14, defaultConfig: { content: 'Welcome to the lobby', fontSize: 48, fontFamily: 'Inter, sans-serif', color: '#172033', alignment: 'left' } }] });
    await mockApi(page, s);
    await openBuilder(page);

    const text = canvas(page).getByText('Welcome to the lobby', { exact: true }).first();
    await expect(text).toBeVisible();
    // The size the text is DRAWN at on the canvas: its CSS size times the
    // scale its widget body is drawn at (the body is laid out in screen pixels
    // and shrunk as a whole).
    const measure = async () => {
      const board = await canvas(page).boundingBox();
      const px = await text.evaluate((el) => {
        const body = el.closest<HTMLElement>('[data-widget-content]')!;
        return parseFloat(getComputedStyle(el).fontSize) * (body.getBoundingClientRect().width / body.offsetWidth);
      });
      return { px, expected: 48 * (board!.width / 1080), board: board! };
    };
    await expect.poll(async () => { const m = await measure(); return Math.abs(m.px - m.expected); }, { timeout: 10_000 }).toBeLessThan(1);
    const m = await measure();
    // And the stepper still says 48 — the size the SCREEN will draw.
    await canvas(page).locator('[data-zone-id]').first().click();
    await expect(page.getByRole('spinbutton', { name: /font size/i }).first()).toHaveValue('48');
    // The page strip leaves the portrait canvas most of the window (it was ~440 px tall).
    expect(m.board.height).toBeGreaterThan(520);
  });

  // ── The canvas is a scale model of the screen ──────────────────────────
  // A widget body on the canvas is laid out at the size the SCREEN gives its
  // zone and shrunk as a whole, as Preview and the player shrink the whole
  // stage. So the same text is the same SHARE of its zone on all three, for a
  // size somebody set, for a widget's own default size, and for a board that
  // lays itself out on a fixed-size stage (HS boards, scoreboards, the rainbow
  // boards). These helpers measure what is DRAWN: the CSS size times every
  // scale above it, read off the nearest element that carries an inline scale
  // (a decorative animation on the text itself does not count).
  const SHARE_FN = `(el) => {
    const zone = el.closest('[data-zone-id],[data-preview-zone]');
    if (!zone) return null;
    const scaled = el.closest('[style*="scale("]') || zone;
    if (!(scaled.offsetWidth > 0)) return null;
    const drawn = parseFloat(getComputedStyle(el).fontSize) * (scaled.getBoundingClientRect().width / scaled.offsetWidth);
    const width = zone.getBoundingClientRect().width;
    return drawn > 0 && width > 0 ? drawn / width : null;
  }`;
  /** Drawn text size ÷ drawn zone width, for one element. */
  const shareOf = (target: ReturnType<Page['locator']>) => target.first().evaluate((el, fn) => (0, eval)(fn)(el) as number | null, SHARE_FN);
  /** The same, for the largest text in a zone (`fieldSel` '*' = any element holding text itself). */
  const drawnTextShare = (page: Page, zoneSel: string, fieldSel: string) => page.evaluate(([zs, fs, fn]) => {
    const zone = document.querySelector<HTMLElement>(zs);
    if (!zone) return null;
    let best = 0;
    for (const el of Array.from(zone.querySelectorAll<HTMLElement>(fs))) {
      const ownText = Array.from(el.childNodes).some((n) => n.nodeType === 3 && (n.textContent || '').trim());
      if (!ownText && fs === '*') continue;
      const share = (0, eval)(fn)(el) as number | null;
      if (share && share > best) best = share;
    }
    return best > 0 ? best : null;
  }, [zoneSel, fieldSel, SHARE_FN] as const);
  /** The CSS font size of one element: screen pixels in Preview, on the player and inside a widget body on the canvas. */
  const cssPx = (target: ReturnType<Page['locator']>) => target.first().evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  // The largest CSS font size in a zone's widget body, read as the stepper
  // reads it (measure-font-size.ts): elements that hold text themselves.
  const largestCssText = (page: Page, zoneSel: string) => page.evaluate((sel) => {
    let best = 0;
    for (const el of Array.from(document.querySelector(sel)?.querySelectorAll('*') ?? [])) {
      if (!Array.from(el.childNodes).some((n) => n.nodeType === 3 && (n.textContent || '').trim())) continue;
      const fs = parseFloat(getComputedStyle(el).fontSize);
      if (Number.isFinite(fs) && fs > best) best = fs;
    }
    return best;
  }, zoneSel);
  const openPreview = async (page: Page) => {
    await page.getByRole('button', { name: /fullscreen preview/i }).click();
    return page.getByRole('dialog', { name: /^Preview:/ });
  };
  const closePreview = async (page: Page) => {
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: /^Preview:/ })).toBeHidden();
  };
  /** `a` and `b` agree within `tolerance` (a fraction of the larger). */
  const expectSameShare = (a: number | null, b: number | null, what: string, tolerance = 0.03) => {
    expect(a, what).not.toBeNull();
    expect(b, what).not.toBeNull();
    expect(Math.abs(a! - b!) / Math.max(a!, b!), `${what}: ${a} vs ${b}`).toBeLessThan(tolerance);
  };
  /** The Properties "Font size" stepper for the selected widget. */
  const sizeStepper = (page: Page) => {
    const panel = page.locator('[data-properties-panel]').first();
    return { field: panel.getByRole('spinbutton', { name: 'Font size', exact: true }).first(), plus: panel.getByRole('button', { name: 'Increase font size' }).first() };
  };
  /** The size the stepper starts from when none is set (its placeholder). */
  const shownSize = async (page: Page) => {
    const { field } = sizeStepper(page);
    await expect(field).toBeVisible({ timeout: 10_000 });
    await expect.poll(async () => Number(await field.getAttribute('placeholder')), { timeout: 10_000 }).toBeGreaterThan(0);
    return Number(await field.getAttribute('placeholder'));
  };

  test('one "+" on a fresh Text box and on a fresh Button is one step on the screen, and canvas, Preview and the screen stay in proportion', async ({ page, browser }) => {
    // Neither has a size set: each draws its own default (Text 24 px, the
    // Button's label 32 px). The first scale model multiplied only sizes
    // somebody had SET, so these defaults drew in canvas pixels while the
    // stepper divided what it measured by the canvas factor: one "+" on the
    // Text saved 65 (or 81) instead of 26, and nothing moved on the canvas.
    const s = newServer();
    seed(s, {
      touch: true,
      scenes: [{ id: 'scene-home', name: 'Home' }],
      zones: [
        { id: 'z-text', name: 'Headline box', widgetType: 'TEXT', sceneId: 'scene-home', x: 10, y: 8, width: 80, height: 10, defaultConfig: { content: 'Fresh text' } },
        { id: 'z-btn', name: 'Lunch button box', widgetType: 'TOUCH_BUTTON', sceneId: 'scene-home', x: 10, y: 30, width: 80, height: 10, defaultConfig: { label: 'Fresh button' } },
      ],
    });
    await mockApi(page, s);
    await openBuilder(page);
    const canvasText = canvas(page).locator('[data-zone-id="z-text"] [data-widget-content]').getByText('Fresh text', { exact: true });
    const canvasLabel = canvas(page).locator('[data-zone-id="z-btn"] [data-field="label"]');
    await expect(canvasText).toBeVisible({ timeout: 20_000 });
    await expect(canvasLabel).toBeVisible();

    const inPreview = async () => {
      const preview = await openPreview(page);
      const text = preview.locator('[data-preview-zone="z-text"]').getByText('Fresh text', { exact: true });
      const label = preview.locator('[data-preview-zone="z-btn"] [data-field="label"]');
      await expect(text).toBeVisible({ timeout: 20_000 });
      await expect(label).toBeVisible();
      const got = { textPx: await cssPx(text), labelPx: await cssPx(label), textShare: await shareOf(text), labelShare: await shareOf(label) };
      await closePreview(page);
      return got;
    };

    const before = await inPreview();
    expect(before.textPx).toBe(24);
    expect(before.labelPx).toBeGreaterThan(16); // the label's own size, not its 16 px wrapper
    // The defaults are to scale before anything is set.
    expectSameShare(await shareOf(canvasText), before.textShare, 'default Text, canvas vs Preview');
    expectSameShare(await shareOf(canvasLabel), before.labelShare, 'default Button label, canvas vs Preview');
    expect(await cssPx(canvasText)).toBe(before.textPx);
    expect(await cssPx(canvasLabel)).toBe(before.labelPx);

    // Text: the stepper starts from what the screen draws, and "+" is one step.
    await tab(page, /^layers$/i).click();
    await page.getByText('Headline box', { exact: true }).first().click(); // select from Layers: no inline edit
    await tab(page, /^properties$/i).click();
    expect(await shownSize(page)).toBe(before.textPx);
    await sizeStepper(page).plus.click();
    await expect(sizeStepper(page).field).toHaveValue(String(before.textPx + 2));
    await expect.poll(() => cssPx(canvasText)).toBe(before.textPx + 2);

    // Button: the same, from the label's own size.
    await tab(page, /^layers$/i).click();
    await page.getByText('Lunch button box', { exact: true }).first().click();
    await tab(page, /^properties$/i).click();
    expect(await shownSize(page)).toBe(before.labelPx);
    await sizeStepper(page).plus.click();
    await expect(sizeStepper(page).field).toHaveValue(String(before.labelPx + 2));
    await expect.poll(() => cssPx(canvasLabel)).toBe(before.labelPx + 2);

    const after = await inPreview();
    expect(after.textPx).toBe(before.textPx + 2);
    expect(after.labelPx).toBe(before.labelPx + 2);
    const canvasTextShare = await shareOf(canvasText);
    const canvasLabelShare = await shareOf(canvasLabel);
    expectSameShare(canvasTextShare, after.textShare, 'Text after "+", canvas vs Preview');
    expectSameShare(canvasLabelShare, after.labelShare, 'Button label after "+", canvas vs Preview');
    // What changed on the canvas is what changed on the screen: one step.
    expect(after.textShare! / before.textShare!).toBeCloseTo((before.textPx + 2) / before.textPx, 2);

    await save(page, s);
    expect(s.zones.find((z) => z.widgetType === 'TEXT')!.defaultConfig).toMatchObject({ fontSize: before.textPx + 2 });
    expect(s.zones.find((z) => z.widgetType === 'TOUCH_BUTTON')!.defaultConfig).toMatchObject({ fontSize: before.labelPx + 2 });

    const { context, screen } = await openOnScreen(browser, s, 'touch-fresh-sizes');
    try {
      const glass = screen.locator('[data-edu-player-root="template"]');
      const text = glass.getByText('Fresh text', { exact: true });
      const label = glass.locator('[data-field="label"]');
      await expect(text).toBeVisible({ timeout: 60_000 });
      await expect(label).toBeVisible();
      expect(await cssPx(text)).toBe(before.textPx + 2);
      expect(await cssPx(label)).toBe(before.labelPx + 2);
      expectSameShare(await shareOf(text), canvasTextShare, 'Text, screen vs canvas');
      expectSameShare(await shareOf(label), canvasLabelShare, 'Button label, screen vs canvas');
    } finally {
      await context.close();
    }
  });

  test('a 72 px Button label and a 200 px field on an HS board are the same share of their zone on the canvas, in Preview and on the screen', async ({ page, browser }) => {
    const s = newServer();
    seed(s, {
      touch: false,
      zones: [
        { id: 'z-hs', widgetType: 'HS_VARSITY', x: 0, y: 0, width: 100, height: 30, defaultConfig: { _styles: { schoolInitials: { fontSize: 200 } } } },
        { id: 'z-btn', widgetType: 'TOUCH_BUTTON', x: 10, y: 40, width: 80, height: 14, defaultConfig: { label: 'Lunch Menu', fontSize: 72 } },
      ],
    });
    await mockApi(page, s);
    await openBuilder(page);
    const onCanvas = { label: canvas(page).locator('[data-zone-id="z-btn"] [data-field="label"]'), field: canvas(page).locator('[data-zone-id="z-hs"] [data-field="schoolInitials"]') };
    await expect(onCanvas.label).toBeVisible({ timeout: 20_000 });
    await expect(onCanvas.field).toBeVisible({ timeout: 20_000 });

    const preview = await openPreview(page);
    const inPreview = { label: preview.locator('[data-preview-zone="z-btn"] [data-field="label"]'), field: preview.locator('[data-preview-zone="z-hs"] [data-field="schoolInitials"]') };
    await expect(inPreview.label).toBeVisible({ timeout: 20_000 });
    await expect(inPreview.field).toBeVisible({ timeout: 20_000 });
    await page.waitForTimeout(500); // the HS stage fits on the next frames
    expect(await cssPx(inPreview.label)).toBe(72);
    expect(await cssPx(inPreview.field)).toBe(200);
    const previewShare = { label: await shareOf(inPreview.label), field: await shareOf(inPreview.field) };
    await closePreview(page);

    expect(await cssPx(onCanvas.label)).toBe(72);
    expect(await cssPx(onCanvas.field)).toBe(200);
    await expect.poll(async () => Math.abs(((await shareOf(onCanvas.field)) ?? 0) / previewShare.field! - 1), { timeout: 8_000, message: 'HS field: canvas share vs Preview share' }).toBeLessThan(0.03);
    const canvasShare = { label: await shareOf(onCanvas.label), field: await shareOf(onCanvas.field) };
    expectSameShare(canvasShare.label, previewShare.label, '72 px Button label, canvas vs Preview');
    expectSameShare(canvasShare.field, previewShare.field, '200 px HS field, canvas vs Preview');

    const { context, screen } = await openOnScreen(browser, s, 'touch-set-sizes');
    try {
      const glass = screen.locator('[data-edu-player-root="template"]');
      const label = glass.locator('[data-zone-id="z-btn"] [data-field="label"]');
      const field = glass.locator('[data-zone-id="z-hs"] [data-field="schoolInitials"]');
      await expect(label).toBeVisible({ timeout: 60_000 });
      await expect(field).toBeVisible({ timeout: 20_000 });
      await screen.waitForTimeout(500);
      expect(await cssPx(label)).toBe(72);
      expect(await cssPx(field)).toBe(200);
      expectSameShare(await shareOf(label), canvasShare.label, '72 px Button label, screen vs canvas');
      expectSameShare(await shareOf(field), canvasShare.field, '200 px HS field, screen vs canvas');
      expectSameShare(await shareOf(label), previewShare.label, '72 px Button label, screen vs Preview');
      expectSameShare(await shareOf(field), previewShare.field, '200 px HS field, screen vs Preview');
    } finally {
      await context.close();
    }
  });

  /**
   * The canvas has stopped changing size and the factor it publishes is the
   * one it is drawn at (the builder's panels settle after first paint, and the
   * published factor follows on a later frame — about a second in WebKit).
   */
  const canvasFactorSettled = async (page: Page, designWidth = 1080) => {
    const read = () => canvas(page).evaluate((el, w) => {
      const node = el as HTMLElement;
      return { drawn: node.getBoundingClientRect().width / w, published: parseFloat(node.style.getPropertyValue('--builder-canvas-scale')) };
    }, designWidth);
    let last = await read();
    await expect.poll(async () => {
      await page.waitForTimeout(250);
      const next = await read();
      const same = Math.abs(next.drawn - last.drawn) < 0.0005 && Math.abs(next.published - next.drawn) < 0.002;
      last = next;
      return same;
    }, { timeout: 20_000, message: 'the canvas factor settles' }).toBe(true);
    return last.drawn;
  };

  // 2026-12-03 — the widget body is drawn through a transform. What only an
  // operator sees inside it (a "Set up" card, a paused video's play button, an
  // empty state) shrank with it: "Set up Vimeo" was 38 x 10 px on this canvas.
  test('builder-only chrome on a scaled canvas is drawn at normal size: the "Set up" button, an empty Image, a paused video\'s play button', async ({ page }) => {
    const s = newServer();
    seed(s, {
      touch: false,
      zones: [
        { id: 'z-app', widgetType: 'STREAMING', x: 5, y: 3, width: 90, height: 28, defaultConfig: { _appId: 'vimeo', _appValues: {}, _appSetupPending: true } },
        { id: 'z-img', widgetType: 'IMAGE', x: 5, y: 34, width: 90, height: 20, defaultConfig: {} },
        { id: 'z-vid', widgetType: 'VIDEO', x: 5, y: 57, width: 90, height: 20, defaultConfig: { assetUrl: '/e2e-missing-clip.mp4', assetName: 'Morning show.mp4' } },
        { id: 'z-txt', widgetType: 'TEXT', x: 5, y: 80, width: 40, height: 10, defaultConfig: { content: 'To scale', fontSize: 48 } },
        // A scoreboard with no game bound plays a demo, stamped SAMPLE on the widget root (outside its fitted stage).
        { id: 'z-sb', widgetType: 'SCOREBOARD', x: 50, y: 80, width: 45, height: 14, defaultConfig: { variant: 'scoreboard-hs', tier: 'hs', gameId: '' } },
      ],
    });
    await mockApi(page, s);
    await page.setViewportSize({ width: 1440, height: 900 });
    await openBuilder(page);

    // The canvas really is a small model of the screen, and real content is
    // still drawn to scale (the control: the fix must not undo the transform).
    const text = canvas(page).locator('[data-zone-id="z-txt"]').getByText('To scale', { exact: true }).first();
    await expect(text).toBeVisible({ timeout: 20_000 });
    const factor = await canvasFactorSettled(page);
    expect(factor, 'canvas px per screen px').toBeLessThan(0.6);
    const textDrawn = await text.evaluate((el) => {
      const body = el.closest<HTMLElement>('[data-widget-content]')!;
      return parseFloat(getComputedStyle(el).fontSize) * (body.getBoundingClientRect().width / body.offsetWidth);
    });
    expect(Math.abs(textDrawn / (48 * factor) - 1), `48 px text drawn ${textDrawn} px at factor ${factor}`).toBeLessThan(0.03);

    /** What the operator's display draws: the box, and the text size after every transform above it. */
    const drawn = (target: ReturnType<Page['locator']>) => target.first().evaluate((el) => {
      const rect = el.getBoundingClientRect();
      const node = el as HTMLElement;
      const ratio = node.offsetHeight > 0 ? rect.height / node.offsetHeight : 1;
      return { width: rect.width, height: rect.height, font: parseFloat(getComputedStyle(el).fontSize) * ratio };
    });

    // "Set up Vimeo": beside the body, not inside it; a button a person can read and hit.
    const card = canvas(page).locator('[data-zone-id="z-app"] [data-app-setup-card="vimeo"]');
    await expect(card).toBeVisible({ timeout: 20_000 });
    expect(await card.evaluate((el) => !!el.closest('[data-widget-content]')), 'the card is inside the scaled body').toBe(false);
    const setUp = await drawn(card.getByRole('button', { name: /Set up Vimeo/i }));
    expect(setUp.height, '"Set up Vimeo" button height').toBeGreaterThanOrEqual(24);
    expect(setUp.font, '"Set up Vimeo" label size').toBeGreaterThanOrEqual(11.5);
    // The card still covers its zone.
    const cover = await card.evaluate((el) => {
      const a = el.getBoundingClientRect();
      const b = el.closest('[data-zone-id]')!.getBoundingClientRect();
      return Math.max(Math.abs(a.width - b.width), Math.abs(a.height - b.height));
    });
    expect(cover, 'card box vs zone box, px').toBeLessThan(6);

    // Chrome that stays inside the body is drawn 1 : 1 — a layer that undoes
    // the body's factor and still covers the zone.
    for (const [zoneId, kind] of [['z-img', 'empty-state'], ['z-vid', 'video-play'], ['z-vid', 'asset-name']] as const) {
      const layer = canvas(page).locator(`[data-zone-id="${zoneId}"] [data-editor-chrome="${kind}"]`);
      await expect(layer, `${zoneId} ${kind}`).toHaveCount(1, { timeout: 20_000 });
      const m = await layer.evaluate((el) => {
        const node = el as HTMLElement;
        const a = node.getBoundingClientRect();
        const b = node.closest('[data-zone-id]')!.getBoundingClientRect();
        return { ratio: a.width / node.offsetWidth, dw: Math.abs(a.width - b.width), dh: Math.abs(a.height - b.height) };
      });
      expect(Math.abs(m.ratio - 1), `${zoneId} ${kind}: drawn px per CSS px`).toBeLessThan(0.02);
      expect(Math.max(m.dw, m.dh), `${zoneId} ${kind}: layer box vs zone box, px`).toBeLessThan(6);
    }
    // The empty Image's icon is the size it has outside a canvas (2em of the page's text).
    const icon = await drawn(canvas(page).locator('[data-zone-id="z-img"] [data-editor-chrome="empty-state"] svg'));
    expect(icon.height, '"Add Image" icon height').toBeGreaterThanOrEqual(24);
    await expect(canvas(page).locator('[data-zone-id="z-img"]').getByText('Add Image')).toBeVisible();
    // The scoreboard's SAMPLE stamp: 13 px type, pinned inside the zone's bottom-right corner.
    const stamp = canvas(page).locator('[data-zone-id="z-sb"] [data-sb-sample-stamp]');
    await expect(stamp).toBeVisible({ timeout: 30_000 });
    const stampDrawn = await stamp.evaluate((el) => {
      const node = el as HTMLElement;
      const a = node.getBoundingClientRect();
      const z = node.closest('[data-zone-id]')!.getBoundingClientRect();
      return { font: parseFloat(getComputedStyle(node).fontSize) * (a.height / node.offsetHeight), right: z.right - a.right, bottom: z.bottom - a.bottom, left: a.left - z.left };
    });
    expect(Math.abs(stampDrawn.font - 13), `SAMPLE stamp type ${stampDrawn.font} px`).toBeLessThan(0.5);
    expect(Math.abs(stampDrawn.right - 14), `SAMPLE stamp right offset ${stampDrawn.right} px`).toBeLessThan(2);
    expect(Math.abs(stampDrawn.bottom - 12), `SAMPLE stamp bottom offset ${stampDrawn.bottom} px`).toBeLessThan(2);
    expect(stampDrawn.left, 'SAMPLE stamp stays inside the zone').toBeGreaterThan(0);
    // The paused video's play button.
    const play = await drawn(canvas(page).locator('[data-zone-id="z-vid"] [data-editor-chrome="video-play"] > div'));
    expect(play.height, 'play button height').toBeGreaterThanOrEqual(24);
  });

  // 2026-12-03 — the Sunshine ticker fits its text to the strip. It measured
  // the strip in layout pixels and the text in drawn pixels, so on the canvas
  // the text looked ~2.7x narrower than it is: 58 px and not scrolling there,
  // 29 px and scrolling on the screen.
  test('a ticker that fits its own text (Sunshine) picks the same size on the canvas, on a screen at the template\'s size and on a smaller screen', async ({ page, browser }) => {
    const s = newServer();
    // One message that fits the strip, and a list too long to fit (a marquee).
    const long = ['Welcome back, Sunshine Stars!', 'Picture day is this Friday in the gym', 'The book fair opens Monday morning', 'Bring a water bottle for field day'];
    seed(s, {
      touch: false,
      zones: [
        { id: 'z-tick', widgetType: 'TICKER', x: 0, y: 30, width: 100, height: 8, defaultConfig: { theme: 'sunshine-academy' } },
        { id: 'z-tick-long', widgetType: 'TICKER', x: 0, y: 46, width: 100, height: 8, defaultConfig: { theme: 'sunshine-academy', messages: long } },
      ],
    });
    await mockApi(page, s);
    await page.setViewportSize({ width: 1440, height: 900 });
    await openBuilder(page);

    const read = (target: ReturnType<Page['locator']>) => target.first().evaluate((el) => {
      const strip = el as HTMLElement;
      return {
        font: parseFloat(getComputedStyle(strip).fontSize),
        stripWidth: strip.offsetWidth,
        copies: strip.querySelectorAll('span').length,
      };
    });
    /** The fit has settled: two reads 300 ms apart agree. */
    const settled = async (target: ReturnType<Page['locator']>, host: Page) => {
      await expect(target).toBeVisible({ timeout: 60_000 });
      let last = await read(target);
      await expect.poll(async () => {
        await host.waitForTimeout(300);
        const next = await read(target);
        const same = Math.abs(next.font - last.font) < 0.01 && next.copies === last.copies && next.font !== 16;
        last = next;
        return same;
      }, { timeout: 15_000, message: 'the ticker fit settles' }).toBe(true);
      return last;
    };
    const stripIn = (root: ReturnType<Page['locator']>, zoneId: string) => root.locator(`[data-zone-id="${zoneId}"] [data-field-jump="messages"]`);

    await expect(stripIn(canvas(page), 'z-tick')).toBeVisible({ timeout: 20_000 });
    expect(await canvasFactorSettled(page), 'canvas px per screen px').toBeLessThan(0.6);
    const onCanvas = { short: await settled(stripIn(canvas(page), 'z-tick'), page), long: await settled(stripIn(canvas(page), 'z-tick-long'), page) };
    // The body is laid out at screen size: the strip is the screen's 1080 px.
    expect(Math.abs(onCanvas.short.stripWidth - 1080), `canvas strip layout width ${onCanvas.short.stripWidth}`).toBeLessThan(3);

    // The screen at the template's own size, so its layout is the unscaled one.
    const { context, screen } = await openOnScreen(browser, s, 'touch-ticker-fit', { width: 1080, height: 1920 });
    try {
      const glass = screen.locator('[data-edu-player-root="template"]');
      const onScreen = { short: await settled(stripIn(glass, 'z-tick'), screen), long: await settled(stripIn(glass, 'z-tick-long'), screen) };
      expect(Math.abs(onScreen.short.stripWidth - 1080), `screen strip layout width ${onScreen.short.stripWidth}`).toBeLessThan(3);
      for (const which of ['short', 'long'] as const) {
        expect(
          Math.abs(onCanvas[which].font - onScreen[which].font) / onScreen[which].font,
          `${which} ticker font: canvas ${onCanvas[which].font} px vs screen ${onScreen[which].font} px`,
        ).toBeLessThan(0.03);
        // Scrolling (two copies of the message) or not: the same on both.
        expect(onCanvas[which].copies, `${which} ticker marquee copies, canvas vs screen`).toBe(onScreen[which].copies);
      }
      // The long list is the marquee case, so both branches of the fit are covered.
      expect(onScreen.long.copies, 'the long list scrolls on the screen').toBe(2);

      // A screen that is NOT the template's size draws the template through a
      // transform too (540 x 960: half size). The fit there is the same fit:
      // the same layout size, the same marquee. Before 2026-12-03 it was not —
      // the short message was drawn at 60 px instead of 37, and the long list
      // did not scroll and was cut off.
      const half = await openOnScreen(browser, s, 'touch-ticker-fit-half');
      try {
        const smallGlass = half.screen.locator('[data-edu-player-root="template"]');
        const onHalf = { short: await settled(stripIn(smallGlass, 'z-tick'), half.screen), long: await settled(stripIn(smallGlass, 'z-tick-long'), half.screen) };
        const drawnPerLayout = await stripIn(smallGlass, 'z-tick').first().evaluate((el) => el.getBoundingClientRect().width / (el as HTMLElement).offsetWidth);
        expect(Math.abs(drawnPerLayout - 0.5), `the half-size screen draws at ${drawnPerLayout}`).toBeLessThan(0.02);
        expect(Math.abs(onHalf.short.stripWidth - 1080), `half-size screen strip layout width ${onHalf.short.stripWidth}`).toBeLessThan(3);
        for (const which of ['short', 'long'] as const) {
          expect(
            Math.abs(onHalf[which].font - onScreen[which].font) / onScreen[which].font,
            `${which} ticker font: half-size screen ${onHalf[which].font} px vs full-size screen ${onScreen[which].font} px`,
          ).toBeLessThan(0.03);
          expect(onHalf[which].copies, `${which} ticker marquee copies, half-size vs full-size screen`).toBe(onScreen[which].copies);
        }
        expect(onHalf.long.copies, 'the long list scrolls on the half-size screen').toBe(2);
      } finally {
        await half.context.close();
      }
    } finally {
      await context.close();
    }
  });

  test('a board on its own design-size stage (HS) is not scaled a second time, and its size stepper shows and saves stage pixels', async ({ page }) => {
    const s = newServer();
    seed(s, { touch: false, zones: [{ id: 'z-hs', widgetType: 'HS_VARSITY', x: 0, y: 0, width: 100, height: 30, defaultConfig: { _styles: { schoolInitials: { fontSize: 200 } } } }] });
    await mockApi(page, s);
    await openBuilder(page);
    const onCanvas = zoneOfType(page, 'HS_VARSITY');
    await expect(onCanvas.locator('[data-field="schoolInitials"]')).toBeVisible({ timeout: 20_000 });

    // What the screen draws: Preview.
    const preview = await openPreview(page);
    await expect(preview.locator('[data-preview-zone="z-hs"] [data-field="schoolInitials"]')).toBeVisible({ timeout: 20_000 });
    await page.waitForTimeout(500); // the stage fits on the next frames
    const previewShare = await drawnTextShare(page, '[data-preview-zone="z-hs"]', '[data-field="schoolInitials"]');
    const previewLargest = await largestCssText(page, '[data-preview-zone="z-hs"]');
    await closePreview(page);
    expect(previewShare).not.toBeNull();
    expect(previewLargest).toBeGreaterThan(0);

    // The 200 px field is drawn at the same share of the board on the canvas.
    const canvasRatio = async () => ((await drawnTextShare(page, '[data-template-canvas] [data-zone-id="z-hs"]', '[data-field="schoolInitials"]')) ?? 0) / previewShare!;
    await expect.poll(canvasRatio, { timeout: 8_000, message: 'canvas share / Preview share of a 200 px HS field' }).toBeGreaterThan(0.97);
    expect(await canvasRatio()).toBeLessThan(1.03);

    // Select the board: Properties' "Font size" shows the size its text is
    // drawn at when none is set (the placeholder), in the board's own (stage)
    // pixels, the size Preview and the screen use — not that size divided by
    // the canvas factor — so one "+" saves 2 px more, not 2 to 4 times more.
    await onCanvas.click({ position: { x: 6, y: 6 } });
    const shown = await shownSize(page);
    expect(shown, `stepper shows ${shown}, Preview draws ${previewLargest}`).toBe(Math.round(previewLargest));
    await sizeStepper(page).plus.click();
    await expect(sizeStepper(page).field).toHaveValue(String(shown + 2));
    // The body is laid out at the zone's size on the SCREEN (1080 px wide here).
    expect(await onCanvas.locator('[data-widget-content]').evaluate((el) => (el as HTMLElement).offsetWidth)).toBeGreaterThan(1070);
  });

  test('a small design-size stage drawn LARGER than its design size (rainbow countdown) is not scaled a second time either', async ({ page }) => {
    const s = newServer();
    seed(s, { touch: false, zones: [{ id: 'z-cd', widgetType: 'COUNTDOWN', x: 0, y: 0, width: 60, height: 100, defaultConfig: { theme: 'rainbow-animated', staticDays: 5, fontSize: 40 } }] });
    // Landscape, so the 300 x 300 stage is drawn about twice its design size on the canvas.
    s.template = { ...s.template!, screenWidth: 1920, screenHeight: 1080, orientation: 'LANDSCAPE' };
    await mockApi(page, s);
    await openBuilder(page);
    const onCanvas = zoneOfType(page, 'COUNTDOWN');
    await expect(onCanvas.locator('.rar-stage')).toBeVisible({ timeout: 20_000 });

    const preview = await openPreview(page);
    await expect(preview.locator('[data-preview-zone="z-cd"] .rar-stage')).toBeVisible({ timeout: 20_000 });
    await page.waitForTimeout(500);
    const previewShare = await drawnTextShare(page, '[data-preview-zone="z-cd"]', '*');
    await closePreview(page);
    expect(previewShare).not.toBeNull();

    // The stage's own fit, inside the widget body: larger than its design size.
    const stageScale = await onCanvas.locator('.rar-stage').evaluate((el) => {
      const stage = el as HTMLElement;
      const body = stage.closest<HTMLElement>('[data-widget-content]')!;
      return (stage.getBoundingClientRect().width / stage.offsetWidth) / (body.getBoundingClientRect().width / body.offsetWidth);
    });
    expect(stageScale, 'the stage is drawn larger than its design size').toBeGreaterThan(1.25);
    const canvasRatio = async () => ((await drawnTextShare(page, '[data-template-canvas] [data-zone-id="z-cd"]', '*')) ?? 0) / previewShare!;
    await expect.poll(canvasRatio, { timeout: 8_000, message: 'canvas share / Preview share of 40 px countdown text' }).toBeGreaterThan(0.97);
    expect(await canvasRatio()).toBeLessThan(1.03);
  });

  test('a Button list row with "Opens page" opens that page in Preview and on a screen with touch', async ({ page, browser }) => {
    const s = newServer();
    seed(s, {
      touch: true,
      scenes: [{ id: 'scene-home', name: 'Home' }, { id: 'scene-lunch', name: 'Lunch' }],
      zones: [
        { id: 'z-welcome', widgetType: 'TEXT', sceneId: 'scene-home', x: 10, y: 5, width: 80, height: 10, defaultConfig: { content: 'Welcome' } },
        { id: 'z-menu', widgetType: 'TOUCH_MENU', sceneId: 'scene-home', x: 10, y: 30, width: 80, height: 30, defaultConfig: { buttons: [{ label: 'Lunch', goToPage: 'scene-lunch' }, { label: 'Library' }] } },
        { id: 'z-pizza', widgetType: 'TEXT', sceneId: 'scene-lunch', x: 10, y: 5, width: 80, height: 10, defaultConfig: { content: 'Today: pizza' } },
      ],
    });
    await mockApi(page, s);
    await openBuilder(page);

    const preview = await openPreview(page);
    await expect(preview.getByText('Welcome', { exact: true })).toBeVisible({ timeout: 20_000 });
    await expect(preview.getByText('Today: pizza', { exact: true })).toHaveCount(0);
    await preview.locator('[data-testid="touch-menu-item-0"]').click();
    await expect(preview.getByText('Today: pizza', { exact: true })).toBeVisible();
    await expect(preview.getByText('Welcome', { exact: true })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(preview).toBeHidden();

    const { context, screen } = await openOnScreen(browser, s, 'touch-menu-row');
    try {
      const glass = screen.locator('[data-edu-player-root="template"]');
      await expect(glass.getByText('Welcome', { exact: true })).toBeVisible({ timeout: 60_000 });
      await expect(glass.getByText('Today: pizza', { exact: true })).toHaveCount(0);
      await glass.locator('[data-testid="touch-menu-item-0"]').tap();
      await expect(glass.getByText('Today: pizza', { exact: true })).toBeVisible();
      await expect(glass.getByText('Welcome', { exact: true })).toHaveCount(0);
    } finally {
      await context.close();
    }
  });

  test('a gallery card draws the start page (and what is on every page), not every page on top of each other', async ({ page }) => {
    const s = newServer();
    seed(s, {
      touch: true,
      scenes: [{ id: 'scene-home', name: 'Home' }, { id: 'scene-lunch', name: 'Lunch' }],
      zones: [
        { id: 'z-home', widgetType: 'TEXT', sceneId: 'scene-home', x: 10, y: 5, width: 80, height: 10, defaultConfig: { content: 'Front desk welcome' } },
        { id: 'z-lunch', widgetType: 'TEXT', sceneId: 'scene-lunch', x: 10, y: 5, width: 80, height: 10, defaultConfig: { content: 'Today: pizza' } },
        { id: 'z-shared', widgetType: 'TEXT', sceneId: null, x: 10, y: 80, width: 80, height: 10, defaultConfig: { content: 'Shared footer' } },
      ],
    });
    await mockApi(page, s);
    await page.goto(`/${SCHOOL_ID}/templates`, { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('button', { name: /^Edit\b/ }).first()).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText('Front desk welcome', { exact: true }).first()).toBeAttached({ timeout: 30_000 });
    await expect(page.getByText('Shared footer', { exact: true }).first()).toBeAttached();
    await expect(page.getByText('Today: pizza', { exact: true })).toHaveCount(0);
  });

  test('an image can be dragged on the canvas', async ({ page }) => {
    const s = newServer();
    seed(s, { touch: false, zones: [{ id: 'z-pic', widgetType: 'IMAGE', x: 20, y: 20, width: 50, height: 25, defaultConfig: { assetUrl: 'http://api.invalid/api/v1/assets/pic.png', fitMode: 'cover' } }] });
    await mockApi(page, s);
    await openBuilder(page);

    const zone = zoneOfType(page, 'IMAGE');
    await expect(zone.locator('img').first()).toBeVisible();
    const before = (await zone.boundingBox())!;
    const cx = before.x + before.width / 2;
    const cy = before.y + before.height / 2;
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    await page.mouse.move(cx + 10, cy + 20, { steps: 4 });
    await page.mouse.move(cx + 30, cy + 90, { steps: 12 });
    await page.mouse.up();
    await expect.poll(async () => Math.round((await zone.boundingBox())!.y - before.y), { timeout: 5_000 }).toBeGreaterThan(50);
  });

  test('a press on the text of a Text box or a Button still drags it, and a plain click still edits (the widget body is drawn through a transform)', async ({ page }) => {
    // apps/web/CLAUDE.md rule 9: a press on an IDLE hotspot must still drag.
    const s = newServer();
    seed(s, {
      touch: false,
      zones: [
        { id: 'z-text', widgetType: 'TEXT', x: 10, y: 10, width: 80, height: 10, defaultConfig: { content: 'Drag me by my text', fontSize: 48, alignment: 'left' } },
        { id: 'z-btn', widgetType: 'TOUCH_BUTTON', x: 10, y: 40, width: 80, height: 10, defaultConfig: { label: 'Drag me too' } },
      ],
    });
    await mockApi(page, s);
    await openBuilder(page);

    for (const [zoneId, words] of [['z-text', 'Drag me by my text'], ['z-btn', 'Drag me too']] as const) {
      const zone = canvas(page).locator(`[data-zone-id="${zoneId}"]`);
      const text = zone.locator('[data-widget-content]').getByText(words, { exact: true });
      await expect(text).toBeVisible({ timeout: 20_000 });
      const before = (await zone.boundingBox())!;
      const grip = (await text.boundingBox())!;
      // The words are where the pointer goes: inside the zone, drawn to scale.
      expect(grip.x).toBeGreaterThanOrEqual(before.x - 1);
      expect(grip.x + grip.width).toBeLessThanOrEqual(before.x + before.width + 1);
      const cx = grip.x + Math.min(grip.width / 2, 20);
      const cy = grip.y + grip.height / 2;
      await page.mouse.move(cx, cy);
      await page.mouse.down();
      await page.mouse.move(cx + 6, cy + 12, { steps: 3 });
      await page.mouse.move(cx + 10, cy + 70, { steps: 10 });
      await page.mouse.up();
      await expect.poll(async () => Math.round((await zone.boundingBox())!.y - before.y), { timeout: 5_000, message: `${zoneId} moved down` }).toBeGreaterThan(40);
      await expect(zone.locator('[contenteditable="true"]')).toHaveCount(0); // a drag is not an edit
    }

    // A plain click on the words edits them in place, at the size the screen draws.
    const words = canvas(page).locator('[data-zone-id="z-text"] [data-widget-content]').getByText('Drag me by my text', { exact: true });
    await words.click();
    const editing = canvas(page).locator('[data-zone-id="z-text"] [contenteditable="true"]');
    await expect(editing).toHaveCount(1);
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type('Typed on the canvas');
    await page.keyboard.press('Enter');
    await expect(canvas(page).getByText('Typed on the canvas', { exact: true }).first()).toBeVisible();
  });

  test('picking the colour the picker opens on applies it', async ({ page }) => {
    const s = newServer();
    seed(s, { touch: true, scenes: [{ id: 'scene-home', name: 'Home' }], zones: [{ id: 'z-tap', widgetType: 'TOUCH_POINT', sceneId: 'scene-home', width: 40, height: 10, defaultConfig: { variant: 'touch-tap-prompt', label: 'Tap to continue', bgColor: 'transparent' } }] });
    await mockApi(page, s);
    await openBuilder(page);

    await zoneOfType(page, 'TOUCH_POINT').click();
    await tab(page, /^properties$/i).click();
    const trigger = page.getByRole('button', { name: 'Button background (optional)' });
    await expect(trigger).toContainText('transparent');
    await trigger.click();
    const picker = page.getByRole('dialog', { name: 'Color picker' });
    // Nothing is shown as already chosen for a colour that is not set.
    await expect(picker.locator('[aria-pressed="true"]')).toHaveCount(0);
    await picker.getByRole('button', { name: 'Set color to #3b82f6' }).click();
    await picker.getByRole('button', { name: 'Done' }).click();
    await expect(trigger).toContainText('#3b82f6');
  });

  test('"Discard changes" goes back to the last save and never deletes the template', async ({ page }) => {
    const s = newServer();
    seed(s, { touch: true, scenes: [{ id: 'scene-home', name: 'Home' }], zones: [{ id: 'z-title', widgetType: 'TEXT', sceneId: 'scene-home', defaultConfig: { content: 'Hello', fontSize: 48 } }] });
    await mockApi(page, s);
    await openBuilder(page);

    const discard = page.locator('[data-discard-changes]');
    await expect(discard).toHaveText(/Discard changes/);
    await expect(discard).toBeDisabled();
    await addWidget(page, 'button', 'Button');
    await expect(zoneOfType(page, 'TOUCH_BUTTON')).toHaveCount(1);
    await discard.click();
    const dialog = page.getByRole('alertdialog').or(page.getByRole('dialog')).filter({ hasText: 'Discard your unsaved changes?' });
    await expect(dialog).toContainText('The template itself is not deleted');
    await dialog.getByRole('button', { name: 'Discard changes' }).click();

    await expect(zoneOfType(page, 'TOUCH_BUTTON')).toHaveCount(0);
    await expect(canvas(page).getByText('Hello', { exact: true })).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`/templates/builder/${TPL}`));
    expect(s.calls.templateDeletes).toBe(0);
    expect(s.template).not.toBeNull();
  });

  test('deleting a page deletes its widgets, says which buttons stop working, and Review flags them', async ({ page }) => {
    const s = newServer();
    seed(s, {
      touch: true,
      scenes: [{ id: 'scene-home', name: 'Home' }, { id: 'scene-lunch', name: 'Lunch' }],
      zones: [
        { id: 'z-go', name: 'Lunch button', widgetType: 'TOUCH_BUTTON', sceneId: 'scene-home', defaultConfig: { label: 'Lunch Menu' }, touchAction: { type: 'goto-scene', target: 'scene-lunch' } },
        { id: 'z-l1', widgetType: 'TEXT', sceneId: 'scene-lunch', defaultConfig: { content: 'Pizza', fontSize: 48 } },
        { id: 'z-l2', widgetType: 'TEXT', sceneId: 'scene-lunch', defaultConfig: { content: 'Salad', fontSize: 48 } },
      ],
    });
    await mockApi(page, s);
    await openBuilder(page);

    await openPage(page, 'Lunch');
    await strip(page).getByRole('button', { name: /^Delete page$/i }).click();
    const dialog = page.getByRole('alertdialog').or(page.getByRole('dialog')).filter({ hasText: 'Delete “Lunch”?' });
    await expect(dialog).toContainText('Its 2 widgets are deleted too.');
    await expect(dialog).toContainText('1 button opens this page and will do nothing afterwards: “Lunch button”.');
    await dialog.getByRole('button', { name: /^Delete page$/i }).click();

    await expect(strip(page).locator('[data-page-id]')).toHaveCount(1);
    // #469: the delete names how many widgets the operator was told it removes,
    // so the API refuses it if the page changed underneath.
    // It also states the template revision this editor holds (2026-12-12): a
    // page delete is a design revision, refused if someone saved since.
    expect(s.calls.sceneDeletes).toEqual(['scene-lunch?zones=delete&expectZones=2&expectedUpdatedAt=2026-12-01T10%3A00%3A00.000Z']);
    // Home keeps exactly what it had: the deleted page's widgets did not pile onto it.
    await expect(canvas(page).locator('[data-zone-id]')).toHaveCount(1);
    await expect(canvas(page).getByText('Pizza', { exact: true })).toHaveCount(0);
    expect(s.zones.map((z) => z.id)).toEqual(['z-go']);
    expect(s.zones[0].touchAction).toBeNull();

    await tab(page, /^review$/i).click();
    await expect(page.getByText('Button does nothing: Lunch button')).toBeVisible();
  });

  test('deleting a page a Button list row opens: the dialog names the row, the row is cleared for good, and the tap does nothing in Preview and on a screen', async ({ page, browser }) => {
    // A row's "Opens page" is a page link like a button's "When tapped". It
    // was left pointing at the deleted page: not named in the dialog, kept by
    // the next Save, invisible to Review, shown as "Nothing" in Properties —
    // and on the screen the tap landed on a page that was gone.
    const s = newServer();
    seed(s, {
      touch: true,
      scenes: [{ id: 'scene-home', name: 'Home' }, { id: 'scene-lunch', name: 'Lunch' }, { id: 'scene-staff', name: 'Staff' }],
      zones: [
        { id: 'z-welcome', widgetType: 'TEXT', sceneId: 'scene-home', x: 10, y: 5, width: 80, height: 10, defaultConfig: { content: 'Welcome' } },
        { id: 'z-menu', name: 'Main menu', widgetType: 'TOUCH_MENU', sceneId: 'scene-home', x: 10, y: 30, width: 80, height: 40, defaultConfig: { buttons: [
          { label: 'Lunch', goToPage: 'scene-lunch' },
          { label: 'Staff', goToPage: 'scene-staff' },
          { label: 'Old lunch', action: { type: 'goto-scene', target: 'scene-lunch' } },
        ] } },
        { id: 'z-pizza', widgetType: 'TEXT', sceneId: 'scene-lunch', x: 10, y: 5, width: 80, height: 10, defaultConfig: { content: 'Today: pizza' } },
        { id: 'z-desk', widgetType: 'TEXT', sceneId: 'scene-staff', x: 10, y: 5, width: 80, height: 10, defaultConfig: { content: 'Front office' } },
      ],
    });
    await mockApi(page, s);
    await openBuilder(page);

    await openPage(page, 'Lunch');
    await strip(page).getByRole('button', { name: /^Delete page$/i }).click();
    const dialog = page.getByRole('alertdialog').or(page.getByRole('dialog')).filter({ hasText: 'Delete “Lunch”?' });
    await expect(dialog).toContainText('2 buttons open this page and will do nothing afterwards: “Main menu › Lunch”, “Main menu › Old lunch”.');
    await dialog.getByRole('button', { name: /^Delete page$/i }).click();
    await expect(strip(page).locator('[data-page-id]')).toHaveCount(2);

    // The builder's own copy is cleared too: an edit and a Save must not write
    // the dead link back.
    await addText(page, 'Open 8 to 4');
    await save(page, s);
    const rows = () => (s.zones.find((z) => z.widgetType === 'TOUCH_MENU')!.defaultConfig as { buttons: Array<Record<string, unknown>> }).buttons;
    expect(rows()).toEqual([{ label: 'Lunch' }, { label: 'Staff', goToPage: 'scene-staff' }, { label: 'Old lunch' }]);

    // Review has nothing to say about a dead link, because there is none left.
    await tab(page, /^review$/i).click();
    await expect(page.getByText(/Opens a page that is gone/)).toHaveCount(0);

    // Preview: the cleared row does nothing; the other row still opens its page.
    const preview = await openPreview(page);
    await expect(preview.getByText('Welcome', { exact: true })).toBeVisible({ timeout: 20_000 });
    await preview.locator('[data-testid="touch-menu-item-0"]').click();
    await preview.locator('[data-testid="touch-menu-item-2"]').click();
    await expect(preview.getByText('Welcome', { exact: true })).toBeVisible();
    await expect(preview.locator('[data-preview-page-name]')).toHaveText('Home');
    await preview.locator('[data-testid="touch-menu-item-1"]').click();
    await expect(preview.getByText('Front office', { exact: true })).toBeVisible();
    await closePreview(page);

    const { context, screen } = await openOnScreen(browser, s, 'touch-dead-row');
    try {
      const glass = screen.locator('[data-edu-player-root="template"]');
      await expect(glass.getByText('Welcome', { exact: true })).toBeVisible({ timeout: 60_000 });
      await glass.locator('[data-testid="touch-menu-item-0"]').tap();
      await glass.locator('[data-testid="touch-menu-item-2"]').tap();
      await screen.waitForTimeout(500);
      await expect(glass.getByText('Welcome', { exact: true })).toBeVisible();
      await expect(screen.getByText('This section is empty')).toHaveCount(0);
      await glass.locator('[data-testid="touch-menu-item-1"]').tap();
      await expect(glass.getByText('Front office', { exact: true })).toBeVisible();
    } finally {
      await context.close();
    }
  });

  test('a template saved with a Button list row (or an older Button) that opens a deleted page: Review flags it and Properties says so', async ({ page }) => {
    const s = newServer();
    seed(s, {
      touch: true,
      scenes: [{ id: 'scene-home', name: 'Home' }, { id: 'scene-staff', name: 'Staff' }],
      zones: [
        { id: 'z-menu', name: 'Main menu', widgetType: 'TOUCH_MENU', sceneId: 'scene-home', x: 10, y: 30, width: 80, height: 30, defaultConfig: { buttons: [
          { label: 'Lunch', goToPage: 'scene-gone' },
          { label: 'Staff', goToPage: 'scene-staff' },
        ] } },
        { id: 'z-old', name: 'Old button', widgetType: 'TOUCH_BUTTON', sceneId: 'scene-home', x: 10, y: 70, width: 60, height: 10, defaultConfig: { label: 'Gym', action: { type: 'goto-scene', target: 'scene-gone' } } },
      ],
    });
    await mockApi(page, s);
    await openBuilder(page);

    await tab(page, /^review$/i).click();
    await expect(page.getByText('Opens a page that is gone: Main menu › Lunch')).toBeVisible();
    await expect(page.getByText('Opens a page that is gone: Old button')).toBeVisible();
    await expect(page.getByText(/Opens a page that is gone: Main menu › Staff/)).toHaveCount(0);

    // Properties: the row says what the screen would do, not "Nothing".
    await tab(page, /^layers$/i).click();
    await page.getByText('Main menu', { exact: true }).first().click();
    await tab(page, /^properties$/i).click();
    const panel = page.locator('[data-properties-panel]').first();
    const deadSelect = panel.locator('select').filter({ has: page.locator('option', { hasText: 'A page that was deleted' }) }).first();
    await expect(deadSelect).toHaveValue('scene-gone');
    // Picking a real page fixes it, and Review agrees.
    await deadSelect.selectOption({ label: 'Staff' });
    await tab(page, /^review$/i).click();
    await expect(page.getByText(/Opens a page that is gone: Main menu/)).toHaveCount(0);

    await tab(page, /^layers$/i).click();
    await page.getByText('Old button', { exact: true }).first().click();
    await tab(page, /^properties$/i).click();
    const legacy = page.locator('[data-legacy-page-link="deleted"]');
    await expect(legacy).toContainText('also opens a page that was deleted');
    await legacy.getByRole('button', { name: 'Remove that link' }).click();
    await expect(page.locator('[data-legacy-page-link]')).toHaveCount(0);
    await tab(page, /^review$/i).click();
    await expect(page.getByText(/Opens a page that is gone/)).toHaveCount(0);
  });

  test('Review flags a page no button opens', async ({ page }) => {
    const s = newServer();
    seed(s, {
      touch: true,
      scenes: [{ id: 'scene-home', name: 'Home' }, { id: 'scene-lost', name: 'Visitor Info' }],
      zones: [
        { id: 'z-title', widgetType: 'TEXT', sceneId: 'scene-home', defaultConfig: { content: 'Hello', fontSize: 48 } },
        { id: 'z-lost', widgetType: 'TEXT', sceneId: 'scene-lost', defaultConfig: { content: 'Sign in at the desk', fontSize: 48 } },
      ],
    });
    await mockApi(page, s);
    await openBuilder(page);
    await tab(page, /^review$/i).click();
    await expect(page.getByText('Visitors can’t reach: Visitor Info')).toBeVisible();
  });

  test('a saved template does not come back claiming unsaved changes', async ({ page }) => {
    const s = newServer();
    seed(s, { touch: true, scenes: [{ id: 'scene-home', name: 'Home' }], zones: [{ id: 'z-title', widgetType: 'TEXT', sceneId: 'scene-home', defaultConfig: { content: 'Hello', fontSize: 48 } }] });
    await mockApi(page, s);
    await openBuilder(page);

    // A Text widget (present on every build, so this test fails on the banner
    // itself and not on a missing tile).
    await addWidget(page, 'text', 'Text');
    await expect(zoneOfType(page, 'TEXT')).toHaveCount(2);
    await save(page, s); // inside the 3 s the local draft waits before it is written
    await page.waitForTimeout(4_000);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await tab(page, /^widgets$/i).waitFor({ state: 'visible', timeout: 60_000 });
    await expect(zoneOfType(page, 'TEXT')).toHaveCount(2);
    await expect(page.getByText(/You have unsaved changes/)).toHaveCount(0);
  });

  test('choosing "Leave" without saving does not bring those edits back as a crash recovery', async ({ page }) => {
    const s = newServer();
    seed(s, { touch: true, scenes: [{ id: 'scene-home', name: 'Home' }], zones: [{ id: 'z-title', widgetType: 'TEXT', sceneId: 'scene-home', defaultConfig: { content: 'Hello', fontSize: 48 } }] });
    await mockApi(page, s);
    await openBuilder(page);

    await addWidget(page, 'text', 'Text');
    await expect(zoneOfType(page, 'TEXT')).toHaveCount(2);
    await page.waitForTimeout(4_500); // the local draft is written 3 s after an edit
    await page.getByRole('button', { name: 'Back to template gallery' }).click();
    await page.getByRole('button', { name: 'Leave', exact: true }).click();
    await expect(page).not.toHaveURL(/\/templates\/builder\//);
    // The gallery has to have arrived before the template is opened again: a
    // page.goto fired while the Leave navigation was still in flight was
    // interrupted by it in WebKit (about 1 run in 7).
    await expect(page.getByRole('button', { name: /^Edit\b/ }).first()).toBeVisible({ timeout: 60_000 });

    await openBuilder(page);
    await expect(zoneOfType(page, 'TEXT')).toHaveCount(1);
    await page.waitForTimeout(1_000);
    await expect(page.getByText(/You have unsaved changes/)).toHaveCount(0);
  });

  test('at 1440 × 900 the bottom bar stays ONE row with a Text widget or a Button selected (2026-12-11)', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const s = newServer();
    seed(s, {
      touch: true,
      scenes: [{ id: 'scene-home', name: 'Home' }],
      zones: [
        { id: 'z-title', widgetType: 'TEXT', sceneId: 'scene-home', x: 5, y: 5, width: 60, height: 15, defaultConfig: { content: 'Hello', fontSize: 48 } },
        { id: 'z-btn', name: 'Lunch', widgetType: 'TOUCH_BUTTON', sceneId: 'scene-home', x: 5, y: 50, width: 40, height: 10, defaultConfig: { label: 'Lunch' } },
      ],
    });
    await mockApi(page, s);
    await openBuilder(page);
    const bar = page.locator('[data-builder-bottom-bar]');
    const rows = async () => bar.evaluate((el) => {
      const tops = new Set<number>();
      for (const c of Array.from(el.children) as HTMLElement[]) {
        const r = c.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) tops.add(Math.round((r.top + r.bottom) / 2 / 8));
      }
      return tops.size;
    });
    // A Text box: its style controls, rotation and the layer actions, on one row.
    await canvas(page).locator('[data-zone-id="z-title"]').click();
    await expect(bar.getByRole('button', { name: /^Duplicate/ })).toBeVisible();
    expect(await rows(), 'bar rows with a Text box selected').toBe(1);
    // A Button's label: a dozen field controls, so rotation and the layer
    // actions move behind "More" — still one row, and one click away.
    await canvas(page).locator('[data-zone-id="z-btn"] [data-field="label"]').click();
    await expect(bar.locator('[aria-label="Text background color"]')).toBeVisible();
    expect(await rows(), 'bar rows with a Button label selected').toBe(1);
    await bar.getByRole('button', { name: 'Rotate, order and delete' }).click();
    await expect(page.locator('[data-builder-arrange-options]').getByRole('button', { name: /^Duplicate/ })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('[data-builder-arrange-options]')).toHaveCount(0);
    // The view controls are one click away, and Escape closes them.
    await canvas(page).locator('[data-zone-id="z-title"]').click();
    await bar.getByRole('button', { name: 'View and zoom' }).click();
    await expect(page.locator('[data-builder-view-options]').getByRole('button', { name: 'Show grid' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('[data-builder-view-options]')).toHaveCount(0);
  });

  test('at 1440 × 900 the "Brand colors, line height and reset" button holds what left the bar, opens from the keyboard and closes on Escape', async ({ page }) => {
    const s = newServer();
    seed(s, {
      touch: true,
      scenes: [{ id: 'scene-home', name: 'Home' }],
      zones: [{ id: 'z-btn', name: 'Lunch', widgetType: 'TOUCH_BUTTON', sceneId: 'scene-home', x: 5, y: 50, width: 40, height: 10, defaultConfig: { label: 'Lunch', _styles: { label: { bold: true } } } }],
    });
    await mockApi(page, s);
    await openBuilder(page);
    const bar = page.locator('[data-builder-bottom-bar]');
    await canvas(page).locator('[data-zone-id="z-btn"] [data-field="label"]').click();
    const more = bar.getByRole('button', { name: 'Brand colors, line height and reset' });
    await more.focus();
    await page.keyboard.press('Enter');
    const options = page.locator('[data-builder-text-options]');
    for (const name of ['Brand primary color', 'Brand accent color', 'Tighter line height', 'Looser line height', 'Reset field overrides']) {
      await expect(options.getByRole('button', { name })).toBeVisible();
    }
    await options.getByRole('button', { name: 'Looser line height' }).click();
    await expect(options.getByLabel('Line height value')).toHaveText('1.5');
    await page.keyboard.press('Escape');
    await expect(options).toHaveCount(0);
  });
});

// Every widget type a person can add from the palette, read from the palette's
// own catalog (no hand-kept list), in four batches so no one board has to
// draw all of them at once.
const PALETTE_FIRST_OF_TYPE = (() => {
  const first = new Map<string, { id: string; defaultConfig?: Record<string, unknown> }>();
  for (const v of listVariants()) if (!first.has(String(v.widgetType))) first.set(String(v.widgetType), v);
  return first;
})();
const PALETTE_TYPES = Array.from(PALETTE_FIRST_OF_TYPE.keys()).sort();
const BAR_BATCHES = 4;

test.describe('the builder bottom bar at 1440 × 900, for every widget type in the palette (2026-12-11)', () => {
  test('the palette catalog is read', () => {
    expect(PALETTE_TYPES.length, 'widget types in the palette catalog').toBeGreaterThan(50);
  });

  for (let batch = 0; batch < BAR_BATCHES; batch++) {
    const types = PALETTE_TYPES.filter((_, i) => i % BAR_BATCHES === batch);
    test(`stays ONE row with each widget selected, and with one of its text fields styled (batch ${batch + 1} of ${BAR_BATCHES}: ${types[0]}…)`, async ({ page }) => {
      test.setTimeout(600_000);
      const nameOf = (t: string) => `Probe ${t}`;
      // A styled field with a long name, so the per-field bar is as wide as
      // it gets (the name is shown, and the background-clear and reset
      // buttons appear only once the field has a style).
      const FIELD = 'announcementSubheadline';
      const s = newServer();
      seed(s, {
        touch: false,
        zones: types.map((t, i) => ({
          id: `z-probe-${i}`, name: nameOf(t), widgetType: t,
          x: (i % 5) * 20, y: Math.floor(i / 5) * 20, width: 18, height: 18,
          defaultConfig: { ...(PALETTE_FIRST_OF_TYPE.get(t)!.defaultConfig ?? {}), variant: PALETTE_FIRST_OF_TYPE.get(t)!.id, _styles: { [FIELD]: { bold: true, backgroundColor: '#fde68a' } } },
        })),
      });
      await mockApi(page, s);
      await openBuilder(page);
      const bar = page.locator('[data-builder-bottom-bar]');
      const rows = async () => bar.evaluate((el) => {
        const tops = new Set<number>();
        for (const c of Array.from(el.children) as HTMLElement[]) {
          const r = c.getBoundingClientRect();
          if (r.width > 0 && r.height > 0) tops.add(Math.round((r.top + r.bottom) / 2 / 8));
        }
        return tops.size;
      });
      const layers = page.locator('ul[aria-label="Layers"]');
      const wrapped: string[] = [];
      for (const [i, t] of types.entries()) {
        if ((await tab(page, /^layers$/i).getAttribute('aria-selected')) !== 'true') await tab(page, /^layers$/i).click();
        const row = layers.locator('button[aria-pressed]').filter({ has: page.getByText(nameOf(t), { exact: true }) });
        await row.click();
        await expect(row).toHaveAttribute('aria-pressed', 'true');
        // Every selection carries the zone actions (Duplicate on the bar or
        // behind a "More" button), so the bar has drawn this zone's controls.
        await expect(bar.getByRole('button', { name: /^(Duplicate|Rotate, order and delete)/ }).first()).toBeAttached();
        if (await rows() !== 1) wrapped.push(t);
        // A widget whose text is styled field by field: style one field, as a
        // click on its text on the canvas does.
        if (await bar.getByText('Click any text on the canvas to edit its style').isVisible()) {
          await page.evaluate(([id, field]) => window.dispatchEvent(new CustomEvent('template-edit-field', { detail: { zoneId: id, fieldKey: field } })), [`z-probe-${i}`, FIELD]);
          await expect(bar.getByRole('button', { name: 'Clear text background' })).toBeVisible();
          if (await rows() !== 1) wrapped.push(`${t} (a text field styled)`);
        }
      }
      expect(wrapped, 'selections whose bar wraps past one row at 1440 px').toEqual([]);
    });
  }
});
