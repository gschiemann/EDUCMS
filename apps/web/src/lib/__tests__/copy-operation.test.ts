/**
 * The copy operation's rule (a defect found in review, 2026-12-14): a "Save as
 * copy" may write over its copy only on a revision the server gave THIS
 * operation in answer to its own write. See src/lib/copy-operation.ts.
 */
import {
  afterAnswer,
  afterCreate,
  answerFromChoice,
  designMatches,
  judgeRetry,
  newCopyOp,
  pagesUnchanged,
  revisionOf,
  sameRevision,
  separateCopyName,
  staleRefusal,
  unwrittenSinceMade,
  type CopyOp,
  type SentDesign,
} from '../copy-operation';

const T0 = '2026-12-14T08:00:00.000Z';
const T1 = '2026-12-14T08:00:01.000Z';
const T2 = '2026-12-14T08:00:02.000Z';

const zone = (x: number) => ({
  name: 'Clock', widgetType: 'CLOCK', x, y: 20, width: 20, height: 20, zIndex: 1, sortOrder: 0,
  defaultConfig: { face: 'round' }, touchAction: null, locked: false, sceneId: null,
});
const settings = {
  id: 'copy', name: 'Lobby copy', description: '', orientation: 'LANDSCAPE', screenWidth: 1920, screenHeight: 1080,
  bgColor: '#ffffff', bgGradient: null, bgImage: null, isTouchEnabled: false, idleResetMs: undefined,
};
const sent = (x: number): SentDesign => ({ settings: { ...settings }, zones: [zone(x)] });
/** The copy as GET /templates/:id answers it after `design` was stored. */
const server = (rev: string, design: SentDesign, over: Record<string, unknown> = {}): { zones: Array<Record<string, unknown>> } & Record<string, unknown> => ({
  id: 'copy', createdAt: T0, updatedAt: rev, ...design.settings, description: null, idleResetMs: null,
  zones: design.zones.map((z, i) => ({ ...z, id: `z${i}`, templateId: 'copy', createdAt: T0 })), scenes: [], ...over,
});
/** The operation after its create (T0) and a design write at 10 % that never got its answer. */
const pendingWrite = (): CopyOp => ({ ...newCopyOp('Lobby copy', 'key-1'), copyId: 'copy', createSent: true, ownedRevision: T0, lastSent: sent(10), knownPages: [], unansweredPages: [] });

describe('revisions', () => {
  it('reads the revision an answer states, and compares instants, not strings', () => {
    expect(revisionOf({ updatedAt: T1 })).toBe(T1);
    expect(revisionOf({ updatedAt: 'not a date' })).toBeUndefined();
    expect(revisionOf({})).toBeUndefined();
    expect(revisionOf(null)).toBeUndefined();
    expect(sameRevision(T1, '2026-12-14T08:00:01Z')).toBe(true);
    expect(sameRevision(T1, T2)).toBe(false);
    expect(sameRevision(undefined, undefined)).toBe(false);
  });

  it('a template unwritten since it was made answers updatedAt === createdAt', () => {
    expect(unwrittenSinceMade({ createdAt: T0, updatedAt: T0 })).toBe(true);
    expect(unwrittenSinceMade({ createdAt: T0, updatedAt: T1 })).toBe(false);
    expect(unwrittenSinceMade({ updatedAt: T0 })).toBe(false); // cannot show it: not unwritten
  });
});

describe('which revision the operation owns after each answer', () => {
  it('a first create: the revision it was answered with', () => {
    expect(afterCreate({ id: 'copy', createdAt: T0, updatedAt: T0 }, false)).toEqual({ kind: 'continue', revision: T0 });
  });

  it('a repeated create answered with the copy as made (the first answer was lost): owned, same revision', () => {
    expect(afterCreate({ id: 'copy', createdAt: T0, updatedAt: T0 }, true)).toEqual({ kind: 'continue', revision: T0 });
  });

  it('a repeated create answered with a copy written since it was made: changed — ask', () => {
    expect(afterCreate({ id: 'copy', createdAt: T0, updatedAt: T1 }, true)).toEqual({ kind: 'changed', revision: T1 });
  });

  it('a repeated create whose answer cannot show it is unwritten: ask', () => {
    expect(afterCreate({ id: 'copy', updatedAt: T1 }, true)).toEqual({ kind: 'changed', revision: T1 });
  });

  it('an answer that states no revision at all never authorises a write', () => {
    expect(afterCreate({ id: 'copy' }, false)).toEqual({ kind: 'changed' });
    expect(afterCreate({ id: 'copy' }, true)).toEqual({ kind: 'changed' });
  });
});

