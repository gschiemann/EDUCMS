/**
 * Owner-reported template-builder bugs (2026-12-12) — canvas and selection.
 *
 * B05  A square (1080×1080) design did not fit: the frame sized one axis and
 *      relied on `max-height: 100%` for the other, so Chromium drew 828×574
 *      (aspect broken) and WebKit 828×828 (taller than the area).
 * B08  Ctrl+D on two selected zones took two undos and selected one copy.
 * B11  Shift-clicking a second zone's body left only the first selected: the
 *      press added it and the click toggled it straight back out.
 * B12  Nudging a group into the canvas edge collapsed its spacing (50 % / 85 %
 *      15 %-wide widgets → 80 % / 85 % after Shift+Right ×3).
 * B13  A selection mixing a locked and an unlocked zone showed eight group
 *      resize handles that did nothing.
 *
 * The layout half of B05/B06 and the pointer half of B11 are also checked in a
 * real browser (WebKit + Chromium): tests/e2e/builder-canvas-selection.spec.ts.
 */
import { render, act, fireEvent, screen } from '@testing-library/react';
import { DndContext } from '@dnd-kit/core';
import { fitFrameSize, canvasFrameStyle } from '../canvas-frame-style';
import { groupNudgeDelta } from '../group-nudge';
import { useBuilderStore } from '../useBuilderStore';
import type { Template, Zone } from '../types';

jest.mock('next/dynamic', () => () => function WidgetPreviewStub() {
  return <div data-widget-content="stub"><span id="body">Photo</span></div>;
});
jest.mock('@/components/ui/app-dialog', () => ({ appAlert: jest.fn(), appConfirm: jest.fn(), appPrompt: jest.fn() }));
jest.mock('@/hooks/use-api', () => ({
  useTemplate: () => ({ data: undefined, isLoading: false }),
  useTemplateUsageSummary: () => ({ data: undefined }),
  useUpdateTemplate: () => ({ mutateAsync: jest.fn() }),
  useUpdateTemplateZones: () => ({ mutateAsync: jest.fn() }),
  useCreateTemplate: () => ({ mutateAsync: jest.fn() }),
  useDeleteTemplate: () => ({ mutateAsync: jest.fn() }),
  useTemplateVersions: () => ({ data: [], isLoading: false }),
  useRestoreTemplateVersion: () => ({ mutateAsync: jest.fn() }),
}));

import { BuilderZone } from '../BuilderZone';
import { BuilderCanvas } from '../BuilderCanvas';

// jsdom has no PointerEvent; the handlers only read clientX/clientY + modifier keys.
beforeAll(() => { const w = window as unknown as { PointerEvent?: typeof MouseEvent }; w.PointerEvent = w.PointerEvent || MouseEvent; });

const zone = (over: Partial<Zone>): Zone => ({
  id: 'z', templateId: 't', name: 'Zone', widgetType: 'IMAGE',
  x: 0, y: 0, width: 10, height: 10, zIndex: 1, sortOrder: 0, defaultConfig: {}, ...over,
} as unknown as Zone);

function resetStore(zones: Zone[]) {
  useBuilderStore.setState((s) => ({
    zones, selectedIds: [], past: [], future: [], activeTransaction: false, previewMode: false,
    meta: { ...s.meta, screenWidth: 1920, screenHeight: 1080 },
  }));
}

