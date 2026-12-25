/**
 * BUILDER — version history keeps the version the operator asked for, and a
 * save with nothing to save sends nothing (2026-12-14, owner-reported defects).
 *
 *  (a) Five versions; move the clock and do not save; History → Restore on the
 *      OLDEST → "Save, then restore". The save used to push that version out
 *      of the five kept and the restore then failed. Now the save names it,
 *      the canvas ends on the oldest design, and the work saved first is in
 *      History.
 *  (b) Five Ctrl+S on a design with nothing unsaved: no request at all, and
 *      History holds the same five versions.
 *  (c) Type a new X into Properties and press Ctrl+S without leaving the
 *      field: exactly one save, carrying the typed value.
 *
 * The mock server below keeps the history the way the API does (five rows; a
 * save that changes nothing adds none; the version a save names is never the
 * one that leaves). It proves the EDITOR only: the server's own rules are
 * proven by apps/api/src/templates/version-history-keeps-asked-for*.spec.ts.
 *
 * Both engines, one at a time:
 *   E2E_BASE=http://localhost:3100 pnpm exec playwright test -c playwright.sandbox.config.ts \
 *     tests/e2e/builder-history-keeps-asked-for.spec.ts --project=chromium --workers=1 --trace off
 *   (and --project=webkit)
 */
import { test, expect, type Page, type Route } from '@playwright/test';
import { E2E_ORIGIN } from './helpers/e2e-origin';

const SCHOOL_ID = 'e2e-school';
const TEMPLATE_ID = 'e2e-history-keeps';
const ZONE_ID = 'clock-1';
const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': E2E_ORIGIN,
  'Access-Control-Allow-Credentials': 'true',
  'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
  'Access-Control-Allow-Headers': 'authorization,content-type,x-csrf-token,x-requested-with',
};
const FAKE_USER = { id: 'u1', email: 'e2e@example.com', role: 'SCHOOL_ADMIN', tenantId: SCHOOL_ID, canTriggerPanic: false };
const LIMIT = 5;

type Version = { id: string; createdAt: string; x: number };
type SaveBody = { zones: Array<{ x: number }>; expectedUpdatedAt?: string; keepVersionId?: string };
type Server = { x: number; updatedAt: string; versions: Version[]; saves: SaveBody[]; restores: string[]; tick: number };

function design(server: Server) {
  return {
    id: TEMPLATE_ID, name: 'E2E history board', tenantId: SCHOOL_ID, isSystem: false,
    screenWidth: 1920, screenHeight: 1080, bgColor: '#ffffff', updatedAt: server.updatedAt,
    zones: [{
      id: ZONE_ID, templateId: TEMPLATE_ID, name: 'Clock', widgetType: 'CLOCK',
      x: server.x, y: 20, width: 20, height: 12, zIndex: 1, sortOrder: 0, defaultConfig: {}, sceneId: null, touchAction: null, locked: false,
    }],
    scenes: [],
  };
}

/** The API's rule: a version only for a change; five kept; the named one never leaves. */
function writeVersion(server: Server, keepId?: string) {
  const newest = server.versions[server.versions.length - 1];
  if (newest && newest.x === server.x) return;
  server.tick += 1;
  server.versions.push({ id: `v-saved-${server.tick}`, createdAt: new Date(Date.now() - 1000 + server.tick).toISOString(), x: server.x });
  while (server.versions.length > LIMIT) {
    const leave = server.versions.findIndex((v) => v.id !== keepId);
    server.versions.splice(leave, 1);
  }
}

function newServer(): Server {
  const day = 24 * 60 * 60 * 1000;
  // Oldest first: the clock at 50, 40, 30, 20, 10 %. The design is the newest.
  const versions = [50, 40, 30, 20, 10].map((x, i) => ({ id: `v${i + 1}`, createdAt: new Date(Date.now() - (5 - i) * day).toISOString(), x }));
  return { x: 10, updatedAt: '2026-12-14T08:00:00.000Z', versions, saves: [], restores: [], tick: 0 };
}

