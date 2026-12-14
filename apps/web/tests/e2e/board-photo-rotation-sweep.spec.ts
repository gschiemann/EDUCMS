import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { fixtureResponse, morph, pictureMask, readPicture, type Box, type PictureReading } from './helpers/rotation-pixels';
import { pictureBox, type MediaFit } from '../../src/lib/board-media-rotation';

/**
 * Every media slot of every packaged board, turned 90°, 180° and 270° with
 * Contain, Cover and Fill, for a portrait and a landscape source: the picture
 * is drawn inside the frame the board's designer drew, and only there.
 *
 * Judged by pixels of a test picture (fixtures/rotation-*: magenta field, red
 * top, lime right, blue bottom, yellow left, cyan centre square) with the rest
 * of the board hidden, so nothing else on the board can stand in for it:
 *  (1) no test-picture pixel outside the slot's authored box (one device pixel);
 *  (2) Contain: all four edges and the centre are drawn, the centre square is
 *      square (undistorted), the drawn picture is the size the frame allows
 *      (two device pixels) — the largest that fits after the turn;
 *      Cover: the frame's interior is covered and the centre square is square;
 *      Fill: the interior is covered and all four edges are drawn;
 *      and the picture's top edge points where the turn sends it.
 * A slot the sweep cannot judge (not shown, or drawn too small to read the
 * test picture) is named in the failure and fails, unless it is listed in
 * NOT_JUDGED with the reason — a sweep that skips in silence is how a defect
 * on the wrong surface was once called fixed.
 *
 * Which boards: `BOARD_ROTATION_SWEEP=all` runs the whole corpus (both board
 * trees, discovered by walking them). The standing run is STANDING below, the
 * rule for choosing it is written beside it.
 */
// Not reduced motion: several boards hide their video under it. The board's
// own motion is paused instead (prepare()).
test.use({ deviceScaleFactor: 1, viewport: { width: 1920, height: 1080 } });

const PUBLIC = path.resolve(__dirname, '../../public');
function boards(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    if (entry.name.startsWith('_')) return [];
    const file = path.join(dir, entry.name);
    return entry.isDirectory() ? boards(file) : entry.name.endsWith('.html') ? [file] : [];
  });
}
const CORPUS = ['templates', 'holiday-templates'].flatMap(d => boards(path.join(PUBLIC, d)).map(f => `/${path.relative(PUBLIC, f).split(path.sep).join('/')}`)).sort();

/**
 * The standing subset. Rule: from the full run (handoff
 * docs/handoffs/2026-12-14-board-photo-rotates-inside-its-frame.md), one board
 * for every slot kind the corpus has — a background-painted slot (static, and
 * positioned), a background slot with rounded corners and a border, an empty
 * slot painted on demand, an <img> that is the slot (in flow, and absolutely
 * placed, and one with an authored transform), a <video> that is the slot
 * (with and without a poster key), a container whose pictures are the native
 * carousel's layers — in a portrait frame, a landscape frame and a near-square
 * frame between them; plus the board where the defect was found and a
 * holiday board. A new slot kind found by the full run joins this list.
 */
const STANDING = [
  '/templates/custom/brookfield/07-tour-takeaway.html', // native carousel, portrait frame; the reported board
  '/templates/custom/brookfield/02-welcome-editorial.html', // native carousel, wide landscape frame; logo with contain
  '/templates/signage/corporate/homebuilder/02-welcome-editorial.html', // background logo slot painted on demand
  '/templates/signage/bar/05-now-pouring.html', // background slot with text inside it
  '/templates/school/ms-news-studio-switcher.html', // two <video> slots, one wide and short
  '/templates/hs/morning-news.html', // <video> slot with a poster key; <img> logo slot
  '/templates/school/elem-news-storybook.html', // <video> slot, near-square
  '/templates/kiosk/school.html', // kiosk background slots
  '/templates/signage/qsr/01-drive-thru-flagship.html', // menu board hero
  '/templates/signage/corporate/20-service-update.html', // corporate hero photo
  '/holiday-templates/es-halloween-storybook.html', // holiday, empty slots painted on demand
  '/holiday-templates/hs-easter.html', // holiday background slot
];
// `BOARD_ROTATION_SWEEP=all` — the corpus; `BOARD_ROTATION_BOARDS=<file>` — a
// JSON list of boards (to finish a long run in parts); otherwise STANDING.
const SWEEP = process.env.BOARD_ROTATION_BOARDS ? JSON.parse(fs.readFileSync(process.env.BOARD_ROTATION_BOARDS, 'utf8')) as string[]
  : process.env.BOARD_ROTATION_SWEEP === 'all' ? CORPUS : STANDING;

/**
 * Slots the sweep cannot judge, each with its reason: `board#key` in every
 * engine, `engine:board#key` in one. Entries are measured by the full run, and
 * the last test of this file fails on an entry naming a board or key that no
 * longer exists, so this list cannot grow quietly.
 */
