/**
 * Recovery drafts belong to one writing session (owner-reported bugs,
 * 2026-12-12).
 *
 *   B18 — "Saving in one tab erases another tab's recovery draft." Drafts were
 *         keyed by template only, so two tabs shared one entry and a save in
 *         either deleted it.
 *   B17 — "Draft recovery overwrites newer work." A draft did not record the
 *         saved copy it was based on, so anything with a later clock reading
 *         was offered, and a reopened editor wrote over the offered draft.
 *
 * Module contract; the editor wiring is in editor-recovery-safety.test.tsx.
 */
import {
  writeSessionDraft, writeKeptCopy, clearSessionDraft, listDrafts, offerableDrafts, draftStanding,
  pruneDrafts, readDraftByKey, markDraftPassedOver, sessionDraftKey, createTabPresence, saveBaselineFor, newSessionId, DRAFT_MAX_AGE_MS, MAX_DRAFTS_PER_TEMPLATE,
  type SessionDraft,
} from '../draft-sessions';
import { createAutosaveScheduler } from '../autosave-draft';

const SERVER_AT = '2026-12-12T10:00:00.000Z';
const serverMs = Date.parse(SERVER_AT);

function draft(over: Partial<SessionDraft> = {}): SessionDraft {
  return {
    templateId: 'tpl-1',
    sessionId: 'tab-a',
    savedAt: serverMs + 60_000,
    baseUpdatedAt: SERVER_AT,
    zones: [{ id: 'z1', name: 'Title', widgetType: 'TEXT', x: 0, y: 0, width: 10, height: 10, zIndex: 1, sortOrder: 0, defaultConfig: { text: 'A' } }],
    meta: { name: 'Board' },
    ...over,
  };
}

beforeEach(() => window.localStorage.clear());
afterEach(() => { window.localStorage.clear(); jest.useRealTimers(); });

describe('B18 — one draft per writing session', () => {
  it('two sessions on one template keep separate drafts', () => {
    writeSessionDraft(draft({ sessionId: 'tab-a', meta: { name: 'From A' } }));
    writeSessionDraft(draft({ sessionId: 'tab-b', meta: { name: 'From B' } }));
    expect(listDrafts('tpl-1').map((d) => d.draft.meta.name).sort()).toEqual(['From A', 'From B']);
  });

  it('a save in tab B clears only tab B\'s draft', () => {
    writeSessionDraft(draft({ sessionId: 'tab-a' }));
    writeSessionDraft(draft({ sessionId: 'tab-b' }));
    clearSessionDraft('tpl-1', 'tab-b');
    expect(readDraftByKey(sessionDraftKey('tpl-1', 'tab-a'))).not.toBeNull();
    expect(readDraftByKey(sessionDraftKey('tpl-1', 'tab-b'))).toBeNull();
  });

  it('a template whose id is a prefix of another\'s never sees its drafts', () => {
    writeSessionDraft(draft({ templateId: 'tpl-1' }));
    writeSessionDraft(draft({ templateId: 'tpl-10' }));
    expect(listDrafts('tpl-1')).toHaveLength(1);
    expect(listDrafts('tpl-10')).toHaveLength(1);
  });

  it('the autosave scheduler writes through the session writer, not the shared key', () => {
    jest.useFakeTimers();
    const scheduler = createAutosaveScheduler(() => draft({ sessionId: 'tab-a' }), writeSessionDraft);
    scheduler.notifyChange();
    jest.advanceTimersByTime(3000);
    scheduler.dispose();
    expect(window.localStorage.getItem('educms_builder_draft_tpl-1')).toBeNull();
    expect(readDraftByKey(sessionDraftKey('tpl-1', 'tab-a'))).not.toBeNull();
  });

  it('a draft written before sessions existed is still found', () => {
    window.localStorage.setItem('educms_builder_draft_tpl-1', JSON.stringify({ templateId: 'tpl-1', savedAt: serverMs + 5, zones: [], meta: {} }));
    const found = listDrafts('tpl-1');
    expect(found).toHaveLength(1);
    expect(found[0].draft.sessionId).toBe('legacy');
  });
});

