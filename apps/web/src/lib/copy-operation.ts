/**
 * A "Save as copy" operation may write over its copy only on a revision the
 * server gave THIS operation, in answer to its own write (a defect found in
 * review, 2026-12-14: "Try again" after a failed copy fetched the copy, used
 * only its id and wrote this tab's design with no revision check — work
 * another tab had saved into the copy meanwhile was gone, silently).
 *
 * The revision is the template's `updatedAt`. The operation remembers it from
 * the answer to its own create and to each of its own design writes, and
 * every design write names it as `expectedUpdatedAt`. A revision read by a
 * fresh GET never authorises a write by itself.
 *
 * Proven against a real database (apps/api/src/templates/
 * template-copy-revision.postgres.spec.ts):
 *   - a template nobody has written since it was made answers
 *     `updatedAt === createdAt`, and every design write moves `updatedAt`
 *     strictly past it — so the answer to a REPEATED create (which is the copy
 *     as it is now) shows whether the copy is still as this operation made it;
 *   - adding or renaming a page does NOT move the revision — so the copy's
 *     pages are compared separately, against what this operation knows of them.
 *
 * 2026-12-15 (a defect found in review: a copy write that COMMITTED but whose
 * answer was lost was sent again with the old revision, refused as stale, and
 * the editor said someone else had changed the copy) — an unanswered write is
 * read back and judged before anything is written again or asked
 * (`lib/guarded-write.ts`): the copy still at the revision this operation
 * owns → the write did not land; moved and holding exactly what it sent → it
 * landed (`landed`, nothing is written again); anything else → ask. The
 * comparison is made on what the API STORES for what was sent
 * (`designMatches`), so the server's own normalising does not read as
 * somebody else's change.
 *
 * Everything here is pure: BuilderShell's handleSaveAs does the requests and
 * asks the question.
 */
import { backgroundToPersist } from '@cms/api-types';

export type PageRef = { id: string; name: string };

/** The copy's design as this operation sent it (settings + layout). */
export type SentDesign = { settings: Record<string, unknown>; zones: Array<Record<string, unknown>> };

/** One "Save as copy", however many times it is retried. */
export type CopyOp = {
  kind: 'saveAs';
  name: string;
  /** The idempotency key the API dedupes the create on. */
  key: string;
  /** The template this operation's create made, once its answer arrived. */
  copyId?: string;
  /** A create with this key has been sent (its answer may never have arrived). */
  createSent?: boolean;
  /** The copy's revision as the server gave it to THIS operation in answer to its own create or design write. */
  ownedRevision?: string;
  /** The design this operation last sent to the copy, whether or not the answer arrived. */
  lastSent?: SentDesign;
  /**
   * The design the copy is known to hold at `ownedRevision`: what this
   * operation sent, once that write was answered or recognised on a read
   * back. A write of exactly this design again is not sent.
   */
  holds?: SentDesign;
  /**
   * A design write of this operation got no answer and no later write was
   * answered: it may still land, so a stale refusal is judged against what
   * was sent rather than taken for somebody else's change.
   */
  unanswered?: boolean;
  /** The copy's pages as this operation knows them: those it found, and those it made. */
  knownPages?: PageRef[];
  /** Pages this operation asked the copy for and heard no answer about: they may exist. */
  unansweredPages?: string[];
};

export function newCopyOp(name: string, key: string): CopyOp {
  return { kind: 'saveAs', name, key };
}

const parse = (v: unknown): number | null => {
  if (typeof v !== 'string' || !v) return null;
  const n = Date.parse(v);
  return Number.isNaN(n) ? null : n;
};

/** The revision an answer states, or undefined when it states none. */
export function revisionOf(answer: unknown): string | undefined {
  const v = (answer as { updatedAt?: unknown } | null | undefined)?.updatedAt;
  return parse(v) === null ? undefined : (v as string);
}

/** Two revisions are the same instant (ISO strings may be formatted differently). */
export function sameRevision(a: string | undefined, b: string | undefined): boolean {
  const x = parse(a);
  return x !== null && x === parse(b);
}

