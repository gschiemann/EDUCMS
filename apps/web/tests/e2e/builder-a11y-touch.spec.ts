/**
 * BUILDER — owner-reported (2026-12-12), in real browsers.
 *
 * B23  Image alt text never reached the image: the canvas, fullscreen Preview
 *      and the player all rendered alt="" for an IMAGE whose Properties
 *      "Alt text (for screen readers)" said "North entrance with ramp".
 *      Checked here: the canvas <img> alt; the accessibility tree of Preview
 *      and of the player with one INFORMATIVE and one DECORATIVE image (in
 *      Chromium also the browser's own AX tree over CDP).
 * B26  A Tab-focused zone showed no focus ring (pixels identical to unfocused).
 *      Checked: pixels change on focus, the ring is not the selection ring,
 *      Enter selects the focused zone, Delete acts on the selection, and the
 *      ring's on-screen width is the same at 50 % and 200 % zoom.
 * Group handles (owner-reported): with two images Shift-selected, Tab walked
 *      the eight group-resize buttons inside an aria-hidden box (focus on
 *      controls no screen reader could see). Checked: tabbing on from the last
 *      selected object, every focused element is exposed by role with a name,
 *      all eight handles are reached, and arrow keys on a handle resize the group.
 * B27  Touch drag failed on a 1180×820 touch viewport (pointercancel, no
 *      movement; with touch-action: none, pointerup but still no movement).
 *      Chromium: real touch input through CDP (Input.dispatchTouchEvent), the
 *      owner's exact gesture. WebKit: Playwright has no touch-move API for
 *      WebKit, so it gets hasTouch + computed touch-action + synthetic
 *      pointerType:"touch" events (including the implicit-capture hand-off a
 *      real touch produces). Real iPad / Android tablets are NOT covered here.
 *
 *   E2E_BASE=http://localhost:3100 pnpm exec playwright test -c playwright.sandbox.config.ts \
 *     tests/e2e/builder-a11y-touch.spec.ts --project=chromium --project=webkit
 */
import { test, expect, type Page, type Route } from '@playwright/test';
import { E2E_ORIGIN } from './helpers/e2e-origin';

const SCHOOL_ID = 'e2e-school';
const TEMPLATE_ID = 'e2e-a11y-touch-template';
const ORIGIN = E2E_ORIGIN;
const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': ORIGIN,
  'Access-Control-Allow-Credentials': 'true',
  'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
  'Access-Control-Allow-Headers': 'authorization,content-type,x-csrf-token,x-requested-with',
};
const FAKE_USER = { id: 'u1', email: 'e2e@example.com', role: 'SCHOOL_ADMIN', tenantId: SCHOOL_ID, canTriggerPanic: false };

const ALT = 'North entrance with ramp';
const IMG_INFO = 'https://img.e2e-a11y.test/north-entrance.png';
const IMG_DECO = 'https://img.e2e-a11y.test/border-flourish.png';
// Answers 404: a described image whose load fails must paint nothing on the glass.
const IMG_BROKEN = 'https://img.e2e-a11y.test/missing-poster.png';
// A 1×1 PNG — the images only need to load.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==', 'base64');

