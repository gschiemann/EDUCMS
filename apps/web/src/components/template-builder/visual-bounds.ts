/**
 * visual-bounds — align, fit and group-scale a zone by what is on the glass
 * (2026-12-13).
 *
 * A zone's rotation (`defaultConfig._zoneRotation`) is drawn as
 * `transform: rotate(deg)` about its centre — in the builder, in Preview and on
 * the player alike — so on screen a rotated zone covers its ROTATED BOUNDS
 * (rotated-bounds.ts), not its stored x / y / width / height. Owner-reported
 * bugs fixed through this module:
 *
 *   - Align right on a 45° photo pushed it 162 design px off the screen, and on
 *     a 90° frame left a gap: the single-object align buttons placed the
 *     STORED box at the edge. `alignZone` / `alignSelection` place the visible
 *     footprint, through ONE function, `alignInFrame`.
 *   - Review's off-screen check clamped the stored box and missed the clipped
 *     corner of a rotated photo. `canvasOverflow` / `fitIntoCanvas` measure
 *     and fix the visible footprint.
 *   - A horizontal group resize changed the height of a selection with a
 *     member rotated 90°: the group frame measured rotated footprints but
 *     scaled stored widths. `scaleZoneInVisualBox` scales the footprint.
 *
 * The hard rule every result keeps: a STORED box stays inside 0..100 on both
 * axes. The API refuses anything else (`validateZoneBounds`,
 * TEMPLATE_ZONE_OVERFLOWS_CANVAS) and the store clamps to it. Where the
 * visible footprint is SMALLER than the stored box on an axis (a wide frame
 * turned 90°), the footprint cannot reach that edge of the canvas: the
 * result is the nearest legal position, and `alignInFrame` reports `flush:
 * false`. That residual gap needs an API decision (accept a stored box past
 * the canvas when its rotated footprint fits); it is documented in
 * docs/handoffs/2026-12-13-canvas-rotate-resize.md.
 *
 * Pure: no React, no store. All geometry is in template percentages
 * (0–100 per axis); `canvas` is any width/height pair with the design's
 * aspect (the design's pixels, or the on-screen canvas rect).
 */
import { rotatedBounds, visualBox, visualOffset, zoneRotationDeg, type Box, type CanvasSize } from './rotated-bounds';

export { rotatedBounds, visualBox, visualOffset, zoneRotationDeg };
export type { Box, CanvasSize };

export type AlignMode = 'left' | 'centerX' | 'right' | 'top' | 'centerY' | 'bottom';

/** An axis-aligned target region in template percentages. */
export interface Frame { left: number; top: number; right: number; bottom: number }

export const CANVAS_FRAME: Frame = { left: 0, top: 0, right: 100, bottom: 100 };

type GeoZone = Box & { defaultConfig?: unknown };

/** The stored x (or y) that keeps a stored box of `size` on the canvas. */
function legal(pos: number, size: number): number {
  return Math.max(0, Math.min(Math.max(0, 100 - size), pos));
}

/**
 * THE align function. Lines the zone's visible footprint up against `frame`
 * (`mode` picks the edge or centre) and returns the STORED coordinate to
 * write, held to the canvas (see the module doc). `flush` is false when the
 * canvas rule kept the footprint from reaching the requested line.
 */
export function alignInFrame(
  zone: GeoZone,
  mode: AlignMode,
  frame: Frame,
  canvas: CanvasSize | undefined | null,
): { patch: { x: number } | { y: number }; flush: boolean } {
  const v = visualBox(zone, canvas);
  const horizontal = mode === 'left' || mode === 'centerX' || mode === 'right';
  const offset = horizontal ? v.x - zone.x : v.y - zone.y;
  let target: number;
  switch (mode) {
    case 'left': target = frame.left; break;
    case 'centerX': target = (frame.left + frame.right) / 2 - v.width / 2; break;
    case 'right': target = frame.right - v.width; break;
    case 'top': target = frame.top; break;
    case 'centerY': target = (frame.top + frame.bottom) / 2 - v.height / 2; break;
    default: target = frame.bottom - v.height; break;
  }
  const wanted = target - offset;
  const stored = legal(wanted, horizontal ? zone.width : zone.height);
  const flush = Math.abs(stored - wanted) < 1e-6;
  return { patch: horizontal ? { x: stored } : { y: stored }, flush };
}

