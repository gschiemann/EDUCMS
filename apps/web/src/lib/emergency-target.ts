/**
 * Alert targeting — "all screens, a group, or single screens" (2026-10-05).
 *
 * The owner's ask: "We have no way to just target 1 screen… all screens, a
 * group, or single screens. All screens needs to be on by default and needs
 * to be easy to use."
 *
 * The API has always accepted `scopeType: 'tenant' | 'group' | 'device'`;
 * every operator surface sent only `tenant`. This module is the one place the
 * surfaces (/panic, the dashboard trigger modal, the active-alert overlay)
 * turn a chosen target into words and into the request — so "All screens"
 * can be proven to send BYTE-FOR-BYTE what was sent before this existed
 * (`emergencyTriggerBody`, pinned by its unit test).
 *
 * PURE — no React, no store, no network.
 */

export type EmergencyScopeType = 'tenant' | 'group' | 'device';

/**
 * LIVE or DRILL (2026-10-10). Every trigger surface holds this in LOCAL state
 * that starts at 'live' on EVERY open and is never persisted — a real
 * lockdown must never go out as a drill because someone left a switch on.
 */
export type EmergencyMode = 'live' | 'drill';
export const DEFAULT_EMERGENCY_MODE: EmergencyMode = 'live';

/**
 * "Practice with a drill" (Settings → Emergency) opens the trigger page set to
 * DRILL, ONCE. Before this the link opened the page in LIVE and trusted the
 * person to flip the switch: a first practice could send a real alert.
 *
 * The request is not the mode and is not kept: it is a time stamp in THIS
 * tab's session storage, taken (and removed) by the first trigger page that
 * opens within PRACTICE_HANDOFF_MS. It is never in the address, so a bookmark
 * or a shared link of the trigger page always opens in LIVE, and it cannot
 * wait in a tab and turn a later, real press into a drill. Blocked storage, a
 * new tab or a late arrival all end the same way: the page opens in LIVE.
 */
const PRACTICE_REQUEST_KEY = 'venueos.panic.practice';
export const PRACTICE_HANDOFF_MS = 60_000;

export function askForPracticeOpen(now: number = Date.now()): void {
  try {
    window.sessionStorage.setItem(PRACTICE_REQUEST_KEY, String(now));
  } catch {
    /* no storage: the page opens in LIVE, as it always did */
  }
}

/** True once, for a request made in the last minute. Always removes the request. */
export function takePracticeOpen(now: number = Date.now()): boolean {
  try {
    const raw = window.sessionStorage.getItem(PRACTICE_REQUEST_KEY);
    if (raw === null) return false;
    window.sessionStorage.removeItem(PRACTICE_REQUEST_KEY);
    const asked = Number(raw);
    return raw.trim() !== '' && Number.isFinite(asked) && asked <= now && now - asked <= PRACTICE_HANDOFF_MS;
  } catch {
    return false;
  }
}

/** Who an alert goes to. `tenant` = All screens, the default. */
export interface EmergencyTarget {
  scopeType: EmergencyScopeType;
  /** Tenant id (All screens), group id, or screen id. */
  scopeId: string;
  /** Group or screen name; null for All screens. */
  name: string | null;
  /** Screens the alert reaches (whole double-sided displays counted); null = not known yet. */
  screenCount: number | null;
}

/** One group as GET /emergency/targets reports it. */
export interface TargetGroup {
  id: string;
  name: string;
  tenantId: string;
  tenantName: string | null;
  screenCount: number;
}

/** One screen as GET /emergency/targets reports it. */
export interface TargetScreen {
  id: string;
  name: string;
  location: string | null;
  online: boolean;
  groupId: string | null;
  groupName: string | null;
  tenantId: string;
  tenantName: string | null;
  /** Screens an alert on this one reaches — 2 for either side of a double-sided display. */
  displayScreenCount: number;
}

/** GET /emergency/targets. */
export interface EmergencyTargets {
  tenantId: string | null;
  tenantName: string | null;
  allScreensCount: number;
  groups: TargetGroup[];
  screens: TargetScreen[];
}

