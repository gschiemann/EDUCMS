/**
 * Storage trouble never destroys a recovery copy (an owner-reported defect).
 *
 * Seen: in design A a kept copy was stored ("Restore and keep a copy"); in the
 * larger design B, with this browser's storage full, the autosave's failed
 * write removed the oldest draft in the WHOLE store — A's kept copy — and then
 * failed anyway. Freeing space brought nothing back.
 *
 * The rule: a write that fails destroys nothing that was readable before it.
 * To make room a write may remove only rubbish (entries that cannot be read,
 * and drafts the operator saw and saved past more than DRAFT_MAX_AGE_MS ago) —
 * never a kept copy, never another design's unanswered draft, however old —
 * and a failed write says WHY it failed.
 *
 * Every write function is run against a storage double that refuses by quota,
 * by size and entirely, and that can be "full even after a removal".
 */
import {
  writeSessionDraft, writeKeptCopy, markDraftPassedOver, restampSessionDraft, pruneDrafts, listDrafts,
  sessionDraftKey, DRAFT_MAX_AGE_MS, MAX_DRAFTS_PER_TEMPLATE, type SessionDraft,
} from '../draft-sessions';
import { writeDraft } from '../autosave-draft';
import { StorageDouble, install, restore } from './storage-double';

const BASE = '2026-12-14T08:00:00.000Z';
const NOW = Date.parse('2026-12-14T12:00:00.000Z');

function draft(over: Partial<SessionDraft> = {}): SessionDraft {
  return {
    templateId: 'design-a',
    sessionId: 'tab-1',
    savedAt: NOW - 60_000,
    baseUpdatedAt: BASE,
    zones: [{ id: 'clock', widgetType: 'CLOCK', x: 15, y: 10, width: 20, height: 10 }],
    meta: { name: 'Design A' },
    ...over,
  };
}

let store: StorageDouble;
beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(NOW);
  store = install(new StorageDouble());
});
afterEach(() => { restore(); jest.useRealTimers(); });

/** A's kept copy, and B's own earlier draft: the two things that must survive. */
function seedValuables() {
  const kept = writeKeptCopy(draft({ templateId: 'design-a', sessionId: 'a-1', savedAt: NOW - 3_600_000 }));
  writeSessionDraft(draft({ templateId: 'design-c', sessionId: 'c-1', savedAt: NOW - 7_200_000, meta: { name: 'Design C' } }));
  return kept;
}

const bigB = (over: Partial<SessionDraft> = {}) => draft({
  templateId: 'design-b', sessionId: 'b-1', meta: { name: 'Design B' },
  zones: [{ id: 'photo', widgetType: 'IMAGE', defaultConfig: { note: 'x'.repeat(5_000) } }], ...over,
});

describe('a failed write leaves what was stored exactly as it was', () => {
  const writers: Array<[string, () => { ok: boolean; reason?: string }]> = [
    ['writeSessionDraft', () => writeSessionDraft(bigB())],
    ['writeKeptCopy', () => writeKeptCopy(bigB())],
    ['markDraftPassedOver', () => markDraftPassedOver(sessionDraftKey('design-c', 'c-1'), NOW)],
    ['restampSessionDraft', () => restampSessionDraft('design-c', 'c-1', '2026-12-14T11:00:00.000+00:00')],
    ['legacy writeDraft', () => writeDraft({ templateId: 'design-b', savedAt: NOW, zones: [{ big: 'x'.repeat(5_000) }], meta: {} })],
  ];

  it.each(writers)('%s, refused by quota on every write: nothing removed, the reason is "full"', (_name, write) => {
    seedValuables();
    const before = store.snapshot();
    store.refuse = 'quota';
    const result = write();
    expect(store.snapshot()).toEqual(before);
    expect(result).toEqual({ ok: false, reason: 'full' });
  });

  it.each(writers)('%s, storage full even after a removal: nothing of value removed', (_name, write) => {
    seedValuables();
    const before = store.snapshot();
    // No room for one more character: removing any single draft would not make
    // room for B's 5 kB either.
    store.capacity = store.used();
    const result = write();
    expect(store.snapshot()).toEqual(before);
    expect(result).toEqual({ ok: false, reason: 'full' });
  });

  it.each(writers)('%s, storage turned off for the site (SecurityError): reason "blocked"', (_name, write) => {
    seedValuables();
    const before = store.snapshot();
    store.refuse = 'security';
    const result = write();
    expect(store.snapshot()).toEqual(before);
    expect(result).toEqual({ ok: false, reason: 'blocked' });
  });

  it.each(writers)('%s, a write the engine drops without a word is found by reading it back', (_name, write) => {
    seedValuables();
    const before = store.snapshot();
    store.refuse = 'silent';
    const result = write();
    expect(store.snapshot()).toEqual(before);
    expect(result).toEqual({ ok: false, reason: 'blocked' });
  });

  it('a session draft over the 2 MB cap: reason "too-large", nothing touched', () => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    seedValuables();
    const before = store.snapshot();
    const result = writeSessionDraft(bigB({ zones: [{ id: 'photo', defaultConfig: { src: 'x'.repeat(2 * 1024 * 1024 + 10) } }] }));
    expect(store.snapshot()).toEqual(before);
    expect(result).toEqual({ ok: false, reason: 'too-large' });
  });

  it('a kept copy over the 2 MB cap: reason "too-large"', () => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    const result = writeKeptCopy(bigB({ zones: [{ id: 'photo', defaultConfig: { src: 'x'.repeat(2 * 1024 * 1024 + 10) } }] }));
    expect(result).toEqual({ ok: false, reason: 'too-large' });
    expect(store.length).toBe(0);
  });

  it('a browser that will not even hand out its storage: reason "blocked"', () => {
    restore();
    install(new StorageDouble(), { blocked: true });
    expect(writeSessionDraft(bigB())).toEqual({ ok: false, reason: 'blocked' });
    expect(writeKeptCopy(bigB())).toEqual({ ok: false, reason: 'blocked' });
  });

  it('a successful write is read back and reported, with the kept copy\'s key', () => {
    expect(writeSessionDraft(bigB())).toEqual({ ok: true });
    const kept = writeKeptCopy(bigB({ savedAt: NOW - 5 }));
    expect(kept.ok).toBe(true);
    if (kept.ok) expect(store.getItem(kept.key)).not.toBeNull();
  });
});

