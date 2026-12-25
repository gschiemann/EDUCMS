/**
 * offHoursUpdate — WHEN may a waiting web bundle be applied? (2026-10-10)
 *
 * Greg: "is there any way to keep content running and update in the
 * background? We need to limit the downtime… if so yes force update off
 * hours."
 *
 * The never-interrupt program (`refreshAdmission.ts`) made a newer player
 * bundle wait until nothing is on the glass. Its side effect: a screen that
 * plays 24/7 never picks up a bundle (bug fixes, the drill banner) until an
 * operator presses Refresh. This module is the other half: the bundle is
 * PREPARED in the background while content plays (the service worker pins
 * the new document + chunks, `offline-cache.ts`), and APPLIED only inside
 * the screen's off-hours window, at a natural boundary, under a cover frame
 * (`updateCover.ts`) so the reload itself is nearly invisible.
 *
 * Pure — no React / DOM / network / clock reads except the `nowMs` the
 * caller passes — so every decision is unit-tested without mounting the
 * page (same pattern as `refreshAdmission.ts`, `softSchedule.ts`).
 *
 * THE WINDOW, in order of preference:
 *   (a) display-off — the screen is inside a scheduled OFF window (the same
 *       `display.schedules` / `display.softSchedules` rows the on/off
 *       schedule runs on) or the soft-blank overlay is on the glass. Nothing
 *       visible is torn down: apply at once.
 *   (b) idle — nothing on the glass (`bundleReloadIdle`, the existing rule).
 *   (c) nightly — 03:00–04:00 in the SCREEN'S local timezone, at the next
 *       item boundary. Each screen starts at a deterministic jitter inside
 *       the hour (0–20 min from its id) so a fleet does not reload at
 *       03:00:00 sharp.
 *
 * THE TIMEZONE comes from the screen's own display-schedule rows (the only
 * per-screen zone the manifest carries today — `DisplaySchedule.timezone`,
 * IANA). A screen with no display schedule falls back to the DEVICE's zone
 * (`Intl.DateTimeFormat().resolvedOptions().timeZone`), and a device that
 * cannot say falls back to UTC. The source is recorded in the evidence so a
 * dashboard can tell "03:00 America/Chicago from the schedule" from "03:00
 * on the box's own clock". A box still on its factory zone would apply at
 * the wrong local hour — the honest fix is a display schedule (or a
 * tenant-level zone in the manifest, a recorded follow-up).
 *
 * WHICH CLOCK (2026-11-14, `updateClock.ts`; incident
 * `docs/handoffs/2026-11-14-houston-video-wall-off-hours.md` — a box ~4 h
 * slow applied "nightly" updates at 07:45 local):
 *   - nightly reads the SERVER-corrected clock (`Date.now() + offset`), and
 *     only once the offset was really measured and the device clock has not
 *     stepped since; otherwise it waits (`clock-unverified`) and the page
 *     re-measures. Nothing else on the device runs this window, so true local
 *     time is the only right answer.
 *   - display-off reads the DEVICE clock on purpose: the two executors that
 *     actually darken the glass — the web soft-blank runner
 *     (`softScheduleRef.current?.tick(Date.now())`) and the APK's
 *     `DisplayScheduler.kt` (`System.currentTimeMillis()`) — both run on it,
 *     so the device clock is the one that says whether the panel is dark NOW.
 *     The corrected clock there would declare "off" while a skewed box still
 *     shows content. `softBlank` is an observation and needs no clock.
 *   - idle is an observation of the glass; no clock.
 *   - the reload floor is an interval between two `Date.now()` stamps of this
 *     document; a constant skew cancels, and moving it to the corrected clock
 *     would let a first offset measurement (0 → +4 h) defeat the floor.
 *
 * NEVER: during an emergency or drill; while a large file is downloading;
 * on an operator-paused screen; on a sync-locked group mid-timeline (the
 * group would need one coordinated point — not built; sync must be off);
 * within the reload-loop floor; before the new shell is prepared (unless
 * there is no service worker to prepare it, or preparation keeps failing).
 * A screen that misses its window (offline, emergency) applies at the next
 * one — never in the daytime by itself. OVERDUE (2026-12-11,
 * `UPDATE_OVERDUE_AFTER_MS`): after two days waiting, an unprepared shell or
 * an unmeasured server clock can no longer hold the update forever; every
 * NEVER above still does. An operator's Refresh is a
 * different path and still applies immediately.
 */

