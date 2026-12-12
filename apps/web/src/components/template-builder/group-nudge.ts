/**
 * Arrow-key nudge of a multi-selection (owner-reported bug, 2026-12-12).
 *
 * Nudging used to add the step to every selected zone and let the store clamp
 * each one to the canvas on its own. At the edge the zone that hit the wall
 * stopped while the others kept moving, so the group's spacing collapsed: two
 * 15 %-wide widgets at x 50 % and 85 %, Shift+Right ×3 → 80 % and 85 %.
 *
 * The selection now moves as one block: one common delta, clamped so the
 * group's collective bounds stay on the canvas (0–100 on each axis). Locked
 * zones do not move (the store drops geometry for them), so they do not limit
 * the block either. The clamp uses the stored box — the same box the store's
 * own clamp uses — so the store never re-clamps a zone this delta moved.
 *
 * Returns null when nothing would move (every member locked, or the block is
 * already against the wall in the nudge direction), so the caller spends no
 * undo step on a no-op.
 */
export interface NudgeZone { x: number; y: number; width: number; height: number; locked?: boolean }

export function groupNudgeDelta(zones: readonly NudgeZone[], dx: number, dy: number): { dx: number; dy: number } | null {
  const movable = zones.filter((z) => !z.locked);
  if (movable.length === 0) return null;
  const left = Math.min(...movable.map((z) => z.x));
  const top = Math.min(...movable.map((z) => z.y));
  const right = Math.max(...movable.map((z) => z.x + z.width));
  const bottom = Math.max(...movable.map((z) => z.y + z.height));
  // The room on each side; never negative (a zone already past an edge must
  // not be yanked back by a nudge in the other direction).
  const clamp = (d: number, before: number, after: number) =>
    d < 0 ? Math.max(d, -Math.max(0, before)) : Math.min(d, Math.max(0, after));
  const cdx = clamp(dx, left, 100 - right);
  const cdy = clamp(dy, top, 100 - bottom);
  if (Math.abs(cdx) < 1e-9 && Math.abs(cdy) < 1e-9) return null;
  return { dx: cdx, dy: cdy };
}
