import { test, expect, type Page } from '@playwright/test';
import { openDeviceDetails } from './helpers/screen-drawer';
import {
  emptyDistrictReadiness,
  emptyScreenEvents,
  playbackCapabilityScreenId,
  screenEventsScreenId,
  unknownPlaybackCapability,
} from '../fixtures/api-contract';

// Synthetic company only. Browser requests never touch customer tenants.
const HQ = 'company-test-hq';
const USER = { id: 'company-test-user', email: 'operator@example.test', role: 'DISTRICT_ADMIN', tenantId: HQ };
const locations = [
  { id: HQ, slug: HQ, name: 'Test Corporate', latitude: 39.74, longitude: -104.99 },
  { id: 'austin', slug: 'austin', name: 'Austin office', latitude: 30.27, longitude: -97.74 },
  { id: 'boston', slug: 'boston', name: 'Boston office', latitude: 42.36, longitude: -71.06 },
  { id: 'seattle', slug: 'seattle', name: 'Seattle office', latitude: 47.61, longitude: -122.33 },
];
const groups = [
  { id: 'a-group', tenantId: 'austin', name: 'Lobby', sourceTenant: locations[1] },
  { id: 'b-group', tenantId: 'boston', name: 'Lobby', sourceTenant: locations[2] },
];
const makeScreen = (id: string, location: typeof locations[number], group?: typeof groups[number]) => ({
  id, name: `${location.name} screen`, tenantId: location.id, status: 'ONLINE', sourceTenant: location,
  screenGroupId: group?.id ?? null, screenGroup: group ?? null,
  hardwareModel: 'Test LCD', resolution: '1920x1080', osInfo: 'Test OS', ipAddress: '192.0.2.10',
  lastPingAt: new Date().toISOString(), renderHealth: 'OK', renderStale: false,
  lastRenderedAt: new Date().toISOString(), lastRenderedHash: 'idle:no-content',
  effectiveLatitude: location.latitude, effectiveLongitude: location.longitude, geoSource: 'tenant',
});
const own = makeScreen('hq-screen', locations[0]);
const fleet = {
  root: { ...locations[0], vertical: 'CORPORATE' }, locations,
  screens: [own, makeScreen('a-screen', locations[1], groups[0]), makeScreen('b-screen', locations[2], groups[1])],
  stats: { total: 3, online: 3, offline: 0, locationCount: 4 },
  operations: { groups, schedules: [], playlists: [] },
};

