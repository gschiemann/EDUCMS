/**
 * TEXT THAT DOES NOT FIT ITS BOX — owner-reported bug (2026-12-12), in a real
 * browser. Run it in Chromium AND WebKit.
 *
 * Reported case: a 1920×1080 template, a plain text box 28% wide by 10% high,
 * 72 px text, "Doors open at 6 PM" / "West entrance only". It saved with no
 * warning and the screen showed cut-off lines; Review said nothing.
 *
 * For every case below the test asks TWO independent questions and requires
 * the same answer:
 *   1. the editor's Review tab — does it report "Text is cut off" for it?
 *   2. the PLAYER (the real /player page, native resolution, mocked manifest)
 *      — is any line of text drawn partly or wholly outside a box that clips
 *      it? Measured here from the text's own line boxes (Range rects),
 *      independently of the product's measuring code.
 * Landscape 1920×1080 and portrait 1080×1920; different fonts, an explicit
 * line break, a long unbroken word, and a font that loads late.
 *
 *   E2E_BASE=http://localhost:3111 npx playwright test -c playwright.sandbox.config.ts \
 *     tests/e2e/text-fit.spec.ts --project=webkit --workers=1 --trace off
 * The dev server must run with NEXT_PUBLIC_API_URL=http://api.invalid/api/v1.
 */
import { test, expect, type Page, type Route } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { E2E_ORIGIN } from './helpers/e2e-origin';

const SCHOOL_ID = 'e2e-school';
const CORS: Record<string, string> = {
  'Access-Control-Allow-Origin': E2E_ORIGIN,
  'Access-Control-Allow-Credentials': 'true',
  'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
  'Access-Control-Allow-Headers': 'authorization,content-type,x-csrf-token,x-requested-with',
};
const FAKE_USER = { id: 'u1', email: 'e2e@example.com', role: 'SCHOOL_ADMIN', tenantId: SCHOOL_ID, canTriggerPanic: false };

// A narrow web font served LATE (2.5 s): with the fallback font the "late"
// case's text needs more room than with the real one.
const LATE_FONT_FILE = (() => {
  const root = path.resolve(__dirname, '../../../../node_modules/.pnpm');
  const dir = fs.readdirSync(root).find((d) => d.startsWith('@fontsource+barlow-condensed@'));
  return dir ? path.join(root, dir, 'node_modules/@fontsource/barlow-condensed/files/barlow-condensed-latin-600-normal.woff2') : '';
})();
const LATE_FONT_CSS = "@font-face{font-family:'LateCondensed';src:url('/e2e-fonts/late-condensed.woff2') format('woff2');font-weight:100 900;font-display:swap}";

// `px`: a box given in design pixels (the same pixels in both orientations).
type Case = { id: string; x: number; y: number; width: number; height: number; px?: { w: number; h: number }; cfg: Record<string, unknown>; truth?: 'cut' | 'clean' };
const CASES: Case[] = [
  { id: 'reported', x: 2, y: 2, width: 28, height: 10, cfg: { content: 'Doors open at 6 PM\nWest entrance only', fontSize: 72 }, truth: 'cut' },
  { id: 'roomy', x: 35, y: 2, width: 60, height: 40, cfg: { content: 'Doors open at 6 PM\nWest entrance only', fontSize: 72 }, truth: 'clean' },
  { id: 'serif', x: 2, y: 45, width: 40, height: 12, cfg: { content: 'Welcome back, Tigers', fontSize: 48, fontFamily: 'Georgia, serif' } },
  { id: 'mono', x: 45, y: 45, width: 40, height: 12, cfg: { content: 'Welcome back, Tigers', fontSize: 48, fontFamily: '"Courier New", monospace' } },
  { id: 'breaks', x: 2, y: 60, width: 30, height: 8, cfg: { content: 'One\nTwo\nThree\nFour', fontSize: 40 }, truth: 'cut' },
  { id: 'longword', x: 35, y: 60, width: 15, height: 10, cfg: { content: 'Supercalifragilisticexpialidocious', fontSize: 72 }, truth: 'cut' },
  // One line in the condensed font (≈366 px), two in the fallback (≈540 px) —
  // and the 500 × 100 px box holds one: clean ONLY once the font has arrived.
  { id: 'late', x: 2, y: 88, width: 0, height: 0, px: { w: 500, h: 100 }, cfg: { content: 'TONIGHT AT SEVEN', fontSize: 56, fontFamily: 'LateCondensed, sans-serif' }, truth: 'clean' },
];

