'use client';

/**
 * "Does anything need me?" on the owner's home page: one line per question, in
 * plain words, from reads the API already serves. Each line loads, fails and
 * answers on its own, and a line that could not be checked says so: it never
 * counts as "nothing". Read when the page opens, never on a timer.
 *
 * Screens, alerts and screen problems name the organizations and are not
 * links: no page lists them across customers yet.
 */
import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { ArrowRight, Bug, CheckCircle2, CircleAlert, CircleHelp, Loader2, MonitorX, ReceiptText, Siren, UserRoundCog, Wrench, type LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useSuperTenants, type SuperTenantRow } from '@/hooks/use-api';
import { useNewBugReports } from '@/hooks/use-bugs';
import { useActivationFunnel } from '@/hooks/use-activation-funnel';

interface Line {
  key: string;
  icon: LucideIcon;
  state: 'loading' | 'failed' | 'fine' | 'look';
  text: string;
  /** Which organizations, when the line is about some of them. */
  detail?: string;
  href?: string;
  retry?: () => void;
}

/** Follow-ups on the customer list, counted by the page around this one. */
export interface FollowUps {
  count: number | undefined;
  failed: boolean;
  retry: () => void;
}

export function PlatformHealthList({ followUps }: { followUps: FollowUps }) {
  const t = useTranslations('ownerShell.health');
  const locale = useLocale();
  const tenants = useSuperTenants();
  const bugs = useNewBugReports();
  const funnel = useActivationFunnel();

  /** The first three names, and how many more. */
  const names = (rows: string[]) =>
    new Intl.ListFormat(locale, { type: 'conjunction' }).format(rows.length > 3 ? [...rows.slice(0, 3), t('more', { count: rows.length - 3 })] : rows);
  const read = (query: { isPending: boolean; refetch: () => unknown }, known: boolean, failedText: string) =>
    known ? null : query.isPending
      ? { state: 'loading' as const, text: t('checking') }
      : { state: 'failed' as const, text: failedText, retry: () => void query.refetch() };

  const orgs: SuperTenantRow[] | null = Array.isArray(tenants.data) ? tenants.data : null;
  // As the customer's own dashboard counts it: a screen that is off on purpose, or unused, is not offline.
  const off = (o: SuperTenantRow) => o.screensDown ?? Math.max(0, o.seatsUsed - (o.screensOnline ?? 0));
  const total = orgs?.reduce((n, o) => n + o.seatsUsed, 0) ?? 0;
  const offCount = orgs?.reduce((n, o) => n + off(o), 0) ?? 0;
  const quiet = orgs?.reduce((n, o) => n + (o.screensQuiet ?? 0), 0) ?? 0;
  const incidents = orgs?.reduce((n, o) => n + (o.openIncidents24h ?? 0), 0) ?? 0;
  const alerts = (orgs ?? []).filter((o) => o.emergencyActive);
  const newBugs = Array.isArray(bugs.data) ? bugs.data.length : null;
  const notStarted = Array.isArray(funnel.data?.customersNotStarted) ? funnel.data.customersNotStarted : null;

  const orgRead = read(tenants, orgs !== null, t('screensFailed'));
  const lines: Line[] = [
    ...(orgRead ? [{ key: 'screens', icon: MonitorX, ...orgRead }] : [
      {
        key: 'alerts', icon: Siren,
        state: alerts.length ? 'look' as const : 'fine' as const,
        text: alerts.length ? t('alertsOn', { count: alerts.length }) : t('alertsOk'),
        detail: alerts.length ? names(alerts.map((o) => o.name)) : undefined,
      },
      {
        key: 'screens', icon: MonitorX,
        state: offCount ? 'look' as const : 'fine' as const,
        text: offCount ? t('screensOff', { off: offCount, total }) : quiet ? t('screensOkQuiet') : t('screensOk', { total }),
        detail: [
          offCount ? names([...orgs!].filter(off).sort((a, b) => off(b) - off(a)).map((o) => `${o.name} (${off(o)})`)) : null,
          quiet ? t('screensQuiet', { count: quiet }) : null,
        ].filter(Boolean).join(' · ') || undefined,
      },
      {
        key: 'incidents', icon: Wrench,
        state: incidents ? 'look' as const : 'fine' as const,
        text: incidents ? t('incidents', { count: incidents }) : t('incidentsOk'),
        detail: incidents ? names(orgs!.filter((o) => (o.openIncidents24h ?? 0) > 0).map((o) => o.name)) : undefined,
      },
    ]),
    {
      key: 'bugs', icon: Bug, href: '/super/bugs',
      ...(read(bugs, newBugs !== null, t('bugsFailed')) ?? {
        state: newBugs ? 'look' as const : 'fine' as const,
        text: newBugs ? t('bugsNew', { count: newBugs }) : t('bugsOk'),
      }),
    },
    {
      key: 'setup', icon: UserRoundCog, href: notStarted?.length === 1 ? `/super/customers/${notStarted[0].id}` : undefined,
      ...(read(funnel, notStarted !== null, t('setupFailed')) ?? {
        state: notStarted!.length ? 'look' as const : 'fine' as const,
        text: notStarted!.length ? t('setupOpen', { count: notStarted!.length }) : t('setupOk'),
        detail: notStarted!.length ? names(notStarted!.map((c) => c.name)) : undefined,
      }),
    },
    {
      key: 'followUps', icon: ReceiptText, href: '#business-attention',
      ...(followUps.count !== undefined
        ? { state: followUps.count ? 'look' as const : 'fine' as const, text: followUps.count ? t('followUps', { count: followUps.count }) : t('followUpsOk') }
        : followUps.failed
          ? { state: 'failed' as const, text: t('followUpsFailed'), retry: followUps.retry }
          : { state: 'loading' as const, text: t('checking') }),
    },
  ];

  const look = lines.filter((l) => l.state === 'look').length;
  const failed = lines.some((l) => l.state === 'failed');
  const summary = lines.some((l) => l.state === 'loading') ? t('checking')
    : [look ? t('something', { count: look }) : failed ? '' : t('nothing'), failed ? t('unknown') : ''].filter(Boolean).join(' ');

  return (
    <section aria-labelledby="platform-health-title" className="rounded-2xl border border-slate-200 bg-white">
      <div className="border-b border-slate-100 p-5">
        <h2 id="platform-health-title" className="font-semibold">{t('title')}</h2>
        <p aria-live="polite" className="mt-1 text-sm text-slate-500">{summary}</p>
      </div>
      <ul className="divide-y divide-slate-100">
        {lines.map((line) => {
          const Mark = line.state === 'loading' ? Loader2 : line.state === 'failed' ? CircleHelp : line.state === 'fine' ? CheckCircle2 : line.key === 'alerts' ? CircleAlert : line.icon;
          const body = (
            <>
              <Mark
                className={cn('h-5 w-5 shrink-0', line.state === 'loading' ? 'animate-spin text-slate-400'
                  : line.state === 'fine' ? 'text-emerald-500' : line.state === 'failed' ? 'text-slate-400' : line.key === 'alerts' ? 'text-rose-600' : 'text-amber-600')}
                aria-hidden
              />
              <span className="min-w-0 flex-1">
                <span className={cn('block text-sm', line.state === 'look' ? 'font-semibold text-slate-900' : 'text-slate-600')}>{line.text}</span>
                {line.detail ? <span className="mt-0.5 block text-xs text-slate-500">{line.detail}</span> : null}
              </span>
            </>
          );
          const row = 'flex min-h-12 items-center gap-3 px-5 py-2.5';
          return (
            <li key={line.key} data-testid={`health-${line.key}`}>
              {line.href && line.state === 'look' ? (
                <Link href={line.href} className={cn(row, 'hover:bg-slate-50')}>
                  {body}
                  <span className="inline-flex shrink-0 items-center gap-1 text-xs font-semibold text-indigo-700">{t('look')}<ArrowRight className="h-4 w-4" aria-hidden /></span>
                </Link>
              ) : (
                <div className={row}>
                  {body}
                  {line.retry ? (
                    <button type="button" onClick={line.retry} className="min-h-10 shrink-0 rounded-lg px-2 text-xs font-semibold text-indigo-700 hover:bg-indigo-50">{t('retry')}</button>
                  ) : null}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
