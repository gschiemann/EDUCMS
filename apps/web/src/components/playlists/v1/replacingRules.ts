/**
 * Replacing rules — what every door that puts a playlist on a screen must know
 * before it sends a rule that can switch another playlist off.
 *
 * PURE: no React, no network. Four ideas live here, each with its own test
 * (`__tests__/replacingRules.test.ts`):
 *
 * 1. `Known<T>` — a list that has not loaded, or failed to load, is a
 *    DIFFERENT VALUE from an empty list. The conflict check reads only `ready`
 *    lists; anything else means "unknown", and an unknown check sends nothing
 *    that can replace. (Passing `query.data ?? []` made "not loaded yet" look
 *    exactly like "nothing plays there", and the dialog replaced in silence.)
 *
 * 2. `campaignWindowChoice` — the window a newly added screen gets. Copied
 *    whole (start date, end date, days, hours) when every existing rule agrees;
 *    a list of options the operator must choose between when they do not.
 *
 * 3. `predictDisplaced` — the server's own displacement rule
 *    (apps/api/src/schedules/schedule-displacement.ts): a screen target stands
 *    down that screen's active pins, a group target also the group's rules and
 *    every member's pins; which of them is decided by the shared rule, hours and
 *    dates (`shouldDisplace`, @cms/api-types). It fills
 *    `confirmedDisplacedScheduleIds`: exactly what is switched off, never a rule
 *    the operator was told keeps playing.
 *
 * 4. `displacementRefusal` — reads the server's 409
 *    `SCHEDULE_DISPLACEMENT_UNCONFIRMED` answer, so a caller can ask again
 *    with the server's list instead of failing or retrying blindly.
 */

import { shouldDisplace, type RuleFields } from '@cms/api-types';
import {
  isFallbackTierRule,
  type OpsGroupRef,
  type OpsScheduleRef,
  type OpsScreenRef,
  type ScreenConflict,
} from './playlistOps';

/* ── 1. known vs unknown ─────────────────────────────────────────────── */

export type Known<T> =
  | { readonly state: 'loading' }
  | { readonly state: 'failed'; readonly retry: () => void }
  | { readonly state: 'ready'; readonly data: T };

/** The parts of a TanStack query this reads. Structural, so tests can fake it. */
export interface QueryLike {
  data: unknown;
  isError: boolean;
  isFetching: boolean;
  refetch: () => unknown;
}

/**
 * A query as a `Known`. A query that has failed is `failed` EVEN WHEN it still
 * holds data from an earlier success: that data is stale by an unknown amount,
 * and "the last list we managed to read" is not "what plays there now". While
 * a retry is in flight it is `loading`.
 */
export function knownFromQuery<T>(q: QueryLike, select: (data: unknown) => T): Known<T> {
  if (q.isError) {
    if (q.isFetching) return { state: 'loading' };
    return { state: 'failed', retry: () => { void q.refetch(); } };
  }
  if (q.data === undefined || q.data === null) return { state: 'loading' };
  return { state: 'ready', data: select(q.data) };
}

export function readyKnown<T>(data: T): Known<T> {
  return { state: 'ready', data };
}

/** Every input at once: `ready` only when all are; `failed` wins over `loading`. */
export function allKnown<T extends Record<string, Known<unknown>>>(
  inputs: T,
): Known<{ [K in keyof T]: T[K] extends Known<infer U> ? U : never }> {
  const values = Object.values(inputs);
  const failed = values.filter((v): v is Extract<Known<unknown>, { state: 'failed' }> => v.state === 'failed');
  if (failed.length > 0) return { state: 'failed', retry: () => failed.forEach((f) => f.retry()) };
  if (values.some((v) => v.state !== 'ready')) return { state: 'loading' };
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(inputs)) out[k] = (v as { data: unknown }).data;
  return { state: 'ready', data: out as never };
}

/* ── 2. the campaign window ──────────────────────────────────────────── */

/** The whole window a rule carries. `startTime: null` = from the moment it is sent. */
export interface CampaignWindow {
  startTime: string | null;
  endTime: string | null;
  daysOfWeek: string | null;
  timeStart: string | null;
  timeEnd: string | null;
}

