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
import {
  DRAFT_KEY_PREFIX as KEY_PREFIX, DRAFT_MAX_AGE_MS, draftStorage, isDraftRubbish, readableDraftAt, storeDraftEntry,
  type DraftStoreProblem, type DraftStoreResult,
} from './draft-storage';

export { DRAFT_MAX_AGE_MS };
export type { DraftStoreProblem, DraftStoreResult };

const SEP = '::';
/** Per template, drafts the operator was shown and saved past leave, oldest
 *  first, while more than this many ordinary drafts are stored. A kept copy is
 *  not counted, and a draft the operator has not passed over never leaves for
 *  being one too many (see pruneDrafts). */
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
  /** For a `replaced` copy: what replaced it — a version restore, loading
   *  the saved copy ("Reload theirs"), or restoring other kept changes over it
   *  (`draft`, 2026-12-14). Absent = a version restore. */
  replacedBy?: 'version' | 'saved-copy' | 'draft';
  /** The pages the design had when this was written (2026-12-13): a page can
   *  be deleted, or removed and made again under a new id, after the draft
   *  was stored. With the names, applying it can say which page is gone and
   *  find the one that came back (pages.ts fitZonesToPages). */
  pages?: Array<{ id: string; name: string }>;
  /** Set when this draft was on screen as a recovery offer WITH buttons and
   *  the operator saved a newer version instead of answering: it is not
   *  offered on the bar again. It stays stored, and listed under "Kept on this
   *  device", until it is restored or discarded, or two weeks after this
   *  moment — passing it over is not deleting it. A draft never shown is
   *  never marked, and so never leaves by age or count (2026-12-14). */
  passedOverAt?: number;
  /** Whose work this is on this device: `<tenant>/<user>` (draftOwner). A
   *  draft written before this field existed has none, and cannot be
   *  attributed: it stays visible to whoever opens the design, as it was. */
  owner?: string;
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

const getStorage = draftStorage;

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

/**
 * Who is signed in, as far as the drafts need to know. `tenantId` and `userId`
 * are the signed-in account's own (one spelling each); `tenantLabels` are the
 * other ways the same tenant may be spelled (its slug, the builder route's
 * first segment) — only used to FIND drafts made before the person was known.
 */
export interface DraftReader {
  tenantId: string | null | undefined;
  userId: string | null | undefined;
  tenantLabels?: ReadonlyArray<string | null | undefined>;
}

const known = (r: DraftReader) => !!(r.tenantId && r.userId);

/**
 * The id a design's drafts are WRITTEN under. A starter (system template) has
 * ONE id for every account on every tenant, so a starter draft also names the
 * tenant and the person: `<starter>~tenant-<tenantId>~user-<userId>`. With no
 * known person yet (a remembered session restoring, a failed /me) it is filed
 * under the tenant as the route spells it, `<starter>~tenant-<label>`, and
 * whoever of that tenant opens the starter finds it (draftsIdsToRead). A
 * design of the tenant's own keeps its id as it is.
 */
export function draftsIdFor(templateId: string, opts: { isSystem: boolean } & DraftReader): string {
  if (!opts.isSystem) return templateId;
  if (known(opts)) return `${templateId}~tenant-${opts.tenantId}~user-${opts.userId}`;
  const label = (opts.tenantLabels ?? []).find((l) => !!l) || opts.tenantId || 'unknown';
  return `${templateId}~tenant-${label}`;
}

/**
 * Every id a design's drafts are READ from for this person: their own, and for
 * a starter the drafts made in their tenant before anyone was known, under any
 * spelling of the tenant they are signed in to.
 */
export function draftsIdsToRead(templateId: string, opts: { isSystem: boolean } & DraftReader): string[] {
  const own = draftsIdFor(templateId, opts);
  if (!opts.isSystem) return [own];
  const labels = [opts.tenantId, ...(opts.tenantLabels ?? [])].filter((l): l is string => !!l);
  return Array.from(new Set([own, ...labels.map((l) => `${templateId}~tenant-${l}`)]));
}