const ZONES = [
  // The owner's B26/B27 objects: "First" at (10 %, 20 %), "Second" beside it.
  { id: 'zone-first', templateId: TEMPLATE_ID, name: 'First', widgetType: 'TEXT', x: 10, y: 20, width: 22, height: 16, zIndex: 1, sortOrder: 0, defaultConfig: { text: 'First' }, sceneId: null },
  { id: 'zone-second', templateId: TEMPLATE_ID, name: 'Second', widgetType: 'TEXT', x: 45, y: 20, width: 22, height: 16, zIndex: 2, sortOrder: 1, defaultConfig: { text: 'Second' }, sceneId: null },
  // B23: one informative image (saved after the fix: config.alt) and one
  // decorative image whose old description must NOT be announced.
  { id: 'zone-img-info', templateId: TEMPLATE_ID, name: 'Entrance photo', widgetType: 'IMAGE', x: 10, y: 60, width: 20, height: 25, zIndex: 3, sortOrder: 2, defaultConfig: { assetUrl: IMG_INFO, assetName: 'north-entrance.png', alt: ALT, fit: 'cover' }, sceneId: null },
  { id: 'zone-img-deco', templateId: TEMPLATE_ID, name: 'Flourish', widgetType: 'IMAGE', x: 45, y: 60, width: 20, height: 25, zIndex: 4, sortOrder: 3, defaultConfig: { assetUrl: IMG_DECO, alt: 'Gold swirl', altDecorative: true, fit: 'cover' }, sceneId: null },
  { id: 'zone-img-broken', templateId: TEMPLATE_ID, name: 'Poster', widgetType: 'IMAGE', x: 75, y: 60, width: 15, height: 25, zIndex: 5, sortOrder: 4, defaultConfig: { assetUrl: IMG_BROKEN, alt: 'Missing poster', fit: 'cover' }, sceneId: null },
];
const TEMPLATE = {
  id: TEMPLATE_ID, name: 'E2E a11y touch board', tenantId: SCHOOL_ID, isSystem: false,
  screenWidth: 1920, screenHeight: 1080, bgColor: '#ffffff', zones: ZONES, scenes: [],
};

async function routeImages(page: Page) {
  await page.route('https://img.e2e-a11y.test/**', (route) => route.request().url() === IMG_BROKEN
    ? route.fulfill({ status: 404, contentType: 'text/plain', body: 'gone' })
    : route.fulfill({ status: 200, contentType: 'image/png', body: PNG, headers: { 'Access-Control-Allow-Origin': '*' } }));
}

async function installApiMocks(page: Page) {
  const cors = (route: Route, respond: () => unknown) =>
    route.request().method() === 'OPTIONS' ? route.fulfill({ status: 204, headers: CORS_HEADERS, body: '' }) : respond();
  const okJson = (route: Route, body: unknown, status = 200) =>
    cors(route, () => route.fulfill({ status, contentType: 'application/json', headers: CORS_HEADERS, body: JSON.stringify(body) }));
  const empty = (route: Route) => cors(route, () => route.fulfill({ status: 204, headers: CORS_HEADERS, body: '' }));
  await page.route(/http:\/\/api\.invalid\/.*/, empty);
  await page.route('**/api/v1/**', empty);
  await page.route('**/auth/me', (route) => okJson(route, FAKE_USER));
  await page.route('**/tenants', (route) => okJson(route, [{ id: SCHOOL_ID, name: 'E2E School', slug: SCHOOL_ID, vertical: 'K12' }]));
  await page.route('**/tenants/accessible', (route) => okJson(route, [{ id: SCHOOL_ID, name: 'E2E School', slug: SCHOOL_ID }]));
  await page.route(`**/templates/${TEMPLATE_ID}`, (route) => okJson(route, TEMPLATE));
  await page.route(`**/templates/${TEMPLATE_ID}/**`, (route) => okJson(route, TEMPLATE));
  await page.route(`**/templates/${TEMPLATE_ID}/versions**`, (route) => okJson(route, []));
  await page.route('**/templates', (route) => okJson(route, [TEMPLATE]));
  await page.route('**/branding/me', (route) => okJson(route, {}));
  await page.route('**/screens', (route) => okJson(route, []));
  await page.route('**/playlists', (route) => okJson(route, []));
  await page.route('**/assets**', (route) => okJson(route, []));
  await routeImages(page);
}

async function openBuilder(page: Page, viewport = { width: 1440, height: 900 }) {
  await installApiMocks(page);
  await page.addInitScript(() => {
    try { localStorage.setItem('edu_cms_eula_accepted_v1.0', '1'); } catch { /* ignore */ }
  });
  await page.setViewportSize(viewport);
  await page.goto(`/${SCHOOL_ID}/templates/builder/${TEMPLATE_ID}`, { waitUntil: 'domcontentloaded' });
  await page.locator('[data-template-canvas] [data-zone-id="zone-second"]').first().waitFor({ state: 'visible', timeout: 120_000 });
}

const canvasZone = (page: Page, id: string) => page.locator(`[data-template-canvas] [data-zone-id="${id}"]`);
const chrome = (page: Page, id: string) => page.locator(`[data-selection-chrome="${id}"]`);

