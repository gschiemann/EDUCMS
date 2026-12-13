/**
 * nextAction.ts — what the screen drawer's Overview asks of the operator, and
 * the four health facts under it (2026-12-11, drawer redesign).
 *
 * The Overview shows ONE button: the most urgent thing a person has to do for
 * this screen. Everything else that also needs a person is one quiet line that
 * links to its row on the Settings tab, so the page never shows competing
 * calls to action. Priority, highest first:
 *
 *   1. verify  — the server wants the restore code before it renews the
 *                screen's credential (`Screen.authState === 'REPAIR_REQUIRED'`).
 *                Content keeps playing; reporting stops being trusted.
 *   2. storage — the screen reports its storage is FULL (the diagnostics
 *                storage grade `critical`): new content will not download.
 *                "Almost full" is not a "needs you" — the Support tools say it.
 *   3. update  — an app update is waiting for someone at the screen to select
 *                Install (Android 11 and older, or an install the server held
 *                as NEEDS_TAP).
 *   4. setup   — the panel's own first-boot checklist still has required steps.
 *
 * Every input is something the screen or the server REPORTED; an unknown
 * input (no report) is never a need. Pure — no React, no clock but `now`.
 */
import { deriveTrackedPush, holdIsCurrent, type TrackedPushRow } from '../trackedPush';
import { compactAge, msOf, type OpsRow, type ReportedState } from './screenOps';

export type NeedKind = 'verify' | 'storage' | 'update' | 'setup';

/** Highest first. Exported so the test pins the order the owner approved. */
export const NEED_PRIORITY: readonly NeedKind[] = ['verify', 'storage', 'update', 'setup'];

export interface NeedsInput {
  /** `Screen.authState`. Only `REPAIR_REQUIRED` is a need. */
  authState?: string | null;
  /** The diagnostics storage grade; only `critical` (full) is a need. Null = not reported / not readable. */
  storageWarning?: 'almost-full' | 'critical' | null;
  /** An app update is waiting for someone at the screen (see `updateWaitsForTap`). */
  updateWaitingForTap?: boolean;
  /** Required setup steps still open on the panel; null = the panel never reported. */
  setupStepsLeft?: number | null;
}

export interface Needs {
  /** The one need that gets a button, or null when nothing needs a person. */
  primary: NeedKind | null;
  /** The rest, in priority order — one quiet line each links to Settings. */
  others: NeedKind[];
}

export function nextAction(input: NeedsInput): Needs {
  const present: Record<NeedKind, boolean> = {
    verify: input.authState === 'REPAIR_REQUIRED',
    storage: input.storageWarning === 'critical',
    update: input.updateWaitingForTap === true,
    setup: typeof input.setupStepsLeft === 'number' && input.setupStepsLeft > 0,
  };
  const all = NEED_PRIORITY.filter((k) => present[k]);
  return { primary: all[0] ?? null, others: all.slice(1) };
}

/**
 * Where each need is fixed on the Settings tab — the DOM id of its row, so the
 * quiet line can take the operator straight there. `verify` is never a quiet
 * line (it is always first when present) but has a row for completeness.
 */
export const NEED_ROW_ID: Record<NeedKind, string> = {
  verify: 'screen-row-verify',
  storage: 'screen-row-check',
  update: 'screen-row-update',
  setup: 'screen-row-setup',
};

export interface UpdateTapInput extends TrackedPushRow {
  lastOtaState?: string | null;
  lastOtaAt?: string | null;
  /** The companion's health report — `installTapPendingSince` when fresh. */
  managerHealth?: { installTapPendingSince?: string | null; reportedAt?: string | null } | null;
  managerHealthAt?: string | null;
}

/** A companion report older than this says nothing about now (companionHealth.ts uses the same). */
const COMPANION_FRESH_MS = 15 * 60_000;

/**
 * Is an app update waiting for a person to select Install on the panel?
 * True on the server's own NEEDS_TAP hold (while it still describes the
 * screen), or on a fresh companion report of a pending install tap. The
 * player's bare `lastOtaState` is NOT enough on its own: it can be an answer
 * to an earlier push that has since landed.
 */
