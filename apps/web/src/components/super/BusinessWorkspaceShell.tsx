'use client';

/**
 * The owner console's frame, built from the customer app's own parts: the side
 * menu's rows and account card (SidebarParts), the avatar menu (AccountMenu),
 * the phone's tab bar and More sheet (MobileNavFrame), the VenueOS mark. The
 * classes on the frame itself are DashboardLayout's.
 *
 * What the app's frame does and this one does not: anything about ONE
 * organization (its logo and colours, the alert button, the bell, the
 * organization switcher). The console is about all of them, and those pieces
 * keep asking the server on a timer.
 *
 * It never mounts a page before the session is read and the role is checked.
 */
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { ArrowLeft, ChevronDown, Code2, Loader2, LogOut, ShieldCheck, UserRound } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useAppStore } from '@/lib/store';
import { useBusinessHydrated } from '@/hooks/use-customer-console';
import { applyBrandDefault } from '@/components/branding/BrandStyleInjector';
import { AppDialogHost } from '@/components/ui/app-dialog';
import { AccountMenu } from '@/components/layout/AccountMenu';
import { BrandMark, type BrandIdentity } from '@/components/layout/BrandMark';
import { LanguageMenuRows } from '@/components/layout/LanguageMenu';
import { MobileNavFrame } from '@/components/layout/MobileNavFrame';
import { ProfileEditModal } from '@/components/layout/ProfileEditModal';
import { SidebarAccountCard, SidebarNavLink } from '@/components/layout/SidebarParts';
import { DEVELOPER_MENU, OPEN_PLATFORM_TOOLS, OWNER_MENU, isCurrentPage, type ConsoleMenuEntry } from './console-menu';

/** The product's own mark: the console belongs to no customer. */
const VENUEOS: BrandIdentity = { mounted: true, brandName: 'VenueOS', isCustomName: false, logoUrl: null, logoSvgInline: null, logoBackground: null };

