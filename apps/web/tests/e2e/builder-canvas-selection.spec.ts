/**
 * BUILDER — canvas fit, zoom scroll and Shift-click (owner-reported bugs,
 * 2026-12-12). Layout and pointer bugs, so they run in a real browser — both
 * engines: `--project=webkit` and `--project=chromium`.
 *
 *   B05  A 1080×1080 design must keep its aspect and fit BOTH axes at 100 %
 *        with the bottom toolbar visible (Chromium drew 828×574, WebKit
 *        828×828 taller than the area) — at 1280×720, 1440×900, 1920×1080.
 *   B06  At every zoom preset all four corners of the canvas are reachable by
 *        scrolling (150 % on a 1920×1080 design put the left edge 191 px
 *        outside the scroll container).
 *   B11  Click one image, Shift-click a second → both selected; Shift-click
 *        the second again → only it leaves.
 *
 * The API is mocked as in builder-preview-rotation.spec.ts.
 *   E2E_BASE=http://localhost:3100 pnpm exec playwright test -c playwright.sandbox.config.ts \
 *     tests/e2e/builder-canvas-selection.spec.ts --project=webkit
 * Unit coverage: src/components/template-builder/__tests__/builder-canvas-selection.test.tsx.
 */
import { test, expect, type Page, type Route } from '@playwright/test';
import { E2E_ORIGIN } from './helpers/e2e-origin';

const SCHOOL_ID = 'e2e-school';
const TEMPLATE_ID = 'e2e-canvas-selection-template';
const ORIGIN = E2E_ORIGIN;
const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': ORIGIN,
  'Access-Control-Allow-Credentials': 'true',
  'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
  'Access-Control-Allow-Headers': 'authorization,content-type,x-csrf-token,x-requested-with',
};
const FAKE_USER = { id: 'u1', email: 'e2e@example.com', role: 'SCHOOL_ADMIN', tenantId: SCHOOL_ID, canTriggerPanic: false };

function template(screenWidth: number, screenHeight: number, lockSecond = false) {
  const z = (id: string, name: string, x: number, y: number, sortOrder: number) => ({
    id, templateId: TEMPLATE_ID, name, widgetType: 'IMAGE',
    x, y, width: 30, height: 30, zIndex: sortOrder + 1, sortOrder,
    defaultConfig: {}, sceneId: null,
  });
  return {
    id: TEMPLATE_ID,
    name: 'E2E canvas selection board',
    tenantId: SCHOOL_ID,
    isSystem: false,
    screenWidth,
    screenHeight,
    bgColor: '#ffffff',
    zones: [z('img-1', 'Photo one', 10, 35, 0), { ...z('img-2', 'Photo two', 60, 35, 1), ...(lockSecond ? { locked: true } : {}) }],
    scenes: [],
  };
}

async function openBuilder(page: Page, opts: { w: number; h: number; vw: number; vh: number; lockSecond?: boolean }) {
  const body = template(opts.w, opts.h, opts.lockSecond);
  const cors = (route: Route, respond: () => unknown) =>
    route.request().method() === 'OPTIONS'
      ? route.fulfill({ status: 204, headers: CORS_HEADERS, body: '' })
      : respond();
  const okJson = (route: Route, b: unknown, status = 200) =>
    cors(route, () => route.fulfill({ status, contentType: 'application/json', headers: CORS_HEADERS, body: JSON.stringify(b) }));
  const empty = (route: Route) => cors(route, () => route.fulfill({ status: 204, headers: CORS_HEADERS, body: '' }));
  await page.route(/http:\/\/api\.invalid\/.*/, empty);
  await page.route('**/api/v1/**', empty);
  await page.route('**/auth/me', (route) => okJson(route, FAKE_USER));
  await page.route('**/tenants', (route) => okJson(route, [{ id: SCHOOL_ID, name: 'E2E School', slug: SCHOOL_ID, vertical: 'K12' }]));
  await page.route('**/tenants/accessible', (route) => okJson(route, [{ id: SCHOOL_ID, name: 'E2E School', slug: SCHOOL_ID }]));
  await page.route(`**/templates/${TEMPLATE_ID}`, (route) => okJson(route, body));
  await page.route(`**/templates/${TEMPLATE_ID}/**`, (route) => okJson(route, body));
  await page.route('**/templates', (route) => okJson(route, [body]));
  await page.route('**/branding/me', (route) => okJson(route, {}));
  await page.route('**/screens', (route) => okJson(route, []));
  await page.route('**/playlists', (route) => okJson(route, []));
  await page.route('**/assets**', (route) => okJson(route, []));
  await page.addInitScript(() => {
    try { localStorage.setItem('edu_cms_eula_accepted_v1.0', '1'); } catch { /* ignore */ }
  });
  await page.setViewportSize({ width: opts.vw, height: opts.vh });
  await page.goto(`/${SCHOOL_ID}/templates/builder/${TEMPLATE_ID}`, { waitUntil: 'domcontentloaded' });
  await page.locator('[data-template-canvas] [data-zone-id="img-1"]').first().waitFor({ state: 'visible', timeout: 90_000 });
  // Deselect so the bottom bar shows the view (zoom) controls.
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Reset zoom to 100%' }).click();
}