export const ALWAYS_ON: CampaignWindow = {
  startTime: null, endTime: null, daysOfWeek: null, timeStart: null, timeEnd: null,
};

export type WindowChoice =
  /** The playlist has no rule anywhere: there is no window to copy; always on, from now. */
  | { kind: 'none'; window: CampaignWindow }
  /** Every rule agrees: this is the window, whole. */
  | { kind: 'agreed'; window: CampaignWindow }
  /** They disagree (or the one window has already ended): the operator picks. `ALWAYS_ON` is always last. */
  | { kind: 'choose'; options: CampaignWindow[] };

const iso = (v: string | Date | null | undefined): string | null => {
  if (v === null || v === undefined || v === '') return null;
  const t = new Date(v).getTime();
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
};

/** One rule's window, with a start already in the past collapsed to "from now". */
export function windowOf(rule: OpsScheduleRef, nowMs: number): CampaignWindow {
  const start = iso(rule.startTime);
  return {
    // A start that has passed means "running already": a new screen joins from
    // now. A start still ahead STAYS ahead — the campaign has not begun.
    startTime: start && new Date(start).getTime() > nowMs ? start : null,
    endTime: iso(rule.endTime),
    daysOfWeek: rule.daysOfWeek || null,
    timeStart: rule.timeStart || null,
    timeEnd: rule.timeEnd || null,
  };
}

export const windowKey = (w: CampaignWindow) =>
  [w.startTime ?? '', w.endTime ?? '', w.daysOfWeek ?? '', w.timeStart ?? '', w.timeEnd ?? ''].join('|');

export const isAlwaysOn = (w: CampaignWindow) => windowKey(w) === windowKey(ALWAYS_ON);

export function hasEnded(w: CampaignWindow, nowMs: number): boolean {
  return !!w.endTime && new Date(w.endTime).getTime() <= nowMs;
}

/**
 * The window new screens get, from THIS playlist's own rules (never another
 * playlist's). The fallback tier is the base layer under everything, not the
 * campaign, so it is left out when other rules exist.
 */
export function campaignWindowChoice(ownRules: OpsScheduleRef[], nowMs: number = Date.now()): WindowChoice {
  const campaign = ownRules.filter((r) => !isFallbackTierRule(r));
  const rules = campaign.length > 0 ? campaign : ownRules;
  if (rules.length === 0) return { kind: 'none', window: ALWAYS_ON };
  const seen = new Map<string, CampaignWindow>();
  for (const r of rules) {
    const w = windowOf(r, nowMs);
    if (!seen.has(windowKey(w))) seen.set(windowKey(w), w);
  }
  const distinct = [...seen.values()];
  if (distinct.length === 1 && !hasEnded(distinct[0], nowMs)) return { kind: 'agreed', window: distinct[0] };
  // Disagreement, or the one window is over: the operator decides. Ended
  // windows are not offered — a rule that can never play is not a choice.
  const options = distinct.filter((w) => !hasEnded(w, nowMs) && !isAlwaysOn(w));
  return { kind: 'choose', options: [...options, ALWAYS_ON] };
}

/** The request fields a window becomes. `startTime` is filled at send time when it is "from now". */
export function windowRequestFields(w: CampaignWindow, nowMs: number = Date.now()) {
  return {
    startTime: w.startTime ?? new Date(nowMs).toISOString(),
    ...(w.endTime ? { endTime: w.endTime } : {}),
    ...(w.daysOfWeek ? { daysOfWeek: w.daysOfWeek } : {}),
    ...(w.timeStart ? { timeStart: w.timeStart } : {}),
    ...(w.timeEnd ? { timeEnd: w.timeEnd } : {}),
  };
}

/* ── 3. what the server will stand down ──────────────────────────────── */

export interface RuleTarget { screenId?: string; screenGroupId?: string }

