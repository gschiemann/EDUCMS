/**
 * BUILDER — a template's pages, three owner-reported bugs (2026-12-12), as the
 * operator sees them. Real builder and import routes, API mocked (same harness
 * as builder-pages-strip.spec.ts); the server side of each is proved against a
 * real PostgreSQL in apps/api/src/templates/template-pages-integrity.postgres.spec.ts.
 *
 *  1. Deleting a page while a widget's move off it is unsaved used to destroy
 *     the saved widget under a "This page is empty" dialog. Now the delete is
 *     blocked until the change is saved, and a delete sends the count the
 *     operator confirmed.
 *  2. Importing a template file: what the file could not resolve is shown,
 *     and the imported board opens with its pages and its button's page link.
 *  3. Restoring a version saved before versions kept their pages, when one of
 *     its pages is gone: the impact is shown, the original is not changed, and
 *     a recovery copy opens instead.
 */
import { test, expect, type Page, type Route, type Request } from '@playwright/test';
import { E2E_ORIGIN } from './helpers/e2e-origin';

const SCHOOL_ID = 'e2e-school';
const TEMPLATE_ID = 'e2e-pages-integrity';
const COPY_ID = 'e2e-pages-recovered';
const IMPORTED_ID = 'e2e-pages-imported';
const ORIGIN = E2E_ORIGIN;
const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': ORIGIN,
  'Access-Control-Allow-Credentials': 'true',
  'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
  'Access-Control-Allow-Headers': 'authorization,content-type,x-csrf-token,x-requested-with',
};
const FAKE_USER = { id: 'u1', email: 'e2e@example.com', role: 'SCHOOL_ADMIN', tenantId: SCHOOL_ID, canTriggerPanic: false };

type Scene = { id: string; templateId: string; name: string; sortOrder: number; isDefault: boolean };

function kiosk(id: string, scenes: Scene[], name = 'E2E kiosk') {
  const home = scenes.find((s) => s.isDefault)?.id ?? null;
  const events = scenes.find((s) => s.name === 'Events')?.id ?? null;
  return {
    id,
    name,
    tenantId: SCHOOL_ID,
    isSystem: false,
    isTouchEnabled: true,
    idleResetMs: 45000,
    screenWidth: 1920,
    screenHeight: 1080,
    bgColor: '#ffffff',
    updatedAt: '2026-12-12T10:00:00.000Z',
    zones: [
      {
        id: `${id}-button`, templateId: id, name: 'Go to events', widgetType: 'TOUCH_POINT',
        x: 10, y: 10, width: 20, height: 15, zIndex: 2, sortOrder: 0,
        defaultConfig: { variant: 'touch-hotspot' }, sceneId: home,
        touchAction: events ? { type: 'goto-scene', target: events } : null,
      },
      ...(events
        ? [{
            id: `${id}-concert`, templateId: id, name: 'Concert', widgetType: 'TOUCH_POINT',
            x: 50, y: 50, width: 20, height: 15, zIndex: 3, sortOrder: 1,
            defaultConfig: { variant: 'touch-hotspot' }, sceneId: events, touchAction: null,
          }]
        : []),
    ],
    scenes,
  };
}

type Harness = { scenes: Scene[]; deletes: string[]; requests: Request[] };

