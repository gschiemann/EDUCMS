/**
 * BUILDER — owner-reported (2026-12-12), in a real browser (run it in WebKit
 * too: `--project=webkit`).
 *
 * B22  A locked layer still moved. Two text layers; select "East" (x = 21 %),
 *      lock it in Layers, press Right (refused — correct). Properties →
 *      "Position & size (advanced)" → "Align left", Save, reopen: East was at
 *      x = 0 %, saved, still locked. The geometry controls are now disabled
 *      with the reason on screen, and the store refuses the move on every path.
 * B24  Clicking a text field destroyed Redo. Replace "First" with "Last
 *      admission Friday", blur, Undo, Redo (works); Undo again, click the text
 *      area, Tab without typing → Redo was disabled and Ctrl+Y did nothing.
 *
 * The API is mocked as in builder-text-fixes.spec.ts; the zones PUT is kept so
 * "reopen" loads what was saved.
 *   E2E_BASE=http://localhost:3100 pnpm exec playwright test -c playwright.sandbox.config.ts \
 *     tests/e2e/builder-lock-redo.spec.ts --project=webkit
 *
 * Unit coverage: src/components/template-builder/__tests__/lock-and-redo-commit-boundary.test.tsx.
 */
import { test, expect, type Page, type Route } from '@playwright/test';
import { E2E_ORIGIN } from './helpers/e2e-origin';

const SCHOOL_ID = 'e2e-school';
const TEMPLATE_ID = 'e2e-lock-redo-template';
const ORIGIN = E2E_ORIGIN;
const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': ORIGIN,
  'Access-Control-Allow-Credentials': 'true',
  'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
  'Access-Control-Allow-Headers': 'authorization,content-type,x-csrf-token,x-requested-with',
};
const FAKE_USER = { id: 'u1', email: 'e2e@example.com', role: 'SCHOOL_ADMIN', tenantId: SCHOOL_ID, canTriggerPanic: false };

type SentZone = { name: string; x: number; y: number; width: number; height: number; locked?: boolean; defaultConfig: Record<string, unknown> };
type SeedZone = { id: string; name: string; x: number; content: string };

function zoneRow(z: SeedZone, i: number) {
  return {
    id: z.id, templateId: TEMPLATE_ID, name: z.name, widgetType: 'TEXT',
    x: z.x, y: 30, width: 25, height: 20, zIndex: i + 1, sortOrder: i,
    defaultConfig: { content: z.content }, sceneId: null, touchAction: null, locked: false,
  };
}