describe('B17 — a draft is judged against the saved copy it was based on', () => {
  it('based on exactly the saved copy that loaded: current, whatever the clocks say', () => {
    // The device clock is behind the server's: the old clock-only rule would
    // have dropped this draft as "older than the save".
    expect(draftStanding(draft({ savedAt: serverMs - 5 * 60_000 }), SERVER_AT)).toBe('current');
  });

  it('the saved copy moved since (another tab saved): diverged — still unsaved work, offered as a choice', () => {
    expect(draftStanding(draft({ baseUpdatedAt: '2026-12-12T09:00:00.000Z', savedAt: serverMs + 1 }), SERVER_AT)).toBe('diverged');
    // …also when the other save came AFTER the draft was written: it is the
    // draft's owner who lost nothing yet, and must not lose it now.
    expect(draftStanding(draft({ baseUpdatedAt: '2026-12-12T09:00:00.000Z', savedAt: serverMs - 1 }), SERVER_AT)).toBe('diverged');
  });

  it('a draft from before bases were recorded keeps the old clock rule', () => {
    expect(draftStanding(draft({ baseUpdatedAt: undefined, savedAt: serverMs + 1 }), SERVER_AT)).toBe('diverged');
    expect(draftStanding(draft({ baseUpdatedAt: undefined, savedAt: serverMs - 1 }), SERVER_AT)).toBe('superseded');
  });

  it('a draft the operator passed over by saving a newer version is not offered again, and not deleted', () => {
    writeSessionDraft(draft({ sessionId: 'crashed' }));
    markDraftPassedOver(sessionDraftKey('tpl-1', 'crashed'));
    expect(offerableDrafts('tpl-1', SERVER_AT, { ownSessionId: 'me' })).toEqual([]);
    expect(listDrafts('tpl-1')).toHaveLength(1);
  });

  it('offers: not a pre-base draft the save overtook, not this session\'s own, not one another open tab is writing', () => {
    writeSessionDraft(draft({ sessionId: 'crashed', meta: { name: 'crashed' } }));
    writeSessionDraft(draft({ sessionId: 'open-elsewhere', meta: { name: 'live' } }));
    writeSessionDraft(draft({ sessionId: 'me', meta: { name: 'mine' } }));
    writeSessionDraft(draft({ sessionId: 'old', meta: { name: 'old' }, baseUpdatedAt: undefined, savedAt: serverMs - 1 }));
    const offers = offerableDrafts('tpl-1', SERVER_AT, { ownSessionId: 'me', liveSessionIds: ['open-elsewhere'] });
    expect(offers.map((o) => o.draft.meta.name)).toEqual(['crashed']);
    expect(offers[0].standing).toBe('current');
    // Nothing was deleted by looking.
    expect(listDrafts('tpl-1')).toHaveLength(4);
  });

  it('several sessions\' drafts are all offered, newest first', () => {
    writeSessionDraft(draft({ sessionId: 's1', savedAt: serverMs + 1000 }));
    writeSessionDraft(draft({ sessionId: 's2', savedAt: serverMs + 3000 }));
    writeSessionDraft(draft({ sessionId: 's3', savedAt: serverMs + 2000 }));
    expect(offerableDrafts('tpl-1', SERVER_AT, { ownSessionId: 'me' }).map((o) => o.draft.sessionId)).toEqual(['s2', 's3', 's1']);
  });
});

