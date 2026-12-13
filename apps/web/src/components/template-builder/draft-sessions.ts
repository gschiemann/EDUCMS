/**
 * Recovery drafts that belong to ONE writing session (owner-reported bugs,
 * 2026-12-12).
 *
 * `autosave-draft.ts` kept one draft per template, under one key. Three
 * things followed from that:
 *
 *   - Two tabs on the same template shared the draft: tab B's successful save
 *     deleted tab A's unsaved work.
 *   - A draft did not say which saved copy it was made from, so "is it newer?"
 *     was a comparison of two clocks, and a draft made before somebody else's
 *     save could be put back over that save without a word.
 *   - A reopened editor wrote its new draft over the old one while the offer
 *     to restore the old one was still on screen.
 *
 * Here a draft is keyed by template AND writing session (one per editor
 * mount: a reload is a new session, so it never writes over what the last one
 * left), and it records the saved copy it was based on (`baseUpdatedAt`).
 * A save clears only its own session's draft. Everything stays in this
 * browser's localStorage; nothing here talks to the server.
 *
 * Keys (all under the `educms_builder_draft_` prefix the old module evicts
 * and this module prunes):
 *   educms_builder_draft_<templateId>                     written before this change
 *   educms_builder_draft_<templateId>::<sessionId>        a session's unsaved edits
 *   educms_builder_draft_<templateId>::<sessionId>::kept-<ms>
 *                                                         what a restore replaced
 */
import type { BuilderDraft } from './autosave-draft';

const KEY_PREFIX = 'educms_builder_draft_';
const SEP = '::';
const MAX_DRAFT_BYTES = 2 * 1024 * 1024;
/** A draft nobody came back for in two weeks is removed on the next open. */
export const DRAFT_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;
/** Per template, the newest few are kept; older ones age out first. */
export const MAX_DRAFTS_PER_TEMPLATE = 6;

/**
 * `autosave` — a session's unsaved edits, mirrored while it works.
 * `replaced` — unsaved edits a version restore replaced, kept so that the
 *              restore can never be the end of them.
 */
export type DraftKind = 'autosave' | 'replaced';

export interface SessionDraft extends BuilderDraft {
  /** The writing session (one editor mount) that produced it. */
  sessionId: string;
  /** The server `updatedAt` these edits were made on top of. `undefined` on a
   *  draft written before this field existed. */
  baseUpdatedAt?: string | null;
  kind?: DraftKind;
  /** For a `replaced` copy: what replaced it — a version restore, or loading
   *  the saved copy ("Reload theirs"). Absent = a version restore. */
  replacedBy?: 'version' | 'saved-copy';
  /** The pages the design had when this was written (2026-12-13): a page can
   *  be deleted, or removed and made again under a new id, after the draft
   *  was stored. With the names, applying it can say which page is gone and
   *  find the one that came back (pages.ts fitZonesToPages). */
  pages?: Array<{ id: string; name: string }>;
  /** Set when this draft was on screen as a recovery offer and the operator
   *  saved a newer version instead of answering: it is not offered again (it
   *  stays stored until it ages out — passing it over is not deleting it). */
  passedOverAt?: number;
}

export interface StoredDraft {
  key: string;
  draft: SessionDraft;
}

/**
 * How a draft relates to the saved copy the editor just loaded:
 *   current    — made on top of exactly this saved copy: plain unsaved work.
 *   diverged   — the saved copy changed after the draft's base (another tab or
 *                person saved). The draft is still work nobody saved, so it is
 *                offered — as a choice between the two, never as the default.
 *   superseded — only for a draft written before drafts recorded their base:
 *                the saved copy is newer than it, the one case the old clock
 *                rule already declined to offer.
 */
export type DraftStanding = 'current' | 'diverged' | 'superseded';

