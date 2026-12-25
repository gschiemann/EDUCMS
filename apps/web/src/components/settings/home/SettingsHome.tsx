"use client";

/**
 * The Settings Overview (`/[schoolId]/settings`) — the first page of the
 * Settings menu, drawn inside the same shell as every other page (one
 * navigation, 2026-12-11). The shell owns the title, the search and the menu;
 * this file is only the page's body:
 *
 *   (organization name)
 *   Needs attention   (at most three lines, each with its fix button)
 *   All settings      (phone only: the same list the desktop rail shows)
 *   Status            (Emergency readiness, the plan — the server's words)
 *   More: Activity (who changed what) · My account
 *
 * Until 2026-12-11 this page drew its own header, its own search box and six
 * area tiles, outside the shell: a second kind of menu, which the rail then
 * replaced as soon as a tile was pressed. The tiles are gone — the rail (and
 * on a phone the list below) is the one way to an area.
 *
 * Data budget (mobile-perf standard): the tenant the dashboard already has,
 * the emergency readiness report (60 s stale, never polled) and the billing
 * summary the trial bar already loads (10 min stale) — so opening Settings
 * costs at most ONE new request. Both reads are admin-only, matching the
 * server; an Editor or Viewer never reaches here (they are sent to My
 * account, owner decision 1).
 */
import { useEffect, useMemo } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { AlertTriangle, Building2, ChevronRight, History, Loader2, UserRound, XCircle } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useUIStore } from '@/store/ui-store';
import { useTenant } from '@/hooks/use-api';
import { useIsMobile } from '@/hooks/use-mobile';
import { useTenantCopy } from '@/hooks/use-tenant-copy';
import { useEmergencyReadiness } from '@/hooks/use-settings-cc';
import { useBillingSummary } from '@/components/billing/billing-summary';
import { SettingsIndex } from '../shell/SettingsIndex';
import { areaHref, canSeeSettings, visibleAreas, type SettingsAreaDefinition } from '../shell/registry';
import {
  billingStatus,
  emergencyStatus,
  homeAttention,
  type AreaStatusLine,
  type HomeReadiness,
} from './home-attention';

const TONE: Record<AreaStatusLine['tone'], { chip: string; dot: string }> = {
  good: { chip: 'bg-emerald-50 text-emerald-800 border-emerald-200', dot: 'bg-emerald-500' },
  warn: { chip: 'bg-amber-50 text-amber-900 border-amber-200', dot: 'bg-amber-500' },
  bad: { chip: 'bg-red-50 text-red-800 border-red-200', dot: 'bg-red-600' },
  muted: { chip: 'bg-slate-50 text-slate-600 border-slate-200', dot: 'bg-slate-400' },
};

const HEADING = 'mb-2 text-[12px] font-semibold tracking-[.06em] uppercase text-slate-500';

