/**
 * Owner-reported bug (2026-12-12): a rotated image could overlap the text
 * beside it. Rotation is drawn about the zone's centre, so a rotated zone
 * covers more than its stored box; snapping, free-space placement and the
 * align buttons used the stored (unrotated) box. These tests pin the rotated
 * bounding box as the geometry every one of them uses.
 */
import { rotatedBounds, visualBox, visualOffset, zoneRotationDeg } from '../rotated-bounds';
import { alignSelection } from '../visual-bounds';
import { snapMove, snapResize } from '../snap-engine';
import { useBuilderStore } from '../useBuilderStore';
import type { Zone } from '../types';

const CANVAS = { width: 1920, height: 1080 };
const EPS = 1e-6;

const zone = (id: string, x: number, y: number, width: number, height: number, rot = 0, widgetType = 'TEXT'): Zone =>
  ({ id, name: id, widgetType, x, y, width, height, zIndex: 1, sortOrder: 0, sceneId: null,
    defaultConfig: rot ? { _zoneRotation: rot } : {} }) as Zone;

const overlaps = (a: { x: number; y: number; width: number; height: number }, b: { x: number; y: number; width: number; height: number }) =>
  a.x < b.x + b.width - EPS && b.x < a.x + a.width - EPS && a.y < b.y + b.height - EPS && b.y < a.y + a.height - EPS;

describe('rotatedBounds — the box a rotated zone covers on the glass', () => {
  it('unrotated and 180° are the stored box', () => {
    expect(rotatedBounds({ x: 10, y: 20, width: 30, height: 40 }, 0, CANVAS)).toEqual({ x: 10, y: 20, width: 30, height: 40 });
    const r = rotatedBounds({ x: 10, y: 20, width: 30, height: 40 }, 180, CANVAS);
    expect(r.x).toBeCloseTo(10); expect(r.width).toBeCloseTo(30); expect(r.height).toBeCloseTo(40);
  });

  it('90° on a 16:9 canvas swaps the PIXEL sides about the centre', () => {
    // 20% × 20% of 1920×1080 = 384 × 216 px → rotated 216 × 384 px = 11.25% × 35.56%.
    const r = rotatedBounds({ x: 40, y: 40, width: 20, height: 20 }, 90, CANVAS);
    expect(r.width).toBeCloseTo(11.25);
    expect(r.height).toBeCloseTo(35.5556, 3);
    expect(r.x + r.width / 2).toBeCloseTo(50);
    expect(r.y + r.height / 2).toBeCloseTo(50);
  });

  it('45° grows both axes; negative angles mirror positive ones', () => {
    const a = rotatedBounds({ x: 40, y: 40, width: 20, height: 20 }, 45, CANVAS);
    const b = rotatedBounds({ x: 40, y: 40, width: 20, height: 20 }, -45, CANVAS);
    expect(a.width).toBeGreaterThan(20);
    expect(a.height).toBeGreaterThan(20);
    expect(b).toEqual(a);
  });

  it('reads the rotation off defaultConfig._zoneRotation; no canvas → stored box', () => {
    expect(zoneRotationDeg(zone('a', 0, 0, 10, 10, 30))).toBe(30);
    expect(zoneRotationDeg({ defaultConfig: { _zoneRotation: 'x' } })).toBe(0);
    expect(visualBox(zone('a', 5, 5, 10, 10, 30), null)).toEqual({ x: 5, y: 5, width: 10, height: 10 });
    const off = visualOffset(zone('a', 40, 40, 20, 20, 90), CANVAS);
    expect(off.dx).toBeCloseTo(4.375);
  });
});