describe('B16 — what a restore replaced is kept, and no save clears it', () => {
  it('a kept copy has its own key each time and survives the session\'s save', () => {
    const a = writeKeptCopy(draft({ sessionId: 'me', savedAt: serverMs + 10 }));
    const b = writeKeptCopy(draft({ sessionId: 'me', savedAt: serverMs + 20 }));
    expect(a && b && a.key !== b.key).toBe(true);
    writeSessionDraft(draft({ sessionId: 'me' }));
    clearSessionDraft('tpl-1', 'me');
    expect(listDrafts('tpl-1').map((d) => d.draft.kind)).toEqual(['replaced', 'replaced']);
  });

  it('a kept copy is offered even to the session that made it, and even though the restore is newer', () => {
    writeKeptCopy(draft({ sessionId: 'me', savedAt: serverMs - 1000, baseUpdatedAt: '2026-12-12T09:00:00.000Z' }));
    const offers = offerableDrafts('tpl-1', SERVER_AT, { ownSessionId: 'me' });
    expect(offers).toHaveLength(1);
    expect(offers[0].draft.kind).toBe('replaced');
  });
});

/**
 * 2026-12-14 (found by the seeded lost-work hunt) — this used to read "removes
 * drafts older than the limit". Age was counted from a draft's last write and
 * every open pruned first, so unsaved work in a tab left open over a school
 * break was deleted at the next open without ever being offered. Unsaved work
 * nobody has answered has no age: only a draft the operator was shown and
 * saved past leaves by itself, two weeks after the later of its last write and
 * that save.
 */
describe('what leaves by age', () => {
  const DAY = 24 * 60 * 60 * 1000;

  it('unsaved work nobody answered does not: after ten weeks it is still stored and still offered', () => {
    const now = serverMs + 70 * DAY;
    writeSessionDraft(draft({ sessionId: 'before-the-break', savedAt: serverMs + 60_000 }));
    const kept = writeKeptCopy(draft({ sessionId: 'restorer', savedAt: serverMs + 120_000 }));
    window.localStorage.setItem('educms_builder_draft_tpl-1', JSON.stringify({ templateId: 'tpl-1', savedAt: serverMs + 30_000, zones: [], meta: {} }));
    expect(pruneDrafts(now)).toBe(0);
    expect(listDrafts('tpl-1').map((d) => d.draft.sessionId).sort()).toEqual(['before-the-break', 'legacy', 'restorer']);
    const offers = offerableDrafts('tpl-1', SERVER_AT, { ownSessionId: 'tab-now' }).map((o) => o.key);
    expect(offers).toContain(sessionDraftKey('tpl-1', 'before-the-break'));
    expect(kept.ok && offers.includes(kept.key)).toBe(true);
  });

  it('an entry that cannot be read goes; another app\'s setting is not touched', () => {
    writeSessionDraft(draft({ sessionId: 'recent', savedAt: serverMs + 60_000 }));
    window.localStorage.setItem('educms_builder_draft_tpl-9::x', '{broken');
    window.localStorage.setItem('unrelated', 'kept');
    expect(pruneDrafts(serverMs + 120_000)).toBe(1);
    expect(listDrafts('tpl-1').map((d) => d.draft.sessionId)).toEqual(['recent']);
    expect(window.localStorage.getItem('unrelated')).toBe('kept');
  });

  it('a draft the operator saw and saved past goes two weeks after that save — not two weeks after it was written', () => {
    const written = serverMs + 60_000;
    const passedOver = written + 20 * DAY; // shown and saved past twenty days after it was written
    writeSessionDraft(draft({ sessionId: 'seen', savedAt: written }));
    markDraftPassedOver(sessionDraftKey('tpl-1', 'seen'), passedOver);
    expect(pruneDrafts(passedOver + 1000)).toBe(0); // the next open, a second later: still in the full list
    expect(pruneDrafts(passedOver + DRAFT_MAX_AGE_MS - 1000)).toBe(0);
    expect(listDrafts('tpl-1').map((d) => d.draft.sessionId)).toEqual(['seen']);
    expect(pruneDrafts(passedOver + DRAFT_MAX_AGE_MS + 1000)).toBe(1);
    expect(listDrafts('tpl-1')).toEqual([]);
  });

  // 2026-12-14 — this used to read "keeps only the newest few per template":
  // the count removed the oldest drafts whether or not the operator had ever
  // been shown them. Unsaved work nobody has answered now leaves only by the
  // operator's hand or by age; the count applies to drafts they saw and saved
  // past (recovery-storage-failures.test.ts holds the rest of the rule).
  it('past the per-template limit, only drafts the operator saw and saved past leave', () => {
    for (let i = 0; i < MAX_DRAFTS_PER_TEMPLATE + 3; i++) writeSessionDraft(draft({ sessionId: `s${i}`, savedAt: serverMs + i }));
    expect(pruneDrafts(serverMs + 100)).toBe(0);
    expect(listDrafts('tpl-1')).toHaveLength(MAX_DRAFTS_PER_TEMPLATE + 3);
    for (const id of ['s0', 's1', 's2']) markDraftPassedOver(sessionDraftKey('tpl-1', id), serverMs + 50);
    expect(pruneDrafts(serverMs + 100)).toBe(3);
    const left = listDrafts('tpl-1');
    expect(left).toHaveLength(MAX_DRAFTS_PER_TEMPLATE);
    expect(left[0].draft.sessionId).toBe(`s${MAX_DRAFTS_PER_TEMPLATE + 2}`);
    expect(left.map((d) => d.draft.sessionId)).not.toContain('s0');
  });
});

