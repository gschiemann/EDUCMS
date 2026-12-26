'use client';

/**
 * The phone's tab bar and its More sheet, without knowing whose menu it is.
 * Moved out of MobileNavV1.tsx unchanged; MobileNavV1 (the customer app) and
 * the owner console (/super) each hand in their own entries.
 */
import { useEffect, useRef, useState, type ComponentType, type ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import Link from 'next/link';
import { MoreHorizontal, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { cn } from '@/lib/utils';
import { useAppStore } from '@/lib/store';
import { useBottomSheet } from '@/hooks/use-bottom-sheet';

export interface MobileNavEntry {
  key: string;
  label: string;
  icon: ComponentType<{ className?: string }>;
  href: string;
  active: boolean;
  badge?: number;
  /** Runs when the entry is chosen, on top of the navigation. */
  onSelect?: () => void;
}

export function MobileNavFrame({ navLabel, heading, tabs, moreItems, footer, hidden = false, moreActive: footerActive = false }: {
  navLabel: string;
  /** Names the sheet: a mark that is decorative beside the name it carries. */
  heading: ReactNode;
  /** Four entries; More is the fifth. */
  tabs: MobileNavEntry[];
  moreItems: MobileNavEntry[];
  /** Everything under the entries (account, sign-out). `close` closes the sheet. */
  footer: (close: () => void) => ReactNode;
  hidden?: boolean;
  /** The page being looked at is one the footer lists. */
  moreActive?: boolean;
}) {
  const t = useTranslations();
  const pathname = usePathname() || '';
  const [moreOpen, setMoreOpen] = useState(false);
  const sheetRef = useRef<HTMLDivElement>(null);
  const moreBtnRef = useRef<HTMLButtonElement>(null);
  const navigationRef = useRef<HTMLElement>(null);
  useEffect(() => { setMoreOpen(false); }, [pathname]);
  // Tell the floating chrome (install banner, bug FAB) the sheet is up — the
  // sheet keeps the tab bar, so it does not take the overlay lock.
  const setMoreSheetOpen = useAppStore((s) => s.setMoreSheetOpen);
  useEffect(() => {
    setMoreSheetOpen(moreOpen);
    return () => setMoreSheetOpen(false);
  }, [moreOpen, setMoreSheetOpen]);

  // §6.2 / §15: shared overlay lock, focus trap, inert background, Escape,
  // focus restored to More.
  useBottomSheet({
    open: moreOpen,
    onClose: () => setMoreOpen(false),
    sheetRef,
    triggerRef: moreBtnRef,
    // Re-find the trigger if another overlay replaced it while More was open.
    restoreFocusSelector: '#mobile-more-tab',
    navigationRef,
  });

  const close = () => setMoreOpen(false);
  const moreActive = footerActive || moreItems.some((m) => m.active);

  return (
    <div role={moreOpen ? 'dialog' : undefined} aria-modal={moreOpen ? true : undefined} aria-label={moreOpen ? t('toolbar.moreNavigation') : undefined}>
      {moreOpen && (
        <div
          className="md:hidden fixed top-0 right-0 bottom-0 left-0 z-[61]"
        >
          <button
            type="button"
            aria-label={t('toolbar.closeMenu')}
            onClick={() => setMoreOpen(false)}
            className="absolute top-0 right-0 bottom-0 left-0 bg-slate-900/40 motion-safe:animate-in motion-safe:fade-in motion-safe:duration-150"
          />
          <div
            ref={sheetRef}
            data-testid="more-sheet"
            // will-change/contain promote the sheet to its own layer so the
            // slide-up runs on the compositor (mobile-perf standard #4).
            style={{ willChange: 'transform', contain: 'paint' }}
            className="absolute bottom-[calc(64px+env(safe-area-inset-bottom))] right-0 left-0 bg-white rounded-t-[20px] shadow-[0_-8px_30px_rgba(0,0,0,0.14)] max-h-[75dvh] overflow-y-auto motion-safe:animate-in motion-safe:slide-in-from-bottom motion-safe:duration-200"
          >
            <div className="sticky top-0 bg-white flex items-center justify-between gap-2 px-5 pt-4 pb-2 border-b border-slate-100">
              {/* 2026-09-21 — the sheet is the phone's whole navigation, so it
                  identifies itself with the tenant's mark and name rather than
                  the generic word "More". The dialog keeps its own aria-label
                  (toolbar.moreNavigation), so assistive tech is unaffected and
                  the mark stays decorative beside the name it labels. */}
              {heading}
              <span className="sr-only">{t('nav.more')}</span>
              <button
                type="button"
                onClick={() => setMoreOpen(false)}
                aria-label={t('toolbar.close')}
                // 44×44 minimum (§15).
                className="min-w-[44px] min-h-[44px] -mr-2 rounded-xl flex items-center justify-center text-slate-500 hover:text-slate-900 hover:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-slate-400"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="px-2 py-2">
              {moreItems.map((item) => {
                const Icon = item.icon;
                const active = item.active;
                return (
                  <Link
                    key={item.key}
                    href={item.href}
                    onClick={() => { setMoreOpen(false); item.onSelect?.(); }}
                    className={cn(
                      'flex items-center gap-3 px-3 min-h-[48px] rounded-xl transition-colors active:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-slate-400',
                      active ? 'text-indigo-700 bg-indigo-50' : 'text-slate-700',
                    )}
                    aria-current={active ? 'page' : undefined}
                  >
                    <Icon className="w-5 h-5 shrink-0" aria-hidden />
                    <span className="text-[14px] font-semibold">{item.label}</span>
                  </Link>
                );
              })}
            </div>
            {footer(close)}
          </div>
        </div>
      )}

      {!hidden && (
        <nav
          ref={navigationRef}
          data-testid="mobile-tabbar-v1"
          // Solid background, no backdrop-filter — this repaints on every
          // scroll frame and it is always mounted (mobile-perf standard #3).
          className="md:hidden fixed bottom-0 right-0 left-0 z-[62] bg-white border-t border-slate-200 pb-[env(safe-area-inset-bottom)] shadow-[0_-4px_20px_rgba(0,0,0,0.04)]"
          aria-label={navLabel}
        >
          <div className="flex items-stretch justify-around">
            {tabs.map((tab) => {
              const Icon = tab.icon;
              const active = tab.active;
              return (
                <Link
                  key={tab.key}
                  href={tab.href}
                  onClick={() => setMoreOpen(false)}
                  // §6.1 minimum target 48×56; the bar's own visual height is
                  // 64px so labels never crowd the icons.
                  className={cn(
                    'relative flex-1 flex flex-col items-center justify-center gap-1 px-1 min-w-[48px] min-h-[64px] active:bg-slate-50 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-indigo-500',
                    active ? 'text-indigo-700' : 'text-slate-500 hover:text-slate-700',
                  )}
                  aria-current={active ? 'page' : undefined}
                >
                  <span className="relative">
                    <Icon className="w-[22px] h-[22px]" aria-hidden />
                    {tab.badge && tab.badge > 0 ? (
                      <span className="absolute -top-1 -right-2 min-w-[16px] h-4 px-1 rounded-full bg-rose-600 text-white text-[9px] font-bold flex items-center justify-center">
                        {tab.badge > 99 ? '99+' : tab.badge}
                      </span>
                    ) : null}
                  </span>
                  <span className="text-[11px] font-bold tracking-wide leading-none">{tab.label}</span>
                  {active && (
                    <span
                      className="absolute top-0 left-1/2 -translate-x-1/2 w-10 h-0.5 rounded-full bg-indigo-600"
                      aria-hidden
                    />
                  )}
                </Link>
              );
            })}

            <button
              ref={moreBtnRef}
              id="mobile-more-tab"
              type="button"
              onClick={() => setMoreOpen((o) => !o)}
              aria-haspopup="dialog"
              aria-expanded={moreOpen}
              className={cn(
                'relative flex-1 flex flex-col items-center justify-center gap-1 px-1 min-w-[48px] min-h-[64px] active:bg-slate-50 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-indigo-500',
                moreActive || moreOpen ? 'text-indigo-700' : 'text-slate-500 hover:text-slate-700',
              )}
            >
              <MoreHorizontal className="w-[22px] h-[22px]" aria-hidden />
              <span className="text-[11px] font-bold tracking-wide leading-none">{t('nav.more')}</span>
              {moreActive && (
                <span
                  className="absolute top-0 left-1/2 -translate-x-1/2 w-10 h-0.5 rounded-full bg-indigo-600"
                  aria-hidden
                />
              )}
            </button>
          </div>
        </nav>
      )}
    </div>
  );
}
