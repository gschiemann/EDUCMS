import { test, expect, type Page, type Route, type ConsoleMessage } from '@playwright/test';
import { E2E_ORIGIN } from './helpers/e2e-origin';
import fs from 'node:fs';
import path from 'node:path';

/**
 * A MOVED TEXT IS NEVER PAINTED AT ITS ORIGINAL PLACE (2026-12-14).
 *
 * The photo boards (homebuilder and brookfield, 28 files) let an operator drag
 * a text. The move rides in the board's address (`?textStyles=`) and used to be
 * applied only by the board's last script, `_native-image-carousel.js`, loaded
 * with `<script src>` at the end of the body: until it arrived and ran, the
 * text was painted where the board first drew it, then jumped.
 *
 * This records, on every animation frame of the board document from its first
 * script on, where the moved text and an unmoved text are, with the last script
 * delayed by a route. A frame that paints the moved text nearer its original
 * place than its saved place is the defect. It is measured on every surface
 * that draws the board: the board at top level, the builder canvas, Preview,
 * and the player (a template playlist, and a template slide in a mixed
 * playlist).
 *
 * The recorder writes one console line per frame, so a document that is
 * replaced (the editor loads the frame again) is still read, and each engine
 * gets it in its own way: Chromium runs an init script inside the sandboxed
 * frame; WebKit runs none there, so in WebKit the board document is served
 * through a route that writes the recorder in ahead of the board's own
 * scripts (board-text-click-sweep.spec.ts found both). The spec fails when a
 * board document produced no record, so a recorder that is absent cannot pass.
 */

const SCHOOL = 'e2e-moved-text';
const BOARD = '/templates/custom/brookfield/07-tour-takeaway.html';
const MOVED = 'tour.photoCaption';
const UNMOVED = 'tour.title';
const OFFSET = { offsetX: 320, offsetY: -200 };
const STYLES = { [MOVED]: OFFSET };
/** A board, the text that is moved on it, and a text that is not. */
type Subject = { board: string; moved: string; unmoved: string };
const STILL: Subject = { board: BOARD, moved: MOVED, unmoved: UNMOVED };
/**
 * A text with its own reveal animation (`reveal`, 1.8 s, slides it 18 px up
 * while it fades in). WebKit lets that animation override the moved text's
 * important inline transform while it runs; Chromium does not.
 */
const ANIMATED: Subject = { board: '/templates/signage/corporate/homebuilder/03-welcome-gallery.html', moved: 'welcome.title', unmoved: 'welcome.eyebrow' };
const stylesFor = (s: Subject) => ({ [s.moved]: OFFSET });
const CAROUSEL = /\/templates\/_native-image-carousel\.js(\?|$)/;
const RECORD_MS = 4500;
const CORS = {
  'Access-Control-Allow-Origin': E2E_ORIGIN,
  'Access-Control-Allow-Credentials': 'true',
  'Access-Control-Allow-Headers': 'authorization,content-type,x-csrf-token,x-requested-with',
  'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
};
const b64url = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url');

type FieldRec = { vis: string; op: number; x: number; y: number; w: number; tf: string; inline: string } | null;
type FrameRec = { doc: string; startedAt: number; href: string; t: number; now: number; f: Record<string, FieldRec> };

