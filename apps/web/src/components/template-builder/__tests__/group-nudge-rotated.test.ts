/**
 * Arrow-key nudge of a selection with a rotated member (owner-reported bug,
 * 2026-12-13): the block must stop when a member's VISIBLE (rotated) corner
 * reaches the canvas edge, every member moving by the same delta — the same
 * rule as the mouse drag (drag-math.ts).
 */
import { groupNudgeDelta } from '../group-nudge';

const SCREEN = { width: 1920, height: 1080 };

/** Visible right edge of a zone rotated `deg` on a 16:9 canvas. */
function visibleRight(z: { x: number; width: number; height: number }, deg: number) {
  const a = deg * Math.PI / 180;
  const wPx = z.width / 100 * SCREEN.width; const hPx = z.height / 100 * SCREEN.height;
  const vw = (wPx * Math.abs(Math.cos(a)) + hPx * Math.abs(Math.sin(a))) / SCREEN.width * 100;
  return z.x + z.width / 2 + vw / 2;
}

describe('groupNudgeDelta — rotated members', () => {
  const a = { x: 47, y: 30, width: 15, height: 20 };
  const b = { x: 82, y: 30, width: 15, height: 20, defaultConfig: { _zoneRotation: 45 } };

  it('Shift+Right stops when the rotated member\'s visible corner reaches 100 %', () => {
    const d = groupNudgeDelta([a, b], 10, 0, SCREEN)!;
    expect(d).not.toBeNull();
    expect(visibleRight({ ...b, x: b.x + d.dx }, 45)).toBeCloseTo(100, 6);
    expect(d.dy).toBe(0);
  });

  it('unrotated members keep the old stored-box answer (50 / 85 after three Shift+Right)', () => {
    let zs = [a, { ...b, defaultConfig: {} }];
    for (let i = 0; i < 3; i++) {
      const d = groupNudgeDelta(zs, 10, 0, SCREEN);
      if (!d) break;
      zs = zs.map((z) => ({ ...z, x: z.x + d.dx }));
    }
    expect(zs[0].x).toBeCloseTo(50, 6);
    expect(zs[1].x).toBeCloseTo(85, 6);
  });

  it('without a canvas size it falls back to the stored boxes', () => {
    expect(groupNudgeDelta([a, b], 10, 0)).toEqual({ dx: 3, dy: 0 });
  });
});
