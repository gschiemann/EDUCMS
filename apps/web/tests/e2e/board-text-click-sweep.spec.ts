import { test, expect, type Page } from '@playwright/test';
import fs from 'fs';
import path from 'path';

/**
 * EVERY TEXT FIELD ANSWERS ITS OWN CLICK — the corpus sweep behind
 * board-text-click-target.spec.ts (owner report, 2026-12-12).
 *
 * Clicking "Eagle Rare" on Now Pouring jumped the editor to the photo behind
 * it (`hero.photo_url`). The menu-board click shim and the kiosk edit shim
 * armed every editable element with a CAPTURE-phase listener that reported
 * its own key and stopped propagation, so whenever a text field sat inside
 * another editable element (a photo panel, a picture card, an action button)
 * the OUTER element won every click on the words. The fix makes every
 * listener report the innermost editable element under the pointer.
 *
 * WHAT AN OPERATOR CAN SEE AND READ, THEY CAN CLICK TO EDIT (2026-12-14).
 * One text still did not answer on the owner's re-check, and the full sweep
 * recorded about a hundred more as "obscured" without asserting them: words
 * under a transparent wrapper, a `pointer-events:none` wrapper, a placeholder
 * label, a hidden frame of a cross-fade, the overhang of a headline's line
 * box. The edit-mode resolver (`apps/web/scripts/board-click-resolver.cjs`,
 * baked into the boards that need it) takes those clicks to the words.
 *
 * How this proves it: each board is loaded the way the builder loads it — a
 * `sandbox="allow-scripts"` iframe whose parent arms `educms-edit-mode` — and
 * the CENTRE of every visible text field is clicked with the real mouse. When
 * that `educms-field-click` names the innermost editable element of the
 * element the click was dispatched to (the field, or a field nested in it),
 * the field is asserted there. When it does not — the centre is covered,
 * empty, off-screen, moving, or another field answered — the field is judged
 * by PIXELS: the field is hidden between two captures with it shown, every
 * point along its own words where that changes the picture (and the board
 * held still) is a visible point, the field's own ink pixel there is clicked,
 * and each must report the field (or a field nested in it whose words are at
 * that point; or a field whose own painted words share the point — reported
 * as shared). A field none of whose words is painted is excused with the
 * reason, and every excused field is written to the report
 * (`BOARD_TEXT_SWEEP_REPORT=<file>`; `apps/web/tools/summarize-board-text-sweep.cjs`
 * prints it).
 *
 * Fast by default: the boards that regressed plus the first board of every
 * board family (families are discovered off disk, so a new vertical is swept
 * automatically). `BOARD_TEXT_SWEEP=all` clicks every field on every board —
 * the full sweep that found the affected boards. Runs in Chromium and WebKit.
 */

// eslint-disable-next-line @typescript-eslint/no-require-imports -- pngjs ships no types; the same form as background-truth.spec.ts
const { PNG } = require('pngjs') as { PNG: { sync: { read(data: Buffer): { width: number; height: number; data: Buffer } } } };

const PUBLIC = path.resolve(__dirname, '..', '..', 'public');
const TEMPLATES = path.join(PUBLIC, 'templates');

/** Boards with a text field inside another editable element that answered for
 *  it before the fix. Pinned so the default sample always covers the bug. */
const REGRESSION_PINS = [
  'templates/signage/bar/05-now-pouring.html',
  'templates/signage/qsr/06-beverages.html',
  'templates/signage/qsr/01-drive-thru-flagship.html',
  'templates/signage/menus-pos/03-daily-special.html',
  'templates/kiosk/museum.html',
  'templates/kiosk/food-nutrition.html',
  'templates/kiosk/real-estate.html',
  'templates/kiosk/bar-jukebox.html',
  'templates/kiosk/real-estate-models.html',
  'templates/kiosk/vet.html',
];

/** Boards with visible text a click did not reach before the edit-mode
 *  resolver (one of each cause). Pinned for the same reason. */
const VISIBLE_TEXT_PINS = [
  'templates/signage/bar/02-cocktail-menu.html', //          words in a pointer-events:none wrapper
  'templates/signage/church/01-welcome-flagship.html', //    a headline's line box over a small line
  'templates/signage/retail/02-storefront-aperture.html', // a transparent frame of a cross-fade on top
  'templates/school/ms-bell-rotation-radar.html', //         a row's ::before rule through the words
  'templates/kiosk/qsr.html', //                             a photo's tint over the price pill
  'templates/hs/hall-bulletin.html', //                      a photo's tint over its placeholder label
];

function discoverBoards(): string[] {
  const out: string[] = [];
  (function walk(dir: string) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.name.startsWith('_')) continue; // _thumbs, _edit-shim.js, partials
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full);
      else if (e.name.endsWith('.html')) out.push(path.relative(PUBLIC, full).split(path.sep).join('/'));
    }
  })(TEMPLATES);
  return out.sort();
}

function sample(all: string[]): string[] {
  if (process.env.BOARD_TEXT_SWEEP === 'all') return all;
  const firstOfFamily = new Map<string, string>();
  for (const b of all) {
    const family = b.split('/').slice(0, -1).join('/');
    if (!firstOfFamily.has(family)) firstOfFamily.set(family, b);
  }
  return [...new Set([...REGRESSION_PINS, ...VISIBLE_TEXT_PINS].filter((b) => all.includes(b)).concat([...firstOfFamily.values()]))];
}

const ALL = discoverBoards();
const BOARDS = sample(ALL);

