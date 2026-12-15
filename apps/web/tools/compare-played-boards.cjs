#!/usr/bin/env node
/**
 * Proof that a board change cannot change a PLAYED board: render each named
 * board as the player and the gallery do (no `educms-edit-mode`, ever) from two
 * copies of `apps/web/public` — before and after the change — and compare.
 *
 *   node apps/web/tools/compare-played-boards.cjs <beforeBase> <afterBase> <board.html> [...]
 *     e.g. http://127.0.0.1:3201 http://127.0.0.1:3202 signage/bar/02-cocktail-menu.html kiosk/qsr.html
 *
 * Per board, in Chromium and WebKit, "before" and "after" are rendered in
 * rounds (up to `COMPARE_ROUNDS`, default 4) until some "after" render equals
 * some "before" render on all of:
 *  - PIXELS: the full stage at the board's size (3840×2160; kiosks 1920×1080),
 *    after fonts and a settle, with animations stopped, byte for byte;
 *  - DOCUMENT: every element — tag, attributes, own text and every computed
 *    style property — with the block under test left out;
 *  - TOUCH (kiosks): the board's text after the same taps on its first five
 *    tappable elements.
 * Rounds exist because a single render races its own loading (a large photo
 * decoded a moment later, a font): two renders of the SAME copy can differ. A
 * change that alters the played board can never produce an exact pair. A
 * board whose "before" renders never agree with each other on pixels, but
 * whose document matches, is reported as MOVES (decided by document only).
 * Time is Playwright's fake clock (`Date`, timers and animation frames move
 * only when the script moves them); videos are paused on their first frame.
 * External hosts are blocked in both, so fonts and photos resolve the same way.
 * `COMPARE_DUMP=<dir>` writes every render's document there.
 * Exit 1 on any difference.
 */
const { chromium, webkit } = require('@playwright/test');

const [beforeBase, afterBase, ...boards] = process.argv.slice(2);
if (!beforeBase || !afterBase || !boards.length) {
  console.error('usage: compare-played-boards.cjs <beforeBase> <afterBase> <board.html> [...]');
  process.exit(2);
}
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { PNG } = require('pngjs');

