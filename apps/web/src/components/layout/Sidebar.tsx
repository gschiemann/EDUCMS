'use client';

import Link from 'next/link';
import { usePathname, useParams } from 'next/navigation';
import { useState, useEffect } from 'react';
import { useAppStore } from '@/lib/store';
import { cn } from '@/lib/utils';
import { useIsMobile } from '@/hooks/use-mobile';
import { fullName as userFullName, initials as userInitials } from '@/lib/user-display';
import { ShieldAlert, LayoutDashboard, MonitorPlay, Folders, Settings, Upload, LayoutTemplate, LogOut, X, Crown, ClipboardCheck, Map, Trophy, UtensilsCrossed, Tag, Megaphone, UserRound } from 'lucide-react';
import { canSeeSettings } from '@/components/settings/shell/registry';
import { hasPanicAuthority } from '@/lib/emergency-capability';
import { showsAlertSetup, showsAlertTrigger } from '@/lib/emergency-content';
import { EmergencyTriggerModal } from '../emergency/EmergencyTriggerModal';
import { usePendingAssets, useSubmissions, useTenantBranding } from '@/hooks/use-api';
import { useTenantCopy } from '@/hooks/use-tenant-copy';
import { showsSportsNav } from '@/lib/sports-nav';
import { useTenantStatus } from '@/hooks/use-api';
import { useEmergencyDrillOnly } from '@/hooks/use-emergency-drill';
import type { TenantBranding } from '@/lib/branding';
import { readLogoBackground } from '@/components/branding/logo-backdrop';
import { BrandMark, decodeBrandText, type BrandIdentity } from './BrandMark';
import { useTranslations } from 'next-intl';

// Must match the PER-TENANT key format BrandStyleInjector writes to.
// Mobile-Claude's cross-tenant fix moved the injector to per-tenant
// keys but the Sidebar was still reading the legacy global key, which
// is always empty after migration. That left the sidebar stuck on
// default "VenueOS" branding no matter what the tenant adopted.
const BRAND_LS_PREFIX = 'edu-cms-branding-cache-v1:';

/**
 * A soft shadow at the edge of the page links where more is hidden, and only
 * there. No script: two shadows stay with the box (`scroll`), and two white
 * covers move with the links (`local`), so a cover lies over the shadow
 * exactly when that end of the list is in view.
 */
const MORE_LINKS_SHADOW: React.CSSProperties = {
  backgroundImage: [
    'linear-gradient(#fff 40%, rgba(255,255,255,0))',
    'linear-gradient(rgba(255,255,255,0), #fff 60%)',
    'linear-gradient(rgba(15,23,42,0.11), rgba(15,23,42,0))',
    'linear-gradient(rgba(15,23,42,0), rgba(15,23,42,0.11))',
  ].join(', '),
  backgroundPosition: 'top, bottom, top, bottom',
  backgroundSize: '100% 32px, 100% 32px, 100% 12px, 100% 12px',
  backgroundAttachment: 'local, local, scroll, scroll',
  backgroundRepeat: 'no-repeat',
};