describe('snapMove — a rotated image snapped beside text does not cover it', () => {
  // Text fills x 0–40, y 40–60. A 20% × 20% image rotated 45° is dragged so
  // its STORED left edge is 1% right of the text.
  const text = zone('text', 0, 40, 40, 20);
  const opts = { gridSize: 5, snapEnabled: true, snapGrid: false, canvas: CANVAS };

  it('snaps the rotated bounds — not the unrotated box — flush to the text', () => {
    const image = zone('img', 41, 40, 20, 20, 45, 'IMAGE');
    const snapped = snapMove({ x: image.x, y: image.y, width: image.width, height: image.height, rotation: 45 }, [text], opts);
    const onGlass = visualBox({ ...image, x: snapped.x, y: snapped.y }, CANVAS);
    expect(overlaps(onGlass, text)).toBe(false);
    // ...and it IS flush: the guide is at the text's right edge.
    expect(onGlass.x).toBeCloseTo(40);
    expect(snapped.lines.some((l) => l.orientation === 'v' && Math.abs(l.position - 40) < EPS)).toBe(true);
  });

  it('a rotated NEIGHBOUR offers its rotated edges as targets', () => {
    // Rotated image (stored 40–60) really spans x ≈ 38.95–61.05. Dragging a
    // text box so its left edge is near 61 must snap to the rotated edge.
    const image = zone('img', 40, 40, 20, 20, 45, 'IMAGE');
    const right = visualBox(image, CANVAS).x + visualBox(image, CANVAS).width;
    const snapped = snapMove({ x: right + 0.8, y: 45, width: 20, height: 10 }, [image], opts);
    expect(snapped.x).toBeCloseTo(right);
    expect(overlaps({ x: snapped.x, y: 45, width: 20, height: 10 }, visualBox(image, CANVAS))).toBe(false);
  });

  it('without a canvas (or rotation) snapping is exactly as before', () => {
    const plain = snapMove({ x: 41, y: 40, width: 20, height: 20 }, [text], { gridSize: 5, snapEnabled: true, snapGrid: false });
    expect(plain.x).toBe(40);
  });

  it('snapResize uses a rotated neighbour\'s rotated edge', () => {
    const image = zone('img', 40, 40, 20, 20, 45, 'IMAGE');
    const left = visualBox(image, CANVAS).x;
    // Text grows rightwards from x=0 towards the image.
    const r = snapResize({ x: 0, y: 45, width: left - 0.8, height: 10 }, [image], 'e', opts);
    expect(r.x + r.width).toBeCloseTo(left);
  });
});

describe('addZone with no drop point — a rotated zone\'s corners are obstacles', () => {
  const META = { name: 'T', description: '', screenWidth: 1920, screenHeight: 1080, bgColor: '', bgGradient: '', bgImage: '' };

  it('a new widget does not land on the rotated corners of an image', () => {
    // A 100%-wide × 20%-tall banner rotated 4° at the top: its stored box is
    // y 0–20 but its rotated bounds reach below y = 20. A 100%×78% widget
    // only fits in the band below the banner.
    const banner = zone('banner', 0, 0, 100, 20, 4, 'IMAGE');
    useBuilderStore.getState().init({ id: 'tpl-rot', isSystem: false, zones: [banner], meta: META as never, isTouchEnabled: false, scenes: [] });
    const onGlass = visualBox(banner, CANVAS);
    expect(onGlass.y + onGlass.height).toBeGreaterThan(20);
    const id = useBuilderStore.getState().addZone('CLOCK', undefined, { w: 60, h: 70 });
    const added = useBuilderStore.getState().zones.find((z) => z.id === id)!;
    expect(overlaps(added, onGlass)).toBe(false);
  });
});

describe('alignSelection — align lines up rotated bounds', () => {
  it('unrotated zones get exactly the old positions', () => {
    const a = zone('a', 10, 10, 20, 10);
    const b = zone('b', 50, 30, 30, 20);
    expect(alignSelection([a, b], 'left', CANVAS)).toEqual({ a: { x: 10 }, b: { x: 10 } });
    expect(alignSelection([a, b], 'right', CANVAS)).toEqual({ a: { x: 60 }, b: { x: 50 } });
    expect(alignSelection([a, b], 'top', CANVAS)).toEqual({ a: { y: 10 }, b: { y: 10 } });
    expect(alignSelection([a, b], 'bottom', CANVAS)).toEqual({ a: { y: 40 }, b: { y: 30 } });
  });

  it('"Left" puts a rotated image\'s rotated left edge on the line, not its unrotated one', () => {
    const text = zone('text', 30, 10, 40, 10);
    const image = zone('img', 50, 40, 20, 20, 45, 'IMAGE');
    const map = alignSelection([text, image], 'left', CANVAS) as Record<string, { x: number }>;
    const leftGlass = Math.min(text.x, visualBox(image, CANVAS).x);
    expect(visualBox({ ...image, x: map.img.x }, CANVAS).x).toBeCloseTo(leftGlass);
    expect(map.text.x).toBeCloseTo(leftGlass);
  });
});
