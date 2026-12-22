/**
 * One idempotency key per user action (owner-reported bug, 2026-12-12:
 * "retrying a failed copy creates duplicate templates").
 *
 * A key is minted when the operator starts an action ("Duplicate this
 * template") and kept until that action SUCCEEDS. A retry of the same action —
 * the operator pressing the button again after an error, or the API client's
 * own retry after a network failure — sends the same key, and the API answers
 * with the copy the first attempt made (apps/api/src/templates/
 * copy-idempotency.ts). After a success the key is dropped, so doing the same
 * thing again on purpose makes a second copy, as it should.
 *
 * A key that never succeeded is forgotten after KEY_REUSE_MS: by then a
 * "retry" is a new intention, and it must not be answered with a copy from an
 * attempt the operator has long since stopped thinking about.
 */
export const KEY_REUSE_MS = 10 * 60 * 1000;

export function newIdempotencyKey(): string {
  try {
    return crypto.randomUUID();
  } catch {
    // An insecure context without crypto.randomUUID: same shape, weaker source.
    const hex = (n: number) => Array.from({ length: n }, () => Math.floor(Math.random() * 16).toString(16)).join('');
    return `${hex(8)}-${hex(4)}-4${hex(3)}-a${hex(3)}-${hex(12)}`;
  }
}

export interface CopyKeyRing {
  /** The key of the pending action with this signature, or a new one. */
  keyFor(action: string): string;
  /** The action succeeded: its next occurrence is a new action. */
  settle(action: string): void;
}

export function createCopyKeyRing(now: () => number = Date.now): CopyKeyRing {
  const pending = new Map<string, { key: string; at: number }>();
  return {
    keyFor(action) {
      const hit = pending.get(action);
      if (hit && now() - hit.at < KEY_REUSE_MS) return hit.key;
      const key = newIdempotencyKey();
      pending.set(action, { key, at: now() });
      return key;
    },
    settle(action) {
      pending.delete(action);
    },
  };
}
