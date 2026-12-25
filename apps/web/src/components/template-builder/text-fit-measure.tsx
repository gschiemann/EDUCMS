/**
 * Measures whether a text widget's text fits its box (owner-reported bug,
 * 2026-12-12). Loaded only while the Review tab is open (TextFitFindings).
 *
 * Each checked widget is drawn, one at a time, in a hidden box the size it has
 * ON THE SCREEN (zone percent × the template's design pixels), with the same
 * component the player draws (WidgetPreview → TextWidget) and the same
 * operator style rules (buildZoneStyleCss, the player's flavour). The editor's
 * zoom plays no part. After the fonts the page knows about have loaded, every
 * line box of every text node (Range rects) is checked against every box that
 * clips it, up to the widget's own box: a line drawn partly or wholly outside
 * is cut off. No estimate from character counts.
 *
 * The corrections are measured the same way: the largest whole-pixel text
 * size that fits, and the smallest box that fits (taller first; wider only if
 * the full screen height is not enough).
 */
import React from 'react';
import type { Zone } from './types';
import { buildZoneStyleCss } from '@/components/widgets/zone-style-css';
import { isTextFitCandidate, withFontSize, type TextFitMeasurement } from './text-fit';

/** One design pixel of rounding is not "cut off". */
const TOLERANCE_PX = 1;
const MIN_FONT_PX = 4;
const BOX_SELECTOR = '[data-text-fit-box]';

type Cfg = Record<string, unknown>;

/** Is any line of text in `box` drawn outside a box that clips it? */
export function hasCutOffText(box: HTMLElement): boolean {
  const doc = box.ownerDocument;
  const walker = doc.createTreeWalker(box, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (!n.textContent || !n.textContent.trim()) continue;
    const parent = n.parentElement;
    if (!parent || parent.closest('style,script')) continue;
    const clips: DOMRect[] = [];
    for (let el: HTMLElement | null = parent; el; el = el.parentElement) {
      const cs = getComputedStyle(el);
      if (cs.overflowX !== 'visible' || cs.overflowY !== 'visible') clips.push(el.getBoundingClientRect());
      if (el === box) break;
    }
    const range = doc.createRange();
    range.selectNodeContents(n);
    for (const r of Array.from(range.getClientRects())) {
      if (r.width < 0.5 || r.height < 0.5) continue;
      for (const c of clips) {
        if (r.top < c.top - TOLERANCE_PX || r.bottom > c.bottom + TOLERANCE_PX
          || r.left < c.left - TOLERANCE_PX || r.right > c.right + TOLERANCE_PX) return true;
      }
    }
  }
  return false;
}

/** The size the first piece of text is drawn at, in px. */
function drawnFontSize(box: HTMLElement): number | null {
  const walker = box.ownerDocument.createTreeWalker(box, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (!n.textContent || !n.textContent.trim() || !n.parentElement || n.parentElement.closest('style,script')) continue;
    const px = parseFloat(getComputedStyle(n.parentElement).fontSize);
    return Number.isFinite(px) ? px : null;
  }
  return null;
}

const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
async function settle(): Promise<void> {
  await nextFrame();
  const fonts = (document as Document & { fonts?: FontFaceSet }).fonts;
  if (fonts && fonts.ready) await fonts.ready;
  await nextFrame();
}

export interface TextFitInput {
  zones: readonly Zone[];
  screenWidth: number;
  screenHeight: number;
}

/**
 * Draws `node` into the hidden probe host (a W × H design-pixel box off
 * screen) synchronously and returns the host, or null when there is none.
 * TextFitFindings does it through a portal inside the editor's own React
 * tree, so widgets keep every provider they read (translations included) and
 * no second React root is needed.
 */
export type ProbeMount = (node: React.ReactNode) => HTMLElement | null;

/**
 * Measure every checked widget. `isStale` is asked between steps: when it
 * answers true the work stops and an empty list comes back.
 */
export async function measureTextFit(input: TextFitInput, mount: ProbeMount, isStale: () => boolean = () => false): Promise<TextFitMeasurement[]> {
  const candidates = input.zones.filter(isTextFitCandidate);
  if (candidates.length === 0 || typeof document === 'undefined') return [];
  const W = input.screenWidth > 0 ? input.screenWidth : 1920;
  const H = input.screenHeight > 0 ? input.screenHeight : 1080;
  const { WidgetPreview } = await import('@/components/widgets/WidgetRenderer');

  const draw = async (z: Zone, cfg: Cfg, wPx: number, hPx: number): Promise<HTMLElement | null> => {
    const css = buildZoneStyleCss(BOX_SELECTOR, z.widgetType, cfg);
    const host = mount(
      <div data-text-fit-box="" style={{ position: 'absolute', top: 0, left: 0, width: wPx, height: hPx, overflow: 'hidden' }}>
        {css && <style>{css}</style>}
        <WidgetPreview widgetType={z.widgetType} config={cfg} width={(wPx / W) * 100} height={(hPx / H) * 100} live={false} />
      </div>,
    );
    await settle();
    return host ? host.querySelector<HTMLElement>(BOX_SELECTOR) : null;
  };
  const cutAt = async (z: Zone, cfg: Cfg, wPx: number, hPx: number): Promise<boolean> => {
    const box = await draw(z, cfg, wPx, hPx);
    return !!box && hasCutOffText(box);
  };

  const out: TextFitMeasurement[] = [];
  try {
    for (const z of candidates) {
      if (isStale()) return [];
      const cfg = (z.defaultConfig && typeof z.defaultConfig === 'object' ? z.defaultConfig : {}) as Cfg;
      const wPx = (Number(z.width) / 100) * W;
      const hPx = (Number(z.height) / 100) * H;
      const box = await draw(z, cfg, wPx, hPx);
      if (!box || !hasCutOffText(box)) { out.push({ zoneId: z.id, cut: false, fitFontSize: null, fitBox: null }); continue; }

      // Largest whole-pixel size that fits.
      let fitFontSize: number | null = null;
      const now = drawnFontSize(box);
      if (now != null && now > MIN_FONT_PX) {
        let lo = MIN_FONT_PX;
        let hi = Math.ceil(now) - 1;
        if (!(await cutAt(z, withFontSize(cfg, lo), wPx, hPx))) {
          while (lo < hi) {
            if (isStale()) return [];
            const mid = Math.ceil((lo + hi) / 2);
            if (await cutAt(z, withFontSize(cfg, mid), wPx, hPx)) hi = mid - 1;
            else lo = mid;
          }
          fitFontSize = lo;
        }
      }

      // Smallest box that fits: taller first, wider only if the full height is not enough.
      let fitBox: TextFitMeasurement['fitBox'] = null;
      let width = wPx;
      if (await cutAt(z, cfg, width, H)) width = W;
      if (width === wPx || !(await cutAt(z, cfg, width, H))) {
        let lo = Math.ceil(hPx);
        let hi = H;
        while (lo < hi) {
          if (isStale()) return [];
          const mid = Math.floor((lo + hi) / 2);
          if (await cutAt(z, cfg, width, mid)) lo = mid + 1;
          else hi = mid;
        }
        const pct = (px: number, of: number) => Math.min(100, Math.ceil(((px + TOLERANCE_PX) / of) * 1000) / 10);
        fitBox = { width: width === wPx ? Number(z.width) : 100, height: pct(lo, H) };
      }
      out.push({ zoneId: z.id, cut: true, fitFontSize, fitBox });
    }
    return out;
  } finally {
    mount(null);
  }
}
