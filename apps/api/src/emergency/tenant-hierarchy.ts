/**
 * Tenant-hierarchy walks for DISTRICT-WIDE emergency propagation (2026-08-03).
 *
 * THE GAP THIS CLOSES
 * -------------------
 * `Tenant` is a self-referencing tree (`Tenant.parentId`, district → school).
 * Until this module existed, a DISTRICT_ADMIN firing a lockdown updated
 * exactly ONE `Tenant` row and published to exactly ONE pub/sub channel — so
 * a district-scoped lockdown reached the district office and NOTHING else.
 * Measured against live production on 2026-08-03: 41 paired screens sit under
 * CHILD tenants (Walnut Creek 7 schools / 38 screens, Springfield 1 / 3,
 * Chardon 2 / 0). Every one of them missed a district lockdown.
 *
 * WHY FAN-OUT (walk DOWN and write per tenant) RATHER THAN INHERITANCE
 * -------------------------------------------------------------------
 * Three things make the descendant walk the correct primary mechanism:
 *
 *   1. PER-SCHOOL CONTENT. Every tenant carries its OWN drilled panic
 *      playlists (`panicLockdownPlaylistId`, portrait variants, the Sprint-8b
 *      `locationBasedEmergencyEnabled` per-screen config). Writing each
 *      descendant's own row means each school plays the content IT rehearsed.
 *      Pure inheritance would either play the district's playlist on every
 *      screen in the district or need this same per-tenant resolution anyway.
 *
 *   2. THE REALTIME BUS ALREADY KEYS ON THE DEVICE'S OWN TENANT.
 *      `RealtimeGateway.broadcastToScope('tenant', id)` matches
 *      `ctx.tenantId === id`, where `ctx.tenantId` is the SCREEN's tenant.
 *      Publishing once per descendant reaches every screen with zero gateway
 *      changes; inheritance would require the gateway to know each connected
 *      device's ancestor chain.
 *
 *   3. FORENSICS. "Who locked down what" has to be answerable per school.
 *      One AuditLog row per affected tenant gives each school's own activity
 *      trail the event, which one district-only row never could.
 *
 * THE TRADEOFF, STATED
 * --------------------
 * Fan-out costs N writes + N publishes per trigger (39 rows for Walnut Creek,
 * all inside ONE transaction — never a partial subtree), and a tenant CREATED
 * after the trigger does not inherit the active alert. That residual gap is
 * covered by the manifest-side ancestor fallback in `screens.controller.ts`
 * (see `resolveAncestorEmergencyState`), which is a strictly-additive read on
 * a 2s-cached tenant row: fan-out is the authoritative, audited write path;
 * inheritance is the self-healing safety net underneath it.
 *
 * ARCHIVED TENANTS ARE EXCLUDED from the descendant walk — consistent with
 * every other cascade in the codebase (`playlist-distribution.service.ts`,
 * `GET /screens/fleet`, `tenants.controller`). An archived location is
 * soft-deleted; resurrecting 120 archived test tenants into a live lockdown
 * fan-out would be strictly worse than leaving them out.
 *
 * Both walks are DEPTH-BOUNDED and CYCLE-GUARDED. `parentId` is an
 * unconstrained self-FK, so a bad backfill could in principle create a cycle;
 * a life-safety path must never be the thing that discovers it by hanging.
 */

/** Hard ceiling on hierarchy depth. Real districts are 2 levels; 8 is headroom. */
export const MAX_TENANT_TREE_DEPTH = 8;

/** Hard ceiling on how many tenants one trigger may fan out to. */
export const MAX_TENANT_SUBTREE_TENANTS = 1_000;

/** The slice of `prisma.client.tenant` these walks need. */
export interface TenantHierarchyDelegate {
  findMany(args: any): Promise<Array<{ id: string }>>;
  findUnique(args: any): Promise<{ parentId?: string | null } | null>;
}

/**
 * Breadth-first walk DOWN from `rootTenantId`, returning every non-archived
 * descendant tenant id. Does NOT include the root — callers own deciding
 * whether the root is part of the affected set (it always is for emergency,
 * but keeping it out makes "did this fan out?" a simple `length > 0` test).
 *
 * One query per level, so a 2-level district is exactly 2 round-trips
 * regardless of how many schools it has.
 */