describe('"Try again": unchanged → continue; changed → ask', () => {
  it('the copy is at the revision this operation owns: continue, on that revision', () => {
    const op = pendingWrite();
    expect(judgeRetry(op, server(T0, sent(10)), [])).toEqual({ kind: 'continue', revision: T0 });
  });

  it('the reproduction: another tab saved 18 % into the copy — changed, ask', () => {
    const op = pendingWrite();
    expect(judgeRetry(op, server(T1, sent(18)), [])).toEqual({ kind: 'changed', revision: T1 });
  });

  it('a fresh read of the copy never authorises a write by itself: an operation that owns no revision asks', () => {
    const op: CopyOp = { ...pendingWrite(), ownedRevision: undefined };
    expect(judgeRetry(op, server(T0, sent(10)), [])).toEqual({ kind: 'changed', revision: T0 });
  });

  it('a read that states no revision: ask', () => {
    const op = pendingWrite();
    const noRev = { ...server(T0, sent(10)), updatedAt: undefined };
    expect(judgeRetry(op, noRev, []).kind).toBe('changed');
  });

  it('the lost answer: a revision never told, but field for field what this operation last sent — its own, on that revision', () => {
    const op = pendingWrite();
    expect(judgeRetry(op, server(T1, sent(10)), [])).toEqual({ kind: 'continue', revision: T1 });
  });

  it('the lost answer, but one field differs: ask (the comparison only errs towards asking)', () => {
    const op = pendingWrite();
    const other = sent(10);
    other.zones[0] = { ...other.zones[0], defaultConfig: { face: 'square' } };
    expect(judgeRetry(op, server(T1, other), []).kind).toBe('changed');
    expect(judgeRetry(op, server(T1, sent(10), { name: 'Renamed' }), []).kind).toBe('changed');
    expect(judgeRetry(op, server(T1, sent(10), { idleResetMs: 30000 }), []).kind).toBe('changed');
    expect(judgeRetry(op, server(T1, { ...sent(10), zones: [zone(10), { ...zone(40), sortOrder: 1 }] }), []).kind).toBe('changed');
  });

  it('the lost answer when the operation never sent a design: ask', () => {
    const op: CopyOp = { ...pendingWrite(), lastSent: undefined };
    expect(judgeRetry(op, server(T1, sent(10)), []).kind).toBe('changed');
  });

  it('a page someone else added (pages do not move the revision): ask, even at the owned revision', () => {
    const op = pendingWrite();
    expect(judgeRetry(op, server(T0, sent(10)), [{ id: 'p-theirs', name: 'Menu' }]).kind).toBe('changed');
  });
});

describe('the copy\'s pages', () => {
  it('exactly the pages this operation knows: unchanged', () => {
    expect(pagesUnchanged([{ id: 'a', name: 'Home' }, { id: 'b', name: 'Map' }], { knownPages: [{ id: 'a', name: 'Home' }, { id: 'b', name: 'Map' }] })).toBe(true);
  });
  it('a known page renamed, or gone: changed', () => {
    expect(pagesUnchanged([{ id: 'a', name: 'Start' }], { knownPages: [{ id: 'a', name: 'Home' }] })).toBe(false);
    expect(pagesUnchanged([], { knownPages: [{ id: 'a', name: 'Home' }] })).toBe(false);
  });
  it('a page this operation asked for without hearing back may exist — once per name', () => {
    expect(pagesUnchanged([{ id: 'x', name: 'Map' }], { knownPages: [], unansweredPages: ['Map'] })).toBe(true);
    expect(pagesUnchanged([{ id: 'x', name: 'Map' }, { id: 'y', name: 'Map' }], { knownPages: [], unansweredPages: ['Map'] })).toBe(false);
    expect(pagesUnchanged([{ id: 'x', name: 'Menu' }], { knownPages: [], unansweredPages: ['Map'] })).toBe(false);
  });
});