async function openCompany(page: Page, path: string, width = 1840, dense = false) {
  const writes: string[] = [];
  const companyLocations = dense ? [...locations, ...Array.from({ length: 37 }, (_, i) => ({
    id: `extra-${i}`, slug: `extra-${i}`, name: `Company regional location ${i + 1} with a long office name`, latitude: 36, longitude: -100,
  }))] : locations;
  const companyFleet = { ...fleet, locations: companyLocations, stats: { ...fleet.stats, locationCount: companyLocations.length } };
  const now = Date.now();
  const pulse = dense ? Array.from({ length: 96 }, (_, i) => ({ ts: now - (95 - i) * 15 * 60_000, online: 2, offline: 1, notPainting: 0, total: 3 })) : [];
  await page.route('https://tile.openstreetmap.org/**', (route) => route.fulfill({
    contentType: 'image/png',
    body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jWZkAAAAASUVORK5CYII=', 'base64'),
  }));
  await page.route('**/api/v1/**', (route) => {
    const headers = { 'Access-Control-Allow-Origin': new URL(page.url()).origin, 'Access-Control-Allow-Credentials': 'true',
      'Access-Control-Allow-Headers': 'authorization,content-type,x-csrf-token,x-requested-with',
      'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers, body: '' });
    const url = new URL(route.request().url());
    const apiPath = url.pathname.replace('/api/v1', '');
    if (route.request().method() !== 'GET') writes.push(apiPath);
    let body: unknown = [];
    if (apiPath === '/auth/me') body = USER;
    if (apiPath === '/tenants') body = fleet.root;
    if (apiPath === '/tenants/accessible') body = { current: HQ, tenants: companyLocations };
    if (apiPath === '/branding/me') body = { displayName: 'Test Corporate', primaryColor: '#e11d48' };
    if (apiPath === '/screens/fleet') body = companyFleet;
    if (apiPath === '/screens') body = [own];
    if (apiPath === '/screens/fleet-pulse') body = { fleet: pulse, locations: {} };
    if (apiPath === '/emergency/readiness/district') body = emptyDistrictReadiness();
    if (apiPath === '/submissions/pending-counts') body = { byTenant: [], total: 0 };
    if (apiPath === '/deployments') body = { deployments: [] };
    // The drawer's playback card reads `capability.*` off this (2026-10-11).
    const playbackScreen = playbackCapabilityScreenId(apiPath);
    if (playbackScreen) body = unknownPlaybackCapability(playbackScreen);
    // …and its interruptions section `summary.*` off this (2026-10-18).
    const eventsScreen = screenEventsScreenId(apiPath);
    if (eventsScreen) body = emptyScreenEvents(eventsScreen);
    return route.fulfill({ status: 200, contentType: 'application/json', headers, body: JSON.stringify(body) });
  });
  await page.route('**/api/build-info', (route) => route.fulfill({ contentType: 'application/json', body: '{}' }));
  await page.addInitScript((user) => {
    localStorage.setItem('edu_cms_eula_accepted_v1.0', '1');
    const b64 = (value: unknown) => btoa(JSON.stringify(value)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
    sessionStorage.setItem('edu_cms_token', `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ sub: user.id, tenantId: user.tenantId, role: user.role, exp: Math.floor(Date.now() / 1000) + 3600 })}.sig`);
    sessionStorage.setItem('edu_cms_user', JSON.stringify(user));
  }, USER);
  await page.setViewportSize({ width, height: width < 768 ? 844 : 1100 });
  await page.goto(`/${HQ}/${path}`, { waitUntil: 'domcontentloaded' });
  return writes;
}

test('corporate sees local and company group cards, details and location map without switching tenants', async ({ page }, info) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const writes = await openCompany(page, 'screens');
  await expect(page.getByRole('button', { name: 'Local screens', exact: true })).toHaveAttribute('aria-pressed', 'true', { timeout: 90_000 });
  const desktop = page.getByTestId('screens-desktop');
  await expect(desktop.getByRole('button', { name: own.name, exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Pair screen', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'All company screens', exact: true }).click();
  await expect(desktop.locator('[data-screen-group="a-group"]')).toContainText('Austin office · Lobby');
  await expect(desktop.locator('[data-screen-group="b-group"]')).toContainText('Boston office · Lobby');
  await expect(page.getByRole('button', { name: 'Pair screen', exact: true })).toBeDisabled();
  await desktop.getByRole('button', { name: 'Austin office screen', exact: true }).click();
  const drawer = page.getByRole('dialog', { name: /Austin office screen/ });
  // Device facts live under Settings → Support tools → Device details and
  // measurements since the drawer redesign (PR #444, 2026-12-11).
  await openDeviceDetails(drawer);
  await expect(drawer.getByText('Test LCD · Test OS', { exact: true })).toBeVisible();
  await expect(drawer.getByText('192.0.2.10', { exact: true })).toBeVisible();
  await expect(drawer.getByRole('link', { name: 'Open live preview' })).toHaveCount(0);
  await drawer.getByRole('button', { name: 'Close details' }).click();
  const filter = page.getByRole('button', { name: 'Filter by location' });
  await filter.click();
  await page.getByRole('checkbox', { name: 'Select Austin office' }).check();
  await expect(desktop.locator('[data-screen-group="b-group"]')).toHaveCount(0);
  await expect(page.getByRole('checkbox')).toHaveCount(5);
  await page.getByRole('checkbox', { name: 'Select Boston office' }).check();
  await expect(desktop.locator('[data-screen-group="b-group"]')).toBeVisible();
  await expect(desktop.getByRole('button', { name: own.name, exact: true })).toHaveCount(0);
  expect(new URL(page.url()).searchParams.getAll('location')).toEqual(['austin', 'boston']);
  await page.getByRole('checkbox', { name: 'All locations', exact: true }).check();
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await page.getByRole('radio', { name: 'Map', exact: true }).click();
  await page.locator('.leaflet-container').waitFor();
  await expect(page.locator('.venueos-locpin-row').filter({ hasText: 'Seattle office' })).toBeVisible();
  await page.locator('.leaflet-tile-loaded').first().waitFor({ timeout: 20_000 });
  await page.locator('[data-testid="location-map-surface"]').screenshot({ path: info.outputPath('company-screen-map.png') });
  await page.locator('.venueos-locpin-row').filter({ hasText: 'Austin office' }).click();
  await page.getByRole('region', { name: 'Austin office screens' }).getByRole('button', { name: 'View location in list' }).click();
  await expect(filter).toHaveText('Austin office');
  await expect(page.getByRole('radio', { name: 'List', exact: true })).toHaveAttribute('aria-checked', 'true');
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await page.screenshot({ path: info.outputPath('company-screen-groups.png') });
  await page.getByRole('button', { name: 'Local screens', exact: true }).click();
  await expect(desktop.getByRole('button', { name: own.name, exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Pair screen', exact: true })).toBeEnabled();
  expect(await page.evaluate(() => JSON.parse(sessionStorage.getItem('edu_cms_user')!).tenantId)).toBe(HQ);
  expect(writes).not.toContain('/tenants/switch');
  expect(errors).toEqual([]);
});

test('dashboard offers all location names and totals link into company Screens', async ({ page }, info) => {
  test.setTimeout(120_000);
  await openCompany(page, 'dashboard');
  const filter = page.getByRole('button', { name: 'Filter offices by name' });
  await expect(filter).toBeVisible({ timeout: 90_000 });
  await filter.click();
  await page.getByRole('checkbox', { name: 'Select Boston office' }).check();
  await expect(page.getByRole('checkbox')).toHaveCount(5);
  await page.getByRole('checkbox', { name: 'Select Austin office' }).check();
  await expect(page.getByRole('button', { name: 'Filter offices', exact: true })).toHaveText('2 locations selected');
  await page.screenshot({ path: info.outputPath('dashboard-location-checkboxes.png') });
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await page.getByRole('tab', { name: 'map', exact: true }).click();
  // The map's live summary replaced the static "Status guide" legend on
  // 2026-10-11 (22e22a9c; the unit test pins the legend gone). It counts the
  // screens of the two offices in scope.
  const summary = page.getByRole('group', { name: 'Live screen summary' });
  await expect(summary).toContainText('2 screens');
  await summary.screenshot({ path: info.outputPath('live-summary.png') });
  await page.getByRole('group', { name: 'Fleet totals' }).getByRole('link', { name: /Screens/ }).click();
  await expect.poll(() => new URL(page.url()).searchParams.getAll('location')).toEqual(['boston', 'austin']);
  await expect(page.getByRole('button', { name: 'All company screens', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('screens-desktop').locator('[data-screen-group="b-group"]')).toBeVisible();
  await expect(page.getByTestId('screens-desktop').locator('[data-screen-group="a-group"]')).toBeVisible();
  await expect(page.getByTestId('screens-desktop').getByRole('button', { name: own.name, exact: true })).toHaveCount(0);
});

for (const width of [390, 320]) {
  test(`41 mobile locations and a full uptime history fit the viewport at ${width}px`, async ({ page }, info) => {
    await openCompany(page, 'dashboard', width, true);
    const uptime = page.getByTestId('uptime-card');
    await expect(uptime.getByRole('img')).toBeVisible();
    await expect(uptime.getByText('Scheduled off', { exact: true })).toBeVisible();
    const table = page.getByRole('table', { name: 'Location health' });
    await expect(table.getByRole('button', { name: /^Details for / })).toHaveCount(41);
    const row = table.getByRole('row').filter({ hasText: 'Boston office' });
    expect((await row.boundingBox())!.height).toBeLessThan(115);
    await expect(row.getByText('Cache', { exact: true })).toBeHidden();
    const overflow = await page.evaluate(() => {
      const main = document.getElementById('main-content');
      return { page: document.documentElement.scrollWidth - window.innerWidth,
        main: main ? main.scrollWidth - main.clientWidth : 0 };
    });
    expect(overflow).toEqual({ page: 0, main: 0 });
    const rect = (await uptime.boundingBox())!;
    expect(rect.x).toBeGreaterThanOrEqual(0);
    expect(rect.x + rect.width).toBeLessThanOrEqual(width);
    await uptime.screenshot({ path: info.outputPath(`uptime-full-history-${width}.png`), animations: 'disabled' });
    await table.screenshot({ path: info.outputPath(`compact-41-locations-${width}.png`), animations: 'disabled' });
  });

  test(`corporate phone retains overview, uptime, every location column and activity at ${width}px`, async ({ page }, info) => {
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await openCompany(page, 'dashboard', width);
    const overview = page.getByRole('region', { name: 'Overview', exact: true });
    await expect(overview.getByRole('heading', { name: 'Overview', exact: true })).toBeVisible();
    await expect(overview.getByRole('heading', { name: 'Uptime', exact: true })).toBeVisible();
    await expect(overview.getByRole('heading', { name: /Today.s Schedule/ })).toBeVisible();
    await expect(overview.getByRole('heading', { name: 'Recent activity', exact: true })).toBeVisible();
    const table = page.getByRole('table', { name: 'Location health' });
    const austin = table.getByRole('row').filter({ hasText: 'Austin office' });
    await expect(austin).toBeVisible();
    expect((await austin.boundingBox())!.height).toBeLessThan(115);
    await austin.getByRole('button', { name: 'Details for Austin office', exact: true }).click();
    for (const label of ['Screens', 'Content', 'Trend', 'Push', 'Cache', 'Emergency', 'Last change']) {
      await expect(austin.getByText(label, { exact: true })).toBeVisible();
    }
    const actions = austin.getByRole('button', { name: 'More actions for Austin office' });
    await actions.click();
    await expect(page.getByRole('group', { name: 'Actions for Austin office' })).toBeVisible();
    await actions.click();
    await table.screenshot({ path: info.outputPath(`corporate-locations-${width}.png`), animations: 'disabled' });
    await page.screenshot({ path: info.outputPath(`corporate-phone-${width}.png`), fullPage: true, animations: 'disabled' });
    await page.getByRole('button', { name: 'Filter offices by name' }).click();
    await page.getByRole('checkbox', { name: 'Select Austin office' }).check();
    await page.getByRole('checkbox', { name: 'Select Boston office' }).check();
    await page.getByRole('button', { name: 'Done', exact: true }).click();
    await expect(table.getByRole('row').filter({ hasText: 'Test Corporate' })).toHaveCount(0);
    await page.getByRole('tab', { name: 'map', exact: true }).click();
    await expect(page.locator('.leaflet-container')).toBeVisible();
    // The live summary that replaced the static "Status guide" (22e22a9c).
    await expect(page.getByRole('group', { name: 'Live screen summary' }).filter({ visible: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    expect(errors).toEqual([]);
  });
}