// Writes `tag` into a board document ahead of every script the board ships:
// just inside `<head>`, else just after the doctype (never before it — that
// would put the board in quirks mode), else at the very start.
function withFirstScript(html: string, tag: string): string {
  const anchor = /<head(\s[^>]*)?>/i.exec(html) ?? /<!doctype[^>]*>/i.exec(html);
  const at = anchor ? anchor.index + anchor[0].length : 0;
  return html.slice(0, at) + tag + html.slice(at);
}

/** Why a text field was not asserted: none of its words is painted at this
 *  moment, decided by evidence (geometry for the first three, pixels for the
 *  rest — see `visibleWords`). */
type Excuse =
  | 'zero-size' //       its box has no area (display:none, collapsed, empty)
  | 'hidden' //          visibility:hidden or opacity 0 on the field itself
  | 'off-screen' //      none of its words is inside the board's viewport
  | 'not-painted' //     hiding it changes no pixel at any point on its words: covered, clipped or transparent
  | 'never-still' //     the pixels at its words never held still long enough to compare
  | 'replaced'; //       the board replaced the node while it was read (a kiosk re-rendering its screen)

/** `shared`: the point is also on another text field's words — that field's
 *  line box, half the leading off each side, holds the point — and that
 *  field's words are painted there too: hiding it changes the pixels within
 *  2 px ('ink'), or it is what the hit test finds on top at the point and
 *  the point is on the inner part of its line — not the outer edge, where a
 *  line has no capital or lowercase ink ('on top': faint text behind a line
 *  of type, clicked between that line's glyphs). The field that answered is accepted and the point is reported as
 *  shared, never silently. `moved`: the click missed, and when the pixels
 *  were read again the words were no longer visible at the point (the board
 *  moves — a ticker); reported, not asserted. `emptyPicture`: the topmost
 *  thing at the point is a picture slot showing no picture (a logo not yet
 *  chosen, over the initials) that does not contain the words, and that slot
 *  answered — a click on an empty
 *  picture slot is how its picture is chosen, so it keeps the click; reported,
 *  not asserted. */
type PointClick = { x: number; y: number; reported: string | null; accepted: string[]; top: string; shared?: string; moved?: boolean; emptyPicture?: string };

type Click = {
  key: string;
  expected: string;
  reported: string | null;
  obscured: boolean;
  judgedBy?: 'target' | 'point';
  /** How the field was asserted: its centre answered, or (its centre did not)
   *  every point on its words where its words are visible was clicked. */
  via?: 'centre' | 'visible-words';
  excused?: Excuse;
  /** The clicks on visible points of its words (via = 'visible-words'). */
  points?: PointClick[];
  /** Its centre was clicked and another field answered (see `sweepBoard`). */
  centre?: { expected: string; reported: string | null };
  /** Its words never held still; the board's CSS animations were paused to
   *  read and click them. */
  paused?: boolean;
};

const NEUTRAL = { x: 960, y: 1100 }; // below the board frame: no hover outline anywhere on the board

/** Pixel evidence. Candidate points run along the line boxes of the field's
 *  own text nodes (not a nested field's), inside the viewport. Around each,
 *  the field is hidden (`visibility:hidden`) between two captures with it
 *  shown: where the two shown captures agree (a moving board is not mistaken
 *  for the field) and hiding the field changes the pixels, its words are
 *  visible there, and the point returned is the changed pixel — the field's
 *  own ink — nearest the candidate. Geometry alone cannot decide this: a line
 *  box is not ink, and something opaque, transparent or clipping may sit over
 *  it. */