async function mockApi(page: Page, server: Server) {
  const cors = (route: Route, respond: () => unknown) =>
    route.request().method() === 'OPTIONS' ? route.fulfill({ status: 204, headers: CORS_HEADERS, body: '' }) : respond();
  const okJson = (route: Route, body: unknown, status = 200) =>
    cors(route, () => route.fulfill({ status, contentType: 'application/json', headers: CORS_HEADERS, body: JSON.stringify(body) }));
  const empty = (route: Route) => cors(route, () => route.fulfill({ status: 204, headers: CORS_HEADERS, body: '' }));
  const nextRevision = () => { server.updatedAt = new Date(Date.parse(server.updatedAt) + 60_000).toISOString(); };

  await page.route(/http:\/\/api\.invalid\/.*/, empty);
  await page.route('**/api/v1/**', empty);
  await page.route('**/auth/me', (route) => okJson(route, FAKE_USER));
  await page.route('**/tenants', (route) => okJson(route, [{ id: SCHOOL_ID, name: 'E2E School', slug: SCHOOL_ID, vertical: 'K12' }]));
  await page.route('**/tenants/accessible', (route) => okJson(route, [{ id: SCHOOL_ID, name: 'E2E School', slug: SCHOOL_ID }]));
  await page.route('**/templates', (route) => okJson(route, [design(server)]));
  await page.route(`**/templates/${TEMPLATE_ID}`, (route) => okJson(route, design(server)));
  await page.route(`**/templates/${TEMPLATE_ID}/**`, (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    if (req.method() === 'OPTIONS') return empty(route);
    // The editor's Save: one request carrying the layout.
    if (req.method() === 'PUT' && /\/(document|zones)$/.test(path)) {
      const body = req.postDataJSON() as SaveBody;
      server.saves.push(body);
      if (body.expectedUpdatedAt && body.expectedUpdatedAt !== server.updatedAt) {
        return okJson(route, { code: 'TEMPLATE_STALE', serverUpdatedAt: server.updatedAt }, 409);
      }
      server.x = body.zones[0].x;
      nextRevision();
      writeVersion(server, body.keepVersionId);
      return okJson(route, design(server));
    }
    if (req.method() === 'GET' && path.endsWith('/versions')) {
      return okJson(route, [...server.versions].reverse().map((v) => ({ id: v.id, createdAt: v.createdAt, byUser: { id: 'u1', email: 'e2e@example.com' } })));
    }
    const restore = /\/versions\/([^/]+)\/restore$/.exec(path);
    if (req.method() === 'POST' && restore) {
      const id = restore[1];
      server.restores.push(id);
      const version = server.versions.find((v) => v.id === id);
      if (!version) return okJson(route, { code: 'TEMPLATE_VERSION_NOT_FOUND', message: 'Version not found' }, 404);
      writeVersion(server, id); // the safety copy (nothing when the design is the newest version)
      server.x = version.x;
      nextRevision();
      return okJson(route, design(server));
    }
    if (req.method() === 'GET' && path.endsWith('/scenes')) return okJson(route, []);
    return okJson(route, design(server));
  });
  await page.route('**/branding/me', (route) => okJson(route, {}));
  await page.route('**/screens', (route) => okJson(route, []));
  await page.route('**/playlists', (route) => okJson(route, []));
  await page.route('**/assets**', (route) => okJson(route, []));
  await page.addInitScript(() => {
    try { localStorage.setItem('edu_cms_eula_accepted_v1.0', '1'); } catch { /* ignore */ }
  });
}

const SAVE = 'ControlOrMeta+s';
const zone = (page: Page) => page.locator(`[data-template-canvas] [data-zone-id="${ZONE_ID}"]`).first();
const xField = (page: Page) => page.getByLabel('X (%)', { exact: true });

