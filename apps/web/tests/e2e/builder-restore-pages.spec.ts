/**
 * BUILDER — a version restore that changes the pages (2026-12-13).
 *
 * A restore removes the pages the version did not have (and makes the ones it
 * did, under new ids). Pages are saved the moment they change; Undo cannot
 * bring one back. So:
 *
 *   - after such a restore Ctrl+Z brings nothing back (it used to put the
 *     removed page's widgets on Home, unsaved), and a bar says why and where
 *     the earlier design still is;
 *   - the unsaved edits kept from before the restore are not applied until
 *     the editor has said where the widgets of the removed page will go.
 *
 * Real builder route, API mocked (same harness as builder-recovery-safety.spec.ts).
 * Unit coverage: src/components/template-builder/__tests__/restore-page-set.test.ts
 * and the "a version restore that changes the pages" block of
 * editor-recovery-safety.test.tsx.
 */
import { test, expect, type Page, type Route } from '@playwright/test';
import { E2E_ORIGIN } from './helpers/e2e-origin';

const SCHOOL_ID = 'e2e-school';
const TEMPLATE_ID = 'e2e-restore-pages';
const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': E2E_ORIGIN,
  'Access-Control-Allow-Credentials': 'true',
  'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
  'Access-Control-Allow-Headers': 'authorization,content-type,x-csrf-token,x-requested-with',
};
const FAKE_USER = { id: 'u1', email: 'e2e@example.com', role: 'SCHOOL_ADMIN', tenantId: SCHOOL_ID, canTriggerPanic: false };

const HOME = { id: 'scene-home', templateId: TEMPLATE_ID, name: 'Home', sortOrder: 0, isDefault: true };
const MENU = { id: 'scene-menu', templateId: TEMPLATE_ID, name: 'Menu', sortOrder: 1, isDefault: false };
const clock = (id: string, name: string, x: number, sceneId: string) => ({
  id, templateId: TEMPLATE_ID, name, widgetType: 'CLOCK', x, y: 20, width: 15, height: 15, zIndex: 1, sortOrder: 0,
  defaultConfig: {}, sceneId, touchAction: null, locked: false,
});
const hotspot = () => ({
  id: 'zone-open-menu', templateId: TEMPLATE_ID, name: 'Open menu', widgetType: 'TOUCH_POINT', x: 60, y: 60, width: 20, height: 15, zIndex: 2, sortOrder: 1,
  defaultConfig: { variant: 'touch-hotspot' }, sceneId: HOME.id, touchAction: { type: 'goto-scene', target: MENU.id }, locked: false,
});

type Server = { withMenu: boolean; updatedAt: string; zonePuts: Array<Array<{ name?: string; sceneId?: string | null }>> };

/** v2 (saved now): Home + Menu. v1 (the version restored): Home only. */
function kiosk(server: Server) {
  return {
    id: TEMPLATE_ID, name: 'E2E restore pages', tenantId: SCHOOL_ID, isSystem: false, isTouchEnabled: true, idleResetMs: 45000,
    screenWidth: 1920, screenHeight: 1080, bgColor: '#ffffff', updatedAt: server.updatedAt,
    zones: server.withMenu
      ? [clock('zone-title', 'Title clock', 10, HOME.id), hotspot(), clock('zone-dish', 'Dish clock', 40, MENU.id)]
      : [clock('zone-title', 'Title clock', 10, HOME.id)],
    scenes: server.withMenu ? [HOME, MENU] : [HOME],
  };
}

async function mockApi(page: Page, server: Server) {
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
  await page.route('**/templates', (route) => okJson(route, [kiosk(server)]));
  await page.route(`**/templates/${TEMPLATE_ID}`, (route) => okJson(route, kiosk(server)));
  await page.route(`**/templates/${TEMPLATE_ID}/**`, (route) => okJson(route, kiosk(server)));
  await page.route(`**/templates/${TEMPLATE_ID}/scenes`, (route) => okJson(route, kiosk(server).scenes));
  // A Save is one request (PUT …/document: settings + the whole layout); an
  // editor tab from before that route still sends the layout to …/zones. Both
  // carry `zones`, and both are recorded.
  const layoutWrite = (route: Route) => {
    if (route.request().method() === 'PUT') server.zonePuts.push((JSON.parse(route.request().postData() || '{}') as { zones?: [] }).zones ?? []);
    return okJson(route, kiosk(server));
  };
  await page.route(`**/templates/${TEMPLATE_ID}/zones`, layoutWrite);
  await page.route(`**/templates/${TEMPLATE_ID}/document`, layoutWrite);
  await page.route(`**/templates/${TEMPLATE_ID}/versions`, (route) =>
    okJson(route, [{ id: 'v1', createdAt: new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString(), byUser: { email: 'e2e@example.com' } }]));
  await page.route(`**/templates/${TEMPLATE_ID}/versions/v1/restore`, (route) => {
    server.withMenu = false; // the version had Home only: the server removes Menu and what was on it
    server.updatedAt = new Date().toISOString();
    return okJson(route, kiosk(server));
  });
  await page.route('**/branding/me', (route) => okJson(route, {}));
  await page.route('**/screens', (route) => okJson(route, []));
  await page.route('**/playlists', (route) => okJson(route, []));
  await page.route('**/assets**', (route) => okJson(route, []));
  await page.addInitScript(() => {
    try { localStorage.setItem('edu_cms_eula_accepted_v1.0', '1'); } catch { /* ignore */ }
  });
}

