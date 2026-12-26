/**
 * screenOps.ts — Calm Operations v3 derivation for the Screens page.
 *
 * Design source: scratch/design/screens-menu/SCREEN-OPERATIONS-V3-DESIGN-HANDOFF.md
 * (§3.1 worst-first priority, §6 assurance strip, §7 filter chips, §8 one
 * dominant status per row, §9 status taxonomy, §15 evidence boundary).
 *
 * ── Why a separate pure module ───────────────────────────────────────
 * Same discipline as `dashboard/district/fleetCommand.ts`: the table, the
 * assurance strip, the filter chips and the drawer are four drawings of ONE
 * derivation, so they can never disagree with each other. Nothing in here
 * touches React, the network, or the wall clock (the single `now` a caller
 * needs is injected, so every age on one render is measured against one
 * instant and every case is unit-testable).
 *
 * ── It invents no new semantics ──────────────────────────────────────
 * Render trust comes from `renderTrust.ts::deriveRenderTrustGrade`; bundle
 * currency from `bundleSkew.ts::deriveBundleSkew`; "behind on content" from
 * `fleetCommand.ts::isContentBehind`. This module's ONLY job is to collapse
 * those independent truths into the ONE dominant, plain-language status the
 * v3 row shows — and to keep the underlying truths separately addressable
 * for the drawer, which is where §3.3 says they belong.
 *
 * ── Evidence honesty (§15) ───────────────────────────────────────────
 *   • Missing data is 'unknown', never green and never zero.
 *   • "Reported content" is what the PLAYER said, never physical proof.
 *   • There is no Downloaded step: `Screen.lastCacheReport` is a
 *     service-worker asset-COVERAGE report (`{playlist:{count,bytes},
 *     emergency:{count,bytes}}`, apps/api/src/telemetry/cache-report.ts) — it
 *     carries no revision identity, so it cannot acknowledge a specific
 *     deployment. §10 says omit rather than infer. Its `downloading` snapshot
 *     (2026-09-27) is a different fact: a file downloading RIGHT NOW, shown as
 *     progress only while fresh (`contentDownload.ts`), never as a milestone.
 *   • Physical display is always 'not-instrumented'.
 */

import {
  deriveRenderTrustGrade,
  idleProofKind,
  PAUSED_PROOF_PREFIX,
  type RenderHealth,
  type RenderTrustGrade,
} from '../renderTrust';
import {
  copy,
  deriveContentDownload,
  downloadLine,
  fmtBytes,
  liveDownload,
  readBackupPlaylist,
  type BackupPlaylist,
  type ContentDownload,
  type OpsMessage,
} from '../contentDownload';
import { ageParts, statusCopy } from './statusCopy';
import { deriveBundleSkew, missedBundleUpdateSinceMs, type BundleHistory, type BundleSkewVariant } from '../bundleSkew';
import { contentBehindCause, PUSH_CONFIRM_GRACE_MS } from '@/components/dashboard/district/fleetCommand';
import { isWindowOpen } from '@/app/player/scheduleWindow';
import { desiredOnAt } from '@/app/player/softSchedule';
import { windowsForScreen, type DisplayScheduleRow } from '@/components/dashboard/district/uptime';
import { derivePanelPowerState, nativeHardOff } from '../display-capabilities';
import { nativeReportAsleep, sleepingReason, type SleepingReason } from '../sleep-awake';
import { templatePosterUrl } from '@/lib/template-poster';
import { templatePreviewOf, type TemplatePreview } from '@/lib/template-preview';
import {
  HARDWARE_CATALOG, PLAYBACK_HITCHING_PCT, PLAYBACK_STALL_HITCHING_MS, gradePlaybackSample, resolveHardwareModel,
} from '@cms/api-types';

// ═══════════════════════════════════════════════════════════════════
// Inputs — the subset of `GET /screens` this surface reads
// ═══════════════════════════════════════════════════════════════════

/** One row of `GET /screens` (apps/api/src/screens/screens.controller.ts list()). */
export interface OpsScreen {
  tenantId?: string;
  sourceTenant?: { id: string; name: string; slug: string } | null;
  faceOfScreenId?: string | null;
  faceIndex?: number | null;
  faceContentMode?: string | null;
  id: string;
  name?: string | null;
  status?: string | null;
  screenGroupId?: string | null;
  screenGroup?: { id: string; name: string; address?: string | null; syncMode?: string | null } | null;
  address?: string | null;
  effectiveAddress?: string | null;
  geoSource?: 'screen' | 'group' | 'tenant' | 'none';
  /**
   * 2026-10-24 — the screen's effective TIME ZONE and where it came from
   * (API `screen-time-zone.ts`: override > location setting > automatic from
   * the address > the device's own). `timezone` is the override column
   * itself; `deviceTimeZone` is what the device reports itself set to. All
   * optional: a payload from before this shipped means "unknown".
   */
  timeZone?: string | null;
  timeZoneSource?: 'screen' | 'location' | 'auto' | 'device';
  timeZoneAuto?: string | null;
  timeZoneAutoFrom?: 'screen' | 'group' | 'location' | null;
  timezone?: string | null;
  deviceTimeZone?: string | null;
  /**
   * 2026-09-16 — server-derived "this screen is frame-locked right now", from
   * `Playlist.syncPlayback` on whatever it is scheduled (plus the legacy group
   * flag). Replaces reading `screenGroup.syncMode` here: a group holds several
   * playlists, so it never answered this question for an individual screen.
   * Resolved by apps/api/src/screens/screen-sync.ts, the same helper the
   * player manifest uses, so the badge cannot disagree with the device.
   */
  syncActive?: boolean | null;
  lastPingAt?: string | null;
  renderHealth?: RenderHealth | null;
  renderStale?: boolean | null;
  lastRenderedAt?: string | null;
  lastRenderedHash?: string | null;
  lastBundleSha?: string | null;
  /**
   * `Screen.lastBundleId` — the identity the player actually decides to
   * RELOAD on (2026-09-21). The commit SHA above moves on every commit,
   * including ones that cannot change a downloaded byte; this only moves
   * when the client bundle can actually differ, so it is what "on the
   * published version" has to be graded against.
   */
  lastBundleId?: string | null;
  /**
   * `Screen.lastVideoReport` (2026-09-24) — the dropped-frame sample the
   * player took from the last <video> it played (`getVideoPlaybackQuality`).
   * The one fact that tells a bad FILE from a struggling PLAYER on the wall.
   */
  lastVideoReport?: VideoPlaybackSample | null;
  lastVideoReportAt?: string | null;
  /**
   * `Screen.pendingRefreshAt` — an outstanding refresh command this screen
   * has NOT acknowledged. There is no persisted ack column: the server
   * CLEARS this field on the value-identity ack (screens.controller.ts
   * `reportRenderProof`), so "not null" IS "not yet confirmed".
   */
  pendingRefreshAt?: string | null;
  /** `Screen.lastPushConnectedAt` — dates a degraded push channel. */
  lastPushConnectedAt?: string | null;
  pushChannel?: 'live' | 'stale' | 'unknown' | null;
  authState?: string | null;
  /**
   * The live game pushed to this screen (`Screen.activeBoardGameId`, resolved
   * tenant-matched by `GET /screens/fleet?view=operations`). While set, the
   * manifest serves the scoreboard INSTEAD of the schedule (DEV-004).
   */
  activeBoardGame?: { id: string; homeTeam: string; awayTeam: string; status?: string | null; sport?: string | null } | null;
  hardwareModel?: string | null;
  resolution?: string | null;
  osInfo?: string | null;
  browserInfo?: string | null;
  /** `Screen.playerVersion` / `managerVersion` — the APK pair the device last reported. */
  playerVersion?: string | null;
  managerVersion?: string | null;
  /** 2026-11-08 — the companion's own health, carried by the Player's signed heartbeat (companionHealth.ts). */
  managerHealth?: import('./companionHealth').ManagerHealthReport | null;
  managerHealthAt?: string | null;
  orientation?: string | null;
  deviceFingerprint?: string | null;
  emergencyStatus?: string | null;
  /** Facts for the Overview's Device card (2026-09-24). All optional; a missing one is simply not shown. */
  ipAddress?: string | null;
  pairedAt?: string | null;
  lastCacheReport?: {
    playlist?: { count?: number; bytes?: number };
    emergency?: { count?: number; bytes?: number };
    /** The file downloading right now (2026-09-27) — read only through
     *  `contentDownload.ts`, which validates it and grades its freshness. */
    downloading?: unknown;
  } | null;
  lastCacheReportAt?: string | null;
  lastCrashAt?: string | null;
  lastCrashMessage?: string | null;
  lastCrashVersion?: string | null;
  /** Native sleep report (`sleep.vb`, `interactive`) — read by the Sleeping status. */
  nativeRuntimeReport?: unknown;
  /**
   * `Screen.playlistFallback` (2026-11-13) — the screen reported it could play
   * nothing in its scheduled playlist and is showing the next one. Written by
   * the API only (both playlists verified in the screen's tenant, names read
   * server-side); null when the schedule's own choice plays. Read only
   * through `backupPlaylistOf`.
   */
  playlistFallback?: unknown;
  nativeRuntimeReportAt?: string | null;
}

/** One row of `GET /schedules` (schedules.controller.ts list()). */
export interface OpsSchedule {
  tenantId?: string;
  id: string;
  playlistId?: string | null;
  screenId?: string | null;
  screenGroupId?: string | null;
  priority?: number | null;
  mode?: string | null;
  isActive?: boolean | null;
  startTime?: string | null;
  endTime?: string | null;
  daysOfWeek?: string | null;
  timeStart?: string | null;
  timeEnd?: string | null;
  playlist?: { id: string; name: string } | null;
}

/**
 * One row of `GET /playlists` — a name, a first still, and (2026-09-24) the
 * item facts the player signs its render proof with, so the Overview can say
 * "Playing <name>" and mean it.
 */
export interface OpsPlaylist {
  tenantId?: string;
  id: string;
  name?: string | null;
  items?: Array<{
    /** `PlaylistItem.id` — the manifest's `item_id`, which the player signs. */
    id?: string | null;
    sequenceOrder?: number | null;
    durationMs?: number | null;
    asset?: {
      id?: string | null;
      fileUrl?: string | null;
      fileHash?: string | null;
      originalName?: string | null;
      mimeType?: string | null;
      /** A video's poster frame (`Asset.posterUrl`, 2026-09-11). */
      posterUrl?: string | null;
    } | null;
  }> | null;
  /** A playlist can BE a board — a template with no items of its own. */
  template?: {
    id?: string | null;
    name?: string | null;
    bgColor?: string | null;
    bgGradient?: string | null;
    bgImage?: string | null;
    screenWidth?: number | null;
    screenHeight?: number | null;
    zones?: Array<{ widgetType: string; defaultConfig?: unknown; x?: number; y?: number; width?: number; height?: number; zIndex?: number | null }> | null;
  } | null;
}

// ═══════════════════════════════════════════════════════════════════
// §9 status taxonomy
// ═══════════════════════════════════════════════════════════════════

export type StatusTone = 'ok' | 'warn' | 'bad' | 'neutral' | 'muted';

/**
 * The ONE dominant condition a row reports (§8: never stack five badges).
 * Ordered here worst-first — `STATUS_RANK` below is derived from this list,
 * so the table's sort order and the taxonomy can never drift apart.
 */
export const STATUS_ORDER = [
  'alert-not-painted',
  'alert-unconfirmed', // emergency on glass, server contact lost
  'not-painting', // reachable, no confirmed picture
  'media-stalled', // video frame frozen, watchdog recovering
  'content-unavailable', // reachable, but none of the scheduled files would load
  'offline', // heartbeat stale
  'revoked', // access removed — cannot be told anything
  'repair-required', // repair credentials before asking for delivery proof
  'content-behind', // an update was SENT and the screen has not confirmed it
  'backup-playlist', // playing — but the BACKUP playlist: the scheduled one cannot play on it
  'syncing', // an update was sent moments ago; inside the normal confirmation window
  'update-missed', // still on a web build replaced longer ago than its update window (2026-12-11)
  'pending', // paired but has never checked in
  'confirming', // brief self-healing render gap
  'downloading', // nothing on glass yet: the new file is downloading
  'showing-previous', // previous content on glass while the new file downloads
  'stale-chronic', // documented long absence of picture proof
  'paused', // alive, content scheduled, paused on the screen by an operator
  'connecting', // alive, still fetching its schedule
  'content-loading', // alive, opening the first item of its schedule
  'idle', // alive, nothing scheduled
  'sleeping', // dark on purpose: on/off schedule, Sleep command or standby
  'unknown', // no evidence capability
  'current', // earned positive evidence
] as const;

export type StatusKey = (typeof STATUS_ORDER)[number];

const STATUS_RANK: Record<StatusKey, number> = STATUS_ORDER.reduce(
  (acc, k, i) => { acc[k] = i; return acc; },
  {} as Record<StatusKey, number>,
);

/** Action verb offered on the row (§8) — one primary, never a menu. */
export type ActionVerb = 'Resync' | 'Retry' | 'Troubleshoot' | 'Re-pair' | 'Set up' | 'View';

export interface StatusDescriptor {
  key: StatusKey;
  tone: StatusTone;
  /** Plain-language dominant status (§9 "Default copy"). */
  label: string;
  /** Optional short age appended after a middot ("18m"). */
  age?: string;
  /** Optional second line of evidence, ONLY when it adds a fact (§8). */
  evidence?: string;
  /** The row's primary action verb. */
  action: ActionVerb;
  /** True when this screen belongs in the "Needs attention" bucket (§7). */
  needsAttention: boolean;
  /** Longer plain-English explanation for the tooltip / drawer banner. */
  detail: string;
  /**
   * The same lines as catalogue references (2026-09-27), present on the
   * states added with download visibility. Components render
   * `t(key, values)` when a reference exists and the English above otherwise.
   */
  messages?: { label?: OpsMessage; evidence?: OpsMessage; detail?: OpsMessage };
}

// ═══════════════════════════════════════════════════════════════════
// Time helpers (pure — `now` is always injected)
// ═══════════════════════════════════════════════════════════════════

/**
 * Compact age ("42s" / "18m" / "3h" / "2d"), or undefined when it cannot be
 * dated. A FUTURE stamp returns undefined on purpose: signage boxes run
 * minutes of clock skew and "-4m" is worse than silence. Copied in spirit
 * from fleetCommand.ts so both surfaces speak one age vocabulary.
 */