import { bundleReloadIdle, type LiveEvidence } from './refreshAdmission';
import {
  desiredOnAt,
  localPartsOf,
  parseSoftWindow,
  resolveZone,
  type SoftWindow,
} from './softSchedule';
import { serverNowMs, type UpdateClock } from './updateClock';

export type UpdateWindowKind = 'display-off' | 'idle' | 'nightly';
/**
 * `screen` (2026-10-24) — the manifest's per-screen effective zone
 * (`screenTimeZone.ts`: override > location setting > automatic from the
 * address). It sits between the display-schedule rows and the device's own
 * zone, which is the "tenant-level zone in the manifest" follow-up the header
 * above recorded: a box still on its factory zone now applies at the RIGHT
 * local hour whenever the server knows where the screen is.
 */
export type UpdateZoneSource = 'schedule' | 'screen' | 'device' | 'utc';
export type UpdateBoundary = 'now' | 'item';

/** Nightly window: [03:00, 04:00) local, minutes past midnight. */
export const NIGHTLY_WINDOW_START_MIN = 3 * 60;
export const NIGHTLY_WINDOW_END_MIN = 4 * 60;
/** Per-screen deterministic start offset inside the nightly hour. */
export const NIGHTLY_JITTER_MAX_MS = 20 * 60_000;
/** Inside the nightly window, how long to wait for an item boundary before applying anyway. */
export const BOUNDARY_WAIT_CAP_MS = 10 * 60_000;
/** Shell-prepare attempts (one per 15-min check) before applying unprepared. */
export const PREPARE_MAX_ATTEMPTS = 3;
/**
 * After an applied update, if the new document still runs the OLD bundle
 * (CDN skew, a build-info env var that drifts), hold this long before
 * trying again — the hard guarantee against a nightly reload loop.
 */
export const CONVERGENCE_HOLD_MS = 6 * 60 * 60_000;
/** How often the page re-evaluates a pending update. */
export const UPDATE_TICK_MS = 30_000;
/**
 * OVERDUE (2026-12-11) — after this long with a newer bundle waiting, two
 * gates that exist for comfort, not safety, stop being able to hold the
 * update forever:
 *   - `not-prepared`: preparation is an optimisation (a shorter blank). It
 *     can wedge for good — `prepareShellForUpdate` awaits the service-worker
 *     registration BEFORE its own timeout is armed, so a registration that
 *     never settles leaves the attempt "in flight" at 1/3 forever. Overdue, the
 *     reload goes network-served, exactly as every reload did before 2026-10-10.
 *   - `clock-unverified`: the nightly window refuses until the server offset
 *     is measured. If that measurement keeps failing (the time route
 *     unreachable, a clock that keeps stepping) the screen never gets a night.
 *     Overdue, the nightly window is read on the DEVICE clock — the 03:00–04:00
 *     hour of the box's own idea of local time, still at an item boundary.
 * Nothing else moves: an emergency or drill, a large download, an operator
 * pause, a sync-locked group and the reload floor still hold every window.
 * Two days = two missed nights; the dashboard calls an update missed after
 * 30 h (`bundleSkew.ts` UPDATE_MISSED_AFTER_MS), so this acts after the
 * operator could already see it.
 */
export const UPDATE_OVERDUE_AFTER_MS = 48 * 60 * 60_000;
/** localStorage: when THIS bundle first saw a newer one deployed (survives reloads). */
export const UPDATE_PENDING_SINCE_KEY = 'edu:update-pending-since';

export const UPDATE_COVER_KEY = 'edu:update-cover';
export const UPDATE_EVIDENCE_KEY = 'edu:update-evidence';

export interface UpdateZone {
  zone: string;
  source: UpdateZoneSource;
}

/**
 * Both display arrays → windows. The hard array (`schedules`, real panel
 * power on a proven panel) and the soft array (`softSchedules`, the web
 * overlay) are disjoint and together are the screen's whole schedule; for
 * "is the display scheduled OFF right now" both count. `null` when the
 * block is absent (an emergency manifest, an older payload).
 */
export function parseDisplayWindows(display: unknown): SoftWindow[] | null {
  if (!display || typeof display !== 'object' || Array.isArray(display)) return null;
  const d = display as Record<string, unknown>;
  const out: SoftWindow[] = [];
  for (const key of ['schedules', 'softSchedules'] as const) {
    const raw = d[key];
    if (!Array.isArray(raw)) continue;
    for (const row of raw) {
      const w = parseSoftWindow(row);
      if (w) out.push(w);
    }
  }
  return out;
}