const newServer = (): Server => ({ withMenu: true, updatedAt: new Date(Date.now() - 60 * 60 * 1000).toISOString(), zonePuts: [] });
const zoneIds = (page: Page) => page.locator('[data-zone-id]').evaluateAll((els) => els.map((el) => el.getAttribute('data-zone-id')).sort());
const strip = (page: Page) => page.locator('[data-page-strip]');

async function openBuilder(page: Page) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/${SCHOOL_ID}/templates/builder/${TEMPLATE_ID}`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('tab', { name: /^widgets$/i }).waitFor({ state: 'visible', timeout: 90_000 });
  await expect(strip(page).getByRole('button', { name: /Open page Menu/i })).toBeVisible();
  await expect.poll(() => zoneIds(page)).toEqual(['zone-open-menu', 'zone-title']); // the Home page
}

async function openHistoryAndRestore(page: Page) {
  await page.getByTitle(/version history/i).click();
  await page.getByRole('dialog', { name: /version history/i }).getByRole('button', { name: /restore/i }).click();
}

test.describe('builder — a restore that changes the pages', () => {
  test('after a restore that removes a page, Ctrl+Z brings nothing back and the editor says why', async ({ page }) => {
    const server = newServer();
    await mockApi(page, server);
    await openBuilder(page);

    await openHistoryAndRestore(page);
    await expect(strip(page).getByRole('button', { name: /Open page Menu/i })).toHaveCount(0);
    await expect.poll(() => zoneIds(page)).toEqual(['zone-title']);
    const notice = page.getByTestId('restore-pages-notice');
    await expect(notice).toContainText(/Undo cannot go back past the restore/i);
    await expect(notice).toContainText(/Version history/i);

    await page.locator('[data-zone-id="zone-title"]').click(); // focus on the canvas, as an operator would have
    await page.keyboard.press('Control+z');
    await page.keyboard.press('Control+z');
    // Not the Menu page's clock or its button back on Home.
    await expect.poll(() => zoneIds(page)).toEqual(['zone-title']);
    // Undo left nothing unsaved, so a Save here has nothing to send (since
    // 2026-12-14 a save with nothing unsaved sends nothing) ...
    await page.keyboard.press('Control+s');
    await page.waitForTimeout(1000);
    expect(server.zonePuts).toHaveLength(0);
    // ... and a Save after a real edit writes the restored version, nothing of the removed page.
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Control+s');
    await expect.poll(() => server.zonePuts.length).toBeGreaterThan(0);
    for (const zones of server.zonePuts) {
      expect(zones.map((z) => z.name)).toEqual(['Title clock']);
      expect(zones.every((z) => z.sceneId === HOME.id)).toBe(true);
    }

    await notice.getByRole('button', { name: /dismiss/i }).click();
    await expect(notice).toHaveCount(0);
  });

  test('the unsaved edits kept from before the restore are applied only after the editor says where the removed page\'s widgets go', async ({ page }) => {
    const server = newServer();
    await mockApi(page, server);
    await openBuilder(page);
    // An unsaved edit.
    const title = page.locator('[data-zone-id="zone-title"]');
    await title.click();
    await expect(title).toHaveAttribute('aria-pressed', 'true');
    for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowRight');

    await openHistoryAndRestore(page);
    await page.getByRole('button', { name: /restore and keep a copy/i }).click();
    await expect.poll(() => zoneIds(page)).toEqual(['zone-title']);
    await expect(page.getByTestId('restore-pages-notice')).toContainText(/kept on this device/i);
    const offer = page.getByTestId('draft-offer');
    await expect(offer).toHaveAttribute('data-draft-kind', 'replaced');

    // Restore the kept copy: asked first, and "Keep editing" applies nothing.
    await offer.getByRole('button', { name: /^restore$/i }).click();
    const dialog = page.getByRole('dialog').filter({ hasText: 'Some pages in this copy are not in the design now' });
    await expect(dialog).toContainText('1 widget was on a page that no longer exists (Menu)');
    await expect(dialog).toContainText('1 button link');
    await dialog.getByRole('button', { name: /keep editing/i }).click();
    await expect.poll(() => zoneIds(page)).toEqual(['zone-title']);
    await expect(offer).toBeVisible();

    await offer.getByRole('button', { name: /^restore$/i }).click();
    await page.getByRole('dialog').filter({ hasText: 'Some pages in this copy are not in the design now' })
      .getByRole('button', { name: /restore anyway/i }).click();
    // Every widget of the copy is back: the Menu page's clock is shared (shown on Home too).
    await expect.poll(() => zoneIds(page)).toEqual(['zone-dish', 'zone-open-menu', 'zone-title']);
    // Applying the copy is one step: Undo returns the restored version.
    await page.locator('[data-zone-id="zone-title"]').click();
    await page.keyboard.press('Control+z');
    await expect.poll(() => zoneIds(page)).toEqual(['zone-title']);
  });
});
