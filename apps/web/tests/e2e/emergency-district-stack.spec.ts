/**
 * District and school alerts stack (2026-12-02), on the built dashboard in a
 * real browser — Chromium and WebKit.
 *
 * A district alert no longer replaces a school's own alert: the school keeps
 * it underneath and gets it back when the district's ends
 * (apps/api/src/emergency/tenant-alert-stack.ts). The dashboard says so:
 *
 *   1. A district operator about to send to All screens sees, in the confirm
 *      step, every location below that holds its own alert (a drill marked as
 *      one) and what will happen to it; the note changes with LIVE / DRILL,
 *      and the request the modal sends is exactly the one it always sent.
 *   2. A school operator whose own alert is held under the district's sees it
 *      listed (so it can be ended) and labelled as not on the screens, and
 *      ending it names exactly that alert.
 *
 * Every API call is mocked and both server actions are answered here (the
 * technique of emergency-confirm-input.spec.ts). Only drills are sent, and
 * only to this file's own interception.
 */
import { test, expect, type Page, type Request, type Route } from '@playwright/test';
import {
  emptyDistrictReadiness,
  emptyScreenEvents,
  playbackCapabilityScreenId,
  screenEventsScreenId,
  unknownPlaybackCapability,
} from '../fixtures/api-contract';

const DISTRICT = 'stack-e2e-district';
const SCHOOL = 'stack-e2e-lincoln';

type ActionArgs = Record<string, unknown>;
interface World {
  triggers: ActionArgs[];
  clears: ActionArgs[];
}

const now = () => new Date().toISOString();
const tenantAlert = (over: Record<string, unknown>) => ({
  scopeType: 'tenant', severity: 'CRITICAL', showingCount: null, triggeredAt: now(), ...over,
});

interface Setup {
  tenantId: string;
  name: string;
  role: string;
  /** What GET /tenants says about the operator's own tenant. */
  ownState: { emergencyStatus: string; emergencyAlertId: string | null; emergencyIsDrill: boolean };
  /** GET /emergency/active, as the server answers it. */
  active: { alerts: unknown[]; alertStack?: 'on' | 'off' };
}

