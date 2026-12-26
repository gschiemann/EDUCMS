/**
 * CustomerAlertEmailsService — screen-problem + emergency-record EMAILS to a
 * customer's admins (2026-10-23).
 *
 * Until now a screen problem reached a customer only as an in-app bell row;
 * only the platform owner got email. This sends:
 *
 *   a. OFFLINE — a screen silent ≥ 15 min (confirmed on two consecutive scans
 *      of the EXISTING offline detector — `NotificationsService.scanOfflineScreens`
 *      hands us the rows it already read; there is no second detector). One
 *      email per location per scan, so a site-wide drop is ONE email listing
 *      the screens. "Back online" only for screens we emailed about, after the
 *      recovery has held 5 min.
 *   b. NO_CONTENT — pinging, content assigned, a player that posts render
 *      proof, and the render-trust grade says no picture / "Content
 *      unavailable" for ≥ 20 min on two consecutive scans. Recovery note when
 *      content proof has held 5 min.
 *   c. EMERGENCY / ALL_CLEAR — a record copy, queued AFTER the emergency
 *      action committed (`recordEmergency`, synchronous, returns void, never
 *      throws): it can neither delay nor fail the trigger / all-clear.
 *
 * FALSE POSITIVES ARE THE FAILURE MODE (owner, binding). Every rule that
 * keeps an email from going out lives in customer-alert-policy.ts with a test;
 * this file only gathers the facts and applies them:
 *   - MODE: `CUSTOMER_ALERT_EMAILS_MODE` shadow (default) | on | off — in
 *     shadow everything is computed and the would-be email goes ONLY to
 *     PLATFORM_ALERT_EMAILS. `CUSTOMER_ALERT_EMAILS_DISABLED=1` = hard off.
 *   - intended downtime, maintenance, unused / unpaired screens → defer;
 *   - API restart (15 min), a degraded platform, a platform-wide incident →
 *     defer (and ONE platform alert to the owner for the incident — which the
 *     restart quiet does NOT hold back: inside it, the incident check still
 *     runs, owner-only);
 *   - flapping → at most one problem email per screen per 6 h;
 *   - per organisation: 6 emails per rolling hour, then one digest.
 *
 * Runs inside the offline scanner's tick, which is leader-leased
 * (LEASE.OFFLINE_SCREEN_SCAN), so exactly one replica decides. Incident state
 * is in Postgres (`screen_alert_incidents`) so a restart neither re-sends nor
 * forgets; the two-scan confirmation is in memory on purpose — a restart
 * starts it again, which can only delay an email, never add one.
 */
import { Injectable, Logger, Optional } from '@nestjs/common';
import { AppRole } from '@cms/database';
import { PrismaService } from '../../prisma/prisma.service';
import { EmailService } from '../../email/email.service';
import { PlatformAlertMailer } from '../../email/platform-alert-mailer.service';
import { degradedPlatformComponents } from '../../health/platform-degradation';
import { unitLastAliveAt } from '../../screens/screen-faces';
import { ScreenWedgeDetectorCron } from '../../screens/screen-wedge-detector.cron';
import { DISPLAY_AUDIT_ACTIONS } from '../../display/display.service';
import type { OfflineScanResult, OfflineSnapshotScreen } from '../notifications.service';
import {
  ALERT_RULES,
  ConsecutiveScans,
  effectivePowerCommand,
  intendedDowntime,
  dailyPatternReason,
  isFlapping,
  lastPowerCommandOf,
  missedOnTime,
  noContentVerdict,
  orgHourlyLimit,
  platformClusterAround,
  platformGate,
  repairCandidate,
  repairRecovered,
  sharedCredentialEvent,
  sharedProofStall,
  resolveAlertMode,
  type AlertMode,
  type ProblemEvent,
  type ProblemKind,
  type ScreenFacts,
} from './customer-alert-policy';
import {
  alertLocaleOf,
  renderDigestEmail,
  renderEmergencyEmail,
  renderScreenUnpairedEmail,
  renderScreenAlertEmail,
  type AlertLocale,
  type RenderedEmail,
  type ScreenAlertItem,
  type ScreenItemKind,
} from './customer-alert-copy';
import { gradeScreenRow } from './render-trust-grade';
import { alertZoneForLocation, alertZoneForScreen, SCREEN_CLOCK_SELECT, type ScreenClockRow } from './alert-time';
import { otaWindowOf, windowsForScreen, type DisplayScheduleRowLike } from './schedule-windows';
// 2026-11-01 — the synthetic emergency drill (apps/api/src/emergency/drill/):
// its own alerts get no customer record copy, and a problem that begins while
// it has a bench screen's glass is deferred (`synthetic-drill`).
import { isRunnerMintedDrillId } from '../../emergency/drill/synthetic-drill.registry';
import {
  DRILL_RESULT_ACTION,
  DRILL_STARTED_ACTION,
  DRILL_TIMING,
  drillWindowsByPane,
} from '../../emergency/drill/synthetic-drill.policy';

const MIN = 60_000;
/** Ledger kinds that mean "rebooting / updating right now" (screens/events/screen-events.ts). */
const MAINTENANCE_LEDGER_KINDS = ['app-relaunch', 'ota-download', 'ota-install', 'ota-installed', 'ota-needs-tap'];
const ADMIN_ROLES = [AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN] as string[];
/**
 * Most screens one email reads the clocks of (2026-11-23). A location whose
 * screens fall outside the read states its own zone instead — the same zone
 * as its screens unless one of them carries its own override.
 */
const CLOCK_SCREEN_MAX = 1_000;
/** Trigger copies whose clocks the matching all-clear copy reuses (the oldest is forgotten first). */
const ALERT_CLOCK_MEMO_MAX = 500;

export interface TenantMeta {
  id: string;
  name: string;
  slug: string;
  parentId: string | null;
  archivedAt: Date | null;
  otaWindowStart: string | null;
  otaWindowEnd: string | null;
  otaWindowTimezone: string | null;
  /** The location's own time zone (IANA), for the clock times emails state. */
  timezone?: string | null;
  /**
   * The location's coordinates (2026-11-23): with no setting, its zone is the
   * zone at its address — exactly what its screens' manifests use.
   */
  latitude?: number | null;
  longitude?: number | null;
}

interface Recipient {
  id: string;
  email: string;
  tenantId: string;
  locale: AlertLocale;
  homeSlug: string;
}

interface IncidentRow {
  id: string;
  screenId: string;
  tenantId: string;
  kind: string;
  open: boolean;
  state: string;
  reason?: string | null;
  emailedMode: string | null;
  screenName: string;
  startedAt: Date;
  recoveringSince: Date | null;
  lastEmailedAt: Date | null;
}

/** A problem we decided to act on this tick. */
interface NewProblem {
  screenId: string;
  tenantId: string;
  screenName: string;
  kind: ProblemKind;
  startedAtMs: number;
  contentUnavailable?: boolean;
  /** OFFLINE that began at its on/off schedule's switch-on (`missedOnTime`): `startedAtMs` is that moment. */
  missedOnTime?: { onAtMs: number; timeZone: string };
}

/** The on/off schedule columns every rule reads (the tenant too: a row governs its own tenant's screens only). */
const SCHEDULE_SELECT = {
  id: true,
  tenantId: true,
  screenId: true,
  screenGroupId: true,
  daysOfWeek: true,
  onTime: true,
  offTime: true,
  timezone: true,
  isActive: true,
} as const;
type ScheduleRow = DisplayScheduleRowLike & { tenantId: string };

/** The rows that govern one screen, from a batch spanning several tenants. */
function schedulesForScreen(
  rows: readonly ScheduleRow[],
  screen: { id: string; tenantId: string | null; faceOfScreenId?: string | null },
): ScheduleRow[] {
  return rows.filter(
    (s) => s.tenantId === screen.tenantId && (!s.screenId || s.screenId === screen.id || s.screenId === screen.faceOfScreenId),
  );
}

export interface CustomerAlertTickResult {
  mode: AlertMode;
  gate?: string;
  /**
   * 2026-10-24 — what this scan SAW before any rule decided anything, so the
   * offline scanner's 15-minute summary can show the worker judging screens
   * even when nothing is sent. Until then every skip was silent (the worker
   * logs only opened / held / silenced / recovered / sent), and a day with no
   * qualifying screen looked exactly like a dead pipeline.
   *   offlineDue    — silent 15 min – 6 h, no open incident (due by age;
   *                   before the two-scan confirmation and the defer rules);
   *   offlineTooOld — silent longer than OFFLINE_MAX_AGE_MS: the long-dead
   *                   tail, never emailed by design.
   */
  offlineDue: number;
  offlineTooOld: number;
  /**
   * 2026-10-25 — of `offlineDue`, the screens whose problem started when
   * their on/off schedule switched them on and they did not check in
   * ("didn't come back on at 7:00").
   */
  offlineMissedOnTime: number;
  offlineCandidates: number;
  noContentCandidates: number;
  /** 2026-11-09 — screens whose re-pair state is confirmed due this scan (before the defer rules). */
  repairCandidates: number;
  deferred: Record<string, number>;
  opened: number;
  silenced: number;
  held: number;
  recovered: number;
  sends: number;
  platformIncident: boolean;
}

/** A screen unpaired from its own on-screen menu (2026-12-05, screens/device-unpair-notice.ts). */
export interface ScreenUnpairedRecordInput {
  /** The location the screen belonged to before the unpair. */
  tenantId: string;
  screenId: string;
  screenName: string | null;
  atMs: number;
}

export interface EmergencyRecordInput {
  event: 'TRIGGERED' | 'CLEARED';
  overrideId: string;
  alertType?: string | null;
  isDrill: boolean;
  /** Every tenant the alert reached (a district alert: the district + its schools). */
  tenantIds: string[];
  screenCount?: number;
  /**
   * When the action happened (2026-11-23). `recordEmergency` stamps it at
   * the call — right after the action committed — so the email states the
   * alert's moment, not the moment the mail left after its reads.
   */
  atMs?: number;
}

@Injectable()
export class CustomerAlertEmailsService {
  private readonly logger = new Logger(CustomerAlertEmailsService.name);

  /** Offline ≥ 15 min, consecutive scans. */
  private readonly offlineDue = new ConsecutiveScans();
  /** Any no-content signal, consecutive scans (its `since` times "Content unavailable"). */
  private readonly noContentSeen = new ConsecutiveScans();
  /** No content ≥ 20 min, consecutive scans. */
  private readonly noContentDue = new ConsecutiveScans();
  /** REPAIR_REQUIRED (2026-11-09): due by age, seen on this many consecutive scans. */
  private readonly repairDue = new ConsecutiveScans();
  /** Tenants the cohort pass called a site-wide drop, and when. */
  private readonly infraAt = new Map<string, number>();
  private platformQuietUntil = 0;
  /** The previous scan ran owner-only inside the restart quiet (its counts must not reach customers). */
  private countedInRestartQuiet = false;
  private lastPlatformAlertAt = 0;
  private fleetCache: { at: number; n: number } | null = null;
  private lastPruneAt = 0;
  private readonly emergencySeen = new Map<string, number>();
  /** overrideId → per location, the zones its reached screens showed when the trigger copy read them. */
  private readonly alertClocks = new Map<string, Map<string, Array<string | null>>>();
  private lastNotConfiguredLog = 0;

