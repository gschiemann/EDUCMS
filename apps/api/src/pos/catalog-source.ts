/**
 * Which menu catalogs still have a source behind them.
 *
 * `MenuCatalog.connectionId` is a plain column (no foreign key): removing a POS
 * connection leaves the catalog it filled in place. A catalog counts only while
 * its connection exists, in the SAME organisation, in any status: an expired or
 * failing connection still owns the last menu it delivered. A catalog without a
 * connection (a pasted menu) is its own source.
 *
 * One rule for a screen, the builder's preview and the Menu page. It also covers
 * connections removed before the rule existed, and a sync that finishes after
 * its connection was removed.
 */
export interface CatalogSourceRow {
  id: string;
  tenantId: string;
  connectionId?: string | null;
}

interface ConnectionReader {
  posProviderConnection: {
    findMany(args: {
      where: { tenantId: { in: string[] }; id: { in: string[] } };
      select: { id: true; tenantId: true };
    }): Promise<Array<{ id: string; tenantId: string }>>;
  };
}

/** `catalogs` must already be read inside the caller's tenant scope. */
export async function catalogsWithSource<T extends CatalogSourceRow>(
  db: unknown,
  catalogs: T[],
): Promise<T[]> {
  const linked = catalogs.filter((c) => c.connectionId);
  if (linked.length === 0) return catalogs;
  const live = await (db as ConnectionReader).posProviderConnection.findMany({
    where: {
      tenantId: { in: Array.from(new Set(linked.map((c) => c.tenantId))) },
      id: { in: Array.from(new Set(linked.map((c) => c.connectionId as string))) },
    },
    select: { id: true, tenantId: true },
  });
  const ownerOf = new Map(live.map((c) => [c.id, c.tenantId]));
  return catalogs.filter(
    (c) => !c.connectionId || ownerOf.get(c.connectionId) === c.tenantId,
  );
}
