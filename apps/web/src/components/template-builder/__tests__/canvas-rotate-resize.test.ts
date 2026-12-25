/**
 * Rotated objects and resizing — the pure math (owner-reported bugs,
 * 2026-12-13). Browser coverage: tests/e2e/builder-rotate-resize.spec.ts.
 *
 *   1. Align uses the visible rotated footprint (visual-bounds.ts).
 *   2. Review's off-screen check measures the rotated footprint (suggestions.ts).
 *   3. A resize is limited against the canvas before it is applied, so the
 *      opposite edge / the centre never moves (resize-math.ts).
 *   4. One minimum for media: 0.1 % (resize-math.ts).
 *   5. Group resize scales footprints, so a rotated member keeps the frame's
 *      top and bottom on a horizontal drag (visual-bounds.ts).
 */
import { alignInFrame, alignSelection, alignZone, canvasOverflow, fitIntoCanvas, scaleZoneInVisualBox, CANVAS_FRAME, type AlignMode } from '../visual-bounds';
import { visualBox } from '../rotated-bounds';
import { edgeResize, fitsCanvas, limitDrag, minZoneSize, minZoneSizePx, snapRespectsMinimum, MEDIA_MIN_SIZE } from '../resize-math';
import { computeSuggestions } from '../suggestions';
import { resizeWithModifiers, scaleZoneInBox, boundingBoxOf } from '../BuilderCanvas';
import type { Zone } from '../types';

const LAND = { width: 1920, height: 1080 };
const PORT = { width: 1080, height: 1920 };
const META_LAND = { screenWidth: 1920, screenHeight: 1080 };

function zone(over: Partial<Zone> & { rotation?: number }): Zone {
  const { rotation, ...rest } = over;
  return {
    id: 'z', name: 'Zone', widgetType: 'IMAGE', x: 0, y: 0, width: 10, height: 10, zIndex: 1, sortOrder: 0,
    defaultConfig: rotation ? { _zoneRotation: rotation } : {},
    ...rest,
  } as Zone;
}
const withPatch = (z: Zone, p: { x: number } | { y: number }) => ({ ...z, ...p });

describe('owner-reported bug 1 — align uses the visible rotated footprint', () => {
  it('Align right on a 45° 24%×60% photo (1920×1080) puts its visible right edge on the screen edge', () => {
    const z = zone({ x: 20, y: 20, width: 24, height: 60, rotation: 45 });
    const p = alignZone(z, 'right', META_LAND) as { x: number };
    const v = visualBox(withPatch(z, p), LAND);
    expect((v.x + v.width) / 100 * 1920).toBeCloseTo(1920, 6);
    expect(p.x).toBeCloseTo(67.6, 1); // the old button wrote 76: 162 design px off-screen
  });

  it('the unrotated control is unchanged: x = 100 − width', () => {
    const z = zone({ x: 20, y: 20, width: 24, height: 60 });
    expect(alignZone(z, 'right', META_LAND)).toEqual({ x: 76 });
    expect(alignZone(z, 'left', META_LAND)).toEqual({ x: 0 });
    expect(alignZone(z, 'centerY', META_LAND)).toEqual({ y: 20 });
  });

  it('a 90° 40%×20% frame cannot reach the right edge without its stored box leaving the canvas: nearest legal x, flush = false', () => {
    const z = zone({ x: 20, y: 20, width: 40, height: 20, rotation: 90 });
    const r = alignInFrame(z, 'right', CANVAS_FRAME, LAND);
    expect(r.patch).toEqual({ x: 60 });
    expect(r.flush).toBe(false);
    const v = visualBox(withPatch(z, r.patch), LAND);
    expect(v.x + v.width).toBeLessThanOrEqual(100 + 1e-9); // never off-screen
  });

  const modes: AlignMode[] = ['left', 'centerX', 'right', 'top', 'centerY', 'bottom'];
  for (const [label, canvas] of [['landscape', LAND], ['portrait', PORT]] as const) {
    for (const deg of [0, 45, 90]) {
      for (const mode of modes) {
        it(`${mode} at ${deg}° on a ${label} canvas: footprint on the canvas, flush when reachable`, () => {
          const z = zone({ x: 30, y: 30, width: 24, height: 20, rotation: deg });
          const meta = { screenWidth: canvas.width, screenHeight: canvas.height };
          const r = alignInFrame(z, mode, CANVAS_FRAME, canvas);
          expect(r.patch).toEqual(alignZone(z, mode, meta));
          const moved = withPatch(z, r.patch);
          const v = visualBox(moved, canvas);
          expect(fitsCanvas(moved)).toBe(true);
          const horizontal = mode === 'left' || mode === 'centerX' || mode === 'right';
          const reachable = horizontal ? v.width >= z.width - 1e-9 : v.height >= z.height - 1e-9;
          if (reachable) {
            expect(r.flush).toBe(true);
            if (mode === 'left') expect(v.x).toBeCloseTo(0, 9);
            if (mode === 'right') expect(v.x + v.width).toBeCloseTo(100, 9);
            if (mode === 'top') expect(v.y).toBeCloseTo(0, 9);
            if (mode === 'bottom') expect(v.y + v.height).toBeCloseTo(100, 9);
          }
          if (mode === 'centerX') expect(v.x + v.width / 2).toBeCloseTo(50, 9);
          if (mode === 'centerY') expect(v.y + v.height / 2).toBeCloseTo(50, 9);
        });
      }
    }
  }

  it('multi-select align shares the same function (right edge of the combined footprint)', () => {
    const a = zone({ id: 'a', x: 10, y: 10, width: 20, height: 20 });
    const b = zone({ id: 'b', x: 50, y: 30, width: 24, height: 20, rotation: 45 });
    const map = alignSelection([a, b], 'right', LAND);
    const vb = visualBox(b, LAND);
    const right = vb.x + vb.width;
    expect((map.a as { x: number }).x + 20).toBeCloseTo(right, 9);
    expect(visualBox(withPatch(b, map.b), LAND).x + vb.width).toBeCloseTo(right, 9);
  });
});