describe('making room removes only rubbish', () => {
  it('unreadable entries and drafts saved past two weeks ago go, and then the write lands; valuables stay', () => {
    seedValuables();
    store.setItem('educms_builder_draft_gone::x', '{not json');
    const seenLongAgo = sessionDraftKey('design-d', 'old');
    store.setItem(seenLongAgo, JSON.stringify(draft({
      templateId: 'design-d', savedAt: NOW - DRAFT_MAX_AGE_MS - 5_000, passedOverAt: NOW - DRAFT_MAX_AGE_MS - 1,
      zones: [{ id: 'big', defaultConfig: { note: 'y'.repeat(6_000) } }],
    })));
    store.setItem('other-app-setting', 'kept');
    const valuables = Object.entries(store.snapshot()).filter(([k]) => k.includes('design-a') || k.includes('design-c') || k === 'other-app-setting');
    // Room for B only once the rubbish is gone.
    store.capacity = store.used() + 1_000;
    expect(writeSessionDraft(bigB())).toEqual({ ok: true });
    const after = store.snapshot();
    for (const [k, v] of valuables) expect(after[k]).toBe(v);
    expect(after['educms_builder_draft_gone::x']).toBeUndefined();
    expect(after[seenLongAgo]).toBeUndefined();
  });

  // Found by the seeded lost-work hunt: "older than two weeks" used to count
  // as rubbish whatever the entry was, so a full store took another design's
  // unsaved work that nobody had ever been offered.
  it('old is not rubbish: another design\'s unanswered draft and kept copy from months ago survive a write that finds the store full', () => {
    const longAgo = NOW - 5 * DRAFT_MAX_AGE_MS;
    const oldDraft = sessionDraftKey('design-d', 'before-the-break');
    store.setItem(oldDraft, JSON.stringify(draft({ templateId: 'design-d', sessionId: 'before-the-break', savedAt: longAgo, zones: [{ id: 'big', defaultConfig: { note: 'y'.repeat(6_000) } }] })));
    const oldKept = writeKeptCopy(draft({ templateId: 'design-e', sessionId: 'e-1', savedAt: longAgo, zones: [{ id: 'big', defaultConfig: { note: 'z'.repeat(6_000) } }] }));
    const before = store.snapshot();
    store.capacity = store.used() + 1_000;
    expect(writeSessionDraft(bigB())).toEqual({ ok: false, reason: 'full' });
    expect(store.snapshot()).toEqual(before);
    expect(oldKept.ok && store.getItem(oldKept.key)).toBeTruthy();
    expect(store.getItem(oldDraft)).not.toBeNull();
  });

  it('when removing the rubbish is still not enough, the rubbish is gone and nothing else is', () => {
    seedValuables();
    store.setItem('educms_builder_draft_gone::x', '{not json');
    const valuables = Object.entries(store.snapshot()).filter(([k]) => k !== 'educms_builder_draft_gone::x');
    store.capacity = store.used();
    expect(writeSessionDraft(bigB())).toEqual({ ok: false, reason: 'full' });
    expect(Object.entries(store.snapshot())).toEqual(valuables);
  });

  it('a kept copy and another design\'s draft survive any sequence of failed writes', () => {
    const kept = seedValuables();
    const valuables = store.snapshot();
    store.capacity = store.used() + 100;
    for (let i = 0; i < 12; i++) {
      writeSessionDraft(bigB({ savedAt: NOW - i }));
      writeKeptCopy(bigB({ savedAt: NOW - 100 - i }));
      writeSessionDraft(bigB({ sessionId: `b-${i}`, savedAt: NOW - 200 - i }));
      writeDraft({ templateId: 'design-b', savedAt: NOW, zones: [{ big: 'x'.repeat(5_000) }], meta: {} });
    }
    const after = store.snapshot();
    for (const [k, v] of Object.entries(valuables)) expect(after[k]).toBe(v);
    expect(kept.ok && listDrafts('design-a').some((d) => d.key === kept.key)).toBe(true);
  });
});

