/**
 * Moving objects with the mouse (owner-reported bugs, 2026-12-13). Drives the
 * real BuilderCanvas + BuilderZone with pointer events on a mocked 1600×900
 * canvas (16:9, the template's own aspect).
 *
 *   1. A multi-selection dragged into an edge kept moving the near member
 *      after the far one hit the wall, squeezing the spacing (20 → ~9 points),
 *      and it saved that way. Now one shared delta, clamped by the union of
 *      the visible bounds — rotated members included — and one undo step.
 *   2. The same drag distance landed in different places depending on how
 *      many pointer events arrived (1 event → 0 px, 2 → half). Now the press
 *      is the origin and the release position is applied; a click or a move
 *      under the 4 px threshold changes nothing and does not dirty the
 *      template.
 *   3. Two selected photos snapped differently depending on which one was
 *      grabbed (only the grabbed member offered snap candidates). Now the
 *      selection's visible union snaps, so either grab gives the same result
 *      and the same guides.
 *
 * Browser coverage (Chromium + WebKit, real mouse, save request):
 * tests/e2e/builder-canvas-drag-precision.spec.ts. Pure math: drag-math.test.ts.
 */
import { render, act, fireEvent } from '@testing-library/react';
import { DndContext } from '@dnd-kit/core';
import { useBuilderStore } from '../useBuilderStore';
import type { Zone } from '../types';

jest.mock('next/dynamic', () => () => function WidgetPreviewStub() {
  return <div data-widget-content="stub"><span data-testid="stub-body">Widget</span></div>;
});
jest.mock('@/components/ui/app-dialog', () => ({ appAlert: jest.fn(), appConfirm: jest.fn(), appPrompt: jest.fn() }));
jest.mock('@/hooks/use-api', () => ({
  useTemplate: () => ({ data: undefined, isLoading: false }),
}));

import { BuilderCanvas } from '../BuilderCanvas';

const W = 1600;
const H = 900;
let rectSpy: jest.SpyInstance;
beforeAll(() => {
  const w = window as unknown as { PointerEvent?: typeof MouseEvent }; w.PointerEvent = w.PointerEvent || MouseEvent;
  rectSpy = jest.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(() => ({
    left: 0, top: 0, width: W, height: H, x: 0, y: 0, right: W, bottom: H, toJSON: () => ({}),
  } as DOMRect));
});
afterAll(() => rectSpy.mockRestore());

const zone = (over: Partial<Zone>): Zone => ({
  id: 'z', templateId: 't', name: 'Zone', widgetType: 'IMAGE',
  x: 0, y: 0, width: 10, height: 10, zIndex: 1, sortOrder: 0, defaultConfig: {}, ...over,
} as unknown as Zone);

function setup(zones: Zone[], selected: string[], opts: { snap?: boolean; grid?: boolean } = {}) {
  useBuilderStore.setState((s) => ({
    zones, selectedIds: selected, past: [], future: [], activeTransaction: false, previewMode: false,
    snapEnabled: !!opts.snap, showGrid: !!opts.grid, showGuides: true, isDirty: false,
    meta: { ...s.meta, screenWidth: 1920, screenHeight: 1080 },
  }));
  return render(<DndContext><BuilderCanvas /></DndContext>);
}

const z = (id: string) => useBuilderStore.getState().zones.find((zz) => zz.id === id)!;
const zoneEl = (id: string) => document.querySelector(`[data-template-canvas] [data-zone-id="${id}"]`) as HTMLElement;
const bodyEl = (id: string) => zoneEl(id).querySelector('[data-testid="stub-body"]') as HTMLElement;
const centre = (id: string) => ({ x: (z(id).x + z(id).width / 2) / 100 * W, y: (z(id).y + z(id).height / 2) / 100 * H });
const press = (el: HTMLElement, p: { x: number; y: number }) =>
  act(() => { fireEvent.pointerDown(el, { clientX: p.x, clientY: p.y, button: 0, buttons: 1 }); });
const move = (x: number, y: number) => act(() => { fireEvent.pointerMove(window, { clientX: x, clientY: y, buttons: 1 }); });
const up = (x: number, y: number) => act(() => { fireEvent.pointerUp(window, { clientX: x, clientY: y }); });
/** Pointer path from `from` to `to` delivered as `steps` move events (like page.mouse.move). */
function path(from: { x: number; y: number }, to: { x: number; y: number }, steps: number) {
  for (let i = 1; i <= steps; i++) move(from.x + (to.x - from.x) * i / steps, from.y + (to.y - from.y) * i / steps);
}
/** The guides drawn on the canvas right now, as "v:100.000" strings. */
const guides = () => Array.from(document.querySelectorAll<HTMLElement>('[data-template-canvas] div[aria-hidden="true"]'))
  .filter((el) => el.style.width === '1px' || el.style.height === '1px')
  .map((el) => (el.style.width === '1px' ? `v:${parseFloat(el.style.left).toFixed(3)}` : `h:${parseFloat(el.style.top).toFixed(3)}`))
  .sort();

