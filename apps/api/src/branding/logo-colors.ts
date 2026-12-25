/**
 * logo-colors — make the CHOSEN LOGO the source of truth for the brand
 * palette, and pick the backdrop that logo should sit on.
 *
 * Why (2026-08-25, operator): "why do you use colors that dont look good
 * with the logo … it needs to look good for the customer on the first try".
 *
 * Before this, `derivePalette(primaryHex, accentHex)` was fed purely from
 * ranked PAGE CSS colors. A site whose chrome is navy while the mark is a
 * magenta lotus produced navy buttons next to a magenta logo — technically
 * "the site's colors", visually a clash. The logo is the brand; the page is
 * just where it happens to live.
 *
 * Everything here is PURE (no fetch, no sharp, no NestJS) except that
 * `dominantColorsFromRgba` expects raw RGBA bytes the caller decoded — the
 * scraper does the decode with `sharp`, which is already an API dependency.
 * Keeping the math pure is what makes the whole thing unit-testable.
 */

import {
  parseColor,
  rgbToHsl,
  hexToRgb,
  relativeLuminance,
  contrastRatio,
} from './color-utils';

/** Backdrop treatments offered for the tenant logo (the wizard's 3rd picker). */
export const LOGO_BACKGROUNDS = [
  'transparent',
  'white',
  'dark',
  'primary',
  'tile',
] as const;
export type LogoBackground = (typeof LOGO_BACKGROUNDS)[number];

export function isLogoBackground(v: unknown): v is LogoBackground {
  return (
    typeof v === 'string' && (LOGO_BACKGROUNDS as readonly string[]).includes(v)
  );
}

/** A color observed in a logo, with how much of the mark it covers. */
export interface LogoColor {
  hex: string;
  /** Pixel count (raster) or occurrence count (SVG). */
  count: number;
  /** 0..1 share of the counted ink. */
  share: number;
}

// ── Chromatic-ness helpers ────────────────────────────────────────────
//
// A logo's BRAND color is a chromatic one. Black outlines, white knockouts
// and grey shadows are structure, not brand — they'd make every logo derive
// a grey palette. Same spirit as the scraper's isNoiseColor(), but tuned for
// small ink samples rather than page CSS.

/** Saturation (0-100) and lightness (0-100) of a hex. */
function hsl(hex: string) {
  return rgbToHsl(hexToRgb(hex));
}

/** True when a color carries real chroma — not black / white / grey. */
export function isChromatic(hex: string, minSat = 18): boolean {
  const { s, l } = hsl(hex);
  if (l <= 8 || l >= 95) return false; // near-black / near-white
  return s >= minSat;
}

// ── SVG color extraction ──────────────────────────────────────────────

