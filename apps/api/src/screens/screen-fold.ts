/**
 * Folded LED posters (2026-12-05).
 *
 * Some LED posters fold in half top-to-bottom into an A-frame: one NovaStar
 * controller, one canvas (the same size as any poster), the top half facing
 * side A and the bottom half facing side B UPSIDE DOWN. Unfolded, the same
 * unit is an ordinary single poster.
 *
 * Nothing on the controller can sense the fold, so a person states it:
 * `Screen.config.ledFold = 'FOLDED'` (dashboard → the screen's LED canvas
 * section). Absent = unfolded, which is every screen there is today.
 *
 * Everyday content is the operator's own: a template with a top-half zone
 * and a bottom-half zone rotated 180°. What the server owns is the ALERT:
 * every alert surface it builds for a folded screen is drawn twice, so a
 * lockdown reads on both sides (`systemEmergencyBoard({ folded })`).
 *
 * The manifest carries `ledFold: 'FOLDED'` only when folded — absent
 * otherwise, so no unfolded screen's ETag moves.
 */
export const LED_FOLD_FOLDED = 'FOLDED' as const;

/** Is this screen's config marked as a folded poster? Never throws. */
export function isLedFolded(config: unknown): boolean {
  if (!config || typeof config !== 'object' || Array.isArray(config)) return false;
  return (config as Record<string, unknown>).ledFold === LED_FOLD_FOLDED;
}

/** The manifest field: `{ ledFold: 'FOLDED' }` when folded, `{}` otherwise. */
export function ledFoldManifestField(config: unknown): { ledFold?: typeof LED_FOLD_FOLDED } {
  return isLedFolded(config) ? { ledFold: LED_FOLD_FOLDED } : {};
}

/**
 * Validate an incoming `config.ledFold` value: 'FOLDED' sets it, null clears
 * it, anything else is refused (returns false).
 */
export function isValidLedFoldInput(value: unknown): boolean {
  return value === null || value === LED_FOLD_FOLDED;
}
