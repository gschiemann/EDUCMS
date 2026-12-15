import { test, expect, type Page, type Route, type FrameLocator } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { E2E_ORIGIN } from './helpers/e2e-origin';
import { readPicture, type Box } from './helpers/rotation-pixels';

/**
 * A rotation turns the PICTURE inside the frame the board's designer drew; the
 * frame does not move, grow or leave its place.
 *
 * The steps below are the ones that showed the defect, on the board that
 * showed it: "Brookfield Tour Takeaway" (3840 × 2160), its photo slot, a
 * portrait photo, "Show whole image" (Contain), "Rotate right 90°", Save,
 * reopen. The slot is 1520 × 2160 design pixels and the title column starts
 * at x = 1690. When the slot element itself was turned, the turned frame was
 * 2160 wide around the same centre: its right edge reached x = 1840 and the
 * photo covered 150 pixels of the title column.
 *
 * Measured by pixels of the test picture (coloured edges, cyan centre), not by
 * an element's box — the box is what the old code moved, and a box can be
 * right while the picture is drawn somewhere else.
 */
test.use({ deviceScaleFactor: 1 });
const ORIGIN = E2E_ORIGIN;
const BOARD = '/templates/custom/brookfield/07-tour-takeaway.html';
const KEY = 'tour.image';
const CORS = {
  'Access-Control-Allow-Origin': ORIGIN,
  'Access-Control-Allow-Credentials': 'true',
  'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
  'Access-Control-Allow-Headers': 'authorization,content-type,x-csrf-token,x-requested-with',
};
const portraitPhoto = { id: 'portrait-photo', mimeType: 'image/png', originalName: 'portrait-photo.png', fileUrl: `${ORIGIN}/test-media/rotation-portrait.png` };

type Zone = Record<string, unknown> & { defaultConfig: Record<string, unknown> & { mediaStyles?: Record<string, { rotation?: number; fit?: string }> } };

async function openBoardEditor(page: Page) {
  let template: Record<string, unknown> & { zones: Zone[] } = {
    id: 'rotation-frame', name: 'Tour takeaway', tenantId: 'e2e-school', isSystem: false, screenWidth: 3840, screenHeight: 2160, bgColor: '#ffffff', scenes: [],
    zones: [{ id: 'board', name: 'Standard template', widgetType: 'EXTERNAL_HTML', x: 0, y: 0, width: 100, height: 100, zIndex: 1, sortOrder: 0, defaultConfig: { url: BOARD } }],
  };
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.route(url => !/^(localhost|127\.0\.0\.1|api\.invalid)$/.test(url.hostname), route => route.abort());
  await page.addInitScript(() => { if (window === window.top) localStorage.setItem('edu_cms_eula_accepted_v1.0', '1'); });
  await page.route('**/test-media/**', route => {
    const name = new URL(route.request().url()).pathname.split('/').pop()!;
    return route.fulfill({ contentType: 'image/png', body: fs.readFileSync(path.join(__dirname, 'fixtures', name)) });
  });
  const json = (route: Route, body: unknown) => route.fulfill({ contentType: 'application/json', headers: CORS, body: JSON.stringify(body) });
  await page.route(/(?:http:\/\/api\.invalid\/|\/api\/v1\/)/, route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    const endpoint = new URL(route.request().url()).pathname.replace('/api/v1', '');
    if (endpoint === '/templates/rotation-frame/document' && route.request().method() === 'PUT') {
      const { zones, ...settings } = route.request().postDataJSON();
      template = { ...template, ...settings, zones: zones.map((z: Zone, i: number) => ({ ...z, id: `saved-${i}` })) };
      return json(route, template);
    }
    if (endpoint === '/templates/rotation-frame/zones' && route.request().method() === 'PUT') {
      template = { ...template, zones: route.request().postDataJSON().zones.map((z: Zone, i: number) => ({ ...z, id: `saved-${i}` })) };
      return json(route, template);
    }
    if (endpoint === '/auth/me') return json(route, { id: 'editor-user', email: 'editor@example.com', role: 'SCHOOL_ADMIN', tenantId: 'e2e-school', canTriggerPanic: false });
    if (endpoint === '/auth/csrf') return json(route, { token: 'e2e-csrf' });
    if (endpoint.startsWith('/templates/rotation-frame')) return json(route, template);
    if (endpoint === '/tenants' || endpoint === '/tenants/accessible') return json(route, [{ id: 'e2e-school', name: 'Example venue', slug: 'e2e-school', vertical: 'CORPORATE' }]);
    if (endpoint === '/branding/me') return json(route, {});
    if (endpoint.startsWith('/assets')) return json(route, [portraitPhoto]);
    return json(route, []);
  });
  await page.goto('/e2e-school/templates/builder/rotation-frame', { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('tab', { name: /^Widgets$/i })).toBeVisible({ timeout: 60_000 });
  return { saved: () => template };
}