const SVG_COLOR_ATTR =
  /(?:fill|stroke|stop-color|flood-color|lighting-color) ?[:=] ?["']? ?(#[0-9a-f]{3,8}|rgba?\([^)]{0,80}\)|hsla?\([^)]{0,80}\)|[a-z]{3,20})/gi;

/**
 * The markup as SVG_COLOR_ATTR reads it: cut, white space single. The logo comes
 * from a site we do not know, and with runs of white space (or a `rgb(` that
 * never closes) the pattern would go over the same text again from every start.
 */
function colorText(svg: string, maxLen: number): string {
  return svg.slice(0, maxLen).replace(/\s+/g, ' ');
}

/**
 * CSS named colors, scoped to THIS module on purpose. `parseColor` in
 * color-utils only understands hex / rgb() / hsl(), and widening it would
 * change page-color ranking (a much riskier blast radius). Logo markup
 * uses names far more often than page CSS does — `fill="gold"` on a crest
 * is common — so resolve them here only. Greys/black/white are included so
 * they can be recognized and then correctly REJECTED by `isChromatic`.
 */
const NAMED_COLORS: Record<string, string> = {
  black: '#000000',
  white: '#ffffff',
  red: '#ff0000',
  lime: '#00ff00',
  blue: '#0000ff',
  yellow: '#ffff00',
  cyan: '#00ffff',
  aqua: '#00ffff',
  magenta: '#ff00ff',
  fuchsia: '#ff00ff',
  silver: '#c0c0c0',
  gray: '#808080',
  grey: '#808080',
  maroon: '#800000',
  olive: '#808000',
  green: '#008000',
  purple: '#800080',
  teal: '#008080',
  navy: '#000080',
  orange: '#ffa500',
  gold: '#ffd700',
  crimson: '#dc143c',
  indigo: '#4b0082',
  violet: '#ee82ee',
  pink: '#ffc0cb',
  hotpink: '#ff69b4',
  salmon: '#fa8072',
  tomato: '#ff6347',
  coral: '#ff7f50',
  khaki: '#f0e68c',
  turquoise: '#40e0d0',
  skyblue: '#87ceeb',
  royalblue: '#4169e1',
  steelblue: '#4682b4',
  darkblue: '#00008b',
  darkred: '#8b0000',
  darkgreen: '#006400',
  forestgreen: '#228b22',
  seagreen: '#2e8b57',
  firebrick: '#b22222',
  chocolate: '#d2691e',
  peru: '#cd853f',
  goldenrod: '#daa520',
  darkorange: '#ff8c00',
  orangered: '#ff4500',
  deeppink: '#ff1493',
  mediumblue: '#0000cd',
  dodgerblue: '#1e90ff',
  cornflowerblue: '#6495ed',
  slateblue: '#6a5acd',
  darkviolet: '#9400d3',
  darkmagenta: '#8b008b',
  limegreen: '#32cd32',
  springgreen: '#00ff7f',
};

function namedColor(name: string): { hex: string; alpha: number } | null {
  const hex = NAMED_COLORS[name];
  return hex ? { hex, alpha: 1 } : null;
}

/**
 * Pull the colors out of raw SVG markup — attributes AND inline `style=`
 * AND `<style>` blocks all use the same `fill:`/`stroke:` vocabulary, so one
 * regex covers them.
 *
 * Ignores the non-colors (`none`, `currentColor`, `transparent`, `inherit`,
 * `url(#grad)`) and ranks by occurrence. Only the CHROMATIC results are
 * returned — a mark that is pure black-on-transparent yields `[]`, which is
 * exactly the "monochrome → fall back to page colors" signal the caller
 * wants.
 */
export function extractSvgColors(
  svg: string | null | undefined,
  maxLen = 400_000,
): LogoColor[] {
  if (!svg || typeof svg !== 'string') return [];
  const src = colorText(svg, maxLen);
  const counts = new Map<string, number>();
  let m: RegExpExecArray | null;
  SVG_COLOR_ATTR.lastIndex = 0;
  while ((m = SVG_COLOR_ATTR.exec(src)) !== null) {
    const raw = (m[1] || '').trim();
    if (!raw) continue;
    const lower = raw.toLowerCase();
    if (
      lower === 'none' ||
      lower === 'currentcolor' ||
      lower === 'transparent' ||
      lower === 'inherit' ||
      lower === 'initial' ||
      lower === 'unset' ||
      lower.startsWith('url(')
    ) {
      continue;
    }
    const parsed = parseColor(raw) ?? namedColor(lower);
    if (!parsed || parsed.alpha < 0.5) continue;
    if (!isChromatic(parsed.hex)) continue;
    counts.set(parsed.hex, (counts.get(parsed.hex) || 0) + 1);
  }
  return rankColorCounts(counts);
}

/**
 * Coverage-weighted mean luminance of an SVG's ink — the vector twin of
 * `averageOpaqueLuminance`. Unlike `extractSvgColors` this KEEPS the greys,
 * black and white, because "is this mark light or dark" is exactly the
 * question they answer.
 *
 * `currentColor` counts as DARK (0.15): every surface that renders an
 * inline brand SVG sets a dark `color` on the wrapper (the wizard and
 * sidebar both use `text-slate-800`), so a currentColor mark paints dark.
 * Returns null when the markup declares no color at all — the caller then
 * treats the mark as "unknown" and picks the safe branded chip.
 */
export function svgInkLuminance(
  svg: string | null | undefined,
  maxLen = 400_000,
): number | null {
  if (!svg || typeof svg !== 'string') return null;
  const src = colorText(svg, maxLen);
  let sum = 0;
  let n = 0;
  let m: RegExpExecArray | null;
  SVG_COLOR_ATTR.lastIndex = 0;
  while ((m = SVG_COLOR_ATTR.exec(src)) !== null) {
    const lower = (m[1] || '').trim().toLowerCase();
    if (
      !lower ||
      lower === 'none' ||
      lower === 'transparent' ||
      lower === 'inherit' ||
      lower.startsWith('url(')
    )
      continue;
    if (lower === 'currentcolor') {
      sum += 0.15;
      n++;
      continue;
    }
    const parsed = parseColor(lower) ?? namedColor(lower);
    if (!parsed || parsed.alpha < 0.5) continue;
    const { r, g, b } = hexToRgb(parsed.hex);
    sum += (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    n++;
  }
  return n === 0 ? null : sum / n;
}

// ── Raster color extraction ───────────────────────────────────────────

/**
 * Rank the dominant chromatic colors of a decoded RGBA buffer.
 *
 * - Fully/mostly transparent pixels are skipped (alpha < 200) so a
 *   white-on-transparent wordmark isn't biased by its own background.
 * - Pixels are bucketed at 4 bits per channel (16 levels → 4096 buckets),
 *   then each surviving bucket reports the MEAN of its members, so the
 *   returned hex is a real color from the mark rather than a bucket centre.
 * - Only chromatic buckets are returned (see `isChromatic`).
 *
 * @param data   RGBA bytes, length = width*height*4
 */
export function dominantColorsFromRgba(
  data: Uint8Array | Buffer,
  opts: { alphaFloor?: number; maxColors?: number } = {},
): LogoColor[] {
  const alphaFloor = opts.alphaFloor ?? 200;
  if (!data || data.length < 4) return [];
  const buckets = new Map<
    number,
    { r: number; g: number; b: number; n: number }
  >();
  for (let i = 0; i + 3 < data.length; i += 4) {
    if (data[i + 3] < alphaFloor) continue;
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    const cur = buckets.get(key);
    if (cur) {
      cur.r += r;
      cur.g += g;
      cur.b += b;
      cur.n += 1;
    } else {
      buckets.set(key, { r, g, b, n: 1 });
    }
  }
  const counts = new Map<string, number>();
  for (const b of buckets.values()) {
    const hex = rgbToHexTuple(
      Math.round(b.r / b.n),
      Math.round(b.g / b.n),
      Math.round(b.b / b.n),
    );
    if (!isChromatic(hex)) continue;
    counts.set(hex, (counts.get(hex) || 0) + b.n);
  }
  return rankColorCounts(counts, opts.maxColors ?? 6);
}

/** Mean luminance of the OPAQUE pixels — the raster tone signal. */
export function averageOpaqueLuminance(
  data: Uint8Array | Buffer,
  alphaFloor = 200,
): number | null {
  if (!data || data.length < 4) return null;
  let sum = 0;
  let n = 0;
  for (let i = 0; i + 3 < data.length; i += 4) {
    if (data[i + 3] < alphaFloor) continue;
    // ITU-R BT.601 — matches the browser-side useLogoTone heuristic.
    sum += (0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]) / 255;
    n++;
  }
  return n === 0 ? null : sum / n;
}

// ── Photo vs. mark (2026-09-22) ─────────────────────────────────────────
//
// supertacomex.com's `apple-touch-icon` is a 180×180 crop of a FOOD PHOTO.
// It out-scored the real header wordmark, became "the logo" on every AI
// board, and its browns (#996738, #c7d7e4) became the brand palette. Nothing
// in the URL or the declared size says "photo" — only the pixels do.
//
// Measured on the real files (96-px sample): the touch icon occupies ~500
// quantized color buckets with its 8 biggest buckets covering ~11% of the
// opaque pixels, and <1% of neighbouring pixel pairs are flat. The real logo
// uses ~5 buckets (top-8 = 100%, a third of pairs perfectly flat); the "Best
// of Sacramento" award badge ~90 buckets, top-8 ≈ 70%. A mark is a handful of
// flat inks; a photograph is texture everywhere.

export interface ImagePixelStats {
  /** Pixels sampled. */
  pixels: number;
  /** Pixels with alpha ≥ the floor. */
  opaque: number;
  /** Share of sampled pixels that are (mostly) transparent. */
  transparentShare: number;
  /** Distinct 4-bit-per-channel color buckets among opaque pixels. */
  buckets: number;
  /** Share of opaque pixels inside the 8 most common buckets. */
  top8Share: number;
  /** Share of horizontal opaque neighbour pairs that are (near-)identical. */
  flatShare: number;
}

/**
 * Texture statistics of a decoded RGBA sample (the caller decodes — `sharp`
 * resize to ~96 px `inside` — so this stays pure and unit-testable).
 */
export function imagePixelStats(
  data: Uint8Array | Buffer,
  width: number,
  height: number,
  alphaFloor = 200,
): ImagePixelStats {
  const pixels = Math.max(0, Math.floor((data?.length || 0) / 4));
  const buckets = new Map<number, number>();
  let opaque = 0;
  for (let i = 0; i + 3 < (data?.length || 0); i += 4) {
    if (data[i + 3] < alphaFloor) continue;
    opaque++;
    const key =
      ((data[i] >> 4) << 8) | ((data[i + 1] >> 4) << 4) | (data[i + 2] >> 4);
    buckets.set(key, (buckets.get(key) || 0) + 1);
  }
  let pairs = 0;
  let flat = 0;
  const w = Math.max(0, Math.floor(width));
  const h = Math.max(0, Math.floor(height));
  if (w * h * 4 <= (data?.length || 0)) {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x + 1 < w; x++) {
        const a = (y * w + x) * 4;
        const b = a + 4;
        if (data[a + 3] < alphaFloor || data[b + 3] < alphaFloor) continue;
        pairs++;
        const d =
          Math.abs(data[a] - data[b]) +
          Math.abs(data[a + 1] - data[b + 1]) +
          Math.abs(data[a + 2] - data[b + 2]);
        if (d <= 3) flat++;
      }
    }
  }
  const sorted = [...buckets.values()].sort((a, b) => b - a);
  const top8 = sorted.slice(0, 8).reduce((a, b) => a + b, 0);
  return {
    pixels,
    opaque,
    transparentShare: pixels ? (pixels - opaque) / pixels : 0,
    buckets: buckets.size,
    top8Share: opaque ? top8 / opaque : 1,
    flatShare: pairs ? flat / pairs : 1,
  };
}

