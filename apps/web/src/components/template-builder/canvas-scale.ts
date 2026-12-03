/**
 * The builder canvas is a scale model of the screen (2026-12-03).
 *
 * A 1080 × 1920 template is drawn on a canvas a few hundred pixels wide, and a
 * screen draws the same template at its full size. Zone boxes are percentages,
 * so they were always to scale; what a widget draws INSIDE its box is sized in
 * real screen pixels (a 48 px title, a Text box's default 24 px, an 18 px
 * corner radius, a board laid out at a fixed size) and was drawn on the small
 * canvas as-is. Text looked four times too big in the editor, so people shrank
 * it until it "fitted" and got tiny text on the real screen.
 *
 * `BuilderCanvas` publishes `canvas width ÷ design width` as a CSS variable on
 * the canvas. `BuilderZone` lays each widget's body out at the size the SCREEN
 * gives it (the zone box ÷ that factor) and shrinks the whole body with one
 * `transform: scale(factor)`, exactly as Preview and the thumbnails do for the
 * whole stage. So inside a widget body on the canvas a CSS px IS a screen px:
 *
 *   - a size somebody set, a widget's own default size and a board that fits a
 *     fixed-size stage to its box are all to scale, with no per-rule
 *     arithmetic and nothing to detect;
 *   - the font-size steppers read the computed size and show screen pixels —
 *     the number they save.
 *
 * The first version (2026-12-02) multiplied only the px font sizes somebody
 * had SET by the factor. A default size was still drawn in canvas pixels while
 * the steppers divided every measured size by the factor, so one "+" on a
 * fresh Text box saved 65 px instead of 26; and a board on its own stage had
 * to be found by a DOM heuristic and exempted. Both are gone.
 *
 * Outside a canvas the variable is unset and the factor is 1. Builder only:
 * nothing here reaches a screen.
 */
import type { CSSProperties } from 'react';

// The variable's name lives with the widgets' editor-chrome helpers, which
// undo this factor for the things only an operator sees.
import { CANVAS_SCALE_VAR } from '@/components/widgets/editor-chrome';

export { CANVAS_SCALE_VAR };

/** canvas px per design px. 1 when either side is unknown. */
export function canvasScale(canvasWidthPx: number, designWidthPx: number): number {
  if (!(canvasWidthPx > 0) || !(designWidthPx > 0)) return 1;
  return canvasWidthPx / designWidthPx;
}

/**
 * The widget body inside a zone on the canvas: laid out at the zone's size on
 * the SCREEN, drawn at the zone's size on the canvas. Pinned to the top-left
 * corner with an explicit size (two sides, never four).
 */
export function designSizeBodyStyle(): CSSProperties {
  const factor = `var(${CANVAS_SCALE_VAR}, 1)`;
  return {
    position: 'absolute',
    top: 0,
    left: 0,
    width: `calc(100% / ${factor})`,
    height: `calc(100% / ${factor})`,
    transform: `scale(${factor})`,
    transformOrigin: '0 0',
  };
}
