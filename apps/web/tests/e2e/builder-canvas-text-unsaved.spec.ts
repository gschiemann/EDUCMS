/**
 * BUILDER — text still being typed on the canvas is unsaved work
 * (owner-reported, 2026-12-13: "Text still being typed on the canvas has no
 * draft and no reload warning").
 *
 * Type into a canvas text and do NOT click away. From the first keystroke:
 *   - the unsaved indicator shows (the Save button is enabled);
 *   - the leave/reload warning is armed (a cancelable `beforeunload` is
 *     stopped, and a real reload raises the browser's leave prompt);
 *   - after the autosave interval a draft holding the typed text is in
 *     localStorage, and the reload offers it; Restore brings the text back.
 * Ctrl/Cmd+S and the Save button while typing save the typed text; Escape
 * cancels the edit and gives the clean state back.
 *
 * Both engines, one at a time:
 *   E2E_BASE=http://localhost:3100 pnpm exec playwright test -c playwright.sandbox.config.ts \
 *     tests/e2e/builder-canvas-text-unsaved.spec.ts --project=chromium --workers=1 --trace off
 *   (and --project=webkit)
 *
 * Real builder route, API mocked (same harness as builder-text-fixes.spec.ts).
 * Unit coverage: src/components/template-builder/__tests__/canvas-text-unsaved.test.tsx.
 */
import { test, expect, type Page, type Route } from '@playwright/test';
import { E2E_ORIGIN } from './helpers/e2e-origin';

const SCHOOL_ID = 'e2e-school';
const TEMPLATE_ID = 'e2e-canvas-text-unsaved';
const ORIGIN = E2E_ORIGIN;
const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': ORIGIN,
  'Access-Control-Allow-Credentials': 'true',
  'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
  'Access-Control-Allow-Headers': 'authorization,content-type,x-csrf-token,x-requested-with',
};
const FAKE_USER = { id: 'u1', email: 'e2e@example.com', role: 'SCHOOL_ADMIN', tenantId: SCHOOL_ID, canTriggerPanic: false };
const BEFORE = 'Gates open at six';
const TYPED = 'Gates open at seven';

type ZonePut = { name: string; defaultConfig: Record<string, unknown> };

function template() {
  return {
    id: TEMPLATE_ID, name: 'E2E gate sign', tenantId: SCHOOL_ID, isSystem: false, isTouchEnabled: false,
    screenWidth: 1920, screenHeight: 1080, bgColor: '#ffffff', updatedAt: '2026-12-13T00:00:00.000Z',
    zones: [{
      id: 'zone-label', templateId: TEMPLATE_ID, name: 'Gate label', widgetType: 'TEXT',
      x: 10, y: 10, width: 60, height: 25, zIndex: 1, sortOrder: 0,
      defaultConfig: { content: BEFORE }, sceneId: null, touchAction: null,
    }],
    scenes: [],
  };
}