/** Design-pixel geometry of the slot's authored frame and of the title column, plus the stage in page pixels. */
async function geometry(frame: FrameLocator) {
  return frame.locator('main.stage').evaluate(stage => {
    const s = stage.getBoundingClientRect();
    const scale = s.width / 3840;
    const slot = document.querySelector<HTMLElement>('[data-imgslot="tour.image"]')!;
    // The authored frame: the slot's box as the designer drew it. Read with
    // any inline transform set aside for the length of this synchronous
    // read (no paint happens in between), so the reading is the same whether
    // or not a rotation is applied to the element itself.
    const inline = slot.style.getPropertyValue('transform'); const priority = slot.style.getPropertyPriority('transform');
    slot.style.setProperty('transform', 'none', 'important');
    const f = slot.getBoundingClientRect();
    if (inline) slot.style.setProperty('transform', inline, priority); else slot.style.removeProperty('transform');
    const t = document.querySelector('.content')!.getBoundingClientRect();
    return { stage: { left: s.left, top: s.top, width: s.width, height: s.height }, scale,
      frame: { left: (f.left - s.left) / scale, top: (f.top - s.top) / scale, right: (f.right - s.left) / scale, bottom: (f.bottom - s.top) / scale },
      titleLeft: (t.left - s.left) / scale };
  });
}

async function measure(page: Page, iframe: ReturnType<Page['locator']>, frame: FrameLocator) {
  // Under `next dev` the framework's issue badge is drawn at the bottom-left of
  // the page: on the full-screen player that is inside this photo's frame, and
  // its red pill reads as photo pixels (the production server CI uses has no
  // badge). Hidden as the other pixel-truth specs hide it.
  await page.addStyleTag({ content: 'nextjs-portal { display: none !important; }' }).catch(() => undefined);
  const g = await geometry(frame);
  const offset = (await iframe.boundingBox())!;
  // The canvas may scale the iframe itself: its page box over its own width.
  const zoom = offset.width / await iframe.evaluate(el => (el as HTMLElement).offsetWidth);
  const scale = g.scale * zoom; // page pixels per design pixel
  // Stage in page pixels: iframe origin + stage offset inside the iframe.
  const stageLeft = offset.x + g.stage.left * zoom; const stageTop = offset.y + g.stage.top * zoom;
  const clip = { x: Math.max(0, Math.floor(stageLeft)), y: Math.max(0, Math.floor(stageTop)), width: Math.floor(g.stage.width * zoom), height: Math.floor(g.stage.height * zoom) };
  const png = await page.screenshot({ clip });
  const toShot = (b: Box): Box => ({ left: stageLeft - clip.x + b.left * scale, top: stageTop - clip.y + b.top * scale, right: stageLeft - clip.x + b.right * scale, bottom: stageTop - clip.y + b.bottom * scale });
  // This board's step numbers ("01", "02", "03", at x 1690-1757 in the title
  // column) are drawn in a blue that comes within 78 of the test cyan here and
  // within the default 70 on CI's renderer: four of their pixels read as photo
  // and put the picture's right edge at 1753. The test colours are pure, so a
  // drawn photo is still read in full at 40, and the photo that turned out of
  // its frame (into 1520-1840) still fails.
  const reading = readPicture(png, toShot(g.frame), null, 1, [], undefined, 40);
  const toDesign = (x: number) => (x + clip.x - stageLeft) / scale;
  const rightmost = reading.colours ? Math.max(...Object.values(reading.colours).filter(c => c.box).map(c => c.box!.right)) : 0;
  const toDesignY = (y: number) => (y + clip.y - stageTop) / scale;
  const p = reading.picture;
  const picture = p && { left: toDesign(p.left), right: toDesign(p.right), top: toDesignY(p.top), bottom: toDesignY(p.bottom) };
  return { g, reading, picture, pictureRight: toDesign(rightmost), devicePixel: 1 / scale };
}

