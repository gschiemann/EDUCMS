/**
 * BUILDER — Undo back to the saved copy is "nothing unsaved" (2026-12-15,
 * defect found in review; `apps/web/CLAUDE.md` editor invariant 9).
 *
 * Edit · Undo used to leave the design marked unsaved: Save stayed enabled and
 * sent the same design again (a new revision, and after a version restore a
 * second copy of that version in History), a reload asked "Leave site?", and
 * the reopen offered the undone work as unsaved changes. Now: Save disabled,
 * a reload asks nothing and offers nothing, no draft is kept — and the next
 * edit is unsaved again.
 *
 * Real builder route, API mocked (the harness of builder-save-integrity.spec.ts).
 * Unit coverage: src/components/template-builder/__tests__/undo-to-saved-copy-is-clean.test.ts
 * and the lost-work hunt's "C-rev" replay.
 */
import { test, expect, type Page, type Route } from '@playwright/test';
import { E2E_ORIGIN } from './helpers/e2e-origin';

const SCHOOL_ID = 'e2e-school';
const TEMPLATE_ID = 'e2e-undo-clean';
const ORIGIN = E2E_ORIGIN;
const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': ORIGIN,
  'Access-Control-Allow-Credentials': 'true',
  'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
  'Access-Control-Allow-Headers': 'authorization,content-type,x-csrf-token,x-requested-with',
};
const FAKE_USER = { id: 'u1', email: 'e2e@example.com', role: 'SCHOOL_ADMIN', tenantId: SCHOOL_ID, canTriggerPanic: false };

function template() {
  return {
    id: TEMPLATE_ID,
    name: 'E2E undo board',
    tenantId: SCHOOL_ID,
    isSystem: false,
    isTouchEnabled: false,
    screenWidth: 1920,
    screenHeight: 1080,
    bgColor: '#ffffff',
    updatedAt: '2026-12-15T00:00:00.000Z',
    zones: [
      {
        // A clock: no text field to arm, so a click selects it and the arrow
        // keys and Ctrl+Z reach the editor's shortcuts.
        id: 'zone-clock', templateId: TEMPLATE_ID, name: 'Clock', widgetType: 'CLOCK',
        x: 30, y: 30, width: 20, height: 20, zIndex: 1, sortOrder: 0,
        defaultConfig: {}, sceneId: null, touchAction: null,
      },
    ],
    scenes: [],
  };
}

type Mock = { designPuts: number; dialogs: string[] };

async function openBuilder(page: Page): Promise<Mock> {
  const mock: Mock = { designPuts: 0, dialogs: [] };
  const cors = (route: Route, respond: () => unknown) =>
    route.request().method() === 'OPTIONS'
      ? route.fulfill({ status: 204, headers: CORS_HEADERS, body: '' })
      : respond();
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
    if (route.request().method() === 'PUT') mock.designPuts += 1;
    return okJson(route, template());
  });
  await page.route(`**/templates/${TEMPLATE_ID}/**`, (route) => okJson(route, template()));
  await page.route(`**/templates/${TEMPLATE_ID}/scenes`, (route) => okJson(route, []));
  await page.route(`**/templates/${TEMPLATE_ID}/versions`, (route) => okJson(route, []));
  await page.route(`**/templates/${TEMPLATE_ID}/{zones,document}`, (route) => {
    if (route.request().method() === 'PUT') mock.designPuts += 1;
    return okJson(route, { ...template(), updatedAt: '2026-12-15T00:00:09.000Z' });
  });
  await page.route('**/branding/me', (route) => okJson(route, {}));
  await page.route('**/screens', (route) => okJson(route, []));
  await page.route('**/playlists', (route) => okJson(route, []));
  await page.route('**/assets**', (route) => okJson(route, []));
  await page.addInitScript(() => {
    try { localStorage.setItem('edu_cms_eula_accepted_v1.0', '1'); } catch { /* ignore */ }
  });
  page.on('dialog', (d) => { mock.dialogs.push(d.type()); void d.accept(); });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/${SCHOOL_ID}/templates/builder/${TEMPLATE_ID}`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('tab', { name: /^widgets$/i }).waitFor({ state: 'visible', timeout: 120_000 });
  return mock;
}

const saveButton = (page: Page) => page.getByRole('button', { name: /^save$/i });
const clock = (page: Page) => page.locator('[data-zone-id="zone-clock"]');

/** Would a leave/reload now be stopped by the page? */
const leaveWarns = (page: Page) => page.evaluate(() => {
  const e = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(e);
  return e.defaultPrevented;
});

/** How many drafts of this template are stored. */
const storedDrafts = (page: Page) => page.evaluate((id) => {
  let n = 0;
  for (let i = 0; i < localStorage.length; i++) if ((localStorage.key(i) || '').startsWith(`educms_builder_draft_${id}`)) n += 1;
  return n;
}, TEMPLATE_ID);

async function nudge(page: Page) {
  await clock(page).click();
  await expect(clock(page)).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('ArrowRight');
}

test.describe('builder — Undo back to the saved copy', () => {
  test.setTimeout(240_000); // a cold dev server compiles the builder route

  test('edit · Undo: Save is disabled, a reload asks nothing and offers nothing; the next edit is unsaved', async ({ page }) => {
    const mock = await openBuilder(page);
    await expect(saveButton(page)).toBeDisabled();

    await nudge(page);
    await expect(saveButton(page)).toBeEnabled();
    expect(await leaveWarns(page)).toBe(true);
    // The autosave debounce is 3 s: the edit is drafted.
    await expect.poll(() => storedDrafts(page), { timeout: 15_000 }).toBeGreaterThan(0);

    await page.keyboard.press('ControlOrMeta+z');
    await expect(saveButton(page)).toBeDisabled();
    expect(await leaveWarns(page)).toBe(false);
    expect(await storedDrafts(page)).toBe(0);
    // Ctrl+S sends nothing either.
    await page.keyboard.press('ControlOrMeta+s');
    await page.waitForTimeout(500);
    expect(mock.designPuts).toBe(0);

    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.getByRole('tab', { name: /^widgets$/i }).waitFor({ state: 'visible', timeout: 120_000 });
    expect(mock.dialogs).not.toContain('beforeunload');
    await expect(page.getByTestId('draft-offer')).toHaveCount(0);

    await nudge(page);
    await expect(saveButton(page)).toBeEnabled();
    expect(await leaveWarns(page)).toBe(true);
    expect(mock.designPuts).toBe(0);
  });
});