/**
 * Properties → Position & size → Align left / Center horz / Align right /
 * Align top / Center vert / Align bottom: the zone against the whole canvas.
 * Takes the design meta so the call site stays one short expression.
 */
export function alignZone(
  zone: GeoZone,
  mode: AlignMode,
  meta: { screenWidth: number; screenHeight: number },
): { x: number } | { y: number } {
  return alignInFrame(zone, mode, CANVAS_FRAME, { width: meta.screenWidth, height: meta.screenHeight }).patch;
}

/**
 * The multi-selection align row: every zone's footprint against the
 * selection's combined footprint, through the same `alignInFrame`. Returns
 * the stored x or y per zone id. Unrotated zones get the plain edge maths.
 */
export function alignSelection<Z extends GeoZone & { id: string }>(
  zones: readonly Z[],
  mode: AlignMode,
  canvas: CanvasSize | undefined | null,
): Record<string, { x: number } | { y: number }> {
  const out: Record<string, { x: number } | { y: number }> = {};
  if (zones.length === 0) return out;
  const vis = zones.map((z) => visualBox(z, canvas));
  const frame: Frame = {
    left: Math.min(...vis.map((v) => v.x)),
    right: Math.max(...vis.map((v) => v.x + v.width)),
    top: Math.min(...vis.map((v) => v.y)),
    bottom: Math.max(...vis.map((v) => v.y + v.height)),
  };
  for (const z of zones) out[z.id] = alignInFrame(z, mode, frame, canvas).patch;
  return out;
}

export type CanvasEdge = 'left' | 'right' | 'top' | 'bottom';

/**
 * How far the zone's visible footprint runs past each canvas edge, in
 * template percent and in DESIGN pixels (`design` = the design's own
 * resolution). Zero on an edge it does not cross.
 */
export function canvasOverflow(
  zone: GeoZone,
  design: CanvasSize,
): Record<CanvasEdge, { pct: number; px: number }> {
  const v = visualBox(zone, design);
  const left = Math.max(0, -v.x);
  const right = Math.max(0, v.x + v.width - 100);
  const top = Math.max(0, -v.y);
  const bottom = Math.max(0, v.y + v.height - 100);
  return {
    left: { pct: left, px: (left / 100) * design.width },
    right: { pct: right, px: (right / 100) * design.width },
    top: { pct: top, px: (top / 100) * design.height },
    bottom: { pct: bottom, px: (bottom / 100) * design.height },
  };
}

/**
 * Stored geometry that brings the visible footprint fully onto the canvas,
 * moving it as little as possible and keeping its size where that fits.
 * When it cannot fit as it is (the footprint, or the stored box, is larger
 * than the canvas on an axis), the zone is scaled DOWN uniformly about its
 * centre — its proportions and rotation are kept — just enough to fit, never
 * below `minSize` on either side. Unrotated zones: see suggestions.ts, which
 * keeps its original clamp for them.
 */
export function fitIntoCanvas(zone: GeoZone, design: CanvasSize, minSize = 0): Box {
  const deg = zoneRotationDeg(zone);
  const w0 = zone.width, h0 = zone.height;
  const cx = zone.x + w0 / 2, cy = zone.y + h0 / 2;
  const at = (k: number): Box => ({ x: cx - (w0 * k) / 2, y: cy - (h0 * k) / 2, width: w0 * k, height: h0 * k });
  const unit = rotatedBounds(at(1), deg, design);
  // Footprint and stored box both scale linearly with k (rotation fixed).
  const needX = Math.max(unit.width, w0);
  const needY = Math.max(unit.height, h0);
  let k = Math.min(1, needX > 0 ? 100 / needX : 1, needY > 0 ? 100 / needY : 1);
  const kMin = Math.max(w0 > 0 ? minSize / w0 : 0, h0 > 0 ? minSize / h0 : 0);
  if (k < kMin) k = Math.min(1, kMin);
  const box = at(k);
  const v = rotatedBounds(box, deg, design);
  const offX = v.x - box.x, offY = v.y - box.y;
  // Stored x keeps the footprint in [0, 100] AND the stored box in [0, 100].
  const place = (pos: number, off: number, visSize: number, size: number) => {
    const lo = Math.max(-off, 0);
    const hi = Math.min(100 - visSize - off, 100 - size);
    if (hi < lo) return Math.max(0, Math.min(100 - size, pos));
    return Math.max(lo, Math.min(hi, pos));
  };
  return {
    x: place(box.x, offX, v.width, box.width),
    y: place(box.y, offY, v.height, box.height),
    width: box.width,
    height: box.height,
  };
}