describe('the field-for-field comparison', () => {
  it('reads missing, null and empty as the same "nothing", and object keys in any order', () => {
    const s = sent(10);
    s.zones[0] = { ...s.zones[0], defaultConfig: { b: 2, a: 1, gone: undefined } };
    const srv = server(T1, sent(10));
    srv.zones[0] = { ...srv.zones[0], defaultConfig: { a: 1, b: 2 } };
    expect(designMatches(srv, s)).toBe(true);
  });
  it('compares zones in stored order', () => {
    const s: SentDesign = { settings: { ...settings }, zones: [zone(10), { ...zone(40), sortOrder: 1 }] };
    const srv = server(T1, s);
    srv.zones.reverse();
    expect(designMatches(srv, s)).toBe(true);
  });
  it('no zones in the read: no match', () => {
    expect(designMatches({ ...server(T1, sent(10)), zones: undefined }, sent(10))).toBe(false);
  });
});

describe('a refused guarded write', () => {
  it('409 TEMPLATE_STALE is a change elsewhere, carrying the revision now held', () => {
    expect(staleRefusal({ status: 409, code: 'TEMPLATE_STALE', body: { serverUpdatedAt: T2 } })).toEqual({ revision: T2 });
    expect(staleRefusal({ status: 409, code: 'TEMPLATE_STALE', body: {} })).toEqual({ revision: undefined });
    expect(staleRefusal({ status: 503 })).toBeNull();
    expect(staleRefusal({ status: 409, code: 'SOMETHING_ELSE' })).toBeNull();
  });
});

describe('the three answers', () => {
  it('maps the dialog: the default keeps both, the alternate replaces, Escape keeps editing', () => {
    expect(answerFromChoice('confirm')).toBe('separate');
    expect(answerFromChoice('alternate')).toBe('replace');
    expect(answerFromChoice('cancel')).toBe('keep');
  });

  it('separate: a NEW operation — new key, no copy, no revision, and a name of its own', () => {
    const next = afterAnswer(pendingWrite(), 'separate', { revision: T1 }, () => 'key-2')!;
    expect(next).toEqual({ kind: 'saveAs', name: 'Lobby copy (2)', key: 'key-2' });
  });

  it('a separate copy is never named like the copy it stands beside', () => {
    expect(separateCopyName('Lobby copy')).toBe('Lobby copy (2)');
    expect(separateCopyName('Lobby copy (2)')).toBe('Lobby copy (3)');
    expect(separateCopyName('Menu (lunch)')).toBe('Menu (lunch) (2)');
    expect(separateCopyName('Room (2026)')).toBe('Room (2026) (2)'); // a year is not a counter
    const long = separateCopyName('x'.repeat(200));
    expect(long).toHaveLength(200);
    expect(long.endsWith(' (2)')).toBe(true);
  });

  it('replace: the same copy, guarded on the revision the question was asked about, with its pages as they are now', () => {
    const next = afterAnswer(pendingWrite(), 'replace', { revision: T1, pages: [{ id: 'p', name: 'Menu' }] }, () => 'unused')!;
    expect(next.copyId).toBe('copy');
    expect(next.key).toBe('key-1');
    expect(next.ownedRevision).toBe(T1);
    expect(next.knownPages).toEqual([{ id: 'p', name: 'Menu' }]);
    // …so after a THIRD change the retry asks again rather than writing.
    expect(judgeRetry(next, server(T2, sent(30)), [{ id: 'p', name: 'Menu' }]).kind).toBe('changed');
  });

  it('replace without a revision to name would be a blind write: nothing is written', () => {
    expect(afterAnswer(pendingWrite(), 'replace', {}, () => 'unused')).toBeNull();
  });

  it('keep: nothing is written', () => {
    expect(afterAnswer(pendingWrite(), 'keep', { revision: T1 }, () => 'unused')).toBeNull();
  });
});
