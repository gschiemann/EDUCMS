/**
 * What the player's status surfaces may claim, decided from evidence.
 *
 * Pure so the rules are unit-tested; the player page renders the words
 * (`playerSplash` catalog, en + es + zh). Copy claims only what the evidence
 * proves (apps/web/src/app/player/CLAUDE.md): the "Heartbeat" row on the
 * diagnostics card used to read "Running" unconditionally.
 */

/** A report older than this reads as late (well past the server's normal telemetry cadence). */
export const HEARTBEAT_LATE_MS = 10 * 60_000;

export type HeartbeatState =
  | { kind: 'waiting' }
  | { kind: 'ok' }
  | { kind: 'late'; minutes: number };

/**
 * The Heartbeat row, from the time the server last answered this screen's
 * status report (`telemetryLastPostAtRef`). Never "ok" without an answer.
 */
export function heartbeatState(lastReportAtMs: number | null | undefined, nowMs: number): HeartbeatState {
  if (typeof lastReportAtMs !== 'number' || !Number.isFinite(lastReportAtMs)) return { kind: 'waiting' };
  const age = Math.max(0, nowMs - lastReportAtMs);
  if (age <= HEARTBEAT_LATE_MS) return { kind: 'ok' };
  return { kind: 'late', minutes: Math.floor(age / 60_000) };
}

/** The reason the player sets on its connectivity toast for an intentional refresh. */
export const REFRESHING_REASON = 'Refreshing player…';

/**
 * Which plain sentence the reconnect toast leads with. The raw reason (an
 * HTTP status, an API code) is technical; it stays on the toast only in small
 * print, for whoever is servicing the screen.
 */
export function reconnectKind(reason: string | null | undefined): 'refreshing' | 'unreachable' {
  return reason === REFRESHING_REASON ? 'refreshing' : 'unreachable';
}