/**
 * True when the pixels read as a PHOTOGRAPH rather than a mark / wordmark /
 * badge: lots of distinct colors, no few inks dominating, almost no flat
 * neighbours. Needs a real sample (≥ 300 opaque pixels) to say yes — a tiny or
 * mostly-transparent image is never called a photo on thin evidence.
 */
export function looksPhotographic(stats: ImagePixelStats): boolean {
  if (!stats || stats.opaque < 300) return false;
  return (
    stats.buckets >= 160 && stats.top8Share < 0.4 && stats.flatShare < 0.15
  );
}

function rgbToHexTuple(r: number, g: number, b: number): string {
  const c = (n: number) =>
    Math.max(0, Math.min(255, n)).toString(16).padStart(2, '0');
  return `#${c(r)}${c(g)}${c(b)}`;
}

/**
 * Sort by coverage, then collapse near-duplicate hues so a 3-shade gradient
 * of one blue doesn't occupy all the slots. Hue gap of 22° (or a big
 * lightness gap) counts as a distinct brand color.
 */
function rankColorCounts(
  counts: Map<string, number>,
  maxColors = 6,
): LogoColor[] {
  const total = [...counts.values()].reduce((a, b) => a + b, 0);
  if (total === 0) return [];
  const sorted = [...counts.entries()]
    .map(([hex, count]) => ({ hex, count, share: count / total }))
    .sort((a, b) => b.count - a.count);

  const out: LogoColor[] = [];
  for (const c of sorted) {
    const ch = hsl(c.hex);
    const dupe = out.some((k) => {
      const kh = hsl(k.hex);
      let dh = Math.abs(kh.h - ch.h);
      if (dh > 180) dh = 360 - dh;
      return dh < 22 && Math.abs(kh.l - ch.l) < 26;
    });
    if (dupe) continue;
    out.push(c);
    if (out.length >= maxColors) break;
  }
  return out;
}