async function visibleWords(page: Page, frame: import('@playwright/test').Frame, id: number):
  Promise<{ points: { x: number; y: number }[]; excused?: Excuse }> {
  const geo = await frame.evaluate((n) => {
    const el = document.querySelector(`[data-text-sweep="${n}"]`) as HTMLElement;
    const SEL = '[data-field],[data-mediafield],[data-imgslot],[data-img],[data-slot],[data-action],[data-videoslot],[data-posterslot]';
    const box = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    if (box.width < 1 || box.height < 1) return { excused: 'zero-size' as const, rects: [] };
    if (cs.visibility === 'hidden' || Number(cs.opacity) === 0) return { excused: 'hidden' as const, rects: [] };
    const rects: { l: number; t: number; r: number; b: number }[] = [];
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let t = walker.nextNode(); t; t = walker.nextNode()) {
      if (!(t.nodeValue || '').trim()) continue;
      const owner = t.parentElement ? t.parentElement.closest(SEL) : null;
      if (owner !== el) continue; // a nested field's words answer for that field
      const range = document.createRange();
      range.selectNodeContents(t);
      for (const q of Array.from(range.getClientRects())) {
        const l = Math.max(q.left, 0), r = Math.min(q.right, innerWidth), tp = Math.max(q.top, 0), b = Math.min(q.bottom, innerHeight);
        if (r - l >= 2 && b - tp >= 2) rects.push({ l, t: tp, r, b });
      }
    }
    return { excused: rects.length ? undefined : ('off-screen' as const), rects };
  }, id);
  if (geo.excused) return { points: [], excused: geo.excused };
  // Candidate points: along the middle of each line box, about every 14 px
  // (3 to 12 per line, at most 24 per field) — a word can be covered in one
  // place and clear in the next.
  const cands: { x: number; y: number }[] = [];
  for (const q of geo.rects) {
    const n = Math.max(3, Math.min(12, Math.ceil((q.r - q.l) / 14)));
    for (let k = 0; k < n; k++) {
      cands.push({ x: Math.round(q.l + (q.r - q.l) * (k + 0.5) / n), y: Math.round((q.t + q.b) / 2) });
    }
  }
  const pts = cands.filter((p, i) => cands.findIndex((o) => Math.abs(o.x - p.x) < 4 && Math.abs(o.y - p.y) < 4) === i).slice(0, 24);
  const R = 5; // the box is (2R+1) px square
  const clip = {
    x: Math.max(0, Math.min(...pts.map((p) => p.x)) - R),
    y: Math.max(0, Math.min(...pts.map((p) => p.y)) - R),
  };
  const clipBox = {
    ...clip,
    width: Math.min(1920, Math.max(...pts.map((p) => p.x)) + R + 1) - clip.x,
    height: Math.min(1080, Math.max(...pts.map((p) => p.y)) + R + 1) - clip.y,
  };
  const shot = async () => PNG.sync.read(await page.screenshot({ clip: clipBox, animations: 'allow', caret: 'initial' }));
  const setHidden = (on: boolean) => frame.evaluate(([n, h]) => {
    const el = document.querySelector(`[data-text-sweep="${n}"]`) as HTMLElement;
    if (h) el.style.setProperty('visibility', 'hidden', 'important'); else el.style.removeProperty('visibility');
  }, [id, on] as const);
  type Img = ReturnType<typeof PNG.sync.read>;
  const at = (img: Img, x: number, y: number) => {
    const lx = x - clipBox.x, ly = y - clipBox.y;
    return lx < 0 || ly < 0 || lx >= img.width || ly >= img.height ? -1 : (ly * img.width + lx) * 4;
  };
  const delta = (a: Img, b: Img, i: number) =>
    Math.max(Math.abs(a.data[i] - b.data[i]), Math.abs(a.data[i + 1] - b.data[i + 1]), Math.abs(a.data[i + 2] - b.data[i + 2]));
  const differs = (a: Img, b: Img, p: { x: number; y: number }) => {
    let n = 0;
    for (let y = p.y - R; y <= p.y + R; y++) {
      for (let x = p.x - R; x <= p.x + R; x++) {
        const i = at(a, x, y);
        if (i >= 0 && delta(a, b, i) > 24) n++;
      }
    }
    return n >= 2;
  };
  // The pixel of the field's own ink nearest the candidate point: it changes
  // when the field is hidden, and it held still between the two shown
  // captures. That pixel, not the line box's middle, is what gets clicked — a
  // word half under a card or half clipped is clicked where it shows.
  //
  // Of those pixels, the one deepest in the ink wins (most changed pixels in
  // its 3 × 3), then the nearest: a pixel on the very edge of a card laid over
  // the words is a blend of both, and a click there lands on the card.
  const ink = (a: Img, b: Img, c: Img, x: number, y: number) => {
    const i = at(a, x, y);
    return i >= 0 && delta(a, b, i) > 24 && delta(a, c, i) <= 8;
  };
  const inkNear = (a: Img, b: Img, c: Img, p: { x: number; y: number }) => {
    let best: { x: number; y: number } | null = null, bestDepth = 0, bestD = Infinity;
    for (let y = p.y - R; y <= p.y + R; y++) {
      for (let x = p.x - R; x <= p.x + R; x++) {
        if (!ink(a, b, c, x, y)) continue;
        let depth = 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (ink(a, b, c, x + dx, y + dy)) depth++;
        const d = (x - p.x) ** 2 + (y - p.y) ** 2;
        if (depth > bestDepth || (depth === bestDepth && d < bestD)) { bestDepth = depth; bestD = d; best = { x, y }; }
      }
    }
    return best;
  };
  await page.mouse.move(NEUTRAL.x, NEUTRAL.y);
  const visible = new Map<number, { x: number; y: number }>();
  const decided = new Set<number>();
  // Only `visibility` is touched, and it is put back exactly as it was inline
  // (every field reaching here is visible by its computed style, checked above).
  const inlineVisibility = await frame.evaluate((n) => {
    const el = document.querySelector(`[data-text-sweep="${n}"]`) as HTMLElement;
    return [el.style.getPropertyValue('visibility'), el.style.getPropertyPriority('visibility')];
  }, id);
  for (let attempt = 0; attempt < 4 && decided.size < pts.length; attempt++) {
    const a = await shot();
    await setHidden(true);
    const b = await shot();
    await setHidden(false);
    if (inlineVisibility[0]) {
      await frame.evaluate(([n, v, pr]) => {
        (document.querySelector(`[data-text-sweep="${n}"]`) as HTMLElement).style.setProperty('visibility', v, pr);
      }, [id, inlineVisibility[0], inlineVisibility[1]] as const);
    }
    const c = await shot();
    pts.forEach((p, i) => {
      if (decided.has(i) || differs(a, c, p)) return; // the board moved here between the two shown captures
      decided.add(i);
      const ink = differs(a, b, p) ? inkNear(a, b, c, p) : null;
      if (ink) visible.set(i, ink);
    });
    if (decided.size < pts.length) await page.waitForTimeout(150);
  }
  const seen = new Set<string>();
  const points = [...visible.values()].filter((p) => !seen.has(`${p.x},${p.y}`) && !!seen.add(`${p.x},${p.y}`));
  if (points.length) return { points };
  return { points, excused: decided.size === pts.length ? 'not-painted' : 'never-still' };
}

/** Are the field's words visible at `p` right now? The same evidence as
 *  `visibleWords`, on the 11 × 11 px around one point. */
