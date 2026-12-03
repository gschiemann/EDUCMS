/**
 * Which screens have PROVEN they show an alert (2026-12-02).
 *
 * The dashboard and /panic said "All screens are displaying the emergency
 * override" from the trigger's own success — a claim about the glass that no
 * screen had made. A screen proves a paint through the render-proof path:
 * the page (or the APK's own verdict) reports two visible frames of the alert
 * overlay, the API writes the immutable `PLAYER_EMERGENCY_PAINTED` row and, in
 * the same handler, stamps `Screen.lastRenderedHash = em:<identity>` with
 * `lastRenderedAt` (`screens.controller.ts` render-proof + heartbeat,
 * `emergency-proof.ts`). A raised-but-unpainted alert is `pending|em:…` and
 * never counts.
 *
 * So "X confirmed showing" counts the alert's screens whose current proof is
 * an accepted emergency paint stamped at or after the alert was sent — the
 * same rule the web's `screenConfirmedAlert` applies (alertDelivery.ts), plus
 * the time bound, so a proof left over from an earlier alert is not counted
 * for this one. `unconfirmed|em:` (painted, manifest older than two minutes)
 * still painted, and counts, exactly as there.
 *
 * Read-only: nothing here changes what a screen shows or how an alert is sent.
 */

const PAINTED_ALERT = /^(?:unconfirmed\|)?em:/;

export interface PaintProofRow {
  lastRenderedHash?: string | null;
  lastRenderedAt?: Date | string | null;
}

function toMs(v: Date | string | null | undefined): number | null {
  if (v instanceof Date) return Number.isFinite(v.getTime()) ? v.getTime() : null;
  if (typeof v === 'string' && v) {
    const ms = Date.parse(v);
    return Number.isFinite(ms) ? ms : null;
  }
  return null;
}

/**
 * True when this screen's current render proof is an accepted alert paint made
 * at or after `sentAt`. With no known send time (an alert raised before its
 * time was recorded) the current proof alone decides.
 */
export function screenShowsAlertSince(row: PaintProofRow | undefined, sentAt: Date | string | null | undefined): boolean {
  if (!row || typeof row.lastRenderedHash !== 'string' || !PAINTED_ALERT.test(row.lastRenderedHash)) return false;
  const sentMs = toMs(sentAt);
  if (sentMs === null) return true;
  const paintedMs = toMs(row.lastRenderedAt);
  return paintedMs !== null && paintedMs >= sentMs;
}

/** How many of `screenIds` have proven they show the alert sent at `sentAt`. */
export function confirmedShowingCount(
  screenIds: Iterable<string>,
  rows: ReadonlyMap<string, PaintProofRow>,
  sentAt: Date | string | null | undefined,
): number {
  let n = 0;
  for (const id of screenIds) if (screenShowsAlertSince(rows.get(id), sentAt)) n += 1;
  return n;
}