describe('"this template is open in another tab"', () => {
  // A same-thread stand-in for BroadcastChannel (jsdom has none): a message
  // reaches every OTHER channel of the same name.
  class FakeChannel {
    static all = new Set<FakeChannel>();
    onmessage: ((ev: MessageEvent) => void) | null = null;
    constructor(public name: string) { FakeChannel.all.add(this); }
    postMessage(data: unknown) {
      for (const c of FakeChannel.all) if (c !== this && c.name === this.name) c.onmessage?.({ data } as MessageEvent);
    }
    close() { FakeChannel.all.delete(this); }
  }
  beforeEach(() => { FakeChannel.all.clear(); (globalThis as any).BroadcastChannel = FakeChannel; });
  afterEach(() => { delete (globalThis as any).BroadcastChannel; });

  it('two tabs on the same template see each other; a different template does not', () => {
    const a = createTabPresence('tpl-1', 'tab-a');
    const b = createTabPresence('tpl-1', 'tab-b');
    const c = createTabPresence('tpl-2', 'tab-c');
    expect(a.others()).toEqual(['tab-b']);
    expect(b.others()).toEqual(['tab-a']);
    expect(c.others()).toEqual([]);
    a.close(); b.close(); c.close();
  });

  it('a tab that closes is forgotten, and a save is announced to the others', () => {
    const changes: string[][] = [];
    const saved = jest.fn();
    const a = createTabPresence('tpl-1', 'tab-a', { change: (o) => changes.push(o), savedElsewhere: saved });
    const b = createTabPresence('tpl-1', 'tab-b');
    b.announceSaved();
    expect(saved).toHaveBeenCalledTimes(1);
    b.close();
    expect(a.others()).toEqual([]);
    expect(changes[changes.length - 1]).toEqual([]);
    a.close();
  });

  it('a tab that crashed without saying so is dropped the next time this tab asks', () => {
    jest.useFakeTimers();
    const a = createTabPresence('tpl-1', 'tab-a');
    const b = createTabPresence('tpl-1', 'tab-b');
    createTabPresence('tpl-1', 'tab-x');
    // Crash: the channel vanishes without a `bye`.
    const channels = [...FakeChannel.all];
    FakeChannel.all.delete(channels[2]);
    expect(a.others().sort()).toEqual(['tab-b', 'tab-x']);
    a.ping();
    jest.advanceTimersByTime(500);
    expect(a.others()).toEqual(['tab-b']);
    a.close(); b.close();
  });

  it('a second roll-call while the first is still collecting answers forgets nobody', () => {
    // Real channels deliver a little later, never in the same call. The tab
    // comes forward twice in quick succession (a visibility flap): the answer
    // to the second question arrives after the first roll-call has finished.
    jest.useFakeTimers();
    class SlowChannel {
      static all = new Set<SlowChannel>();
      onmessage: ((ev: MessageEvent) => void) | null = null;
      constructor(public name: string) { SlowChannel.all.add(this); }
      postMessage(data: unknown) {
        setTimeout(() => {
          for (const c of SlowChannel.all) if (c !== this && c.name === this.name) c.onmessage?.({ data } as MessageEvent);
        }, 10);
      }
      close() { SlowChannel.all.delete(this); }
    }
    (globalThis as any).BroadcastChannel = SlowChannel;
    try {
      const a = createTabPresence('tpl-1', 'tab-a');
      const b = createTabPresence('tpl-1', 'tab-b');
      jest.advanceTimersByTime(50);
      expect(a.others()).toEqual(['tab-b']);
      a.ping();
      jest.advanceTimersByTime(390);
      a.ping();
      jest.advanceTimersByTime(1000);
      expect(a.others()).toEqual(['tab-b']);
      // …and a later roll-call still works: a tab that really went is dropped.
      SlowChannel.all.delete([...SlowChannel.all][1]);
      a.ping();
      jest.advanceTimersByTime(500);
      expect(a.others()).toEqual([]);
      a.close(); b.close();
    } finally {
      jest.useRealTimers();
    }
  });

  it('without BroadcastChannel it is inert, never an error', () => {
    delete (globalThis as any).BroadcastChannel;
    const a = createTabPresence('tpl-1', 'tab-a');
    expect(a.others()).toEqual([]);
    expect(() => { a.ping(); a.announceSaved(); a.close(); }).not.toThrow();
  });
});

