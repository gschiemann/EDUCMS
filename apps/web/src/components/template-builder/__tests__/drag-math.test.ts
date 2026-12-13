/**
 * drag-math — the pure math of moving a selection (owner-reported bugs,
 * 2026-12-13). Component-level coverage: canvas-drag-precision.test.tsx.
 */
import {
  clampGroupDelta, dragThresholdCrossed, groupMoveDelta, pointerDeltaPct, selectionVisibleBounds,
} from '../drag-math';
import type { Zone } from '../types';

const CANVAS = { width: 1600, height: 900 };
const zone = (over: Partial<Zone>): Zone => ({
  id: 'z', templateId: 't', name: 'Zone', widgetType: 'IMAGE',
  x: 0, y: 0, width: 10, height: 10, zIndex: 1, sortOrder: 0, defaultConfig: {}, ...over,
} as unknown as Zone);

describe('dragThresholdCrossed', () => {
  it('needs MORE than 4 px on either axis', () => {
    expect(dragThresholdCrossed({ x: 0, y: 0 }, { x: 4, y: 4 })).toBe(false);
    expect(dragThresholdCrossed({ x: 0, y: 0 }, { x: 4.5, y: 0 })).toBe(true);
    expect(dragThresholdCrossed({ x: 0, y: 0 }, { x: 0, y: -5 })).toBe(true);
  });
});

describe('pointerDeltaPct', () => {
  it('is measured from the press, independent of intermediate events', () => {
    expect(pointerDeltaPct({ x: 100, y: 100 }, { x: 260, y: 190 }, CANVAS)).toEqual({ dx: 10, dy: 10 });
  });
  it('a zero-sized canvas moves nothing', () => {
    expect(pointerDeltaPct({ x: 0, y: 0 }, { x: 50, y: 50 }, { width: 0, height: 0 })).toEqual({ dx: 0, dy: 0 });
  });
});

describe('clampGroupDelta', () => {
  const a = zone({ id: 'a', x: 47, y: 30, width: 15, height: 20 });
  const b = zone({ id: 'b', x: 82, y: 30, width: 15, height: 20 });

  it('owner repro: +15 on the 47 / 82 pair becomes +3 for both', () => {
    expect(clampGroupDelta([a, b], 15, 0, CANVAS)).toEqual({ dx: 3, dy: 0 });
  });
  it('every edge and both axes at once', () => {
    expect(clampGroupDelta([a, b], -60, -60, CANVAS)).toEqual({ dx: -47, dy: -30 });
    expect(clampGroupDelta([a, b], 0, 70, CANVAS)).toEqual({ dx: 0, dy: 50 });
  });
  it('a rotated member is limited by its visible corner', () => {
    const r = zone({ ...b, defaultConfig: { _zoneRotation: 45 } });
    const d = clampGroupDelta([a, r], 15, 0, CANVAS);
    const vis = selectionVisibleBounds([{ ...a, x: a.x + d.dx }, { ...r, x: r.x + d.dx }], CANVAS)!;
    expect(vis.x + vis.width).toBeCloseTo(100, 9);
  });
  it('a member rotated so its visible box is NARROWER still keeps its stored box on the canvas', () => {
    const r = zone({ ...b, width: 15, height: 5, defaultConfig: { _zoneRotation: 90 } });
    const d = clampGroupDelta([a, r], 15, 0, CANVAS);
    expect(r.x + r.width + d.dx).toBeLessThanOrEqual(100 + 1e-9);
  });
  it('locked members neither move nor limit; all locked → no movement', () => {
    expect(clampGroupDelta([a, zone({ ...b, locked: true } as Partial<Zone>)], 15, 0, CANVAS)).toEqual({ dx: 15, dy: 0 });
    expect(clampGroupDelta([zone({ ...a, locked: true } as Partial<Zone>)], 15, 0, CANVAS)).toEqual({ dx: 0, dy: 0 });
  });
  it('a selection already past an edge is not yanked back', () => {
    const r = zone({ id: 'r', x: 85, y: 30, width: 15, height: 20, defaultConfig: { _zoneRotation: 45 } });
    expect(clampGroupDelta([r], 5, 0, CANVAS).dx).toBe(0);
    expect(clampGroupDelta([r], -5, 0, CANVAS).dx).toBe(-5);
  });
});

describe('groupMoveDelta — the selection snaps as one box', () => {
  const l = zone({ id: 'l', x: 17, y: 30, width: 13, height: 20 });
  const r = zone({ id: 'r', x: 60, y: 30, width: 15, height: 20 });
  const opts = { gridSize: 5, snapEnabled: true, snapGrid: false, canvas: CANVAS };

  it('0.7 points short of the right edge snaps the far edge flush, with the edge guide', () => {
    const d = groupMoveDelta([l, r], { dx: 24.3, dy: 0 }, [], opts);
    expect(r.x + r.width + d.dx).toBeCloseTo(100, 9);
    expect(d.lines.filter((x) => x.orientation === 'v')).toEqual([{ orientation: 'v', position: 100, kind: 'canvas' }]);
  });
  it('member order (which one is grabbed) does not matter', () => {
    expect(groupMoveDelta([r, l], { dx: 24.3, dy: 0 }, [], opts)).toEqual(groupMoveDelta([l, r], { dx: 24.3, dy: 0 }, [], opts));
  });
  it('snapping off: the raw delta, clamped', () => {
    expect(groupMoveDelta([l, r], { dx: 40, dy: 0 }, [], { ...opts, snapEnabled: false })).toEqual({ dx: 25, dy: 0, lines: [] });
  });
  it('a guide the clamp overrode is not shown', () => {
    // A neighbour edge at 100.8 % is the nearest target and would pull the
    // far edge past the canvas.
    const off = zone({ id: 'o', x: 100.8, y: 0, width: 0.5, height: 5 });
    const d = groupMoveDelta([l, r], { dx: 25.5, dy: 0 }, [off], opts);
    expect(d.dx).toBeCloseTo(25, 9);
    expect(d.lines.filter((x) => x.orientation === 'v')).toEqual([]);
  });
});
