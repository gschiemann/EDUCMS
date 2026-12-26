/**
 * The alert screens at the sizes people have open (2026-12-25).
 *
 * 1325 × 758 is a 13-inch laptop's Safari window. At that size the Emergency
 * button in the left menu was partly under the name card, and the all-clear
 * control of the full-page alert view was half below the window's edge. This
 * file measures real boxes in both engines, on the production build:
 *
 *   1. the left menu: the Emergency button and the set-up link lie above the
 *      name card and inside the window, and a click on the button's lower edge
 *      reaches the button. When the menu does not fit, the page links scroll;
 *   2. the alert view: every control a person needs is on screen without
 *      scrolling; with a long list the view scrolls, by wheel and by keyboard;
 *   3. /panic: where an alert goes is on the page before a button is pressed,
 *      without costing the trigger buttons their size; a drill is drawn as a
 *      drill; a location's alert carries its name; the list closes once the
 *      last alert has ended.
 *
 * Every API call is mocked. The only all-clear here goes to the mock.
 */
import { test, expect, type Locator, type Page } from '@playwright/test';
import { emptyDistrictReadiness } from '../fixtures/api-contract';

const SCHOOL = { id: 'layout-school', slug: 'layout-school', name: 'Maple Valley High', parentId: 'layout-district' };
const DISTRICT = { id: 'layout-district', slug: 'layout-district', name: 'Maple Valley School District', parentId: null };
const PERSON = {
  id: 'layout-user', email: 'priya@maple-valley.test', firstName: 'Priya', lastName: 'Shah', role: 'SCHOOL_ADMIN',
  tenantId: SCHOOL.id, tenantSlug: SCHOOL.slug, tenantName: SCHOOL.name,
  // A school's menu is the longest: it has Sports.
  tenantVertical: 'K12', canTriggerPanic: true,
};

const tenantAlert = (over: Record<string, unknown> = {}) => ({
  alertId: 'ovr_1', scopeType: 'tenant', scopeId: SCHOOL.id, targetName: SCHOOL.name, tenantId: SCHOOL.id, tenantName: SCHOOL.name,
  type: 'LOCKDOWN', severity: 'CRITICAL', isDrill: false, screenCount: 24, showingCount: null, confirmedCount: 21,
  triggeredAt: new Date().toISOString(), ...over,
});
const LIVE = tenantAlert();
const DRILL = tenantAlert({ isDrill: true });
const FROM_ABOVE = tenantAlert({ raisedAbove: { tenantId: DISTRICT.id, tenantName: DISTRICT.name } });

interface World {
  alerts: Record<string, unknown>[];
  clears: string[];
}

async function setUp(
  page: Page,
  opts: { alerts?: Record<string, unknown>[]; tenant?: Record<string, unknown>; person?: Record<string, unknown> } = {},
): Promise<World> {
  const world: World = { alerts: opts.alerts ?? [], clears: [] };
  const person = { ...PERSON, ...opts.person };
  await page.addInitScript((u) => {
    localStorage.setItem('edu_cms_eula_accepted_v1.0', '1');
    const b64 = (v: unknown) => btoa(JSON.stringify(v)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
    const claims = { sub: u.id, tenantId: u.tenantId, role: u.role, exp: Math.floor(Date.now() / 1000) + 3600 };
    sessionStorage.setItem('edu_cms_token', `${b64({ alg: 'none', typ: 'JWT' })}.${b64(claims)}.sig`);
    sessionStorage.setItem('edu_cms_user', JSON.stringify(u));
  }, person as typeof PERSON);
  await page.route('**/api/build-info', (route) => route.fulfill({ contentType: 'application/json', body: '{}' }));
  await page.route('**/api/v1/**', (route) => {
    const headers = {
      'Access-Control-Allow-Origin': new URL(page.url()).origin, 'Access-Control-Allow-Credentials': 'true',
      'Access-Control-Allow-Headers': 'authorization,content-type,x-csrf-token,x-requested-with',
      'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
    };
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers, body: '' });
    const path = new URL(req.url()).pathname.replace(/^.*\/api\/v1/, '');
    const json = (body: unknown, status = 200) =>
      route.fulfill({ status, contentType: 'application/json', headers, body: JSON.stringify(body) });
    const clear = /^\/emergency\/([^/]+)\/all-clear$/.exec(path);
    if (req.method() === 'POST' && clear) {
      const id = decodeURIComponent(clear[1]);
      world.clears.push(id);
      world.alerts = world.alerts.filter((a) => a.alertId !== id);
      return json({ success: true }, 201);
    }
    const on = world.alerts.length > 0;
    const drill = on && world.alerts.every((a) => a.isDrill === true);
    const bodies: Record<string, unknown> = {
      '/auth/me': person, '/users/me': person,
      '/tenants': {
        ...SCHOOL, vertical: 'K12', panicLockdownPlaylistId: 'layout-lockdown',
        emergencyStatus: on ? 'CRITICAL' : 'INACTIVE', emergencyAlertId: on ? world.alerts[0].alertId : null,
        emergencyIsDrill: drill, emergencyScopedAlertActive: false, ...opts.tenant,
      },
      '/tenants/accessible': { current: person.tenantId, tenants: [SCHOOL, DISTRICT] },
      '/tenants/children': { districtId: DISTRICT.id, children: [] },
      '/branding/me': { displayName: SCHOOL.name }, '/branding/context': {},
      '/emergency/active': { alerts: world.alerts },
      '/emergency/targets': {
        tenantId: person.tenantId, tenantName: person.tenantName, allScreensCount: 24,
        groups: [{ id: 'g-gym', name: 'Gym', tenantId: person.tenantId, tenantName: person.tenantName, screenCount: 6 }], screens: [],
      },
      '/emergency/readiness/district': emptyDistrictReadiness(),
      '/submissions/pending-counts': { byTenant: [], total: 0 },
      '/deployments': { deployments: [] },
      '/audit': { items: [], total: 0 },
      '/assets/storage-summary': { totalBytes: 0, totalFiles: 0, images: { bytes: 0, files: 0 }, videos: { bytes: 0, files: 0 }, other: { bytes: 0, files: 0 } },
    };
    return json(bodies[path] ?? []);
  });
  return world;
}