/** Chromium only: the browser's own accessibility tree for an element. */
async function chromiumAx(page: Page, selector: string): Promise<{ ignored: boolean; role?: string; name?: string }> {
  const cdp = await page.context().newCDPSession(page);
  const { root } = await cdp.send('DOM.getDocument', { depth: -1 });
  const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector });
  const { nodes } = await cdp.send('Accessibility.getPartialAXTree', { nodeId, fetchRelatives: false }) as { nodes: Array<{ ignored: boolean; role?: { value: string }; name?: { value: string } }> };
  await cdp.detach();
  const n = nodes[0];
  return { ignored: n.ignored, role: n.role?.value, name: n.name?.value };
}

async function expectInformativeAndDecorative(page: Page, scope: string, browserName: string) {
  const root = page.locator(scope);
  const info = root.locator(`img[src="${IMG_INFO}"]`).first();
  const deco = root.locator(`img[src="${IMG_DECO}"]`).first();
  await expect(info).toHaveAttribute('alt', ALT, { timeout: 60_000 });
  await expect(deco).toHaveAttribute('alt', '');
  // Accessibility tree (Playwright's ARIA engine, both browsers): the
  // informative image is an img named by the author; the decorative one is not
  // exposed at all, and neither announces a file name.
  await expect(root.getByRole('img', { name: ALT })).toHaveCount(1);
  await expect(root.getByRole('img', { name: /Gold swirl|border-flourish|north-entrance\.png/ })).toHaveCount(0);
  if (browserName === 'chromium') {
    const a = await chromiumAx(page, `${scope} img[src="${IMG_INFO}"]`);
    expect(a.ignored).toBe(false);
    expect(a.role).toBe('image');
    expect(a.name).toBe(ALT);
    const d = await chromiumAx(page, `${scope} img[src="${IMG_DECO}"]`);
    // Chromium exposes alt="" images as ignored / presentation, never named.
    expect(d.ignored || d.role === 'none' || d.role === 'presentation').toBe(true);
    expect(d.name || '').toBe('');
  }
}

test.describe('B23 — image alt text reaches the image', () => {
  test.setTimeout(240_000);

  test('canvas <img> carries the author\'s alt; typing in Properties updates it; decorative is alt=""', async ({ page }) => {
    await openBuilder(page);
    await expect(canvasZone(page, 'zone-img-info').locator('img')).toHaveAttribute('alt', ALT, { timeout: 60_000 });
    await expect(canvasZone(page, 'zone-img-deco').locator('img')).toHaveAttribute('alt', '');
    // Edit through the real Properties field.
    await canvasZone(page, 'zone-img-info').click({ position: { x: 6, y: 6 } });
    const field = page.getByLabel('Alt text (for screen readers)');
    await expect(field).toHaveValue(ALT);
    await field.fill('Ramp at the north entrance');
    await expect(canvasZone(page, 'zone-img-info').locator('img')).toHaveAttribute('alt', 'Ramp at the north entrance');
    // The decorative switch silences it without losing the words.
    await page.getByRole('switch', { name: /Decorative image/ }).click();
    await expect(canvasZone(page, 'zone-img-info').locator('img')).toHaveAttribute('alt', '');
    await expect(field).toBeDisabled();
    await expect(field).toHaveValue('Ramp at the north entrance');
  });

  test('fullscreen Preview: accessibility tree has the informative image by name, not the decorative one', async ({ page, browserName }) => {
    await openBuilder(page);
    await page.getByRole('button', { name: 'Open fullscreen preview at native resolution' }).click();
    const dialog = page.getByRole('dialog', { name: /^Preview:/ });
    await expect(dialog).toBeVisible({ timeout: 60_000 });
    await expectInformativeAndDecorative(page, '[role="dialog"][aria-label^="Preview:"]', browserName);
  });
});

