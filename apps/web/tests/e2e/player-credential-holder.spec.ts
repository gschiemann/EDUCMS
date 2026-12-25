import { test, expect, type Page, type Route } from '@playwright/test';

/**
 * PLAYER — the code on the glass belongs to this screen's credential (2026-12-02).
 *
 * The unit suites pin the pure modules (`pairingCodeFreshness`, the drawer)
 * and the API specs pin the server rules. These tests pin the page's
 * wiring:
 *
 *   1. THE PAIRING SPLASH FOLLOWS ITS CODE. The server keeps one pairing code
 *      per unpaired screen and issues it with a short-lived credential. When
 *      the status poll says the code now belongs to another epoch, the splash
 *      registers again (presenting the credential it holds), shows the code
 *      it is handed, and then leaves the server alone while the two agree.
 *      Once an operator pairs it, the exchange presents the credential that
 *      was issued with the code on the glass.
 *
 *   2. THE RESTORE CODE IS ON THE OPERATOR SURFACE. A screen running on a
 *      temporary credential shows the restore code the server issued with it
 *      next to "Re-pair required" — on the Back-key surface, never over live
 *      content.
 *
 *   3. "SHOW CODE ON SCREEN" puts the code over content for its window.
 *
 *   4–6. NEVER WHILE AN ALERT IS UP. With the request open and the code on
 *      the glass, a pushed banner, a banner known only from the poll, and a
 *      full-screen message each take the code off the glass for as long as
 *      they are up; it returns when they clear, inside the same window.
 *
 * Modelled on credential-lifecycle.spec.ts: every API call intercepted, fake
 * identities only, the fake API base (http://api.invalid) answers nothing
 * that is not routed here.
 */

const SCREEN_ID = 'test-screen-000000holder';
const TENANT_ID = 'test-tenant-000000holder';
const FINGERPRINT = 'test-fp-holder-story';

/** A JWT-shaped string the page can read its own epoch from. Not a real credential. */
function tokenAt(epoch: number, extra: Record<string, unknown> = {}): string {
  const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  return `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: SCREEN_ID, kind: 'device', ep: epoch, iat: now, exp: now + 900, ...extra })}.not-a-real-signature`;
}
const CODE_AT: Record<number, string> = { 4: 'AAA444', 5: 'BBB555' };

const PNG_1PX = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);
const IMG_URL = 'http://api.invalid/assets/holder.png';

type State = {
  /** The epoch the server's row is at; decides the code and credential `register` hands out. */
  rowEpoch: number;
  paired: boolean;
  /** `register` answers a paired screen with a temporary credential + restore code. */
  repair: boolean;
  registerBodies: Array<Record<string, unknown>>;
  statusCalls: number;
  /** The manifest's `restoreCodeShownAt` ("Show code on screen" from the dashboard). */
  restoreCodeShownAt?: number | null;
  /** What the device's own alert poll answers (`/emergency/messages`). */
  polledMessages?: unknown[];
};

