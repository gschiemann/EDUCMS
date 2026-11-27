/**
 * The typed confirmations on the dashboard's alert path, in a real browser
 * (2026-11-27): the trigger modal's confirm word and the all-clear's CLEAR.
 *
 * What a phone keyboard does to "I typed the word": accepting a suggestion
 * appends a space, and autocorrect may rewrite the word. The fields compared
 * the value exactly, so "LOCKDOWN " left the send button disabled with the
 * right word on screen. This spec types the way a keyboard does (key by key,
 * with the space) and proves, on a desktop profile and on an iPhone profile,
 * in Chromium and in WebKit:
 *
 *   1. both fields turn autocorrect, autocapitalize-to-sentence, autofill and
 *      spell check off, and still say spellcheck="false" after focus — the
 *      dashboard's focus-time spell-check default is installed on this page
 *      (a bare probe input proves it) and leaves them alone;
 *   2. a partial word and another type's word keep the button disabled, and
 *      Enter on them sends nothing;
 *   3. the word followed by a space enables the button and starts the DRILL —
 *      exactly one request, `isDrill: true`;
 *   4. "clear " then ends exactly that drill.
 *
 * Only a DRILL is ever sent, and only to this file's own interception: every
 * API call is mocked and the two server actions are answered here (the same
 * technique as emergency-targeting.spec.ts — the action's arguments are what
 * it turns into the API body, pinned by src/actions/__tests__).
 */
import { test, expect, devices, type Locator, type Page, type Route } from '@playwright/test';
import {
  emptyDistrictReadiness,
  emptyScreenEvents,
  playbackCapabilityScreenId,
  screenEventsScreenId,
  unknownPlaybackCapability,
} from '../fixtures/api-contract';

const HQ = 'confirm-input-test-hq';
const USER = { id: 'confirm-input-user', email: 'operator@example.test', role: 'SCHOOL_ADMIN', tenantId: HQ };
const location = { id: HQ, slug: HQ, name: 'Confirm Input Test School', latitude: 39.74, longitude: -104.99 };
const screen = {
  id: 'confirm-input-screen', name: 'Lobby screen', tenantId: HQ, status: 'ONLINE', sourceTenant: location,
  screenGroupId: null, screenGroup: null, hardwareModel: 'Test LCD', resolution: '1920x1080', osInfo: 'Test OS',
  ipAddress: '192.0.2.10', lastPingAt: new Date().toISOString(), renderHealth: 'OK', renderStale: false,
  lastRenderedAt: new Date().toISOString(), lastRenderedHash: 'idle:no-content',
  effectiveLatitude: location.latitude, effectiveLongitude: location.longitude, geoSource: 'tenant',
};
const fleet = {
  root: { ...location, vertical: 'K12' }, locations: [location], screens: [screen],
  stats: { total: 1, online: 1, offline: 0, locationCount: 1 },
  operations: { groups: [], schedules: [], playlists: [] },
};
const DRILL_ALERT = {
  alertId: 'ovr_confirm_e2e', scopeType: 'tenant', scopeId: HQ, targetName: location.name, tenantId: HQ,
  tenantName: location.name, type: 'LOCKDOWN', severity: 'CRITICAL', screenCount: 1, showingCount: 1,
  triggeredAt: new Date().toISOString(), isDrill: true,
};

interface World {
  /** A drill this spec started is "live" until this spec ends it. */
  drillLive: boolean;
  triggers: ActionArgs[];
  clears: ActionArgs[];
}
/** The first argument of either server action, as the browser posted it. */
type ActionArgs = Record<string, unknown>;

