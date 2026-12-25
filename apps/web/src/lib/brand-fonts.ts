/**
 * Brand fonts: the one place a page loads the stylesheet of an organisation's
 * web fonts.
 *
 * Two rules, whatever a stored row or a cached copy says:
 *  - only Google Fonts is loaded: https, and a host that is exactly
 *    fonts.googleapis.com. Anything else is ignored, and the text uses its
 *    system fallback;
 *  - a page holds the current brand's sheets and no others. Each owner (the
 *    dashboard painter, the wizard's preview) names the set it wants, and the
 *    sheets of the brand before it go away.
 */

const FONT_HOST = 'fonts.googleapis.com';

/** Marks a <link> as ours. React renders none of these, so removing one is safe. */
const OWNER_ATTRIBUTE = 'data-brand-fonts';

export type BrandFontOwner = 'dashboard' | 'wizard';

/** The address to load, or null when it is not a Google Fonts stylesheet. */
export function brandFontSheetUrl(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' || url.host !== FONT_HOST) return null;
    if (url.username || url.password) return null;
    return url.href;
  } catch {
    return null;
  }
}

/**
 * Make the page hold exactly these font sheets for `owner`. A sheet that is
 * already loaded stays as it is, so repainting the same brand never makes the
 * text fall back to a system font for a moment.
 */
export function setBrandFontSheets(owner: BrandFontOwner, urls: unknown[]): void {
  if (typeof document === 'undefined') return;
  const wanted = new Set<string>();
  for (const raw of urls) {
    const href = brandFontSheetUrl(raw);
    if (href) wanted.add(href);
  }
  document
    .querySelectorAll<HTMLLinkElement>(`link[${OWNER_ATTRIBUTE}="${owner}"]`)
    .forEach((link) => {
      if (wanted.has(link.href)) wanted.delete(link.href);
      else link.remove();
    });
  wanted.forEach((href) => {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = href;
    link.setAttribute(OWNER_ATTRIBUTE, owner);
    document.head.appendChild(link);
  });
}