function zonesFor(templateId: string, w: number, h: number) {
  return CASES.map((c, i) => ({
    id: `z-${c.id}`, templateId, name: c.id, widgetType: 'TEXT',
    x: c.x, y: c.y, width: c.px ? (c.px.w / w) * 100 : c.width, height: c.px ? (c.px.h / h) * 100 : c.height, zIndex: i + 1, sortOrder: i,
    defaultConfig: c.cfg, sceneId: null,
  }));
}

async function serveLateFont(page: Page) {
  await page.route('**/e2e-fonts/late-condensed.woff2', async (route) => {
    await new Promise((r) => setTimeout(r, 2500));
    await route.fulfill({ status: 200, contentType: 'font/woff2', body: fs.readFileSync(LATE_FONT_FILE) });
  });
  await page.addInitScript((css) => {
    const add = () => { const s = document.createElement('style'); s.textContent = css; document.head.appendChild(s); };
    if (document.head) add(); else document.addEventListener('DOMContentLoaded', add);
  }, LATE_FONT_CSS);
}

// ── The editor ──────────────────────────────────────────────────────────────
async function openBuilder(page: Page, w: number, h: number) {
  const id = `e2e-text-fit-${w}x${h}`;
  const template = { id, name: 'Text fit', tenantId: SCHOOL_ID, isSystem: false, screenWidth: w, screenHeight: h, bgColor: '#ffffff', isTouchEnabled: false, scenes: [], zones: zonesFor(id, w, h) };
  const cors = (route: Route, respond: () => unknown) =>
    route.request().method() === 'OPTIONS' ? route.fulfill({ status: 204, headers: CORS, body: '' }) : respond();
  const ok = (route: Route, body: unknown) => cors(route, () => route.fulfill({ status: 200, contentType: 'application/json', headers: CORS, body: JSON.stringify(body) }));
  const empty = (route: Route) => cors(route, () => route.fulfill({ status: 204, headers: CORS, body: '' }));
  await page.route(/http:\/\/api\.invalid\/.*/, empty);
  await page.route('**/api/v1/**', empty);
  await page.route('**/auth/me', (r) => ok(r, FAKE_USER));
  await page.route('**/tenants', (r) => ok(r, [{ id: SCHOOL_ID, name: 'E2E School', slug: SCHOOL_ID, vertical: 'K12' }]));
  await page.route('**/tenants/accessible', (r) => ok(r, [{ id: SCHOOL_ID, name: 'E2E School', slug: SCHOOL_ID }]));
  await page.route(`**/templates/${id}`, (r) => ok(r, template));
  await page.route(`**/templates/${id}/scenes`, (r) => ok(r, []));
  await page.route(`**/templates/${id}/**`, (r) => ok(r, template));
  await page.route('**/templates', (r) => ok(r, [template]));
  await page.route('**/branding/me', (r) => ok(r, {}));
  await page.route('**/screens', (r) => ok(r, []));
  await page.route('**/playlists', (r) => ok(r, []));
  await page.route('**/assets**', (r) => ok(r, []));
  await serveLateFont(page);
  await page.addInitScript(() => { try { localStorage.setItem('edu_cms_eula_accepted_v1.0', '1'); } catch { /* ignore */ } });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/${SCHOOL_ID}/templates/builder/${id}`, { waitUntil: 'domcontentloaded' });
  await page.locator('[data-zone-id="z-reported"]').first().waitFor({ state: 'visible', timeout: 90_000 });
}

/** The case ids Review reports as cut off, once its check has finished. */
async function reviewVerdict(page: Page): Promise<string[]> {
  await page.getByRole('tab', { name: 'Review', exact: true }).click();
  await expect(page.locator('[data-text-fit-state="done"]')).toBeAttached({ timeout: 30_000 });
  const ids = await page.locator('[data-text-fit-finding]').evaluateAll((els) => els.map((e) => e.getAttribute('data-text-fit-finding') || ''));
  return ids.map((id) => id.replace(/^z-/, '')).sort();
}

// ── The player ──────────────────────────────────────────────────────────────
const FAKE_SCREEN_ID = '00000000-0000-4000-8000-0000000000e1';
const FAKE_TENANT_ID = '00000000-0000-4000-8000-0000000000f1';
const BOOT_TOKEN = `test.${Buffer.from(JSON.stringify({ kind: 'device', sub: FAKE_SCREEN_ID, tenantId: FAKE_TENANT_ID, exp: 4_102_444_800 })).toString('base64url')}.not-a-real-signature`;

async function openPlayer(page: Page, w: number, h: number) {
  const ok = (route: Route, body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  await page.addInitScript(({ token }) => { try { localStorage.setItem('edu_device_token', token); } catch { /* ignore */ } }, { token: BOOT_TOKEN });
  // Delegating WebSocket stub: only /realtime is stubbed (player CLAUDE.md rule 14).
  // A browser-side shim of an untyped constructor: `any` is the honest type here.
  /* eslint-disable @typescript-eslint/no-explicit-any */
  await page.addInitScript(() => {
    const RealWS = window.WebSocket;
    function StubOrReal(this: unknown, url: string, protocols?: unknown) {
      if (!String(url).includes('/realtime')) return new (RealWS as any)(url, protocols);
      const inst: any = { url, readyState: RealWS.CONNECTING, onopen: null, onmessage: null, onerror: null, onclose: null, send() {}, close() { inst.readyState = RealWS.CLOSED; }, addEventListener() {}, removeEventListener() {} };
      setTimeout(() => {
        inst.readyState = RealWS.OPEN; inst.onopen?.({});
        setTimeout(() => inst.onmessage?.({ data: JSON.stringify({ type: 'AUTH_OK', payload: { serverTime: Date.now() }, idempotencyKey: 'auth-ok-fit', timestamp: Date.now() }) }), 10);
      }, 5);
      return inst;
    }
    (StubOrReal as any).CONNECTING = RealWS.CONNECTING; (StubOrReal as any).OPEN = RealWS.OPEN;
    (StubOrReal as any).CLOSING = RealWS.CLOSING; (StubOrReal as any).CLOSED = RealWS.CLOSED;
    (window as any).WebSocket = StubOrReal;
  });
  /* eslint-enable @typescript-eslint/no-explicit-any */
  await page.route('**/api/v1/screens/register', (r) => ok(r, { screenId: FAKE_SCREEN_ID, deviceToken: BOOT_TOKEN, paired: true, tenantId: FAKE_TENANT_ID, tenantName: 'Fit', status: 'ONLINE' }));
  await page.route(`**/api/v1/screens/${FAKE_SCREEN_ID}/manifest*`, (r) => ok(r, {
    screenId: FAKE_SCREEN_ID, screenName: 'Fit', tenantId: FAKE_TENANT_ID, tenantName: 'Fit',
    orientation: w > h ? 'LANDSCAPE' : 'PORTRAIT', isEmergency: false,
    playlists: [{ id: 'pl-fit', name: 'Fit', contentRev: 'r1', items: [], template: { id: 'tpl-fit', name: 'Fit', bgColor: '#ffffff', screenWidth: w, screenHeight: h, isTouchEnabled: false, scenes: [], zones: zonesFor('tpl-fit', w, h) } }],
  }));
  for (const p of ['status', 'telemetry']) await page.route(`**/api/v1/screens/${FAKE_SCREEN_ID}/${p}`, (r) => ok(r, { ok: true }));
  await page.route(`**/api/v1/screens/${FAKE_SCREEN_ID}/cache-status`, (r) => r.fulfill({ status: 204, body: '' }));
  await page.route(`**/api/v1/screens/${FAKE_SCREEN_ID}/render-proof`, (r) => ok(r, { ok: true }, 201));
  await page.route(`**/api/v1/screens/${FAKE_SCREEN_ID}/emergency-rev*`, (r) => ok(r, { rev: 'fit' }));
  await page.route('**/api/v1/emergency/status*', (r) => ok(r, { active: [] }));
  await page.route('**/api/v1/emergency/messages*', (r) => ok(r, { active: [] }));
  await page.route('**/api/v1/analytics/**', (r) => r.fulfill({ status: 204, body: '' }));
  await page.route('**/api/v1/notifications/**', (r) => r.fulfill({ status: 204, body: '' }));
  await page.route('**/api/v1/player/latest-version-public', (r) => ok(r, {}));
  await page.route('**/api/v1/player/update-check', (r) => ok(r, { available: false }));
  await page.route('**/api/v1/realtime/time*', (r) => ok(r, { serverTime: Date.now() }));
  await serveLateFont(page);
  await page.setViewportSize({ width: w, height: h });
  await page.goto(`/player?fp=test-fp-text-fit-${w}x${h}&client=android&w=${w}&h=${h}`);
  await expect(page.locator('[data-edu-player-root="template"] [data-zone-id="z-reported"]')).toBeVisible({ timeout: 90_000 });
  // Every font the template asks for has arrived (the late one takes 2.5 s).
  await page.waitForFunction(() => document.fonts.check("56px LateCondensed") && document.fonts.status === 'loaded', null, { timeout: 30_000 });
  await page.waitForTimeout(300);
}

/** The case ids whose text the player draws partly outside a clipping box. */
async function playerVerdict(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [];
    const zones = Array.from(document.querySelectorAll<HTMLElement>('[data-edu-player-root="template"] [data-zone-id]'));
    for (const zone of zones) {
      let cut = false;
      const walker = document.createTreeWalker(zone, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n && !cut; n = walker.nextNode()) {
        if (!n.textContent || !n.textContent.trim()) continue;
        const parent = n.parentElement;
        if (!parent || parent.closest('style,script')) continue;
        const clips: DOMRect[] = [];
        for (let el: HTMLElement | null = parent; el; el = el.parentElement) {
          const cs = getComputedStyle(el);
          if (cs.overflowX !== 'visible' || cs.overflowY !== 'visible') clips.push(el.getBoundingClientRect());
          if (el === zone) break;
        }
        const range = document.createRange();
        range.selectNodeContents(n);
        for (const r of Array.from(range.getClientRects())) {
          if (r.width < 0.5 || r.height < 0.5) continue;
          for (const c of clips) {
            // Measured on the scaled screen: allow one design pixel of rounding.
            if (r.top < c.top - 1 || r.bottom > c.bottom + 1 || r.left < c.left - 1 || r.right > c.right + 1) { cut = true; break; }
          }
          if (cut) break;
        }
      }
      if (cut) out.push((zone.getAttribute('data-zone-id') || '').replace(/^z-/, ''));
    }
    return out.sort();
  });
}

const TRUTH_CUT = CASES.filter((c) => c.truth === 'cut').map((c) => c.id);
const TRUTH_CLEAN = CASES.filter((c) => c.truth === 'clean').map((c) => c.id);

for (const [w, h] of [[1920, 1080], [1080, 1920]] as const) {
  test(`${w}×${h}: Review reports exactly the text the player cuts off`, async ({ browser }) => {
    test.setTimeout(240_000);
    expect(LATE_FONT_FILE && fs.existsSync(LATE_FONT_FILE)).toBeTruthy();

    const playerCtx = await browser.newContext();
    const player = await playerCtx.newPage();
    await openPlayer(player, w, h);
    const onScreen = await playerVerdict(player);
    await playerCtx.close();
    // The player really does cut off the reported case (the bug is real) and
    // draws the roomy box whole.
    for (const id of TRUTH_CUT) expect(onScreen, `player cuts ${id}`).toContain(id);
    for (const id of TRUTH_CLEAN) expect(onScreen, `player draws ${id} whole`).not.toContain(id);

    const editorCtx = await browser.newContext();
    const editor = await editorCtx.newPage();
    await openBuilder(editor, w, h);
    const inReview = await reviewVerdict(editor);
    await editorCtx.close();

    console.log(`${w}x${h} cut on the player: [${onScreen.join(', ')}]; reported by Review: [${inReview.join(', ')}]`);
    expect(inReview).toEqual(onScreen);
  });
}

test('the corrections: Shrink text to fit and Make the box fit each clear the finding in one Undo step; Keep is remembered', async ({ page }) => {
  test.setTimeout(180_000);
  await openBuilder(page, 1920, 1080);
  await reviewVerdict(page);
  const card = (id: string) => page.locator(`[data-text-fit-finding="z-${id}"]`);
  await expect(card('reported')).toContainText('Text is cut off: reported');

  await card('reported').getByRole('button', { name: 'Shrink text to fit' }).click();
  await expect(card('reported')).toHaveCount(0, { timeout: 15_000 });
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z');
  await expect(card('reported')).toHaveCount(1, { timeout: 15_000 });

  await card('reported').getByRole('button', { name: 'Make the box fit' }).click();
  await expect(card('reported')).toHaveCount(0, { timeout: 15_000 });
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z');
  await expect(card('reported')).toHaveCount(1, { timeout: 15_000 });

  await card('breaks').getByRole('button', { name: 'Keep it cut off' }).click();
  await expect(card('breaks')).toHaveCount(0, { timeout: 15_000 });
  await expect(card('reported')).toHaveCount(1);
});
