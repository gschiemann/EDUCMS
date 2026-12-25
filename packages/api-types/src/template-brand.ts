/**
 * Which brand colours a template is drawn in: one rule for every surface.
 *
 * The template editor stores a brand colour as `var(--brand-primary)` or
 * `var(--brand-accent)`, never as the colour itself, so each surface that
 * draws a template (the editor's canvas, its Preview, the thumbnails, the
 * screens) has to say what the brand is. When they do not all say the same,
 * an operator approves one colour and the wall shows another.
 *
 * The rule, the same one the editor's Brand tab follows:
 *
 *   1. the template's OWN brand, when one was detected for this template;
 *   2. else the organisation's brand, as it is now;
 *   3. else none, and the surface keeps its default colours.
 *
 * A template that holds a COPY of the organisation's brand (`inheritedFrom`,
 * written when it was created and by "Apply to templates") has no brand of its
 * own: the copy is a record, and it goes stale the day the organisation
 * rebrands.
 */

/** The colours of a palette that reach a template, in the order they are sent to screens. */
export const TEMPLATE_BRAND_COLOURS = [
  'primary',
  'primaryHover',
  'primaryActive',
  'primarySoft',
  'primaryInk',
  'primaryMid',
  'primaryStrong',
  'primaryStrongHover',
  'primaryStronger',
  'accent',
  'accentHover',
  'accentSoft',
  'accentInk',
  'accentMid',
  'accentStrong',
  'accentStrongHover',
  'accentStronger',
  'ink',
  'inkMuted',
  'surface',
  'surfaceAlt',
  'border',
] as const;

export type TemplateBrandColour = (typeof TEMPLATE_BRAND_COLOURS)[number];
export type TemplateBrandPalette = { primary: string } & Partial<Record<TemplateBrandColour, string>>;

const HEX = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

/**
 * The colours of a stored palette (or of one that came over the wire): known
 * keys, hex values, fixed order. The same palette always gives the same text,
 * so it is safe in a hashed manifest. Null without a primary colour.
 */
export function templateBrandPalette(palette: unknown): TemplateBrandPalette | null {
  if (!palette || typeof palette !== 'object') return null;
  const out: Partial<Record<TemplateBrandColour, string>> = {};
  for (const key of TEMPLATE_BRAND_COLOURS) {
    const value = (palette as Record<string, unknown>)[key];
    if (typeof value === 'string' && HEX.test(value)) out[key] = value;
  }
  return out.primary ? (out as TemplateBrandPalette) : null;
}

/** The colours of a template's OWN brand (`Template.brandKit`); null when it has none of its own. */
export function ownTemplateBrandPalette(brandKit: unknown): TemplateBrandPalette | null {
  if (!brandKit || typeof brandKit !== 'object') return null;
  const kit = brandKit as { palette?: unknown; inheritedFrom?: unknown };
  return kit.inheritedFrom === 'tenant-branding' ? null : templateBrandPalette(kit.palette);
}