function getStorage(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

let sessionSeq = 0;

/**
 * Names one editing session's draft so two tabs never write over each other.
 * `randomUUID` exists only on a secure origin; `getRandomValues` exists
 * everywhere the editor runs. With no `crypto` at all, the clock, a counter
 * and the page's own timer still keep ids apart — never `Math.random`.
 */
export function newSessionId(): string {
  try {
    return crypto.randomUUID();
  } catch {
    /* not a secure origin, or an older engine */
  }
  try {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    return `s${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`;
  } catch {
    const tick = typeof performance !== 'undefined' ? Math.round(performance.now() * 1000) : 0;
    sessionSeq += 1;
    return `s${Date.now().toString(36)}-${sessionSeq.toString(36)}-${tick.toString(36)}`;
  }
}

export const sessionDraftKey = (templateId: string, sessionId: string) =>
  `${KEY_PREFIX}${templateId}${SEP}${sessionId}`;

function parse(raw: string | null): SessionDraft | null {
  if (!raw) return null;
  try {
    const d = JSON.parse(raw);
    if (!d || typeof d !== 'object' || !Array.isArray(d.zones) || typeof d.savedAt !== 'number') return null;
    return d as SessionDraft;
  } catch {
    return null;
  }
}

/** Every stored draft key of one template (its own keys only: `abc` never
 *  matches `abcd`'s). */
function keysOf(storage: Storage, templateId: string): string[] {
  const exact = `${KEY_PREFIX}${templateId}`;
  const out: string[] = [];
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (key && (key === exact || key.startsWith(exact + SEP))) out.push(key);
  }
  return out;
}

/** Newest first. Unreadable entries are skipped (pruneDrafts removes them). */
export function listDrafts(templateId: string): StoredDraft[] {
  const storage = getStorage();
  if (!storage) return [];
  const out: StoredDraft[] = [];
  for (const key of keysOf(storage, templateId)) {
    const draft = parse(storage.getItem(key));
    if (!draft) continue;
    // A draft from before sessions existed has no owner: any open may offer it.
    out.push({ key, draft: { ...draft, sessionId: draft.sessionId || 'legacy', kind: draft.kind || 'autosave' } });
  }
  return out.sort((a, b) => b.draft.savedAt - a.draft.savedAt);
}

export function readDraftByKey(key: string): SessionDraft | null {
  const storage = getStorage();
  if (!storage || !key.startsWith(KEY_PREFIX)) return null;
  return parse(storage.getItem(key));
}

export function removeDraftByKey(key: string): void {
  const storage = getStorage();
  if (!storage || !key.startsWith(KEY_PREFIX)) return;
  try {
    storage.removeItem(key);
  } catch {
    /* non-fatal */
  }
}

/** Oldest draft in the whole store that is not `exceptKey`; true if removed. */
function evictOldest(storage: Storage, exceptKey: string): boolean {
  let oldestKey: string | null = null;
  let oldestAt = Infinity;
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (!key || !key.startsWith(KEY_PREFIX) || key === exceptKey) continue;
    const at = parse(storage.getItem(key))?.savedAt ?? -1;
    if (at < oldestAt) {
      oldestAt = at;
      oldestKey = key;
    }
  }
  if (!oldestKey) return false;
  try {
    storage.removeItem(oldestKey);
    return true;
  } catch {
    return false;
  }
}

function put(key: string, draft: SessionDraft): boolean {
  const storage = getStorage();
  if (!storage) return false;
  let serialized: string;
  try {
    serialized = JSON.stringify(draft);
  } catch {
    return false;
  }
  if (serialized.length > MAX_DRAFT_BYTES) {
    console.warn(`[autosave] draft for template ${draft.templateId} is over the ${MAX_DRAFT_BYTES / 1024 / 1024}MB cap, not kept on this device`);
    return false;
  }
  try {
    storage.setItem(key, serialized);
    return true;
  } catch {
    if (!evictOldest(storage, key)) return false;
    try {
      storage.setItem(key, serialized);
      return true;
    } catch {
      return false;
    }
  }
}

/** A session's unsaved edits. Best-effort, never throws. */
export function writeSessionDraft(draft: SessionDraft): boolean {
  return put(sessionDraftKey(draft.templateId, draft.sessionId), { ...draft, kind: 'autosave' });
}

/**
 * Keep the edits a restore is about to replace. Its own key every time, so a
 * second restore never writes over what the first one kept, and no save
 * clears it: it goes when the operator restores or discards it, or ages out.
 */
export function writeKeptCopy(draft: SessionDraft): StoredDraft | null {
  const kept: SessionDraft = { ...draft, kind: 'replaced' };
  const key = `${sessionDraftKey(draft.templateId, draft.sessionId)}${SEP}kept-${draft.savedAt}`;
  return put(key, kept) ? { key, draft: kept } : null;
}

/**
 * The operator saved a newer version while this draft was on screen as an
 * offer: withdraw it for good, without destroying it.
 */
export function markDraftPassedOver(key: string, now: number = Date.now()): void {
  const draft = readDraftByKey(key);
  if (draft) put(key, { ...draft, passedOverAt: now });
}