async function harness(page: Page, opts: { restore409?: boolean } = {}): Promise<Harness> {
  const scenes: Scene[] = [
    { id: 'scene-home', templateId: TEMPLATE_ID, name: 'Home', sortOrder: 0, isDefault: true },
    { id: 'scene-events', templateId: TEMPLATE_ID, name: 'Events', sortOrder: 1, isDefault: false },
  ];
  const copyScenes: Scene[] = [
    { id: 'copy-home', templateId: COPY_ID, name: 'Home', sortOrder: 0, isDefault: true },
    { id: 'copy-events', templateId: COPY_ID, name: 'Events', sortOrder: 1, isDefault: false },
  ];
  const importedScenes: Scene[] = [
    { id: 'imp-home', templateId: IMPORTED_ID, name: 'Home', sortOrder: 0, isDefault: true },
    { id: 'imp-events', templateId: IMPORTED_ID, name: 'Events', sortOrder: 1, isDefault: false },
  ];
  const h: Harness = { scenes, deletes: [], requests: [] };
  page.on('request', (r) => h.requests.push(r));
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
  for (const [id, list] of [[TEMPLATE_ID, scenes], [COPY_ID, copyScenes], [IMPORTED_ID, importedScenes]] as const) {
    await page.route(`**/templates/${id}`, (route) => okJson(route, kiosk(id, list, id === COPY_ID ? 'E2E kiosk (recovered)' : 'E2E kiosk')));
    await page.route(`**/templates/${id}/**`, (route) => okJson(route, kiosk(id, list)));
    await page.route(`**/templates/${id}/scenes`, (route) => okJson(route, list));
  }
  await page.route(`**/templates/${TEMPLATE_ID}/scenes/*`, async (route) => {
    const req = route.request();
    const id = new URL(req.url()).pathname.split('/').pop()!;
    const i = scenes.findIndex((s) => s.id === id);
    if (req.method() === 'DELETE' && i >= 0) {
      h.deletes.push(req.url());
      scenes.splice(i, 1);
      return okJson(route, { ok: true });
    }
    return cors(route, () => route.fulfill({ status: 404, headers: CORS_HEADERS, body: '' }));
  });
  await page.route(`**/templates/${TEMPLATE_ID}/versions`, (route) =>
    okJson(route, [{ id: 'ver-old', createdAt: '2026-12-01T10:00:00.000Z', byUser: null }]));
  await page.route(`**/templates/${TEMPLATE_ID}/versions/ver-old/restore`, (route) =>
    opts.restore409
      ? okJson(route, {
          statusCode: 409,
          code: 'TEMPLATE_VERSION_PAGES_MISSING',
          message: 'This version needs 1 page that was deleted since.',
          impact: { missingPages: 1, widgetsOnMissingPages: 1, linksToMissingPages: 2 },
        }, 409)
      : okJson(route, kiosk(TEMPLATE_ID, scenes)));
  await page.route(`**/templates/${TEMPLATE_ID}/versions/ver-old/restore-copy`, (route) =>
    okJson(route, kiosk(COPY_ID, copyScenes, 'E2E kiosk (recovered)'), 201));
  await page.route('**/templates/import', (route) =>
    okJson(route, {
      ...kiosk(IMPORTED_ID, importedScenes),
      importReport: { pages: 2, zones: 2, pageLinksRestored: 1, unresolvedLinks: [{ widget: 'Old menu', count: 1 }], widgetsOnUnknownPage: [] },
    }, 201));
  await page.route('**/templates', (route) => okJson(route, [kiosk(TEMPLATE_ID, scenes)]));
  await page.route('**/branding/me', (route) => okJson(route, {}));
  await page.route('**/screens', (route) => okJson(route, []));
  await page.route('**/playlists', (route) => okJson(route, []));
  await page.route('**/assets**', (route) => okJson(route, []));
  await page.addInitScript((user) => {
    try { localStorage.setItem('edu_cms_eula_accepted_v1.0', '1'); } catch { /* ignore */ }
    // A session, as templates-bulk-delete.spec.ts seeds it: the import page
    // sits behind the login redirect.
    try {
      const b64 = (o: unknown) => btoa(JSON.stringify(o)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
      const token = `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ sub: user.id, tenantId: user.tenantId, role: user.role, exp: Math.floor(Date.now() / 1000) + 3600 })}.sig`;
      sessionStorage.setItem('edu_cms_token', token);
      sessionStorage.setItem('edu_cms_user', JSON.stringify(user));
    } catch { /* ignore */ }
  }, FAKE_USER);
  await page.setViewportSize({ width: 1440, height: 900 });
  return h;
}

async function openBuilder(page: Page, id = TEMPLATE_ID) {
  await page.goto(`/${SCHOOL_ID}/templates/builder/${id}`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('tab', { name: /^widgets$/i }).waitFor({ state: 'visible', timeout: 60_000 });
}

const strip = (page: Page) => page.locator('[data-page-strip]');

test.describe('builder — page integrity', () => {
  test('an unsaved move off a page blocks deleting it; nothing is sent and the widget stays', async ({ page }) => {
    const h = await harness(page);
    await openBuilder(page);
    await strip(page).getByRole('button', { name: /Open page Events/i }).click();
    await page.locator(`[data-zone-id="${TEMPLATE_ID}-concert"]`).click();
    // Properties → Page → "Shared (every page)", NOT saved.
    await page.getByLabel('Page', { exact: true }).selectOption('__shared__');

    await strip(page).getByRole('button', { name: /Open page Events/i }).click();
    await strip(page).getByRole('button', { name: /^Delete page$/i }).click();
    await expect(page.getByText(/Save your changes first, then delete the page/)).toBeVisible();
    // No confirm dialog claimed the page was empty, and no delete reached the server.
    await expect(page.getByText('This page is empty.')).toHaveCount(0);
    expect(h.deletes).toEqual([]);
    await expect(strip(page).locator('[data-page-id]')).toHaveCount(2);
    expect(h.scenes.map((s) => s.name)).toEqual(['Home', 'Events']);
  });

  test('a delete from a saved editor sends the count the operator confirmed', async ({ page }) => {
    const h = await harness(page);
    await openBuilder(page);
    await strip(page).getByRole('button', { name: /Open page Events/i }).click();
    await strip(page).getByRole('button', { name: /^Delete page$/i }).click();
    await expect(page.getByRole('dialog')).toContainText(/1 widget/);
    await page.getByRole('button', { name: /^Delete page$/i }).last().click();
    await expect(strip(page).locator('[data-page-id]')).toHaveCount(1);
    expect(h.deletes).toHaveLength(1);
    expect(new URL(h.deletes[0]).searchParams.get('expectZones')).toBe('1');
    expect(new URL(h.deletes[0]).searchParams.get('zones')).toBe('delete');
  });

  test('restoring an older version whose page is gone shows the impact and opens a recovery copy', async ({ page }) => {
    const h = await harness(page, { restore409: true });
    await openBuilder(page);
    await page.getByTitle(/Version history/).click();
    await page.getByRole('dialog', { name: 'Version history' }).getByRole('button', { name: /^Restore$/ }).click();
    const dialog = page.getByRole('dialog').filter({ hasText: 'This version needs pages that were deleted' });
    await expect(dialog).toContainText('1 page it uses was deleted');
    await expect(dialog).toContainText('1 widget on the wrong page');
    await expect(dialog).toContainText('2 button links going nowhere');
    await dialog.getByRole('button', { name: 'Restore as a copy' }).click();
    await page.waitForURL(new RegExp(`/templates/builder/${COPY_ID}$`), { timeout: 60_000 });
    await page.getByRole('tab', { name: /^widgets$/i }).waitFor({ state: 'visible', timeout: 60_000 });
    await expect(strip(page).getByRole('button', { name: /Open page Events/i })).toBeVisible();
    // The original was asked to restore once and refused; it was never written to.
    const writes = h.requests.filter((r) => r.url().includes(`/templates/${TEMPLATE_ID}`) && ['PUT', 'DELETE'].includes(r.method()));
    expect(writes).toEqual([]);
    expect(h.requests.filter((r) => r.method() === 'POST' && r.url().endsWith('/restore-copy'))).toHaveLength(1);
  });

  test('importing a template file shows what it could not resolve, and the board opens with its pages and its link', async ({ page }) => {
    await harness(page);
    await page.goto(`/${SCHOOL_ID}/templates/imports`, { waitUntil: 'domcontentloaded' });
    const file = { name: 'kiosk.educms-template.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ _format: 'educms.template', _version: 1, template: { name: 'E2E kiosk', zones: [] } })) };
    await page.locator('input[type="file"]').first().setInputFiles(file, { timeout: 60_000 });
    const note = page.locator('[data-import-review]');
    await expect(note).toBeVisible({ timeout: 60_000 });
    await expect(note).toContainText('“Old menu”');
    await expect(note).toContainText('1 page link in this file names a page the file does not have');

    await page.getByRole('button', { name: 'Open the first one' }).click();
    await page.waitForURL(new RegExp(`/templates/builder/${IMPORTED_ID}$`), { timeout: 60_000 });
    await page.getByRole('tab', { name: /^widgets$/i }).waitFor({ state: 'visible', timeout: 60_000 });
    // Touch is on (the pages strip only shows on an interactive board), both
    // pages are there, and the button still opens Events.
    await expect(strip(page).getByRole('button', { name: /Open page Events/i })).toBeVisible();
    await expect(page.locator(`[data-zone-id="${IMPORTED_ID}-button"]`)).toContainText('→ Events');
  });
});
