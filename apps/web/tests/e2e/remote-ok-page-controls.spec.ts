/**
 * The remote's OK on web pages, in a real browser, with the EXACT shim source.
 *
 * Owner (2026-12-14): a web page on a screen showed a "Get the app / No
 * thanks" prompt; the remote moved the focus ring onto "No thanks", "but
 * when you click OK, nothing ever happens." That control is a
 * `span[role=button][tabindex=0]` with keypress and touch listeners and no
 * click listener. The shims cancelled the OK keydown (so the browser never
 * generated the keypress) and called `el.click()` (which that control
 * ignores).
 *
 * Two shims share one OK core (`vosOk`):
 *   - apk:   the native web overlay's shim, extracted at test time from
 *            apps/player/app/src/main/java/com/educms/player/SpatialNavigation.kt
 *            (the raw string `SHIM_JS`) and evaluated after load, as
 *            `evaluateJavascript` does after onPageFinished;
 *   - proxy: the web player's proxied-page shim, `buildSpatialNavShim` from
 *            apps/api/src/proxy/spatial-nav-shim.ts, placed in <head> as the
 *            proxy does, then armed the way a display surface arms it.
 *
 * Key forms:
 *   - keyboard:   page.keyboard.press — trusted keydown, keypress, keyup (both
 *                 engines);
 *   - dpad:       Chromium CDP keyDown with key "Enter", windowsVirtualKeyCode
 *                 13, nativeVirtualKeyCode 23 and text "\r" — what WebView 95
 *                 makes of KEYCODE_DPAD_CENTER (keydown, then a keypress);
 *   - dpad-raw:   the same as a rawKeyDown — a trusted keydown with NO keypress;
 *   - oem-23:     rawKeyDown, key "Unidentified", keyCode 23 — an OEM WebView
 *                 leaking the Android key code, no keypress;
 *   - forwarded:  (proxy only) the OK forwarded by the parent page as the
 *                 `activate` command — no key event reaches the frame.
 * The CDP forms are Chromium-only: WebKit has no raw key API, and every
 * target engine is Chromium.
 *
 * Each fixture asserts EXACTLY one activation (select and text fields: the
 * shim adds nothing and cancels nothing). Self-contained: every request is
 * served by page.route; the Next server is not used.
 */
import { test, expect, type Frame, type Page } from '@playwright/test';
import * as fs from 'fs';
import * as path from 'path';
import { buildSpatialNavShim } from '../../../api/src/proxy/spatial-nav-shim';

const ORIGIN = 'https://site.example.test';

// ── the exact APK shim source ─────────────────────────────────────────────
const KT_PATH = path.resolve(__dirname, '../../../player/app/src/main/java/com/educms/player/SpatialNavigation.kt');
const KT = fs.readFileSync(KT_PATH, 'utf8');

function trimIndent(raw: string): string {
  const lines = raw.split('\n');
  while (lines.length && !lines[0].trim()) lines.shift();
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  const indents = lines.filter((l) => l.trim()).map((l) => l.length - l.trimStart().length);
  const min = indents.length ? Math.min(...indents) : 0;
  return lines.map((l) => l.slice(Math.min(min, l.length - l.trimStart().length))).join('\n');
}

const KT_MATCH = KT.match(/val SHIM_JS = """([\s\S]*?)"""\.trimIndent\(\)/);
if (!KT_MATCH) throw new Error('SHIM_JS raw string not found in SpatialNavigation.kt');
const APK_SHIM = trimIndent(KT_MATCH[1]);
const FIT_ON = (KT.match(/FIT_ON_TOKEN = "([^"]+)"/) || [])[1];
const FIT_OFF = (KT.match(/FIT_OFF_TOKEN = "([^"]+)"/) || [])[1];
/** `SpatialNavigation.script(fitEnabled = false)`. */
const APK_SHIM_FIT_OFF = FIT_ON && FIT_OFF ? APK_SHIM.replace(FIT_ON, FIT_OFF) : APK_SHIM;

// ── the exact proxy shim source ───────────────────────────────────────────
const PROXY_SHIM_TAG = buildSpatialNavShim([ORIGIN]);

