'use client';

import { useEffect } from 'react';
import { useTranslations } from 'next-intl';
import { useTenantBranding } from '@/hooks/use-api';
import { getClientBrand } from '@/lib/brand';
import { composePageTitle, pageTitleKeyFor } from '@/lib/page-title';
import { decodeBrandText } from '@/components/layout/BrandMark';

/**
 * Keeps `document.title` at "<Page> · <Organisation> · VenueOS" for the
 * dashboard page at `pathname`. Mounted once, in DashboardLayout.
 *
 * The organisation comes from the shared `/branding/me` cache the sidebar and
 * BrandStyleInjector already read — no request of its own.
 *
 * Next streams the root `metadata` title into <head> after the page has
 * hydrated, so a title written once in an effect is overwritten with
 * "VenueOS" moments later (seen in Chromium and WebKit). A MutationObserver on
 * <head> puts ours back whenever the title changes; it writes only when the
 * text differs, so it settles after one round. `document.title` rewrites the
 * text of the existing <title> in place; it never removes a node React
 * rendered (apps/web/CLAUDE.md, rule 6).
 */
export function useDashboardTitle(pathname: string) {
  const t = useTranslations('pageTitle');
  const { data: branding } = useTenantBranding();
  const key = pageTitleKeyFor(pathname);
  const page = key ? t(key) : null;
  const organisation = decodeBrandText(branding?.displayName);

  useEffect(() => {
    const title = composePageTitle(page, organisation, getClientBrand().productName);
    const apply = () => {
      if (document.title !== title) document.title = title;
    };
    apply();
    if (typeof MutationObserver === 'undefined') return;
    const observer = new MutationObserver(apply);
    observer.observe(document.head, { childList: true, subtree: true, characterData: true });
    return () => observer.disconnect();
  }, [page, organisation]);
}