describe('pruneDrafts — what leaves when a design has too many', () => {
  it('a kept copy is never removed for being one too many', () => {
    for (let i = 0; i < MAX_DRAFTS_PER_TEMPLATE; i++) writeSessionDraft(draft({ sessionId: `s${i}`, savedAt: NOW - 1000 + i }));
    const kept = writeKeptCopy(draft({ sessionId: 'restorer', savedAt: NOW - 50_000 }));
    pruneDrafts(NOW);
    expect(kept.ok && listDrafts('design-a').some((d) => d.key === kept.key)).toBe(true);
    expect(listDrafts('design-a').filter((d) => d.draft.kind !== 'replaced')).toHaveLength(MAX_DRAFTS_PER_TEMPLATE);
  });

  it('ordinary drafts the operator already passed over are the ones that leave; one nobody has seen stays', () => {
    // The oldest is the one nobody was shown; the two newest were on screen
    // when the operator saved instead (passed over).
    writeSessionDraft(draft({ sessionId: 'never-shown', savedAt: NOW - 9_000 }));
    for (let i = 0; i < MAX_DRAFTS_PER_TEMPLATE - 1; i++) writeSessionDraft(draft({ sessionId: `plain${i}`, savedAt: NOW - 8_000 + i }));
    writeSessionDraft(draft({ sessionId: 'seen-1', savedAt: NOW - 100 }));
    writeSessionDraft(draft({ sessionId: 'seen-2', savedAt: NOW - 50 }));
    markDraftPassedOver(sessionDraftKey('design-a', 'seen-1'), NOW);
    markDraftPassedOver(sessionDraftKey('design-a', 'seen-2'), NOW);
    pruneDrafts(NOW);
    const left = listDrafts('design-a').map((d) => d.draft.sessionId);
    expect(left).toHaveLength(MAX_DRAFTS_PER_TEMPLATE);
    expect(left).toContain('never-shown');
    expect(left).not.toContain('seen-1');
    expect(left).not.toContain('seen-2');
  });

  it('a draft nobody passed over is never removed for being one too many, however many there are', () => {
    for (let i = 0; i < MAX_DRAFTS_PER_TEMPLATE + 4; i++) writeSessionDraft(draft({ sessionId: `s${i}`, savedAt: NOW - 10_000 + i }));
    expect(pruneDrafts(NOW)).toBe(0);
    expect(listDrafts('design-a')).toHaveLength(MAX_DRAFTS_PER_TEMPLATE + 4);
    expect(listDrafts('design-a').map((d) => d.draft.sessionId)).toContain('s0');
  });

  it('passed-over drafts leave oldest first, and only as many as it takes to get back to the limit', () => {
    for (let i = 0; i < MAX_DRAFTS_PER_TEMPLATE - 1; i++) writeSessionDraft(draft({ sessionId: `plain${i}`, savedAt: NOW - 8_000 + i }));
    for (const [id, at] of [['seen-old', 9_000], ['seen-mid', 500], ['seen-new', 100]] as const) {
      writeSessionDraft(draft({ sessionId: id, savedAt: NOW - at }));
      markDraftPassedOver(sessionDraftKey('design-a', id), NOW);
    }
    // 5 not passed over + 3 passed over = 8: two too many, so the two oldest
    // passed-over drafts go and the newest one stays.
    expect(pruneDrafts(NOW)).toBe(2);
    const left = listDrafts('design-a').map((d) => d.draft.sessionId);
    expect(left).toHaveLength(MAX_DRAFTS_PER_TEMPLATE);
    expect(left).toContain('seen-new');
    expect(left).not.toContain('seen-old');
    expect(left).not.toContain('seen-mid');
  });

  it('age removes nothing nobody answered: a kept copy and a draft never shown are still there months later', () => {
    const old = NOW - 5 * DRAFT_MAX_AGE_MS;
    writeSessionDraft(draft({ sessionId: 'never-shown', savedAt: old }));
    const kept = writeKeptCopy(draft({ sessionId: 'restorer', savedAt: old }));
    writeSessionDraft(draft({ sessionId: 'recent', savedAt: NOW - 1000 }));
    expect(pruneDrafts(NOW)).toBe(0);
    expect(kept.ok && listDrafts('design-a').some((d) => d.key === kept.key)).toBe(true);
    expect(listDrafts('design-a').map((d) => d.draft.sessionId).sort()).toEqual(['never-shown', 'recent', 'restorer']);
    // A kept copy has no age even if something marks it passed over: only an
    // ordinary draft is ever "saved past".
    if (kept.ok) markDraftPassedOver(kept.key, old);
    expect(pruneDrafts(NOW)).toBe(0);
    expect(kept.ok && listDrafts('design-a').some((d) => d.key === kept.key)).toBe(true);
  });
});
