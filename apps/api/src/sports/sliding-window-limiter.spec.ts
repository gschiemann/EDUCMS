import { SlidingWindowLimiter } from './sliding-window-limiter';

describe('SlidingWindowLimiter — bounded memory', () => {
  it('allows max hits per window and refuses the next', () => {
    const l = new SlidingWindowLimiter({ windowMs: 10_000, max: 3 });
    expect(l.hit('g', 0)).toBe(true);
    expect(l.hit('g', 1)).toBe(true);
    expect(l.hit('g', 2)).toBe(true);
    expect(l.hit('g', 3)).toBe(false);
    // The window slides: once the first hits age out there is room again.
    expect(l.hit('g', 10_001)).toBe(true);
  });

  it('keys are independent', () => {
    const l = new SlidingWindowLimiter({ windowMs: 10_000, max: 1 });
    expect(l.hit('a', 0)).toBe(true);
    expect(l.hit('a', 1)).toBe(false);
    expect(l.hit('b', 1)).toBe(true);
  });

  it('refuses an oversized key without storing it', () => {
    const l = new SlidingWindowLimiter({ windowMs: 10_000, max: 80, maxKeyLength: 64 });
    expect(l.hit('x'.repeat(5 * 1024 * 1024), 0)).toBe(false);
    expect(l.size).toBe(0);
  });

  it('forgets keys whose window has emptied', () => {
    const l = new SlidingWindowLimiter({ windowMs: 10_000, max: 80 });
    for (let i = 0; i < 1000; i++) l.hit(`k${i}`, 0);
    expect(l.size).toBe(1000);
    l.hit('later', 20_001);
    expect(l.size).toBe(1);
  });

  it('never tracks more than maxKeys live keys — a flood of new keys is refused', () => {
    const l = new SlidingWindowLimiter({ windowMs: 10_000, max: 80, maxKeys: 100 });
    for (let i = 0; i < 100; i++) expect(l.hit(`k${i}`, 0)).toBe(true);
    expect(l.hit('one-more', 1)).toBe(false);
    expect(l.size).toBe(100);
    // A key that is already tracked keeps working while the table is full.
    expect(l.hit('k5', 2)).toBe(true);
  });
});
