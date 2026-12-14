import { clipShapePolygon, clipToBox, frameToElement, turnedPosition, elementTransform, frameClipPolygon, frameInPictureAxes, normalizeTurn, parsePosition, pictureBox, positionOffset, type Size } from '../board-media-rotation';

/** The axis-aligned outline of a w×h box turned by `angle` degrees. */
function outline(box: Size, angle: number): Size {
  const r = (angle * Math.PI) / 180; const c = Math.abs(Math.cos(r)); const s = Math.abs(Math.sin(r));
  return { width: box.width * c + box.height * s, height: box.width * s + box.height * c };
}
/** Is every corner of the frame (centred) inside the box turned by `angle` (centred)? */
function covers(box: Size, frame: Size, angle: number) {
  const r = (angle * Math.PI) / 180; const cos = Math.cos(r); const sin = Math.sin(r);
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].every(([a, b]) => {
    const x = (a * frame.width) / 2; const y = (b * frame.height) / 2;
    const u = cos * x + sin * y; const v = -sin * x + cos * y;
    return Math.abs(u) <= box.width / 2 + 1e-6 && Math.abs(v) <= box.height / 2 + 1e-6;
  });
}

const frames: Size[] = [{ width: 1520, height: 2160 }, { width: 2160, height: 1520 }, { width: 500, height: 500 }, { width: 3840, height: 300 }];
const sources: Size[] = [{ width: 400, height: 800 }, { width: 800, height: 400 }, { width: 1, height: 1 }];
const angles = [0, 90, 180, 270, 35, 45, 123.5, 359];

describe('normalizeTurn', () => {
  it('maps any finite number into [0, 360) and anything else to no turn', () => {
    expect([90, -90, 450, 720, 0, -0, 359.5].map(normalizeTurn)).toEqual([90, 270, 90, 0, 0, 0, 359.5]);
    for (const bad of [NaN, Infinity, '90', null, undefined, {}]) expect(normalizeTurn(bad)).toBe(0);
  });
});

describe('pictureBox', () => {
  it('reproduces the reported case: a portrait photo, Contain, a quarter turn, in a 1520 × 2160 frame', () => {
    const box = pictureBox({ width: 1520, height: 2160 }, 90, 'contain', { width: 400, height: 800 });
    // Turned, the 400 × 800 photo is 800 wide and 400 tall: it fills the 1520 width and is 760 tall.
    expect(box.width).toBeCloseTo(760); expect(box.height).toBeCloseTo(1520);
    expect(outline(box, 90)).toEqual({ width: expect.closeTo(1520), height: expect.closeTo(760) });
  });

  for (const frame of frames) for (const source of sources) for (const angle of angles) {
    const name = `${frame.width}×${frame.height}, ${source.width}×${source.height} source, ${angle}°`;
    it(`contain is undistorted, inside the frame and touches it: ${name}`, () => {
      const box = pictureBox(frame, angle, 'contain', source);
      expect(box.exact).toBe(true);
      expect(box.width / box.height).toBeCloseTo(source.width / source.height, 6);
      const o = outline(box, angle);
      expect(o.width).toBeLessThanOrEqual(frame.width + 1e-6); expect(o.height).toBeLessThanOrEqual(frame.height + 1e-6);
      expect(Math.max(o.width / frame.width, o.height / frame.height)).toBeCloseTo(1, 6);
    });
    it(`cover is undistorted, covers the frame and is the smallest that does: ${name}`, () => {
      const box = pictureBox(frame, angle, 'cover', source);
      expect(box.width / box.height).toBeCloseTo(source.width / source.height, 6);
      expect(covers(box, frame, angle)).toBe(true);
      expect(covers({ width: box.width * 0.999, height: box.height * 0.999 }, frame, angle)).toBe(false);
    });
    it(`without a natural size, contain stays inside and cover still covers: ${name}`, () => {
      const contain = pictureBox(frame, angle, 'contain', null);
      const o = outline(contain, angle);
      expect(contain.exact).toBe(false);
      expect(o.width).toBeLessThanOrEqual(frame.width + 1e-6); expect(o.height).toBeLessThanOrEqual(frame.height + 1e-6);
      expect(covers(pictureBox(frame, angle, 'cover', null), frame, angle)).toBe(true);
    });
  }

  it('fill at a quarter turn is the frame with its sides exchanged, and fills it exactly', () => {
    for (const frame of frames) for (const angle of [0, 90, 180, 270]) {
      const box = pictureBox(frame, angle, 'fill', null);
      const expected = angle % 180 ? { width: frame.height, height: frame.width } : frame;
      expect(box.width).toBeCloseTo(expected.width, 6); expect(box.height).toBeCloseTo(expected.height, 6);
      expect(outline(box, angle)).toEqual({ width: expect.closeTo(frame.width, 6), height: expect.closeTo(frame.height, 6) });
    }
  });

  it('fill at any other angle covers the frame', () => {
    for (const frame of frames) for (const angle of [35, 123.5]) expect(covers(pictureBox(frame, angle, 'fill', null), frame, angle)).toBe(true);
  });

  it('at a quarter turn the container box needs no natural size: contain/cover in it are exact', () => {
    const frame = { width: 1520, height: 2160 };
    expect(pictureBox(frame, 90, 'contain', null)).toMatchObject({ width: expect.closeTo(2160), height: expect.closeTo(1520), exact: false });
    expect(frameInPictureAxes(frame, 90)).toEqual({ width: expect.closeTo(2160), height: expect.closeTo(1520) });
  });
});

