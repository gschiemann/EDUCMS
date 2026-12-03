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
 *
 * A widget can be a stage of its own: the HS boards (HsStage), the scoreboards
 * (useScaleToFit), the Animated* and Storybook/Scrapbook/Bulletin boards and
 * others lay their text out at a FIXED design size and shrink that box with a
 * CSS transform to fit the zone. Their px sizes are design pixels of that
 * stage and were already drawn to scale on the canvas; multiplying them by the
 * canvas factor drew them a second time smaller (an HS_VARSITY field at
 * 0.506 of its Preview size). `BuilderZone` finds such a stage with
 * `findDesignStage` and sets the variable back to 1 on that widget's body, so
 * the font rules and the size readers below agree inside a stage and outside
 * one. Found at run time, not listed by widget type, so a new stage widget is
 * covered without anyone remembering to add it — and no screen-side widget
 * code changes.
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

/**
 * The canvas factor that applies to `el` — the value of the variable the
 * element INHERITS, which is what its font rules multiply by: the canvas's
 * factor in an ordinary widget, 1 inside a design-size stage (BuilderZone
 * resets it there), 1 outside a canvas. Reading the canvas node instead made
 * the stepper divide a stage's design px by the canvas factor and show (and,
 * on "+", save) a size 2 to 4 times what the canvas showed.
 */
export function readCanvasScale(el?: Element | null): number {
  if (typeof window === 'undefined' || typeof document === 'undefined') return 1;
  const target = el ?? (document.querySelector('[data-template-canvas]') as HTMLElement | null);
  if (!target) return 1;
  const raw = parseFloat(getComputedStyle(target).getPropertyValue(CANVAS_SCALE_VAR));
  return Number.isFinite(raw) && raw > 0 ? raw : 1;
}

/** The declaration BuilderZone puts on a stage widget's body (see the header). */
export const CANVAS_SCALE_RESET = `${CANVAS_SCALE_VAR}: 1`;

/**
 * The element inside `root` (a widget body on the canvas) that is a design-size
 * stage. Every stage in the widget library (HsStage, the scoreboards' and meet
 * boards' fit hooks, the rainbow ScaleWrap, the music player, CTS…) has the same
 * signature: a FIXED width and height in px on its own inline style, drawn at a
 * uniform transform scale of that size, filling a large part of the widget.
 *
 * - The scale can go either way. A 3840 px HS stage is shrunk to fit; a 300 px
 *   rainbow countdown stage is drawn LARGER than its design size in a wide
 *   zone, and is just as much a stage (an earlier "laid out larger than the
 *   body" test missed it).
 * - The text fitters (FitScaler, FitOneLine) shrink content laid out in canvas
 *   px, have no fixed inline size, and are not stages: on them the canvas
 *   factor is right, so they are left alone.
 * - Every stage in the library writes its `scale(...)` on the same inline
 *   style as its fixed size, so that counts even when the canvas happens to
 *   draw it at its design size (scale 1, where a measured scale cannot tell
 *   it from a box laid out in canvas px). A fixed-size box with no inline
 *   scale counts only when it is drawn visibly scaled.
 * - A stage measured as scale(0) (before its first fit) is not claimed yet;
 *   `BuilderZone` looks again once it has sized itself.
 *
 * The scale is measured against the body's own drawn scale, so a zoomed canvas
 * does not count. Breadth-first and bounded; layout is read only for elements
 * with a fixed inline size. Null when there is none (or no layout yet).
 */
export function findDesignStage(root: HTMLElement, limit = 1500): HTMLElement | null {
  const bodyW = root.clientWidth;
  const bodyH = root.clientHeight;
  if (!(bodyW > 0) || !(bodyH > 0)) return null;
  const body = root.getBoundingClientRect();
  if (!(body.width > 0) || !(body.height > 0)) return null;
  const outerX = body.width / bodyW;
  const outerY = body.height / bodyH;
  const queue: Element[] = Array.from(root.children);
  let seen = 0;
  while (queue.length && seen < limit) {
    const el = queue.shift() as HTMLElement;
    seen += 1;
    const st = (el as HTMLElement).style as CSSStyleDeclaration | undefined;
    if (st && /^[0-9.]+px$/.test(st.width) && /^[0-9.]+px$/.test(st.height)) {
      const w = el.offsetWidth;
      const h = el.offsetHeight;
      if (w > 0 && h > 0) {
        const r = el.getBoundingClientRect();
        const sx = r.width / (w * outerX);
        const sy = r.height / (h * outerY);
        const uniform = sx > 0 && sy > 0 && Math.abs(sx - sy) <= 0.03 * Math.max(sx, sy);
        const scaled = Math.abs(sx - 1) > 0.02 || /\bscale\(/.test(st.transform || '');
        const large = r.width >= body.width * 0.5 || r.height >= body.height * 0.5;
        if (uniform && scaled && large) return el;
      }
    }
    for (const child of Array.from(el.children)) queue.push(child);
  }
  return null;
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
