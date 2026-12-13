/**
 * The builder canvas frame: how big the design box is inside the canvas area.
 *
 * `zoom` is a deviation from the FIT baseline (1 = fill the area, 0.5 = half,
 * 2 = double). Landscape designs are width-driven, portrait ones height-driven
 * (a 320×1080 strip sized off width overflowed the area — 2026-05-14).
 *
 * 2026-09-13 (template-maker audit): at zoom > 1 the box used to keep
 * `maxWidth/maxHeight: 100%`, so "Zoom in" changed the label to 125 % and the
 * canvas not at all — a control that lied. Above the fit baseline the clamps
 * come off and the box overflows its `overflow-auto` parent; `margin: auto`
 * keeps it centred while it fits and start-aligned (fully scrollable) once it
 * does not — `justify-content: center` alone would clip the top-left edge of an
 * overflowing flex item.
 */
import type { CSSProperties } from 'react';

/** The free content box of the canvas area, in CSS pixels. */
export interface CanvasArea { width: number; height: number }

/**
 * 2026-12-12 (owner-reported) — the largest box of `aspectRatio` that fits
 * `area` on BOTH axes. The percentage sizing below sizes one axis (width for
 * landscape and square, height for portrait) and relies on `max-height: 100%`
 * to stop the other: a 1080×1080 design at a 1280×720 viewport then drew
 * 828×574 in Chromium (the clamp cut the height and left the width, so circles
 * became ellipses) and 828×828 in WebKit (aspect kept, but taller than the
 * area, hiding the toolbar). Fitting in pixels against the measured area is
 * the same in every engine. Floored so a fractional pixel never makes the fit
 * overflow by one and flicker a scrollbar.
 */
export function fitFrameSize(aspectRatio: number, area: CanvasArea): { width: number; height: number } | null {
  if (!(aspectRatio > 0) || !Number.isFinite(aspectRatio)) return null;
  if (!(area.width > 0) || !(area.height > 0) || !Number.isFinite(area.width) || !Number.isFinite(area.height)) return null;
  const width = Math.min(area.width, area.height * aspectRatio);
  return { width, height: width / aspectRatio };
}

/**
 * `area` is the measured free space (BuilderCanvas measures it with a
 * ResizeObserver). Until it is known — first paint, jsdom — the frame falls
 * back to the percentage sizing below.
 */
export function canvasFrameStyle(aspectRatio: number, zoom: number, area?: CanvasArea | null): CSSProperties {
  const fit = area ? fitFrameSize(aspectRatio, area) : null;
  if (fit) {
    // Floor ONE axis — the driving one (width for landscape and square, height
    // for portrait) — and derive the other from it. Flooring both bent the
    // aspect by up to a pixel: a 16:9 board at 988×555 (true height 555.75)
    // letterboxed itself by 3 design pixels a side inside the canvas. The
    // derived axis can only be smaller than the fit, so it never overflows.
    if (aspectRatio < 1) {
      const height = Math.max(1, Math.floor(fit.height * zoom));
      return { width: height * aspectRatio, height, margin: 'auto', flexShrink: 0 };
    }
    const width = Math.max(1, Math.floor(fit.width * zoom));
    return {
      width,
      height: width / aspectRatio,
      // `margin: auto` centres the frame while it fits. Once it overflows
      // (zoom > 1) the auto margins collapse to 0 and the frame starts at the
      // area's padding edge, so every corner is reachable by scrolling — the
      // canvas area must NOT add `justify-content`/`align-items: center`,
      // which centre an overflowing item and push its left/top edge into the
      // unscrollable negative overflow.
      margin: 'auto',
      flexShrink: 0,
    };
  }
  const size = zoom === 1 ? '100%' : `${100 * zoom}%`;
  const style: CSSProperties = {
    ...(aspectRatio < 1 ? { height: size } : { width: size }),
    aspectRatio: `${aspectRatio}`,
    margin: 'auto',
    // The frame is a flex item; the default `flex-shrink: 1` silently shrank a
    // 125% width back to the container — the second reason "Zoom in" was a no-op.
    flexShrink: 0,
  };
  if (zoom <= 1) {
    style.maxWidth = '100%';
    style.maxHeight = '100%';
  }
  return style;
}