export function SettingsHome() {
  const t = useTranslations();
  const router = useRouter();
  const params = useParams<{ schoolId: string }>();
  const schoolId = params?.schoolId ?? '';
  const role = useUIStore((s) => s.user?.role as string | undefined);
  const admin = canSeeSettings(role);
  const isMobile = useIsMobile();
  const { vertical } = useTenantCopy();

  // Editors and Viewers do not see Settings (owner decision 1): everything
  // they can change is in My account.
  useEffect(() => {
    if (role && !admin && schoolId) router.replace(`/${schoolId}/account`);
  }, [role, admin, schoolId, router]);

  const { data: tenant } = useTenant();
  const tenantName = (tenant as { name?: string } | undefined)?.name ?? '';
  const readiness = useEmergencyReadiness({ enabled: admin });
  const billing = useBillingSummary(admin);

  const readinessReport = readiness.data as HomeReadiness | undefined;
  const attention = useMemo(
    () => homeAttention(readinessReport, billing.data),
    [readinessReport, billing.data],
  );

  if (!admin) {
    return (
      <div className="mx-auto max-w-md px-4 py-16 text-center text-[13px] text-slate-500" role="status">
        <Loader2 className="w-5 h-5 animate-spin mx-auto mb-3 text-slate-400" aria-hidden />
        {role ? t('settings.shell.home.notAdmin') : t('settings.common.loadingEllipsis')}
      </div>
    );
  }

  const statusFor = (area: SettingsAreaDefinition): AreaStatusLine | null => {
    if (area.id === 'emergency') return emergencyStatus(readinessReport, readiness.isLoading);
    if (area.id === 'billing') return billingStatus(billing.data);
    return null;
  };
  const statuses = visibleAreas(role, vertical)
    .map((area) => ({ area, status: statusFor(area) }))
    .filter((row): row is { area: SettingsAreaDefinition; status: AreaStatusLine } => !!row.status);

  return (
    <div data-testid="settings-home">
      {/* Two lines on a phone, one from sm up. */}
      <p className="text-[13px] leading-[18px] text-slate-500 flex flex-col gap-y-0.5 sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-1.5">
        {tenantName && (
          <span className="inline-flex items-center gap-1.5 font-medium text-slate-700">
            <Building2 className="w-3.5 h-3.5 shrink-0" aria-hidden />
            <span data-user-value>{tenantName}</span>
            <span aria-hidden className="hidden sm:inline font-normal text-slate-500">·</span>
          </span>
        )}
        <span>{t('settings.shell.home.subtitle')}</span>
      </p>

      {attention.length > 0 && (
        <section aria-labelledby="settings-home-attention" className="mt-5">
          <h2 id="settings-home-attention" className={HEADING}>
            {t('settings.shell.home.attentionTitle')}
          </h2>
          <ul className="grid gap-2 list-none m-0 p-0" data-testid="settings-home-attention">
            {attention.map((line) => {
              const Icon = line.severity === 'error' ? XCircle : AlertTriangle;
              return (
                <li
                  key={line.id}
                  data-testid={`settings-attention-${line.id}`}
                  className={cn(
                    'flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border px-3.5 py-3',
                    line.severity === 'error' ? 'border-red-200 bg-red-50/70' : 'border-amber-200 bg-amber-50/70',
                  )}
                >
                  <Icon
                    className={cn('w-[18px] h-[18px] shrink-0', line.severity === 'error' ? 'text-red-600' : 'text-amber-600')}
                    aria-hidden
                  />
                  <p className="flex-1 min-w-[180px] text-[13px] leading-[18px] text-slate-800">
                    {t(`settings.shell.home.attention.${line.messageKey}`, line.values)}
                  </p>
                  <Link
                    href={`/${schoolId}/${line.href}`}
                    className="shrink-0 inline-flex items-center min-h-[44px] pointer-fine:min-h-[36px] px-3.5 rounded-[10px] text-[13px] font-medium bg-[var(--settings-primary,var(--brand-primary))] text-[var(--settings-primary-ink,var(--brand-primary-ink))] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-1"
                  >
                    {t(`settings.shell.home.attention.${line.actionKey}`)}
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {/* On a phone there is no rail beside the page, so the same list is the
          body of the Overview. One component, one set of rows. */}
      {isMobile && (
        <section aria-labelledby="settings-home-all" className="mt-6">
          <h2 id="settings-home-all" className={HEADING}>
            {t('settings.shell.allSettings')}
          </h2>
          <div className="-mx-2.5">
            <SettingsIndex schoolId={schoolId} role={role} activeArea={null} inline />
          </div>
        </section>
      )}

      {statuses.length > 0 && (
        <section aria-labelledby="settings-home-status" className="mt-6">
          <h2 id="settings-home-status" className={HEADING}>
            {t('settings.shell.home.statusTitle')}
          </h2>
          <ul className="list-none m-0 p-0 divide-y divide-slate-200 border-y border-slate-200">
            {statuses.map(({ area, status }) => (
              <li key={area.id}>
                <Link
                  href={areaHref(schoolId, area, role, vertical)}
                  data-testid={`settings-home-area-${area.id}`}
                  className="group flex flex-wrap items-center gap-x-3 gap-y-1 min-h-[48px] py-2 text-[13px] focus-visible:outline-none focus-visible:bg-slate-50"
                >
                  <strong className="font-medium text-slate-900">{t(`settings.shell.areas.${area.id}.label`)}</strong>
                  <span
                    className={cn('inline-flex items-center gap-1.5 min-h-[22px] px-2 rounded-full border text-[12px] font-medium', TONE[status.tone].chip)}
                    data-testid={`settings-home-status-${area.id}`}
                  >
                    <span className={cn('w-1.5 h-1.5 rounded-full', TONE[status.tone].dot)} aria-hidden />
                    {t(`settings.shell.home.status.${status.key}`, status.values)}
                  </span>
                  <ChevronRight className="ml-auto w-4 h-4 shrink-0 text-slate-300 group-hover:text-slate-500 transition-colors" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section aria-labelledby="settings-home-more" className="mt-6">
        <h2 id="settings-home-more" className={HEADING}>
          {t('settings.shell.home.moreTitle')}
        </h2>
        <ul className="grid gap-3 sm:grid-cols-2 list-none m-0 p-0">
          {/* Activity (owner decision 4): the audit log stays out of the
              sidebar; this is its one clear link. Admin-only, like the API. */}
          <MoreLink
            href={`/${schoolId}/audit`}
            icon={History}
            title={t('settings.shell.home.activityTitle')}
            body={t('settings.shell.home.activityBody')}
            testId="settings-home-activity"
          />
          <MoreLink
            href={`/${schoolId}/account`}
            icon={UserRound}
            title={t('settings.shell.home.accountTitle')}
            body={t('settings.shell.home.accountBody')}
            testId="settings-home-account"
          />
        </ul>
      </section>
    </div>
  );
}

function MoreLink({
  href,
  icon: Icon,
  title,
  body,
  testId,
}: {
  href: string;
  icon: typeof History;
  title: string;
  body: string;
  testId: string;
}) {
  return (
    <li>
      <Link
        href={href}
        data-testid={testId}
        className="group h-full flex items-center gap-3.5 min-h-[64px] rounded-xl border border-slate-200 bg-white px-4 py-3.5 transition-[border-color,box-shadow] hover:border-slate-300 hover:shadow-[0_8px_24px_rgba(15,23,42,.06)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-1"
      >
        <span className="w-10 h-10 shrink-0 grid place-items-center rounded-xl bg-slate-100 text-slate-600">
          <Icon className="w-[18px] h-[18px]" aria-hidden />
        </span>
        <span className="min-w-0 flex-1">
          <strong className="block text-[14px] leading-[19px] font-semibold text-slate-900">{title}</strong>
          <span className="block mt-0.5 text-[12px] leading-[17px] text-slate-500">{body}</span>
        </span>
        <ChevronRight className="w-4 h-4 shrink-0 text-slate-300 group-hover:text-slate-500 transition-colors" aria-hidden />
      </Link>
    </li>
  );
}