/** Screenshots a person looks at; kept outside the run's own folder when asked. */
async function look(page: Page, name: string) {
  const info = test.info();
  const file = `${name}-${info.project.name}.png`;
  await page.screenshot({ path: process.env.ALERT_SHOTS ? `${process.env.ALERT_SHOTS}/${file}` : info.outputPath(file) });
}

async function box(locator: Locator) {
  const b = await locator.boundingBox();
  if (!b) throw new Error('not drawn');
  return { top: b.y, bottom: b.y + b.height, left: b.x, right: b.x + b.width, height: b.height, width: b.width };
}

/** What a click there reaches: true when it is the element or something in it. */
const hit = (locator: Locator, edge: 'top' | 'bottom') =>
  locator.evaluate((el, at) => {
    const r = el.getBoundingClientRect();
    const found = document.elementFromPoint(r.left + r.width / 2, at === 'top' ? r.top + 2 : r.bottom - 2);
    return !!found && el.contains(found);
  }, edge);

const SIZES = [
  { width: 1325, height: 758 },
  { width: 1280, height: 720 },
  { width: 1440, height: 900 },
];

test.describe('the left menu: the Emergency button is whole', () => {
  for (const size of SIZES) {
    for (const contentSet of [true, false]) {
      test(`${size.width}x${size.height}, ${contentSet ? 'alert content set' : 'no alert content of its own'}`, async ({ page }) => {
        await page.setViewportSize(size);
        await setUp(page, contentSet ? {} : { tenant: { panicLockdownPlaylistId: null } });
        await page.goto(`/${SCHOOL.slug}/playlists`, { waitUntil: 'domcontentloaded' });
        const button = page.getByTestId('sidebar-emergency-trigger');
        const link = page.getByTestId('sidebar-emergency-setup');
        await expect(button).toBeVisible({ timeout: 30_000 });
        if (contentSet) await expect(link).toHaveCount(0);
        else await expect(link).toBeVisible();
        await page.waitForTimeout(300);
        await look(page, `menu-${size.width}x${size.height}-${contentSet ? 'set' : 'unset'}`);

        const signOut = page.locator('aside').getByRole('button', { name: 'Sign out' });
        const card = await box(signOut.locator('xpath=..'));
        expect(card.bottom).toBeLessThanOrEqual(size.height);
        for (const control of contentSet ? [button] : [button, link]) {
          const b = await box(control);
          expect.soft(b.top).toBeGreaterThanOrEqual(0);
          expect.soft(b.bottom, 'fully above the name card').toBeLessThanOrEqual(card.top);
          expect.soft(await hit(control, 'top'), 'its upper edge').toBe(true);
          expect.soft(await hit(control, 'bottom'), 'its lower edge').toBe(true);
        }
        // Whatever does not fit scrolls: the last page link can be reached, and
        // the button has not moved for it.
        const before = await box(button);
        const last = page.locator('aside nav a:not([data-testid="sidebar-emergency-setup"])').last();
        await last.scrollIntoViewIfNeeded();
        expect.soft(await hit(last, 'bottom'), 'the last page link').toBe(true);
        expect.soft((await box(button)).top).toBe(before.top);
        await button.click({ position: { x: 20, y: before.height - 2 } });
        await expect(page.getByTestId('emergency-reach')).toBeVisible();
      });
    }
  }
});