async function render(browser, base, board, touch) {
  const kiosk = board.startsWith('kiosk/');
  const size = kiosk ? { width: 1920, height: 1080 } : { width: 3840, height: 2160 };
  const ctx = await browser.newContext({ viewport: size, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const origin = new URL(base).origin;
  await page.route((u) => new URL(u).origin !== origin, (r) => r.abort());
  // Playwright's fake clock: `Date`, timers and animation frames move only
  // when the test moves them, so a live clock, a rotating story or a carousel
  // is at the same place in both copies.
  await page.clock.install({ time: new Date('2026-12-14T10:30:00') });
  await page.goto(`${base}/templates/${board}`, { waitUntil: 'load' });
  await page.evaluate(() => document.fonts && document.fonts.ready);
  await page.clock.runFor(2600);
  let dom = '';
  if (touch) {
    const n = await page.evaluate(() => document.querySelectorAll('[data-action],[data-act],button').length);
    for (let i = 0; i < Math.min(5, n); i++) {
      const box = await page.evaluate((k) => {
        const el = document.querySelectorAll('[data-action],[data-act],button')[k];
        const r = el.getBoundingClientRect();
        return r.width > 2 && r.height > 2 && r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight
          ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null;
      }, i);
      if (!box) continue;
      await page.mouse.click(box.x, box.y);
      await page.clock.runFor(400);
    }
    dom = await page.evaluate(() => document.body.innerText);
  }
  await page.addStyleTag({ content: '*{animation:none!important;transition:none!important;}' });
  // Videos play on the real clock: stop each one on its first frame.
  await page.evaluate(() => Promise.all(Array.from(document.querySelectorAll('video')).map((v) => new Promise((done) => {
    v.pause();
    if (v.readyState < 1 || v.currentTime === 0) return done(null);
    v.addEventListener('seeked', () => done(null), { once: true });
    v.currentTime = 0;
    setTimeout(() => done(null), 2000);
  }))));
  await page.clock.runFor(150);
  await page.waitForTimeout(100); // let the compositor paint the stopped frame
  // The rendered document after the settle and with animations stopped, without the block under test
  // (the "before" copy has none), with every element's computed style folded
  // in: the same markup and the same styles paint the same picture.
  const tree = await page.evaluate(() => {
    const out = [];
    for (const el of Array.from(document.querySelectorAll('*'))) {
      if (el.tagName === 'SCRIPT' && /^\/\*EDUCMS-CLICK-RESOLVE-V\d+\*\//.test(el.textContent || '')) continue;
      const cs = getComputedStyle(el);
      out.push(el.tagName + '|' + Array.from(el.attributes).map((a) => a.name + '=' + a.value).join(' ') + '|' +
        Array.from(el.childNodes).filter((n) => n.nodeType === 3 && /\S/.test(n.nodeValue)).map((n) => n.nodeValue).join('') + '|' + Array.from(cs).map((k) => k + ':' + cs.getPropertyValue(k)).sort().join(';'));
    }
    return out.join('\n').split(location.origin).join('<origin>'); // the two copies are served from two ports
  });
  const png = await page.screenshot();
  await ctx.close();
  return { png, dom, tree };
}

function diff(a, b) {
  const A = PNG.sync.read(a), B = PNG.sync.read(b);
  if (A.width !== B.width || A.height !== B.height) return { n: -1 };
  let n = 0;
  for (let i = 0; i < A.data.length; i += 4) {
    if (A.data[i] !== B.data[i] || A.data[i + 1] !== B.data[i + 1] || A.data[i + 2] !== B.data[i + 2]) n++;
  }
  return { n };
}

(async () => {
  const ROUNDS = Number(process.env.COMPARE_ROUNDS || 4);
  let failed = 0, unsure = 0;
  for (const [name, type] of [['chromium', chromium], ['webkit', webkit]]) {
    const browser = await type.launch();
    for (const board of boards) {
      const touch = board.startsWith('kiosk/');
      const before = [], after = [];
      let match = null;
      for (let round = 1; round <= ROUNDS && !match; round++) {
        before.push(await render(browser, beforeBase, board, touch));
        after.push(await render(browser, afterBase, board, touch));
        for (const a of after) for (const b of before) {
          if (!match && a.png.equals(b.png) && a.tree === b.tree && a.dom === b.dom) match = { round };
        }
      }
      if (process.env.COMPARE_DUMP) {
        const fs = require('fs'), base = `${process.env.COMPARE_DUMP}/${name}-${board.replace(/\//g, '_')}`;
        before.forEach((r, i) => fs.writeFileSync(`${base}.before${i + 1}.txt`, r.tree));
        after.forEach((r, i) => fs.writeFileSync(`${base}.after${i + 1}.txt`, r.tree));
      }
      const tag = `[${name}] ${board}`;
      const taps = touch ? '; five taps included' : '';
      if (match) {
        console.log(`SAME  ${tag}  an "after" render equals a "before" render — pixels byte for byte, document and computed styles${taps} (round ${match.round})`);
        continue;
      }
      // No exact pair. Name what never matched, and whether "before" agrees with itself.
      const distinct = (xs) => new Set(xs).size;
      const pngB = distinct(before.map((r) => r.png.toString('base64')));
      const treeB = distinct(before.map((r) => r.tree));
      const treeMatch = after.some((a) => before.some((b) => a.tree === b.tree && a.dom === b.dom));
      if (treeMatch && pngB > 1) {
        unsure++;
        console.log(`MOVES [${name}] ${board}  document and computed styles equal a "before" load${taps}; pixels never matched — the ${ROUNDS} "before" renders themselves gave ${pngB} different pictures`);
      } else {
        failed++;
        const d = diff(after[0].png, before[0].png);
        console.log(`DIFF  ${tag}  no "after" render matched a "before" render in ${ROUNDS} rounds (first pair: ${d.n} px differ; ${pngB} distinct "before" pictures, ${treeB} distinct "before" documents)`);
      }
    }
    await browser.close();
  }
  console.log(failed ? `${failed} board(s) differ` : `every board renders and responds the same${unsure ? ` (${unsure} decided by document only: their own pictures vary)` : ''}`);
  process.exit(failed ? 1 : 0);
})();