/** One live alert as GET /emergency/active reports it. */
export interface ActiveAlert {
  /**
   * The trigger's overrideId. The tenant-wide alert carries it since EMG-01
   * (2026-11-21); null for one raised before that, and for pre-2026-10-05 rows.
   */
  alertId: string | null;
  scopeType: EmergencyScopeType;
  scopeId: string;
  targetName: string | null;
  tenantId: string;
  tenantName: string | null;
  /** Incident type ("LOCKDOWN"); null when the row predates incident types. */
  type: string | null;
  severity: string | null;
  /** 2026-10-10 — a DRILL, not a live alert. Absent on older servers = live. */
  isDrill?: boolean;
  screenCount: number;
  showingCount: number | null;
  /**
   * 2026-12-02 — of `screenCount`, how many PROVED they show this alert: an
   * accepted paint proof (PLAYER_EMERGENCY_PAINTED) stamped after the send.
   * Absent on an older server — then nothing is claimed about the glass.
   */
  confirmedCount?: number | null;
  triggeredAt: string | null;
  /**
   * Where the all-clear must be sent, when it differs from the alert's own
   * target — the server sets it if that target no longer exists (a group
   * deleted mid-alert). Absent = the alert's own scope.
   */
  clearScopeType?: EmergencyScopeType;
  clearScopeId?: string;
  /**
   * 2026-12-25 — an organisation above this one raised the alert, and only
   * they can end it (the server refuses anyone below, 403 ALERT_RAISED_ABOVE).
   * Absent = this organisation's own to end. `tenantId` is absent from an API
   * older than this page: the raiser is then named, and no way to it offered.
   */
  raisedAbove?: { tenantId?: string | null; tenantName: string | null };
}

/** The alerts this person can end; the others are listed without an end control. */
export function endableAlerts(alerts: readonly ActiveAlert[]): ActiveAlert[] {
  return alerts.filter((a) => !a.raisedAbove);
}

/**
 * The listed alerts whose entry carries the "Switch to {organisation}" button:
 * the first one of each organisation, leaving out one that has its button
 * elsewhere on the same surface. One organisation, one button.
 */
export function alertsOfferingSwitch(
  alerts: readonly ActiveAlert[],
  offeredElsewhere?: string | null,
): ReadonlySet<ActiveAlert> {
  const offered = new Set<string>(offeredElsewhere ? [offeredElsewhere] : []);
  const carriers = new Set<ActiveAlert>();
  for (const alert of alerts) {
    const raiser = alert.raisedAbove?.tenantId;
    if (!raiser || offered.has(raiser)) continue;
    offered.add(raiser);
    carriers.add(alert);
  }
  return carriers;
}

/** The scope an alert's all-clear is sent to (see `ActiveAlert.clearScopeType`). */
export function allClearScopeOf(alert: ActiveAlert): { scopeType: EmergencyScopeType; scopeId: string } {
  return alert.clearScopeType && alert.clearScopeId
    ? { scopeType: alert.clearScopeType, scopeId: alert.clearScopeId }
    : { scopeType: alert.scopeType, scopeId: alert.scopeId };
}

/** The default target: every screen of the operator's organisation. */
export function allScreensTarget(tenantId: string, screenCount: number | null = null): EmergencyTarget {
  return { scopeType: 'tenant', scopeId: tenantId, name: null, screenCount };
}

export function isAllScreens(target: EmergencyTarget | null | undefined): boolean {
  return !target || target.scopeType === 'tenant';
}

export function groupTarget(g: TargetGroup): EmergencyTarget {
  return { scopeType: 'group', scopeId: g.id, name: g.name, screenCount: g.screenCount };
}

export function screenTarget(s: TargetScreen): EmergencyTarget {
  return { scopeType: 'device', scopeId: s.id, name: s.name, screenCount: s.displayScreenCount };
}

/**
 * The exact JSON body POSTed to /emergency/trigger.
 *
 * With no `target` (or All screens) this MUST stay identical — key order
 * included — to the body every surface sent before targeting existed:
 *   { scopeType: 'tenant', scopeId: schoolId,
 *     overridePayload: { severity: 'CRITICAL', type, playlistId } }
 * `JSON.stringify` drops an undefined `playlistId`, exactly as before.
 */
export function emergencyTriggerBody(payload: {
  schoolId: string;
  type: string;
  playlistId?: string;
  target?: { scopeType: EmergencyScopeType; scopeId: string } | null;
  /**
   * A DRILL (2026-10-10). Only `true` adds `isDrill: true` to the payload;
   * absent/false leaves the body byte-for-byte the live request.
   */
  isDrill?: boolean;
}): {
  scopeType: EmergencyScopeType;
  scopeId: string;
  overridePayload: { severity: 'CRITICAL'; type: string; playlistId: string | undefined; isDrill?: true };
} {
  const scoped = payload.target && payload.target.scopeType !== 'tenant' ? payload.target : null;
  return {
    scopeType: scoped ? scoped.scopeType : 'tenant',
    scopeId: scoped ? scoped.scopeId : payload.schoolId,
    overridePayload: {
      severity: 'CRITICAL',
      type: payload.type,
      playlistId: payload.playlistId,
      ...(payload.isDrill === true ? { isDrill: true as const } : {}),
    },
  };
}

