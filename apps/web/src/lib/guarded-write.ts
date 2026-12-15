/**
 * A write that names the revision it was given (`expectedUpdatedAt`) and gets
 * NO answer may have landed or not (a defect found in review, 2026-12-15).
 *
 * The reproduction: "Save as copy"; the copy's design write commits on the
 * server, the response is lost on the way back. apiFetch sent the same write
 * again by itself, still naming the old revision; the server refused it as
 * stale (409 TEMPLATE_STALE), because the first one had landed; and the editor
 * told the only operator, in the only tab, that somebody else had changed the
 * copy — while the copy held exactly their edit. The plain Save of a template
 * did the same with the conflict bar.
 *
 * The rule: an unanswered guarded write is read back and judged before
 * anything is written again or asked.
 *   - The record is still at the revision the write named → it did not land:
 *     it is sent once more, on that same revision.
 *   - It moved, and holds exactly what was sent → it landed: the read is the
 *     answer, and the same design is never written a second time.
 *   - It moved, and holds something else → somebody else's newer work: the
 *     caller is given the same refusal the server gives (409 TEMPLATE_STALE
 *     with the revision now held) and asks, as before.
 *   - It cannot be read back, or the read states no revision → the client
 *     cannot tell: `WriteUnconfirmed`. The caller says the save could not be
 *     confirmed — never that somebody else changed anything — and offers to
 *     check again.
 * A stale refusal of a write sent AFTER an unanswered one is judged the same
 * way: the earlier send may have landed late, and then the refusal is about
 * this operator's own write.
 *
 * apiFetch never resends such a write by itself (`_noRetry`, set by the
 * hooks in hooks/use-api.ts for every write that names a revision); the
 * read-back GET keeps apiFetch's own retry with back-off.
 */
import { revisionOf, sameRevision, staleRefusal } from './copy-operation';

/** A request that got no answer at all (apiFetch's network failure). */
export function isUnanswered(err: unknown): boolean {
  return (err as { unanswered?: unknown } | null | undefined)?.unanswered === true;
}

/** The client cannot tell whether a write landed: nothing is claimed and nothing is sent again. */
export class WriteUnconfirmed extends Error {
  constructor() {
    super('The save could not be confirmed');
    this.name = 'WriteUnconfirmed';
  }
}

/** The refusal the API gives a write whose revision is no longer the record's. */
export function staleError(revision: string): Error {
  return Object.assign(new Error('This template was changed since you opened it.'), {
    status: 409,
    code: 'TEMPLATE_STALE',
    body: { code: 'TEMPLATE_STALE', serverUpdatedAt: revision },
  });
}

export type UnansweredVerdict =
  /** Still at the revision the write named: it did not land. */
  | { kind: 'not-landed' }
  /** Moved, and holds exactly what was sent: it landed, at `revision`. */
  | { kind: 'landed'; revision: string }
  /** Moved, and holds something else: changed elsewhere. */
  | { kind: 'changed'; revision: string }
  /** The read states no revision: cannot tell. */
  | { kind: 'unknown' };

/**
 * What a read of the record says about a write that named `named` and got
 * no answer. `holds` says whether the record holds exactly what the write
 * sent (compared on what the API stores, `designMatches`).
 */
export function judgeUnanswered(named: string | undefined, now: unknown, holds: (now: unknown) => boolean): UnansweredVerdict {
  const revision = revisionOf(now);
  if (!revision) return { kind: 'unknown' };
  if (named && sameRevision(revision, named)) return { kind: 'not-landed' };
  if (holds(now)) return { kind: 'landed', revision };
  return { kind: 'changed', revision };
}

export type GuardedWrite<T> = {
  /** The revision the write names (`expectedUpdatedAt`). */
  named: string | undefined;
  /** Sends the write once (no retry of its own). */
  send: () => Promise<T>;
  /** Reads the record as the server holds it now. */
  readBack: () => Promise<unknown>;
  /** The record holds exactly what this write sends. */
  holds: (now: unknown) => boolean;
  /** An earlier send of the same work got no answer and may still land. */
  unansweredBefore?: boolean;
  /** Told the moment a send gets no answer. */
  onUnanswered?: () => void;
  /** How many times the write may be sent in all (default 3). */
  maxSends?: number;
};

/**
 * Sends a guarded write and, when it gets no answer, reads back and judges
 * (see the file header). Resolves with the write's answer, or with the read
 * when the write is recognised as landed. Rejects with the write's own error
 * (an answer: a refusal, a 5xx), a 409 TEMPLATE_STALE when the record holds
 * somebody else's newer work, or `WriteUnconfirmed`.
 */
export async function writeGuarded<T>(w: GuardedWrite<T>): Promise<{ answer: T | unknown; via: 'answer' | 'read-back' }> {
  let unanswered = !!w.unansweredBefore;
  const maxSends = w.maxSends ?? 3;
  for (let sends = 1; ; sends += 1) {
    let refusal: unknown;
    try {
      return { answer: await w.send(), via: 'answer' };
    } catch (err) {
      if (isUnanswered(err)) {
        unanswered = true;
        w.onUnanswered?.();
      } else if (!(unanswered && staleRefusal(err))) {
        throw err;
      } else {
        refusal = err;
      }
    }
    let now: unknown;
    try {
      now = await w.readBack();
    } catch {
      throw new WriteUnconfirmed();
    }
    const verdict = judgeUnanswered(w.named, now, w.holds);
    if (verdict.kind === 'landed') return { answer: now, via: 'read-back' };
    if (verdict.kind === 'changed') throw staleError(verdict.revision);
    // A refusal while the record is still at the named revision contradicts
    // itself: the client cannot tell what happened.
    if (verdict.kind === 'unknown' || refusal) throw new WriteUnconfirmed();
    if (sends >= maxSends) throw new WriteUnconfirmed();
  }
}