describe('elementTransform and frameClipPolygon', () => {
  function apply(element: Size, picture: Size, angle: number, offset: { x: number; y: number }, p: { x: number; y: number }) {
    const sx = picture.width / element.width; const sy = picture.height / element.height;
    const cx = element.width / 2; const cy = element.height / 2;
    const x = (p.x - cx) * sx + offset.x; const y = (p.y - cy) * sy + offset.y;
    const r = (angle * Math.PI) / 180;
    return { x: cx + x * Math.cos(r) - y * Math.sin(r), y: cy + x * Math.sin(r) + y * Math.cos(r) };
  }
  it('the clip polygon, transformed, is exactly the frame', () => {
    const element = { width: 1520, height: 2160 };
    for (const angle of angles) {
      const picture = pictureBox(element, angle, 'cover', { width: 400, height: 800 });
      const offset = positionOffset(frameInPictureAxes(element, angle), picture, { x: 0.3, y: 0.7 });
      const corners = frameClipPolygon(element, picture, angle, offset).map(p => apply(element, picture, angle, offset, p));
      expect(corners.map(c => [Math.round(c.x * 1e6) / 1e6 + 0, Math.round(c.y * 1e6) / 1e6 + 0])).toEqual([[0, 0], [1520, 0], [1520, 2160], [0, 2160]]);
    }
  });
  it('writes CSS a Chromium 83 parser reads: rotate, translate, scale — no newer syntax', () => {
    expect(elementTransform({ width: 100, height: 200 }, { width: 200, height: 100 }, 90)).toBe('rotate(90deg) translate(0px, 0px) scale(2, 0.5)');
  });
});

describe('parsePosition', () => {
  it('reads percentages and keywords; a length reads as the centre', () => {
    expect(parsePosition('50% 55%')).toEqual({ x: 0.5, y: 0.55 });
    expect(parsePosition('47% center')).toEqual({ x: 0.47, y: 0.5 });
    expect(parsePosition('left top')).toEqual({ x: 0, y: 0 });
    expect(parsePosition('top')).toEqual({ x: 0.5, y: 0 });
    expect(parsePosition('12px 30%')).toEqual({ x: 0.5, y: 0.3 });
    expect(parsePosition('0% 50%, 100% 0%')).toEqual({ x: 0, y: 0.5 });
    expect(parsePosition('')).toEqual({ x: 0.5, y: 0.5 });
  });
});