export async function collectDescendantTenantIds(
  tenant: TenantHierarchyDelegate,
  rootTenantId: string,
): Promise<string[]> {
  if (!rootTenantId) return [];

  const out: string[] = [];
  const seen = new Set<string>([rootTenantId]);
  let frontier: string[] = [rootTenantId];

  for (let depth = 0; depth < MAX_TENANT_TREE_DEPTH && frontier.length > 0; depth++) {
    const rows = await tenant.findMany({
      where: { parentId: { in: frontier }, archivedAt: null },
      select: { id: true },
    });

    const next: string[] = [];
    for (const row of rows ?? []) {
      const id = row?.id;
      // Cycle guard: a row we've already visited must never re-enter the
      // frontier, or a bad `parentId` backfill loops this forever.
      if (!id || seen.has(id)) continue;
      seen.add(id);
      out.push(id);
      next.push(id);
      if (out.length >= MAX_TENANT_SUBTREE_TENANTS) return out;
    }
    frontier = next;
  }

  return out;
}

/**
 * The same walk as `collectDescendantTenantIds` (same levels, same filters,
 * same bounds, same order), returning each descendant's FULL row and the
 * ROOT's own row (2026-12-02, 2026-12-04): the tenant-wide trigger needs
 * every tenant's alert columns before its dispatch, to know which of them a
 * higher alert already holds. They come back in the walk's own queries — the
 * root's row with the first level — so the trigger makes the same number of
 * round trips before its dispatch as the id-only walk, and never waits on a
 * separate read.
 *
 * `root` is undefined when the first query did not return it (it is then not
 * known, and the caller reads it where it always did). `onRoot` is called
 * with the root's row as soon as the first level answers.
 */
export async function collectSubtreeTenantRows(
  tenant: TenantHierarchyDelegate,
  rootTenantId: string,
  onRoot?: (root: Record<string, any>) => void,
): Promise<{
  root: (Record<string, any> & { id: string }) | undefined;
  descendants: Array<Record<string, any> & { id: string }>;
}> {
  if (!rootTenantId) return { root: undefined, descendants: [] };

  let root: (Record<string, any> & { id: string }) | undefined;
  const out: Array<Record<string, any> & { id: string }> = [];
  const seen = new Set<string>([rootTenantId]);
  let frontier: string[] = [rootTenantId];

  for (let depth = 0; depth < MAX_TENANT_TREE_DEPTH && frontier.length > 0; depth++) {
    const level = { parentId: { in: frontier }, archivedAt: null };
    const rows = await tenant.findMany({
      // The root's own row (archived or not, as a read by id returns it)
      // rides with the first level.
      where: depth === 0 ? { OR: [{ id: rootTenantId }, level] } : level,
    });

    const next: string[] = [];
    for (const row of (rows ?? []) as Array<Record<string, any>>) {
      const id = row?.id;
      if (depth === 0 && id === rootTenantId) {
        if (!root) {
          root = row as Record<string, any> & { id: string };
          onRoot?.(root);
        }
        continue;
      }
      // The first level's filter is one branch of an OR: a row that is not a
      // live child of the root is never taken as one, whatever came back.
      if (depth === 0 && (row?.parentId !== rootTenantId || row?.archivedAt)) continue;
      if (!id || seen.has(id)) continue;
      seen.add(id);
      out.push(row as Record<string, any> & { id: string });
      next.push(id);
      if (out.length >= MAX_TENANT_SUBTREE_TENANTS) return { root, descendants: out };
    }
    frontier = next;
  }

  return { root, descendants: out };
}

/**
 * Walk UP from `tenantId` to the TOP-LEVEL tenant — the organisation (the
 * "customer": the district above its schools, the chain above its
 * locations). A tenant with no parent is its own root. Used by the drill
 * rules (2026-10-10, "live alerts always win"): a drill is refused while a
 * live alert is active ANYWHERE in the organisation, and a live alert ends
 * every drill in it — so both need the whole organisation, not the subtree
 * the caller may target.
 *
 * Depth-bounded and cycle-guarded like the other walks. A lookup that
 * cannot read a row stops at the last tenant it did read: the result is
 * never wider than the tree, and never empty.
 */
