'use client';

/**
 * The dashboard banner's "Sent to N screens · X confirmed showing"
 * (2026-12-02). It reads the active-alert list the emergency overlay already
 * keeps — the same query key with `enabled: false` — so it never fetches:
 * no new request on the dashboard, none on a screen. Until that list arrives
 * (or for someone the API does not list alerts for) it renders nothing and the
 * banner keeps its own sentence.
 *
 * The query function is the overlay's own (the same bearer token): TanStack
 * keeps the options of the last observer to render on the shared query, and a
 * refetch started by `invalidateQueries` (the trigger modal does that) runs
 * whichever function is stored, so a different one here could send the read
 * without credentials.
 */

import { useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { fetchActiveAlerts } from '@/lib/emergency-api';
import { useAppStore } from '@/lib/store';
import {
  activeAlertLabel,
  listsSeveralTenantAlerts,
  typeIdOf,
  type ActiveAlert,
} from '@/lib/emergency-target';
import { AlertDeliveryLine } from './AlertDeliveryLine';

export function ActiveAlertsDelivery({
  tenantId,
  className,
}: {
  tenantId: string | null;
  className?: string;
}) {
  const t = useTranslations();
  const token = useAppStore((state) => state.token);
  const { data } = useQuery<ActiveAlert[]>({
    queryKey: ['emergency-active', tenantId],
    // Never runs from here while `enabled` is false — the overlay owns the
    // fetch. Same function as the overlay's, so a refetch is the same read.
    queryFn: () => fetchActiveAlerts(token),
    enabled: false,
  });
  const alerts = data ?? [];
  if (alerts.length === 0) return null;
  const typeName = (apiType: string | null) => {
    const id = typeIdOf(apiType);
    return id ? t(`emergency.types.${id}.name`) : (apiType || t('emergency.active'));
  };
  const nameLocation = listsSeveralTenantAlerts(alerts);
  return (
    <ul className={className} data-testid="dashboard-alert-delivery">
      {alerts.map((a, i) => (
        <li key={`${a.scopeType}:${a.scopeId}:${a.alertId ?? i}`}>
          {alerts.length > 1 ? <span className="font-semibold">{activeAlertLabel(t, typeName(a.type), a, { nameLocation })}: </span> : null}
          <AlertDeliveryLine alert={a} testId="dashboard-alert-delivery-line" />
        </li>
      ))}
    </ul>
  );
}