// ── The recorder, in the board document ──────────────────────────────────
const installRecorder = (cfg: { board: string; keys: string[]; recordMs: number }) => {
  const w = window as unknown as { __movedTextRecorder?: boolean };
  if (!location.pathname.endsWith(cfg.board) || w.__movedTextRecorder) return;
  w.__movedTextRecorder = true;
  const doc = Math.random().toString(36).slice(2);
  const startedAt = Date.now();
  const log = console.log.bind(console);
  const tick = () => {
    const stage = document.querySelector('.stage') as HTMLElement | null;
    const f: Record<string, unknown> = {};
    for (const key of cfg.keys) {
      const el = stage ? Array.from(stage.querySelectorAll<HTMLElement>('[data-field]')).find(e => e.dataset.field === key) : null;
      if (!stage || !el) { f[key] = null; continue; }
      const cs = getComputedStyle(el);
      let op = 1;
      for (let n: Element | null = el; n; n = n.parentElement) op *= parseFloat(getComputedStyle(n).opacity) || 0;
      const r = el.getBoundingClientRect(), s = stage.getBoundingClientRect();
      const scale = s.width / (stage.offsetWidth || 1) || 1;
      f[key] = { vis: cs.visibility, op, x: (r.left - s.left) / scale, y: (r.top - s.top) / scale, w: r.width, tf: cs.transform, inline: el.style.cssText };
    }
    const t = performance.now();
    log('__MOVED_TEXT__' + JSON.stringify({ doc, startedAt, href: location.href, t, now: Date.now(), f }));
    if (t < cfg.recordMs) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
};

function withFirstScript(html: string, script: string) {
  // Ahead of everything the board runs: right after <head>.
  return html.replace(/<head>/i, m => m + script);
}

async function recordBoards(page: Page, browserName: string, opts: { delayMs: number | 'never' }, subject: Subject = STILL) {
  const cfg = { board: subject.board, keys: [subject.moved, subject.unmoved], recordMs: RECORD_MS };
  const frames: FrameRec[] = [];
  page.on('console', (msg: ConsoleMessage) => {
    const text = msg.text();
    if (text.startsWith('__MOVED_TEXT__')) frames.push(JSON.parse(text.slice('__MOVED_TEXT__'.length)));
  });
  if (browserName === 'webkit') {
    await page.route(u => u.pathname === subject.board, async (route) => {
      const response = await route.fetch();
      const headers = { ...response.headers() };
      delete headers['content-encoding'];
      delete headers['content-length'];
      await route.fulfill({
        status: response.status(),
        headers,
        body: withFirstScript(await response.text(), `<script>(${installRecorder.toString()})(${JSON.stringify(cfg)});</script>`),
      });
    });
  } else {
    await page.addInitScript(installRecorder, cfg);
  }
  await page.route(CAROUSEL, async (route) => {
    if (opts.delayMs === 'never') return route.abort();
    if (opts.delayMs) await new Promise(r => setTimeout(r, opts.delayMs as number));
    await route.continue();
  });
  return frames;
}

// ── Reading a record ──────────────────────────────────────────────────────
const visible = (r: FieldRec) => !!r && r.vis === 'visible' && r.op > 0.02 && r.w > 0;

type Verdict = {
  doc: string; frames: number; firstFrameMs: number;
  /** Frames on which the moved text was painted nearer its original place than its saved place. */
  atOriginal: number; atOriginalUntilMs: number | null;
  /** Frames on which the moved text existed but was not painted, before it was first painted. */
  unpaintedBeforeFirstPaint: number; unpaintedUntilMs: number | null;
  firstPaintMs: number | null;
  finalDelta: { x: number; y: number } | null;
  unmovedHidden: number; unmovedDrift: number; unmovedStyled: number;
};

/**
 * `saved` is where the text ends up; `original` is that minus the offset (the
 * offset is a pure translation in design pixels on these boards — no field has
 * a base transform, which the final-placement test checks). The reveal
 * animation moves a text by at most 18 px, so the nearer of the two is never
 * in doubt with a 377 px offset.
 */
function judge(doc: FrameRec[], expectPlaced = true, subject: Subject = STILL): Verdict {
  const MOVED = subject.moved, UNMOVED = subject.unmoved;
  const last = [...doc].reverse().find(r => visible(r.f[MOVED]));
  const final = last?.f[MOVED] ?? null;
  const saved = final && (expectPlaced ? { x: final.x, y: final.y } : { x: final.x + OFFSET.offsetX, y: final.y + OFFSET.offsetY });
  const original = saved && { x: saved.x - OFFSET.offsetX, y: saved.y - OFFSET.offsetY };
  const dist = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);
  let atOriginal = 0, atOriginalUntilMs: number | null = null, unpainted = 0, unpaintedUntilMs: number | null = null, firstPaintMs: number | null = null;
  for (const r of doc) {
    const m = r.f[MOVED];
    if (!m) continue;
    if (!visible(m)) { if (firstPaintMs === null) { unpainted++; unpaintedUntilMs = r.t; } continue; }
    if (firstPaintMs === null) firstPaintMs = r.t;
    if (saved && original && dist(m, original) < dist(m, saved)) { atOriginal++; atOriginalUntilMs = r.t; }
  }
  const finalUnmoved = [...doc].reverse().find(r => visible(r.f[UNMOVED]))?.f[UNMOVED];
  let unmovedHidden = 0, unmovedDrift = 0, unmovedStyled = 0;
  for (const r of doc) {
    const u = r.f[UNMOVED];
    if (!u) continue;
    if (u.vis !== 'visible') unmovedHidden++;
    // The reveal animation moves a text 18 px at most; anything more is a move.
    if (finalUnmoved && Math.hypot(u.x - finalUnmoved.x, u.y - finalUnmoved.y) > 19) unmovedDrift++;
    if (/transform|visibility/.test(u.inline)) unmovedStyled++;
  }
  return {
    doc: doc[0]?.doc ?? '', frames: doc.length, firstFrameMs: doc[0]?.t ?? NaN,
    atOriginal, atOriginalUntilMs, unpaintedBeforeFirstPaint: unpainted, unpaintedUntilMs, firstPaintMs,
    finalDelta: final && original ? { x: final.x - (saved!.x - OFFSET.offsetX), y: final.y - (saved!.y - OFFSET.offsetY) } : null,
    unmovedHidden, unmovedDrift, unmovedStyled,
  };
}

