"use client";

import { useEffect, useState } from 'react';
import { usePathname, useParams } from 'next/navigation';
import Link from 'next/link';
import {
  Home, FolderOpen, ListMusic, MonitorPlay,
  Trophy, LayoutTemplate, Settings, ClipboardCheck, FileClock, User,
  UtensilsCrossed, Tag, LifeBuoy, Crown, LogOut, RotateCcw, Fingerprint, Megaphone,
} from 'lucide-react';
import { hasPanicAuthority } from '@/lib/emergency-capability';
import { useAppStore } from '@/lib/store';
import { useNotifications, usePasskeys } from '@/hooks/use-api';
import { passkeysSupported } from '@/lib/passkeys';
import { useTenantCopy } from '@/hooks/use-tenant-copy';
import { showsSportsNav } from '@/lib/sports-nav';
import { useTranslations } from 'next-intl';
import { BrandMark } from './BrandMark';
import { MobileNavFrame, type MobileNavEntry } from './MobileNavFrame';
import type { MobileShell } from '@/lib/mobile-shell-pref';

/**
 * Mobile navigation v1 — ONE nav system (mobile design package §6.1–6.3).
 *
 * WHAT CHANGED AND WHY.
 *
 * The phone used to carry TWO navigation systems at once: a hamburger in the
 * header opening the desktop Sidebar as a drawer, AND a More tab opening an
 * overflow sheet. §6.3 is blunt about it — "Do not retain both a hamburger
 * menu and a More tab. That creates two navigation systems." They also
 * disagreed: the drawer reached Dashboard/Screens/Assets/Templates/Playlists/
 * Settings/Reviews plus sign-out and the owner console; the sheet reached a
 * different set and no sign-out. Which nav you used decided where you could
 * go.
 *
 * So the tab bar is now the only mobile nav, and this More sheet is a
 * SUPERSET of what the drawer reached — every drawer destination plus the
 * account row, language, help, and the rollback link. The hamburger is gone
 * from the v1 header (TopToolbar).
 *
 * §6.1 rules honored here:
 *   - five equal-width destinations: Home · Media · Playlists · Screens · More
 *   - active state = icon + label + a 2px top indicator; colour is never the
 *     only cue
 *   - 64px bar + safe-area-inset-bottom; every target ≥ 48×56
 *   - the bar hides when a full-screen workflow, modal or emergency surface
 *     owns the screen (overlayOpenCount, via the shared lock)
 *   - the badge counts actionable unread items, not raw system noise
 *
 * "Media" is §6.1's mandated tab label ("Use **Media** in the tab label and
 * **Media Library** as the page title"), and the page it opens already titles
 * itself Media Library.
 */