describe('owner-reported bug 2 — Review sees the clipped corner of a rotated photo', () => {
  const run = (zones: Zone[], screenWidth = 1920, screenHeight = 1080) =>
    computeSuggestions({ zones, screenWidth, screenHeight, isTouchEnabled: false });

  it('the 45° photo the old Align right left at x=76 is flagged on the right edge, by 162 design px', () => {
    const out = run([zone({ id: 'p', name: 'Tilted photo', x: 76, y: 20, width: 24, height: 60, rotation: 45 })]);
    const hit = out.find((s) => s.id === 'offscreen:p');
    expect(hit).toBeDefined();
    expect(hit!.i18n?.values.edge).toBe('right');
    expect(hit!.i18n?.values.px).toBe(162);
    expect(hit!.detail).toMatch(/right edge.*162 px/);
  });

  it('manual positioning counts too: a 30° frame dragged against the top-left is flagged on both edges', () => {
    const out = run([zone({ id: 'p', name: 'Badge', x: 1, y: 1, width: 20, height: 20, rotation: 30 })]);
    const hit = out.find((s) => s.id === 'offscreen:p')!;
    expect(hit).toBeDefined();
    expect(['left', 'top']).toContain(hit.i18n?.values.edge);
    expect(['left', 'top']).toContain(hit.i18n?.values.edge2);
  });

  it('the fix moves it fully into frame and keeps its size', () => {
    const z = zone({ id: 'p', name: 'Tilted photo', x: 76, y: 20, width: 24, height: 60, rotation: 45 });
    const hit = run([z]).find((s) => s.id === 'offscreen:p')!;
    const fixed = { ...z, ...hit.fix!.patch };
    const o = canvasOverflow(fixed, LAND);
    for (const e of ['left', 'right', 'top', 'bottom'] as const) expect(o[e].px).toBeLessThan(0.5);
    expect(fitsCanvas(fixed)).toBe(true);
    expect(fixed.width).toBeCloseTo(24, 6);
    expect(fixed.height).toBeCloseTo(60, 6);
    // and Review is then quiet about it
    expect(run([fixed]).find((s) => s.id === 'offscreen:p')).toBeUndefined();
  });

  it('a rotated photo bigger than the screen is scaled down uniformly to fit (proportions kept)', () => {
    const z = zone({ id: 'p', x: 10, y: 0, width: 80, height: 100, rotation: 45 });
    const f = fitIntoCanvas(z, LAND, MEDIA_MIN_SIZE);
    const o = canvasOverflow({ ...z, ...f }, LAND);
    for (const e of ['left', 'right', 'top', 'bottom'] as const) expect(o[e].pct).toBeLessThan(1e-6);
    expect(f.width / f.height).toBeCloseTo(80 / 100, 9);
  });

  it('an unrotated control that fits is not flagged; an unrotated off-screen zone keeps its old fix', () => {
    expect(run([zone({ id: 'c', x: 40, y: 40, width: 20, height: 20 })]).find((s) => s.id === 'offscreen:c')).toBeUndefined();
    const hit = run([zone({ id: 'u', x: 95, y: 10, width: 30, height: 20, widgetType: 'TEXT' })]).find((s) => s.id === 'offscreen:u')!;
    expect(hit.fix!.patch).toEqual({ x: 70, y: 10, width: 30, height: 20 });
    expect(hit.i18n?.values.edge).toBe('right');
  });

  it('a locked rotated photo is diagnosed without a fix, and says why', () => {
    const hit = run([zone({ id: 'l', x: 76, y: 20, width: 24, height: 60, rotation: 45, locked: true } as Partial<Zone>)]).find((s) => s.id === 'offscreen:l')!;
    expect(hit.fix).toBeUndefined();
    expect(hit.i18n?.values.locked).toBe('yes');
    expect(hit.detail).toMatch(/locked/i);
  });
});