/** The visible right edge of a zone rotated `deg` about its centre on the 1600×900 canvas. */
function visibleRight(zz: Zone): number {
  const deg = Number(zz.defaultConfig?._zoneRotation) || 0;
  const a = deg * Math.PI / 180;
  const wPx = zz.width / 100 * W; const hPx = zz.height / 100 * H;
  const vw = (wPx * Math.abs(Math.cos(a)) + hPx * Math.abs(Math.sin(a))) / W * 100;
  return zz.x + zz.width / 2 + vw / 2;
}

describe('owner-reported bug: a multi-selection dragged into an edge squeezes its spacing', () => {
  const pair = () => [
    zone({ id: 'a', x: 47, y: 30, width: 15, height: 20 }),
    zone({ id: 'b', x: 82, y: 30, width: 15, height: 20 }),
  ];

  it('dragging the left photo 15 % right stops the pair together at 50 / 85', () => {
    setup(pair(), ['a', 'b']);
    const from = centre('a');
    press(zoneEl('a'), from);
    path(from, { x: from.x + 0.15 * W, y: from.y }, 12);
    up(from.x + 0.15 * W, from.y);
    expect(z('a').x).toBeCloseTo(50, 6);
    expect(z('b').x).toBeCloseTo(85, 6);
    expect(z('b').x - z('a').x).toBeCloseTo(35, 6);
  });

  it('one Undo restores the whole move', () => {
    setup(pair(), ['a', 'b']);
    const from = centre('a');
    press(zoneEl('a'), from);
    path(from, { x: from.x + 0.15 * W, y: from.y }, 6);
    up(from.x + 0.15 * W, from.y);
    act(() => { useBuilderStore.getState().undo(); });
    expect(z('a').x).toBeCloseTo(47, 6);
    expect(z('b').x).toBeCloseTo(82, 6);
  });

  it('every edge: dragging far past each wall keeps every relative distance', () => {
    for (const [ddx, ddy] of [[-2, 0], [2, 0], [0, -2], [0, 2], [2, 2], [-2, -2]]) {
      const zs = [zone({ id: 'a', x: 20, y: 25, width: 15, height: 20 }), zone({ id: 'b', x: 55, y: 50, width: 15, height: 20 })];
      const { unmount } = setup(zs, ['a', 'b']);
      const from = centre('a');
      press(zoneEl('a'), from);
      path(from, { x: from.x + ddx * W, y: from.y + ddy * H }, 8);
      up(from.x + ddx * W, from.y + ddy * H);
      expect([ddx, ddy, z('b').x - z('a').x]).toEqual([ddx, ddy, 35]);
      expect([ddx, ddy, z('b').y - z('a').y]).toEqual([ddx, ddy, 25]);
      unmount();
    }
  });

  it('a rotated member: the pair stops when its VISIBLE corner reaches the edge, spacing intact', () => {
    setup([
      zone({ id: 'a', x: 47, y: 30, width: 15, height: 20 }),
      zone({ id: 'b', x: 82, y: 30, width: 15, height: 20, defaultConfig: { _zoneRotation: 45 } }),
    ], ['a', 'b']);
    const from = centre('a');
    press(zoneEl('a'), from);
    path(from, { x: from.x + 0.15 * W, y: from.y }, 10);
    up(from.x + 0.15 * W, from.y);
    expect(z('b').x - z('a').x).toBeCloseTo(35, 6);
    expect(visibleRight(z('b'))).toBeCloseTo(100, 6);
  });

  it('control: away from the edge the spacing is untouched', () => {
    setup([zone({ id: 'a', x: 10, y: 30, width: 15, height: 20 }), zone({ id: 'b', x: 45, y: 30, width: 15, height: 20 })], ['a', 'b']);
    const from = centre('a');
    press(zoneEl('a'), from);
    path(from, { x: from.x + 0.15 * W, y: from.y }, 10);
    up(from.x + 0.15 * W, from.y);
    expect(z('a').x).toBeCloseTo(25, 6);
    expect(z('b').x).toBeCloseTo(60, 6);
  });

  it('a locked member does not move and does not limit the block', () => {
    setup([
      zone({ id: 'a', x: 47, y: 30, width: 15, height: 20 }),
      zone({ id: 'b', x: 82, y: 30, width: 15, height: 20, locked: true } as Partial<Zone>),
    ], ['a', 'b']);
    const from = centre('a');
    press(zoneEl('a'), from);
    path(from, { x: from.x + 0.15 * W, y: from.y }, 10);
    up(from.x + 0.15 * W, from.y);
    expect(z('b').x).toBe(82);
    expect(z('a').x).toBeCloseTo(62, 6);
  });
});