  /** Clock + uptime seams for tests. */
  now: () => number = () => Date.now();
  uptimeMs: () => number = () => process.uptime() * 1000;

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly email?: EmailService,
    @Optional() private readonly platformMailer?: PlatformAlertMailer,
  ) {}

  /**
   * Which optional collaborators resolved (2026-10-24). Both are `@Optional`,
   * so a provider that failed to resolve would turn every send into a silent
   * no-op; the offline scanner states this once, on its first scan.
   */
  wiring(): { customerMailer: boolean; ownerMailer: boolean } {
    return { customerMailer: !!this.email, ownerMailer: !!this.platformMailer };
  }

  // ═════════════════════════════════════════════════════════════════════
  // Emergency record copy — FIRE AND FORGET
  // ═════════════════════════════════════════════════════════════════════

  /**
   * Queue the record copy of an emergency trigger / all-clear. Called by the
   * emergency controller AFTER the action's writes, audit rows and dispatch.
   * Synchronous, returns nothing, never throws: the work starts on a later
   * turn of the event loop and every failure inside it is swallowed.
   */
  recordEmergency(input: EmergencyRecordInput): void {
    try {
      // The synthetic drill's own alerts (2026-11-01): skipped ONLY when the
      // trigger itself says drill AND this process's drill runner minted the
      // id moments ago. A live alert, an operator's drill, or any id that
      // merely looks like a runner id always gets its copy.
      if (input.isDrill === true && isRunnerMintedDrillId(input.overrideId)) return;
      if (resolveAlertMode() === 'off') return;
      const key = `${input.overrideId}:${input.event}`;
      const now = Date.now();
      if (this.emergencySeen.has(key)) return;
      if (this.emergencySeen.size > 1_000) this.emergencySeen.clear();
      this.emergencySeen.set(key, now);
      const stamped: EmergencyRecordInput = { ...input, atMs: input.atMs ?? this.now() };
      setImmediate(() => {
        this.sendEmergencyRecord(stamped).catch((e) =>
          this.logger.warn(`[alert-email] emergency record copy failed: ${(e as Error)?.message ?? e}`),
        );
      });
    } catch {
      /* never let bookkeeping touch the emergency path */
    }
  }

  /**
   * Queue the record copy of a screen unpaired AT THE SCREEN (2026-12-05).
   * Called after the unpair committed. Synchronous, returns nothing, never
   * throws; follows the same mode as every customer alert email (shadow by
   * default: the would-be email goes to the platform owner only). One copy per
   * screen per unpair stamp.
   */
  recordScreenUnpaired(input: ScreenUnpairedRecordInput): void {
    try {
      if (resolveAlertMode() === 'off' || !input.tenantId) return;
      const key = `unpair:${input.screenId}:${input.atMs}`;
      if (this.emergencySeen.has(key)) return;
      if (this.emergencySeen.size > 1_000) this.emergencySeen.clear();
      this.emergencySeen.set(key, Date.now());
      setImmediate(() => {
        this.sendScreenUnpairedRecord(input).catch((e) =>
          this.logger.warn(`[alert-email] screen-unpaired copy failed: ${(e as Error)?.message ?? e}`),
        );
      });
    } catch {
      /* never let bookkeeping touch the unpair */
    }
  }

  /** The body of `recordScreenUnpaired` (exported for tests). */
  async sendScreenUnpairedRecord(input: ScreenUnpairedRecordInput): Promise<number> {
    const mode = resolveAlertMode();
    if (mode === 'off' || !input.tenantId) return 0;
    const tenants = await this.loadTenants([input.tenantId]);
    const t = tenants.get(input.tenantId);
    if (!t || t.archivedAt) return 0;
    const orgId = this.rootOf(input.tenantId, tenants);
    const at = new Date(input.atMs);
    const zone = alertZoneForLocation(input.tenantId, tenants);
    const sent = await this.deliver({
      orgId,
      tenants,
      tenantIds: [input.tenantId],
      kind: 'SCREEN_UNPAIRED',
      mode,
      itemCount: 1,
      render: (locale, covered, r) => {
        if (!covered.includes(input.tenantId)) return null;
        return renderScreenUnpairedEmail(
          locale,
          { screenName: input.screenName, locationName: t.name ?? '—', at, zone },
          { screensUrl: this.url(`/${t.slug ?? r.homeSlug}/screens`), manageUrl: this.manageUrl(r) },
        );
      },
    });
    return sent ? 1 : 0;
  }

  /** The body of `recordEmergency` (exported for tests; never call it from the emergency path). */
  async sendEmergencyRecord(input: EmergencyRecordInput): Promise<number> {
    const mode = resolveAlertMode();
    if (mode === 'off' || input.tenantIds.length === 0) return 0;
    const tenants = await this.loadTenants(input.tenantIds);
    const byOrg = new Map<string, string[]>();
    for (const id of input.tenantIds) {
      const t = tenants.get(id);
      if (!t || t.archivedAt) continue;
      const org = this.rootOf(id, tenants);
      byOrg.set(org, [...(byOrg.get(org) ?? []), id]);
    }
    const at = new Date(input.atMs ?? this.now());
    const clocks = await this.emergencyClockZones(input, tenants);
    let sends = 0;
    for (const [orgId, ids] of byOrg) {
      const sent = await this.deliver({
        orgId,
        tenants,
        tenantIds: ids,
        kind: input.event === 'TRIGGERED' ? 'EMERGENCY' : 'ALL_CLEAR',
        mode,
        itemCount: ids.length,
        render: (locale, covered, r) => {
          // A recipient sees the locations they administer, the alert's own
          // target first (the district, for a district alert).
          const mine = ids.filter((id) => covered.includes(id));
          const nameOf = (id: string) => tenants.get(id)?.name ?? '—';
          const names = mine.map(nameOf);
          if (names.length === 0) return null;
          return renderEmergencyEmail(
            locale,
            {
              event: input.event,
              alertType: input.alertType,
              isDrill: input.isDrill,
              locationNames: names,
              screenCount: ids.length === 1 ? input.screenCount : undefined,
              at,
              // The time as the reached screens' clocks show it, location by
              // location, in the same order as the names.
              clocks: mine.flatMap((id) =>
                (clocks.get(id) ?? [alertZoneForLocation(id, tenants)]).map((zone) => ({ name: nameOf(id), zone })),
              ),
            },
            // /panic lists every active alert the reader may end, a school's
            // own included for the district; the district's dashboard shows
            // nothing while only a school is in alert. It names no location,
            // so it follows the reader's own sign-in.
            { emergencyUrl: this.url('/panic'), manageUrl: this.manageUrl(r) },
          );
        },
      });
      if (sent) sends++;
    }
    return sends;
  }

  /**
   * The zones the alert's screens show, per location (2026-11-23). Never
   * throws; every location gets at least one zone (null = UTC, labelled).
   *
   *   TRIGGERED — the screens the alert took over. A group or one-screen
   *     alert writes one `screen_emergency_overrides` row per screen it
   *     reached, with `alertId` = the alert's id (newest wins, so the row
   *     shows it), committed before the controller queues this copy; so
   *     does a school-wide alert where location-based emergency content is
   *     on. Elsewhere a school-wide alert reaches every screen of the
   *     location through the location's own row, so a location in the alert
   *     with no row of its own has its screens read instead. Read-only and
   *     bounded; each screen's zone is exactly its manifest's
   *     (`alertZoneForScreen`). The answer is kept for the all-clear copy.
   *   CLEARED — the all-clear deleted those rows, so the zones the trigger's
   *     copy read, when this process sent it; else each location's own.
   *
   * A location the reads did not reach (no screens, a failed read, past the
   * cap) states its own zone (`alertZoneForLocation`).
   */
  private async emergencyClockZones(
    input: EmergencyRecordInput,
    tenants: Map<string, TenantMeta>,
  ): Promise<Map<string, Array<string | null>>> {
    const read = new Map<string, Array<string | null>>();
    const collect = (zones: { byScreen: Map<string, string | null>; tenantOf: Map<string, string> }) => {
      for (const [screenId, zone] of zones.byScreen) {
        const tenantId = zones.tenantOf.get(screenId);
        if (!tenantId) continue;
        const list = read.get(tenantId) ?? [];
        if (!list.includes(zone)) list.push(zone);
        read.set(tenantId, list);
      }
    };
    if (input.event === 'CLEARED') {
      const memo = this.alertClocks.get(input.overrideId);
      this.alertClocks.delete(input.overrideId);
      for (const [id, zones] of memo ?? []) read.set(id, zones);
    } else {
      try {
        const rows = (await this.prisma.client.screenEmergencyOverride.findMany({
          where: { tenantId: { in: input.tenantIds }, alertId: input.overrideId },
          select: { screenId: true, tenantId: true },
          take: CLOCK_SCREEN_MAX,
        })) as Array<{ screenId: string; tenantId: string }>;
        collect(await this.screenClockZones(rows.map((r) => r.screenId), input.tenantIds, tenants));
        // A school-wide alert with no per-screen rows at a location: every
        // screen there is showing it.
        const withRows = new Set(rows.map((r) => r.tenantId));
        const wholeLocations = input.tenantIds.filter((id) => !withRows.has(id));
        if (wholeLocations.length > 0) collect(await this.locationScreenClockZones(wholeLocations, tenants));
      } catch (e) {
        // Whatever was read before the failure stands; every other location
        // states its own zone.
        this.logger.warn(`[alert-email] reached-screen clocks unavailable, stating each location's zone: ${(e as Error)?.message ?? e}`);
      }
    }
    const out = new Map<string, Array<string | null>>();
    for (const id of input.tenantIds) {
      const own = alertZoneForLocation(id, tenants);
      const zones = read.get(id);
      if (!zones || zones.length === 0) {
        out.set(id, [own]);
        continue;
      }
      // The location's own zone first, a zone over UTC, then by name: the
      // order is the same on every send.
      const rank = (z: string | null) => (z === own ? 0 : z === null ? 2 : 1);
      out.set(id, [...zones].sort((a, b) => rank(a) - rank(b) || String(a).localeCompare(String(b))));
    }
    if (input.event === 'TRIGGERED') {
      if (this.alertClocks.size >= ALERT_CLOCK_MEMO_MAX) {
        const oldest = this.alertClocks.keys().next().value;
        if (oldest !== undefined) this.alertClocks.delete(oldest);
      }
      this.alertClocks.set(input.overrideId, out);
    }
    return out;
  }

  /**
   * Each screen's clock zone (`alertZoneForScreen`), from one bounded read
   * constrained to the tenants the email is about. Throws only when the read
   * does; callers fall back to the location's zone.
   */
  private async screenClockZones(
    screenIds: readonly string[],
    tenantIds: readonly string[],
    tenants: Map<string, TenantMeta>,
  ): Promise<{ byScreen: Map<string, string | null>; tenantOf: Map<string, string> }> {
    const ids = [...new Set(screenIds)].filter(Boolean).slice(0, CLOCK_SCREEN_MAX);
    const scope = [...new Set(tenantIds)].filter(Boolean);
    if (ids.length === 0 || scope.length === 0) return this.clockZonesOf([], tenants);
    const rows = (await this.prisma.client.screen.findMany({
      where: { id: { in: ids }, tenantId: { in: scope } },
      select: SCREEN_CLOCK_SELECT,
      take: CLOCK_SCREEN_MAX,
    })) as ScreenClockRow[];
    return this.clockZonesOf(rows, tenants);
  }

  /**
   * The clock zones of every screen at these locations (a school-wide
   * alert), from one read bounded by `CLOCK_SCREEN_MAX`. Throws only when
   * the read does.
   */
  private async locationScreenClockZones(
    tenantIds: readonly string[],
    tenants: Map<string, TenantMeta>,
  ): Promise<{ byScreen: Map<string, string | null>; tenantOf: Map<string, string> }> {
    const scope = [...new Set(tenantIds)].filter(Boolean);
    if (scope.length === 0) return this.clockZonesOf([], tenants);
    const rows = (await this.prisma.client.screen.findMany({
      where: { tenantId: { in: scope } },
      select: SCREEN_CLOCK_SELECT,
      take: CLOCK_SCREEN_MAX,
    })) as ScreenClockRow[];
    return this.clockZonesOf(rows, tenants);
  }

  private clockZonesOf(
    rows: readonly ScreenClockRow[],
    tenants: Map<string, TenantMeta>,
  ): { byScreen: Map<string, string | null>; tenantOf: Map<string, string> } {
    const byScreen = new Map<string, string | null>();
    const tenantOf = new Map<string, string>();
    for (const row of rows) {
      if (!row.tenantId) continue;
      byScreen.set(row.id, alertZoneForScreen(row, tenants));
      tenantOf.set(row.id, row.tenantId);
    }
    return { byScreen, tenantOf };
  }

  // ═════════════════════════════════════════════════════════════════════
  // Screen problems — rides the offline scanner's leader-leased tick
  // ═════════════════════════════════════════════════════════════════════

  async onOfflineScan(scan: OfflineScanResult): Promise<CustomerAlertTickResult> {
    const mode = resolveAlertMode();
    const now = this.now();
    const result: CustomerAlertTickResult = {
      mode,
      offlineDue: 0,
      offlineTooOld: 0,
      offlineMissedOnTime: 0,
      offlineCandidates: 0,
      noContentCandidates: 0,
      repairCandidates: 0,
      deferred: {},
      opened: 0,
      silenced: 0,
      held: 0,
      recovered: 0,
      sends: 0,
      platformIncident: false,
    };
    if (mode === 'off' || !scan.offline) return result;
    const defer = (reason: string) => {
      result.deferred[reason] = (result.deferred[reason] ?? 0) + 1;
    };

    for (const id of scan.infraEventTenantIds ?? []) this.infraAt.set(id, now);
    for (const [id, at] of this.infraAt) if (now - at > 2 * 60 * MIN) this.infraAt.delete(id);

    // A BACK FACE is offline only when its UNIT is (2026-11-02): its own page
    // ping can stop while the unit is up. Judge it from the unit's liveness
    // (own ping, or the front face's ping / native heartbeat); a unit that is
    // alive is not offline — if the face shows nothing that is a NO_CONTENT
    // problem, found below. A read that failed drops the faces (silence).
    const rawSnapshot = scan.offline.filter(
      (s): s is OfflineSnapshotScreen & { tenantId: string; lastPingAt: Date } => !!s.tenantId && !!s.lastPingAt,
    );
    const unitAlive = await this.unitAliveFor(rawSnapshot);
    const snapshot: Array<OfflineSnapshotScreen & { tenantId: string; lastPingAt: Date }> = [];
    for (const s of rawSnapshot) {
      if (!s.faceOfScreenId) {
        snapshot.push(s);
        continue;
      }
      const alive = unitAlive?.get(s.id);
      if (!alive) continue;
      if (now - alive.getTime() <= ALERT_RULES.PING_FRESH_MS) continue;
      snapshot.push({ ...s, lastPingAt: alive });
    }
    const offlineById = new Map(snapshot.map((s) => [s.id, s]));

    const incidents = await this.loadTrackedIncidents();
    const open = (kind: ProblemKind) =>
      new Map(incidents.filter((i) => i.open && i.kind === kind).map((i) => [i.screenId, i]));
    // A SILENT row recording the screen's usual nightly dark spell is NOT a
    // reason to stop looking: it is judged again every scan, so a screen that
    // does not come back is emailed once it is 60 minutes past its learned
    // return (2026-11-01). Every other open row still means "already handled".
    const isPatternRow = (i: { state: string; reason?: string | null }) =>
      i.state === 'SILENT' && (i.reason === 'daily-pattern' || (i.reason ?? '').startsWith('daily-pattern:'));
    const patternRows = new Map(incidents.filter((i) => i.open && i.kind === 'OFFLINE' && isPatternRow(i)).map((i) => [i.screenId, i]));
    const openOffline = new Map([...open('OFFLINE')].filter(([id]) => !patternRows.has(id)));
    const maxAgeOf = (id: string) =>
      patternRows.has(id) ? ALERT_RULES.DAILY_DARK_MAX_MS + ALERT_RULES.DAILY_DARK_RETURN_SLACK_MS : ALERT_RULES.OFFLINE_MAX_AGE_MS;
    const openNoContent = open('NO_CONTENT');
    const openRepair = open('REPAIR_REQUIRED');

    // ── When each offline screen's problem STARTED (2026-10-25) ──
    // Its last check-in — unless it went dark while its on/off schedule had it
    // off and has not checked in since the schedule switched it on again
    // (`missedOnTime`): then the switch-on moment. Without this, a screen that
    // died at 1 AM on a Saturday was "meant to be off" all weekend and too
    // old to email by Monday's switch-on. Everything below (15 min due, the
    // 6-hour cap, two scans, stragglers, the platform cluster) reads this
    // start instead of the last check-in; nothing else changes.
    const silentLongEnough = (s: { id: string; lastPingAt: Date }) =>
      now - s.lastPingAt.getTime() >= ALERT_RULES.OFFLINE_DUE_MS && !openOffline.has(s.id);
    const onOff = await this.onOffSchedulesFor(snapshot.filter(silentLongEnough).map((s) => s.tenantId));
    const missedById = new Map<string, NonNullable<NewProblem['missedOnTime']>>();
    if (onOff && onOff.length > 0) {
      for (const s of snapshot) {
        if (!silentLongEnough(s)) continue;
        const windows = windowsForScreen(
          { id: s.faceOfScreenId ?? s.id, screenGroupId: s.screenGroupId ?? null },
          schedulesForScreen(onOff, s),
        );
        const missed = missedOnTime(windows, s.lastPingAt.getTime(), now);
        if (missed) missedById.set(s.id, { onAtMs: missed.onAtMs, timeZone: missed.timeZone });
      }
    }
    const startOf = (s: { id: string; lastPingAt: Date }) => missedById.get(s.id)?.onAtMs ?? s.lastPingAt.getTime();
    const ageOf = (s: { id: string; lastPingAt: Date }) => now - startOf(s);
    result.offlineTooOld = snapshot.filter((s) => ageOf(s) > maxAgeOf(s.id)).length;

    // ── Platform gate: restart / degraded / incident quiet window ──
    const gateInput = {
      uptimeMs: this.uptimeMs(),
      degradedComponents: degradedPlatformComponents(now),
      platformQuietUntilMs: this.platformQuietUntil,
      nowMs: now,
    };
    const gate = platformGate(gateInput);
    // OWNER-ONLY INSIDE THE RESTART QUIET (2026-10-23). The 15-minute quiet
    // after a boot exists for CUSTOMER emails. It also used to hold the
    // owner's platform-incident alert below, so every restart re-armed a
    // 15-minute mute on it: an outage that began shortly before a restart, or
    // one that a second deploy landed on (a fix attempt, a crash), never
    // reached the owner while restarts kept coming. Now, when the restart is
    // the ONLY reason the gate is shut, this scan still runs the
    // platform-incident detection (owner alert + SILENT rows, exactly as on an
    // open scan) and stops right after it: no customer email, no recovery, no
    // flap bookkeeping inside the quiet.
    const ownerOnly =
      !gate.open && gate.reason === 'api-restart' && platformGate({ ...gateInput, uptimeMs: Number.POSITIVE_INFINITY }).open;
    // The confirmation counts keep counting through the quiet (the detection
    // needs two scans), and start over on the first scan after it — which is
    // what customers always got, when every quiet scan reset them.
    if (this.countedInRestartQuiet && !ownerOnly) {
      this.offlineDue.reset();
      this.noContentDue.reset();
      this.repairDue.reset();
    }
    this.countedInRestartQuiet = ownerOnly;

    // ── Candidates (observed every scan, so confirmation counts are honest) ──
    const offlineDueNow = snapshot.filter(
      (s) => ageOf(s) >= ALERT_RULES.OFFLINE_DUE_MS && ageOf(s) <= maxAgeOf(s.id) && !openOffline.has(s.id),
    );
    result.offlineDue = offlineDueNow.length;
    result.offlineMissedOnTime = offlineDueNow.filter((s) => missedById.has(s.id)).length;
    this.offlineDue.observe(offlineDueNow.map((s) => s.id), now);

    const noContent = await this.findNoContentCandidates(now, openNoContent);
    this.noContentSeen.observe(noContent.map((c) => c.row.id), now);
    const noContentDueNow = noContent.filter((c) => {
      if (c.verdict.blank && c.verdict.signal === 'stale-proof') return now - c.verdict.sinceMs >= ALERT_RULES.NO_CONTENT_DUE_MS;
      const since = this.noContentSeen.since(c.row.id);
      return since !== null && now - since >= ALERT_RULES.NO_CONTENT_DUE_MS;
    });
    this.noContentDue.observe(noContentDueNow.map((c) => c.row.id), now);

    // REPAIR_REQUIRED (2026-11-09): marked ≥ 24 h, still pinging, on two scans.
    const repairDueNow = await this.findRepairCandidates(now, openRepair);
    this.repairDue.observe(repairDueNow.map((r) => r.id), now);

    if (!gate.open && !ownerOnly) {
      // Nothing is decided while the platform itself is suspect — not even a
      // recovery. Confirmation starts over once it is healthy again.
      this.offlineDue.reset();
      this.noContentDue.reset();
      this.repairDue.reset();
      result.gate = gate.reason;
      return result;
    }

    // ── Confirmed candidates (+ same-location stragglers for one email per drop) ──
    const offlineConfirmed = offlineDueNow.filter((s) => this.offlineDue.confirmed(s.id));
    const confirmedTenants = new Set(offlineConfirmed.map((s) => s.tenantId));
    const offlineActionable = new Map(offlineConfirmed.map((s) => [s.id, s]));
    for (const s of snapshot) {
      if (offlineActionable.has(s.id) || openOffline.has(s.id) || !confirmedTenants.has(s.tenantId)) continue;
      if (ageOf(s) >= ALERT_RULES.STRAGGLER_MS && ageOf(s) <= maxAgeOf(s.id)) offlineActionable.set(s.id, s);
    }
    const noContentActionable = noContentDueNow.filter((c) => this.noContentDue.confirmed(c.row.id));
    const repairActionable = repairDueNow.filter((r) => this.repairDue.confirmed(r.id));
    result.repairCandidates = repairActionable.length;
    result.offlineCandidates = offlineActionable.size;
    result.noContentCandidates = noContentActionable.length;

    const problemStartOf = (c: (typeof noContent)[number]) =>
      c.verdict.blank && c.verdict.signal === 'stale-proof' ? c.verdict.sinceMs : (this.noContentSeen.since(c.row.id) ?? now);

    // ── Tenants (names, hierarchy, update windows) for everything we may touch ──
    const tenantIds = new Set<string>([
      ...snapshot.filter((s) => ageOf(s) >= ALERT_RULES.OFFLINE_DUE_MS && ageOf(s) <= maxAgeOf(s.id)).map((s) => s.tenantId),
      ...noContent.map((c) => c.row.tenantId as string),
      ...repairActionable.map((r) => r.tenantId as string),
      ...incidents.map((i) => i.tenantId),
    ]);
    const tenants = await this.loadTenants(tenantIds);

    // ── The candidates this scan may act on ──
    const candidates: NewProblem[] = [
      ...[...offlineActionable.values()].map((s) => ({
        screenId: s.id,
        tenantId: s.tenantId,
        screenName: s.name,
        kind: 'OFFLINE' as const,
        startedAtMs: startOf(s),
        missedOnTime: missedById.get(s.id),
      })),
      ...noContentActionable.map((c) => ({
        screenId: c.row.id,
        tenantId: c.row.tenantId as string,
        screenName: c.row.name,
        kind: 'NO_CONTENT' as const,
        startedAtMs: problemStartOf(c),
        contentUnavailable: c.verdict.blank && c.verdict.signal === 'content-unavailable',
      })),
      ...repairActionable.map((r) => ({
        screenId: r.id,
        tenantId: r.tenantId as string,
        screenName: r.name,
        kind: 'REPAIR_REQUIRED' as const,
        startedAtMs: (r.authStateChangedAt as Date).getTime(),
      })),
    ];

    // ── 1. Intended downtime / maintenance / content facts → defer ──
    // FIRST, so a problem nobody should hear about (an on/off schedule that
    // switches many organisations' screens off at 22:00, a nightly update
    // window) can never be counted toward a "platform incident" below.
    const facts = candidates.length ? await this.loadFacts(candidates, tenants, now) : new Map<string, LoadedFacts>();
    const contentState = await this.contentAssignment(
      candidates.filter((p) => p.kind === 'NO_CONTENT').map((p) => facts.get(p.screenId)?.row).filter(Boolean) as FactRow[],
      now,
    );
    const real: NewProblem[] = [];
    for (const p of candidates) {
      const f = facts.get(p.screenId);
      if (!f) {
        defer('screen-gone');
        continue;
      }
      // A re-pair state is a day old when it is first judged: "was the screen
      // meant to be off when it began?" is the wrong question, so it is asked of NOW.
      const reason = intendedDowntime(f.facts, p.kind, p.kind === 'REPAIR_REQUIRED' ? now : p.startedAtMs, now, p.missedOnTime ? 'missed-on-time' : undefined);
      if (reason === 'daily-pattern' && !ownerOnly) {
        // The screen's usual nightly dark spell: record it (SILENT) so the
        // pattern chain survives the row being rewritten, and so the
        // recovery closes quietly — no "back online" note for a problem that
        // was never emailed.
        if (!patternRows.has(p.screenId)) await this.upsertIncident(p, { state: 'SILENT', reason: dailyPatternReason(f.facts.offlineHistory, p.missedOnTime ? p.missedOnTime.onAtMs : p.startedAtMs), emailed: false, mode });
        result.silenced++;
        defer(reason);
        continue;
      }
      if (reason) {
        defer(reason);
        continue;
      }
      if (p.kind === 'NO_CONTENT') {
        if (!contentState.assigned.has(p.screenId)) {
          defer('no-content-assigned');
          continue;
        }
        if (contentState.web.has(p.screenId)) {
          defer('web-page-content');
          continue;
        }
        // Video frames presented / the hardware engine on the glass = content
        // is playing, whatever the page proof says. (For "Content unavailable"
        // the page proof is fresh by definition — it paints its own card — so
        // only the video evidence can speak for it.)
        const evidence = p.contentUnavailable ? { ...f.row, lastRenderedAt: null } : f.row;
        if (ScreenWedgeDetectorCron.hasFreshPlaybackTelemetry(evidence, now)) {
          defer('playback-proven');
          continue;
        }
      }
      real.push(p);
    }

    // ── 1b. Picture proof that stopped on several screens of one organisation
    // within a minute of each other is one shared cause, not N dead screens ──
    if (real.length > 0 && !ownerOnly) {
      const stalled = sharedProofStall(
        real
          .filter((p) => p.kind === 'NO_CONTENT' && !p.contentUnavailable)
          .map((p) => ({ screenId: p.screenId, orgId: this.rootOf(p.tenantId, tenants), startedAtMs: p.startedAtMs })),
      );
      if (stalled.size > 0) {
        for (const p of [...real]) {
          if (!stalled.has(p.screenId) || p.kind !== 'NO_CONTENT') continue;
          await this.upsertIncident(p, { state: 'SILENT', reason: 'shared-proof-stall', emailed: false, mode });
          result.silenced++;
          defer('shared-proof-stall');
          real.splice(real.indexOf(p), 1);
        }
      }
    }

    // ── 1c. Re-pair states that began in one burst share one cause (a key
    // rotation, a deploy of ours): the platform's own credential alarm owns it ──
    if (real.length > 0 && !ownerOnly) {
      const burst = sharedCredentialEvent(
        real.filter((p) => p.kind === 'REPAIR_REQUIRED').map((p) => ({ screenId: p.screenId, startedAtMs: p.startedAtMs })),
      );
      if (burst.size > 0) {
        for (const p of [...real]) {
          if (!burst.has(p.screenId) || p.kind !== 'REPAIR_REQUIRED') continue;
          await this.upsertIncident(p, { state: 'SILENT', reason: 'shared-credential-event', emailed: false, mode });
          result.silenced++;
          defer('shared-credential-event');
          real.splice(real.indexOf(p), 1);
        }
      }
    }

    // ── 2. Platform incident: many organisations at once is OUR problem ──
    // The cluster is read from EVERY screen currently in trouble — offline
    // past the scanner's threshold, not only the confirmed ones, so the first
    // screen of a fleet-wide drop to become due already sees the rest — minus
    // any whose own downtime is intended.
    if (real.length > 0) {
      const W = ALERT_RULES.PLATFORM_CLUSTER_MS;
      const near = (t: number) => real.some((p) => Math.abs(p.startedAtMs - t) <= W);
      const nearby: NewProblem[] = [
        ...snapshot
          .filter((s) => ageOf(s) <= maxAgeOf(s.id) && near(startOf(s)))
          .map((s) => ({
            screenId: s.id,
            tenantId: s.tenantId,
            screenName: s.name,
            kind: 'OFFLINE' as const,
            startedAtMs: startOf(s),
            missedOnTime: missedById.get(s.id),
          })),
        ...noContent
          .filter((c) => near(problemStartOf(c)))
          .map((c) => ({
            screenId: c.row.id,
            tenantId: c.row.tenantId as string,
            screenName: c.row.name,
            kind: 'NO_CONTENT' as const,
            startedAtMs: problemStartOf(c),
          })),
      ];
      const unknownTenants = nearby.map((p) => p.tenantId).filter((t) => !tenants.has(t));
      if (unknownTenants.length) for (const [k, v] of await this.loadTenants(unknownTenants)) tenants.set(k, v);
      const missing = nearby.filter((p) => !facts.has(p.screenId));
      if (missing.length) for (const [k, v] of await this.loadFacts(missing, tenants, now)) facts.set(k, v);
      const events: ProblemEvent[] = nearby
        .filter((p) => {
          const f = facts.get(p.screenId);
          return !!f && !intendedDowntime(f.facts, p.kind, p.startedAtMs, now, p.missedOnTime ? 'missed-on-time' : undefined);
        })
        .map((p) => ({
          screenId: p.screenId,
          orgId: this.rootOf(p.tenantId, tenants),
          startedAtMs: p.startedAtMs,
          ...(p.missedOnTime ? { scheduled: true } : {}),
        }));
      const fleet = await this.recentlyActiveFleet(now);
      // A re-pair state began a day ago: it has no place in a minutes-wide drop cluster.
      const inIncident = real.filter((p) => p.kind !== 'REPAIR_REQUIRED' && platformClusterAround(p.startedAtMs, events, fleet).incident);
      if (inIncident.length > 0) {
        result.platformIncident = true;
        this.platformQuietUntil = now + ALERT_RULES.PLATFORM_QUIET_MS;
        // The incident's own problems are never emailed (and so never get a
        // recovery note); everything else waits out the quiet window.
        for (const p of inIncident) {
          await this.upsertIncident(p, { state: 'SILENT', reason: 'platform-incident', emailed: false, mode });
          result.silenced++;
        }
        await this.alertPlatformIncident(inIncident, events, fleet, tenants, now);
        this.offlineDue.reset();
        this.noContentDue.reset();
        this.repairDue.reset();
        result.gate = 'platform-incident';
        return result;
      }
    }

    // Inside the restart quiet the owner's incident check is all that runs.
    if (ownerOnly) {
      result.gate = 'api-restart';
      return result;
    }

    // ── 3. Flap: one problem email per screen per 6 h ──
    const priorById = new Map(incidents.map((i) => [`${i.screenId}:${i.kind}`, i]));
    const extraPrior = real.length ? await this.loadClosedIncidents(real) : new Map<string, IncidentRow>();
    const toSend: NewProblem[] = [];
    for (const p of real) {
      const prior = priorById.get(`${p.screenId}:${p.kind}`) ?? extraPrior.get(`${p.screenId}:${p.kind}`);
      if (isFlapping(prior?.lastEmailedAt, now)) {
        await this.upsertIncident(p, { state: 'SILENT', reason: 'flap', emailed: false, mode });
        result.silenced++;
        continue;
      }
      toSend.push(p);
    }

    // ── Recoveries ──
    const recoveries = await this.collectRecoveries(incidents, offlineById, !!scan.truncated, now);
    result.recovered = recoveries.length;

    // ── Dispatch: per organisation, rate-limited, digest when over ──
    const counts = await this.dispatchScreenAlerts({ toSend, recoveries, incidents, tenants, mode, now });
    result.opened = counts.opened;
    result.held = counts.held;
    result.sends = counts.sends;

    await this.prune(now);
    if (result.opened || result.held || result.recovered || result.silenced || result.sends) {
      this.logger.log(
        `[alert-email] mode=${mode} offline=${result.offlineCandidates} missedOnTime=${result.offlineMissedOnTime} ` +
          `noContent=${result.noContentCandidates} repair=${result.repairCandidates} ` +
          `opened=${result.opened} held=${result.held} silenced=${result.silenced} recovered=${result.recovered} ` +
          `sends=${result.sends} deferred=${JSON.stringify(result.deferred)}`,
      );
    }
    return result;
  }

  // ─── Back faces: the unit's liveness ────────────────────────────────────

  /**
   * For every FACE row given, when its unit last proved it was alive
   * (`unitLastAliveAt` — its own ping or the front face's ping / native
   * heartbeat). Only faces appear in the map. Null when the read failed: the
   * caller must then leave faces alone (a doubt is silence).
   */
  private async unitAliveFor(
    rows: ReadonlyArray<{ id: string; tenantId: string | null; lastPingAt: Date | null; faceOfScreenId?: string | null }>,
  ): Promise<Map<string, Date | null> | null> {
    const faces = rows.filter((r) => !!r.faceOfScreenId);
    const out = new Map<string, Date | null>();
    if (faces.length === 0) return out;
    try {
      const primaries = await this.prisma.client.screen.findMany({
        where: {
          id: { in: [...new Set(faces.map((f) => f.faceOfScreenId as string))] },
          tenantId: { in: [...new Set(faces.map((f) => f.tenantId).filter((t): t is string => !!t))] },
        },
        select: { id: true, lastPingAt: true, nativeRuntimeReportAt: true },
      });
      const byId = new Map(primaries.map((p) => [p.id, p]));
      for (const f of faces) out.set(f.id, unitLastAliveAt(f, byId.get(f.faceOfScreenId as string)));
      return out;
    } catch (e) {
      this.logger.warn(`[alert-email] unit liveness read failed: ${(e as Error).message}`);
      return null;
    }
  }

  // ─── No-content candidates ──────────────────────────────────────────────

  /**
   * Screens marked REPAIR_REQUIRED for at least a day that are pinging now
   * (`repairCandidate`, the policy). Tenant-constrained by the `tenantId: not
   * null` + active-tenant filter and judged per screen row. A failed read is
   * silence.
   */
  private async findRepairCandidates(now: number, openRepair: Map<string, IncidentRow>): Promise<FactRow[]> {
    try {
      const rows = (await this.prisma.client.screen.findMany({
        where: {
          tenantId: { not: null },
          status: { notIn: ['REVOKED', 'PENDING'] },
          tenant: { is: { archivedAt: null } },
          authState: 'REPAIR_REQUIRED',
          authStateChangedAt: {
            not: null,
            gte: new Date(now - ALERT_RULES.REPAIR_MAX_AGE_MS),
            lte: new Date(now - ALERT_RULES.REPAIR_DUE_MS),
          },
          lastPingAt: { gte: new Date(now - ALERT_RULES.PING_FRESH_MS), lte: new Date(now + MIN) },
        },
        select: FACT_SELECT,
        take: 2_000,
      })) as FactRow[];
      return rows.filter((r) => !openRepair.has(r.id) && repairCandidate(r, now) === 'due');
    } catch (e) {
      this.logger.warn(`[alert-email] repair read failed: ${(e as Error).message}`);
      return [];
    }
  }

  private async findNoContentCandidates(
    now: number,
    openNoContent: Map<string, IncidentRow>,
  ): Promise<Array<{ row: FactRow; verdict: ReturnType<typeof noContentVerdict> & { blank: true } }>> {
    let rows: FactRow[] = [];
    try {
      rows = (await this.prisma.client.screen.findMany({
        where: {
          tenantId: { not: null },
          status: { not: 'REVOKED' },
          tenant: { is: { archivedAt: null } },
          // Pinging — bounded on both sides (a future-dated demo ping is not a heartbeat).
          lastPingAt: { gte: new Date(now - ALERT_RULES.PING_FRESH_MS), lte: new Date(now + MIN) },
          // A player that posts render proof at all (an older bundle never sets
          // this), and has posted one within 48 h (a build that stopped posting
          // is chronic history, never "blank").
          lastRenderedAt: { not: null, gte: new Date(now - 48 * 60 * MIN) },
          OR: [
            { lastRenderedAt: { lt: new Date(now - 5 * MIN) } },
            { lastRenderedHash: { startsWith: 'idle:content-unavailable' } },
          ],
        },
        select: FACT_SELECT,
        take: 2_000,
      })) as FactRow[];
      // Back faces whose OWN ping stopped while their unit is up (2026-11-02):
      // judged below on the unit's liveness and their own render proof.
      const faceRows = (await this.prisma.client.screen.findMany({
        where: {
          tenantId: { not: null },
          status: { not: 'REVOKED' },
          tenant: { is: { archivedAt: null } },
          faceOfScreenId: { not: null },
          lastPingAt: { lt: new Date(now - ALERT_RULES.PING_FRESH_MS) },
          lastRenderedAt: { not: null, gte: new Date(now - 48 * 60 * MIN) },
        },
        select: FACT_SELECT,
        take: 500,
      })) as FactRow[];
      rows = [...rows, ...faceRows];
    } catch (e) {
      this.logger.warn(`[alert-email] no-content read failed: ${(e as Error).message}`);
      return [];
    }
    const alive = await this.unitAliveFor(rows);
    const out: Array<{ row: FactRow; verdict: any }> = [];
    for (const original of rows) {
      if (openNoContent.has(original.id)) continue;
      let row = original;
      if (original.faceOfScreenId) {
        const at = alive?.get(original.id);
        if (!at) continue;
        row = { ...original, lastPingAt: at };
        // The unit must be up NOW, else this is an OFFLINE matter, not content.
        if (now - at.getTime() > ALERT_RULES.PING_FRESH_MS) continue;
      }
      const grade = gradeScreenRow(row, now, ALERT_RULES.PING_FRESH_MS);
      const verdict = noContentVerdict(grade, row.lastRenderedAt);
      if (verdict.blank) out.push({ row, verdict });
    }
    return out;
  }

  // ─── Facts for the defer rules ──────────────────────────────────────────

  /**
   * The intended-downtime facts (`ScreenFacts`) for these screens. Public
   * (2026-10-23) so the owner's post-restart fleet check judges "meant to be
   * off" with exactly these reads and `intendedDowntime` — one copy, not two.
   * A screen missing from the result means a read failed: defer, never send.
   */
  async loadFacts(
    problems: ReadonlyArray<Pick<NewProblem, 'screenId' | 'tenantId'>>,
    tenants: Map<string, TenantMeta>,
    now: number,
  ): Promise<Map<string, LoadedFacts>> {
    const ids = [...new Set(problems.map((p) => p.screenId))];
    const tenantIds = [...new Set(problems.map((p) => p.tenantId))];
    const [rows, schedules, audits, ledger, history, drillRows] = await Promise.all([
      this.prisma.client.screen.findMany({ where: { id: { in: ids } }, select: FACT_SELECT }) as Promise<FactRow[]>,
      this.prisma.client.displaySchedule
        .findMany({
          where: { tenantId: { in: tenantIds }, isActive: true },
          select: SCHEDULE_SELECT,
          take: 5_000,
        })
        .then((r) => r as ScheduleRow[])
        .catch(() => null),
      this.prisma.client.auditLog
        .findMany({
          where: {
            tenantId: { in: tenantIds },
            // APP_RESTART (2026-11-09): a remote app restart is maintenance like a reboot.
            action: { in: [DISPLAY_AUDIT_ACTIONS.CONTROL, DISPLAY_AUDIT_ACTIONS.REBOOT, DISPLAY_AUDIT_ACTIONS.APP_RESTART] },
            targetId: { in: ids },
            createdAt: { gte: new Date(now - 14 * 24 * 60 * MIN) },
          },
          select: { targetId: true, action: true, details: true, createdAt: true },
          orderBy: { createdAt: 'desc' },
          take: 2_000,
        })
        .catch(() => null),
      this.prisma.client.screenEvent
        .findMany({
          where: {
            screenId: { in: ids },
            kind: { in: MAINTENANCE_LEDGER_KINDS },
            createdAt: { gte: new Date(now - ALERT_RULES.MAINTENANCE_SETTLE_MS) },
          },
          select: { screenId: true, createdAt: true },
          take: 2_000,
        })
        .catch(() => null),
      this.prisma.client.screenAlertIncident
        .findMany({
          where: { screenId: { in: ids }, kind: 'OFFLINE' },
          select: { screenId: true, open: true, reason: true, startedAt: true, closedAt: true },
        })
        .catch(() => null),
      // 2026-11-01 — synthetic emergency drill windows (bench screens only).
      // A read that fails costs nothing but the defer: drills only ever run
      // on internal organisations, so this never adds a way to silence — or
      // to email — a customer.
      Promise.resolve()
        .then(() =>
          this.prisma.client.auditLog.findMany({
            where: {
              tenantId: { in: tenantIds },
              action: { in: [DRILL_STARTED_ACTION, DRILL_RESULT_ACTION] },
              createdAt: { gte: new Date(now - DRILL_TIMING.MAX_RUN_MS - DRILL_TIMING.CUSTOMER_ALERT_TAIL_MS - 10 * MIN) },
            },
            select: { action: true, details: true, createdAt: true },
            take: 500,
          }),
        )
        .catch(() => null),
    ]);
    const drillWindows = Array.isArray(drillRows)
      ? drillWindowsByPane(drillRows as Array<{ action: string; details: string | null; createdAt: Date }>)
      : new Map<string, { startMs: number; untilMs: number }>();
    const out = new Map<string, LoadedFacts>();
    for (const row of rows) {
      // A read that failed must defer, never send: an unknown schedule might
      // have been an "off" one, an unknown audit trail a power-off.
      if (schedules === null || audits === null || ledger === null || history === null) continue;
      const mine = audits.filter((a) => a.targetId === row.id);
      const displayWindows = windowsForScreen(
        { id: row.faceOfScreenId ?? row.id, screenGroupId: row.screenGroupId },
        // Its own tenant's rows only (2026-10-25): a batch spans tenants, and
        // the manifest serves a screen only its own tenant's schedule.
        schedulesForScreen(schedules, row),
      );
      // A power-off excuses the screen only while it still holds on the glass
      // (owner, 2026-10-25) — decided once here, so every reader of these facts
      // (the emails, the post-restart fleet check, the dashboard) agrees.
      const power = effectivePowerCommand(
        lastPowerCommandOf(mine.filter((a) => a.action === DISPLAY_AUDIT_ACTIONS.CONTROL)),
        {
          nowMs: now,
          displayWindows,
          lastRenderedAt: row.lastRenderedAt,
          credentialEpochRotatedAt: row.credentialEpochRotatedAt,
          nativeRuntimeReport: row.nativeRuntimeReport,
          nativeRuntimeReportAt: row.nativeRuntimeReportAt,
        },
      );
      const settleFrom = now - ALERT_RULES.MAINTENANCE_SETTLE_MS;
      const rebootTimes = mine
        .filter(
          (a) =>
            (a.action === DISPLAY_AUDIT_ACTIONS.REBOOT || a.action === DISPLAY_AUDIT_ACTIONS.APP_RESTART) &&
            a.createdAt.getTime() >= settleFrom,
        )
        .map((a) => a.createdAt);
      const maintenanceTimes = [...rebootTimes, ...ledger.filter((l) => l.screenId === row.id).map((l) => l.createdAt)];
      const lastMaintenanceAt = maintenanceTimes.reduce<Date | null>((m, d) => (!m || d > m ? d : m), null);
      const offlineHistory = history.find((h) => h.screenId === row.id) ?? null;
      const tenant = row.tenantId ? tenants.get(row.tenantId) : undefined;
      const facts: ScreenFacts = {
        id: row.id,
        status: row.status,
        tenantId: row.tenantId,
        pairedAt: row.pairedAt,
        lastPingAt: row.lastPingAt,
        nativeRuntimeReport: row.nativeRuntimeReport,
        nativeRuntimeReportAt: row.nativeRuntimeReportAt,
        credentialEpochRotatedAt: row.credentialEpochRotatedAt,
        lastOtaAt: row.lastOtaAt,
        lastOtaState: row.lastOtaState,
        forceApkUpdatePendingAt: row.forceApkUpdatePendingAt,
        forceApkUpdateHold: row.forceApkUpdateHold,
        displayWindows,
        otaWindow: tenant ? otaWindowOf(tenant) : null,
        lastPowerCommand: power,
        lastMaintenanceAt,
        maintenanceTimes,
        offlineHistory,
        syntheticDrill: drillWindows.get(row.id) ?? null,
      };
      out.set(row.id, { row, facts });
    }
    return out;
  }

  /**
   * The active on/off schedule rows of these tenants, for the switch-on clock
   * (2026-10-25); null when the read failed — then no problem starts at a
   * switch-on this scan (the last check-in stands, and `loadFacts` defers it).
   */
  private async onOffSchedulesFor(tenantIds: string[]): Promise<ScheduleRow[] | null> {
    const ids = [...new Set(tenantIds)];
    if (ids.length === 0) return [];
    try {
      return (await this.prisma.client.displaySchedule.findMany({
        where: { tenantId: { in: ids }, isActive: true },
        select: SCHEDULE_SELECT,
        take: 5_000,
      })) as ScheduleRow[];
    } catch (e) {
      this.logger.warn(`[alert-email] on/off schedule read failed, no switch-on check this scan: ${(e as Error).message}`);
      return null;
    }
  }

  /** Which candidates have content assigned right now, and which of those show a web page (no render proof by design). */
  private async contentAssignment(rows: FactRow[], now: number): Promise<{ assigned: Set<string>; web: Set<string> }> {
    const assigned = new Set<string>();
    const web = new Set<string>();
    if (rows.length === 0) return { assigned, web };
    const tenantIds = [...new Set(rows.map((r) => r.tenantId).filter((t): t is string => !!t))];
    const screenIds = [...new Set(rows.flatMap((r) => [r.id, r.faceOfScreenId]).filter((x): x is string => !!x))];
    const groupIds = [...new Set(rows.map((r) => r.screenGroupId).filter((x): x is string => !!x))];
    const at = new Date(now);
    const base = {
      tenantId: { in: tenantIds },
      isActive: true,
      startTime: { lte: at },
    };
    const target = {
      OR: [{ screenId: { in: screenIds } }, ...(groupIds.length ? [{ screenGroupId: { in: groupIds } }] : [])],
    };
    const matches = (r: { tenantId: string; screenId: string | null; screenGroupId: string | null }, c: FactRow) =>
      r.tenantId === c.tenantId &&
      ((!!r.screenId && (r.screenId === c.id || r.screenId === c.faceOfScreenId)) ||
        (!!r.screenGroupId && r.screenGroupId === c.screenGroupId));
    try {
      const [all, urls] = await Promise.all([
        this.prisma.client.schedule.findMany({
          where: { ...base, AND: [{ OR: [{ endTime: null }, { endTime: { gte: at } }] }, target] },
          select: { tenantId: true, screenId: true, screenGroupId: true },
          take: 2_000,
        }),
        this.prisma.client.schedule.findMany({
          where: {
            ...base,
            AND: [
              { OR: [{ endTime: null }, { endTime: { gte: at } }] },
              target,
              {
                playlist: {
                  OR: [
                    { items: { some: { asset: { mimeType: ScreenWedgeDetectorCron.URL_MIME_TYPE } } } },
                    { template: { zones: { some: { widgetType: { in: [...ScreenWedgeDetectorCron.URL_WIDGET_TYPES] } } } } },
                  ],
                },
              },
            ],
          },
          select: { tenantId: true, screenId: true, screenGroupId: true },
          take: 2_000,
        }),
      ]);
      for (const c of rows) {
        if (all.some((r: any) => matches(r, c))) assigned.add(c.id);
        if (urls.some((r: any) => matches(r, c))) web.add(c.id);
      }
    } catch (e) {
      // Unknown → nobody counts as "content assigned" → nobody is emailed.
      this.logger.warn(`[alert-email] content check failed, deferring no-content emails: ${(e as Error).message}`);
    }
    return { assigned, web };
  }

  // ─── Recoveries ─────────────────────────────────────────────────────────

  private async collectRecoveries(
    incidents: IncidentRow[],
    offlineById: Map<string, OfflineSnapshotScreen>,
    truncated: boolean,
    now: number,
  ): Promise<Array<{ incident: IncidentRow; recoveredAtMs: number }>> {
    const openRows = incidents.filter((i) => i.open);
    const offlineOpen = openRows.filter((i) => i.kind === 'OFFLINE');
    const out: Array<{ incident: IncidentRow; recoveredAtMs: number }> = [];

    // OFFLINE still in the offline read: still down — any recovery clock stops.
    const stillDown = offlineOpen.filter((i) => offlineById.has(i.screenId));
    for (const i of stillDown) if (i.recoveringSince) await this.setRecovering(i, null);
    // Not in the read: look at the screen itself (unknowable when the read was truncated).
    const maybeUp = truncated ? [] : offlineOpen.filter((i) => !offlineById.has(i.screenId));
    const noContentOpen = openRows.filter((i) => i.kind === 'NO_CONTENT');
    const repairOpen = openRows.filter((i) => i.kind === 'REPAIR_REQUIRED');
    const ids = [...new Set([...maybeUp, ...noContentOpen, ...repairOpen].map((i) => i.screenId))];
    if (ids.length === 0) return out;
    let rows: FactRow[];
    try {
      rows = (await this.prisma.client.screen.findMany({ where: { id: { in: ids } }, select: FACT_SELECT })) as FactRow[];
    } catch (e) {
      this.logger.warn(`[alert-email] recovery read failed: ${(e as Error).message}`);
      return out;
    }
    const byId = new Map(rows.map((r) => [r.id, r]));
    // A back face is back when its UNIT is (2026-11-02) — same liveness the
    // offline decision used. Unreadable → the face's own ping (never healthier).
    const unitAlive = await this.unitAliveFor(rows);
    const aliveAt = (r: FactRow): Date | null => (r.faceOfScreenId ? unitAlive?.get(r.id) ?? r.lastPingAt : r.lastPingAt);
    const pingFresh = (r: FactRow) => {
      const at = aliveAt(r);
      return !!at && now - at.getTime() <= ALERT_RULES.PING_FRESH_MS && at.getTime() <= now + MIN;
    };

    for (const i of [...maybeUp, ...noContentOpen, ...repairOpen]) {
      const r = byId.get(i.screenId);
      // Deleted, unpaired, revoked or moved: nothing to say, close quietly.
      if (!r || r.tenantId !== i.tenantId || r.status === 'REVOKED') {
        await this.closeIncident(i, 'CLOSED');
        continue;
      }
      let healthy: boolean;
      if (i.kind === 'OFFLINE') {
        healthy = pingFresh(r);
      } else if (i.kind === 'REPAIR_REQUIRED') {
        // Trust is back when the column says so; no ping is needed to say it
        // (a screen that went dark since is judged as OFFLINE, on its own row).
        healthy = repairRecovered(r.authState);
      } else {
        if (!pingFresh(r)) {
          if (i.recoveringSince) await this.setRecovering(i, null);
          continue;
        }
        const grade = gradeScreenRow({ ...r, lastPingAt: aliveAt(r) }, now, ALERT_RULES.PING_FRESH_MS);
        if (grade === 'idle' || grade === 'paused') {
          // The content was taken off (or paused on the glass) — "showing
          // content again" would be false. Close without a note.
          await this.closeIncident(i, 'CLOSED');
          continue;
        }
        healthy = grade === 'painting' || grade === 'media-stalled';
      }
      if (!healthy) {
        if (i.recoveringSince) await this.setRecovering(i, null);
        continue;
      }
      if (!i.recoveringSince) {
        await this.setRecovering(i, new Date(now));
        continue;
      }
      if (now - i.recoveringSince.getTime() >= ALERT_RULES.RECOVERY_HOLD_MS) {
        out.push({ incident: i, recoveredAtMs: i.recoveringSince.getTime() });
      }
    }
    return out;
  }

  // ─── Dispatch ───────────────────────────────────────────────────────────

  private async dispatchScreenAlerts(args: {
    toSend: NewProblem[];
    recoveries: Array<{ incident: IncidentRow; recoveredAtMs: number }>;
    incidents: IncidentRow[];
    tenants: Map<string, TenantMeta>;
    mode: AlertMode;
    now: number;
  }): Promise<{ opened: number; held: number; sends: number }> {
    const { toSend, recoveries, incidents, tenants, mode, now } = args;
    let opened = 0;
    let held = 0;
    let sends = 0;

    // Recoveries of problems that were never emailed close quietly.
    const recoveryItems: Array<{ incident: IncidentRow; recoveredAtMs: number; sendMode: AlertMode }> = [];
    for (const r of recoveries) {
      if (r.incident.state !== 'EMAILED') {
        await this.closeIncident(r.incident, 'CLOSED');
        continue;
      }
      // A customer hears "back online" only when the problem email reached them.
      recoveryItems.push({ ...r, sendMode: r.incident.emailedMode === 'on' && mode === 'on' ? 'on' : 'shadow' });
    }

    const heldRows = incidents.filter((i) => (i.open && i.state === 'HELD') || (!i.open && i.state === 'RECOVERY_HELD'));
    const recoveredIds = new Set(recoveries.map((r) => r.incident.id));
    const orgs = new Set<string>([
      ...toSend.map((p) => this.rootOf(p.tenantId, tenants)),
      ...recoveryItems.map((r) => this.rootOf(r.incident.tenantId, tenants)),
      ...heldRows.map((h) => this.rootOf(h.tenantId, tenants)),
    ]);
    const limit = orgHourlyLimit();
    const zoneOf = await this.problemClockZones([...toSend, ...heldRows], tenants);

    for (const orgId of orgs) {
      let capacity = Math.max(0, limit - (await this.sentLastHour(orgId, now)));
      const orgProblems = toSend.filter((p) => this.rootOf(p.tenantId, tenants) === orgId);
      const orgRecoveries = recoveryItems.filter((r) => this.rootOf(r.incident.tenantId, tenants) === orgId);
      const orgHeld = heldRows.filter((h) => this.rootOf(h.tenantId, tenants) === orgId && !recoveredIds.has(h.id));

      // DIGEST: the org has held items and room for one email → everything
      // pending for it (held + this tick's) goes out as ONE email.
      if (orgHeld.length > 0) {
        if (capacity <= 0) {
          for (const p of orgProblems) {
            await this.upsertIncident(p, { state: 'HELD', emailed: false, mode });
            held++;
            opened++;
          }
          for (const r of orgRecoveries) {
            await this.closeIncident(r.incident, 'RECOVERY_HELD');
            held++;
          }
          continue;
        }
        const ok = await this.sendDigest({ orgId, tenants, mode, now, held: orgHeld, problems: orgProblems, recoveries: orgRecoveries, zoneOf });
        if (ok) {
          sends++;
          opened += orgProblems.length;
        }
        continue;
      }

      // Regular emails: one per (location, kind, mode).
      type Group = { tenantId: string; kind: ScreenItemKind; sendMode: AlertMode; problems: NewProblem[]; recs: typeof orgRecoveries };
      const groups = new Map<string, Group>();
      const groupOf = (tenantId: string, kind: ScreenItemKind, sendMode: AlertMode) => {
        const k = `${tenantId}|${kind}|${sendMode}`;
        let g = groups.get(k);
        if (!g) groups.set(k, (g = { tenantId, kind, sendMode, problems: [], recs: [] }));
        return g;
      };
      for (const p of orgProblems) groupOf(p.tenantId, p.kind, mode).problems.push(p);
      for (const r of orgRecoveries) {
        groupOf(r.incident.tenantId, recoveryKindOf(r.incident.kind), r.sendMode).recs.push(r);
      }

      for (const g of groups.values()) {
        if (capacity <= 0) {
          for (const p of g.problems) {
            await this.upsertIncident(p, { state: 'HELD', emailed: false, mode });
            held++;
            opened++;
          }
          for (const r of g.recs) {
            await this.closeIncident(r.incident, 'RECOVERY_HELD');
            held++;
          }
          continue;
        }
        const location = tenants.get(g.tenantId);
        const items: ScreenAlertItem[] = [
          ...g.problems.map((p) => ({
            kind: p.kind as ScreenItemKind,
            screenName: p.screenName,
            locationName: location?.name ?? '—',
            minutes: Math.max(1, Math.round((now - p.startedAtMs) / MIN)),
            sinceMs: p.startedAtMs,
            timeZone: zoneOf(p.screenId, p.tenantId),
            contentUnavailable: p.contentUnavailable,
            missedOnTime: p.missedOnTime,
          })),
          ...g.recs.map((r) => ({
            kind: g.kind,
            screenName: r.incident.screenName,
            locationName: location?.name ?? '—',
            minutes:
              g.kind === 'BACK_ONLINE' || g.kind === 'REPAIR_RESTORED' ? Math.max(1, Math.round((r.recoveredAtMs - r.incident.startedAt.getTime()) / MIN)) : undefined,
          })),
        ];
        const siteWide = g.kind === 'OFFLINE' && this.infraAt.has(g.tenantId);
        const sent = await this.deliver({
          orgId,
          tenants,
          tenantIds: [g.tenantId],
          kind: g.kind,
          mode: g.sendMode,
          itemCount: items.length,
          render: (locale, _covered, r) =>
            renderScreenAlertEmail(
              locale,
              { kind: g.kind, locationName: location?.name ?? '—', items, siteWide, nowMs: this.now() },
              { screensUrl: this.url(`/${location?.slug ?? r.homeSlug}/screens`), manageUrl: this.manageUrl(r) },
            ),
        });
        // A send that could not even be attempted (recipient read failed)
        // changes no state: the same problems are due again next scan.
        if (!sent) continue;
        sends++;
        capacity--;
        for (const p of g.problems) {
          await this.upsertIncident(p, { state: 'EMAILED', emailed: true, mode: g.sendMode });
          opened++;
        }
        for (const r of g.recs) await this.closeIncident(r.incident, 'CLOSED');
      }
    }
    return { opened, held, sends };
  }

  /**
   * The zone each problem screen's clock shows, for the "offline since 4:39
   * PM" times (2026-11-23): the screen's manifest zone, else its location's
   * (setting > address > the organisation above). Until now only the
   * location's own setting counted, so a location that relied on its
   * address — the documented default — read "3:00 PM UTC". One bounded read
   * per scan that has something to send; a failed read falls back to the
   * location's zone.
   */
  private async problemClockZones(
    items: ReadonlyArray<{ screenId: string; tenantId: string }>,
    tenants: Map<string, TenantMeta>,
  ): Promise<(screenId: string, tenantId: string) => string | null> {
    let byScreen = new Map<string, string | null>();
    if (items.length > 0) {
      try {
        byScreen = (
          await this.screenClockZones(
            items.map((i) => i.screenId),
            items.map((i) => i.tenantId),
            tenants,
          )
        ).byScreen;
      } catch (e) {
        this.logger.warn(`[alert-email] screen clocks unavailable, stating each location's zone: ${(e as Error)?.message ?? e}`);
      }
    }
    return (screenId, tenantId) => (byScreen.has(screenId) ? byScreen.get(screenId)! : alertZoneForLocation(tenantId, tenants));
  }

  private async sendDigest(args: {
    orgId: string;
    tenants: Map<string, TenantMeta>;
    mode: AlertMode;
    now: number;
    held: IncidentRow[];
    problems: NewProblem[];
    recoveries: Array<{ incident: IncidentRow; recoveredAtMs: number; sendMode: AlertMode }>;
    /** The zone each screen's clock shows (`problemClockZones`). */
    zoneOf: (screenId: string, tenantId: string) => string | null;
  }): Promise<boolean> {
    const { orgId, tenants, mode, now, zoneOf } = args;
    const items: Array<ScreenAlertItem & { tenantId: string }> = [];
    const nameOf = (tid: string) => tenants.get(tid)?.name ?? '—';
    const heldRecoveries: IncidentRow[] = [];
    for (const h of args.held) {
      if (h.state === 'HELD') {
        items.push({
          tenantId: h.tenantId,
          kind: h.kind as ScreenItemKind,
          screenName: h.screenName,
          locationName: nameOf(h.tenantId),
          sinceMs: h.startedAt.getTime(),
          timeZone: zoneOf(h.screenId, h.tenantId),
        });
      } else if (mode === 'shadow' || h.emailedMode === 'on') {
        // A customer hears "back online" only if the problem email reached them.
        heldRecoveries.push(h);
        items.push({
          tenantId: h.tenantId,
          kind: recoveryKindOf(h.kind),
          screenName: h.screenName,
          locationName: nameOf(h.tenantId),
        });
      } else {
        await this.closeIncident(h, 'CLOSED');
      }
    }
    for (const p of args.problems) {
      items.push({
        tenantId: p.tenantId,
        kind: p.kind,
        screenName: p.screenName,
        locationName: nameOf(p.tenantId),
        missedOnTime: p.missedOnTime,
        sinceMs: p.startedAtMs,
        timeZone: zoneOf(p.screenId, p.tenantId),
      });
    }
    for (const r of args.recoveries) {
      items.push({
        tenantId: r.incident.tenantId,
        kind: recoveryKindOf(r.incident.kind),
        screenName: r.incident.screenName,
        locationName: nameOf(r.incident.tenantId),
      });
    }
    const tenantIds = [...new Set(items.map((i) => i.tenantId))];
    const orgName = tenants.get(orgId)?.name ?? '—';
    const sent = await this.deliver({
      orgId,
      tenants,
      tenantIds,
      kind: 'DIGEST',
      mode,
      itemCount: items.length,
      render: (locale, covered, r) => {
        const mine = items.filter((i) => covered.includes(i.tenantId));
        if (mine.length === 0) return null;
        return renderDigestEmail(
          locale,
          { orgName, items: mine, nowMs: this.now() },
          { screensUrl: this.url(`/${r.homeSlug}/screens`), manageUrl: this.manageUrl(r) },
        );
      },
    });
    if (!sent) return false;
    for (const h of args.held) {
      if (h.state === 'HELD') await this.markEmailed(h, mode, now);
    }
    for (const h of heldRecoveries) await this.closeIncident(h, 'CLOSED');
    for (const p of args.problems) await this.upsertIncident(p, { state: 'EMAILED', emailed: true, mode });
    for (const r of args.recoveries) await this.closeIncident(r.incident, 'CLOSED');
    return sent;
  }

  /**
   * One SEND: resolve the organisation's admins for these locations, render
   * per recipient (their language, their locations), and either email them
   * (on) or email the owner what would have gone out (shadow). Records one
   * `customer_alert_sends` row — counts only. Never throws.
   */
  private async deliver(args: {
    orgId: string;
    tenants: Map<string, TenantMeta>;
    tenantIds: string[];
    kind: string;
    mode: AlertMode;
    itemCount: number;
    render: (locale: AlertLocale, coveredTenantIds: string[], r: Recipient) => RenderedEmail | null;
  }): Promise<boolean> {
    const { orgId, tenants, tenantIds, kind, mode, itemCount } = args;
    try {
      const recipients = await this.recipientsFor(tenantIds, tenants);
      const plan: Array<{ r: Recipient; email: RenderedEmail }> = [];
      for (const r of recipients) {
        const covered = tenantIds.filter((t) => this.chainOf(t, tenants).includes(r.tenantId));
        const email = args.render(r.locale, covered, r);
        if (email) plan.push({ r, email });
      }
      if (mode === 'on') {
        const prodUnconfigured = process.env.NODE_ENV === 'production' && this.email && !this.email.isConfigured();
        if (prodUnconfigured) {
          if (Date.now() - this.lastNotConfiguredLog > 60 * MIN) {
            this.lastNotConfiguredLog = Date.now();
            this.logger.warn('[alert-email] RESEND_API_KEY is not set — customer alert emails are not being sent');
          }
        } else {
          for (const { r, email } of plan) {
            try {
              await this.email?.sendCustomerAlert({ to: r.email, subject: email.subject, body: email.body, kind: `ALERT_${kind}` });
            } catch (e) {
              this.logger.warn(`[alert-email] send failed kind=${kind}: ${(e as Error)?.message ?? e}`);
            }
          }
        }
      } else {
        await this.sendShadow({ orgId, tenants, tenantIds, kind, plan, render: args.render });
      }
      await this.prisma.client.customerAlertSend
        .create({ data: { orgId, kind, mode, itemCount, recipientCount: plan.length } })
        .catch((e: any) => this.logger.warn(`[alert-email] send record failed: ${e?.message ?? e}`));
      this.logger.log(`[alert-email] ${mode} kind=${kind} org=${orgId} items=${itemCount} recipients=${plan.length}`);
      return true;
    } catch (e) {
      this.logger.warn(`[alert-email] deliver failed kind=${kind}: ${(e as Error)?.message ?? e}`);
      return false;
    }
  }

  private async sendShadow(args: {
    orgId: string;
    tenants: Map<string, TenantMeta>;
    tenantIds: string[];
    kind: string;
    plan: Array<{ r: Recipient; email: RenderedEmail }>;
    render: (locale: AlertLocale, covered: string[], r: Recipient) => RenderedEmail | null;
  }): Promise<void> {
    const orgName = args.tenants.get(args.orgId)?.name ?? args.orgId;
    // The owner reads the English copy an admin covering every location would get.
    const sample =
      args.render('en', args.tenantIds, {
        id: '',
        email: '',
        tenantId: args.orgId,
        locale: 'en',
        homeSlug: args.tenants.get(args.orgId)?.slug ?? '',
      }) ?? { subject: `(${args.kind})`, body: '' };
    const locales = args.plan.reduce<Record<string, number>>((m, p) => ((m[p.r.locale] = (m[p.r.locale] ?? 0) + 1), m), {});
    const subject = `[shadow] would have sent to ${args.plan.length} admins at ${orgName}: ${sample.subject}`;
    const body = [
      `CUSTOMER_ALERT_EMAILS_MODE=shadow — nothing was sent to the customer.`,
      `Recipients: ${args.plan.length} (${Object.entries(locales).map(([l, n]) => `${l} ${n}`).join(', ') || 'none'})`,
      '',
      '──── what they would have received (en) ────',
      sample.body,
    ].join('\n');
    this.logger.log(`[alert-email] ${subject}`);
    await this.platformMailer?.sendAlert(subject, body, `ALERT_SHADOW_${args.kind}`);
  }

  private async alertPlatformIncident(
    problems: NewProblem[],
    events: ProblemEvent[],
    fleet: number,
    tenants: Map<string, TenantMeta>,
    now: number,
  ): Promise<void> {
    if (now - this.lastPlatformAlertAt < 60 * MIN) return;
    this.lastPlatformAlertAt = now;
    const orgs = new Map<string, number>();
    for (const e of events) orgs.set(e.orgId, (orgs.get(e.orgId) ?? 0) + 1);
    const subject = `[VenueOS] Possible platform incident — ${events.length} screens in ${orgs.size} organisations; customer alert emails held`;
    const body = [
      `${problems.length} screen problem(s) became due for a customer email, and they started within ` +
        `${ALERT_RULES.PLATFORM_CLUSTER_MS / MIN} minutes of problems at ${orgs.size} organisation(s) ` +
        `(recently-active fleet: ${fleet}). That looks like OUR incident, not theirs.`,
      '',
      `Customer alert emails are paused for ${ALERT_RULES.PLATFORM_QUIET_MS / MIN} minutes; the screens in this cluster will never be emailed about it.`,
      '',
      'By organisation:',
      ...[...orgs.entries()].sort((a, b) => b[1] - a[1]).slice(0, 20).map(([id, n]) => `  • ${tenants.get(id)?.name ?? id}: ${n}`),
      '',
      '— VenueOS customer alert emails',
    ].join('\n');
    this.logger.warn(`[alert-email] ${subject}`);
    await this.platformMailer?.sendAlert(subject, body, 'ALERT_PLATFORM_INCIDENT');
    await this.prisma.client.customerAlertSend
      .create({ data: { orgId: '__platform__', kind: 'PLATFORM_INCIDENT', mode: 'on', itemCount: problems.length, recipientCount: 0 } })
      .catch(() => undefined);
  }

  // ─── Recipients ─────────────────────────────────────────────────────────

  /**
   * The admins of these locations: DISTRICT_ADMIN / SCHOOL_ADMIN whose home is
   * the location itself or any organisation above it, active, not deleted,
   * with a proven, real mailbox (no first-login placeholder, no unverified
   * self-signup, no anonymised `.invalid` address), and alert emails ON.
   */
  async recipientsFor(tenantIds: string[], tenants: Map<string, TenantMeta>): Promise<Recipient[]> {
    const homes = new Set<string>();
    for (const t of tenantIds) for (const id of this.chainOf(t, tenants)) homes.add(id);
    if (homes.size === 0) return [];
    const users = (await this.prisma.client.user.findMany({
      where: {
        tenantId: { in: [...homes] },
        role: { in: ADMIN_ROLES },
        status: 'ACTIVE',
        deletedAt: null,
        alertEmailsEnabled: true,
        mustSetupCredentials: false,
        emailVerificationPending: false,
      },
      select: { id: true, email: true, tenantId: true, alertEmailLocale: true },
      take: 500,
    })) as Array<{ id: string; email: string; tenantId: string; alertEmailLocale: string | null }>;
    const orgLocale = await this.orgLocales([...new Set(tenantIds.map((t) => this.rootOf(t, tenants)))]);
    return users
      .filter((u) => typeof u.email === 'string' && u.email.includes('@') && !u.email.endsWith('.invalid'))
      .map((u) => ({
        id: u.id,
        email: u.email,
        tenantId: u.tenantId,
        locale: alertLocaleOf(u.alertEmailLocale ?? orgLocale.get(this.rootOf(u.tenantId, tenants)) ?? null),
        homeSlug: tenants.get(u.tenantId)?.slug ?? '',
      }));
  }

  /** The organisation's billing-notice language (the signup page's), the fallback for a person who never chose. */
  private async orgLocales(rootIds: string[]): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    if (rootIds.length === 0) return out;
    try {
      const rows = (await (this.prisma.client as any).license.findMany({
        where: { tenantId: { in: rootIds } },
        select: { tenantId: true, noticeLocale: true },
      })) as Array<{ tenantId: string; noticeLocale: string | null }>;
      for (const r of rows) if (r.noticeLocale) out.set(r.tenantId, r.noticeLocale);
    } catch {
      /* English it is */
    }
    return out;
  }

  // ─── Tenants ────────────────────────────────────────────────────────────

  /** These tenants and every ancestor, keyed by id. */
  async loadTenants(ids: Iterable<string>): Promise<Map<string, TenantMeta>> {
    const out = new Map<string, TenantMeta>();
    let want = [...new Set(ids)].filter(Boolean);
    for (let depth = 0; depth < 8 && want.length > 0; depth++) {
      const rows = (await this.prisma.client.tenant.findMany({
        where: { id: { in: want } },
        select: {
          id: true,
          name: true,
          slug: true,
          parentId: true,
          archivedAt: true,
          otaWindowStart: true,
          otaWindowEnd: true,
          otaWindowTimezone: true,
          timezone: true,
          latitude: true,
          longitude: true,
        },
      })) as TenantMeta[];
      for (const r of rows) out.set(r.id, r);
      want = [...new Set(rows.map((r) => r.parentId).filter((p): p is string => !!p && !out.has(p)))];
    }
    return out;
  }

  /** [tenant, parent, grandparent, …]. */
  chainOf(id: string, tenants: Map<string, TenantMeta>): string[] {
    const chain: string[] = [];
    let cur: string | null | undefined = id;
    while (cur && !chain.includes(cur) && chain.length < 10) {
      chain.push(cur);
      cur = tenants.get(cur)?.parentId;
    }
    return chain;
  }

  rootOf(id: string, tenants: Map<string, TenantMeta>): string {
    const chain = this.chainOf(id, tenants);
    return chain[chain.length - 1] ?? id;
  }

  // ─── Incident state (Postgres) ──────────────────────────────────────────

  private async loadTrackedIncidents(): Promise<IncidentRow[]> {
    return (await this.prisma.client.screenAlertIncident.findMany({
      where: { OR: [{ open: true }, { state: 'RECOVERY_HELD' }] },
      take: 5_000,
    })) as IncidentRow[];
  }

  /** Closed rows for these screens — they carry `lastEmailedAt` for flap protection. */
  private async loadClosedIncidents(problems: NewProblem[]): Promise<Map<string, IncidentRow>> {
    const rows = (await this.prisma.client.screenAlertIncident.findMany({
      where: { screenId: { in: [...new Set(problems.map((p) => p.screenId))] }, open: false },
    })) as IncidentRow[];
    return new Map(rows.map((r) => [`${r.screenId}:${r.kind}`, r]));
  }

  private async upsertIncident(
    p: NewProblem,
    o: { state: 'EMAILED' | 'HELD' | 'SILENT'; reason?: string; emailed: boolean; mode: AlertMode },
  ): Promise<void> {
    const now = new Date(this.now());
    const data = {
      tenantId: p.tenantId,
      open: true,
      state: o.state,
      // The row says WHY when the problem's clock is the schedule's switch-on.
      reason: o.reason ?? (p.missedOnTime ? 'missed-on-time' : null),
      screenName: p.screenName,
      startedAt: new Date(p.startedAtMs),
      openedAt: now,
      recoveringSince: null,
      closedAt: null,
      ...(o.emailed ? { lastEmailedAt: now, emailedMode: o.mode } : { emailedMode: null }),
    };
    await this.prisma.client.screenAlertIncident.upsert({
      where: { screenId_kind: { screenId: p.screenId, kind: p.kind } },
      create: { screenId: p.screenId, kind: p.kind, ...data },
      update: data,
    });
  }

  private async markEmailed(i: IncidentRow, mode: AlertMode, nowMs: number): Promise<void> {
    await this.prisma.client.screenAlertIncident.update({
      where: { id: i.id, tenantId: i.tenantId },
      data: { state: 'EMAILED', emailedMode: mode, lastEmailedAt: new Date(nowMs) },
    });
  }

  private async closeIncident(i: IncidentRow, state: 'CLOSED' | 'RECOVERY_HELD'): Promise<void> {
    await this.prisma.client.screenAlertIncident.update({
      where: { id: i.id, tenantId: i.tenantId },
      data: { open: false, state, closedAt: new Date(this.now()), recoveringSince: null },
    });
  }

  private async setRecovering(i: IncidentRow, at: Date | null): Promise<void> {
    await this.prisma.client.screenAlertIncident.update({ where: { id: i.id, tenantId: i.tenantId }, data: { recoveringSince: at } });
  }

  private async sentLastHour(orgId: string, now: number): Promise<number> {
    return this.prisma.client.customerAlertSend.count({
      where: {
        orgId,
        createdAt: { gte: new Date(now - 60 * MIN) },
        recipientCount: { gt: 0 },
        kind: { not: 'PLATFORM_INCIDENT' },
      },
    });
  }

  private async recentlyActiveFleet(now: number): Promise<number> {
    if (this.fleetCache && now - this.fleetCache.at < 10 * MIN) return this.fleetCache.n;
    const n = await this.prisma.client.screen
      .count({
        where: { tenantId: { not: null }, status: { not: 'REVOKED' }, lastPingAt: { gte: new Date(now - 24 * 60 * MIN) } },
      })
      .catch(() => 0);
    this.fleetCache = { at: now, n };
    return n;
  }

  private async prune(now: number): Promise<void> {
    if (now - this.lastPruneAt < 60 * MIN) return;
    this.lastPruneAt = now;
    try {
      await this.prisma.client.screenAlertIncident.deleteMany({
        where: { open: false, state: 'CLOSED', closedAt: { lt: new Date(now - 14 * 24 * 60 * MIN) } },
      });
      await this.prisma.client.customerAlertSend.deleteMany({ where: { createdAt: { lt: new Date(now - 30 * 24 * 60 * MIN) } } });
    } catch (e) {
      this.logger.warn(`[alert-email] prune failed: ${(e as Error).message}`);
    }
  }

  // ─── Links ──────────────────────────────────────────────────────────────

  private url(path: string): string {
    return `${process.env.APP_PUBLIC_URL || 'http://localhost:3000'}${path}`;
  }

  private manageUrl(r: Recipient): string {
    return this.url(`/${r.homeSlug}/account#alert-emails`);
  }
}