async function openBuilder(page: Page, seed: SeedZone[]): Promise<{ zonePuts: SentZone[][] }> {
  const mock = { zonePuts: [] as SentZone[][] };
  let zones: Array<Record<string, unknown>> = seed.map(zoneRow);
  let saved = 0;
  const stamp = () => `2026-12-12T00:00:0${Math.min(9, saved)}.000Z`;
  const template = () => ({
    id: TEMPLATE_ID, name: 'E2E lock and redo', tenantId: SCHOOL_ID, isSystem: false, isTouchEnabled: false,
    screenWidth: 1920, screenHeight: 1080, bgColor: '#ffffff', updatedAt: stamp(), zones, scenes: [],
  });
  const cors = (route: Route, respond: () => unknown) =>
    route.request().method() === 'OPTIONS' ? route.fulfill({ status: 204, headers: CORS_HEADERS, body: '' }) : respond();
  const okJson = (route: Route, body: unknown, status = 200) =>
    cors(route, () => route.fulfill({ status, contentType: 'application/json', headers: CORS_HEADERS, body: JSON.stringify(body) }));
  const empty = (route: Route) => cors(route, () => route.fulfill({ status: 204, headers: CORS_HEADERS, body: '' }));

  await page.route(/http:\/\/api\.invalid\/.*/, empty);
  await page.route('**/api/v1/**', empty);
  await page.route('**/auth/me', (route) => okJson(route, FAKE_USER));
  await page.route('**/tenants', (route) => okJson(route, [{ id: SCHOOL_ID, name: 'E2E School', slug: SCHOOL_ID, vertical: 'K12' }]));
  await page.route('**/tenants/accessible', (route) => okJson(route, [{ id: SCHOOL_ID, name: 'E2E School', slug: SCHOOL_ID }]));
  await page.route('**/templates', (route) => okJson(route, [template()]));
  await page.route(`**/templates/${TEMPLATE_ID}`, (route) => {
    if (route.request().method() === 'PUT') saved += 1;
    return okJson(route, template());
  });
  await page.route(`**/templates/${TEMPLATE_ID}/**`, (route) => okJson(route, template()));
  await page.route(`**/templates/${TEMPLATE_ID}/scenes`, (route) => okJson(route, []));
  // The editor's Save is one request since 2026-12-12 (PUT /templates/:id/document,
  // carrying the layout); the layout-only PUT is the fallback for an older API.
  await page.route(`**/templates/${TEMPLATE_ID}/{zones,document}`, (route) => {
    if (route.request().method() !== 'PUT') return okJson(route, []);
    const sent = (JSON.parse(route.request().postData() || '{}') as { zones: SentZone[] }).zones;
    mock.zonePuts.push(sent);
    // "Reopen" must load what was saved, lock included.
    zones = sent.map((z, i) => ({ ...zoneRow(seed[i], i), ...z, id: seed[i].id, templateId: TEMPLATE_ID }));
    saved += 1;
    return okJson(route, template());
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
  await page.getByRole('tab', { name: /^widgets$/i }).waitFor({ state: 'visible', timeout: 90_000 });
  return mock;
}

const canvasZone = (page: Page, id: string) => page.locator(`[data-template-canvas] [data-zone-id="${id}"]`);
const layers = (page: Page) => page.getByRole('list', { name: 'Layers' });
const saveButton = (page: Page) => page.getByRole('button', { name: /^save$/i });
const undoButton = (page: Page) => page.getByRole('button', { name: /^Undo/ });
const redoButton = (page: Page) => page.getByRole('button', { name: /^Redo/ });
/** Left edge of a zone as a percentage of the canvas. */
async function leftPercent(page: Page, id: string): Promise<number> {
  const zone = await canvasZone(page, id).boundingBox();
  const canvas = await page.locator('[data-template-canvas]').boundingBox();
  if (!zone || !canvas) throw new Error('zone or canvas not on screen');
  return Math.round(((zone.x - canvas.x) / canvas.width) * 100);
}

test.describe('builder — a locked layer stays put; only a real change costs Redo', () => {
  test.setTimeout(180_000); // a cold dev server compiles the builder route on first hit

  test('B22: a locked layer cannot be moved from Properties, and saves where it was', async ({ page }) => {
    const mock = await openBuilder(page, [
      { id: 'zone-west', name: 'West', x: 60, content: 'West' },
      { id: 'zone-east', name: 'East', x: 21, content: 'East' },
    ]);
    await page.getByRole('tab', { name: /^layers$/i }).click();
    await layers(page).getByRole('button', { name: /East/ }).first().click();
    await layers(page).getByRole('button', { name: 'Lock East' }).click();
    await expect(layers(page).getByRole('button', { name: 'Unlock East' })).toBeVisible();
    expect(await leftPercent(page, 'zone-east')).toBe(21);

    // Arrow keys were always refused.
    await page.locator('[data-template-canvas]').focus().catch(() => undefined);
    await page.keyboard.press('ArrowRight');
    expect(await leftPercent(page, 'zone-east')).toBe(21);

    await page.getByRole('tab', { name: /^properties$/i }).click();
    await page.getByRole('button', { name: /Position & size \(advanced\)/i }).click();
    await expect(page.getByTestId('geometry-locked-note')).toContainText('This layer is locked');
    for (const name of ['Align left', 'Center horz', 'Align right', 'Align top', 'Center vert', 'Align bottom', 'Fill Canvas', 'Fit Height']) {
      await expect(page.getByRole('button', { name, exact: true })).toBeDisabled();
    }
    await expect(page.getByRole('spinbutton', { name: 'X (%)' })).toBeDisabled();
    await expect(page.getByRole('spinbutton', { name: 'Rotation (°)' })).toBeDisabled();
    // The owner's click: it must do nothing.
    await page.getByRole('button', { name: 'Align left', exact: true }).click({ force: true });
    expect(await leftPercent(page, 'zone-east')).toBe(21);

    // Save (the lock itself is the unsaved change), then reopen.
    await saveButton(page).click();
    await expect.poll(() => mock.zonePuts.length).toBe(1);
    const east = mock.zonePuts[0].find((z) => z.name === 'East') as SentZone;
    expect(east.x).toBe(21);
    expect(east.locked).toBe(true);

    await page.reload({ waitUntil: 'domcontentloaded' });
    await canvasZone(page, 'zone-east').waitFor({ state: 'visible', timeout: 90_000 });
    expect(await leftPercent(page, 'zone-east')).toBe(21);
    await page.getByRole('tab', { name: /^layers$/i }).click();
    await expect(layers(page).getByRole('button', { name: 'Unlock East' })).toBeVisible();

    // Unlocked, the same control moves it.
    await layers(page).getByRole('button', { name: /East/ }).first().click();
    await layers(page).getByRole('button', { name: 'Unlock East' }).click();
    await page.getByRole('tab', { name: /^properties$/i }).click();
    await page.getByRole('button', { name: /Position & size \(advanced\)/i }).click();
    await expect(page.getByTestId('geometry-locked-note')).toHaveCount(0);
    await page.getByRole('button', { name: 'Align left', exact: true }).click();
    await expect.poll(() => leftPercent(page, 'zone-east')).toBe(0);
  });

  test('B24: clicking a text field and tabbing away keeps Redo', async ({ page }) => {
    await openBuilder(page, [{ id: 'zone-first', name: 'First', x: 21, content: 'First' }]);
    await page.getByRole('tab', { name: /^layers$/i }).click();
    await layers(page).getByRole('button', { name: /First/ }).first().click();
    await page.getByRole('tab', { name: /^properties$/i }).click();
    const field = page.locator('[data-properties-panel] textarea').first();
    await expect(field).toHaveValue('First');
    const onCanvas = canvasZone(page, 'zone-first').locator('[data-field="content"]');

    await field.click();
    await field.fill('Last admission Friday');
    await page.keyboard.press('Tab'); // blur
    await expect(onCanvas).toHaveText('Last admission Friday');

    await undoButton(page).click();
    await expect(onCanvas).toHaveText('First');
    await expect(redoButton(page)).toBeEnabled();
    await redoButton(page).click();
    await expect(onCanvas).toHaveText('Last admission Friday');

    await undoButton(page).click();
    await expect(onCanvas).toHaveText('First');
    await field.click();              // click the text area…
    await page.keyboard.press('Tab'); // …and leave without typing
    await expect(redoButton(page)).toBeEnabled();
    await page.locator('body').click({ position: { x: 5, y: 5 } }).catch(() => undefined);
    await page.keyboard.press('Control+y');
    await expect(onCanvas).toHaveText('Last admission Friday');

    // A real edit is still one undo step and does discard Redo.
    await undoButton(page).click();
    await field.click();
    await page.keyboard.type('!');
    await page.keyboard.press('Tab');
    await expect(redoButton(page)).toBeDisabled();
    await undoButton(page).click();
    await expect(onCanvas).toHaveText('First');
  });
});