describe('turnedPosition', () => {
  it('keeps a frame alignment on the same side of the frame after a quarter turn', () => {
    const left = { x: 0, y: 0.5 };
    // Picture turned right: its own top now faces right, its bottom faces left.
    // Hugging the frame's left means the picture's bottom edge leads: y = 1.
    expect(turnedPosition(left, 90)).toEqual({ x: 0.5, y: 1 });
    expect(turnedPosition(left, 180)).toEqual({ x: 1, y: 0.5 });
    expect(turnedPosition(left, 270)).toEqual({ x: 0.5, y: 0 });
    expect(turnedPosition(left, 0)).toEqual(left);
    expect(turnedPosition(left, 35)).toEqual({ x: 0.5, y: 0.5 });
  });
  it('an aligned contain picture, turned, touches the frame on the aligned side', () => {
    for (const angle of [90, 180, 270]) {
      const frame = { width: 1000, height: 300 };
      const box = pictureBox(frame, angle, 'contain', { width: 800, height: 400 });
      const off = positionOffset(frameInPictureAxes(frame, angle), box, turnedPosition({ x: 0, y: 0.5 }, angle));
      // Offset back into screen axes: R·off.
      const r = (angle * Math.PI) / 180;
      const sx = off.x * Math.cos(r) - off.y * Math.sin(r);
      const outline = angle % 180 ? { width: box.height, height: box.width } : box;
      expect(sx - outline.width / 2).toBeCloseTo(-frame.width / 2, 6);
    }
  });
});

describe('keeping an authored clip-path where it was', () => {
  it('reads the shapes a board uses as polygons in the box', () => {
    const chamfer = clipShapePolygon('polygon(0px 10%, 4% 4%, 10% 0px, 90% 0px, 96% 4%, 100% 10%, 100% 100%, 0px 100%)', 1000, 500)!;
    expect(chamfer[0]).toEqual({ x: 0, y: 50 }); expect(chamfer[3]).toEqual({ x: 900, y: 0 });
    const circle = clipShapePolygon('circle(50% at 50% 50%)', 200, 200)!;
    expect(Math.max(...circle.map(p => Math.hypot(p.x - 100, p.y - 100)))).toBeCloseTo(100, 6);
    const ellipse = clipShapePolygon('ellipse(40% 30% at 50% 50%)', 200, 100)!;
    expect(Math.max(...ellipse.map(p => p.x))).toBeCloseTo(180, 6); expect(Math.max(...ellipse.map(p => p.y))).toBeCloseTo(80, 6);
    expect(clipShapePolygon('inset(10px 20px 30px 40px)', 200, 100)).toEqual([{ x: 40, y: 10 }, { x: 180, y: 10 }, { x: 180, y: 70 }, { x: 40, y: 70 }]);
    expect(clipShapePolygon('inset(0px round 10px)', 100, 100)!.length).toBe(36);
    for (const none of ['none', '', 'url("#mask")', 'path("M0 0")', 'border-box']) expect(clipShapePolygon(none, 10, 10)).toBeNull();
  });
  it('a shape mapped into the turned element lands back on the same screen points', () => {
    const element = { width: 914, height: 658 };
    const picture = pictureBox(element, 90, 'cover', { width: 400, height: 800 });
    const shape = clipShapePolygon('polygon(0px 10%, 4% 4%, 10% 0px, 90% 0px, 96% 4%, 100% 10%, 100% 100%, 0px 100%)', element.width, element.height)!;
    const local = frameToElement(element, picture, 90, { x: 0, y: 0 }, shape);
    // Forward: scale, then turn, about the centre.
    const back = local.map(p => { const x = (p.x - 457) * picture.width / 914; const y = (p.y - 329) * picture.height / 658; return { x: 457 - y, y: 329 + x }; });
    back.forEach((p, i) => { expect(p.x).toBeCloseTo(shape[i].x, 6); expect(p.y).toBeCloseTo(shape[i].y, 6); });
  });
  it('clips a shape to the frame', () => {
    const clipped = clipToBox(clipShapePolygon('circle(100px at 50% 50%)', 100, 100)!, 100, 100);
    expect(Math.min(...clipped.map(p => p.x))).toBeGreaterThanOrEqual(0); expect(Math.max(...clipped.map(p => p.y))).toBeLessThanOrEqual(100);
    const square = clipToBox([{ x: -10, y: -10 }, { x: 110, y: -10 }, { x: 110, y: 110 }, { x: -10, y: 110 }], 100, 100);
    expect([Math.min(...square.map(p => p.x)), Math.min(...square.map(p => p.y)), Math.max(...square.map(p => p.x)), Math.max(...square.map(p => p.y))]).toEqual([0, 0, 100, 100]);
  });
});
