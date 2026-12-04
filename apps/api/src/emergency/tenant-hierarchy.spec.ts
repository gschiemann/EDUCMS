/**
 * Tenant-hierarchy walks — unit tests.
 *
 * These two functions decide the BLAST RADIUS of a district lockdown and who
 * is allowed to fire one. `Tenant.parentId` is an unconstrained self-FK, so
 * the properties pinned here (depth bound, cycle guard, archived exclusion,
 * one query per LEVEL not per tenant) are the difference between a life-safety
 * endpoint and a hang.
 */
import {
  collectDescendantTenantIds,
  collectOrganisationTenantIds,
  collectSubtreeTenantRows,
  isDescendantTenant,
  MAX_TENANT_TREE_DEPTH,
  resolveRootTenantId,
} from './tenant-hierarchy';

/** Tiny in-memory tenant delegate over an id → {parentId, archived} table. */
function makeDelegate(rows: Array<{ id: string; parentId: string | null; archived?: boolean }>) {
  const byId = new Map(rows.map((r) => [r.id, r]));
  const findMany = jest.fn(async ({ where }: any) => {
    const parents: string[] = where.parentId.in;
    return rows
      .filter((r) => r.parentId !== null && parents.includes(r.parentId))
      .filter((r) => (where.archivedAt === null ? !r.archived : true))
      .map((r) => ({ id: r.id }));
  });
  const findUnique = jest.fn(async ({ where }: any) => {
    const row = byId.get(where.id);
    return row ? { parentId: row.parentId } : null;
  });
  return { findMany, findUnique } as any;
}

describe('collectDescendantTenantIds', () => {
  it('returns every descendant, excluding the root itself', async () => {
    const d = makeDelegate([
      { id: 'district', parentId: null },
      { id: 'a', parentId: 'district' },
      { id: 'b', parentId: 'district' },
      { id: 'annex', parentId: 'a' },
      { id: 'elsewhere', parentId: null },
    ]);
    const out = await collectDescendantTenantIds(d, 'district');
    expect(out.sort()).toEqual(['a', 'annex', 'b']);
    expect(out).not.toContain('district');
    expect(out).not.toContain('elsewhere');
  });

  it('returns [] for a leaf school (the overwhelmingly common path)', async () => {
    const d = makeDelegate([
      { id: 'district', parentId: null },
      { id: 'a', parentId: 'district' },
    ]);
    expect(await collectDescendantTenantIds(d, 'a')).toEqual([]);
  });

  it('excludes ARCHIVED locations — a retired tenant is not part of the fan-out', async () => {
    const d = makeDelegate([
      { id: 'district', parentId: null },
      { id: 'live', parentId: 'district' },
      { id: 'retired', parentId: 'district', archived: true },
      // A child of an archived tenant is unreachable too: the archived node
      // never enters the frontier, so the walk never descends through it.
      { id: 'under-retired', parentId: 'retired' },
    ]);
    const out = await collectDescendantTenantIds(d, 'district');
    expect(out).toEqual(['live']);
  });

  it('issues ONE query per LEVEL, not one per tenant', async () => {
    const d = makeDelegate([
      { id: 'district', parentId: null },
      ...Array.from({ length: 25 }, (_, i) => ({ id: `s${i}`, parentId: 'district' })),
    ]);
    const out = await collectDescendantTenantIds(d, 'district');
    expect(out).toHaveLength(25);
    // level 1 (25 hits) + level 2 (empty, terminates the loop) = 2 queries.
    expect(d.findMany).toHaveBeenCalledTimes(2);
  });

  it('terminates on a parentId CYCLE instead of hanging', async () => {
    // A bad backfill: x → y → x. A life-safety path must never be what
    // discovers this by spinning forever.
    const d = makeDelegate([
      { id: 'root', parentId: null },
      { id: 'x', parentId: 'root' },
      { id: 'y', parentId: 'x' },
      { id: 'root-again', parentId: 'y' },
    ]);
    // Force the cycle: make the deepest node re-parent to an already-seen id.
    d.findMany = jest.fn(async ({ where }: any) => {
      const parents: string[] = where.parentId.in;
      if (parents.includes('root')) return [{ id: 'x' }];
      if (parents.includes('x')) return [{ id: 'y' }];
      if (parents.includes('y')) return [{ id: 'x' }]; // ← cycle back
      return [];
    });
    const out = await collectDescendantTenantIds(d, 'root');
    expect(out).toEqual(['x', 'y']);
  });

  it('stops at MAX_TENANT_TREE_DEPTH on a pathologically deep chain', async () => {
    const rows = [{ id: 't0', parentId: null as string | null }];
    for (let i = 1; i <= MAX_TENANT_TREE_DEPTH + 5; i++) {
      rows.push({ id: `t${i}`, parentId: `t${i - 1}` });
    }
    const out = await collectDescendantTenantIds(makeDelegate(rows), 't0');
    expect(out).toHaveLength(MAX_TENANT_TREE_DEPTH);
  });

  it('is a no-op for a falsy root id', async () => {
    const d = makeDelegate([]);
    expect(await collectDescendantTenantIds(d, '')).toEqual([]);
    expect(d.findMany).not.toHaveBeenCalled();
  });
});

