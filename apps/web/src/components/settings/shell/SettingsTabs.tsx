"use client";

/**
 * The page strip under an area's header: "Profile · Logo & colors ·
 * Locations · Student privacy". Each tab is an existing route (no URL
 * changed in Phase 1). Rendered only when the person sees two or more tabs.
 *
 * Navigation links, not an ARIA tablist: every tab is its own URL, so the
 * current one is `aria-current="page"`. On a phone the strip scrolls
 * sideways; the current tab is scrolled into view on mount.
 *
 * 2026-12-04 — the strip hides its scrollbar, so on a phone "Student pr" was
 * cut mid-word with no sign that more followed. Whichever edge has more tabs
 * now shows a fade and a 44 px chevron that pages the strip. Measured from
 * the strip's own scroll events and a ResizeObserver — no timer.
 */
import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { cn } from '@/lib/utils';
import { tabHref, type SettingsAreaDefinition, type SettingsTabDefinition } from './registry';
import { useSettingsShellActions } from './SettingsShellContext';

export function SettingsTabs({
  schoolId,
  area,
  tabs,
  activeTabId,
}: {
  schoolId: string;
  area: SettingsAreaDefinition;
  tabs: readonly SettingsTabDefinition[];
  activeTabId: string | null;
}) {
  const t = useTranslations('settings.shell');
  const { navigate } = useSettingsShellActions();
  const activeRef = useRef<HTMLAnchorElement | null>(null);

  const stripRef = useRef<HTMLElement | null>(null);
  const [more, setMore] = useState<{ start: boolean; end: boolean }>({ start: false, end: false });

  useEffect(() => {
    activeRef.current?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [activeTabId]);

  const tabCount = tabs.length;
  useEffect(() => {
    const el = stripRef.current;
    if (!el) return undefined;
    const measure = () => {
      const max = el.scrollWidth - el.clientWidth;
      const start = el.scrollLeft > 4;
      const end = max - el.scrollLeft > 4;
      setMore((prev) => (prev.start === start && prev.end === end ? prev : { start, end }));
    };
    el.addEventListener('scroll', measure, { passive: true });
    // A ResizeObserver reports once on observe, which is the first measure.
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    ro?.observe(el);
    if (el.firstElementChild) ro?.observe(el.firstElementChild);
    return () => {
      el.removeEventListener('scroll', measure);
      ro?.disconnect();
    };
  }, [tabCount]);

  const page = (dir: 1 | -1) => {
    const el = stripRef.current;
    if (!el) return;
    el.scrollBy({ left: dir * Math.max(120, Math.round(el.clientWidth * 0.7)), behavior: 'smooth' });
  };

  if (tabs.length < 2) return null;

  const onClick = (e: MouseEvent<HTMLAnchorElement>, href: string) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    navigate(href);
  };

  return (
    <div className="relative -mx-4 md:mx-0 mb-4" data-testid="settings-tabs-wrap" data-more-start={more.start} data-more-end={more.end}>
    <nav
      ref={stripRef}
      aria-label={t('tabsLabel', { area: t(`areas.${area.id}.label`) })}
      className="px-4 md:px-0 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      data-testid="settings-tabs"
    >
      <ul className="flex w-max min-w-full list-none m-0 p-0 border-b border-slate-200">
        {tabs.map((tab) => {
          const href = tabHref(schoolId, tab);
          const active = tab.id === activeTabId;
          return (
            <li key={tab.id} className="mr-1 last:mr-0">
              <Link
                ref={active ? activeRef : undefined}
                href={href}
                onClick={(e) => onClick(e, href)}
                aria-current={active ? 'page' : undefined}
                data-testid={`settings-tab-${tab.id}`}
                className={cn(
                  'relative inline-flex items-center min-h-[44px] px-3 text-[13px] font-medium whitespace-nowrap rounded-t-[8px] transition-colors',
                  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-1',
                  active ? 'text-slate-900' : 'text-slate-500 hover:text-slate-900 hover:bg-slate-50',
                )}
              >
                {t(`tabs.${tab.id}`)}
                {active && (
                  <span
                    aria-hidden
                    className="absolute left-2 right-2 -bottom-px h-[2px] rounded-full"
                    style={{ background: 'var(--brand-primary)' }}
                  />
                )}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
      {more.start && (
        <button
          type="button"
          onClick={() => page(-1)}
          aria-label={t('tabsScrollBack')}
          data-testid="settings-tabs-more-start"
          className="absolute left-0 top-0 h-11 w-11 flex items-center justify-start pl-1 text-slate-700 bg-gradient-to-r from-slate-50 via-slate-50/95 to-transparent focus-visible:outline-none focus-visible:ring-2"
        >
          <ChevronLeft className="w-4 h-4" aria-hidden />
        </button>
      )}
      {more.end && (
        <button
          type="button"
          onClick={() => page(1)}
          aria-label={t('tabsScrollMore')}
          data-testid="settings-tabs-more-end"
          className="absolute right-0 top-0 h-11 w-11 flex items-center justify-end pr-1 text-slate-700 bg-gradient-to-l from-slate-50 via-slate-50/95 to-transparent focus-visible:outline-none focus-visible:ring-2"
        >
          <ChevronRight className="w-4 h-4" aria-hidden />
        </button>
      )}
    </div>
  );
}
