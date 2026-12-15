/**
 * An unanswered guarded write is read back and judged before anything is
 * written again or asked (a defect found in review, 2026-12-15). See
 * src/lib/guarded-write.ts.
 */
import { isUnanswered, judgeUnanswered, staleError, writeGuarded, WriteUnconfirmed } from '../guarded-write';
import { staleRefusal } from '../copy-operation';

const T0 = '2026-12-15T08:00:00.000Z';
const T1 = '2026-12-15T08:00:01.000Z';

const noAnswer = () => Object.assign(new Error("Can't reach the server"), { unanswered: true });
const stale = (rev: string) => Object.assign(new Error('stale'), { status: 409, code: 'TEMPLATE_STALE', body: { serverUpdatedAt: rev } });
/** A record the fake server keeps: its revision and the x it holds. */
type Rec = { updatedAt: string; x: number };

describe('judging a read of a write that got no answer', () => {
  const holds10 = (now: unknown) => (now as Rec).x === 10;
  it('still at the revision the write named: it did not land', () => {
    expect(judgeUnanswered(T0, { updatedAt: T0, x: 10 }, holds10)).toEqual({ kind: 'not-landed' });
  });
  it('moved, and holds exactly what was sent: it landed', () => {
    expect(judgeUnanswered(T0, { updatedAt: T1, x: 10 }, holds10)).toEqual({ kind: 'landed', revision: T1 });
  });
  it('moved, and holds something else: changed elsewhere', () => {
    expect(judgeUnanswered(T0, { updatedAt: T1, x: 18 }, holds10)).toEqual({ kind: 'changed', revision: T1 });
  });
  it('a read that states no revision: cannot tell', () => {
    expect(judgeUnanswered(T0, { x: 10 }, holds10)).toEqual({ kind: 'unknown' });
    expect(judgeUnanswered(T0, null, holds10)).toEqual({ kind: 'unknown' });
  });
});

describe('apiFetch\'s no-answer error, and the refusal handed on', () => {
  it('only an error marked unanswered is "no answer"', () => {
    expect(isUnanswered(noAnswer())).toBe(true);
    expect(isUnanswered(Object.assign(new Error('Service unavailable'), { status: 503 }))).toBe(false);
    expect(isUnanswered(stale(T1))).toBe(false);
    expect(isUnanswered(null)).toBe(false);
  });
  it('"changed elsewhere" is handed on as the API\'s own 409, with the revision now held', () => {
    expect(staleRefusal(staleError(T1))).toEqual({ revision: T1 });
  });
});

describe('writeGuarded', () => {
  /** One record, a guarded write of x = 10, and a scripted network. */
  function harness(script: Array<'ok' | 'commit-no-answer' | 'drop' | '503' | 'other-then-no-answer'>, opts: { unreadable?: boolean; unansweredBefore?: boolean } = {}) {
    const rec: Rec = { updatedAt: T0, x: 8 };
    let n = 0;
    const sends: string[] = [];
    const commit = (x: number) => { rec.x = x; rec.updatedAt = new Date(Date.parse(rec.updatedAt) + 1000).toISOString(); };
    const send = async () => {
      const step = script[n++] ?? 'ok';
      sends.push(step);
      if (step === 'drop') throw noAnswer();
      if (step === '503') throw Object.assign(new Error('Service unavailable'), { status: 503 });
      if (rec.updatedAt !== T0) throw stale(rec.updatedAt); // names T0
      commit(10);
      if (step === 'commit-no-answer') throw noAnswer();
      if (step === 'other-then-no-answer') { commit(18); throw noAnswer(); }
      return { ...rec };
    };
    const reads: number[] = [];
    const readBack = async () => {
      reads.push(1);
      if (opts.unreadable) throw noAnswer();
      return { ...rec };
    };
    const run = () => writeGuarded({ named: T0, send, readBack, holds: (now) => (now as Rec).x === 10, unansweredBefore: opts.unansweredBefore });
    return { rec, sends, reads, run };
  }

  it('an answer is the answer: no read', async () => {
    const h = harness(['ok']);
    await expect(h.run()).resolves.toMatchObject({ via: 'answer', answer: { x: 10 } });
    expect(h.reads).toHaveLength(0);
  });

  it('committed, answer lost: recognised from the read — sent once, never again', async () => {
    const h = harness(['commit-no-answer']);
    const r = await h.run();
    expect(r).toEqual({ via: 'read-back', answer: { updatedAt: h.rec.updatedAt, x: 10 } });
    expect(h.sends).toEqual(['commit-no-answer']);
  });

  it('dropped on the way out: the record is still at the named revision — sent once more, and that answer is the answer', async () => {
    const h = harness(['drop', 'ok']);
    await expect(h.run()).resolves.toMatchObject({ via: 'answer', answer: { x: 10 } });
    expect(h.sends).toEqual(['drop', 'ok']);
  });

  it('committed, then somebody else wrote before the read: the API\'s 409, with their revision — nothing sent again', async () => {
    const h = harness(['other-then-no-answer']);
    const err = await h.run().catch((e) => e);
    expect(staleRefusal(err)).toEqual({ revision: h.rec.updatedAt });
    expect(h.sends).toHaveLength(1);
    expect(h.rec.x).toBe(18);
  });

  it('no answer and no read: WriteUnconfirmed — not a 409, nothing sent again', async () => {
    const h = harness(['commit-no-answer'], { unreadable: true });
    await expect(h.run()).rejects.toBeInstanceOf(WriteUnconfirmed);
    expect(h.sends).toHaveLength(1);
  });

  it('a refusal with an answer (503) is handed back as it is: the caller\'s "Try again" judges it', async () => {
    const h = harness(['503']);
    await expect(h.run()).rejects.toMatchObject({ status: 503 });
    expect(h.reads).toHaveLength(0);
  });

  it('a 409 with no unanswered send before it is somebody else\'s change: handed back without a read', async () => {
    const h = harness(['ok']);
    h.rec.updatedAt = T1; // someone else wrote first
    await expect(h.run()).rejects.toMatchObject({ status: 409, code: 'TEMPLATE_STALE' });
    expect(h.reads).toHaveLength(0);
  });

  it('a 409 after an unanswered send of the same work is judged: our own write, landed late', async () => {
    const h = harness(['ok'], { unansweredBefore: true });
    h.rec.x = 10; h.rec.updatedAt = T1; // the earlier send landed after all
    await expect(h.run()).resolves.toMatchObject({ via: 'read-back', answer: { x: 10 } });
  });

  it('never more than three sends: then it cannot be confirmed', async () => {
    const h = harness(['drop', 'drop', 'drop', 'ok']);
    await expect(h.run()).rejects.toBeInstanceOf(WriteUnconfirmed);
    expect(h.sends).toEqual(['drop', 'drop', 'drop']);
  });
});