async function installMocks(page: Page, state: State) {
  const ok = (route: Route, body: unknown) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: { 'Access-Control-Allow-Origin': '*' },
      body: JSON.stringify(body),
    });

  // Catch-all FIRST (Playwright matches last-registered first).
  await page.route(/http:\/\/api\.invalid\/.*/, (route) => route.fulfill({ status: 204, body: '' }));
  await page.route(IMG_URL, (route) => route.fulfill({ status: 200, contentType: 'image/png', body: PNG_1PX }));

  // STATE-keyed, never call-count-keyed (dev StrictMode double-fires mount effects).
  await page.route('**/api/v1/screens/register', async (route) => {
    let parsed: Record<string, unknown> = {};
    try { parsed = route.request().postDataJSON() as Record<string, unknown>; } catch { /* keep {} */ }
    state.registerBodies.push(parsed);
    if (state.paired) {
      return ok(route, {
        paired: true,
        screenId: SCREEN_ID,
        name: 'Holder Test Screen',
        deviceToken: tokenAt(state.rowEpoch + 1, state.repair ? { unproven: true, rc: 'K7QP2M' } : { tenantId: TENANT_ID }),
        ...(state.repair ? { requiresRePair: true, restoreCode: 'K7QP2M' } : {}),
      });
    }
    return ok(route, {
      paired: false,
      screenId: SCREEN_ID,
      name: 'Holder Test Screen',
      pairingCode: CODE_AT[state.rowEpoch],
      deviceToken: tokenAt(state.rowEpoch, { prepair: true }),
    });
  });

  await page.route(/\/api\/v1\/screens\/status\//, async (route) => {
    state.statusCalls += 1;
    return ok(route, {
      paired: state.paired,
      screenId: SCREEN_ID,
      name: 'Holder Test Screen',
      pairingCode: null,
      ...(state.paired ? {} : { pairingEpoch: state.rowEpoch }),
    });
  });

  await page.route(`**/api/v1/screens/${SCREEN_ID}/manifest*`, (route) =>
    ok(route, {
      tenantId: TENANT_ID,
      tenantName: 'Holder Test Tenant',
      orientation: 'LANDSCAPE',
      isEmergency: false,
      restoreCodeShownAt: state.restoreCodeShownAt ?? null,
      playlists: [{
        id: 'pl-1',
        name: 'One Image',
        schedule: { daysOfWeek: null, timeStart: null, timeEnd: null, mode: 'replace', pin: 'screen', priority: 0 },
        items: [{ item_id: 'item-1', asset_id: 'asset-1', asset_hash: null, url: IMG_URL, duration_ms: 60_000, sequence: 0, mime_type: 'image/png', muted: true }],
      }],
    }),
  );
  await page.route(`**/api/v1/screens/${SCREEN_ID}/emergency-assets`, (route) => ok(route, { assets: [], setHash: 'empty' }));
  await page.route(`**/api/v1/screens/${SCREEN_ID}/cache-status`, (route) => route.fulfill({ status: 204, body: '' }));
  await page.route(`**/api/v1/screens/${SCREEN_ID}/render-proof`, (route) =>
    route.fulfill({ status: 201, contentType: 'application/json', body: '{"ok":true}' }));
  await page.route('**/api/v1/emergency/status*', (route) => ok(route, { active: [] }));
  await page.route('**/api/v1/emergency/messages*', (route) =>
    ok(route, { tenantId: TENANT_ID, tenantStatus: 'INACTIVE', tenantPlaylistId: null, active: state.polledMessages ?? [] }));
  await page.route('**/api/v1/notifications/**', (route) => route.fulfill({ status: 204, body: '' }));
  await page.route('**/api/v1/player/latest-version-public', (route) => ok(route, {}));
  await page.route('**/api/v1/player/update-check', (route) => ok(route, { available: false }));
}

/** Stub ONLY the player's `/realtime` socket (never the constructor wholesale — see credential-lifecycle.spec.ts). */
async function installWsStub(page: Page) {
  await page.addInitScript(() => {
    const RealWS = window.WebSocket;
    function StubOrReal(this: unknown, url: string, protocols?: unknown) {
      if (!String(url).includes('/realtime')) return new (RealWS as any)(url, protocols);
      const listeners: Record<string, Array<(ev: any) => void>> = {};
      const inst: any = {
        url,
        readyState: RealWS.CONNECTING,
        onopen: null, onmessage: null, onerror: null, onclose: null,
        send() { /* swallow */ },
        close(code = 1000, reason = '') { inst.readyState = RealWS.CLOSED; emit('close', { code, reason }); },
        addEventListener(type: string, fn: (ev: any) => void) { (listeners[type] ||= []).push(fn); },
        removeEventListener(type: string, fn: (ev: any) => void) { listeners[type] = (listeners[type] || []).filter((f) => f !== fn); },
      };
      const emit = (type: string, ev: any) => {
        const prop = inst['on' + type];
        if (typeof prop === 'function') prop.call(inst, ev);
        for (const fn of listeners[type] || []) fn(ev);
      };
      // Test hook: deliver a pushed message exactly as the server would.
      (window as any).__eduTestRealtime = {
        deliver(message: unknown) { emit('message', { data: JSON.stringify(message) }); },
      };
      setTimeout(() => {
        inst.readyState = RealWS.OPEN;
        emit('open', {});
        setTimeout(() => emit('message', {
          data: JSON.stringify({ type: 'AUTH_OK', payload: { serverTime: Date.now() }, idempotencyKey: 'auth-ok-holder', timestamp: Date.now() }),
        }), 10);
      }, 5);
      return inst;
    }
    (StubOrReal as any).CONNECTING = RealWS.CONNECTING;
    (StubOrReal as any).OPEN = RealWS.OPEN;
    (StubOrReal as any).CLOSING = RealWS.CLOSING;
    (StubOrReal as any).CLOSED = RealWS.CLOSED;
    (window as any).WebSocket = StubOrReal;
  });
}

function seedIdentity(page: Page, token: string | null) {
  return page.addInitScript(
    ({ token, fp }) => {
      try {
        localStorage.setItem('edu_device_fp', fp);
        if (token) localStorage.setItem('edu_device_token', token);
      } catch { /* unreachable in practice */ }
    },
    { token, fp: FINGERPRINT },
  );
}

let pushSeq = 0;
/** One signed-shaped realtime message into the page's stubbed socket. */
async function push(page: Page, type: string, payload: unknown) {
  await page.waitForFunction(() => !!(window as any).__eduTestRealtime, undefined, { timeout: 60_000 });
  const eventId = `${type}-${Date.now()}-${++pushSeq}`;
  await page.evaluate(({ type, payload, eventId }) => {
    (window as any).__eduTestRealtime.deliver({ type, timestamp: Date.now(), signature: 'test-signature', eventId, payload });
  }, { type, payload, eventId });
}