/**
 * Every ACTIVE rule the server would switch off for these targets, the same
 * way `displaceCompetingActiveSchedules` decides it. Includes this playlist's
 * own rules for the same time (a group rule supersedes a member's pin of the
 * same playlist; nothing changes on the glass). Never the fallback tier, and
 * never a rule that has time of its own left, unless the answer was "Replace
 * everything".
 */
export function predictDisplaced(input: {
  targets: RuleTarget[];
  /** The rule going live, hours and dates. A missing start means now, a missing end never. */
  window: RuleFields;
  /** The playlist going live: it needs no second rule of its own for the same time. */
  playlistId: string;
  /** The operator's answer to the question. */
  replaceEverything: boolean;
  schedules: OpsScheduleRef[];
  screens: OpsScreenRef[];
  groups: OpsGroupRef[];
  nowMs?: number;
}): string[] {
  const nowMs = input.nowMs ?? Date.now();
  const out = new Set<string>();
  const live = input.schedules.filter((s) => s.isActive);
  for (const t of input.targets) {
    const screenIds = new Set<string>();
    if (t.screenId) screenIds.add(t.screenId);
    if (t.screenGroupId) {
      const g = input.groups.find((x) => x.id === t.screenGroupId);
      for (const m of g?.screens ?? input.screens.filter((s) => s.screenGroupId === t.screenGroupId)) screenIds.add(m.id);
    }
    for (const s of live) {
      const hit = (s.screenId && screenIds.has(s.screenId)) || (t.screenGroupId && s.screenGroupId === t.screenGroupId);
      const samePlaylist = s.playlistId === input.playlistId;
      if (hit && shouldDisplace(s, input.window, { nowMs, replaceEverything: input.replaceEverything, samePlaylist })) out.add(s.id);
    }
  }
  return [...out];
}

/* ── 4. the server's refusal ─────────────────────────────────────────── */

export interface DisplacedRule {
  id: string;
  playlistId: string;
  playlistName?: string | null;
  screenId?: string | null;
  screenGroupId?: string | null;
}

export const DISPLACEMENT_UNCONFIRMED = 'SCHEDULE_DISPLACEMENT_UNCONFIRMED';

/** The rules a 409 names, or null when the error is anything else. */
export function displacementRefusal(err: unknown): DisplacedRule[] | null {
  const e = err as { status?: number; code?: string; body?: { code?: string; displaced?: unknown } } | null;
  if (!e || (e.code ?? e.body?.code) !== DISPLACEMENT_UNCONFIRMED) return null;
  const list = Array.isArray(e.body?.displaced) ? (e.body!.displaced as DisplacedRule[]) : [];
  return list.filter((d) => d && typeof d.id === 'string');
}

/** The server's list in the shape the existing conflict prompt already words. */
export function conflictsFromRefusal(
  displaced: DisplacedRule[],
  screens: OpsScreenRef[],
  groups: OpsGroupRef[],
): ScreenConflict[] {
  const byPlaylist = new Map<string, ScreenConflict>();
  for (const d of displaced) {
    const c = byPlaylist.get(d.playlistId) ?? {
      playlistId: d.playlistId,
      playlistName: d.playlistName || d.playlistId,
      scheduleIds: [],
      screenNames: [],
      fallbackScheduleIds: [],
      fallbackScreenNames: [],
      demoteScheduleIds: [],
    };
    c.scheduleIds.push(d.id);
    const name = d.screenId
      ? screens.find((s) => s.id === d.screenId)?.name || d.screenId
      : d.screenGroupId
        ? groups.find((g) => g.id === d.screenGroupId)?.name || d.screenGroupId
        : null;
    if (name && !c.screenNames.includes(name)) c.screenNames.push(name);
    byPlaylist.set(d.playlistId, c);
  }
  return [...byPlaylist.values()];
}

/* ── the request guard ───────────────────────────────────────────────── */

/** Would the server treat this create as one that may switch other rules off? */
export function isReplacingCreate(body: { mode?: string | null; isActive?: boolean | null }): boolean {
  return body.mode !== 'append' && body.isActive !== false;
}

export const DISPLACEMENT_NOT_CHECKED = 'DISPLACEMENT_NOT_CHECKED';