type Geometry = {
  frame: { left: number; top: number; right: number; bottom: number; width: number; height: number };
  view: { left: number; top: number; right: number; bottom: number };
  barTop: number | null;
};

/** The frame's rect and the scroll area's VISIBLE client box, in viewport px. */
async function geometry(page: Page, scroll?: 'start' | 'end'): Promise<Geometry> {
  return page.evaluate((where) => {
    const area = document.querySelector('[data-template-canvas]')!.parentElement!.parentElement as HTMLElement;
    if (where === 'start') { area.scrollLeft = 0; area.scrollTop = 0; }
    if (where === 'end') { area.scrollLeft = area.scrollWidth; area.scrollTop = area.scrollHeight; }
    const frame = document.querySelector('[data-template-canvas]')!.parentElement!.getBoundingClientRect();
    const a = area.getBoundingClientRect();
    const left = a.left + area.clientLeft;
    const top = a.top + area.clientTop;
    const bar = document.querySelector('[data-builder-bottom-bar]') as HTMLElement | null;
    return {
      frame: { left: frame.left, top: frame.top, right: frame.right, bottom: frame.bottom, width: frame.width, height: frame.height },
      view: { left, top, right: left + area.clientWidth, bottom: top + area.clientHeight },
      barTop: bar ? bar.getBoundingClientRect().top : null,
    };
  }, scroll);
}

