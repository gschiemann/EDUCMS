import { test, expect, type Page, type Route } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

/**
 * WEB DISPLAY FORMS — a Google Sheets link on a screen shows Google's display
 * form, direct and fitted, instead of the mobile page "giant" and scrolling
 * off to the right (2026-12-15; lib/web-content/display-url.ts, FitWebFrame).
 *
 * Google is never contacted: every https://docs.google.com request is answered
 * by a local stand-in page (a 1234-px-wide table, the width measured on a real
 * sheet) and recorded, so the test sees exactly which address the player asked
 * for. The player itself is the real /player route with a fully mocked API.
 * Repo is PUBLIC — every id below is fake.
 */

const FAKE_SCREEN_ID = 'test-screen-0000webforms';
const FAKE_TENANT_ID = 'test-tenant-0000webforms';
const FAKE_DEVICE_TOKEN = 'fake.device.token.webforms';
const FAKE_FINGERPRINT = 'test-fp-web-display-forms';

const SHEET_ID = '1FakeSheetId-for_tests0000';
const TYPED_SHEET = `https://docs.google.com/spreadsheets/d/${SHEET_ID}/edit?usp=sharing#gid=7`;
const DISPLAY_SHEET = `https://docs.google.com/spreadsheets/d/${SHEET_ID}/preview?gid=7`;
const OTHER_SITE = 'https://example.com/scoreboard';

const STANDIN = fs.readFileSync(path.join(__dirname, 'fixtures', 'google-sheet-standin.html'), 'utf8');

type Shape =
  | { kind: 'url'; url: string; playback?: Record<string, unknown> }
  | { kind: 'zone'; url: string }
  | { kind: 'tabs'; url: string };

function manifestFor(shape: Shape) {
  const base = { tenantId: FAKE_TENANT_ID, tenantName: 'Test Tenant', orientation: 'LANDSCAPE', isEmergency: false };
  if (shape.kind === 'url') {
    return {
      ...base,
      ...(shape.playback ? { playback: shape.playback } : {}),
      playlists: [{
        id: 'pl-web',
        name: 'Web',
        items: [{ item_id: 'item-web-1', asset_id: 'asset-web-1', sequence: 0, duration_ms: 60_000, url: shape.url, mime_type: 'text/html' }],
      }],
    };
  }
  const zone = shape.kind === 'zone'
    ? { id: 'z-web', x: 0, y: 0, width: 50, height: 50, zIndex: 1, widgetType: 'WEBPAGE', defaultConfig: { url: shape.url } }
    : {
        id: 'z-tabs', x: 0, y: 0, width: 100, height: 100, zIndex: 1, widgetType: 'WEBSITE_TABS',
        defaultConfig: { tabs: [{ id: 'sheet', name: 'Sheet', url: shape.url, embed: 'ok' }], barPosition: 'top', showHome: false },
      };
  return {
    ...base,
    playlists: [{
      id: 'pl-tpl',
      name: 'Template',
      template: { id: 'tpl-web', name: 'Template', bgColor: '#0f172a', screenWidth: 1920, screenHeight: 1080, zones: [zone] },
      items: [],
    }],
  };
}

async function installMocks(page: Page, shape: Shape): Promise<{ googleRequests: string[] }> {
  const googleRequests: string[] = [];
  const ok = (route: Route, body: unknown, status = 200) =>
    route.fulfill({ status, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify(body) });

  await page.route(/http:\/\/api\.invalid\/.*/, (route) => route.fulfill({ status: 204, body: '' }));
  await page.route('**/api/v1/**', (route) => route.fulfill({ status: 204, body: '' }));
  await page.route('**/api/v1/screens/register', (route) =>
    ok(route, { paired: true, screenId: FAKE_SCREEN_ID, name: 'Test Screen', deviceToken: FAKE_DEVICE_TOKEN }));
  await page.route(`**/api/v1/screens/${FAKE_SCREEN_ID}/manifest*`, (route) => ok(route, manifestFor(shape)));
  await page.route(`**/api/v1/screens/${FAKE_SCREEN_ID}/emergency-assets`, (route) => ok(route, { assets: [], setHash: 'empty-fake-hash' }));
  await page.route(/\/api\/v1\/screens\/status\//, (route) =>
    ok(route, { paired: true, screenId: FAKE_SCREEN_ID, name: 'Test Screen', tenantId: FAKE_TENANT_ID }));
  await page.route('**/api/v1/emergency/status*', (route) => ok(route, { active: [] }));
  await page.route('**/api/v1/player/latest-version-public', (route) => ok(route, {}));
  await page.route('**/api/v1/player/update-check', (route) => ok(route, { available: false }));
  await page.route('**/api/v1/proxy/web*', (route) =>
    route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><body style="margin:0"><h1>proxied page</h1></body>' }));
  // The stand-in for Google — never the real thing.
  await page.route(/^https:\/\/(docs|drive)\.google\.com\//, (route) => {
    googleRequests.push(route.request().url());
    return route.fulfill({ status: 200, contentType: 'text/html', body: STANDIN });
  });
  return { googleRequests };
}

