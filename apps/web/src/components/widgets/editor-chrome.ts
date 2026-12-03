/**
 * Editor-only chrome inside a widget body — drawn at normal UI size on the
 * builder canvas.
 *
 * The builder lays each widget body out at the size the SCREEN gives its zone
 * and shrinks the whole body with one transform
 * (`template-builder/canvas-scale.ts`). That is right for what a screen draws.
 * It is wrong for the things only an operator sees — a "Set up" card, the play
 * button on a paused video, an "Add Image" empty state, a SAMPLE stamp: at a
 * canvas factor of 0.37 a 12 px label is 4.5 px.
 *
 * These helpers undo the body's factor for such an element, so one CSS pixel
 * inside it is one pixel of the operator's display again. They read the same
 * CSS variable the canvas publishes. Anywhere else — the player, Preview, a
 * gallery thumbnail — the variable is unset, the factor is 1 and the styles
 * are the identity.
 *
 * Use them only for chrome laid out in the BODY's own pixels. Chrome inside a
 * board's fixed-size stage is sized by the stage's fit and was never changed
 * by the canvas transform.
 *
 * TAURUS (apps/web/CLAUDE.md #10): two physical sides and an explicit size,
 * never four sides; no `inset`, no flex `gap`.
 */
import type { CSSProperties } from 'react';

/** Canvas px per design px. Published by BuilderCanvas on the canvas node. */
export const CANVAS_SCALE_VAR = '--builder-canvas-scale';

const FACTOR = `var(${CANVAS_SCALE_VAR}, 1)`;

/**
 * A layer that covers its positioned parent and lays its children out in UI
 * pixels: the parent's size on the operator's display, scaled back up so it
 * still covers the parent inside the shrunk body.
 */
export function editorChromeLayerStyle(): CSSProperties {
  return {
    position: 'absolute',
    top: 0,
    left: 0,
    width: `calc(100% * ${FACTOR})`,
    height: `calc(100% * ${FACTOR})`,
    transform: `scale(calc(1 / ${FACTOR}))`,
    transformOrigin: '0 0',
  };
}

/** A UI-pixel length written in the body's pixels (offsets, outline widths). */
export function editorChromePx(px: number): string {
  return `calc(${px}px / ${FACTOR})`;
}

/**
 * A share of the parent's size for an element these helpers scale back up:
 * the share is taken before the scale, so it is reduced by the factor first
 * and the drawn element still stays inside its parent.
 */
export function editorChromeShare(percent: number): string {
  return `calc(${percent}% * ${FACTOR})`;
}

type Corner = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';

/**
 * A small badge pinned to one corner of its positioned parent, at UI size
 * whatever the parent's own size is: two offsets and a transform anchored on
 * that corner.
 */
export function editorChromeBadgeStyle(corner: Corner, offsetX: number, offsetY: number): CSSProperties {
  const [v, h] = corner.split('-') as ['top' | 'bottom', 'left' | 'right'];
  return {
    position: 'absolute',
    [v]: editorChromePx(offsetY),
    [h]: editorChromePx(offsetX),
    transform: `scale(calc(1 / ${FACTOR}))`,
    transformOrigin: `${h === 'left' ? '0' : '100%'} ${v === 'top' ? '0' : '100%'}`,
  };
}
