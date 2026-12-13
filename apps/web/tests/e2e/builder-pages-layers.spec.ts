/**
 * BUILDER — pages, Layers, paste and layer order (owner-reported bugs, 2026-12-12).
 *
 *   B01 On Events, Layers lists only Events widgets and shared ones, so a Home
 *       widget can never be selected and deleted from there.
 *   B02 Copy on Home, paste on Events: the copy is on Events (visible and
 *       selected), Home is unchanged — checked in the save payload.
 *   B07 "Bring forward" on Home steps past the next HOME layer, not an
 *       Events one — checked in the save payload's zIndex order.
 *
 * Real builder route, API mocked (same harness as builder-save-integrity.spec.ts).
 * Unit coverage: src/components/template-builder/__tests__/builder-pages-layers.test.tsx.
 */
import { test, expect, type Page, type Route } from '@playwright/test';
import { E2E_ORIGIN } from './helpers/e2e-origin';

const SCHOOL_ID = 'e2e-school';
const TEMPLATE_ID = 'e2e-pages-layers';
const ORIGIN = E2E_ORIGIN;
const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': ORIGIN,
  'Access-Control-Allow-Credentials': 'true',
  'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
  'Access-Control-Allow-Headers': 'authorization,content-type,x-csrf-token,x-requested-with',
};
const FAKE_USER = { id: 'u1', email: 'e2e@example.com', role: 'SCHOOL_ADMIN', tenantId: SCHOOL_ID, canTriggerPanic: false };
const HOME = 'scene-home';
const EVENTS = 'scene-events';

type SentZone = { name: string; sceneId: string | null; zIndex: number };

function clock(id: string, name: string, sceneId: string, x: number, zIndex: number) {
  // Clocks: no text field to arm, so a click selects and Ctrl+C / Ctrl+V
  // reach the editor's shortcuts.
  return {
    id, templateId: TEMPLATE_ID, name, widgetType: 'CLOCK',
    x, y: 30, width: 25, height: 20, zIndex, sortOrder: zIndex,
    defaultConfig: {}, sceneId, touchAction: null,
  };
}

function template() {
  return {
    id: TEMPLATE_ID,
    name: 'E2E kiosk',
    tenantId: SCHOOL_ID,
    isSystem: false,
    isTouchEnabled: true,
    screenWidth: 1920,
    screenHeight: 1080,
    bgColor: '#ffffff',
    updatedAt: '2026-12-12T00:00:00.000Z',
    zones: [
      clock('zone-admission', 'Admission', HOME, 5, 0),
      clock('zone-concert', 'Concert', EVENTS, 5, 1),
      clock('zone-welcome', 'Welcome', HOME, 50, 2),
    ],
    scenes: [
      { id: HOME, templateId: TEMPLATE_ID, name: 'Home', sortOrder: 0, isDefault: true },
      { id: EVENTS, templateId: TEMPLATE_ID, name: 'Events', sortOrder: 1, isDefault: false },
    ],
  };
}

