/**
 * EVERY TENANT-WIDE ALERT A TENANT HOLDS, AND WHICH ONE ITS SCREENS SHOW
 * (2026-12-02).
 *
 * THE PROBLEM. A tenant's tenant-wide alert lived in ONE set of columns on its
 * row. A district alert fans out and writes every school's row, so it
 * overwrote a school's own live alert, and the district's all-clear then
 * ended that school's incident; a school's own alert overwrote the district's
 * on its row the same way, and the school's all-clear ended the district's
 * alert there. Nothing decided which of two alerts a screen should show: the
 * newest write won, so a district HOLD could replace a school LOCKDOWN.
 *
 * THE RULE, in one sentence an operator can hold:
 *   **A tenant keeps every tenant-wide alert aimed at it; its screens show the
 *   one that ranks highest; ending an alert takes it out of every tenant that
 *   holds it, and each goes back to the next-ranked alert it still holds, or
 *   to normal content.**
 * The per-screen override rows already work this way (`alert-stack.ts`); this
 * is the same bookkeeping for the Tenant row.
 *
 * WHERE IT LIVES. The alert the screens show stays in the existing columns
 * (`emergencyStatus` = its severity, `emergencyType`, the two playlist
 * pointers, `emergencyIsDrill`, `emergencyAlertId`, `emergencyTriggeredAt`),
 * plus `emergencyOriginTenantId` (the tenant whose trigger raised it). So the
 * manifest, the revision poll, the OTA and display holds and every status
 * reader keep reading exactly what they read. The alerts it covers ride in
 * `emergencyDisplaced` (JSON, ranked). `emergencyStackRev` moves on every
 * write, and every planned write is a compare-and-set on it.
 *
 * PRECEDENCE — THE ONE PLACE IT IS DEFINED (`compareTenantAlerts`):
 *   1. a LIVE alert outranks a DRILL (the drill rules already keep the two
 *      apart; this is the tiebreak if a race ever puts both on one tenant);
 *   2. then SEVERITY: CRITICAL > HIGH > MODERATE > LOW > anything else;
 *   3. then INCIDENT TYPE: LOCKDOWN > EVACUATE > WEATHER (shelter) > SECURE >
 *      HOLD > MEDICAL > no type / anything else;
 *   4. then the NEWER alert (raise time), then the alert id (so the order is
 *      total and the same on every replica).
 * Every surface sends CRITICAL today, so in practice step 3 decides. The
 * order of step 3 is the owner's decision; change it here and nowhere else.
 *
 * SAME TARGET. A new alert from the tenant that raised an earlier one
 * REPLACES it (a district escalating HOLD to LOCKDOWN ends its HOLD on every
 * school), exactly like the per-screen rows: one slot per origin. Alerts from
 * different origins stack.
 *
 * FAIL-SAFE DIRECTION. Every ambiguity keeps an alert on the glass: a
 * damaged `emergencyDisplaced` value reads as "covering nothing"
 * (the shown alert is untouched); an entry is only ever removed by the id
 * that names it (or by an all-clear that names no alert, as before); the
 * list is bounded (`MAX_COVERED_TENANT_ALERTS`) and what falls off the end
 * is the LOWEST-ranked alert, named in the audit row. A row whose columns
 * say calm covers nothing, whatever its JSON holds: this code never writes
 * that shape, so it can only be a write by a build from before this module
 * (a rollback), whose all-clear ended everything on the row.
 *
 * KILL SWITCH. `EMERGENCY_ALERT_STACK_DISABLED` (`1|true|yes`, read per
 * request): one alert per tenant, the newest, and an all-clear leaves nothing
 * underneath — the behaviour before this module. SUBTRACTIVE: unset = the
 * rule applies.
 *
 * PURE AND PRISMA-FREE, like `alert-stack.ts` and `tenant-alert-identity.ts`.
 */

/** Severity order (step 2). Unknown values rank below LOW. */
export const TENANT_ALERT_SEVERITY_RANK: Readonly<Record<string, number>> = {
  CRITICAL: 4,
  HIGH: 3,
  MODERATE: 2,
  LOW: 1,
};