/**
 * The exact JSON body POSTed to /emergency/:overrideId/all-clear. Default: the
 * whole tenant, as before. `isDrill: true` (2026-10-10, "live alerts always
 * win") is the "End Drill" intent: the server then ends drill state only —
 * never a live alert, even one that replaced the drill a moment ago. Absent
 * on every live all-clear, so that body is byte-for-byte what it was.
 */
export function emergencyAllClearBody(payload: {
  schoolId: string;
  scopeType?: EmergencyScopeType;
  scopeId?: string;
  isDrill?: boolean;
}): { scopeType: EmergencyScopeType; scopeId: string; isDrill?: true } {
  const drill = payload.isDrill === true ? { isDrill: true as const } : {};
  if (payload.scopeType && payload.scopeType !== 'tenant' && payload.scopeId) {
    return { scopeType: payload.scopeType, scopeId: payload.scopeId, ...drill };
  }
  return { scopeType: 'tenant', scopeId: payload.schoolId, ...drill };
}

/** Case- and accent-insensitive "does `query` occur in any of these fields". */
function matches(query: string, ...fields: Array<string | null | undefined>): boolean {
  const q = fold(query);
  if (!q) return true;
  return fields.some((f) => !!f && fold(f).includes(q));
}

function fold(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim();
}

/** Narrow the picker's two lists to a search query (name, location, group, school). */
export function filterTargets(
  targets: Pick<EmergencyTargets, 'groups' | 'screens'> | null | undefined,
  query: string,
): { groups: TargetGroup[]; screens: TargetScreen[] } {
  const groups = targets?.groups ?? [];
  const screens = targets?.screens ?? [];
  return {
    groups: groups.filter((g) => matches(query, g.name, g.tenantName)),
    screens: screens.filter((s) => matches(query, s.name, s.location, s.groupName, s.tenantName)),
  };
}

/** next-intl's translator, narrowed to what this module needs. */
export type Translate = (key: string, values?: Record<string, string | number>) => string;

/**
 * A group's display name: "Gym group". A group the operator already called
 * "… group" is not doubled ("Gym Group", not "Gym Group group").
 */
export function groupDisplayName(t: Translate, name: string): string {
  return /\bgroup\s*$/i.test(name.trim()) ? name.trim() : t('emergency.target.groupName', { name });
}

/** "Raised by {organization}. Only they can end it." */
export function raisedAboveLine(t: Translate, organization: string | null | undefined): string {
  return organization
    ? t('emergency.target.raisedAbove', { organization })
    : t('emergency.target.raisedAboveUnnamed');
}

/** The target's name as an operator reads it — no count. */
export function targetName(t: Translate, target: EmergencyTarget): string {
  if (isAllScreens(target)) return t('emergency.target.allScreens');
  const name = target.name ?? '';
  return target.scopeType === 'group' ? groupDisplayName(t, name) : name;
}

/**
 * The confirmation, in plain words:
 *   "Lockdown on all 24 screens" · "Lockdown on 1 screen — Lobby"
 *   "Lockdown on 6 screens — Gym group"
 */
export function targetSummary(t: Translate, typeName: string, target: EmergencyTarget): string {
  if (isAllScreens(target)) {
    return target.screenCount == null
      ? t('emergency.target.summaryAllUnknown', { type: typeName })
      : t('emergency.target.summaryAll', { type: typeName, count: target.screenCount });
  }
  return t('emergency.target.summaryOne', {
    type: typeName,
    count: target.screenCount ?? 1,
    name: targetName(t, target),
  });
}

/** The short label on the "Send to" control: "All screens (24)" / "Gym group · 6 screens". */
export function targetChipLabel(t: Translate, target: EmergencyTarget): string {
  if (isAllScreens(target)) {
    return target.screenCount == null
      ? t('emergency.target.allScreens')
      : t('emergency.target.allScreensCount', { count: target.screenCount });
  }
  return t('emergency.target.chipOne', {
    name: targetName(t, target),
    count: target.screenCount ?? 1,
  });
}

