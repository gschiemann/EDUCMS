/**
 * LED canvas fold (2026-12-11) — one value, shared by the API (validation +
 * manifest), the dashboard (the LED canvas control) and the web player.
 *
 * A Foldable LED is one canvasW×canvasH output folded into two faces of
 * canvasW×(canvasH/2); the back face is mounted rotated 180°. `MIRRORED` is
 * the first mode: both faces show the same content, the bottom face drawn
 * rotated 180° so both sides read upright. NULL / absent = a flat canvas,
 * exactly today's behaviour.
 */

export const CANVAS_FOLD_MIRRORED = 'MIRRORED' as const;
export type CanvasFold = typeof CANVAS_FOLD_MIRRORED;

/** Every accepted stored value. Anything else is "flat". */
export const CANVAS_FOLD_VALUES: readonly CanvasFold[] = [CANVAS_FOLD_MIRRORED];

/** Normalize a stored / wire value: a known fold, or null (flat). */
export function parseCanvasFold(value: unknown): CanvasFold | null {
  return typeof value === 'string' && (CANVAS_FOLD_VALUES as readonly string[]).includes(value)
    ? (value as CanvasFold)
    : null;
}

/** The smallest face the player will fold into; below it the canvas stays flat. */
export const MIN_FOLD_FACE_PX = 32;

/**
 * The height of ONE face for a canvas of `canvasH`, or `canvasH` itself when
 * there is no fold (or the canvas is too short to fold).
 */
export function foldFaceHeight(canvasH: number, fold: CanvasFold | null): number {
  if (fold !== CANVAS_FOLD_MIRRORED) return canvasH;
  if (!Number.isFinite(canvasH) || canvasH < MIN_FOLD_FACE_PX * 2) return canvasH;
  return Math.floor(canvasH / 2);
}