describe('isDescendantTenant (the emergency scope gate)', () => {
  const tree = () =>
    makeDelegate([
      { id: 'district', parentId: null },
      { id: 'a', parentId: 'district' },
      { id: 'b', parentId: 'district' },
      { id: 'annex', parentId: 'a' },
      { id: 'other-district', parentId: null },
      { id: 'other-school', parentId: 'other-district' },
    ]);

  it('recognises a direct child and a grandchild', async () => {
    expect(await isDescendantTenant(tree(), 'a', 'district')).toBe(true);
    expect(await isDescendantTenant(tree(), 'annex', 'district')).toBe(true);
    expect(await isDescendantTenant(tree(), 'annex', 'a')).toBe(true);
  });

  it('is strictly DOWNWARD — a school is never an ancestor of its district', async () => {
    // This is the escalation the gate exists to stop: a SCHOOL_ADMIN must
    // not be able to reach district scope.
    expect(await isDescendantTenant(tree(), 'district', 'a')).toBe(false);
    expect(await isDescendantTenant(tree(), 'a', 'annex')).toBe(false);
  });

  it('rejects siblings and unrelated districts', async () => {
    expect(await isDescendantTenant(tree(), 'b', 'a')).toBe(false);
    expect(await isDescendantTenant(tree(), 'other-school', 'district')).toBe(false);
    expect(await isDescendantTenant(tree(), 'a', 'other-district')).toBe(false);
  });

  it('a tenant is NOT its own ancestor (identity is handled by the caller)', async () => {
    expect(await isDescendantTenant(tree(), 'a', 'a')).toBe(false);
  });

  it('handles missing rows and falsy ids without throwing', async () => {
    expect(await isDescendantTenant(tree(), 'ghost', 'district')).toBe(false);
    expect(await isDescendantTenant(tree(), '', 'district')).toBe(false);
    expect(await isDescendantTenant(tree(), 'a', '')).toBe(false);
  });

  it('costs one lookup per HOP, not one per tenant in the district', async () => {
    const d = tree();
    await isDescendantTenant(d, 'annex', 'district');
    // annex → a (miss), a → district (hit) = 2 lookups regardless of how
    // many schools the district has.
    expect(d.findUnique).toHaveBeenCalledTimes(2);
  });

  it('terminates on a parentId cycle', async () => {
    const d = makeDelegate([]);
    d.findUnique = jest.fn(async ({ where }: any) =>
      where.id === 'x' ? { parentId: 'y' } : { parentId: 'x' },
    );
    expect(await isDescendantTenant(d, 'x', 'unrelated')).toBe(false);
  });
});