async function setUp(page: Page, opts: { classicPhoneShell?: boolean } = {}): Promise<World> {
  const world: World = { drillLive: false, triggers: [], clears: [] };

  await page.addInitScript(
    ([user, classic]) => {
      localStorage.setItem('edu_cms_eula_accepted_v1.0', '1');
      // Classic keeps the typed-confirm modal on a phone (the default phone
      // shell routes the trigger to /panic, which has no typed word).
      if (classic) localStorage.setItem('venueos_mobile_shell', 'classic');
      const u = user as { id: string; tenantId: string; role: string };
      const b64 = (value: unknown) => btoa(JSON.stringify(value)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
      sessionStorage.setItem('edu_cms_token', `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ sub: u.id, tenantId: u.tenantId, role: u.role, exp: Math.floor(Date.now() / 1000) + 3600 })}.sig`);
      sessionStorage.setItem('edu_cms_user', JSON.stringify(u));
    },
    [USER, opts.classicPhoneShell === true] as const,
  );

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
    if (apiPath === '/auth/me' || apiPath === '/users/me') body = USER;
    if (apiPath === '/tenants') {
      body = {
        ...fleet.root,
        // An alert playlist is configured, so the chrome shows the trigger.
        panicLockdownPlaylistId: 'confirm-input-lockdown-playlist',
        emergencyStatus: world.drillLive ? 'CRITICAL' : 'INACTIVE',
        emergencyAlertId: world.drillLive ? DRILL_ALERT.alertId : null,
        emergencyIsDrill: world.drillLive,
        emergencyScopedAlertActive: false,
      };
    }
    if (apiPath === '/tenants/accessible') body = { current: HQ, tenants: [location] };
    if (apiPath === '/branding/me') body = { displayName: location.name };
    if (apiPath === '/screens/fleet') body = fleet;
    if (apiPath === '/screens') body = [screen];
    if (apiPath === '/screens/fleet-pulse') body = { fleet: [], locations: {} };
    if (apiPath === '/emergency/readiness/district') body = emptyDistrictReadiness();
    if (apiPath === '/emergency/targets') body = { tenantId: HQ, tenantName: location.name, allScreensCount: 1, groups: [], screens: [] };
    if (apiPath === '/emergency/active') body = { alerts: world.drillLive ? [DRILL_ALERT] : [] };
    if (apiPath === '/submissions/pending-counts') body = { byTenant: [], total: 0 };
    if (apiPath === '/deployments') body = { deployments: [] };
    const playbackScreen = playbackCapabilityScreenId(apiPath);
    if (playbackScreen) body = unknownPlaybackCapability(playbackScreen);
    const eventsScreen = screenEventsScreenId(apiPath);
    if (eventsScreen) body = emptyScreenEvents(eventsScreen);
    return route.fulfill({ status: 200, contentType: 'application/json', headers, body: JSON.stringify(body) });
  });

  // The two server actions (trigger, all-clear). Their arguments arrive as the
  // action's encoded reply — plain JSON for plain objects — and each is
  // answered with a minimal React Flight payload carrying the action's result.
  await page.route(
    (url) => url.pathname.startsWith(`/${HQ}/`),
    async (route: Route) => {
      const req = route.request();
      if (req.method() !== 'POST' || !req.headers()['next-action']) return route.continue();
      const payload = (JSON.parse(req.postData() || '[]') as ActionArgs[])[0] ?? {};
      let result: unknown;
      if (typeof payload.type === 'string') {
        world.triggers.push(payload);
        // This spec only ever starts a drill; anything else is refused here.
        if (payload.isDrill === true) {
          world.drillLive = true;
          result = { success: true, overrideId: DRILL_ALERT.alertId };
        } else {
          result = { success: false, error: 'e2e: only a drill may be sent from this spec' };
        }
      } else {
        world.clears.push(payload);
        world.drillLive = false;
        result = { success: true };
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

/** What the field tells the keyboard, read from the live DOM. */
function keyboardHints(field: Locator) {
  return field.evaluate((el) => ({
    autocorrect: el.getAttribute('autocorrect'),
    autocapitalize: el.getAttribute('autocapitalize'),
    autocomplete: el.getAttribute('autocomplete'),
    spellcheckAttr: el.getAttribute('spellcheck'),
    spellcheck: (el as HTMLElement).spellcheck,
  }));
}
const HINTS_OFF = { autocorrect: 'off', autocapitalize: 'characters', autocomplete: 'off', spellcheckAttr: 'false', spellcheck: false };

/** Append a bare text input, focus it, report what the page's focus-time default did to it. */
function spellcheckDefaultProbe(page: Page) {
  return page.evaluate(() => {
    const input = document.createElement('input');
    input.setAttribute('aria-label', 'spellcheck probe');
    document.body.appendChild(input);
    input.focus();
    const state = { focused: document.activeElement === input, attr: input.getAttribute('spellcheck') };
    input.remove();
    return state;
  });
}

/** Replace the field's content the way a person does: select all, then key by key. */
async function typeOver(field: Locator, text: string) {
  await field.fill('');
  await field.pressSequentially(text, { delay: 15 });
}

async function drillWithTrailingSpace(page: Page, world: World, trigger: Locator) {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`/${HQ}/screens`, { waitUntil: 'domcontentloaded' });

  // Control for claim 1: the focus-time spell-check default IS running here.
  await expect(trigger).toBeVisible({ timeout: 90_000 });
  await expect.poll(() => spellcheckDefaultProbe(page), { timeout: 15_000 }).toEqual({ focused: true, attr: 'true' });

  // ── The trigger modal, in DRILL ────────────────────────────────────────
  await trigger.click();
  await page.getByTestId('emergency-mode-drill').click();
  await expect(page.getByTestId('emergency-mode-switch')).toHaveAttribute('data-mode', 'drill');
  await page.getByRole('button', { name: /^Lockdown/ }).click();
  const word = page.getByPlaceholder('LOCKDOWN', { exact: true });
  const fire = page.getByTestId('emergency-fire');
  await expect(fire).toHaveAttribute('data-mode', 'drill');
  await expect(word).toBeFocused();
  expect.soft(await keyboardHints(word), 'the confirm word field after focus').toEqual(HINTS_OFF);
  // Focus again, explicitly: an explicit choice survives every focus.
  await fire.focus();
  await word.focus();
  await expect(word).toBeFocused();
  expect.soft(await keyboardHints(word), 'the confirm word field after a second focus').toEqual(HINTS_OFF);

  // A partial word, and another type's word, stay refused — button and Enter.
  for (const wrong of ['lockdow', 'lockdow ', 'hold', 'hold ', 'lock down', 'lockdowns ']) {
    await typeOver(word, wrong);
    await expect(word).toHaveValue(wrong.toUpperCase());
    await expect(fire, `"${wrong}" must not enable the drill button`).toBeDisabled();
    await word.press('Enter');
  }
  expect(world.triggers, 'a wrong word sends nothing, by button or by Enter').toEqual([]);

  // The word, then the space a keyboard adds.
  await typeOver(word, 'lockdown ');
  await expect(word).toHaveValue('LOCKDOWN ');
  await expect(fire, 'the confirm word followed by a space must enable the drill button').toBeEnabled();
  await fire.click();

  await expect.poll(() => world.triggers.length).toBe(1);
  expect(world.triggers[0]).toMatchObject({ schoolId: HQ, type: 'lockdown', isDrill: true });
  expect(world.triggers[0].target, 'All screens sends no target').toBeUndefined();

  // ── The all-clear, for that drill ──────────────────────────────────────
  const overlay = page.getByTestId('emergency-overlay');
  await expect(overlay).toBeVisible();
  await expect(overlay).toHaveAttribute('data-drill', 'true');
  const clear = page.locator('#all-clear-input');
  const end = page.getByTestId('emergency-overlay-terminate');
  await expect(end).toHaveText(/End Drill/);
  await clear.focus();
  await expect(clear).toBeFocused();
  expect.soft(await keyboardHints(clear), 'the CLEAR field after focus').toEqual(HINTS_OFF);

  for (const wrong of ['clea', 'clea ', 'lockdown ', 'c lear', 'clears ']) {
    await typeOver(clear, wrong);
    await expect(clear).toHaveValue(wrong.toUpperCase());
    await expect(end, `"${wrong}" must not enable End Drill`).toBeDisabled();
    await clear.press('Enter');
  }
  expect(world.clears, 'a wrong word ends nothing, by button or by Enter').toEqual([]);

  await typeOver(clear, 'clear ');
  await expect(clear).toHaveValue('CLEAR ');
  await expect(end, 'CLEAR followed by a space must enable End Drill').toBeEnabled();
  await end.click();

  await expect.poll(() => world.clears.length).toBe(1);
  expect(world.clears[0]).toMatchObject({ schoolId: HQ, overrideId: DRILL_ALERT.alertId, isDrill: true });
  await expect(overlay).toHaveCount(0, { timeout: 15_000 });
  expect(world.triggers).toHaveLength(1);
  expect(world.clears).toHaveLength(1);
  expect(errors).toEqual([]);
}

test.describe('typed confirmation — desktop', () => {
  test('a trailing space still starts the drill and ends it; a wrong word never does; the keyboard is told to leave the word alone', async ({ page }) => {
    test.setTimeout(180_000);
    await page.setViewportSize({ width: 1440, height: 1000 });
    const world = await setUp(page);
    await drillWithTrailingSpace(page, world, page.getByRole('button', { name: 'Emergency', exact: true }));
  });
});

test.describe('typed confirmation — iPhone profile', () => {
  // The device's viewport, scale, touch and user agent — on whichever engine
  // the project runs (WebKit is the one a real iPhone has). `defaultBrowserType`
  // is a project-level option, so it is left out here.
  const iPhone = devices['iPhone 13'];
  test.use({
    viewport: iPhone.viewport,
    userAgent: iPhone.userAgent,
    deviceScaleFactor: iPhone.deviceScaleFactor,
    isMobile: iPhone.isMobile,
    hasTouch: iPhone.hasTouch,
  });

  test('a trailing space still starts the drill and ends it; a wrong word never does; the keyboard is told to leave the word alone', async ({ page }) => {
    test.setTimeout(180_000);
    const world = await setUp(page, { classicPhoneShell: true });
    await drillWithTrailingSpace(page, world, page.getByRole('button', { name: 'Trigger emergency', exact: true }));
  });
});