/* ── sending ─────────────────────────────────────────────────────────── */

export interface SendOutcome<T> {
  added: Array<{ target: T; result: unknown }>;
  failed: Array<{ target: T; error: unknown }>;
  /** The server named rules the operator then declined to replace: not sent. */
  declined: T[];
}

/**
 * Send one replacing rule per target, every one carrying the ids the operator
 * agreed to. A target the server refuses with SCHEDULE_DISPLACEMENT_UNCONFIRMED
 * is put back to the operator with the SERVER's list (`askAgain`); on yes it
 * is resent with those ids added, on no it is not sent. Nothing else is ever
 * resent: a target that was added is done, a target that failed comes back as failed.
 *
 * At most `maxRounds` sends per target (the first, plus one per new list), so
 * a server that keeps finding something new cannot loop forever.
 *
 * At most `SEND_AT_ONCE` requests are in flight at a time. Each create is one
 * database transaction on the server, and the API has a small connection pool:
 * a whole building picked screen by screen, sent all at once, made the last
 * requests wait for a connection until some gave up.
 *
 * `B` is the request body. Callers name it (`ScheduleCreateBody`), so a body
 * the API would refuse — a `mode` it does not know — is a type error here and
 * never a 400 in front of the operator. No caller casts the body.
 */
export const SEND_AT_ONCE = 6;

/** `Promise.allSettled` over `items`, with at most `limit` running at a time; results in input order. */
export async function settleLimited<I, R>(
  items: I[],
  limit: number,
  run: (item: I) => Promise<R>,
): Promise<Array<PromiseSettledResult<R>>> {
  const results: Array<PromiseSettledResult<R>> = new Array(items.length);
  let nextIndex = 0;
  const worker = async () => {
    while (nextIndex < items.length) {
      const i = nextIndex++;
      try {
        results[i] = { status: 'fulfilled', value: await run(items[i]) };
      } catch (reason) {
        results[i] = { status: 'rejected', reason };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker));
  return results;
}

export async function sendReplacingRules<T, B = Record<string, unknown>>(opts: {
  targets: T[];
  confirmed: string[];
  bodyFor: (target: T, confirmed: string[]) => B;
  create: (body: B) => Promise<unknown>;
  askAgain: (displaced: DisplacedRule[]) => Promise<boolean>;
  /** Called before each round with the targets about to be sent. */
  onSending?: (targets: T[]) => void;
  /** Called after each round with everything known so far. */
  onRound?: (outcome: SendOutcome<T>) => void;
  maxRounds?: number;
}): Promise<SendOutcome<T>> {
  const out: SendOutcome<T> = { added: [], failed: [], declined: [] };
  let confirmed = [...opts.confirmed];
  let queue = [...opts.targets];
  const maxRounds = opts.maxRounds ?? 3;
  for (let round = 0; round < maxRounds && queue.length > 0; round++) {
    opts.onSending?.(queue);
    const roundConfirmed = confirmed;
    const settled = await settleLimited(queue, SEND_AT_ONCE, (t) => opts.create(opts.bodyFor(t, roundConfirmed)));
    const refused: Array<{ target: T; displaced: DisplacedRule[] }> = [];
    settled.forEach((r, i) => {
      const target = queue[i];
      if (r.status === 'fulfilled') { out.added.push({ target, result: r.value }); return; }
      const displaced = displacementRefusal(r.reason);
      if (displaced && round < maxRounds - 1) { refused.push({ target, displaced }); return; }
      out.failed.push({ target, error: r.reason });
    });
    if (refused.length === 0) { opts.onRound?.(out); break; }
    const serverList = refused.flatMap((x) => x.displaced);
    opts.onRound?.({ ...out, failed: [...out.failed] });
    const yes = await opts.askAgain(serverList);
    if (!yes) {
      out.declined.push(...refused.map((x) => x.target));
      opts.onRound?.(out);
      break;
    }
    confirmed = [...new Set([...confirmed, ...serverList.map((d) => d.id)])];
    queue = refused.map((x) => x.target);
  }
  return out;
}
