/**
 * BUILDER — two owner-reported bugs (2026-12-12), in a real browser (run it in
 * WebKit: `--project=webkit`).
 *
 * 1. Pressing Delete (or Backspace) while the fullscreen Preview was open
 *    removed the selected element: BuilderShell's window keyboard handler kept
 *    acting on the selection behind the Preview.
 * 2. A rotated image could overlap neighbouring text: the editor showed and
 *    snapped its UNROTATED box. The chrome now draws the rotated bounds.
 *
 * The API is mocked exactly as in builder-tile-click-adds-widget.spec.ts.
 *   E2E_BASE=http://localhost:3100 pnpm exec playwright test -c playwright.sandbox.config.ts \
 *     tests/e2e/builder-preview-rotation.spec.ts --project=webkit
 */
import { test, expect, type Page, type Route } from '@playwright/test';
import { E2E_ORIGIN } from './helpers/e2e-origin';

const SCHOOL_ID = 'e2e-school';
const TEMPLATE_ID = 'e2e-preview-rotation-template';
// The web origin the mocked API answers CORS for. playwright.sandbox.config.ts points the suite at the
// running dev server (3100) through E2E_BASE; the default is the prebuilt server playwright.config.ts boots.
const ORIGIN = E2E_ORIGIN;
const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': ORIGIN,
  'Access-Control-Allow-Credentials': 'true',
  'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
  'Access-Control-Allow-Headers': 'authorization,content-type,x-csrf-token,x-requested-with',
};

const FAKE_USER = {
  id: 'u1',
  email: 'e2e@example.com',
  role: 'SCHOOL_ADMIN',
  tenantId: SCHOOL_ID,
  canTriggerPanic: false,
};

// A text zone beside an image rotated 45° (16:9 canvas).
const BLANK_TEMPLATE = {
  id: TEMPLATE_ID,
  name: 'E2E preview rotation board',
  tenantId: SCHOOL_ID,
  isSystem: false,
  screenWidth: 3840,
  screenHeight: 2160,
  bgColor: '#ffffff',
  zones: [
    {
      id: 'zone-text',
      templateId: TEMPLATE_ID,
      name: 'Headline',
      widgetType: 'TEXT',
      x: 5, y: 40, width: 30, height: 20, zIndex: 1, sortOrder: 0,
      defaultConfig: { text: 'Headline text' },
      sceneId: null,
    },
    {
      id: 'zone-image',
      templateId: TEMPLATE_ID,
      name: 'Photo',
      widgetType: 'IMAGE',
      x: 50, y: 40, width: 20, height: 20, zIndex: 2, sortOrder: 1,
      defaultConfig: { _zoneRotation: 45 },
      sceneId: null,
    },
  ],
  scenes: [],
};

async function installApiMocks(page: Page) {
  const cors = (route: Route, respond: () => unknown) =>
    route.request().method() === 'OPTIONS'
      ? route.fulfill({ status: 204, headers: CORS_HEADERS, body: '' })
      : respond();
  const okJson = (route: Route, body: unknown, status = 200) =>
    cors(route, () => route.fulfill({ status, contentType: 'application/json', headers: CORS_HEADERS, body: JSON.stringify(body) }));
  const empty = (route: Route) => cors(route, () => route.fulfill({ status: 204, headers: CORS_HEADERS, body: '' }));

  // Broadest catch-alls FIRST (Playwright matches last-registered first).
  await page.route(/http:\/\/api\.invalid\/.*/, empty);
  await page.route('**/api/v1/**', empty);
  await page.route('**/auth/me', (route) => okJson(route, FAKE_USER));
  await page.route('**/tenants', (route) => okJson(route, [{ id: SCHOOL_ID, name: 'E2E School', slug: SCHOOL_ID, vertical: 'K12' }]));
  await page.route('**/tenants/accessible', (route) => okJson(route, [{ id: SCHOOL_ID, name: 'E2E School', slug: SCHOOL_ID }]));
  await page.route(`**/templates/${TEMPLATE_ID}`, (route) => okJson(route, BLANK_TEMPLATE));
  await page.route(`**/templates/${TEMPLATE_ID}/**`, (route) => okJson(route, BLANK_TEMPLATE));
  await page.route('**/templates', (route) => okJson(route, [BLANK_TEMPLATE]));
  await page.route('**/branding/me', (route) => okJson(route, {}));
  await page.route('**/screens', (route) => okJson(route, []));
  await page.route('**/playlists', (route) => okJson(route, []));
  await page.route('**/assets**', (route) => okJson(route, []));
}

async function openBuilder(page: Page) {
  await installApiMocks(page);
  await page.addInitScript(() => {
    try { localStorage.setItem('edu_cms_eula_accepted_v1.0', '1'); } catch { /* ignore */ }
  });
  await page.setViewportSize({ width: 1440, height: 900 }); // the builder sits behind a `lg:` wall
  await page.goto(`/${SCHOOL_ID}/templates/builder/${TEMPLATE_ID}`, { waitUntil: 'domcontentloaded' });
  await page.locator('[data-zone-id="zone-image"]').first().waitFor({ state: 'visible', timeout: 90_000 });
}

const canvasZone = (page: Page, id: string) => page.locator(`[data-template-canvas] [data-zone-id="${id}"]`);

test.describe('builder — Preview never edits; rotated bounds are shown', () => {
  test.setTimeout(180_000); // a cold dev server compiles the builder route on first hit
  test('Delete and Backspace in Preview leave the design alone; Delete in edit mode still works', async ({ page }) => {
    await openBuilder(page);
    await canvasZone(page, 'zone-image').click();
    await expect(page.locator('[data-selection-chrome="zone-image"]')).toBeVisible();

    await page.getByRole('button', { name: /fullscreen preview/i }).click();
    await page.keyboard.press('Delete');
    await page.keyboard.press('Backspace');
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('Escape'); // closes the Preview

    await expect(canvasZone(page, 'zone-image')).toHaveCount(1);
    await expect(canvasZone(page, 'zone-text')).toHaveCount(1);

    // Back in edit mode the same key deletes the (still) selected zone.
    await canvasZone(page, 'zone-image').click();
    await page.keyboard.press('Delete');
    await expect(canvasZone(page, 'zone-image')).toHaveCount(0);
  });

  test('a rotated image shows its rotated footprint, wider and taller than its stored box', async ({ page }) => {
    await openBuilder(page);
    await canvasZone(page, 'zone-image').click();
    const outline = page.locator('[data-rotated-bounds="zone-image"]');
    await expect(outline).toBeVisible();
    const canvas = (await page.locator('[data-template-canvas]').first().boundingBox())!;
    const box = (await outline.boundingBox())!;
    // 20% × 20% at 16:9 rotated 45° → ≈ 22.1% × 39.3% of the canvas.
    expect(box.width / canvas.width).toBeGreaterThan(0.21);
    expect(box.height / canvas.height).toBeGreaterThan(0.38);
  });
});
