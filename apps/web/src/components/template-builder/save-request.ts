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

import type { Zone } from './types';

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

// ─────────────────────────────────────────────────────────────────────────
// What a save sends, and the saved copy (2026-12-15, defect found in review)
//
// The unsaved flag is true exactly when the canvas differs from the saved
// copy. Undo or Redo that lands on the saved copy used to leave the design
// "unsaved", so Save sent the same design again and advanced the revision
// (and after a version restore wrote a second copy of that version). The
// comparison is made on exactly what the save sends — settings, the touch
// settings stored outside zones and meta, and every zone field — so nothing
// a save would write can be missed (editor invariant 2), and nothing a save
// does not write (zone ids, selection) can make a difference.
// ─────────────────────────────────────────────────────────────────────────

/** The parts of the editor's state a save writes. */
export interface SaveableDesign {
  meta: {
    name: string;
    description?: string;
    screenWidth: number;
    screenHeight: number;
    bgColor?: string;
    bgGradient?: string;
    bgImage?: string;
  };
  zones: Zone[];
  isTouchEnabled: boolean;
  idleResetMs: number;
}

/** The body of the document save, without the template id and the guard. */
export function designSaveBody(state: SaveableDesign) {
  const orientation = state.meta.screenHeight > state.meta.screenWidth ? 'PORTRAIT' : 'LANDSCAPE';
  const settings = {
    name: state.meta.name,
    // 2026-12-12 (owner-reported) — an emptied description is sent as ''
    // (clear). `|| undefined` sent nothing, which the API rightly reads as
    // "leave it as it is", so a cleared description came back on reopen.
    description: state.meta.description ?? '',
    orientation,
    screenWidth: state.meta.screenWidth,
    screenHeight: state.meta.screenHeight,
    bgColor: state.meta.bgColor || null,
    bgGradient: state.meta.bgGradient || null,
    bgImage: state.meta.bgImage || null,
    // Phase D — persist the touch toggle + idle-reset. Without
    // these, toggling touch mode in the builder was purely local;
    // refresh restored the DB value and the operator's change
    // was silently discarded.
    isTouchEnabled: state.isTouchEnabled,
    idleResetMs: state.idleResetMs,
  };
  const zones = state.zones.map((z, i) => ({
    name: z.name,
    widgetType: z.widgetType,
    x: Math.round(z.x * 100) / 100,
    y: Math.round(z.y * 100) / 100,
    width: Math.round(z.width * 100) / 100,
    height: Math.round(z.height * 100) / 100,
    zIndex: z.zIndex,
    sortOrder: i,
    defaultConfig: z.defaultConfig,
    // Phase D1 + D2.5 — persist the touch action + scene
    // assignment along with the zone geometry. Without these
    // fields in the body the API atomic-replace silently
    // wiped them on every save — a regression that pre-shipped
    // the multi-scene model.
    touchAction: z.touchAction ?? null,
    sceneId: z.sceneId ?? null,
    // M0-7 (2026-09-12) — persist the lock. Same class of omission as
    // touchAction/sceneId above: the layout write is a delete-all-and-
    // recreate, so a field missing from the body is a field ERASED on every
    // save. That is why locking a zone never survived a reload.
    locked: !!z.locked,
  }));
  return { settings, zones };
}

/** JSON with sorted keys at every level; `undefined` reads as absent. */
function stableJson(value: unknown): string {
  if (value === undefined) return 'null';
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  const obj = value as Record<string, unknown>;
  return `{${Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${stableJson(obj[k])}`)
    .join(',')}}`;
}

/** The design as a save would send it, as one comparable string. */
export function savedCopyKey(state: SaveableDesign): string {
  return stableJson(designSaveBody(state));
}
