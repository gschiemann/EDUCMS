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
import { clampGroupDelta } from './drag-math';
import type { CanvasSize } from './rotated-bounds';

export interface NudgeZone { x: number; y: number; width: number; height: number; locked?: boolean; defaultConfig?: unknown }

/**
 * 2026-12-13 (owner-reported bug) — with the template's size (`canvas`, any
 * width/height with its aspect) a rotated member limits the block by its
 * VISIBLE corners too, the same rule as the mouse drag (drag-math.ts
 * clampGroupDelta). Without it, the stored boxes alone (the old answer).
 */
export function groupNudgeDelta(
  zones: readonly NudgeZone[],
  dx: number,
  dy: number,
  canvas?: CanvasSize | null,
): { dx: number; dy: number } | null {
  const d = clampGroupDelta(zones, dx, dy, canvas);
  if (Math.abs(d.dx) < 1e-9 && Math.abs(d.dy) < 1e-9) return null;
  return d;
}
