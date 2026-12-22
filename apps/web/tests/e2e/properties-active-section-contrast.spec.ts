/**
 * BUILDER — the selected section in Properties keeps its text readable.
 *
 * Clicking an object's field on the canvas marks the matching Properties
 * section as selected (`[data-field-section].is-active-section` in
 * `src/app/globals.css`) and pulses it for 1.4 s (`.aw-section-flash`,
 * `@keyframes aw-section-pulse`). The tint and the pulse sit BEHIND the
 * section's own text, which keeps its colour: the 10 px "Text" label of a
 * text object measured 4.27 : 1, below the 4.5 : 1 minimum for normal text.
 *
 * Rule checked here: every piece of text inside a selected section reaches at
 * least 4.5 : 1 at rest AND at every moment of the pulse. For one variant of
 * EVERY widget type (tests/e2e/fixtures/properties-widget-types.json, kept
 * equal to the widget registry by `properties-widget-types-fixture.test.ts`),
 * each `[data-field-section]` the Properties panel renders is selected through
 * the app's own path (the `template-edit-field` event a canvas click sends),
 * the pulse animation is PAUSED at its start, middle and end, and the section
 * is measured two ways:
 *   1. axe-core's color-contrast rule on the section;
 *   2. a computation from the painted colours: each text's colour (with its
 *      opacity) over every background layer under it, composited from the
 *      page down, the pulse gradient taken at its darkest stop.
 * Then the pulse class is removed (what the app's 1.4 s timer does) and the
 * section is measured at rest.
 *
 *   E2E_BASE=http://localhost:3100 pnpm exec playwright test -c playwright.sandbox.config.ts \
 *     tests/e2e/properties-active-section-contrast.spec.ts --project=chromium --project=webkit
 */
import { test, expect, type Page, type Route } from '@playwright/test';
import { readFileSync, writeFileSync } from 'fs';
import * as path from 'path';
import { E2E_ORIGIN } from './helpers/e2e-origin';

const SCHOOL_ID = 'e2e-school';
const TEMPLATE_ID = 'e2e-active-section-contrast';
const ORIGIN = E2E_ORIGIN;
const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': ORIGIN,
  'Access-Control-Allow-Credentials': 'true',
  'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
  'Access-Control-Allow-Headers': 'authorization,content-type,x-csrf-token,x-requested-with',
};
const FAKE_USER = { id: 'u1', email: 'e2e@example.com', role: 'SCHOOL_ADMIN', tenantId: SCHOOL_ID, canTriggerPanic: false };

type WidgetRow = { type: string; variant: string | null; config: Record<string, unknown> };
const ALL_WIDGETS: WidgetRow[] = JSON.parse(readFileSync(path.join(__dirname, 'fixtures/properties-widget-types.json'), 'utf8'));
// SWEEP_TYPES=TEXT,IMAGE narrows a local run; CI walks them all.
const ONLY = (process.env.SWEEP_TYPES || '').split(',').filter(Boolean);
const WIDGETS = ONLY.length ? ALL_WIDGETS.filter((w) => ONLY.includes(w.type)) : ALL_WIDGETS;
const AXE_SOURCE = readFileSync(require.resolve('axe-core/axe.min.js', { paths: [require.resolve('@axe-core/playwright')] }), 'utf8');

const zoneId = (type: string) => `zone-${type.toLowerCase()}`;
const zoneName = (type: string) => `Sweep ${type}`;

function templateFor(rows: WidgetRow[]) {
  return {
    id: TEMPLATE_ID,
    name: 'E2E active section contrast',
    tenantId: SCHOOL_ID,
    isSystem: false,
    screenWidth: 1920,
    screenHeight: 1080,
    bgColor: '#ffffff',
    zones: rows.map((w, i) => ({
      id: zoneId(w.type), templateId: TEMPLATE_ID, name: zoneName(w.type), widgetType: w.type,
      x: (i % 10) * 10, y: Math.floor(i / 10) * 10, width: 9, height: 9, zIndex: i + 1, sortOrder: i,
      defaultConfig: w.config, sceneId: null,
    })),
    scenes: [],
  };
}