test.describe('builder — canvas fit, zoom scroll, Shift-click', () => {
  test.setTimeout(180_000); // a cold dev server compiles the builder route on first hit

  for (const [vw, vh] of [[1280, 720], [1440, 900], [1920, 1080]] as const) {
    test(`B05 — a square design keeps its aspect and fits at 100 % (${vw}×${vh})`, async ({ page }) => {
      await openBuilder(page, { w: 1080, h: 1080, vw, vh });
      const g = await geometry(page);
      expect(Math.abs(g.frame.width - g.frame.height)).toBeLessThanOrEqual(1);          // circles stay circles
      expect(g.frame.left).toBeGreaterThanOrEqual(g.view.left - 0.5);
      expect(g.frame.right).toBeLessThanOrEqual(g.view.right + 0.5);
      expect(g.frame.top).toBeGreaterThanOrEqual(g.view.top - 0.5);
      expect(g.frame.bottom).toBeLessThanOrEqual(g.view.bottom + 0.5);
      if (g.barTop !== null) expect(g.frame.bottom).toBeLessThanOrEqual(g.barTop + 0.5); // toolbar not covered
      await expect(page.getByRole('button', { name: 'Reset zoom to 100%' })).toBeVisible();
      // Fit: it fills the short axis (here the height) — not a token-sized box.
      expect(g.frame.height).toBeGreaterThan((g.view.bottom - g.view.top) * 0.6);
    });
  }

  for (const [w, h] of [[1920, 1080], [1080, 1080]] as const) {
    test(`B06 — every corner of a ${w}×${h} canvas is reachable at every zoom preset (1280×720)`, async ({ page }) => {
      await openBuilder(page, { w, h, vw: 1280, vh: 720 });
      const zoomOut = page.getByRole('button', { name: 'Zoom out (preset)' });
      const zoomIn = page.getByRole('button', { name: 'Zoom in (preset)' });
      while (await zoomOut.isEnabled()) await zoomOut.click();
      for (;;) {
        const label = await page.getByRole('button', { name: 'Reset zoom to 100%' }).innerText();
        const start = await geometry(page, 'start');
        expect(start.frame.left, `${label}: left edge`).toBeGreaterThanOrEqual(start.view.left - 0.5);
        expect(start.frame.top, `${label}: top edge`).toBeGreaterThanOrEqual(start.view.top - 0.5);
        const end = await geometry(page, 'end');
        expect(end.frame.right, `${label}: right edge`).toBeLessThanOrEqual(end.view.right + 0.5);
        expect(end.frame.bottom, `${label}: bottom edge`).toBeLessThanOrEqual(end.view.bottom + 0.5);
        expect(Math.abs(end.frame.width / end.frame.height - w / h), `${label}: aspect`).toBeLessThan(0.01);
        if (!(await zoomIn.isEnabled())) break;
        await zoomIn.click();
      }
    });
  }

  test('B11 — Shift-click on an image body adds it; a second Shift-click removes only it', async ({ page }) => {
    await openBuilder(page, { w: 1920, h: 1080, vw: 1440, vh: 900 });
    const one = page.locator('[data-template-canvas] [data-zone-id="img-1"]');
    const two = page.locator('[data-template-canvas] [data-zone-id="img-2"]');
    await one.click();
    await expect(one).toHaveAttribute('aria-pressed', 'true');
    await two.click({ modifiers: ['Shift'] });
    await expect(two).toHaveAttribute('aria-pressed', 'true');
    await expect(one).toHaveAttribute('aria-pressed', 'true');
    await two.click({ modifiers: ['Shift'] });
    await expect(two).toHaveAttribute('aria-pressed', 'false');
    await expect(one).toHaveAttribute('aria-pressed', 'true');

    // Dragging still works after the fix: a plain press + travel > 4 px moves the zone.
    const before = (await one.boundingBox())!;
    await page.keyboard.press('Escape');
    await page.mouse.move(before.x + before.width / 2, before.y + before.height / 2);
    await page.mouse.down();
    await page.mouse.move(before.x + before.width / 2 + 40, before.y + before.height / 2 + 10, { steps: 6 });
    await page.mouse.up();
    const after = (await one.boundingBox())!;
    expect(after.x - before.x).toBeGreaterThan(20);
  });

  test('B13 — a selection with a locked image shows no group resize handles, and says why', async ({ page }) => {
    await openBuilder(page, { w: 1920, h: 1080, vw: 1440, vh: 900, lockSecond: true });
    const one = page.locator('[data-template-canvas] [data-zone-id="img-1"]');
    const two = page.locator('[data-template-canvas] [data-zone-id="img-2"]');
    await one.click();
    await two.click({ modifiers: ['Shift'] });
    await expect(two).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('[data-group-selection-box]')).toHaveCount(1);
    await expect(page.locator('[aria-label^="Resize group"]')).toHaveCount(0);
    await expect(page.getByTestId('group-resize-locked')).toBeVisible();
  });

  // ── Rubber-band selection ───────────────────────────────────────────────
  // A press on empty canvas, a drag and a release select every object the band
  // touches. The band's rectangle used to live only in React state that the
  // release handler read from its closure, and the handlers were re-attached
  // after each render of a move. React renders a `pointermove` in a later
  // task, so a release handled before that render still saw the band as it was
  // one move earlier — released right after its only move, an empty band that
  // selected nothing.
  const canvasPoint = async (page: Page, fx: number, fy: number) => {
    const box = (await page.locator('[data-template-canvas]').first().boundingBox())!;
    return { x: box.x + box.width * fx, y: box.y + box.height * fy };
  };

  test('a rubber-band dragged with the mouse selects both photos it covers', async ({ page }) => {
    await openBuilder(page, { w: 1920, h: 1080, vw: 1440, vh: 900 });
    const one = page.locator('[data-template-canvas] [data-zone-id="img-1"]');
    const two = page.locator('[data-template-canvas] [data-zone-id="img-2"]');
    const from = await canvasPoint(page, 0.04, 0.08);
    const to = await canvasPoint(page, 0.96, 0.9);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 8 });
    await page.mouse.up();
    await expect(one).toHaveAttribute('aria-pressed', 'true');
    await expect(two).toHaveAttribute('aria-pressed', 'true');
    // A band that covers only the first photo selects only it.
    await page.keyboard.press('Escape');
    const left = await canvasPoint(page, 0.45, 0.9);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(left.x, left.y, { steps: 8 });
    await page.mouse.up();
    await expect(one).toHaveAttribute('aria-pressed', 'true');
    await expect(two).toHaveAttribute('aria-pressed', 'false');
  });

  test('a rubber-band whose only move and release arrive together still selects what it covers', async ({ page }) => {
    await openBuilder(page, { w: 1920, h: 1080, vw: 1440, vh: 900 });
    const one = page.locator('[data-template-canvas] [data-zone-id="img-1"]');
    const two = page.locator('[data-template-canvas] [data-zone-id="img-2"]');
    const from = await canvasPoint(page, 0.04, 0.08);
    const to = await canvasPoint(page, 0.96, 0.9);
    const init = { bubbles: true, cancelable: true, composed: true, pointerId: 1, pointerType: 'mouse', isPrimary: true };
    // The press is its own event, as in any browser.
    await page.evaluate(({ x, y, init }) => {
      document.elementFromPoint(x, y)!.dispatchEvent(new PointerEvent('pointerdown', { ...init, clientX: x, clientY: y, button: 0, buttons: 1 }));
    }, { ...from, init });
    await expect(page.locator('[data-template-canvas] [data-marquee]')).toHaveCount(1);
    // One move and the release, back to back: the release is handled before
    // React has rendered the move — what a busy page does with queued input.
    await page.evaluate(({ x, y, init }) => {
      window.dispatchEvent(new PointerEvent('pointermove', { ...init, clientX: x, clientY: y, button: -1, buttons: 1 }));
      window.dispatchEvent(new PointerEvent('pointerup', { ...init, clientX: x, clientY: y, button: 0, buttons: 0 }));
    }, { ...to, init });
    await expect(one).toHaveAttribute('aria-pressed', 'true');
    await expect(two).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('[data-template-canvas] [data-marquee]')).toHaveCount(0);
  });

  test('a rubber-band whose pointer is cancelled closes and selects nothing', async ({ page }) => {
    // A browser that takes a touch for its own gesture sends `pointercancel`
    // and no release. The band used to stay open on the canvas until some
    // later release closed it — and that one selected whatever it then covered.
    await openBuilder(page, { w: 1920, h: 1080, vw: 1440, vh: 900 });
    const one = page.locator('[data-template-canvas] [data-zone-id="img-1"]');
    const two = page.locator('[data-template-canvas] [data-zone-id="img-2"]');
    const band = page.locator('[data-template-canvas] [data-marquee]');
    const from = await canvasPoint(page, 0.04, 0.08);
    const to = await canvasPoint(page, 0.96, 0.9);
    const init = { bubbles: true, cancelable: true, composed: true, pointerId: 1, pointerType: 'touch', isPrimary: true };
    await page.evaluate(({ x, y, init }) => {
      document.elementFromPoint(x, y)!.dispatchEvent(new PointerEvent('pointerdown', { ...init, clientX: x, clientY: y, button: 0, buttons: 1 }));
    }, { ...from, init });
    await expect(band).toHaveCount(1);
    await page.evaluate(({ x, y, init }) => {
      window.dispatchEvent(new PointerEvent('pointermove', { ...init, clientX: x, clientY: y, button: -1, buttons: 1 }));
    }, { ...to, init });
    await page.evaluate((init) => {
      window.dispatchEvent(new PointerEvent('pointercancel', { ...init, button: 0, buttons: 0 }));
    }, init);
    await expect(band).toHaveCount(0);
    await expect(one).toHaveAttribute('aria-pressed', 'false');
    await expect(two).toHaveAttribute('aria-pressed', 'false');
  });

  test('a right-button drag on empty canvas draws no band and keeps the selection', async ({ page }) => {
    // The right button belongs to the browser's menu. It used to clear the
    // selection and draw a band like the left one.
    await openBuilder(page, { w: 1920, h: 1080, vw: 1440, vh: 900 });
    const one = page.locator('[data-template-canvas] [data-zone-id="img-1"]');
    const two = page.locator('[data-template-canvas] [data-zone-id="img-2"]');
    const band = page.locator('[data-template-canvas] [data-marquee]');
    await one.click();
    await expect(one).toHaveAttribute('aria-pressed', 'true');
    const from = await canvasPoint(page, 0.04, 0.08);
    const to = await canvasPoint(page, 0.96, 0.9);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down({ button: 'right' });
    await page.mouse.move(to.x, to.y, { steps: 4 });
    await expect(band).toHaveCount(0);
    await page.mouse.up({ button: 'right' });
    await expect(one).toHaveAttribute('aria-pressed', 'true');
    await expect(two).toHaveAttribute('aria-pressed', 'false');
  });

  test('a second finger neither restarts nor steers a rubber-band', async ({ page }) => {
    // Two fingers on the canvas are a pinch, not two selections: the second
    // press used to restart the band where it landed, its moves dragged the
    // band's corner and its release closed the band and selected.
    await openBuilder(page, { w: 1920, h: 1080, vw: 1440, vh: 900 });
    const one = page.locator('[data-template-canvas] [data-zone-id="img-1"]');
    const two = page.locator('[data-template-canvas] [data-zone-id="img-2"]');
    const band = page.locator('[data-template-canvas] [data-marquee]');
    const from = await canvasPoint(page, 0.04, 0.08);
    const left = await canvasPoint(page, 0.45, 0.9);
    const gap = await canvasPoint(page, 0.5, 0.2);
    const far = await canvasPoint(page, 0.96, 0.9);
    const touch = { bubbles: true, cancelable: true, composed: true, pointerType: 'touch' };
    const first = { ...touch, pointerId: 11, isPrimary: true };
    const second = { ...touch, pointerId: 12, isPrimary: false };
    const press = (at: { x: number; y: number }, init: typeof first) => page.evaluate(({ x, y, init }) => {
      document.elementFromPoint(x, y)!.dispatchEvent(new PointerEvent('pointerdown', { ...init, clientX: x, clientY: y, button: 0, buttons: 1 }));
    }, { ...at, init });
    const send = (type: 'pointermove' | 'pointerup', at: { x: number; y: number }, init: typeof first) => page.evaluate(({ type, x, y, init }) => {
      const held = type === 'pointermove';
      window.dispatchEvent(new PointerEvent(type, { ...init, clientX: x, clientY: y, button: held ? -1 : 0, buttons: held ? 1 : 0 }));
    }, { type, ...at, init });
    await press(from, first);
    await expect(band).toHaveCount(1);
    await send('pointermove', left, first);
    await press(gap, second);
    await send('pointermove', far, second);
    await send('pointerup', far, second);
    // The first finger is still down: its band is still open, nothing chosen.
    await expect(band).toHaveCount(1);
    await expect(two).toHaveAttribute('aria-pressed', 'false');
    await send('pointerup', left, first);
    await expect(band).toHaveCount(0);
    await expect(one).toHaveAttribute('aria-pressed', 'true');
    await expect(two).toHaveAttribute('aria-pressed', 'false');
  });
});
