"use client";

import { useEffect } from 'react';
import dynamic from 'next/dynamic';
import { useTranslations } from 'next-intl';
import { usePathname } from 'next/navigation';
import { useAppStore } from '@/lib/store';
import { cn } from '@/lib/utils';
import { Sidebar } from './Sidebar';
import { MobileTabBar } from './MobileTabBar';
import { InstallPromptBanner } from './InstallPromptBanner';
import { ServiceWorkerRegistrar } from './ServiceWorkerRegistrar';
import { TopToolbar } from './TopToolbar';
import { EmergencyOverlay } from './EmergencyOverlay';
import { AuthExpirationGuard } from './AuthExpirationGuard';
import { ApiStatusBanner } from './ApiStatusBanner';
import { SupportAccessBanner } from '@/components/support-access/SupportAccessBanner';
import { StaleBundleWatcher } from './StaleBundleWatcher';
import { ProfileHydrator } from './ProfileHydrator';
import { useTenantStatus } from '@/hooks/use-api';
import { AppDialogHost } from '@/components/ui/app-dialog';
import { BrandStyleInjector } from '@/components/branding/BrandStyleInjector';
import { TemplateBrandStyle } from '@/components/branding/TemplateBrandStyle';
import { TrialStatusBar } from '@/components/billing/TrialStatusBar';
import { installSpellcheckDefault } from '@/lib/spellcheck-default';
import { useDashboardTitle } from '@/hooks/use-dashboard-title';
import { tenantAlertOn } from '@/lib/emergency-target';

const StaffInsideBar = dynamic(() => import('@/components/support-access/StaffInsideBar'), { ssr: false });