export function updateWaitsForTap(screen: UpdateTapInput, now: number): boolean {
  const push = deriveTrackedPush(screen);
  if (push && push.kind === 'needs-tap' && holdIsCurrent(push, { state: screen.lastOtaState, at: screen.lastOtaAt })) {
    return true;
  }
  const h = screen.managerHealth;
  const reportedAt = msOf(screen.managerHealthAt ?? h?.reportedAt ?? null);
  const fresh = reportedAt != null && now - reportedAt >= 0 && now - reportedAt <= COMPANION_FRESH_MS;
  return fresh && msOf(h?.installTapPendingSince ?? null) != null;
}

// ─── The four health facts ─────────────────────────────────────────────

export type FactTone = 'ok' | 'warn' | 'bad' | 'neutral';
export type HealthFactKey = 'connection' | 'verified' | 'content' | 'picture';

/**
 * One fact: a catalogue key under `screens.drawer.health` and its values. Each
 * is phrased as the screen's own report — none claims to see the panel.
 */
export interface HealthFact {
  key: HealthFactKey;
  value: { key: string; values?: Record<string, string | number> };
  tone: FactTone;
}

/** A picture report older than this is not "now" (the same 5 minutes the status grades use). */
const PICTURE_FRESH_MS = 5 * 60_000;

const CONTENT_FACT: Partial<Record<ReportedState, { key: string; tone: FactTone }>> = {
  confirmed: { key: 'contentUpToDate', tone: 'ok' },
  playing: { key: 'contentPlaying', tone: 'ok' },
  updating: { key: 'contentUpdating', tone: 'neutral' },
  downloading: { key: 'contentDownloading', tone: 'neutral' },
  held: { key: 'contentDownloading', tone: 'neutral' },
  behind: { key: 'contentBehind', tone: 'warn' },
  stalled: { key: 'contentStalled', tone: 'warn' },
  unavailable: { key: 'contentUnavailable', tone: 'bad' },
  emergency: { key: 'contentEmergency', tone: 'bad' },
  idle: { key: 'contentNothing', tone: 'neutral' },
  paused: { key: 'contentPaused', tone: 'neutral' },
};

/**
 * Connection, Verified, Content, Picture — the same four facts the player is
 * built to prove (alive and online, credential good, latest content applied,
 * picture on the glass), each from the screen's own report.
 */
export function healthFacts(row: Pick<OpsRow, 'screen' | 'reported'>, now: number): HealthFact[] {
  const { screen, reported } = row;
  const pingAge = compactAge(msOf(screen.lastPingAt), now);

  const connection: HealthFact = screen.status === 'ONLINE'
    ? { key: 'connection', value: { key: 'online' }, tone: 'ok' }
    : screen.status === 'PENDING'
      ? { key: 'connection', value: { key: 'checking' }, tone: 'neutral' }
      : pingAge
        ? { key: 'connection', value: { key: 'offlineSince', values: { ago: pingAge } }, tone: 'bad' }
        : { key: 'connection', value: { key: 'offline' }, tone: 'bad' };

  const verified: HealthFact = screen.authState === 'REPAIR_REQUIRED'
    ? { key: 'verified', value: { key: 'needsCode' }, tone: 'warn' }
    : screen.authState === 'PROVEN'
      ? { key: 'verified', value: { key: 'verified' }, tone: 'ok' }
      : { key: 'verified', value: { key: 'notReported' }, tone: 'neutral' };

  const c = CONTENT_FACT[reported.state];
  const content: HealthFact = c
    ? { key: 'content', value: { key: c.key }, tone: c.tone }
    : { key: 'content', value: { key: 'notReported' }, tone: 'neutral' };

  const renderedAt = msOf(screen.lastRenderedAt);
  const renderAge = compactAge(renderedAt, now);
  const picture: HealthFact = renderedAt != null && renderAge
    ? {
        key: 'picture',
        value: { key: 'pictureReported', values: { ago: renderAge } },
        tone: now - renderedAt <= PICTURE_FRESH_MS ? 'ok' : 'warn',
      }
    : { key: 'picture', value: { key: 'notReported' }, tone: 'neutral' };

  return [connection, verified, content, picture];
}
