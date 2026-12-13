/**
 * One idempotency key per user action (owner-reported bug, 2026-12-12:
 * retrying a failed copy made a second template).
 */
import { createCopyKeyRing, newIdempotencyKey, KEY_REUSE_MS } from '../copy-idempotency';

describe('copy idempotency keys', () => {
  it('a key has the shape the API accepts', () => {
    expect(newIdempotencyKey()).toMatch(/^[A-Za-z0-9_-]{16,128}$/);
  });

  it('a retry of an action that has not succeeded re-sends its key', () => {
    const ring = createCopyKeyRing();
    const first = ring.keyFor('duplicate:tpl-1');
    expect(ring.keyFor('duplicate:tpl-1')).toBe(first);
    expect(ring.keyFor('duplicate:tpl-2')).not.toBe(first);
  });

  it('after a success the same action is a new one (a deliberate second copy)', () => {
    const ring = createCopyKeyRing();
    const first = ring.keyFor('duplicate:tpl-1');
    ring.settle('duplicate:tpl-1');
    expect(ring.keyFor('duplicate:tpl-1')).not.toBe(first);
  });

  it('a failure left alone long enough is forgotten: a later attempt is a new intention', () => {
    let now = 1_000;
    const ring = createCopyKeyRing(() => now);
    const first = ring.keyFor('duplicate:tpl-1');
    now += KEY_REUSE_MS - 1;
    expect(ring.keyFor('duplicate:tpl-1')).toBe(first);
    now += 2;
    expect(ring.keyFor('duplicate:tpl-1')).not.toBe(first);
  });
});