// ── Palette selection ─────────────────────────────────────────────────

export interface LogoPaletteChoice {
  primary: string;
  accent?: string;
  /**
   * Where each slot came from — surfaced in the preview warnings + tests.
   *  'logo'      both slots from the mark
   *  'logo+page' primary from the mark, accent from the page
   *  'page'      the mark yielded no usable color (monochrome / fetch failed)
   */
  source: 'logo' | 'logo+page' | 'page';
  reasons: string[];
}

/** Hue distance in degrees, 0..180. */
function hueGap(a: string, b: string): number {
  const ha = hsl(a).h;
  const hb = hsl(b).h;
  let d = Math.abs(ha - hb);
  if (d > 180) d = 360 - d;
  return d;
}

/**
 * Choose primary + accent, preferring the LOGO's own colors.
 *
 * Precedence:
 *   1. primary = the logo's most-covering chromatic color.
 *   2. accent  = the logo's next chromatic color that is a genuinely
 *      different hue (≥ 30° away) — a two-color mark brands itself.
 *   3. if the mark is single-hue, accent = the first PAGE color that is
 *      ≥ 30° from the logo primary (the site's own secondary, which the
 *      designer already chose to sit next to this mark).
 *   4. if the mark yields nothing chromatic at all (a black wordmark, a
 *      failed fetch, a CORS-blocked image), fall back to today's behavior
 *      entirely: page colors, unchanged.
 *
 * Returning `accent: undefined` is legal — `derivePalette` then generates
 * the complement exactly as it does today.
 */