/**
 * This session's own write moved the saved copy (the settings half of a
 * two-request save landed, the layout half has not): its draft now sits on
 * that revision, so a reopen offers it as unsaved work on the saved copy, not
 * as work someone else's save overtook.
 */
export function restampSessionDraft(templateId: string, sessionId: string, baseUpdatedAt: string): void {
  const key = sessionDraftKey(templateId, sessionId);
  const draft = readDraftByKey(key);
  if (draft) put(key, { ...draft, baseUpdatedAt });
}

/** A save (or an explicit discard) clears ITS OWN session's draft, and only that. */
export function clearSessionDraft(templateId: string, sessionId: string): void {
  removeDraftByKey(sessionDraftKey(templateId, sessionId));
}

/**
 * Where a draft stands against the saved copy just loaded. The base revision
 * decides (two strings, no clocks): a device clock that is behind the server's
 * can no longer make unsaved work look "older than the save" and vanish.
 */
export function draftStanding(draft: SessionDraft, serverUpdatedAt: string | null | undefined): DraftStanding {
  if (!serverUpdatedAt) return 'current';
  if (draft.baseUpdatedAt) return draft.baseUpdatedAt === serverUpdatedAt ? 'current' : 'diverged';
  // No recorded base (a draft from before this field): the old clock rule.
  const serverMs = Date.parse(serverUpdatedAt);
  if (Number.isNaN(serverMs)) return 'current';
  return draft.savedAt > serverMs ? 'diverged' : 'superseded';
}

/**
 * The save baseline a restored draft must carry (owner-reported, 2026-12-12):
 * the revision the draft was BASED on, not the copy just loaded. With the
 * loaded copy as baseline a `diverged` draft's next ordinary Save passed the
 * server's stale-write check and replaced the newer saved work unseen; with
 * the draft's base it is refused, and the conflict bar makes the operator
 * choose (Overwrite, or Reload theirs).
 *
 * `current` → the loaded copy (no conflict). `diverged` with a recorded base →
 * that base. `diverged` with NO recorded base (a draft from before drafts
 * recorded one) → its base is unknown, so it is treated as older than the
 * loaded copy: one millisecond before it, which the server refuses the same
 * way. Asking once too often is the price; overwriting unseen is not paid.
 */
export function saveBaselineFor(draft: SessionDraft, serverUpdatedAt: string | null | undefined): string | null {
  if (!serverUpdatedAt || draftStanding(draft, serverUpdatedAt) === 'current') return serverUpdatedAt ?? null;
  if (draft.baseUpdatedAt) return draft.baseUpdatedAt;
  const ms = Date.parse(serverUpdatedAt);
  return Number.isNaN(ms) ? serverUpdatedAt : new Date(ms - 1).toISOString();
}

export interface DraftOffer extends StoredDraft {
  standing: DraftStanding;
}

/**
 * The drafts worth putting in front of the operator when a template opens:
 *   - never one a LIVE session is still writing (another tab that is open);
 *   - never this session's own (it is the work on screen);
 *   - never one the operator already passed over by saving a newer version;
 *   - never a pre-base draft the saved copy has overtaken;
 *   - always a `replaced` copy (it was kept on purpose) until it is answered.
 * Newest first.
 */
export function offerableDrafts(
  templateId: string,
  serverUpdatedAt: string | null | undefined,
  opts: { ownSessionId: string; liveSessionIds?: Iterable<string> },
): DraftOffer[] {
  const live = new Set(opts.liveSessionIds ?? []);
  const out: DraftOffer[] = [];
  for (const stored of listDrafts(templateId)) {
    const { draft } = stored;
    if (draft.sessionId === opts.ownSessionId && draft.kind !== 'replaced') continue;
    if (draft.sessionId !== opts.ownSessionId && live.has(draft.sessionId)) continue;
    if (draft.passedOverAt && draft.kind !== 'replaced') continue;
    const standing = draftStanding(draft, serverUpdatedAt);
    if (standing === 'superseded' && draft.kind !== 'replaced') continue;
    out.push({ ...stored, standing });
  }
  return out;
}

/**
 * Housekeeping on open, across every template: unreadable entries and drafts
 * older than DRAFT_MAX_AGE_MS go; per template only the newest
 * MAX_DRAFTS_PER_TEMPLATE stay. Returns how many were removed.
 */