export function compactAge(atMs: number | null | undefined, now: number): string | undefined {
  if (atMs == null || !Number.isFinite(atMs)) return undefined;
  const sec = Math.floor((now - atMs) / 1000);
  if (sec < 0) return undefined;
  if (sec < 60) return `${sec}s`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h`;
  return `${Math.floor(hr / 24)}d`;
}

/** The same age spelled out for a sentence ("18 minutes"). */
export function wordyAge(atMs: number | null | undefined, now: number): string | undefined {
  if (atMs == null || !Number.isFinite(atMs)) return undefined;
  const sec = Math.floor((now - atMs) / 1000);
  if (sec < 0) return undefined;
  const plural = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'}`;
  if (sec < 60) return plural(sec, 'second');
  const min = Math.floor(sec / 60);
  if (min < 60) return plural(min, 'minute');
  const hr = Math.floor(min / 60);
  if (hr < 24) return plural(hr, 'hour');
  return plural(Math.floor(hr / 24), 'day');
}

/** Parsed timestamp, or null — an unparseable stamp is no evidence. */
export function msOf(s: string | null | undefined): number | null {
  if (!s) return null;
  const t = Date.parse(s);
  return Number.isFinite(t) ? t : null;
}

// ═══════════════════════════════════════════════════════════════════
// The dominant status (§3.1 order, §9 copy)
// ═══════════════════════════════════════════════════════════════════

export interface DeriveStatusInput {
  screen: OpsScreen;
  /** SHA `/api/build-info` reports as deployed. Null → skew grades unknown. */
  deployedSha: string | null;
  /** `bundleId` `/api/build-info` reports as deployed (2026-09-21) — the
   *  identity the player actually reloads on; preferred over the SHA when
   *  both sides report one. */
  deployedBundleId?: string | null;
  /** When each recent build was replaced (2026-12-11, `useDeployedBundle`).
   *  Without it a pending web update is never a status — quiet, not a guess. */
  deployedHistory?: BundleHistory | null;
  /** On/off schedule rows — lets a scheduled-off screen read "Sleeping". */
  displaySchedules?: DisplayScheduleRow[] | null;
  now: number;
}

/**
 * How long an operator's update may go unconfirmed before the row calls it a
 * problem. The screen itself reloads in seconds; what takes time is the
 * confirmation it reports afterwards — up to ~70 s on a player build that
 * predates the immediate confirmation (2026-09-28) — so 90 s covers that with
 * slack and a genuinely stuck screen still goes red within two minutes.
 *
 * Defined once in fleetCommand.ts (2026-10-12) so the fleet map's "syncing"
 * and this page's "syncing" are the same window.
 */
export { PUSH_CONFIRM_GRACE_MS };

/** Why this screen is asleep on purpose right now, or null (see `sleepingReason`). */
export function sleepReasonOf(
  screen: OpsScreen,
  grade: RenderTrustGrade,
  displaySchedules: DisplayScheduleRow[] | null | undefined,
  now: number,
): SleepingReason | null {
  const windows = displaySchedules?.length
    ? windowsForScreen(
        { id: screen.id, screenGroup: screen.screenGroup ? { id: screen.screenGroup.id } : null },
        displaySchedules,
      )
    : [];
  return sleepingReason({
    panelState: derivePanelPowerState(grade),
    hardOff: nativeHardOff(screen.nativeRuntimeReport, screen.nativeRuntimeReportAt, now),
    reportAsleep: nativeReportAsleep(screen.nativeRuntimeReport, screen.nativeRuntimeReportAt, now),
    scheduleOff: windows.length > 0 && desiredOnAt(windows, now) === false,
  });
}

export function sleepingDescriptor(reason: SleepingReason): StatusDescriptor {
  const bySchedule = reason === 'schedule';
  const label = copy(bySchedule ? 'screens.contentState.sleepingSchedule' : 'screens.contentState.sleeping');
  const detail = copy(bySchedule ? 'screens.contentState.sleepingScheduleDetail' : 'screens.contentState.sleepingDetail');
  return {
    key: 'sleeping',
    tone: 'neutral',
    label: label.en,
    action: 'View',
    needsAttention: false,
    detail: detail.en,
    messages: { label: label.message, detail: detail.message },
  };
}

/**
 * The backup playlist this screen is on (`readBackupPlaylist`), only over a
 * FRESH proof of content: every louder reading has its own status.
 */
export function backupPlaylistOf(screen: OpsScreen, grade: RenderTrustGrade): BackupPlaylist | null {
  return grade === 'painting' ? storedBackupPlaylist(screen) : null;
}

function storedBackupPlaylist(screen: OpsScreen): BackupPlaylist | null {
  return readBackupPlaylist(screen.playlistFallback, screen.lastRenderedHash);
}

/**
 * Collapse every independent truth about one screen into the single
 * dominant condition its row reports.
 *
 * PRECEDENCE — §3.1, verbatim:
 *   1. Emergency delivery or all-clear risk
 *   2. Online but not painting / frozen media
 *   3. Offline
 *   4. Credential repair required
 *   5. Content behind / push channel degraded
 *   6. Missed web player update (a pending one is not a status — 2026-12-11)
 *   7. Healthy (and the calm not-an-alarm states)
 *
 * Credential repair precedes delivery and build skew: a refused device
 * cannot acknowledge a refresh or report its picture until trust is repaired.
 * Repeated Resync requests cannot repair that credential.
 *
 * 2026-09-04: rank 2 ('not painting') no longer beats it for a
 * REPAIR_REQUIRED screen, because the grade function no longer produces
 * 'not-painting' for one. Render proof is a WRITE, and SEC-001 refuses every
 * write from an unproven credential — so missing proof on a downgraded
 * screen is the credential, not the picture, and reporting it as a render
 * fault sent operators to the panel for a problem fixed from this page.
 *
 * 2026-09-27 — the idle proofs are read for what they say (renderTrust.ts
 * `idleProofKind`): "Content unavailable" is a rank-2 fact (online, none of
 * the scheduled files load); downloading, connecting and loading are calm.
 * A FRESH download snapshot (`contentDownload.ts`) adds progress to the calm
 * tier only — it is liveness, never a picture, so it can never talk a stale
 * render proof out of its alarm.
 */