/**
 * Incident-type order (step 3), the owner's decision. Upper-case, as the
 * trigger stores `emergencyType`. A type not listed (or none) ranks below
 * MEDICAL.
 */
export const TENANT_ALERT_TYPE_RANK: Readonly<Record<string, number>> = {
  LOCKDOWN: 6,
  EVACUATE: 5,
  WEATHER: 4,
  SECURE: 3,
  HOLD: 2,
  MEDICAL: 1,
};

/** Most alerts one tenant remembers underneath the one its screens show. */
export const MAX_COVERED_TENANT_ALERTS = 8;

/** The Tenant columns a stack is read from (`tenantStackFromRow`). */
export const TENANT_ALERT_STACK_SELECT = {
  emergencyStatus: true,
  emergencyType: true,
  emergencyPlaylistId: true,
  emergencyPortraitPlaylistId: true,
  emergencyIsDrill: true,
  emergencyAlertId: true,
  emergencyTriggeredAt: true,
  emergencyOriginTenantId: true,
  emergencyDisplaced: true,
  emergencyStackRev: true,
} as const;

/** One tenant-wide alert as one tenant holds it. Dates travel as ISO strings. */
export interface TenantAlertEntry {
  /** The trigger's overrideId; null for an alert raised before alert identity. */
  alertId: string | null;
  /** The tenant whose trigger raised it; null for an alert raised before this module. */
  originTenantId: string | null;
  /** `emergencyStatus` while shown: the alert's severity. */
  severity: string;
  /** Upper-case incident type, or null. */
  type: string | null;
  /** THIS tenant's playlists for it (each school plays what it rehearsed). */
  playlistId: string | null;
  portraitPlaylistId: string | null;
  isDrill: boolean;
  triggeredAt: string | null;
}

export interface TenantAlertStack {
  /** The alert the screens show, or null (calm). */
  shown: TenantAlertEntry | null;
  /** The alerts it covers, highest-ranked first. */
  covered: TenantAlertEntry[];
  /** `emergencyStackRev` as read (0 when absent). */
  rev: number;
}

const str = (v: unknown): string | null =>
  typeof v === 'string' && v.length > 0 ? v : null;

function isoOf(v: unknown): string | null {
  if (v === null || v === undefined || v === '') return null;
  const d = v instanceof Date ? v : new Date(v as string);
  const t = d.getTime();
  return Number.isFinite(t) ? d.toISOString() : null;
}

const upper = (v: unknown): string | null => {
  const s = str(v);
  return s ? s.toUpperCase() : null;
};

function severityRank(e: TenantAlertEntry): number {
  return TENANT_ALERT_SEVERITY_RANK[String(e.severity).toUpperCase()] ?? 0;
}

function typeRank(e: TenantAlertEntry): number {
  return e.type ? (TENANT_ALERT_TYPE_RANK[e.type.toUpperCase()] ?? 0) : 0;
}

function timeOf(e: TenantAlertEntry): number {
  const t = e.triggeredAt ? Date.parse(e.triggeredAt) : NaN;
  return Number.isFinite(t) ? t : -Infinity;
}

/**
 * THE precedence. Positive when `a` outranks `b`, negative when `b` does,
 * zero only for the same alert. See the header for the four steps.
 */
export function compareTenantAlerts(
  a: TenantAlertEntry,
  b: TenantAlertEntry,
): number {
  if (a.isDrill !== b.isDrill) return a.isDrill ? -1 : 1;
  const s = severityRank(a) - severityRank(b);
  if (s !== 0) return s;
  const ty = typeRank(a) - typeRank(b);
  if (ty !== 0) return ty;
  const ta = timeOf(a);
  const tb = timeOf(b);
  if (ta !== tb) return ta > tb ? 1 : -1;
  const ia = a.alertId ?? '';
  const ib = b.alertId ?? '';
  if (ia === ib) return 0;
  return ia > ib ? 1 : -1;
}

/** Highest-ranked first. A new array; the input is not touched. */
export function rankTenantAlerts(
  entries: readonly TenantAlertEntry[],
): TenantAlertEntry[] {
  return [...entries].sort((a, b) => compareTenantAlerts(b, a));
}

