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
 * How this proves it: each board is loaded the way the builder loads it — a
 * `sandbox="allow-scripts"` iframe whose parent arms `educms-edit-mode` — and
 * the CENTRE of every visible text field is clicked with the real mouse. The
 * `educms-field-click` the board posts to its parent must name the innermost
 * editable element of the element the click was dispatched to: the field
 * itself, or a field nested in it. A point another element is painted over (a
 * scrolling ticker over its tag) is recorded as obscured, not asserted: that
 * click genuinely lands elsewhere.
 *
 * Fast by default: the boards that regressed plus the first board of every
 * board family (families are discovered off disk, so a new vertical is swept
 * automatically). `BOARD_TEXT_SWEEP=all` clicks every field on every board —
 * the full sweep that found the affected boards. Runs in Chromium and WebKit.
 */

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
  return [...new Set([...REGRESSION_PINS.filter((b) => all.includes(b)), ...firstOfFamily.values()])];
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

type Click = { key: string; expected: string; reported: string | null; obscured: boolean; judgedBy?: 'target' | 'point' };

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
        body: withFirstScript(await response.text(), `<script>(${installRecorder.toString()})();</script>`),
      });
    });
  } else {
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
    if (click) clicks.push(click);
  }
  return clicks;
}

test.describe('a click on a board text field targets that field', () => {
  test.use({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });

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
        misses.map((m) => `${m.key} -> ${m.reported ?? '(nothing reported)'}`),
        `${board}: a click on the centre of these text fields targeted another element`,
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
    for (const pin of REGRESSION_PINS) expect(ALL, `pinned board ${pin} moved`).toContain(pin);
  });
});
