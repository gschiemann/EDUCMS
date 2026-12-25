/**
 * A template's brand colours as CSS variables.
 *
 * The editor stores "Brand primary" / "Brand accent" as `var(--brand-primary)`
 * and `var(--brand-accent)`. WHICH brand that is, is one shared rule
 * (`template-brand.ts` in @cms/api-types): the template's own brand, else the
 * organisation's, else none. This file only turns those colours into
 * variables, with the painter the dashboard uses (`cssVarsFromPalette`), so
 * the canvas, Preview, the thumbnails and the screen draw one colour:
 *
 *   dashboard   one rule for every element marked `data-template-brand`
 *               (components/branding/TemplateBrandStyle; the defaults are in
 *               globals.css).
 *   screen      inline on the template's own box (TemplateScaler,
 *               TemplateSlide, TouchNavOverlay) and never on the page: the
 *               alert layer and the splash keep their colours.
 *
 * Pure, no DOM. Custom properties work from Chromium 49.
 */
import { ownTemplateBrandPalette, templateBrandPalette } from '@cms/api-types';
import { cssVarsFromPalette } from './branding';

export type TemplateBrandVars = Record<string, string>;

const fromPalette = new WeakMap<object, TemplateBrandVars | null>();

/**
 * The variables for a stored or received palette; undefined when it holds no
 * usable colours. The same palette object gives the same result object: a
 * screen re-renders its template often.
 */
export function templateBrandVars(palette: unknown): TemplateBrandVars | undefined {
  if (!palette || typeof palette !== 'object') return undefined;
  let vars = fromPalette.get(palette);
  if (vars === undefined) {
    const clean = templateBrandPalette(palette);
    vars = clean ? cssVarsFromPalette(clean) : null;
    fromPalette.set(palette, vars);
  }
  return vars ?? undefined;
}

/** The variables for a template's OWN brand (`Template.brandKit`); undefined when it follows the organisation's. */
export function ownTemplateBrandVars(brandKit: unknown): TemplateBrandVars | undefined {
  return ownTemplateBrandPalette(brandKit) ? templateBrandVars((brandKit as { palette: unknown }).palette) : undefined;
}

/**
 * `css` with the brand variables written out as colours. For the one paint
 * that belongs to a template but sits outside its box (the colour around a
 * fitted design); a variable that is not in `vars` is left as it is.
 */
export function resolveTemplateBrandColour(css: string, vars: TemplateBrandVars | undefined): string {
  if (!vars) return css;
  return css.replace(/var\(\s*(--brand-[a-z-]+)\s*(?:,[^()]*)?\)/g, (whole, name: string) => vars[name] ?? whole);
}
