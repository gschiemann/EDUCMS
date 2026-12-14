/**
 * What one call of the editor's Save may ask of the server (2026-12-14,
 * owner-reported defects).
 *
 * A plain save of a design with nothing unsaved sends nothing. Ctrl/Cmd+S on a
 * clean design used to send a save every time although the Save button was
 * disabled; the server kept a version of each, and five presses replaced the
 * whole history with five copies of the same design. The rule sits in the one
 * save every caller goes through (the button, the shortcut, "Save, then
 * restore", "Try again"), not in the shortcut alone. The caller commits the
 * field still being typed BEFORE asking (editor invariant 2: what is typed is
 * what is saved), so a typed value is "unsaved" by the time this runs.
 *
 * "Overwrite" on the conflict bar is not a plain save: it is the operator's
 * informed choice to put this copy over a newer one, and it always goes.
 */

export interface SaveRequest {
  /** The conflict bar's "Overwrite": send without the revision guard. */
  overwrite?: boolean;
  /**
   * "Save, then restore": the version about to be restored. The server never
   * lets this save's own version push it out of the five kept. Sent by that
   * flow only.
   */
  keepVersionId?: string;
}

/** Does this save have anything to send? */
export function saveHasWork(state: { isDirty: boolean }, request?: SaveRequest): boolean {
  return request?.overwrite === true || state.isDirty;
}

/** The fields this request adds to the document save's body (none for a plain save). */
export function saveRequestBody(request?: SaveRequest): { keepVersionId?: string } {
  return request?.keepVersionId ? { keepVersionId: request.keepVersionId } : {};
}