describe('owner-reported bug 3 — resize is limited before it is applied', () => {
  const o = { x: 60, y: 30, width: 35, height: 20 };
  const fits = (b: { x: number; y: number; width: number; height: number }) => [b];

  it('right handle +10 %: the left edge stays at 60, the right edge stops at 100', () => {
    const lim = limitDrag(10, 0, (dx, dy) => fits(edgeResize(o, 'e', dx, dy, 0.1)));
    const r = edgeResize(o, 'e', lim.dx, lim.dy, 0.1);
    expect(r.x).toBe(60);
    expect(r.x + r.width).toBeCloseTo(100, 6);
  });

  it('lower-right corner on an image keeps its aspect ratio and its top-left', () => {
    const propose = (dx: number, dy: number) => fits(resizeWithModifiers(o, 'IMAGE', 'se', dx, dy, { shiftKey: false, altKey: false })!);
    const lim = limitDrag(10, 10, propose);
    const r = propose(lim.dx, lim.dy)[0];
    expect(r.x).toBeCloseTo(60, 9);
    expect(r.y).toBeCloseTo(30, 9);
    expect(r.width / r.height).toBeCloseTo(35 / 20, 6);
    expect(r.x + r.width).toBeCloseTo(100, 4);
  });

  it('Alt (from centre): the centre stays at 77.5', () => {
    const propose = (dx: number, dy: number) => fits(resizeWithModifiers(o, 'IMAGE', 'e', dx, dy, { shiftKey: false, altKey: true })!);
    const lim = limitDrag(10, 0, propose);
    const r = propose(lim.dx, lim.dy)[0];
    expect(r.x + r.width / 2).toBeCloseTo(77.5, 9);
    expect(r.x + r.width).toBeCloseTo(100, 4);
  });

  it('a corner drag that runs out of room on one axis still grows on the other', () => {
    const lim = limitDrag(10, 10, (dx, dy) => fits(edgeResize(o, 'se', dx, dy, 3)));
    const r = edgeResize(o, 'se', lim.dx, lim.dy, 3);
    expect(r.x + r.width).toBeCloseTo(100, 4);
    expect(r.height).toBeCloseTo(30, 6);
  });

  it('a zone already off the canvas (an old design) is not trapped: the drag passes unchanged', () => {
    const off = { x: 90, y: 30, width: 20, height: 20 };
    expect(limitDrag(-5, 0, (dx, dy) => fits(edgeResize(off, 'w', dx, dy, 3)))).toEqual({ dx: -5, dy: 0 });
  });
});