describe('resolveRootTenantId / collectOrganisationTenantIds — the ORGANISATION the drill rules read', () => {
  const org = () =>
    makeDelegate([
      { id: 'district', parentId: null },
      { id: 'a', parentId: 'district' },
      { id: 'b', parentId: 'district' },
      { id: 'annex', parentId: 'a' },
      { id: 'retired', parentId: 'district', archived: true },
      { id: 'other-district', parentId: null },
      { id: 'other-school', parentId: 'other-district' },
    ]);

  it('walks up to the top-level tenant from any depth; a root is its own root', async () => {
    expect(await resolveRootTenantId(org(), 'annex')).toBe('district');
    expect(await resolveRootTenantId(org(), 'a')).toBe('district');
    expect(await resolveRootTenantId(org(), 'district')).toBe('district');
    expect(await resolveRootTenantId(org(), 'other-school')).toBe('other-district');
  });

  it('an unknown tenant resolves to itself (never wider than the tree, never empty)', async () => {
    expect(await resolveRootTenantId(org(), 'ghost')).toBe('ghost');
  });

  it('the organisation is the root first, then every non-archived descendant — and nothing from another customer', async () => {
    const ids = await collectOrganisationTenantIds(org(), 'annex');
    expect(ids[0]).toBe('district');
    expect([...ids].sort()).toEqual(['a', 'annex', 'b', 'district']);
    expect(ids).not.toContain('retired');
    expect(ids).not.toContain('other-district');
    expect(await collectOrganisationTenantIds(org(), 'other-school')).toEqual(['other-district', 'other-school']);
    expect(await collectOrganisationTenantIds(org(), '')).toEqual([]);
  });

  it('terminates on a parentId cycle', async () => {
    const d = makeDelegate([]);
    d.findUnique = jest.fn(async ({ where }: any) =>
      where.id === 'x' ? { parentId: 'y' } : { parentId: 'x' },
    );
    await expect(resolveRootTenantId(d, 'x')).resolves.toMatch(/^[xy]$/);
  });
});

describe('collectSubtreeTenantRows — the trigger\'s walk: full rows, the root with the first level', () => {
  const table = [
    { id: 'district', parentId: null, archivedAt: null },
    { id: 'a', parentId: 'district', archivedAt: null },
    { id: 'b', parentId: 'district', archivedAt: null },
    { id: 'old', parentId: 'district', archivedAt: new Date(0) },
    { id: 'annex', parentId: 'a', archivedAt: null },
    { id: 'elsewhere', parentId: null, archivedAt: null },
  ];
  const level = (r: any, w: any) =>
    r.parentId !== null && w.parentId.in.includes(r.parentId) && r.archivedAt === null;
  /** A delegate that answers the where-clause as the database does. */
  const exact = () => ({
    findMany: jest.fn(async ({ where }: any) =>
      table
        .filter((r) =>
          where.OR ? where.OR.some((c: any) => (c.id ? r.id === c.id : level(r, c))) : level(r, where),
        )
        .map((r) => ({ ...r })),
    ),
    findUnique: jest.fn(),
  });

  it('returns the same descendants as the id walk, and the root row, in one query per level', async () => {
    const d = exact();
    const seenRoot: any[] = [];
    const out = await collectSubtreeTenantRows(d as any, 'district', (row) => seenRoot.push(row.id));
    expect(out.root).toMatchObject({ id: 'district', parentId: null });
    expect(out.descendants.map((r) => r.id).sort()).toEqual(['a', 'annex', 'b']);
    expect(seenRoot).toEqual(['district']);
    // district -> [a, b], [a, b] -> [annex], [annex] -> [] : three levels,
    // and no read by id.
    expect(d.findMany).toHaveBeenCalledTimes(3);
    expect(d.findUnique).not.toHaveBeenCalled();
  });

  it('a leaf school: one query, its own row, no descendants', async () => {
    const d = exact();
    const out = await collectSubtreeTenantRows(d as any, 'b');
    expect(out).toEqual({ root: expect.objectContaining({ id: 'b', parentId: 'district' }), descendants: [] });
    expect(d.findMany).toHaveBeenCalledTimes(1);
  });

  it('a first level that returns more than was asked takes only the live children of the root', async () => {
    const d = {
      findMany: jest.fn(async ({ where }: any) =>
        where.OR ? table.map((r) => ({ ...r })) : table.filter((r) => level(r, where)),
      ),
      findUnique: jest.fn(),
    };
    const out = await collectSubtreeTenantRows(d as any, 'district');
    expect(out.root?.id).toBe('district');
    expect(out.descendants.map((r) => r.id).sort()).toEqual(['a', 'annex', 'b']);
  });

  it('a first level that does not return the root leaves it undefined (not known)', async () => {
    const d = {
      findMany: jest.fn(async ({ where }: any) =>
        table.filter((r) => level(r, where.OR ? where.OR[1] : where)),
      ),
      findUnique: jest.fn(),
    };
    const called = jest.fn();
    const out = await collectSubtreeTenantRows(d as any, 'district', called);
    expect(out.root).toBeUndefined();
    expect(called).not.toHaveBeenCalled();
    expect(out.descendants.map((r) => r.id).sort()).toEqual(['a', 'annex', 'b']);
  });
});