export function DashboardLayout({ children }: { children: React.ReactNode }) {
  const tw = useTranslations('builderGate');
  const t = useTranslations();
  const isEmergencyActive = useAppStore((state) => state.isEmergencyActive);
  const isStaff = useAppStore((state) => state.user?.role === 'SUPER_ADMIN');
  const setEmergencyActive = useAppStore((state) => state.setEmergencyActive);
  const { data: tenant } = useTenantStatus();
  const pathname = usePathname() || '';
  // "<Page> · <Organisation> · VenueOS" in the browser tab (WCAG 2.4.2).
  useDashboardTitle(pathname);

  // Spell check by default on every free-text field of the dashboard (owner,
  // 2026-11-23: "even when I'm typing the screen group names"). One
  // capture-phase focusin listener, no timers; fields that say
  // spellCheck={false} keep it off. Mounted HERE, the chrome of every
  // /[schoolId]/* page, so no screen surface (/player, /board, /ribbon,
  // /scorebug, /overlay, /pair) ever installs it. See lib/spellcheck-default.ts.
  useEffect(() => installSpellcheckDefault(), []);

  // Universally lock the dashboard when backend reports an emergency
  // NOTE: this hook MUST run on every render (hook-rule), so it stays above
  // any conditional return.
  //
  // 2026-10-05 — alert targeting. `emergencyStatus` only describes the
  // tenant-wide ("All screens") alert; a group or one-screen alert never
  // touches it, so the same 30 s tenant poll now also carries
  // `emergencyScopedAlertActive`. Either one locks the dashboard and puts the
  // overlay (which lists each live alert with its own all-clear) on screen.
  // The store is only written when the answer CHANGES, so an overrideId the
  // trigger modal just recorded is not wiped by the next poll.
  useEffect(() => {
    if (tenant) {
      const active = tenantAlertOn(tenant);
      // Not known (2026-12-26): the view stays as it is until a read succeeds.
      if (active !== null && active !== useAppStore.getState().isEmergencyActive) setEmergencyActive(active);
    }
  }, [tenant, setEmergencyActive]);

  // 2026-06-08 — REVERTED the "claim document focus on nav" effect that used to
  // live here (commit 1e0b0314). It was based on a misdiagnosis: the real
  // "every button needs two clicks / Control Game won't launch" cause is a
  // data-scaling main-thread FREEZE (the fleet map rebuilding ~150 markers
  // synchronously every poll — see ScreenMap.tsx + docs/research/
  // 2026-06-08-dashboard-freeze/). `activeElement===body` / `hasFocus()===false`
  // are *symptoms* of the blocked thread (queued events), not the cause, so
  // programmatically focusing #main-content fixed nothing and added per-nav
  // focus churn. Removed.

  // The V2 template builder is a full-screen workspace — strip global chrome
  // (sidebar, top toolbar, decorative blobs) so it can use the entire viewport.
  const isFullscreenWorkspace = /\/templates\/builder\//.test(pathname);
  if (isFullscreenWorkspace) {
    return (
      <>
        {/* Desktop-only notice for the builder on small viewports */}
        <div className="lg:hidden fixed inset-0 z-[9999] flex items-center justify-center p-8 bg-slate-50 text-center">
          <div className="max-w-sm space-y-4">
            <h2 className="text-xl font-bold text-slate-800">{tw('largerScreenRequired')}</h2>
            <p className="text-sm text-slate-600 leading-relaxed">
              {tw('theTemplateBuilderNeedsAtLeast')}
            </p>
            <a href={pathname.replace(/\/templates\/builder\/.*$/, '/templates')} className="inline-block px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-bold transition-colors">
              {tw('backToTemplates')}
            </a>
          </div>
        </div>
        {/* The builder's one main landmark: the root layout renders a plain
            wrapper on tenant routes (RootContentFrame) so this is not nested. */}
        <main data-dashboard-chrome="" className="hidden lg:block">
          {children}
          <AppDialogHost />
        </main>
      </>
    );
  }

  return (
    // data-dashboard-chrome scopes the forced-colors (high-contrast) rules in
    // globals.css to the dashboard; /panic and the player never carry it.
    <div data-dashboard-chrome="" className="flex h-dvh w-full bg-slate-50 overflow-hidden text-slate-900 font-sans relative">
      {/* AuthExpirationGuard redirects to /login when the session 401s
          or the user is explicitly logged out. Mounted high in the tree
          so every dashboard page is protected. */}
      <AuthExpirationGuard />
      {/* Reconnect banner — subscribes to apiFetch's retry/backoff bus and
          says "Connection trouble — reconnecting…" instead of letting an API
          outage read as "every click is broken." Renders null when idle. */}
      <ApiStatusBanner />
      {/* 2026-05-12 — operator hit "still shows gschiemann" because
          their tab was on a pre-deploy bundle. StaleBundleWatcher
          checks /api/build-info while the tab is visible (at most every
          5 min) and shows a persistent "A new version is available —
          Reload" control when the deployed SHA differs from the
          bundle's baked-in SHA. It reloads on its own only while the tab
          is hidden, clean and not on a live route (2026-11-23).
          Pairs with the kiosk player's Phase B4 stale-bundle drift
          check. */}
      <StaleBundleWatcher />
      {/* Dashboard PWA service worker — Phase 1 of the mobile roadmap.
          Registers /sw.js in production only; keeps the player's own
          SW (sw-player.js) untouched. */}
      <ServiceWorkerRegistrar />
      {/* 2026-05-12 — auto-heal sessionStorage user objects that
          predate the firstName/lastName columns. Fires one GET
          /users/me on dashboard mount when the in-memory user
          has no name fields; reconciles the store + sessionStorage
          so the greeting shows the right name without operator
          action. No-op for accounts that already have names. */}
      <ProfileHydrator />
      {/* Tenant brand paint — scoped to authed dashboard only so the
          public marketing site + /login stay in the vendor palette. */}
      <BrandStyleInjector />
      {/* The same brand on what the dashboard draws of a template. */}
      <TemplateBrandStyle />
      {/* Skip-to-content link — visible only on focus */}
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[10001] focus:px-4 focus:py-2 focus:rounded-lg focus:bg-indigo-600 focus:text-white focus:text-sm focus:font-bold focus:shadow-lg focus:outline-none focus:ring-2 focus:ring-indigo-400"
      >
        {t('toolbar.skipToMain')}
      </a>

      {/* Decorative blobs — brand-aware ambient lighting.
          2026-05-26 — operator: "the gradient box is square but the
          menu is rounded, you see the gradient bleed over the outline
          of the menu box in the top menu." Two problems with the
          previous version:
            1. Hard-coded `bg-indigo-100/50` (K-12 default) and
               `bg-emerald-50/50` (school-y green) — wrong color for
               every non-K-12 tenant. A branded Dodgers tenant saw
               indigo blobs bleeding through the topbar's semi-
               transparent backdrop, fighting the Dodger-blue chrome.
            2. The top-right blob sat AT top-0 — directly BEHIND the
               h-[73px] TopToolbar. The topbar's `bg-white/60
               backdrop-blur-xl` revealed the blob as a soft halo
               around the rounded "Dodgers" pill / bell / avatar,
               making the rectangular topbar visually leak past its
               own rounded children.
          Fixes:
            • Both blobs now read `var(--brand-primary)` via
              color-mix toward white at low opacity — picks up the
              tenant's color, falls back to indigo when no brand.
            • Top blob pushed to `top-[100px]` so it sits BELOW the
              73px topbar, no more bleed into the menu zone. */}
      {/* 2026-06-16 mobile-perf: `hidden md:block`. These are decorative
          ambient-glow blobs with blur-[100px]/[120px] — on a phone GPU a blur
          radius that large relative to the viewport is a heavy per-frame
          composite, and it sits BEHIND the toolbar's backdrop-blur, so every
          repaint (a tab tap, the More sheet sliding up) re-blurs them. They're
          imperceptible decoration on a 390px screen; desktop keeps the ambiance. */}
      <div
        className="hidden md:block absolute top-[100px] right-0 w-96 h-96 rounded-full blur-[100px] pointer-events-none -z-0"
        style={{
          background: 'color-mix(in srgb, var(--brand-primary, #6366f1) 12%, transparent)',
        }}
      />
      <div
        className="hidden md:block absolute bottom-0 left-64 w-[500px] h-[500px] rounded-full blur-[120px] pointer-events-none -z-0"
        style={{
          background: 'color-mix(in srgb, var(--brand-primary, #10b981) 8%, transparent)',
        }}
      />
      <Sidebar />
      <div className="flex-1 flex flex-col min-w-0 relative">
        {/* 2026-06-26 — the full-width amber "Super Admin Mode" banner was
            removed from the top of every page (operator: "remove the huge super
            admin banner from on top of the page, just leave it on the bottom
            left under the username"). The role indicator lives in the Sidebar
            user card; that badge now links to the Owner Console. */}
        <TopToolbar />
        {/* 2026-10-11 — "VenueOS support has access until …, End now". Renders
            null unless VenueOS currently has (or is asking for) access to this
            organisation; never for a SUPER_ADMIN. A line across the page, so it
            belongs in this column: the wrapper outside it is a row. */}
        <SupportAccessBanner />
        {/* 2026-12-26 — the same line for our own staff while they are inside a
            customer's dashboard: whose it is, until when, and "Leave". Nothing
            in VenueOS's own organisations or in their own, so it is not the
            banner that was removed on 2026-06-26. Its code loads for staff only. */}
        {isStaff && <StaffInsideBar />}
        {/* 2026-10-11 — self-serve trial / billing line ("12 days left in your
            free trial · Add payment"). Renders nothing for paying, invoice,
            comp and legacy-pilot customers. One cached read, never polled. */}
        <TrialStatusBar />
        <main
          id="main-content"
          tabIndex={-1}
          className={cn(
            // pb-24 on mobile reserves room for MobileTabBar's 56px height
            // + safe-area-inset. On desktop the tab bar is gone but the bug
            // button (fixed, bottom-6, 36px) is not: md:pb-20 lets the last
            // row of any page scroll CLEAR of it. At md:pb-8 it sat on top of
            // the playlists page's "next page" arrow (Greg, 2026-09-28).
            //
            // z-index intentionally NOT set here (was z-10). Setting a
            // z-index on <main> creates a stacking context which traps
            // every fixed/absolute modal inside it — those modals'
            // z-index values are then compared only within main's context
            // (z-10) against TopToolbar's z-20, so all in-page modals
            // lose to the toolbar no matter how high their own z-index is.
            // Removing z-10 lets fixed modals (z-50 picker, z-[10000]
            // dialogs) compete at the parent stacking-context level where
            // they correctly win over TopToolbar (z-20). The decorative
            // blobs use -z-0 and still paint behind page content via DOM
            // order (they precede main in the tree) so nothing regresses.
            "flex-1 overflow-y-auto p-4 sm:p-6 md:p-8 pb-24 md:pb-20 transition-all duration-300 relative",
            // outline-none: we programmatically focus #main-content on load/nav
            // (the two-click-bug fix) — never show a focus ring for that.
            "outline-none focus:outline-none",
            isEmergencyActive ? "pointer-events-none opacity-50 blur-sm" : ""
          )}
        >
          <div className="max-w-7xl mx-auto space-y-6 md:space-y-8">
            {children}
          </div>
        </main>
      </div>

      {/* Mobile-only bottom tabs. Hidden via internal md:hidden class
          (kept inside the component so we don't have to think about
          when to render here). */}
      <MobileTabBar />
      {/* "Install to Home Screen" prompt — appears once per user, mobile-
          only, after a 12s warm-up so it doesn't pop on first touch. */}
      <InstallPromptBanner />

      {isEmergencyActive && <EmergencyOverlay />}
      <AppDialogHost />
    </div>
  );
}