type ProbeWindow = Window & {
  __posted?: string[];
  EduCmsNativeChannel?: { postMessage: (m: string) => void };
  __eduCmsNativeChannelMethods?: string[];
  EventSource?: unknown;
  WebSocket: unknown;
};
type WsCtor = new (url: string, protocols?: string | string[]) => WebSocket;

/** Same delegating WS / SSE stub as url-asset-ledfit.spec.ts (player rule 14). */
async function installHarness(page: Page, opts: { apk?: boolean } = {}) {
  await page.addInitScript(({ deviceToken, fingerprint, apk }) => {
    try {
      localStorage.setItem('edu_device_token', deviceToken);
      localStorage.setItem('edu_device_fp', fingerprint);
    } catch { /* ignore */ }
    const w = window as unknown as ProbeWindow;
    if (apk) {
      const posted: string[] = [];
      w.__posted = posted;
      w.EduCmsNativeChannel = { postMessage: (m: string) => { posted.push(m); } };
      w.__eduCmsNativeChannelMethods = ['heartbeat', 'showUrlOverlay', 'hideUrlOverlay'];
    }
    const RealWS = window.WebSocket;
    function StubWebSocket(this: unknown, url: string, protocols?: unknown) {
      if (!url.includes('/realtime')) return new (RealWS as unknown as WsCtor)(url, protocols as string | string[] | undefined);
      const inst: Record<string, unknown> = {
        url, readyState: RealWS.CONNECTING, onopen: null, onmessage: null, onerror: null, onclose: null,
        send() {}, close() { (this as { readyState: number }).readyState = RealWS.CLOSED; },
        addEventListener() {}, removeEventListener() {},
      };
      setTimeout(() => {
        inst.readyState = RealWS.OPEN;
        if (typeof inst.onopen === 'function') (inst.onopen as (e: Event) => void).call(null, new Event('open'));
        setTimeout(() => {
          const authOk = { type: 'AUTH_OK', data: { deviceId: 'fake-device', expiresAt: Date.now() + 3600_000, serverTime: Date.now() }, idempotencyKey: 'auth-ok-1', timestamp: Date.now() };
          if (typeof inst.onmessage === 'function') (inst.onmessage as (e: MessageEvent) => void).call(null, new MessageEvent('message', { data: JSON.stringify(authOk) }));
        }, 10);
      }, 5);
      return inst;
    }
    for (const k of ['CONNECTING', 'OPEN', 'CLOSING', 'CLOSED'] as const) (StubWebSocket as unknown as Record<string, number>)[k] = RealWS[k];
    try { Object.defineProperty(window, 'WebSocket', { value: StubWebSocket, writable: true, configurable: true }); } catch { w.WebSocket = StubWebSocket; }
    class StubEventSource { url: string; readyState = 0; onopen = null; onmessage = null; onerror = null; constructor(u: string) { this.url = u; } addEventListener() {} close() {} }
    w.EventSource = StubEventSource;
  }, { deviceToken: FAKE_DEVICE_TOKEN, fingerprint: FAKE_FINGERPRINT, apk: !!opts.apk });
}

async function expectFitted(page: Page, frameSel: string, expected: { layoutW: number; layoutH: number; scale: number; boxW: number; boxH: number }) {
  const frame = page.locator(frameSel);
  await expect
    .poll(async () => frame.evaluate((el) => {
      const cs = getComputedStyle(el);
      return { width: cs.width, height: cs.height, transform: cs.transform, sandbox: el.getAttribute('sandbox') };
    }), { timeout: 30_000 })
    .toEqual({
      width: `${expected.layoutW}px`,
      height: `${expected.layoutH}px`,
      transform: expected.scale === 1 ? 'none' : `matrix(${expected.scale}, 0, 0, ${expected.scale}, 0, 0)`,
      sandbox: 'allow-scripts allow-popups-to-escape-sandbox',
    });
  await expect(frame.locator('xpath=..')).toHaveAttribute('data-fit-scale', String(expected.scale));
  const box = await frame.boundingBox();
  expect(Math.round(box!.width)).toBe(expected.boxW);
  expect(Math.round(box!.height)).toBe(expected.boxH);
  // Nothing scrolls sideways: not the player page, not the sheet in the frame.
  const pageOverflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(pageOverflow).toBeLessThanOrEqual(0);
  const inner = page.frameLocator(frameSel).locator('#grid');
  await expect(inner).toBeVisible();
  const innerOverflow = await inner.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(innerOverflow).toBeLessThanOrEqual(0);
}

const DIRECT = `iframe[src="${DISPLAY_SHEET}"]`;