const NOT_JUDGED: Record<string, string> = {
  '/templates/hs/ath-gameday.html#us.logo': 'the board never shows a picture in its crests: `.crest.has-img{background:#fff !important}` paints over any logo, turned or not (a board defect of its own, reported in the handoff) — nothing to turn',
  '/templates/hs/ath-gameday.html#them.logo': 'as us.logo: `.crest.has-img{background:#fff !important}`',
  '/templates/school/elem-lunch-v5-fresh-counter.html#entree.carousel.0.photo': 'one display element shows three slides in turn and changes its slot key as it advances, which the sweep cannot hold still; the same kind (a background-painted div) is judged on every other board',
  '/templates/school/elem-lunch-v5-fresh-counter.html#entree.carousel.1.photo': 'shown only when the slide carousel above advances',
  '/templates/school/elem-lunch-v5-fresh-counter.html#entree.carousel.2.photo': 'shown only when the slide carousel above advances',
  'webkit:/templates/signage/corporate/homebuilder/01-welcome-cinematic.html#brand.logo': 'the board draws this logo as a white silhouette (`filter: brightness(0) invert(1)` over its photo); in WebKit the sweep cannot lift that filter, so no test colour reads. Judged in Chromium; checked by eye in WebKit (turned, inside its frame)',
  'webkit:/templates/signage/corporate/homebuilder/portrait/01-welcome-cinematic.html#brand.logo': 'as the landscape board: a white-silhouette logo; judged in Chromium',
  'webkit:/templates/hs/morning-news.html#story.video': 'the Linux WebKit test browser never loads this <video> (readyState stays 0 for the board\'s own file and for a replacement, webm or mp4); the same slot kind — a <video> that is the slot — is judged in WebKit on elem-news-storybook and ms-news-studio-switcher, and this one in Chromium',
};
const skipped = (engine: string, board: string, key: string) => NOT_JUDGED[`${board}#${key}`] || NOT_JUDGED[`${engine}:${board}#${key}`];

const ANGLES = [90, 180, 270] as const;
const FITS: MediaFit[] = ['contain', 'cover', 'fill'];
const SOURCES = { portrait: { width: 400, height: 800 }, landscape: { width: 800, height: 400 } } as const;
type SourceName = keyof typeof SOURCES;
/** A frame must be this large (screen pixels, short side) for the test picture's edges to be read in it. */
const MIN_FRAME = 40;

type Slot = {
  index: number; key: string; kind: 'bg' | 'self-img' | 'self-video' | 'child-media'; video: boolean; poster: string | null;
  frame: Box; picture: Box; radius: number; turned: number; tilt: number;
};

/** Every slot's geometry — or, with `only`, just that slot's (the others are not measured). */
async function discover(page: Page, only?: number): Promise<Slot[]> {
  return page.evaluate(only => {
    const selector = '[data-imgslot],[data-posterslot],[data-img],[data-widget="image-slot"],[data-videoslot]';
    const keyOf = (el: Element) => el.getAttribute('data-videoslot') || el.getAttribute('data-imgslot') || el.getAttribute('data-posterslot') || el.getAttribute('data-slot') || el.getAttribute('data-img') || '';
    const all = Array.from(document.querySelectorAll<HTMLElement>(selector)).filter(el => keyOf(el) && !el.closest('#venueos-fields,[data-controls]'));
    return all.map((el, index) => {
      if (only !== undefined && index !== only) return null;
      const r = el.getBoundingClientRect();
      const media = el.matches('img,video') ? el : el.querySelector<HTMLElement>('img,video');
      const box = (media || el).getBoundingClientRect();
      const cs = getComputedStyle(el);
      // A board's own turn on the slot (a tilted polaroid): the drawable
      // interior is the axis-aligned box inside the tilted frame.
      // Summed over the slot and its ancestors (a tilted card around it).
      let tiltSigned = 0;
      for (let a: Element | null = el; a; a = a.parentElement) {
        const m = /matrix\(([^)]+)\)/.exec(getComputedStyle(a).transform);
        if (m) tiltSigned += Math.atan2(Number(m[1].split(',')[1]), Number(m[1].split(',')[0])) * 180 / Math.PI;
      }
      const turned = Math.abs(tiltSigned);
      // The picture's own box: the media element's, or the slot's padding box.
      const k = r.width / Math.max(1, el.offsetWidth);
      const pad = media ? { left: box.left, top: box.top, right: box.right, bottom: box.bottom } : {
        left: r.left + el.clientLeft * k, top: r.top + el.clientTop * k,
        right: r.left + (el.clientLeft + el.clientWidth) * k, bottom: r.top + (el.clientTop + el.clientHeight) * k,
      };
      return {
        index, key: keyOf(el), video: el.hasAttribute('data-videoslot'), poster: el.getAttribute('data-posterslot'),
        kind: el.matches('img') ? 'self-img' as const : el.matches('video') ? 'self-video' as const : media ? 'child-media' as const : 'bg' as const,
        frame: { left: r.left, top: r.top, right: r.right, bottom: r.bottom },
        picture: pad,
        radius: Math.max(...['top-left', 'top-right', 'bottom-right', 'bottom-left'].map(c => cs.getPropertyValue(`border-${c}-radius`).split(' ').map(v => /%$/.test(v) ? parseFloat(v) / 100 * Math.max(el.offsetWidth, el.offsetHeight) : parseFloat(v) || 0)).flat()) * k,
        turned, tilt: tiltSigned,
      };
    }).filter((s): s is NonNullable<typeof s> => !!s && s.frame.right > s.frame.left && s.frame.bottom > s.frame.top);
  }, only);
}