/** The person whose drafts these are on this device: `<tenantId>/<userId>`,
 *  or null while nobody is known — a draft then records no owner, and is
 *  visible to whoever opens the design, as drafts were before owners. */
export function draftOwner(tenantId: string | null | undefined, userId: string | null | undefined): string | null {
  return tenantId && userId ? `${tenantId}/${userId}` : null;
}

/** A draft another person on this device made is not theirs to see. A draft
 *  with no owner (written before owners were recorded), or a reader that
 *  names none, sees it as before. */
function visibleTo(draft: SessionDraft, owner: string | null | undefined): boolean {
  return !owner || !draft.owner || draft.owner === owner;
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
function keysOf(storage: Storage, templateIds: string | readonly string[]): string[] {
  const exacts = (typeof templateIds === 'string' ? [templateIds] : templateIds).map((id) => `${KEY_PREFIX}${id}`);
  const out: string[] = [];
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (key && exacts.some((exact) => key === exact || key.startsWith(exact + SEP))) out.push(key);
  }
  return out;
}

/** Newest first. Unreadable entries are skipped (pruneDrafts removes them). */
export function listDrafts(templateId: string | readonly string[], owner?: string | null): StoredDraft[] {
  const storage = getStorage();
  if (!storage) return [];
  const out: StoredDraft[] = [];
  for (const key of keysOf(storage, templateId)) {
    const draft = parse(storage.getItem(key));
    if (!draft || !visibleTo(draft, owner)) continue;
    // A draft from before sessions existed has no owner: any open may offer it.
    out.push({ key, draft: { ...draft, sessionId: draft.sessionId || 'legacy', kind: draft.kind || 'autosave' } });
  }
  return out.sort((a, b) => b.draft.savedAt - a.draft.savedAt);
}

/** How many entries this device holds for one template — a key count, no
 *  parsing (the recovery bar and History show it on every render). */
