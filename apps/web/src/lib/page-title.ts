/**
 * The browser-tab title of a dashboard page: "<Page> · <Organisation> · VenueOS".
 *
 * Every /[schoolId]/* page is a client component under one root `metadata`
 * title, so before this every tab read "VenueOS" and a screen reader announced
 * the same title after every navigation (WCAG 2.4.2). The dashboard chrome
 * (DashboardLayout) derives the page name from the path, once, instead of each
 * of ~50 pages setting its own.
 *
 * Pure functions only; the effect that writes `document.title` lives in
 * `useDashboardTitle` (hooks/use-dashboard-title.ts).
 */

/** Keys under the `pageTitle` message namespace. */
export type PageTitleKey =
  | 'dashboard' | 'screens' | 'syncCalibrate' | 'assets' | 'assetReview'
  | 'templates' | 'templateEditor' | 'templateImports' | 'playlists' | 'playlist'
  | 'sports' | 'game' | 'sponsors' | 'menu' | 'settings' | 'reviews' | 'account'
  | 'activity' | 'broadcast' | 'notifications' | 'proofOfPlay' | 'announcements'
  | 'floorPlans';

const SECTION: Record<string, PageTitleKey> = {
  dashboard: 'dashboard',
  screens: 'screens',
  assets: 'assets',
  templates: 'templates',
  playlists: 'playlists',
  sports: 'sports',
  menu: 'menu',
  settings: 'settings',
  reviews: 'reviews',
  account: 'account',
  audit: 'activity',
  notifications: 'notifications',
  analytics: 'proofOfPlay',
  announcements: 'announcements',
  'floor-plans': 'floorPlans',
};

/**
 * The page-name key for a dashboard path (`/<tenant>/<section>/…`), or null
 * when the path is not a page this map knows (the title is then the product
 * name alone, never a wrong page name).
 */
export function pageTitleKeyFor(pathname: string): PageTitleKey | null {
  const parts = pathname.split('?')[0].split('/').filter(Boolean);
  const [, section, sub] = parts;
  if (!section) return null;
  if (section === 'emergency') return sub === 'broadcast' ? 'broadcast' : null;
  if (section === 'screens' && sub === 'sync-calibrate') return 'syncCalibrate';
  if (section === 'assets' && sub === 'review') return 'assetReview';
  if (section === 'templates' && sub === 'builder') return 'templateEditor';
  if (section === 'templates' && sub === 'imports') return 'templateImports';
  if (section === 'playlists' && sub) return 'playlist';
  if (section === 'sports' && sub === 'sponsors') return 'sponsors';
  if (section === 'sports' && sub) return 'game';
  return SECTION[section] ?? null;
}

/** "<Page> · <Organisation> · <Product>", dropping the parts that are absent or repeat the product. */
export function composePageTitle(page: string | null | undefined, organisation: string | null | undefined, product: string): string {
  const clean = (s: string | null | undefined) => (s ?? '').trim();
  const parts = [clean(page), clean(organisation)].filter((s) => s && s !== product);
  return [...parts, product].join(' · ');
}