/**
 * The zone the nightly window is evaluated in. Schedule rows first (the
 * screen's own zone), then the manifest's per-screen zone (2026-10-24,
 * `screenTimeZone.ts`), then the device's, then UTC. A zone the runtime
 * cannot resolve is treated as absent (softSchedule rule 3 would read it as
 * UTC — here we would rather fall through to the next real zone than to UTC).
 */
export function resolveUpdateZone(
  windows: readonly SoftWindow[] | null,
  deviceZone: string | null | undefined,
  screenZone?: string | null,
): UpdateZone {
  if (windows) {
    for (const w of windows) {
      const z = (w.timezone || '').trim();
      if (z && resolveZone(z) === z) return { zone: z, source: 'schedule' };
    }
  }
  const sz = (screenZone || '').trim();
  if (sz && resolveZone(sz) === sz) return { zone: sz, source: 'screen' };
  const dz = (deviceZone || '').trim();
  if (dz && dz !== 'UTC' && resolveZone(dz) === dz) return { zone: dz, source: 'device' };
  return { zone: 'UTC', source: 'utc' };
}

/** Deterministic 0 … NIGHTLY_JITTER_MAX_MS from the screen id (FNV-1a). */
export function nightlyJitterMs(screenId: string | null | undefined): number {
  const s = String(screenId || '');
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h % NIGHTLY_JITTER_MAX_MS;
}

/**
 * Is `nowMs` inside this screen's slice of the nightly window — i.e. local
 * wall clock in [03:00 + jitter, 04:00)? Wall-clock components, never
 * `+ 86_400_000`, so a DST day lands on the right minute (03:00 exists on
 * both US transition days; a zone that skips 03:00 simply has no window
 * that night and catches up the next).
 */
export function nightlyWindowOpen(zone: string, nowMs: number, jitterMs: number): boolean {
  const p = localPartsOf(resolveZone(zone), nowMs);
  const minuteOfDay = p.hour * 60 + p.minute + p.second / 60;
  const start = NIGHTLY_WINDOW_START_MIN + Math.max(0, Math.min(NIGHTLY_JITTER_MAX_MS, jitterMs)) / 60_000;
  return minuteOfDay >= start && minuteOfDay < NIGHTLY_WINDOW_END_MIN;
}

export type CacheDriveState = 'unknown' | 'ready' | 'unavailable';

export interface UpdateDecisionInput {
  /** A newer bundle is waiting (the build-info check saw drift). */
  pending: boolean;
  /** The service worker acknowledged the new shell (document + chunks) on disk. */
  prepared: boolean;
  prepareAttempts: number;
  cacheDrive: CacheDriveState;
  /** The DEVICE clock (`Date.now()`): the reload floor and the display-off windows read it. */
  nowMs: number;
  /**
   * The server clock as measured (`updateClock.readUpdateClock`). The nightly
   * window reads `nowMs + offset`, and refuses while it is unverified.
   */
  clock: UpdateClock;
  /** Last bundle-drift reload this document fired (0 = never) and the floor (device clock). */
  lastReloadAtMs: number;
  minReloadGapMs: number;
  screenId: string | null;
  zone: UpdateZone;
  /** The screen's display windows (both arrays), or null when unknown. */
  windows: readonly SoftWindow[] | null;
  /** The soft-blank overlay (manual or scheduled) is on the glass. */
  softBlank: boolean;
  emergency: boolean;
  /** A large file is being driven into the cache right now. */
  largeDownload: boolean;
  /** Operator stopped playback from the remote. */
  paused: boolean;
  /** Frame-locked sync is driving this screen. */
  syncActive: boolean;
  evidence: Pick<LiveEvidence, 'rendering' | 'sig' | 'kind' | 'emergency'>;
  /** More than one playable item — there IS an item boundary to wait for. */
  hasItemBoundary: boolean;
  /**
   * Device-clock instant this bundle first saw a newer one deployed
   * (`readPendingSince`), or null/0 when unknown. Drives `UPDATE_OVERDUE_AFTER_MS`.
   */
  pendingSinceMs?: number | null;
}

export type UpdateDecision =
  | { action: 'apply'; window: UpdateWindowKind; boundary: UpdateBoundary }
  | {
      action: 'wait';
      reason:
        | 'no-update'
        | 'emergency'
        | 'reload-floor'
        | 'not-prepared'
        | 'downloading'
        | 'paused'
        | 'sync-locked'
        | 'clock-unverified'
        | 'outside-window';
    };

