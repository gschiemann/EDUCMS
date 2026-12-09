/**
 * The alert triggers by keyboard alone, and for assistive tech, in a real
 * browser (2026-12-02). Chromium and WebKit.
 *
 * Desktop trigger window (the sidebar's "Emergency"):
 *   1. staff an administrator gave alert authority see the trigger, and a
 *      school that set up only one type (Hold, or only a portrait board)
 *      gets the trigger, not "Set up alerts";
 *   2. it opens from the keyboard as a modal dialog with focus inside; Tab
 *      never leaves it; Escape closes it and focus returns to the trigger;
 *   3. the alert types show a visible focus outline and say which one is
 *      chosen (aria-pressed);
 *   4. a word typed for a DRILL is emptied when the mode switches to LIVE —
 *      the LIVE button is never left armed — and in DRILL the field's label
 *      names Start Drill;
 *   5. the whole drill goes out from the keyboard, once; and "Send another
 *      alert" is spoken after its window closes (the overlay's live region).
 *
 * /panic:
 *   6. pinch-zoom is allowed; the hold buttons keep `touch-action: none`;
 *   7. a keyboard focus outline is visible, and Space held for 3 s sends;
 *   8. a click with no press of its own (what a screen reader, switch or
 *      voice control sends) arms a confirmation that names the drill; its
 *      Confirm does nothing for 3 s, then sends exactly once; a short mouse
 *      click still sends nothing and opens nothing;
 *   9. the all-clear has the same second way in.
 *
 * Only a DRILL is ever sent, and only to this file's own interception: every
 * API call is mocked, and the trigger and the all-clear — POSTed from the
 * browser straight to the API since 2026-12-05 — are answered here (the
 * technique of emergency-confirm-input.spec.ts and emergency-targeting.spec.ts).
 */
import { test, expect, type Locator, type Page, type Request } from '@playwright/test';
import {
  emptyDistrictReadiness,
  emptyScreenEvents,
  playbackCapabilityScreenId,
  screenEventsScreenId,
  unknownPlaybackCapability,
} from '../fixtures/api-contract';

const HQ = 'trigger-keyboard-hq';
const DELEGATED = { id: 'kb-staff', email: 'kb-staff', role: 'CONTRIBUTOR', tenantId: HQ, canTriggerPanic: true };
const ADMIN = { id: 'kb-admin', email: 'kb-admin', role: 'SCHOOL_ADMIN', tenantId: HQ, canTriggerPanic: false };
const location = { id: HQ, slug: HQ, name: 'Keyboard Test School', latitude: 39.74, longitude: -104.99 };
const screenRow = {
  id: 'kb-screen', name: 'Lobby screen', tenantId: HQ, status: 'ONLINE', sourceTenant: location,
  screenGroupId: null, screenGroup: null, hardwareModel: 'Test LCD', resolution: '1920x1080', osInfo: 'Test OS',
  ipAddress: '192.0.2.10', lastPingAt: new Date().toISOString(), renderHealth: 'OK', renderStale: false,
  lastRenderedAt: new Date().toISOString(), lastRenderedHash: 'idle:no-content',
  effectiveLatitude: location.latitude, effectiveLongitude: location.longitude, geoSource: 'tenant',
};
const fleet = {
  root: { ...location, vertical: 'K12' }, locations: [location], screens: [screenRow],
  stats: { total: 1, online: 1, offline: 0, locationCount: 1 },
  operations: { groups: [], schedules: [], playlists: [] },
};
const drillAlert = (type: string, alertId: string) => ({
  alertId, scopeType: 'tenant', scopeId: HQ, targetName: location.name, tenantId: HQ,
  tenantName: location.name, type, severity: 'CRITICAL', screenCount: 1, showingCount: 1,
  triggeredAt: new Date().toISOString(), isDrill: true,
});

/** One emergency POST as the API received it. */
interface Sent {
  auth: string | undefined;
  body: Record<string, any>;
  /** All-clears only: the id in `/emergency/<id>/all-clear`. */
  overrideId?: string;
}
interface World {
  active: ReturnType<typeof drillAlert>[];
  triggers: Sent[];
  clears: Sent[];
}