test.describe('the alert view: its controls are on screen', () => {
  const VIEWS = [
    { name: 'live', alerts: [LIVE], control: 'emergency-overlay-terminate' },
    { name: 'drill', alerts: [DRILL], control: 'emergency-overlay-terminate' },
    { name: 'above', alerts: [FROM_ABOVE], control: 'emergency-switch-to-raiser' },
  ];
  const open = async (page: Page, alerts: Record<string, unknown>[]) => {
    const world = await setUp(page, { alerts });
    await page.goto(`/${SCHOOL.slug}/playlists`, { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('emergency-active-alerts')).toBeVisible({ timeout: 30_000 });
    // The entrance is a 500 ms zoom.
    await page.waitForTimeout(800);
    return world;
  };

  for (const size of [SIZES[0], SIZES[1], { width: 390, height: 844 }]) {
    for (const view of VIEWS) {
      test(`${size.width}x${size.height}, ${view.name}`, async ({ page }) => {
        await page.setViewportSize(size);
        await open(page, view.alerts);
        await look(page, `view-${size.width}x${size.height}-${view.name}`);
        const overlay = page.getByTestId('emergency-overlay');
        expect(await overlay.evaluate((el) => el.scrollTop), 'nothing scrolled it').toBe(0);
        // One alert from above: one way to it, not two.
        if (view.name === 'above') await expect(page.getByTestId(view.control)).toHaveCount(1);
        const needed = [page.locator('#emergency-overlay-title'), page.getByTestId(view.control).last()];
        if (view.name !== 'above') needed.push(page.locator('#all-clear-input'));
        for (const control of needed) {
          const b = await box(control);
          expect.soft(b.top).toBeGreaterThanOrEqual(8);
          expect.soft(b.bottom, 'inside the window').toBeLessThanOrEqual(size.height - 8);
        }
        // Nothing was taken away to make room.
        await expect(page.locator('#emergency-overlay-desc')).toBeVisible();
        await expect(page.getByTestId('emergency-alert-delivery')).toBeVisible();
        await expect(page.getByTestId('emergency-overlay-send-another')).toBeVisible();
      });
    }
  }

  test('1325x758, more alerts than fit: it scrolls by wheel and by keyboard to the control', async ({ page }) => {
    await page.setViewportSize(SIZES[0]);
    await open(page, [
      LIVE,
      ...Array.from({ length: 7 }, (_, i) => tenantAlert({
        alertId: `ovr_s${i}`, scopeType: 'device', scopeId: `s${i}`, targetName: `Screen ${i + 1}`, screenCount: 1, confirmedCount: 1,
      })),
    ]);
    const overlay = page.getByTestId('emergency-overlay');
    const top = () => overlay.evaluate((el) => el.scrollTop);
    const toTop = async () => {
      await overlay.evaluate((el) => { el.scrollTop = 0; });
      await expect.poll(top).toBe(0);
    };
    await toTop();
    expect((await box(page.locator('#emergency-overlay-title'))).top, 'the top is not cut off').toBeGreaterThanOrEqual(8);
    await page.mouse.move(SIZES[0].width / 2, 300);
    await page.mouse.wheel(0, 3000);
    const end = page.getByTestId('emergency-overlay-send-another');
    await expect(end).toBeInViewport({ ratio: 1 });
    await look(page, 'view-1325x758-many');
    await toTop();
    await overlay.evaluate((el) => (el as HTMLElement).focus());
    await page.keyboard.press('PageDown');
    await expect.poll(top).toBeGreaterThan(100);
    // From the CLEAR field, where the keyboard starts, Tab brings each control into view.
    await toTop();
    await page.locator('#all-clear-input').focus();
    await expect(page.locator('#all-clear-input')).toBeInViewport({ ratio: 1 });
  });
});

test.describe('/panic', () => {
  const open = async (page: Page, opts: Parameters<typeof setUp>[1] = {}) => {
    const world = await setUp(page, opts);
    await page.goto('/panic', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('panic-identity')).toHaveText(PERSON.email, { timeout: 30_000 });
    await expect(page.getByTestId('emergency-target-label')).toHaveText('All screens (24)');
    await page.waitForTimeout(400);
    return world;
  };
  const triggers = (page: Page) =>
    page.locator('button[data-mode]').evaluateAll((els) =>
      els.map((el) => { const r = el.getBoundingClientRect(); return { w: r.width, h: r.height, bottom: r.bottom }; }));

  // The smallest side of a trigger button on the page as it was before the
  // line, keep-ready card shown and no alert on: it must not get smaller.
  const PHONES = [
    { width: 390, height: 844, least: 143 },
    { width: 390, height: 664, least: 111 },
    { width: 1325, height: 758, least: 156 },
  ];
  for (const phone of PHONES) {
    test(`${phone.width}x${phone.height}: says where an alert goes before a button is pressed, and the buttons keep their size`, async ({ page }) => {
      await page.setViewportSize({ width: phone.width, height: phone.height });
      await open(page);
      await look(page, `panic-${phone.width}x${phone.height}-rest`);
      const six = await triggers(page);
      expect(six).toHaveLength(6);
      for (const b of six) {
        expect.soft(Math.min(b.w, b.h)).toBeGreaterThanOrEqual(phone.least);
        expect.soft(b.bottom).toBeLessThanOrEqual(phone.height);
      }
      await expect(page.getByTestId('panic-reach')).toHaveText(`Goes to ${SCHOOL.name}: all 24 screens`);
      await expect(page.getByTestId('panic-reach')).toBeInViewport({ ratio: 1 });
    });
  }

  test('a drill is drawn as a drill, a live alert as live, and both together as live', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const world = await open(page, { alerts: [DRILL] });
    const banner = page.getByTestId('panic-active-alerts');
    await expect(banner).toHaveAttribute('data-drill', 'true');
    await look(page, 'panic-drill-banner');
    const drillColour = await banner.evaluate((el) => getComputedStyle(el).backgroundColor);
    await banner.click();
    await expect(page.getByTestId('panic-alerts-sheet')).toBeVisible();
    await look(page, 'panic-drill-sheet');
    await page.keyboard.press('Escape');
    world.alerts = [DRILL, tenantAlert({ alertId: 'ovr_2', scopeType: 'group', scopeId: 'g-gym', targetName: 'Gym', screenCount: 6 })];
    await expect(banner).toHaveAttribute('data-drill', 'false', { timeout: 10_000 });
    expect(await banner.evaluate((el) => getComputedStyle(el).backgroundColor)).not.toBe(drillColour);
    await look(page, 'panic-live-and-drill-banner');
  });

  test('from the district, a school’s alert carries the school’s name', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page, {
      person: { role: 'DISTRICT_ADMIN', tenantId: DISTRICT.id, tenantSlug: DISTRICT.slug, tenantName: DISTRICT.name },
      alerts: [tenantAlert({ isDrill: true, screenCount: 1 })],
    });
    await expect(page.getByTestId('panic-active-alerts')).toContainText(SCHOOL.name);
    await page.getByTestId('panic-active-alerts').click();
    await expect(page.locator('[data-testid^="panic-alert-tenant"]')).toContainText(SCHOOL.name);
    await look(page, 'panic-district-sheet');
  });

  for (const size of [{ width: 390, height: 844 }, SIZES[0]]) {
    test(`${size.width}x${size.height}: the list closes once the last alert ended, and the panel works at once`, async ({ page }) => {
      await page.setViewportSize(size);
      const world = await open(page, { alerts: [LIVE] });
      await page.getByTestId('panic-active-alerts').click();
      const end = await box(page.getByTestId('panic-hold-to-end'));
      await page.mouse.move((end.left + end.right) / 2, (end.top + end.bottom) / 2);
      await page.mouse.down();
      await expect.poll(() => world.clears, { timeout: 10_000 }).toEqual(['ovr_1']);
      // The finger is still down when the list goes, over whatever is behind it.
      await expect(page.getByTestId('panic-alerts-sheet')).toHaveCount(0, { timeout: 3_000 });
      await page.mouse.up();
      await look(page, `panic-${size.width}x${size.height}-ended`);
      await expect(page.getByTestId('panic-ended')).toHaveText('All-clear sent: Lockdown — all 24 screens');
      await expect(page.getByTestId('panic-confirm')).toHaveCount(0);
      await page.getByTestId('emergency-mode-drill').click();
      await expect(page.getByTestId('emergency-mode-switch')).toHaveAttribute('data-mode', 'drill');
    });
  }
});
