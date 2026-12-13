import { test, expect, type Page } from '@playwright/test';
import { openSettingsRow } from './helpers/screen-drawer';
import { E2E_ORIGIN } from './helpers/e2e-origin';
import {
  emptyDistrictReadiness,
  emptyScreenDiagnostics,
  emptyScreenEvents,
  playbackCapabilityScreenId,
  screenDiagnosticsScreenId,
  screenEventsScreenId,
  unknownPlaybackCapability,
} from '../fixtures/api-contract';

const ADDRESS = '100 Market Street, Sacramento, CA';
const GROUP = { id: 'group-one', name: 'Allora Neighborhood', address: ADDRESS, latitude: 38.58, longitude: -121.49 };
const LOGO = `${E2E_ORIGIN}/test-brand-logo.svg`;
const USER = { id: 'screen-settings-user', email: 'screens@example.com', role: 'SCHOOL_ADMIN', tenantId: 'e2e-settings', canTriggerPanic: false };
const token = `e30.${Buffer.from(JSON.stringify({ sub: USER.id, exp: 4102444800 })).toString('base64url')}.test`;
const SCREENS = ['DH43', 'L55VEC'].map((name, i) => ({
  id: name, name, status: 'ONLINE', screenGroupId: GROUP.id, screenGroup: GROUP,
  address: null, effectiveAddress: ADDRESS, geoSource: 'group', effectiveLatitude: GROUP.latitude, effectiveLongitude: GROUP.longitude,
  osInfo: 'Android 11', hardwareModel: 'goodview-ep6n',
  playerVersion: i === 0 ? '1.1.17' : '1.1.20', managerVersion: '1.0.24',
  lastPingAt: new Date().toISOString(), authState: 'PROVEN',
}));

async function openScreens(page: Page, suffix = "", sharedAddress = false) {
  await page.route('**/test-brand-logo.svg', route => route.fulfill({
    contentType: 'image/svg+xml',
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><rect width="100" height="100" fill="#063051"/><text x="20" y="80" fill="white" font-size="85" font-family="sans-serif">B</text></svg>',
  }));
  // Keep map verification independent of the public tile service.
  await page.route('https://tile.openstreetmap.org/**', route => route.fulfill({
    contentType: 'image/png', body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jWZkAAAAASUVORK5CYII=', 'base64'),
  }));
  await page.addInitScript(({ user, token }) => {
    sessionStorage.setItem('edu_cms_token', token);
    sessionStorage.setItem('edu_cms_user', JSON.stringify(user));
    localStorage.setItem('edu_cms_eula_accepted_v1.0', '1');
  }, { user: USER, token });
  await page.route(/^http:\/\/api\.invalid\//, async route => {
    const path = new URL(route.request().url()).pathname.replace('/api/v1', '');
    const bodies: Record<string, unknown> = {
      '/auth/me': USER, '/users/me': USER, '/branding/me': { logoUrl: LOGO },
      '/tenants': [{ id: USER.tenantId, name: 'Screen settings', slug: USER.tenantId }],
      '/tenants/accessible': [{ id: USER.tenantId, name: 'Screen settings', slug: USER.tenantId }],
      '/screens': sharedAddress ? SCREENS.map((screen, i) => i ? { ...screen, screenGroupId: 'group-shared', screenGroup: { ...GROUP, id: 'group-shared', name: 'Maple Court' } } : screen) : SCREENS,
      '/screen-groups': [GROUP, ...(sharedAddress ? [{ ...GROUP, id: 'group-shared', name: 'Maple Court' }] : []), { id: 'group-empty', name: 'No location yet', address: null }],
      '/schedules': [], '/playlists': [],
      // The page reads `schools.find(...)` off this (2026-10-11): `[]` crashes it.
      '/emergency/readiness/district': emptyDistrictReadiness(),
      '/player/latest-version': { versionName: '1.1.20', versionCode: 10120, managerVersionName: '1.0.24' },
      '/screens/hardware-catalog': { models: [] },
      '/screens/hardware': { models: [] },
    };
    const headers = { 'Access-Control-Allow-Origin': new URL(page.url()).origin, 'Access-Control-Allow-Credentials': 'true', 'Access-Control-Allow-Headers': 'authorization,content-type,x-csrf-token,x-requested-with', 'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    const body = path.endsWith('/device-inventory') ? { report: null, reportedAt: null }
      // History reads `events`, the interruptions section `summary.*` (2026-10-18).
      : screenEventsScreenId(path) ? emptyScreenEvents(screenEventsScreenId(path)!)
        : path.endsWith('/faces') ? { faces: [] }
          // The drawer's playback card reads `capability.*` off this (2026-10-11).
          : playbackCapabilityScreenId(path) ? unknownPlaybackCapability(playbackCapabilityScreenId(path)!)
            // The Settings tab's Diagnostics section reads a view object (2026-11-08); `[]` crashes the page.
            : screenDiagnosticsScreenId(path) ? emptyScreenDiagnostics()
              : bodies[path] ?? [];
    return route.fulfill({ contentType: 'application/json', headers, body: JSON.stringify(body) });
  });
  await page.goto('/e2e-settings/screens' + suffix);
  await expect(page.locator(':text-is("DH43"):visible').first()).toBeVisible();
}