type Shim = 'apk' | 'proxy';
type Variant = 'keyboard' | 'dpad' | 'dpad-raw' | 'oem-23' | 'forwarded';

/** Records what the page saw. Registered before any shim, in <head>. */
const RECORDER = `
window.__acts = [];
window.__synth = [];
window.__submits = 0;
window.__lastDown = null;
document.addEventListener('keydown', function (e) { if (e.isTrusted) window.__lastDown = e; }, true);
['keydown', 'keypress', 'keyup', 'click'].forEach(function (t) {
  document.addEventListener(t, function (e) {
    if (!e.isTrusted && e.target && e.target.id) window.__synth.push(e.target.id + ':' + t);
  }, true);
});
`;

const CONTROLS = `
<div id="prompt"><p>Get the app</p>
  <span id="usetheapp" role="button" tabindex="0">Use the app</span>
  <span id="google" role="button" tabindex="0">No thanks</span>
</div>
<div id="clickonly" tabindex="0">Click-only</div>
<div id="both" role="button" tabindex="0">Both <span id="both-count">0</span></div>
<button id="btn" type="button">Native button</button>
<a id="link" href="#done">A link</a>
<form id="form"><label><input id="cb" type="checkbox"> Check</label><button id="submit" type="submit">Send</button></form>
<select id="sel"><option>One</option><option>Two</option></select>
<input id="txt" type="text">
<script>
  function act(n) { window.__acts.push(n); }
  var g = document.getElementById('google');
  // Google's control: keypress (and touch) only, no click or mouse listener.
  g.addEventListener('keypress', function (e) {
    if ((e.keyCode || e.which) === 13) { act('google'); document.getElementById('prompt').style.display = 'none'; }
  });
  g.addEventListener('touchend', function () { act('google'); });
  document.getElementById('clickonly').addEventListener('click', function () { act('clickonly'); });
  // The common accessible-component pattern: click AND an Enter keydown
  // handler, both running the action, no preventDefault.
  var both = document.getElementById('both'), n = 0;
  function bothAct(src) { n++; document.getElementById('both-count').textContent = String(n); act('both:' + src); }
  both.addEventListener('click', function () { bothAct('click'); });
  both.addEventListener('keydown', function (e) { if (e.key === 'Enter') bothAct('keydown'); });
  document.getElementById('btn').addEventListener('click', function () { act('btn'); });
  document.getElementById('link').addEventListener('click', function () { act('link'); });
  document.getElementById('cb').addEventListener('change', function () { act('cb'); });
  document.getElementById('form').addEventListener('submit', function (e) { e.preventDefault(); window.__submits++; });
  document.getElementById('sel').addEventListener('change', function () { act('sel'); });
</script>`;

