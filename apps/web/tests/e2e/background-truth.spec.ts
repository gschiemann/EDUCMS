/**
 * BACKGROUND TRUTH — three owner-reported bugs (2026-12-13): what the editor
 * canvas, Preview and the screen paint as a template's background must be one
 * thing.
 *
 * Bug 1  Black text on white, then a PNG whose left quarter is opaque and
 *        whose right side (under the label) is transparent, as the background
 *        image: the editor showed dark type on light grey, Preview was dark,
 *        the player showed black on black. Applying an image cleared the base
 *        colour, and each surface filled the transparency its own way.
 * Bug 2  On a square display the background slid away from the foreground:
 *        the screen element painted it `cover` over the whole viewport while
 *        TemplateScaler fitted the design — a marker on a colour boundary at
 *        native size was 210 px off it at 1080×1080.
 * Bug 3  A background given as `url(...)` showed on the canvas and the player
 *        but not in Preview (Preview wrapped it a second time).
 *
 * Plus the hard constraint on bug 2: on a display whose aspect matches the
 * design, not one pixel changes — the player's background is compared, pixel
 * for pixel, with the plain full-screen `cover` paint it has always been, at
 * 1920×1080 and 3840×2160 in both orientations.
 *
 * Every screen test runs twice: on the template as the playlist (page.tsx) and
 * on the template as a slide of a mixed playlist (TemplateSlide.tsx), which
 * paints the background itself through the same TemplateScaler backdrop.
 *
 * Harness: the real builder route and the real /player route, API mocked
 * (builder-save-integrity / builder-media-editing; player-page-rotation and
 * apps/web/src/app/player/CLAUDE.md rule 14). Images are `data:` URLs built
 * here, so no service worker or network is involved in what is painted.
 * Unit coverage: src/components/template-builder/__tests__/background-truth.test.tsx,
 * src/app/player/__tests__/template-background-composition.test.tsx.
 */
import { test, expect, type Page, type Route } from '@playwright/test';
import { E2E_ORIGIN } from './helpers/e2e-origin';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { PNG } = require('pngjs') as {
  PNG: {
    new (o: { width: number; height: number }): { width: number; height: number; data: Buffer };
    sync: { read(data: Buffer): { width: number; height: number; data: Buffer }; write(png: unknown): Buffer };
  };
};

// ── images ───────────────────────────────────────────────────────────────

type RGBA = [number, number, number, number];
function pngDataUrl(width: number, height: number, px: (x: number, y: number) => RGBA): string {
  const png = new PNG({ width, height });
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b, a] = px(x, y);
      const i = (y * width + x) * 4;
      png.data[i] = r; png.data[i + 1] = g; png.data[i + 2] = b; png.data[i + 3] = a;
    }
  }
  return `data:image/png;base64,${PNG.sync.write(png).toString('base64')}`;
}
const BLUE: RGBA = [29, 78, 216, 255];
/** Bug 1's picture: left quarter opaque blue, the rest fully transparent. */
const HALF_PNG = pngDataUrl(1920, 1080, (x) => (x < 480 ? BLUE : [0, 0, 0, 0]));
/** Bug 2's picture: red left of x = 480, green from 480 — a vertical boundary at 25 %. */
const BOUNDARY_PNG = pngDataUrl(1920, 1080, (x) => (x < 480 ? [220, 38, 38, 255] : [22, 163, 74, 255]));
/** A detailed picture of ANOTHER aspect (4:3), so `cover` crops it: any resampling or offset change shows. */
const DETAIL_PNG = pngDataUrl(800, 600, (x, y) => [(x * 7 + y * 3) & 255, (x * 13) & 255, (y * 11) & 255, 255]);

// ── pixels ───────────────────────────────────────────────────────────────