describe('the save baseline a restored draft carries (owner-reported: a restored draft overwrote newer saved work)', () => {
  it('a draft on the loaded copy keeps the loaded copy as baseline', () => {
    expect(saveBaselineFor(draft(), SERVER_AT)).toBe(SERVER_AT);
  });
  it('a diverged draft carries its own base, so the next Save is refused and asks', () => {
    expect(saveBaselineFor(draft({ baseUpdatedAt: '2026-12-12T09:00:00.000Z' }), SERVER_AT)).toBe('2026-12-12T09:00:00.000Z');
  });
  it('a draft with no recorded base that the clock calls newer: a baseline just older than the loaded copy', () => {
    const b = saveBaselineFor(draft({ baseUpdatedAt: undefined }), SERVER_AT)!;
    expect(Date.parse(b)).toBe(serverMs - 1);
  });
  it('no known saved copy: nothing to guard against', () => {
    expect(saveBaselineFor(draft({ baseUpdatedAt: '2026-12-12T09:00:00.000Z' }), null)).toBeNull();
  });
});

describe('a session id never comes from Math.random', () => {
  const realCrypto = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
  const setCrypto = (value: unknown) => Object.defineProperty(globalThis, 'crypto', { value, configurable: true });
  afterEach(() => {
    if (realCrypto) Object.defineProperty(globalThis, 'crypto', realCrypto);
    jest.restoreAllMocks();
  });

  const real = globalThis.crypto;
  const cases: Array<[string, unknown]> = [
    ['a secure origin', { randomUUID: () => real.randomUUID(), getRandomValues: <T extends ArrayBufferView>(a: T) => real.getRandomValues(a) }],
    ['an origin without randomUUID', { getRandomValues: <T extends ArrayBufferView>(a: T) => real.getRandomValues(a) }],
    ['no crypto at all', undefined],
  ];

  it.each(cases)('%s: ids are distinct and Math.random is not called', (_name, cryptoValue) => {
    setCrypto(cryptoValue);
    const random = jest.spyOn(Math, 'random');
    const ids = Array.from({ length: 50 }, () => newSessionId());
    expect(new Set(ids).size).toBe(50);
    for (const id of ids) expect(id.length).toBeGreaterThan(8);
    expect(random).not.toHaveBeenCalled();
  });
});
