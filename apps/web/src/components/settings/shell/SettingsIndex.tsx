"use client";

/**
 * Settings rail (desktop) — the six areas, with the open area's pages nested
 * under it (redesign R2, owner decision 5b, 2026-12-04).
 *
 * This is the ONE navigation layer Settings adds to the product menu. The
 * breadcrumb and the separate tab strip above the editor are gone: the rail
 * shows where you are (the open area is expanded, the open page is marked
 * `aria-current="page"`) and where else you can go.
 *
 *   SETTINGS            ← back to the Settings home
 *   [ Search settings ]
 *   Organization        ← open area: its pages are listed under it
 *     Logo & colors     ← current page
 *     Profile
 *     Locations
 *   Emergency
 *   Team
 *   …
 *
 * One row per area: icon, plain name, at most ONE status dot (the worst of
 * the area's pages). An area with a single page has nothing to nest. Rows are
 * real links routed through the shell's dirty guard.
 */
import type { MouseEvent, ReactNode } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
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
  /** The search control, drawn under the heading. */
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

  const home = settingsHomeHref(schoolId);
  return (
    <nav aria-label={t('settings.shell.indexLabel')} data-testid="settings-rail">
      <Link
        href={home}
        onClick={(e) => onClick(e, home)}
        className="block px-2.5 pt-0.5 pb-2.5 text-[12px] font-medium tracking-[.08em] uppercase text-slate-500 hover:text-slate-900 focus-visible:outline-none focus-visible:underline"
      >
        {t('nav.settings')}
      </Link>
      {search && <div className="mb-3">{search}</div>}
      <ul className="grid gap-[3px] list-none m-0 p-0">
        {areas.map((area) => {
          const href = areaHref(schoolId, area, role, vertical);
          const active = area.id === activeArea;
          const status = areaStatus(area, statuses);
          const Icon = area.icon;
          const seen = visibleTabs(area, role, vertical);
          const tabs = active && activeTab && !seen.some((tab) => tab.id === activeTab.id) ? [...seen, activeTab] : seen;
          const nested = active && tabs.length > 1;
          return (
            <li key={area.id}>
              <Link
                href={href}
                onClick={(e) => onClick(e, href)}
                // With its pages listed underneath, the area row is a group
                // heading for the current page, not the current page itself.
                aria-current={active ? (nested ? 'true' : 'page') : undefined}
                data-testid={`settings-rail-${area.id}`}
                className={cn(
                  'grid grid-cols-[24px_minmax(0,1fr)_auto] items-center gap-2 min-h-[44px] pointer-fine:min-h-[38px] px-2.5 rounded-[9px] text-[13px] font-medium transition-colors',
                  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-1 focus-visible:ring-slate-400',
                  active && !nested && 'text-slate-900 bg-slate-200/70',
                  active && nested && 'text-slate-900',
                  !active && 'text-slate-600 hover:bg-slate-200/50 hover:text-slate-900',
                )}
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
                  className="list-none m-0 mt-[2px] mb-1.5 ml-[21px] pl-[11px] border-l border-slate-200 grid gap-[2px]"
                  aria-label={t('settings.shell.tabsLabel', { area: t(`settings.shell.areas.${area.id}.label`) })}
                  data-testid="settings-rail-pages"
                >
                  {tabs.map((tab) => {
                    const tabUrl = tabHref(schoolId, tab);
                    const current = tab.id === activeTab?.id;
                    return (
                      <li key={tab.id}>
                        <Link
                          href={tabUrl}
                          onClick={(e) => onClick(e, tabUrl)}
                          aria-current={current ? 'page' : undefined}
                          data-testid={`settings-tab-${tab.id}`}
                          className={cn(
                            'flex items-center min-h-[44px] pointer-fine:min-h-[34px] px-2.5 rounded-[8px] text-[13px] transition-colors',
                            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-1 focus-visible:ring-slate-400',
                            current ? 'font-medium text-slate-900 bg-slate-200/70' : 'text-slate-600 hover:bg-slate-200/50 hover:text-slate-900',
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