async function openBuilder(page: Page): Promise<{ zonePuts: ZonePut[][]; dialogs: string[] }> {
  const mock = { zonePuts: [] as ZonePut[][], dialogs: [] as string[] };
  const cors = (route: Route, respond: () => unknown) =>
    route.request().method() === 'OPTIONS' ? route.fulfill({ status: 204, headers: CORS_HEADERS, body: '' }) : respond();
  const okJson = (route: Route, body: unknown, status = 200) =>
    cors(route, () => route.fulfill({ status, contentType: 'application/json', headers: CORS_HEADERS, body: JSON.stringify(body) }));
  const empty = (route: Route) => cors(route, () => route.fulfill({ status: 204, headers: CORS_HEADERS, body: '' }));
  let saved = 0;
  const stamp = () => `2026-12-13T00:00:0${Math.min(9, ++saved)}.000Z`;

  await page.route(/http:\/\/api\.invalid\/.*/, empty);
  await page.route('**/api/v1/**', empty);
  await page.route('**/auth/me', (route) => okJson(route, FAKE_USER));
  await page.route('**/tenants', (route) => okJson(route, [{ id: SCHOOL_ID, name: 'E2E School', slug: SCHOOL_ID, vertical: 'K12' }]));
  await page.route('**/tenants/accessible', (route) => okJson(route, [{ id: SCHOOL_ID, name: 'E2E School', slug: SCHOOL_ID }]));
  await page.route('**/templates', (route) => okJson(route, [template()]));
  await page.route(`**/templates/${TEMPLATE_ID}`, (route) =>
    route.request().method() === 'PUT' ? okJson(route, { ...template(), updatedAt: stamp() }) : okJson(route, template()));
  await page.route(`**/templates/${TEMPLATE_ID}/**`, (route) => okJson(route, template()));
  await page.route(`**/templates/${TEMPLATE_ID}/scenes`, (route) => okJson(route, []));
  await page.route(`**/templates/${TEMPLATE_ID}/{zones,document}`, (route) => {
    if (route.request().method() !== 'PUT') return okJson(route, []);
    mock.zonePuts.push((JSON.parse(route.request().postData() || '{}') as { zones: ZonePut[] }).zones);
    return okJson(route, { ...template(), updatedAt: stamp() });
  });
  await page.route('**/branding/me', (route) => okJson(route, {}));
  await page.route('**/screens', (route) => okJson(route, []));
  await page.route('**/playlists', (route) => okJson(route, []));
  await page.route('**/assets**', (route) => okJson(route, []));
  // Leave prompts are recorded and accepted (an unanswered one would hold the reload).
  page.on('dialog', (d) => { mock.dialogs.push(d.type()); void d.accept(); });
  await page.addInitScript(() => {
    try { localStorage.setItem('edu_cms_eula_accepted_v1.0', '1'); } catch { /* ignore */ }
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/${SCHOOL_ID}/templates/builder/${TEMPLATE_ID}`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('tab', { name: /^widgets$/i }).waitFor({ state: 'visible', timeout: 120_000 });
  return mock;
}

const canvasText = (page: Page) => page.locator('[data-zone-id="zone-label"] [data-field="content"]');
const saveButton = (page: Page) => page.getByRole('button', { name: /^save$/i });
const lastPut = (mock: { zonePuts: ZonePut[][] }) => mock.zonePuts[mock.zonePuts.length - 1][0].defaultConfig;

/** Would a leave/reload now be stopped by the page? */
const leaveWarns = (page: Page) => page.evaluate(() => {
  const e = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(e);
  return e.defaultPrevented;
});

/** Every stored draft of this template, raw. */
const storedDrafts = (page: Page) => page.evaluate((id) => {
  const out: string[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i) || '';
    if (k.startsWith(`educms_builder_draft_${id}`)) out.push(localStorage.getItem(k) || '');
  }
  return out;
}, TEMPLATE_ID);

async function startTyping(page: Page) {
  await canvasText(page).click();
  await expect(canvasText(page)).toHaveAttribute('contenteditable', 'true');
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type(TYPED);
  await expect(canvasText(page)).toHaveText(TYPED);
  await expect(canvasText(page)).toHaveAttribute('contenteditable', 'true'); // still editing: nobody clicked away
}

test.describe('builder — canvas text being typed is unsaved work', () => {
  test.setTimeout(240_000); // a cold dev server compiles the builder route

  test('the owner\'s steps: type, do not click away — unsaved, warned, drafted, offered after a reload', async ({ page }) => {
    const mock = await openBuilder(page);
    await expect(saveButton(page)).toBeDisabled();
    await startTyping(page);

    await expect(saveButton(page)).toBeEnabled();
    expect(await leaveWarns(page)).toBe(true);
    // The autosave debounce is 3 s.
    await expect.poll(async () => (await storedDrafts(page)).some((d) => d.includes(TYPED)), { timeout: 15_000 }).toBe(true);
    expect(mock.zonePuts).toHaveLength(0);

    await page.reload({ waitUntil: 'domcontentloaded' });
    expect(mock.dialogs).toContain('beforeunload');
    const offer = page.getByTestId('draft-offer');
    await expect(offer).toHaveCount(1, { timeout: 120_000 });
    await expect(canvasText(page)).toHaveText(BEFORE);
    await offer.getByRole('button').last().click(); // Restore
    await expect(canvasText(page)).toHaveText(TYPED);
  });

  test('Ctrl/Cmd+S while typing saves the typed text', async ({ page }) => {
    const mock = await openBuilder(page);
    await startTyping(page);
    await page.keyboard.press('ControlOrMeta+s');
    await expect.poll(() => mock.zonePuts.length).toBe(1);
    expect(lastPut(mock).content).toBe(TYPED);
    await expect(saveButton(page)).toBeDisabled();
  });

  test('the Save button while typing saves the typed text', async ({ page }) => {
    const mock = await openBuilder(page);
    await startTyping(page);
    await saveButton(page).click();
    await expect.poll(() => mock.zonePuts.length).toBe(1);
    expect(lastPut(mock).content).toBe(TYPED);
  });

  test('Escape cancels the text and gives the clean state back', async ({ page }) => {
    await openBuilder(page);
    await startTyping(page);
    await expect.poll(async () => (await storedDrafts(page)).some((d) => d.includes(TYPED)), { timeout: 15_000 }).toBe(true);
    await page.keyboard.press('Escape');
    await expect(canvasText(page)).toHaveText(BEFORE);
    await expect(saveButton(page)).toBeDisabled();
    expect(await leaveWarns(page)).toBe(false);
    expect((await storedDrafts(page)).some((d) => d.includes(TYPED))).toBe(false);
  });
});