async function stillVisible(page: Page, frame: import('@playwright/test').Frame, id: number, p: { x: number; y: number }): Promise<boolean> {
  const clip = { x: Math.max(0, p.x - 5), y: Math.max(0, p.y - 5), width: 11, height: 11 };
  const hide = (h: boolean) => frame.evaluate(([n, on]) => {
    const el = document.querySelector(`[data-text-sweep="${n}"]`) as HTMLElement;
    if (on) { el.dataset.sweepVis = el.style.getPropertyValue('visibility') + '|' + el.style.getPropertyPriority('visibility'); el.style.setProperty('visibility', 'hidden', 'important'); return; }
    const [v, pr] = (el.dataset.sweepVis || '|').split('|');
    if (v) el.style.setProperty('visibility', v, pr); else el.style.removeProperty('visibility');
    delete el.dataset.sweepVis;
  }, [id, h] as const);
  await page.mouse.move(NEUTRAL.x, NEUTRAL.y);
  const a = PNG.sync.read(await page.screenshot({ clip }));
  await hide(true);
  const b = PNG.sync.read(await page.screenshot({ clip }));
  await hide(false);
  const c = PNG.sync.read(await page.screenshot({ clip }));
  const count = (x: typeof a, y: typeof a) => {
    let n = 0;
    for (let i = 0; i < x.data.length; i += 4) {
      if (Math.max(Math.abs(x.data[i] - y.data[i]), Math.abs(x.data[i + 1] - y.data[i + 1]), Math.abs(x.data[i + 2] - y.data[i + 2])) > 24) n++;
    }
    return n;
  };
  return count(a, c) < 2 && count(a, b) >= 2;
}

/** Is `point` also on the words of the text field `key`, painted? Geometry:
 *  the point is inside the line box of one of that field's own text nodes,
 *  with half the leading taken off each side (the overhang of a headline set
 *  below `line-height: 1` is not its line). Painted: hiding that field
 *  changes the 5 × 5 px around the point, or the field is what the hit test
 *  found on top there (`top`, measured before the press). */
async function sharedPoint(page: Page, frame: import('@playwright/test').Frame, key: string, point: { x: number; y: number }, top: string): Promise<'ink' | 'on top' | null> {
  const onLine = await frame.evaluate(([k, x, y]) => {
    const SEL = '[data-field],[data-mediafield],[data-imgslot],[data-img],[data-slot],[data-action],[data-videoslot],[data-posterslot]';
    const f = Array.from(document.querySelectorAll('[data-field]')).find((e) => e.getAttribute('data-field') === k);
    if (!f) return -1;
    const walker = document.createTreeWalker(f, NodeFilter.SHOW_TEXT);
    for (let t = walker.nextNode(); t; t = walker.nextNode()) {
      if (!(t.nodeValue || '').trim() || !t.parentElement || t.parentElement.closest(SEL) !== f) continue;
      const p = t.parentElement;
      // Painted: not hidden, and its opacity with every ancestor's not ~0 (the
      // invisible frame of a cross-fade is on top and paints nothing).
      if (getComputedStyle(p).visibility !== 'visible') continue;
      let op = 1;
      for (let n: Element | null = p; n; n = n.parentElement) op *= Number(getComputedStyle(n).opacity);
      if (op < 0.05) continue;
      const lh = parseFloat(getComputedStyle(p).lineHeight);
      let b: Element | null = p;
      while (b && !((b as HTMLElement).offsetWidth > 0)) b = b.parentElement;
      const scale = b ? b.getBoundingClientRect().width / (b as HTMLElement).offsetWidth : 1;
      const range = document.createRange();
      range.selectNodeContents(t);
      for (const q of Array.from(range.getClientRects())) {
        if (x < q.left || x >= q.right) continue;
        const core = lh > 0 ? Math.min(q.height, lh * scale) : q.height;
        const top = q.top + (q.height - core) / 2;
        if (y >= top && y < top + core) { f.setAttribute('data-text-sweep-shared', ''); return Math.abs(y - (top + core / 2)) / (core / 2); }
      }
    }
    return -1;
  }, [key, point.x, point.y] as const);
  if (onLine < 0) return null;
  const clip = { x: Math.max(0, point.x - 2), y: Math.max(0, point.y - 2), width: 5, height: 5 };
  const toggle = (h: boolean) => frame.evaluate((hide) => {
    const f = document.querySelector('[data-text-sweep-shared]') as HTMLElement;
    if (hide) { f.dataset.sweepVis = f.style.getPropertyValue('visibility') + '|' + f.style.getPropertyPriority('visibility'); f.style.setProperty('visibility', 'hidden', 'important'); return; }
    const [v, pr] = (f.dataset.sweepVis || '|').split('|');
    if (v) f.style.setProperty('visibility', v, pr); else f.style.removeProperty('visibility');
    delete f.dataset.sweepVis;
    f.removeAttribute('data-text-sweep-shared');
  }, h);
  await page.mouse.move(NEUTRAL.x, NEUTRAL.y);
  const a = PNG.sync.read(await page.screenshot({ clip }));
  await toggle(true);
  const b = PNG.sync.read(await page.screenshot({ clip }));
  await toggle(false);
  for (let i = 0; i < a.data.length; i += 4) {
    if (Math.max(Math.abs(a.data[i] - b.data[i]), Math.abs(a.data[i + 1] - b.data[i + 1]), Math.abs(a.data[i + 2] - b.data[i + 2])) > 24) return 'ink';
  }
  // No ink of that field near the point: accepted only on the inner part of
  // its line (where its capitals and lowercase are), with it on top.
  return top.endsWith(` in ${key}`) && onLine <= 0.6 ? 'on top' : null;
}

