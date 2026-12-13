/**
 * BUILDER — text fixes (owner-reported bugs, 2026-12-12).
 *
 *   B03  Ctrl/Cmd+S with the caret still in a canvas text field commits the
 *        typed text and saves it.
 *   B04  A Text widget saved blank stays blank in Preview (no "Your text here");
 *        the editor shows only a faint hint.
 *   B09  The bottom-bar alignment button and the Properties select agree with
 *        each other and with what the canvas draws.
 *   B10  Ctrl/Cmd+B / I / U / Shift+X on a text widget selected from Layers do
 *        what their buttons do and enable Save.
 *
 * Real builder route, API mocked (same harness as builder-save-integrity.spec.ts).
 * Unit coverage: src/components/template-builder/__tests__/builder-text-fixes.test.tsx.
 */
import { test, expect, type Page, type Route } from '@playwright/test';
import { E2E_ORIGIN } from './helpers/e2e-origin';

const SCHOOL_ID = 'e2e-school';
const TEMPLATE_ID = 'e2e-text-template';
const ORIGIN = E2E_ORIGIN;
const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': ORIGIN,
  'Access-Control-Allow-Credentials': 'true',
  'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
  'Access-Control-Allow-Headers': 'authorization,content-type,x-csrf-token,x-requested-with',
};
const FAKE_USER = { id: 'u1', email: 'e2e@example.com', role: 'SCHOOL_ADMIN', tenantId: SCHOOL_ID, canTriggerPanic: false };

type ZonePut = { name: string; defaultConfig: Record<string, unknown> };

function template(cfg: Record<string, unknown>) {
  return {
    id: TEMPLATE_ID, name: 'E2E gate sign', tenantId: SCHOOL_ID, isSystem: false, isTouchEnabled: false,
    screenWidth: 1920, screenHeight: 1080, bgColor: '#ffffff', updatedAt: '2026-12-12T00:00:00.000Z',
    zones: [{
      id: 'zone-label', templateId: TEMPLATE_ID, name: 'Gate label', widgetType: 'TEXT',
      x: 10, y: 10, width: 60, height: 25, zIndex: 1, sortOrder: 0,
      defaultConfig: cfg, sceneId: null, touchAction: null,
    }],
    scenes: [],
  };
}

async function openBuilder(page: Page, cfg: Record<string, unknown>): Promise<{ zonePuts: ZonePut[][] }> {
  const mock = { zonePuts: [] as ZonePut[][] };
  const cors = (route: Route, respond: () => unknown) =>
    route.request().method() === 'OPTIONS' ? route.fulfill({ status: 204, headers: CORS_HEADERS, body: '' }) : respond();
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
  await page.route('**/templates', (route) => okJson(route, [template(cfg)]));
  await page.route(`**/templates/${TEMPLATE_ID}`, (route) =>
    route.request().method() === 'PUT' ? okJson(route, { ...template(cfg), updatedAt: stamp() }) : okJson(route, template(cfg)));
  await page.route(`**/templates/${TEMPLATE_ID}/**`, (route) => okJson(route, template(cfg)));
  await page.route(`**/templates/${TEMPLATE_ID}/scenes`, (route) => okJson(route, []));
  // The editor's Save is one request since 2026-12-12 (PUT /templates/:id/document,
  // carrying the layout); the layout-only PUT is the fallback for an older API.
  await page.route(`**/templates/${TEMPLATE_ID}/{zones,document}`, (route) => {
    if (route.request().method() !== 'PUT') return okJson(route, []);
    mock.zonePuts.push((JSON.parse(route.request().postData() || '{}') as { zones: ZonePut[] }).zones);
    return okJson(route, { ...template(cfg), updatedAt: stamp() });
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
  return mock;
}

const canvasText = (page: Page) => page.locator('[data-zone-id="zone-label"] [data-field="content"]');
const saveButton = (page: Page) => page.getByRole('button', { name: /^save$/i });
const lastPut = (mock: { zonePuts: ZonePut[][] }) => mock.zonePuts[mock.zonePuts.length - 1][0].defaultConfig;
async function selectFromLayers(page: Page) {
  await page.getByRole('tab', { name: /^layers$/i }).click();
  await page.getByRole('list', { name: 'Layers' }).getByRole('button', { name: /Gate label/ }).first().click();
}

test.describe('builder — text fixes', () => {
  test('B03: Ctrl+S with the caret still in the text saves the typed words', async ({ page }) => {
    const mock = await openBuilder(page, { content: 'Gates open at six' });
    await canvasText(page).click();
    await expect(canvasText(page)).toHaveAttribute('contenteditable', 'true');
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type('Gates open at seven');
    await page.keyboard.press('Control+s');
    await expect.poll(() => mock.zonePuts.length).toBe(1);
    expect(lastPut(mock).content).toBe('Gates open at seven');
    await expect(canvasText(page)).toHaveText('Gates open at seven');
  });

  test('B04: a blank Text widget stays blank in Preview; the editor hint is chrome only', async ({ page }) => {
    await openBuilder(page, { content: '' });
    await expect(canvasText(page)).toHaveText('');
    await expect(page.locator('[data-zone-id="zone-label"]')).not.toContainText('Your text here');
    // The faint hint is a ::before on the empty paragraph.
    const hint = await canvasText(page).evaluate((el) => getComputedStyle(el, '::before').content);
    expect(hint).toContain('Empty text');
    await page.getByRole('button', { name: /open fullscreen preview/i }).click();
    const preview = page.getByRole('dialog', { name: /^Preview:/ });
    await expect(preview).toBeVisible();
    await expect(preview).not.toContainText('Your text here');
    await expect(preview).not.toContainText('Empty text');
  });

  test('B09: bottom bar and Properties alignment agree with the canvas', async ({ page }) => {
    const mock = await openBuilder(page, { content: 'Gates open' });
    await selectFromLayers(page);
    const align = () => canvasText(page).evaluate((el) => getComputedStyle(el).textAlign);
    // Bottom bar: center → right.
    await page.getByRole('button', { name: /^Align: center/ }).click();
    await expect.poll(align).toBe('right');
    // Properties: Left — the canvas follows, the bar follows.
    await page.getByRole('tab', { name: /^properties$/i }).click();
    await page.getByLabel('Alignment').selectOption('left');
    await expect.poll(align).toBe('left');
    await expect(page.getByRole('button', { name: /^Align: left/ })).toBeVisible();
    await page.keyboard.press('Control+s');
    await expect.poll(() => mock.zonePuts.length).toBe(1);
    expect(lastPut(mock)).toMatchObject({ alignment: 'left', textAlign: 'left', align: 'left' });
  });

  test('B10: Ctrl+B / I / U / Shift+X on a widget selected from Layers', async ({ page }) => {
    const mock = await openBuilder(page, { content: 'Gates open' });
    await selectFromLayers(page);
    await expect(saveButton(page)).toBeDisabled();
    await page.keyboard.press('Control+b');
    await expect.poll(() => canvasText(page).evaluate((el) => getComputedStyle(el).fontWeight)).toBe('800');
    await expect(saveButton(page)).toBeEnabled();
    await page.keyboard.press('Control+i');
    await page.keyboard.press('Control+u');
    await page.keyboard.press('Control+Shift+X');
    await page.keyboard.press('Control+s');
    await expect.poll(() => mock.zonePuts.length).toBe(1);
    expect(lastPut(mock)).toMatchObject({ bold: true, italic: true, underline: true, strikethrough: true });
  });
});