/** Slot keys written literally in the board's source (keys a script assembles are found on the page instead). */
function sourceKeys(board: string) {
  const html = fs.readFileSync(path.join(PUBLIC, board), 'utf8');
  const keys = { img: new Set<string>(), video: new Set<string>() };
  for (const m of html.matchAll(/\sdata-(imgslot|videoslot|posterslot)="([^"'+<>{}$]+)"/g)) (m[1] === 'videoslot' ? keys.video : keys.img).add(m[2]);
  return keys;
}

/**
 * Load the board as a screen would, give every slot a test source (some
 * boards show a slot only once it has one — a news board's video), and stop
 * the board's own motion so what is measured stays where it was measured.
 */
async function prepare(page: Page, board: string, origin: string, engine: string, keys: { img: Set<string>; video: Set<string> }) {
  // The board's own clock is frozen and moved on only by the sweep: a board
  // that cycles panels or slides cannot change what is on view between the
  // reference capture and the turned one.
  await page.clock.install({ time: new Date('2026-12-14T15:00:00Z') });
  await page.goto(board, { waitUntil: 'load' });
  await page.clock.runFor(1500);
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await page.evaluate(() => {
    const style = document.createElement('style'); style.id = 'sweep-still';
    style.textContent = '*,*::before,*::after{animation-play-state:paused!important;transition:none!important}';
    document.head.appendChild(style);
  });
  const present = await page.evaluate(() => {
    const selector = '[data-imgslot],[data-posterslot],[data-img],[data-widget="image-slot"],[data-videoslot]';
    return Array.from(document.querySelectorAll<HTMLElement>(selector)).map(el => ({ video: el.getAttribute('data-videoslot'), key: el.getAttribute('data-imgslot') || el.getAttribute('data-posterslot') || el.getAttribute('data-slot') || el.getAttribute('data-img') || '' }));
  });
  const img: Record<string, string> = {}; const video: Record<string, string> = {};
  for (const k of keys.img) img[k] = sourceUrl(origin, 'portrait', false, engine);
  for (const k of keys.video) video[k] = sourceUrl(origin, 'portrait', true, engine);
  for (const p of present) { if (p.video) video[p.video] = sourceUrl(origin, 'portrait', true, engine); if (p.key && !/\//.test(p.key)) img[p.key] = sourceUrl(origin, 'portrait', false, engine); }
  await page.evaluate(({ img, video }) => window.postMessage({ type: 'educms-overrides', img, video }, '*'), { img, video });
  await page.clock.runFor(700);
  await page.waitForTimeout(300);
}

let loads = 0;
function sourceUrl(origin: string, source: SourceName, video: boolean, engine: string, fresh = false) {
  // `fresh`: a new address, so the video loads again while it is on view
  // (Linux WebKit may present no frame of a video it loaded earlier).
  return `${origin}/test-media/rotation-${source}.${video ? (engine === 'webkit' ? 'mp4' : 'webm') : 'png'}${fresh ? `?load=${++loads}` : ''}`;
}

async function show(page: Page, slot: Slot, source: SourceName, angle: number, fit: MediaFit, origin: string, engine: string) {
  await page.evaluate(({ key, video, poster, url, posterUrl, angle, fit, index }) => {
    const img: Record<string, string> = {}; const vid: Record<string, string> = {};
    if (video) { vid[key] = url; if (poster) img[poster] = posterUrl; } else img[key] = url;
    window.postMessage({ type: 'educms-overrides', img, video: vid, mediaStyles: { [key]: { fit, rotation: angle } } }, '*');
    // Only this slot is visible; the rest of the board is hidden so nothing
    // else can be read as the picture (or cover it).
    const selector = '[data-imgslot],[data-posterslot],[data-img],[data-widget="image-slot"],[data-videoslot]';
    const keyOf = (el: Element) => el.getAttribute('data-videoslot') || el.getAttribute('data-imgslot') || el.getAttribute('data-posterslot') || el.getAttribute('data-slot') || el.getAttribute('data-img') || '';
    const all = Array.from(document.querySelectorAll<HTMLElement>(selector)).filter(el => keyOf(el) && !el.closest('#venueos-fields,[data-controls]'));
    document.querySelectorAll('[data-sweep-slot]').forEach(el => el.removeAttribute('data-sweep-slot'));
    all[index].setAttribute('data-sweep-slot', '');
    // A board may draw a slot faded or filtered (a 38% background photo, a
    // logo turned white): measured at full strength, so the test colours read.
    document.querySelectorAll('[data-sweep-plain]').forEach(el => el.removeAttribute('data-sweep-plain'));
    // The slot's ancestors, and the boxes between it and its pictures, stay
    // visible (WebKit paints no video under a visibility:hidden ancestor);
    // their pseudo-elements and every other element are hidden.
    for (let a: HTMLElement | null = all[index]; a; a = a.parentElement) a.setAttribute('data-sweep-plain', '');
    all[index].querySelectorAll('img,video').forEach(m => { for (let a = m.parentElement; a && a !== all[index]; a = a.parentElement) a.setAttribute('data-sweep-plain', ''); });
    if (!document.getElementById('sweep-hide')) {
      const style = document.createElement('style'); style.id = 'sweep-hide';
      style.textContent = '*,*::before,*::after{visibility:hidden!important;animation-play-state:paused!important}'
        + '[data-sweep-plain],[data-sweep-slot] img,[data-sweep-slot] video,[data-sweep-slot] [data-educms-turned-picture],[data-sweep-slot] [data-educms-turned-picture] *{visibility:visible!important}'
        + '[data-sweep-plain]::before,[data-sweep-plain]::after{visibility:hidden!important}'
        // An ancestor may be a slot itself (a badge whose inner logo shares its key): its own picture is not this slot's.
        // Ancestors are visible only to carry the slot: their own fill, border and shadow are not drawn.
        + '[data-sweep-plain]:not([data-sweep-slot]){background:none!important;border-color:transparent!important;box-shadow:none!important;outline:none!important}'
        // The slot's own border, shadow and fill are not the picture (a gold
        // frame reads as the yellow edge): blanked, their space kept.
        + '[data-sweep-slot]{border-color:transparent!important;box-shadow:none!important;outline:none!important;background-color:transparent!important;color:transparent!important;-webkit-text-fill-color:transparent!important;text-shadow:none!important}'
        + '[data-sweep-plain]{opacity:1!important;filter:none!important;-webkit-filter:none!important;mix-blend-mode:normal!important;-webkit-mask:none!important}';
      document.head.appendChild(style);
    }
  }, { key: slot.key, video: slot.video, poster: slot.poster, url: sourceUrl(origin, source, slot.video, engine, slot.video), posterUrl: sourceUrl(origin, source, false, engine), angle, fit, index: slot.index });
  // Only as far as the companion's own deferred pass (a zero-delay timer):
  // a board that cycles panels on a timer must not move on mid-slot.
  await page.clock.runFor(20);
  // Settled: the message has been handled, the test source of THIS shape is
  // loaded where the slot draws it, and two frames have painted. (Checking
  // only "a test source is ready" passed on the previous shape while the new
  // one was still loading.)
  await page.waitForTimeout(60);
  await expect.poll(() => page.evaluate(({ angle, video, name, ratio }) => {
    const el = document.querySelector('[data-sweep-slot]');
    if (!el) return 'gone';
    const media = Array.from(el.querySelectorAll<HTMLImageElement | HTMLVideoElement>('img,video')).concat(el.matches('img,video') ? [el as HTMLImageElement] : []);
    const near = (w: number, h: number) => w > 0 && h > 0 && Math.abs(w / h - ratio) < 0.01;
    if (video) return media.some(m => m instanceof HTMLVideoElement && (m.currentSrc || m.src).includes(name) && m.readyState >= 2 && near(m.videoWidth, m.videoHeight)) ? 'ok' : 'video';
    if (media.length) return media.some(m => m instanceof HTMLImageElement && m.src.includes(name) && m.complete && near(m.naturalWidth, m.naturalHeight)) ? 'ok' : 'img';
    const layer = el.querySelector<HTMLElement>('[data-educms-turned-picture] div');
    if (!angle) return getComputedStyle(el).backgroundImage.includes(name) ? 'ok' : 'bg';
    return layer && layer.style.backgroundImage.includes(name) ? 'ok' : 'bg';
  }, { angle, video: slot.video, name: `rotation-${source}.`, ratio: SOURCES[source].width / SOURCES[source].height }), { timeout: 10_000, message: `the test picture reached slot ${slot.key}[${slot.index}] at ${angle}° ${fit}` }).toBe('ok');
  if (slot.video) {
    // A video is read once the compositor has presented one of its frames
    // since the change (Linux WebKit under load can lag the ready state).
    // (The page's timers are frozen: the wait is bounded here, in real time.)
    const presented = page.evaluate(() => new Promise<void>(resolve => {
      const v = document.querySelector<HTMLVideoElement>('[data-sweep-slot] video, video[data-sweep-slot]');
      // The news boards mark their video frame `failed` — hidden, for good —
      // when a play() is cut short by a new source (a board behaviour of its
      // own, reported in the handoff). Cleared so the frame can be read; counted.
      const failed = v && v.closest('.failed');
      if (failed) { failed.classList.remove('failed'); (window as unknown as { sweepFailedCleared?: number }).sweepFailedCleared = ((window as unknown as { sweepFailedCleared?: number }).sweepFailedCleared || 0) + 1; }
      if (!v) return resolve();
      void v.play().catch(() => undefined);
      const frame = (v as HTMLVideoElement & { requestVideoFrameCallback?: (cb: () => void) => void }).requestVideoFrameCallback;
      if (frame) frame.call(v, () => frame.call(v, () => resolve()));
    }));
    await Promise.race([presented, new Promise(r => setTimeout(r, 1500))]);
  }
  await page.clock.runFor(20);
  await page.waitForTimeout(80);
}

function judge(reading: PictureReading, slot: Slot, clip: { x: number; y: number }, source: SourceName, angle: number, fit: MediaFit, plain: boolean, partial = false, notes: string[] = [], whole?: (box: Box) => boolean): string[] {
  const problems: string[] = [];
  const at = (b: Box) => `${Math.round(b.left + clip.x)},${Math.round(b.top + clip.y)}–${Math.round(b.right + clip.x)},${Math.round(b.bottom + clip.y)}`;
  if (reading.outsideShape) problems.push(`${reading.outsideShape} picture pixels outside the shape the frame paints (at ${at(reading.outsideShapeBox!)})`);
  if (reading.outside) problems.push(`${reading.outside} picture pixels outside the frame (at ${at(reading.outsideBox!)}; frame ${at({ left: slot.frame.left - clip.x, top: slot.frame.top - clip.y, right: slot.frame.right - clip.x, bottom: slot.frame.bottom - clip.y })})`);
  if (partial) {
    if (fit !== 'contain' && reading.interiorCover < 0.99) problems.push(`${fit} leaves ${(100 - reading.interiorCover * 100).toFixed(1)}% of the frame's visible interior uncovered`);
    return problems;
  }
  const c = reading.colours;
  // Undistorted: every band, and the centre square, is drawn at the thickness
  // the picture's one scale gives it, on each axis where it is not cut by the
  // frame. (A square is a square; a 10% band is 10% of the short side.)
  const frameBox = { width: slot.picture.right - slot.picture.left, height: slot.picture.bottom - slot.picture.top };
  const natural = SOURCES[source];
  const drawn = pictureBox(frameBox, angle, fit, natural);
  const scale = drawn.width / natural.width; // screen pixels per source pixel (contain and cover keep the aspect)
  const shortSide = Math.min(natural.width, natural.height);
  const quarter = angle % 180 !== 0;
  // A colour box within a pixel of the frame's picture box was cut by it.
  const inner = { left: slot.picture.left - clip.x + 1, right: slot.picture.right - clip.x - 1, top: slot.picture.top - clip.y + 1, bottom: slot.picture.bottom - clip.y - 1 };
  const square = () => {
    let compared = 0;
    const check = (name: 'red' | 'lime' | 'blue' | 'yellow' | 'cyan', axis: 'x' | 'y', expected: number) => {
      const box = c[name].box; if (!box) return;
      const cut = axis === 'x' ? box.left <= inner.left || box.right >= inner.right : box.top <= inner.top || box.bottom >= inner.bottom;
      if (cut) return;
      const size = axis === 'x' ? box.right - box.left : box.bottom - box.top;
      compared++;
      if (Math.abs(size - expected) > 3 + 0.04 * expected) problems.push(`the ${name} ${name === 'cyan' ? 'centre square' : 'edge'} is drawn ${size} px ${axis === 'x' ? 'wide' : 'tall'} where an undistorted picture draws ${expected.toFixed(1)}: the picture is distorted`);
    };
    const band = 0.1 * shortSide * scale; const centre = 0.25 * shortSide * scale;
    // Top/bottom bands are thin along the picture's own y axis; left/right along its x.
    check('red', quarter ? 'x' : 'y', band); check('blue', quarter ? 'x' : 'y', band);
    check('yellow', quarter ? 'y' : 'x', band); check('lime', quarter ? 'y' : 'x', band);
    check('cyan', 'x', centre); check('cyan', 'y', centre);
    // Cover on a frame much smaller than the picture can leave no band and no
    // centre whole in view: named in the report, judged by the other fits.
    if (!compared) notes.push(`${fit}: no edge or centre drawn whole, distortion judged by the other fits`);
  };
  // In a tilted frame the centre square is turned with it: still as wide as tall.
  const aspect = () => {
    const box = c.cyan.box;
    // Judged only where the square is whole: not out of view, not cut by the frame's own shape.
    if (!box || (whole && !whole(box))) { notes.push(`${fit}: the centre square is not whole in this shaped frame, distortion judged by the other fits`); return; }
    const w = box.right - box.left; const h = box.bottom - box.top;
    if (Math.abs(w - h) > 2 + 0.06 * Math.max(w, h)) problems.push(`the centre square is drawn ${w}×${h}: the picture is distorted`);
  };
  const towards = () => {
    // The picture's top (red) edge, turned clockwise by `angle`.
    if (!c.red.count || !c.cyan.count) return;
    const dx = c.red.cx - c.cyan.cx; const dy = c.red.cy - c.cyan.cy;
    // The board's own tilt of the frame turns the picture with it.
    const heading = ((Math.atan2(dy, dx) * 180) / Math.PI + 360) % 360; // 0 = right, 90 = down
    const expected = ((angle - 90 + slot.tilt) % 360 + 360) % 360;      // the top edge, turned
    const ok = Math.abs(((heading - expected + 540) % 360) - 180) < 40;
    if (!ok) problems.push(`the picture's top edge is not turned to ${angle}° (red is ${Math.round(dx)},${Math.round(dy)} from the centre)`);
  };
  if (fit === 'contain') {
    // A shaped frame cuts what its own shape cuts (a chevron's point takes an
    // edge): there the centre and one pair of opposite edges must show.
    if (plain) { for (const k of ['red', 'lime', 'blue', 'yellow', 'cyan'] as const) if (!c[k].count) problems.push(`Contain does not show the whole picture: no ${k} edge`); }
    else if (!c.cyan.count || !((c.red.count && c.blue.count) || (c.lime.count && c.yellow.count))) problems.push('Contain does not show the picture: no centre, or no pair of opposite edges');
    const frame = { width: slot.picture.right - slot.picture.left, height: slot.picture.bottom - slot.picture.top };
    const expected = pictureBox(frame, angle, 'contain', SOURCES[source]);
    const turned = angle % 180 ? { width: expected.height, height: expected.width } : expected;
    const p = reading.picture;
    // The drawn size is compared with the frame's only when the frame is a
    // plain rectangle; a shaped or tilted frame (a clip-path, a polaroid's
    // tilt) is judged by its shape, the edges and the centre square.
    if (p && plain) {
      const w = p.right - p.left; const h = p.bottom - p.top;
      if (Math.abs(w - turned.width) > Math.max(4, 0.01 * turned.width) || Math.abs(h - turned.height) > Math.max(4, 0.01 * turned.height)) problems.push(`Contain draws the picture ${w}×${h}; the frame allows ${turned.width.toFixed(1)}×${turned.height.toFixed(1)}`);
    }
    if (plain) { square(); towards(); } else aspect();
  } else {
    if (reading.interiorCover < 0.99) problems.push(`${fit} leaves ${(100 - reading.interiorCover * 100).toFixed(1)}% of the frame's interior uncovered`);
    if (fit === 'cover') { if (plain) square(); else aspect(); }
    if (fit === 'fill' && plain) { for (const k of ['red', 'lime', 'blue', 'yellow'] as const) if (!c[k].count) problems.push(`Fill does not reach the ${k} edge`); towards(); }
  }
  return problems;
}

for (const board of SWEEP) {
  test(`a turned picture stays inside its frame: ${board}`, async ({ page, baseURL, browserName }) => {
    test.setTimeout(600_000);
    const origin = new URL(baseURL!).origin;
    await page.route(url => !/^(localhost|127\.0\.0\.1)$/.test(url.hostname), route => route.abort());
    await page.route('**/test-media/**', route => {
      const name = new URL(route.request().url()).pathname.split('/').pop()!;
      const type = name.endsWith('.png') ? 'image/png' : name.endsWith('.webm') ? 'video/webm' : 'video/mp4';
      return route.fulfill(fixtureResponse(fs.readFileSync(path.join(__dirname, 'fixtures', name)), type, route.request().headers()['range']));
    });
    const keys = sourceKeys(board);
    await prepare(page, board, origin, browserName, keys);
    // A kiosk board builds its screens when one is opened: open each screen
    // its home screen links to (one step deep) and sweep the slots found there.
    const screens: (string | null)[] = [null, ...await page.evaluate(() => Array.from(new Set(Array.from(document.querySelectorAll('[data-go]')).map(el => el.getAttribute('data-go') || '').filter(Boolean))))];
    const notJudged: string[] = [];
    const failures: string[] = [];
    const seen = new Set<string>();
    let judged = 0; let found = 0; let videoRetries = 0; let referenceRetakes = 0; let frameRaces = 0; const notes: string[] = []; const shaped: string[] = []; const partly: string[] = [];
    const short = (s: Slot) => Math.min(s.picture.right - s.picture.left, s.picture.bottom - s.picture.top);
    for (const screen of screens) {
      await page.setViewportSize({ width: 1920, height: 1080 });
      if (screen) {
        await prepare(page, board, origin, browserName, keys);
        await page.locator(`[data-go="${screen}"]:visible`).first().click({ timeout: 5_000 }).catch(() => undefined);
        await page.clock.runFor(700);
        await page.waitForTimeout(300);
      }
      let slots = (await discover(page)).filter(s => !seen.has(`${s.key}@${Math.round(s.frame.left)},${Math.round(s.frame.top)}`));
      // A 1920-wide kiosk board draws at 1:1, a 3840-wide board at 1:2:
      // slots too small to read at 1:2 are read at 1:1.
      if (slots.length && Math.min(...slots.map(short)) < MIN_FRAME) {
        await page.setViewportSize({ width: 3840, height: 2160 });
        await page.waitForTimeout(400);
        slots = (await discover(page)).filter(s => slots.some(t => t.index === s.index));
      }
      for (const listed of slots) {
        // A slot below the fold of a scrolling screen (a kiosk staff list) is
        // scrolled into view and measured where it then is.
        await page.evaluate(index => {
          const selector = '[data-imgslot],[data-posterslot],[data-img],[data-widget="image-slot"],[data-videoslot]';
          const keyOf = (el: Element) => el.getAttribute('data-videoslot') || el.getAttribute('data-imgslot') || el.getAttribute('data-posterslot') || el.getAttribute('data-slot') || el.getAttribute('data-img') || '';
          const all = Array.from(document.querySelectorAll<HTMLElement>(selector)).filter(el => keyOf(el) && !el.closest('#venueos-fields,[data-controls]'));
          const r = all[index].getBoundingClientRect();
          if (r.top < 0 || r.left < 0 || r.bottom > innerHeight || r.right > innerWidth) all[index].scrollIntoView({ block: 'center', inline: 'center' });
        }, listed.index);
        let listedSlot = (await discover(page, listed.index)).find(s => s.index === listed.index) || listed;
        const slot = listedSlot;
        seen.add(`${slot.key}@${Math.round(slot.frame.left)},${Math.round(slot.frame.top)}`);
        found++;
        keys.img.delete(slot.key); keys.video.delete(slot.key); if (slot.poster) keys.img.delete(slot.poster);
        if (skipped(browserName, board, slot.key)) continue;
        if (short(slot) < MIN_FRAME) { if (!NOT_JUDGED[`${board}#${slot.key}`]) notJudged.push(`${board}#${slot.key}: its frame is ${Math.round(short(slot))} px on its short side at the largest scale — too small to read the test picture`); continue; }
        // A frame that bleeds past the screen (a full-bleed background, a map
        // in a scrolling panel) is judged on the part that is on the screen:
        // its shape and coverage there; not the whole-picture checks. Named.
        const screen0 = page.viewportSize()!;
        const partial = listedSlot.frame.left < -1 || listedSlot.frame.top < -1 || listedSlot.frame.right > screen0.width + 1 || listedSlot.frame.bottom > screen0.height + 1;
        if (partial) partly.push(`${board}#${listedSlot.key}`);
        listedSlot = (await discover(page, listed.index)).find(s => s.index === listed.index) || listedSlot;
        try {
          // The board's layout has settled (fonts, fitting): the frame is where
          // it was 300 ms ago, to a tenth of a pixel.
          await expect.poll(async () => {
            // (The news boards' own `failed` mark hides a video between reads: cleared, as in show().)
            await page.evaluate(() => document.querySelectorAll('.failed').forEach(el => { if (el.querySelector('video')) el.classList.remove('failed'); }));
            const a = (await discover(page, listed.index)).find(s => s.index === listed.index);
            await page.waitForTimeout(300);
            const b = (await discover(page, listed.index)).find(s => s.index === listed.index);
            return !!a && !!b && ['left', 'top', 'right', 'bottom'].every(k => Math.abs(a.frame[k as keyof Box] - b.frame[k as keyof Box]) < 0.1);
          }, { timeout: 15_000, message: `the frame of ${listed.key}[${listed.index}] stopped moving` }).toBe(true);
          listedSlot = (await discover(page, listed.index)).find(s => s.index === listed.index) || listedSlot;
          // One capture rectangle per slot, around its authored frame.
          const margin = 24;
          const vpNow = page.viewportSize()!;
          const fixedClip = { x: Math.max(0, Math.floor(listedSlot.frame.left - margin)), y: Math.max(0, Math.floor(listedSlot.frame.top - margin)) };
          const clipSize = { width: Math.min(vpNow.width, Math.ceil(listedSlot.frame.right + margin)) - fixedClip.x, height: Math.min(vpNow.height, Math.ceil(listedSlot.frame.bottom + margin)) - fixedClip.y };
          // Reference: the slot's own picture, unturned, with Fill — where this
          // frame paints a picture (its shape). The turned picture must stay in
          // it and, with Cover and Fill, cover it.
          // Its picture area is where Fill paints; what the frame lets a picture
          // paint at all also takes in where an unturned Cover reaches (into a
          // round frame's border ring, say): Fill ∪ portrait Cover ∪ landscape Cover.
          const reference = async () => {
            await show(page, listedSlot, 'portrait', 0, 'fill', origin, browserName);
            const at = (await discover(page, listedSlot.index)).find(s => s.index === listedSlot.index)?.frame || listedSlot.frame;
            const png = await page.screenshot({ clip: { ...fixedClip, ...clipSize } });
            const fill = pictureMask(png);
            const reach = new Uint8Array(fill.mask);
            for (const source of ['portrait', 'landscape'] as const) {
              await show(page, listedSlot, source, 0, 'cover', origin, browserName);
              const more = pictureMask(await page.screenshot({ clip: { ...fixedClip, ...clipSize } }));
              for (let i = 0; i < reach.length; i++) reach[i] |= more.mask[i];
            }
            return { at, png, fill, shape: { interior: morph(fill.mask, fill.width, fill.height, -3), allowed: morph(reach, fill.width, fill.height, 2) } };
          };
          let ref = await reference();
          const refPng = ref.png;
          const painted = ref.fill.mask.reduce((n, v) => n + v, 0);
          if (painted < 100) { if (!skipped(browserName, board, listedSlot.key)) notJudged.push(`${board}#${listedSlot.key}: the frame paints no picture unturned (${painted} px)`); continue; }
          // A plain frame: not tilted, and its painted shape fills its picture box.
          const box = { left: listedSlot.picture.left - fixedClip.x, top: listedSlot.picture.top - fixedClip.y, right: listedSlot.picture.right - fixedClip.x, bottom: listedSlot.picture.bottom - fixedClip.y };
          let inBox = 0; let boxArea = 0;
          for (let y = Math.max(0, Math.ceil(box.top)); y < Math.min(ref.fill.height, Math.floor(box.bottom)); y++) for (let x = Math.max(0, Math.ceil(box.left)); x < Math.min(ref.fill.width, Math.floor(box.right)); x++) { boxArea++; inBox += ref.fill.mask[y * ref.fill.width + x]; }
          // …and its painted shape is that box, to the pixel (a chevron, an arch,
          // a parent's clip or a slight tilt make it a shaped frame).
          let painted0 = 0; let sx0 = Infinity; let sy0 = Infinity; let sx1 = -1; let sy1 = -1;
          for (let y = 0; y < ref.fill.height; y++) for (let x = 0; x < ref.fill.width; x++) if (ref.fill.mask[y * ref.fill.width + x]) { painted0++; sx0 = Math.min(sx0, x); sy0 = Math.min(sy0, y); sx1 = Math.max(sx1, x + 1); sy1 = Math.max(sy1, y + 1); }
          const ownBox = (sx1 - sx0) * (sy1 - sy0);
          const plain = Math.abs(listedSlot.tilt) < 0.2 && boxArea > 0 && inBox / boxArea > 0.995 && ownBox > 0 && painted0 / ownBox > 0.995;
          const moved = (a: Box, b: Box) => ['left', 'top', 'right', 'bottom'].some(k => Math.abs(a[k as keyof Box] - b[k as keyof Box]) > 0.5);
          for (const source of Object.keys(SOURCES) as SourceName[]) {
            // An <img> sized by its own picture (height: auto) has a frame that
            // follows the source: measured unturned with this source.
            let sourceSlot = listedSlot;
            if (listedSlot.kind !== 'bg') {
              await show(page, listedSlot, source, 0, 'fill', origin, browserName);
              sourceSlot = (await discover(page, listedSlot.index)).find(s => s.index === listedSlot.index) || listedSlot;
            }
            for (const angle of ANGLES) for (const fit of FITS) {
            let slot = sourceSlot; let clip = { x: 0, y: 0 }; let png: Buffer = Buffer.alloc(0); let reading: PictureReading | null = null;
            // A video read with not one picture pixel on the screen is a frame
            // the browser did not present (Linux WebKit, first load on a board),
            // not a reading: loaded again, up to twice, and counted.
            for (let attempt = 0; attempt < (listedSlot.video ? 3 : 1); attempt++) {
              if (attempt) videoRetries++;
              await show(page, listedSlot, source, angle, fit, origin, browserName);
              // A background slot is judged against its frame as it is at this
              // moment (a board may still move it by script). A picture element is
              // measured before it is turned: turned, its box is the transformed one.
              slot = listedSlot.kind === 'bg' ? (await discover(page, listedSlot.index)).find(s => s.index === listedSlot.index) || listedSlot : sourceSlot;
              // The board moved the frame since its reference was taken (a panel
              // that animates in, a list that reflows): reference retaken there.
              if (listedSlot.kind === 'bg' && moved(slot.frame, ref.at)) {
                referenceRetakes++;
                ref = await reference();
                await show(page, listedSlot, source, angle, fit, origin, browserName);
                slot = (await discover(page, listedSlot.index)).find(s => s.index === listedSlot.index) || listedSlot;
              }
              clip = fixedClip;
              png = await page.screenshot({ clip: { ...clip, ...clipSize } });
              // A background frame read before and after the capture: moved in
              // between (a panel still animating in), the capture is taken again.
              if (listedSlot.kind === 'bg') {
                const after = (await discover(page, listedSlot.index)).find(s => s.index === listedSlot.index);
                if (after && moved(after.frame, slot.frame)) { frameRaces++; slot = after; png = await page.screenshot({ clip: { ...clip, ...clipSize } }); }
              }
              const local = (b: Box): Box => ({ left: b.left - clip.x, top: b.top - clip.y, right: b.right - clip.x, bottom: b.bottom - clip.y });
              reading = readPicture(png, local(slot.frame), null, 1, [], ref.shape);
              if (Object.values(reading.colours).some(c => c.count > 0)) break;
            }
            const comboNotes: string[] = [];
            const interior = ref.shape.interior; const iw = ref.fill.width; const ih = ref.fill.height;
          const whole = (b: Box) => { for (let y = Math.max(0, b.top - 1); y < Math.min(ih, b.bottom + 1); y++) for (let x = Math.max(0, b.left - 1); x < Math.min(iw, b.right + 1); x++) if (!interior[y * iw + x]) return false; return true; };
          const problems = judge(reading!, slot, clip, source, angle, fit, plain, partial, comboNotes, whole);
            comboNotes.forEach(n => notes.push(`${board}#${slot.key}[${slot.index}] ${source} ${angle}° ${n}`));
            judged++;
            if (problems.length && process.env.BOARD_ROTATION_SHOTS) fs.writeFileSync(path.join(process.env.BOARD_ROTATION_SHOTS, `${browserName}-${board.replace(/\W+/g, '_')}-${slot.index}-reference.png`), refPng);
            if (problems.length && process.env.BOARD_ROTATION_SHOTS) fs.writeFileSync(path.join(process.env.BOARD_ROTATION_SHOTS, `${browserName}-${board.replace(/\W+/g, '_')}-${slot.index}-${source}-${angle}-${fit}.png`), png);
            if (problems.length) failures.push(`${board}#${slot.key}[${slot.index}${screen ? ` on ${screen}` : ''}] (${slot.kind}) ${source} ${angle}° ${fit}: ${problems.join('; ')}`);
            }
          }
          if (!plain) shaped.push(`${board}#${listedSlot.key}[${listedSlot.index}]`);
        } catch (error) {
          // Named, and failing: a slot whose test picture never arrives where it draws.
          if (!skipped(browserName, board, listedSlot.key)) notJudged.push(`${board}#${listedSlot.key}[${listedSlot.index}]: ${String((error as Error).message).split('\n')[0]}`);
        }
        // Put the slot back as the board drew it before the next one is judged.
        await page.evaluate(() => { window.postMessage({ type: 'educms-overrides', mediaStyles: {} }, '*'); document.getElementById('sweep-hide')?.remove(); });
      }
    }
    // Every slot key the board's source names was found on some screen.
    for (const key of [...keys.img, ...keys.video]) if (!skipped(browserName, board, key)) notJudged.push(`${board}#${key}: named in the board's source but never shown`);
    // (Markup only: the shims' own script text also spells these attributes.)
    if (!found && !NOT_JUDGED[`${board}#*`] && /\sdata-(imgslot|videoslot)="[^"'+<>{}$]+"/.test(fs.readFileSync(path.join(PUBLIC, board), 'utf8'))) notJudged.push(`${board}: has media slots, none shown on any screen reached`);
    const failedCleared = await page.evaluate(() => (window as unknown as { sweepFailedCleared?: number }).sweepFailedCleared || 0);
    const report = { board, engine: browserName, slots: found, judged, videoRetries, referenceRetakes, frameRaces, shaped, notes, failedCleared, partly, notJudged, failures };
    if (process.env.BOARD_ROTATION_REPORT) fs.appendFileSync(process.env.BOARD_ROTATION_REPORT, JSON.stringify(report) + '\n');
    expect(notJudged, 'slots the sweep could not judge').toEqual([]);
    expect(failures).toEqual([]);
  });
}

test('every slot the sweep cannot judge is still one it cannot judge', () => {
  // A NOT_JUDGED entry names a board and a key that exist.
  for (const entry of Object.keys(NOT_JUDGED)) {
    const [board, key] = entry.replace(/^(chromium|webkit):/, '').split('#');
    expect(CORPUS, `NOT_JUDGED names a board that no longer exists: ${entry}`).toContain(board);
    expect(fs.readFileSync(path.join(PUBLIC, board), 'utf8'), `NOT_JUDGED names a key the board no longer has: ${entry}`).toContain(key);
  }
});