/** `BOARD_TEXT_SWEEP_NOW=2026-12-14T10:30:00` starts every board's clock at
 *  that local time (it then runs on). A board that draws the current period
 *  differently (a bell schedule) is laid out differently at another time of
 *  day, so which of its words a click reaches can depend on the hour. */
const CLOCK = process.env.BOARD_TEXT_SWEEP_NOW
  ? `(function(){var R=Date,off=new R(${JSON.stringify(process.env.BOARD_TEXT_SWEEP_NOW)}).getTime()-R.now();` +
    `function D(){var a=[].slice.call(arguments);return a.length?new (Function.prototype.bind.apply(R,[null].concat(a)))():new R(R.now()+off);}` +
    `D.prototype=R.prototype;D.now=function(){return R.now()+off;};D.parse=R.parse;D.UTC=R.UTC;Date=D;})();`
  : '';

async function sweepBoard(page: Page, board: string, baseURL: string, browserName: string): Promise<Click[]> {
  // Judge each click by the element the browser ACTUALLY dispatched it to,
  // read by a capture listener on the board's window. A point measured
  // beforehand can go stale: kiosks re-lay out under the pointer and boards
  // animate — WebKit then targets the click at the common ancestor of the press
  // and the release — and a real mouse press lands on whole pixels, so on the
  // line between a field and a field nested in it the measured point and the
  // press can name different elements. When the real target is no longer
  // inside the field, the press is re-measured and repeated; a field that
  // never holds still is recorded as obscured rather than asserted on a click
  // that did not land on it.
  //
  // The recorder has to be the first listener in the board frame, and each
  // engine needs its own way in (2026-12-14):
  //  - Chromium runs an init script in the frame before any board script.
  //  - WebKit does not run init scripts in a sandboxed frame: `__sweepLast`
  //    was undefined there, every click was judged by the stale point, and
  //    each one waited a second for a recorder that was not there. Installed
  //    after load instead, it sits behind a board's own capture listener on
  //    `window` — the directory boards have one, and it stops the click before
  //    any later listener hears it. So in WebKit the board document is served
  //    through a route that writes the recorder in ahead of the board's own
  //    scripts.
  //  - That route is not used in Chromium: a document the test fulfils has no
  //    network address, and Chromium then refuses its requests to the loopback
  //    server — the kiosk boards load `_edit-shim.js` that way and never arm.
  const clockTag = CLOCK ? `<script>${CLOCK}</script>` : '';
  const installRecorder = () => {
    const w = window as unknown as { __sweepId: string; __sweepLast: { inside: boolean; expected: string } | null; __sweepRecorder?: boolean };
    if (window === window.top || w.__sweepRecorder) return;
    w.__sweepRecorder = true;
    const SEL = '[data-field],[data-mediafield],[data-imgslot],[data-img],[data-slot],[data-action],[data-videoslot],[data-posterslot]';
    const keyOf = (t: Element) => t.getAttribute('data-action') || t.getAttribute('data-mediafield') || t.getAttribute('data-field') ||
      t.getAttribute('data-imgslot') || t.getAttribute('data-slot') || t.getAttribute('data-img') || '';
    w.__sweepLast = null;
    window.addEventListener('click', (ev) => {
      const field = document.querySelector(`[data-text-sweep="${w.__sweepId}"]`);
      const t = ev.target as Element | null;
      const inside = !!(field && t && t.nodeType === 1 && field.contains(t));
      const inner = inside ? t!.closest(SEL) : null;
      w.__sweepLast = { inside, expected: inner ? keyOf(inner) : '' };
    }, true);
  };
  const boardUrl = new URL('/' + board, baseURL).href;
  if (browserName === 'webkit') {
    await page.route(boardUrl, async (route) => {
      const response = await route.fetch();
      // The fetched body is already decoded; the stored length and encoding
      // describe the bytes on the wire, not what is handed to the frame.
      const headers = { ...response.headers() };
      delete headers['content-encoding'];
      delete headers['content-length'];
      await route.fulfill({
        status: response.status(),
        headers,
        body: withFirstScript(await response.text(), `${clockTag}<script>(${installRecorder.toString()})();</script>`),
      });
    });
  } else {
    if (CLOCK) await page.addInitScript({ content: CLOCK });
    await page.addInitScript(installRecorder);
  }
  // The parent page is served from the board's own origin, as the builder is.
  // The web server sends every board with `X-Frame-Options: SAMEORIGIN` and
  // `frame-ancestors 'self'`, so an about:blank parent (page.setContent) gets a
  // refused frame there — while a plain static server, which sends neither,
  // hides that.
  const harness = new URL('/__board-text-sweep__', baseURL).href;
  await page.route(harness, (route) => route.fulfill({
    contentType: 'text/html',
    body:
      `<!doctype html><html><body style="margin:0"><iframe title="Signage template" sandbox="allow-scripts" ` +
      `src="${boardUrl}" style="position:absolute;left:0;top:0;width:1920px;height:1080px;border:0"></iframe>` +
      `<script>window.__clicks=[];addEventListener('message',function(e){var d=e.data;if(d&&d.type==='educms-field-click')window.__clicks.push(d.key);});</script></body></html>`,
  }));
  await page.goto(harness);
  const handle = await page.waitForSelector('iframe');
  const frame = (await handle.contentFrame())!;
  await frame.waitForLoadState('load');
  expect(
    await frame.evaluate(() => (window as unknown as { __sweepRecorder?: boolean }).__sweepRecorder === true),
    `${board}: the click recorder is not installed in the board frame — every click would be judged by a point measured before the press`,
  ).toBe(true);
  const arm = () => page.evaluate(() => document.querySelector('iframe')!.contentWindow!.postMessage({ type: 'educms-edit-mode', on: true }, '*'));
  await arm();
  // Every shim marks an armed hot zone with a pointer cursor; wait for that
  // rather than sleeping, and re-send once for shims that arm on a later tick.
  await frame.waitForFunction(() => Array.from(document.querySelectorAll('[data-field]')).some((el) => (el as HTMLElement).style.cursor === 'pointer'), null, { timeout: 15_000 })
    .catch(async () => { await arm(); });

  const count = await frame.evaluate(() => {
    const MEDIA = '[data-imgslot],[data-img],[data-slot],[data-videoslot],[data-posterslot],[data-widget="image-slot"]';
    const ownText = (el: Element) => Array.from(el.childNodes).some((n) => n.nodeType === 3 && (n.nodeValue || '').trim());
    let i = 0;
    for (const el of Array.from(document.querySelectorAll('[data-field]'))) {
      const key = el.getAttribute('data-field') || '';
      if (!key || key.startsWith('theme.') || el.closest('#venueos-fields')) continue;
      if (el.matches(MEDIA)) continue; // a photo field, not a text field
      if (!ownText(el)) continue;
      el.setAttribute('data-text-sweep', String(i++));
    }
    return i;
  });

  const clicks: Click[] = [];
  for (let id = 0; id < count; id++) {
    let click: Click | null = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      // Measure immediately before the press.
      const probe = await frame.evaluate((n) => {
        const el = document.querySelector(`[data-text-sweep="${n}"]`)!;
        const r = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        const x = r.left + r.width / 2, y = r.top + r.height / 2;
        if (r.width < 2 || r.height < 2 || cs.visibility === 'hidden' || Number(cs.opacity) === 0) return null;
        // Not painted: an ancestor's opacity multiplies to nothing (the hidden
        // frames of a cross-fade). Its centre "answering" proves nothing — the
        // pixel pass below decides whether any of its words is visible.
        let op = 1;
        for (let n: Element | null = el; n; n = n.parentElement) op *= Number(getComputedStyle(n).opacity);
        if (op < 0.05) return null;
        if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) return null;
        const hit = document.elementFromPoint(x, y);
        const SEL = '[data-field],[data-mediafield],[data-imgslot],[data-img],[data-slot],[data-action],[data-videoslot],[data-posterslot]';
        const inner = hit ? hit.closest(SEL) : null;
        const keyOf = (t: Element) => t.getAttribute('data-action') || t.getAttribute('data-mediafield') || t.getAttribute('data-field') ||
          t.getAttribute('data-imgslot') || t.getAttribute('data-slot') || t.getAttribute('data-img') || '';
        const w = window as unknown as { __sweepId: string; __sweepLast: unknown };
        w.__sweepId = String(n);
        w.__sweepLast = null;
        return { x, y, key: el.getAttribute('data-field')!, covered: !hit || !el.contains(hit), atPoint: inner ? keyOf(inner) : '' };
      }, id);
      if (!probe) break;
      if (probe.covered) { click = { key: probe.key, expected: '', reported: null, obscured: true }; break; }
      const before = await page.evaluate(() => (window as unknown as { __clicks: string[] }).__clicks.length);
      await page.mouse.click(probe.x, probe.y);
      // The board is a separate (sandboxed, often out-of-process) frame, so the
      // click can reach it after mouse.click() resolves: poll, don't read once.
      let landed: { inside: boolean; expected: string } | null = null;
      for (let k = 0; k < 40 && landed === null; k++) {
        landed = await frame.evaluate(() => (window as unknown as { __sweepLast: { inside: boolean; expected: string } | null }).__sweepLast);
        if (landed === null) await page.waitForTimeout(25);
      }
      // Should a click never reach the board's window, judge it by the point
      // measured just before the press.
      if (landed && !landed.inside) { click = { key: probe.key, expected: '', reported: null, obscured: true }; continue; }
      const expected = landed ? landed.expected : probe.atPoint;
      let reported: string | null = null;
      for (let k = 0; k < 40 && reported === null; k++) {
        reported = await page.evaluate((n) => (window as unknown as { __clicks: string[] }).__clicks.slice(n).pop() ?? null, before);
        if (reported === null) await page.waitForTimeout(25);
      }
      click = { key: probe.key, expected, reported, obscured: false, judgedBy: landed ? 'target' : 'point' };
      break;
    }
    // The centre of the box is a fast path, not the rule: a click there that
    // reports another field may be on another line's words (a headline laid
    // over a small line) rather than on this field's — it is kept in the report
    // and this field is judged by the visible points of its own words.
    const centreAnswer = click && !click.obscured && click.reported !== click.expected
      ? { expected: click.expected, reported: click.reported } : undefined;
    if (!click || click.obscured || centreAnswer) {
      const keyNow = click ? click.key : null;
      try {
        // The centre did not answer (covered, empty, off-screen, moving, or it
        // reported another field). Decide by pixels whether any of the field's
        // words is visible, and click every visible point: each must report this
        // field, or a field nested in it whose own words are at that point.
        const key = click ? click.key : await frame.evaluate((n) => document.querySelector(`[data-text-sweep="${n}"]`)!.getAttribute('data-field')!, id);
        const gone = () => frame.evaluate((n) => !document.querySelector(`[data-text-sweep="${n}"]`), id);
        let seen: Awaited<ReturnType<typeof visibleWords>>;
        try {
          seen = await visibleWords(page, frame, id);
        } catch (e) {
          // A kiosk re-renders its screen while it is read: the node is gone.
          if (!(await gone())) throw e;
          seen = { points: [], excused: 'replaced' };
        }
        // Words that never hold still (a scrolling ticker) are read again with
        // the board's CSS animations paused, and clicked while paused; they run
        // on afterwards. A board that moves by script is not paused by this.
        let paused = false;
        if (seen.excused === 'never-still') {
          paused = await frame.evaluate(() => {
            const d = document as Document & { getAnimations?: () => Animation[] };
            const all = d.getAnimations ? d.getAnimations().filter((a) => a.playState === 'running') : [];
            all.forEach((a) => a.pause());
            (window as unknown as { __sweepPaused: Animation[] }).__sweepPaused = all;
            return all.length > 0;
          });
          if (paused) {
            try { seen = await visibleWords(page, frame, id); } catch (e) { if (!(await gone())) throw e; seen = { points: [], excused: 'replaced' }; }
          }
        }
        const resume = () => paused ? frame.evaluate(() => {
          ((window as unknown as { __sweepPaused?: Animation[] }).__sweepPaused || []).forEach((a) => a.play());
        }) : Promise.resolve();
        if (!seen.points.length) {
          await resume();
          click = { key, expected: '', reported: null, obscured: true, excused: seen.excused, ...(centreAnswer ? { centre: centreAnswer } : {}), ...(paused ? { paused } : {}) };
        } else {
          const points: PointClick[] = [];
          for (const p of seen.points) {
            const accepted = await frame.evaluate(([n, x, y]) => {
              const el = document.querySelector(`[data-text-sweep="${n}"]`)!;
              const SEL = '[data-field],[data-mediafield],[data-imgslot],[data-img],[data-slot],[data-action],[data-videoslot],[data-posterslot]';
              const keyOf = (t: Element) => t.getAttribute('data-action') || t.getAttribute('data-mediafield') || t.getAttribute('data-field') ||
                t.getAttribute('data-imgslot') || t.getAttribute('data-slot') || t.getAttribute('data-img') || '';
              const ok = new Set([el.getAttribute('data-field')!, keyOf(el)]);
              // A field nested in this one whose own words are at the point.
              for (const inner of Array.from(el.querySelectorAll('[data-field]'))) {
                const walker = document.createTreeWalker(inner, NodeFilter.SHOW_TEXT);
                for (let t = walker.nextNode(); t; t = walker.nextNode()) {
                  if (!(t.nodeValue || '').trim() || !t.parentElement || t.parentElement.closest(SEL) !== inner) continue;
                  const range = document.createRange();
                  range.selectNodeContents(t);
                  if (Array.from(range.getClientRects()).some((q) => x >= q.left && x < q.right && y >= q.top && y < q.bottom)) {
                    ok.add(inner.getAttribute('data-field')!); ok.add(keyOf(inner));
                  }
                }
              }
              const w = window as unknown as { __sweepId: string; __sweepLast: unknown };
              w.__sweepId = String(n);
              w.__sweepLast = null;
              return Array.from(ok);
            }, [id, p.x, p.y] as const);
            const top = await frame.evaluate(([x, y]) => {
              const h = document.elementFromPoint(x, y);
              if (!h) return '(nothing)';
              const SEL = '[data-field],[data-mediafield],[data-imgslot],[data-img],[data-slot],[data-action],[data-videoslot],[data-posterslot]';
              const ed = h.closest(SEL);
              const cls = typeof h.className === 'string' && h.className ? '.' + h.className.trim().split(/\s+/).join('.') : '';
              return `${h.tagName.toLowerCase()}${cls}${ed ? ' in ' + (ed.getAttribute('data-field') || ed.getAttribute('data-action') || ed.getAttribute('data-slot') || ed.getAttribute('data-img') || ed.getAttribute('data-imgslot') || '?') : ''}`;
            }, [p.x, p.y] as const);
            // An empty picture slot drawn over the words (a logo with no picture
            // yet, over the initials) keeps its click: that is how the picture
            // is chosen. Which slot, if any, is the evidence read here.
            const emptySlot = await frame.evaluate(([n, x, y]) => {
              const h = document.elementFromPoint(x, y);
              const slot = h ? h.closest('[data-imgslot],[data-img],[data-videoslot],[data-posterslot],[data-widget="image-slot"]') : null;
              // Words nested IN the slot are not covered by it: the innermost
              // element under the pointer wins there, picture or not.
              const field = document.querySelector(`[data-text-sweep="${n}"]`);
              if (!slot || !h || (field && slot.contains(field))) return null;
              const img = h.tagName === 'IMG' ? h as HTMLImageElement : slot.querySelector('img');
              const empty = img ? !(img.complete && img.naturalWidth > 0) : !/url\(/.test(getComputedStyle(slot).backgroundImage);
              return empty ? (slot.getAttribute('data-imgslot') || slot.getAttribute('data-img') || slot.getAttribute('data-videoslot') || slot.getAttribute('data-posterslot') || '') : null;
            }, [id, p.x, p.y] as const);
            const before = await page.evaluate(() => (window as unknown as { __clicks: string[] }).__clicks.length);
            await page.mouse.click(p.x, p.y);
            let reported: string | null = null;
            for (let k = 0; k < 40 && reported === null; k++) {
              reported = await page.evaluate((n) => (window as unknown as { __clicks: string[] }).__clicks.slice(n).pop() ?? null, before);
              if (reported === null) await page.waitForTimeout(25);
            }
            let shared: string | undefined;
            let moved = false;
            let emptyPicture: string | undefined;
            if (reported && emptySlot && reported === emptySlot && !accepted.includes(reported)) emptyPicture = reported;
            if (!emptyPicture && (!reported || !accepted.includes(reported))) {
              // A board that moves (a ticker) may have carried other words over
              // the point since its pixels were read. Read them again now: if the
              // words are no longer visible there, the point is reported as moved
              // and not asserted; if they are, the click is made again.
              if (!(await stillVisible(page, frame, id, p))) moved = true;
              else {
                const again = await page.evaluate(() => (window as unknown as { __clicks: string[] }).__clicks.length);
                await page.mouse.click(p.x, p.y);
                let r2: string | null = null;
                for (let k = 0; k < 40 && r2 === null; k++) {
                  r2 = await page.evaluate((n) => (window as unknown as { __clicks: string[] }).__clicks.slice(n).pop() ?? null, again);
                  if (r2 === null) await page.waitForTimeout(25);
                }
                reported = r2;
              }
            }
            if (!moved && !emptyPicture && reported && !accepted.includes(reported)) {
              const how = await sharedPoint(page, frame, reported, p, top);
              if (how) { shared = `${reported} (${how})`; accepted.push(reported); }
            }
            points.push({ x: p.x, y: p.y, reported, accepted, top, ...(shared ? { shared } : {}), ...(moved ? { moved } : {}), ...(emptyPicture ? { emptyPicture } : {}) });
          }
          const bad = points.find((q) => !q.moved && !q.emptyPicture && (!q.reported || !q.accepted.includes(q.reported)));
          await resume();
          click = {
            key, expected: key, reported: bad ? bad.reported : key, obscured: false, via: 'visible-words', points,
            ...(centreAnswer ? { centre: centreAnswer } : {}), ...(paused ? { paused } : {}),
          };
        }
      } catch (e) {
        // A kiosk re-renders its screen while it is read: the node is gone.
        if (!(await frame.evaluate((n) => !document.querySelector(`[data-text-sweep="${n}"]`), id))) throw e;
        await frame.evaluate(() => ((window as unknown as { __sweepPaused?: Animation[] }).__sweepPaused || []).forEach((x) => x.play()));
        click = { key: keyNow || '(replaced)', expected: '', reported: null, obscured: true, excused: 'replaced' };
      }
    } else {
      click.via = 'centre';
    }
    clicks.push(click);
  }
  return clicks;
}

