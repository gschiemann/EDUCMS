/**
 * BUILDER — rotated objects and resizing (owner-reported bugs, 2026-12-13).
 * Geometry bugs driven through the real mouse on the real builder route, so
 * they run in both engines: `--project=chromium` and `--project=webkit`.
 *
 *   R1  Align (Properties → Position & size) uses the VISIBLE rotated
 *       footprint: Align right on a 45° photo pushed 162 design px past the
 *       screen; on a 90° frame it left a gap. Saved geometry and Preview
 *       agree with the canvas.
 *   R2  Review's off-screen check sees the clipped corner of a rotated photo,
 *       names the edge and the amount, and its fix fits the photo.
 *   R3  Dragging a resize handle past the canvas edge never moves the
 *       opposite edge (nor the centre with Alt).
 *   R4  A two-pixel drag on a 1 %-high banner never forces a 3 % height; the
 *       Height (px) field keeps 12 px.
 *   R5  A horizontal group resize keeps the visible left edge, top and bottom
 *       when a member is rotated 90° / 270°.
 *
 * API mocked as in builder-canvas-selection.spec.ts; the zone save is captured.
 *   E2E_BASE=http://localhost:3100 npx playwright test -c playwright.sandbox.config.ts \
 *     tests/e2e/builder-rotate-resize.spec.ts --project=chromium --workers=1 --trace off
 * Unit coverage: src/components/template-builder/__tests__/canvas-rotate-resize.test.ts.
 */
import { test, expect, type Page, type Route } from '@playwright/test';
import { E2E_ORIGIN } from './helpers/e2e-origin';

test.use({ deviceScaleFactor: 1 });

const SCHOOL_ID = 'e2e-school';
const TEMPLATE_ID = 'e2e-rotate-resize-template';
const ORIGIN = E2E_ORIGIN;
const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': ORIGIN,
  'Access-Control-Allow-Credentials': 'true',
  'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
  'Access-Control-Allow-Headers': 'authorization,content-type,x-csrf-token,x-requested-with',
};
const FAKE_USER = { id: 'u1', email: 'e2e@example.com', role: 'SCHOOL_ADMIN', tenantId: SCHOOL_ID, canTriggerPanic: false };

type Z = { id: string; name: string; x: number; y: number; width: number; height: number; rotation?: number; locked?: boolean; widgetType?: string };
type SavedZone = { name: string; x: number; y: number; width: number; height: number; defaultConfig?: { _zoneRotation?: number } };

function zoneRow(z: Z, i: number) {
  return {
    id: z.id, templateId: TEMPLATE_ID, name: z.name, widgetType: z.widgetType ?? 'IMAGE',
    x: z.x, y: z.y, width: z.width, height: z.height, zIndex: i + 1, sortOrder: i,
    defaultConfig: z.rotation ? { _zoneRotation: z.rotation } : {}, sceneId: null,
    ...(z.locked ? { locked: true } : {}),
  };
}

