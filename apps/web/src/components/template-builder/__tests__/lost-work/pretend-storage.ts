/**
 * A pretend `localStorage` that can refuse writes (the lost-work hunt).
 *
 *   `ok`               — every write lands.
 *   `quota`            — every write is refused with `QuotaExceededError`
 *                        (removals still work: "full", and freeing one entry
 *                        is not enough).
 *   `above:<bytes>`    — a write whose value is longer than that is refused.
 *   `total:<bytes>`    — a write is refused when the store would hold more
 *                        than that many characters (keys + values). Removing
 *                        an entry makes room, as in a real browser.
 *
 * Keys keep their insertion order (as browsers do in practice), so a run is
 * deterministic.
 */
export type StorageMode = { kind: 'ok' } | { kind: 'quota' } | { kind: 'above'; bytes: number } | { kind: 'total'; bytes: number };

function quotaError(): Error {
  try {
    return new DOMException('The quota has been exceeded.', 'QuotaExceededError');
  } catch {
    const e = new Error('The quota has been exceeded.');
    e.name = 'QuotaExceededError';
    return e;
  }
}

export class PretendStorage implements Storage {
  private map = new Map<string, string>();
  mode: StorageMode = { kind: 'ok' };
  /** Writes refused so far (for the report). */
  refused = 0;

  get length(): number {
    return this.map.size;
  }

  key(index: number): string | null {
    return [...this.map.keys()][index] ?? null;
  }

  getItem(key: string): string | null {
    return this.map.has(key) ? (this.map.get(key) as string) : null;
  }

  setItem(key: string, value: string): void {
    const v = String(value);
    const m = this.mode;
    let refuse = false;
    if (m.kind === 'quota') refuse = true;
    else if (m.kind === 'above') refuse = v.length > m.bytes;
    else if (m.kind === 'total') {
      let size = 0;
      for (const [k, val] of this.map) if (k !== key) size += k.length + val.length;
      refuse = size + key.length + v.length > m.bytes;
    }
    if (refuse) {
      this.refused += 1;
      throw quotaError();
    }
    this.map.set(key, v);
  }

  /** Which product function removed each key (read from the call stack), for
   *  the hunt's report: `evictOldest`, `removeDraftRubbish`, `pruneDrafts`, `clearSessionDraft`… */
  removedBy = new Map<string, string>();

  removeItem(key: string): void {
    if (this.map.has(key)) {
      const stack = new Error().stack || '';
      const by = ['evictOldestDraft', 'evictOldest', 'removeDraftRubbish', 'pruneDrafts', 'clearSessionDraft', 'clearDraft', 'removeDraftByKey'].find((fn) => new RegExp(`\\b${fn}\\b`).test(stack));
      this.removedBy.set(key, by ?? 'unknown');
    }
    this.map.delete(key);
  }

  clear(): void {
    this.map.clear();
  }

  /** Everything stored, for the checks (a copy). */
  entries(): Array<[string, string]> {
    return [...this.map.entries()];
  }
}

/** Puts `storage` in place of `window.localStorage` for this test file. */
export function installPretendStorage(storage: PretendStorage): void {
  Object.defineProperty(window, 'localStorage', { configurable: true, get: () => storage });
}