export function paletteFromLogoColors(
  logoColors: LogoColor[] | null | undefined,
  pageColors: string[] | null | undefined,
): LogoPaletteChoice | null {
  const page = (pageColors || []).filter(
    (h) => typeof h === 'string' && /^#[0-9a-f]{6}$/i.test(h),
  );
  const logo = (logoColors || []).filter((c) => c && isChromatic(c.hex));

  if (logo.length === 0) {
    if (page.length === 0) return null; // caller keeps its own default
    return {
      primary: page[0],
      accent: page[1],
      source: 'page',
      reasons: ['logo yielded no chromatic color'],
    };
  }

  const primary = logo[0].hex;
  const reasons = [
    `primary from logo (${(logo[0].share * 100).toFixed(0)}% of mark)`,
  ];

  const logoAccent = logo.slice(1).find((c) => hueGap(primary, c.hex) >= 30);
  if (logoAccent) {
    reasons.push('accent from a second logo hue');
    return { primary, accent: logoAccent.hex, source: 'logo', reasons };
  }

  const pageAccent = page.find((h) => hueGap(primary, h) >= 30);
  if (pageAccent) {
    reasons.push('monochrome mark — accent from page colors');
    return { primary, accent: pageAccent, source: 'logo+page', reasons };
  }

  reasons.push(
    'monochrome mark and no distinct page hue — accent auto-derived',
  );
  return { primary, accent: undefined, source: 'logo+page', reasons };
}

// ── Backdrop selection ────────────────────────────────────────────────