/** Read one stored entry. Never throws; null for anything unusable. */
export function tenantAlertEntryFromJson(item: unknown): TenantAlertEntry | null {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
  const o = item as Record<string, unknown>;
  const severity = upper(o.severity);
  if (!severity || severity === 'INACTIVE') return null;
  return {
    alertId: str(o.alertId),
    originTenantId: str(o.originTenantId),
    severity,
    type: upper(o.type),
    playlistId: str(o.playlistId),
    portraitPlaylistId: str(o.portraitPlaylistId),
    // Only the JSON literal `true` is a drill: a damaged flag reads as live.
    isDrill: o.isDrill === true,
    triggeredAt: isoOf(o.triggeredAt),
  };
}

/**
 * Tolerant reader for `emergencyDisplaced`: anything that is not an array of
 * usable entries reads as "covering nothing".
 */
export function parseCoveredTenantAlerts(value: unknown): TenantAlertEntry[] {
  if (!Array.isArray(value)) return [];
  const out: TenantAlertEntry[] = [];
  for (const item of value) {
    const e = tenantAlertEntryFromJson(item);
    if (e) out.push(e);
  }
  return out;
}

/** Is a tenant-wide alert up on these columns? (Same test as everywhere: not INACTIVE.) */
function columnsActive(row: any): boolean {
  return !!row?.emergencyStatus && row.emergencyStatus !== 'INACTIVE';
}

/** The alert on the row's own columns, as an entry (null when calm). */
export function shownEntryFromRow(row: any): TenantAlertEntry | null {
  if (!columnsActive(row)) return null;
  return {
    alertId: str(row.emergencyAlertId),
    originTenantId: str(row.emergencyOriginTenantId),
    severity: String(row.emergencyStatus).toUpperCase(),
    type: upper(row.emergencyType),
    playlistId: str(row.emergencyPlaylistId),
    portraitPlaylistId: str(row.emergencyPortraitPlaylistId),
    isDrill: row.emergencyIsDrill === true,
    triggeredAt: isoOf(row.emergencyTriggeredAt),
  };
}

/**
 * A tenant row's whole stack. Never throws. Calm columns cover nothing (see
 * FAIL-SAFE DIRECTION in the header).
 */
export function tenantStackFromRow(row: any): TenantAlertStack {
  const rev = Number.isInteger(row?.emergencyStackRev) ? (row.emergencyStackRev as number) : 0;
  const shown = shownEntryFromRow(row);
  return {
    shown,
    covered: shown ? parseCoveredTenantAlerts(row?.emergencyDisplaced) : [],
    rev,
  };
}

/** Every alert the tenant holds: the shown one first, then what it covers. */
export function stackEntries(stack: TenantAlertStack): TenantAlertEntry[] {
  return stack.shown ? [stack.shown, ...stack.covered] : [...stack.covered];
}

/** Does the tenant hold this alert, shown or covered? */
export function stackHoldsAlert(stack: TenantAlertStack, alertId: string | null): boolean {
  if (!alertId) return false;
  return stackEntries(stack).some((e) => e.alertId === alertId);
}

/** The covered entry with this id, if the tenant holds it underneath. */
export function coveredEntry(
  stack: TenantAlertStack,
  alertId: string | null,
): TenantAlertEntry | null {
  if (!alertId) return null;
  return stack.covered.find((e) => e.alertId === alertId) ?? null;
}

/** Rank `entries`, show the first, cover the rest (bounded). */
function restack(
  entries: TenantAlertEntry[],
  rev: number,
): { stack: TenantAlertStack; dropped: TenantAlertEntry[] } {
  const ranked = rankTenantAlerts(entries);
  const [shown = null, ...rest] = ranked;
  return {
    stack: { shown, covered: rest.slice(0, MAX_COVERED_TENANT_ALERTS), rev },
    dropped: rest.slice(MAX_COVERED_TENANT_ALERTS),
  };
}

const sameAlert = (a: TenantAlertEntry | null, b: TenantAlertEntry | null): boolean =>
  a === b ||
  (!!a &&
    !!b &&
    a.alertId === b.alertId &&
    a.originTenantId === b.originTenantId &&
    a.severity === b.severity &&
    a.type === b.type &&
    a.isDrill === b.isDrill &&
    a.triggeredAt === b.triggeredAt);