/** The template has not been written since it was made (proven: updatedAt === createdAt). */
export function unwrittenSinceMade(answer: unknown): boolean {
  const a = answer as { createdAt?: unknown; updatedAt?: unknown } | null | undefined;
  const made = parse(a?.createdAt);
  return made !== null && made === parse(a?.updatedAt);
}

export type Verdict =
  /** The copy is as this operation left it: carry on, guarded on `revision`. */
  | { kind: 'continue'; revision: string }
  /** This operation's last write landed (its answer was lost): the copy holds it at `revision`. Nothing is written again. */
  | { kind: 'landed'; revision: string }
  /** Changed elsewhere (or cannot be shown to be unchanged): write nothing, ask. `revision` is what the server holds now. */
  | { kind: 'changed'; revision?: string };

/**
 * What the answer to this operation's create means. A first create is
 * answered with the copy it just made. A REPEATED create (same key) is
 * answered with the copy as it is now: it is still this operation's only when
 * nobody has written it since it was made.
 */
export function afterCreate(answer: unknown, repeated: boolean): Verdict {
  const revision = revisionOf(answer);
  if (!revision) return { kind: 'changed' };
  if (!repeated || unwrittenSinceMade(answer)) return { kind: 'continue', revision };
  return { kind: 'changed', revision };
}

/**
 * The copy's pages are as this operation knows them: every page it knows is
 * there under the same name, and every other page is one this operation asked
 * for without hearing back (its own create, answer lost) — each such name
 * accounts for one page at most. Anything else is someone else's page.
 */
export function pagesUnchanged(serverPages: ReadonlyArray<{ id?: string; name?: string }>, op: Pick<CopyOp, 'knownPages' | 'unansweredPages'>): boolean {
  const known = new Map((op.knownPages ?? []).map((p) => [p.id, p.name]));
  const unanswered = [...(op.unansweredPages ?? [])];
  const seen = new Set<string>();
  for (const p of serverPages) {
    if (!p.id) return false;
    seen.add(p.id);
    if (known.has(p.id)) {
      if (known.get(p.id) !== p.name) return false;
      continue;
    }
    const i = unanswered.indexOf(p.name ?? '');
    if (i < 0) return false;
    unanswered.splice(i, 1);
  }
  for (const id of known.keys()) if (!seen.has(id)) return false;
  return true;
}

const SETTINGS_COMPARED = ['name', 'description', 'orientation', 'screenWidth', 'screenHeight', 'bgColor', 'bgGradient', 'bgImage', 'isTouchEnabled', 'idleResetMs'] as const;
const ZONE_COMPARED = ['name', 'widgetType', 'x', 'y', 'width', 'height', 'zIndex', 'sortOrder', 'defaultConfig', 'touchAction', 'locked', 'sceneId'] as const;
const BACKGROUND = ['bgColor', 'bgGradient', 'bgImage'] as const;

/** A value as stored: missing, null and '' all read back as "nothing". */
const stored = (v: unknown): unknown => (v === undefined || v === '' ? null : v);
/** The API's text fields are trimmed on the way in (`BoundedText`). */
const text = (v: unknown): unknown => (typeof v === 'string' ? v.trim() : v);