async function openBuilder(page: Page): Promise<SentZone[][]> {
  const puts: SentZone[][] = [];
  const cors = (route: Route, respond: () => unknown) =>
    route.request().method() === 'OPTIONS'
      ? route.fulfill({ status: 204, headers: CORS_HEADERS, body: '' })
      : respond();
  const okJson = (route: Route, body: unknown, status = 200) =>
    cors(route, () => route.fulfill({ status, contentType: 'application/json', headers: CORS_HEADERS, body: JSON.stringify(body) }));
  const empty = (route: Route) => cors(route, () => route.fulfill({ status: 204, headers: CORS_HEADERS, body: '' }));
  let saved = 0;
  const stamp = () => `2026-12-12T00:00:0${Math.min(9, ++saved)}.000Z`;

  await page.route(/http:\/\/api\.invalid\/.*/, empty);
  await page.route('**/api/v1/**', empty);
  await page.route('**/auth/me', (route) => okJson(route, FAKE_USER));
  await page.route('**/tenants', (route) => okJson(route, [{ id: SCHOOL_ID, name: 'E2E School', slug: SCHOOL_ID, vertical: 'K12' }]));
  await page.route('**/tenants/accessible', (route) => okJson(route, [{ id: SCHOOL_ID, name: 'E2E School', slug: SCHOOL_ID }]));
  await page.route('**/templates', (route) => okJson(route, [template()]));
  await page.route(`**/templates/${TEMPLATE_ID}`, (route) =>
    okJson(route, route.request().method() === 'PUT' ? { ...template(), updatedAt: stamp() } : template()));
  await page.route(`**/templates/${TEMPLATE_ID}/**`, (route) => okJson(route, template()));
  await page.route(`**/templates/${TEMPLATE_ID}/scenes`, (route) => okJson(route, template().scenes));
  // The editor's Save is one request since 2026-12-12 (PUT /templates/:id/document,
  // carrying the layout); the layout-only PUT is the fallback for an older API.
  await page.route(`**/templates/${TEMPLATE_ID}/{zones,document}`, (route) => {
    if (route.request().method() !== 'PUT') return okJson(route, []);
    puts.push((JSON.parse(route.request().postData() || '{}') as { zones: SentZone[] }).zones);
    return okJson(route, { ...template(), updatedAt: stamp() });
  });
  await page.route('**/branding/me', (route) => okJson(route, {}));
  await page.route('**/screens', (route) => okJson(route, []));
  await page.route('**/playlists', (route) => okJson(route, []));
  await page.route('**/assets**', (route) => okJson(route, []));
  await page.addInitScript(() => {
    try { localStorage.setItem('edu_cms_eula_accepted_v1.0', '1'); } catch { /* ignore */ }
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/${SCHOOL_ID}/templates/builder/${TEMPLATE_ID}`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('tab', { name: /^widgets$/i }).waitFor({ state: 'visible', timeout: 60_000 });
  return puts;
}

const strip = (page: Page) => page.locator('[data-page-strip]');
const layers = (page: Page) => page.getByRole('list', { name: 'Layers' });

async function save(page: Page, puts: SentZone[][]): Promise<SentZone[]> {
  const before = puts.length;
  await page.keyboard.press('Control+s');
  await expect.poll(() => puts.length).toBeGreaterThan(before);
  return puts[puts.length - 1];
}

test.describe('builder — pages, Layers, paste and layer order', () => {
  test('B01: on Events, Layers lists no Home widget', async ({ page }) => {
    await openBuilder(page);
    await strip(page).getByRole('button', { name: /Open page Events/i }).click();
    await page.getByRole('tab', { name: /^layers$/i }).click();
    await expect(layers(page).getByText('Concert', { exact: true })).toBeVisible();
    await expect(layers(page).getByText('Admission', { exact: true })).toHaveCount(0);
    await expect(layers(page).getByText('Welcome', { exact: true })).toHaveCount(0);
  });

  test('B02: copy on Home, paste on Events — the copy is on Events, Home unchanged', async ({ page }) => {
    const puts = await openBuilder(page);
    await page.locator('[data-zone-id="zone-welcome"]').click();
    await expect(page.locator('[data-zone-id="zone-welcome"]')).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('Control+c');
    await strip(page).getByRole('button', { name: /Open page Events/i }).click();
    await expect(page.locator('[data-zone-id="zone-concert"]')).toBeVisible();
    await page.keyboard.press('Control+v');
    // Visible on Events and selected.
    await expect(page.locator('[data-zone-id]')).toHaveCount(2);
    await expect(page.locator('[data-zone-id][aria-pressed="true"]')).toHaveCount(1);
    const sent = await save(page, puts);
    expect(sent.filter((z) => z.sceneId === EVENTS).map((z) => z.name).sort()).toEqual(['Concert', 'Welcome copy']);
    expect(sent.filter((z) => z.sceneId === HOME).map((z) => z.name).sort()).toEqual(['Admission', 'Welcome']);
  });

  test('B07: bring forward on Home steps past the next Home layer', async ({ page }) => {
    const puts = await openBuilder(page);
    await page.getByRole('tab', { name: /^layers$/i }).click();
    await layers(page).getByRole('button', { name: 'Bring Admission forward' }).click();
    const sent = await save(page, puts);
    const order = sent.slice().sort((a, b) => a.zIndex - b.zIndex).map((z) => z.name);
    expect(order).toEqual(['Concert', 'Welcome', 'Admission']);
  });
});