test('a quarter turn on the Tour Takeaway photo stays inside its frame after save and reopen', async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  const state = await openBoardEditor(page);
  const iframe = page.locator('[data-zone-id="board"] iframe');
  const frame = iframe.contentFrame();
  const slot = frame.locator(`[data-imgslot="${KEY}"]`);
  await expect(slot).toBeVisible();
  await slot.click();
  const bar = page.locator('[data-builder-bottom-bar]');
  await bar.getByRole('button', { name: 'Replace image', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'portrait-photo.png', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await bar.getByRole('combobox', { name: 'Media fit' }).selectOption('contain');
  await bar.getByRole('button', { name: 'Rotate right 90°', exact: true }).click();
  await expect(bar.getByRole('spinbutton', { name: 'Rotation in degrees' })).toHaveValue('90');
  await page.getByRole('button', { name: /^Save$/ }).click();
  await expect.poll(() => state.saved().zones[0]?.defaultConfig?.mediaStyles?.[KEY]).toEqual({ fit: 'contain', rotation: 90 });

  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('tab', { name: /^Widgets$/i })).toBeVisible({ timeout: 60_000 });
  const savedIframe = page.locator('[data-zone-id] iframe');
  const savedFrame = savedIframe.contentFrame();
  await expect(savedFrame.locator(`[data-imgslot="${KEY}"] img[src*="rotation-portrait"], [data-imgslot="${KEY}"][style*="rotation-portrait"]`).first()).toBeAttached();
  // Let the board finish its own fitting and the companion its settle pass.
  await page.waitForTimeout(1500);
  const m = await measure(page, savedIframe, savedFrame);
  await page.screenshot({ path: testInfo.outputPath('tour-takeaway-reopened.png') });
  const { frame: f, titleLeft } = m.g;
  // The authored frame and the title column are where the board draws them.
  expect(Math.round(f.left)).toBe(0); expect(Math.round(f.right)).toBe(1520); expect(Math.round(titleLeft)).toBe(1690);
  const overlap = Math.max(0, m.pictureRight - titleLeft);
  expect(m.reading.outside, `photo pixels outside its frame (picture right edge x=${Math.round(m.pictureRight)}, title column x=${Math.round(titleLeft)}, overlap ${Math.round(overlap)} design px)`).toBe(0);
  expect(m.pictureRight).toBeLessThanOrEqual(f.right + m.devicePixel);
  // The photo is drawn: all four coloured edges and the centre are visible (Contain shows the whole picture).
  for (const colour of ['red', 'lime', 'blue', 'yellow', 'cyan'] as const) expect(m.reading.colours[colour].count, `${colour} edge of the photo is drawn`).toBeGreaterThan(0);
  // Contain, turned: the 400 × 800 photo is drawn 1520 wide and 760 tall, centred
  // in the frame — and it is the ONLY picture drawn there (no unturned copy behind it).
  const tolerance = 2 * m.devicePixel;
  expect(m.picture, 'the picture is drawn inside the frame').not.toBeNull();
  expect(Math.abs(m.picture!.left - 0)).toBeLessThanOrEqual(tolerance);
  expect(Math.abs(m.picture!.right - 1520)).toBeLessThanOrEqual(tolerance);
  expect(Math.abs(m.picture!.top - 700)).toBeLessThanOrEqual(tolerance);
  expect(Math.abs(m.picture!.bottom - 1460)).toBeLessThanOrEqual(tolerance);
  // Turned right: the picture's top (red) edge is now on the right of its centre.
  expect(m.reading.colours.red.cx).toBeGreaterThan(m.reading.colours.cyan.cx);
});

/** The shared check: the photo is drawn turned, whole, centred, inside its frame, and nowhere else. */
function expectInsideFrame(m: Awaited<ReturnType<typeof measure>>, where: string) {
  const { frame: f, titleLeft } = m.g;
  expect(Math.round(f.left), `${where}: the frame starts where the board draws it`).toBe(0);
  expect(Math.round(f.right), `${where}: the frame ends where the board draws it`).toBe(1520);
  const overlap = Math.max(0, m.pictureRight - titleLeft);
  expect(m.reading.outside, `${where}: photo pixels outside its frame (picture right edge x=${Math.round(m.pictureRight)}, title column x=${Math.round(titleLeft)}, overlap ${Math.round(overlap)} design px)`).toBe(0);
  const tolerance = 2 * m.devicePixel;
  expect(m.picture, `${where}: the picture is drawn inside the frame`).not.toBeNull();
  expect(Math.abs(m.picture!.left - 0), `${where}: left edge`).toBeLessThanOrEqual(tolerance);
  expect(Math.abs(m.picture!.right - 1520), `${where}: right edge`).toBeLessThanOrEqual(tolerance);
  expect(Math.abs(m.picture!.top - 700), `${where}: top edge`).toBeLessThanOrEqual(tolerance);
  expect(Math.abs(m.picture!.bottom - 1460), `${where}: bottom edge`).toBeLessThanOrEqual(tolerance);
  for (const colour of ['red', 'lime', 'blue', 'yellow', 'cyan'] as const) expect(m.reading.colours[colour].count, `${where}: ${colour} edge of the photo is drawn`).toBeGreaterThan(0);
  expect(m.reading.colours.red.cx, `${where}: turned right`).toBeGreaterThan(m.reading.colours.cyan.cx);
}