/** Answer the trigger and the all-clear as the API would; only a drill is ever accepted. */
async function routeEmergencySends(page: Page, world: World) {
  await page.route('**/api/v1/emergency/**', async (route) => {
    const req = route.request();
    const apiPath = new URL(req.url()).pathname.replace(/^.*\/api\/v1/, '');
    const clear = /^\/emergency\/([^/]+)\/all-clear$/.exec(apiPath);
    if (req.method() !== 'POST' || (apiPath !== '/emergency/trigger' && !clear)) return route.fallback();
    let origin = '*';
    try {
      origin = new URL(page.url()).origin;
    } catch {
      /* no page yet */
    }
    const json = (status: number, value: unknown) =>
      route.fulfill({
        status,
        contentType: 'application/json',
        headers: { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Credentials': 'true' },
        body: JSON.stringify(value),
      });
    const sent: Sent = { auth: req.headers()['authorization'], body: JSON.parse(req.postData() || '{}') };
    if (clear) {
      world.clears.push({ ...sent, overrideId: decodeURIComponent(clear[1]) });
      world.active = [];
      return json(201, { success: true });
    }
    world.triggers.push(sent);
    if (sent.body?.overridePayload?.isDrill !== true) return json(403, { message: 'e2e: only a drill may be sent from this spec' });
    const id = `ovr_kb_${world.triggers.length}`;
    world.active = [drillAlert(String(sent.body.overridePayload.type).toUpperCase(), id)];
    return json(201, { success: true, overrideId: id });
  });
}

async function setUpDashboard(page: Page, user: Record<string, unknown>, tenantContent: Record<string, string>): Promise<World> {
  const world: World = { active: [], triggers: [], clears: [] };
  await page.addInitScript((u) => {
    localStorage.setItem('edu_cms_eula_accepted_v1.0', '1');
    const b64 = (value: unknown) => btoa(JSON.stringify(value)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
    const usr = u as { id: string; tenantId: string; role: string };
    sessionStorage.setItem('edu_cms_token', `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ sub: usr.id, tenantId: usr.tenantId, role: usr.role, exp: Math.floor(Date.now() / 1000) + 3600 })}.sig`);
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
    const live = world.active[0];
    let body: unknown = [];
    if (apiPath === '/auth/me' || apiPath === '/users/me') body = user;
    if (apiPath === '/tenants') {
      body = {
        ...fleet.root,
        ...tenantContent,
        emergencyStatus: live ? 'CRITICAL' : 'INACTIVE',
        emergencyAlertId: live ? live.alertId : null,
        emergencyIsDrill: !!live,
        emergencyScopedAlertActive: false,
      };
    }
    if (apiPath === '/tenants/accessible') body = { current: HQ, tenants: [location] };
    if (apiPath === '/branding/me') body = { displayName: location.name };
    if (apiPath === '/screens/fleet') body = fleet;
    if (apiPath === '/screens') body = [screenRow];
    if (apiPath === '/screens/fleet-pulse') body = { fleet: [], locations: {} };
    if (apiPath === '/emergency/readiness/district') body = emptyDistrictReadiness();
    if (apiPath === '/emergency/targets') body = { tenantId: HQ, tenantName: location.name, allScreensCount: 1, groups: [], screens: [] };
    if (apiPath === '/emergency/active') body = { alerts: world.active };
    if (apiPath === '/submissions/pending-counts') body = { byTenant: [], total: 0 };
    if (apiPath === '/deployments') body = { deployments: [] };
    const playbackScreen = playbackCapabilityScreenId(apiPath);
    if (playbackScreen) body = unknownPlaybackCapability(playbackScreen);
    const eventsScreen = screenEventsScreenId(apiPath);
    if (eventsScreen) body = emptyScreenEvents(eventsScreen);
    return route.fulfill({ status: 200, contentType: 'application/json', headers, body: JSON.stringify(body) });
  });
  await routeEmergencySends(page, world);
  return world;
}

async function setUpPanic(page: Page, world: World = { active: [], triggers: [], clears: [] }): Promise<World> {
  const user = { id: 'kb-staff', email: 'kb-staff', role: 'CONTRIBUTOR', tenantId: HQ, canTriggerPanic: true };
  await page.addInitScript((u) => {
    sessionStorage.setItem('edu_cms_token', 'e2e-token');
    sessionStorage.setItem('edu_cms_user', u as string);
  }, JSON.stringify(user));
  await page.route('**/api/v1/**', async (route) => {
    const path = new URL(route.request().url()).pathname.replace(/^.*\/api\/v1/, '');
    const json = (body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
    if (path === '/users/me') return json(user);
    if (path === '/emergency/targets') return json({ tenantId: HQ, tenantName: location.name, allScreensCount: 24, groups: [], screens: [] });
    if (path === '/emergency/active') return json({ alerts: world.active });
    return json(path.endsWith('s') ? [] : {});
  });
  await routeEmergencySends(page, world);
  return world;
}

/** A POST of the trigger or the all-clear to the API — or of any Server Action. */
const isEmergencySend = (request: Request) =>
  request.method() === 'POST' &&
  (/\/api\/v1\/emergency\/(trigger|[^/]+\/all-clear)$/.test(new URL(request.url()).pathname) ||
    request.headers()['next-action'] !== undefined);

/** Run `act` and prove neither the trigger nor the all-clear was posted. */
async function expectNoSend(page: Page, act: () => Promise<unknown>, label: string) {
  const sent = page.waitForRequest(isEmergencySend, { timeout: 800 }).then(() => true, () => false);
  await act();
  expect(await sent, label).toBe(false);
}

/** Press Tab (or Shift+Tab) until the focused element matches `selector`; fail after `max` presses. */
async function tabTo(page: Page, selector: string, opts: { back?: boolean; max?: number } = {}) {
  for (let i = 0; i < (opts.max ?? 40); i += 1) {
    if (await page.evaluate((sel) => !!document.activeElement?.matches(sel), selector)) return;
    await page.keyboard.press(opts.back ? 'Shift+Tab' : 'Tab');
  }
  throw new Error(`Tab never reached ${selector}`);
}

const focusIsInside = (locator: Locator) => locator.evaluate((el) => el.contains(document.activeElement));
const focusOutline = (page: Page) =>
  page.evaluate(() => {
    const el = document.activeElement as HTMLElement;
    const cs = getComputedStyle(el);
    return { style: cs.outlineStyle, width: cs.outlineWidth };
  });

test.describe('desktop trigger window — keyboard and assistive tech', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
  });

  test('a school with only a portrait Secure board: the administrator gets the trigger, not "Set up alerts"', async ({ page }) => {
    await setUpDashboard(page, ADMIN, { panicSecurePortraitPlaylistId: 'kb-secure-portrait' });
    await page.goto(`/${HQ}/screens`, { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('button', { name: 'Emergency', exact: true })).toBeVisible({ timeout: 90_000 });
    await expect(page.getByRole('link', { name: 'Set up alerts' })).toHaveCount(0);
  });

  test('delegated staff send a drill by keyboard alone; the window is a dialog; a drill word never arms LIVE', async ({ page }) => {
    test.setTimeout(180_000);
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    const world = await setUpDashboard(page, DELEGATED, { panicHoldPlaylistId: 'kb-hold' });
    await page.goto(`/${HQ}/screens`, { waitUntil: 'domcontentloaded' });

    // 1. Delegated staff, a Hold-only school: the trigger is there.
    const trigger = page.getByRole('button', { name: 'Emergency', exact: true });
    await expect(trigger).toBeVisible({ timeout: 90_000 });

    // 2. Opens from the keyboard as a modal dialog with focus inside.
    await trigger.focus();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'Trigger Emergency' });
    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveAttribute('aria-modal', 'true');
    await expect.poll(() => focusIsInside(dialog), { message: 'focus moves into the dialog' }).toBe(true);

    // Escape closes it; focus returns to the trigger.
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(trigger).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(dialog).toBeVisible();
    await expect.poll(() => focusIsInside(dialog)).toBe(true);

    // Tab and Shift+Tab never leave it.
    for (let i = 0; i < 24; i += 1) {
      await page.keyboard.press('Tab');
      expect(await focusIsInside(dialog), `Tab ${i + 1} stayed inside`).toBe(true);
    }
    for (let i = 0; i < 6; i += 1) {
      await page.keyboard.press('Shift+Tab');
      expect(await focusIsInside(dialog), `Shift+Tab ${i + 1} stayed inside`).toBe(true);
    }

    // 3. DRILL, then Lockdown, from the keyboard; the type shows a focus outline and its state.
    await tabTo(page, '[data-testid="emergency-mode-drill"]');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('emergency-mode-switch')).toHaveAttribute('data-mode', 'drill');
    const lockdownType = page.getByTestId('emergency-type-lockdown');
    await expect(lockdownType).toHaveAttribute('aria-pressed', 'false');
    await tabTo(page, '[data-testid="emergency-type-lockdown"]');
    expect(await focusOutline(page), 'a visible keyboard focus outline on the alert type').toEqual({ style: 'solid', width: '3px' });
    await page.keyboard.press('Enter');
    await expect(lockdownType).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('emergency-type-hold')).toHaveAttribute('aria-pressed', 'false');

    // 4. The word typed for the drill…
    const word = page.getByPlaceholder('LOCKDOWN', { exact: true });
    const fire = page.getByTestId('emergency-fire');
    await expect(word).toBeFocused();
    await expect(word).toHaveAttribute('aria-label', 'Type LOCKDOWN to confirm, then press Enter or Start Drill');
    await page.keyboard.type('LOCKDOWN');
    await expect(fire).toBeEnabled();
    // …is emptied by the switch to LIVE: the LIVE button is not armed by it.
    await tabTo(page, '[data-testid="emergency-mode-live"]', { back: true });
    await page.keyboard.press('Enter');
    await expect(fire).toHaveAttribute('data-mode', 'live');
    await expect(word).toHaveValue('');
    await expect(fire).toBeDisabled();
    await expect(word).toHaveAttribute('aria-label', 'Type LOCKDOWN to confirm, then press Enter or the Trigger Emergency button');
    await expectNoSend(page, async () => {
      await word.focus();
      await page.keyboard.press('Enter');
    }, 'Enter on the emptied LIVE field sends nothing');
    expect(world.triggers).toEqual([]);

    // 5. Back to DRILL; the word; Enter. Exactly one drill.
    await tabTo(page, '[data-testid="emergency-mode-drill"]', { back: true });
    await page.keyboard.press('Enter');
    await expect(fire).toHaveAttribute('data-mode', 'drill');
    await tabTo(page, 'input[placeholder="LOCKDOWN"]');
    await page.keyboard.type('LOCKDOWN');
    await page.keyboard.press('Enter');
    await expect.poll(() => world.triggers.length).toBe(1);
    expect(world.triggers[0]).toMatchObject({ body: { scopeType: 'tenant', scopeId: HQ, overridePayload: { type: 'lockdown', isDrill: true } } });

    // "Send another alert", by keyboard; its "alert sent" is spoken after the window closes.
    const overlay = page.getByTestId('emergency-overlay');
    await expect(overlay).toBeVisible();
    await tabTo(page, '[data-testid="emergency-overlay-send-another"]');
    await page.keyboard.press('Enter');
    const another = page.getByRole('dialog', { name: 'Trigger Emergency' });
    await expect(another).toBeVisible();
    await expect.poll(() => focusIsInside(another)).toBe(true);
    await tabTo(page, '[data-testid="emergency-mode-drill"]');
    await page.keyboard.press('Enter');
    await tabTo(page, '[data-testid="emergency-type-hold"]');
    await page.keyboard.press('Enter');
    await expect(page.getByPlaceholder('HOLD', { exact: true })).toBeFocused();
    await page.keyboard.type('HOLD');
    await page.keyboard.press('Enter');
    await expect.poll(() => world.triggers.length).toBe(2);
    expect(world.triggers[1]).toMatchObject({ body: { scopeType: 'tenant', scopeId: HQ, overridePayload: { type: 'hold', isDrill: true } } });
    await expect(another).toHaveCount(0);
    await expect(overlay.getByRole('status').filter({ hasText: 'Drill started: Hold' })).toHaveCount(1);
    expect(errors).toEqual([]);
  });
});