export function MobileNavV1({ onSwitchShell }: { onSwitchShell: (v: MobileShell) => void }) {
  const t = useTranslations();
  const pathname = usePathname() || '';
  const params = useParams<{ schoolId?: string }>();
  const schoolId = params?.schoolId || '';
  const user = useAppStore((s) => s.user);
  const activeTenant = useAppStore((s) => s.activeTenant);
  const logout = useAppStore((s) => s.logout);
  const overlayOpenCount = useAppStore((s) => s.overlayOpenCount);
  const mobileSidebarOpen = useAppStore((s) => s.mobileSidebarOpen);
  const { data: notifications } = useNotifications();
  const unreadCount = notifications?.unreadCount ?? 0;
  const tenantCopy = useTenantCopy();
  const { vertical } = tenantCopy;
  // The passkey row in the account area of the sheet (2026-09-24) — the
  // phone's counterpart of TopToolbar's account-menu entry (the avatar is
  // desktop-only on this shell). Same rule: only on a device that can hold a
  // passkey, labelled from the cached list (TopToolbar is mounted on every
  // shell and owns the one request; React Query dedupes this read).
  const [passkeyCapable, setPasskeyCapable] = useState(false);
  useEffect(() => { setPasskeyCapable(passkeysSupported()); }, []);
  const { data: passkeyList } = usePasskeys({ enabled: passkeyCapable && !!user });
  const hasPasskey = (passkeyList?.passkeys?.length ?? 0) > 0;

  const isHidden =
    pathname === '/' ||
    pathname.startsWith('/login') ||
    pathname.startsWith('/signup') ||
    pathname.startsWith('/reset-password') ||
    pathname.startsWith('/launch') ||
    pathname.startsWith('/panic') ||
    pathname.startsWith('/player') ||
    pathname.startsWith('/onboarding') ||
    /\/templates\/builder\//.test(pathname) ||
    mobileSidebarOpen ||
    // Full-screen workflows own navigation; More keeps these tabs reachable.
    overlayOpenCount > 0;

  const tenantSlug = schoolId || activeTenant || user?.tenantSlug || user?.tenantId || '';
  const base = tenantSlug ? `/${tenantSlug}` : '';
  const homeHref = base ? `${base}/dashboard` : '/';
  // Settings live under the tenant slug; off a slugged route fall back to the
  // operator's home slug (same rule as TopToolbar).
  const securityBase = base || (user?.tenantSlug ? `/${user.tenantSlug}` : user?.tenantId ? `/${user.tenantId}` : '');
  const isAdmin =
    user?.role === 'SUPER_ADMIN' || user?.role === 'DISTRICT_ADMIN' || user?.role === 'SCHOOL_ADMIN';
  // 2026-09-27 — K-12 schools too (K-12 sports launch); see lib/sports-nav.ts.
  const isSportsVertical = showsSportsNav(tenantCopy);
  const isMenuVertical = ['QSR', 'RESTAURANT', 'BAR', 'RETAIL'].includes(vertical);
  const isRetailPricing = vertical === 'RETAIL';
  const isContributor = user?.role === 'CONTRIBUTOR';

  const primaryTabs = [
    { key: 'home', label: t('nav.home'), icon: Home, href: homeHref, badge: unreadCount },
    { key: 'assets', label: t('nav.assets'), icon: FolderOpen, href: `${base}/assets` },
    { key: 'playlists', label: t('nav.playlists'), icon: ListMusic, href: `${base}/playlists` },
    { key: 'screens', label: t('nav.screens'), icon: MonitorPlay, href: `${base}/screens` },
  ];

  // §6.2 order: Templates → Sports/Menu → Reviews or My submissions →
  // Activity log → Settings → Account and language → Help and support.
  const moreItems: Array<Omit<MobileNavEntry, 'active'>> = [
    { key: 'templates', label: t('nav.templates'), icon: LayoutTemplate, href: `${base}/templates` },
    ...(isSportsVertical
      ? [{ key: 'sports', label: t('nav.sports'), icon: Trophy, href: `${base}/sports` }]
      : []),
    ...(isMenuVertical
      ? [{
          key: 'menu',
          label: isRetailPricing ? t('nav.pricing') : t('nav.menu'),
          icon: isRetailPricing ? Tag : UtensilsCrossed,
          href: `${base}/menu`,
        }]
      : []),
    // A contributor cannot approve, so the row is THEIR queue, not the
    // reviewer's (§10: "Never make a user discover permissions by receiving a
    // 403 after a high-stakes tap").
    ...(isAdmin
      ? [{ key: 'reviews', label: t('nav.reviews'), icon: ClipboardCheck, href: `${base}/reviews` }]
      : isContributor
        ? [{ key: 'mine', label: t('nav.mySubmissions'), icon: ClipboardCheck, href: `${base}/reviews?tab=mine` }]
        : []),
    ...(isAdmin
      ? [{ key: 'audit', label: t('nav.audit'), icon: FileClock, href: `${base}/audit` }]
      : []),
    // Emergency → Broadcast (2026-10-22): same capability the API honours
    // for POST /emergency/broadcast (admins + canTriggerPanic), one shared
    // answer — see Sidebar. §10: emergency discovery follows the capability.
    ...(hasPanicAuthority(user)
      ? [{ key: 'broadcast', label: t('nav.broadcast'), icon: Megaphone, href: `${base}/emergency/broadcast` }]
      : []),
    // Owner decision 1 (2026-10-24): Settings is for administrators; an
    // Editor or Viewer has My account (the next row) for everything of theirs.
    ...(isAdmin
      ? [{ key: 'settings', label: t('nav.settings'), icon: Settings, href: `${base}/settings` }]
      : []),
    { key: 'account', label: t('nav.account'), icon: User, href: `${base}/account` },
    // Language lives on the account page; §6.2 groups them as one entry.
    // /help is a top-level route, not tenant-scoped.
    { key: 'help', label: t('nav.help'), icon: LifeBuoy, href: '/help' },
    ...(user?.role === 'SUPER_ADMIN'
      ? [{ key: 'owner', label: t('nav.ownerConsole'), icon: Crown, href: '/super' }]
      : []),
  ];

  const isActive = (href: string): boolean => {
    if (href === '/') return pathname === '/';
    if (href === homeHref) return pathname === homeHref || (!!base && pathname === base);
    return pathname.startsWith(href);
  };

  return (
    <MobileNavFrame
      navLabel="Primary"
      // 2026-09-21 — the sheet is the phone's whole navigation, so it
      // identifies itself with the tenant's mark and name.
      heading={<BrandMark size="sm" showName />}
      tabs={primaryTabs.map((tab) => ({ ...tab, active: isActive(tab.href) }))}
      moreItems={moreItems.map((item) => ({ ...item, active: pathname.startsWith(item.href.split('?')[0]) }))}
      hidden={isHidden}
      footer={(close) => (
        <>
          {/* Sign-out was reachable ONLY from the drawer this sheet
              replaces. Losing it would have stranded every phone session. */}
          <div className="px-2 pb-2 pt-1 border-t border-slate-100">
            {passkeyCapable && securityBase && (
              <Link
                href={hasPasskey
                  ? `${securityBase}/account#sec-passkeys`
                  : `${securityBase}/account?add=passkey`}
                data-testid="passkey-menu-entry"
                onClick={() => close()}
                className="flex items-center gap-3 px-3 min-h-[48px] rounded-xl text-slate-700 transition-colors active:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-slate-400"
              >
                <Fingerprint className="w-5 h-5 shrink-0" aria-hidden />
                <span className="text-[14px] font-semibold">
                  {hasPasskey ? t('toolbar.managePasskeys') : t('toolbar.setUpPasskey')}
                </span>
              </Link>
            )}
            <button
              type="button"
              onClick={() => { close(); logout(); window.location.replace('/login'); }}
              className="w-full flex items-center gap-3 px-3 min-h-[48px] rounded-xl text-rose-600 hover:bg-rose-50 focus:outline-none focus:ring-2 focus:ring-rose-400"
            >
              <LogOut className="w-5 h-5 shrink-0" aria-hidden />
              <span className="text-[14px] font-semibold">{t('toolbar.signOut')}</span>
            </button>
          </div>
          {/* ROLLBACK CONTRACT — one tap back to the previous mobile
              navigation, persisted in this browser, no deploy. A SUPPORT
              tool: customers never see two navigation versions, so the
              switch is shown to platform staff only. */}
          {user?.role === 'SUPER_ADMIN' && (
            <div
              className="px-4 pb-[calc(16px+env(safe-area-inset-bottom))] pt-1"
            >
              <button
                type="button"
                data-testid="switch-classic-nav"
                onClick={() => { close(); onSwitchShell('classic'); }}
                className="w-full flex items-center justify-center gap-2 min-h-[44px] rounded-xl text-[12px] font-bold text-slate-500 hover:text-slate-800 hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-slate-400"
              >
                <RotateCcw className="w-3.5 h-3.5" aria-hidden />
                {t('nav.classicNavigation')}
              </button>
            </div>
          )}
        </>
      )}
    />
  );
}
