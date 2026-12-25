'use client';

/**
 * The brand colours of everything the dashboard draws of a TEMPLATE
 * (`data-template-brand`: the editor's canvas, Preview, thumbnails, and the
 * swatches that show its colours), by the rule a screen follows
 * (lib/template-brand.ts): the template's own brand where one template is
 * open, else the organisation's.
 *
 * Not <BrandStyleInjector />, which paints the dashboard's chrome: the
 * full-screen editor has none, a neutral dashboard paints the vendor's
 * colours, and a brand being previewed is not on the screens yet.
 *
 * `!important` because the build raises the specificity of every stylesheet
 * rule (postcss.config.mjs, cascade layers): the defaults in globals.css would
 * win over a plain rule written here. Without colours there is no rule, and
 * those defaults are what a screen shows too.
 */
import { useTenantBranding } from '@/hooks/use-api';
import { useAppStore } from '@/lib/store';
import { ownTemplateBrandVars, templateBrandVars } from '@/lib/template-brand';
import { cacheKeyFor } from './BrandStyleInjector';

/** This organisation's saved brand from the last visit, so a canvas is not first drawn in the default colours. */
function lastKnownPalette(tenantId: string | undefined): unknown {
  if (!tenantId) return null;
  try { return JSON.parse(localStorage.getItem(cacheKeyFor(tenantId)) || 'null')?.palette; } catch { return null; }
}

export function TemplateBrandStyle({ brandKit }: {
  /** `Template.brandKit` of the one template that is open. */
  brandKit?: unknown;
}) {
  const tenantId = useAppStore((s) => s.user?.tenantId);
  const { data } = useTenantBranding(); // undefined until answered, null = no brand
  const vars = ownTemplateBrandVars(brandKit)
    ?? templateBrandVars(data === undefined ? lastKnownPalette(tenantId) : data?.palette);
  if (!vars) return null;
  return <style>{`[data-template-brand] { ${Object.entries(vars).map(([k, v]) => `${k}: ${v} !important;`).join(' ')} }`}</style>;
}
