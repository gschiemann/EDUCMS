import { test, expect, type Page, type Route } from '@playwright/test';

/**
 * REMOTE-ESCAPE E2E — the 2026-08-30 field-install trap, pinned.
 *
 * Two brand-new units were bricked at install time: the screen sat on
 * "Connecting to your CMS" (either the registering splash or the post-pair
 * connecting hero — both use those words) and the remote's Back key did
 * NOTHING visible, because:
 *   - the `registering`/`pairing` early returns rendered nothing for
 *     `playbackStopped`, and
 *   - in the main return the `phase === 'connecting'` ternary arm BEAT the
 *     `playbackStopped` arm, so Back toggled state invisibly.
 * No exit, no retry, no way into device setup. These tests pin the fix:
 * Back (via the `edu-show-stop-overlay` event the APK dispatches) must
 * always reach an actionable surface on every pre-content phase.
 *
 * Harness rules (same as credential-lifecycle.spec.ts — the three lessons):
 * never replace window.WebSocket wholesale (delegate non-/realtime URLs);
 * mocks key on STATE, not call counts (StrictMode double-fires); fake API
 * base only, no production traffic.
 */

const FAKE_SCREEN_ID = 'test-screen-00000000escp';
const FAKE_TENANT_ID = 'test-tenant-00000000escp';
const FAKE_FINGERPRINT = 'test-fp-remote-escape';
const BOOT_TOKEN = 'boot.stored.token-not-real';

type MockState = {
  registerMode: 'ok-paired' | '500';
  manifestMode: 'ok-empty' | '401' | 'emergency';
  /** When each registration request arrived (tests 6-9). */
  registerTimes?: number[];
};

async function installMocks(page: Page, state: MockState) {
  const ok = (route: Route, body: unknown, status = 200) =>
    route.fulfill({
      status,
      contentType: 'application/json',
      headers: { 'Access-Control-Allow-Origin': '*' },
      body: JSON.stringify(body),
    });

  // Catch-all FIRST (Playwright matches last-registered first).
  await page.route(/http:\/\/api\.invalid\/.*/, (route) =>
    route.fulfill({ status: 204, body: '' }),
  );

  await page.route('**/api/v1/screens/register', async (route) => {
    state.registerTimes?.push(Date.now());
    if (state.registerMode === '500') {
      return route.fulfill({ status: 500, body: 'boom' });
    }
    return ok(route, {
      paired: true,
      screenId: FAKE_SCREEN_ID,
      name: 'Escape Test Screen',
      deviceToken: BOOT_TOKEN,
    });
  });

  await page.route(`**/api/v1/screens/${FAKE_SCREEN_ID}/manifest*`, async (route) => {
    if (state.manifestMode === '401') {
      return route.fulfill({ status: 401, contentType: 'application/json', body: '{"error":"expired"}' });
    }
    return ok(route, {
      tenantId: FAKE_TENANT_ID,
      tenantName: 'Escape Test Tenant',
      orientation: 'LANDSCAPE',
      // 'emergency' mode is the LIVE manifest raising a tenant alert — the
      // same field shape fetchContent reads (isEmergency/emergencyType/…).
      isEmergency: state.manifestMode === 'emergency',
      ...(state.manifestMode === 'emergency'
        ? { emergencyType: 'LOCKDOWN', emergencySeverity: 'CRITICAL' }
        : {}),
      playlists: [],
    });
  });

  await page.route(/\/api\/v1\/screens\/status\//, (route) =>
    ok(route, { paired: true, screenId: FAKE_SCREEN_ID, name: 'Escape Test Screen', tenantId: FAKE_TENANT_ID }),
  );
  await page.route(`**/api/v1/screens/${FAKE_SCREEN_ID}/emergency-assets`, (route) =>
    ok(route, { assets: [], setHash: 'empty' }),
  );
  await page.route(`**/api/v1/screens/${FAKE_SCREEN_ID}/cache-status`, (route) =>
    route.fulfill({ status: 204, body: '' }),
  );
  await page.route(`**/api/v1/screens/${FAKE_SCREEN_ID}/render-proof`, (route) =>
    route.fulfill({ status: 201, contentType: 'application/json', body: '{"ok":true}' }),
  );
  await page.route('**/api/v1/emergency/status*', (route) => ok(route, { active: [] }));
  await page.route('**/api/v1/emergency/messages*', (route) => ok(route, { active: [] }));
  await page.route('**/api/v1/notifications/**', (route) => route.fulfill({ status: 204, body: '' }));
  await page.route('**/api/v1/player/latest-version-public', (route) => ok(route, {}));
  await page.route('**/api/v1/player/update-check', (route) => ok(route, { available: false }));
}

