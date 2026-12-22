/**
 * resize-math — the size floor and the canvas limit for every resize
 * gesture (2026-12-13).
 *
 * THE MINIMUM. A media zone (IMAGE, VIDEO, LOGO) may be as small as 0.1 % of
 * the canvas on either axis; every other zone 3 % (`MIN_ZONE_SIZE`). A thin
 * banner or a small logo keeps its source proportions only if the floor is
 * tiny — the generic 3 % on each axis independently stretched its frame.
 * Owner-reported bug: a two-pixel drag on a 1 %-high banner jumped it to 3 %,
 * and typing 12 in Height (px) on a 1080 px design came back as 32, because
 * the side handles and the numeric fields used 3 % while the store, corner
 * drags and the rotated path used 0.1 %. Every one of them now reads
 * `minZoneSize` (percent) or `minZoneSizePx` (design pixels).
 *
 * THE CANVAS LIMIT. Owner-reported bug: dragging a resize handle past the
 * canvas edge moved the OPPOSITE edge (left edge 60 → 55; with Alt the
 * centre 77.5 → 72.5). The handle proposed the new size and the store's
 * bounds clamp then slid the whole frame back onto the canvas.
 * `limitDrag` limits the pointer travel BEFORE the size is applied, so the
 * anchored edge (or, with Alt, the centre) never moves and a proportional
 * drag keeps its aspect ratio.
 *
 * Pure: no React, no store.
 */
import { MIN_ZONE_SIZE } from './constants';

interface Box { x: number; y: number; width: number; height: number }

/** Media zones may be this small (template percent, either axis). */
export const MEDIA_MIN_SIZE = 0.1;
const MEDIA_TYPES = new Set(['IMAGE', 'VIDEO', 'LOGO']);

/** The smallest width or height (template percent) a zone of this type may have. */
export function minZoneSize(widgetType: string | undefined | null): number {
  return MEDIA_TYPES.has(String(widgetType || '').toUpperCase()) ? MEDIA_MIN_SIZE : MIN_ZONE_SIZE;
}

/** The same floor in design pixels along an axis of `designPx` (at least 1 px). */
export function minZoneSizePx(widgetType: string | undefined | null, designPx: number): number {
  return Math.max(1, Math.round((minZoneSize(widgetType) / 100) * (Number(designPx) || 0)));
}

const EPS = 1e-9;

/** True when a stored box sits inside the canvas (the API's rule). */
export function fitsCanvas(b: Box): boolean {
  return b.x >= -EPS && b.y >= -EPS && b.x + b.width <= 100 + EPS && b.y + b.height <= 100 + EPS;
}

/** Largest t in [0, 1] with ok(t) true, assuming ok is true at 0 and monotone. */
function maxT(ok: (t: number) => boolean): number {
  if (ok(1)) return 1;
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (ok(mid)) lo = mid; else hi = mid;
  }
  return lo;
}

/**
 * Limit a resize drag of (dx, dy) so every box `propose` returns for it stays
 * on the canvas. Each axis is limited on its own first (a corner drag that
 * runs out of room on the right still grows downwards), then together.
 * If the boxes are off the canvas before the drag even starts (an old
 * design), the drag is returned unchanged — the limit never makes it worse,
 * and never traps a zone.
 */
export function limitDrag(dx: number, dy: number, propose: (dx: number, dy: number) => Box[]): { dx: number; dy: number } {
  const ok = (a: number, b: number) => propose(a, b).every(fitsCanvas);
  if (ok(dx, dy)) return { dx, dy };
  if (!ok(0, 0)) return { dx, dy };
  const a = dx * maxT((t) => ok(t * dx, 0));
  const b = dy * maxT((t) => ok(0, t * dy));
  if (ok(a, b)) return { dx: a, dy: b };
  const t = maxT((k) => ok(k * a, k * b));
  return { dx: a * t, dy: b * t };
}

/**
 * The plain per-edge resize of `orig` by (dx, dy) on `handle`, never smaller
 * than `minimum`: the dragged edge moves, the opposite edge stays.
 */
export function edgeResize(orig: Box, handle: string, dx: number, dy: number, minimum: number): Box {
  let { x, y, width, height } = orig;
  if (handle.includes('e')) width = Math.max(minimum, orig.width + dx);
  if (handle.includes('s')) height = Math.max(minimum, orig.height + dy);
  if (handle.includes('w')) { const d = Math.min(dx, orig.width - minimum); x = orig.x + d; width = orig.width - d; }
  if (handle.includes('n')) { const d = Math.min(dy, orig.height - minimum); y = orig.y + d; height = orig.height - d; }
  return { x, y, width, height };
}

/**
 * Snapping never inflates a frame past what the operator dragged to just to
 * meet the snap engine's own 3 % floor (snap-engine.ts): on an axis where
 * the proposal is under 3 % and the snapped size is the 3 % floor, the
 * unsnapped geometry wins.
 */
export function snapRespectsMinimum(proposed: Box, snapped: Box): Box {
  const floorHit = (p: number, s: number) => p < MIN_ZONE_SIZE - EPS && s > p + EPS && s <= MIN_ZONE_SIZE + EPS;
  const keepX = floorHit(proposed.width, snapped.width);
  const keepY = floorHit(proposed.height, snapped.height);
  if (!keepX && !keepY) return snapped;
  return {
    x: keepX ? proposed.x : snapped.x,
    width: keepX ? proposed.width : snapped.width,
    y: keepY ? proposed.y : snapped.y,
    height: keepY ? proposed.height : snapped.height,
  };
}