export function deriveScreenStatus({
  screen,
  deployedSha,
  deployedBundleId,
  deployedHistory,
  displaySchedules,
  now,
}: DeriveStatusInput): StatusDescriptor {
  const status = screen.status ?? null;
  const grade = deriveRenderTrustGrade({
    status,
    renderHealth: screen.renderHealth ?? null,
    renderStale: screen.renderStale ?? null,
    lastRenderedAtMs: msOf(screen.lastRenderedAt),
    lastRenderedHash: screen.lastRenderedHash ?? null,
    authState: screen.authState ?? null,
    nowMs: now,
  });


  if (grade === 'alert-not-painted') {
    return {
      key: 'alert-not-painted', tone: 'bad',
      label: 'Alert sent · waiting for this screen to confirm',
      action: 'Troubleshoot', needsAttention: true,
      detail: "This screen hasn't confirmed it is showing the alert yet. If it doesn't confirm within a minute, check it in person.",
      messages: {
        label: { key: 'screens.trust.alertNotPainted' },
        detail: { key: 'screens.trust.alertNotPaintedTitle' },
      },
    };
  }

  // 1 ── an alert is on the glass that the server cannot re-confirm.
  if (grade === 'alert-unconfirmed') {
    return {
      key: 'alert-unconfirmed',
      tone: 'bad',
      label: 'Showing alert · server contact lost',
      age: compactAge(msOf(screen.lastRenderedAt), now),
      action: 'Troubleshoot',
      needsAttention: true,
      detail:
        'This screen is holding an emergency alert it has not been able to re-confirm with the server. Holding is correct — but an all-clear cannot reach it until it reconnects.',
      messages: {
        label: statusCopy('screens.status.alertUnconfirmed').message,
        detail: statusCopy('screens.status.alertUnconfirmedDetail').message,
      },
    };
  }

  // 1b ── dark ON PURPOSE (on/off schedule, Sleep command, vendor standby).
  // Same evidence as the Sleep / Awake buttons (`sleep-awake.ts`); an
  // intended sleep is never "No picture confirmed" — the same call the alert
  // emails make (`intendedDowntime`: display-schedule-off / standby).
  if (status === 'ONLINE' && grade !== 'repair-required') {
    const reason = sleepReasonOf(screen, grade, displaySchedules, now);
    if (reason) return sleepingDescriptor(reason);
  }

  // 2 ── reachable, but the picture is not advancing.
  if (grade === 'not-painting') {
    return {
      key: 'not-painting',
      tone: 'bad',
      label: 'No picture confirmed',
      age: compactAge(msOf(screen.lastRenderedAt), now),
      action: 'Resync',
      needsAttention: true,
      detail:
        'The screen is answering, but it has not confirmed a picture for over five minutes. Send it a resync; if that does not help, someone should look at the panel.',
      messages: { label: { key: 'screens.status.notPainting' }, detail: { key: 'screens.status.notPaintingDetail' } },
    };
  }
  if (grade === 'media-stalled') {
    return {
      key: 'media-stalled',
      tone: 'warn',
      label: 'Video stuck · fixing itself',
      age: compactAge(msOf(screen.lastRenderedAt), now),
      action: 'View',
      needsAttention: true,
      detail:
        'The screen is alive, but its current video has not advanced. The player is recovering on its own — reload, then skip the item.',
      messages: { label: { key: 'screens.status.mediaStalled' }, detail: { key: 'screens.status.mediaStalledDetail' } },
    };
  }
  // 2026-09-27 — the player's "Content unavailable" card (`idle:content-
  // unavailable`): every scheduled file failed to load. It used to read
  // "Screen on · nothing scheduled", which is false twice over.
  if (grade === 'content-unavailable') {
    const label = copy('screens.contentState.unavailable');
    const detail = copy('screens.contentState.unavailableDetail');
    // No age: the idle lane reports every five minutes, so the proof's age
    // would only say where in that cycle we are — not how long it has failed.
    return {
      key: 'content-unavailable',
      tone: 'bad',
      label: label.en,
      action: 'Troubleshoot',
      needsAttention: true,
      detail: detail.en,
      messages: { label: label.message, detail: detail.message },
    };
  }

  // 3 ── not answering at all. The heartbeat owns this row's message.
  if (status === 'REVOKED') {
    return {
      key: 'revoked',
      tone: 'muted',
      label: 'Access removed',
      action: 'View',
      needsAttention: false,
      detail: 'This screen’s access was revoked. Pair it again to bring it back.',
      messages: { label: { key: 'screens.status.revoked' }, detail: { key: 'screens.status.revokedDetail' } },
    };
  }
  if (status === 'PENDING') {
    return {
      key: 'pending',
      tone: 'neutral',
      label: 'Waiting for first check-in',
      action: 'Set up',
      needsAttention: false,
      detail: 'This screen is paired but has not checked in yet. Finish setup on the device.',
      messages: { label: { key: 'screens.status.pending' }, detail: { key: 'screens.status.pendingDetail' } },
    };
  }
  if (status !== 'ONLINE') {
    const pingMs = msOf(screen.lastPingAt);
    const words = wordyAge(pingMs, now);
    return {
      key: 'offline',
      tone: 'bad',
      label: 'Offline',
      age: compactAge(pingMs, now),
      action: 'Troubleshoot',
      needsAttention: true,
      detail: words
        ? `This screen last answered ${words} ago. Check its power and network at the site — it will pick up everything waiting the moment it comes back.`
        : 'This screen is not answering. Check its power and network at the site.',
      messages: {
        label: { key: 'screens.status.offline' },
        detail: words
          ? { key: 'screens.status.offlineDetail', values: ageParts(pingMs, now) }
          : { key: 'screens.status.offlineDetailNoAge' },
      },
    };
  }

  // A refused credential explains missing acknowledgements and picture proof.
  // Show its actual remedy before suggesting another refresh or a web update.
  if (grade === 'repair-required') {
    return {
      key: 'repair-required',
      tone: 'warn',
      label: 'Needs verifying',
      action: 'Re-pair',
      needsAttention: true,
      detail:
        'The screen keeps playing, but until it is verified the server cannot accept its picture reports or update acknowledgements. ' +
        'Open it and tap Verify this screen. The screen confirms on its next check-in.',
      messages: { label: { key: 'screens.status.repairRequired' }, detail: { key: 'screens.status.repairRequiredDetail' } },
    };
  }

  // 4 ── online, but something has not converged. WHICH something decides
  // whether this is an alarm (2026-09-16).
  //
  // Greg, twice in one afternoon: "why is every screen showing its behind? i
  // havent changed anything on the playlists", then "still getting content
  // behind on a few screens....they are online and rotating content right now".
  // Both times every row read "Content behind · Reported: older app version",
  // and both times the cause was a WEB DEPLOY — deployedSha moves out from
  // under the whole fleet at once, and every panel grades stale until it
  // reloads. One of those rows had NOTHING SCHEDULED and still claimed to be
  // behind on content.
  //
  // A stale page bundle is not a content failure. The screen is playing exactly
  // what it was told to play; it is doing so with older app code, and the drift
  // detector reloads it on its own. Calling that "Content behind" in red sends
  // the operator to look for a delivery problem that does not exist — twice, in
  // this case, during a live test.
  const cause = contentBehindCause(
    {
      status,
      lastBundleSha: screen.lastBundleSha ?? null,
      lastBundleId: screen.lastBundleId ?? null,
      pendingRefreshAtMs: msOf(screen.pendingRefreshAt),
      // No persisted ack column — a cleared pendingRefreshAt IS the ack.
      refreshAckMs: null,
    },
    deployedSha,
    deployedBundleId,
  );
  if (cause === 'push-unacked') {
    const pendingMs = msOf(screen.pendingRefreshAt);
    // ── A push that is still inside its normal confirmation window is not a
    // fault (Greg, 2026-09-28). He pressed Resync and the row went red —
    // "Content behind · 6s · Needs attention" — while the screen was already
    // reloading: it reloads within seconds, but the confirmation is a report
    // the screen makes AFTER it is back, and until it lands there is nothing
    // to show. A stale-looking red row seconds after the operator's own click
    // reads as "it failed". Say what is true — sent, waiting — and only turn
    // red once the window has genuinely passed.
    if (pendingMs != null) {
      const sinceMs = now - pendingMs;
      if (sinceMs >= 0 && sinceMs < PUSH_CONFIRM_GRACE_MS) {
        const label = copy('screens.contentState.syncing');
        const evidence = copy('screens.contentState.syncingEvidence');
        const detail = copy('screens.contentState.syncingDetail');
        return {
          key: 'syncing',
          tone: 'neutral',
          label: label.en,
          age: compactAge(pendingMs, now),
          evidence: evidence.en,
          action: 'View',
          needsAttention: false,
          detail: detail.en,
          messages: { label: label.message, evidence: evidence.message, detail: detail.message },
        };
      }
    }
    return {
      key: 'content-behind',
      tone: 'bad',
      label: 'Content behind',
      age: compactAge(pendingMs, now),
      evidence: 'Reported: update not confirmed',
      action: 'Resync',
      needsAttention: true,
      detail: `An update was sent ${wordyAge(pendingMs, now) ?? 'a moment'} ago and this screen has not confirmed it yet.`,
      messages: {
        label: { key: 'screens.status.contentBehind' },
        evidence: { key: 'screens.status.contentBehindEvidence' },
        detail: { key: 'screens.status.contentBehindDetail', values: ageParts(pendingMs, now) },
      },
    };
  }
  // 4b ── (2026-11-13) playing, but the BACKUP playlist. The screen could play
  // nothing in the playlist the schedule put on it and — as its last resort —
  // is showing the next scheduled one (player rule 20). Content is on the
  // glass and it is NOT the content the operator chose, so this is amber and
  // in Needs attention, never the green "Current" (owner: "no one wants the
  // incorrect content to ever be playing on their screen"). Ahead of the
  // web-build note below: which build draws the wrong playlist matters less.
  const backup = backupPlaylistOf(screen, grade);
  if (backup) {
    const label = copy('screens.contentState.backupPlaylist');
    const evidence = copy('screens.contentState.backupPlaylistEvidence', { from: backup.from });
    const detail = copy('screens.contentState.backupPlaylistDetail', { from: backup.from, to: backup.to });
    return {
      key: 'backup-playlist',
      tone: 'warn',
      label: label.en,
      evidence: evidence.en,
      action: 'Troubleshoot',
      needsAttention: true,
      detail: detail.en,
      messages: { label: label.message, evidence: evidence.message, detail: detail.message },
    };
  }
  if (cause === 'stale-bundle') {
    // ── A WAITING UPDATE IS NOT A STATUS (2026-12-11) ──────────────────────
    // This used to be 'app-updating' — "Web player update available", muted,
    // on EVERY row from the moment a web build deployed until each screen's
    // next off-hours window. After a day of deploys the whole Screens page
    // wore it, and the owner: "I want to make sure our web player is
    // auto-updating. I should never even see the status that the player
    // needs an update." Production agreed with him: every running screen
    // took the previous build in its own window (display-off minutes after
    // the deploy, 03:00 local for the rest; screen_events `update-applied`,
    // all converged). A newer build waiting for tonight IS the auto-update
    // working, so such a row falls through to its real state below, and the
    // drawer's Player app fact carries the quiet line.
    //
    // What stays visible is the case that is NOT self-healing: a screen still
    // on a build that was replaced longer ago than its window allows
    // (`UPDATE_MISSED_AFTER_MS`, measured from when its own build was
    // replaced — `/api/build-info?history=1`). That is the panel stuck on old
    // code (the 2026-06-27 launch blocker), which is why silent-always was
    // rejected; it is an exception, with plain words and the remedy.
    //
    // Resync is the row action again (it was removed on 2026-09-21 because
    // every row carried it after every deploy); it is offered now only to a
    // screen that has demonstrably not updated on its own.
    const missedSince = missedBundleUpdateSinceMs(
      {
        status,
        reportedSha: screen.lastBundleSha ?? null,
        deployedSha,
        reportedBundleId: screen.lastBundleId ?? null,
        deployedBundleId,
        history: deployedHistory,
      },
      now,
    );
    if (missedSince !== null) {
      const words = wordyAge(missedSince, now) ?? 'a while';
      return {
        key: 'update-missed',
        tone: 'warn',
        label: 'Hasn’t taken the last player update',
        age: compactAge(missedSince, now),
        evidence: 'Still on an older web player build',
        action: 'Resync',
        needsAttention: true,
        detail:
          `The web player this screen runs was replaced ${words} ago and the screen has not updated since. ` +
          'Screens update on their own when the display is off, when nothing is playing, or overnight. ' +
          'Check that its time zone and on/off schedule are right, or tap Resync to update it now — the picture reloads once.',
        messages: {
          label: { key: 'screens.status.updateMissed' },
          evidence: { key: 'screens.status.updateMissedEvidence' },
          detail: { key: 'screens.status.updateMissedDetail', values: ageParts(missedSince, now) },
        },
      };
    }
  }

  // 5 ── (2026-10-22) a silent live channel is NOT a status any more. It used
  // to be "Push delayed · 14h", amber, in Needs attention — on every screen of
  // a location whose WebSocket was down while the screens' own check-ins kept
  // delivering every change. Greg, from his phone: "the overview screen has so
  // much shit in it again". Delivery is what an operator cares about, and it
  // is already graded above: an update the screen has not taken is
  // 'content-behind', which outranks everything here. So the row shows the
  // screen's real content state, and the channel itself is a fact under the
  // drawer's Technical details (`deriveDeviceFacts` → Network) and the
  // "Push delayed" filter chip, which still finds these screens.

  // 7 ── the calm tier. None of these is an alarm.
  if (grade === 'checking') {
    return {
      key: 'confirming',
      tone: 'warn',
      label: 'Confirming picture…',
      age: compactAge(msOf(screen.lastRenderedAt), now),
      action: 'View',
      needsAttention: false,
      detail:
        'The screen paused its picture check-ins a moment ago — usually a reload or an update in progress. This becomes an alert only if it stays quiet past five minutes.',
      messages: { label: { key: 'screens.status.confirming' }, detail: { key: 'screens.status.confirmingDetail' } },
    };
  }
  if (grade === 'stale-chronic') {
    return {
      key: 'stale-chronic',
      tone: 'muted',
      label: 'No picture confirmed',
      age: compactAge(msOf(screen.lastRenderedAt), now),
      action: 'View',
      needsAttention: false,
      detail:
        'This screen has not confirmed a picture in over 48 hours. Long-idle screens and older player versions both land here — worth a look when convenient.',
      messages: { label: { key: 'screens.status.notPainting' }, detail: { key: 'screens.status.staleChronicDetail' } },
    };
  }
  if (grade === 'paused') {
    // 2026-09-01 (TC22 field find): an operator paused playback on the
    // screen itself and this row said "nothing scheduled" while a playlist
    // was assigned — false information. The player now proves the pause
    // under its own prefix (see PAUSED_PROOF_PREFIX); say what it proves.
    return {
      key: 'paused',
      tone: 'neutral',
      label: 'Paused on the screen',
      age: compactAge(msOf(screen.lastRenderedAt), now),
      action: 'View',
      needsAttention: false,
      detail:
        'Someone paused playback on the screen itself (remote: Back, then Stop). The scheduled content is still assigned and plays again as soon as Resume is pressed on the screen.',
      messages: { label: { key: 'screens.status.paused' }, detail: { key: 'screens.status.pausedDetail' } },
    };
  }

  // ── Downloads (2026-09-27) ──────────────────────────────────────────
  // Only here, in the calm tier, and only over a FRESH proof (every alarm
  // above has already returned): the snapshot proves bytes are arriving,
  // not that anything is painted. It is also fresher than an idle proof —
  // the idle lane posts every five minutes, the cache report every minute —
  // so over any idle reading it says what the screen is doing right now.
  const download = liveDownload(deriveContentDownload(screen, now));
  const idleFamily = grade === 'idle' || grade === 'connecting' || grade === 'content-loading' || grade === 'unknown';
  const fileEvidence = (d: ContentDownload | null) => (d?.fileName ? { evidence: d.fileName } : {});
  if (download?.state === 'held' && (grade === 'painting' || grade === 'downloading' || idleFamily)) {
    // The previous content stays on glass until the new file is complete.
    const label = downloadLine('showing-previous', download);
    const detail = copy('screens.contentState.showingPreviousDetail');
    return {
      key: 'showing-previous',
      tone: 'neutral',
      label: label.en,
      ...fileEvidence(download),
      action: 'View',
      needsAttention: false,
      detail: detail.en,
      messages: { label: label.message, detail: detail.message },
    };
  }
  if (grade === 'downloading' || (download && idleFamily)) {
    // Nothing on glass to keep: the player's own download splash. Progress
    // only from a fresh snapshot; the proof alone says "downloading".
    const label = downloadLine('downloading', download);
    const detail = copy('screens.contentState.downloadingDetail');
    return {
      key: 'downloading',
      tone: 'neutral',
      label: label.en,
      ...fileEvidence(download),
      action: 'View',
      needsAttention: false,
      detail: detail.en,
      messages: { label: label.message, detail: detail.message },
    };
  }
  if (grade === 'connecting') {
    const label = copy('screens.contentState.connecting');
    const detail = copy('screens.contentState.connectingDetail');
    return {
      key: 'connecting',
      tone: 'neutral',
      label: label.en,
      action: 'View',
      needsAttention: false,
      detail: detail.en,
      messages: { label: label.message, detail: detail.message },
    };
  }
  if (grade === 'content-loading') {
    const label = copy('screens.contentState.loading');
    const detail = copy('screens.contentState.loadingDetail');
    return {
      key: 'content-loading',
      tone: 'neutral',
      label: label.en,
      action: 'View',
      needsAttention: false,
      detail: detail.en,
      messages: { label: label.message, detail: detail.message },
    };
  }
  if (grade === 'idle') {
    return {
      key: 'idle',
      tone: 'neutral',
      label: 'Screen on · nothing scheduled',
      action: 'View',
      needsAttention: false,
      detail: 'The screen is on and working — there is just no content scheduled for it yet.',
      messages: { label: { key: 'screens.status.idle' }, detail: { key: 'screens.status.idleDetail' } },
    };
  }
  if (grade === 'unknown') {
    return {
      key: 'unknown',
      tone: 'muted',
      label: 'Can’t confirm picture yet',
      action: 'View',
      needsAttention: false,
      detail:
        'This screen’s player app is too old to confirm its picture, or it just paired. Not a failure — update the player app to get picture confirmations.',
      messages: { label: { key: 'screens.status.unknown' }, detail: { key: 'screens.status.unknownDetail' } },
    };
  }
  // The new content is on glass and another of its files is still
  // downloading behind it: still Current, and the row says so underneath.
  const background = download?.state === 'downloading' ? downloadLine('background', download) : null;
  return {
    key: 'current',
    tone: 'ok',
    label: 'Current',
    age: compactAge(msOf(screen.lastRenderedAt), now),
    ...(background ? { evidence: background.en } : {}),
    messages: {
      label: { key: 'screens.status.current' },
      ...(background ? { evidence: background.message } : {}),
      detail: { key: 'screens.status.currentDetail' },
    },
    action: 'View',
    needsAttention: false,
    // 2026-09-01 (Codex truth audit): this used to say "confirmed the
    // published content is on the glass" — the app version + a fresh
    // picture are both real evidence, but there is no expected-content-
    // signature to compare against yet, so this must stop short of
    // claiming the exact intended revision is proven on screen.
    detail: 'This screen is running the latest app version and confirmed a fresh picture.',
  };
}

// ═══════════════════════════════════════════════════════════════════
// §10 Overview — expected vs REPORTED content, and the evidence chain
// ═══════════════════════════════════════════════════════════════════

/** What the Expected preview is actually a picture of.
 *  'still'  — the first image in the playlist
 *  'frame'  — the first frame of the first video (browser-decoded, muted)
 *  'website'— a website: `thumbnailUrl` is the PAGE's address, not a picture —
 *             draw it with WebsitePreviewThumb, never as an <img src>
 *  'board'  — the template's pre-rendered poster: the board's PRISTINE look,
 *             so operator brand/text overrides are NOT reflected in it
 *  'tint'   — no image exists; the board's own background colour/gradient
 *  'none'   — there is genuinely nothing to show */
export type ExpectedThumbnailKind = 'still' | 'frame' | 'board' | 'website' | 'tint' | 'none';

export interface ExpectedContent {
  /** The playlist scheduled to win on this screen right now, if any. */
  name: string | null;
  /** Its id (2026-09-24), so the player's render proof can be matched to it. */
  playlistId: string | null;
  /** The board it is laid onto, when the playlist is template-backed. */
  templateId: string | null;
  /**
   * The render proof the player would sign for exactly this content
   * (`pl:<sig>`, see `playlistRenderSignature`), rebuilt from the same item
   * facts the manifest serves — so `deriveReportedContent` can say "Playing
   * <name>" only when the screen's own report says so. Null when the items
   * cannot be signed (no item ids), in which case nothing is claimed.
   */
  renderSignature: string | null;
  /** An EXPECTED preview of that playlist, never a capture of the glass.
   *  `thumbnailKind` says what it actually is so the UI never implies a
   *  poster of a board is a photograph of the screen. */
  templatePreview?: TemplatePreview | null;
  /** Every image of a multi-image playlist, in play order (`thumbnailKind`
   *  'still' only) — what a hover walks through. The first is `thumbnailUrl`. */
  thumbnailFrames?: Array<{ url: string }>;
  thumbnailUrl: string | null;
  thumbnailKind: ExpectedThumbnailKind;
  /** Paintable background of a board we have no poster for — last resort so a
   *  template-backed playlist is never a blank grey box. */
  thumbnailTint: string | null;
  /** A video's poster frame, when the preview is a video (`thumbnailKind`
   *  'frame'). Null = no poster yet; the tile falls back to a first frame. */
  posterUrl: string | null;
  /** True when the winning schedule targets the group, not the screen. */
  viaGroup: boolean;
  /** A schedule exists but its day/time window is closed right now. */
  windowClosed: boolean;
  /**
   * A live game owns this screen (DEV-004): the manifest's scoreboard branch
   * returns before the schedule, so the game — not the playlist — is what
   * the screen is told to show. `name` carries its label.
   */
  game?: { id: string; label: string; status: string | null } | null;
  /**
   * The video files of the scheduled playlist (the manifest's current items),
   * so the Technical details can show measurements for the file playing NOW
   * and nothing older. Absent/empty = no video is scheduled.
   */
  videoFiles?: CurrentVideoFile[];
}

/** One video the screen is scheduled to play — matched by hash, id, url or name. */
export interface CurrentVideoFile {
  assetId?: string | null;
  hash?: string | null;
  url?: string | null;
  name?: string | null;
}

/** The video items of a playlist, in the shape the matchers below read. */
export function videoFilesOf(pl: OpsPlaylist | undefined): CurrentVideoFile[] {
  return (pl?.items ?? [])
    .filter((i) => i.asset?.fileUrl && (i.asset.mimeType ?? '').startsWith('video/'))
    .map((i) => ({
      assetId: i.asset?.id ?? null,
      hash: i.asset?.fileHash ?? null,
      url: i.asset?.fileUrl ?? null,
      name: i.asset?.originalName ?? null,
    }));
}

