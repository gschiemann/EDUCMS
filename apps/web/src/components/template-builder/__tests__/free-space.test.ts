/**
 * New widgets drop into free space (2026-12-11): the largest free rectangle
 * on the page, and addZone using it when no drop point is given.
 */
import { largestFreeRect, placeInFreeSpace } from '../free-space';
import { useBuilderStore } from '../useBuilderStore';
import type { TemplateScene, Zone } from '../types';

const box = (x: number, y: number, width: number, height: number) => ({ x, y, width, height });
const overlaps = (a: Zone, b: Zone) =>
  a.x < b.x + b.width - 1e-9 && b.x < a.x + a.width - 1e-9 && a.y < b.y + b.height - 1e-9 && b.y < a.y + a.height - 1e-9;

describe('largestFreeRect', () => {
  it('an empty page is all free', () => {
    expect(largestFreeRect([])).toEqual({ x: 0, y: 0, w: 100, h: 100 });
  });

  it('a box on the left leaves the right side', () => {
    expect(largestFreeRect([box(0, 0, 30, 100)])).toEqual({ x: 30, y: 0, w: 70, h: 100 });
  });

  it('finds the biggest gap between several boxes, not just the first one', () => {
    // Header across the top, a small logo bottom-left: the band under the
    // header (100 × 60) loses to the square right of the logo column (80 × 80).
    const r = largestFreeRect([box(0, 0, 100, 20), box(0, 80, 20, 20)]);
    expect(r).toEqual({ x: 20, y: 20, w: 80, h: 80 });
  });

  it('respects a minimum size, and says null when nothing fits', () => {
    // A tall free strip on the left (10 × 100) and a wide one at the bottom
    // (90 × 20): a 30-wide widget only fits the bottom one, though the left
    // strip is not smaller by much.
    const boxes = [box(10, 0, 90, 80)];
    expect(largestFreeRect(boxes, { minW: 30 })).toEqual({ x: 0, y: 80, w: 100, h: 20 });
    expect(largestFreeRect(boxes, { minH: 90 })).toEqual({ x: 0, y: 0, w: 10, h: 100 });
    expect(largestFreeRect([box(0, 0, 100, 100)])).toBeNull();
    expect(largestFreeRect([box(0, 0, 70, 100)], { minW: 40 })).toBeNull();
  });

  it('boxes hanging off the canvas are clipped, zero-size boxes ignored', () => {
    expect(largestFreeRect([box(-10, -10, 40, 120), box(50, 50, 0, 0)])).toEqual({ x: 30, y: 0, w: 70, h: 100 });
  });

  it('the result never overlaps a box (randomised)', () => {
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let n = 0; n < 200; n++) {
      const boxes = Array.from({ length: 1 + Math.floor(rnd() * 8) }, () => box(rnd() * 90, rnd() * 90, 5 + rnd() * 30, 5 + rnd() * 30));
      const r = largestFreeRect(boxes);
      if (!r) continue;
      for (const b of boxes) {
        const hit = r.x < b.x + b.width - 1e-9 && b.x < r.x + r.w - 1e-9 && r.y < b.y + b.height - 1e-9 && b.y < r.y + r.h - 1e-9;
        expect(hit).toBe(false);
      }
    }
  });

  it('placeInFreeSpace centres the widget in the space that fits it', () => {
    expect(placeInFreeSpace([], 40, 30)).toEqual({ x: 30, y: 35 });
    expect(placeInFreeSpace([box(0, 0, 100, 100)], 10, 10)).toBeNull();
  });
});

describe('addZone with no drop point', () => {
  const META = { name: 'T', description: '', screenWidth: 1920, screenHeight: 1080, bgColor: '', bgGradient: '', bgImage: '' };
  const z = (id: string, x: number, y: number, width: number, height: number, sceneId: string | null = null, widgetType = 'TEXT'): Zone =>
    ({ id, name: id, widgetType, x, y, width, height, zIndex: 1, sortOrder: 0, sceneId });
  const init = (zones: Zone[], scenes: TemplateScene[] = []) =>
    useBuilderStore.getState().init({ id: 'tpl', isSystem: false, zones, meta: META as never, isTouchEnabled: false, scenes });
  const added = (id: string) => useBuilderStore.getState().zones.find((q) => q.id === id)!;

  it('does not land on a widget already there (it used to wrap back to 10,10 on top of it)', () => {
    // The old placement put the next 40×30 to the right of the LAST zone, and
    // off the right edge it wrapped below it — here, onto the big title.
    const title = z('title', 0, 0, 100, 40);
    const last = z('logo', 80, 75, 20, 20);
    init([title, last]);
    const id = useBuilderStore.getState().addZone('CLOCK');
    expect(overlaps(added(id), title)).toBe(false);
    expect(overlaps(added(id), last)).toBe(false);
  });

  it('six clicks make six widgets that do not cover each other', () => {
    init([]);
    const ids = Array.from({ length: 6 }, () => useBuilderStore.getState().addZone('TOUCH_BUTTON', undefined, { w: 40, h: 10 }));
    const made = ids.map(added);
    for (let i = 0; i < made.length; i++) for (let j = i + 1; j < made.length; j++) expect(overlaps(made[i], made[j])).toBe(false);
  });

  it('only the page being edited counts; the placeholder is not an obstacle', () => {
    const scenes = [{ id: 'home', templateId: 'tpl', name: 'Home', sortOrder: 0, isDefault: true }, { id: 'menu', templateId: 'tpl', name: 'Menu', sortOrder: 1, isDefault: false }] as TemplateScene[];
    init([z('other-page', 0, 0, 100, 100, 'menu'), z('ph', 0, 0, 100, 100, 'home', 'EMPTY')], scenes);
    useBuilderStore.getState().setActiveSceneId('home');
    const id = useBuilderStore.getState().addZone('CLOCK');
    expect(added(id)).toMatchObject({ x: 30, y: 35, width: 40, height: 30, sceneId: 'home' });
  });

  it('a drop point still wins', () => {
    init([z('title', 0, 0, 100, 40)]);
    const id = useBuilderStore.getState().addZone('CLOCK', { x: 50, y: 20 });
    expect(added(id)).toMatchObject({ x: 30, y: 5 });
  });

  it('a full page falls back to the older placement rather than failing', () => {
    init([z('full', 0, 0, 100, 100)]);
    const id = useBuilderStore.getState().addZone('CLOCK');
    expect(added(id)).toMatchObject({ width: 40, height: 30 });
  });
});