/** Delegating WS stub — only `/realtime` is stubbed; HMR keeps the real one. */
async function installWsStub(page: Page) {
  await page.addInitScript(() => {
    const RealWS = window.WebSocket;
    function StubOrReal(this: unknown, url: string, protocols?: unknown) {
      if (!String(url).includes('/realtime')) {
        return new (RealWS as any)(url, protocols);
      }
      const listeners: Record<string, Array<(ev: any) => void>> = {};
      const inst: any = {
        url,
        readyState: RealWS.CONNECTING,
        onopen: null, onmessage: null, onerror: null, onclose: null,
        send() { /* swallow */ },
        close(code = 1000, reason = '') {
          inst.readyState = RealWS.CLOSED;
          emit('close', { code, reason });
        },
        addEventListener(type: string, fn: (ev: any) => void) {
          (listeners[type] ||= []).push(fn);
        },
        removeEventListener(type: string, fn: (ev: any) => void) {
          listeners[type] = (listeners[type] || []).filter((f) => f !== fn);
        },
      };
      const emit = (type: string, ev: any) => {
        const prop = inst['on' + type];
        if (typeof prop === 'function') prop.call(inst, ev);
        for (const fn of listeners[type] || []) fn(ev);
      };
      setTimeout(() => {
        inst.readyState = RealWS.OPEN;
        emit('open', {});
        setTimeout(() => {
          emit('message', {
            data: JSON.stringify({
              type: 'AUTH_OK',
              payload: { serverTime: Date.now() },
              idempotencyKey: 'auth-ok-escape',
              timestamp: Date.now(),
            }),
          });
        }, 10);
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

const pressBack = (page: Page) =>
  page.evaluate(() => window.dispatchEvent(new CustomEvent('edu-show-stop-overlay')));

/**
 * Let one press finish before the next (2026-10-18). The page re-registers its Back listener
 * in an effect after every toggle, and that listener reads `playbackStopped` from the render
 * it was registered in. A second press that lands after the toggle is on screen but before
 * the effect has run reaches the OLD listener and repeats the old toggle — proven in both
 * engines: two presses back to back leave the overlay closed, the same two presses two frames
 * apart toggle twice. A remote cannot press twice inside two frames; this test could, and did
 * under a loaded CI runner (test 4, press 3, WebKit). Wait the two frames a person always
 * leaves; every press must still toggle.
 */
const settle = (page: Page) =>
  page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));

test.describe('remote escape — Back always reaches an actionable surface', () => {
  test('1. registering splash (register down) — Back opens Screen options with Exit + Retry', async ({ page }) => {
    test.setTimeout(120_000); // cold-compile payer — see emergency-path test 1
    const state: MockState = { registerMode: '500', manifestMode: 'ok-empty' };
    await installWsStub(page);
    await installMocks(page, state);

    await page.goto(`/player?fp=${FAKE_FINGERPRINT}`);
    // The registering splash is up (register 500s forever; the loop retries).
    await expect(page.getByText('Connecting to VenueOS')).toBeVisible({ timeout: 30_000 });
    // ⚠️ HYDRATION GATE (webkit caught this): the splash text above exists in
    // the SSR HTML BEFORE React attaches the Back listener — dispatching the
    // event then is swallowed. The "Display" resolution chip is
    // bootMounted-gated, so its presence proves mount effects have run.
    await expect(page.getByText('Display', { exact: true })).toBeVisible({ timeout: 30_000 });

    // THE TRAP: Back used to change state invisibly. Now it opens the panel.
    await pressBack(page);
    await expect(page.getByRole('dialog', { name: 'Screen options' })).toBeVisible({ timeout: 5_000 });
    await expect(page.getByRole('button', { name: 'Exit to launcher' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Retry now' })).toBeVisible();
    // Browser boot (no Android bridge): Finish screen setup must NOT be offered.
    await expect(page.getByRole('button', { name: 'Finish screen setup' })).toHaveCount(0);
    // The failure reason surfaces once the register loop has been failing.
    await expect(page.getByText(/Not connected —/)).toBeVisible({ timeout: 45_000 });

    // SAR55 offline install: real buttons do not imply OEM spatial navigation.
    // Drive the same recovery menu with keys only, without browser Tab help.
    const menu = page.getByRole('dialog', { name: 'Screen options' });
    const waiting = menu.getByRole('button', { name: 'Keep waiting' });
    await expect(waiting).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await expect(menu.getByRole('button', { name: 'Retry now' })).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(menu.getByRole('button', { name: 'Exit to launcher' })).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await expect(waiting).toBeFocused();
    await expect(waiting).toHaveCSS('outline-color', 'rgb(253, 224, 71)');
    await menu.screenshot({ path: test.info().outputPath('offline-remote-menu.png') });
    await page.keyboard.down('Enter');
    await page.keyboard.down('Enter'); // remote auto-repeat must not answer
    await page.keyboard.up('Enter');
    await expect(menu).toBeVisible();
    await page.keyboard.press('Space');
    await expect(menu).toHaveCount(0);
    await settle(page);
    await pressBack(page);
    await expect(menu).toBeVisible();

    // Back again toggles the panel away (same toggle contract as playback).
    await settle(page);
    await pressBack(page);
    await expect(page.getByRole('dialog', { name: 'Screen options' })).toHaveCount(0);
  });

  test('2. post-pair connecting hero (manifest 401 loop) — Back reaches the paused action surface', async ({ page }) => {
    test.setTimeout(120_000);
    const state: MockState = { registerMode: 'ok-paired', manifestMode: '401' };
    await installWsStub(page);
    await installMocks(page, state);

    await page.goto(`/player?fp=${FAKE_FINGERPRINT}`);
    // Paired instantly, manifest 401s forever → the connecting hero.
    await expect(
      page.getByRole('heading', { name: 'Connecting to VenueOS' }),
    ).toBeVisible({ timeout: 30_000 });

    // THE TRAP: `phase === 'connecting'` used to beat `playbackStopped` in
    // the ternary, so this surface was unreachable. Now the pause wins.
    await pressBack(page);
    await expect(page.getByRole('button', { name: /Resume/ })).toBeVisible({ timeout: 5_000 });
    await expect(
      page.getByRole('heading', { name: 'Connecting to VenueOS' }),
    ).toHaveCount(0);

    // Back again resumes the connecting hero (toggle contract).
    await settle(page);
    await pressBack(page);
    await expect(
      page.getByRole('heading', { name: 'Connecting to VenueOS' }),
    ).toBeVisible({ timeout: 5_000 });
  });

  test('3. browser player — Back trap armed once while an alert is displayed, released on all-clear, Back reaches escape in ONE press', async ({ page }) => {
    test.setTimeout(150_000);
    // 2026-09-01 (TC22 field find): the emergency Back-trap pushed a history
    // entry that OUTLIVED the alert — any transient emergency display (a
    // rule-11 cached-manifest raise at boot, corrected by the next live
    // manifest) left the WebView with back-history forever, so the NATIVE
    // Back handler's `canGoBack → goBack` branch ate the operator's first
    // press. It also re-pushed on every arm, one dead press per flap. This
    // test pins the whole lifecycle from the page's own history state for a
    // NON-shell player (no ?client=android): armed only while displayed.
    const state: MockState = { registerMode: 'ok-paired', manifestMode: 'ok-empty' };
    await installWsStub(page);
    await installMocks(page, state);

    await page.goto(`/player?fp=${FAKE_FINGERPRINT}`);
    await expect(
      page.getByRole('heading', { name: 'Screen Paired Successfully' }),
    ).toBeVisible({ timeout: 30_000 });
    // No separate hydration gate needed here: the first trap-arm poll
    // below only passes once a React effect has PUSHED — that is mount
    // proof by construction — and the lone synthetic Back at the end fires
    // after three full manifest-poll cycles, long past listener attach.
    const trap = () =>
      page.evaluate(() => (window.history.state as { eduBackTrap?: boolean } | null)?.eduBackTrap === true);
    const depth = () => page.evaluate(() => window.history.length);

    expect(await trap()).toBe(false);
    const baseDepth = await depth();

    // ── Alert raises (live manifest) → exactly ONE trap entry. ──
    state.manifestMode = 'emergency';
    await expect.poll(trap, { timeout: 45_000, message: 'trap never armed on emergency display' }).toBe(true);
    expect(await depth()).toBe(baseDepth + 1);

    // ── All-clear → trap released (this was the TC22 bug). ──
    state.manifestMode = 'ok-empty';
    await expect.poll(trap, { timeout: 45_000, message: 'trap outlived the alert — Back is poisoned again' }).toBe(false);

    // ── Re-arm after a clear must still cost exactly one entry, never
    //    stack (the pointer sits below the old forward entry; a fresh push
    //    replaces it — depth must not exceed the first arm's). ──
    state.manifestMode = 'emergency';
    await expect.poll(trap, { timeout: 45_000, message: 'trap did not re-arm on the second display' }).toBe(true);
    expect(await depth()).toBeLessThanOrEqual(baseDepth + 1);
    state.manifestMode = 'ok-empty';
    await expect.poll(trap, { timeout: 45_000 }).toBe(false);

    // ── The operator-visible truth: ONE Back reaches the escape surface. ──
    await pressBack(page);
    await expect(page.getByRole('button', { name: /Resume/ })).toBeVisible({ timeout: 5_000 });
  });

  // ── 2026-09-01 (GUQ55 / GUQ65 / G65 field find) — THE APK SHELL. ──────────
  // The APK's Back handler runs `if (canGoBack()) { goBack(); return }` BEFORE
  // it dispatches edu-show-stop-overlay, and every native reload leaves a
  // cross-document entry behind — so Back walked the reload stack one page
  // load per press and never reached the overlay. On the shell the trap is
  // PERMANENT: one same-document entry always sits on top, every goBack() is
  // a traversal onto the page, and the traversal itself is the Back press.
  // `page.goBack()` here is the real history traversal — the same thing
  // `WebView.goBack()` does — not the synthetic event of tests 1-3.

  test('4. APK shell — permanent trap: a real history traversal IS the Back press, no reload, no remount, re-armed every time', async ({ page }) => {
    test.setTimeout(150_000);
    const state: MockState = { registerMode: 'ok-paired', manifestMode: 'ok-empty' };
    await installWsStub(page);
    await installMocks(page, state);

    await page.goto(`/player?fp=${FAKE_FINGERPRINT}&client=android`);
    await expect(
      page.getByRole('heading', { name: 'Screen Paired Successfully' }),
    ).toBeVisible({ timeout: 30_000 });

    const trap = () =>
      page.evaluate(() => (window.history.state as { eduBackTrap?: boolean } | null)?.eduBackTrap === true);
    const mounts = () => page.evaluate(() => (window as unknown as { __eduPlayerMounts?: number }).__eduPlayerMounts ?? 0);

    // Armed by the mount effect (module-evaluation arm + hydration re-stamp).
    await expect.poll(trap, { timeout: 30_000, message: 'shell trap never armed' }).toBe(true);
    await expect.poll(mounts, { timeout: 10_000 }).toBeGreaterThan(0);
    const mountsBefore = await mounts();
    const depthBefore = await page.evaluate(() => window.history.length);
    await page.evaluate(() => { (window as unknown as { __trapProbe?: number }).__trapProbe = 1; });

    // ── Press 1: goBack() → traversal onto the page → stop overlay. ──
    await page.goBack();
    await expect(page.getByRole('button', { name: /Resume/ })).toBeVisible({ timeout: 5_000 });
    // Same document (no reload) …
    expect(await page.evaluate(() => (window as unknown as { __trapProbe?: number }).__trapProbe)).toBe(1);
    // … and the page component did not remount (the Next router never saw
    // the traversal — the "connecting… then it plays again" symptom).
    expect(await mounts()).toBe(mountsBefore);
    // Re-armed, one entry, no stacking.
    expect(await trap()).toBe(true);
    expect(await page.evaluate(() => window.history.length)).toBeLessThanOrEqual(depthBefore);

    // ── Press 2: the existing toggle — overlay dismissed, playback resumes. ──
    await settle(page);
    await page.goBack();
    await expect(page.getByRole('button', { name: /Resume/ })).toBeHidden({ timeout: 5_000 });
    expect(await trap()).toBe(true);
    expect(await mounts()).toBe(mountsBefore);

    // ── Press 3: still one press per toggle, forever. ──
    await settle(page);
    await page.goBack();
    await expect(page.getByRole('button', { name: /Resume/ })).toBeVisible({ timeout: 5_000 });
    expect(await page.evaluate(() => window.history.length)).toBeLessThanOrEqual(depthBefore);
  });

  test('5. APK shell — during a displayed alert the traversal is inert (no overlay), and the trap survives the all-clear', async ({ page }) => {
    test.setTimeout(150_000);
    const state: MockState = { registerMode: 'ok-paired', manifestMode: 'ok-empty' };
    await installWsStub(page);
    await installMocks(page, state);

    await page.goto(`/player?fp=${FAKE_FINGERPRINT}&client=android`);
    await expect(
      page.getByRole('heading', { name: 'Screen Paired Successfully' }),
    ).toBeVisible({ timeout: 30_000 });
    const trap = () =>
      page.evaluate(() => (window.history.state as { eduBackTrap?: boolean } | null)?.eduBackTrap === true);
    await expect.poll(trap, { timeout: 30_000 }).toBe(true);
    const depthArmed = await page.evaluate(() => window.history.length);

    // The alert STATE is what locks the remote (activeEmergencyRef), not a
    // visual: this mock's alert carries no playable content, so the glass
    // does not change. The player's power-cycle ride-through cache is
    // written the moment applyManifest raises the alert and removed the
    // moment the server of record clears it — that is the signal.
    const alertCached = () =>
      page.evaluate(() => {
        try {
          const raw = localStorage.getItem('edu_emergency_cache_v1');
          return !!raw && JSON.parse(raw)?.payload?.active === true;
        } catch { return false; }
      });

    // Alert raises → still ONE entry (no stacking while it flaps per poll).
    state.manifestMode = 'emergency';
    await expect.poll(alertCached, { timeout: 45_000, message: 'alert never applied' }).toBe(true);
    expect(await page.evaluate(() => window.history.length)).toBeLessThanOrEqual(depthArmed);

    // Back during the alert: traversal lands here, the toggle refuses it,
    // the trap re-arms — the alert cannot be covered or left.
    await page.goBack();
    await page.waitForTimeout(1_000);
    await expect(page.getByRole('button', { name: /Resume/ })).toBeHidden();
    expect(await trap()).toBe(true);
    expect(await alertCached()).toBe(true);

    // All-clear → on the SHELL the trap is permanent (only browser players
    // release it) — so the very next Back still reaches the overlay.
    state.manifestMode = 'ok-empty';
    await expect.poll(alertCached, { timeout: 45_000, message: 'alert never cleared' }).toBe(false);
    await page.waitForTimeout(500);
    expect(await trap()).toBe(true);
    await page.goBack();
    await expect(page.getByRole('button', { name: /Resume/ })).toBeVisible({ timeout: 5_000 });
  });

  // ── 2026-12-25 — a retry button must never be the LAST attempt. ───────────
  // "Retry now" (the Back menu and the reconnect toast) and the toast's
  // "Reset" stopped the registration loop and then set the phase the page was
  // already in. React drops a same-value state change, so the effect that owns
  // the loop never ran again: one press and the screen stopped trying until
  // the app was restarted. The server is down here; each test presses one of
  // the three, proves that attempts CONTINUE at the loop's own pace, then lets
  // the server answer: the screen connects by itself, with no second press.
  const toast = (page: Page) => page.locator('[data-edu-reconnect-toast]');
  const pairedCard = (page: Page) => page.getByRole('heading', { name: 'Screen Paired Successfully' });
  /** The loop waits a random time up to its cap; take the middle, so its pace
   *  is known: 6 s after a first failure, 12 s after a second. */
  const pinBackoff = (page: Page) => page.evaluate(() => { Math.random = () => 0.5; });

  /** Registration is failing: wait for the toast, press, prove the loop lives. */
  async function pressAndProveItKeepsTrying(page: Page, state: MockState, press: (page: Page) => Promise<void>) {
    const times = state.registerTimes!;
    await expect(toast(page)).toBeVisible({ timeout: 45_000 });
    // Press just after an attempt, while the loop is waiting for its next.
    const seen = times.length;
    await expect.poll(() => times.length, { timeout: 45_000, message: 'the loop never retried on its own' }).toBeGreaterThan(seen);
    await page.waitForTimeout(500);

    const pressedAt = Date.now();
    await press(page);
    const after = () => times.filter((at) => at >= pressedAt);
    await expect.poll(() => after().length, {
      timeout: 20_000,
      message: 'the press was the last thing this screen ever did: no further registration attempt',
    }).toBeGreaterThanOrEqual(2);
    const [first, second] = after();
    expect(first - pressedAt, 'the press asks at once').toBeLessThan(2_000);
    expect(second - first, 'then the loop keeps its own pace: one request per press, never a faster loop').toBeGreaterThan(4_000);

    // The server is back: nobody presses anything.
    state.registerMode = 'ok-paired';
    await expect(pairedCard(page)).toBeVisible({ timeout: 45_000 });
  }

  const RETRY_CONTROLS = [
    {
      name: '6. Back menu "Retry now"',
      press: async (page: Page) => {
        await pressBack(page);
        const menu = page.getByRole('dialog', { name: 'Screen options' });
        await menu.getByRole('button', { name: 'Retry now' }).click();
        await expect(menu).toHaveCount(0);
      },
    },
    { name: '7. reconnect toast "Retry now"', press: (page: Page) => toast(page).getByRole('button', { name: 'Retry now' }).click() },
    { name: '8. reconnect toast "Reset"', press: (page: Page) => toast(page).getByRole('button', { name: 'Reset' }).click() },
  ];
  for (const control of RETRY_CONTROLS) {
    test(`${control.name} — the screen keeps trying after the press, and connects by itself when the server is back`, async ({ page }) => {
      test.setTimeout(150_000);
      const state: MockState = { registerMode: '500', manifestMode: 'ok-empty', registerTimes: [] };
      await installWsStub(page);
      await installMocks(page, state);

      await page.goto(`/player?fp=${FAKE_FINGERPRINT}`);
      await expect(page.getByText('Display', { exact: true })).toBeVisible({ timeout: 30_000 }); // mounted (test 1)
      await pinBackoff(page);
      await pressAndProveItKeepsTrying(page, state, control.press);
    });
  }

  // The same buttons, second branch: they registered again only while the page
  // held NO screen id. A browser player unpaired in place (no APK to reload it)
  // still holds its old one, so "Retry now" cancelled the loop's timer and
  // asked for content the retired credential can never fetch.
  test('9. "Retry now" while registering again after an in-page unpair keeps registering too', async ({ page }) => {
    test.setTimeout(150_000);
    const state: MockState = { registerMode: 'ok-paired', manifestMode: 'ok-empty', registerTimes: [] };
    await installWsStub(page);
    await installMocks(page, state);
    await page.route('**/api/v1/screens/unpair/**', (route) => {
      state.registerMode = '500'; // the server takes the unpair, then goes away
      return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: '{"ok":true}' });
    });

    await page.goto(`/player?fp=${FAKE_FINGERPRINT}`);
    await expect(pairedCard(page)).toBeVisible({ timeout: 30_000 });
    await pinBackoff(page);
    await page.locator('[data-edu-unpair]').click();
    await page.getByRole('alertdialog', { name: 'Unpair this screen?' }).getByRole('button', { name: 'Unpair', exact: true }).click();
    await expect(pairedCard(page)).toHaveCount(0);
    await pressAndProveItKeepsTrying(page, state, (p) => toast(p).getByRole('button', { name: 'Retry now' }).click());
  });
});
