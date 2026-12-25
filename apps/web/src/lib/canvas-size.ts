/**
 * The ONE supported range for a design's canvas size, in pixels, per side.
 *
 * Owner-reported bug (2026-12-13): the gallery's create dialog accepted
 * 100–15360 while the editor's Properties fields clamped to 200–10000 on blur
 * — even when nothing was typed — so merely looking at the width of a
 * 15360×1080 design turned it into 10000×1080, and 1920×128 into 1920×200.
 *
 * Every place a person enters a design size reads these numbers: the create
 * flow's custom size, the editor's Canvas Resolution fields and the "Adapt for
 * LED" dialog. The range is the widest any of them allowed before, so no one
 * loses a size they could make yesterday. The API accepts any number for
 * `screenWidth` / `screenHeight` on template create and update
 * (`TemplateCreateSchema` / `TemplateUpdateSchema` in packages/api-types,
 * stored in an Int column), so nothing here is narrower than the server.
 *
 * A stored size outside the range is NOT corrected anywhere: it is kept until
 * the operator types a new value, and only a typed value is checked.
 */
export const CANVAS_SIZE_MIN = 100;
export const CANVAS_SIZE_MAX = 15360;

/** A typed size the editor can accept: a whole number of pixels inside the range. */
export function isCanvasSizeInRange(n: number): boolean {
  return Number.isFinite(n) && n >= CANVAS_SIZE_MIN && n <= CANVAS_SIZE_MAX;
}

/** For the preset-chip flows that compute a size: pin it into the range. */
export function clampCanvasSize(n: number): number {
  return Math.max(CANVAS_SIZE_MIN, Math.min(CANVAS_SIZE_MAX, Math.round(n)));
}
