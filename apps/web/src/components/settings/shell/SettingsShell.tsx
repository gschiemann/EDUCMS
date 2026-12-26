"use client";

/**
 * Settings — the shared shell (redesign R2 + R3, 2026-12-04; one navigation,
 * 2026-12-11).
 *
 * Renders INSIDE the existing DashboardLayout (product menu + top toolbar are
 * preserved). EVERY Settings address — the Overview at `/settings` and each
 * page under it — is drawn by this one component, in one of two layouts:
 *
 *     desktop   [ rail | page ]. The rail is the search, then Overview, then
 *               every area with its pages under it. It is the same list on
 *               every address: opening a page only moves the highlight. The
 *               page column is a title — the page you opened, once — and
 *               the editor. No breadcrumb, no tab strip.
 *     phone     one 44 px row — back arrow, the page select, search icon —
 *               then the editor straight on the page (no card around it).
 *               The select lists Overview and every page, grouped by area,
 *               and names the open page; it is the same on every address.
 *               Back goes to the Overview, and from the Overview to the
 *               Dashboard. The first control is on the first screen.
 *
 * The Overview used to draw itself, with its own header, its own search box
 * and six tiles, and no rail: opening Settings and then opening an area
 * changed the whole menu. It is now an ordinary page of this shell.
 *
 * At the end of every page but the Overview: "More about this page" (the
 * page's context modules, closed until asked for) and one link to the
 * Activity log.
 *
 * ONE SAVE RULE. The shell draws the only Save / Discard bar, and only while
 * something is unsaved — so a page with nothing to edit shows no "No changes"
 * button. It covers the page's own `save` and every form inside the page that
 * joined through `useSettingsSave`. A failed save keeps the bar up and says
 * so. The leave-page prompt (Save / Discard / Stay) guards the same state.
 *
 * Still owned here: the ⌘K search palette, and the no-access answer for a
 * route this role cannot open (Editors and Viewers are sent to My account).
 */
import { useEffect, useRef, type ReactNode } from 'react';
import Link from 'next/link';
import { useParams, usePathname, useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { ArrowLeft, ChevronRight, Search, Loader2, UserRound, CircleAlert } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useUIStore } from '@/store/ui-store';
import { registerBugReportSlot } from '@/components/bug-reporter/report-slot';
import { useIsMobile } from '@/hooks/use-mobile';
import { useTenantCopy } from '@/hooks/use-tenant-copy';
import {
  canSeeSettings,
  routeAllowed,
  routeForPathname,
  settingsHomeHref,
  settingsSubpath,
  tabHref,
  visibleAreas,
  visibleTabs,
  tabLabelKey,
  type SettingsAreaId,
  type SettingsRouteMatch,
} from './registry';
import { SettingsIndex } from './SettingsIndex';
import { SettingsCommandPalette } from './SettingsCommandPalette';
import { Button, SelectInput, SettingsKitScope } from './kit';
import { isDirty, useSettingsShell } from './SettingsShellContext';
// Bundle, not behaviour: every Settings page draws with the primitives. While
// the shell (the layout's chunk) imports them they are shipped once; without
// this line each page's chunk carries its own copy — measured on a production
// build at 9 KB × 20 pages. Do not remove it as "unused".
import './primitives';

const isHomePath = (pathname: string) => settingsSubpath(pathname) === '';
const CONTENT_ID = 'settings-content';

/**
 * Which shelf of the Activity log a Settings area's changes are filed under
 * (`ActivityCategory` in @cms/api-types). The log has no per-page filter, so
 * the link at the end of a page opens the shelf and says which one.
 */
const ACTIVITY_CATEGORY: Record<SettingsAreaId, 'settings' | 'emergency' | 'team' | 'integrations' | 'billing'> = {
  organization: 'settings',
  emergency: 'emergency',
  team: 'team',
  connections: 'integrations',
  billing: 'billing',
  advanced: 'settings',
};

/**
 * The page title is the tab you opened. Two exceptions, where the tab's name
 * only makes sense next to its siblings: an area with a single page is named
 * after the area ("Emergency", not "Alerts"), and Connections' index tab is
 * "Connections", not "All".
 */
