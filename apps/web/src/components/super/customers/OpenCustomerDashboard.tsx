'use client';

/**
 * The way into a customer's dashboard once they said yes (2026-12-26). It
 * changes which organisation the session is for, the way the switcher does;
 * who may go in, and with which second sign-in step, stays the server's rule.
 *
 * Access can cover the whole organisation or only some locations: each place
 * it covers gets its own button, and nothing else does.
 */
import Link from 'next/link';
import { useState } from 'react';
import { LogIn, Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useTenantSwitch } from '@/hooks/use-tenant-switch';
import { rememberStaffPlace } from '@/lib/staff-inside';
import { useAppStore } from '@/lib/store';

export interface DashboardPlace {
  id: string;
  name: string;
  slug: string;
}

export function OpenCustomerDashboard({ places, whole }: { places: DashboardPlace[]; whole: boolean }) {
  const t = useTranslations('ownerCustomer.inside');
  const user = useAppStore((s) => s.user);
  const activeTenant = useAppStore((s) => s.activeTenant);
  const { switchToTenant, switchingId } = useTenantSwitch();
  const [problem, setProblem] = useState<'twoStep' | 'over' | 'failed' | null>(null);
  if (places.length === 0) return null;

  const open = async (place: DashboardPlace) => {
    setProblem(null);
    if (user) rememberStaffPlace({ id: user.tenantId, slug: user.tenantSlug || activeTenant || '' });
    const result = await switchToTenant(place);
    if (result.ok) return;
    setProblem(
      result.code === 'TENANT_SWITCH_MFA_REQUIRED' ? 'twoStep' : result.code === 'SUPPORT_ACCESS_REQUIRED' ? 'over' : 'failed',
    );
  };

  return (
    <div className="mt-3">
      <div className="flex flex-wrap gap-2">
        {places.map((place) => (
          <button
            key={place.id}
            type="button"
            data-testid="open-customer-dashboard"
            onClick={() => void open(place)}
            disabled={switchingId !== null}
            className="inline-flex items-center justify-center gap-2 min-h-10 px-4 rounded-lg text-sm font-semibold bg-indigo-600 text-white disabled:opacity-50"
          >
            {switchingId === place.id ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden /> : <LogIn className="w-4 h-4" aria-hidden />}
            {switchingId === place.id ? t('opening') : whole ? t('open') : t('openNamed', { name: place.name })}
          </button>
        ))}
      </div>
      <p className="mt-1.5 text-xs text-slate-600">{t('openHint')}</p>
      {problem && (
        <p role="alert" className="mt-2 text-sm text-rose-700">
          {t(problem)}{' '}
          {problem === 'twoStep' && (
            <Link href={`/${activeTenant || user?.tenantSlug || user?.tenantId}/account#sec-mfa`} className="font-semibold underline underline-offset-2">
              {t('twoStepLink')}
            </Link>
          )}
        </p>
      )}
    </div>
  );
}