async function openBuilder(page: Page, rows: WidgetRow[]) {
  const template = templateFor(rows);
  const cors = (route: Route, respond: () => unknown) =>
    route.request().method() === 'OPTIONS'
      ? route.fulfill({ status: 204, headers: CORS_HEADERS, body: '' })
      : respond();
  const okJson = (route: Route, body: unknown, status = 200) =>
    cors(route, () => route.fulfill({ status, contentType: 'application/json', headers: CORS_HEADERS, body: JSON.stringify(body) }));
  const empty = (route: Route) => cors(route, () => route.fulfill({ status: 204, headers: CORS_HEADERS, body: '' }));
  // Anything a widget preview fetches from outside the app answers empty.
  await page.route(/^https?:\/\/(?!localhost|127\.0\.0\.1)[^/]+\/.*/, (route) => route.fulfill({ status: 204, body: '' }));
  await page.route(/http:\/\/api\.invalid\/.*/, empty);
  await page.route('**/api/v1/**', empty);
  await page.route('**/auth/me', (route) => okJson(route, FAKE_USER));
  await page.route('**/tenants', (route) => okJson(route, [{ id: SCHOOL_ID, name: 'E2E School', slug: SCHOOL_ID, vertical: 'K12' }]));
  await page.route('**/tenants/accessible', (route) => okJson(route, [{ id: SCHOOL_ID, name: 'E2E School', slug: SCHOOL_ID }]));
  await page.route(`**/templates/${TEMPLATE_ID}`, (route) => okJson(route, template));
  await page.route(`**/templates/${TEMPLATE_ID}/**`, (route) => okJson(route, template));
  await page.route(`**/templates/${TEMPLATE_ID}/versions**`, (route) => okJson(route, []));
  await page.route('**/templates', (route) => okJson(route, [template]));
  await page.route('**/branding/me', (route) => okJson(route, {}));
  await page.route('**/screens', (route) => okJson(route, []));
  await page.route('**/playlists', (route) => okJson(route, []));
  await page.route('**/assets**', (route) => okJson(route, []));
  await page.addInitScript(() => {
    try { localStorage.setItem('edu_cms_eula_accepted_v1.0', '1'); } catch { /* ignore */ }
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/${SCHOOL_ID}/templates/builder/${TEMPLATE_ID}`, { waitUntil: 'domcontentloaded' });
  await page.locator(`[data-zone-id="${zoneId(rows[0].type)}"]`).first().waitFor({ state: 'attached', timeout: 90_000 });
  await page.addScriptTag({ content: AXE_SOURCE });
}

type Finding = { section: string; moment: string; text: string; ratio: number; fg: string; bg: string; how: 'computed' | 'axe'; size: string };

/**
 * In the page: select every section of the open Properties panel in turn and
 * measure it at the pulse's start, middle and end, then at rest.
 */
async function measureSections(page: Page): Promise<{ sections: number; findings: Finding[]; unmeasured: string[] }> {
  return page.evaluate(async () => {
    type RGBA = [number, number, number, number];
    // Any CSS colour (rgb, oklch, oklab, color-mix results…) as the browser
    // paints it: drawn on a canvas and read back as sRGB with its alpha.
    const probe = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
    const parse = (c: string): RGBA | null => {
      if (!c || c === 'transparent') return [0, 0, 0, 0];
      probe.clearRect(0, 0, 1, 1);
      probe.fillStyle = '#000';
      probe.fillStyle = c;
      if (probe.fillStyle === '#000000' && !/^(#000|#000000|black|rgba?\(0,\s*0,\s*0)/i.test(c.trim())) {
        throw new Error(`colour the canvas cannot paint: ${c}`);
      }
      probe.fillRect(0, 0, 1, 1);
      const d = probe.getImageData(0, 0, 1, 1).data;
      return [d[0], d[1], d[2], d[3] / 255];
    };
    const COLOR_FN = /(?:rgba?|hsla?|oklch|oklab|lab|lch|color)\([^()]*(?:\([^()]*\)[^()]*)*\)|#[0-9a-f]{3,8}\b/gi;
    const over = (top: RGBA, under: RGBA): RGBA => {
      const a = top[3] + under[3] * (1 - top[3]);
      if (a === 0) return [0, 0, 0, 0];
      return [0, 1, 2].map((i) => (top[i] * top[3] + under[i] * under[3] * (1 - top[3])) / a).concat(a) as RGBA;
    };
    const lum = (c: RGBA) => {
      const ch = c.slice(0, 3).map((v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; });
      return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
    };
    const ratio = (a: RGBA, b: RGBA) => { const x = lum(a); const y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
    const fmt = (c: RGBA) => `rgb(${c.slice(0, 3).map((v) => Math.round(v)).join(',')})`;

    // Every background layer under `el`, from the page down to it; a gradient
    // counts at its most opaque stop (the darkest for dark text on light).
    const backdrop = (el: Element): RGBA => {
      const chain: Element[] = [];
      for (let n: Element | null = el; n; n = n.parentElement) chain.unshift(n);
      let bg: RGBA = [255, 255, 255, 1];
      for (const n of chain) {
        const cs = getComputedStyle(n);
        const color = parse(cs.backgroundColor);
        if (color && color[3] > 0) bg = over(color, bg);
        if (cs.backgroundImage && cs.backgroundImage.includes('gradient')) {
          const stops = (cs.backgroundImage.match(COLOR_FN) || []).map((s) => parse(s)!).filter(Boolean);
          if (stops.length) {
            const darkest = stops.reduce((best, s) => (s[3] > best[3] ? s : best));
            bg = over(darkest, bg);
          }
        }
      }
      return bg;
    };
    const opacityOf = (el: Element) => {
      let o = 1;
      for (let n: Element | null = el; n; n = n.parentElement) o *= Number(getComputedStyle(n).opacity || 1);
      return o;
    };
    const visible = (el: Element) => {
      const r = (el as HTMLElement).getBoundingClientRect();
      if (r.width === 0 || r.height === 0) return false;
      const cs = getComputedStyle(el);
      if (cs.visibility === 'hidden' || cs.display === 'none') return false;
      if (el.closest('[aria-hidden="true"], [hidden]')) return false;
      return true;
    };
    const disabled = (el: Element) => !!el.closest(':disabled, [aria-disabled="true"]');

    // Text carriers inside a section: elements with their own non-empty text
    // nodes, and form controls showing a value.
    const carriers = (root: Element): Element[] => {
      const out = new Set<Element>();
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let t = walker.nextNode(); t; t = walker.nextNode()) {
        if (t.textContent && t.textContent.trim() && t.parentElement) out.add(t.parentElement);
      }
      root.querySelectorAll('input:not([type=checkbox]):not([type=radio]):not([type=color]):not([type=range]):not([type=file]):not([type=hidden]), textarea, select').forEach((el) => {
        const v = (el as HTMLInputElement).value;
        if (v && v.trim()) out.add(el);
      });
      return Array.from(out).filter((el) => visible(el) && !disabled(el) && !['SCRIPT', 'STYLE', 'OPTION'].includes(el.tagName));
    };

    const findings: Finding[] = [];
    const unmeasured: string[] = [];
    const measure = async (section: HTMLElement, moment: string) => {
      const key = section.getAttribute('data-field-section') || '?';
      for (const el of carriers(section)) {
        const cs = getComputedStyle(el);
        const fg0 = parse(cs.color);
        if (!fg0) continue;
        const bg = backdrop(el);
        const fg = over([fg0[0], fg0[1], fg0[2], fg0[3] * opacityOf(el)], bg);
        const r = ratio(fg, bg);
        const px = parseFloat(cs.fontSize);
        const bold = Number(cs.fontWeight) >= 700;
        const min = px >= 24 || (bold && px >= 18.66) ? 3 : 4.5;
        if (r < min) {
          const text = (el as HTMLInputElement).value || (el.textContent || '').trim();
          const cls = typeof (el as HTMLElement).className === 'string' ? (el as HTMLElement).className : '';
          findings.push({ section: key, moment, text: `${text.slice(0, 40)}" [${el.tagName.toLowerCase()}.${cls.split(/\s+/).filter((c) => c.startsWith('text-')).join('.')}]`, ratio: Math.round(r * 100) / 100, fg: fmt(fg), bg: fmt(bg), how: 'computed', size: cs.fontSize });
        }
      }
      if (!section.isConnected) { unmeasured.push(`${key} (${moment}): re-rendered before axe ran`); return; }
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const axe = (window as any).axe;
      const res = await axe.run(section, { runOnly: { type: 'rule', values: ['color-contrast'] }, resultTypes: ['violations'] });
      for (const v of res.violations) {
        for (const n of v.nodes) {
          const d = (n.any[0]?.data || {}) as { contrastRatio?: number; fgColor?: string; bgColor?: string; fontSize?: string };
          findings.push({ section: key, moment, text: (n.html || '').replace(/\s+/g, ' ').slice(0, 160), ratio: d.contrastRatio ?? 0, fg: d.fgColor ?? '', bg: d.bgColor ?? '', how: 'axe', size: d.fontSize ?? '' });
        }
      }
    };

    const keys = Array.from(new Set(Array.from(document.querySelectorAll<HTMLElement>('[data-field-section]'))
      .filter(visible).map((el) => el.getAttribute('data-field-section')!).filter(Boolean)));
    let sections = 0;
    for (const key of keys) {
      // The app's own path: what a click on that field on the canvas sends.
      window.dispatchEvent(new CustomEvent('template-edit-field', { detail: { fieldKey: key } }));
      const section = document.querySelector<HTMLElement>(`[data-field-section="${CSS.escape(key)}"]`);
      if (!section || !section.classList.contains('is-active-section')) continue;
      sections += 1;
      const pulse = section.getAnimations().find((a) => (a as CSSAnimation).animationName === 'aw-section-pulse');
      if (section.classList.contains('aw-section-flash')) {
        if (!pulse) throw new Error(`section ${key}: flash class without its pulse animation`);
        const total = Number(pulse.effect?.getComputedTiming().duration) || 1400;
        pulse.pause();
        for (const [moment, t] of [['pulse start', 0], ['pulse middle', total / 2], ['pulse end', total - 1]] as const) {
          pulse.currentTime = t;
          await measure(section, moment);
        }
        pulse.cancel();
        section.classList.remove('aw-section-flash');
      }
      await measure(section, 'at rest');
      section.classList.remove('is-active-section');
    }
    return { sections, findings, unmeasured };
  }) as Promise<{ sections: number; findings: Finding[]; unmeasured: string[] }>;
}

