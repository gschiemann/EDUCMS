/**
 * The one way a recovery draft is written to this browser's localStorage
 * (an owner-reported defect, 2026-12-14).
 *
 * Both draft modules used to answer a refused `setItem` by removing the
 * OLDEST draft in the whole store — any design's, a kept copy included — and
 * then, when the retry failed as well, reported "false" with that draft
 * already gone. Design B's autosave with a full store deleted design A's
 * kept copy, and freeing space brought nothing back.
 *
 * The rule here: a write that fails destroys nothing that was readable
 * before it.
 *   - To make room, a write removes only rubbish (`isDraftRubbish`): entries
 *     under the draft prefix that cannot be read, and drafts the operator was
 *     shown and saved past more than DRAFT_MAX_AGE_MS ago (which the next open
 *     would prune anyway). Never a kept copy, never unsaved work nobody has
 *     answered — this design's or another's, however old.
 *   - A write counts only once it is read back and found to be what was
 *     written. If it is not, the key's previous value is put back.
 *   - A failed write says why: the store is full, this one draft is over the
 *     2 MB cap, or the browser is not allowing storage at all.
 */

export const DRAFT_KEY_PREFIX = 'educms_builder_draft_';
/** One draft over this is not kept on this device (a giant inline picture). */
export const MAX_DRAFT_BYTES = 2 * 1024 * 1024;
/** How long a draft the operator was shown and saved past stays on the
 *  device afterwards. Nothing else has an age (see isDraftRubbish). */
export const DRAFT_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;

/**
 * Why a draft could not be kept:
 *   full      — this browser's storage for the site is full;
 *   too-large — this one draft is over MAX_DRAFT_BYTES;
 *   blocked   — the browser is not allowing the site to store anything (site
 *               data blocked, storage turned off, or a write that did not stick).
 */
export type DraftStoreProblem = 'full' | 'too-large' | 'blocked';
export type DraftStoreResult = { ok: true } | { ok: false; reason: DraftStoreProblem };

export function draftStorage(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    // Site data blocked (and private Safari in some versions) throws on access.
    return null;
  }
}

function isQuotaError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { name?: string; code?: number };
  // Chromium and WebKit: QuotaExceededError / 22; Firefox: NS_ERROR_DOM_QUOTA_REACHED / 1014.
  return e.name === 'QuotaExceededError' || e.name === 'NS_ERROR_DOM_QUOTA_REACHED' || e.code === 22 || e.code === 1014;
}

/** The `savedAt` of a readable draft, or null for an entry that cannot be read. */
export function readableDraftAt(raw: string | null): number | null {
  if (!raw) return null;
  try {
    const d = JSON.parse(raw);
    if (!d || typeof d !== 'object' || !Array.isArray(d.zones) || typeof d.savedAt !== 'number') return null;
    return d.savedAt;
  } catch {
    return null;
  }
}

/**
 * The only entries that may leave without the operator's say-so:
 *   - one that cannot be read;
 *   - an ordinary draft the operator was shown, with its buttons, and saved
 *     past (`passedOverAt`) — DRAFT_MAX_AGE_MS after the LATER of its last
 *     write and that save, so "two weeks" starts when they passed it over.
 *
 * 2026-12-14 (found by the seeded lost-work hunt) — "older than two weeks"
 * used to be rubbish whatever the entry was, counted from its last write, and
 * every open pruned before it offered. Unsaved work in a tab left open over a
 * school break was deleted by the next open without ever being offered; so
 * was a copy kept before a restore. Unsaved work nobody has answered has no
 * age: it leaves when it is restored or discarded.
 */
export function isDraftRubbish(raw: string | null, now: number = Date.now()): boolean {
  if (!raw) return true;
  let d: { zones?: unknown; savedAt?: unknown; kind?: unknown; passedOverAt?: unknown } | null;
  try {
    d = JSON.parse(raw);
  } catch {
    return true;
  }
  if (!d || typeof d !== 'object' || !Array.isArray(d.zones) || typeof d.savedAt !== 'number') return true;
  if (d.kind === 'replaced' || typeof d.passedOverAt !== 'number') return false;
  return now - Math.max(d.savedAt, d.passedOverAt) > DRAFT_MAX_AGE_MS;
}

/**
 * Removes the rubbish under the draft prefix (isDraftRubbish) and nothing
 * else. `exceptKey` (the key being written) is never touched. Returns how
 * many entries went.
 */
export function removeDraftRubbish(storage: Storage, now: number = Date.now(), exceptKey?: string): number {
  const rubbish: string[] = [];
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (!key || !key.startsWith(DRAFT_KEY_PREFIX) || key === exceptKey) continue;
    let raw: string | null;
    try {
      raw = storage.getItem(key);
    } catch {
      continue; // cannot even read it: leave it alone
    }
    if (isDraftRubbish(raw, now)) rubbish.push(key);
  }
  let removed = 0;
  for (const key of rubbish) {
    try {
      storage.removeItem(key);
      removed += 1;
    } catch {
      /* nothing removed */
    }
  }
  return removed;
}

/**
 * Writes one draft entry and proves it is there. Never throws.
 */
export function storeDraftEntry(key: string, value: unknown, now: number = Date.now()): DraftStoreResult {
  const storage = draftStorage();
  if (!storage) return { ok: false, reason: 'blocked' };
  let serialized: string;
  try {
    serialized = JSON.stringify(value);
  } catch {
    return { ok: false, reason: 'blocked' };
  }
  if (serialized.length > MAX_DRAFT_BYTES) {
    console.warn(`[autosave] a draft is over the ${MAX_DRAFT_BYTES / 1024 / 1024}MB cap, not kept on this device`);
    return { ok: false, reason: 'too-large' };
  }
  let previous: string | null;
  try {
    previous = storage.getItem(key);
  } catch {
    return { ok: false, reason: 'blocked' };
  }
  const attempt = (): 'ok' | DraftStoreProblem => {
    try {
      storage.setItem(key, serialized);
    } catch (err) {
      // A refused setItem leaves the old value in place (the spec's rule).
      return isQuotaError(err) ? 'full' : 'blocked';
    }
    try {
      if (storage.getItem(key) === serialized) return 'ok';
    } catch {
      /* fall through: unproven */
    }
    // Written but not what was read back: put back what was there.
    try {
      if (previous === null) storage.removeItem(key);
      else storage.setItem(key, previous);
    } catch {
      /* nothing more that can be done without destroying something */
    }
    return 'blocked';
  };
  let outcome = attempt();
  if (outcome === 'full' && removeDraftRubbish(storage, now, key) > 0) outcome = attempt();
  return outcome === 'ok' ? { ok: true } : { ok: false, reason: outcome };
}
