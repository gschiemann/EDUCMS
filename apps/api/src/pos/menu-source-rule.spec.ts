/**
 * "Is there a menu source?" has one answer, and three places ask it: a screen
 * (GET /screens/:id/menu), the builder's preview (GET /pos/menu) and the Menu
 * page (GET /menu/catalog). The rows below live in a small in-memory store that
 * honours the `where` it is given, so a query without its organisation returns
 * too much here as it would in a database.
 */
import { MenuAdminService } from './menu-admin.service';
import { menuFeed } from './menu-feed';
import { MenuService } from './menu.service';
import { PosController } from './pos.controller';
import { PosService } from './pos.service';

type Row = Record<string, unknown>;
const matches = (row: Row, where: Row = {}): boolean =>
  Object.entries(where).every(([k, want]) => {
    const has = row[k] ?? null;
    if (want && typeof want === 'object') {
      const w = want as { in?: unknown[]; not?: unknown };
      if (w.in) return w.in.includes(has);
      if ('not' in w) return has !== w.not;
    }
    return has === want;
  });

const ORG = 'org-1';
const CHAIN = 'chain-1';
const OTHER = 'org-2';

function world() {
  const tables: Record<string, Row[]> = {
    tenant: [
      { id: ORG, parentId: CHAIN },
      { id: CHAIN, parentId: null },
      { id: OTHER, parentId: null },
    ],
    posProviderConnection: [
      { id: 'conn-hook', tenantId: ORG, providerId: 'custom-webhook', status: 'ACTIVE' },
      { id: 'conn-toast', tenantId: ORG, providerId: 'toast', status: 'ERROR' },
      // A sample connection: it has synced rows but never delivers a catalog.
      { id: 'conn-sample', tenantId: ORG, providerId: 'stripe-terminal', status: 'ACTIVE' },
    ],
    menuCatalog: [
      { id: 'cat-hook', tenantId: ORG, connectionId: 'conn-hook', isActive: true },
    ],
    menuCategory: [{ id: 'mains', catalogId: 'cat-hook', name: 'Mains', sortOrder: 0 }],
    menuItem: [
      { id: 'ribs', tenantId: ORG, catalogId: 'cat-hook', categoryId: 'mains', externalId: 'ribs', name: 'Ribs', defaultPriceCents: 2235, sortOrder: 0 },
    ],
    menuLocationOverride: [],
    auditLog: [],
  };
  const model = (name: string) => ({
    findMany: jest.fn(async ({ where }: { where?: Row }) => tables[name].filter((r) => matches(r, where))),
    findFirst: jest.fn(async ({ where }: { where?: Row }) => tables[name].find((r) => matches(r, where)) ?? null),
    findUnique: jest.fn(async ({ where }: { where?: Row }) => tables[name].find((r) => matches(r, where)) ?? null),
    delete: jest.fn(async ({ where }: { where?: Row }) => {
      tables[name] = tables[name].filter((r) => !matches(r, where));
    }),
    create: jest.fn(async ({ data }: { data: Row }) => { tables[name].push(data); return data; }),
  });
  const client: Record<string, unknown> = {};
  for (const name of Object.keys(tables)) client[name] = model(name);
  client.$transaction = async (fn: (tx: unknown) => Promise<unknown>) => fn(client);
  const prisma = { client } as unknown as ConstructorParameters<typeof MenuService>[0];
  const menu = new MenuService(prisma);
  const pos = new PosService(prisma, menu);
  const admin = new MenuAdminService(prisma, menu);
  const add = (id: string, tenantId: string, connectionId: string | null, dish: string) => {
    tables.menuCatalog.push({ id, tenantId, connectionId, isActive: true });
    tables.menuItem.push({ id: `${id}-1`, tenantId, catalogId: id, categoryId: null, externalId: `${id}-1`, name: dish, defaultPriceCents: 415, sortOrder: 1 });
  };
  const wall = (opts: { providerId?: string; connectionId?: string } = {}) =>
    menu.resolveMenuForLocation(ORG, { catalogTenantId: CHAIN, ...opts });
  const names = (m: { items: Array<{ name: string }> }) => m.items.map((i) => i.name);
  return { tables, client, menu, pos, admin, add, wall, names };
}