/** Is the shell ready enough to reload onto? */
export function shellReady(input: Pick<UpdateDecisionInput, 'prepared' | 'prepareAttempts' | 'cacheDrive'>): boolean {
  if (input.prepared) return true;
  // No worker to prepare with: the reload is network-served, as it always was.
  if (input.cacheDrive === 'unavailable') return true;
  return input.prepareAttempts >= PREPARE_MAX_ATTEMPTS;
}

/** Has a newer bundle been waiting longer than `UPDATE_OVERDUE_AFTER_MS`? Device clock; a clock that went backwards is never overdue. */
export function updateOverdue(input: Pick<UpdateDecisionInput, 'pendingSinceMs' | 'nowMs'>): boolean {
  const since = input.pendingSinceMs;
  if (typeof since !== 'number' || !Number.isFinite(since) || since <= 0) return false;
  const waited = input.nowMs - since;
  return waited >= UPDATE_OVERDUE_AFTER_MS;
}

export function decideUpdateApply(input: UpdateDecisionInput): UpdateDecision {
  if (!input.pending) return { action: 'wait', reason: 'no-update' };
  if (input.emergency || input.evidence.emergency) return { action: 'wait', reason: 'emergency' };
  if (input.lastReloadAtMs > 0 && input.nowMs - input.lastReloadAtMs < input.minReloadGapMs) {
    return { action: 'wait', reason: 'reload-floor' };
  }
  const overdue = updateOverdue(input);
  if (!overdue && !shellReady(input)) return { action: 'wait', reason: 'not-prepared' };
  if (input.largeDownload) return { action: 'wait', reason: 'downloading' };
  if (input.paused || input.evidence.kind === 'paused' || input.evidence.sig.startsWith('paused:')) {
    return { action: 'wait', reason: 'paused' };
  }
  // (a) the display is OFF: scheduled off, or the blank overlay is up.
  // Device clock on purpose — the executors that darken the panel run on it.
  const scheduledOff = !!input.windows && desiredOnAt(input.windows, input.nowMs) === false;
  if (scheduledOff || input.softBlank) return { action: 'apply', window: 'display-off', boundary: 'now' };
  // (b) nothing on the glass (the existing idle rule).
  if (bundleReloadIdle(input.evidence)) return { action: 'apply', window: 'idle', boundary: 'now' };
  // (c) the nightly window, at an item boundary — on the SERVER's clock only.
  // Overdue (2026-12-11): an unmeasured offset no longer costs every night —
  // fall back to the device's own clock rather than wait forever.
  const serverNow = serverNowMs(input.clock, input.nowMs) ?? (overdue ? input.nowMs : null);
  if (serverNow === null) return { action: 'wait', reason: 'clock-unverified' };
  if (nightlyWindowOpen(input.zone.zone, serverNow, nightlyJitterMs(input.screenId))) {
    if (input.syncActive) return { action: 'wait', reason: 'sync-locked' };
    return { action: 'apply', window: 'nightly', boundary: input.hasItemBoundary ? 'item' : 'now' };
  }
  return { action: 'wait', reason: 'outside-window' };
}

/**
 * When did THIS bundle first see a newer one deployed? Persisted per own
 * identity, so a reload for any other reason (error boundary, Refresh, a
 * relaunch) does not restart the overdue clock — and a NEWER deploy does not
 * restart it either: the question is how long this code has been out of
 * date, not how old the newest build is. Storage that throws or is empty
 * answers "now" (never overdue on a guess).
 */
export function readPendingSince(
  storage: Pick<Storage, 'getItem' | 'setItem'> | null | undefined,
  mine: string,
  nowMs: number,
): number {
  if (!storage || !mine) return nowMs;
  try {
    const raw = storage.getItem(UPDATE_PENDING_SINCE_KEY);
    if (raw) {
      const r = JSON.parse(raw) as { mine?: unknown; at?: unknown };
      if (r && r.mine === mine && typeof r.at === 'number' && Number.isFinite(r.at) && r.at > 0 && r.at <= nowMs) return r.at;
    }
    storage.setItem(UPDATE_PENDING_SINCE_KEY, JSON.stringify({ mine, at: nowMs }));
  } catch {
    /* storage unavailable — this document's own first sighting */
  }
  return nowMs;
}

/**
 * The record the applying document leaves for the next one (sessionStorage,
 * same tab — survives `location.replace` and the APK's WebView reload).
 */