/**
 * The trigger's "same target" rule for tenant `tenantId` when `scopeId`
 * raises a new alert: an entry raised by `scopeId` itself is replaced. An
 * entry with no recorded origin (raised before this module) is replaced when
 * it is on the scope's own row, when it has no id either (exactly the
 * overwrite it always got), or when the scope's own row holds the same id
 * (it came down from the scope's earlier trigger); otherwise it is kept.
 */
export function sameTargetFor(
  scopeId: string,
  scopeStack: TenantAlertStack | null,
  tenantId: string,
): (e: TenantAlertEntry) => boolean {
  const scopeIds = new Set(
    scopeStack ? stackEntries(scopeStack).map((e) => e.alertId).filter((id): id is string => !!id) : [],
  );
  return (e) => {
    if (e.originTenantId) return e.originTenantId === scopeId;
    if (tenantId === scopeId) return true;
    if (!e.alertId) return true;
    return scopeIds.has(e.alertId);
  };
}

/**
 * Put `incoming` on a tenant. Entries `sameTarget` matches (and the same id
 * written twice) are replaced; the rest stay. The screens show the
 * highest-ranked of what is left. With `liveEndsDrills` (a LIVE alert) every
 * drill the tenant holds ends here, shown or covered, so none can come back
 * when the live alert clears ("live alerts always win"). With
 * `stackDisabled` the tenant holds `incoming` alone, the behaviour before
 * this module.
 */
export function placeTenantAlert(
  stack: TenantAlertStack,
  incoming: TenantAlertEntry,
  sameTarget: (e: TenantAlertEntry) => boolean,
  opts: { stackDisabled?: boolean; liveEndsDrills?: boolean } = {},
): {
  stack: TenantAlertStack;
  /** True when `incoming` is what the screens show after this write. */
  wins: boolean;
  replaced: TenantAlertEntry[];
  /** Drills a live alert ended on this tenant. */
  endedDrills: TenantAlertEntry[];
  dropped: TenantAlertEntry[];
} {
  const prior = stackEntries(stack);
  if (opts.stackDisabled) {
    return {
      stack: { shown: incoming, covered: [], rev: stack.rev },
      wins: true,
      replaced: prior.filter((e) => !(incoming.alertId && e.alertId === incoming.alertId)),
      endedDrills: [],
      dropped: [],
    };
  }
  const replaced: TenantAlertEntry[] = [];
  const endedDrills: TenantAlertEntry[] = [];
  const kept: TenantAlertEntry[] = [];
  for (const e of prior) {
    if (incoming.alertId && e.alertId === incoming.alertId) continue;
    if (sameTarget(e)) {
      replaced.push(e);
      continue;
    }
    if (opts.liveEndsDrills && e.isDrill) {
      endedDrills.push(e);
      continue;
    }
    kept.push(e);
  }
  const { stack: next, dropped } = restack([...kept, incoming], stack.rev);
  return { stack: next, wins: next.shown === incoming, replaced, endedDrills, dropped };
}

/** What an all-clear did to one tenant's screens. */
export type TenantClearChange =
  /** Nothing the clear names was on this tenant. */
  | 'none'
  /** The tenant held nothing else: its screens go back to normal content. */
  | 'released'
  /** Its screens now show another alert the tenant still holds. */
  | 'restored'
  /** The alert removed was covered; the screens keep what they show. */
  | 'unchanged';

/**
 * Take alert `alertId` out of a tenant (shown or covered). With `drillOnly`
 * (an "End Drill") only a DRILL entry with that id is removed — a live alert
 * is never ended by it. `alertId` null = the caller does not know the alert
 * (an older client, the identity kill switch): everything goes — or, with
 * `drillOnly`, every drill — which is the all-clear as it always was. An
 * entry with no id (raised before alert identity) goes with any all-clear,
 * as it always did (it is never covered: `sameTargetFor` replaces it).
 *
 * With `stackDisabled` only the alert on the screens is looked at, as before
 * this module: if the clear names it, the tenant is released and keeps
 * nothing underneath; if not, nothing changes.
 */
