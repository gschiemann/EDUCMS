/**
 * Owner-reported bugs (2026-12-12):
 *
 * B27 — tablet drag fails. On a 1180×820 touch viewport a touch-drag of a text
 * zone ended in `pointercancel` with no movement (the zone had no
 * `touch-action`, so the browser claimed the gesture to pan). With
 * `touch-action: none` it reached pointerup and STILL did not move: a touch
 * pointer is implicitly captured by the element it went down on, and moving
 * that capture to the canvas fires `lostpointercapture` on the zone, which
 * bubbled to the canvas's window listener and ended the gesture before the
 * first move. A cancelled gesture (pointercancel) also COMMITTED whatever had
 * moved so far, as an undo step.
 *
 * B26 — invisible keyboard focus. A Tab-focused zone matched :focus-visible but
 * drew nothing (the zone's inline `outline: none` beat every stylesheet rule),
 * so after Enter-selecting "First" and tabbing to "Second", Delete removed
 * "First" with no visible hint of which zone was which. Delete keeps acting on
 * the SELECTION (Shortcuts dialog: "Remove selected"); the focus ring is now a
 * visibly different mark from the selection ring.
 *
 * Real-browser checks: tests/e2e/builder-a11y-touch.spec.ts (Chromium touch
 * emulation + WebKit with hasTouch; focus ring pixels).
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
  id: 'z', templateId: 't', name: 'Zone', widgetType: 'TEXT',
  x: 0, y: 0, width: 10, height: 10, zIndex: 1, sortOrder: 0, defaultConfig: {}, ...over,
} as unknown as Zone);

function setup(selected: string[], extra: Partial<Zone> = {}) {
  useBuilderStore.setState((s) => ({
    zones: [zone({ id: 'a', name: 'First', x: 10, y: 20, width: 20, height: 20, ...extra }), zone({ id: 'b', name: 'Second', x: 50, y: 20, width: 20, height: 20 })],
    selectedIds: selected, past: [], future: [], activeTransaction: false, previewMode: false,
    snapEnabled: false, showGrid: false, showGuides: false, isDirty: false,
    meta: { ...s.meta, screenWidth: 1920, screenHeight: 1080 },
  }));
  return render(<DndContext><BuilderCanvas /></DndContext>);
}

const geometry = () => JSON.stringify(useBuilderStore.getState().zones.map((z) => [z.id, z.x, z.y, z.width, z.height]));
const zoneEl = (id: string) => document.querySelector(`[data-zone-id="${id}"]`) as HTMLElement;
const touch = { pointerType: 'touch', pointerId: 7, isPrimary: true };
const move = (x: number, y: number) => act(() => { fireEvent.pointerMove(window, { clientX: x, clientY: y, buttons: 1, ...touch }); });
const up = (x: number, y: number) => act(() => { fireEvent.pointerUp(window, { clientX: x, clientY: y, ...touch }); });
/** What a browser does when capture moves from the touched element to the canvas. */
const implicitCaptureHandoff = (from: Element) => act(() => { fireEvent(from, new Event('lostpointercapture', { bubbles: true })); });