/**
 * Is this measured file one of the videos the screen is playing now? Matches
 * on hash, asset id, URL, then file name. No scheduled video = nothing is
 * current, so every older measurement is "earlier" (never shown as live).
 */
export function isCurrentVideo(
  f: { sha256?: string | null; assetId?: string | null; url?: string | null; name?: string | null },
  current: CurrentVideoFile[] | null | undefined,
): boolean {
  if (!current || current.length === 0) return false;
  const fname = f.name ?? (f.url ? videoSampleName(f.url) : null);
  return current.some((c) => {
    if (c.hash && f.sha256 && c.hash === f.sha256) return true;
    if (c.assetId && f.assetId && c.assetId === f.assetId) return true;
    if (c.url && f.url && c.url.split(/[?#]/)[0] === f.url.split(/[?#]/)[0]) return true;
    const names = [c.name, c.url ? videoSampleName(c.url) : null].filter(Boolean);
    return !!fname && names.includes(fname);
  });
}

/** The honest empty answer: nothing scheduled, nothing to preview. */
const NOTHING_SCHEDULED: ExpectedContent = Object.freeze({
  name: null,
  playlistId: null,
  templateId: null,
  renderSignature: null,
  thumbnailUrl: null,
  thumbnailKind: 'none',
  thumbnailTint: null,
  posterUrl: null,
  viaGroup: false,
  windowClosed: false,
});

/**
 * The render proof the player signs for a playlist: `pl:` + one
 * `<sequence>|<durationMs>|<item id>` per item, in order, joined by `||` —
 * the recipe in apps/web/src/app/player/page.tsx (`currentPlaylistSigRef`),
 * fed by the same PlaylistItem facts the manifest serializes
 * (screens.controller.ts: `item_id` / `duration_ms` / `sequence`). Rebuilt
 * here from `GET /playlists` so the dashboard can recognise its own schedule
 * in `Screen.lastRenderedHash`. Null when an item has no id: then nothing
 * can be matched honestly, and the Overview says "a playlist" instead.
 *
 * If either side of this recipe changes, the other changes in the same
 * commit — otherwise every screen silently stops reading "Playing <name>".
 */
export function playlistRenderSignature(pl: OpsPlaylist | null | undefined): string | null {
  const items = pl?.items ?? [];
  if (items.length === 0) return null;
  const ordered = items
    .map((it, idx) => ({ it, idx }))
    .sort((a, b) => (a.it.sequenceOrder ?? a.idx) - (b.it.sequenceOrder ?? b.idx) || a.idx - b.idx);
  const parts: string[] = [];
  for (const { it, idx } of ordered) {
    if (!it.id) return null;
    parts.push(`${it.sequenceOrder ?? idx}|${it.durationMs ?? 0}|${it.id}`);
  }
  return `pl:${parts.join('||')}`;
}

/**
 * Does a stored render proof name this signature? The API keeps the first
 * 128 characters of what the player sent (64 on the legacy route), so a long
 * playlist's proof is a PREFIX of its signature. A prefix that covers at
 * least the whole first item is a match; anything shorter is not evidence.
 */
export function renderProofMatches(signature: string | null, proof: string | null | undefined): boolean {
  if (!signature || !proof) return false;
  if (proof === signature) return true;
  if (!signature.startsWith(proof)) return false;
  const firstItemEnd = signature.indexOf('||');
  const minimum = firstItemEnd === -1 ? signature.length : firstItemEnd;
  return proof.length >= minimum;
}

/**
 * Which playlist is scheduled to be on this screen right now.
 *
 * Mirrors `apps/api/src/screens/effective-schedule.ts::orderSchedulesForManifest`
 * EXACTLY — replace rows before append, screen-pin before group, higher
 * priority, newest startTime, stable id — and then applies the player's own
 * rule: the first replace winner whose window is open. Two implementations of
 * one precedence is how a dashboard ends up naming content the glass never
 * shows, so if that file changes, change this in the same commit.
 */
export function deriveExpectedContent(
  screen: OpsScreen,
  schedules: OpsSchedule[],
  playlistById: Map<string, OpsPlaylist>,
  now: number,
): ExpectedContent {
  // A pushed live game outranks every schedule — the same order as the
  // manifest (emergency, then the scoreboard, then the schedule). Naming the
  // playlist here is how the dashboard said "playlist not updated" about a
  // screen that was correctly showing a game (Muse beta DEV-004).
  const game = screen.activeBoardGame;
  if (game?.id) {
    const label = `${game.homeTeam} vs ${game.awayTeam}`;
    return { ...NOTHING_SCHEDULED, name: label, game: { id: game.id, label, status: game.status ?? null } };
  }
  const mine = schedules.filter(
    (s) =>
      s.isActive !== false &&
      (!screen.tenantId || !s.tenantId || s.tenantId === screen.tenantId) &&
      ((s.screenId && s.screenId === screen.id) ||
        (s.screenGroupId && screen.screenGroupId && s.screenGroupId === screen.screenGroupId)),
  );
  if (!mine.length) return NOTHING_SCHEDULED;

  const startMs = (s: OpsSchedule) => msOf(s.startTime) ?? 0;
  // The fallback tier (always-on at a negative priority — a time-limited
  // publish keeps the always-on playlist it landed on as the fallback outside
  // its hours, launch QA U15) rides after every other replace rule, exactly as
  // effective-schedule.ts key 0 orders it.
  const isFallbackTier = (s: OpsSchedule) =>
    (s.priority ?? 0) < 0 && !s.daysOfWeek && !s.timeStart && !s.timeEnd;
  const ranked = [...mine].sort((a, b) => {
    const aAppend = (a.mode ?? 'replace') === 'append' ? 1 : 0;
    const bAppend = (b.mode ?? 'replace') === 'append' ? 1 : 0;
    if (aAppend !== bAppend) return aAppend - bAppend;
    if (!aAppend) {
      const aFallback = isFallbackTier(a) ? 1 : 0;
      const bFallback = isFallbackTier(b) ? 1 : 0;
      if (aFallback !== bFallback) return aFallback - bFallback;
    }
    const aPin = a.screenId ? 0 : 1;
    const bPin = b.screenId ? 0 : 1;
    if (aPin !== bPin) return aPin - bPin;
    const ap = a.priority ?? 0;
    const bp = b.priority ?? 0;
    if (ap !== bp) return bp - ap;
    const at = startMs(a);
    const bt = startMs(b);
    if (at !== bt) return bt - at;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });

  const nowDate = new Date(now);
  const replaceRows = ranked.filter((s) => (s.mode ?? 'replace') !== 'append');
  const open = replaceRows.find((s) => isWindowOpen(s, nowDate));
  const winner = open ?? replaceRows[0] ?? ranked[0];
  if (!winner) return NOTHING_SCHEDULED;

  const pl = winner.playlistId ? playlistById.get(winner.playlistId) : undefined;
  const preview = previewOf(pl);

  return {
    name: winner.playlist?.name ?? pl?.name ?? null,
    playlistId: winner.playlistId ?? pl?.id ?? null,
    templateId: pl?.template?.id ?? null,
    renderSignature: playlistRenderSignature(pl),
    templatePreview: preview.templatePreview,
    ...(preview.frames ? { thumbnailFrames: preview.frames } : {}),
    thumbnailUrl: preview.url,
    thumbnailKind: preview.kind,
    thumbnailTint: preview.tint,
    posterUrl: preview.posterUrl,
    videoFiles: videoFilesOf(pl),
    viaGroup: !winner.screenId,
    windowClosed: !open,
  };
}

/**
 * The best EXPECTED picture of a playlist, in descending order of directness.
 *
 * The operator's report (2026-09-01) was that only image playlists previewed:
 * a playlist that IS a board, or holds only video, showed a blank grey box.
 * Measured across the fleet at the time: 42 playlists previewed, 49 did not
 * (24 board-backed, 15 html/pdf, 10 video-only).
 *
 * Order matters. A playlist's OWN media outranks the board it is laid onto,
 * because that media is the thing that changes; the board poster is the
 * pristine template. Each step is honest about what it produced — see
 * ExpectedThumbnailKind — so no caller can present a board poster as evidence
 * of what is on the glass.
 */
export function previewOf(
  pl: OpsPlaylist | undefined,
): { url: string | null; kind: ExpectedThumbnailKind; tint: string | null; posterUrl: string | null; templatePreview?: TemplatePreview | null; frames?: Array<{ url: string }> } {
  const templatePreview = templatePreviewOf(pl?.template);
  if (templatePreview) return { url: templatePosterUrl(pl?.template?.zones), kind: 'board', tint: null, posterUrl: null, templatePreview };
  const items = pl?.items ?? [];
  // The images in PLAY order — the same ordering playlistRenderSignature uses
  // (sequenceOrder, falling back to position) — so "first slide" is the slide the
  // screen opens on, and a hover walks them the way they play.
  const images = items
    .map((item, index) => ({ item, index }))
    .filter(({ item }) => item.asset?.fileUrl && (item.asset.mimeType ?? '').startsWith('image/'))
    .sort((a, b) => (a.item.sequenceOrder ?? a.index) - (b.item.sequenceOrder ?? b.index) || a.index - b.index)
    .map(({ item }) => item.asset!.fileUrl!);
  if (images.length) {
    return { url: images[0], kind: 'still', tint: null, posterUrl: null, ...(images.length > 1 ? { frames: images.map((url) => ({ url })) } : {}) };
  }

  // A video previews as its poster frame when the API has cut one
  // (2026-09-24) — a plain image that paints on every browser and every
  // input; the tile falls back to a browser-decoded first frame without it.
  const videoItem = items.find((i) => i.asset?.fileUrl && (i.asset.mimeType ?? '').startsWith('video/'));
  const video = videoItem?.asset?.fileUrl;
  if (video) return { url: video, kind: 'frame', tint: null, posterUrl: videoItem?.asset?.posterUrl ?? null };

  const website = items.find(i => i.asset?.fileUrl && i.asset.mimeType === 'text/html')?.asset?.fileUrl;
  if (website) return { url: website, kind: 'website', tint: null, posterUrl: null };

  // A board with no media of its own. `allowCustomized` because the caller's
  // only alternative is a blank box: a table row cannot mount a live 4K frame,
  // and "which board is this" is still worth answering. Callers label it as
  // the template's own look, never as the operator's customized result.
  const poster = templatePosterUrl(pl?.template?.zones, { allowCustomized: true });
  if (poster) return { url: poster, kind: 'board', tint: null, posterUrl: null };

  const t = pl?.template;
  const tint = t?.bgImage
    ? (t.bgImage.trim().startsWith('url(') ? t.bgImage : `url(${t.bgImage})`)
    : (t?.bgGradient || t?.bgColor || null);
  if (tint) return { url: null, kind: 'tint', tint, posterUrl: null };

  return { url: null, kind: 'none', tint: null, posterUrl: null };
}

/**
 * The preview's address — when, and only when, it is a PICTURE a plain `<img>`
 * can draw: an image playlist's first slide, or a board's poster. A website's
 * address (`kind: 'website'`) is a page, a video's is a file; putting either in
 * an `<img src>` is a broken image, so callers that only have an `<img>` (the
 * fleet map's screen tiles) take their address from here and show their brand
 * plate otherwise.
 */
export function imageUrlOfPreview(preview: { url: string | null; kind: ExpectedThumbnailKind }): string | null {
  return preview.url && (preview.kind === 'still' || preview.kind === 'board') ? preview.url : null;
}

/**
 * What the PLAYER told us it is running. Never physical — the dashboard
 * cannot see the panel, only the player's own report.
 *
 * 2026-09-24 rewrite. Greg, on the old "Reported content · On the published
 * version" card: "what is this menu even telling me? it doesnt show that the
 * content was pushed but i know its playing". That card answered a different
 * question (is the player APP current?) under a heading about content. This
 * one reads the render proof the player signs every ~30 s
 * (`Screen.lastRenderedHash`): which KIND of thing is on the glass — a
 * playlist, a board, the waiting screen, a pause, a stuck video, an alert —
 * and, for a playlist or board, whether it is THE scheduled one, by matching
 * the proof against the signature rebuilt from the schedule
 * (`ExpectedContent.renderSignature`). It claims "Playing <name>" only on a
 * match; anything it cannot match is "a playlist", never an accusation. The
 * app-version fact survives as its own line (`app`).
 */
/** A pending resync older than this is a warning, not "in progress". */
export const UPDATE_STUCK_MS = 2 * 60_000;

export type ReportedState =
  | 'confirmed' // playing exactly what is scheduled
  | 'playing' // playing a playlist or board that cannot be matched to the schedule
  | 'updating' // a resync was sent and the screen has not confirmed yet (under 2 min)
  | 'behind' // an update is outstanding, or the schedule is not on the glass yet
  | 'idle' // the waiting screen, with nothing scheduled (or the window closed)
  | 'paused' // paused on the screen itself
  | 'stalled' // the current video is not advancing; the player is recovering
  | 'emergency' // an alert is on the glass
  | 'downloading' // nothing on glass yet: the new file is downloading (2026-09-27)
  | 'held' // the previous content stays on glass while the new file downloads
  | 'unavailable' // the player's "Content unavailable" card — no scheduled file loads
  | 'loading' // the schedule is picked up; the first item is opening
  | 'unknown'; // offline, or no proof at all

export interface ReportedContent {
  state: ReportedState;
  /** One plain line — the exact fact, never a guess. */
  line: string;
  /** Secondary evidence, when there is any. */
  detail?: string;
  /** The player APP's version — a separate fact, never dressed up as content. */
  app: { state: 'current' | 'updating' | 'missed' | 'unknown'; line: string | null };
  /**
   * The line / detail as catalogue references. `confirmed` is the sentence
   * "Confirmed 5 minutes ago." that ends some details; it is rendered after
   * `detail`.
   */
  messages?: { line?: OpsMessage; detail?: OpsMessage; confirmed?: OpsMessage };
  /**
   * A FRESH download the player reported, when one is in flight (never a
   * stale one). On 'downloading' / 'held' it is the story; on a playing
   * state it is a file still downloading behind the content on glass.
   */
  download?: ContentDownload | null;
  /** That background download's line, when the content itself is playing. */
  downloadLine?: { en: string; message: OpsMessage } | null;
}

function deriveAppVersion(
  screen: OpsScreen,
  deployedSha: string | null,
  deployedBundleId?: string | null,
  deployedHistory?: BundleHistory | null,
  now: number = Date.now(),
): ReportedContent['app'] {
  const input = {
    status: screen.status,
    reportedSha: screen.lastBundleSha ?? null,
    deployedSha,
    reportedBundleId: screen.lastBundleId ?? null,
    deployedBundleId,
  };
  const skew: BundleSkewVariant = deriveBundleSkew(input);
  if (skew === 'stale') {
    // 2026-12-11: waiting for the off-hours window is the normal case — one
    // calm line in the drawer, never a warning. Only a MISSED window warns.
    if (missedBundleUpdateSinceMs({ ...input, history: deployedHistory }, now) !== null) {
      return { state: 'missed', line: 'Web player: has not taken the last update — tap Resync to update it now.' };
    }
    return { state: 'updating', line: 'Web player: a newer build installs itself at the next quiet moment.' };
  }
  if (skew === 'unknown') return { state: 'unknown', line: null };
  return { state: 'current', line: 'Web player: current build.' };
}

/** A line of `screens.reported` as a catalogue reference. */
const reportedMsg = (key: string, values?: OpsMessage['values']): OpsMessage =>
  values ? { key: `screens.reported.${key}`, values } : { key: `screens.reported.${key}` };

export function deriveReportedContent(
  screen: OpsScreen,
  deployedSha: string | null,
  now: number,
  deployedBundleId?: string | null,
  expected?: ExpectedContent | null,
  deployedHistory?: BundleHistory | null,
): ReportedContent {
  const app = deriveAppVersion(screen, deployedSha, deployedBundleId, deployedHistory, now);
  // DEV-004: a screen whose credential the server refused cannot report what
  // it shows — its last proof is from before, however recent it looks. Say
  // that, instead of replaying stale proof as "current content".
  if (screen.authState === 'REPAIR_REQUIRED') {
    const line = copy('screens.contentState.needsRepair');
    const detail = copy('screens.contentState.needsRepairDetail');
    return { state: 'unknown', line: line.en, detail: detail.en, app, messages: { line: line.message, detail: detail.message } };
  }
  if (screen.status !== 'ONLINE') {
    const heard = wordyAge(msOf(screen.lastPingAt), now);
    const detailMsg = heard
      ? reportedMsg('notReportingHeard', ageParts(msOf(screen.lastPingAt), now))
      : reportedMsg('notReportingDetail');
    return {
      state: 'unknown',
      line: 'Not reporting',
      detail: heard
        ? `This screen isn’t answering, so it can’t say what it is playing. Last heard from ${heard} ago.`
        : 'This screen isn’t answering, so it can’t say what it is playing.',
      app,
      messages: { line: reportedMsg('notReporting'), detail: detailMsg },
    };
  }

  const proof = screen.lastRenderedHash ?? '';
  const confirmedAgo = wordyAge(msOf(screen.lastRenderedAt), now);
  const dated = (text: string) => (confirmedAgo ? `${text} Confirmed ${confirmedAgo} ago.` : text);
  const datedMsgs = (line: string, detail: string): ReportedContent['messages'] => ({
    line: reportedMsg(line),
    detail: reportedMsg(detail),
    ...(confirmedAgo ? { confirmed: reportedMsg('confirmed', ageParts(msOf(screen.lastRenderedAt), now)) } : {}),
  });
  const pendingMs = msOf(screen.pendingRefreshAt);
  const scheduled = expected?.name ?? null;

  // The alert proofs first — the same precedence the status grade uses.
  if (proof.startsWith('unconfirmed|em:')) {
    return {
      state: 'emergency',
      line: 'Showing an emergency alert',
      detail: 'The screen is holding an alert it has not been able to re-confirm with the server.',
      app,
      messages: { line: reportedMsg('alert'), detail: reportedMsg('alertUnconfirmed') },
    };
  }
  if (proof.startsWith('em:')) {
    return { state: 'emergency', line: 'Showing an emergency alert', detail: dated('The alert is on the glass.'), app, messages: datedMsgs('alert', 'alertOnGlass') };
  }
  if (proof.startsWith('stall|')) {
    return {
      state: 'stalled',
      line: 'Video stuck',
      detail: 'The current video stopped advancing; the player is restarting it on its own.',
      app,
      messages: { line: reportedMsg('videoStuck'), detail: reportedMsg('videoStuckDetail') },
    };
  }
  if (proof.startsWith(PAUSED_PROOF_PREFIX)) {
    return {
      state: 'paused',
      line: 'Paused on the screen',
      detail: 'Someone paused playback on the screen itself. It resumes from the screen.',
      app,
      messages: { line: reportedMsg('paused'), detail: reportedMsg('pausedDetail') },
    };
  }
  // An outstanding update outranks whatever is on the glass: until the screen
  // echoes it back, what it shows may be the previous content.
  if (pendingMs != null) {
    if (now - pendingMs < UPDATE_STUCK_MS) {
      const line = copy('screens.contentState.updating');
      return { state: 'updating', line: line.en, app, messages: { line: line.message } };
    }
    const line = copy('screens.contentState.updatingStuck');
    return { state: 'behind', line: line.en, app, messages: { line: line.message } };
  }

  // ── What the idle proofs and the download snapshot say (2026-09-27) ──
  const idleKind = idleProofKind(proof);

  // DEV-004: a live game owns the screen. It is shown INSTEAD of the
  // schedule, so a board/playlist proof is the game, not "not the scheduled
  // board". Without a dated picture proof, say the game is assigned but not
  // yet confirmed — never "Playing" it.
  if (expected?.game) {
    if (confirmedAgo && idleKind === null) {
      const line = copy('screens.contentState.game', { game: expected.game.label });
      const detail = copy('screens.contentState.gameDetail');
      return { state: 'playing', line: line.en, detail: detail.en, app, messages: { line: line.message, detail: detail.message } };
    }
    const line = copy('screens.contentState.gameNotConfirmed', { game: expected.game.label });
    const detail = copy('screens.contentState.gameNotConfirmedDetail');
    return { state: 'unknown', line: line.en, detail: detail.en, app, messages: { line: line.message, detail: detail.message } };
  }
  const download = liveDownload(deriveContentDownload(screen, now));
  const said = (
    state: ReportedState,
    line: { en: string; message: OpsMessage },
    detail: { en: string; message: OpsMessage },
    withDownload?: ContentDownload | null,
  ): ReportedContent => ({
    state,
    line: line.en,
    detail: detail.en,
    app,
    messages: { line: line.message, detail: detail.message },
    ...(withDownload ? { download: withDownload } : {}),
  });
  if (idleKind === 'unavailable') {
    return said('unavailable', copy('screens.contentState.unavailable'), copy('screens.contentState.unavailableDetail'));
  }
  // A fresh snapshot outranks an idle proof (a minute old at most, against up
  // to five), and a hold outranks the old content's own proof: the player is
  // saying the NEW content is waiting behind what is on glass.
  if (download?.state === 'held') {
    return said(
      'held',
      downloadLine('showing-previous', download),
      copy('screens.contentState.showingPreviousDetail'),
      download,
    );
  }
  if (idleKind === 'downloading' || (download && (idleKind !== null || !proof))) {
    return said(
      'downloading',
      downloadLine('downloading', download),
      copy('screens.contentState.downloadingDetail'),
      download,
    );
  }
  if (idleKind === 'loading') {
    return said('loading', copy('screens.contentState.loading'), copy('screens.contentState.loadingDetail'));
  }
  // A file still downloading behind content that plays: the content line
  // below stands, and the card adds this one.
  const background = download ? downloadLine('background', download) : null;
  const withBackground = (r: ReportedContent): ReportedContent =>
    background ? { ...r, download, downloadLine: background } : r;

  if (idleKind !== null) {
    if (scheduled && !expected?.windowClosed) {
      return {
        state: 'behind',
        line: 'Not showing the schedule yet',
        detail: dated('The screen is on its waiting screen and has not picked up the scheduled playlist.'),
        app,
        messages: datedMsgs('notYet', 'notYetDetail'),
      };
    }
    return {
      state: 'idle',
      line: 'Nothing playing',
      detail: dated(
        scheduled
          ? 'The scheduled playlist is outside its time window, so the screen shows its waiting screen.'
          : 'No playlist is scheduled, so the screen shows its waiting screen.',
      ),
      app,
      messages: datedMsgs('nothing', scheduled ? 'nothingWindow' : 'nothingScheduled'),
    };
  }
  // 2026-11-13 — on its BACKUP playlist (player rule 20). Only where the
  // proof is NOT the scheduled content's own: a proof that matches says the
  // first choice is back, whatever the stored state still reads for a tick.
  const backup = storedBackupPlaylist(screen);
  const backupSaid = (): ReportedContent =>
    withBackground(
      said(
        'playing',
        copy('screens.contentState.backupPlaylist'),
        copy('screens.contentState.backupPlaylistDetail', { from: backup?.from ?? '', to: backup?.to ?? '' }),
      ),
    );
  if (proof.startsWith('tpl:')) {
    const boardId = proof.slice('tpl:'.length).split(':')[0];
    if (expected?.templateId && boardId === expected.templateId) {
      return withBackground({ state: 'confirmed', line: `Playing ${scheduled}`, app, messages: { line: reportedMsg('playing', { name: scheduled ?? '' }) } });
    }
    if (backup) return backupSaid();
    return withBackground({
      state: 'playing',
      line: 'Playing a board',
      detail: dated(
        scheduled
          ? 'Not the board scheduled right now. It updates on its own.'
          : 'Nothing is scheduled for this screen, yet a board is playing.',
      ),
      app,
      messages: datedMsgs('board', scheduled ? 'boardOther' : 'boardUnscheduled'),
    });
  }
  if (proof.startsWith('pl:')) {
    if (renderProofMatches(expected?.renderSignature ?? null, proof)) {
      return withBackground({ state: 'confirmed', line: `Playing ${scheduled}`, app, messages: { line: reportedMsg('playing', { name: scheduled ?? '' }) } });
    }
    if (backup) return backupSaid();
    return withBackground({
      state: 'playing',
      line: 'Playing a playlist',
      // 2026-10-22 — no second line when something IS scheduled. It used to
      // add "Can’t confirm it is <name> yet. It updates on its own. Confirmed
      // 16 seconds ago." under the name — one sentence saying both "can't
      // confirm" and "confirmed" (Greg). "Playing a playlist" under the
      // scheduled name already stops short of claiming the match.
      ...(scheduled ? {} : { detail: dated('Nothing is scheduled for this screen, yet a playlist is playing.') }),
      app,
      messages: scheduled ? { line: reportedMsg('playlist') } : datedMsgs('playlist', 'playlistUnscheduled'),
    });
  }
  // A dated proof in a shape this dashboard does not know (an older bundle),
  // or none at all. Say exactly that.
  if (confirmedAgo) {
    return withBackground({
      state: 'playing',
      line: 'Showing content',
      detail: `The screen confirmed a picture ${confirmedAgo} ago, but this player version does not say what it is showing.`,
      app,
      messages: {
        line: reportedMsg('content'),
        detail: reportedMsg('contentDetail', ageParts(msOf(screen.lastRenderedAt), now)),
      },
    });
  }
  return {
    state: 'unknown', line: 'No picture confirmation yet', detail: 'The player has not reported what it is showing.', app,
    messages: { line: reportedMsg('noPicture'), detail: reportedMsg('noPictureDetail') },
  };
}

/**
 * §10 delivery, in one sentence (2026-09-24).
 *
 * This replaced a three-step "How far the update got" stepper (Sent →
 * Rendered → Physical display) that tracked only a pending resync command,
 * drew a permanently grey "Physical display · Not instrumented" step, and left
 * its first dot hollow whenever nothing was pending — Greg: "wtf is how far
 * update got, again its not correct and doesnt make sense to an average
 * user". The facts it drew are still here, as prose an operator can read: is
 * an update outstanding, and when did the screen last confirm a picture. The
 * §15 rule stands — no Downloaded milestone is invented, and nothing here
 * claims to have seen the panel. A download IN FLIGHT (2026-09-27) is not a
 * milestone: it is the one thing still waiting, said with its live progress.
 */
export interface Delivery {
  state: 'ok' | 'pending' | 'unknown';
  /** One plain sentence. */
  line: string;
  /** The same sentence as a catalogue reference, on the 2026-09-27 states. */
  message?: OpsMessage;
}

export function deriveDelivery(screen: OpsScreen, status: StatusDescriptor, now: number): Delivery {
  if (status.key === 'alert-not-painted') {
    return { state: 'pending', line: status.label, message: { key: 'screens.trust.alertNotPainted' } };
  }

  const pendingMs = msOf(screen.pendingRefreshAt);
  const renderedMs = msOf(screen.lastRenderedAt);
  if (screen.status !== 'ONLINE') {
    return { state: 'unknown', line: 'This screen isn’t answering, so nothing can be confirmed until it comes back.' };
  }
  if (pendingMs != null) {
    return {
      state: 'pending',
      line: `An update was sent ${wordyAge(pendingMs, now) ?? 'a moment'} ago and the screen hasn’t confirmed it yet.`,
    };
  }
  // ── 2026-09-27: what the screen said about its content, read honestly ──
  // A download in flight is what is still waiting — never "Nothing waiting".
  if (status.key === 'downloading' || status.key === 'showing-previous') {
    return { state: 'pending', line: status.label, ...(status.messages?.label ? { message: status.messages.label } : {}) };
  }
  if (status.key === 'content-unavailable') {
    // The short fact only — the content card above carries the explanation.
    return { state: 'unknown', line: status.label, ...(status.messages?.label ? { message: status.messages.label } : {}) };
  }
  if (status.key === 'connecting' || status.key === 'content-loading') {
    return { state: 'pending', line: 'Waiting for the screen to confirm its picture.' };
  }
  const background = status.key === 'current' ? liveDownload(deriveContentDownload(screen, now)) : null;
  if (background?.state === 'downloading') {
    const line = downloadLine('background', background);
    return { state: 'pending', line: line.en, message: line.message };
  }
  // A screen on an older app build is still showing its content and still
  // confirming pictures; that is not a delivery gap (even when it missed an
  // update — the status says that).
  const confirmed =
    renderedMs != null &&
    // 'backup-playlist': the picture IS confirmed and nothing is waiting to be
    // delivered — what is wrong is which playlist, and the status says that.
    (status.key === 'current' || status.key === 'idle' || status.key === 'paused' || status.key === 'update-missed' || status.key === 'backup-playlist');
  if (confirmed) {
    return { state: 'ok', line: `Nothing waiting. The screen confirmed its picture ${wordyAge(renderedMs, now) ?? 'just now'} ago.` };
  }
  if (status.key === 'confirming') return { state: 'pending', line: 'Waiting for the screen to confirm its picture.' };
  return { state: 'unknown', line: 'No picture confirmation from this screen.' };
}

/**
 * §10 recovery card. Renders ONLY while a real command is in flight, and
 * every state is derived from a durable event — never from a timer.
 */
export type RecoveryState =
  | 'sending'
  | 'accepted'
  | 'waiting-ack'
  | 'waiting-render'
  | 'recovered'
  | 'none';

export interface RecoveryCard {
  state: RecoveryState;
  heading: string;
  body: string;
}

export function deriveRecovery(input: {
  screen: OpsScreen;
  status: StatusDescriptor;
  /** The resync mutation is in flight in THIS tab right now. */
  sending: boolean;
  /** This tab's send returned 2xx and we have not re-read the fleet yet. */
  justSent: boolean;
  /** A `refresh-acked` event newer than the last send, if the history loaded. */
  ackedAtMs?: number | null;
  now: number;
}): RecoveryCard | null {
  const { screen, status, sending, justSent, ackedAtMs, now } = input;
  if (sending) {
    return {
      state: 'sending',
      heading: 'Sending request…',
      body: 'Passing the resync to this screen.',
    };
  }
  const pendingMs = msOf(screen.pendingRefreshAt);
  if (pendingMs != null) {
    // The command is recorded on the screen; the player has not echoed it.
    return {
      state: 'waiting-ack',
      heading: 'Resync in progress',
      body: '',
    };
  }
  if (justSent) {
    return {
      state: 'accepted',
      heading: 'Request accepted',
      body: 'The server took the request. Waiting for this screen to confirm it.',
    };
  }
  if (ackedAtMs != null) {
    // Acknowledged. Only a fresh picture confirmation completes it (a paused
    // screen still confirms its own picture — the pause is the operator's;
    // one showing its previous content while new content downloads confirms
    // that picture too).
    if (status.key === 'current' || status.key === 'idle' || status.key === 'paused' || status.key === 'showing-previous') {
      return {
        state: 'recovered',
        heading: 'Recovered',
        body: `Screen confirmed the update ${wordyAge(ackedAtMs, now) ?? 'just now'} ago.`,
      };
    }
    return {
      state: 'waiting-render',
      heading: 'Update confirmed',
      body: 'The screen took the update. Waiting for a picture confirmation.',
    };
  }
  return null;
}

// ═══════════════════════════════════════════════════════════════════
// §6 assurance strip · §7 filter chips · §8 grouped table
// ═══════════════════════════════════════════════════════════════════

export type FilterKey = 'all' | 'attention' | 'content-behind' | 'push-delayed' | 'offline';

export interface FilterChip {
  key: FilterKey;
  label: string;
  count: number;
}

export interface OpsRow {
  screen: OpsScreen;
  status: StatusDescriptor;
  expected: ExpectedContent;
  reported: ReportedContent;
  /** The last video's dropped-frame verdict, or null when the player never sent one. */
  video: VideoPlayback | null;
  /**
   * What the screen says about the file it is downloading (2026-09-27), or
   * null. May be 'stale' — callers show progress only through `liveDownload`.
   */
  download: ContentDownload | null;
  /** Sort key — lower is worse. */
  rank: number;
}

// ── Video playback quality ─────────────────────────────────────────────

export interface VideoPlaybackSample {
  sha256?: string | null;
  /** Native callbacks are separate evidence from the retained HTML counters. */
  native?: unknown;
  url?: string | null;
  totalFrames?: number | null;
  droppedFrames?: number | null;
  elapsedMs?: number | null;
  width?: number | null;
  height?: number | null;
  /**
   * Rebuffer pauses in the same stretch — times playback stopped mid-clip for
   * lack of data, and the wall-clock ms it spent stopped. Absent on samples
   * from a player that does not count them ("not counted", not "none").
   */
  stalls?: number | null;
  stalledMs?: number | null;
  at?: string | null;
}

export type VideoPlaybackGrade = 'smooth' | 'hitching' | 'stuttering' | 'short' | 'native';

export interface VideoPlayback {
  grade: VideoPlaybackGrade;
  /** The file, as the player saw it — its last path segment, decoded. */
  name: string;
  /** "Played smoothly" / "Hitched" / "Stuttered" / "Too short to judge". */
  headline: string;
  /** "12 of 1,830 frames dropped (0.7%) · 1920 × 1080 · 2m ago", then " · paused 4 times to buffer (9 s)" when it did. */
  detail: string;
  /** The same facts in pieces, for the reader's language. */
  detailParts?: OpsPart[];
  droppedPct: number | null;
  totalFrames: number;
  droppedFrames: number;
  /** Compact age of the sample, e.g. "2m". */
  age?: string;
  /** When the player took the sample (ms), when it said. */
  atMs?: number | null;
  /** Total time spent paused to buffer, when it paused. */
  stalledMs?: number | null;
  /** The file the sample was taken on, for matching against the current item. */
  sha256?: string | null;
  url?: string | null;
  /** Pauses to buffer / reported stalls, for the plain one-line verdict. */
  stalls?: number | null;
}

/**
 * The sample thresholds and the grade itself live in ONE place since
 * 2026-10-11 — `playback-capability.ts` in @cms/api-types — so the dashboard's
 * "Last video" line and the API's per-file playback record (and, later, the
 * publish gate) can never disagree about what "stutters" means. Re-exported
 * under their old names. Under 1 % dropped is invisible, over 5 % is choppy; a
 * pause to buffer is a FREEZE on the glass, so pauses grade the sample
 * whatever its dropped-frame share (≥ 1 s at least a hitch; 3 pauses or 5 s a
 * stutter).
 */
export {
  PLAYBACK_SAMPLE_MIN_FRAMES as VIDEO_SAMPLE_MIN_FRAMES,
  PLAYBACK_HITCHING_PCT as VIDEO_HITCHING_PCT,
  PLAYBACK_STUTTERING_PCT as VIDEO_STUTTERING_PCT,
  PLAYBACK_STALL_HITCHING_MS as VIDEO_STALL_HITCHING_MS,
  PLAYBACK_STALL_STUTTERING_COUNT as VIDEO_STALL_STUTTERING_COUNT,
  PLAYBACK_STALL_STUTTERING_MS as VIDEO_STALL_STUTTERING_MS,
} from '@cms/api-types';

const VIDEO_HEADLINE: Record<VideoPlaybackGrade, string> = {
  native: 'Native player reporting frames',
  smooth: 'Played smoothly on this screen',
  hitching: 'Hitched a little on this screen',
  stuttering: 'Stuttered on this screen',
  short: 'Too short to judge',
};

/** A reported counter as a non-negative int, or null when absent or garbage. */
const sampleCount = (n: unknown): number | null =>
  typeof n === 'number' && Number.isFinite(n) && n >= 0 ? Math.floor(n) : null;

/** "9 s", "0.8 s", "125.4 s" — one decimal at most; a blip that rounds to nothing reads "<0.1 s", never "0 s". */
function stallSeconds(ms: number): string {
  const tenths = Math.round(ms / 100);
  if (tenths < 1) return '<0.1 s';
  return `${(tenths / 10).toLocaleString('en-US', { maximumFractionDigits: 1 })} s`;
}

export function videoSampleName(url: string | null | undefined): string {
  const raw = (url ?? '').split('?')[0].split('#')[0];
  const last = raw.split('/').filter(Boolean).pop() ?? '';
  try {
    return decodeURIComponent(last) || 'video';
  } catch {
    return last || 'video';
  }
}

/**
 * The player's playback sample as a verdict. Pure. `null` when the screen
 * has never reported one. Copy states only what the counters prove — a share
 * of frames dropped and the pauses to buffer, never "the file is bad": the
 * file's own grade lives in the Media Library, and the two together tell
 * file from player.
 */
export function deriveVideoPlayback(screen: OpsScreen, now: number): VideoPlayback | null {
  const s = screen.lastVideoReport;
  if (!s || typeof s !== 'object') return null;
  const native = s.native as Record<string, unknown> | null | undefined;
  const output = native?.output as Record<string, unknown> | null | undefined;
  const nativeAt = typeof native?.at === 'string' ? Date.parse(native.at) : NaN;
  const webAt = (s.at ? Date.parse(s.at) : msOf(screen.lastVideoReportAt)) ?? NaN;
  const callbacks = sampleCount(output?.uniqueFrames);
  const drops = sampleCount(native?.drops);
  const nativeStalls = sampleCount(native?.stalls);
  // A native takeover leaves the last HTML sample intact on purpose. It can
  // be hours old and describe the decoder that was stopped during handoff.
  // Show current native facts without turning callbacks into a smoothness
  // verdict: OEMs can omit callbacks, and app drops aren't panel refreshes.
  if (native?.state === 'presenting' && native.evidence === 'surface-render-callback' &&
      Number.isFinite(nativeAt) && now >= nativeAt && now - nativeAt <= 120_000 &&
      (!Number.isFinite(webAt) || nativeAt >= webAt) &&
      output?.attached === true && output.visible === true && output.hardwareAccelerated === true &&
      typeof output.ageMs === 'number' && output.ageMs >= 0 && output.ageMs <= 2500 &&
      callbacks !== null && callbacks > 0 && drops !== null && nativeStalls !== null) {
    const age = compactAge(nativeAt, now);
    const loops = sampleCount(native.loops);
    const size = sampleCount(output.width) && sampleCount(output.height)
      ? `${output.width} × ${output.height}` : null;
    const said = (key: string, n: number): OpsMessage => ({ key: `screens.drawer.${key}`, values: { n: n.toLocaleString('en-US') } });
    const detailParts: OpsPart[] = [
      said('videoCallbacks', callbacks), said('videoAppDrops', drops), said('videoStallsReported', nativeStalls),
      ...(loops !== null ? [said('videoLoops', loops)] : []),
      ...(size ? [size] : []),
      ...(age ? [{ key: 'screens.drawer.agoShort', values: { ago: age } }] : []),
    ];
    const detail = [
      `${callbacks.toLocaleString('en-US')} frame callbacks`,
      `${drops.toLocaleString('en-US')} app frame drops`,
      `${nativeStalls.toLocaleString('en-US')} reported stalls`,
      loops !== null ? `${loops.toLocaleString('en-US')} loops` : null,
      size, age ? `${age} ago` : null,
    ].filter(Boolean).join(' · ');
    return { grade: 'native', name: s.sha256 && s.sha256 === native.sha256 ? videoSampleName(s.url) : 'Native video',
      headline: VIDEO_HEADLINE.native, detail, detailParts, droppedPct: null, totalFrames: callbacks, droppedFrames: drops, age, atMs: nativeAt, stalledMs: null, stalls: nativeStalls,
      sha256: typeof native.sha256 === 'string' ? native.sha256 : null, url: s.sha256 && s.sha256 === native.sha256 ? s.url ?? null : null };
  }
  const total = typeof s.totalFrames === 'number' && Number.isFinite(s.totalFrames) ? Math.max(0, Math.floor(s.totalFrames)) : 0;
  if (total <= 0) return null;
  const dropped = Math.min(
    total,
    typeof s.droppedFrames === 'number' && Number.isFinite(s.droppedFrames) ? Math.max(0, Math.floor(s.droppedFrames)) : 0,
  );
  const droppedPct = Math.round((dropped / total) * 1000) / 10;
  const name = videoSampleName(s.url);
  const atMs = s.at ? new Date(s.at).getTime() : msOf(screen.lastVideoReportAt);
  const age = compactAge(atMs, now);
  const size = s.width && s.height ? `${s.width} × ${s.height}` : null;
  const framesLine = `${dropped.toLocaleString('en-US')} of ${total.toLocaleString('en-US')} frames dropped (${droppedPct}%)`;
  // Rebuffer pauses. Waiting time with no pause behind it is incoherent (the
  // player never sends it) and is ignored, rather than graded with no reason
  // on screen.
  const stalls = sampleCount(s.stalls) ?? 0;
  const stalledMs = stalls > 0 ? sampleCount(s.stalledMs) : null;
  const pausedLine =
    stalls > 0
      ? `paused ${stalls === 1 ? 'once' : `${stalls.toLocaleString('en-US')} times`} to buffer${stalledMs !== null ? ` (${stallSeconds(stalledMs)})` : ''}`
      : null;
  const detail = [framesLine, size, age ? `${age} ago` : null, pausedLine].filter(Boolean).join(' · ');
  const detailParts: OpsPart[] = [
    { key: 'screens.drawer.videoFrames', values: { dropped: dropped.toLocaleString('en-US'), total: total.toLocaleString('en-US'), pct: droppedPct } },
    ...(size ? [size] : []),
    ...(age ? [{ key: 'screens.drawer.agoShort', values: { ago: age } }] : []),
    ...(stalls > 0
      ? [stalledMs !== null
          ? { key: 'screens.drawer.videoPausedFor', values: { count: stalls, time: stallSeconds(stalledMs) } }
          : { key: 'screens.drawer.videoPaused', values: { count: stalls } }]
      : []),
  ];
  // The one shared grade (@cms/api-types): pauses grade the sample whatever
  // its dropped-frame share, and lift "too short to judge" as well.
  const grade: VideoPlaybackGrade = gradePlaybackSample({ totalFrames: total, droppedFrames: dropped, stalls, stalledMs });
  return { grade, name, headline: VIDEO_HEADLINE[grade], detail, detailParts, droppedPct, totalFrames: total, droppedFrames: dropped, age,
    atMs: Number.isFinite(atMs as number) ? (atMs as number) : null, stalledMs, stalls, sha256: s.sha256 ?? null, url: s.url ?? null };
}

/**
 * Does the last video sample describe what the screen is playing NOW? A live
 * hardware-video report (fresh by construction) always does; a web sample only
 * when its file is one of the playlist's current videos.
 */
export function videoSampleIsCurrent(video: VideoPlayback | null | undefined, current: CurrentVideoFile[] | null | undefined): boolean {
  if (!video) return false;
  if (video.grade === 'native') return true;
  return isCurrentVideo({ sha256: video.sha256, url: video.url, name: video.name }, current);
}

/** A web video sample older than this is history, not news (2026-10-22). */
export const VIDEO_SAMPLE_NEWS_MS = 60 * 60_000;

/**
 * Does the last web video sample belong on the Overview, in colour? Only when
 * it is RECENT and the problem is one a viewer could SEE (2026-10-22).
 *
 * Greg's L55VEC drawer said "Stuttered on this screen" in red for 5 of 1,032
 * frames (0.5 %) and three pauses totalling 0.1 s — two days earlier — right
 * beside a green "Plays video smoothly" built from twenty hours of minutes.
 * The shared grade calls three pauses a stutter whatever they last; that is
 * right for the per-file record, and wrong as a headline. So: a sample is
 * news when it is under an hour old AND it dropped at least the hitching
 * share of frames or froze for at least the hitching pause. Everything else
 * stays under Technical details, untinted.
 */
export function videoSampleIsNews(video: VideoPlayback | null | undefined, now: number): boolean {
  if (!video || (video.grade !== 'hitching' && video.grade !== 'stuttering')) return false;
  if (video.atMs == null || !Number.isFinite(video.atMs)) return false;
  const age = now - video.atMs;
  if (age < 0 || age > VIDEO_SAMPLE_NEWS_MS) return false;
  const visibleDrops = (video.droppedPct ?? 0) >= PLAYBACK_HITCHING_PCT;
  const visibleFreeze = (video.stalledMs ?? 0) >= PLAYBACK_STALL_HITCHING_MS;
  return visibleDrops || visibleFreeze;
}

export interface OpsGroup {
  id: string;
  name: string;
  rows: OpsRow[];
  /** Screens in this group needing attention — drives auto-expand. */
  attention: number;
  /** Worst rank in the group (sort key). */
  rank: number;
  /** One quiet summary line when nothing is wrong (§8). */
  summary: string;
  /** Rolled-up connectivity for the collapsed row. */
  online: number;
  /** Newest last-contact in the group, for the collapsed row. */
  lastContactMs: number | null;
}

export interface ScreenOps {
  /** Every row, worst-first, ungrouped — the filter chips count off this. */
  rows: OpsRow[];
  groups: OpsGroup[];
  chips: FilterChip[];
  /** Groups that start expanded: every group with at least one screen (2026-09-14). */
  autoExpanded: Set<string>;
  totals: { screens: number; online: number; attention: number };
}


export const UNGROUPED_ID = '__ungrouped__';

/** Company ungrouped screens keep their owning location, like real groups. */
export function getOpsGroupId(screen: OpsScreen): string {
  return screen.screenGroupId || (screen.sourceTenant?.id ? `${UNGROUPED_ID}:${screen.sourceTenant.id}` : UNGROUPED_ID);
}

export function buildScreenOps(input: {
  screens: OpsScreen[];
  schedules: OpsSchedule[];
  playlists: OpsPlaylist[];
  deployedSha: string | null;
  /** Deployed client-bundle identity (2026-09-21) — see `DeriveStatusInput`. */
  deployedBundleId?: string | null;
  /** When each recent build was replaced (2026-12-11) — see `DeriveStatusInput`. */
  deployedHistory?: BundleHistory | null;
  displaySchedules?: DisplayScheduleRow[] | null;
  /** Keeps the selected screen's group open even when it is healthy (§8). */
  selectedScreenId?: string | null;
  now: number;
}): ScreenOps {
  const { screens, schedules, playlists, deployedSha, deployedBundleId, deployedHistory, displaySchedules, now } = input;

  const playlistById = new Map<string, OpsPlaylist>();
  for (const p of playlists) if (p?.id) playlistById.set(p.id, p);

  const rows: OpsRow[] = screens.map((screen) => {
    const status = deriveScreenStatus({ screen, deployedSha, deployedBundleId, deployedHistory, displaySchedules, now });
    const expected = deriveExpectedContent(screen, schedules, playlistById, now);
    return {
      screen,
      status,
      expected,
      // Matched against the schedule, so a row can say "Playing <name>".
      reported: deriveReportedContent(screen, deployedSha, now, deployedBundleId, expected, deployedHistory),
      video: deriveVideoPlayback(screen, now),
      download: deriveContentDownload(screen, now),
      rank: STATUS_RANK[status.key],
    };
  });

  /** Worst first; oldest problem first inside a rank; then name; then id. */
  const compareRows = (a: OpsRow, b: OpsRow) => {
    if (a.rank !== b.rank) return a.rank - b.rank;
    const an = (a.screen.name ?? '').toLowerCase();
    const bn = (b.screen.name ?? '').toLowerCase();
    if (an !== bn) return an < bn ? -1 : 1;
    return a.screen.id < b.screen.id ? -1 : a.screen.id > b.screen.id ? 1 : 0;
  };
  const sortedRows = [...rows].sort(compareRows);

  // ── grouping ───────────────────────────────────────────────────
  const byGroup = new Map<string, OpsRow[]>();
  for (const r of sortedRows) {
    const gid = getOpsGroupId(r.screen);
    const bucket = byGroup.get(gid);
    if (bucket) bucket.push(r);
    else byGroup.set(gid, [r]);
  }
  const groups: OpsGroup[] = [...byGroup.entries()].map(([id, groupRows]) => {
    const attention = groupRows.filter((r) => r.status.needsAttention).length;
    const online = groupRows.filter((r) => r.screen.status === 'ONLINE').length;
    const lastContactMs = groupRows.reduce<number | null>((acc, r) => {
      const t = msOf(r.screen.lastPingAt);
      if (t == null) return acc;
      return acc == null || t > acc ? t : acc;
    }, null);
    const name =
      id.startsWith(UNGROUPED_ID)
        ? `${groupRows[0]?.screen.sourceTenant?.name ? groupRows[0].screen.sourceTenant.name + ' · ' : ''}Not in a group`
        : groupRows[0]?.screen.screenGroup?.name || 'Group';
    // A quiet summary the collapsed row can carry (§8). It must not claim
    // more than the rows do: "All screens current" only when every row
    // actually earned the green state.
    const allCurrent = groupRows.every((r) => r.status.key === 'current');
    const summary = attention > 0
      ? `${attention} need${attention === 1 ? 's' : ''} attention`
      : allCurrent
        ? 'All screens current'
        : 'No action needed';
    return {
      id,
      name,
      rows: groupRows,
      attention,
      rank: groupRows.length ? Math.min(...groupRows.map((r) => r.rank)) : STATUS_RANK.current,
      summary,
      online,
      lastContactMs,
    };
  });
  // ALPHABETICAL, and nothing else (Greg, 2026-09-28: "why does the sort order
  // of the screen groups keep bouncing around? make them just stay in
  // alphabetical order"). Groups used to sort by their WORST screen's status
  // rank, so every status flip — a screen going Loading → Playing, a resync, a
  // brief offline — re-ordered the whole page under the operator's hands. Order
  // is a navigation aid and must hold still; urgency is carried by each header's
  // "N need attention" count and the Needs-attention filter. Case- and
  // accent-insensitive, numbers in natural order ("Hall 2" before "Hall 10"),
  // id as the final tie-break so two same-named groups can never swap places.
  // "Not in a group" is not a real group, so it always parks last.
  groups.sort((a, b) => {
    const aU = a.id === UNGROUPED_ID ? 1 : 0;
    const bU = b.id === UNGROUPED_ID ? 1 : 0;
    if (aU !== bU) return aU - bU;
    const byName = a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true });
    if (byName !== 0) return byName;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });

  // Default expansion (2026-09-14, twice): first "show the groups like we did
  // in classic, just collapsed by default so it's not too busy" — then, once
  // every group became its own card, "expand the ones that have screens in
  // them and keep the others closed by default". So every group with a screen
  // starts open; an empty group is just its bar and has nothing to open. The
  // operator can still collapse any card (manual state wins in the view).
  const autoExpanded = new Set<string>();
  for (const g of groups) if (g.rows.length > 0) autoExpanded.add(g.id);
  if (input.selectedScreenId) {
    const sel = rows.find((r) => r.screen.id === input.selectedScreenId);
    if (sel) autoExpanded.add(sel.screen.screenGroupId || UNGROUPED_ID);
  }

  // §6 assurance strip: REMOVED 2026-09-14 (Greg: "the top items are all
  // unactionable"). The chips below are the only fleet-level counts on the page;
  // emergency readiness stays on the Overview pill, which drills into settings.
  const total = screens.length;
  const online = screens.filter((s) => s.status === 'ONLINE').length;
  const attention = rows.filter((r) => r.status.needsAttention).length;
  const behind = rows.filter((r) => r.status.key === 'content-behind').length;

  // ── §7 filter chips (single-select, "All" always present) ───────
  const chips: FilterChip[] = [
    { key: 'all', label: 'All', count: total },
    { key: 'attention', label: 'Needs attention', count: attention },
    { key: 'content-behind', label: 'Content behind', count: behind },
    { key: 'push-delayed', label: 'Push delayed', count: rows.filter((r) => r.screen.pushChannel === 'stale').length },
    { key: 'offline', label: 'Offline', count: rows.filter((r) => r.status.key === 'offline').length },
  ];

  return {
    rows: sortedRows,
    groups,
    chips,
    autoExpanded,
    totals: { screens: total, online, attention },
  };
}

/** Does this row survive the selected chip? (§7 — search composes on top.) */
export function matchesFilter(row: OpsRow, filter: FilterKey): boolean {
  switch (filter) {
    case 'all':
      return true;
    case 'attention':
      return row.status.needsAttention;
    case 'content-behind':
      // Deliberately NOT update-missed: that screen is not behind on content.
      // It is reachable through "All", and it is not an exception.
      return row.status.key === 'content-behind';
    case 'push-delayed':
      // The channel, not a status (2026-10-22): see step 5 of the grade.
      return row.screen.pushChannel === 'stale';
    case 'offline':
      return row.status.key === 'offline';
    default:
      return true;
  }
}

/**
 * §7 search — name, group, hardware model. The device fingerprint is
 * deliberately NOT searched here: it is support/advanced vocabulary and the
 * list route strips it for low-privilege roles anyway.
 */
export function matchesQuery(row: OpsRow, normalizedQuery: string): boolean {
  if (!normalizedQuery) return true;
  const s = row.screen;
  const hay = [s.name, s.sourceTenant?.name, s.screenGroup?.name, s.hardwareModel, row.expected.name]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  return hay.includes(normalizedQuery);
}

/** Grade helper re-exported so the drawer reads the SAME call the row made. */
export function gradeOf(screen: OpsScreen, now: number): RenderTrustGrade {
  return deriveRenderTrustGrade({
    status: screen.status ?? null,
    renderHealth: screen.renderHealth ?? null,
    renderStale: screen.renderStale ?? null,
    lastRenderedAtMs: msOf(screen.lastRenderedAt),
    lastRenderedHash: screen.lastRenderedHash ?? null,
    authState: screen.authState ?? null,
    nowMs: now,
  });
}


// ── Frame-lock status (2026-09-14, ported from the classic row chip before
// classic was retired). Only meaningful for an ONLINE screen that is actually
// frame-locked; null otherwise. 2026-09-16: that is `syncActive` — derived by
// the server from the playlist's own "keep screens in sync" — not the group's
// retired syncMode. Mirrors the player's own report:
//   locked   — clock agreement ±ms (worst of flip error / clock uncertainty),
//              flagged jittery when the network is what's fighting it;
//   diverged — this screen's content signature differs from the group's
//              modal signature (a per-screen schedule likely overrides);
//   locking  — sync is on but no fresh (<2 min) locked report yet.
export type SyncStatus =
  | { kind: 'locked'; ms: number; jittery: boolean; detail: string }
  | { kind: 'diverged' }
  | { kind: 'locking' };

export function syncStatusFor(screen: OpsScreen, fleet: OpsScreen[], nowMs: number): SyncStatus | null {
  if (screen.syncActive !== true || screen.status !== 'ONLINE') return null;
  const r = (screen as any).lastSyncReport as Record<string, unknown> | null | undefined;
  const atRaw = (screen as any).lastSyncReportAt as string | null | undefined;
  const at = atRaw ? new Date(atRaw).getTime() : 0;
  const fresh = !!at && nowMs - at < 120_000;
  if (fresh && r) {
    const sigs = fleet
      .filter((s) => s.screenGroupId === screen.screenGroupId)
      .map((s) => (s as any)?.lastSyncReport?.contentSig)
      .filter(Boolean) as string[];
    const counts = new Map<string, number>();
    for (const sg of sigs) counts.set(sg, (counts.get(sg) ?? 0) + 1);
    let modalSig: string | null = null; let best = 0;
    for (const [sg, c] of counts) if (c > best) { best = c; modalSig = sg; }
    if (r.contentSig && modalSig && sigs.length > 1 && r.contentSig !== modalSig) return { kind: 'diverged' };
    if (r.locked) {
      const err = Number(r.errMs) || 0, unc = Number(r.clockUncertaintyMs) || 0, rtt = Number(r.rttMs) || 0;
      const ms = Math.max(1, Math.round(Math.max(err, unc)));
      const jittery = rtt > 150 || unc > 25;
      return { kind: 'locked', ms, jittery, detail: `flip ${r.errMs ?? '—'}ms · clock ±${r.clockUncertaintyMs ?? '—'}ms · rtt ${r.rttMs ?? '—'}ms` };
    }
  }
  return { kind: 'locking' };
}

// ── Overview: one content card, one device card (2026-09-24) ──────────────
//
// Greg, on the two-card Overview: "scheduled and playing now dont seem like it
// makes sense to me, also this overview page should have more info, such a
// waste of space here... give info about the screen itself right? resolution,
// os version, etc". So: ONE content card that names the scheduled content and
// says, in one line, what the player reports about it; and a Device card
// built only from facts the screen actually reported.

/**
 * The one-line status under the content name. A confirmed match does not
 * repeat the name ("Playing Pro Series Video 1" under "Pro Series Video 1" is
 * the redundancy Greg called out); every other state keeps the player's own
 * words.
 */
export function contentStatusLine(reported: ReportedContent): string {
  return reported.state === 'confirmed' ? 'Playing as scheduled' : reported.line;
}

/** The same line as a catalogue reference. */
export function contentStatusMessage(reported: ReportedContent): OpsMessage | undefined {
  return reported.state === 'confirmed' ? reportedMsg('asScheduled') : reported.messages?.line;
}

/**
 * One piece of a line made of several facts joined by " · ": a word the
 * device reported (shown as it is), a catalogue reference, or a date the
 * reader's language writes.
 */
export type OpsPart = string | OpsMessage | { dateMs: number };

export interface DeviceFact {
  key: 'panel' | 'device' | 'browser' | 'player' | 'companion' | 'alertWatch' | 'network' | 'contact' | 'paired' | 'cache' | 'crash';
  label: string;
  value: string;
  /** A second, quieter line. */
  hint?: string;
  tone?: 'warn';
  /**
   * Translated forms (2026-11-08). When present the drawer renders the message
   * instead of the English literal beside it; the literal stays as the test
   * fixture's and the fallback's text.
   */
  labelMsg?: OpsMessage;
  valueMsg?: OpsMessage;
  hintMsg?: OpsMessage;
  /** The value in pieces, when it is made of more than one fact. */
  valueParts?: OpsPart[];
}

const factMsg = (key: string, values?: OpsMessage['values']): OpsMessage =>
  values ? { key: `screens.facts.${key}`, values } : { key: `screens.facts.${key}` };

/**
 * The companion Manager's verdict on the Player's NATIVE ALERT WATCH (Manager
 * wave 5, 2026-11-08) — `nativeRuntimeReport.alertWatchWatchdog`, carried by
 * the Player's signed heartbeat. Pure. Null when the report carries none, or
 * when its shape is not the one the API stores. The copy states what the
 * device reported — "a re-arm was sent", "the stamp is N old" — never that the
 * watch is fixed. `ageMs` values are the device's own ages when the heartbeat
 * left; the report's age on the server is added so "ago" is honest.
 */
export function alertWatchWatchdogFact(report: unknown, reportAt: string | null | undefined, now: number): DeviceFact | null {
  if (!report || typeof report !== 'object') return null;
  const w = (report as { alertWatchWatchdog?: unknown }).alertWatchWatchdog;
  if (!w || typeof w !== 'object') return null;
  const r = w as Record<string, unknown>;
  const verdict = typeof r.verdict === 'string' ? r.verdict : null;
  const mode = r.mode === 'on' || r.mode === 'observe' ? r.mode : null;
  if (!verdict || !mode || r.v !== 1) return null;
  const verdictKeys: Record<string, string> = {
    'panel-on': 'panelOn', healthy: 'healthy', 'no-stamp': 'noStamp', 'deferred-liveness': 'deferredLiveness', hold: 'hold',
    'not-watchable': 'notWatchable', 'silent-observed': 'silentObserved', 'silent-backoff': 'silentBackoff',
    'silent-capped': 'silentCapped', 'rearm-sent': 'rearmSent', 'restart-sent': 'restartSent', recovered: 'recovered',
    unrecovered: 'unrecovered',
  };
  const vk = verdictKeys[verdict];
  if (!vk) return null;
  const reportMs = msOf(reportAt) ?? now;
  const serverAge = Math.max(0, now - reportMs);
  const n = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);
  const ageOf = (deviceAgeMs: number | null): string | undefined =>
    deviceAgeMs == null ? undefined : (wordyAge(now - (deviceAgeMs + serverAge), now) ?? '0 seconds');
  const agePartsOf = (deviceAgeMs: number | null) =>
    ageParts(deviceAgeMs == null ? null : now - (deviceAgeMs + serverAge), now);

  const warn = ['not-watchable', 'silent-observed', 'silent-backoff', 'silent-capped', 'rearm-sent', 'restart-sent', 'unrecovered'].includes(verdict);
  const stampAge = ageOf(n(r.stampAgeMs));
  const faces = n(r.faces) ?? 0;
  const ladder = r.ladder && typeof r.ladder === 'object' ? (r.ladder as Record<string, unknown>) : null;
  const rung = ladder && typeof ladder.rung === 'string' ? ladder.rung : null;
  const ladderAge = ladder ? ageOf(n(ladder.ageMs)) : undefined;
  const n24h = n(r.n24h) ?? 0;
  const reason = typeof r.reason === 'string' && r.reason ? r.reason : null;

  const valueEn: Record<string, string> = {
    panelOn: 'Panel on — the page owns alerts',
    healthy: 'Native alert watch alive behind the dark panel',
    noStamp: 'Dark panel; this Player sends no native-watch stamp',
    deferredLiveness: 'Dark panel; Player heartbeat stale — the liveness watchdog owns it',
    hold: 'Alert hold up — the Player’s own paint ladder owns the screen',
    notWatchable: 'Dark panel; the Player cannot watch natively',
    silentObserved: 'Dark panel; native watch silent — observed, nothing sent',
    silentBackoff: 'Dark panel; native watch silent — backing off, a ladder ran under 30 min ago',
    silentCapped: 'Dark panel; native watch silent — the daily intervention cap is reached',
    rearmSent: 'Dark panel; native watch silent — re-arm sent to the Player',
    restartSent: 'Dark panel; native watch silent — the watch’s host service was restarted',
    recovered: 'Native alert watch back after the companion’s intervention',
    unrecovered: 'Dark panel; native watch still silent after re-arm and restart — NOT natively watched',
  };

  // The hint: the ladder when there is one, else the stamp, else the reason; observe mode is always said.
  let hint: string | undefined;
  let hintMsg: OpsMessage | undefined;
  if (rung && ladderAge) {
    hint = `${rung} ${ladderAge} ago · ${n24h} intervention${n24h === 1 ? '' : 's'} in 24 h`;
    hintMsg = { key: 'screens.drawer.alertWatchHintLadder', values: { rung, ...agePartsOf(n(ladder?.ageMs)), n: n24h } };
  } else if (stampAge) {
    hint = `Native watch stamped ${stampAge} ago · ${faces} manifest${faces === 1 ? '' : 's'}`;
    hintMsg = { key: 'screens.drawer.alertWatchHintStamp', values: { ...agePartsOf(n(r.stampAgeMs)), faces } };
  } else if (reason) {
    hint = reason;
  }
  // Observe mode is always said, and it outranks the ladder/stamp line: an
  // operator must never read a verdict as an action the companion did not take.
  if (mode === 'observe') {
    hint = 'Observe mode — the companion records verdicts and sends nothing';
    hintMsg = { key: 'screens.drawer.alertWatchHintObserve' };
  }

  return {
    key: 'alertWatch',
    label: 'Alert watch',
    labelMsg: { key: 'screens.drawer.alertWatchLabel' },
    value: valueEn[vk],
    valueMsg: { key: `screens.drawer.alertWatchVerdict.${vk}` },
    hint,
    hintMsg,
    tone: warn ? 'warn' : undefined,
  };
}