export function removeTenantAlert(
  stack: TenantAlertStack,
  alertId: string | null,
  opts: { drillOnly?: boolean; stackDisabled?: boolean } = {},
): {
  stack: TenantAlertStack;
  removed: TenantAlertEntry[];
  change: TenantClearChange;
} {
  const all = stackEntries(stack);
  const matches = (e: TenantAlertEntry) =>
    (alertId === null || e.alertId === null || e.alertId === alertId) &&
    (!opts.drillOnly || e.isDrill);
  if (opts.stackDisabled) {
    const shown = stack.shown;
    if (!shown || !matches(shown)) return { stack, removed: [], change: 'none' };
    return {
      stack: { shown: null, covered: [], rev: stack.rev },
      removed: [shown],
      change: 'released',
    };
  }
  const removed = all.filter(matches);
  if (removed.length === 0) return { stack, removed, change: 'none' };
  const remaining = all.filter((e) => !matches(e));
  const { stack: next } = restack(remaining, stack.rev);
  const change: TenantClearChange = !next.shown
    ? 'released'
    : sameAlert(next.shown, stack.shown)
      ? 'unchanged'
      : 'restored';
  return { stack: next, removed, change };
}

/**
 * What a tenant all-clear does to one tenant:
 *   - `released`  its screens go back to normal content (it held nothing
 *                 else — or held nothing at all, the idempotent clear);
 *   - `restored`  its screens go to the next alert it still holds;
 *   - `unchanged` the alert was covered there: the screens keep what they show;
 *   - `kept`      it does not hold the alert, but holds another: left alone
 *                 (no push, no write, no CLEAR row — EMG-01's kept school).
 */
export type TenantClearKind = 'released' | 'restored' | 'unchanged' | 'kept';

export interface TenantClearStep {
  kind: TenantClearKind;
  /** The stack as read (its `rev` and shown id are the write's compare-and-set). */
  read: TenantAlertStack;
  /** The stack to write. */
  next: TenantAlertStack;
  removed: TenantAlertEntry[];
}

/**
 * Plan a tenant all-clear across `tenantIds` from the rows as read. A tenant
 * with no row in `rows` (gone since the walk) is left out.
 */
export function planTenantClear(
  tenantIds: readonly string[],
  rows: ReadonlyMap<string, unknown>,
  alertId: string | null,
  opts: { drillOnly?: boolean; stackDisabled?: boolean } = {},
): Map<string, TenantClearStep> {
  const out = new Map<string, TenantClearStep>();
  for (const tid of tenantIds) {
    if (!rows.has(tid)) continue;
    const read = tenantStackFromRow(rows.get(tid));
    const r = removeTenantAlert(read, alertId, opts);
    if (r.change === 'none') {
      out.set(tid, {
        kind: stackEntries(read).length > 0 ? 'kept' : 'released',
        read,
        next: read,
        removed: [],
      });
      continue;
    }
    out.set(tid, { kind: r.change, read, next: r.stack, removed: r.removed });
  }
  return out;
}

/**
 * The Tenant columns a stack is written as. The shown alert's columns, or the
 * calm values, plus the covered list (null when empty). The caller adds the
 * revision.
 */
export function tenantStackColumns(stack: TenantAlertStack): {
  emergencyStatus: string;
  emergencyType: string | null;
  emergencyPlaylistId: string | null;
  emergencyPortraitPlaylistId: string | null;
  emergencyIsDrill: boolean;
  emergencyAlertId: string | null;
  emergencyTriggeredAt: Date | null;
  emergencyOriginTenantId: string | null;
  emergencyDisplaced: TenantAlertEntry[] | null;
} {
  const s = stack.shown;
  return {
    emergencyStatus: s ? s.severity : 'INACTIVE',
    emergencyType: s ? s.type : null,
    emergencyPlaylistId: s ? s.playlistId : null,
    emergencyPortraitPlaylistId: s ? s.portraitPlaylistId : null,
    emergencyIsDrill: s ? s.isDrill : false,
    emergencyAlertId: s ? s.alertId : null,
    emergencyTriggeredAt: s?.triggeredAt ? new Date(s.triggeredAt) : null,
    emergencyOriginTenantId: s ? s.originTenantId : null,
    emergencyDisplaced: s && stack.covered.length > 0 ? stack.covered.map((e) => ({ ...e })) : null,
  };
}

