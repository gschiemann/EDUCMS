/**
 * Small defects a school district and a restaurant hit in their second week,
 * in a REAL browser (chromium + webkit), at the owner's Safari size, a narrower
 * window and a phone:
 *
 *   - a Viewer is offered no action that only leads to a disabled button;
 *   - every Assets tab is readable, in English, Spanish and Chinese;
 *   - a phone's playlist row shows the file's name;
 *   - the dashboard counts real places, on the same clock as its header;
 *   - a template playlist names its category, not the database's word for it.
 *
 * Every API call is intercepted; nothing touches a database. Set
 * `WEEK2_SHOTS=<dir>` to also save screenshots.
 */
import { test, expect, type Page } from '@playwright/test';
import { E2E_ORIGIN } from './helpers/e2e-origin';

const T = 'harbor-grill';
const SHOTS = process.env.WEEK2_SHOTS;
const SAFARI = { width: 1325, height: 758 };
const PHONE = { width: 390, height: 844 };
const LONG = 'kitchen-specials-winter-menu.png';

async function mockApi(page: Page, role = 'SCHOOL_ADMIN') {
  const user = { id: 'me', email: 'nora@harbor.example', firstName: 'Nora', role, tenantId: T };
  const screens = [
    { id: 's1', name: 'Bar left', status: 'ONLINE', screenGroupId: 'g1', screenGroup: { id: 'g1', name: 'Bar' }, renderHealth: 'OK', lastPingAt: new Date().toISOString() },
    { id: 's2', name: 'Front door', status: 'ONLINE', screenGroupId: null, screenGroup: null, renderHealth: 'OK', lastPingAt: new Date().toISOString() },
  ];
  const media = { id: 'p1', name: 'Happy hour', items: [{ id: 'i1', sequenceOrder: 0, durationMs: 10000, assetId: 'f1', asset: { id: 'f1', originalName: LONG, mimeType: 'image/png', fileUrl: 'https://files.example.test/a.png' } }] };
  const board = { id: 'p2', name: 'My first playlist', items: [], templateId: 't1', template: { id: 't1', name: 'Menu board', category: 'MENUS_POS', orientation: 'LANDSCAPE', screenWidth: 3840, screenHeight: 2160, zones: [] } };
  const schedules = [{ id: 'sc1', playlistId: 'p1', screenId: 's1', isActive: true, timeStart: '00:00', timeEnd: '23:45', daysOfWeek: null, playlist: { name: 'Happy hour' }, screen: { name: 'Bar left' } }];
  const headers = {
    'Access-Control-Allow-Origin': E2E_ORIGIN, 'Access-Control-Allow-Credentials': 'true',
    'Access-Control-Allow-Headers': 'authorization,content-type,x-csrf-token,x-requested-with',
    'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
  };
  await page.route('https://files.example.test/**', (r) => r.fulfill({ status: 200, contentType: 'image/png', body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==', 'base64') }));
  await page.route('**/api/v1/**', (route) => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers, body: '' });
    const path = new URL(route.request().url()).pathname.replace(/^.*\/api\/v1/, '');
    let body: unknown = path.endsWith('s') ? [] : {};
    const tenant = { id: T, name: 'Harbor Grill', slug: T, vertical: 'RESTAURANT', emergencyStatus: 'INACTIVE' };
    if (path === '/auth/me' || path === '/users/me') body = user;
    if (path === '/tenants') body = tenant;
    if (path === '/tenants/accessible') body = [tenant];
    if (path === '/screens') body = screens;
    if (path === '/screens/fleet') body = { root: tenant, locations: [tenant], stats: { total: 2, online: 2, offline: 0, locationCount: 1 }, screens: screens.map((s) => ({ ...s, sourceTenant: tenant })) };
    if (path === '/screen-groups') body = [{ id: 'g1', name: 'Bar' }];
    if (path === '/playlists') body = [media, board];
    if (path === '/schedules') body = schedules;
    if (path === '/audit/recent') body = [];
    if (path === '/assets') body = [{ ...media.items[0].asset, status: 'PUBLISHED', createdAt: '2026-12-01T10:00:00Z' }];
    if (path === '/assets/storage-summary') body = { totalBytes: 1, totalFiles: 1, images: { bytes: 1, files: 1 }, videos: { bytes: 0, files: 0 }, other: { bytes: 0, files: 0 } };
    return route.fulfill({ status: 200, contentType: 'application/json', headers, body: JSON.stringify(body) });
  });
  await page.route('**/api/build-info', (r) => r.fulfill({ contentType: 'application/json', body: '{}' }));
  await page.addInitScript((u) => {
    localStorage.setItem('edu_cms_eula_accepted_v1.0', '1');
    localStorage.setItem('edu_dashboard_hint_dismissed', '1');
    const b64 = (v: unknown) => btoa(JSON.stringify(v)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
    sessionStorage.setItem('edu_cms_token', `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ sub: u.id, tenantId: u.tenantId, role: u.role, exp: Math.floor(Date.now() / 1000) + 3600 })}.sig`);
    sessionStorage.setItem('edu_cms_user', JSON.stringify(u));
  }, user);
}

const shot = async (page: Page, name: string, browserName: string) => {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}-${browserName}.png` });
};
const noSideways = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test.describe('a Viewer\'s Home', () => {
  for (const [name, size] of [['1325', SAFARI], ['390', PHONE]] as const) {
    test(`offers nothing it cannot do (${name})`, async ({ page, browserName }) => {
      test.setTimeout(120_000);
      await page.setViewportSize(size);
      await mockApi(page, 'RESTRICTED_VIEWER');
      await page.goto(`/${T}/dashboard`);
      await expect(page.locator('main').getByText(/Harbor Grill/).first()).toBeVisible({ timeout: 90_000 });
      await page.waitForTimeout(800);
      await shot(page, `viewer-home-${name}`, browserName);
      const main = page.locator('main');
      for (const label of ['Upload content', 'New playlist', 'Pair a screen', 'Pick a template']) {
        await expect(main.getByRole('link', { name: label })).toHaveCount(0);
      }
      await expect(main.getByText('Quick actions')).toHaveCount(0);
    });
  }

  test('an Editor is offered what an Editor can do, and no pairing', async ({ page, browserName }) => {
    test.setTimeout(120_000);
    await page.setViewportSize(SAFARI);
    await mockApi(page, 'CONTRIBUTOR');
    await page.goto(`/${T}/dashboard`);
    const main = page.locator('main');
    await expect(main.getByRole('link', { name: 'Upload content' })).toBeVisible({ timeout: 90_000 });
    await expect(main.getByRole('link', { name: 'New playlist' })).toBeVisible();
    await expect(main.getByRole('link', { name: 'Pair a screen' })).toHaveCount(0);
    await shot(page, 'editor-home-1325', browserName);
  });
});

test('Home counts real places, on a 12-hour clock beside a 12-hour one', async ({ page, browserName }) => {
  test.setTimeout(120_000);
  await page.setViewportSize(SAFARI);
  await mockApi(page);
  await page.goto(`/${T}/dashboard`);
  const health = page.getByTestId('dashboard-health');
  await expect(health).toBeVisible({ timeout: 90_000 });
  // One screen group and one screen in none: that is one place, not two.
  await expect(health.getByRole('link', { name: /Locations/ })).toContainText(/Locations\s*1\s*2 screens/);
  const main = page.locator('main');
  await expect(main.getByText('12:00 AM')).toBeVisible();
  await expect(main.getByText('11:45 PM')).toBeVisible();
  await expect(main.getByText('23:45')).toHaveCount(0);
  await main.getByText('11:45 PM').scrollIntoViewIfNeeded();
  await shot(page, 'home-counts-1325', browserName);
});

test.describe('Assets tabs', () => {
  for (const locale of ['en', 'es', 'zh']) {
    for (const [name, size] of [['1325', SAFARI], ['1100', { width: 1100, height: 758 }], ['390', PHONE]] as const) {
      test(`every tab is readable (${locale}, ${name})`, async ({ page, context, browserName }) => {
        test.setTimeout(120_000);
        await page.setViewportSize(size);
        await context.addCookies([{ name: 'venueos_locale', value: locale, url: E2E_ORIGIN }]);
        await mockApi(page);
        await page.goto(`/${T}/assets`);
        const tabs = page.getByTestId('media-type-tabs');
        await expect(tabs).toBeVisible({ timeout: 90_000 });
        if (locale !== 'en') await expect(tabs).not.toContainText('Documents', { timeout: 20_000 });
        await page.waitForTimeout(600);
        await shot(page, `assets-${locale}-${name}`, browserName);
        // Cut off = some part of the tab is outside the box that clips it, or under something else.
        const hidden = await tabs.evaluate((list) => {
          const box = list.getBoundingClientRect();
          return Array.from(list.querySelectorAll('[role="tab"]')).filter((tab) => {
            const r = tab.getBoundingClientRect();
            const atEnd = document.elementFromPoint(r.right - 2, r.top + r.height / 2);
            return r.left < box.left - 1 || r.right > box.right + 1 || r.right > innerWidth || !tab.contains(atEnd);
          }).map((tab) => tab.textContent);
        });
        expect(hidden).toEqual([]);
        expect(await noSideways(page)).toBeLessThanOrEqual(0);
      });
    }
  }
});

test('a phone\'s playlist row shows the file name', async ({ page, browserName }) => {
  test.setTimeout(120_000);
  await page.setViewportSize(PHONE);
  await mockApi(page);
  await page.goto(`/${T}/playlists/p1`);
  const name = page.locator('.playlist-item-card').getByText(LONG);
  await expect(name).toBeVisible({ timeout: 90_000 });
  await page.waitForTimeout(500);
  await shot(page, 'playlist-row-390', browserName);
  const cut = await name.evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(cut).toBeLessThanOrEqual(0);
  // The row's controls stay on the screen.
  await expect(page.getByRole('button', { name: 'Remove slide', exact: true })).toBeInViewport();
  expect(await noSideways(page)).toBeLessThanOrEqual(0);
});

test('a template playlist names its category in words', async ({ page, browserName }) => {
  test.setTimeout(120_000);
  await page.setViewportSize(SAFARI);
  await mockApi(page);
  await page.goto(`/${T}/playlists/p2`);
  await expect(page.locator('main').getByText('Menu board', { exact: true })).toBeVisible({ timeout: 90_000 });
  await shot(page, 'template-category-1325', browserName);
  await expect(page.locator('main').getByText(/MENUS_POS|menus pos/i)).toHaveCount(0);
  await expect(page.locator('main').getByText('Menus', { exact: true })).toBeVisible();
});

test('the Uptime card\'s "offline" count opens the screens that are offline', async ({ page, browserName }) => {
  test.setTimeout(120_000);
  await page.setViewportSize(SAFARI);
  await mockApi(page, 'DISTRICT_ADMIN');
  // A district: the root and one school, one of whose screens is off.
  const root = { id: T, name: 'Harbor Grill', slug: T, vertical: 'RESTAURANT' };
  const west = { id: 'west', name: 'Harbor West', slug: 'west' };
  const screen = (id: string, name: string, at: typeof west, status: string) => ({
    id, name, status, screenGroup: null, sourceTenant: at, renderHealth: 'OK', pushChannel: 'live',
    lastPingAt: new Date(Date.now() - (status === 'ONLINE' ? 30_000 : 3 * 3_600_000)).toISOString(),
  });
  const screens = [screen('a', 'Bar left', root, 'ONLINE'), screen('b', 'West patio', west, 'OFFLINE')];
  const headers = { 'Access-Control-Allow-Origin': E2E_ORIGIN, 'Access-Control-Allow-Credentials': 'true' };
  // Registered after the catch-all, so these win (preflights still go to it).
  const answer = (pattern: string | RegExp, body: unknown) => page.route(pattern, (r) => r.request().method() === 'OPTIONS'
    ? r.fallback()
    : r.fulfill({ status: 200, contentType: 'application/json', headers, body: JSON.stringify(body) }));
  await answer(/\/api\/v1\/screens\/fleet(\?.*)?$/, { root, locations: [root, west], stats: { total: 2, online: 1, offline: 1, locationCount: 2 }, screens, operations: { groups: [], schedules: [], playlists: [] } });
  await answer('**/api/v1/screens/fleet-pulse**', { fleet: [], locations: {} });
  await answer('**/api/v1/screens', screens);
  await answer('**/api/v1/tenants/accessible', [root, west]);
  await answer('**/api/v1/audit/recent**', []);
  await answer('**/api/v1/deployments**', { deployments: [] });
  await answer('**/api/v1/emergency/readiness/district**', { schools: [], notReadyCount: 0, delivery: { key: 'delivery', status: 'ok' } });

  await page.goto(`/${T}/dashboard`);
  const card = page.getByTestId('uptime-card');
  await expect(card).toBeVisible({ timeout: 90_000 });
  const offline = card.locator('a[href*="filter=offline"]');
  expect((await offline.getAttribute('href'))!.split('?')).toHaveLength(2);
  await shot(page, 'uptime-card-1325', browserName);
  await offline.click();
  await expect(page).toHaveURL(new RegExp(`/${T}/screens\\?scope=company`));
  await expect(page.locator('main').getByText('West patio').first()).toBeVisible({ timeout: 90_000 });
  await expect(page.locator('main').getByText('Bar left')).toHaveCount(0);
  await shot(page, 'uptime-offline-screens-1325', browserName);
});
