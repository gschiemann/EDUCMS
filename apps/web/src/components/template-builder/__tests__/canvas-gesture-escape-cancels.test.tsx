/**
 * Owner-requested (2026-12-12, B20): Escape during a move, resize or rotate —
 * single or multi-select — CANCELS the gesture. Repro: drag a widget from
 * x 12 % to x 25 %, press Escape while still holding the pointer, release,
 * save → it stayed at 25 %, because Escape only ENDED the gesture (committing
 * it). Now the pre-gesture geometry comes back, no undo entry is left, the
 * release afterwards does nothing, and the Escape is claimed (default
 * prevented) so the shell does not also drop the selection.
 *
 * Also checked in a real browser (WebKit + Chromium):
 * tests/e2e/builder-overlay-shortcuts.spec.ts.
 */
import { render, act, fireEvent, screen } from '@testing-library/react';
import { DndContext } from '@dnd-kit/core';
import { useBuilderStore } from '../useBuilderStore';
import type { Zone } from '../types';

jest.mock('next/dynamic', () => () => function WidgetPreviewStub() {
  return <div data-widget-content="stub"><span>Widget</span></div>;
});
jest.mock('@/components/ui/app-dialog', () => ({ appAlert: jest.fn(), appConfirm: jest.fn(), appPrompt: jest.fn() }));
jest.mock('@/hooks/use-api', () => ({
  useTemplate: () => ({ data: undefined, isLoading: false }),
}));

import { BuilderCanvas } from '../BuilderCanvas';

const CANVAS = { left: 0, top: 0, width: 1000, height: 500 };
let rectSpy: jest.SpyInstance;
beforeAll(() => {
  const w = window as unknown as { PointerEvent?: typeof MouseEvent }; w.PointerEvent = w.PointerEvent || MouseEvent;
  rectSpy = jest.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(() => ({
    ...CANVAS, x: 0, y: 0, right: CANVAS.width, bottom: CANVAS.height, toJSON: () => ({}),
  } as DOMRect));
});
afterAll(() => rectSpy.mockRestore());

const zone = (over: Partial<Zone>): Zone => ({
  id: 'z', templateId: 't', name: 'Zone', widgetType: 'IMAGE',
  x: 0, y: 0, width: 10, height: 10, zIndex: 1, sortOrder: 0, defaultConfig: {}, ...over,
} as unknown as Zone);

function setup(selected: string[]) {
  useBuilderStore.setState((s) => ({
    zones: [zone({ id: 'a', name: 'A', x: 12, y: 20, width: 10, height: 20 }), zone({ id: 'b', name: 'B', x: 50, y: 20, width: 10, height: 20 })],
    selectedIds: selected, past: [], future: [], activeTransaction: false, previewMode: false,
    snapEnabled: false, showGrid: false, showGuides: false, isDirty: false,
    meta: { ...s.meta, screenWidth: 1920, screenHeight: 1080 },
  }));
  render(<DndContext><BuilderCanvas /></DndContext>);
}

const geometry = () => JSON.stringify(useBuilderStore.getState().zones.map((z) => [z.id, z.x, z.y, z.width, z.height, z.defaultConfig?._zoneRotation ?? 0]));
const zoneEl = (id: string) => document.querySelector(`[data-zone-id="${id}"]`) as HTMLElement;
const move = (x: number, y: number) => act(() => { fireEvent.pointerMove(window, { clientX: x, clientY: y, buttons: 1 }); });
const up = (x: number, y: number) => act(() => { fireEvent.pointerUp(window, { clientX: x, clientY: y }); });
/** Escape while the pointer is still held; returns whether it was claimed. */
const escape = () => { let claimed = false; act(() => { claimed = !fireEvent.keyDown(window, { key: 'Escape' }); }); return claimed; };

function expectCancelled(before: string, pastBefore: number) {
  expect(geometry()).toBe(before);
  expect(useBuilderStore.getState().past).toHaveLength(pastBefore);
  expect(useBuilderStore.getState().activeTransaction).toBe(false);
}

describe('B20 — Escape cancels a canvas gesture', () => {
  it('owner repro: drag 12 % → 25 %, Escape while held, release → back at 12 %, no undo entry', () => {
    setup(['a']);
    const before = geometry();
    act(() => { fireEvent.pointerDown(zoneEl('a'), { clientX: 170, clientY: 150, button: 0, buttons: 1 }); });
    move(240, 150);
    move(300, 150);
    expect(useBuilderStore.getState().zones.find((z) => z.id === 'a')!.x).toBeCloseTo(25);
    expect(escape()).toBe(true);
    expectCancelled(before, 0);
    // The release and any trailing move do nothing.
    move(400, 200);
    up(400, 200);
    expectCancelled(before, 0);
    expect(useBuilderStore.getState().selectedIds).toEqual(['a']);
  });

  it('a multi-select move is cancelled for every zone', () => {
    setup(['a', 'b']);
    const before = geometry();
    act(() => { fireEvent.pointerDown(zoneEl('b'), { clientX: 550, clientY: 150, button: 0, buttons: 1 }); });
    move(600, 200);
    move(650, 220);
    expect(geometry()).not.toBe(before);
    escape();
    up(650, 220);
    expectCancelled(before, 0);
  });

  it('a resize is cancelled', () => {
    setup(['a']);
    const before = geometry();
    act(() => { fireEvent.pointerDown(screen.getByRole('button', { name: 'Resize se' }), { clientX: 220, clientY: 200, button: 0, buttons: 1 }); });
    move(320, 260);
    expect(geometry()).not.toBe(before);
    escape();
    up(320, 260);
    expectCancelled(before, 0);
  });

  it('a rotate is cancelled', () => {
    setup(['a']);
    const before = geometry();
    act(() => { fireEvent.pointerDown(screen.getByRole('button', { name: 'Rotate selection' }), { clientX: 170, clientY: 60, button: 0, buttons: 1 }); });
    move(260, 150);
    expect(geometry()).not.toBe(before);
    escape();
    up(260, 150);
    expectCancelled(before, 0);
  });

  it('a group resize is cancelled', () => {
    setup(['a', 'b']);
    const before = geometry();
    act(() => { fireEvent.pointerDown(document.querySelector('[aria-label="Resize group se"]') as HTMLElement, { clientX: 600, clientY: 200, button: 0, buttons: 1 }); });
    move(700, 260);
    expect(geometry()).not.toBe(before);
    escape();
    up(700, 260);
    expectCancelled(before, 0);
  });

  it('control: releasing WITHOUT Escape keeps the move as one undo step', () => {
    setup(['a']);
    act(() => { fireEvent.pointerDown(zoneEl('a'), { clientX: 170, clientY: 150, button: 0, buttons: 1 }); });
    move(240, 150);
    move(300, 150);
    up(300, 150);
    expect(useBuilderStore.getState().zones.find((z) => z.id === 'a')!.x).toBeCloseTo(25);
    expect(useBuilderStore.getState().past).toHaveLength(1);
  });

  it('control: Escape with no gesture in progress is not claimed', () => {
    setup(['a']);
    expect(escape()).toBe(false);
  });
});
