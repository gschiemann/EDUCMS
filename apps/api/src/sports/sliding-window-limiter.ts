/**
 * A sliding-window hit counter whose memory is bounded.
 *
 * The public sports routes (impression beacon, athlete profile, cue log)
 * each kept `Map<string, number[]>` keyed by a value the caller chooses and
 * never removed a key. An anonymous caller could therefore grow the table
 * for as long as the process lived — and with a body field as the key, by
 * megabytes per request — on the one API instance that also serves alert
 * triggers. This class is the same limiter with three ceilings:
 *
 *   - a key longer than `maxKeyLength` is refused and never stored;
 *   - a key whose window has emptied is forgotten;
 *   - at most `maxKeys` keys are tracked. When the table is full, a NEW key
 *     is refused (the caller answers 429) while keys already tracked keep
 *     working, so a flood of invented ids cannot evict a real game's count.
 *
 * Per-process, like the maps it replaces: it bounds work per instance and is
 * not an authenticity control.
 */
export interface SlidingWindowLimiterOptions {
  windowMs: number;
  max: number;
  /** Most keys tracked at once. Default 5,000. */
  maxKeys?: number;
  /** Longest key accepted. Default 128 characters. */
  maxKeyLength?: number;
}

export class SlidingWindowLimiter {
  private readonly hits = new Map<string, number[]>();
  private readonly windowMs: number;
  private readonly max: number;
  private readonly maxKeys: number;
  private readonly maxKeyLength: number;
  private lastSweepAt = 0;

  constructor(opts: SlidingWindowLimiterOptions) {
    this.windowMs = opts.windowMs;
    this.max = opts.max;
    this.maxKeys = opts.maxKeys ?? 5_000;
    this.maxKeyLength = opts.maxKeyLength ?? 128;
  }

  get size(): number {
    return this.hits.size;
  }

  /** Record a hit. Returns false when the caller must be refused. */
  hit(key: string, now: number = Date.now()): boolean {
    if (typeof key !== 'string' || key.length === 0 || key.length > this.maxKeyLength) return false;

    // Sweep at most once per window, and whenever the table is full.
    if (now - this.lastSweepAt >= this.windowMs) this.sweep(now);

    const cutoff = now - this.windowMs;
    const existing = this.hits.get(key);
    if (!existing) {
      if (this.hits.size >= this.maxKeys) {
        this.sweep(now);
        if (this.hits.size >= this.maxKeys) return false;
      }
      this.hits.set(key, [now]);
      return true;
    }

    const recent = existing.filter((t) => t > cutoff);
    if (recent.length >= this.max) {
      this.hits.set(key, recent);
      return false;
    }
    recent.push(now);
    this.hits.set(key, recent);
    return true;
  }

  private sweep(now: number): void {
    this.lastSweepAt = now;
    const cutoff = now - this.windowMs;
    for (const [key, times] of this.hits) {
      if (times.length === 0 || times[times.length - 1] <= cutoff) this.hits.delete(key);
    }
  }
}
