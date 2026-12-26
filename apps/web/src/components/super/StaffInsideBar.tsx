'use client';

/**
 * The line a VenueOS staff member sees while they work inside a customer's
 * dashboard (2026-12-26): whose dashboard it is, until when, and one button
 * out. The customer has their own line, `SupportAccessBanner`.
 *
 * Shown only where access was given by the customer or opened as emergency
 * access; VenueOS's own organisations and the person's own have no such line.
 * One read when it appears, no timer. Its sentences travel with it, not with
 * every customer's dashboard.
 */
import Link from 'next/link';
import { useState } from 'react';
import { Loader2, LogOut, ShieldAlert, ShieldCheck } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { OwnerConsoleMessages } from '@/components/super/OwnerConsoleMessages';
import { useAccessibleTenants } from '@/hooks/use-api';
import { useOrgSupportAccess } from '@/hooks/use-support-access';
import { useTenantSwitch } from '@/hooks/use-tenant-switch';
import { customerOf, placeToLeaveTo } from '@/lib/staff-inside';
import { useAppStore } from '@/lib/store';
import { formatWhen } from '@/lib/support-access';

export default function StaffInsideBar() {
  return (
    <OwnerConsoleMessages>
      <Bar />
    </OwnerConsoleMessages>
  );
}

function Bar() {
  const t = useTranslations('ownerCustomer.inside');
  const locale = useLocale();
  const user = useAppStore((s) => s.user);
  const { data } = useAccessibleTenants();
  const tenants = data?.tenants ?? [];
  const here = tenants.find((o) => o.id === user?.tenantId) ?? null;
  const inside = user?.role === 'SUPER_ADMIN' && here?.supportAccess === 'grant';
  const customer = here ? customerOf(here.id, tenants) : null;
  const access = useOrgSupportAccess(customer?.id, inside);
  const { switchToTenant, switchingId } = useTenantSwitch();
  const [failed, setFailed] = useState(false);
  if (!inside || !here || !customer) return null;

  const active = access.data?.active ?? null;
  const emergency = active?.kind === 'BREAK_GLASS';
  const Icon = emergency ? ShieldAlert : ShieldCheck;
  const consoleHref = `/super/customers/${customer.id}#customer-access`;
  const home = placeToLeaveTo(tenants);

  const leave = async () => {
    if (!home) return;
    setFailed(false);
    const result = await switchToTenant({ id: home.id, slug: home.slug }, consoleHref);
    if (!result.ok) setFailed(true);
  };

  return (
    <div
      role="status"
      data-testid="staff-inside-bar"
      className={`flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 text-sm border-b ${
        emergency ? 'bg-rose-50 border-rose-200 text-rose-900' : 'bg-amber-50 border-amber-200 text-amber-900'
      }`}
    >
      <Icon className="w-4 h-4 shrink-0" aria-hidden />
      <span className="min-w-0 flex-1 basis-56 break-words">
        {active?.expiresAt ? t('until', { name: here.name, until: formatWhen(active.expiresAt, locale) }) : t('now', { name: here.name })}
      </span>
      <span className="ml-auto flex items-center gap-2">
        {home ? (
          <button
            type="button"
            onClick={() => void leave()}
            disabled={switchingId !== null}
            className="inline-flex items-center gap-1.5 min-h-8 px-2.5 rounded-md bg-white/80 border border-current/30 font-semibold disabled:opacity-50"
          >
            {switchingId ? <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden /> : <LogOut className="w-3.5 h-3.5" aria-hidden />}
            {switchingId ? t('leaving') : t('leave')}
          </button>
        ) : (
          <Link href={consoleHref} className="underline underline-offset-2 font-semibold min-h-8 inline-flex items-center">
            {t('console')}
          </Link>
        )}
      </span>
      {failed && <span role="alert" className="basis-full text-rose-700">{t('leaveFailed', { name: here.name })}</span>}
    </div>
  );
}
