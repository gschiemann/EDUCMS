'use client';

/**
 * The avatar button and its menu: my account, name, passkey, language,
 * sign-out. Moved out of TopToolbar.tsx unchanged; the owner console (/super)
 * shows the same menu. The caller supplies the positioned (`relative`) box.
 */
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { Fingerprint, LogOut, UserCog, UserRound } from 'lucide-react';
import { useAppStore } from '@/lib/store';
import { usePasskeys } from '@/hooks/use-api';
import { useTenantCopy } from '@/hooks/use-tenant-copy';
import { passkeysSupported } from '@/lib/passkeys';
import { fullName as userFullName, initials as userInitials } from '@/lib/user-display';
import { LanguageMenuRows } from './LanguageMenu';

export function AccountMenu({ settingsSlug, onEditProfile }: {
  /** The organization whose My account page the menu opens; the home one when empty. */
  settingsSlug: string;
  /** The caller renders ProfileEditModal, outside the bar: the bar's blur would clip a fixed layer. */
  onEditProfile: () => void;
}) {
  const t = useTranslations();
  const user = useAppStore((state) => state.user);
  const logout = useAppStore((state) => state.logout);
  const tenantCopy = useTenantCopy();
  const [showUserMenu, setShowUserMenu] = useState(false);
  const [mounted, setMounted] = useState(false);
  useEffect(() => { setMounted(true); }, []);

  // THE ALWAYS-THERE WAY TO A PASSKEY (2026-09-24). Operator: "it seems like
  // the passkey still has no way to get setup for me" — the sign-in offer is
  // one screen, once per sign-in, and nothing in the app named the Settings
  // path. This menu row does. Shown only on a device that can hold a passkey
  // (`passkeysSupported()`, read after mount so SSR and the first paint
  // agree), and labelled from the list the Security page already maintains —
  // one GET per cold load, cached, invalidated on add/remove, never polled
  // (mobile-perf standard: nothing new in the chrome runs on a timer).
  const [passkeyCapable, setPasskeyCapable] = useState(false);
  useEffect(() => { setPasskeyCapable(passkeysSupported()); }, []);
  const { data: passkeyList } = usePasskeys({ enabled: passkeyCapable && !!user });
  const hasPasskey = (passkeyList?.passkeys?.length ?? 0) > 0;
  // Settings live under the tenant slug; off a slugged route (/super) fall
  // back to the operator's home slug.
  const securitySlug = settingsSlug || user?.tenantSlug || user?.tenantId || '';
  const passkeyHref = hasPasskey
    ? `/${securitySlug}/account#sec-passkeys`
    : `/${securitySlug}/account?add=passkey`;

  // 2026-05-11 — operator: "say Hi Greg not gschiemann." Use the
  // user-display helper so initials prefer firstName+lastName, with
  // email-prefix as a graceful fallback for legacy accounts.
  const initials = mounted ? userInitials(user) : '··';
  const fullDisplayName = mounted ? userFullName(user) : '';

  return (
    <>
      <button
        onClick={() => setShowUserMenu(!showUserMenu)}
        // 2026-05-25 — restored takeover sprint #1: avatar
        // gradient reads var(--brand-primary) + mix toward
        // violet so the chrome picks up the tenant primary
        // instead of hardcoded indigo. ProfileEditModal +
        // Sidebar use this exact same gradient recipe so the
        // avatar reads consistently across surfaces.
        className="w-11 h-11 md:w-9 md:h-9 rounded-xl flex items-center justify-center text-white text-xs font-bold shadow-md hover:scale-105 transition-transform"
        style={{
          background:
            'linear-gradient(135deg, var(--brand-primary, #4f46e5), color-mix(in srgb, var(--brand-primary, #4f46e5) 60%, #8b5cf6))',
          boxShadow:
            '0 4px 12px color-mix(in srgb, var(--brand-primary, #4f46e5) 25%, transparent)',
        }}
        title={mounted ? user?.email : undefined}
      >
        {initials}
      </button>

      {showUserMenu && (
        <div className="absolute right-0 left-auto top-12 w-56 max-w-[calc(100vw-1rem)] bg-white border border-slate-200 rounded-xl shadow-xl py-2 z-50">
          <div className="px-4 py-2 border-b border-slate-100">
            <p className="text-xs font-semibold text-slate-800 truncate">{fullDisplayName || user?.email}</p>
            {fullDisplayName && user?.email && (
              <p className="text-[10px] text-slate-400 mt-0.5 truncate">{user.email}</p>
            )}
            <p className="text-[10px] text-slate-400 mt-0.5">{tenantCopy.roleLabel(user?.role || '')}</p>
          </div>
          {/* 2026-10-26 — My account: profile, password, passkeys,
              two-step sign-in, language and alert emails, for every
              role (Settings simplification, owner decision 1). */}
          {securitySlug && (
            <Link
              href={`/${securitySlug}/account`}
              data-testid="account-menu-entry"
              onClick={() => setShowUserMenu(false)}
              className="w-full text-left px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 flex items-center gap-2"
            >
              <UserRound className="w-3.5 h-3.5 text-slate-400" aria-hidden /> {t('nav.account')}
            </Link>
          )}
          {/* 2026-05-11 — Edit profile lives here, not in
              /settings (operator: "settings page is fucking
              crazy now"). Opens a small modal with name fields
              + live "Hi, Greg" preview. */}
          <button
            onClick={() => { setShowUserMenu(false); onEditProfile(); }}
            className="w-full text-left px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 flex items-center gap-2"
          >
            <UserCog className="w-3.5 h-3.5 text-slate-400" /> {t('toolbar.editProfile')}
          </button>
          {/* 2026-09-24 — "Set up a passkey" opens My account's passkey
              Add panel (`?add=passkey`); once the account has one it
              reads "Manage passkeys" and lands on the list. */}
          {passkeyCapable && securitySlug && (
            <Link
              href={passkeyHref}
              data-testid="passkey-menu-entry"
              onClick={() => setShowUserMenu(false)}
              className="w-full text-left px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 flex items-center gap-2"
            >
              <Fingerprint className="w-3.5 h-3.5 text-slate-400" aria-hidden />
              {hasPasskey ? t('toolbar.managePasskeys') : t('toolbar.setUpPasskey')}
            </Link>
          )}
          <LanguageMenuRows onPicked={() => setShowUserMenu(false)} />
          <button
            onClick={() => { setShowUserMenu(false); logout(); window.location.replace('/login'); }}
            className="w-full text-left px-4 py-2 text-xs font-medium text-red-600 hover:bg-red-50 flex items-center gap-2 border-t border-slate-100"
          >
            <LogOut className="w-3.5 h-3.5" /> {t('toolbar.signOut')}
          </button>
        </div>
      )}
    </>
  );
}