/** The saved design: what the editor stores for the steps above. */
const SAVED_BOARD = { url: BOARD, imageOverrides: { [KEY]: portraitPhoto.fileUrl }, mediaStyles: { [KEY]: { fit: 'contain', rotation: 90 } } };

test('the saved quarter turn stays inside its frame in Preview', async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  await openBoardEditor(page);
  // Reopen the saved design straight from its stored form.
  await page.route(/\/templates\/rotation-frame$/, route => route.request().method() === 'GET'
    ? route.fulfill({ contentType: 'application/json', headers: CORS, body: JSON.stringify({ id: 'rotation-frame', name: 'Tour takeaway', tenantId: 'e2e-school', isSystem: false, screenWidth: 3840, screenHeight: 2160, bgColor: '#ffffff', scenes: [],
      zones: [{ id: 'board', name: 'Standard template', widgetType: 'EXTERNAL_HTML', x: 0, y: 0, width: 100, height: 100, zIndex: 1, sortOrder: 0, defaultConfig: SAVED_BOARD }] }) })
    : route.fallback());
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('tab', { name: /^Widgets$/i })).toBeVisible({ timeout: 60_000 });
  await page.getByRole('button', { name: /fullscreen preview/i }).click();
  const dialog = page.locator('[role="dialog"][aria-label^="Preview:"]');
  await expect(dialog).toBeVisible();
  const iframe = dialog.locator('iframe').first();
  const frame = iframe.contentFrame();
  await expect(frame.locator(`[data-imgslot="${KEY}"] img[src*="rotation-portrait"]`).first()).toBeAttached({ timeout: 30_000 });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: testInfo.outputPath('tour-takeaway-preview.png') });
  expectInsideFrame(await measure(page, iframe, frame), 'Preview');
});

// ── the screen: the player page, on both of its paths (apps/web/CLAUDE.md, invariant 6) ──
const SCREEN_ID = '00000000-0000-4000-8000-0000000000e1';
const TENANT_ID = '00000000-0000-4000-8000-0000000000e2';
const BOOT_TOKEN = `test.${Buffer.from(JSON.stringify({ kind: 'device', sub: SCREEN_ID, tenantId: TENANT_ID, exp: 4_102_444_800 })).toString('base64url')}.not-a-real-signature`;