// Shards of SHARD_SIZE widget types, each its own test (and page), so one
// slow engine does not run the whole walk against one timeout.
const SHARD_SIZE = 12;
const SHARDS: WidgetRow[][] = [];
for (let i = 0; i < WIDGETS.length; i += SHARD_SIZE) SHARDS.push(WIDGETS.slice(i, i + SHARD_SIZE));

test.describe('Properties — the selected section keeps every text at 4.5 : 1', () => {
  // axe-core is added as a script; the app's CSP refuses inline scripts.
  test.use({ bypassCSP: true });
  test.setTimeout(900_000);

  for (const [n, shard] of SHARDS.entries()) {
    test(`every section of ${shard[0].type} … ${shard[shard.length - 1].type}, at rest and through the pulse`, async ({ page }, info) => {
      await openBuilder(page, shard);
      const report: string[] = [];
      const failures: string[] = [];
      for (const w of shard) {
        await page.getByRole('tab', { name: 'Layers' }).click();
        await page.getByRole('button', { name: new RegExp(`^${zoneName(w.type)}\\b`) }).first().click();
        await page.getByRole('tab', { name: 'Properties' }).click();
        await expect(page.getByRole('button', { name: new RegExp(`^${zoneName(w.type)}\\b`) }).first()).toHaveCount(0); // Layers is closed
        const { sections, findings, unmeasured } = await measureSections(page);
        for (const u of unmeasured) failures.push(`${w.type} · NOT MEASURED · ${u}`);
        report.push(`${w.type}: ${sections} section(s), ${findings.length} finding(s)`);
        for (const f of findings) failures.push(`${w.type} · ${f.section} · ${f.moment} · ${f.how} ${f.ratio}:1 · ${f.fg} on ${f.bg} · ${f.size} · "${f.text}"`);
      }
      await info.attach('sections', { body: report.join('\n'), contentType: 'text/plain' });
      await info.attach('findings', { body: failures.join('\n') || '(none)', contentType: 'text/plain' });
      if (process.env.CONTRAST_REPORT) writeFileSync(`${process.env.CONTRAST_REPORT}.${info.project.name}.${String(n).padStart(2, '0')}.txt`, `${report.join('\n')}\n\n${failures.join('\n')}\n`);
      // The walk measured something: the text widget's own section is in it.
      if (shard.some((w) => w.type === 'TEXT')) expect(report.find((r) => r.startsWith('TEXT:'))).not.toMatch(/^TEXT: 0 section/);
      expect(failures).toEqual([]);
    });
  }

  test('the walk covers the whole widget list', () => {
    expect(SHARDS.flat().map((w) => w.type)).toEqual(WIDGETS.map((w) => w.type));
    if (!ONLY.length) expect(WIDGETS.length).toBe(ALL_WIDGETS.length);
  });
});