async function openBuilder(page: Page, opts: { w: number; h: number; zones: Z[]; vw?: number; vh?: number }) {
  let body: Record<string, unknown> & { zones: unknown[] } = {
    id: TEMPLATE_ID, name: 'E2E rotate resize board', tenantId: SCHOOL_ID, isSystem: false,
    screenWidth: opts.w, screenHeight: opts.h, bgColor: '#ffffff', scenes: [],
    zones: opts.zones.map(zoneRow),
  };
  let saved: SavedZone[] | null = null;
  let saves = 0;
  const cors = (route: Route, respond: () => unknown) =>
    route.request().method() === 'OPTIONS' ? route.fulfill({ status: 204, headers: CORS_HEADERS, body: '' }) : respond();
  const okJson = (route: Route, b: unknown, status = 200) =>
    cors(route, () => route.fulfill({ status, contentType: 'application/json', headers: CORS_HEADERS, body: JSON.stringify(b) }));
  const empty = (route: Route) => cors(route, () => route.fulfill({ status: 204, headers: CORS_HEADERS, body: '' }));
  await page.route((url) => !/^(localhost|127\.0\.0\.1|api\.invalid)$/.test(url.hostname), (route) => route.abort());
  await page.route(/http:\/\/api\.invalid\/.*/, empty);
  await page.route('**/api/v1/**', empty);
  await page.route('**/auth/me', (route) => okJson(route, FAKE_USER));
  await page.route('**/auth/csrf', (route) => okJson(route, { token: 'e2e-csrf' }));
  await page.route('**/tenants', (route) => okJson(route, [{ id: SCHOOL_ID, name: 'E2E School', slug: SCHOOL_ID, vertical: 'K12' }]));
  await page.route('**/tenants/accessible', (route) => okJson(route, [{ id: SCHOOL_ID, name: 'E2E School', slug: SCHOOL_ID }]));
  await page.route(`**/templates/${TEMPLATE_ID}`, (route) => {
    if (route.request().method() === 'PUT') body = { ...body, ...route.request().postDataJSON() };
    return okJson(route, body);
  });
  await page.route(`**/templates/${TEMPLATE_ID}/**`, (route) => {
    const url = new URL(route.request().url());
    // Save is one request (…/document: settings + layout); …/zones is the
    // older-API fallback. Both record what was sent.
    const put = route.request().method() === 'PUT';
    if (put && (url.pathname.endsWith('/document') || url.pathname.endsWith('/zones'))) {
      const { zones, ...settings } = route.request().postDataJSON() as { zones: SavedZone[] } & Record<string, unknown>;
      saved = zones;
      saves += 1;
      body = { ...body, ...(url.pathname.endsWith('/document') ? settings : {}), zones: zones.map((z, i) => ({ ...z, id: `saved-${i}`, templateId: TEMPLATE_ID })) };
    }
    return okJson(route, body);
  });
  await page.route('**/templates', (route) => okJson(route, [body]));
  await page.route('**/branding/me', (route) => okJson(route, {}));
  await page.route('**/screens', (route) => okJson(route, []));
  await page.route('**/playlists', (route) => okJson(route, []));
  await page.route('**/assets**', (route) => okJson(route, []));
  await page.addInitScript(() => {
    try { if (window === window.top) localStorage.setItem('edu_cms_eula_accepted_v1.0', '1'); } catch { /* ignore */ }
  });
  await page.setViewportSize({ width: opts.vw ?? 1440, height: opts.vh ?? 1000 });
  await page.goto(`/${SCHOOL_ID}/templates/builder/${TEMPLATE_ID}`, { waitUntil: 'domcontentloaded' });
  await page.locator(`[data-template-canvas] [data-zone-id="${opts.zones[0].id}"]`).first().waitFor({ state: 'visible', timeout: 120_000 });
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Reset zoom to 100%' }).click();
  return { saved: () => saved, saves: () => saves, design: { w: opts.w, h: opts.h } };
}

async function snappingOff(page: Page) {
  await page.keyboard.press('Escape');
  const snap = page.getByRole('button', { name: 'Snap to elements' });
  await snap.click();
}

type Box = { left: number; top: number; right: number; bottom: number; width: number; height: number };

/** A zone's on-glass box on the canvas, in DESIGN pixels (its rotated bounds). */
async function canvasBox(page: Page, zoneId: string, design: { w: number; h: number }): Promise<Box> {
  return page.evaluate(({ id, w, h }) => {
    const canvas = document.querySelector('[data-template-canvas]')!.getBoundingClientRect();
    const el = document.querySelector(`[data-template-canvas] [data-zone-id="${id}"]`)!.getBoundingClientRect();
    const sx = w / canvas.width;
    const sy = h / canvas.height;
    const left = (el.left - canvas.left) * sx;
    const top = (el.top - canvas.top) * sy;
    const right = (el.right - canvas.left) * sx;
    const bottom = (el.bottom - canvas.top) * sy;
    return { left, top, right, bottom, width: right - left, height: bottom - top };
  }, { id: zoneId, w: design.w, h: design.h });
}

/** Rotated bounds of a saved zone, in design pixels. */
function savedVisual(z: SavedZone, design: { w: number; h: number }): Box {
  const deg = Number(z.defaultConfig?._zoneRotation) || 0;
  const a = (deg * Math.PI) / 180;
  const wPx = (z.width / 100) * design.w;
  const hPx = (z.height / 100) * design.h;
  const vw = wPx * Math.abs(Math.cos(a)) + hPx * Math.abs(Math.sin(a));
  const vh = wPx * Math.abs(Math.sin(a)) + hPx * Math.abs(Math.cos(a));
  const cx = ((z.x + z.width / 2) / 100) * design.w;
  const cy = ((z.y + z.height / 2) / 100) * design.h;
  return { left: cx - vw / 2, right: cx + vw / 2, top: cy - vh / 2, bottom: cy + vh / 2, width: vw, height: vh };
}