// ── B23 on the player (same mocked device harness as player-canvas-geometry.spec.ts) ──
const FAKE_SCREEN_ID = '00000000-0000-4000-8000-0000000000c7';
const FAKE_TENANT_ID = '00000000-0000-4000-8000-0000000000d7';
const BOOT_TOKEN = `test.${Buffer.from(JSON.stringify({ kind: 'device', sub: FAKE_SCREEN_ID, tenantId: FAKE_TENANT_ID, exp: 4_102_444_800 })).toString('base64url')}.not-a-real-signature`;

async function installPlayerMocks(page: Page) {
  const ok = (route: Route, body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  await page.addInitScript(({ token }) => { try { localStorage.setItem('edu_device_token', token); } catch { /* ignore */ } }, { token: BOOT_TOKEN });
  await page.addInitScript(() => {
    // Stub only the player's /realtime socket; everything else (HMR) is real.
    type StubSocket = { url: string; readyState: number; onopen: ((ev: unknown) => void) | null; onmessage: null; onerror: null; onclose: null; send(): void; close(): void; addEventListener(): void; removeEventListener(): void };
    const RealWS = window.WebSocket;
    function StubOrReal(url: string, protocols?: string | string[]): WebSocket | StubSocket {
      if (!String(url).includes('/realtime')) return new RealWS(url, protocols);
      const inst: StubSocket = { url, readyState: 0, onopen: null, onmessage: null, onerror: null, onclose: null, send() {}, close() { inst.readyState = 3; }, addEventListener() {}, removeEventListener() {} };
      setTimeout(() => { inst.readyState = 1; inst.onopen?.({}); }, 5);
      return inst;
    }
    Object.assign(StubOrReal, { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 });
    (window as unknown as { WebSocket: unknown }).WebSocket = StubOrReal;
  });
  await page.route('**/api/v1/screens/register', (route) => ok(route, { screenId: FAKE_SCREEN_ID, deviceToken: BOOT_TOKEN, paired: true, tenantId: FAKE_TENANT_ID, tenantName: 'A11y Tenant', status: 'ONLINE' }));
  await page.route(`**/api/v1/screens/${FAKE_SCREEN_ID}/manifest*`, (route) => ok(route, {
    screenId: FAKE_SCREEN_ID, screenName: 'A11y Screen', tenantId: FAKE_TENANT_ID, tenantName: 'A11y Tenant',
    orientation: 'LANDSCAPE', isDrill: false, isEmergency: false,
    playlists: [{ id: 'pl-a11y', name: 'A11y', contentRev: 'a11y', items: [], template: { id: TEMPLATE_ID, name: TEMPLATE.name, bgColor: '#ffffff', screenWidth: 1920, screenHeight: 1080, zones: ZONES.filter((z) => z.widgetType === 'IMAGE') } }],
  }));
  await page.route(`**/api/v1/screens/${FAKE_SCREEN_ID}/status`, (route) => ok(route, { ok: true }));
  await page.route(`**/api/v1/screens/${FAKE_SCREEN_ID}/cache-status`, (route) => route.fulfill({ status: 204, body: '' }));
  await page.route(`**/api/v1/screens/${FAKE_SCREEN_ID}/render-proof`, (route) => ok(route, { ok: true }, 201));
  await page.route(`**/api/v1/screens/${FAKE_SCREEN_ID}/telemetry`, (route) => ok(route, { ok: true }));
  await page.route(`**/api/v1/screens/${FAKE_SCREEN_ID}/emergency-rev*`, (route) => ok(route, { rev: 'a11y' }));
  await page.route('**/api/v1/emergency/status*', (route) => ok(route, { active: [] }));
  await page.route('**/api/v1/emergency/messages*', (route) => ok(route, { active: [] }));
  await page.route('**/api/v1/notifications/**', (route) => route.fulfill({ status: 204, body: '' }));
  await page.route('**/api/v1/player/latest-version-public', (route) => ok(route, {}));
  await page.route('**/api/v1/player/update-check', (route) => ok(route, { available: false }));
  await page.route('**/api/v1/realtime/time*', (route) => ok(route, { serverTime: Date.now() }));
  await routeImages(page);
}

test.describe('B23 — player', () => {
  test.use({ viewport: { width: 1920, height: 1080 }, serviceWorkers: 'block' });
  test('the player\'s accessibility tree has the informative image by name, not the decorative one', async ({ page, browserName }) => {
    test.setTimeout(240_000);
    await installPlayerMocks(page);
    await page.goto('/player?fp=test-fp-a11y&w=1920&h=1080');
    await expect(page.locator('[data-edu-player-root="template"]')).toBeVisible({ timeout: 120_000 });
    await expectInformativeAndDecorative(page, '[data-edu-player-root="template"]', browserName);
    // A described image whose load fails keeps its alt but paints nothing —
    // no broken-image icon, no alt text on the glass.
    const broken = page.locator(`[data-edu-player-root="template"] img[src="${IMG_BROKEN}"]`).first();
    await expect(broken).toHaveAttribute('alt', 'Missing poster');
    await expect.poll(() => broken.evaluate((el) => getComputedStyle(el).visibility)).toBe('hidden');
    await expect(page.locator('[data-edu-player-root="template"] img[src="' + IMG_INFO + '"]').first()).toBeVisible();
  });
});

// ── B26 ─────────────────────────────────────────────────────────────────────
test.describe('B26 — keyboard focus ring', () => {
  test.setTimeout(240_000);

  test('Tab focus draws a visible ring that is not the selection ring; Enter selects; Delete acts on the selection', async ({ page }) => {
    await openBuilder(page);
    const first = canvasZone(page, 'zone-first');
    const second = canvasZone(page, 'zone-second');
    // Owner repro: focus "First", Enter to select it.
    await first.focus();
    await page.keyboard.press('Enter');
    await expect(chrome(page, 'zone-first')).toBeVisible();
    // Park focus on First's predecessor-free state, then Tab to Second with the KEYBOARD (so :focus-visible applies).
    const unfocused = await second.screenshot();
    await page.keyboard.press('Tab');
    await expect(second).toBeFocused();
    expect(await second.evaluate((el) => el.matches(':focus-visible'))).toBe(true);
    // Pixels change (they were identical before the fix).
    const focused = await second.screenshot();
    expect(Buffer.compare(unfocused, focused)).not.toBe(0);
    // The ring is a dashed amber layer — not the selection's solid indigo.
    const ring = await second.evaluate((el) => {
      const s = getComputedStyle(el, '::after');
      return { content: s.content, style: s.borderTopStyle, color: s.borderTopColor, width: s.borderTopWidth };
    });
    expect(ring.content).not.toBe('none');
    expect(ring.style).toBe('dashed');
    expect(ring.color).toBe('rgb(245, 158, 11)');
    const selection = await chrome(page, 'zone-first').evaluate((el) => {
      const s = getComputedStyle(el);
      return { style: s.outlineStyle, color: s.outlineColor };
    });
    expect(selection.style).toBe('solid');
    expect(selection.color).not.toBe(ring.color);
    // Focus did not select Second; Delete acts on the SELECTION ("First").
    await expect(chrome(page, 'zone-second')).toHaveCount(0);
    await page.keyboard.press('Delete');
    await expect(first).toHaveCount(0);
    await expect(second).toHaveCount(1);
    // Enter selects the focused zone.
    await second.focus();
    await page.keyboard.press('Enter');
    await expect(chrome(page, 'zone-second')).toBeVisible();
  });

  test('the ring keeps the same on-screen width at 50 % and 200 % zoom', async ({ page }) => {
    await openBuilder(page);
    const second = canvasZone(page, 'zone-second');
    const ringPx = async () => {
      await second.focus();
      await page.keyboard.press('Shift+Tab');
      await page.keyboard.press('Tab');
      await expect(second).toBeFocused();
      return second.evaluate((el) => {
        const w = parseFloat(getComputedStyle(el, '::after').borderTopWidth);
        // Any transform between the zone and the screen would scale the ring.
        const r = el.getBoundingClientRect();
        return w * (r.width / (el as HTMLElement).offsetWidth);
      });
    };
    const zoomOut = page.getByRole('button', { name: 'Zoom out (preset)' });
    const zoomIn = page.getByRole('button', { name: 'Zoom in (preset)' });
    await page.getByRole('button', { name: 'Reset zoom to 100%' }).click();
    await zoomOut.click(); await zoomOut.click(); // 100 → 75 → 50
    const at50 = await ringPx();
    await page.getByRole('button', { name: 'Reset zoom to 100%' }).click();
    await zoomIn.click(); await zoomIn.click(); await zoomIn.click(); // 100 → 125 → 150 → 200
    const at200 = await ringPx();
    expect(at50).toBeGreaterThanOrEqual(2.5);
    expect(Math.abs(at50 - at200)).toBeLessThan(0.5);
  });
});

// ── Group resize handles ────────────────────────────────────────────────────
test.describe('group resize handles — every tab stop is exposed and named', () => {
  test.setTimeout(240_000);

  test('Tab from the last selected image reaches all eight handles, each exposed by role with a name; arrows resize', async ({ page, browserName }) => {
    await openBuilder(page);
    const info = canvasZone(page, 'zone-img-info');
    const deco = canvasZone(page, 'zone-img-deco');
    await info.click({ position: { x: 6, y: 6 } });
    await deco.click({ position: { x: 6, y: 6 }, modifiers: ['Shift'] });
    await expect(page.locator('[data-group-selection-box]')).toBeVisible();
    await deco.focus();
    const canvas = page.locator('[data-template-canvas]');
    const reached: string[] = [];
    // Safari's Tab passes over buttons unless Option is held.
    const next = browserName === 'webkit' ? 'Alt+Tab' : 'Tab';
    for (let i = 0; i < 14 && reached.filter((l) => l.startsWith('Resize group')).length < 8; i++) {
      await page.keyboard.press(next);
      const f = await page.evaluate(() => {
        const el = document.activeElement as HTMLElement | null;
        if (!el || !el.closest('[data-template-canvas]')) return null;
        const cs = getComputedStyle(el);
        return { label: el.getAttribute('aria-label') || '', hidden: !!el.closest('[aria-hidden="true"]'), outline: `${cs.outlineStyle} ${cs.outlineWidth} ${cs.outlineColor}` };
      });
      if (!f) break; // focus left the canvas
      // A handle reached by Tab shows its own focus indicator (amber, like the zone ring).
      if (f.label.startsWith('Resize group')) expect(f.outline, f.label).toBe('solid 3px rgb(245, 158, 11)');
      expect(f.hidden, `focused "${f.label}" sits inside aria-hidden`).toBe(false);
      expect(f.label.length).toBeGreaterThan(0);
      // Role discovery finds the focused element by its name (aria-hidden would hide it).
      await expect(canvas.getByRole('button', { name: f.label, exact: true }).first()).toBeFocused();
      reached.push(f.label);
    }
    for (const h of ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']) expect(reached).toContain(`Resize group ${h}`);
    // Keyboard resizing from a handle: the right edge moves, the left edge stays.
    const before = { info: (await info.boundingBox())!, deco: (await deco.boundingBox())! };
    const se = canvas.getByRole('button', { name: 'Resize group se', exact: true });
    await se.focus();
    await page.keyboard.press('Shift+ArrowRight');
    await expect(se).toBeFocused();
    const after = { info: (await info.boundingBox())!, deco: (await deco.boundingBox())! };
    expect(Math.abs(after.info.x - before.info.x)).toBeLessThan(1.5);
    expect(after.deco.x + after.deco.width).toBeGreaterThan(before.deco.x + before.deco.width + 20);
    // One undo step puts it back.
    await page.keyboard.press('Control+z');
    await expect.poll(async () => Math.abs((await deco.boundingBox())!.width - before.deco.width)).toBeLessThan(1.5);
  });
});

// ── B27 ─────────────────────────────────────────────────────────────────────
const TABLET = { width: 1180, height: 820 };

test.describe('B27 — touch drag and resize', () => {
  test.use({ hasTouch: true });
  test.setTimeout(240_000);

  async function pointerLog(page: Page) {
    await page.evaluate(() => {
      const w = window as unknown as { __ptr: string[] };
      w.__ptr = [];
      for (const t of ['pointerdown', 'pointerup', 'pointercancel']) {
        window.addEventListener(t, (e) => w.__ptr.push(`${e.type}:${(e as PointerEvent).pointerType}`), true);
      }
    });
  }

  test('zones claim touch (computed touch-action: none); the canvas area keeps scrolling', async ({ page }) => {
    await openBuilder(page, TABLET);
    expect(await canvasZone(page, 'zone-first').evaluate((el) => getComputedStyle(el).touchAction)).toBe('none');
    expect(await page.locator('[data-builder-canvas-area]').evaluate((el) => getComputedStyle(el).touchAction)).toBe('auto');
    expect(await page.locator('[data-template-canvas]').evaluate((el) => getComputedStyle(el).touchAction)).toBe('auto');
  });

  test('Chromium real touch: the owner\'s drag moves the zone, then a touch resize works', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'CDP touch input is Chromium-only; WebKit is covered by the synthetic test below');
    await openBuilder(page, TABLET);
    await pointerLog(page);
    const zone = canvasZone(page, 'zone-first');
    const before = (await zone.boundingBox())!;
    const cdp = await page.context().newCDPSession(page);
    const touch = async (type: 'touchStart' | 'touchMove' | 'touchEnd', x?: number, y?: number) =>
      cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: x!, y: y!, id: 1 }] });
    // Owner's gesture: start 9 px inside the corner, 120 px right / 36 px down over 12 events.
    const sx = before.x + 9; const sy = before.y + 9;
    await touch('touchStart', sx, sy);
    for (let i = 1; i <= 12; i++) await touch('touchMove', sx + (120 * i) / 12, sy + (36 * i) / 12);
    await touch('touchEnd');
    const after = (await zone.boundingBox())!;
    const log = await page.evaluate(() => (window as unknown as { __ptr: string[] }).__ptr);
    expect(log).not.toContain('pointercancel:touch');
    expect(log).toContain('pointerup:touch');
    // It moved (it did not move at all before the fix)…
    expect(after.x - before.x).toBeGreaterThan(100);
    expect(after.y - before.y).toBeGreaterThan(5);
    // …and exactly as far as the same gesture with a MOUSE moves it (snapping
    // and the 4 px threshold apply to both alike).
    await page.keyboard.press('Control+z');
    await expect.poll(async () => Math.abs((await zone.boundingBox())!.x - before.x)).toBeLessThan(1.5);
    await page.mouse.move(sx, sy);
    await page.mouse.down();
    for (let i = 1; i <= 12; i++) await page.mouse.move(sx + (120 * i) / 12, sy + (36 * i) / 12);
    await page.mouse.up();
    const byMouse = (await zone.boundingBox())!;
    expect(Math.abs(byMouse.x - after.x)).toBeLessThan(2);
    expect(Math.abs(byMouse.y - after.y)).toBeLessThan(2);
    await expect(chrome(page, 'zone-first')).toBeVisible();
    // Touch resize from the SE handle.
    const handle = chrome(page, 'zone-first').getByRole('button', { name: 'Resize se' });
    const hb = (await handle.boundingBox())!;
    const hx = hb.x + hb.width / 2; const hy = hb.y + hb.height / 2;
    await touch('touchStart', hx, hy);
    for (let i = 1; i <= 8; i++) await touch('touchMove', hx + 8 * i, hy + 4 * i);
    await touch('touchEnd');
    const resized = (await zone.boundingBox())!;
    expect(resized.width - after.width).toBeGreaterThan(50);
    expect(resized.height - after.height).toBeGreaterThan(20);
    // One undo per gesture: Ctrl+Z undoes the resize, then the move.
    await page.keyboard.press('Control+z');
    const undone = (await zone.boundingBox())!;
    expect(Math.abs(undone.width - after.width)).toBeLessThan(1.5);
    await page.keyboard.press('Control+z');
    const undone2 = (await zone.boundingBox())!;
    expect(Math.abs(undone2.x - before.x)).toBeLessThan(1.5);
    await cdp.detach();
  });

  test('Chromium real touch: a pan outside the zones still scrolls the zoomed canvas area', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'CDP touch input is Chromium-only');
    await openBuilder(page, TABLET);
    const zoomIn = page.getByRole('button', { name: 'Zoom in (preset)' });
    await zoomIn.click(); await zoomIn.click(); await zoomIn.click(); // 200 %
    const area = page.locator('[data-builder-canvas-area]');
    const startScroll = await area.evaluate((el) => el.scrollTop + el.scrollLeft);
    const cdp = await page.context().newCDPSession(page);
    // Swipe up-left from a point over the canvas where no zone is (found by hit-testing).
    const spot = await page.evaluate(() => {
      const a = document.querySelector('[data-builder-canvas-area]')!.getBoundingClientRect();
      for (let fy = 0.9; fy > 0.3; fy -= 0.05) for (let fx = 0.9; fx > 0.3; fx -= 0.05) {
        const x = a.left + a.width * fx; const y = a.top + a.height * fy;
        const hit = document.elementFromPoint(x, y) as HTMLElement | null;
        if (hit && hit.closest('[data-template-canvas]') && !hit.closest('[data-zone-id]') && !hit.closest('button')) return { x, y };
      }
      return null;
    });
    expect(spot).not.toBeNull();
    const { x, y } = spot!;
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 2 }] });
    for (let i = 1; i <= 10; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x - 15 * i, y: y - 25 * i, id: 2 }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await cdp.detach();
    await expect.poll(() => area.evaluate((el) => el.scrollTop + el.scrollLeft)).toBeGreaterThan(startScroll + 50);
  });

  test('WebKit + Chromium (synthetic touch pointers): implicit-capture hand-off does not end the drag; pointercancel restores', async ({ page }) => {
    await openBuilder(page, TABLET);
    const zone = canvasZone(page, 'zone-first');
    const before = (await zone.boundingBox())!;
    const sx = before.x + 9; const sy = before.y + 9;
    const fire = (type: string, x: number, y: number, target: 'zone' | 'window' = 'window') => page.evaluate(({ type, x, y, target }) => {
      const z = document.querySelector('[data-template-canvas] [data-zone-id="zone-first"]') as HTMLElement;
      const el = target === 'zone' ? (z.querySelector('[data-widget-content]') || z) : window;
      const init: PointerEventInit = { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, pointerId: 11, pointerType: 'touch', isPrimary: true, button: type === 'pointermove' ? -1 : 0, buttons: type === 'pointerup' || type === 'pointercancel' ? 0 : 1 };
      el.dispatchEvent(new PointerEvent(type, init));
      // What a real touch does when capture moves off the touched element.
      if (type === 'handoff') z.dispatchEvent(new PointerEvent('lostpointercapture', { bubbles: true, pointerId: 11, pointerType: 'touch' }));
    }, { type, x, y, target });
    await fire('pointerdown', sx, sy, 'zone');
    await fire('pointermove', sx + 10, sy + 3);
    await page.evaluate(() => new Promise(requestAnimationFrame));
    await fire('handoff', 0, 0);
    for (let i = 2; i <= 12; i++) {
      await fire('pointermove', sx + 10 * i, sy + 3 * i);
    }
    await fire('pointerup', sx + 120, sy + 36);
    const after = (await zone.boundingBox())!;
    expect(after.x - before.x).toBeGreaterThan(100);
    expect(after.y - before.y).toBeGreaterThan(5); // snapping may trim the 33 px
    // A cancelled gesture puts it back and leaves nothing to undo.
    await fire('pointerdown', after.x + 9, after.y + 9, 'zone');
    await fire('pointermove', after.x + 29, after.y + 9);
    await page.evaluate(() => new Promise(requestAnimationFrame));
    await fire('pointermove', after.x + 89, after.y + 29);
    const mid = (await zone.boundingBox())!;
    expect(mid.x - after.x).toBeGreaterThan(40);
    await fire('pointercancel', after.x + 89, after.y + 29);
    const restored = (await zone.boundingBox())!;
    expect(Math.abs(restored.x - after.x)).toBeLessThan(1.5);
    expect(Math.abs(restored.y - after.y)).toBeLessThan(1.5);
    // Ctrl+Z undoes the completed move only (the cancelled one left no entry).
    await page.keyboard.press('Control+z');
    const undone = (await zone.boundingBox())!;
    expect(Math.abs(undone.x - before.x)).toBeLessThan(1.5);
  });
});
