/**
 * The Redis commands the sign-in limits use, on a clock the test moves. A
 * command that is not here fails the test that calls it.
 */
export function fakeRedis(clock: () => number) {
  const rows = new Map<string, { v: string; until: number }>();
  const live = (k: string) => {
    const row = rows.get(k);
    if (row && row.until <= clock()) rows.delete(k);
    return rows.get(k);
  };
  const add = async (k: string, by: number) => {
    const row = live(k);
    const n = Number(row?.v ?? 0) + by;
    rows.set(k, { v: String(n), until: row?.until ?? Infinity });
    return n;
  };
  return {
    get: async (k: string) => live(k)?.v ?? null,
    exists: async (k: string) => (live(k) ? 1 : 0),
    incr: (k: string) => add(k, 1),
    decr: (k: string) => add(k, -1),
    pexpire: async (k: string, ms: number) => {
      const row = live(k);
      if (row) row.until = clock() + ms;
      return row ? 1 : 0;
    },
    pttl: async (k: string) => {
      const row = live(k);
      if (!row) return -2;
      return row.until === Infinity ? -1 : row.until - clock();
    },
    set: async (k: string, v: string, _px: 'PX', ms: number, nx?: 'NX') => {
      if (nx && live(k)) return null;
      rows.set(k, { v, until: clock() + ms });
      return 'OK';
    },
    del: async (...keys: string[]) =>
      keys.filter((k) => live(k) && rows.delete(k)).length,
  };
}
