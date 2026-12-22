/**
 * "Show code on screen" acknowledged BY VALUE (2026-12-11).
 *
 * The dashboard's "Show code on screen" stamps `Screen.trustRestoreCodeShownAt`
 * and the manifest carries it as `restoreCodeShownAt` (ms). When the player's
 * repair chip actually paints the restore code for that value, it reports the
 * same value back on its next `POST /screens/register` (the one route a
 * repair-required credential reaches) as `restoreCodeShownAck`; the API keeps
 * it in `Screen.trustRestoreCodeShownAck`.
 *
 * Value identity, never a clock comparison (player rule 6): the code is on the
 * glass for THIS request only while the two values are equal. A new request
 * is a new value, so an old acknowledgement can never vouch for it.
 *
 * Pure: no Prisma, no Nest, no clock.
 */

function toMs(v: unknown): number | null {
  if (v === null || v === undefined) return null;
  const ms = v instanceof Date ? v.getTime() : typeof v === 'number' ? v : new Date(String(v)).getTime();
  return Number.isFinite(ms) ? ms : null;
}

export interface RestoreCodeAckInput {
  /** What the register body carried as `restoreCodeShownAck`. Untrusted. */
  ack: unknown;
  /** The row's live `trustRestoreCodeShownAt`. */
  shownAt: Date | string | number | null | undefined;
  /** The row's live `trustRestoreCodeShownAck`. */
  alreadyAcked: Date | string | number | null | undefined;
  /**
   * The claims of the prior device token the caller presented, verified as
   * signed by us FOR THIS SCREEN (expiry ignored), or null. A caller that
   * shows no credential of this screen's acknowledges nothing.
   */
  priorClaims: Record<string, unknown> | null;
  /** This register renewed to a proven credential (which clears the request). */
  renewed: boolean;
}

export type RestoreCodeAckVerdict =
  | { write: true; value: Date }
  | { write: false; reason: 'absent' | 'malformed' | 'no-request' | 'not-this-request' | 'already' | 'no-credential' | 'no-code' | 'renewed' };

/**
 * Should this register write the acknowledgement? Writes ONLY when the value
 * names the request that is live on the row right now, the caller holds a
 * temporary credential of this screen that carries a restore code (the thing
 * that paints), and the value is not already stored.
 */
export function decideRestoreCodeAck(input: RestoreCodeAckInput): RestoreCodeAckVerdict {
  if (input.ack === undefined || input.ack === null) return { write: false, reason: 'absent' };
  if (typeof input.ack !== 'number' || !Number.isFinite(input.ack) || input.ack <= 0) {
    return { write: false, reason: 'malformed' };
  }
  if (input.renewed) return { write: false, reason: 'renewed' };
  const shownMs = toMs(input.shownAt);
  if (shownMs === null) return { write: false, reason: 'no-request' };
  if (shownMs !== input.ack) return { write: false, reason: 'not-this-request' };
  if (toMs(input.alreadyAcked) === input.ack) return { write: false, reason: 'already' };
  const claims = input.priorClaims;
  if (!claims) return { write: false, reason: 'no-credential' };
  const rc = claims.rc;
  if (typeof rc !== 'string' || rc.length === 0) return { write: false, reason: 'no-code' };
  return { write: true, value: new Date(input.ack) };
}

/** Fleet-row fields the dashboard reads. */
export interface RestoreCodeFleetFields {
  /** When the operator last asked (ms), or null. */
  restoreCodeShownAt: number | null;
  /** The request value the screen acknowledged painting (ms), or null. */
  restoreCodeShownAck: number | null;
  /** True only while the acknowledgement names the live request: "Showing on the screen". */
  restoreCodeOnGlass: boolean;
}

export function restoreCodeFleetFields(row: {
  trustRestoreCodeShownAt?: Date | string | number | null;
  trustRestoreCodeShownAck?: Date | string | number | null;
}): RestoreCodeFleetFields {
  const shown = toMs(row.trustRestoreCodeShownAt);
  const ack = toMs(row.trustRestoreCodeShownAck);
  return {
    restoreCodeShownAt: shown,
    restoreCodeShownAck: ack,
    restoreCodeOnGlass: shown !== null && ack === shown,
  };
}