test.describe('Google display forms on the player', () => {
  for (const vp of [
    { w: 960, h: 540, fit: { layoutW: 1280, layoutH: 720, scale: 0.75, boxW: 960, boxH: 540 } },
    { w: 1920, h: 1080, fit: { layoutW: 1920, layoutH: 1080, scale: 1, boxW: 1920, boxH: 1080 } },
  ]) {
    test(`a Sheets link as a URL asset plays direct and fitted at ${vp.w}×${vp.h}`, async ({ page }) => {
      test.setTimeout(120_000);
      await page.setViewportSize({ width: vp.w, height: vp.h });
      const { googleRequests } = await installMocks(page, { kind: 'url', url: TYPED_SHEET });
      await installHarness(page);
      await page.goto(`/player?fp=${FAKE_FINGERPRINT}`, { waitUntil: 'domcontentloaded' });

      await expect(page.locator(DIRECT)).toBeVisible({ timeout: 60_000 });
      expect(await page.locator('iframe[src*="proxy/web"]').count()).toBe(0);
      await expectFitted(page, DIRECT, vp.fit);
      expect(googleRequests.length).toBeGreaterThan(0);
      for (const u of googleRequests) expect(u).toBe(DISPLAY_SHEET);
    });
  }

  test('a non-Google URL asset is unchanged: still proxied', async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 960, height: 540 });
    const { googleRequests } = await installMocks(page, { kind: 'url', url: OTHER_SITE });
    await installHarness(page);
    await page.goto(`/player?fp=${FAKE_FINGERPRINT}`, { waitUntil: 'domcontentloaded' });
    const proxied = page.locator(`iframe[src*="proxy/web?url=${encodeURIComponent(OTHER_SITE)}"]`);
    await expect(proxied).toBeVisible({ timeout: 60_000 });
    expect(await page.locator('[data-web-fit]').count()).toBe(0);
    expect(googleRequests).toEqual([]);
  });

  test('kill switch off (playback.webDisplayForms: off): the Sheets link is proxied exactly as typed', async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 960, height: 540 });
    const { googleRequests } = await installMocks(page, { kind: 'url', url: TYPED_SHEET, playback: { loopMode: 'native', mediaFit: 'fill', webDisplayForms: 'off' } });
    await installHarness(page);
    await page.goto(`/player?fp=${FAKE_FINGERPRINT}`, { waitUntil: 'domcontentloaded' });
    await expect(page.locator(`iframe[src*="proxy/web?url=${encodeURIComponent(TYPED_SHEET)}"]`)).toBeVisible({ timeout: 60_000 });
    expect(await page.locator('[data-web-fit]').count()).toBe(0);
    expect(googleRequests).toEqual([]);
  });

  test('on the APK: a Sheets link takes the fitted frame, not the native viewer', async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 960, height: 540 });
    await installMocks(page, { kind: 'url', url: TYPED_SHEET });
    await installHarness(page, { apk: true });
    await page.goto(`/player?fp=${FAKE_FINGERPRINT}&client=android&w=960&h=540`, { waitUntil: 'domcontentloaded' });
    await expect(page.locator(DIRECT)).toBeVisible({ timeout: 60_000 });
    await expectFitted(page, DIRECT, { layoutW: 1280, layoutH: 720, scale: 0.75, boxW: 960, boxH: 540 });
    const posted: string[] = await page.evaluate(() => (window as unknown as ProbeWindow).__posted || []);
    expect(posted.filter((m) => m.includes('showUrlOverlay'))).toEqual([]);
  });

  test('on the APK: a non-Google URL still goes to the native viewer, unchanged', async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 960, height: 540 });
    await installMocks(page, { kind: 'url', url: OTHER_SITE });
    await installHarness(page, { apk: true });
    await page.goto(`/player?fp=${FAKE_FINGERPRINT}&client=android&w=960&h=540`, { waitUntil: 'domcontentloaded' });
    await expect
      .poll(async () => (await page.evaluate(() => (window as unknown as ProbeWindow).__posted || [])).filter((m) => m.includes('showUrlOverlay')), { timeout: 60_000 })
      .toEqual([expect.stringContaining(OTHER_SITE)]);
    expect(await page.locator('[data-web-fit]').count()).toBe(0);
  });

  test('a WEBPAGE zone in a template fits the zone (960-wide zone → 0.75)', async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 1920, height: 1080 });
    const { googleRequests } = await installMocks(page, { kind: 'zone', url: TYPED_SHEET });
    await installHarness(page);
    await page.goto(`/player?fp=${FAKE_FINGERPRINT}`, { waitUntil: 'domcontentloaded' });
    await expect(page.locator(DIRECT)).toBeVisible({ timeout: 60_000 });
    await expectFitted(page, DIRECT, { layoutW: 1280, layoutH: 720, scale: 0.75, boxW: 960, boxH: 540 });
    for (const u of googleRequests) expect(u).toBe(DISPLAY_SHEET);
  });

  test('a Website Tabs tab opens the display form', async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 1920, height: 1080 });
    await installMocks(page, { kind: 'tabs', url: TYPED_SHEET });
    await installHarness(page);
    await page.goto(`/player?fp=${FAKE_FINGERPRINT}`, { waitUntil: 'domcontentloaded' });
    await expect(page.locator('iframe[data-testid="website-tabs-frame"]')).toHaveAttribute('src', DISPLAY_SHEET, { timeout: 60_000 });
  });
});
