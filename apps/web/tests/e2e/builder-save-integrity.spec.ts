/**
 * BUILDER — save integrity (owner-reported bugs, 2026-12-12).
 *
 *   - Pasting a full-width element must not break saving: the pasted copy is
 *     one the API accepts (the mock below refuses x+w > 100 exactly like
 *     templates.controller.ts validateZoneBounds).
 *   - A refused save is shown in words, with "Try again".
 *   - Ctrl+S on a starter (system) template saves the operator's own copy,
 *     the same thing "Save to my templates" does, and never opens the
 *     browser's save-page dialog.
 *
 * Real builder route, API mocked (same harness as builder-pages-strip.spec.ts).
 * Unit coverage: src/components/template-builder/__tests__/editor-save-integrity.test.tsx.
 */
import { test, expect, type Page, type Route } from '@playwright/test';
import { E2E_ORIGIN } from './helpers/e2e-origin';

const SCHOOL_ID = 'e2e-school';
const TEMPLATE_ID = 'e2e-save-template';
const COPY_ID = 'e2e-save-copy';
const ORIGIN = E2E_ORIGIN;
const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': ORIGIN,
  'Access-Control-Allow-Credentials': 'true',
  'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
  'Access-Control-Allow-Headers': 'authorization,content-type,x-csrf-token,x-requested-with',
};
const FAKE_USER = { id: 'u1', email: 'e2e@example.com', role: 'SCHOOL_ADMIN', tenantId: SCHOOL_ID, canTriggerPanic: false };

type ZoneBody = { x: number; y: number; width: number; height: number };
const apiAccepts = (z: ZoneBody) =>
  [z.x, z.y, z.width, z.height].every((v) => typeof v === 'number' && Number.isFinite(v)) &&
  z.x >= 0 && z.y >= 0 && z.width > 0 && z.height > 0 &&
  z.x + z.width <= 100.01 && z.y + z.height <= 100.01;

function template(id: string, isSystem: boolean) {
  return {
    id,
    name: 'E2E full-width board',
    tenantId: isSystem ? null : SCHOOL_ID,
    isSystem,
    isTouchEnabled: false,
    screenWidth: 1920,
    screenHeight: 1080,
    bgColor: '#ffffff',
    updatedAt: '2026-12-12T00:00:00.000Z',
    zones: [
      {
        // A clock: no text field to arm, so a click selects it and Ctrl+C /
        // Ctrl+V reach the editor's shortcuts.
        id: 'zone-band', templateId: id, name: 'Banner clock', widgetType: 'CLOCK',
        x: 0, y: 0, width: 100, height: 20, zIndex: 1, sortOrder: 0,
        defaultConfig: {}, sceneId: null, touchAction: null,
      },
    ],
    scenes: [],
  };
}

// `metaPuts`: the template id of every PUT /templates/:id, in order. The copy's own
// settings write (background, touch mode) is a PUT on the COPY after the create.
// `designPuts`: the template id and body of every design write (…/document or …/zones).
type Mock = { zonePuts: ZoneBody[][]; creates: Array<{ zones: ZoneBody[] }>; metaPuts: string[]; designPuts: Array<{ id: string; body: Record<string, unknown> }> };