async function setUp(page: Page, s: Setup): Promise<World> {
  const world: World = { triggers: [], clears: [] };
  const user = { id: `${s.tenantId}-user`, email: `${s.tenantId}-operator`, role: s.role, tenantId: s.tenantId };
  const location = { id: s.tenantId, slug: s.tenantId, name: s.name, latitude: 39.74, longitude: -104.99 };
  const screen = {
    id: `${s.tenantId}-screen`, name: 'Office screen', tenantId: s.tenantId, status: 'ONLINE', sourceTenant: location,
    screenGroupId: null, screenGroup: null, hardwareModel: 'Test LCD', resolution: '1920x1080', osInfo: 'Test OS',
    ipAddress: '192.0.2.30', lastPingAt: now(), renderHealth: 'OK', renderStale: false,
    lastRenderedAt: now(), lastRenderedHash: 'idle:no-content',
    effectiveLatitude: location.latitude, effectiveLongitude: location.longitude, geoSource: 'tenant',
  };
  const fleet = {
    root: { ...location, vertical: 'K12' }, locations: [location], screens: [screen],
    stats: { total: 1, online: 1, offline: 0, locationCount: 1 },
    operations: { groups: [], schedules: [], playlists: [] },
  };

  await page.addInitScript((u) => {
    localStorage.setItem('edu_cms_eula_accepted_v1.0', '1');
    const b64 = (value: unknown) => btoa(JSON.stringify(value)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
    sessionStorage.setItem('edu_cms_token', `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ sub: u.id, tenantId: u.tenantId, role: u.role, exp: Math.floor(Date.now() / 1000) + 3600 })}.sig`);
    sessionStorage.setItem('edu_cms_user', JSON.stringify(u));
  }, user);

  await page.route('https://tile.openstreetmap.org/**', (route) => route.fulfill({
    contentType: 'image/png',
    body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jWZkAAAAASUVORK5CYII=', 'base64'),
  }));
  await page.route('**/api/build-info', (route) => route.fulfill({ contentType: 'application/json', body: '{}' }));
  await page.route('**/api/v1/**', (route) => {
    const headers = { 'Access-Control-Allow-Origin': new URL(page.url()).origin, 'Access-Control-Allow-Credentials': 'true',
      'Access-Control-Allow-Headers': 'authorization,content-type,x-csrf-token,x-requested-with',
      'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers, body: '' });
    const apiPath = new URL(route.request().url()).pathname.replace(/^.*\/api\/v1/, '');
    let body: unknown = [];
    if (apiPath === '/auth/me' || apiPath === '/users/me') body = user;
    if (apiPath === '/tenants') {
      body = {
        ...fleet.root,
        // An alert playlist is configured, so the chrome shows the trigger.
        panicLockdownPlaylistId: `${s.tenantId}-lockdown-playlist`,
        ...s.ownState,
        emergencyScopedAlertActive: false,
      };
    }
    if (apiPath === '/tenants/accessible') body = { current: s.tenantId, tenants: [location] };
    if (apiPath === '/branding/me') body = { displayName: location.name };
    if (apiPath === '/screens/fleet') body = fleet;
    if (apiPath === '/screens') body = [screen];
    if (apiPath === '/screens/fleet-pulse') body = { fleet: [], locations: {} };
    if (apiPath === '/emergency/readiness/district') body = emptyDistrictReadiness();
    if (apiPath === '/emergency/targets') body = { tenantId: s.tenantId, tenantName: location.name, allScreensCount: 40, groups: [], screens: [] };
    if (apiPath === '/emergency/active') body = s.active;
    if (apiPath === '/submissions/pending-counts') body = { byTenant: [], total: 0 };
    if (apiPath === '/deployments') body = { deployments: [] };
    const playbackScreen = playbackCapabilityScreenId(apiPath);
    if (playbackScreen) body = unknownPlaybackCapability(playbackScreen);
    const eventsScreen = screenEventsScreenId(apiPath);
    if (eventsScreen) body = emptyScreenEvents(eventsScreen);
    return route.fulfill({ status: 200, contentType: 'application/json', headers, body: JSON.stringify(body) });
  });

  // The two server actions (trigger, all-clear), answered here with a minimal
  // React Flight payload. Only a drill is accepted.
  await page.route(
    (url) => url.pathname.startsWith(`/${s.tenantId}/`),
    async (route: Route) => {
      const req = route.request();
      if (req.method() !== 'POST' || !req.headers()['next-action']) return route.continue();
      const payload = (JSON.parse(req.postData() || '[]') as ActionArgs[])[0] ?? {};
      let result: unknown;
      if (typeof payload.type === 'string') {
        world.triggers.push(payload);
        result = payload.isDrill === true
          ? { success: true, overrideId: 'ovr_district_drill_e2e' }
          : { success: false, error: 'e2e: only a drill may be sent from this spec' };
      } else {
        world.clears.push(payload);
        result = payload.isDrill === true
          ? { success: true }
          : { success: false, error: 'e2e: only a drill may be ended from this spec' };
      }
      return route.fulfill({
        status: 200,
        headers: { 'content-type': 'text/x-component' },
        body: `0:${JSON.stringify({ a: result, f: '' })}\n`,
      });
    },
  );
  return world;
}

const isActionPost = (request: Request) => request.method() === 'POST' && request.headers()['next-action'] !== undefined;

test.describe('district and school alerts stack — what the dashboard says', () => {
  test('a district operator sees, before sending, each location below with its own alert; the request is unchanged', async ({ page }) => {
    test.setTimeout(180_000);
    await page.setViewportSize({ width: 1440, height: 1000 });
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    const world = await setUp(page, {
      tenantId: DISTRICT,
      name: 'Stack Test District',
      role: 'DISTRICT_ADMIN',
      ownState: { emergencyStatus: 'INACTIVE', emergencyAlertId: null, emergencyIsDrill: false },
      active: {
        alertStack: 'on',
        alerts: [
          tenantAlert({ alertId: 'ovr_lincoln_hold', scopeId: SCHOOL, targetName: 'Lincoln High', tenantId: SCHOOL, tenantName: 'Lincoln High', type: 'HOLD', screenCount: 6, onGlass: true }),
          tenantAlert({ alertId: 'ovr_adams_drill', scopeId: 'stack-e2e-adams', targetName: 'Adams Middle', tenantId: 'stack-e2e-adams', tenantName: 'Adams Middle', type: 'EVACUATE', isDrill: true, screenCount: 4, onGlass: true }),
        ],
      },
    });
    await page.goto(`/${DISTRICT}/screens`, { waitUntil: 'domcontentloaded' });
    const trigger = page.getByRole('button', { name: 'Emergency', exact: true });
    await expect(trigger).toBeVisible({ timeout: 90_000 });
    await trigger.click();

    // ── LIVE: both named, each keeps its own; a school's drill ends ──
    await page.getByRole('button', { name: /^Lockdown/ }).click();
    const note = page.getByTestId('emergency-confirm-other-alerts');
    await expect(note).toBeVisible({ timeout: 15_000 });
    await expect(note).toContainText('2 locations below yours have their own alerts up:');
    await expect(page.getByTestId('emergency-confirm-other-alert')).toHaveText([
      'Adams Middle: Fire / Evacuate (drill)',
      'Lincoln High: Hold',
    ]);
    await expect(note).toContainText('Each keeps its own alert.');
    await expect(note).toContainText('A drill running at one of these locations ends when you send this live alert.');
    // Nothing live is sent from this spec: switch to DRILL.

    // ── DRILL: a live alert is up below, so the server will refuse a drill ──
    await page.getByTestId('emergency-mode-drill').click();
    await expect(page.getByTestId('emergency-mode-switch')).toHaveAttribute('data-mode', 'drill');
    await page.getByRole('button', { name: /^Lockdown/ }).click();
    await expect(note).toBeVisible();
    await expect(note).toContainText('A drill is not sent while a live alert is up anywhere in your organization.');

    // Words only: the drill goes out with exactly the arguments it always had.
    await page.getByPlaceholder('LOCKDOWN', { exact: true }).fill('LOCKDOWN');
    const sent = page.waitForRequest(isActionPost, { timeout: 15_000 });
    await page.getByTestId('emergency-fire').click();
    await sent;
    await expect.poll(() => world.triggers.length).toBe(1);
    expect(world.triggers[0]).toEqual({
      schoolId: DISTRICT,
      type: 'lockdown',
      triggeredBy: `${DISTRICT}-user`,
      token: expect.any(String),
      isDrill: true,
    });
    expect(errors).toEqual([]);
  });

  test('a school operator sees its own drill held under the district drill, labelled as not on the screens, and ends exactly it', async ({ page }) => {
    test.setTimeout(180_000);
    await page.setViewportSize({ width: 1440, height: 1000 });
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    const world = await setUp(page, {
      tenantId: SCHOOL,
      name: 'Lincoln High',
      role: 'SCHOOL_ADMIN',
      // The school's screens show the district's LOCKDOWN drill.
      ownState: { emergencyStatus: 'CRITICAL', emergencyAlertId: 'ovr_district_lockdown_drill', emergencyIsDrill: true },
      active: {
        alertStack: 'on',
        alerts: [
          tenantAlert({ alertId: 'ovr_district_lockdown_drill', scopeId: SCHOOL, targetName: 'Lincoln High', tenantId: SCHOOL, tenantName: 'Lincoln High', type: 'LOCKDOWN', isDrill: true, screenCount: 6, onGlass: true }),
          tenantAlert({ alertId: 'ovr_lincoln_hold_drill', scopeId: SCHOOL, targetName: 'Lincoln High', tenantId: SCHOOL, tenantName: 'Lincoln High', type: 'HOLD', isDrill: true, screenCount: 6, onGlass: false }),
        ],
      },
    });
    await page.goto(`/${SCHOOL}/screens`, { waitUntil: 'domcontentloaded' });
    const overlay = page.getByTestId('emergency-overlay');
    await expect(overlay).toBeVisible({ timeout: 90_000 });
    const list = page.getByTestId('emergency-active-alerts');
    await expect(list).toBeVisible({ timeout: 15_000 });
    const items = list.getByRole('button');
    await expect(items).toHaveCount(2);
    await expect(items.nth(0)).toContainText('Drill: Lockdown — Lincoln High, 6 screens');
    await expect(items.nth(0)).not.toContainText('not on screens');
    await expect(items.nth(1)).toContainText('Drill: Hold — Lincoln High, 6 screens · held under a higher alert, not on screens');

    // End exactly the held HOLD drill.
    await items.nth(1).click();
    await expect(items.nth(1)).toHaveAttribute('aria-pressed', 'true');
    await page.locator('#all-clear-input').fill('CLEAR');
    const sent = page.waitForRequest(isActionPost, { timeout: 15_000 });
    await page.getByTestId('emergency-overlay-terminate').click();
    await sent;
    await expect.poll(() => world.clears.length).toBe(1);
    expect(world.clears[0]).toMatchObject({
      schoolId: SCHOOL,
      overrideId: 'ovr_lincoln_hold_drill',
      isDrill: true,
    });
    expect(errors).toEqual([]);
  });
});