export default function BusinessWorkspaceShell({ children }: { children: React.ReactNode }) {
  const t = useTranslations('ownerShell');
  const tb = useTranslations('businessConsole');
  const ta = useTranslations();
  const user = useAppStore((s) => s.user);
  const activeTenant = useAppStore((s) => s.activeTenant);
  const logout = useAppStore((s) => s.logout);
  const overlayOpenCount = useAppStore((s) => s.overlayOpenCount);
  const pathname = usePathname() || '';
  const mounted = useBusinessHydrated();
  const [profileOpen, setProfileOpen] = useState(false);
  // Closed until asked for, but never closed around the page being looked at.
  const [developersOpen, setDevelopersOpen] = useState<boolean | null>(null);
  const developerPage = DEVELOPER_MENU.some((entry) => isCurrentPage(entry, pathname));
  const showDevelopers = developersOpen ?? developerPage;

  // The app's own unbranded colours: the console is VenueOS's, whichever
  // organization's page was open before.
  useEffect(() => { applyBrandDefault(); }, []);
  // The developer pages start below the fold of a laptop window: bring the
  // marked one into view, inside the menu only.
  const menuRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const menu = menuRef.current;
    const current = menu?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!menu || !current) return;
    const show = () => {
      const below = current.getBoundingClientRect().bottom - menu.getBoundingClientRect().bottom;
      if (below > -8) menu.scrollTop += below + 8;
    };
    show();
    // The account card under the menu can still grow and take room from it.
    if (typeof ResizeObserver === 'undefined') return;
    const resized = new ResizeObserver(show);
    resized.observe(menu);
    return () => resized.disconnect();
  }, [pathname, mounted]);

  const tenant = activeTenant || user?.tenantSlug || user?.tenantId || '';
  const dashboardHref = tenant ? `/${tenant}/dashboard` : '/login';

  if (!mounted) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50">
        <Loader2 className="h-6 w-6 animate-spin text-indigo-600" aria-label={t('state.loading')} />
      </div>
    );
  }
  if (user?.role !== 'SUPER_ADMIN') {
    return (
      <main className="flex min-h-screen items-center justify-center bg-slate-50 p-6">
        <div className="max-w-sm rounded-2xl border border-slate-200 bg-white p-8 text-center">
          <ShieldCheck className="mx-auto mb-3 h-9 w-9 text-indigo-600" aria-hidden />
          <h1 className="text-xl font-semibold text-slate-900">{tb('restricted')}</h1>
          <p className="mt-2 text-sm text-slate-600">{tb('restrictedBody')}</p>
          <Link href={dashboardHref} className="mt-4 inline-flex min-h-11 items-center font-semibold text-indigo-700">
            {tb('dashboard')}
          </Link>
        </div>
      </main>
    );
  }

  const chosen = (entry: ConsoleMenuEntry) => () => {
    if (entry.key === 'platformTools') window.dispatchEvent(new Event(OPEN_PLATFORM_TOOLS));
  };
  const phoneEntry = (entry: ConsoleMenuEntry) => ({
    key: entry.key, label: t(`nav.${entry.key}`), icon: entry.icon, href: entry.href, active: isCurrentPage(entry, pathname),
  });
  const signOut = () => { logout(); window.location.replace('/login'); };

  return (
    <div className="flex h-dvh overflow-hidden bg-slate-50 text-slate-900 print:block print:h-auto print:overflow-visible">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[10001] focus:px-4 focus:py-2 focus:rounded-lg focus:bg-indigo-600 focus:text-white focus:text-sm focus:font-bold focus:shadow-lg focus:outline-none focus:ring-2 focus:ring-indigo-400"
      >
        {ta('toolbar.skipToMain')}
      </a>

      <aside
        aria-label={t('title')}
        className="hidden md:flex md:h-full md:w-72 md:shrink-0 flex-col bg-white border-r border-slate-100/50 shadow-[4px_0_24px_rgba(0,0,0,0.02)] md:z-20 print:hidden"
      >
        <div className="min-h-[73px] flex items-start px-5 pt-4 pb-3">
          <Link href="/super" className="flex items-start gap-3 min-w-0 rounded-lg">
            <BrandMark size="md" decorative identity={VENUEOS} />
            <span className="flex flex-col min-w-[7rem] flex-1 gap-0.5">
              <span className="font-bold tracking-tight bg-clip-text text-transparent bg-gradient-to-r from-slate-900 to-slate-700 leading-[1.1] text-xl">VenueOS</span>
              <span className="text-[11px] font-medium text-slate-500 leading-snug">{t('title')}</span>
            </span>
          </Link>
        </div>
        <nav ref={menuRef} aria-label={tb('navigation')} className="flex-1 py-6 px-4 space-y-1 overflow-y-auto">
          <div className="text-[11px] font-bold uppercase tracking-widest text-slate-500 mb-4 px-4">{t('mainMenu')}</div>
          {OWNER_MENU.map((entry) => (
            <SidebarNavLink key={entry.key} href={entry.href} label={t(`nav.${entry.key}`)} icon={entry.icon} active={isCurrentPage(entry, pathname)} />
          ))}
          <div className="pt-3 mt-3 border-t border-slate-100 space-y-1">
            <button
              type="button"
              aria-expanded={showDevelopers}
              aria-controls="console-developers"
              onClick={() => setDevelopersOpen(!showDevelopers)}
              className="sidebar-nav-item flex w-full items-center gap-3.5 px-4 py-3.5 rounded-2xl text-left text-[14px] font-bold text-slate-500 hover:bg-slate-50 transition-all duration-300"
            >
              <Code2 className="w-[22px] h-[22px]" aria-hidden />
              <span className="flex-1">{t('forDevelopers')}</span>
              <ChevronDown className={cn('w-4 h-4 transition-transform', showDevelopers && 'rotate-180')} aria-hidden />
            </button>
            <div id="console-developers" hidden={!showDevelopers} className="space-y-1">
              {DEVELOPER_MENU.map((entry) => (
                <SidebarNavLink
                  key={entry.key}
                  href={entry.href}
                  label={t(`nav.${entry.key}`)}
                  icon={entry.icon}
                  active={isCurrentPage(entry, pathname)}
                  onClick={chosen(entry)}
                />
              ))}
            </div>
          </div>
        </nav>
        <div className="px-4 pb-5 space-y-2">
          <SidebarAccountCard />
        </div>
      </aside>

      <div className="flex-1 flex flex-col min-w-0 relative print:block print:static">
        <header className="h-[73px] shrink-0 bg-white/90 backdrop-blur-none md:bg-white/60 md:backdrop-blur-xl px-4 sm:px-8 flex items-center justify-between gap-3 sticky top-0 z-20 print:hidden">
          <Link href="/super" className="md:hidden flex min-h-11 min-w-0 items-center gap-2">
            <BrandMark size="sm" decorative identity={VENUEOS} />
            <span className="truncate text-sm font-bold text-slate-900">{t('title')}</span>
          </Link>
          <Link
            href={dashboardHref}
            className="inline-flex min-h-11 shrink-0 items-center gap-2 text-sm font-medium text-slate-600 hover:text-indigo-700"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden />
            {tb('dashboard')}
          </Link>
          <div className="relative hidden md:block">
            <AccountMenu settingsSlug={tenant} onEditProfile={() => setProfileOpen(true)} />
          </div>
        </header>
        <main
          id="main-content"
          tabIndex={-1}
          // The pages set their own padding and were written for a page that
          // scrolls as a whole (`min-h-screen`); here the frame scrolls.
          className="flex-1 overflow-y-auto pb-24 md:pb-20 outline-none focus:outline-none [&_.min-h-screen]:min-h-full print:overflow-visible print:p-0"
        >
          {children}
        </main>
      </div>

      <MobileNavFrame
        navLabel={tb('navigation')}
        heading={<span className="flex items-center gap-2 text-sm font-bold text-slate-900"><BrandMark size="sm" decorative identity={VENUEOS} />{t('title')}</span>}
        tabs={OWNER_MENU.slice(0, 4).map(phoneEntry)}
        moreItems={OWNER_MENU.slice(4).map(phoneEntry)}
        hidden={overlayOpenCount > 0}
        moreActive={developerPage}
        footer={(close) => (
          <>
            <div className="px-2 pb-2 pt-1 border-t border-slate-100">
              <button
                type="button"
                aria-expanded={showDevelopers}
                onClick={() => setDevelopersOpen(!showDevelopers)}
                className="w-full flex items-center gap-3 px-3 min-h-[48px] rounded-xl text-slate-700 focus:outline-none focus:ring-2 focus:ring-slate-400"
              >
                <Code2 className="w-5 h-5 shrink-0" aria-hidden />
                <span className="flex-1 text-left text-[14px] font-semibold">{t('forDevelopers')}</span>
                <ChevronDown className={cn('w-4 h-4 transition-transform', showDevelopers && 'rotate-180')} aria-hidden />
              </button>
              {showDevelopers && DEVELOPER_MENU.map((entry) => {
                const Icon = entry.icon;
                const active = isCurrentPage(entry, pathname);
                return (
                  <Link
                    key={entry.key}
                    href={entry.href}
                    aria-current={active ? 'page' : undefined}
                    onClick={() => { close(); chosen(entry)(); }}
                    className={cn(
                      'flex items-center gap-3 pl-6 pr-3 min-h-[48px] rounded-xl transition-colors active:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-slate-400',
                      active ? 'text-indigo-700 bg-indigo-50' : 'text-slate-700',
                    )}
                  >
                    <Icon className="w-5 h-5 shrink-0" aria-hidden />
                    <span className="text-[14px] font-semibold">{t(`nav.${entry.key}`)}</span>
                  </Link>
                );
              })}
            </div>
            <LanguageMenuRows onPicked={close} />
            <div className="px-2 pb-[calc(16px+env(safe-area-inset-bottom))] pt-1 border-t border-slate-100">
              {tenant && (
                <Link
                  href={`/${tenant}/account`}
                  onClick={close}
                  className="flex items-center gap-3 px-3 min-h-[48px] rounded-xl text-slate-700 transition-colors active:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-slate-400"
                >
                  <UserRound className="w-5 h-5 shrink-0" aria-hidden />
                  <span className="text-[14px] font-semibold">{ta('nav.account')}</span>
                </Link>
              )}
              <button
                type="button"
                onClick={() => { close(); signOut(); }}
                className="w-full flex items-center gap-3 px-3 min-h-[48px] rounded-xl text-rose-600 hover:bg-rose-50 focus:outline-none focus:ring-2 focus:ring-rose-400"
              >
                <LogOut className="w-5 h-5 shrink-0" aria-hidden />
                <span className="text-[14px] font-semibold">{ta('toolbar.signOut')}</span>
              </button>
            </div>
          </>
        )}
      />

      {profileOpen && <ProfileEditModal onClose={() => setProfileOpen(false)} />}
      <AppDialogHost />
    </div>
  );
}