async function bootPlayer(page: Page, kind: 'template' | 'slide') {
  const ok = (route: Route, body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  await page.route(url => !/^(localhost|127\.0\.0\.1|api\.invalid)$/.test(url.hostname), route => route.abort());
  await page.route('**/test-media/**', route => route.fulfill({ contentType: 'image/png', body: fs.readFileSync(path.join(__dirname, 'fixtures', new URL(route.request().url()).pathname.split('/').pop()!)) }));
  await page.addInitScript(({ token }) => {
    try { localStorage.setItem('edu_device_token', token); } catch { /* ignore */ }
    const RealWS = window.WebSocket;
    function StubOrReal(url: string, protocols?: string | string[]) {
      if (!String(url).includes('/realtime')) return new RealWS(url, protocols);
      const inst = { url, readyState: RealWS.CONNECTING as number, onopen: null as null | ((e: unknown) => void), onmessage: null as null | ((e: { data: string }) => void), onerror: null, onclose: null,
        send() { /* swallow */ }, close() { inst.readyState = RealWS.CLOSED; }, addEventListener() { /* none */ }, removeEventListener() { /* none */ } };
      setTimeout(() => { inst.readyState = RealWS.OPEN; inst.onopen?.({});
        setTimeout(() => inst.onmessage?.({ data: JSON.stringify({ type: 'AUTH_OK', payload: { serverTime: Date.now() }, idempotencyKey: 'auth-ok-rot', timestamp: Date.now() }) }), 10); }, 5);
      return inst;
    }
    Object.assign(StubOrReal, { CONNECTING: RealWS.CONNECTING, OPEN: RealWS.OPEN, CLOSING: RealWS.CLOSING, CLOSED: RealWS.CLOSED });
    (window as unknown as { WebSocket: unknown }).WebSocket = StubOrReal;
  }, { token: BOOT_TOKEN });
  const template = { id: 'rotation-frame', name: 'Tour takeaway', isTouchEnabled: false, scenes: [], bgColor: '#ffffff', bgImage: null, bgGradient: null, screenWidth: 3840, screenHeight: 2160,
    zones: [{ id: 'board', name: 'Standard template', widgetType: 'EXTERNAL_HTML', x: 0, y: 0, width: 100, height: 100, zIndex: 1, sceneId: null, defaultConfig: SAVED_BOARD }] };
  await page.route('**/api/v1/screens/register', route => ok(route, { screenId: SCREEN_ID, deviceToken: BOOT_TOKEN, paired: true, tenantId: TENANT_ID, tenantName: 'T', status: 'ONLINE' }));
  await page.route(`**/api/v1/screens/${SCREEN_ID}/manifest*`, route => ok(route, {
    screenId: SCREEN_ID, screenName: 'Rotation', tenantId: TENANT_ID, tenantName: 'T', orientation: 'LANDSCAPE', isEmergency: false,
    playlists: [kind === 'template'
      ? { id: 'pl-rot', name: 'Rotation', contentRev: 'r1', template, items: [] }
      : { id: 'pl-rot-mixed', name: 'Rotation, mixed', contentRev: 'r1', items: [{ item_id: 'item-rot', asset_id: null, kind: 'template', template_id: 'rotation-frame', template_rev: 'r1',
        url: '', duration_ms: 3_600_000, sequence: 0, mime_type: 'application/x-venueos-template', transition_type: 'NONE', template }] }],
  }));
  await page.route(`**/api/v1/screens/${SCREEN_ID}/status`, route => ok(route, { ok: true }));
  await page.route(`**/api/v1/screens/${SCREEN_ID}/cache-status`, route => route.fulfill({ status: 204, body: '' }));
  await page.route(`**/api/v1/screens/${SCREEN_ID}/render-proof`, route => ok(route, { ok: true }, 201));
  await page.route(`**/api/v1/screens/${SCREEN_ID}/telemetry`, route => ok(route, { ok: true }));
  await page.route(`**/api/v1/screens/${SCREEN_ID}/emergency-rev*`, route => ok(route, { rev: 'rot' }));
  await page.route('**/api/v1/emergency/status*', route => ok(route, { active: [] }));
  await page.route('**/api/v1/emergency/messages*', route => ok(route, { active: [] }));
  await page.route('**/api/v1/analytics/**', route => route.fulfill({ status: 204, body: '' }));
  await page.route('**/api/v1/notifications/**', route => route.fulfill({ status: 204, body: '' }));
  await page.route('**/api/v1/player/latest-version-public', route => ok(route, {}));
  await page.route('**/api/v1/player/update-check', route => ok(route, { available: false }));
  await page.route('**/api/v1/realtime/time*', route => ok(route, { serverTime: Date.now() }));
  await page.goto('/player?fp=test-fp-rotation-frame&client=android&w=1920&h=1080');
  const root = kind === 'template' ? '[data-edu-player-root="template"]' : '[data-slide-kind="template"]';
  await expect(page.locator(root)).toBeVisible({ timeout: 90_000 });
  return page.locator(`${root} iframe`).first();
}

for (const [kind, title] of [['template', 'the screen'], ['slide', 'the screen, the template as a slide of a mixed playlist']] as const) {
  test(`the saved quarter turn stays inside its frame on ${title}`, async ({ browser }, testInfo) => {
    test.setTimeout(180_000);
    const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1, serviceWorkers: 'block' });
    const page = await ctx.newPage();
    try {
      const iframe = await bootPlayer(page, kind);
      const frame = iframe.contentFrame();
      await expect(frame.locator(`[data-imgslot="${KEY}"] img[src*="rotation-portrait"]`).first()).toBeAttached({ timeout: 30_000 });
      await page.waitForTimeout(1500);
      await page.screenshot({ path: testInfo.outputPath(`tour-takeaway-${kind}.png`) });
      expectInsideFrame(await measure(page, iframe, frame), title);
    } finally {
      await ctx.close();
    }
  });
}