/** "48.8 MB" / "1.2 GB" / "640 KB" — for the on-device cache row. Lives in
 *  `contentDownload.ts` since 2026-09-27 so the download line speaks the same
 *  byte vocabulary without an import cycle; re-exported for existing callers. */
export { fmtBytes };

/** "3840×2160" / "1920x1080" → "3840 × 2160"; anything else passes through trimmed. */
function prettyResolution(raw: string): string {
  const m = /(\d{3,5})\s*[x×X]\s*(\d{3,5})/.exec(raw);
  return m ? `${m[1]} × ${m[2]}` : raw.trim();
}

/** "Chrome/120.0.6099 Mobile WebView" → "Chrome 120 (WebView)". Unknown shapes pass through. */
function prettyBrowser(raw: string): string {
  const t = raw.trim();
  const m = /^([A-Za-z][A-Za-z ]*?)\/(\d+)(?:\.\d+)*(.*)$/.exec(t);
  if (!m) return t;
  const webview = /webview|\bwv\b/i.test(m[3] || '') ? ' (WebView)' : '';
  return `${m[1]} ${m[2]}${webview}`;
}

/**
 * 'goodview-ep6n' → 'Goodview EP6N' — the catalog's own name for a model it
 * knows, minus any trailing parenthetical ("(LED controller-native)" is
 * catalogue copy, not a fact about this box). An operator's free-text model
 * ("Wall Mount") passes through; the catalogue's 'unknown' is no label.
 */
