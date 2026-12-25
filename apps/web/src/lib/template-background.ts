/**
 * A template's BACKGROUND, decided once for every surface that paints it — the
 * editor canvas (BuilderCanvas), Preview (TemplatePreviewModal) and the screen
 * (player/page.tsx through TemplateScaler, and TemplateSlide). Owner-reported
 * bugs, 2026-12-13: each surface built its own stack and they disagreed.
 *
 *  - Bug 1: an image with transparent areas showed the editor's light
 *    workspace through them, Preview's dark backdrop, and black on the
 *    screen. Now the colour under an image is the template's base colour,
 *    and an image with NO base colour sits on BLACK everywhere — black is
 *    what every running screen already paints there (`tpl.bgColor ||
 *    '#000000'` in the player since 2026-05), so no screen changes and the
 *    editor and Preview stop pretending otherwise.
 *  - Bug 3: a value already written as `url(...)` was wrapped a second time
 *    by Preview and painted nothing. `templateBackgroundImageCss` is the one
 *    normaliser.
 *
 * The stack, exactly the player's long-standing rule (so a screen's picture
 * does not move by one pixel — proved by tests/e2e/background-truth.spec.ts):
 *
 *   gradient   a stored `bgGradient` is CSS `background` shorthand (a preset
 *              gradient, or a pattern "colour url(svg) repeat"). It owns the
 *              colour channel, exactly as the shorthand did on the screen.
 *   image      on top of the colour (or of the gradient's colour), `cover`,
 *              centred. An image replaces the gradient's own image layers —
 *              the canvas, the screen and now Preview all agree on that.
 *   colour     `bgColor`, else black under an image or a gradient, else the
 *              surface's own empty fallback (the editor's white paper, the
 *              screen's black — `packages/api-types/src/template-background.ts`
 *              explains why that one case is per surface, and why a saved row
 *              never reaches it).
 *
 * Painting: `layer` is the paint; `base` is the colour that belongs BEHIND it
 * (under a semi-transparent gradient) and AROUND it (outside the composition
 * when a screen's shape differs from the design). Paint `layer` on one
 * element and key that element by `form` — the forms use different CSS keys,
 * and React does not reliably move an element between a shorthand and its
 * longhands in place.
 *
 * Pure, no DOM. Taurus (Chromium 83): only properties that engine has.
 */
import type { CSSProperties } from 'react';
import { healPatternCss } from './pattern-css';

/** What a template that states an image or a gradient but no colour sits on. */
export const TEMPLATE_UNDERLAY = '#000000';

export interface TemplateBackgroundInput {
  bgColor?: string | null;
  bgGradient?: string | null;
  bgImage?: string | null;
}

export type TemplateBackgroundForm = 'solid' | 'gradient' | 'image' | 'gradient-image';

export interface TemplateBackgroundPaint {
  /** Which CSS keys `layer` uses — key the painting element by it. */
  form: TemplateBackgroundForm;
  /** The background itself, for the element the size of the composition. */
  layer: CSSProperties;
  /** The colour behind the layer and outside the composition. */
  base: string;
}

const clean = (v: string | null | undefined): string => (typeof v === 'string' ? v.trim() : '');

/**
 * A colour that is not fully opaque ('transparent', or an alpha below 1). The
 * Solid colour picker offers "transparent"; on the screen the player's black
 * has always shown through such a colour, so it is never itself a BASE — the
 * base is black, and the colour stays in the layer on top of it.
 */
function notOpaque(colour: string): boolean {
  const c = colour.toLowerCase().replace(/\s+/g, '');
  if (c === 'transparent') return true;
  if (/^#([0-9a-f]{4}|[0-9a-f]{8})$/.test(c)) {
    const a = c.length === 5 ? c[4] + c[4] : c.slice(7);
    return parseInt(a, 16) < 255;
  }
  const fn = /^(?:rgba?|hsla?)\((.*)\)$/.exec(c);
  if (!fn) return false;
  const parts = fn[1].split(/[,/]/);
  if (parts.length < 4) return false;
  const a = parts[3];
  const alpha = a.endsWith('%') ? parseFloat(a) / 100 : parseFloat(a);
  return Number.isFinite(alpha) && alpha < 1;
}
const baseOf = (colour: string): string => (colour && !notOpaque(colour) ? colour : '');

/**
 * The CSS `background-image` value for a stored `bgImage`: a raw URL is
 * wrapped once; a value that is already `url(...)` is used as it is. Empty →
 * null.
 */
export function templateBackgroundImageCss(bgImage: string | null | undefined): string | null {
  // The raw value goes into the CSS untouched (CSS allows the spaces), exactly
  // as the screen has always written it; only the test is on the trimmed text.
  if (typeof bgImage !== 'string' || !bgImage.trim()) return null;
  return /^url\(/i.test(bgImage.trim()) ? bgImage : `url(${bgImage})`;
}

/**
 * The background stack for a template.
 *
 * `emptyFallback` is the colour for a template that states nothing at all:
 * the screen passes black (its default), the editor and Preview pass
 * TEMPLATE_DEFAULT_BG. It is never used when there is an image or a gradient.
 */
export function templateBackground(
  bg: TemplateBackgroundInput,
  opts: { emptyFallback?: string } = {},
): TemplateBackgroundPaint {
  const colour = clean(bg.bgColor);
  // Any stored gradient text is applied as the shorthand, as the screen has
  // always done (even text the browser then rejects).
  const gradient = typeof bg.bgGradient === 'string' && bg.bgGradient ? (healPatternCss(bg.bgGradient) as string) : '';
  const image = templateBackgroundImageCss(bg.bgImage);

  if (gradient) {
    // The gradient shorthand sets (or clears) the colour itself; behind a
    // transparent one the screen has always shown black.
    const layer: CSSProperties = image
      ? { background: gradient, backgroundImage: image, backgroundSize: 'cover', backgroundPosition: 'center' }
      : { background: gradient };
    return { form: image ? 'gradient-image' : 'gradient', layer, base: TEMPLATE_UNDERLAY };
  }
  if (image) {
    return {
      form: 'image',
      layer: { backgroundColor: colour || TEMPLATE_UNDERLAY, backgroundImage: image, backgroundSize: 'cover', backgroundPosition: 'center' },
      base: baseOf(colour) || TEMPLATE_UNDERLAY,
    };
  }
  if (colour) return { form: 'solid', layer: { backgroundColor: colour }, base: baseOf(colour) || TEMPLATE_UNDERLAY };
  const fallback = opts.emptyFallback || TEMPLATE_UNDERLAY;
  return { form: 'solid', layer: { backgroundColor: fallback }, base: fallback };
}

/**
 * The colour a surface paints OUTSIDE the composition (letterbox bars, or
 * nothing when the shapes match): calm, never the picture at another scale.
 */
export function templateLetterboxColour(bg: TemplateBackgroundInput, opts: { emptyFallback?: string } = {}): string {
  return templateBackground(bg, opts).base;
}