describe('B05 — the frame fits both axes and keeps its aspect', () => {
  // The canvas area at a 1280×720 viewport with the side panels and bottom bar.
  const area = { width: 828, height: 574 };

  it('a square design fits the SHORT axis and stays square', () => {
    const fit = fitFrameSize(1, area)!;
    expect(fit.width).toBeCloseTo(574);
    expect(fit.height).toBeCloseTo(574);
    const s = canvasFrameStyle(1, 1, area);
    expect(s.width).toBe(574);
    expect(s.height).toBe(574);
  });

  it('16:9 is width-limited, a portrait strip height-limited, both inside the area', () => {
    for (const ar of [16 / 9, 9 / 16, 320 / 1080, 4 / 3, 1]) {
      for (const a of [area, { width: 1100, height: 700 }, { width: 1500, height: 880 }]) {
        const s = canvasFrameStyle(ar, 1, a);
        const w = s.width as number; const h = s.height as number;
        expect(w).toBeLessThanOrEqual(a.width);
        expect(h).toBeLessThanOrEqual(a.height);
        expect(Math.abs(w / h - ar)).toBeLessThan(0.02 * ar + 2 / h);
        // and it FILLS one axis (to the floored pixel)
        expect(Math.max(a.width - w, a.height - h) >= 0 && Math.min(a.width - w, a.height - h)).toBeLessThan(2);
      }
    }
  });

  it('zoom scales the fitted box (150 % overflows, 50 % halves)', () => {
    expect(canvasFrameStyle(1, 1.5, area).width).toBe(861);
    expect(canvasFrameStyle(1, 0.5, area).height).toBe(287);
    expect(canvasFrameStyle(1, 1.5, area).margin).toBe('auto');
  });
});

describe('B06 — the canvas area does not centre an overflowing frame', () => {
  it('the scroll area has no justify-content/align-items centring (it clips the left/top edge)', () => {
    resetStore([zone({ id: 'a' })]);
    const { container } = render(<DndContext><BuilderCanvas /></DndContext>);
    const area = container.querySelector('[data-builder-canvas-area]') as HTMLElement;
    expect(area).not.toBeNull();
    expect(area.className).not.toMatch(/\bjustify-center\b/);
    expect(area.className).not.toMatch(/\bitems-center\b/);
    expect(area.className).toMatch(/\boverflow-auto\b/);
  });
});

describe('B08 — one duplicate is one undo', () => {
  it('duplicating two zones is ONE history entry, selects both copies, and redo brings both back', () => {
    resetStore([zone({ id: 'h', name: 'Headline', x: 10 }), zone({ id: 'd', name: 'Date', x: 40 })]);
    const store = useBuilderStore.getState();
    act(() => { store.select(['h', 'd']); });
    let copies: string[] = [];
    act(() => { copies = useBuilderStore.getState().duplicateZones(['h', 'd']); });
    expect(useBuilderStore.getState().zones).toHaveLength(4);
    expect(copies).toHaveLength(2);
    expect([...useBuilderStore.getState().selectedIds].sort()).toEqual([...copies].sort());

    act(() => { useBuilderStore.getState().undo(); });
    expect(useBuilderStore.getState().zones.map((z) => z.id)).toEqual(['h', 'd']);

    act(() => { useBuilderStore.getState().redo(); });
    expect(useBuilderStore.getState().zones).toHaveLength(4);
  });

  it('duplicateZone (single) still returns the copy id and selects it', () => {
    resetStore([zone({ id: 'h' })]);
    let id: string | null = null;
    act(() => { id = useBuilderStore.getState().duplicateZone('h'); });
    expect(id).toBeTruthy();
    expect(useBuilderStore.getState().selectedIds).toEqual([id]);
  });
});

describe('B11 — Shift-click on a zone body toggles membership once', () => {
  function Harness({ zones }: { zones: Zone[] }) {
    const selectedIds = useBuilderStore((s) => s.selectedIds);
    const select = useBuilderStore((s) => s.select);
    return (
      <>
        {zones.map((z) => (
          <BuilderZone
            key={z.id}
            zone={z}
            selected={selectedIds.includes(z.id)}
            previewMode={false}
            onPointerDown={() => {}}
            onResizePointerDown={() => {}}
            onSelect={(e, id) => select([id], e.shiftKey || e.metaKey || e.ctrlKey)}
            onConfigChange={() => {}}
          />
        ))}
      </>
    );
  }

  function shiftClickBody(container: HTMLElement, id: string, mods: { shiftKey?: boolean } = {}) {
    const body = container.querySelector(`[data-zone-id="${id}"] #body`) as HTMLElement;
    fireEvent.pointerDown(body, { clientX: 10, clientY: 10, button: 0, ...mods });
    fireEvent.pointerUp(window, { ...mods });
    fireEvent.click(body, { ...mods });
  }

  it('click one image, Shift-click another → both selected; Shift-click it again → only it leaves', () => {
    const zs = [zone({ id: 'img1', x: 0 }), zone({ id: 'img2', x: 50 })];
    resetStore(zs);
    const { container } = render(<Harness zones={zs} />);
    shiftClickBody(container, 'img1');
    expect(useBuilderStore.getState().selectedIds).toEqual(['img1']);
    shiftClickBody(container, 'img2', { shiftKey: true });
    expect([...useBuilderStore.getState().selectedIds].sort()).toEqual(['img1', 'img2']);
    shiftClickBody(container, 'img2', { shiftKey: true });
    expect(useBuilderStore.getState().selectedIds).toEqual(['img1']);
  });
});