export interface UpdateAppliedRecord {
  v: 1;
  /** Bundle identity this document ran (bundleId, or the SHA fallback). */
  from: string | null;
  /** The identity the server advertised. */
  to: string | null;
  window: UpdateWindowKind;
  boundary: UpdateBoundary;
  zone: string;
  zoneSource: UpdateZoneSource;
  /** How the cover frame was obtained. */
  capture: 'live' | 'refetch' | 'color' | 'none';
  /** `Date.now()` right before navigating away. */
  navigatedAtMs: number;
  /** Stamped by the next document's inline script when the cover painted. */
  coverAtMs?: number;
  /** Stamped by the next document when operator content was on the glass. */
  contentAtMs?: number;
  /**
   * Why the document navigated (2026-10-11, glass continuity). Absent or
   * `'bundle-update'` = the off-hours update this record was built for.
   * Anything else (`refresh-ws`, `error-boundary`, `canvas`, ...) is a reload
   * that borrowed the cover only: it never feeds the update evidence report
   * and never arms the convergence hold.
   */
  reason?: string;
  /**
   * The server clock the window was decided on (2026-11-14): measured or not,
   * and server − device in ms (null when not measured). Absent on a record an
   * older bundle wrote — then the report carries neither key.
   */
  clockMeasured?: boolean;
  clockOffsetMs?: number | null;
}

/** Did this record come from an off-hours bundle update (not a borrowed cover)? */
export function isBundleUpdateRecord(record: UpdateAppliedRecord | null): boolean {
  return !!record && (record.reason === undefined || record.reason === 'bundle-update');
}

export function parseUpdateAppliedRecord(raw: unknown): UpdateAppliedRecord | null {
  if (typeof raw !== 'string' || !raw) return null;
  try {
    const r = JSON.parse(raw);
    if (!r || typeof r !== 'object' || r.v !== 1) return null;
    if (typeof r.navigatedAtMs !== 'number' || !Number.isFinite(r.navigatedAtMs)) return null;
    return r as UpdateAppliedRecord;
  } catch {
    return null;
  }
}

/**
 * After a reload, the new document compares its own identity to the record.
 * Same as `from` = the deploy did not converge: hold `CONVERGENCE_HOLD_MS`
 * from the attempt before trying again. Returns the instant the hold ends,
 * or 0 when there is nothing to hold for.
 */
export function convergenceHoldUntil(record: UpdateAppliedRecord | null, myIdentity: string | null): number {
  if (!record || !myIdentity || !record.from || !isBundleUpdateRecord(record)) return 0;
  if (record.from !== myIdentity) return 0;
  return record.navigatedAtMs + CONVERGENCE_HOLD_MS;
}

/** The telemetry `update` block, built from the completed record. */
export interface UpdateEvidenceReport {
  fromBundleId: string | null;
  toBundleId: string | null;
  window: UpdateWindowKind;
  boundary: UpdateBoundary;
  zone: string;
  zoneSource: UpdateZoneSource;
  capture: UpdateAppliedRecord['capture'];
  /** Old document's last frame → the new document's cover painted (the true blank). */
  blankMs: number | null;
  /** Cover painted → operator content on the glass (cover held). */
  coverMs: number | null;
  /** The new document runs a different bundle than the one that reloaded. */
  converged: boolean;
  /** Was the server clock offset measured when the window was decided (absent: an older bundle applied it)? */
  clockMeasured?: boolean;
  /** server − device clock, ms, as measured then (null when not measured) — proves device skew directly. */
  clockOffsetMs?: number | null;
}

export function buildUpdateEvidence(record: UpdateAppliedRecord, myIdentity: string | null): UpdateEvidenceReport {
  const span = (a: number | undefined, b: number | undefined): number | null =>
    typeof a === 'number' && typeof b === 'number' && Number.isFinite(a) && Number.isFinite(b) && b >= a
      ? Math.min(Math.round(b - a), 86_400_000)
      : null;
  return {
    fromBundleId: record.from,
    toBundleId: myIdentity,
    window: record.window,
    boundary: record.boundary,
    zone: String(record.zone || 'UTC').slice(0, 64),
    zoneSource: record.zoneSource,
    capture: record.capture,
    blankMs: span(record.navigatedAtMs, record.coverAtMs),
    coverMs: span(record.coverAtMs, record.contentAtMs),
    converged: !!myIdentity && !!record.from && myIdentity !== record.from,
    ...(typeof record.clockMeasured === 'boolean'
      ? {
          clockMeasured: record.clockMeasured,
          clockOffsetMs:
            record.clockMeasured && typeof record.clockOffsetMs === 'number' && Number.isFinite(record.clockOffsetMs)
              ? Math.round(record.clockOffsetMs)
              : null,
        }
      : {}),
  };
}
