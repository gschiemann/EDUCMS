/**
 * Owner-reported bug (2026-12-12): Tab reached the eight group-resize handles
 * although they were hidden from assistive technology. Repro: Shift-select two
 * unlocked images, start on the last selected canvas object, press Tab → DOM
 * focus walked all eight handle buttons inside an `aria-hidden` container, and
 * a role lookup exposed none of them. A focusable element inside an
 * aria-hidden subtree is a keyboard trap for a screen-reader user: focus lands
 * on something that is announced as nothing.
 *
 * Choice (a): the handles are real, labelled controls. Properties offers no
 * width/height for a multi-selection (only align / distribute), so there was no
 * keyboard-reachable equivalent to fall back to. Arrow keys on a handle resize
 * the group from that handle (1 % steps, Shift = 10 %, Alt = 0.1 %), one undo
 * step per press, without also nudging (the shell's arrow-key move must not
 * run). Focus shows the same amber ring as a focused zone.
 *
 * Browser check: tests/e2e/builder-a11y-touch.spec.ts (Chromium + WebKit).
 */
import { render, act, fireEvent, screen } from '@testing-library/react';
import { DndContext } from '@dnd-kit/core';
import { useBuilderStore } from '../useBuilderStore';
import type { Zone } from '../types';
import en from '@/i18n/messages/en.json';
import es from '@/i18n/messages/es.json';
import zh from '@/i18n/messages/zh.json';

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
    zones: [zone({ id: 'a', name: 'Photo A', x: 12, y: 20, width: 10, height: 20 }), zone({ id: 'b', name: 'Photo B', x: 50, y: 20, width: 10, height: 20 })],
    selectedIds: selected, past: [], future: [], activeTransaction: false, previewMode: false,
    snapEnabled: false, showGrid: false, showGuides: false, isDirty: false,
    meta: { ...s.meta, screenWidth: 1920, screenHeight: 1080 },
  }));
  return render(<DndContext><BuilderCanvas /></DndContext>);
}

const FOCUSABLE = 'button, a[href], input, select, textarea, [tabindex]';
/** Every element Tab can reach inside the canvas, with whether AT can see it. */
function tabStops() {
  return Array.from(document.querySelectorAll<HTMLElement>(`[data-template-canvas] :is(${FOCUSABLE})`))
    .filter((el) => el.tabIndex >= 0 && !(el as HTMLButtonElement).disabled)
    .map((el) => ({ el, hidden: !!el.closest('[aria-hidden="true"]') }));
}
const geo = (id: string) => {
  const z = useBuilderStore.getState().zones.find((zz) => zz.id === id)!;
  return { x: z.x, y: z.y, width: z.width, height: z.height };
};

describe('group resize handles are real controls, never focusable-but-hidden', () => {
  it('owner repro: with two images selected, no tab stop sits inside an aria-hidden subtree', () => {
    setup(['a', 'b']);
    const stops = tabStops();
    expect(stops.filter((s) => s.el.getAttribute('aria-label')?.startsWith('Resize group'))).toHaveLength(8);
    expect(stops.filter((s) => s.hidden).map((s) => s.el.getAttribute('aria-label'))).toEqual([]);
  });

  it('all eight handles are exposed to role lookup, each with a name and keyboard instructions', () => {
    setup(['a', 'b']);
    for (const h of ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']) {
      const btn = screen.getByRole('button', { name: `Resize group ${h}` });
      expect(btn).toHaveAttribute('title', en.builderCanvas.groupResizeKeys);
      expect(btn).toHaveAttribute('aria-keyshortcuts', 'ArrowUp ArrowDown ArrowLeft ArrowRight');
    }
  });

  it('single selection: its handles are not inside an aria-hidden subtree either', () => {
    setup(['a']);
    const stops = tabStops();
    expect(stops.filter((s) => s.el.getAttribute('aria-label')?.startsWith('Resize '))).toHaveLength(8);
    expect(stops.filter((s) => s.hidden)).toEqual([]);
  });

  it('arrow keys resize the group from the focused handle — one undo step each, no nudge', () => {
    setup(['a', 'b']);
    const se = screen.getByRole('button', { name: 'Resize group se' });
    const onWindowKey = jest.fn();
    window.addEventListener('keydown', onWindowKey);
    act(() => { se.focus(); });
    act(() => { fireEvent.keyDown(se, { key: 'ArrowRight' }); });
    // Box was x 12 → 60 (48 % wide); +1 % from the right edge scales it to 49 %.
    expect(geo('a').x).toBeCloseTo(12);
    expect(geo('a').width).toBeCloseTo(10 * 49 / 48);
    expect(geo('b').x).toBeCloseTo(12 + 38 * 49 / 48);
    expect(useBuilderStore.getState().past).toHaveLength(1);
    act(() => { fireEvent.keyDown(se, { key: 'ArrowDown', shiftKey: true }); });
    expect(geo('a').height).toBeCloseTo(30); // 20 % tall box + 10 %
    expect(geo('a').y).toBeCloseTo(20);
    expect(useBuilderStore.getState().past).toHaveLength(2);
    // The press is claimed: the shell's arrow-key nudge never sees it.
    expect(onWindowKey).not.toHaveBeenCalled();
    window.removeEventListener('keydown', onWindowKey);
  });

  it('the west handle grows the group to the left; it never shrinks below the 3 % floor', () => {
    setup(['a', 'b']);
    const w = screen.getByRole('button', { name: 'Resize group w' });
    act(() => { fireEvent.keyDown(w, { key: 'ArrowLeft' }); });
    expect(geo('a').x).toBeCloseTo(11);
    expect(geo('b').x + geo('b').width).toBeCloseTo(60);
    for (let i = 0; i < 10; i++) act(() => { fireEvent.keyDown(w, { key: 'ArrowRight', shiftKey: true }); });
    const left = geo('a').x; const right = geo('b').x + geo('b').width;
    expect(right - left).toBeCloseTo(3);
  });

  it('other keys are left alone (Tab still moves on)', () => {
    setup(['a', 'b']);
    const se = screen.getByRole('button', { name: 'Resize group se' });
    expect(fireEvent.keyDown(se, { key: 'Tab' })).toBe(true); // not default-prevented
    expect(useBuilderStore.getState().past).toHaveLength(0);
  });

  it('a focused handle gets the amber focus ring', () => {
    setup(['a', 'b']);
    const css = Array.from(document.querySelectorAll('style')).map((s) => s.textContent || '').join('\n');
    expect(css).toMatch(/\[data-group-selection-box\] button:focus-visible\s*\{[^}]*outline:\s*3px solid #f59e0b/);
  });

  it('the keyboard instructions ship in en, es and zh', () => {
    for (const catalog of [en, es, zh] as Array<{ builderCanvas: Record<string, unknown> }>) {
      expect(typeof catalog.builderCanvas.groupResizeKeys).toBe('string');
    }
  });
});
