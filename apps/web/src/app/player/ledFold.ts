/**
 * The Foldable LED — "Folded — two faces" (2026-12-11), pure half.
 *
 * A Foldable LED is ONE canvasW×canvasH output folded into two faces of
 * canvasW×(canvasH/2); the back face is mounted rotated 180°
 * (docs/roadmap/ROADMAP.md, the 2026-09-02 design). The mirrored-first mode
 * (`canvasFold: 'MIRRORED'` on the manifest, @cms/api-types led-canvas-fold):
 *
 *   • the player's CANVAS becomes ONE FACE — `--led-w × faceH`, pinned at the
 *     top-left exactly like any LED canvas (layout.tsx pin script + the
 *     manifest canvas block in page.tsx). Every surface that already sizes
 *     itself to the canvas — content, templates, the emergency takeover, the
 *     crash board, the chips — therefore draws into the top face with no
 *     change of its own. The emergency renderer is not touched: it goes
 *     through the same canvas.
 *   • the bottom face is a MIRROR of the top face, rotated 180°
 *     (`foldMirror.ts`): a copy of the page's DOM kept in step by a
 *     MutationObserver, with every <video>/<canvas> drawn from the top face's
 *     own element every frame — one decode, frame-identical on both faces.
 *
 * The physical size stays in `edu_canvasW/edu_canvasH` (what the operator and
 * the dashboard set); the fold is `edu_canvasFold`, and every reader that sizes
 * from storage asks `foldedCanvasHeight` for the face.
 */

import { foldFaceHeight, parseCanvasFold, type CanvasFold } from '@cms/api-types';

export { foldFaceHeight, parseCanvasFold };
export type { CanvasFold };

/** localStorage key the boot pin script (layout.tsx) reads too — keep in step. */
export const LS_CANVAS_FOLD = 'edu_canvasFold';
/** The `<html>` attribute the pin script and the manifest set while folded. */
export const LED_FOLD_ATTR = 'data-led-fold';

type Store = Pick<Storage, 'getItem'>;
type WritableStore = Pick<Storage, 'setItem' | 'removeItem'>;

export function readStoredCanvasFold(storage: Store | null | undefined): CanvasFold | null {
  try {
    return parseCanvasFold(storage?.getItem(LS_CANVAS_FOLD) ?? null);
  } catch {
    return null;
  }
}

export function writeStoredCanvasFold(storage: WritableStore | null | undefined, fold: CanvasFold | null): void {
  try {
    if (!storage) return;
    if (fold) storage.setItem(LS_CANVAS_FOLD, fold);
    else storage.removeItem(LS_CANVAS_FOLD);
  } catch {
    /* storage unavailable: the manifest re-applies it every poll */
  }
}

/**
 * The face height for a PHYSICAL canvas height read from storage or the URL,
 * honouring the stored fold. Use it wherever a surface sizes itself from
 * `edu_canvasH` (never from `--led-h`, which is already the face).
 */
export function foldedCanvasHeight(h: number, storage: Store | null | undefined): number {
  return foldFaceHeight(h, readStoredCanvasFold(storage));
}

/**
 * The bottom face's box: directly under the top face, rotated 180° about its
 * own centre so the folded-back side reads upright. Two physical sides only
 * (top + left, with width/height) — never the `inset` shorthand.
 */
export function mirrorFaceStyle(faceW: number, faceH: number): Record<string, string> {
  return {
    position: 'fixed',
    top: `${faceH}px`,
    left: '0px',
    width: `${faceW}px`,
    height: `${faceH}px`,
    overflow: 'hidden',
    transform: 'rotate(180deg)',
    pointerEvents: 'none',
    background: '#000',
    zIndex: '2147483646',
  };
}

/**
 * Where a source of `srcW×srcH` lands in a `boxW×boxH` element for a CSS
 * `object-fit` (centred, the default `object-position`) — so the mirror's
 * canvas draws a video exactly as the top face's <video> shows it.
 */
export function objectFitRect(
  fit: string | null | undefined,
  srcW: number,
  srcH: number,
  boxW: number,
  boxH: number,
): { dx: number; dy: number; dw: number; dh: number } {
  if (!(srcW > 0) || !(srcH > 0) || !(boxW > 0) || !(boxH > 0) || fit === 'fill') {
    return { dx: 0, dy: 0, dw: boxW, dh: boxH };
  }
  let scale: number;
  if (fit === 'cover') scale = Math.max(boxW / srcW, boxH / srcH);
  else if (fit === 'none') scale = 1;
  else if (fit === 'scale-down') scale = Math.min(1, Math.min(boxW / srcW, boxH / srcH));
  else scale = Math.min(boxW / srcW, boxH / srcH); // contain — and a <video>'s own default
  const dw = srcW * scale;
  const dh = srcH * scale;
  return { dx: (boxW - dw) / 2, dy: (boxH - dh) / 2, dw, dh };
}