describe('B12 — a group nudge keeps its spacing', () => {
  const pair = [{ x: 50, y: 10, width: 15, height: 10 }, { x: 85, y: 30, width: 15, height: 10 }];

  it('the common delta is clamped by the group bounds', () => {
    expect(groupNudgeDelta(pair, 10, 0)).toBeNull();               // already against the right wall
    expect(groupNudgeDelta(pair, -10, 0)).toEqual({ dx: -10, dy: 0 });
    expect(groupNudgeDelta(pair, 0, 100)).toEqual({ dx: 0, dy: 60 }); // bottom edge 40 → 100
    expect(groupNudgeDelta(pair, 0, -20)).toEqual({ dx: 0, dy: -10 }); // top 10 → 0
    expect(groupNudgeDelta([{ ...pair[0], locked: true }], 1, 0)).toBeNull();
  });

  it('Shift+Right ×3 through the editor keeps 50 % / 85 % (no overlap); Shift+Left keeps the 35 % offset', () => {
    // Exercised through the store path BuilderShell uses.
    resetStore([zone({ id: 'a', ...pair[0] }), zone({ id: 'b', ...pair[1] })]);
    const nudge = (dx: number, dy: number) => {
      const s = useBuilderStore.getState();
      const d = groupNudgeDelta(s.zones.filter((z) => ['a', 'b'].includes(z.id)), dx, dy);
      if (!d) return;
      s.updateZones(['a', 'b'], (z) => ({ x: z.x + d.dx, y: z.y + d.dy }));
    };
    act(() => { nudge(10, 0); nudge(10, 0); nudge(10, 0); });
    const xs = () => useBuilderStore.getState().zones.map((z) => z.x);
    expect(xs()).toEqual([50, 85]);
    act(() => { for (let i = 0; i < 8; i++) nudge(-10, 0); });
    expect(xs()).toEqual([0, 35]);
  });
});

describe('B13 — a selection with a locked zone offers no inert resize handles', () => {
  it('mixed lock: no group handles, a note explains why; all unlocked: eight handles', () => {
    resetStore([zone({ id: 'a', x: 10, y: 20 }), zone({ id: 'b', x: 50, y: 50, locked: true } as Partial<Zone>)]);
    act(() => { useBuilderStore.getState().select(['a', 'b']); });
    const { container, unmount } = render(<DndContext><BuilderCanvas /></DndContext>);
    expect(container.querySelector('[data-group-selection-box]')).not.toBeNull();
    expect(container.querySelectorAll('[aria-label^="Resize group"]')).toHaveLength(0);
    expect(screen.getByTestId('group-resize-locked').textContent).toMatch(/locked/i);
    unmount();

    resetStore([zone({ id: 'a', x: 10, y: 20 }), zone({ id: 'b', x: 50, y: 50 })]);
    act(() => { useBuilderStore.getState().select(['a', 'b']); });
    const again = render(<DndContext><BuilderCanvas /></DndContext>);
    expect(again.container.querySelectorAll('[aria-label^="Resize group"]')).toHaveLength(8);
    expect(again.queryByTestId('group-resize-locked')).toBeNull();
  });
});

// Keep the Template type import meaningful for readers of the fixtures.
export type _T = Template;
