/**
 * A stand-in for a published Google Slides deck: no test calls Google.
 *
 * It behaves as the real page did on 2026-12-25 (Google's own API sample deck,
 * `/embed?start=true&loop=true&delayms=…`, Chromium and WebKit):
 *   - its own script changes the slides, as `start`, `loop` and `delayms` say;
 *   - in a frame without an origin of its own (`sandbox` without
 *     `allow-same-origin`) it never gets past the first slide, because Google
 *     refuses that frame the pictures and the page says so;
 *   - without its scripts it is the first slide and a line about JavaScript;
 *   - `rm=minimal` leaves out the bar with the controls.
 *
 * The three slides are plain colours that nothing else on a screen has, so a
 * test reads the slide from the picture: a frame that is there but not seen
 * does not count as shown, and an alert that covers it can be proven.
 */
import { expect, type Page } from '@playwright/test';
import { rewriteProxiedHtml } from '../../../../api/src/proxy/proxy-html';
import { ok } from './mock-player';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { PNG } = require('pngjs') as { PNG: { sync: { read(data: Buffer): { width: number; height: number; data: Buffer } } } };

const SLIDES = [[255, 0, 200], [0, 200, 255], [200, 255, 0]];
const css = (rgb: number[]) => `rgb(${rgb.join(', ')})`;

const DECK_PAGE = `<!doctype html>
<html><head><meta charset="utf-8"><title>Stand-in deck - Google Slides</title><style>
  html, body { margin: 0; height: 100%; background: #000; }
  #slide { position: absolute; top: 0; left: 0; width: 100%; height: 100%; background: ${css(SLIDES[0])}; }
  #bar { position: absolute; bottom: 0; left: 0; width: 100%; height: 29px; background: #777; }
</style></head><body>
<div id="slide"></div><div id="bar"></div>
<noscript><p>JavaScript isn't enabled in your browser, so this file can't be opened. Enable and reload.</p></noscript>
<script>
  (function () {
    var colours = ${JSON.stringify(SLIDES.map(css))}, set = new URLSearchParams(location.search), n = 0;
    var slide = document.getElementById('slide');
    if (set.get('rm') === 'minimal') document.getElementById('bar').remove();
    try { window.localStorage.length; } catch (e) { slide.textContent = "Parts of this slide didn't load."; return; }
    if (set.get('start') !== 'true') return;
    setInterval(function () {
      if (n < colours.length - 1) n++; else if (set.get('loop') === 'true') n = 0; else return;
      slide.style.background = colours[n];
    }, Number(set.get('delayms')) || 3000);
  })();
</script></body></html>`;

/** shared: anyone may see it. private: Google asks for an account. no-frames: Google refuses to be framed. blocked: this network does not reach Google. */
export type Google = 'shared' | 'private' | 'no-frames' | 'blocked';

/** What our site check answers for it (apps/api/src/proxy/site-check.ts; `private` is a deck that is not published). */
function siteCheck(now: Google, url: string) {
  const page = { ok: true, url, finalUrl: url, status: 200, name: 'Stand-in deck', iconUrl: null, embed: 'ok', reason: null, contentType: 'text/html; charset=utf-8' };
  if (now === 'private') return { ...page, ok: false, status: 401, name: 'docs.google.com', embed: 'unreachable', reason: 'http-status' };
  if (now === 'no-frames') return { ...page, embed: 'blocked', reason: 'x-frame-options' };
  return page;
}

/**
 * Answers for Google, for our site check, and for the copy of a page our proxy
 * makes (with the API's own code). `google.now` may change during a test.
 * Call it after the page's other mocks: the route added last wins.
 */
export async function mockGoogle(page: Page, now: Google = 'shared') {
  const google = { now, asked: [] as string[], checks: 0 };
  const still = await rewriteProxiedHtml(DECK_PAGE, { baseUrl: 'https://docs.google.com/', interactive: false, promoteLazy: true });
  await page.route(/^https:\/\/([\w-]+\.)*google\.com\//, (route) => {
    google.asked.push(route.request().url());
    if (google.now === 'blocked') return route.abort('connectionrefused');
    if (google.now === 'private') return route.fulfill({ status: 401, contentType: 'text/html', body: '<!doctype html><p>Sign in</p>' });
    return route.fulfill({
      status: 200, contentType: 'text/html; charset=utf-8', body: DECK_PAGE,
      headers: google.now === 'no-frames' ? { 'X-Frame-Options': 'SAMEORIGIN' } : {},
    });
  });
  await page.route('**/api/v1/proxy/web?*', (route) => route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: still.html }));
  await page.route('**/api/v1/proxy/site-check', (route) => {
    google.checks++;
    return ok(route, siteCheck(google.now, route.request().postDataJSON().url));
  });
  return google;
}

const slideOf = (d: Buffer, i: number) => 1 + SLIDES.findIndex((c) => c.every((v, k) => Math.abs(d[i + k] - v) <= 8));

/** The slide seen at a point of the page: 1, 2 or 3, or 0 when it is not the deck. */
export async function slideAt(page: Page, x: number, y: number): Promise<number> {
  const s = PNG.sync.read(await page.screenshot({ clip: { x: Math.round(x) - 1, y: Math.round(y) - 1, width: 3, height: 3 } }));
  return slideOf(s.data, (Math.floor(s.height / 2) * s.width + Math.floor(s.width / 2)) * 4);
}

/** The deck is seen at this point and goes through its slides: 2, 3, back to 1. */
export async function expectDeckPlays(page: Page, [x, y]: readonly [number, number], where: string) {
  for (const n of [2, 3, 1]) {
    await expect.poll(() => slideAt(page, x, y), { message: `${where}: slide ${n} is on the glass`, timeout: 20_000, intervals: [100] }).toBe(n);
  }
}

/** How many pixels of the page, or of a part of it, show the deck. */
export async function deckPixels(page: Page, clip?: { x: number; y: number; width: number; height: number }): Promise<number> {
  const { data } = PNG.sync.read(await page.screenshot(clip ? { clip } : {}));
  let n = 0;
  for (let i = 0; i < data.length; i += 4) if (slideOf(data, i)) n++;
  return n;
}
