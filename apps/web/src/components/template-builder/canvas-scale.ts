/**
 * The builder canvas is a scale model of the screen (2026-12-02).
 *
 * A 1080 × 1920 template is drawn on a canvas a few hundred pixels wide, and a
 * screen draws the same template at its full size. Zone boxes are percentages,
 * so they were always to scale; a font size is stored in real screen pixels
 * and was applied to the small canvas as-is. A 48 px title therefore looked
 * four times too big in the editor, so people shrank it until it "fitted" and
 * got tiny text on the real screen.
 *
 * `BuilderCanvas` publishes `canvas width ÷ design width` as a CSS variable on
 * the canvas; every px font-size override inside the canvas is multiplied by
 * it. Outside the builder the variable is unset and the fallback of 1 keeps a
 * px a px — Preview, thumbnails and the player draw at the design size and
 * scale the whole stage instead.
 */

export const CANVAS_SCALE_VAR = '--builder-canvas-scale';

/** canvas px per design px. 1 when either side is unknown. */
export function canvasScale(canvasWidthPx: number, designWidthPx: number): number {
  if (!(canvasWidthPx > 0) || !(designWidthPx > 0)) return 1;
  return canvasWidthPx / designWidthPx;
}

/**
 * Rewrite `font-size: Npx !important` declarations (the shape
 * `buildTextStyleRules` emits) so they follow the canvas scale. Every other
 * declaration passes through untouched.
 */
export function scaleFontSizeRules(rules: readonly string[]): string[] {
  return rules.map((rule) => {
    const m = /^font-size:\s*([0-9]*\.?[0-9]+)px\s*!important$/.exec(rule.trim());
    return m ? `font-size: calc(${m[1]}px * var(${CANVAS_SCALE_VAR}, 1)) !important` : rule;
  });
}

/** The scale the canvas an element sits in is drawn at (1 outside a canvas). */
export function readCanvasScale(el?: Element | null): number {
  if (typeof window === 'undefined' || typeof document === 'undefined') return 1;
  const canvas = (el?.closest?.('[data-template-canvas]') as HTMLElement | null)
    ?? (document.querySelector('[data-template-canvas]') as HTMLElement | null);
  if (!canvas) return 1;
  const raw = parseFloat(canvas.style.getPropertyValue(CANVAS_SCALE_VAR));
  return Number.isFinite(raw) && raw > 0 ? raw : 1;
}

/**
 * A size measured on the canvas, as the screen pixels it stands for. The
 * font-size steppers start from a measured size when none is set; writing the
 * canvas number back as a real size shrank the text by the canvas scale.
 */
export function toDesignPx(measuredPx: number, scale: number): number {
  if (!Number.isFinite(measuredPx)) return measuredPx;
  return scale > 0 && scale !== 1 ? Math.round(measuredPx / scale) : measuredPx;
}
