import type { TenantBranding } from '@/lib/branding';
import type { BrandingPreview } from './BrandingWizard';

/** Where the last website scan of an organization is kept in this browser. */
export const scanCacheKey = (tenantId?: string | null) => `edu-cms-branding-scan-cache-v1:${tenantId || 'demo'}`;

/**
 * After a removal: drop what this browser remembers of the organization's
 * brand, or the editor (and the first paint) brings the old one back.
 */
export function forgetStoredBrand(tenantId?: string | null): void {
  try {
    localStorage.removeItem(scanCacheKey(tenantId));
    localStorage.removeItem(tenantId ? `edu-cms-branding-cache-v1:${tenantId}` : 'edu-cms-branding-cache-v1');
  } catch { /* storage may be off */ }
}

/** The saved brand (GET /branding/me) as the editor's starting point. */
export function savedBrandToDraft(row: TenantBranding): BrandingPreview {
  const b = row as TenantBranding & { confidenceScores?: BrandingPreview['confidence'] };
  return {
    sourceUrl: b.sourceUrl || '',
    finalUrl: b.sourceUrl || '',
    displayName: b.displayName,
    tagline: b.tagline,
    // Never prefill svgInline from the stored (sanitized) value — the adopt
    // endpoint rejects it. URL-only keeps the existing Supabase logo.
    logos: b.logoUrl ? [{ url: b.logoUrl, kind: 'icon', score: 100 }] : [],
    favicon: b.faviconUrl,
    ogImage: b.ogImageUrl,
    colors: [],
    palette: b.palette,
    fonts: {
      heading: b.fontHeading ? { family: b.fontHeading, googleFont: b.fontHeading, score: 1 } : null,
      body: b.fontBody ? { family: b.fontBody, googleFont: b.fontBody, score: 1 } : null,
      all: [],
    },
    fontsCssUrl: b.fontHeadingUrl || b.fontBodyUrl || null,
    heroImages: b.heroImages || [],
    confidence: b.confidenceScores || { logo: 1, palette: 1, fonts: 1, displayName: 1, overall: 1 },
    warnings: [],
    scrapedAt: b.scrapedAt || new Date().toISOString(),
    durationMs: 0,
  } as BrandingPreview;
}
