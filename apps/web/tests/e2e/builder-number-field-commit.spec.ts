/**
 * BUILDER — Properties → "Position & size" number fields (owner-reported).
 *
 * 1. A keyboard save with the field still focused saves the number the field
 *    shows: X is 10%, type 35, Ctrl/Cmd+S without leaving the field → the
 *    zones PUT carries 35. Also pixel mode, and an out-of-range value, which
 *    shows its correction and saves the corrected value.
 * 2. Enter, Tab and a click away each make exactly one undo step: one Ctrl+Z
 *    brings the old value back, one Redo restores the new one.
 *
 * Both engines, one at a time:
 *   E2E_BASE=http://localhost:3100 pnpm exec playwright test -c playwright.sandbox.config.ts \
 *     tests/e2e/builder-number-field-commit.spec.ts --project=chromium --workers=1 --trace off
 *   (and --project=webkit)
 *
 * The API is mocked as in builder-lazy-widget-editor.spec.ts.
 */
import { test, expect, type Page, type Route } from '@playwright/test';
import { E2E_ORIGIN } from './helpers/e2e-origin';

const SCHOOL_ID = 'e2e-school';
const TEMPLATE_ID = 'e2e-number-field-template';
const ZONE_ID = 'text-1';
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
  name: 'E2E number field board',
  tenantId: SCHOOL_ID,
  isSystem: false,
  screenWidth: 1920,
  screenHeight: 1080,
  bgColor: '#ffffff',
  updatedAt: '2026-12-13T00:00:00.000Z',
  zones: [{
    id: ZONE_ID, templateId: TEMPLATE_ID, name: 'Headline', widgetType: 'TEXT',
    x: 10, y: 20, width: 30, height: 12, zIndex: 1, sortOrder: 0,
    defaultConfig: { content: 'Welcome', _zoneOpacity: 1 }, sceneId: null,
  }],
  scenes: [],
};

type SentZone = { x: number; y: number; width: number; height: number; defaultConfig?: Record<string, unknown> };

async function openBuilder(page: Page) {
  const zonePuts: SentZone[][] = [];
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
  await page.route(`**/templates/${TEMPLATE_ID}/**`, (route) => {
    const req = route.request();
    // The editor's Save is one request (PUT /templates/:id/document, carrying
    // the layout); the layout-only PUT /zones is the fallback for an older API.
    if (req.method() === 'PUT' && /\/(zones|document)(\?|$)/.test(req.url())) {
      zonePuts.push((req.postDataJSON() as { zones: SentZone[] }).zones);
      return okJson(route, { ...TEMPLATE, updatedAt: '2026-12-13T00:00:05.000Z' });
    }
    return okJson(route, TEMPLATE);
  });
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

  const zone = page.locator(`[data-template-canvas] [data-zone-id="${ZONE_ID}"]`).first();
  await zone.waitFor({ state: 'visible', timeout: 120_000 });
  await zone.click();
  await expect(zone).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: /Position & size \(advanced\)/i }).click();
  await expect(page.getByLabel('X (%)', { exact: true })).toHaveValue('10', { timeout: 30_000 });
  return { zonePuts };
}

const SAVE = 'ControlOrMeta+s';

test.describe('builder — Position & size number fields', () => {
  test.setTimeout(240_000); // a cold dev server compiles the builder route

  test('the owner\'s steps: X 10% → type 35 → Ctrl/Cmd+S without leaving the field saves 35', async ({ page }) => {
    const { zonePuts } = await openBuilder(page);
    const x = page.getByLabel('X (%)', { exact: true });
    await x.click();
    await x.fill('35');
    await expect(x).toBeFocused();
    await page.keyboard.press(SAVE);
    await expect.poll(() => zonePuts.length, { timeout: 30_000 }).toBe(1);
    expect(zonePuts[0][0].x).toBe(35);
    await expect(x).toHaveValue('35');
  });

  test('pixel mode: Width typed in px is saved by Ctrl/Cmd+S', async ({ page }) => {
    const { zonePuts } = await openBuilder(page);
    await page.getByRole('tab', { name: 'px' }).click();
    const w = page.getByLabel('Width (px)', { exact: true });
    await w.click();
    await w.fill('960');
    await page.keyboard.press(SAVE);
    await expect.poll(() => zonePuts.length, { timeout: 30_000 }).toBe(1);
    expect(zonePuts[0][0].width).toBe(50);
    await expect(w).toHaveValue('960');
  });

  test('an out-of-range X shows its correction and the save carries the corrected value', async ({ page }) => {
    const { zonePuts } = await openBuilder(page);
    const x = page.getByLabel('X (%)', { exact: true });
    await x.click();
    await x.fill('150');
    await page.keyboard.press(SAVE);
    await expect.poll(() => zonePuts.length, { timeout: 30_000 }).toBe(1);
    // Clamped to 100 by the field, then kept on the canvas for a 30%-wide layer.
    expect(zonePuts[0][0].x).toBe(70);
    await expect(x).toHaveValue('70');
  });

  test('Enter, Tab and a click away are each one undo step; Redo restores in one step', async ({ page }) => {
    await openBuilder(page);
    const undo = () => page.keyboard.press('ControlOrMeta+z');
    const redo = () => page.keyboard.press('ControlOrMeta+Shift+z');

    // X — Enter.
    const x = page.getByLabel('X (%)', { exact: true });
    await x.click();
    await x.fill('35');
    await x.press('Enter');
    await expect(x).toHaveValue('35');
    await expect(x).not.toBeFocused();
    await undo();
    await expect(x).toHaveValue('10');
    await redo();
    await expect(x).toHaveValue('35');

    // Width — Tab.
    const w = page.getByLabel('Width (%)', { exact: true });
    await w.click();
    await w.fill('45');
    await w.press('Tab');
    await expect(w).toHaveValue('45');
    await undo();
    await expect(w).toHaveValue('30');
    await redo();
    await expect(w).toHaveValue('45');

    // Opacity — a click away, on the section's plain "Rendered: …" line.
    const o = page.getByLabel('Opacity (0–1)', { exact: true });
    await o.click();
    await o.fill('0.4');
    await page.getByText(/^Rendered: ~/).click();
    await expect(o).not.toBeFocused();
    await expect(o).toHaveValue('0.4');
    await undo();
    await expect(o).toHaveValue('1');
    await redo();
    await expect(o).toHaveValue('0.4');
    // Nothing else moved.
    await expect(x).toHaveValue('35');
    await expect(w).toHaveValue('45');
  });
});
