/**
 * "Show code on screen" — acknowledged BY VALUE (2026-12-11).
 *
 * `restoreCodeRequest.ts` opens a window when the manifest's
 * `restoreCodeShownAt` takes a new value; the repair chip then paints the
 * restore code (never over an alert — `repairChipPaints`). Until now the
 * dashboard never learned whether the code actually appeared. When the code
 * element is really on the lit glass for a value, the player reports THAT
 * VALUE back on its next `POST /screens/register` as `restoreCodeShownAck`
 * (register is the one route the repair-required credential reaches; the API
 * honours it only for the live request, from a temporary credential of this
 * screen carrying a code — `decideRestoreCodeAck` in @cms/api-types). The
 * page asks for that register at once, through the existing single-flight,
 * cooldown-gated `attemptCredentialRecovery`.
 *
 * Value identity, never a clock comparison (player rule 6). PURE.
 */

export interface RestoreCodeAckInput {
  /** The live request value (`RestoreCodeRequestState.value`). */
  value: number | null;
  /** `shouldShowRequestedRestoreCode` — the request's window is open for this screen's code. */
  requested: boolean;
  /** Any alert is up: the chip does not paint (`repairChipPaints`). */
  alertUp: boolean;
  /** The code element is in the document, laid out, and inside the lit area. */
  codeOnGlass: boolean;
  /** The value this page last reported (null = none). */
  lastReported: number | null;
}

/** The value to report now, or null. */
export function restoreCodeAckDue(input: RestoreCodeAckInput): number | null {
  if (input.value === null || !Number.isFinite(input.value)) return null;
  if (!input.requested || input.alertUp || !input.codeOnGlass) return null;
  if (input.lastReported === input.value) return null;
  return input.value;
}

/**
 * Is an element really on the lit glass? Laid out with a size, and its box
 * inside the lit area `[0, ledW] × [0, ledH]` (one px of slack for rounding).
 */
export function elementOnLitGlass(
  rect: { left: number; top: number; right: number; bottom: number; width: number; height: number } | null,
  ledW: number,
  ledH: number,
): boolean {
  if (!rect || rect.width <= 0 || rect.height <= 0) return false;
  if (!(ledW > 0) || !(ledH > 0)) return false;
  return rect.left >= -1 && rect.top >= -1 && rect.right <= ledW + 1 && rect.bottom <= ledH + 1;
}