async function openBuilder(page: Page) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/${SCHOOL_ID}/templates/builder/${TEMPLATE_ID}`, { waitUntil: 'domcontentloaded' });
  await zone(page).waitFor({ state: 'visible', timeout: 120_000 });
  await zone(page).click();
  await expect(zone(page)).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: /Position & size \(advanced\)/i }).click();
  await expect(xField(page)).toHaveValue('10', { timeout: 30_000 });
}

/** The clock's X as Properties shows it (selecting the clock and opening the section if needed). */
async function expectX(page: Page, x: number) {
  await zone(page).click();
  await expect(zone(page)).toHaveAttribute('aria-pressed', 'true');
  if (!(await xField(page).isVisible())) await page.getByRole('button', { name: /Position & size \(advanced\)/i }).click();
  await expect(xField(page)).toHaveValue(String(x), { timeout: 15_000 });
}

/** Type a new X and leave the field (Enter), so the design has unsaved work. */
async function moveClockTo(page: Page, x: number) {
  await xField(page).click();
  await xField(page).fill(String(x));
  await xField(page).press('Enter');
  await expect(xField(page)).toHaveValue(String(x));
}

const historyPanel = (page: Page) => page.getByRole('dialog', { name: /version history/i });
async function openHistory(page: Page) {
  await page.getByTitle(/version history/i).click();
  await expect(historyPanel(page).getByRole('button', { name: /^restore$/i })).toHaveCount(LIMIT);
}

test.describe('builder — version history keeps the version asked for', () => {
  test.setTimeout(240_000); // a cold dev server compiles the builder route

  test('(a) five versions: "Save, then restore" on the OLDEST ends on the oldest design, with the saved work in History', async ({ page }) => {
    const server = newServer();
    await mockApi(page, server);
    await openBuilder(page);
    await moveClockTo(page, 15);

    await openHistory(page);
    await historyPanel(page).getByRole('button', { name: /^restore$/i }).last().click(); // the oldest (listed newest first)
    await page.getByRole('button', { name: /^save, then restore$/i }).click();

    await expect.poll(() => server.restores, { timeout: 30_000 }).toEqual(['v1']);
    expect(server.saves).toHaveLength(1);
    expect(server.saves[0].zones[0].x).toBe(15);
    expect(server.saves[0].keepVersionId).toBe('v1');

    // The canvas is on the oldest design (50 %), and nothing is unsaved.
    await expectX(page, 50);
    // History: five rows, the oldest still there, the next-oldest left, 15 % kept.
    expect(server.versions.map((v) => v.id)).toEqual(['v1', 'v3', 'v4', 'v5', expect.stringMatching(/^v-saved-/)]);
    expect(server.versions.map((v) => v.x)).toEqual([50, 30, 20, 10, 15]);
    await openHistory(page);
    await expect(page.getByText(/no longer in the history/i)).toHaveCount(0);

    // The work saved first can itself be restored.
    await historyPanel(page).getByRole('button', { name: /^restore$/i }).first().click();
    await expect.poll(() => server.restores.length).toBe(2);
    await expectX(page, 15);
  });

  test('(b) five Ctrl+S on a design with nothing unsaved: no save request, the same five versions', async ({ page }) => {
    const server = newServer();
    await mockApi(page, server);
    await openBuilder(page);
    await zone(page).click(); // focus on the canvas, not in a field
    const before = server.versions.map((v) => v.id);
    const revision = server.updatedAt;
    for (let i = 0; i < 5; i++) {
      await page.keyboard.press(SAVE);
      await expect(page.getByRole('status').filter({ hasText: /saved/i }).or(page.getByRole('button', { name: /^saved/i })).first()).toBeVisible();
    }
    await page.waitForTimeout(1500); // anything still on its way would have landed
    expect(server.saves).toHaveLength(0);
    expect(server.versions.map((v) => v.id)).toEqual(before);
    expect(server.updatedAt).toBe(revision);
    await openHistory(page);
  });

  test('(c) type a new X and press Ctrl+S without leaving the field: exactly one save, with the typed value', async ({ page }) => {
    const server = newServer();
    await mockApi(page, server);
    await openBuilder(page);
    await xField(page).click();
    await xField(page).fill('35');
    await expect(xField(page)).toBeFocused();
    await page.keyboard.press(SAVE);
    await expect.poll(() => server.saves.length, { timeout: 30_000 }).toBe(1);
    expect(server.saves[0].zones[0].x).toBe(35);
    expect(server.saves[0]).not.toHaveProperty('keepVersionId');
    await page.waitForTimeout(1500);
    expect(server.saves).toHaveLength(1);
  });
});
