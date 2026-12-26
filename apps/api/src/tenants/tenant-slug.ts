import type { Prisma } from '@cms/database';
import { randomBytes } from 'crypto';
import { isReservedTenantSlug, slugFromName } from '@cms/api-types';

export class TenantUrlClaimConflict extends Error {}

export function organizationSlug(name: string, tenantId: string): string {
  const base = slugFromName(name);
  return base.length >= 2 && !isReservedTenantSlug(base)
    ? base : `organization-${tenantId.replace(/[^a-z0-9]/gi, '').toLowerCase().slice(0, 8)}`;
}

/**
 * The label for an organization or location that is about to be created, when
 * nobody typed one. A name that yields no usable label (written in Chinese, for
 * example) gets the same `organization-xxxxxxxx` form a rename gives it; there
 * is no tenant id yet, so the ending is random. A reserved word is returned as
 * it is: the caller answers it like a label that is already taken.
 */
export function slugForNewTenant(name: string): string {
  const slug = slugFromName(name);
  return slug.length >= 2 ? slug : `organization-${randomBytes(4).toString('hex')}`;
}

export async function availableOrganizationSlug(tx: Prisma.TransactionClient, name: string, tenantId: string) {
  const base = organizationSlug(name, tenantId);
  const suffix = tenantId.replace(/[^a-z0-9]/gi, '').toLowerCase().slice(0, 8);
  for (let n = 0; n < 100; n += 1) {
    const tail = n === 0 ? '' : `-${suffix}${n > 1 ? `-${n}` : ''}`;
    const candidate = base.slice(0, 60 - tail.length).replace(/-+$/g, '') + tail;
    const claimed = await tx.tenant.findUnique({ where: { slug: candidate }, select: { id: true } });
    // A global label availability read is not authorization. Another account
    // with the same name keeps its current URL; choose a suffix for this one.
    if (!claimed || claimed.id === tenantId) return candidate;
  }
  throw new Error('Organization URL namespace exhausted');
}