const RESTORE_CODE_TEXT = 'Restore code: K7QP2M';
const alertRoot = (page: Page, kind: 'banner' | 'full') => page.locator(`[data-edu-emergency-root="${kind}"]`);

/** A paired screen on a temporary credential, playing content, with the requested code on the glass. */
async function bootWithRequestedCode(page: Page): Promise<State> {
  const state: State = { rowEpoch: 8, paired: true, repair: true, registerBodies: [], statusCalls: 0, restoreCodeShownAt: 1_780_000_000_000 };
  await installWsStub(page);
  await seedIdentity(page, tokenAt(8, { tenantId: TENANT_ID }));
  await installMocks(page, state);
  await page.goto('/player?fp=' + FINGERPRINT);
  await expect(page.locator('img[src*="holder.png"]'), 'content keeps playing').toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId('player-restore-code').first(), 'the requested code is on the glass').toHaveText(RESTORE_CODE_TEXT, { timeout: 20_000 });
  return state;
}

const epochOf = (token: unknown): number | null => {
  if (typeof token !== 'string') return null;
  try { return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8')).ep ?? null; } catch { return null; }
};

test.describe('the code on the glass belongs to this screen’s credential', () => {
  test('1. the pairing splash follows a replaced code, then exchanges with the credential issued for it', async ({ page }) => {
    test.setTimeout(150_000);
    const state: State = { rowEpoch: 4, paired: false, repair: false, registerBodies: [], statusCalls: 0 };
    await installWsStub(page);
    await seedIdentity(page, null);
    await installMocks(page, state);

    await page.goto('/player?fp=' + FINGERPRINT);
    await expect(page.getByLabel(`Pairing code ${CODE_AT[4]}`), 'the splash shows the code it was issued').toBeVisible({ timeout: 60_000 });

    // While the status poll and the held credential agree, the splash makes
    // no further register calls: several polls, same count.
    const registersWhileCurrent = state.registerBodies.length;
    const pollsBefore = state.statusCalls;
    await expect.poll(() => state.statusCalls, { timeout: 30_000 }).toBeGreaterThanOrEqual(pollsBefore + 3);
    expect(state.registerBodies.length, 'no register while the code is current').toBe(registersWhileCurrent);

    // The server replaces the code (the row moves to epoch 5).
    state.rowEpoch = 5;
    await expect(page.getByLabel(`Pairing code ${CODE_AT[5]}`), 'the splash picks up the code that now pairs').toBeVisible({ timeout: 30_000 });
    await expect(page.getByLabel(`Pairing code ${CODE_AT[4]}`)).toHaveCount(0);
    const refresh = state.registerBodies[state.registerBodies.length - 1];
    expect(epochOf(refresh.priorDeviceToken), 'the refresh presents the credential the page held').toBe(4);
    await expect
      .poll(async () => epochOf(await page.evaluate(() => localStorage.getItem('edu_device_token'))), { timeout: 15_000 })
      .toBe(5);

    // Settled again: more polls, no more registers.
    const registersAfterRefresh = state.registerBodies.length;
    const pollsAfter = state.statusCalls;
    await expect.poll(() => state.statusCalls, { timeout: 30_000 }).toBeGreaterThanOrEqual(pollsAfter + 3);
    expect(state.registerBodies.length, 'one refresh, not a loop').toBe(registersAfterRefresh);

    // An operator types the code on the glass. The exchange presents the
    // credential that was issued with THAT code.
    state.paired = true;
    await expect(page.locator('img[src*="holder.png"]'), 'paired → exchanged → playing').toBeVisible({ timeout: 60_000 });
    const exchange = state.registerBodies[registersAfterRefresh];
    expect(epochOf(exchange.priorDeviceToken), 'the exchange presents the epoch-5 credential').toBe(5);
  });

  test('2. a screen on a temporary credential shows its restore code on the operator surface, never over content', async ({ page }) => {
    test.setTimeout(150_000);
    const state: State = { rowEpoch: 8, paired: true, repair: true, registerBodies: [], statusCalls: 0 };
    await installWsStub(page);
    await seedIdentity(page, tokenAt(8, { tenantId: TENANT_ID }));
    await installMocks(page, state);

    await page.goto('/player?fp=' + FINGERPRINT);
    const content = page.locator('img[src*="holder.png"]');
    await expect(content, 'content keeps playing on the temporary credential').toBeVisible({ timeout: 60_000 });
    await expect(page.getByTestId('player-restore-code'), 'nothing of ours over live content').toHaveCount(0);

    await page.evaluate(() => window.dispatchEvent(new CustomEvent('edu-show-stop-overlay')));
    await expect(page.getByRole('heading', { name: 'Playback Paused' })).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText('Re-pair required').first()).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('player-restore-code').first(), 'the code the operator types into Restore trust').toHaveText('Restore code: K7QP2M');

    await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('edu-show-stop-overlay')));
    await expect(content, 'playback resumes').toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId('player-restore-code')).toHaveCount(0);
  });

  test('3. "Show code on screen" puts the restore code over content, with no remote', async ({ page }) => {
    test.setTimeout(150_000);
    const state: State = { rowEpoch: 8, paired: true, repair: true, registerBodies: [], statusCalls: 0, restoreCodeShownAt: 1_780_000_000_000 };
    await installWsStub(page);
    await seedIdentity(page, tokenAt(8, { tenantId: TENANT_ID }));
    await installMocks(page, state);

    await page.goto('/player?fp=' + FINGERPRINT);
    const content = page.locator('img[src*="holder.png"]');
    await expect(content, 'content keeps playing').toBeVisible({ timeout: 60_000 });
    // No key event, no operator surface: the manifest's request alone.
    await expect(page.getByTestId('player-restore-code').first(), 'the code over live content').toHaveText('Restore code: K7QP2M', { timeout: 20_000 });
    await expect(content, 'content stays on the glass under the chip').toBeVisible();
    await expect(page.getByRole('heading', { name: 'Playback Paused' })).toHaveCount(0);
  });

  test('4. the requested code leaves the glass while a pushed banner is up, and returns when it clears', async ({ page }) => {
    test.setTimeout(150_000);
    await bootWithRequestedCode(page);

    await push(page, 'TEXT_BROADCAST', { messageId: 'holder-banner-1', severity: 'WARN', text: 'Parent pickup moves to the gym doors.' });
    await expect(alertRoot(page, 'banner'), 'the banner is on the glass').toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('player-restore-code'), 'no operator chip while an alert is up').toHaveCount(0);
    await expect(page.getByText('Re-pair required')).toHaveCount(0);
    await expect(alertRoot(page, 'banner')).toBeVisible();

    await push(page, 'ALL_CLEAR_MESSAGE', { messageId: 'holder-banner-1', clearedBy: 'u1' });
    await expect(alertRoot(page, 'banner')).toHaveCount(0, { timeout: 30_000 });
    await expect(page.getByTestId('player-restore-code').first(), 'the code returns inside its window').toHaveText(RESTORE_CODE_TEXT, { timeout: 30_000 });
  });

  test('5. the requested code leaves the glass while a banner known only from the poll is up', async ({ page }) => {
    test.setTimeout(180_000);
    const state = await bootWithRequestedCode(page);

    // No push reaches this screen: the overlay's own poll finds the message.
    state.polledMessages = [{
      id: 'holder-poll-1', type: 'TEXT_BROADCAST', severity: 'INFO', textBlob: 'Library closes early.', mediaUrls: [], audioUrl: null,
      scopeType: 'tenant', scopeId: TENANT_ID, expiresAt: null, createdAt: new Date().toISOString(), triggeredByUserId: 'u1',
    }];
    await expect(alertRoot(page, 'banner'), 'the polled banner is on the glass').toBeVisible({ timeout: 45_000 });
    await expect(page.getByTestId('player-restore-code'), 'no operator chip while an alert is up').toHaveCount(0);
    await expect(page.getByText('Re-pair required')).toHaveCount(0);
    await expect(alertRoot(page, 'banner')).toBeVisible();

    state.polledMessages = [];
    await expect(alertRoot(page, 'banner')).toHaveCount(0, { timeout: 60_000 });
    await expect(page.getByTestId('player-restore-code').first(), 'the code returns inside its window').toHaveText(RESTORE_CODE_TEXT, { timeout: 30_000 });
  });

  test('6. the requested code is never on the glass with a full-screen alert', async ({ page }) => {
    test.setTimeout(150_000);
    await bootWithRequestedCode(page);

    await push(page, 'TEXT_BROADCAST', { messageId: 'holder-full-1', severity: 'CRITICAL', text: 'Shelter in place.' });
    await expect(alertRoot(page, 'full'), 'the full-screen alert is on the glass').toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('player-restore-code'), 'no operator chip while an alert is up').toHaveCount(0);
    await expect(page.getByText('Re-pair required')).toHaveCount(0);
    await expect(alertRoot(page, 'full')).toBeVisible();

    await push(page, 'ALL_CLEAR_MESSAGE', { messageId: 'holder-full-1', clearedBy: 'u1' });
    await expect(alertRoot(page, 'full')).toHaveCount(0, { timeout: 30_000 });
    await expect(page.getByTestId('player-restore-code').first(), 'the code returns inside its window').toHaveText(RESTORE_CODE_TEXT, { timeout: 30_000 });
  });
});
