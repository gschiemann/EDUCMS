/**
 * drag-math — how a selection moves with the mouse or the arrow keys
 * (owner-reported bugs, 2026-12-13). Pure functions; BuilderCanvas and
 * BuilderShell only feed them pointer positions and zones.
 *
 * 1. One shared delta for the whole selection. The drag used to add the raw
 *    pointer movement to every selected zone and let the store clamp each
 *    zone to the canvas on its own, so at an edge the zone that hit the wall
 *    stopped while the others kept going and the spacing collapsed (two
 *    15 %-wide photos 20 points apart ended 8 points apart, and saved that
 *    way). `clampGroupDelta` limits the ONE delta so the selection's union
 *    stays on the canvas — both its visible (rotated) bounds and its stored
 *    boxes, because the store and the API refuse a stored box past 0–100 and
 *    would otherwise re-clamp one member on its own.
 *
 * 2. The drag is measured from the PRESS. Once the 4 px threshold is crossed
 *    the origin stays where the button went down (the threshold event used to
 *    become the origin, dropping that first movement — a one-event 160 px
 *    drag moved nothing, a two-event one 80 px).
 *
 * 3. A group snaps its visible union, not the grabbed member, so which member
 *    is under the pointer never changes where the selection lands.
 */
import type { SnapLine, Zone } from './types';
import { rotatedBounds, zoneRotationDeg, type Box, type CanvasSize } from './rotated-bounds';
import { snapMove } from './snap-engine';

export interface DragZone { x: number; y: number; width: number; height: number; locked?: boolean; defaultConfig?: unknown }

/** The press must travel MORE than this many CSS px before it is a drag. */
export const DRAG_THRESHOLD_PX = 4;

export function dragThresholdCrossed(origin: { x: number; y: number }, pointer: { x: number; y: number }): boolean {
  return Math.abs(pointer.x - origin.x) > DRAG_THRESHOLD_PX || Math.abs(pointer.y - origin.y) > DRAG_THRESHOLD_PX;
}

/** Pointer travel from the press, in canvas percentages. */
export function pointerDeltaPct(
  origin: { x: number; y: number },
  pointer: { x: number; y: number },
  rect: { width: number; height: number },
): { dx: number; dy: number } {
  if (!(rect.width > 0) || !(rect.height > 0)) return { dx: 0, dy: 0 };
  return { dx: ((pointer.x - origin.x) / rect.width) * 100, dy: ((pointer.y - origin.y) / rect.height) * 100 };
}

function union(boxes: Box[]): Box {
  let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity;
  for (const x of boxes) {
    l = Math.min(l, x.x); t = Math.min(t, x.y);
    r = Math.max(r, x.x + x.width); b = Math.max(b, x.y + x.height);
  }
  return { x: l, y: t, width: r - l, height: b - t };
}

/** The visible footprint of one zone: its rotated bounds when a canvas size is known. */
export function visibleFootprint(zone: DragZone, canvas?: CanvasSize | null): Box {
  return rotatedBounds(zone, zoneRotationDeg(zone), canvas ?? null);
}

/** The union of the movable members' visible footprints (null when none can move). */
export function selectionVisibleBounds(zones: readonly DragZone[], canvas?: CanvasSize | null): Box | null {
  const movable = zones.filter((z) => !z.locked);
  return movable.length ? union(movable.map((z) => visibleFootprint(z, canvas))) : null;
}

/**
 * Clamp ONE delta so every movable member moves by it and the selection stays
 * on the canvas: the union of the visible footprints keeps inside 0–100, and
 * so does the union of the stored boxes (what the store and the API check) —
 * one union over both. The room on each side is never negative: a selection
 * already past an edge is not yanked back, it just cannot move further out.
 */
export function clampGroupDelta(
  zones: readonly DragZone[],
  dx: number,
  dy: number,
  canvas?: CanvasSize | null,
): { dx: number; dy: number } {
  const movable = zones.filter((z) => !z.locked);
  if (!movable.length) return { dx: 0, dy: 0 };
  const u = union(movable.flatMap((z) => [z, visibleFootprint(z, canvas)]));
  const clamp = (d: number, lo: number, hi: number) =>
    d < 0 ? Math.max(d, -Math.max(0, lo)) : Math.min(d, Math.max(0, 100 - hi));
  return { dx: clamp(dx, u.x, u.x + u.width), dy: clamp(dy, u.y, u.y + u.height) };
}

/** Snap settings plus the on-screen canvas rect (or any size with the template's aspect). */
export interface GroupMoveOpts { gridSize: number; snapEnabled: boolean; snapGrid: boolean; canvas: CanvasSize }

/**
 * The delta for a mouse move of the selection `members` (their geometry at
 * the press) when the pointer has travelled `raw` (canvas %). The selection's
 * visible union is the ONE snap candidate, so the result does not depend on
 * which member was grabbed; then the delta is clamped as a block, and a guide
 * the clamp overrode is not shown.
 */
export function groupMoveDelta(
  members: readonly (DragZone & Partial<Pick<Zone, 'id'>>)[],
  raw: { dx: number; dy: number },
  others: Zone[],
  opts: GroupMoveOpts,
): { dx: number; dy: number; lines: SnapLine[] } {
  const box = selectionVisibleBounds(members, opts.canvas);
  if (!box) return { dx: 0, dy: 0, lines: [] };
  const s = snapMove({ ...box, x: box.x + raw.dx, y: box.y + raw.dy }, others, opts);
  const sx = s.x - box.x, sy = s.y - box.y;
  const d = clampGroupDelta(members, sx, sy, opts.canvas);
  return { ...d, lines: s.lines.filter((l) => (l.orientation === 'v' ? d.dx === sx : d.dy === sy)) };
}