async function openBuilder(page: Page, opts: { isSystem: boolean; refuseZones?: boolean }): Promise<Mock> {
  const mock: Mock = { zonePuts: [], creates: [], metaPuts: [], designPuts: [] };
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
  await page.route('**/templates', async (route) => {
    if (route.request().method() === 'POST') {
      mock.creates.push(JSON.parse(route.request().postData() || '{}'));
      return okJson(route, { ...template(COPY_ID, false), id: COPY_ID }, 201);
    }
    return okJson(route, [template(TEMPLATE_ID, opts.isSystem)]);
  });
  for (const id of [TEMPLATE_ID, COPY_ID]) {
    const isSystem = id === TEMPLATE_ID ? opts.isSystem : false;
    await page.route(`**/templates/${id}`, (route) => {
      if (route.request().method() === 'PUT') {
        mock.metaPuts.push(id);
        if (isSystem) return okJson(route, { code: 'TEMPLATE_SYSTEM_READ_ONLY', message: 'Cannot modify system templates. Duplicate it first.' }, 403);
        return okJson(route, { ...template(id, isSystem), updatedAt: stamp() });
      }
      return okJson(route, template(id, isSystem));
    });
    await page.route(`**/templates/${id}/**`, (route) => okJson(route, template(id, isSystem)));
    await page.route(`**/templates/${id}/scenes`, (route) => okJson(route, []));
    // Save is one request since 2026-12-12 (PUT …/document, carrying the layout);
    // the layout-only PUT is the fallback for an older API. Same answer for both.
    await page.route(`**/templates/${id}/{zones,document}`, (route) => {
      if (route.request().method() !== 'PUT') return okJson(route, []);
      const body = JSON.parse(route.request().postData() || '{}') as { zones: ZoneBody[] };
      mock.zonePuts.push(body.zones);
      mock.designPuts.push({ id, body: body as unknown as Record<string, unknown> });
      const bad = body.zones.find((z) => !apiAccepts(z));
      if (opts.refuseZones || bad) {
        return okJson(route, { code: 'TEMPLATE_ZONE_OVERFLOWS_CANVAS', message: 'Zone overflows the canvas (100×100).' }, 400);
      }
      return okJson(route, { ...template(id, isSystem), updatedAt: stamp() });
    });
  }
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
  return mock;
}

async function copyPasteBanner(page: Page) {
  // Click the middle of the zone (the corners carry resize handles).
  await page.locator('[data-zone-id="zone-band"]').click();
  await expect(page.locator('[data-zone-id="zone-band"]')).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Control+c');
  await page.keyboard.press('Control+v');
}

test.describe('builder — save integrity', () => {
  test('a pasted full-width element saves', async ({ page }) => {
    const mock = await openBuilder(page, { isSystem: false });
    await copyPasteBanner(page);
    await expect(page.locator('[data-zone-id]')).toHaveCount(2);
    await page.keyboard.press('Control+s');
    await expect.poll(() => mock.zonePuts.length).toBeGreaterThan(0);
    const sent = mock.zonePuts[mock.zonePuts.length - 1];
    expect(sent).toHaveLength(2);
    for (const z of sent) expect(apiAccepts(z)).toBe(true);
    await expect(page.getByTestId('save-error-bar')).toHaveCount(0);
  });

  test('a refused save is shown in words, with Try again', async ({ page }) => {
    const mock = await openBuilder(page, { isSystem: false, refuseZones: true });
    await copyPasteBanner(page);
    await page.keyboard.press('Control+s');
    const bar = page.getByTestId('save-error-bar');
    await expect(bar).toBeVisible();
    await expect(bar).toContainText(/past the edge of the canvas/i);
    const before = mock.zonePuts.length;
    await bar.getByRole('button', { name: /try again/i }).click();
    await expect.poll(() => mock.zonePuts.length).toBeGreaterThan(before);
  });

  test('Ctrl+S on a starter template saves the operator\'s own copy', async ({ page }) => {
    const mock = await openBuilder(page, { isSystem: true });
    await copyPasteBanner(page);
    await page.keyboard.press('Control+s');
    await expect.poll(() => mock.creates.length).toBe(1);
    for (const z of mock.creates[0].zones) expect(apiAccepts(z)).toBe(true);
    await expect(page).toHaveURL(new RegExp(`/templates/builder/${COPY_ID}$`));
    // No in-place write to the preset — every write after the create is the copy's own,
    // checked once the whole save has run. (This used to count every template PUT the
    // moment the create landed, so the copy's PUT, which follows the create, failed the
    // test whenever it was quick.) Since 2026-12-13 the copy's settings (its background,
    // touch mode) ride its one design write instead of a separate settings PUT.
    expect(mock.metaPuts).toEqual([]);
    expect(mock.designPuts.map((d) => d.id)).toEqual([COPY_ID]);
    expect(mock.designPuts[0].body).toEqual(expect.objectContaining({ bgColor: expect.anything(), isTouchEnabled: expect.any(Boolean) }));
  });
});
