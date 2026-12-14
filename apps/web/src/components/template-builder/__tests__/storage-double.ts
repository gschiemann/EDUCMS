/**
 * A `localStorage` stand-in that can refuse writes the ways real browsers do:
 *
 *   capacity  — a limit in characters (keys + values, as browsers count it):
 *               a write that would pass it throws `QuotaExceededError`; a
 *               removal frees room, so "full even after one removal" is just
 *               a capacity the removal does not bring the write under.
 *   refuse    — 'quota' throws `QuotaExceededError` on every write whatever
 *               the room; 'security' throws `SecurityError` (storage turned
 *               off for the site); 'silent' accepts the write and keeps the
 *               old value (a broken engine: only a read-back finds it).
 *   blocked   — reading `window.localStorage` itself throws, as a browser
 *               with site data blocked does.
 *
 * `install()` puts it on `window.localStorage`; `restore()` puts jsdom's back.
 */
export type Refusal = 'none' | 'quota' | 'security' | 'silent';

export class StorageDouble implements Storage {
  private map = new Map<string, string>();
  capacity = Infinity;
  refuse: Refusal = 'none';
  /** Only keys starting with this are refused by `refuse` (all when empty). */
  refusePrefix = '';
  writes: string[] = [];

  get length(): number { return this.map.size; }
  key(i: number): string | null { return [...this.map.keys()][i] ?? null; }
  getItem(key: string): string | null { return this.map.has(key) ? (this.map.get(key) as string) : null; }
  removeItem(key: string): void { this.map.delete(key); }
  clear(): void { this.map.clear(); }
  used(): number { let n = 0; for (const [k, v] of this.map) n += k.length + v.length; return n; }
  setItem(key: string, value: string): void {
    this.writes.push(key);
    const refused = this.refuse !== 'none' && key.startsWith(this.refusePrefix);
    if (refused && this.refuse === 'quota') throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
    if (refused && this.refuse === 'security') throw new DOMException('The operation is insecure.', 'SecurityError');
    if (refused && this.refuse === 'silent') return;
    const old = this.map.get(key);
    const after = this.used() - (old === undefined ? 0 : key.length + old.length) + key.length + value.length;
    if (after > this.capacity) throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
    this.map.set(key, String(value));
  }
  /** Everything stored, for "before equals after". */
  snapshot(): Record<string, string> { return Object.fromEntries([...this.map.entries()].sort(([a], [b]) => a.localeCompare(b))); }
}

let original: PropertyDescriptor | undefined;

export function install(double: StorageDouble, opts: { blocked?: boolean } = {}): StorageDouble {
  if (!original) original = Object.getOwnPropertyDescriptor(window, 'localStorage');
  Object.defineProperty(window, 'localStorage', {
    configurable: true,
    get: () => {
      if (opts.blocked) throw new DOMException('Access is denied for this document.', 'SecurityError');
      return double;
    },
  });
  return double;
}

export function restore(): void {
  if (original) Object.defineProperty(window, 'localStorage', original);
  original = undefined;
}