function page(head: string, body: string): string {
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<script>${RECORDER}</script>${head}</head><body>${body}</body></html>`;
}

/** The parent page a display surface puts around a proxied page. */
const PARENT = `<!doctype html><html><head><meta charset="utf-8"></head>
<body style="margin:0"><iframe id="pf" src="/fixture" style="border:0;width:100%;height:700px;display:block"></iframe></body></html>`;

/**
 * Opens the fixture with the shim and returns the frame the fixture lives in:
 * the page itself for the APK shim; for the proxy shim a child iframe, armed
 * by its parent exactly as a display surface arms it.
 */
async function open(
  p: Page,
  shim: Shim,
  body: string,
  opts: { fitOff?: boolean; extra?: Record<string, string> } = {},
): Promise<Frame> {
  const routes: Record<string, string> =
    shim === 'proxy'
      ? { '/': PARENT, '/fixture': page(PROXY_SHIM_TAG, body), ...(opts.extra || {}) }
      : { '/': page('', body), ...(opts.extra || {}) };
  await p.route(`${ORIGIN}/**`, (route) => {
    const u = new URL(route.request().url());
    const html = routes[u.pathname];
    if (html === undefined) return route.fulfill({ status: 404, body: '' });
    return route.fulfill({ status: 200, contentType: 'text/html', body: html });
  });
  await p.goto(`${ORIGIN}/`);
  if (shim === 'apk') {
    await p.evaluate(opts.fitOff ? APK_SHIM_FIT_OFF : APK_SHIM);
    return p.mainFrame();
  }
  await p.waitForFunction(() => {
    const f = document.getElementById('pf') as HTMLIFrameElement | null;
    return !!(f && f.contentDocument && f.contentDocument.readyState === 'complete');
  });
  await p.evaluate(() => {
    const w = (document.getElementById('pf') as HTMLIFrameElement).contentWindow!;
    w.postMessage({ vosnav: 'vosnav/1', cmd: 'arm' }, '*');
  });
  await p.waitForTimeout(150);
  const frame = p.frames().find((f) => f.url().endsWith('/fixture'));
  if (!frame) throw new Error('fixture frame not found');
  return frame;
}

async function press(p: Page, variant: Variant) {
  if (variant === 'keyboard') {
    await p.keyboard.press('Enter');
    return;
  }
  if (variant === 'forwarded') {
    // The parent forwards the remote's OK as the `activate` command.
    await p.evaluate(() => {
      const w = (document.getElementById('pf') as HTMLIFrameElement).contentWindow!;
      w.postMessage({ vosnav: 'vosnav/1', cmd: 'activate' }, '*');
    });
    return;
  }
  const cdp = await p.context().newCDPSession(p);
  const base =
    variant === 'oem-23'
      ? { key: 'Unidentified', code: '', windowsVirtualKeyCode: 23, nativeVirtualKeyCode: 23 }
      : { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 23 };
  if (variant === 'dpad') {
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', ...base, text: '\r', unmodifiedText: '\r' });
  } else {
    await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...base });
  }
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
  await cdp.detach();
}

async function state(p: Frame) {
  return p.evaluate(() => {
    const w = window as unknown as {
      __acts: string[];
      __synth: string[];
      __submits: number;
      __lastDown: KeyboardEvent | null;
    };
    return {
      acts: w.__acts.slice(),
      synth: w.__synth.slice(),
      submits: w.__submits,
      downPrevented: w.__lastDown ? w.__lastDown.defaultPrevented : null,
      checked: (document.getElementById('cb') as HTMLInputElement | null)?.checked ?? null,
      txt: (document.getElementById('txt') as HTMLInputElement | null)?.value ?? null,
      promptHidden: (document.getElementById('prompt') as HTMLElement | null)?.style.display === 'none',
    };
  });
}

const VARIANTS: Variant[] = ['keyboard', 'dpad', 'dpad-raw', 'oem-23', 'forwarded'];
const SHIMS: Shim[] = ['apk', 'proxy'];

for (const shim of SHIMS) {
  for (const variant of VARIANTS) {
    if (variant === 'forwarded' && shim === 'apk') continue;
    test.describe(`${shim} shim · OK as ${variant}`, () => {
      test.beforeEach(({ browserName }) => {
        test.skip(
          browserName !== 'chromium' && (variant === 'dpad' || variant === 'dpad-raw' || variant === 'oem-23'),
          'raw key forms need the Chromium protocol',
        );
      });

      const cases: Array<{ id: string; expectActs: (acts: string[]) => void; extra?: (s: Awaited<ReturnType<typeof state>>) => void }> = [
        {
          id: 'google',
          expectActs: (a) => expect(a).toEqual(['google']),
          extra: (s) => expect(s.promptHidden).toBe(true),
        },
        { id: 'clickonly', expectActs: (a) => expect(a).toEqual(['clickonly']) },
        { id: 'both', expectActs: (a) => expect(a.length).toBe(1) },
        { id: 'btn', expectActs: (a) => expect(a).toEqual(['btn']) },
        { id: 'link', expectActs: (a) => expect(a).toEqual(['link']) },
        {
          id: 'cb',
          expectActs: (a) => expect(a).toEqual(['cb']),
          extra: (s) => {
            expect(s.checked).toBe(true);
            expect(s.submits).toBe(0);
          },
        },
      ];

      for (const c of cases) {
        test(`${c.id}: exactly one activation`, async ({ page: p }) => {
          const f = await open(p, shim, CONTROLS);
          await f.focus(`#${c.id}`);
          await press(p, variant);
          await p.waitForTimeout(400);
          const s = await state(f);
          c.expectActs(s.acts);
          if (c.extra) c.extra(s);
        });
      }

      test('select: left to the browser — nothing added, nothing cancelled', async ({ page: p }) => {
        const f = await open(p, shim, CONTROLS);
        await f.focus('#sel');
        await press(p, variant);
        await p.waitForTimeout(400);
        const s = await state(f);
        expect(s.synth.filter((x) => x.indexOf('sel:') === 0)).toEqual([]);
        if (variant !== 'forwarded') expect(s.downPrevented).toBe(false);
      });

      test('text input: OK and typing are untouched', async ({ page: p }) => {
        const f = await open(p, shim, CONTROLS);
        await f.focus('#txt');
        await press(p, variant);
        await p.waitForTimeout(400);
        const s = await state(f);
        expect(s.synth.filter((x) => x.indexOf('txt:') === 0)).toEqual([]);
        expect(s.acts).toEqual([]);
        if (variant !== 'forwarded') expect(s.downPrevented).toBe(false);
        await p.keyboard.type('abc');
        expect((await state(f)).txt).toBe('abc');
      });
    });
  }
}

test.describe('the OK core ignores keys the page made up', () => {
  for (const shim of SHIMS) {
    test(`${shim}: a page-dispatched Enter keydown activates nothing`, async ({ page: p }) => {
      const f = await open(p, shim, CONTROLS);
      await f.focus('#clickonly');
      await f.evaluate(() => {
        const el = document.getElementById('clickonly')!;
        el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
        el.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', bubbles: true, cancelable: true }));
      });
      await p.waitForTimeout(1000);
      expect((await state(f)).acts).toEqual([]);
    });
  }
});

// ── D-pad scroll (native overlay) ─────────────────────────────────────────
const TOOLBAR_AND_SCROLLER = `
<style>html,body{margin:0;height:100%;overflow:hidden} #bar{height:50px}
#sc{position:absolute;top:50px;bottom:0;left:0;width:100%;overflow:auto}</style>
<div id="bar"><button id="menu" type="button">Menu</button></div>
<div id="sc"><div style="height:4000px;background:linear-gradient(#fff,#888)">rows</div></div>`;

const SHEET_FRAME_DOC = `<!doctype html><html><head><style>html,body{margin:0;height:100%;overflow:hidden}
#grid{position:absolute;top:0;bottom:0;left:0;width:100%;overflow:auto}</style></head>
<body><div id="grid"><div style="height:5000px;width:6000px">cells</div></div></body></html>`;
// 6000 px wide: more than twice the screen, so the fit leaves it alone and
// the D-pad has something to scroll sideways.

const TOP_WITH_SHEET_FRAME = `
<style>html,body{margin:0;height:100%;overflow:hidden} iframe{border:0;width:100%;height:100%;display:block}</style>
<iframe id="f" src="/sheet.html"></iframe>`;

test.describe('apk shim · D-pad with no target in that direction scrolls', () => {
  test('the page scroller beside the toolbar', async ({ page: p }) => {
    await open(p, 'apk', TOOLBAR_AND_SCROLLER);
    await p.focus('#menu');
    await p.keyboard.press('ArrowDown');
    await expect
      .poll(() => p.evaluate(() => document.getElementById('sc')!.scrollTop), { timeout: 3000 })
      .toBeGreaterThan(100);
    // and back up
    await p.keyboard.press('ArrowUp');
    await expect
      .poll(() => p.evaluate(() => document.getElementById('sc')!.scrollTop), { timeout: 3000 })
      .toBeLessThan(100);
  });

  test('a scroller inside a same-origin iframe (a sheet viewport)', async ({ page: p }) => {
    await open(p, 'apk', TOP_WITH_SHEET_FRAME, { extra: { '/sheet.html': SHEET_FRAME_DOC } });
    await p.waitForFunction(() => {
      const f = document.getElementById('f') as HTMLIFrameElement;
      return !!(f.contentDocument && f.contentDocument.getElementById('grid'));
    });
    const grid = () =>
      p.evaluate(() => {
        const g = (document.getElementById('f') as HTMLIFrameElement).contentDocument!.getElementById('grid')!;
        return { top: g.scrollTop, left: g.scrollLeft };
      });
    await p.keyboard.press('ArrowDown');
    await expect.poll(async () => (await grid()).top, { timeout: 3000 }).toBeGreaterThan(100);
    await p.keyboard.press('ArrowRight');
    await expect.poll(async () => (await grid()).left, { timeout: 3000 }).toBeGreaterThan(100);
  });
});

// ── fit to width (native overlay) ─────────────────────────────────────────
const WIDE_TABLE = `<style>body{margin:0} table{border-collapse:collapse}</style>
<table style="width:1234px"><tr><td>wide</td><td>sheet</td></tr></table><p>Text</p>`;
const WIDE_TABLE_IN_SCROLLER = `<style>body{margin:0} #wrap{width:100%;overflow-x:auto}</style>
<div id="wrap"><table style="width:1234px;border-collapse:collapse"><tr><td>wide</td></tr></table></div><p>Text</p>`;
const FITS = `<style>body{margin:0}</style><p style="max-width:600px">A page that fits.</p>`;

async function fitResult(p: Page) {
  await p.waitForFunction(() => {
    const f = (window as unknown as { __vosFit?: { passes: number } }).__vosFit;
    return !!f && f.passes >= 2;
  }, undefined, { timeout: 5000 });
  return p.evaluate(() => ({
    scale: (window as unknown as { __vosFit: { scale: number } }).__vosFit.scale,
    zoom: document.documentElement.style.zoom,
    viewport: document.documentElement.clientWidth,
  }));
}

test.describe('apk shim · a page wider than the screen fits its width', () => {
  test.use({ viewport: { width: 960, height: 540 } });

  test('a 1234-px table on a 960-px screen: 960/1234 ≈ 0.78', async ({ page: p }) => {
    await open(p, 'apk', WIDE_TABLE);
    const r = await fitResult(p);
    expect(r.scale).toBeGreaterThan(0.76);
    expect(r.scale).toBeLessThan(0.79);
    expect(Math.abs(r.scale - 960 / 1234)).toBeLessThan(0.012);
    expect(r.zoom).not.toBe('');
  });

  test('the same table inside a horizontal scroller', async ({ page: p }) => {
    await open(p, 'apk', WIDE_TABLE_IN_SCROLLER);
    const r = await fitResult(p);
    expect(Math.abs(r.scale - 960 / 1234)).toBeLessThan(0.012);
  });

  test('a wide sheet inside a same-origin iframe is fitted inside that frame', async ({ page: p }) => {
    const sheet = `<!doctype html><html><head><style>body{margin:0} #grid{width:100%;overflow-x:auto}</style></head>
<body><div id="grid"><table style="width:1234px;border-collapse:collapse"><tr><td>cells</td></tr></table></div></body></html>`;
    const top = `<style>body{margin:0} iframe{border:0;width:100%;height:500px;display:block}</style><iframe id="f" src="/sheet.html"></iframe>`;
    await open(p, 'apk', top, { extra: { '/sheet.html': sheet } });
    await fitResult(p);
    const frames = await p.evaluate(() => (window as unknown as { __vosFit: { frames: number[] } }).__vosFit.frames);
    expect(frames.length).toBe(1);
    expect(Math.abs(frames[0] - 960 / 1234)).toBeLessThan(0.012);
  });

  test('a page that fits: no change', async ({ page: p }) => {
    await open(p, 'apk', FITS);
    const r = await fitResult(p);
    expect(r.scale).toBe(1);
    expect(r.zoom).toBe('');
  });

  test('kill switch: display.webpageFit false leaves the page exactly as before', async ({ page: p }) => {
    await open(p, 'apk', WIDE_TABLE, { fitOff: true });
    await p.waitForTimeout(1500);
    const r = await p.evaluate(() => ({
      fit: (window as unknown as { __vosFit?: unknown }).__vosFit,
      zoom: document.documentElement.style.zoom,
    }));
    expect(r.fit).toBeUndefined();
    expect(r.zoom).toBe('');
  });
});