function hardwareLabel(raw: string | null | undefined): string | null {
  if (!raw || !raw.trim()) return null;
  const known = resolveHardwareModel(raw);
  if (known === 'unknown') return raw.trim().toLowerCase() === 'unknown' ? null : raw.trim();
  return HARDWARE_CATALOG[known].name.replace(/\s*\([^)]*\)\s*$/, '');
}

/** A crash is worth a row only while it is recent. */
const CRASH_RECENT_MS = 30 * 24 * 60 * 60_000;

/**
 * The Device card's rows, in display order, from what the screen reported.
 * Pure. Never invents a value: a fact the player never sent has no row.
 */
export function deriveDeviceFacts(screen: OpsScreen, app: ReportedContent['app'], now: number): DeviceFact[] {
  const out: DeviceFact[] = [];

  if (screen.resolution) {
    const portrait = (screen.orientation ?? '').toLowerCase() === 'portrait';
    out.push({ key: 'panel', label: 'Panel', labelMsg: { key: 'screens.facts.panel' }, value: `${prettyResolution(screen.resolution)}${portrait ? ' · portrait' : ''}`,
      valueParts: [prettyResolution(screen.resolution), ...(portrait ? [factMsg('portrait')] : [])] });
  }

  const model = hardwareLabel(screen.hardwareModel);
  if (model || screen.osInfo) {
    out.push({ key: 'device', label: 'Hardware', labelMsg: { key: 'screens.facts.hardware' }, value: [model, screen.osInfo].filter(Boolean).join(' · ') });
  }

  if (screen.browserInfo) out.push({ key: 'browser', label: 'Browser', labelMsg: { key: 'screens.facts.browser' }, value: prettyBrowser(screen.browserInfo) });

  // The APK versions when the box reported them, and the web bundle's state
  // either way — a browser-only player has no APK, but "update pending" is
  // still a fact about it.
  const versions = [screen.playerVersion ? `Player ${screen.playerVersion}` : null, screen.managerVersion ? `Manager ${screen.managerVersion}` : null]
    .filter(Boolean)
    .join(' · ');
  const build =
    app.state === 'missed'
      ? 'Has not taken the last web update — Resync updates it now'
      : app.state === 'updating'
        ? 'Newer web build installs itself at the next quiet moment'
        : app.state === 'current'
          ? 'Current build'
          : null;
  const buildMsg = build
    ? factMsg(app.state === 'missed' ? 'buildMissed' : app.state === 'updating' ? 'buildUpdating' : 'buildCurrent')
    : undefined;
  if (versions || build) {
    out.push({
      key: 'player',
      label: 'Player app',
      labelMsg: { key: 'screens.facts.playerApp' },
      value: versions || (build as string),
      valueMsg: versions ? undefined : buildMsg,
      hint: versions && build ? build : undefined,
      hintMsg: versions ? buildMsg : undefined,
      // Only a MISSED update is worth a colour (2026-12-11); waiting is normal.
      tone: app.state === 'missed' ? 'warn' : undefined,
    });
  }

  // Manager wave 5 (2026-11-08): the companion's verdict on the native alert
  // watch, when the Player carried one. Nothing is inferred when it did not.
  const alertWatch = alertWatchWatchdogFact(screen.nativeRuntimeReport, screen.nativeRuntimeReportAt, now);
  if (alertWatch) out.push(alertWatch);

  if (screen.ipAddress || screen.pushChannel === 'live' || screen.pushChannel === 'stale') {
    const push = screen.pushChannel === 'live' ? 'live push' : screen.pushChannel === 'stale' ? 'polling only (push channel silent)' : null;
    out.push({
      key: 'network',
      label: 'Network',
      labelMsg: { key: 'screens.facts.network' },
      value: [screen.ipAddress, push].filter(Boolean).join(' · '),
      valueParts: [
        ...(screen.ipAddress ? [screen.ipAddress] : []),
        ...(push ? [factMsg(screen.pushChannel === 'live' ? 'livePush' : 'pollingOnly')] : []),
      ],
      tone: screen.pushChannel === 'stale' ? 'warn' : undefined,
    });
  }

  const pingMs = msOf(screen.lastPingAt);
  if (pingMs != null) {
    const age = wordyAge(pingMs, now);
    out.push({ key: 'contact', label: 'Last contact', labelMsg: { key: 'screens.facts.lastContact' }, value: age ? `${age} ago` : 'just now', valueMsg: age ? factMsg('ago', ageParts(pingMs, now)) : factMsg('justNow') });
  }

  const pairedMs = msOf(screen.pairedAt);
  if (pairedMs != null) {
    out.push({ key: 'paired', label: 'Paired', labelMsg: { key: 'screens.facts.paired' }, value: new Date(pairedMs).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }), valueParts: [{ dateMs: pairedMs }] });
  }

  const cache = screen.lastCacheReport;
  if (cache && (cache.playlist || cache.emergency)) {
    const cacheAt = msOf(screen.lastCacheReportAt);
    // An old report is not the device's current cache state. In particular,
    // a service-worker timeout must never leave a permanent "0 files" fact.
    if (cacheAt == null || now - cacheAt > 5 * 60_000) {
      out.push({ key: 'cache', label: 'Cached on device', labelMsg: { key: 'screens.facts.cached' }, value: 'Status unavailable — waiting for the player', valueMsg: { key: 'screens.facts.cachedUnavailable' }, tone: 'warn' });
    } else {
      const tier = (t: { count?: number; bytes?: number } | undefined) =>
        t && typeof t.count === 'number' ? `${t.count} ${t.count === 1 ? 'file' : 'files'} (${fmtBytes(t.bytes ?? 0)})` : null;
      const playlist = tier(cache.playlist);
      const emergency = tier(cache.emergency);
      const value = [playlist ? `Content ${playlist}` : null, emergency ? `Alerts ${emergency}` : null].filter(Boolean).join(' · ');
      if (value) out.push({ key: 'cache', label: 'Cached on device', labelMsg: { key: 'screens.facts.cached' }, value,
        valueParts: [
          ...(playlist ? [factMsg('cachedContent', { count: cache.playlist?.count ?? 0, size: fmtBytes(cache.playlist?.bytes ?? 0) })] : []),
          ...(emergency ? [factMsg('cachedAlerts', { count: cache.emergency?.count ?? 0, size: fmtBytes(cache.emergency?.bytes ?? 0) })] : []),
        ] });
    }
  }

  const crashMs = msOf(screen.lastCrashAt);
  if (crashMs != null && now - crashMs >= 0 && now - crashMs < CRASH_RECENT_MS) {
    const age = wordyAge(crashMs, now);
    const what = [screen.lastCrashVersion ? `v${screen.lastCrashVersion}` : null, screen.lastCrashMessage ? screen.lastCrashMessage.slice(0, 120) : null]
      .filter(Boolean)
      .join(' — ');
    out.push({ key: 'crash', label: 'Last crash', labelMsg: { key: 'screens.facts.lastCrash' }, value: `${age ? `${age} ago` : 'just now'}${what ? ` · ${what}` : ''}`,
      valueParts: [age ? factMsg('ago', ageParts(crashMs, now)) : factMsg('justNow'), ...(what ? [what] : [])], tone: 'warn' });
  }

  return out;
}

/**
 * The one plain line for a video sample: a message key under
 * `screens.drawer` and its values. States only what the counters report
 * (Player Reliability rule 10) — "reported", never "the picture is fine".
 */
export function videoPlainLine(video: VideoPlayback): { key: string; values?: Record<string, number> } {
  const stalls = video.stalls ?? 0;
  if (video.grade === 'native') {
    if (stalls > 0) return { key: 'videoPlainStalls', values: { count: stalls } };
    if (video.droppedFrames > 0) return { key: 'videoPlainDrops', values: { count: video.droppedFrames } };
    return { key: 'videoPlainSmooth' };
  }
  switch (video.grade) {
    case 'smooth':
      return video.droppedFrames === 0 && stalls === 0 ? { key: 'videoPlainSmooth' } : { key: 'videoPlainSmoothFew' };
    case 'hitching': return { key: 'videoPlainHitching' };
    case 'stuttering': return { key: 'videoPlainStuttering' };
    default: return { key: 'videoPlainShort' };
  }
}