function docsOf(frames: FrameRec[], filter: (r: FrameRec) => boolean = () => true) {
  const byDoc = new Map<string, FrameRec[]>();
  for (const r of frames) if (filter(r)) (byDoc.get(r.doc) ?? byDoc.set(r.doc, []).get(r.doc)!).push(r);
  return [...byDoc.values()].map(d => d.sort((a, b) => a.t - b.t));
}

/** Every board document that carried the move: none may paint the text at its original place. */
async function expectNeverAtOriginal(frames: FrameRec[], label: string, info: { annotations: Array<{ type: string; description?: string }> }, filter?: (r: FrameRec) => boolean, subject: Subject = STILL) {
  await expect.poll(() => docsOf(frames, filter).filter(d => d[d.length - 1].t >= RECORD_MS).length, { timeout: RECORD_MS + 20_000, message: `${label}: no board document recorded to the end — the recorder is missing` }).toBeGreaterThan(0);
  const moved = docsOf(frames, filter).filter(d => d[0].href.includes('textStyles='));
  expect(moved.length, `${label}: no board document carried the saved move`).toBeGreaterThan(0);
  const verdicts = moved.filter(d => d[d.length - 1].t >= RECORD_MS).map(d => judge(d, true, subject));
  info.annotations.push({ type: 'measured', description: `${label}: ${JSON.stringify(verdicts)}` });
  console.log(`[moved-text] ${label}: ${JSON.stringify(verdicts)}`);
  for (const v of verdicts) {
    expect(v.finalDelta, `${label}: the moved text never reached its saved place`).not.toBeNull();
    expect(v.atOriginal, `${label}: frames painted with the moved text at its original place (until ${v.atOriginalUntilMs} ms)`).toBe(0);
    expect(v.unmovedHidden, `${label}: the unmoved text was hidden on some frame`).toBe(0);
    // `unmovedDrift` (frames on which the unmoved text is more than 19 px
    // from where it ends) is reported, not asserted: on the gallery board the
    // eyebrow is 75 px off on the board's first frame, before its own fit has
    // settled — on master as well. What this change could do to an unmoved
    // text is asserted: hide it, or give it a transform or a visibility.
    expect(v.unmovedStyled, `${label}: the unmoved text was given a transform or visibility`).toBe(0);
  }
  return verdicts;
}

// ── Surfaces ──────────────────────────────────────────────────────────────
async function mockBuilder(page: Page, subject: Subject = STILL) {
  const user = { id: 'moved-text-user', email: 'moved-text@example.com', role: 'SCHOOL_ADMIN', tenantId: SCHOOL, canTriggerPanic: false };
  const tpl = {
    id: 'moved-text-board', name: 'Moved text', tenantId: SCHOOL, isSystem: false,
    screenWidth: 3840, screenHeight: 2160, bgColor: '#fff', scenes: [],
    zones: [{
      id: 'tour-zone', templateId: 'moved-text-board', name: 'Board', widgetType: 'EXTERNAL_HTML',
      x: 0, y: 0, width: 100, height: 100, zIndex: 1, sortOrder: 0,
      defaultConfig: { url: subject.board, _styles: stylesFor(subject) }, sceneId: null,
    }],
  };
  await page.addInitScript(() => localStorage.setItem('edu_cms_eula_accepted_v1.0', '1'));
  const json = (route: Route, body: unknown) => route.fulfill({ contentType: 'application/json', headers: CORS, body: JSON.stringify(body) });
  await page.route(/^http:\/\/api\.invalid\//, (route) => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    const endpoint = new URL(route.request().url()).pathname.replace('/api/v1', '');
    const body = endpoint === '/auth/me' ? user
      : endpoint === '/branding/me' ? {}
      : endpoint.startsWith('/templates/moved-text-board') ? tpl
      : endpoint === '/templates' ? [tpl]
      : endpoint.startsWith('/tenants') ? [{ id: SCHOOL, name: 'Moved text', slug: SCHOOL, vertical: 'CORPORATE' }]
      : [];
    return json(route, body);
  });
  await page.setViewportSize({ width: 1440, height: 1000 });
}