export async function resolveRootTenantId(
  tenant: TenantHierarchyDelegate,
  tenantId: string,
): Promise<string> {
  let cursor = tenantId;
  const seen = new Set<string>([tenantId]);
  for (let hop = 0; hop < MAX_TENANT_TREE_DEPTH; hop++) {
    const row = await tenant.findUnique({ where: { id: cursor }, select: { parentId: true } });
    const parentId = row?.parentId ?? null;
    if (!parentId || seen.has(parentId)) return cursor; // top, or a cycle
    seen.add(parentId);
    cursor = parentId;
  }
  return cursor;
}

/**
 * Every non-archived tenant in `tenantId`'s ORGANISATION: the root plus all
 * of its descendants (`collectDescendantTenantIds`). The root comes first.
 */
export async function collectOrganisationTenantIds(
  tenant: TenantHierarchyDelegate,
  tenantId: string,
): Promise<string[]> {
  if (!tenantId) return [];
  const rootId = await resolveRootTenantId(tenant, tenantId);
  const descendants = await collectDescendantTenantIds(tenant, rootId);
  return [rootId, ...descendants.filter((id) => id !== rootId)];
}

/**
 * Walk UP from `candidateTenantId` and report whether `ancestorTenantId` is
 * one of its ancestors. Used by the emergency scope gate to let a district
 * admin act on a school INSIDE their own district without widening the
 * "everyone else is confined to their own tenant" rule one inch further.
 *
 * A tenant is NOT its own ancestor — callers handle the identity case
 * explicitly so the authorisation code reads as two distinct decisions.
 *
 * Cost is bounded by depth (2 lookups for a real district), not by the
 * number of schools, which is why this is the direction the auth gate walks.
 */
export async function isDescendantTenant(
  tenant: TenantHierarchyDelegate,
  candidateTenantId: string,
  ancestorTenantId: string,
): Promise<boolean> {
  if (!candidateTenantId || !ancestorTenantId) return false;
  if (candidateTenantId === ancestorTenantId) return false;

  const seen = new Set<string>([candidateTenantId]);
  let cursor: string | null = candidateTenantId;

  for (let hop = 0; hop < MAX_TENANT_TREE_DEPTH && cursor; hop++) {
    const row = await tenant.findUnique({
      where: { id: cursor },
      select: { parentId: true },
    });
    const parentId = row?.parentId ?? null;
    if (!parentId) return false;
    if (parentId === ancestorTenantId) return true;
    if (seen.has(parentId)) return false; // cycle guard
    seen.add(parentId);
    cursor = parentId;
  }

  return false;
}

/**
 * Walk UP from `tenantId` and return its ancestors, nearest first (parent,
 * grandparent, …) — WITHOUT `tenantId` itself. The device message poll uses
 * it to decide whether a fan-out copy stored under the screen's tenant was
 * aimed at that tenant or at an organisation above it
 * (`message-visibility.ts`, 2026-10-22).
 *
 * Depth-bounded and cycle-guarded like every other walk here. A row that
 * cannot be read ends the chain where it stands — the result is never wider
 * than the real tree.
 */
export async function collectAncestorTenantIds(
  tenant: TenantHierarchyDelegate,
  tenantId: string,
): Promise<string[]> {
  if (!tenantId) return [];
  const out: string[] = [];
  const seen = new Set<string>([tenantId]);
  let cursor: string = tenantId;
  for (let hop = 0; hop < MAX_TENANT_TREE_DEPTH; hop++) {
    const row = await tenant.findUnique({ where: { id: cursor }, select: { parentId: true } });
    const parentId = row?.parentId ?? null;
    if (!parentId || seen.has(parentId)) return out; // top, or a cycle
    seen.add(parentId);
    out.push(parentId);
    cursor = parentId;
  }
  return out;
}
