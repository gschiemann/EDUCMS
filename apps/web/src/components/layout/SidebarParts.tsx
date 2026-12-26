'use client';

/**
 * The two pieces of the side menu the owner console (/super) draws as well:
 * one menu row and the account card. Moved out of Sidebar.tsx unchanged, so
 * the customer app and the console cannot drift apart.
 */
import { useEffect, useState, type ComponentType, type CSSProperties } from 'react';
import Link from 'next/link';
import { Crown, LogOut } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { cn } from '@/lib/utils';
import { useAppStore } from '@/lib/store';
import { useTenantCopy } from '@/hooks/use-tenant-copy';
import { fullName as userFullName, initials as userInitials } from '@/lib/user-display';

export function SidebarNavLink({ href, label, icon: Icon, active, badge, onClick }: {
  href: string;
  label: string;
  icon: ComponentType<{ className?: string; style?: CSSProperties }>;
  active: boolean;
  badge?: number | null;
  onClick?: () => void;
}) {
  return (
    <Link
      href={href}
      // The current page is announced, and the forced-colors
      // (Windows high-contrast) rule in globals.css keys on it: the
      // tint pill and the brand bar both vanish in that mode.
      aria-current={active ? 'page' : undefined}
      onClick={onClick}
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
        active
          ? "bg-indigo-50 text-slate-900 shadow-[0_2px_10px_rgba(99,102,241,0.05)]"
          : "sidebar-nav-item text-slate-500 hover:bg-slate-50"
      )}
    >
      {/* Active Indicator Bar — the tenant ACCENT (2026-12-11, owner:
          "I don't see the accent color anywhere"). Primary stays on
          the icon, so the active row carries both brand colours.
          The line role is ≥3:1 on white (lib/branding.ts accentVars). */}
      {active && (
        <div className="absolute left-0 top-1/2 -translate-y-1/2 w-1 h-6 rounded-r-full" style={{ background: 'var(--tenant-accent-line, #ec4899)', boxShadow: '0 0 8px color-mix(in srgb, var(--tenant-accent-line, #ec4899) 50%, transparent)' }} />
      )}
      <Icon
        className={cn(
          "w-[22px] h-[22px] transition-transform duration-300",
          active ? "scale-110 drop-shadow-sm" : "group-hover:scale-110"
        )}
        // Keep the active icon on-brand for color identity while the
        // label stays a high-contrast slate-900 (set on the Link).
        style={active ? { color: 'var(--brand-primary, #3730a3)' } : undefined}
      />
      <span className="flex-1">{label}</span>
      {/* Admin-only pending-review count. Shown on the Review
          Queue row when there's at least one asset waiting on
          approval so admins don't have to navigate in to check. */}
      {badge != null && badge > 0 && (
        <span className="ml-auto inline-flex items-center justify-center min-w-[22px] h-[22px] px-1.5 rounded-full bg-rose-500 text-white text-[11px] font-bold shadow-sm">
          {badge > 99 ? '99+' : badge}
        </span>
      )}
    </Link>
  );
}

export function SidebarAccountCard() {
  const t = useTranslations();
  const user = useAppStore((s) => s.user);
  const logout = useAppStore((s) => s.logout);
  const tenantCopy = useTenantCopy();
  const [mounted, setMounted] = useState(false);
  useEffect(() => { setMounted(true); }, []);
  return (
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
          <p className="text-[9px] text-slate-500">{mounted ? (tenantCopy.roleLabel(user?.role || '') || t('toolbar.role')) : '\u00A0'}</p>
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
  );
}