/**
 * An active alert, listed: "Lockdown — Gym group, 6 screens" /
 * "Lockdown — all 24 screens".
 *
 * EMG-01 review round 3 — `nameLocation`: a district admin's list can hold
 * more than one tenant-wide alert (the district's, and a school's own that
 * the district's all-clear leaves alone). Two "Lockdown — all screens"
 * entries cannot be told apart, so the caller asks for the location's name
 * then: "Lockdown — Lincoln High, 24 screens" (the same words a group entry
 * uses). With a single tenant-wide entry the label is exactly as before.
 *
 * 2026-12-25 — `homeTenantId`: the reader's own organisation. An alert that
 * belongs to another one (a school's, read from its district) always carries
 * that organisation's name, also when it is the only one listed: "Lockdown —
 * Lincoln High, 24 screens", "Lockdown — Gym group (Lincoln High), 6 screens".
 * One raised above keeps its words: "Raised by ..." stands beside it.
 */
export function activeAlertLabel(
  t: Translate,
  typeName: string,
  alert: ActiveAlert,
  opts: { nameLocation?: boolean; homeTenantId?: string | null } = {},
): string {
  const elsewhere = !!opts.homeTenantId && !alert.raisedAbove && alert.tenantId !== opts.homeTenantId;
  const location = alert.targetName ?? alert.tenantName;
  const at = elsewhere && alert.tenantName ? ` (${alert.tenantName})` : '';
  const label =
    alert.scopeType === 'tenant'
      ? (opts.nameLocation || elsewhere) && location
        ? t('emergency.target.activeOne', { type: typeName, name: location, count: alert.screenCount })
        : t('emergency.target.activeAll', { type: typeName, count: alert.screenCount })
      : t('emergency.target.activeOne', {
          type: typeName,
          name:
            (alert.scopeType === 'group'
              ? alert.targetName
                ? groupDisplayName(t, alert.targetName)
                : t('emergency.target.deletedGroup')
              : alert.targetName ?? t('emergency.target.unnamedScreen')) + at,
          count: alert.screenCount,
        });
  // A drill is named as one everywhere it is listed: "Drill: Lockdown — …".
  return alert.isDrill === true ? t('emergency.drill.alertPrefix', { label }) : label;
}

/**
 * EMG-01 review round 3 — true when a list holds more than one tenant-wide
 * alert, so each must be labelled with its location (`activeAlertLabel`).
 */
export function listsSeveralTenantAlerts(alerts: readonly ActiveAlert[]): boolean {
  let n = 0;
  for (const a of alerts) if (a.scopeType === 'tenant' && ++n > 1) return true;
  return false;
}

/** True when every live alert is a drill (the dashboard overlay turns indigo, not red). */
export function allAlertsAreDrills(alerts: readonly ActiveAlert[]): boolean {
  return alerts.length > 0 && alerts.every((a) => a.isDrill === true);
}

/**
 * Does GET /tenants say an alert is on for this organisation's screens?
 * `null`: the server could not read all of it (`emergencyStateUnknown`) and
 * what it did read is calm. That is not "no": keep what was last known.
 */
export function tenantAlertOn(tenant: {
  emergencyStatus?: string | null;
  emergencyScopedAlertActive?: boolean;
  emergencyStateUnknown?: boolean;
}): boolean | null {
  if (tenant.emergencyStatus && tenant.emergencyStatus !== 'INACTIVE') return true;
  if (tenant.emergencyScopedAlertActive === true) return true;
  return tenant.emergencyStateUnknown === true ? null : false;
}

/** The panic/modal type id ("lockdown") for an API incident type ("LOCKDOWN"), or null. */
export function typeIdOf(apiType: string | null | undefined): string | null {
  const v = String(apiType ?? '').trim().toLowerCase();
  return ['hold', 'secure', 'lockdown', 'evacuate', 'weather', 'medical'].includes(v) ? v : null;
}

/**
 * Is `alert` the one a trigger just created? Scoped alerts match by id; the
 * tenant-wide alert by being the tenant-wide entry for the same tenant. Since
 * EMG-01 (2026-11-21) that entry carries the alert's id too, but it is null
 * for an alert raised before then, and matching by scope keeps showing the
 * sender the alert now on that tenant's screens — the safe direction here
 * (this only decides what the sender sees, never what is cleared).
 */
export function isSameAlert(
  alert: ActiveAlert,
  fired: { overrideId?: string | null; target: EmergencyTarget },
): boolean {
  if (isAllScreens(fired.target)) {
    return alert.scopeType === 'tenant' && alert.scopeId === fired.target.scopeId;
  }
  return !!fired.overrideId && alert.alertId === fired.overrideId;
}