export function countDrafts(templateId: string | readonly string[], owner?: string | null): number {
  const storage = getStorage();
  if (!storage) return 0;
  try {
    const keys = keysOf(storage, templateId);
    if (!owner) return keys.length;
    // Another person's entries are not counted (nor listed) for this one.
    return keys.filter((key) => { const d = parse(storage.getItem(key)); return !d || visibleTo(d, owner); }).length;
  } catch {
    return 0;
  }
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

/**
 * 2026-12-14 (an owner-reported defect) — every draft write goes through
 * `storeDraftEntry` (draft-storage.ts): it removes only rubbish to make room,
 * proves the write by reading it back, and says why it failed. The old writer
 * here removed the oldest draft in the whole store on a refused write (another
 * design's kept copy included) and then failed anyway.
 */
function put(key: string, draft: SessionDraft): DraftStoreResult {
  return storeDraftEntry(key, draft);
}

/** A session's unsaved edits. Never throws; says why it could not be kept. */
export function writeSessionDraft(draft: SessionDraft): DraftStoreResult {
  return put(sessionDraftKey(draft.templateId, draft.sessionId), { ...draft, kind: 'autosave' });
}

export type KeptCopyResult =
  | ({ ok: true } & StoredDraft)
  // `key`/`draft` are named (never set) so a caller reading them off a failed
  // result gets `undefined`, not a type error.
  | { ok: false; reason: DraftStoreProblem; key?: undefined; draft?: undefined };

/**
 * Keep the edits a restore is about to replace. Its own key every time, so a
 * second restore never writes over what the first one kept, and no save
 * clears it: it goes when the operator restores or discards it, never by age.
 * `ok: true` means it was written AND read back: only then may the caller
 * replace the work it holds.
 */
export function writeKeptCopy(draft: SessionDraft): KeptCopyResult {
  const kept: SessionDraft = { ...draft, kind: 'replaced' };
  const key = `${sessionDraftKey(draft.templateId, draft.sessionId)}${SEP}kept-${draft.savedAt}`;
  const result = put(key, kept);
  return result.ok ? { ok: true, key, draft: kept } : result;
}

/**
 * The operator saved a newer version while this draft was on screen as an
 * offer: withdraw it for good, without destroying it.
 */
export function markDraftPassedOver(key: string, now: number = Date.now()): DraftStoreResult {
  const draft = readDraftByKey(key);
  return draft ? put(key, { ...draft, passedOverAt: now }) : { ok: true };
}

/**
 * This session's own write moved the saved copy (the settings half of a
 * two-request save landed, the layout half has not): its draft now sits on
 * that revision, so a reopen offers it as unsaved work on the saved copy, not
 * as work someone else's save overtook.
 */
export function restampSessionDraft(templateId: string, sessionId: string, baseUpdatedAt: string): DraftStoreResult {
  const key = sessionDraftKey(templateId, sessionId);
  const draft = readDraftByKey(key);
  return draft ? put(key, { ...draft, baseUpdatedAt }) : { ok: true };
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
  templateId: string | readonly string[],
  serverUpdatedAt: string | null | undefined,
  opts: { ownSessionId: string; liveSessionIds?: Iterable<string>; owner?: string | null },
): DraftOffer[] {
  const live = new Set(opts.liveSessionIds ?? []);
  const out: DraftOffer[] = [];
  for (const stored of listDrafts(templateId, opts.owner)) {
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
 * Housekeeping on open, across every template. A stored copy of unsaved work
 * leaves only by the operator's hand — restored or discarded — with these
 * exceptions (2026-12-14, owner-reported defects and the lost-work hunt):
 *   - an entry that cannot be read goes;
 *   - a draft the operator WAS shown and passed over by saving
 *     (`passedOverAt`) goes two weeks after that save (isDraftRubbish), and
 *     earlier, oldest first, while the design holds more than
 *     MAX_DRAFTS_PER_TEMPLATE ordinary drafts.
 * Never by age or by count:
 *   - a kept copy (`kind: 'replaced'`);
 *   - a draft the operator has not passed over (never shown with buttons, or
 *     shown and not yet answered): nobody has decided anything about it. A tab
 *     left open over a school break, a design not opened for months — the work
 *     is offered when the design is next opened.
 * So what the device holds is bounded by the operator, not by a silent clock
 * or count; a full store is said in the editor (BackupFailedNotice).
 * Returns how many were removed.
 */
export function pruneDrafts(now: number = Date.now()): number {
  const storage = getStorage();
  if (!storage) return 0;
  const keys: string[] = [];
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (key && key.startsWith(KEY_PREFIX)) keys.push(key);
  }
  const byTemplate = new Map<string, Array<{ key: string; at: number; passedOver: boolean }>>();
  let removed = 0;
  for (const key of keys) {
    let raw: string | null;
    try {
      raw = storage.getItem(key);
    } catch {
      continue;
    }
    const at = readableDraftAt(raw);
    if (at === null || isDraftRubbish(raw, now)) {
      removeDraftByKey(key);
      removed += 1;
      continue;
    }
    const draft = parse(raw);
    if (!draft || draft.kind === 'replaced') continue; // never counted, never removed by count
    // Counted per design AND per person: one person's drafts never push
    // another's out of the per-design count.
    const templateId = `${key.slice(KEY_PREFIX.length).split(SEP)[0]}|${draft.owner ?? ''}`;
    const list = byTemplate.get(templateId) ?? [];
    list.push({ key, at, passedOver: !!draft.passedOverAt });
    byTemplate.set(templateId, list);
  }
  for (const list of byTemplate.values()) {
    // Most worth keeping first: not passed over before passed over, newer before older.
    list.sort((a, b) => (a.passedOver === b.passedOver ? b.at - a.at : a.passedOver ? 1 : -1));
    for (const extra of list.slice(MAX_DRAFTS_PER_TEMPLATE)) {
      if (!extra.passedOver) continue;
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