export function Sidebar() {
  const t = useTranslations();
  const pathname = usePathname() || '';
  const activeTenant = useAppStore((state) => state.activeTenant);
  const user = useAppStore((state) => state.user);
  const logout = useAppStore((state) => state.logout);
  const mobileSidebarOpen = useAppStore((state) => state.mobileSidebarOpen);
  const setMobileSidebarOpen = useAppStore((state) => state.setMobileSidebarOpen);

  // Client-only hydration gate — prevents SSR/client mismatch for user-dependent content
  const [mounted, setMounted] = useState(false);
  useEffect(() => { setMounted(true); }, []);

  // Emergency modal trigger (moved from TopToolbar to match design spec)
  const [emergencyModalOpen, setEmergencyModalOpen] = useState(false);
  const isEmergencyActive = useAppStore((s) => s.isEmergencyActive);
  // A practice drill is worded as one (launch QA U16) — no query of its own.
  const drillOnly = useEmergencyDrillOnly();
  // 2026-05-25 — operator: "we dont show the emergency button by
  // default unless you enable the emergency content, becuase then
  // you could trigger something that doesnt exist." Since 2026-10-26 every
  // alert type has standard wording, so nothing is missing on a new school:
  // the trigger shows wherever alerts are on (2026-12-25), and a small
  // "Set up alerts" link stands under it until the school has content of
  // its own.
  // 2026-12-02 — "any" means all six types and their portrait twins
  // (`hasAlertContent`); it used to be Lockdown, Weather and Evacuate only,
  // so a school with only Hold, Secure or Medical saw "Set up alerts". And
  // the nudge is for someone who can act on it: delegated staff cannot open
  // Emergency settings, so they always get the trigger (`showsAlertTrigger`).
  const sidebarParams = useParams();
  const sidebarSchoolId = sidebarParams?.schoolId as string | undefined;
  // Shell-polled (DashboardLayout); this observer only reads the cache.
  const { data: tenantInfo } = useTenantStatus({ poll: false });

  // Tenant branding for sidebar header. Reads from the PER-TENANT LS
  // cache written by <BrandStyleInjector> + re-fires on the
  // 'branding:update' event so newly-adopted brands repaint the header
  // live. Defaults to VenueOS when no branding is set for this
  // tenant. The cache key depends on the active tenantId; re-reads
  // whenever that changes so tenant-switch picks up the other
  // tenant's brand immediately.
  //
  // Network self-heal goes through the shared `useTenantBranding()`
  // hook (60s staleTime + 3-retry backoff). Pre-2026-05-26 every
  // branding-aware component ran its own raw `/branding/me` fetch on
  // mount — Sidebar, BrandStyleInjector, BrandingProvider, dashboard,
  // templates, settings card. That added up to ~8 round trips per
  // navigation. The hook collapses them to ONE per minute per tab.
  const userTenantId = user?.tenantId || null;
  const [brandingEntry, setBrandingEntry] = useState<{ tenantId: string | null; data: TenantBranding | null }>({ tenantId: null, data: null });
  const branding = brandingEntry.tenantId === userTenantId ? brandingEntry.data : null;
  // Shared cache subscription. If another component has already loaded
  // /branding/me within the last 60s, this returns instantly without a
  // network call. Otherwise React Query fires one fetch with the
  // 3-retry backoff that used to live inline in this file.
  const { data: brandingFromQuery } = useTenantBranding();

  // LS-first read (zero-flicker on route changes / new tabs where the
  // React Query cache is still cold). Same per-tenant key the
  // BrandStyleInjector writes to.
  useEffect(() => {
    const setBranding = (data: TenantBranding | null) => setBrandingEntry({ tenantId: userTenantId, data });
    const read = () => {
      try {
        if (userTenantId) {
          const raw = localStorage.getItem(BRAND_LS_PREFIX + userTenantId);
          if (raw) {
            setBranding(JSON.parse(raw));
            return;
          }
        }
        setBranding(null);
      } catch { setBranding(null); }
    };
    read();

    const onUpdate = (e: Event) => {
      const detail = (e as CustomEvent<TenantBranding>).detail;
      if (detail) setBranding(detail);
    };
    window.addEventListener('branding:update', onUpdate as EventListener);
    window.addEventListener('storage', read);
    return () => {
      window.removeEventListener('branding:update', onUpdate as EventListener);
      window.removeEventListener('storage', read);
    };
  }, [userTenantId]);

  // Cross-tab self-heal: when the shared React Query fetch lands (or
  // returns from cache), reflect it into local state + LS cache.
  // Mirrors the old inline self-fetch but with one network call shared
  // across the whole app instead of one per component.
  //
  // Null is a legitimate state (tenant has no branding row) — fall
  // back to VenueOS default by clearing the state. Errors are handled
  // by useTenantBranding's retry config so we don't need a catch.
  useEffect(() => {
    const setBranding = (data: TenantBranding | null) => setBrandingEntry({ tenantId: userTenantId, data });
    if (!userTenantId) return;
    if (brandingFromQuery) {
      setBranding(brandingFromQuery);
      try {
        localStorage.setItem(BRAND_LS_PREFIX + userTenantId, JSON.stringify(brandingFromQuery));
      } catch {}
    } else if (brandingFromQuery === null) {
      // Resolved, and the tenant has NO branding row: never adopted, or just
      // reset. The comment above always said "clear the state" — the code only
      // handled the non-null side, so after a reset the header kept painting the
      // OLD brand it had read from this browser's localStorage copy (which
      // nothing removed either) until a second reload. `undefined` is "still
      // loading / errored" and must not clear anything.
      setBranding(null);
      try {
        localStorage.removeItem(BRAND_LS_PREFIX + userTenantId);
      } catch {}
    }
  }, [brandingFromQuery, userTenantId]);

  // 2026-05-03 — VenueOS rebrand. Brand name fallback chain:
  //   1. Tenant's custom branding.displayName (if they set one)
  //   2. Vertical-aware default ("VenueOS" for K12, "VenueOS" for
  //      everyone else — gym/retail/corporate/qsr/fashion don't want
  //      "VenueOS" branding everywhere when they signed up as
  //      something else entirely).
  const tenantCopyForBrand = useTenantCopy();
  // 2026-05-26 — operator: "the & sign shows in text in the actual app"
  // after scraping dominos.com. Branding cached BEFORE the scraper's
  // entity-decode fix may have "Pizza Delivery &amp; Carryout" sitting
  // in the DB. `decodeBrandText` (shared with BrandMark so both surfaces
  // decode identically) covers that AND any other surface that drops an
  // undecoded meta-tag value into the brand.
  const brandName = decodeBrandText((mounted && branding?.displayName) || tenantCopyForBrand.defaultBrandName);
  const brandTagline = decodeBrandText(mounted ? branding?.tagline : '');
  // 2026-09-21 — the logo's five branches (img + its 404 fallback, inline
  // SVG, initials chip, the default VenueOS mark) moved to <BrandMark /> so
  // the PHONE can render them too; this sidebar is md:-only, which is why
  // mobile carried no branding at all. The READ stays here on purpose — the
  // LS-first + shared-query + `branding:update` chain above is what decides
  // when this header repaints, and BrandMark is handed the result rather
  // than resolving its own.
  const brandIdentity: BrandIdentity = {
    mounted,
    brandName,
    isCustomName: !!brandName && brandName !== tenantCopyForBrand.defaultBrandName,
    logoUrl: mounted ? branding?.logoUrl || null : null,
    logoSvgInline: mounted ? branding?.logoSvgInline || null : null,
    logoBackground: readLogoBackground(branding),
  };

  // Below md the sidebar is an off-canvas drawer; closed, it must be inert.
  const isPhoneWidth = useIsMobile();
  const drawerHidden = isPhoneWidth && !mobileSidebarOpen;

  // Close the mobile sidebar whenever the route changes
  useEffect(() => { setMobileSidebarOpen(false); }, [pathname, setMobileSidebarOpen]);

  // Close on Escape while open
  useEffect(() => {
    if (!mobileSidebarOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setMobileSidebarOpen(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mobileSidebarOpen, setMobileSidebarOpen]);

  // Order: Dashboard → Screens → Assets → Templates → Playlists →
  // Settings. Assets sits between Screens and Templates because the
  // operator's day-to-day flow is "check my screens, upload content,
  // then build/tweak templates" — not the reverse. (Integration Lead
  // asked for the swap.)
  //
  // Hydration safety: `activeTenant` is a Zustand value backed by
  // sessionStorage and is unavailable during SSR. Building hrefs from it
  // unconditionally produced server markup like `/null/templates` that
  // mismatched the post-hydration `/springfield-elementary/templates`,
  // throwing a hydration warning in every console. Gate the tenant slug
  // on `mounted` so the server + first client paint render the same
  // stable href ("#"), then re-render with the real path after hydration.
  const tenantSlug = mounted && activeTenant ? activeTenant : null;
  const hrefFor = (path: string) => (tenantSlug ? `/${tenantSlug}${path}` : '#');
  // VenueOS Sports — the live scoreboard + game-day control surface
  // is only relevant to SPORTS-vertical tenants, so the nav entry is
  // gated on the tenant's vertical. `mounted` gate keeps SSR + first
  // client paint identical (same hydration-safety pattern as isAdmin
  // below) — the Sports item appears one render tick after mount.
  // Operator (2026-05-19): "the sports menu should only show when you
  // pick the sports venue type, not the others."
  // 2026-09-27 — K-12 schools too (K-12 sports launch); see lib/sports-nav.ts.
  const isSportsVertical = mounted && showsSportsNav(tenantCopyForBrand);
  // Menu & pricing console — the food verticals that run menu/drink boards
  // (QSR / RESTAURANT / BAR) PLUS retail, which uses it as a multi-location
  // price book. Same vertical-gate pattern as Sports above; /menu is still
  // reachable by URL for other verticals. 2026-07-24: added QSR + BAR (they
  // were wrongly excluded — they're the primary menu-board verticals), and
  // retail relabels the entry "Pricing" (below) since "Menu" reads as food.
  const isMenuVertical =
    mounted && ['QSR', 'RESTAURANT', 'BAR', 'RETAIL'].includes(tenantCopyForBrand.vertical);
  const isRetailPricing = mounted && tenantCopyForBrand.vertical === 'RETAIL';
  // Sports is admin + Editor only (operator 2026-06-09: "lock viewer out of
  // the sports, only admin and editor"). Hide the nav entry for a
  // RESTRICTED_VIEWER; the /sports routes also RoleGate them out by URL.
  // Hydration-safe: gated together with isSportsVertical's `mounted`.
  const sportsAllowed = isSportsVertical && user?.role !== 'RESTRICTED_VIEWER';
  const navItems = [
    { name: t('nav.dashboard'), href: hrefFor('/dashboard'), icon: LayoutDashboard },
    // Floor-plans is now a tab inside Screens (List | Floor Plans toggle),
    // not a standalone sidebar entry — operator pointed out the duplicate
    // "this is just another way to look at screens" was sidebar bloat.
    { name: t('nav.screens'), href: hrefFor('/screens'), icon: MonitorPlay },
    { name: t('nav.assets'), href: hrefFor('/assets'), icon: Upload },
    { name: t('nav.templates'), href: hrefFor('/templates'), icon: LayoutTemplate },
    { name: t('nav.playlists'), href: hrefFor('/playlists'), icon: Folders },
    // Sports (live scoreboard + game-day control) — only for
    // SPORTS-vertical tenants. K-12 / GYM / RESTAURANT / etc. don't
    // see it. /sports is still reachable by typing the URL.
    ...(sportsAllowed
      ? [{ name: t('nav.sports'), href: hrefFor('/sports'), icon: Trophy }]
      : []),
    // Menu & pricing (multi-location price book + 86). Retail sees it as
    // "Pricing" with a price-tag icon; food verticals see "Menu" with cutlery.
    ...(isMenuVertical
      ? [{
          name: isRetailPricing ? t('nav.pricing') : t('nav.menu'),
          href: hrefFor('/menu'),
          icon: isRetailPricing ? Tag : UtensilsCrossed,
        }]
      : []),
    // Emergency → Broadcast (2026-10-22). The page existed only behind the
    // dashboard's "Emergency Console" button; nothing in the navigation
    // reached it. Gated on the same capability the API honours for
    // POST /emergency/broadcast (@RequireRoles admins + @AllowPanicBypass
    // canTriggerPanic) — `hasPanicAuthority`, the one shared answer. Mounted-
    // gated like the admin set below (user lives in localStorage).
    ...(mounted && hasPanicAuthority(user)
      ? [{ name: t('nav.broadcast'), href: hrefFor('/emergency/broadcast'), icon: Megaphone }]
      : []),
    // Owner decision 1 (Settings simplification, 2026-10-24): Editors and
    // Viewers do not see Settings — everything they can change about
    // themselves is in My account. Mounted-gated like the admin set below
    // (`user` lives in storage, so SSR and the first paint show Settings).
    ...(mounted && user && !canSeeSettings(user.role)
      ? [{ name: t('nav.account'), href: hrefFor('/account'), icon: UserRound }]
      : [{ name: t('nav.settings'), href: hrefFor('/settings'), icon: Settings }]),
  ];

  // Hydration safety: `user` is loaded from localStorage on the client
  // only, so SSR sees `isAdmin = false`. Without the `mounted` gate the
  // admin links would appear on the client only after hydration,
  // producing a "extra element" hydration mismatch error. Always
  // render the same nav set on server + client's first paint; flip
  // to the admin set on the next render after mount.
  const isAdmin = mounted && (user?.role === 'SUPER_ADMIN' || user?.role === 'DISTRICT_ADMIN' || user?.role === 'SCHOOL_ADMIN');

  // Pending-review badge count. Hooks are gated on isAdmin so they
  // stay dormant for CONTRIBUTOR / RESTRICTED_VIEWER tabs (otherwise
  // every non-admin would fire a recurring 403 against /assets/pending
  // and /submissions every 30s just to render a sidebar they don't
  // even see).
  //
  // 2026-05-23 launch audit P1 #10 fix: the badge used to call ONLY
  // usePendingAssets, so any CONTRIBUTOR Submission (Sprint 1.5 path)
  // never surfaced as a pending-review notification to admins —
  // exactly the case the original "BOTH pending sources" comment
  // intended to handle. Now we also call useSubmissions({status:
  // 'PENDING'}) and sum both counts. Either source firing raises the
  // badge; submissions are counted as "items awaiting your review."
  const pendingAssetsQ = usePendingAssets(isAdmin);
  const pendingSubmissionsQ = useSubmissions({ status: 'PENDING', enabled: isAdmin });
  const pendingAssetCount = Array.isArray(pendingAssetsQ.data) ? pendingAssetsQ.data.length : 0;
  const pendingSubmissionCount = Array.isArray(pendingSubmissionsQ.data) ? pendingSubmissionsQ.data.length : 0;
  const pendingCount = pendingAssetCount + pendingSubmissionCount;

  // One reviews entry, not two. Operator reported the duplicate
  // ("Review Queue" + "Reviews") was confusing. The Sprint 1.5
  // reviewer workflow (bundled submissions) is now the primary path.
  // Standalone-asset approval still works at /assets/review but isn't
  // surfaced in the sidebar — submissions cover the workflow gap.
  // Badge counts BOTH pending sources so operators see a unified
  // "stuff awaiting your review" number.
  // 2026-05-19 — operator: "put audit logs under settings, no need for
  // its own tab." Audit Log dropped from the standalone sidebar nav; it
  // now lives as a card on the Settings page (→ /audit route unchanged).
  const adminNavItems = [
    { name: t('nav.reviews'), href: hrefFor('/reviews'), icon: ClipboardCheck, badge: pendingCount > 0 ? pendingCount : null },
    // 2026-10-12 — the owner console was reachable only through the tiny
    // SUPER ADMIN badge under the user's name (Greg typed /admin and got a 404).
    ...(user?.role === 'SUPER_ADMIN'
      ? [{ name: t('nav.ownerConsole'), href: '/super', icon: Crown, badge: null }]
      : []),
  ];

  return (
    <>
      {/* Brand-aware hover rule injected inline so Tailwind arbitrary-value
          classes don't fight with the CSS var. Scoped to this sidebar only. */}
      <style>{`
        .sidebar-nav-item:hover { color: var(--brand-primary, #4f46e5); }
      `}</style>
      {/* Mobile backdrop — only shown when drawer is open */}
      {mobileSidebarOpen && (
        <button
          type="button"
          aria-label={t('toolbar.closeMenu')}
          onClick={() => setMobileSidebarOpen(false)}
          // 2026-06-16 mobile-perf: dropped backdrop-blur-sm. This backdrop is
          // mobile-only (md:hidden) so the blur was pure phone-GPU cost while
          // the drawer is open; the slate-900/40 scrim alone dims the page.
          className="md:hidden fixed inset-0 z-30 bg-slate-900/40 animate-in fade-in duration-150"
        />
      )}

      <aside
        className={cn(
          "flex flex-col bg-white border-r border-slate-100/50 shadow-[4px_0_24px_rgba(0,0,0,0.02)]",
          // Desktop: part of the flex flow
          "md:static md:h-full md:w-72 md:translate-x-0 md:z-20",
          // Mobile: fixed drawer, slide in/out
          // 2026-05-28 mobile-UX: h-screen → h-dvh so the drawer tracks the
          // live mobile viewport (URL-bar chrome) and its footer Sign-out
          // isn't pushed below the fold on iOS Safari.
          "fixed top-0 left-0 h-dvh w-72 max-w-[85vw] z-40 transition-transform duration-300 ease-out",
          mobileSidebarOpen ? "translate-x-0" : "-translate-x-full md:translate-x-0"
        )}
        aria-label={t('nav.primaryNavigation')}
        // Below md the rail is an off-canvas drawer. While it is closed it is
        // hidden from assistive tech AND out of the tab order: `aria-hidden`
        // alone left its links focusable, so Tab walked into an invisible
        // menu. `inert` does both, and follows the viewport through a media
        // query instead of one window.innerWidth read at render time.
        aria-hidden={drawerHidden || undefined}
        inert={drawerHidden}
      >
        <div className="shrink-0 min-h-[73px] flex items-start px-5 pt-4 pb-3 justify-between gap-2">
          {/* A div, not an h1: every page has its own h1, and the brand name
              made two on each (2026-12-04). Same classes, same look. */}
          <div data-testid="sidebar-brand" className="text-xl font-extrabold tracking-tight text-slate-800 flex items-start gap-3 min-w-0 flex-1">
            {/* The tenant mark. Every branch it used to draw inline here
                (img + 404 fallback, inline SVG, initials chip, the default
                VenueOS hex) now lives in <BrandMark /> so the phone chrome
                can draw the same thing — this rail is md:-only, which is why
                a phone showed no logo at all. `decorative`: the brand name is
                printed right below by this header, so the mark must not be
                announced a second time. */}
            <BrandMark size="md" decorative identity={brandIdentity} />
            {/* 2026-05-25 — restored takeover sprint #1 (originally
                d7bc089, lost in the 2026-05-07 NUCLEAR REVERT). Brand
                name + tagline subtitle stacked. Tagline only renders
                when the tenant explicitly set one in the wizard so
                unbranded tenants stay clean. */}
            {/* 2026-09-21 — `min-w-[7rem]`, not `min-w-0`: the flex algorithm
                hands a wide wordmark its full 160px chip FIRST and this column
                only got the 76px left over, so `break-words` split the name
                mid-word. A floor here makes the chip (no longer shrink-0)
                yield instead; 7rem holds "Springfield" / "Elementary" whole at
                text-base. */}
            <div className="flex flex-col min-w-[7rem] flex-1 gap-0.5">
              <span
                title={brandName}
                // 2026-05-09 — operator's "Los Medanos College" was
                // truncating to "Los Medanos Col..." in the sidebar
                // header. Real-world school names commonly run 18-30
                // chars; allow wrapping to 2 lines with leading-tight
                // so the row stays compact. Font size scales down
                // when the name is long enough to wrap.
                className={cn(
                  'bg-clip-text text-transparent bg-gradient-to-r from-slate-900 to-slate-700',
                  'line-clamp-3 leading-[1.1] break-words',
                  // 2026-06-08 — a beta customer's "ARC Imaging Resources"
                  // (21 chars) clipped to "ARC Imagin…": 21 ≤ the old >24
                  // threshold kept it at text-xl, which overflows the narrow
                  // header past 2 lines. The single-threshold approach has
                  // been re-tuned 3× (18→24→…) and keeps breaking on the
                  // next edge case. Replaced it with a graduated scale that
                  // keeps names up to ~36 chars legible, and bumped the clamp
                  // 2→3 so the final word is never cut.
                  brandName.length > 28 ? 'text-sm' : brandName.length > 16 ? 'text-base' : 'text-xl',
                )}
              >
                {brandName}
              </span>
              {brandTagline && (
                <span
                  // 2026-08-25 — operator: "why clip the text under the name
                  // and logo, wrap it at least". The name above already wraps
                  // (line-clamp-3 + break-words); the tagline was still on a
                  // single-line `truncate`, so a scraped meta-description got
                  // cut mid-phrase with the rest only reachable by hover —
                  // which is nothing at all on a touch device. Wraps to two
                  // lines now, long words broken so a URL-ish tagline can't
                  // widen the rail. `title` stays for the overflow case.
                  className="text-[11px] font-medium text-slate-500 leading-snug line-clamp-3 break-words"
                  title={brandTagline}
                >
                  {brandTagline}
                </span>
              )}
            </div>
          </div>
          {/* Close button — only on mobile */}
          <button
            type="button"
            onClick={() => setMobileSidebarOpen(false)}
            className="md:hidden p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100"
            aria-label={t('toolbar.closeMenu')}
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* 2026-12-25 — the page links are the only part that gives way: when
            the menu is taller than the window they scroll, and the Emergency
            button and the name card below stay whole and in place. Windows
            800 px high and under (a 13-inch laptop's browser is 758) get
            tighter rows, 40 px, so that all of it fits; the phone drawer
            keeps its taller ones for a finger. */}
        <nav className="min-h-0 pt-6 md:[@media(max-height:800px)]:pt-3 px-4 space-y-1 overflow-y-auto" style={MORE_LINKS_SHADOW}>
          {/* a11y wave (2026-08-24) — text-slate-400 on white is 2.63:1,
              below WCAG AA's 4.5:1 floor for normal/bold text this size
              (confirmed via axe-core, apps/web/scripts/a11y-audit.ts).
              text-slate-500 measures ~4.76:1 against white. */}
          <div className="text-[11px] font-bold uppercase tracking-widest text-slate-500 mb-4 md:[@media(max-height:800px)]:mb-2 px-4">
            {t('nav.mainMenu')}
          </div>
          {/*
            BULLETPROOF HYDRATION GATE
            ──────────────────────────
            Two prior attempts at fixing the SSR/CSR mismatch failed:

              v1 (35a504e): gated navItems hrefs on `mounted` via
                hrefFor() returning "#" until client hydration. This
                fixed the /null/templates SSR mismatch BUT made all 6
                Link children share the same key="#" during the SSR →
                first-paint window, which React's reconciler can't
                match 1:1 to the post-mount unique-keyed list. Result:
                operator saw 2 of every nav entry, and only one of
                each set actually navigated.

              v2 (5d57339): switched key={item.href} to key={item.name}
                so keys stay unique. Still landed double DOM in some
                hydration paths because the value transition on `href`
                between SSR and client triggers Next.js's Link to
                remount in a way that interacts badly with the rest
                of the tree.

            v3 (this commit): pre-mount render a SKELETON list — 6+
            placeholder rows with stable unique keys (`placeholder-N`)
            and no Link / no href at all. Server-side and first
            client-side paint render IDENTICAL DOM. After `mounted`
            flips to true, the placeholder set unmounts and the real
            Link list mounts in one clean transition. Zero key
            collision, zero href mismatch, zero double-DOM window.
          */}
          {!mounted ? (
            // 6 main + 2 admin = 8 placeholder rows. Render the 8
            // even when not admin so the layout-shift on tenant
            // hydration is consistent for everyone (admin/contributor/
            // viewer) — the right column gets its content first; this
            // sidebar size stays steady.
            Array.from({ length: 8 }, (_, i) => (
              <div
                key={`sidebar-placeholder-${i}`}
                aria-hidden="true"
                className="flex items-center gap-3.5 px-4 py-3.5 md:[@media(max-height:800px)]:py-[9px] rounded-2xl"
              >
                <div className="w-5 h-5 rounded bg-slate-100" />
                <div className="h-4 w-28 rounded bg-slate-100" />
              </div>
            ))
          ) : (
          (navItems.map(i => ({ ...i, badge: null as number | null })).concat(isAdmin ? adminNavItems : [])).map((item) => {
            const isActive = pathname.startsWith(item.href);
            return (
              <Link
                key={item.name}
                href={item.href}
                // The current page is announced, and the forced-colors
                // (Windows high-contrast) rule in globals.css keys on it: the
                // tint pill and the brand bar both vanish in that mode.
                aria-current={isActive ? 'page' : undefined}
                onClick={() => setMobileSidebarOpen(false)}
                className={cn(
                  // P0-9 (mobile-UX audit 2026-05-29): the active item was
                  // `bg-[color-mix(in_srgb,var(--brand-primary)_8%,transparent)]`
                  // — a Tailwind arbitrary `color-mix()` class that the dev
                  // codegen renders as the SOLID brand color, not the intended
                  // 8% tint (same arbitrary-class-codegen failure as the
                  // Fredoka/logo bugs). With the label also set to
                  // `var(--brand-primary)` that was indigo-text-on-indigo-bg —
                  // an invisible active label. Fixed with a standard, codegen-
                  // safe `bg-indigo-50` tint pill + a dark, always-legible
                  // label (`text-slate-900`); the brand color is still carried
                  // by the left indicator bar and the icon (inline styles
                  // below), so the active state stays on-brand AND readable on
                  // any palette. Applies to desktop static sidebar + mobile
                  // drawer (shared render block).
                  "flex items-center gap-3.5 px-4 py-3.5 md:[@media(max-height:800px)]:py-[9px] rounded-2xl text-[14px] font-bold transition-all duration-300 group relative overflow-hidden",
                  isActive
                    ? "bg-indigo-50 text-slate-900 shadow-[0_2px_10px_rgba(99,102,241,0.05)]"
                    : "sidebar-nav-item text-slate-500 hover:bg-slate-50"
                )}
              >
                {/* Active Indicator Bar — the tenant ACCENT (2026-12-11, owner:
                    "I don't see the accent color anywhere"). Primary stays on
                    the icon, so the active row carries both brand colours.
                    The line role is ≥3:1 on white (lib/branding.ts accentVars). */}
                {isActive && (
                  <div className="absolute left-0 top-1/2 -translate-y-1/2 w-1 h-6 rounded-r-full" style={{ background: 'var(--tenant-accent-line, #ec4899)', boxShadow: '0 0 8px color-mix(in srgb, var(--tenant-accent-line, #ec4899) 50%, transparent)' }} />
                )}
                <item.icon
                  className={cn(
                    "w-[22px] h-[22px] transition-transform duration-300",
                    isActive ? "scale-110 drop-shadow-sm" : "group-hover:scale-110"
                  )}
                  // Keep the active icon on-brand for color identity while the
                  // label stays a high-contrast slate-900 (set on the Link).
                  style={isActive ? { color: 'var(--brand-primary, #3730a3)' } : undefined}
                />
                <span className="flex-1">{item.name}</span>
                {/* Admin-only pending-review count. Shown on the Review
                    Queue row when there's at least one asset waiting on
                    approval so admins don't have to navigate in to check. */}
                {item.badge != null && item.badge > 0 && (
                  <span className="ml-auto inline-flex items-center justify-center min-w-[22px] h-[22px] px-1.5 rounded-full bg-rose-500 text-white text-[11px] font-bold shadow-sm">
                    {item.badge > 99 ? '99+' : item.badge}
                  </span>
                )}
              </Link>
            );
          })
          )}
        </nav>

          {/* Emergency trigger — sits right under the last nav item
              (Audit Log for admins, Settings otherwise), matching the
              live-preview mockup.

              2026-05-25 — hidden by default when no emergency content
              has been configured, replaced by a small "Set up alerts"
              link that points to the configure page. 2026-12-25 — only
              where alerts are switched off; elsewhere the trigger shows and
              the link stands under it.
              2026-09-21 correction: the original justification here
              ("a trigger would push empty content — screens go to the
              override view but show nothing") is NOT what happens. The
              manifest's bulletproof fallback (screens.controller.ts,
              `DEFAULT_EMERGENCY`) locks every screen to a plain red
              board with a generic "<TYPE> PROTOCOL ACTIVE" message, and
              /panic is not gated at all. This gate is a setup nudge for
              a brand-new tenant, not a safety mechanism.
              Once ANY type (of six, landscape or portrait) is set, the
              setup link goes. ALWAYS rendered when an emergency is
              already active (it becomes "Emergency Active" status
              instead of a trigger) regardless of config state. */}
          {/* CAPABILITY, NOT ROLE (2026-12-02). This was
              `<RoleGate allowedRoles={['admin']}>`, so staff an administrator
              had deliberately given alert authority saw no trigger on a
              desktop — the phone header and /panic already followed the
              capability. `hasPanicAuthority` is the one shared answer (it
              mirrors the API's @RequireRoles + @AllowPanicBypass);
              `mounted` keeps SSR and the first paint identical. */}
          {mounted && hasPanicAuthority(user) && (
            <div className="shrink-0 mx-4 pt-3 mt-3 mb-4 border-t border-slate-100 px-4" data-testid="sidebar-emergency">
              {isEmergencyActive ? (
                // DRILL (launch QA U16): indigo "Drill in progress", never the
                // red live pill. Wording only.
                <div
                  data-testid="sidebar-emergency-pill"
                  data-drill={drillOnly ? 'true' : 'false'}
                  className={cn(
                    'inline-flex px-5 py-2 rounded-full text-white text-xs font-bold items-center gap-1.5 shadow-md animate-pulse',
                    drillOnly ? 'drill-palette bg-indigo-600 shadow-indigo-600/20' : 'bg-red-600 shadow-red-600/20',
                  )}
                >
                  <ShieldAlert className="w-3.5 h-3.5" />
                  {drillOnly ? t('emergency.drill.inProgress') : t('emergency.active')}
                </div>
              ) : (
              <div className="flex flex-col items-start gap-2">
              {showsAlertTrigger(tenantInfo, canSeeSettings(user?.role)) && (
                <button
                  type="button"
                  data-testid="sidebar-emergency-trigger"
                  onClick={() => setEmergencyModalOpen(true)}
                  // P1 (mobile-UX audit 2026-05-29): was `py-2` ≈ 32px tall —
                  // below the 44px touch minimum for a LIFE-SAFETY control.
                  // `min-h-[44px]` guarantees a ≥44px tap target; the pill
                  // still reads compact on desktop.
                  className="inline-flex px-5 py-2 min-h-[44px] rounded-full bg-red-600 hover:bg-red-700 active:bg-red-800 text-white text-xs font-bold items-center gap-1.5 shadow-md shadow-red-600/20 transition-colors focus:outline-none focus:ring-2 focus:ring-red-400"
                >
                  <ShieldAlert className="w-3.5 h-3.5" />
                  {t('emergency.trigger')}
                </button>
              )}
              {showsAlertSetup(tenantInfo, canSeeSettings(user?.role)) && (
                <Link
                  href={`/${sidebarSchoolId}/settings/emergency`}
                  data-testid="sidebar-emergency-setup"
                  className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-500 hover:text-rose-600 transition-colors"
                  title={t('emergency.notConfiguredTitle')}
                >
                  <ShieldAlert className="w-3.5 h-3.5" />
                  {t('emergency.setUp')}
                </Link>
              )}
              </div>
              )}
            </div>
          )}

        <div className="shrink-0 mt-auto px-4 pb-5 space-y-2">
          {/* User info + Logout */}
          <div className="flex items-center gap-3 px-3 py-2.5 rounded-xl bg-slate-50 border border-slate-100">
            <div className="w-8 h-8 rounded-lg flex items-center justify-center text-white text-[10px] font-bold shrink-0 shadow-sm" style={{ background: 'linear-gradient(135deg, var(--brand-primary, #4f46e5), color-mix(in srgb, var(--brand-primary, #4f46e5) 60%, #8b5cf6))' }} suppressHydrationWarning>
              {mounted ? userInitials(user) : ''}
            </div>
            <div className="flex-1 min-w-0" suppressHydrationWarning>
              {/* 2026-05-11 \u2014 show "Greg Schiemann" (or email if name not set)
                  on the primary line, email subdued underneath when we have
                  a real name. Operator: "say Hi Greg not gschiemann." */}
              <p className="text-[11px] font-semibold text-slate-700 truncate">
                {mounted ? (userFullName(user) || t('toolbar.user')) : '\u00A0'}
              </p>
              {/* a11y wave (2026-08-24) — same slate-400-on-white contrast
                  fix as the "Main Menu" label above. */}
              {mounted && (user?.firstName || user?.lastName) && user?.email && (
                <p className="text-[9px] text-slate-500 truncate">{user.email}</p>
              )}
              {mounted && user?.role === 'SUPER_ADMIN' ? (
                // 2026-06-26 — the only super-admin indicator now (the full-width
                // top banner was removed). Links to the Owner Console so /super
                // stays reachable from the chrome.
                <Link
                  href="/super"
                  title={t('toolbar.ownerConsoleTitle')}
                  className="inline-flex items-center gap-1 mt-0.5 px-1.5 py-[1px] rounded bg-amber-500 text-amber-950 text-[8px] font-bold uppercase tracking-wider hover:bg-amber-400 transition-colors"
                >
                  <Crown className="w-2.5 h-2.5" aria-hidden="true" />
                  {t('toolbar.superAdmin')}
                </Link>
              ) : (
                <p className="text-[9px] text-slate-500">{mounted ? (tenantCopyForBrand.roleLabel(user?.role || '') || t('toolbar.role')) : '\u00A0'}</p>
              )}
            </div>
            <button
              onClick={() => { logout(); window.location.replace('/login'); }}
              // P1 (mobile-UX audit 2026-05-29): was `p-1.5` ≈ 28px — below
              // the 44px touch minimum, and it's the only sign-out on the
              // mobile drawer. `min-w-[44px] min-h-[44px]` + centering gives a
              // ≥44px tap target without enlarging the icon; the `-mr-1.5`
              // pulls the wider hit box back to the row's right edge so the
              // visual layout is unchanged on desktop.
              className="flex items-center justify-center min-w-[44px] min-h-[44px] -mr-1.5 rounded-lg text-slate-400 hover:text-red-500 hover:bg-red-50 transition-all"
              title={t('toolbar.signOut')}
              aria-label={t('toolbar.signOut')}
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </aside>

      {emergencyModalOpen && <EmergencyTriggerModal onClose={() => setEmergencyModalOpen(false)} />}
    </>
  );
}
