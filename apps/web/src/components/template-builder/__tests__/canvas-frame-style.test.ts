/**
 * "Zoom in" must actually enlarge the canvas (template-maker audit, 2026-09-13).
 * The frame kept `maxWidth/maxHeight: 100%` at every zoom, so 125 % / 150 % /
 * 200 % changed the label and nothing else. Mutation check: restore the
 * unconditional clamps and the zoom-in cases fail.
 */
import { canvasFrameStyle } from '../canvas-frame-style';

describe('canvasFrameStyle', () => {
  it('at the fit baseline the box fills the area and is clamped to it', () => {
    const s = canvasFrameStyle(16 / 9, 1);
    expect(s.width).toBe('100%');
    expect(s.maxWidth).toBe('100%');
    expect(s.maxHeight).toBe('100%');
    expect(s.aspectRatio).toBe(String(16 / 9));
  });

  it('zoomed OUT stays clamped (it always fits)', () => {
    const s = canvasFrameStyle(16 / 9, 0.5);
    expect(s.width).toBe('50%');
    expect(s.maxWidth).toBe('100%');
  });

  it('zoomed IN grows past the area — no clamps — and centres via auto margins so it scrolls', () => {
    const s = canvasFrameStyle(16 / 9, 1.5);
    expect(s.width).toBe('150%');
    expect(s.maxWidth).toBeUndefined();
    expect(s.maxHeight).toBeUndefined();
    expect(s.margin).toBe('auto');
    expect(s.flexShrink).toBe(0);   // a flex item with flex-shrink 1 would be squeezed back to 100%
  });

  it('portrait designs are height-driven', () => {
    const s = canvasFrameStyle(320 / 1080, 2);
    expect(s.height).toBe('200%');
    expect(s.width).toBeUndefined();
    expect(s.maxHeight).toBeUndefined();
  });

  // 2026-12-12 — flooring BOTH axes bent the aspect: 16:9 at an area 988.9 wide
  // drew 988×555 (true 555.75), and the board letterboxed itself by 3 design
  // pixels a side. One axis is floored; the other keeps the exact aspect.
  it('a measured fit keeps the exact aspect (one axis floored, the other derived)', () => {
    for (const [ar, area] of [
      [16 / 9, { width: 988.9, height: 700 }],
      [16 / 9, { width: 1400, height: 555.9 }],
      [9 / 16, { width: 480.7, height: 900 }],
      [9 / 16, { width: 800, height: 853.6 }],
    ] as const) {
      const s = canvasFrameStyle(ar, 1, area);
      const w = s.width as number; const h = s.height as number;
      expect(Math.abs(w / h - ar)).toBeLessThan(1e-9);
      expect(w).toBeLessThanOrEqual(area.width);
      expect(h).toBeLessThanOrEqual(area.height);
      expect(Number.isInteger(ar < 1 ? h : w)).toBe(true);
    }
  });
});