/**
 * Group resize on the visible footprint. `origBox` / `newBox` are the
 * selection frame (the union of rotated footprints) before and after the
 * handle moved; the zone's footprint is scaled and moved with the frame, and
 * the stored geometry that draws that footprint is returned.
 *
 * Angles:
 *   - 0° / 180°: stored width and height scale with the frame (the classic
 *     `scaleZoneInBox`, byte-for-byte).
 *   - 90° / 270°: the footprint's width IS the stored height turned on its
 *     side, so a horizontal drag changes the stored height and a vertical
 *     drag the stored width (converted between the axes in pixels). The
 *     footprint's top and bottom stay where they were on a horizontal drag.
 *   - Any other angle θ: the stored size (w, h) that gives the scaled
 *     footprint is solved exactly — [|cos θ| |sin θ|; |sin θ| |cos θ|]·[w h] =
 *     [W′ H′] in pixels — when that system is well conditioned
 *     (|cos 2θ| ≥ 0.2, i.e. within about 39° of an axis) and its answer is
 *     positive. Otherwise (near 45°, where a footprint's width and height
 *     cannot change independently) the zone keeps its size and only its
 *     centre moves with the frame.
 * Never below `minSize` per side.
 */
export function scaleZoneInVisualBox(
  zone: GeoZone,
  origBox: Box,
  newBox: Box,
  canvas: CanvasSize,
  minSize = 0,
): Box {
  const sx = origBox.width > 0 ? newBox.width / origBox.width : 1;
  const sy = origBox.height > 0 ? newBox.height / origBox.height : 1;
  const deg = zoneRotationDeg(zone);
  const a = (deg * Math.PI) / 180;
  const c = Math.abs(Math.cos(a));
  const s = Math.abs(Math.sin(a));
  if (!deg || s < 1e-9 || !(canvas.width > 0 && canvas.height > 0)) {
    return {
      x: newBox.x + (zone.x - origBox.x) * sx,
      y: newBox.y + (zone.y - origBox.y) * sy,
      width: Math.max(minSize, zone.width * sx),
      height: Math.max(minSize, zone.height * sy),
    };
  }
  const v = visualBox(zone, canvas);
  const tx = newBox.x + (v.x - origBox.x) * sx;
  const ty = newBox.y + (v.y - origBox.y) * sy;
  const tW = (v.width * sx / 100) * canvas.width; // target footprint, px
  const tH = (v.height * sy / 100) * canvas.height;
  const cx = tx + (v.width * sx) / 2;
  const cy = ty + (v.height * sy) / 2;
  let wPx: number;
  let hPx: number;
  if (c < 1e-9) {
    wPx = tH;
    hPx = tW;
  } else {
    const det = c * c - s * s;
    const w = (c * tW - s * tH) / det;
    const h = (c * tH - s * tW) / det;
    if (Math.abs(det) >= 0.2 && w > 0 && h > 0) { wPx = w; hPx = h; }
    else { wPx = (zone.width / 100) * canvas.width; hPx = (zone.height / 100) * canvas.height; }
  }
  const width = Math.max(minSize, (wPx / canvas.width) * 100);
  const height = Math.max(minSize, (hPx / canvas.height) * 100);
  return { x: cx - width / 2, y: cy - height / 2, width, height };
}
