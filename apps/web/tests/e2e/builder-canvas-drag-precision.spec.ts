/**
 * BUILDER — moving objects with the mouse (owner-reported bugs, 2026-12-13).
 * Real mouse, real builder route, mocked API; both engines:
 * `--project=chromium` and `--project=webkit`.
 *
 *   1  Two 15 %-wide photos at x 47 / 82 %, snapping off, Shift-selected and
 *      dragged 15 % right: the near one kept moving after the far one hit the
 *      edge (gap 20 → ~9 points) and it SAVED that way. Now the pair stops
 *      together at 50 / 85 % — on the canvas, in the save request and after
 *      reopening. Controls: three Shift+Right nudges; the same drag with room.
 *   2  A 160 px drag delivered as 1, 2 or 20 mouse-move events moved the photo
 *      0, 80 or 152 px. Now always 160 px; a stationary click changes nothing
 *      and leaves the template clean.
 *   3  Photos at x 17 % (w 13) and 60 % (w 15), snapping on, grid hidden,
 *      moved to 0.7 points short of the right edge: grabbing the left photo
 *      left a gap, grabbing the right one snapped flush. Now both land flush
 *      with the same guide.
 *
 *   E2E_BASE=http://localhost:3100 pnpm exec playwright test -c playwright.sandbox.config.ts \
 *     tests/e2e/builder-canvas-drag-precision.spec.ts --project=webkit
 * Unit coverage: src/components/template-builder/__tests__/canvas-drag-precision.test.tsx.
 */
import { test, expect, type Page, type Route } from '@playwright/test';
import { E2E_ORIGIN } from './helpers/e2e-origin';

const SCHOOL_ID = 'e2e-school';
const TEMPLATE_ID = 'e2e-drag-precision-template';
const ORIGIN = E2E_ORIGIN;
const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': ORIGIN,
  'Access-Control-Allow-Credentials': 'true',
  'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
  'Access-Control-Allow-Headers': 'authorization,content-type,x-csrf-token,x-requested-with',
};
const FAKE_USER = { id: 'u1', email: 'e2e@example.com', role: 'SCHOOL_ADMIN', tenantId: SCHOOL_ID, canTriggerPanic: false };

type ZoneSpec = { id: string; x: number; y: number; width: number; height: number };
type SavedZone = { id?: string; name?: string; x: number; y: number; width: number; height: number };
type Mock = { zonePuts: SavedZone[][]; zones: Array<Record<string, unknown>> };

function makeZones(specs: ZoneSpec[]) {
  return specs.map((s, i) => ({
    id: s.id, templateId: TEMPLATE_ID, name: `Photo ${s.id}`, widgetType: 'IMAGE',
    x: s.x, y: s.y, width: s.width, height: s.height, zIndex: i + 1, sortOrder: i,
    defaultConfig: {}, sceneId: null,
  }));
}