describe('owner-reported bug: the same drag distance lands differently with sparse pointer events', () => {
  for (const steps of [1, 2, 20]) {
    it(`a 160 px drag of the photo body delivered as ${steps} move event(s) moves it 160 px`, () => {
      setup([zone({ id: 'a', x: 20, y: 30, width: 15, height: 20 })], ['a']);
      const from = centre('a');
      press(bodyEl('a'), from);
      path(from, { x: from.x + 160, y: from.y }, steps);
      up(from.x + 160, from.y);
      expect(z('a').x).toBeCloseTo(20 + 160 / W * 100, 6);
      expect(useBuilderStore.getState().isDirty).toBe(true);
    });
  }

  it('a stationary click on the body changes nothing and does not mark the template dirty', () => {
    setup([zone({ id: 'a', x: 20, y: 30, width: 15, height: 20 })], ['a']);
    const from = centre('a');
    press(bodyEl('a'), from);
    up(from.x, from.y);
    expect(z('a').x).toBe(20);
    expect(useBuilderStore.getState().isDirty).toBe(false);
  });

  it('a 3 px move (under the threshold) from the border changes nothing and does not mark the template dirty', () => {
    setup([zone({ id: 'a', x: 20, y: 30, width: 15, height: 20 })], ['a']);
    const from = centre('a');
    press(zoneEl('a'), from);
    move(from.x + 3, from.y + 2);
    up(from.x + 3, from.y + 2);
    expect(z('a').x).toBe(20);
    expect(z('a').y).toBe(30);
    expect(useBuilderStore.getState().isDirty).toBe(false);
  });

  it('a border press that travels past the threshold moves by the full distance from the press', () => {
    setup([zone({ id: 'a', x: 20, y: 30, width: 15, height: 20 })], ['a']);
    const from = centre('a');
    press(zoneEl('a'), from);
    path(from, { x: from.x + 160, y: from.y + 90 }, 3);
    up(from.x + 160, from.y + 90);
    expect(z('a').x).toBeCloseTo(30, 6);
    expect(z('a').y).toBeCloseTo(40, 6);
  });

  it('Escape during a body drag still restores the original position', () => {
    setup([zone({ id: 'a', x: 20, y: 30, width: 15, height: 20 })], ['a']);
    const from = centre('a');
    press(bodyEl('a'), from);
    path(from, { x: from.x + 160, y: from.y }, 4);
    expect(z('a').x).not.toBe(20);
    act(() => { fireEvent.keyDown(window, { key: 'Escape' }); });
    up(from.x + 160, from.y);
    expect(z('a').x).toBe(20);
  });
});

describe('owner-reported bug: a selected pair snaps differently depending on which member is grabbed', () => {
  const fixture = () => [
    zone({ id: 'l', x: 17, y: 30, width: 13, height: 20 }),
    zone({ id: 'r', x: 60, y: 30, width: 15, height: 20 }),
  ];
  // The pair's right edge is at 75 %; move it to 0.7 points short of 100 %.
  const travel = (100 - 0.7 - 75) / 100 * W;

  function dragGrabbing(id: 'l' | 'r', grid: boolean) {
    const { unmount } = setup(fixture(), ['l', 'r'], { snap: true, grid });
    const from = centre(id);
    press(zoneEl(id), from);
    path(from, { x: from.x + travel, y: from.y }, 10);
    const shown = guides();
    up(from.x + travel, from.y);
    const out = { l: z('l').x, r: z('r').x, guides: shown };
    unmount();
    return out;
  }

  it('grid hidden: grabbing either photo lands the pair flush right with the same guides', () => {
    const left = dragGrabbing('l', false);
    const right = dragGrabbing('r', false);
    expect(left.r + 15).toBeCloseTo(100, 6);
    expect(left.l).toBeCloseTo(right.l, 6);
    expect(left.r).toBeCloseTo(right.r, 6);
    expect(left.guides).toEqual(right.guides);
    expect(left.guides).toContain('v:100.000');
  });

  it('grid visible: grabbing either photo gives the same positions and guides', () => {
    // The selection's centre (70.3 %) is 0.3 from the 70 % grid line, nearer
    // than its far edge is to 100 % (0.7), so the centre wins — for both grabs.
    const left = dragGrabbing('l', true);
    const right = dragGrabbing('r', true);
    expect(left.l).toBeCloseTo(right.l, 6);
    expect(left.r).toBeCloseTo(right.r, 6);
    expect(left.guides).toEqual(right.guides);
    expect(left.guides).toContain('v:70.000');
  });
});