async function selectOnCanvas(page: Page, zoneId: string, additive = false) {
  const el = page.locator(`[data-template-canvas] [data-zone-id="${zoneId}"]`).first();
  const b = (await el.boundingBox())!;
  if (additive) await page.keyboard.down('Shift');
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
  if (additive) await page.keyboard.up('Shift');
}

async function openPositionSection(page: Page) {
  await page.getByRole('tab', { name: /^Properties$/i }).click().catch(() => undefined);
  const align = page.getByRole('button', { name: 'Align right', exact: true });
  if (!(await align.isVisible().catch(() => false))) await page.getByRole('button', { name: /Position & size/ }).click();
  await expect(align).toBeVisible();
}

async function save(page: Page, state: { saved: () => SavedZone[] | null; saves: () => number }) {
  const before = state.saves();
  await page.getByRole('button', { name: /^Save$/ }).click();
  await expect.poll(() => state.saves(), { timeout: 30_000 }).toBeGreaterThan(before);
  return state.saved()!;
}

/** Drag from a handle's centre by (dx, dy) CSS px with the real mouse. */
async function dragHandle(page: Page, name: string, dx: number, dy: number, mods: { alt?: boolean } = {}) {
  const handle = page.getByRole('button', { name, exact: true }).first();
  const fallback = page.locator(`[aria-label="${name}"]`).first();
  const target = (await handle.count()) ? handle : fallback;
  const b = (await target.boundingBox())!;
  const x = b.x + b.width / 2;
  const y = b.y + b.height / 2;
  await page.mouse.move(x, y);
  if (mods.alt) await page.keyboard.down('Alt');
  await page.mouse.down();
  const steps = 6;
  for (let i = 1; i <= steps; i++) await page.mouse.move(x + (dx * i) / steps, y + (dy * i) / steps);
  await page.mouse.up();
  if (mods.alt) await page.keyboard.up('Alt');
}

async function canvasCssWidth(page: Page) {
  return page.evaluate(() => document.querySelector('[data-template-canvas]')!.getBoundingClientRect().width);
}
async function canvasCssHeight(page: Page) {
  return page.evaluate(() => document.querySelector('[data-template-canvas]')!.getBoundingClientRect().height);
}

const TOL = 2.5; // design px — the canvas renders at roughly 0.5× design scale

