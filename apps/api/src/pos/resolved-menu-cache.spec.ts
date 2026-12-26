/**
 * The 20-second memory of resolved menus: it saves database reads, it never
 * hands one tenant another tenant's menu, and it never remembers a failure.
 */
import { MenuService, type ResolvedMenu } from './menu.service';
import {
  RESOLVED_MENU_MAX_ENTRIES,
  RESOLVED_MENU_TTL_MS,
  ResolvedMenuCache,
  type ResolvedMenuKey,
} from './resolved-menu-cache';

const menuOf = (name: string): ResolvedMenu => ({
  locationTenantId: name,
  generatedAt: '2026-12-25T12:00:00.000Z',
  sourceConfigured: true,
  categories: [],
  items: [],
});
const keyOf = (over: Partial<ResolvedMenuKey> = {}): ResolvedMenuKey => ({
  locationTenantId: 'loc-A',
  catalogTenantId: 'chain-1',
  includeUnavailable: false,
  ...over,
});

beforeEach(() => {
  jest.useFakeTimers({ now: 1_800_000_000_000 });
});
afterEach(() => {
  jest.useRealTimers();
});

it('two calls inside the TTL read the database once; after it, again', async () => {
  const catalogs = jest.fn().mockResolvedValue([{ id: 'c', tenantId: 'loc-A' }]);
  const items = jest.fn().mockResolvedValue([]);
  const empty = { findMany: jest.fn().mockResolvedValue([]) };
  const service = new MenuService({
    client: {
      menuCatalog: { findMany: catalogs },
      menuCategory: empty,
      menuItem: { findMany: items },
      menuLocationOverride: empty,
    },
  } as unknown as ConstructorParameters<typeof MenuService>[0]);
  const cache = new ResolvedMenuCache();
  const ask = () =>
    cache.get(keyOf(), () => service.resolveMenuForLocation('loc-A'));

  const first = await ask();
  jest.advanceTimersByTime(RESOLVED_MENU_TTL_MS - 1);
  expect(await ask()).toBe(first);
  expect(catalogs).toHaveBeenCalledTimes(1);
  expect(items).toHaveBeenCalledTimes(1);

  jest.advanceTimersByTime(1);
  await ask();
  expect(catalogs).toHaveBeenCalledTimes(2);
  expect(items).toHaveBeenCalledTimes(2);
});

it.each<[string, Partial<ResolvedMenuKey>]>([
  ['another location', { locationTenantId: 'loc-B' }],
  ['another catalog owner', { catalogTenantId: 'chain-2' }],
  ['sold-out items included', { includeUnavailable: true }],
  ['one connection', { connectionId: 'toast-1' }],
  ['one provider', { providerId: 'toast' }],
  // The same text as a connection id and as a provider id are two questions.
  ['a value that could be read as another field', { connectionId: 'null,toast' }],
])('%s never sees the first entry', async (_name, over) => {
  const cache = new ResolvedMenuCache();
  await cache.get(keyOf(), () => Promise.resolve(menuOf('first')));
  const other = await cache.get(keyOf(over), () =>
    Promise.resolve(menuOf('other')),
  );
  expect(other.locationTenantId).toBe('other');
  const again = await cache.get(keyOf(), () =>
    Promise.reject(new Error('must come from memory')),
  );
  expect(again.locationTenantId).toBe('first');
});

it('a failed read is not remembered', async () => {
  const cache = new ResolvedMenuCache();
  await expect(
    cache.get(keyOf(), () => Promise.reject(new Error('database'))),
  ).rejects.toThrow('database');
  expect(cache.size).toBe(0);
  const next = await cache.get(keyOf(), () => Promise.resolve(menuOf('ok')));
  expect(next.locationTenantId).toBe('ok');
});

it('the age counts from the start of the read, not its end', async () => {
  const cache = new ResolvedMenuCache();
  const read = jest.fn().mockImplementation(() => {
    jest.advanceTimersByTime(RESOLVED_MENU_TTL_MS);
    return Promise.resolve(menuOf('slow'));
  });
  await cache.get(keyOf(), read);
  await cache.get(keyOf(), read);
  expect(read).toHaveBeenCalledTimes(2);
});

it('stays bounded, and the oldest entry is the one that leaves', async () => {
  const cache = new ResolvedMenuCache();
  for (let i = 0; i <= RESOLVED_MENU_MAX_ENTRIES; i += 1) {
    const name = `loc-${i}`;
    await cache.get(keyOf({ locationTenantId: name }), () =>
      Promise.resolve(menuOf(name)),
    );
  }
  expect(cache.size).toBe(RESOLVED_MENU_MAX_ENTRIES);
  const read = jest.fn().mockResolvedValue(menuOf('again'));
  await cache.get(
    keyOf({ locationTenantId: `loc-${RESOLVED_MENU_MAX_ENTRIES}` }),
    read,
  );
  expect(read).not.toHaveBeenCalled();
  await cache.get(keyOf({ locationTenantId: 'loc-0' }), read);
  expect(read).toHaveBeenCalledTimes(1);
});