type Shot = { width: number; height: number; data: Buffer };
async function shoot(page: Page, clip?: { x: number; y: number; width: number; height: number }): Promise<Shot> {
  // The dev server's own indicator (`next dev` only) is not the page under test.
  await page.addStyleTag({ content: 'nextjs-portal { display: none !important; }' }).catch(() => undefined);
  return PNG.sync.read(await page.screenshot(clip ? { clip } : { fullPage: false }));
}
function pixel(s: Shot, x: number, y: number): [number, number, number] {
  const i = (Math.round(y) * s.width + Math.round(x)) * 4;
  return [s.data[i], s.data[i + 1], s.data[i + 2]];
}
async function sample(page: Page, x: number, y: number): Promise<[number, number, number]> {
  const s = await shoot(page, { x: Math.round(x) - 1, y: Math.round(y) - 1, width: 3, height: 3 });
  return pixel(s, 1, 1);
}
const close = (a: number[], b: number[], tol = 6) => a.every((v, i) => Math.abs(v - b[i]) <= tol);
/** Assert the colour at a point, naming what was actually there when it is not. */
async function expectColour(page: Page, at: [number, number], want: number[], what: string, tol = 6) {
  const got = await sample(page, at[0], at[1]);
  expect(close(got, want, tol), `${what}: rgb(${got.join(', ')}), wanted rgb(${want.join(', ')}) ±${tol}`).toBe(true);
}

// ── builder harness ──────────────────────────────────────────────────────

const SCHOOL_ID = 'e2e-school';
const TEMPLATE_ID = 'e2e-bg-truth';
const ORIGIN = E2E_ORIGIN;
const CORS: Record<string, string> = {
  'Access-Control-Allow-Origin': ORIGIN,
  'Access-Control-Allow-Credentials': 'true',
  'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
  'Access-Control-Allow-Headers': 'authorization,content-type,x-csrf-token,x-requested-with',
};

type Row = { bgColor: string | null; bgImage: string | null; bgGradient: string | null };
function templateRow(row: Row) {
  return {
    id: TEMPLATE_ID, name: 'Background truth', tenantId: SCHOOL_ID, isSystem: false, isTouchEnabled: false,
    screenWidth: 1920, screenHeight: 1080, updatedAt: '2026-12-13T00:00:00.000Z', ...row,
    zones: [{
      id: 'zone-label', templateId: TEMPLATE_ID, name: 'Label', widgetType: 'TEXT',
      x: 45, y: 40, width: 50, height: 20, zIndex: 1, sortOrder: 0, sceneId: null, touchAction: null,
      defaultConfig: { sizeMode: 'absolute', content: 'READABLE', fontSize: 120, fontWeight: 800, color: '#000000', alignment: 'center' },
    }],
    scenes: [],
  };
}