describe('B27 — touch / pen drag and resize', () => {
  it('zones and handles claim touch gestures (touch-action: none); locked zones do not', () => {
    setup(['a']);
    expect(zoneEl('a').style.touchAction).toBe('none');
    expect(zoneEl('b').style.touchAction).toBe('none');
    expect(screen.getByRole('button', { name: 'Resize se' }).style.touchAction).toBe('none');
  });

  it('a locked zone leaves the gesture to the page (scroll / zoom stay usable over it)', () => {
    setup([], { locked: true });
    // (jsdom keeps an unset touch-action as undefined or '' — either way, not 'none'.)
    expect(zoneEl('a').style.touchAction || '').not.toBe('none');
    expect(zoneEl('b').style.touchAction).toBe('none');
  });

  it('owner repro: touch-drag a text zone from its body — the capture hand-off does not end the drag', () => {
    setup([]);
    // Start 9 px inside the zone's corner (zone a: x 100..300, y 100..200).
    act(() => { fireEvent.pointerDown(zoneEl('a').querySelector('[data-widget-content]') as HTMLElement, { clientX: 109, clientY: 109, button: 0, buttons: 1, ...touch }); });
    // First move crosses the 4 px threshold and starts the canvas drag…
    move(119, 112);
    // …which moves capture off the zone; the browser fires lostpointercapture on it.
    implicitCaptureHandoff(zoneEl('a'));
    for (let i = 2; i <= 12; i++) move(109 + i * 10, 109 + i * 3);
    up(229, 145);
    const a = useBuilderStore.getState().zones.find((z) => z.id === 'a')!;
    // 120 px right / 36 px down of a 1000×500 canvas, measured from the PRESS
    // (109,109) to the release (229,145): +12 % x, +7.2 % y. The travel up to
    // the 4 px threshold is part of the drag — a drag lands where the pointer
    // is released (this expectation used to allow the first step to be lost).
    expect(a.x).toBeCloseTo(22, 1);
    expect(a.y).toBeCloseTo(27.2, 1);
    expect(useBuilderStore.getState().past).toHaveLength(1);
    expect(useBuilderStore.getState().activeTransaction).toBe(false);
  });

  it('touch resize from a handle survives the capture hand-off', () => {
    setup(['a']);
    const handle = screen.getByRole('button', { name: 'Resize se' });
    act(() => { fireEvent.pointerDown(handle, { clientX: 300, clientY: 200, button: 0, buttons: 1, ...touch }); });
    implicitCaptureHandoff(handle);
    move(350, 230);
    up(350, 230);
    const a = useBuilderStore.getState().zones.find((z) => z.id === 'a')!;
    expect(a.width).toBeCloseTo(25);
    expect(a.height).toBeCloseTo(26);
    expect(useBuilderStore.getState().past).toHaveLength(1);
  });

  it('the CANVAS losing capture still ends the gesture (no stuck drag)', () => {
    const { container } = setup(['a']);
    act(() => { fireEvent.pointerDown(zoneEl('a'), { clientX: 120, clientY: 120, button: 0, buttons: 1, ...touch }); });
    move(170, 120);
    const canvas = container.querySelector('[data-template-canvas]') as HTMLElement;
    implicitCaptureHandoff(canvas);
    const after = geometry();
    move(400, 300);
    expect(geometry()).toBe(after);
    expect(useBuilderStore.getState().activeTransaction).toBe(false);
  });

  it('a cancelled gesture (pointercancel) restores the geometry and leaves no undo entry', () => {
    setup(['a']);
    const before = geometry();
    act(() => { fireEvent.pointerDown(zoneEl('a'), { clientX: 120, clientY: 120, button: 0, buttons: 1, ...touch }); });
    move(170, 140);
    expect(geometry()).not.toBe(before);
    act(() => { fireEvent.pointerCancel(window, { ...touch }); });
    expect(geometry()).toBe(before);
    expect(useBuilderStore.getState().past).toHaveLength(0);
    expect(useBuilderStore.getState().activeTransaction).toBe(false);
  });

  it('control: a mouse drag still moves and commits one undo step', () => {
    setup(['a']);
    act(() => { fireEvent.pointerDown(zoneEl('a'), { clientX: 120, clientY: 120, button: 0, buttons: 1, pointerType: 'mouse' }); });
    act(() => { fireEvent.pointerMove(window, { clientX: 270, clientY: 160, buttons: 1, pointerType: 'mouse' }); });
    act(() => { fireEvent.pointerUp(window, { clientX: 270, clientY: 160, pointerType: 'mouse' }); });
    expect(useBuilderStore.getState().zones.find((z) => z.id === 'a')!.x).toBeCloseTo(25);
    expect(useBuilderStore.getState().past).toHaveLength(1);
  });
});

describe('B26 — keyboard focus is visible and distinct from selection', () => {
  it('ships a :focus-visible ring for zones that differs from the selection ring', () => {
    setup(['a']);
    const css = Array.from(document.querySelectorAll('style')).map((s) => s.textContent || '').join('\n');
    const rule = /\[data-zone-id\]:focus-visible::after\s*\{([^}]*)\}/.exec(css);
    expect(rule).not.toBeNull();
    const body = rule![1];
    // Drawn on top of the widget, never steals a press, and not the selection's indigo.
    expect(body).toMatch(/pointer-events:\s*none/);
    expect(body).toMatch(/dashed/);
    expect(body.toLowerCase()).not.toContain('#6366f1');
    // The selection ring on a selected zone is untouched (it is the zone's own
    // outline / SelectionChrome; the focus ring is a separate layer).
    expect(zoneEl('a').style.outline).toContain('solid');
  });

  it('Tab moves focus without changing the selection; Enter selects the focused zone', () => {
    setup(['a']);
    act(() => { zoneEl('b').focus(); });
    expect(document.activeElement).toBe(zoneEl('b'));
    expect(useBuilderStore.getState().selectedIds).toEqual(['a']);
    act(() => { fireEvent.keyDown(zoneEl('b'), { key: 'Enter' }); });
    expect(useBuilderStore.getState().selectedIds).toEqual(['b']);
  });

  it('Shift+Enter adds the focused zone to the selection (multi-select kept)', () => {
    setup(['a']);
    act(() => { zoneEl('b').focus(); });
    act(() => { fireEvent.keyDown(zoneEl('b'), { key: 'Enter', shiftKey: true }); });
    expect(useBuilderStore.getState().selectedIds.sort()).toEqual(['a', 'b']);
  });
});