const PLAYER_SCREEN = '00000000-0000-4000-8000-0000000000e7';
const PLAYER_TENANT = '00000000-0000-4000-8000-0000000000f7';
const PLAYER_TOKEN = `test.${Buffer.from(JSON.stringify({ kind: 'device', sub: PLAYER_SCREEN, tenantId: PLAYER_TENANT, exp: 4_102_444_800 })).toString('base64url')}.not-a-real-signature`;
// Each template gets its own address (a style for a key no board has), so a
// board document can be told apart by its address and joined to its slide.
const boardTemplate = (id: string) => ({
  id, name: 'Moved text', bgColor: '#ffffff', screenWidth: 1920, screenHeight: 1080,
  zones: [{ id: `${id}-zone`, x: 0, y: 0, width: 100, height: 100, zIndex: 1, widgetType: 'EXTERNAL_HTML', defaultConfig: { url: BOARD, _styles: { ...STYLES, [`probe.${id}`]: { color: '#000000' } } } }],
});
function templateItem(id: string, seq: number, templateId: string, durationMs: number) {
  return { item_id: id, asset_id: null, kind: 'template', template_id: templateId, template_rev: `rev-${id}`, url: '', duration_ms: durationMs, sequence: seq, mime_type: 'application/x-venueos-template', transition_type: 'FADE', template: boardTemplate(templateId) };
}