async function openBuilder(page: Page, initial: Row): Promise<{ row: () => Row; puts: Array<Record<string, unknown>> }> {
  let row: Row = { ...initial };
  const puts: Array<Record<string, unknown>> = [];
  let saved = 0;
  const json = (route: Route, body: unknown, status = 200) =>
    route.fulfill({ status, contentType: 'application/json', headers: CORS, body: JSON.stringify(body) });
  await page.route((url) => !/^(localhost|127\.0\.0\.1|api\.invalid)$/.test(url.hostname), (route) => route.abort());
  await page.addInitScript(() => { try { localStorage.setItem('edu_cms_eula_accepted_v1.0', '1'); } catch { /* ignore */ } });
  await page.route('**/test-media/**', (route) => route.fulfill({ status: 200, body: '{}' }));
  await page.route(/(?:http:\/\/api\.invalid\/|\/api\/v1\/)/, (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    const endpoint = new URL(req.url()).pathname.replace('/api/v1', '');
    if (endpoint === '/auth/me') return json(route, { id: 'u1', email: 'e2e@example.com', role: 'SCHOOL_ADMIN', tenantId: SCHOOL_ID, canTriggerPanic: false });
    if (endpoint === '/auth/csrf') return json(route, { token: 'e2e-csrf' });
    if (endpoint === '/tenants' || endpoint === '/tenants/accessible') return json(route, [{ id: SCHOOL_ID, name: 'E2E School', slug: SCHOOL_ID, vertical: 'K12' }]);
    if (endpoint === '/assets/presign') {
      return json(route, { uploadUrl: `${ORIGIN}/test-media/upload`, storagePath: 'half.png', fileUrl: HALF_PNG, mimeType: 'image/png', maxFileSize: 50 * 1024 * 1024 });
    }
    if (endpoint === '/assets/complete-upload') {
      return json(route, { id: 'uploaded-half', fileUrl: HALF_PNG, mimeType: 'image/png', originalName: 'half.png', status: 'PUBLISHED' });
    }
    // Save is one request (PUT …/document: the settings and the layout together);
    // PUT …/:id followed by …/zones is what an older API gets. Both carry the
    // background fields at the top level of the body.
    if ((endpoint === `/templates/${TEMPLATE_ID}` || endpoint === `/templates/${TEMPLATE_ID}/document`) && req.method() === 'PUT') {
      const body = req.postDataJSON() as Record<string, unknown>;
      puts.push(body);
      row = {
        bgColor: 'bgColor' in body ? (body.bgColor as string | null) : row.bgColor,
        bgImage: 'bgImage' in body ? (body.bgImage as string | null) : row.bgImage,
        bgGradient: 'bgGradient' in body ? (body.bgGradient as string | null) : row.bgGradient,
      };
      return json(route, { ...templateRow(row), updatedAt: `2026-12-13T00:00:0${Math.min(9, ++saved)}.000Z` });
    }
    if (endpoint === `/templates/${TEMPLATE_ID}/zones` && req.method() === 'PUT') return json(route, { ...templateRow(row), updatedAt: `2026-12-13T00:00:0${Math.min(9, ++saved)}.000Z` });
    if (endpoint === `/templates/${TEMPLATE_ID}/scenes`) return json(route, []);
    if (endpoint.startsWith(`/templates/${TEMPLATE_ID}`)) return json(route, templateRow(row));
    if (endpoint === '/templates') return json(route, [templateRow(row)]);
    if (endpoint === '/branding/me') return json(route, {});
    return json(route, []);
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/${SCHOOL_ID}/templates/builder/${TEMPLATE_ID}`, { waitUntil: 'domcontentloaded' });
  await builderReady(page);
  return { row: () => row, puts };
}
async function builderReady(page: Page) {
  await page.getByRole('tab', { name: /^widgets$/i }).waitFor({ state: 'visible', timeout: 90_000 });
  await expect(page.locator('[data-zone-id="zone-label"]')).toBeVisible({ timeout: 30_000 });
}

/**
 * A point in the transparent part of the picture, clear of the label, and off
 * the editor's alignment-grid lines (they fall on whole percentages).
 */
async function canvasClearPoint(page: Page): Promise<[number, number]> {
  const box = (await page.locator('[data-template-canvas]').boundingBox())!;
  return [box.x + box.width * 0.773, box.y + box.height * 0.137];
}
async function canvasOpaquePoint(page: Page): Promise<[number, number]> {
  const box = (await page.locator('[data-template-canvas]').boundingBox())!;
  return [box.x + box.width * 0.113, box.y + box.height * 0.137];
}
async function openPreview(page: Page) {
  await page.getByRole('button', { name: /fullscreen preview/i }).click();
  await expect(page.getByRole('dialog', { name: /^Preview:/ })).toBeVisible();
  // The stage is the template-sized box inside the dialog.
  await page.waitForTimeout(400);
}
async function previewPoints(page: Page): Promise<{ clear: [number, number]; opaque: [number, number] }> {
  const box = await page.getByRole('dialog', { name: /^Preview:/ }).locator('.shadow-2xl').first().boundingBox();
  const b = box!;
  return { clear: [b.x + b.width * 0.75, b.y + b.height * 0.15], opaque: [b.x + b.width * 0.1, b.y + b.height * 0.15] };
}

const WHITE = [255, 255, 255];
/** The editor's canvas is drawn at a fraction of the design's size, so its pixels are resampled; Preview's too. */
const CANVAS_TOL = 8;
const BLACK = [0, 0, 0];

test.describe('bug 1 — a transparent PNG background keeps the label readable on every surface', () => {
  test.setTimeout(240_000);

  test('upload over white: the save keeps the colour; canvas and Preview show white through the transparency, after reopen too', async ({ page }) => {
    const mock = await openBuilder(page, { bgColor: '#ffffff', bgImage: null, bgGradient: null });
    await page.getByRole('tab', { name: /^background$/i }).click();
    await page.locator('input[type="file"][accept]').first().setInputFiles({ name: 'half.png', mimeType: 'image/png', buffer: Buffer.from(HALF_PNG.split(',')[1], 'base64') });
    await expect.poll(async () => (await page.locator('[data-template-canvas] *, [data-template-canvas]').evaluateAll((els) =>
      els.some((e) => ((e as HTMLElement).style.backgroundImage || '').includes('data:image/png'))))).toBe(true);

    // What the canvas shows through the transparent part.
    const [cx, cy] = await canvasClearPoint(page);
    await expectColour(page, [cx, cy], WHITE, 'canvas, transparent part', CANVAS_TOL);
    const [ox, oy] = await canvasOpaquePoint(page);
    await expectColour(page, [ox, oy], [BLUE[0], BLUE[1], BLUE[2]], 'canvas, opaque part', CANVAS_TOL);

    // The save request carries the colour under the image.
    await page.keyboard.press('Control+s');
    await expect.poll(() => mock.puts.filter((b) => 'bgImage' in b).length, { timeout: 20_000 }).toBeGreaterThan(0);
    const put = mock.puts.filter((b) => 'bgImage' in b).pop()!;
    expect(put.bgImage).toContain('data:image/png');
    expect(String(put.bgColor).toLowerCase()).toBe('#ffffff');

    // Preview: white through the transparency, blue where the picture is opaque.
    await openPreview(page);
    let pts = await previewPoints(page);
    await expectColour(page, pts.clear, WHITE, 'Preview, transparent part');
    await expectColour(page, pts.opaque, [BLUE[0], BLUE[1], BLUE[2]], 'Preview, opaque part');
    await page.keyboard.press('Escape');

    // Reopen: the saved row paints the same.
    await page.reload({ waitUntil: 'domcontentloaded' });
    await builderReady(page);
    await page.waitForTimeout(300);
    const [rx, ry] = await canvasClearPoint(page);
    await expectColour(page, [rx, ry], WHITE, 'canvas after reopen, transparent part', CANVAS_TOL);
    await openPreview(page);
    pts = await previewPoints(page);
    await expectColour(page, pts.clear, WHITE, 'Preview after reopen, transparent part');
  });

  test('an existing design saved with the colour cleared: canvas and Preview now show the screen\'s black, not the light workspace', async ({ page }) => {
    await openBuilder(page, { bgColor: null, bgImage: HALF_PNG, bgGradient: null });
    await page.waitForTimeout(300);
    const [cx, cy] = await canvasClearPoint(page);
    await expectColour(page, [cx, cy], BLACK, 'canvas, transparent part, no base colour', CANVAS_TOL);
    await openPreview(page);
    const pts = await previewPoints(page);
    await expectColour(page, pts.clear, BLACK, 'Preview, transparent part, no base colour', 3);
  });
});

test.describe('bug 3 — a background given as url(...) shows in Preview', () => {
  test.setTimeout(240_000);
  for (const [name, value] of [['wrapped url(...)', `url(${HALF_PNG})`], ['raw URL (control)', HALF_PNG]] as const) {
    test(`${name}: canvas and Preview paint it, after save and reopen too`, async ({ page }) => {
      const mock = await openBuilder(page, { bgColor: '#ffffff', bgImage: null, bgGradient: null });
      // The builder opens with the first widget selected; a press on an empty
      // part of the canvas deselects, and Properties then shows the template's own settings.
      const box = (await page.locator('[data-template-canvas]').boundingBox())!;
      await page.mouse.click(box.x + box.width * 0.1, box.y + box.height * 0.1);
      await page.getByRole('tab', { name: /^properties$/i }).click();
      await page.getByLabel('Image background').fill(value);
      await page.waitForTimeout(500);
      await expectColour(page, await canvasOpaquePoint(page), [BLUE[0], BLUE[1], BLUE[2]], 'canvas, the picture', CANVAS_TOL);
      await openPreview(page);
      let pts = await previewPoints(page);
      await expectColour(page, pts.opaque, [BLUE[0], BLUE[1], BLUE[2]], 'Preview, the picture');
      await page.keyboard.press('Escape');
      await page.keyboard.press('Control+s');
      await expect.poll(() => mock.puts.filter((b) => 'bgImage' in b).length, { timeout: 20_000 }).toBeGreaterThan(0);
      await page.reload({ waitUntil: 'domcontentloaded' });
      await builderReady(page);
      await openPreview(page);
      pts = await previewPoints(page);
      await expectColour(page, pts.opaque, [BLUE[0], BLUE[1], BLUE[2]], 'Preview after reopen, the picture');
    });
  }
});

// ── player harness ───────────────────────────────────────────────────────

const FAKE_SCREEN_ID = '00000000-0000-4000-8000-0000000000e1';
const FAKE_TENANT_ID = '00000000-0000-4000-8000-0000000000e2';
const FAKE_FINGERPRINT = 'test-fp-background-truth';
const BOOT_TOKEN = `test.${Buffer.from(JSON.stringify({ kind: 'device', sub: FAKE_SCREEN_ID, tenantId: FAKE_TENANT_ID, exp: 4_102_444_800 })).toString('base64url')}.not-a-real-signature`;

type PlayerZone = { id: string; widgetType: string; x: number; y: number; width: number; height: number; defaultConfig: Record<string, unknown> };
type PlayerTemplate = Row & { screenWidth: number; screenHeight: number; zones: PlayerZone[] };

/**
 * A screen draws a template two ways, each painting the background itself
 * through TemplateScaler's backdrop: as the playlist (`template`, page.tsx)
 * and as a slide of a mixed playlist (`slide`, TemplateSlide.tsx — the item
 * in the shape the API's `templateManifestItem` sends, the playlist's only
 * item so it stays on the glass). Every screen test runs on both.
 */
type PlayerKind = 'template' | 'slide';
const PLAYER_KINDS: PlayerKind[] = ['template', 'slide'];
const PLAYER: Record<PlayerKind, { root: string; zoneAttr: string; suffix: string }> = {
  template: { root: '[data-edu-player-root="template"]', zoneAttr: 'data-zone-id', suffix: '' },
  slide: { root: '[data-slide-kind="template"]', zoneAttr: 'data-slide-zone-id', suffix: ' — as a slide of a mixed playlist' },
};
const zoneOnGlass = (page: Page, kind: PlayerKind, id: string) => page.locator(`${PLAYER[kind].root} [${PLAYER[kind].zoneAttr}="${id}"]`);

async function bootPlayer(page: Page, tpl: PlayerTemplate, panel: { w: number; h: number }, kind: PlayerKind) {
  const ok = (route: Route, body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  await page.addInitScript(({ token }) => {
    try { localStorage.setItem('edu_device_token', token); } catch { /* ignore */ }
    // Delegating WS stub — only /realtime is stubbed; HMR keeps the real one.
    const RealWS = window.WebSocket;
    type Stub = {
      url: string; readyState: number;
      onopen: ((ev: unknown) => void) | null; onmessage: ((ev: { data: string }) => void) | null;
      onerror: null; onclose: null;
      send(): void; close(): void; addEventListener(): void; removeEventListener(): void;
    };
    function StubOrReal(url: string, protocols?: string | string[]): WebSocket | Stub {
      if (!String(url).includes('/realtime')) return new RealWS(url, protocols);
      const inst: Stub = {
        url, readyState: RealWS.CONNECTING, onopen: null, onmessage: null, onerror: null, onclose: null,
        send() { /* swallow */ }, close() { inst.readyState = RealWS.CLOSED; },
        addEventListener() { /* none */ }, removeEventListener() { /* none */ },
      };
      setTimeout(() => {
        inst.readyState = RealWS.OPEN; inst.onopen?.({});
        setTimeout(() => inst.onmessage?.({ data: JSON.stringify({ type: 'AUTH_OK', payload: { serverTime: Date.now() }, idempotencyKey: 'auth-ok-bg', timestamp: Date.now() }) }), 10);
      }, 5);
      return inst;
    }
    Object.assign(StubOrReal, { CONNECTING: RealWS.CONNECTING, OPEN: RealWS.OPEN, CLOSING: RealWS.CLOSING, CLOSED: RealWS.CLOSED });
    (window as unknown as { WebSocket: unknown }).WebSocket = StubOrReal;
  }, { token: BOOT_TOKEN });
  const template = {
    id: 'tpl-bg', name: 'BG probe', isTouchEnabled: false, scenes: [],
    bgColor: tpl.bgColor, bgImage: tpl.bgImage, bgGradient: tpl.bgGradient,
    screenWidth: tpl.screenWidth, screenHeight: tpl.screenHeight,
    zones: tpl.zones.map((z, i) => ({ ...z, sceneId: null, zIndex: i + 1 })),
  };
  await page.route('**/api/v1/screens/register', (route) => ok(route, { screenId: FAKE_SCREEN_ID, deviceToken: BOOT_TOKEN, paired: true, tenantId: FAKE_TENANT_ID, tenantName: 'BG Tenant', status: 'ONLINE' }));
  await page.route(`**/api/v1/screens/${FAKE_SCREEN_ID}/manifest*`, (route) => ok(route, {
    screenId: FAKE_SCREEN_ID, screenName: 'BG Screen', tenantId: FAKE_TENANT_ID, tenantName: 'BG Tenant',
    orientation: panel.h > panel.w ? 'PORTRAIT' : 'LANDSCAPE', isEmergency: false,
    playlists: [kind === 'template'
      ? { id: 'pl-bg', name: 'BG probe', contentRev: 'r1', template, items: [] }
      : {
        id: 'pl-bg-mixed', name: 'BG probe, mixed', contentRev: 'r1',
        items: [{
          item_id: 'item-bg-slide', asset_id: null, kind: 'template', template_id: 'tpl-bg', template_rev: 'r1',
          url: '', duration_ms: 3_600_000, sequence: 0, mime_type: 'application/x-venueos-template', transition_type: 'NONE',
          template,
        }],
      }],
  }));
  await page.route(`**/api/v1/screens/${FAKE_SCREEN_ID}/status`, (route) => ok(route, { ok: true }));
  await page.route(`**/api/v1/screens/${FAKE_SCREEN_ID}/cache-status`, (route) => route.fulfill({ status: 204, body: '' }));
  await page.route(`**/api/v1/screens/${FAKE_SCREEN_ID}/render-proof`, (route) => ok(route, { ok: true }, 201));
  await page.route(`**/api/v1/screens/${FAKE_SCREEN_ID}/telemetry`, (route) => ok(route, { ok: true }));
  await page.route(`**/api/v1/screens/${FAKE_SCREEN_ID}/emergency-rev*`, (route) => ok(route, { rev: 'bg' }));
  await page.route('**/api/v1/emergency/status*', (route) => ok(route, { active: [] }));
  await page.route('**/api/v1/emergency/messages*', (route) => ok(route, { active: [] }));
  await page.route('**/api/v1/analytics/**', (route) => route.fulfill({ status: 204, body: '' }));
  await page.route('**/api/v1/notifications/**', (route) => route.fulfill({ status: 204, body: '' }));
  await page.route('**/api/v1/player/latest-version-public', (route) => ok(route, {}));
  await page.route('**/api/v1/player/update-check', (route) => ok(route, { available: false }));
  await page.route('**/api/v1/realtime/time*', (route) => ok(route, { serverTime: Date.now() }));
  await page.goto(`/player?fp=${FAKE_FINGERPRINT}&client=android&w=${panel.w}&h=${panel.h}`);
  await expect(page.locator(PLAYER[kind].root)).toBeVisible({ timeout: 90_000 });
  // Let the scaler measure (two RAFs) and the background image decode.
  await page.waitForTimeout(1200);
}

const LABEL_ZONE: PlayerZone = {
  id: 'zone-label', widgetType: 'TEXT', x: 45, y: 40, width: 50, height: 20,
  defaultConfig: { sizeMode: 'absolute', content: 'READABLE', fontSize: 120, fontWeight: 800, color: '#000000', alignment: 'center' },
};

/** Lit pixels (luminance > 128) inside the label zone's on-glass rect. */
async function litPixelsOverLabel(page: Page, kind: PlayerKind): Promise<{ lit: number; total: number }> {
  await expect(page.getByText('READABLE')).toBeVisible({ timeout: 30_000 });
  const r = (await zoneOnGlass(page, kind, 'zone-label').boundingBox())!;
  const s = await shoot(page, { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) });
  let lit = 0;
  for (let i = 0; i < s.data.length; i += 4) if (0.299 * s.data[i] + 0.587 * s.data[i + 1] + 0.114 * s.data[i + 2] > 128) lit++;
  return { lit, total: s.width * s.height };
}

for (const kind of PLAYER_KINDS) test.describe(`bug 1 on the screen${PLAYER[kind].suffix}`, () => {
  test.setTimeout(180_000);
  test.use({ viewport: { width: 1920, height: 1080 } });

  test('white base + transparent PNG: the label is black on white on the glass', async ({ page }) => {
    await bootPlayer(page, { bgColor: '#ffffff', bgImage: HALF_PNG, bgGradient: null, screenWidth: 1920, screenHeight: 1080, zones: [LABEL_ZONE] }, { w: 1920, h: 1080 }, kind);
    const { lit, total } = await litPixelsOverLabel(page, kind);
    expect(lit / total).toBeGreaterThan(0.4);
  });

  test('no base colour (a row saved before the fix): the screen keeps painting black under the picture', async ({ page }) => {
    await bootPlayer(page, { bgColor: null, bgImage: HALF_PNG, bgGradient: null, screenWidth: 1920, screenHeight: 1080, zones: [] }, { w: 1920, h: 1080 }, kind);
    await expectColour(page, [1440, 160], BLACK, 'screen, transparent part, no base colour', 2);
    await expectColour(page, [200, 160], [BLUE[0], BLUE[1], BLUE[2]], 'screen, opaque part');
  });
});

// ── bug 2 ────────────────────────────────────────────────────────────────

const MARKER_ZONE: PlayerZone = {
  // A 2 %-wide block at x = 25 %, exactly on the background's colour boundary.
  id: 'zone-marker', widgetType: 'TEXT', x: 25, y: 40, width: 2, height: 20,
  defaultConfig: { sizeMode: 'absolute', content: '', backgroundColor: '#1d4ed8', bgColor: '#1d4ed8' },
};

/** x of the red→green boundary along row y of a screenshot, or null when there is none. */
function boundaryX(s: Shot, y: number): number | null {
  for (let x = 1; x < s.width; x++) {
    const [r0, g0] = pixel(s, x - 1, y);
    const [r1, g1] = pixel(s, x, y);
    if (r0 > 150 && g0 < 90 && g1 > 120 && r1 < 90) return x;
  }
  return null;
}

for (const kind of PLAYER_KINDS) test.describe(`bug 2 — background and foreground are ONE composition on every display shape${PLAYER[kind].suffix}`, () => {
  test.setTimeout(180_000);
  for (const [name, w, h] of [
    ['native 1920×1080', 1920, 1080],
    ['square 1080×1080', 1080, 1080],
    ['portrait 1080×1920', 1080, 1920],
    ['ultrawide 3840×1080', 3840, 1080],
  ] as const) {
    test.describe(name, () => {
      test.use({ viewport: { width: w, height: h } });
      test('the marker and the colour boundary coincide within 1 px', async ({ page }) => {
        await bootPlayer(page, { bgColor: '#000000', bgImage: BOUNDARY_PNG, bgGradient: null, screenWidth: 1920, screenHeight: 1080, zones: [MARKER_ZONE] }, { w, h }, kind);
        const marker = (await zoneOnGlass(page, kind, 'zone-marker').boundingBox())!;
        // Sample a row ABOVE the marker, inside the composition (the marker covers the boundary).
        const row = Math.round(marker.y - marker.height * 0.5);
        const s = await shoot(page);
        // Screenshots are in DEVICE pixels (WebKit on Linux can shoot at 2×); geometry is CSS px.
        const dpr = s.width / w;
        const found = boundaryX(s, Math.round(row * dpr));
        const bx = found === null ? null : found / dpr;
        test.info().annotations.push({ type: 'geometry', description: `${name}: marker left ${marker.x.toFixed(1)}, boundary ${bx}` });
        console.log(`[geometry] ${kind} ${name}: marker left ${marker.x.toFixed(1)} top ${marker.y.toFixed(1)}, boundary at row ${row}: ${bx}`);
        expect(bx).not.toBeNull();
        expect(Math.abs((bx as number) - marker.x)).toBeLessThanOrEqual(1);
      });
    });
  }
});

// ── the hard constraint: matching aspect, not one pixel changes ─────────

/** The paint the player has always made: the background `cover`ed over the whole screen. */
async function referencePaint(page: Page, w: number, h: number, bgColor: string, bgImage: string): Promise<Shot> {
  await page.setContent(
    `<!doctype html><html><head><meta name="viewport" content="width=device-width"></head>`
    + `<body style="margin:0;background:#000">`
    + `<div style="position:fixed;top:0;left:0;width:${w}px;height:${h}px;background-color:${bgColor};`
    + `background-image:url(${bgImage});background-size:cover;background-position:center"></div></body></html>`,
  );
  await page.waitForTimeout(400);
  return shoot(page);
}

for (const kind of PLAYER_KINDS) test.describe(`matching aspect: the screen paints exactly what it painted before${PLAYER[kind].suffix}`, () => {
  test.setTimeout(240_000);
  for (const [name, w, h, dw, dh] of [
    ['landscape 1920×1080', 1920, 1080, 1920, 1080],
    ['landscape 3840×2160', 3840, 2160, 1920, 1080],
    ['portrait 1080×1920', 1080, 1920, 1080, 1920],
    ['portrait 2160×3840', 2160, 3840, 1080, 1920],
  ] as const) {
    test.describe(name, () => {
      test.use({ viewport: { width: w, height: h } });
      test('background pixels equal the full-screen cover paint, every pixel', async ({ page, browser }) => {
        await bootPlayer(page, { bgColor: '#123456', bgImage: DETAIL_PNG, bgGradient: null, screenWidth: dw, screenHeight: dh, zones: [] }, { w, h }, kind);
        const got = await shoot(page);
        const refPage = await browser.newPage({ viewport: { width: w, height: h } });
        const want = await referencePaint(refPage, w, h, '#123456', DETAIL_PNG);
        await refPage.close();
        expect([got.width, got.height]).toEqual([want.width, want.height]);
        let diff = 0;
        const bbox = { x0: Infinity, y0: Infinity, x1: -1, y1: -1 };
        for (let i = 0; i < got.data.length; i += 4) {
          if (got.data[i] !== want.data[i] || got.data[i + 1] !== want.data[i + 1] || got.data[i + 2] !== want.data[i + 2]) {
            diff++;
            const p = i / 4; const x = p % got.width; const y = Math.floor(p / got.width);
            bbox.x0 = Math.min(bbox.x0, x); bbox.y0 = Math.min(bbox.y0, y); bbox.x1 = Math.max(bbox.x1, x); bbox.y1 = Math.max(bbox.y1, y);
          }
        }
        test.info().annotations.push({ type: 'pixels', description: `${kind} ${name}: ${diff} differing pixels of ${got.width * got.height}${diff ? ` in ${JSON.stringify(bbox)}` : ''}` });
        expect(diff).toBe(0);
      });
    });
  }
});
