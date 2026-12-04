"use client";

/**
 * Tells Settings pages whether this account is ONE location (redesign R5,
 * 2026-12-04): no parent organization and no locations under it. Such an
 * account has nothing to inherit from and nothing to push down to, so the
 * "Organization default" badge, "applies to N locations" lines and the
 * per-location matching notes are noise there and are hidden.
 *
 * `true` only when both facts are KNOWN. A location inside an organization is
 * never single; an account whose locations cannot be listed (a location admin
 * may not ask) is treated as not single, so nothing is hidden on a guess.
 * The Emergency page does not read this (its content changes only through the
 * life-safety route).
 *
 * Presentation only: no API, role or permission is involved.
 * Cost: two reads the Settings pages already make (`/tenants`,
 * `/tenants/children`), shared through the query cache, never polled.
 */
import type { ReactNode } from 'react';
import { useTenant } from '@/hooks/use-api';
import { isCcOrgAdmin, useTenantChildren } from '@/hooks/use-settings-cc';
import { useUIStore } from '@/store/ui-store';
import { SingleLocationContext } from './inside-shell';

export function SingleLocationProvider({ children }: { children: ReactNode }) {
  const role = useUIStore((s) => s.user?.role as string | undefined);
  const tenant = useTenant();
  const canList = isCcOrgAdmin(role);
  const locations = useTenantChildren({ enabled: canList });
  const parentId = (tenant.data as { parentId?: string | null } | undefined)?.parentId;
  const single =
    tenant.isSuccess && (parentId === null || parentId === undefined) &&
    canList && locations.isSuccess && (locations.data?.children?.length ?? 0) === 0;
  return <SingleLocationContext.Provider value={single}>{children}</SingleLocationContext.Provider>;
}