test.describe('a click on a board text field targets that field', () => {
  test.use({ viewport: { width: 1920, height: 1120 }, deviceScaleFactor: 1 });

  for (const board of BOARDS) {
    test(board, async ({ page, baseURL, browserName }) => {
      // One budget for both modes: the time a board takes grows with its
      // number of text fields (a tap list or a full menu has hundreds), and
      // WebKit on a busy machine needed more than 90 s for three of them.
      test.setTimeout(240_000);
      // Hermetic: boards fetch Google fonts; nothing here measures glyphs.
      const base = new URL(baseURL!);
      await page.route((u) => u.host !== base.host, (route) => route.abort());
      const clicks = await sweepBoard(page, board, baseURL!, browserName);
      const asserted = clicks.filter((c) => !c.obscured);
      const misses = asserted.filter((c) => c.reported !== c.expected);
      if (process.env.BOARD_TEXT_SWEEP_REPORT) {
        fs.appendFileSync(process.env.BOARD_TEXT_SWEEP_REPORT, JSON.stringify({ board, clicks }) + '\n');
      }
      expect(
        misses.map((m) => m.via === 'visible-words'
          ? `${m.key}: visible words at ` + m.points!.filter((q) => !q.moved && !q.emptyPicture && (!q.reported || !q.accepted.includes(q.reported)))
            .map((q) => `(${q.x},${q.y}) -> ${q.reported ?? '(nothing reported)'} [on top: ${q.top}]`).join(', ')
          : `${m.key} -> ${m.reported ?? '(nothing reported)'}`),
        `${board}: a click on these text fields (the centre, or a visible point of the words when the centre did not answer) targeted another element`,
      ).toEqual([]);
      // Not vacuous: every board in the corpus has visible text fields (the
      // full sweep measured at least one per board), so none clicked means the
      // board never loaded in the frame — a refused frame shows an error page
      // with no fields, and an unconditional zero would pass every test above.
      expect(clicks.length, `${board}: no text field was found to click — did the board load in the frame?`).toBeGreaterThan(0);
      expect(asserted.length, `${board}: every text field was obscured`).toBeGreaterThan(0);
      // The recorder is in the frame, so a click it never saw did not reach the
      // board at all. Judging those by the measured point is what hid a broken
      // recorder in WebKit; name them instead.
      expect(
        asserted.filter((c) => c.judgedBy === 'point').map((c) => c.key),
        `${board}: these clicks never reached the board's window and were judged by a point measured before the press`,
      ).toEqual([]);
    });
  }

  test('the sweep discovers the board corpus', () => {
    // Anchor discovery to the measured floor so a moved tree cannot make
    // every test above vanish and the suite pass empty.
    expect(ALL.length).toBeGreaterThanOrEqual(300);
    for (const pin of [...REGRESSION_PINS, ...VISIBLE_TEXT_PINS]) expect(ALL, `pinned board ${pin} moved`).toContain(pin);
  });
});