export interface LogoBackgroundInput {
  /** Mean luminance of the mark's opaque ink, 0..1. Null when unknown. */
  luminance?: number | null;
  /** The mark's dominant chromatic color, when it has one. */
  dominantHex?: string | null;
  /** The palette primary the logo will sit next to. */
  primaryHex?: string | null;
}

/**
 * "Do our best to get it right" — the DEFAULT backdrop for a given mark.
 * The operator can always override with the wizard's 3rd picker.
 *
 * Rules, in order:
 *   - Unknown ink (CORS-blocked canvas, un-decodable image): 'primary'.
 *     Most un-analyzable marks are white-on-transparent wordmarks, and a
 *     brand-colored chip is the treatment that already ships today — so the
 *     unknown case is a no-op against current behavior.
 *   - Light ink (luminance > 0.62): needs a dark backing. Use 'primary' when
 *     the brand primary is dark enough to carry it (≥ 3:1 against the ink),
 *     else 'dark'.
 *   - Dark ink (luminance < 0.38): 'transparent' — it reads fine on the
 *     light chrome, and boxing it looks cheap.
 *   - Mid-tone / colored ink: 'white' when the mark keeps ≥ 1.6:1 against
 *     white (a saturated lotus does), otherwise 'dark'. A colored mark on a
 *     brand-primary chip is the clash the operator complained about, so
 *     'primary' is deliberately NOT the default here.
 */
export function suggestLogoBackground(
  input: LogoBackgroundInput,
): LogoBackground {
  const lum =
    typeof input.luminance === 'number' && isFinite(input.luminance)
      ? input.luminance
      : null;
  const primary =
    input.primaryHex && /^#[0-9a-f]{6}$/i.test(input.primaryHex)
      ? input.primaryHex
      : null;
  const dominant =
    input.dominantHex && /^#[0-9a-f]{6}$/i.test(input.dominantHex)
      ? input.dominantHex
      : null;

  if (lum === null) return 'primary';

  if (lum > 0.62) {
    // Light mark. Prefer the branded chip when it actually contrasts.
    if (primary && relativeLuminance(primary) < 0.4) return 'primary';
    return 'dark';
  }

  if (lum < 0.38) return 'transparent';

  // Mid-tone / colored mark.
  if (dominant && contrastRatio(dominant, '#ffffff') >= 1.6) return 'white';
  return 'dark';
}

/**
 * Backdrop for a mark whose MARKUP WE ALREADY HOLD.
 *
 * Greg, 2026-09-16: "it doesnt bring the logo either". The adopt path stores
 * `logoSvgInline`, yet it handed `suggestLogoBackground` a `luminance: null` —
 * the "unknown ink" case, which deliberately answers 'primary' (a chip in the
 * brand primary). That default assumes an un-analyzable mark is a pale
 * wordmark. When the primary is itself DARK — a grey scraped off a video
 * player's stylesheet — it paints a near-black mark on a near-black chip, and
 * the logo simply is not there.
 *
 * Measured on the real Sacramento Kings mark: ink luminance 0.25, so the rule
 * answers 'transparent' instead of 'primary'.
 *
 * An explicit operator choice always wins — this only replaces the GUESS.
 * Returns null when there is nothing to measure, so the caller keeps whatever
 * behaviour it had.
 */
export function resolveStoredLogoBackground(input: {
  requested?: unknown;
  svgInline?: string | null;
  primaryHex?: string | null;
}): LogoBackground | null {
  if (isLogoBackground(input.requested)) return input.requested;
  const svg =
    typeof input.svgInline === 'string' && input.svgInline.trim()
      ? input.svgInline
      : null;
  if (!svg) return null;
  const luminance = svgInkLuminance(svg);
  if (luminance === null) return null;
  const marks = extractSvgColors(svg);
  return suggestLogoBackground({
    luminance,
    dominantHex: marks[0]?.hex ?? null,
    primaryHex: input.primaryHex ?? null,
  });
}
