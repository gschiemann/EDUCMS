import { isReservedTenantSlug } from '@cms/api-types';

export interface TenantUrlIdentity {
  id?: string;
  slug?: string;
}

/**
 * Re-label the signed-in organization's OWN stale URL, and nothing else.
 *
 * Renaming an organization changes its slug (the first path segment), so every
 * bookmark, email link and open tab that still carries the old label points at
 * a label no organization holds. For a signed-in member this returns the same
 * page under the current label, keeping the whole deep link (path, query,
 * anchor). It never switches accounts, mints a token or treats a URL as
 * authorization.
 *
 * `[schoolId]` is NOT always the signed-in tenant: a bookmark, a typed address,
 * the launch chooser and the mobile fleet cards all open `/<location>/…` while
 * the token still names another organization. That case belongs to
 * `readTenantAddress` below — the session follows the address — so a first
 * segment that names ANOTHER tenant the user may open, or is a route the app
 * serves, is never touched here. Only a label that belongs to no one the user
 * can see is treated as the old name of their own organization.
 *
 * Returns the destination, or `null` to leave the URL alone:
 *   - `tenant` (GET /tenants — the TOKEN's tenant, never the URL's) must be the
 *     authenticated tenant, and its slug a label we can safely write;
 *   - until the accessible list has loaded we cannot tell "another tenant" from
 *     "an old label", so we wait rather than guess;
 *   - already canonical, a reserved route, or another accessible tenant → null.
 *
 * Idempotent by construction: the destination begins with `tenant.slug`, which
 * the first check refuses, so a canonical path can never be rewritten again.
 */
export function canonicalTenantPath(
  path: string,
  tenant: TenantUrlIdentity | undefined,
  authenticatedTenantId: string | undefined,
  accessibleTenants: readonly TenantUrlIdentity[] | undefined,
): string | null {
  if (!tenant?.id || tenant.id !== authenticatedTenantId || !tenant.slug || !/^[a-z0-9-]+$/.test(tenant.slug)) return null;
  if (!accessibleTenants) return null;
  const match = /^\/([^/?#]+)(.*)$/.exec(path);
  if (!match) return null;
  const segment = match[1];
  if (segment === tenant.slug) return null;
  if (isReservedTenantSlug(segment)) return null;
  // The user's OWN row is skipped: a list fetched before a rename still carries
  // the old label for it, and that must not shield the old label from this.
  if (accessibleTenants.some((other) => other.id !== tenant.id && (other.slug === segment || other.id === segment))) return null;
  return `/${tenant.slug}${match[2]}`;
}

const firstSegment = (path: string): string | null => /^\/([^/?#]+)/.exec(path)?.[1] ?? null;

/** What the address says about the session, for `SessionFollowsAddress`. */
export type TenantAddressReading<T extends TenantUrlIdentity> =
  /** The address and the session agree, or this address is not ours to judge. */
  | { kind: 'here' }
  /** They look different and we do not know enough yet to say how. */
  | { kind: 'wait' }
  /** The address names another organization this person has in their list. */
  | { kind: 'other'; tenant: T };

/**
 * Whose address is this, compared with the organization the SESSION is for?
 *
 * The heading of every page follows the address and every request follows the
 * token, so the two have to be the same organization before a page can be used.
 * `session` is the store's user (what the token was issued for), `tenant` is
 * GET /tenants (the token's organization with its current slug), `accessible`
 * is the switcher's list. "Another organization" is only ever said when all
 * three are known and `tenant` is the session's own row, not one cached from
 * the organization a switch has just left.
 */
export function readTenantAddress<T extends TenantUrlIdentity>(
  path: string,
  session: { tenantId?: string; tenantSlug?: string } | null | undefined,
  tenant: TenantUrlIdentity | undefined,
  accessible: readonly T[] | undefined,
): TenantAddressReading<T> {
  const segment = firstSegment(path);
  if (!segment || !session?.tenantId || isReservedTenantSlug(segment)) return { kind: 'here' };
  if (segment === session.tenantId) return { kind: 'here' };
  const own = tenant?.id === session.tenantId ? tenant : undefined;
  if (own && own.slug === segment) return { kind: 'here' };
  if (own && accessible) {
    const other = accessible.find((t) => t.id !== session.tenantId && (t.slug === segment || t.id === segment));
    // In nobody's name: an old label of their own, which `canonicalTenantPath` re-labels.
    return other ? { kind: 'other', tenant: other } : { kind: 'here' };
  }
  return segment === session.tenantSlug ? { kind: 'here' } : { kind: 'wait' };
}

/**
 * The same page under another organization: path, query and anchor kept, the
 * first segment replaced by the first of `labels` that is safe to write.
 */
export function pathUnderTenant(path: string, ...labels: Array<string | null | undefined>): string {
  const label = labels.find((l) => !!l && /^[a-z0-9-]+$/i.test(l));
  const match = /^\/[^/?#]+(.*)$/.exec(path);
  return label && match ? `/${label}${match[1]}` : path;
}