export function pruneDrafts(now: number = Date.now()): number {
  const storage = getStorage();
  if (!storage) return 0;
  const keys: string[] = [];
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (key && key.startsWith(KEY_PREFIX)) keys.push(key);
  }
  const byTemplate = new Map<string, Array<{ key: string; at: number }>>();
  let removed = 0;
  for (const key of keys) {
    const draft = parse(storage.getItem(key));
    if (!draft || now - draft.savedAt > DRAFT_MAX_AGE_MS) {
      removeDraftByKey(key);
      removed += 1;
      continue;
    }
    const templateId = key.slice(KEY_PREFIX.length).split(SEP)[0];
    const list = byTemplate.get(templateId) ?? [];
    list.push({ key, at: draft.savedAt });
    byTemplate.set(templateId, list);
  }
  for (const list of byTemplate.values()) {
    list.sort((a, b) => b.at - a.at);
    for (const extra of list.slice(MAX_DRAFTS_PER_TEMPLATE)) {
      removeDraftByKey(extra.key);
      removed += 1;
    }
  }
  return removed;
}

// ─────────────────────────────────────────────────────────────────────────
// "This template is open in another tab"
// ─────────────────────────────────────────────────────────────────────────

type PresenceMessage = {
  t: 'hello' | 'here' | 'bye' | 'saved';
  templateId: string;
  sessionId: string;
};

export interface TabPresence {
  /** Sessions on this template in OTHER tabs that answered. */
  others(): string[];
  /** Tell the other tabs this one just saved. */
  announceSaved(): void;
  /** Ask again who is there (after the tab comes back to the foreground). */
  ping(): void;
  close(): void;
}

const CHANNEL = 'educms_builder_presence';
const PING_WAIT_MS = 400;

/**
 * Same-browser tabs announce themselves on a BroadcastChannel: no network, no
 * timer. `hello` is answered with `here`; a closing tab says `bye`. Where
 * BroadcastChannel is missing this is inert (`others()` stays empty) and the
 * editor simply cannot tell — drafts of other sessions are then offered with
 * their age, and the save-time conflict check still protects the saved copy.
 */
export function createTabPresence(
  templateId: string,
  sessionId: string,
  on: { change?: (others: string[]) => void; savedElsewhere?: () => void } = {},
): TabPresence {
  const others = new Set<string>();
  let channel: BroadcastChannel | null = null;
  try {
    channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(CHANNEL) : null;
  } catch {
    channel = null;
  }
  const post = (t: PresenceMessage['t']) => {
    try {
      channel?.postMessage({ t, templateId, sessionId } satisfies PresenceMessage);
    } catch {
      /* a closed channel: nothing to tell */
    }
  };
  const changed = () => on.change?.([...others]);
  // One roll-call at a time: a second ping while the first is still collecting
  // answers would have its listener removed when the first one finishes, and
  // then forget tabs that are in fact open.
  let pinging = false;
  if (channel) {
    channel.onmessage = (ev: MessageEvent) => {
      const m = ev.data as PresenceMessage | null;
      if (!m || m.templateId !== templateId || !m.sessionId || m.sessionId === sessionId) return;
      if (m.t === 'bye') {
        if (others.delete(m.sessionId)) changed();
        return;
      }
      if (m.t === 'hello') post('here');
      if (!others.has(m.sessionId)) {
        others.add(m.sessionId);
        changed();
      }
      if (m.t === 'saved') on.savedElsewhere?.();
    };
    post('hello');
  }
  return {
    others: () => [...others],
    announceSaved: () => post('saved'),
    ping: () => {
      if (!channel || pinging) return;
      pinging = true;
      // Ask again and believe only who answers: a tab that crashed never said
      // `bye`. One short one-shot wait for the answers, so the notice does not
      // blink off and on every time this tab comes forward.
      const before = new Set(others);
      const answered = new Set<string>();
      const prevHandler = channel.onmessage;
      const ch = channel;
      ch.onmessage = (ev: MessageEvent) => {
        const m = ev.data as PresenceMessage | null;
        if (m && m.templateId === templateId && m.sessionId && m.sessionId !== sessionId && m.t !== 'bye') answered.add(m.sessionId);
        prevHandler?.call(ch, ev);
      };
      post('hello');
      setTimeout(() => {
        pinging = false;
        if (channel !== ch) return; // closed meanwhile
        ch.onmessage = prevHandler;
        let dirty = false;
        for (const id of before) if (!answered.has(id) && others.delete(id)) dirty = true;
        if (dirty) changed();
      }, PING_WAIT_MS);
    },
    close: () => {
      post('bye');
      try {
        channel?.close();
      } catch {
        /* already closed */
      }
      channel = null;
    },
  };
}