test.describe('builder — rotated objects and resizing', () => {
  test.setTimeout(240_000);

  // ── R1 ────────────────────────────────────────────────────────────────
  test('R1 — Align right on a 45° photo is flush on the canvas, in the save and in Preview', async ({ page }) => {
    const state = await openBuilder(page, { w: 1920, h: 1080, zones: [{ id: 'photo', name: 'Tilted photo', x: 20, y: 20, width: 24, height: 60, rotation: 45 }] });
    await selectOnCanvas(page, 'photo');
    await openPositionSection(page);
    await page.getByRole('button', { name: 'Align right', exact: true }).click();
    const onCanvas = await canvasBox(page, 'photo', state.design);
    expect(onCanvas.right, 'visible right edge on the canvas (design px)').toBeLessThanOrEqual(1920 + TOL);
    expect(onCanvas.right, 'visible right edge on the canvas (design px)').toBeGreaterThanOrEqual(1920 - TOL);
    const saved = await save(page, state);
    const v = savedVisual(saved[0], state.design);
    expect(v.right, 'visible right edge in the save request (design px)').toBeCloseTo(1920, 0);
    // Preview: the rendered element's bounding rectangle against the stage.
    await page.getByRole('button', { name: 'Open fullscreen preview at native resolution' }).click();
    const preview = page.locator('[data-preview-zone]').first();
    await preview.waitFor({ state: 'visible' });
    const p = await preview.evaluate((el) => {
      const stage = (el.parentElement as HTMLElement).getBoundingClientRect();
      const r = el.getBoundingClientRect();
      return { right: (r.right - stage.left) * (1920 / stage.width), left: (r.left - stage.left) * (1920 / stage.width) };
    });
    expect(p.right, 'visible right edge in Preview (design px)').toBeLessThanOrEqual(1920 + TOL);
    expect(p.right, 'visible right edge in Preview (design px)').toBeGreaterThanOrEqual(1920 - TOL);
  });

  for (const [label, w, h] of [['landscape', 1920, 1080], ['portrait', 1080, 1920]] as const) {
    test(`R1 — all six single-object aligns use the rotated footprint at 0°, 45°, 90° (${label})`, async ({ page }) => {
      const zones: Z[] = [
        { id: 'r0', name: 'Upright', x: 30, y: 30, width: 24, height: 20, rotation: 0 },
        { id: 'r45', name: 'Tilted', x: 30, y: 30, width: 24, height: 20, rotation: 45 },
        { id: 'r90', name: 'Sideways', x: 30, y: 30, width: 24, height: 20, rotation: 90 },
      ];
      const state = await openBuilder(page, { w, h, zones });
      for (const z of zones) {
        const wPx = (z.width / 100) * w, hPx = (z.height / 100) * h;
        const a = ((z.rotation ?? 0) * Math.PI) / 180;
        const visW = wPx * Math.abs(Math.cos(a)) + hPx * Math.abs(Math.sin(a));
        const visH = wPx * Math.abs(Math.sin(a)) + hPx * Math.abs(Math.cos(a));
        // Flush is reachable on an axis when the stored box sits inside the
        // visible one there (the API keeps every stored box on the canvas).
        const reachX = wPx <= visW + 0.5, reachY = hPx <= visH + 0.5;
        await page.keyboard.press('Escape');
        // Layers select is reliable even when zones overlap.
        await page.getByRole('tab', { name: /^Layers$/i }).click();
        await page.getByRole('list', { name: 'Layers' }).getByRole('button', { name: new RegExp(z.name) }).first().click();
        await openPositionSection(page);
        const checks: Array<[string, (b: Box) => void]> = [
          ['Align left', (b) => { expect(b.left, `${z.name} left`).toBeGreaterThanOrEqual(-TOL); if (reachX) expect(b.left, `${z.name} left flush`).toBeLessThanOrEqual(TOL); }],
          ['Align right', (b) => { expect(b.right, `${z.name} right`).toBeLessThanOrEqual(w + TOL); if (reachX) expect(b.right, `${z.name} right flush`).toBeGreaterThanOrEqual(w - TOL); }],
          ['Center horz', (b) => { expect(Math.abs((b.left + b.right) / 2 - w / 2), `${z.name} centre x`).toBeLessThanOrEqual(TOL); }],
          ['Align top', (b) => { expect(b.top, `${z.name} top`).toBeGreaterThanOrEqual(-TOL); if (reachY) expect(b.top, `${z.name} top flush`).toBeLessThanOrEqual(TOL); }],
          ['Align bottom', (b) => { expect(b.bottom, `${z.name} bottom`).toBeLessThanOrEqual(h + TOL); if (reachY) expect(b.bottom, `${z.name} bottom flush`).toBeGreaterThanOrEqual(h - TOL); }],
          ['Center vert', (b) => { expect(Math.abs((b.top + b.bottom) / 2 - h / 2), `${z.name} centre y`).toBeLessThanOrEqual(TOL); }],
        ];
        for (const [btn, check] of checks) {
          await page.getByRole('button', { name: btn, exact: true }).click();
          check(await canvasBox(page, z.id, state.design));
        }
      }
    });
  }

  // ── R2 ────────────────────────────────────────────────────────────────
  test('R2 — Review flags the clipped corner of a rotated photo, names the edge, and its fix fits it', async ({ page }) => {
    // x=76 is where the old Align right put the 45° photo: 162 design px past the right edge.
    const state = await openBuilder(page, {
      w: 1920, h: 1080,
      zones: [
        { id: 'photo', name: 'Tilted photo', x: 76, y: 20, width: 24, height: 60, rotation: 45 },
        { id: 'lockedphoto', name: 'Locked tilt', x: 2, y: 30, width: 10, height: 40, rotation: 30, locked: true },
        { id: 'control', name: 'Upright control', x: 40, y: 40, width: 20, height: 20 },
      ],
    });
    await page.getByRole('tab', { name: /^Review$/i }).click();
    const card = page.locator('li, div').filter({ hasText: /Off-screen: Tilted photo/ }).last();
    await expect(card).toBeVisible();
    await expect(card).toContainText(/right/i);
    await expect(card).toContainText(/162/);
    await expect(page.getByText(/Off-screen: Upright control/)).toHaveCount(0);
    // A locked rotated photo past the left edge is diagnosed but offers no fix.
    const locked = page.locator('li, div').filter({ hasText: /Off-screen: Locked tilt/ }).last();
    await expect(locked).toBeVisible();
    await expect(locked).toContainText(/left/i);
    await expect(locked.getByRole('button', { name: 'Bring into frame' })).toHaveCount(0);
    await card.getByRole('button', { name: 'Bring into frame' }).click();
    const fixed = await canvasBox(page, 'photo', state.design);
    expect(fixed.right).toBeLessThanOrEqual(1920 + TOL);
    expect(fixed.left).toBeGreaterThanOrEqual(-TOL);
    const saved = await save(page, state);
    const v = savedVisual(saved.find((z) => z.name === 'Tilted photo')!, state.design);
    expect(v.right).toBeLessThanOrEqual(1920 + 0.5);
    expect(v.top).toBeGreaterThanOrEqual(-0.5);
    expect(v.bottom).toBeLessThanOrEqual(1080 + 0.5);
    // The size is kept: it fits by moving, not by shrinking.
    expect(saved.find((z) => z.name === 'Tilted photo')!.width).toBeCloseTo(24, 1);
    const lockedSaved = saved.find((z) => z.name === 'Locked tilt')!;
    expect(lockedSaved.x).toBe(2);
  });

  // ── R3 ────────────────────────────────────────────────────────────────
  for (const [handle, alt] of [['Resize e', false], ['Resize se', false], ['Resize e', true]] as const) {
    test(`R3 — ${handle}${alt ? ' with Alt' : ''} past the right edge keeps the ${alt ? 'centre' : 'opposite edge'} fixed`, async ({ page }) => {
      const state = await openBuilder(page, { w: 1920, h: 1080, zones: [{ id: 'img', name: 'Photo', x: 60, y: 30, width: 35, height: 20 }] });
      await snappingOff(page);
      await selectOnCanvas(page, 'img');
      const cw = await canvasCssWidth(page);
      await dragHandle(page, handle, cw * 0.10, handle === 'Resize se' ? (await canvasCssHeight(page)) * 0.10 : 0, { alt });
      const saved = (await save(page, state))[0];
      if (alt) {
        expect(saved.x + saved.width / 2, 'centre x %').toBeCloseTo(77.5, 1);
        expect(saved.x + saved.width, 'right edge %').toBeLessThanOrEqual(100.01);
      } else {
        expect(saved.x, 'left edge %').toBeCloseTo(60, 1);
        expect(saved.y, 'top edge %').toBeCloseTo(30, 1);
        expect(saved.x + saved.width, 'right edge %').toBeCloseTo(100, 1);
        if (handle === 'Resize se') {
          // The photo keeps its aspect ratio (corner handles on images).
          expect((saved.width / saved.height)).toBeCloseTo(35 / 20, 1);
        }
      }
      const b = await canvasBox(page, 'img', state.design);
      if (!alt) expect(b.left).toBeCloseTo(0.6 * 1920, -1);
    });
  }

  // ── R4 ────────────────────────────────────────────────────────────────
  test('R4 — a two-pixel drag on a 1 % banner adds two pixels, not 3 %; Height (px) keeps 12', async ({ page }) => {
    const state = await openBuilder(page, { w: 1920, h: 1080, zones: [{ id: 'banner', name: 'Thin banner', x: 10, y: 30, width: 50, height: 1 }] });
    await snappingOff(page);
    await page.getByRole('tab', { name: /^Layers$/i }).click();
    await page.getByRole('list', { name: 'Layers' }).getByRole('button', { name: /Thin banner/ }).first().click();
    const chPx = await canvasCssHeight(page);
    await dragHandle(page, 'Resize s', 0, 2);
    let saved = (await save(page, state))[0];
    const expected = 1 + (2 / chPx) * 100;
    expect(saved.height, 'stored height % after a 2 px drag').toBeLessThan(2);
    expect(saved.height).toBeCloseTo(expected, 0);
    expect(saved.y).toBeCloseTo(30, 1);
    // The Height (px) field accepts 12 on a 1080 px design.
    await openPositionSection(page);
    await page.getByRole('tab', { name: 'px', exact: true }).click();
    const field = page.getByRole('spinbutton', { name: 'Height (px)', exact: true });
    await field.fill('12');
    await field.press('Tab');
    await expect(field).toHaveValue('12');
    saved = (await save(page, state))[0];
    expect(saved.height * 10.8, 'stored height in design px').toBeCloseTo(12, 0);
  });

  // ── R5 ────────────────────────────────────────────────────────────────
  for (const deg of [90, 270]) {
    test(`R5 — a horizontal group resize keeps the visible left, top and bottom with a member at ${deg}°`, async ({ page }) => {
      const state = await openBuilder(page, {
        w: 1920, h: 1080,
        zones: [
          { id: 'a', name: 'Left photo', x: 10, y: 35, width: 30, height: 30 },
          { id: 'b', name: 'Right photo', x: 55, y: 35, width: 20, height: 30, rotation: deg },
        ],
      });
      await snappingOff(page);
      await selectOnCanvas(page, 'a');
      await selectOnCanvas(page, 'b', true);
      const before = { a: await canvasBox(page, 'a', state.design), b: await canvasBox(page, 'b', state.design) };
      const left0 = Math.min(before.a.left, before.b.left), right0 = Math.max(before.a.right, before.b.right);
      const top0 = Math.min(before.a.top, before.b.top), bottom0 = Math.max(before.a.bottom, before.b.bottom);
      const cw = await canvasCssWidth(page);
      const dragCss = cw * 0.12;
      const dragDesign = 0.12 * 1920;
      await dragHandle(page, 'Resize group e', dragCss, 0);
      const after = { a: await canvasBox(page, 'a', state.design), b: await canvasBox(page, 'b', state.design) };
      const left1 = Math.min(after.a.left, after.b.left), right1 = Math.max(after.a.right, after.b.right);
      const top1 = Math.min(after.a.top, after.b.top), bottom1 = Math.max(after.a.bottom, after.b.bottom);
      expect(left1, 'visible left edge').toBeCloseTo(left0, -1);
      expect(right1 - right0, 'visible right edge moved by the drag (design px)').toBeGreaterThanOrEqual(dragDesign - 4);
      expect(right1 - right0, 'visible right edge moved by the drag (design px)').toBeLessThanOrEqual(dragDesign + 4);
      expect(Math.abs(top1 - top0), 'visible top').toBeLessThanOrEqual(TOL);
      expect(Math.abs(bottom1 - bottom0), 'visible bottom').toBeLessThanOrEqual(TOL);
      // Saved and reopened: same footprint, rotation kept.
      const saved = await save(page, state);
      const vs = saved.map((z) => savedVisual(z, state.design));
      expect(Math.min(...vs.map((v) => v.top))).toBeCloseTo(top0, -1);
      expect(Math.max(...vs.map((v) => v.bottom))).toBeCloseTo(bottom0, -1);
      expect(Math.max(...vs.map((v) => v.right)) - right0).toBeGreaterThanOrEqual(dragDesign - 4);
      expect(saved.find((z) => z.name === 'Right photo')!.defaultConfig?._zoneRotation).toBe(deg);
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.locator('[data-template-canvas] [data-zone-id]').first().waitFor({ state: 'visible', timeout: 120_000 });
      const ids = await page.locator('[data-template-canvas] [data-zone-id]').evaluateAll((els) => els.map((e) => e.getAttribute('data-zone-id')!));
      const reopened = await Promise.all(ids.map((id) => canvasBox(page, id, state.design)));
      expect(Math.min(...reopened.map((r) => r.top))).toBeCloseTo(top0, -1);
      expect(Math.max(...reopened.map((r) => r.bottom))).toBeCloseTo(bottom0, -1);
    });
  }
});