describe('disconnecting a POS takes its menu off the screens', () => {
  it('the only source is removed: no source, so the board shows its typed items', async () => {
    const w = world();
    expect(w.names(await w.wall())).toEqual(['Ribs']);
    await w.pos.deleteConnection(ORG, 'conn-hook', 'user-1');
    expect(await w.wall()).toMatchObject({ sourceConfigured: false, items: [], categories: [] });
    expect(await w.admin.listCatalog(ORG)).toEqual([]);
    expect((await w.menu.resolvePosMenuForLocation(ORG)).sourceConfigured).toBe(false);
  });

  it('a pasted menu stays: it has no connection to lose', async () => {
    const w = world();
    w.add('cat-paste', ORG, null, 'Harbor Slaw');
    await w.pos.deleteConnection(ORG, 'conn-hook', 'user-1');
    const left = await w.wall();
    expect(left.sourceConfigured).toBe(true);
    expect(w.names(left)).toEqual(['Harbor Slaw']);
    expect((await w.admin.listCatalog(ORG)).map((i) => i.name)).toEqual(['Harbor Slaw']);
  });

  it('a connection counts only inside its own organisation', async () => {
    const w = world();
    w.tables.posProviderConnection = [{ id: 'conn-hook', tenantId: OTHER, providerId: 'custom-webhook', status: 'ACTIVE' }];
    expect((await w.wall()).sourceConfigured).toBe(false);
    const reads = (w.client.posProviderConnection as { findMany: jest.Mock }).findMany.mock.calls;
    expect(reads.length).toBeGreaterThan(0);
    for (const [args] of reads) expect(args.where.tenantId).toEqual({ in: [ORG] });
  });

  it('a connection whose last sync failed keeps its last menu', async () => {
    const w = world();
    w.add('cat-toast', ORG, 'conn-toast', 'Birria');
    expect(w.names(await w.wall())).toEqual(['Ribs', 'Birria']);
    expect(w.names(await w.wall({ providerId: 'toast' }))).toEqual(['Birria']);
  });
});

describe('the builder preview answers as the screen does', () => {
  const ask = (w: ReturnType<typeof world>, category?: string) =>
    new PosController(w.pos).previewMenu({ user: { tenantId: ORG } }, undefined, category, undefined, undefined);
  const body = ({ generatedAt: _at, ...rest }: Awaited<ReturnType<typeof ask>>) => rest;

  it.each([
    ['a connected menu', () => undefined],
    ['a menu of the chain', (w: ReturnType<typeof world>) => w.add('cat-chain', CHAIN, null, 'Chain soup')],
    ['a pasted menu', (w: ReturnType<typeof world>) => { w.tables.menuCatalog = []; w.add('cat-paste', ORG, null, 'Harbor Slaw'); }],
    ['only a sample connection', (w: ReturnType<typeof world>) => { w.tables.menuCatalog = []; }],
    ['a removed connection', (w: ReturnType<typeof world>) => { w.tables.posProviderConnection = []; }],
  ])('%s', async (_name, arrange) => {
    const w = world();
    arrange(w);
    for (const section of [undefined, 'Mains', 'Desserts']) {
      expect(body(await ask(w, section))).toEqual(body(menuFeed(await w.wall(), section)));
    }
  });

  it('a sample connection alone is no source: the preview keeps the typed items', async () => {
    const w = world();
    w.tables.menuCatalog = [];
    expect(await ask(w)).toMatchObject({ sourceConfigured: false, items: [] });
  });

  it('a section that holds nothing is an empty menu with a source', async () => {
    expect(await ask(world(), 'Desserts')).toMatchObject({ sourceConfigured: true, items: [] });
  });
});
