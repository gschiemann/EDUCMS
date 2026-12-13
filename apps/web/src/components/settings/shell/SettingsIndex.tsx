"use client";

/**
 * The Settings menu — ONE list, the same on the Overview and on every page
 * (one navigation, 2026-12-11).
 *
 *   [ Search settings ]
 *   Overview            ← the Settings home; the first row
 *   Organization
 *     Logo & colors     ← every area's pages are always listed
 *     Profile
 *     Locations
 *   Emergency           ← an area with one page is that page
 *   Team
 *     People
 *     Single sign-on
 *   …
 *
 * Nothing in it opens or closes: opening a page moves the highlight and
 * nothing else, so the menu looks the same wherever you are. The current
 * page is `aria-current="page"`. Rows are real links routed through the
 * shell's dirty guard. A row is listed only for a role that can see it.
 *
 * Desktop: the rail beside the page. Phone (`inline`): the same list as the
 * body of the Overview, without the Overview row and the search — both are
 * already in the phone header.
 */
import type { MouseEvent, ReactNode } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { LayoutGrid } from 'lucide-react';
import { cn } from '@/lib/utils';
import {
  areaHref,
  settingsHomeHref,
  tabHref,
  visibleAreas,
  visibleTabs,
  tabLabelKey,
  type SettingsAreaDefinition,
  type SettingsAreaId,
  type SettingsSectionId,
  type SettingsTabDefinition,
} from './registry';
import { useSettingsShell, type SettingsSectionStatus } from './SettingsShellContext';
import { useTenantCopy } from '@/hooks/use-tenant-copy';

/** The worst status of an area's pages: error > attention > none. */
export function areaStatus(
  area: SettingsAreaDefinition,
  statuses: Partial<Record<SettingsSectionId, SettingsSectionStatus>>,
): SettingsSectionStatus {
  let worst: SettingsSectionStatus = null;
  for (const tab of area.tabs) {
    const s = statuses[tab.section] ?? null;
    if (s === 'error') return 'error';
    if (s === 'attention') worst = 'attention';
  }
  return worst;
}

export function SettingsIndex({
  schoolId,
  role,
  activeArea,
  activeTab,
  home = false,
  inline = false,
  search,
  onNavigate,
}: {
  schoolId: string;
  role: string | null | undefined;
  activeArea: SettingsAreaId | null;
  /**
   * The open page. Passed whole (not as an id) so a page that is hidden for
   * this customer type but was opened by address still shows as current.
   */
  activeTab?: SettingsTabDefinition | null;
  /** The Overview (the Settings home) is the open page. */
  home?: boolean;
  /** Drawn inside the Overview on a phone: no Overview row, no search. */
  inline?: boolean;
  /** The search control, drawn on top. */
  search?: ReactNode;
  onNavigate?: () => void;
}) {
  const t = useTranslations();
  const { statuses, navigate } = useSettingsShell();
  const { vertical } = useTenantCopy();
  const areas = visibleAreas(role, vertical);

  const onClick = (e: MouseEvent<HTMLAnchorElement>, href: string) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    onNavigate?.();
    navigate(href);
  };

  const homeHref = settingsHomeHref(schoolId);
  const areaRow = 'grid grid-cols-[24px_minmax(0,1fr)_auto] items-center gap-2 min-h-[44px] pointer-fine:min-h-[36px] px-2.5 rounded-[9px] text-[13px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-1 focus-visible:ring-slate-400';
  const on = 'text-slate-900 bg-slate-200/70';
  const off = 'text-slate-600 hover:bg-slate-200/50 hover:text-slate-900';
  return (
    <nav aria-label={t('settings.shell.indexLabel')} data-testid={inline ? 'settings-all-pages' : 'settings-rail'}>
      {search && !inline && <div className="mb-3">{search}</div>}
      <ul className="grid gap-[2px] list-none m-0 p-0">
        {!inline && (
          <li>
            <Link
              href={homeHref}
              onClick={(e) => onClick(e, homeHref)}
              aria-current={home ? 'page' : undefined}
              data-testid="settings-rail-overview"
              className={cn(areaRow, home ? on : off)}
            >
              <LayoutGrid className="w-[18px] h-[18px]" aria-hidden />
              <span className="truncate">{t('settings.shell.overview')}</span>
              <span aria-hidden />
            </Link>
          </li>
        )}
        {areas.map((area) => {
          const href = areaHref(schoolId, area, role, vertical);
          const active = area.id === activeArea;
          const status = areaStatus(area, statuses);
          const Icon = area.icon;
          const seen = visibleTabs(area, role, vertical);
          const tabs = active && activeTab && !seen.some((tab) => tab.id === activeTab.id) ? [...seen, activeTab] : seen;
          const nested = tabs.length > 1;
          return (
            <li key={area.id}>
              <Link
                href={href}
                onClick={(e) => onClick(e, href)}
                // With its pages listed underneath, the area row is a group
                // heading for the current page, not the current page itself.
                aria-current={active ? (nested ? 'true' : 'page') : undefined}
                data-testid={`settings-rail-${area.id}`}
                className={cn(areaRow, active && !nested ? on : active ? 'text-slate-900' : off)}
              >
                <Icon className="w-[18px] h-[18px]" aria-hidden />
                <span className="truncate">{t(`settings.shell.areas.${area.id}.label`)}</span>
                {status ? (
                  <span
                    className={cn('w-[7px] h-[7px] rounded-full', status === 'error' ? 'bg-red-600' : 'bg-amber-500')}
                    role="img"
                    aria-label={status === 'error' ? t('settings.shell.statusError') : t('settings.shell.statusAttention')}
                  />
                ) : (
                  <span aria-hidden />
                )}
              </Link>
              {nested && (
                <ul
                  className="list-none m-0 mt-[1px] mb-1 ml-[21px] pl-[11px] border-l border-slate-200 grid gap-[1px]"
                  aria-label={t('settings.shell.tabsLabel', { area: t(`settings.shell.areas.${area.id}.label`) })}
                  data-testid="settings-rail-pages"
                  data-area={area.id}
                >
                  {tabs.map((tab) => {
                    const tabUrl = tabHref(schoolId, tab);
                    const current = active && tab.id === activeTab?.id;
                    return (
                      <li key={tab.id}>
                        <Link
                          href={tabUrl}
                          onClick={(e) => onClick(e, tabUrl)}
                          aria-current={current ? 'page' : undefined}
                          data-testid={`settings-tab-${tab.id}`}
                          className={cn(
                            'flex items-center min-h-[44px] pointer-fine:min-h-[30px] px-2.5 rounded-[8px] text-[13px] transition-colors',
                            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-1 focus-visible:ring-slate-400',
                            current ? cn('font-medium', on) : off,
                          )}
                        >
                          <span className="truncate">{t(tabLabelKey(tab, vertical))}</span>
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              )}
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