async function openBuilder(page: Page, specs: ZoneSpec[]): Promise<Mock> {
  const mock: Mock = { zonePuts: [], zones: makeZones(specs) };
  let saved = 0;
  const body = () => ({
    id: TEMPLATE_ID, name: 'E2E drag precision board', tenantId: SCHOOL_ID, isSystem: false,
    screenWidth: 1920, screenHeight: 1080, bgColor: '#ffffff', zones: mock.zones, scenes: [],
    updatedAt: `2026-12-13T00:00:0${Math.min(9, saved)}.000Z`,
  });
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
  await page.route('**/templates', (route) => okJson(route, [body()]));
  await page.route(`**/templates/${TEMPLATE_ID}`, (route) => {
    if (route.request().method() === 'PUT') { saved += 1; return okJson(route, body()); }
    return okJson(route, body());
  });
  await page.route(`**/templates/${TEMPLATE_ID}/**`, (route) => okJson(route, body()));
  await page.route(`**/templates/${TEMPLATE_ID}/scenes`, (route) => okJson(route, []));
  // Save is one request (…/document: settings + layout, `zones` at the top level of the
  // body); …/zones is the older pair the editor falls back to. Both carry the layout.
  await page.route(`**/templates/${TEMPLATE_ID}/{zones,document}`, (route) => {
    if (route.request().method() !== 'PUT') return okJson(route, mock.zones);
    const sent = (JSON.parse(route.request().postData() || '{}') as { zones: SavedZone[] }).zones;
    mock.zonePuts.push(sent);
    // "Reopen" serves exactly what was saved, matched back to the ids by name.
    mock.zones = mock.zones.map((z) => {
      const s = sent.find((zz) => zz.id === z.id || zz.name === z.name);
      return s ? { ...z, x: s.x, y: s.y, width: s.width, height: s.height } : z;
    });
    saved += 1;
    return okJson(route, body());
  });
  await page.route('**/branding/me', (route) => okJson(route, {}));
  await page.route('**/screens', (route) => okJson(route, []));
  await page.route('**/playlists', (route) => okJson(route, []));
  await page.route('**/assets**', (route) => okJson(route, []));
  await page.addInitScript(() => {
    try { localStorage.setItem('edu_cms_eula_accepted_v1.0', '1'); } catch { /* ignore */ }
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await load(page, specs[0].id);
  return mock;
}

async function load(page: Page, firstId: string) {
  await page.goto(`/${SCHOOL_ID}/templates/builder/${TEMPLATE_ID}`, { waitUntil: 'domcontentloaded' });
  await page.locator(`[data-template-canvas] [data-zone-id="${firstId}"]`).first().waitFor({ state: 'visible', timeout: 90_000 });
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Reset zoom to 100%' }).click();
}

/** Set a view toggle (nothing selected, so the bottom bar shows them inline). */
async function setToggle(page: Page, label: 'Snap to elements' | 'Show grid', on: boolean) {
  const btn = page.getByRole('button', { name: label, exact: true });
  if (((await btn.getAttribute('aria-pressed')) === 'true') !== on) await btn.click();
  if (on) await expect(btn).toHaveAttribute('aria-pressed', 'true');
  else await expect(btn).not.toHaveAttribute('aria-pressed', 'true');
}

const zoneLoc = (page: Page, id: string) => page.locator(`[data-template-canvas] [data-zone-id="${id}"]`);

/** A zone's on-canvas geometry in canvas percentages. */
async function pct(page: Page, id: string) {
  return page.evaluate((zid) => {
    const c = document.querySelector('[data-template-canvas]')!.getBoundingClientRect();
    const r = document.querySelector(`[data-template-canvas] [data-zone-id="${zid}"]`)!.getBoundingClientRect();
    return { x: (r.left - c.left) / c.width * 100, y: (r.top - c.top) / c.height * 100, cw: c.width, ch: c.height };
  }, id);
}

async function centre(page: Page, id: string) {
  const b = (await zoneLoc(page, id).boundingBox())!;
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
}

async function selectBoth(page: Page, a: string, b: string) {
  await zoneLoc(page, a).click();
  await zoneLoc(page, b).click({ modifiers: ['Shift'] });
  await expect(zoneLoc(page, a)).toHaveAttribute('aria-pressed', 'true');
  await expect(zoneLoc(page, b)).toHaveAttribute('aria-pressed', 'true');
}

async function save(page: Page, mock: Mock) {
  const before = mock.zonePuts.length;
  await page.keyboard.press('Control+s');
  await expect.poll(() => mock.zonePuts.length, { timeout: 15_000 }).toBeGreaterThan(before);
  return mock.zonePuts[mock.zonePuts.length - 1];
}

const savedX = (zones: SavedZone[], id: string) => zones.find((z) => z.id === id || z.name === `Photo ${id}`)!.x;

/** The guides drawn on the canvas right now, as "v:100.0" strings. */
async function guides(page: Page) {
  return page.evaluate(() => Array.from(document.querySelectorAll<HTMLElement>('[data-template-canvas] div[aria-hidden="true"]'))
    .filter((el) => el.style.width === '1px' || el.style.height === '1px')
    .map((el) => (el.style.width === '1px' ? `v:${parseFloat(el.style.left).toFixed(1)}` : `h:${parseFloat(el.style.top).toFixed(1)}`))
    .sort());
}

test.describe('builder — moving objects with the mouse', () => {
  test.setTimeout(180_000);

  test('1 — a selected pair dragged into the right edge stops together at 50 / 85 and saves that way', async ({ page }) => {
    const mock = await openBuilder(page, [{ id: 'a', x: 47, y: 35, width: 15, height: 30 }, { id: 'b', x: 82, y: 35, width: 15, height: 30 }]);
    await setToggle(page, 'Snap to elements', false);
    await selectBoth(page, 'a', 'b');
    const from = await centre(page, 'a');
    const { cw } = await pct(page, 'a');
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x + 0.15 * cw, from.y, { steps: 15 });
    await page.mouse.up();
    const a = await pct(page, 'a'); const b = await pct(page, 'b');
    expect(a.x).toBeCloseTo(50, 0);
    expect(b.x).toBeCloseTo(85, 0);
    const sent = await save(page, mock);
    expect(savedX(sent, 'a')).toBeCloseTo(50, 3);
    expect(savedX(sent, 'b')).toBeCloseTo(85, 3);
    expect(savedX(sent, 'b') - savedX(sent, 'a')).toBeCloseTo(35, 3);
    await load(page, 'a');
    expect((await pct(page, 'a')).x).toBeCloseTo(50, 0);
    expect((await pct(page, 'b')).x).toBeCloseTo(85, 0);
  });

  test('1 control — three Shift+Right nudges stop the pair at 50 / 85', async ({ page }) => {
    const mock = await openBuilder(page, [{ id: 'a', x: 47, y: 35, width: 15, height: 30 }, { id: 'b', x: 82, y: 35, width: 15, height: 30 }]);
    await setToggle(page, 'Snap to elements', false);
    await selectBoth(page, 'a', 'b');
    for (let i = 0; i < 3; i++) await page.keyboard.press('Shift+ArrowRight');
    const sent = await save(page, mock);
    expect(savedX(sent, 'a')).toBeCloseTo(50, 3);
    expect(savedX(sent, 'b')).toBeCloseTo(85, 3);
  });

  test('1 control — the same drag with room keeps the spacing', async ({ page }) => {
    const mock = await openBuilder(page, [{ id: 'a', x: 10, y: 35, width: 15, height: 30 }, { id: 'b', x: 45, y: 35, width: 15, height: 30 }]);
    await setToggle(page, 'Snap to elements', false);
    await selectBoth(page, 'a', 'b');
    const from = await centre(page, 'a');
    const { cw } = await pct(page, 'a');
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x + 0.15 * cw, from.y, { steps: 15 });
    await page.mouse.up();
    const sent = await save(page, mock);
    expect(savedX(sent, 'a')).toBeCloseTo(25, 0);
    expect(savedX(sent, 'b') - savedX(sent, 'a')).toBeCloseTo(35, 3);
  });

  for (const steps of [1, 2, 20]) {
    test(`2 — a 160 px drag delivered as ${steps} mouse-move event(s) moves the photo 160 px`, async ({ page }) => {
      const mock = await openBuilder(page, [{ id: 'a', x: 20, y: 35, width: 15, height: 30 }]);
      await setToggle(page, 'Snap to elements', false);
      const before = await pct(page, 'a');
      const from = await centre(page, 'a');
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      await page.mouse.move(from.x + 160, from.y, { steps });
      await page.mouse.up();
      const expected = 20 + 160 / before.cw * 100;
      expect((await pct(page, 'a')).x).toBeCloseTo(expected, 0);
      const sent = await save(page, mock);
      expect(savedX(sent, 'a')).toBeCloseTo(expected, 1);
    });
  }

  // A busy page hands the browser's queued pointer events to the editor in one
  // burst: press, move and release with nothing able to run in between. The
  // drag must already be listening for the release when the move that starts
  // it returns — otherwise the photo lands late and the drag stays open, so
  // the next Escape (meant to deselect) throws the move away.
  test('2 — press, one move and the release delivered in one burst land the photo and end the drag', async ({ page }) => {
    const mock = await openBuilder(page, [{ id: 'a', x: 20, y: 35, width: 15, height: 30 }]);
    await setToggle(page, 'Snap to elements', false);
    const before = await pct(page, 'a');
    const from = await centre(page, 'a');
    const expected = 20 + 160 / before.cw * 100;
    const landedInTheSameTurn = await page.evaluate(({ x, y }) => {
      const at = (type: string, cx: number, button: number, buttons: number) =>
        new PointerEvent(type, { bubbles: true, cancelable: true, composed: true, pointerId: 1, pointerType: 'mouse', isPrimary: true, button, buttons, clientX: cx, clientY: y });
      const body = document.elementFromPoint(x, y)!;
      body.dispatchEvent(at('pointerdown', x, 0, 1));
      window.dispatchEvent(at('pointermove', x + 160, -1, 1));
      window.dispatchEvent(at('pointerup', x + 160, 0, 0));
      const c = document.querySelector('[data-template-canvas]')!.getBoundingClientRect();
      const r = document.querySelector('[data-template-canvas] [data-zone-id="a"]')!.getBoundingClientRect();
      return (r.left - c.left) / c.width * 100;
    }, from);
    expect(landedInTheSameTurn).toBeCloseTo(expected, 0);
    // The drag is over: Escape only deselects, it has no move left to cancel.
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    expect((await pct(page, 'a')).x).toBeCloseTo(expected, 0);
    const sent = await save(page, mock);
    expect(savedX(sent, 'a')).toBeCloseTo(expected, 1);
  });

  test('2 control — a stationary click moves nothing and leaves the template clean', async ({ page }) => {
    await openBuilder(page, [{ id: 'a', x: 20, y: 35, width: 15, height: 30 }]);
    await setToggle(page, 'Snap to elements', false);
    const from = await centre(page, 'a');
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.up();
    await page.mouse.move(from.x + 2, from.y + 2);
    await page.mouse.down();
    await page.mouse.move(from.x + 4, from.y + 4, { steps: 2 });
    await page.mouse.up();
    expect((await pct(page, 'a')).x).toBeCloseTo(20, 1);
    await expect(page.getByRole('status').filter({ hasText: 'Unsaved' })).toHaveCount(0);
  });

  for (const lead of [0, 6]) {
  // lead 6: the path starts with a 6 px step that crosses the 4 px threshold on
  // its own, so the result does not depend on whether that first step counts.
  test(`3 — grabbing either photo of a selected pair lands it flush right with the same guide${lead ? ' (6 px lead-in step)' : ''}`, async ({ page }) => {
    const specs = [{ id: 'l', x: 17, y: 35, width: 13, height: 30 }, { id: 'r', x: 60, y: 35, width: 15, height: 30 }];
    const results: Array<{ l: number; r: number; guides: string[] }> = [];
    for (const grab of ['l', 'r'] as const) {
      const mock = await openBuilder(page, specs);
      await setToggle(page, 'Snap to elements', true);
      await setToggle(page, 'Show grid', false);
      await selectBoth(page, 'l', 'r');
      const from = await centre(page, grab);
      const { cw } = await pct(page, grab);
      const travel = (100 - 0.7 - 75) / 100 * cw;
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      if (lead) await page.mouse.move(from.x + lead, from.y, { steps: 1 });
      await page.mouse.move(from.x + lead + travel, from.y, { steps: 10 });
      const shown = await guides(page);
      await page.mouse.up();
      const sent = await save(page, mock);
      results.push({ l: savedX(sent, 'l'), r: savedX(sent, 'r'), guides: shown });
      await page.unrouteAll({ behavior: 'ignoreErrors' });
    }
    const [byLeft, byRight] = results;
    expect(byLeft.r + 15).toBeCloseTo(100, 3);
    expect(byRight.r + 15).toBeCloseTo(100, 3);
    expect(byLeft.l).toBeCloseTo(byRight.l, 3);
    expect(byLeft.guides).toEqual(byRight.guides);
    expect(byLeft.guides).toContain('v:100.0');
  });
  }
});