describe('owner-reported bug 4 — one documented minimum for media', () => {
  it('media 0.1 %, everything else 3 %', () => {
    expect(minZoneSize('IMAGE')).toBe(0.1);
    expect(minZoneSize('VIDEO')).toBe(0.1);
    expect(minZoneSize('LOGO')).toBe(0.1);
    expect(minZoneSize('TEXT')).toBe(3);
  });

  it('pixel fields: 1 px for media on a 1080 px axis (12 stays 12); 32 px for text, as before', () => {
    expect(minZoneSizePx('IMAGE', 1080)).toBe(1);
    expect(minZoneSizePx('TEXT', 1080)).toBe(32);
  });

  it('a two-pixel drag on a 1 %-high banner adds two pixels, never 3 %', () => {
    const banner = { x: 10, y: 30, width: 50, height: 1 };
    const twoPx = (2 / 540) * 100; // canvas drawn 540 px high
    const r = edgeResize(banner, 's', 0, twoPx, minZoneSize('IMAGE'));
    expect(r.height).toBeCloseTo(1 + twoPx, 9);
    expect(r.height).toBeLessThan(2);
  });

  it('the snap engine’s own 3 % floor never inflates a thin media frame', () => {
    const proposed = { x: 10, y: 30, width: 50, height: 1.4 };
    expect(snapRespectsMinimum(proposed, { ...proposed, height: 3 })).toEqual(proposed);
    const realSnap = { ...proposed, height: 5 };
    expect(snapRespectsMinimum(proposed, realSnap)).toEqual(realSnap);
  });

  it('corner drags use the same floor', () => {
    // Alt on a side handle: the width collapses towards the centre and stops at the media floor.
    const r = resizeWithModifiers({ x: 10, y: 30, width: 50, height: 1 }, 'IMAGE', 'e', -30, 0, { shiftKey: false, altKey: true })!;
    expect(r.width).toBeCloseTo(MEDIA_MIN_SIZE, 9);
  });
});

describe('owner-reported bug 5 — group resize scales footprints', () => {
  const groupAfter = (deg: number, dragPct: number) => {
    const a = zone({ id: 'a', x: 10, y: 35, width: 30, height: 30 });
    const b = zone({ id: 'b', x: 55, y: 35, width: 20, height: 30, rotation: deg });
    const box = boundingBoxOf([a, b], LAND);
    const nb = { ...box, width: box.width + dragPct };
    const out = [a, b].map((z) => ({ ...z, ...scaleZoneInVisualBox(z, box, nb, LAND) }));
    return { box, after: boundingBoxOf(out as Zone[], LAND), out };
  };

  for (const deg of [90, 270]) {
    it(`east handle +12 % with a member at ${deg}°: left, top and bottom stay; right moves by exactly 12 %`, () => {
      const { box, after } = groupAfter(deg, 12);
      expect(after.x).toBeCloseTo(box.x, 9);
      expect(after.y).toBeCloseTo(box.y, 9);
      expect(after.y + after.height).toBeCloseTo(box.y + box.height, 9);
      expect(after.x + after.width).toBeCloseTo(box.x + box.width + 12, 9);
    });
  }

  it('the 90° member’s stored HEIGHT grows (it is its visible width); its stored width is unchanged', () => {
    const { out } = groupAfter(90, 12);
    expect(out[1].width).toBeCloseTo(20, 9);
    expect(out[1].height).toBeGreaterThan(30);
  });

  it('unrotated members get exactly the classic scaleZoneInBox', () => {
    const z = zone({ x: 10, y: 35, width: 30, height: 30 });
    const box = { x: 10, y: 35, width: 65, height: 30 };
    const nb = { x: 10, y: 35, width: 77, height: 40 };
    expect(scaleZoneInVisualBox(z, box, nb, LAND)).toEqual(scaleZoneInBox(z, box, nb));
  });

  it('arbitrary angle (30°): the footprint is solved exactly', () => {
    const z = zone({ x: 30, y: 30, width: 20, height: 20, rotation: 30 });
    const box = visualBox(z, LAND);
    const nb = { ...box, width: box.width * 1.2 };
    const v = visualBox({ ...z, ...scaleZoneInVisualBox(z, box, nb, LAND) }, LAND);
    expect(v.width).toBeCloseTo(nb.width, 9);
    expect(v.height).toBeCloseTo(box.height, 9);
    expect(v.x).toBeCloseTo(box.x, 9);
  });

  it('near 45° (a footprint cannot widen without growing taller): the member keeps its size and only its centre moves', () => {
    const z = zone({ x: 50, y: 30, width: 10, height: 10, rotation: 45 });
    const box = { x: 0, y: 0, width: 80, height: 80 };
    const nb = { x: 0, y: 0, width: 100, height: 80 };
    const r = scaleZoneInVisualBox(z, box, nb, LAND);
    expect(r.width).toBeCloseTo(10, 9);
    expect(r.height).toBeCloseTo(10, 9);
    const v0 = visualBox(z, LAND);
    const v1 = visualBox({ ...z, ...r }, LAND);
    expect(v1.x + v1.width / 2).toBeCloseTo((v0.x + v0.width / 2) * 1.25, 9);
  });
});