function titleKey(route: SettingsRouteMatch, vertical?: string | null): string {
  if (route.area.tabs.length === 1 || route.tab.id === 'connections') return `settings.shell.areas.${route.area.id}.label`;
  return tabLabelKey(route.tab, vertical);
}

export function SettingsShell({ children }: { children: ReactNode }) {
  const t = useTranslations();
  const tCategory = useTranslations('activityFeed.category') as unknown as (key: string) => string;
  const params = useParams<{ schoolId: string }>();
  const schoolId = params?.schoolId ?? '';
  const pathname = usePathname() ?? '';
  const role = useUIStore((s) => s.user?.role as string | undefined);
  const isMobile = useIsMobile();
  const { vertical } = useTenantCopy();
  const { page, navigate, dirtyPrompt, resolveDirtyPrompt, save, saveFailed, saveAll, discardAll, paletteOpen, setPaletteOpen } = useSettingsShell();
  const searchButtonRef = useRef<HTMLButtonElement>(null);

  const isHome = isHomePath(pathname);
  const route = routeForPathname(pathname);
  const area = route?.area ?? null;
  const allowed = routeAllowed(pathname, role);
  const router = useRouter();
  // Editors and Viewers do not have Settings (owner decision 1). The home
  // already sends them to My account; a sub-page opened by address used to
  // draw an EMPTY shell (no areas, a search that finds nothing) around a
  // no-access card. Same rule everywhere now: My account, with one line
  // saying why (`?from=settings`).
  const sendToAccount = !isHomePath(pathname) && !!role && !allowed && !canSeeSettings(role) && !!schoolId;
  useEffect(() => {
    if (sendToAccount) router.replace(`/${schoolId}/account?from=settings`);
  }, [sendToAccount, router, schoolId]);

  const title = isHome
    ? t('settings.shell.overview')
    : route ? t(titleKey(route, vertical)) : page?.title ?? t('nav.settings');
  const dirty = isDirty(save);
  const saving = !!save?.saving;
  const saveLabel = save && typeof save.dirty === 'number' && save.dirty > 0
    ? t('settings.shell.saveCount', { count: save.dirty })
    : t('settings.shell.save');

  // ⌘K / Ctrl+K opens search anywhere in Settings.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen(!paletteOpen);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [paletteOpen, setPaletteOpen]);

  const palette = (
    <SettingsCommandPalette schoolId={schoolId} role={role} returnFocusTo={searchButtonRef} />
  );

  // On a phone, "Report a problem" sits at the foot of the page instead of
  // floating over the row actions and filters (see report-slot.ts).
  const reportSlot = isMobile ? (
    <div ref={registerBugReportSlot} data-testid="settings-report-slot" className="mt-6 flex justify-center empty:hidden" />
  ) : null;

  // An Editor or Viewer who opens `/settings` is on the way to My account
  // (the Overview sends them): no menu is drawn around that message.
  if (isHome && !canSeeSettings(role)) {
    return (
      <>
        {children}
        {palette}
      </>
    );
  }

  if (sendToAccount) {
    return (
      <div className="mx-auto max-w-md px-4 py-16 text-center text-[13px] text-slate-500" role="status" data-testid="settings-to-account">
        <Loader2 className="w-5 h-5 animate-spin mx-auto mb-3 text-slate-400" aria-hidden />
        {t('settings.shell.home.notAdmin')}
      </div>
    );
  }

  const home = settingsHomeHref(schoolId);
  const showBar = !!save && (dirty || saving || saveFailed);

  // A page's onSave may REJECT on purpose (the leave-page prompt needs the
  // rejection to stay put); the page renders its own message next to the
  // field and the bar says the save did not go through. Swallow here so a
  // failed save is not an unhandled promise rejection.
  const onSaveClick = () => { void saveAll().catch(() => {}); };

  const saveBar = showBar ? (
    <div
      role="region"
      aria-label={t('settings.shell.saveBarLabel')}
      data-testid="settings-save-bar"
      data-state={saveFailed ? 'failed' : saving ? 'saving' : 'dirty'}
      className={cn(
        'z-[100] bg-white border-slate-200 flex items-center gap-3',
        isMobile
          ? 'fixed left-0 right-0 bottom-0 border-t px-4 pt-3 pb-[calc(env(safe-area-inset-bottom)+12px)] flex-wrap justify-end'
          : 'sticky bottom-4 mt-5 rounded-[14px] border px-4 py-3 shadow-[0_10px_30px_rgba(15,23,42,.14)]',
      )}
    >
      <p
        // The failure is announced; the plain count is not (it changes on every keystroke).
        role={saveFailed ? 'alert' : undefined}
        data-testid={saveFailed ? 'settings-save-error' : 'settings-save-status'}
        className={cn(
          'min-w-0 flex-1 basis-[180px] text-[13px] leading-[18px] inline-flex items-start gap-1.5',
          saveFailed ? 'font-medium text-red-700' : 'text-slate-600',
        )}
      >
        {saveFailed && <CircleAlert className="w-4 h-4 mt-px shrink-0" aria-hidden />}
        <span>{saveFailed ? t('settings.shell.saveFailedBar') : t('settings.shell.unsaved')}</span>
      </p>
      <Button onClick={discardAll} disabled={saving || !dirty} data-testid="settings-discard">
        {t('settings.shell.discard')}
      </Button>
      <Button variant="primary" onClick={onSaveClick} loading={saving} disabled={!dirty} data-testid="settings-save">
        {saving ? t('settings.common.saving') : saveFailed ? t('settings.shell.saveRetry') : saveLabel}
      </Button>
    </div>
  ) : null;

  const searchButton = (
    <button
      ref={searchButtonRef}
      type="button"
      onClick={() => setPaletteOpen(true)}
      aria-label={t('settings.shell.searchButton')}
      data-testid="settings-search-button"
      className={cn(
        'flex items-center text-slate-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-1 focus-visible:ring-slate-400',
        isMobile
          ? 'w-11 h-11 shrink-0 justify-center rounded-[10px] hover:bg-slate-100'
          : 'w-full gap-2 min-h-[44px] pointer-fine:min-h-[36px] px-2.5 rounded-[10px] border border-slate-200 bg-white text-[13px] text-slate-500 text-left hover:border-slate-300',
      )}
    >
      <Search className={cn('shrink-0', isMobile ? 'w-5 h-5' : 'w-4 h-4')} aria-hidden />
      {!isMobile && (
        <>
          <span className="truncate flex-1">{t('settings.shell.searchButton')}</span>
          <kbd className="text-[12px] px-1.5 py-0.5 rounded border border-slate-200 text-slate-500">⌘K</kbd>
        </>
      )}
    </button>
  );

  const body = allowed || isHome ? children : (
    <NoAccess
      sectionLabel={area && route ? t(tabLabelKey(route.tab, vertical)) : title}
      isAdmin={canSeeSettings(role)}
      schoolId={schoolId}
    />
  );

  // What VenueOS support asks for and does is filed under several shelves
  // (access, settings, people), so its page opens the whole log.
  const category = route?.tab.id === 'support' ? null : area ? ACTIVITY_CATEGORY[area.id] : 'settings';
  const activityHref = `/${schoolId}/audit${category ? `?category=${category}` : ''}`;
  const pageEnd = !isHome && allowed && canSeeSettings(role) ? (
    <footer className="mt-8 pt-3 border-t border-slate-200" data-testid="settings-page-end">
      {page?.context && (
        <details className="group" data-testid="settings-about-page">
          <summary className="flex items-center gap-1.5 min-h-[44px] cursor-pointer list-none [&::-webkit-details-marker]:hidden text-[13px] font-medium text-slate-700 hover:text-slate-900 focus-visible:outline-none focus-visible:underline">
            <ChevronRight className="w-4 h-4 shrink-0 text-slate-400 transition-transform group-open:rotate-90" aria-hidden />
            {t('settings.shell.detailsLabel')}
          </summary>
          <div className="pt-2 pb-3 max-w-[560px]">{page.context}</div>
        </details>
      )}
      <Link
        href={activityHref}
        onClick={(e) => {
          if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
          e.preventDefault();
          navigate(activityHref);
        }}
        // No prefetch: a link at the foot of every Settings page must not
        // cost a request each time a page is opened.
        prefetch={false}
        data-testid="settings-activity-link"
        className="inline-flex items-center gap-1.5 min-h-[44px] text-[13px] font-medium text-slate-700 underline underline-offset-2 decoration-slate-300 hover:text-slate-900 focus-visible:outline-none focus-visible:decoration-slate-900"
      >
        {category ? t('settings.shell.activityFor', { category: tCategory(category) }) : t('activityFeed.viewAll')}
      </Link>
    </footer>
  ) : null;

  const headerAction = isHome ? null : page?.headerAction;

  // The phone's page select: Overview, then every page this person can open,
  // grouped by area. An area with one page is that page. The open page is
  // always in the list, also when it is hidden for this customer type or is
  // not a place in the menu (an old address), so the select never names a
  // page you are not on.
  const HOME_VALUE = 'overview';
  const selectTargets = new Map<string, string>([[HOME_VALUE, home]]);
  const selectGroups = visibleAreas(role, vertical).map((a) => {
    const seen = visibleTabs(a, role, vertical);
    // (`allowed`: a page this ROLE may not open is never added to the list.)
    const tabs = route && allowed && a.id === route.area.id && !seen.some((tab) => tab.id === route.tab.id) ? [...seen, route.tab] : seen;
    for (const tab of tabs) selectTargets.set(tab.id, tabHref(schoolId, tab));
    return { area: a, tabs };
  });
  const selectValue = isHome ? HOME_VALUE : route && selectTargets.has(route.tab.id) ? route.tab.id : 'here';

  return (
    <SettingsKitScope
      data-testid="settings-shell"
      data-layout={isMobile ? 'phone' : 'desktop'}
      className={cn(
        'mx-auto w-full max-w-[1200px]',
        isMobile ? 'px-4 pt-1 pb-4 bg-white' : 'px-6 py-6 lg:px-7',
        isMobile && showBar && 'pb-28',
      )}
    >
      <a
        href={`#${CONTENT_ID}`}
        className="sr-only focus:not-sr-only focus:absolute focus:z-[120] focus:px-3 focus:py-2 focus:rounded-lg focus:bg-white focus:border focus:border-slate-300 focus:text-[13px] focus:font-medium focus:text-slate-900"
      >
        {t('settings.shell.skipToContent')}
      </a>

      <div className={cn(!isMobile && 'grid grid-cols-[216px_minmax(0,1fr)] gap-x-7 items-start')}>
        {!isMobile && (
          <aside className="sticky top-4 max-h-[calc(100vh-2rem)] overflow-y-auto overscroll-contain -m-1 p-1">
            <SettingsIndex schoolId={schoolId} role={role} activeArea={area?.id ?? null} activeTab={route?.tab ?? null} home={isHome} search={searchButton} />
          </aside>
        )}

        <div className="min-w-0">
          {/* Header: the title, once. */}
          {isMobile ? (
            <header className="mb-3" data-testid="settings-phone-header">
              {/* The select names the page, so the title is for assistive
                  technology only: the page name is not written twice. */}
              <h1 className="sr-only" data-testid="settings-title">{title}</h1>
              <div className="flex items-center gap-1 min-h-[44px] -mx-2">
                <button
                  type="button"
                  onClick={() => navigate(isHome ? `/${schoolId}/dashboard` : home)}
                  aria-label={isHome ? t('settings.shell.backToDashboard') : t('settings.shell.allSettings')}
                  data-testid="settings-back"
                  className="w-11 h-11 shrink-0 grid place-items-center rounded-[10px] text-slate-700 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400"
                >
                  <ArrowLeft className="w-5 h-5" aria-hidden />
                </button>
                <SelectInput
                  aria-label={t('settings.shell.tabSelectLabel')}
                  data-testid="settings-tab-select"
                  className="min-w-0 flex-1 font-semibold"
                  value={selectValue}
                  onChange={(e) => {
                    const next = selectTargets.get(e.target.value);
                    // Routed through the dirty guard. The select is controlled
                    // by the route, so "Stay here" puts it back by itself.
                    if (next) navigate(next);
                  }}
                >
                  <option value={HOME_VALUE}>{t('settings.shell.overview')}</option>
                  {selectValue === 'here' && <option value="here">{title}</option>}
                  {selectGroups.map(({ area: a, tabs }) => {
                    const label = t(`settings.shell.areas.${a.id}.label`);
                    if (tabs.length === 1) return <option key={a.id} value={tabs[0].id}>{label}</option>;
                    return (
                      <optgroup key={a.id} label={label}>
                        {tabs.map((tab) => (
                          <option key={tab.id} value={tab.id}>
                            {t(tabLabelKey(tab, vertical))}
                          </option>
                        ))}
                      </optgroup>
                    );
                  })}
                </SelectInput>
                {searchButton}
              </div>
              {headerAction && <div className="mt-2 flex flex-wrap items-center gap-2">{headerAction}</div>}
            </header>
          ) : (
            <header className="flex items-center justify-between gap-4 mb-4 min-h-[36px]">
              <h1 className="min-w-0 text-[24px] leading-[30px] font-semibold tracking-[-.02em] text-slate-900" data-testid="settings-title">
                {title}
              </h1>
              {headerAction && <div className="flex items-center gap-2 shrink-0">{headerAction}</div>}
            </header>
          )}

          <section
            id={CONTENT_ID}
            tabIndex={-1}
            data-testid="settings-content"
            aria-label={title}
            className={cn('min-w-0 focus:outline-none', !isMobile && 'rounded-[14px] border border-slate-200 bg-white px-7 py-6')}
          >
            {body}
            {pageEnd}
          </section>

          {saveBar}
        </div>
      </div>

      {reportSlot}

      {/* Leave-page prompt */}
      {dirtyPrompt && (
        <div className="fixed top-0 right-0 bottom-0 left-0 z-[130] grid place-items-center px-4 bg-slate-900/40">
          <div role="alertdialog" aria-modal="true" aria-labelledby="sv-dirty-title" aria-describedby="sv-dirty-body" className="w-full max-w-[420px] rounded-[14px] bg-white border border-slate-200 shadow-2xl p-5">
            <h2 id="sv-dirty-title" className="text-[15px] font-medium text-slate-900">{t('settings.shell.dirtyTitle')}</h2>
            <p id="sv-dirty-body" className="mt-1.5 text-[13px] text-slate-600">{t('settings.shell.dirtyBody')}</p>
            <div className="mt-5 flex flex-wrap justify-end gap-2">
              <Button autoFocus onClick={() => resolveDirtyPrompt('stay')}>
                {t('settings.shell.dirtyStay')}
              </Button>
              <Button variant="danger" onClick={() => resolveDirtyPrompt('discard')}>
                {t('settings.shell.dirtyDiscard')}
              </Button>
              <Button variant="primary" onClick={() => resolveDirtyPrompt('save')}>
                {t('settings.shell.dirtySave')}
              </Button>
            </div>
          </div>
        </div>
      )}

      {palette}
    </SettingsKitScope>
  );
}

/**
 * A route this role cannot open. An administrator is told who can grant it;
 * an Editor or Viewer — who no longer sees Settings at all — is pointed at
 * My account, where everything they CAN change lives.
 */
function NoAccess({ sectionLabel, isAdmin, schoolId }: { sectionLabel: string; isAdmin: boolean; schoolId: string }) {
  const t = useTranslations();
  return (
    <div className="rounded-[11px] border border-slate-200 bg-slate-50 px-5 py-6 text-center" data-testid="settings-no-access">
      <strong className="block text-[14px] font-medium text-slate-900">
        {t('settings.shell.noAccessTitle', { section: sectionLabel })}
      </strong>
      <p className="mt-1.5 text-[13px] text-slate-600">
        {isAdmin ? t('settings.shell.noAccessBody') : t('settings.shell.noAccessBodyAccount')}
      </p>
      <Button
        variant="primary"
        href={isAdmin ? settingsHomeHref(schoolId) : `/${schoolId}/account`}
        icon={isAdmin ? undefined : UserRound}
        className="mt-4"
      >
        {isAdmin ? t('settings.shell.backToSettings') : t('settings.shell.openMyAccount')}
      </Button>
    </div>
  );
}