test('group headers show saved addresses and menus distinguish Set from Edit', async ({ page }) => {
  await openScreens(page);
  await expect(page.getByText(ADDRESS, { exact: true }).first()).toBeVisible();
  await expect(page.getByText('(2)', { exact: true })).toHaveCount(0);
  await expect(page.getByText('(0)', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'More actions for Allora Neighborhood', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Edit group address', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'More actions for No location yet', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Set group address', exact: true })).toBeVisible();
  await expect(page.getByText('No group address').first()).toBeVisible();
});

test('an acknowledged resync is captured in Content without duplicate delivery or an indefinite spinner', async ({ page }, info) => {
  await openScreens(page);
  await page.route('**/api/v1/screens/DH43/events**', route => route.fulfill({
    contentType: 'application/json',
    headers: { 'Access-Control-Allow-Origin': new URL(page.url()).origin, 'Access-Control-Allow-Credentials': 'true' },
    body: JSON.stringify({ events: [{ id: 'ack-one', kind: 'refresh-acked', createdAt: new Date(Date.now() - 60_000).toISOString() }] }),
  }));
  await page.getByRole('button', { name: 'DH43', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByTestId('screen-content-card')).toBeVisible();
  await expect(dialog.getByText('Delivery', { exact: true })).toHaveCount(0);
  await expect(dialog.getByText('Update confirmed', { exact: true })).toHaveCount(0);
  await expect(dialog.getByTestId('screen-content-update')).toHaveCount(0);
  await expect(dialog.locator('svg.animate-spin')).toHaveCount(0);
  await expect.poll(async () => {
    const box = await dialog.getByTestId('screen-content-card').boundingBox();
    return !!box && box.x + box.width <= page.viewportSize()!.width;
  }).toBe(true);
  await page.screenshot({ path: info.outputPath('screen-overview-content.png'), fullPage: true });
});

test('Settings inherits the group address and offers one clear update action', async ({ page }, info) => {
  await openScreens(page);
  await page.getByRole('button', { name: 'DH43', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('tab', { name: 'Settings', exact: true }).click();
  // Basics → "Address and time zone" (PR #444): the address leads the row's
  // one line, and the row opens on where it comes from.
  const address = dialog.getByTestId('basics-address');
  await expect(address.locator(':scope > button')).toContainText(`${ADDRESS} · `);
  await openSettingsRow(dialog, 'basics-address');
  await expect(address.getByText(ADDRESS, { exact: true })).toBeVisible();
  await expect(address.getByText('From group address')).toBeVisible();
  await expect(dialog.getByRole('button', { name: /^Resync content/ })).toHaveCount(1);
  await expect(dialog.getByRole('link', { name: 'Open live preview', exact: true })).toHaveCount(1);
  await expect(dialog.getByTestId('apk-push')).toBeVisible();
  // "Update now" — the button's name since the drawer redesign (PR #444, was "Push update").
  await expect(dialog.getByTestId('apk-push')).toHaveText('Update now');
  await expect(dialog.getByTestId('apk-push')).toHaveClass(/bg-indigo-600/);
  await page.screenshot({ path: info.outputPath('screen-settings-update.png'), fullPage: true });
  await dialog.getByRole('button', { name: 'Close details' }).click();
  await page.getByRole('button', { name: 'L55VEC', exact: true }).click();
  await dialog.getByRole('tab', { name: 'Settings', exact: true }).click();
  // The update row's words since the drawer redesign (PR #444): "App up to date" over "has 1.1.20".
  const update = dialog.getByTestId('apk-up-to-date');
  await expect(update.getByText('App up to date', { exact: true })).toBeVisible();
  await expect(update.getByText('has 1.1.20', { exact: true })).toBeVisible();
  await expect(dialog.getByTestId('apk-push')).toHaveCount(0);
});


test('Map uses account branding for a shared group location and opens its equipment', async ({ page }, info) => {
  await openScreens(page);
  await page.getByRole('radio', { name: 'Map', exact: true }).click();
  const pin = page.getByRole('img', { name: /^Allora Neighborhood —/ });
  await expect(pin).toBeVisible();
  await expect(pin).toHaveCount(1); // two devices at one address, one physical location
  const logo = pin.locator('img.venueos-locpin-logo');
  await expect(logo).toHaveAttribute('src', LOGO);
  await expect.poll(() => logo.evaluate(img => (img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  // The map performs its initial fit after its CSS/container size settles.
  let previous = '', stable = 0;
  await expect.poll(async () => {
    const b = await pin.boundingBox();
    const current = b ? [b.x, b.y, b.width, b.height].map(Math.round).join(',') : '';
    stable = current && current === previous ? stable + 1 : 0; previous = current;
    return stable >= 3;
  }, { timeout: 10_000, intervals: [100] }).toBe(true);
  // Focusing Leaflet must not scroll the dashboard pane during the click.
  //
  // 2026-10-18 — this compared the pin's on-screen y before and after the
  // click. Since 5536a7a6 (2026-10-12) a pin click deliberately flies the map
  // in to the place and centres it beside the location card (`PanTo` in
  // ScreenMap.tsx), so the pin itself moves — measured in WebKit: 205 px left
  // and 20 px down with every scroll offset still 0. Measure the thing the
  // rule is about instead: the scroll offset of the window and of every
  // element between the pin and the page, which must not move at all.
  const scrollOffsets = () => pin.evaluate((el) => {
    const offsets = [window.scrollX, window.scrollY];
    for (let node = el.parentElement; node; node = node.parentElement) offsets.push(node.scrollLeft, node.scrollTop);
    return offsets;
  });
  const before = await scrollOffsets();
  await pin.click();
  expect(await scrollOffsets()).toEqual(before);
  // Same floating navigation, filters and zoom controls as the corporate dashboard.
  await expect(page.getByRole('group', { name: 'Location navigation' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Zoom in', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Zoom out', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Fit all locations', exact: true })).toBeVisible();
  await expect(page.getByRole('group', { name: 'Allora Neighborhood details' })).toBeVisible();
  await expect(page.getByText('DH43', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('L55VEC', { exact: true }).first()).toBeVisible();
  await expect.poll(() => logo.evaluate(img => (img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  await page.screenshot({ path: info.outputPath('screen-map-logo.png'), fullPage: true });
  await logo.evaluate(img => img.dispatchEvent(new Event('error')));
  await expect(pin.locator('img')).toHaveCount(0);
  await expect(pin.locator('.venueos-locpin-initials')).toHaveText('AN');
});

test('map navigation filters keep the map visible and location equipment opens screen details', async ({ page }) => {
  await openScreens(page);
  await page.getByRole('radio', { name: 'Map', exact: true }).click();
  await page.getByRole('radio', { name: 'Offline', exact: true }).click();
  await expect(page.getByText('No locations match this filter.')).toBeVisible();
  await expect(page.getByTestId('location-map-surface').locator('.leaflet-container')).toBeVisible();
  await page.getByRole('radio', { name: 'All', exact: true }).click();
  await page.getByRole('group', { name: 'Location navigation' }).getByRole('button', { name: 'Allora Neighborhood', exact: true }).click();
  await page.getByRole('group', { name: 'Allora Neighborhood details' }).getByRole('button', { name: /^DH43/ }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page.getByRole('dialog')).toContainText('DH43');
});

test('mobile map location navigation stays inside the viewport', async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openScreens(page);
  await page.getByRole('radio', { name: 'Map', exact: true }).click();
  await page.getByRole('group', { name: 'Location navigation' }).getByRole('button', { name: 'Allora Neighborhood', exact: true }).click();
  const details = page.getByRole('group', { name: 'Allora Neighborhood details' });
  await expect(details).toBeVisible();
  const box = await details.boundingBox();
  const filters = await page.getByRole('radiogroup', { name: 'Filter locations on the map' }).boundingBox();
  expect(filters!.y + filters!.height).toBeLessThanOrEqual(box!.y);
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  await expect(details.getByRole('button', { name: /^DH43/ })).toBeVisible();
  await page.screenshot({ path: info.outputPath('mobile-location-map.png'), fullPage: true });
});

for (const width of [1440, 390]) {
  test('dashboard group links expand the exact group at viewport ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 1000 });
    if (width === 1440) {
      await openScreens(page);
      await page.goto('/e2e-settings/dashboard');
      const site = page.getByRole('link', { name: /^Allora Neighborhood/ });
      await expect(site).toHaveAttribute('href', '/e2e-settings/screens?group=group-one');
      await site.click();
    } else {
      // Mobile has a separate compact dashboard without a Sites table. The
      // same shared deep link must still open its responsive group list.
      await openScreens(page, '?group=group-one');
    }
    const group = page.locator('[data-screen-group="group-one"]:visible');
    await expect(group).toBeVisible();
    await expect(group.getByRole('button', { expanded: true }).first()).toBeVisible();
    await expect(group.getByText('DH43', { exact: true })).toBeVisible();
    await expect.poll(() => group.evaluate(el => { const box = el.getBoundingClientRect(); return box.top < innerHeight && box.bottom > 0; })).toBe(true);
    await expect(page).not.toHaveURL(/group=/);
  });
}


test('groups sharing an address keep named pin and detail headings with the address underneath', async ({ page }, info) => {
  await openScreens(page, '', true);
  await page.getByRole('radio', { name: 'Map', exact: true }).click();
  await page.getByRole('group', { name: 'Location navigation' }).getByRole('button', { name: 'Allora Neighborhood + 1 group', exact: true }).click();
  const details = page.getByRole('group', { name: 'Allora Neighborhood + 1 group details' });
  await expect(details.getByText('Allora Neighborhood + 1 group', { exact: true })).toBeVisible();
  await expect(details.getByRole('heading', { name: 'Allora Neighborhood', exact: true })).toBeVisible();
  await expect(details.getByRole('heading', { name: 'Maple Court', exact: true })).toBeVisible();
  await expect(details.getByText(ADDRESS, { exact: true })).toBeVisible();
  await page.screenshot({ path: info.outputPath('shared-location-names.png'), fullPage: true });
});