test.describe('/panic — keyboard and assistive tech', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
  });

  const drillButton = (page: Page, type: string) => page.getByRole('button', { name: new RegExp(`^Start ${type} drill`) });

  test('pinch-zoom allowed, hold buttons keep touch-action none; a keyboard focus outline; Space held 3 s sends the drill', async ({ page }) => {
    const world = await setUpPanic(page);
    await page.goto('/panic');
    await expect(page.getByTestId('emergency-target-label')).toHaveText('All screens (24)');

    const viewports = await page.locator('meta[name="viewport"]').evaluateAll((els) => els.map((el) => el.getAttribute('content') ?? ''));
    expect(viewports.length).toBeGreaterThan(0);
    for (const content of viewports) {
      expect(content, 'the page may be zoomed').not.toMatch(/user-scalable=(no|0)/);
      expect(content, 'the page may be zoomed').not.toMatch(/maximum-scale=1(\.0)?(,|$)/);
    }
    const touch = await page.locator('button[data-mode]').evaluateAll((els) => els.map((el) => getComputedStyle(el).touchAction));
    expect(touch).toEqual(['none', 'none', 'none', 'none', 'none', 'none']);

    await tabTo(page, '[data-testid="emergency-mode-drill"]');
    await page.keyboard.press('Enter');
    await tabTo(page, 'button[aria-label^="Start Lockdown drill"]');
    expect(await focusOutline(page), 'a visible keyboard focus outline on the hold button').toEqual({ style: 'solid', width: '3px' });

    // A short Space press sends nothing.
    await expectNoSend(page, async () => {
      await page.keyboard.down(' ');
      await page.waitForTimeout(600);
      await page.keyboard.up(' ');
    }, 'a short Space press sends nothing');
    await expect(page.getByRole('alertdialog')).toHaveCount(0);

    // Space held 3 s sends the drill, once.
    await page.keyboard.down(' ');
    await page.waitForTimeout(3400);
    await page.keyboard.up(' ');
    await expect.poll(() => world.triggers.length).toBe(1);
    expect(world.triggers[0]).toEqual({ auth: 'Bearer e2e-token', body: { scopeType: 'tenant', scopeId: HQ, overridePayload: { severity: 'CRITICAL', type: 'lockdown', isDrill: true } } });
    await expect(page.getByRole('alertdialog')).toHaveCount(0);
  });

  test('a click with no press (screen reader, switch, voice control) arms a confirmation; Confirm waits 3 s, then sends once', async ({ page }) => {
    const world = await setUpPanic(page);
    await page.goto('/panic');
    await expect(page.getByTestId('emergency-target-label')).toHaveText('All screens (24)');
    await page.getByTestId('emergency-mode-drill').click();

    // A short mouse click is a short hold: nothing opens, nothing is sent.
    const hold = drillButton(page, 'Hold');
    const box = await hold.boundingBox();
    if (!box) throw new Error('Hold is not on screen');
    await expectNoSend(page, async () => {
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, { delay: 120 });
    }, 'a short mouse click sends nothing');
    await expect(page.getByRole('alertdialog')).toHaveCount(0);

    // An activation with no press of its own arms the confirmation.
    const startedAt = Date.now();
    await drillButton(page, 'Lockdown').evaluate((el) => (el as HTMLButtonElement).click());
    const dialog = page.getByRole('alertdialog', { name: 'Start this drill?' });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('Lockdown on all 24 screens');
    await expect(page.getByTestId('panic-confirm-cancel')).toBeFocused();
    const confirm = page.getByTestId('panic-confirm-confirm');
    await expect(confirm).toHaveAttribute('aria-disabled', 'true');

    // Before the 3 seconds, Confirm sends nothing — by click or by key.
    await expectNoSend(page, () => confirm.evaluate((el) => (el as HTMLButtonElement).click()), 'an early Confirm click sends nothing');
    await expectNoSend(page, async () => {
      await confirm.focus();
      await page.keyboard.press('Enter');
    }, 'an early Confirm Enter sends nothing');
    expect(world.triggers).toEqual([]);

    await expect(dialog).toHaveAttribute('data-ready', 'true', { timeout: 6_000 });
    const readyAfter = Date.now() - startedAt;
    expect(readyAfter, 'Confirm unlocks no sooner than the 3-second hold').toBeGreaterThanOrEqual(2900);
    await expect(confirm).toHaveAttribute('aria-disabled', 'false');

    await confirm.focus();
    await page.keyboard.press('Enter');
    await expect.poll(() => world.triggers.length).toBe(1);
    expect(world.triggers[0]).toEqual({ auth: 'Bearer e2e-token', body: { scopeType: 'tenant', scopeId: HQ, overridePayload: { severity: 'CRITICAL', type: 'lockdown', isDrill: true } } });
    await expect(dialog).toHaveCount(0);
    await page.waitForTimeout(500);
    expect(world.triggers).toHaveLength(1);
  });

  test('the all-clear has the same second way in: armed by a click, sent once after 3 s', async ({ page }) => {
    const world: World = { active: [drillAlert('LOCKDOWN', 'ovr_kb_open')], triggers: [], clears: [] };
    await setUpPanic(page, world);
    await page.goto('/panic');
    const banner = page.getByTestId('panic-active-alerts');
    await expect(banner).toBeVisible();
    await banner.click();
    await expect(page.getByTestId('panic-alerts-sheet')).toBeVisible();

    const end = page.getByTestId('panic-hold-to-end');
    const startedAt = Date.now();
    await end.evaluate((el) => (el as HTMLButtonElement).click());
    const dialog = page.getByRole('alertdialog', { name: 'End this alert?' });
    await expect(dialog).toBeVisible();
    const confirm = page.getByTestId('panic-end-confirm-confirm');
    await expectNoSend(page, () => confirm.evaluate((el) => (el as HTMLButtonElement).click()), 'an early all-clear Confirm sends nothing');

    await expect(dialog).toHaveAttribute('data-ready', 'true', { timeout: 6_000 });
    expect(Date.now() - startedAt).toBeGreaterThanOrEqual(2900);
    await confirm.focus();
    await page.keyboard.press('Enter');
    await expect.poll(() => world.clears.length).toBe(1);
    expect(world.clears[0]).toMatchObject({ auth: 'Bearer e2e-token', overrideId: 'ovr_kb_open', body: { scopeType: 'tenant', scopeId: HQ } });
    expect(world.triggers).toEqual([]);
  });
});