/** JSON with sorted keys and undefined dropped, as the API stores JSON. */
function canonical(v: unknown): string {
  if (v === undefined) return 'null';
  if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? 'null';
  if (Array.isArray(v)) return `[${v.map((x) => (x === undefined ? 'null' : canonical(x))).join(',')}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`).join(',')}}`;
}
const same = (a: unknown, b: unknown) => canonical(stored(a)) === canonical(stored(b));

/**
 * The settings the API stores for a design write that sent `sent`
 * (templates.controller.ts `settingsData`): text trimmed, a template that
 * states no background of any kind given the default colour, the idle reset
 * clamped to 5 s – 10 min. A setting the write did not send is left as
 * `undefined` and compared with "nothing" — the comparison can only err
 * towards asking.
 */
export function storedSettings(sent: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of SETTINGS_COMPARED) out[k] = text(sent[k]);
  if (BACKGROUND.every((k) => sent[k] !== undefined)) {
    const filled = backgroundToPersist({ bgColor: out.bgColor as string | null, bgGradient: out.bgGradient as string | null, bgImage: out.bgImage as string | null });
    if (filled !== undefined) out.bgColor = filled;
  }
  const idle = sent.idleResetMs;
  if (typeof idle === 'number' && Number.isFinite(idle)) out.idleResetMs = Math.max(5_000, Math.min(600_000, idle));
  return out;
}

/**
 * A zone as the API stores it from a design write (`commitDesign`): a
 * missing stacking or order is 0 / its place, an empty config or touch
 * action is none, the lock is `=== true`, names and page ids are trimmed.
 */
export function storedZone(z: Record<string, unknown>, i: number): Record<string, unknown> {
  return {
    ...z,
    name: text(z.name),
    widgetType: text(z.widgetType),
    zIndex: z.zIndex ?? 0,
    sortOrder: z.sortOrder ?? i,
    defaultConfig: z.defaultConfig ? z.defaultConfig : null,
    touchAction: z.touchAction == null ? null : z.touchAction,
    sceneId: z.sceneId ? text(z.sceneId) : null,
    locked: z.locked === true,
  };
}

/** The template's settings are what the API stores for `sent`. */
export function settingsMatch(server: unknown, sent: Record<string, unknown> | undefined): boolean {
  if (!sent) return false;
  const s = server as Record<string, unknown> | null | undefined;
  if (!s) return false;
  const want = storedSettings(sent);
  for (const k of SETTINGS_COMPARED) if (!same(s[k], want[k])) return false;
  return true;
}

/**
 * The copy on the server is, field for field, what the API stores for the
 * design this operation last sent. Every setting and every zone field the
 * operation writes is compared; a value the server holds that the write
 * could not have produced does not match, so the comparison can only err
 * towards asking.
 */
export function designMatches(server: unknown, sent: SentDesign | undefined): boolean {
  if (!sent) return false;
  const s = server as Record<string, unknown> | null | undefined;
  if (!s || !Array.isArray(s.zones)) return false;
  if (!settingsMatch(s, sent.settings)) return false;
  const zones = s.zones as Array<Record<string, unknown>>;
  if (zones.length !== sent.zones.length) return false;
  const bySort = [...zones].sort((a, b) => Number(a.sortOrder ?? 0) - Number(b.sortOrder ?? 0));
  const want = sent.zones.map(storedZone).sort((a, b) => Number(a.sortOrder) - Number(b.sortOrder));
  for (let i = 0; i < bySort.length; i += 1) {
    for (const k of ZONE_COMPARED) {
      if (!same(bySort[i][k], want[i][k])) return false;
    }
  }
  return true;
}

/** Two designs as this client sends them are the same, exactly. */
export function sameSentDesign(a: SentDesign | undefined, b: SentDesign | undefined): boolean {
  return !!a && !!b && canonical(a) === canonical(b);
}

/**
 * "Try again" on an operation that already knows its copy: before ANYTHING
 * is written to the copy (pages included, and above all before a half-made
 * copy is removed), compare what the server holds with what this operation
 * last wrote.
 *   - Same revision as this operation's own, same pages: carry on. (A copy
 *     still at the revision its create was given is the copy as made: the
 *     design write has NOT landed, however much the create carried.)
 *   - A revision this operation was never told about, but the copy is field
 *     for field what it last sent and the pages are as it knows them: its own
 *     write landed and the answer was lost — `landed`, on that revision; the
 *     same design is not written again.
 *   - Anything else: changed elsewhere — write nothing, ask.
 */
export function judgeRetry(op: CopyOp, server: unknown, serverPages: ReadonlyArray<{ id?: string; name?: string }>): Verdict {
  const revision = revisionOf(server);
  if (!revision || !op.ownedRevision) return { kind: 'changed', revision };
  if (!pagesUnchanged(serverPages, op)) return { kind: 'changed', revision };
  if (sameRevision(revision, op.ownedRevision)) return { kind: 'continue', revision: op.ownedRevision };
  if (designMatches(server, op.lastSent)) return { kind: 'landed', revision };
  return { kind: 'changed', revision };
}

/** A guarded write the server refused because the copy moved on: its current revision. */
export function staleRefusal(err: unknown): { revision?: string } | null {
  const e = err as { status?: number; code?: string; body?: { serverUpdatedAt?: unknown } } | null;
  if (e?.status !== 409 || e?.code !== 'TEMPLATE_STALE') return null;
  const v = e.body?.serverUpdatedAt;
  return { revision: parse(v) === null ? undefined : (v as string) };
}

export type ChangedCopyAnswer = 'separate' | 'replace' | 'keep';

/** appChoose's answer: the default (focused) button keeps both; Escape writes nothing. */
export function answerFromChoice(choice: 'confirm' | 'alternate' | 'cancel'): ChangedCopyAnswer {
  return choice === 'confirm' ? 'separate' : choice === 'alternate' ? 'replace' : 'keep';
}

/** The longest name a design may have (the API's limit). */
const MAX_NAME = 200;

/**
 * The name of a separate copy (found in review): never the name of the copy
 * it now stands beside in the list — two designs called "Lobby copy", one
 * holding this tab's work and one the other tab's, cannot be told apart.
 * "Lobby copy" becomes "Lobby copy (2)"; "Lobby copy (2)" becomes "(3)".
 */
export function separateCopyName(name: string): string {
  const numbered = /^(.*) \((\d{1,3})\)$/.exec(name);
  const base = numbered ? numbered[1] : name;
  const suffix = ` (${numbered ? Number(numbered[2]) + 1 : 2})`;
  return `${base.slice(0, MAX_NAME - suffix.length)}${suffix}`;
}

/**
 * The operation after the operator answered the question.
 *   - separate: a NEW operation (new key, so a new record) under its own
 *     name (`separateCopyName`); the changed copy is left exactly as it is.
 *   - replace: the same copy, written on the revision the question was asked
 *     about — still guarded, so a third change in the meantime asks again.
 *     Its pages, as they are now, are what the operation knows; what it held
 *     of this operation's is forgotten, so the replace is always sent.
 *   - keep: nothing is written; the operation is left as it was.
 * Returns null when nothing is to be written.
 */
export function afterAnswer(
  op: CopyOp,
  answer: ChangedCopyAnswer,
  asked: { revision?: string; pages?: ReadonlyArray<{ id?: string; name?: string }> },
  newKey: () => string,
): CopyOp | null {
  if (answer === 'keep') return null;
  if (answer === 'separate') return newCopyOp(separateCopyName(op.name), newKey());
  // Replace without a revision to name would be a blind write: ask again instead.
  if (!asked.revision) return null;
  return {
    ...op,
    ownedRevision: asked.revision,
    // The copy holds the other work now, not this operation's: the replace is written.
    holds: undefined,
    unanswered: false,
    ...(asked.pages
      ? {
          knownPages: asked.pages.filter((p): p is PageRef => !!p.id).map((p) => ({ id: p.id, name: p.name ?? '' })),
          unansweredPages: [],
        }
      : {}),
  };
}

/**
 * Thrown inside a copy operation the moment it finds its copy changed
 * elsewhere, before anything is written: the caller asks the question with
 * what is known of the copy now.
 */
export class CopyChangedElsewhere extends Error {
  constructor(
    readonly revision: string | undefined,
    readonly pages: ReadonlyArray<{ id?: string; name?: string }> | undefined,
    readonly copyName: string | undefined,
  ) {
    super('The copy was changed elsewhere');
    this.name = 'CopyChangedElsewhere';
  }
}
