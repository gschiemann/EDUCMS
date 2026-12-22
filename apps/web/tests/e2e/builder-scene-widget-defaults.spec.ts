/**
 * BUILDER — a scene widget still renders on the canvas and still prefills its
 * Properties form after its DEFAULTS moved into a light `.defaults.ts` module
 * (the builder now imports only the defaults; the widget itself loads on
 * demand through widget-families). Both engines:
 *   E2E_BASE=http://localhost:3100 pnpm exec playwright test -c playwright.sandbox.config.ts \
 *     tests/e2e/builder-scene-widget-defaults.spec.ts --project=chromium   (and --project=webkit)
 *
 * The API is mocked as in builder-canvas-selection.spec.ts.
 */
import { test, expect, type Page, type Route } from '@playwright/test';
import { E2E_ORIGIN } from './helpers/e2e-origin';

const SCHOOL_ID = 'e2e-school';
const TEMPLATE_ID = 'e2e-scene-widget-defaults-template';
const ZONE_ID = 'ms-homeroom-1';
const ORIGIN = E2E_ORIGIN;
const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': ORIGIN,
  'Access-Control-Allow-Credentials': 'true',
  'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
  'Access-Control-Allow-Headers': 'authorization,content-type,x-csrf-token,x-requested-with',
};
const FAKE_USER = { id: 'u1', email: 'e2e@example.com', role: 'SCHOOL_ADMIN', tenantId: SCHOOL_ID, canTriggerPanic: false };

const TEMPLATE = {
  id: TEMPLATE_ID,
  name: 'E2E scene widget defaults board',
  tenantId: SCHOOL_ID,
  isSystem: false,
  screenWidth: 1920,
  screenHeight: 1080,
  bgColor: '#ffffff',
  zones: [{
    id: ZONE_ID, templateId: TEMPLATE_ID, name: 'Homeroom', widgetType: 'MS_HOMEROOM',
    x: 0, y: 0, width: 100, height: 100, zIndex: 1, sortOrder: 0,
    defaultConfig: {}, sceneId: null,
  }],
  scenes: [],
};

async function openBuilder(page: Page) {
  const cors = (route: Route, respond: () => unknown) =>
    route.request().method() === 'OPTIONS'
      ? route.fulfill({ status: 204, headers: CORS_HEADERS, body: '' })
      : respond();
  const okJson = (route: Route, b: unknown, status = 200) =>
    cors(route, () => route.fulfill({ status, contentType: 'application/json', headers: CORS_HEADERS, body: JSON.stringify(b) }));
  const empty = (route: Route) => cors(route, () => route.fulfill({ status: 204, headers: CORS_HEADERS, body: '' }));
  await page.route(/http:\/\/api\.invalid\/.*/, empty);
  await page.route('**/api/v1/**', empty);
  await page.route('**/auth/me', (route) => okJson(route, FAKE_USER));
  await page.route('**/tenants', (route) => okJson(route, [{ id: SCHOOL_ID, name: 'E2E School', slug: SCHOOL_ID, vertical: 'K12' }]));
  await page.route('**/tenants/accessible', (route) => okJson(route, [{ id: SCHOOL_ID, name: 'E2E School', slug: SCHOOL_ID }]));
  await page.route(`**/templates/${TEMPLATE_ID}`, (route) => okJson(route, TEMPLATE));
  await page.route(`**/templates/${TEMPLATE_ID}/**`, (route) => okJson(route, TEMPLATE));
  await page.route('**/templates', (route) => okJson(route, [TEMPLATE]));
  await page.route('**/branding/me', (route) => okJson(route, {}));
  await page.route('**/screens', (route) => okJson(route, []));
  await page.route('**/playlists', (route) => okJson(route, []));
  await page.route('**/assets**', (route) => okJson(route, []));
  await page.addInitScript(() => {
    try { localStorage.setItem('edu_cms_eula_accepted_v1.0', '1'); } catch { /* ignore */ }
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/${SCHOOL_ID}/templates/builder/${TEMPLATE_ID}`, { waitUntil: 'domcontentloaded' });
}

test.describe('builder — scene widget defaults module', () => {
  test.setTimeout(240_000); // a cold dev server compiles the builder route and the widget chunk

  test('MS Homeroom renders on the canvas and its Properties fields show the widget defaults', async ({ page }) => {
    await openBuilder(page);
    const zone = page.locator(`[data-template-canvas] [data-zone-id="${ZONE_ID}"]`).first();
    await zone.waitFor({ state: 'visible', timeout: 120_000 });

    // The widget itself (loaded on demand) paints its default copy on the canvas.
    await expect(zone.getByText('Home of the Otters').first()).toBeAttached({ timeout: 120_000 });

    // Select it → the auto-form built from MS_HOMEROOM's DEFAULTS shows each
    // default as the field's placeholder.
    await zone.click();
    await expect(zone).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByPlaceholder('Westridge Middle', { exact: true }).first()).toBeVisible({ timeout: 60_000 });
    await expect(page.getByPlaceholder('Home of the Otters', { exact: true }).first()).toBeAttached();
  });
});