async function mockPlayer(page: Page, playlists: unknown[]) {
  const ok = (route: Route, body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  await page.addInitScript(({ token }) => { try { localStorage.setItem('edu_device_token', token); } catch { /* ignore */ } }, { token: PLAYER_TOKEN });
  await page.addInitScript(() => {
    const RealWS = window.WebSocket;
    function StubOrReal(this: unknown, url: string, protocols?: unknown) {
      if (!String(url).includes('/realtime')) return new (RealWS as any)(url, protocols);
      const listeners: Record<string, Array<(ev: any) => void>> = {};
      const inst: any = {
        url, readyState: RealWS.CONNECTING, onopen: null, onmessage: null, onerror: null, onclose: null,
        send() { /* swallow */ },
        close() { inst.readyState = RealWS.CLOSED; },
        addEventListener(type: string, fn: (ev: any) => void) { (listeners[type] ||= []).push(fn); },
        removeEventListener(type: string, fn: (ev: any) => void) { listeners[type] = (listeners[type] || []).filter(f => f !== fn); },
      };
      const emit = (type: string, ev: any) => { if (typeof inst['on' + type] === 'function') inst['on' + type](ev); for (const fn of listeners[type] || []) fn(ev); };
      setTimeout(() => {
        inst.readyState = RealWS.OPEN; emit('open', {});
        setTimeout(() => emit('message', { data: JSON.stringify({ type: 'AUTH_OK', payload: { serverTime: Date.now() }, idempotencyKey: 'auth-ok-moved', timestamp: Date.now() }) }), 10);
      }, 5);
      return inst;
    }
    (StubOrReal as any).CONNECTING = RealWS.CONNECTING; (StubOrReal as any).OPEN = RealWS.OPEN;
    (StubOrReal as any).CLOSING = RealWS.CLOSING; (StubOrReal as any).CLOSED = RealWS.CLOSED;
    (window as any).WebSocket = StubOrReal;
  });
  await page.route('**/api/v1/screens/register', route => ok(route, { screenId: PLAYER_SCREEN, deviceToken: PLAYER_TOKEN, paired: true, tenantId: PLAYER_TENANT, tenantName: 'Moved text', status: 'ONLINE' }));
  await page.route(`**/api/v1/screens/${PLAYER_SCREEN}/manifest*`, route => ok(route, {
    screenId: PLAYER_SCREEN, screenName: 'Moved text screen', tenantId: PLAYER_TENANT, tenantName: 'Moved text',
    orientation: 'LANDSCAPE', isEmergency: false, playlists,
  }));
  await page.route(`**/api/v1/screens/${PLAYER_SCREEN}/status`, route => ok(route, { ok: true }));
  await page.route(`**/api/v1/screens/${PLAYER_SCREEN}/cache-status`, route => route.fulfill({ status: 204, body: '' }));
  await page.route(`**/api/v1/screens/${PLAYER_SCREEN}/render-proof`, route => ok(route, { ok: true }, 201));
  await page.route(`**/api/v1/screens/${PLAYER_SCREEN}/telemetry`, route => ok(route, { ok: true }));
  await page.route(`**/api/v1/screens/${PLAYER_SCREEN}/emergency-rev*`, route => ok(route, { rev: 'moved-text' }));
  await page.route(`**/api/v1/screens/${PLAYER_SCREEN}/play-log`, route => ok(route, { ok: true }));
  await page.route('**/api/v1/emergency/status*', route => ok(route, { active: [] }));
  await page.route('**/api/v1/emergency/messages*', route => ok(route, { active: [] }));
  await page.route('**/api/v1/notifications/**', route => route.fulfill({ status: 204, body: '' }));
  await page.route('**/api/v1/player/latest-version-public', route => ok(route, {}));
  await page.route('**/api/v1/player/update-check', route => ok(route, { available: false }));
  await page.route('**/api/v1/realtime/time*', route => ok(route, { serverTime: Date.now() }));
}

/**
 * The slide's own visibility on the player page, per frame: the board frame
 * cannot see whether its slide is faded out. Logged with the wall clock so it
 * can be joined to the board's frames.
 */
const installSlideWatch = () => {
  if (window !== window.top) return;
  const log = console.log.bind(console);
  const t0 = performance.now();
  const tick = () => {
    const slides: Record<string, number> = {};
    document.querySelectorAll<HTMLElement>('[data-slide-kind="template"]').forEach(el => {
      let op = 1;
      for (let n: Element | null = el; n; n = n.parentElement) op *= parseFloat(getComputedStyle(n).opacity) || 0;
      const src = el.querySelector('iframe')?.getAttribute('src') ?? '';
      if (src) slides[src] = op;
    });
    log('__SLIDES__' + JSON.stringify({ now: Date.now(), slides }));
    if (performance.now() - t0 < 60_000) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
};

// ── Tests ─────────────────────────────────────────────────────────────────
const DELAYS = [400, 2000] as const;

for (const delayMs of [0, ...DELAYS]) {
  test(`top level: a moved text is never painted at its original place (last script ${delayMs ? `delayed ${delayMs} ms` : 'not delayed'})`, async ({ page, browserName }, info) => {
    const frames = await recordBoards(page, browserName, { delayMs });
    await page.setViewportSize({ width: 1600, height: 900 });
    await page.goto(`${BOARD}?textStyles=${b64url(STYLES)}`);
    await expectNeverAtOriginal(frames, `top level, ${browserName}, delay ${delayMs}`, info);
  });
}

test('top level: when the last script never arrives, the moved text is shown at its original place within the bound', async ({ page, browserName }, info) => {
  const frames = await recordBoards(page, browserName, { delayMs: 'never' });
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto(`${BOARD}?textStyles=${b64url(STYLES)}`);
  await expect.poll(() => docsOf(frames).filter(d => d[d.length - 1].t >= RECORD_MS).length, { timeout: RECORD_MS + 20_000 }).toBeGreaterThan(0);
  const doc = docsOf(frames)[0];
  const v = judge(doc, false);
  console.log(`[moved-text] never arrives, ${browserName}: ${JSON.stringify(v)}`);
  info.annotations.push({ type: 'measured', description: JSON.stringify(v) });
  // Without the last script the board places the text itself (the inline
  // first-paint placement) or, failing that, shows it where it was drawn. It is
  // never left unpainted: first painted within the 1500 ms bound (plus a frame
  // or two of slack for a busy machine), and painted on the last frame.
  expect(v.firstPaintMs, 'the moved text was never painted').not.toBeNull();
  expect(v.firstPaintMs!).toBeLessThan(1500 + 250);
  expect(visible(doc[doc.length - 1].f[MOVED])).toBe(true);
  expect(v.unmovedHidden).toBe(0);
});

test('top level: the hold itself is released after the bound when placement never runs, and the text shows at its original place', async ({ page, browserName }, info) => {
  // Simulates placement never running: the board is served without the
  // inline call and with the observer disabled (only the hold and its timer
  // remain), and the last script never arrives.
  const frames = await recordBoards(page, browserName, { delayMs: 'never' });
  await page.route(u => u.pathname === BOARD, async (route) => {
    const response = await route.fetch();
    const headers = { ...response.headers() };
    delete headers['content-encoding'];
    delete headers['content-length'];
    // Both ways placement runs are taken away: the inline call, and the
    // observer in the <head> part (its feature check is made to fail).
    const original = await response.text();
    let body = original.replace(/<script>\/\*EDUCMS-TEXT-FIRST-PAINT-PLACE[\s\S]*?<\/script>/, '').replace('typeof MutationObserver=="function"', 'false');
    expect(body.length, 'the placement parts were not found in the board').toBeLessThan(original.length);
    expect(body).not.toContain('typeof MutationObserver=="function"');
    if (browserName === 'webkit') body = withFirstScript(body, `<script>(${installRecorder.toString()})(${JSON.stringify({ board: BOARD, keys: [MOVED, UNMOVED], recordMs: RECORD_MS })});</script>`);
    await route.fulfill({ status: response.status(), headers, body });
  });
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto(`${BOARD}?textStyles=${b64url(STYLES)}`);
  await expect.poll(() => docsOf(frames).filter(d => d[d.length - 1].t >= RECORD_MS).length, { timeout: RECORD_MS + 20_000 }).toBeGreaterThan(0);
  const doc = docsOf(frames)[0];
  const v = judge(doc, false);
  console.log(`[moved-text] placement absent, ${browserName}: ${JSON.stringify(v)}`);
  info.annotations.push({ type: 'measured', description: JSON.stringify(v) });
  expect(v.firstPaintMs, 'the moved text was never painted').not.toBeNull();
  expect(v.firstPaintMs!).toBeLessThan(1500 + 250);
  const last = doc[doc.length - 1].f[MOVED]!;
  expect(visible(last)).toBe(true);
  // At its original place: no translation applied.
  expect(last.tf === 'none' || /^matrix\(1, 0, 0, 1, 0, 0\)$/.test(last.tf)).toBe(true);
});

for (const delayMs of [0, ...DELAYS]) {
  test(`top level, a text with its own reveal animation: never painted at its original place (last script ${delayMs ? `delayed ${delayMs} ms` : 'not delayed'})`, async ({ page, browserName }, info) => {
    const frames = await recordBoards(page, browserName, { delayMs }, ANIMATED);
    await page.setViewportSize({ width: 1600, height: 900 });
    await page.goto(`${ANIMATED.board}?textStyles=${b64url(stylesFor(ANIMATED))}`);
    await expectNeverAtOriginal(frames, `top level animated, ${browserName}, delay ${delayMs}`, info, undefined, ANIMATED);
  });
}

test('builder canvas, a text with its own reveal animation: never painted at its original place (last script delayed 400 ms)', async ({ page, browserName }, info) => {
  test.setTimeout(120_000);
  const frames = await recordBoards(page, browserName, { delayMs: 400 }, ANIMATED);
  await mockBuilder(page, ANIMATED);
  await page.goto(`/${SCHOOL}/templates/builder/moved-text-board`);
  const frame = page.locator('[data-zone-id="tour-zone"] iframe').contentFrame();
  await expect(frame.locator(`[data-field="${ANIMATED.moved}"]`)).toBeVisible({ timeout: 30_000 });
  await expectNeverAtOriginal(frames, `builder canvas animated, ${browserName}, delay 400`, info, undefined, ANIMATED);
});

const PHOTO_BOARDS = (JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../../../docs/templates/homebuilder-install-manifest.json'), 'utf8')) as Array<{ url: string }>).map(r => r.url);

test('final placement: on all 28 photo boards every text, moved, lands exactly where the offset puts it — composed with its base transform', async ({ page }) => {
  test.setTimeout(240_000);
  expect(PHOTO_BOARDS).toHaveLength(28);
  for (const board of PHOTO_BOARDS) await expectFinalPlacement(page, board);
});

async function expectFinalPlacement(page: Page, board: string) {
  // Every movable text of the board gets a different move (a key the board
  // uses twice gets one move for both); the last script is not delayed. The
  // expected matrix is computed here, independently, from the same board drawn
  // without moves: translate(x, y) · base, where base is each element's
  // computed transform with its animation switched off.
  const movable = () => Array.from(document.querySelectorAll<HTMLElement>('.stage [data-field]'))
    .filter(el => !el.closest('[hidden],[data-controls]') && !el.hasAttribute('data-imgslot'));
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto(board);
  await page.waitForFunction(() => document.readyState === 'complete');
  const base: Array<{ key: string; transform: string }> = await page.evaluate(`(${movable.toString()})().map(el => {
    el.style.setProperty('animation', 'none', 'important');
    const transform = getComputedStyle(el).transform;
    el.style.removeProperty('animation');
    return { key: el.dataset.field, transform };
  })`);
  expect(base.length, board).toBeGreaterThan(5);
  const styles: Record<string, { offsetX: number; offsetY: number }> = {};
  [...new Set(base.map(b => b.key))].forEach((k, i) => { styles[k] = { offsetX: 7 + i * 3, offsetY: -11 - i * 2 }; });
  await page.goto(`${board}?textStyles=${b64url(styles)}`);
  await page.waitForFunction(() => document.readyState === 'complete');
  const actual: Array<{ key: string; computed: string; inline: string; priority: string; rendered: boolean }> = await page.evaluate(`(${movable.toString()})().map(el => ({
    key: el.dataset.field, computed: getComputedStyle(el).transform, inline: el.style.getPropertyValue('transform'),
    priority: el.style.getPropertyPriority('transform'), rendered: el.getClientRects().length > 0 }))`);
  expect(actual.map(a => a.key), board).toEqual(base.map(b => b.key));
  const expected = await page.evaluate(({ base, styles }) => base.map(b =>
    new DOMMatrix(`translate(${styles[b.key].offsetX}px,${styles[b.key].offsetY}px) ${b.transform === 'none' ? '' : b.transform}`).toString()), { base, styles });
  actual.forEach((a, i) => {
    expect(a.priority, `${board} ${a.key}`).toBe('important');
    // An element with no box (the other orientation's logo) has no computed
    // transform to read — its inline one is what it will have when shown.
    if (a.rendered) expect(a.computed, `${board} ${a.key}`).toBe(expected[i]);
    else expect(a.inline, `${board} ${a.key} (not rendered)`).toBe(`translate(${styles[a.key].offsetX}px, ${styles[a.key].offsetY}px)`);
  });
  // And the hold is gone once the text is placed.
  expect(await page.locator('style[data-educms-text-hold]').count(), board).toBe(0);
}

test('final placement with an authored transform: a stylesheet transform and an inline one compose with the move, and (0, 0) gives the inline one back', async ({ page }) => {
  // No field on the photo boards has a base transform today; give two of them
  // one before the board is parsed, the way an authored board would.
  await page.addInitScript(() => {
    if (window !== window.top) return;
    // The document has no element yet when an init script runs: watch it fill.
    const css = document.createElement('style');
    css.textContent = '.stage [data-field="tour.title"]{transform:rotate(3deg) translate(12px,5px)}';
    new MutationObserver(() => {
      if (document.head && !css.parentNode) document.head.appendChild(css);
      const el = document.querySelector<HTMLElement>('.stage [data-field="tour.photoCaption"]');
      if (el && !el.dataset.authoredProbe) { el.dataset.authoredProbe = '1'; el.style.transform = 'skewX(4deg)'; }
    }).observe(document, { childList: true, subtree: true });
  });
  await page.setViewportSize({ width: 1600, height: 900 });
  const styles = { 'tour.title': { offsetX: 40, offsetY: -30 }, 'tour.photoCaption': { offsetX: -25, offsetY: 60 } };
  await page.goto(`${BOARD}?textStyles=${b64url(styles)}`);
  await page.waitForFunction(() => document.readyState === 'complete');
  const read = () => page.evaluate(() => Object.fromEntries(['tour.title', 'tour.photoCaption'].map(k => {
    const el = document.querySelector<HTMLElement>(`.stage [data-field="${k}"]`)!;
    return [k, { computed: getComputedStyle(el).transform, inline: el.style.getPropertyValue('transform'), priority: el.style.getPropertyPriority('transform') }];
  })));
  const expected = await page.evaluate((st) => ({
    'tour.title': new DOMMatrix(`translate(${st['tour.title'].offsetX}px,${st['tour.title'].offsetY}px) rotate(3deg) translate(12px,5px)`).toString(),
    'tour.photoCaption': new DOMMatrix(`translate(${st['tour.photoCaption'].offsetX}px,${st['tour.photoCaption'].offsetY}px) skewX(4deg)`).toString(),
  }), styles);
  const placed = await read();
  // Compared as numbers to 1e-3: a computed rotation matrix is serialised with fewer digits than DOMMatrix keeps.
  const round = (m: string) => m.replace(/-?\d+(\.\d+)?(e-?\d+)?/g, n => (Math.round(Number(n) * 1e3) / 1e3).toFixed(3));
  expect(round(placed['tour.title'].computed)).toBe(round(expected['tour.title']));
  expect(round(placed['tour.photoCaption'].computed)).toBe(round(expected['tour.photoCaption']));
  // Back to (0, 0) through the editor's message: the authored transforms return.
  await page.evaluate(() => window.postMessage({ type: 'educms-overrides', textStyles: { 'tour.title': { offsetX: 0, offsetY: 0 }, 'tour.photoCaption': { offsetX: 0, offsetY: 0 } } }, '*'));
  await expect.poll(async () => (await read())['tour.photoCaption'].inline).toBe('skewX(4deg)');
  const back = await read();
  expect(back['tour.photoCaption'].priority).toBe('');
  expect(back['tour.title'].inline).toBe('');
  expect(round(back['tour.title'].computed)).toBe(round(await page.evaluate(() => new DOMMatrix('rotate(3deg) translate(12px,5px)').toString())));
});

for (const delayMs of DELAYS) {
  test(`builder canvas: a moved text is never painted at its original place (last script delayed ${delayMs} ms)`, async ({ page, browserName }, info) => {
    test.setTimeout(120_000);
    const frames = await recordBoards(page, browserName, { delayMs });
    await mockBuilder(page);
    await page.goto(`/${SCHOOL}/templates/builder/moved-text-board`);
    const frame = page.locator('[data-zone-id="tour-zone"] iframe').contentFrame();
    await expect(frame.locator(`[data-field="${MOVED}"]`)).toBeVisible({ timeout: 30_000 });
    await expectNeverAtOriginal(frames, `builder canvas, ${browserName}, delay ${delayMs}`, info);
  });

  test(`Preview: a moved text is never painted at its original place (last script delayed ${delayMs} ms)`, async ({ page, browserName }, info) => {
    test.setTimeout(120_000);
    const frames = await recordBoards(page, browserName, { delayMs });
    await mockBuilder(page);
    await page.goto(`/${SCHOOL}/templates/builder/moved-text-board`);
    const frame = page.locator('[data-zone-id="tour-zone"] iframe').contentFrame();
    await expect(frame.locator(`[data-field="${MOVED}"]`)).toBeVisible({ timeout: 30_000 });
    const opened = Date.now();
    await page.getByRole('button', { name: /fullscreen preview/i }).click();
    await expect(page.getByRole('dialog', { name: /^Preview:/ })).toBeVisible();
    await expectNeverAtOriginal(frames, `Preview, ${browserName}, delay ${delayMs}`, info, r => r.startedAt >= opened);
  });

  test(`player, template playlist: a moved text is never painted at its original place (last script delayed ${delayMs} ms)`, async ({ page, browserName }, info) => {
    test.setTimeout(120_000);
    const frames = await recordBoards(page, browserName, { delayMs });
    await mockPlayer(page, [{ id: 'pl-moved', name: 'Moved text', contentRev: 'r1', template: boardTemplate('tpl-moved'), items: [] }]);
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.goto('/player?fp=test-fp-moved-text&client=android&w=1920&h=1080');
    await expectNeverAtOriginal(frames, `player template playlist, ${browserName}, delay ${delayMs}`, info);
  });

  test(`player, template slides in a mixed playlist: a moved text is never painted at its original place (last script delayed ${delayMs} ms)`, async ({ page, browserName }, info) => {
    test.setTimeout(120_000);
    const frames = await recordBoards(page, browserName, { delayMs });
    const slides: Array<{ now: number; slides: Record<string, number> }> = [];
    page.on('console', msg => { const t = msg.text(); if (t.startsWith('__SLIDES__')) slides.push(JSON.parse(t.slice('__SLIDES__'.length))); });
    await page.addInitScript(installSlideWatch);
    await mockPlayer(page, [{ id: 'pl-mixed', name: 'Mixed', contentRev: 'r1', template: null, items: [
      templateItem('slide-a', 0, 'tpl-a', 5000),
      templateItem('slide-b', 1, 'tpl-b', 5000),
    ] }]);
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.goto('/player?fp=test-fp-moved-text&client=android&w=1920&h=1080');
    // Two documents (the slide on the glass and the next-up) must be recorded.
    await expect.poll(() => docsOf(frames).filter(d => d[d.length - 1].t >= RECORD_MS).length, { timeout: 60_000 }).toBeGreaterThan(1);
    // The board frame cannot see whether its slide is faded out; the player
    // page can. A frame reaches the glass only when its own slide is visible.
    const onGlass = (r: FrameRec) => {
      let best: { now: number; slides: Record<string, number> } | null = null;
      for (const sample of slides) if (!best || Math.abs(sample.now - r.now) < Math.abs(best.now - r.now)) best = sample;
      if (!best) return null;
      const op = Object.entries(best.slides).find(([src]) => r.href.endsWith(src))?.[1];
      return op === undefined ? null : op > 0.02;
    };
    const report = docsOf(frames).map(d => {
      const v = judge(d);
      const glass = d.map(onGlass);
      return { doc: v.doc, atOriginal: v.atOriginal, framesWithSlideVisible: glass.filter(g => g === true).length, framesWithSlideHidden: glass.filter(g => g === false).length, framesUnjoined: glass.filter(g => g === null).length,
        atOriginalOnGlass: d.filter((r, i) => glass[i] === true && visible(r.f[MOVED]) && judge([r, ...d.slice(-1)]).atOriginal > 0).length };
    });
    info.annotations.push({ type: 'measured', description: JSON.stringify(report) });
    console.log(`[moved-text] player slides on glass, ${browserName}, delay ${delayMs}: ${JSON.stringify(report)}`);
    await expectNeverAtOriginal(frames, `player template slides, ${browserName}, delay ${delayMs}`, info);
  });
}