/** The entry as the audit rows and the operator lists describe it. */
export function describeTenantAlertEntry(e: TenantAlertEntry | null) {
  if (!e) return null;
  return {
    alertId: e.alertId,
    type: e.type,
    severity: e.severity,
    isDrill: e.isDrill,
    originTenantId: e.originTenantId,
    triggeredAt: e.triggeredAt,
  };
}

/**
 * `EMERGENCY_ALERT_STACK_DISABLED` — the owner's kill switch. `1|true|yes` =
 * one alert per tenant, the newest; anything else (or unset) = the rule
 * applies. Read on every request.
 */
export function tenantAlertStackDisabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = String(env.EMERGENCY_ALERT_STACK_DISABLED ?? '')
    .trim()
    .toLowerCase();
  return raw === '1' || raw === 'true' || raw === 'yes';
}

/**
 * Can anything outrank this alert on a tenant's screens? False for a LIVE
 * alert at the top severity and the top incident type: no alert ranks above
 * it on the three steps the manifest compares (`glassAlertSource` keeps a
 * tenant's own alert on a tie), and among equals a tenant shows the newer
 * (`compareTenantAlerts`), which a new alert is. The trigger sends such an
 * alert to every tenant at once, with no read of what an ancestor holds.
 * Derived from the two rank tables, so a change to either moves this too.
 */
export function tenantAlertCanBeOutranked(
  e: Pick<TenantAlertEntry, 'isDrill' | 'severity' | 'type'>,
): boolean {
  if (e.isDrill) return true;
  const topSeverity = Math.max(...Object.values(TENANT_ALERT_SEVERITY_RANK));
  const topType = Math.max(...Object.values(TENANT_ALERT_TYPE_RANK));
  const severity = TENANT_ALERT_SEVERITY_RANK[String(e.severity).toUpperCase()] ?? 0;
  const type = e.type ? (TENANT_ALERT_TYPE_RANK[e.type.toUpperCase()] ?? 0) : 0;
  return severity < topSeverity || type < topType;
}

/**
 * WHICH ALERT A TENANT'S SCREENS SHOW — the one rule the manifest
 * (`tenant-emergency-state.ts`) and the signed push of a trigger or an
 * all-clear (`emergency.controller.ts`) both decide by, so a push never names
 * a different alert from the manifest the screen re-reads.
 *
 * `own` is the alert on the tenant's own row; `ancestors` the alert on each
 * ancestor's row, nearest first (null where calm). The list ends where the
 * manifest's walk ends: a missing or archived ancestor, a cycle, the depth
 * bound.
 *   - own calm: the nearest ancestor's alert (district inheritance);
 *   - own up, `stackDisabled` (the owner's kill switch): own, as before;
 *   - own up: the highest-ranked ancestor alert that OUTRANKS own, ranked on
 *     live/drill, severity and type only (raise time and id are not part of
 *     the manifest read); a tie keeps own.
 * Returns -1 for own, the ancestor's index, or null when nothing is up.
 */
export function glassAlertSource(
  own: TenantAlertEntry | null,
  ancestors: ReadonlyArray<TenantAlertEntry | null>,
  opts: { stackDisabled?: boolean } = {},
): number | null {
  if (!own) {
    const i = ancestors.findIndex((a) => !!a);
    return i >= 0 ? i : null;
  }
  if (opts.stackDisabled) return -1;
  const rankOnly = (e: TenantAlertEntry): TenantAlertEntry => ({
    ...e,
    alertId: null,
    triggeredAt: null,
  });
  let best = -1;
  let bestEntry = rankOnly(own);
  ancestors.forEach((a, i) => {
    if (!a) return;
    const entry = rankOnly(a);
    if (compareTenantAlerts(entry, bestEntry) > 0) {
      best = i;
      bestEntry = entry;
    }
  });
  return best;
}