/** The recovery note's kind for an incident's problem kind. */
function recoveryKindOf(kind: string): ScreenItemKind {
  return kind === 'OFFLINE' ? 'BACK_ONLINE' : kind === 'REPAIR_REQUIRED' ? 'REPAIR_RESTORED' : 'CONTENT_RESTORED';
}

// ─── Screen columns every rule reads ──────────────────────────────────────

const FACT_SELECT = {
  id: true,
  name: true,
  tenantId: true,
  status: true,
  pairedAt: true,
  lastPingAt: true,
  screenGroupId: true,
  faceOfScreenId: true,
  lastRenderedAt: true,
  lastRenderedHash: true,
  authState: true,
  authStateChangedAt: true,
  nativeRuntimeReport: true,
  nativeRuntimeReportAt: true,
  credentialEpochRotatedAt: true,
  lastOtaAt: true,
  lastOtaState: true,
  forceApkUpdatePendingAt: true,
  forceApkUpdateHold: true,
  lastVideoReport: true,
  lastVideoReportAt: true,
} as const;

export interface FactRow {
  id: string;
  name: string;
  tenantId: string | null;
  status: string;
  pairedAt: Date | null;
  lastPingAt: Date | null;
  screenGroupId: string | null;
  faceOfScreenId: string | null;
  lastRenderedAt: Date | null;
  lastRenderedHash: string | null;
  authState: string | null;
  authStateChangedAt: Date | null;
  nativeRuntimeReport: unknown;
  nativeRuntimeReportAt: Date | null;
  credentialEpochRotatedAt: Date | null;
  lastOtaAt: Date | null;
  lastOtaState: string | null;
  forceApkUpdatePendingAt: Date | null;
  forceApkUpdateHold: string | null;
  lastVideoReport: unknown;
  lastVideoReportAt: Date | null;
}

export interface LoadedFacts {
  row: FactRow;
  facts: ScreenFacts;
}
