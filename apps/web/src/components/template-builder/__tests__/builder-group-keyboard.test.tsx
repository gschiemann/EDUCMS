/**
 * Owner-reported bugs (2026-12-12), through BuilderShell's real keyboard
 * handler:
 *  B08 — Ctrl+D on two selected zones must be ONE undo step and select both copies.
 *  B12 — arrow-nudging a group into the canvas edge must keep its spacing.
 * Unit coverage of the helpers: builder-canvas-selection.test.tsx.
 */
import { render, act, fireEvent } from '@testing-library/react';
import { BuilderShell } from '../BuilderShell';
import { useBuilderStore } from '../useBuilderStore';
import type { Template } from '../types';

const metaMutate = jest.fn();
const zonesMutate = jest.fn();
const createMutate = jest.fn();
const routerPush = jest.fn();
const toolbarProps: Array<Record<string, unknown>> = [];
jest.mock('next/navigation', () => ({ useRouter: () => ({ push: routerPush, replace: jest.fn() }), useParams: () => ({ schoolId: 's1' }), usePathname: () => '/s1/templates/builder/tpl-1', useSearchParams: () => new URLSearchParams() }));
jest.mock('@/hooks/use-api', () => ({
  useTemplateUsageSummary: () => ({ data: undefined }),
  useUpdateTemplate: () => ({ mutateAsync: (...a: unknown[]) => metaMutate(...a) }),
  useUpdateTemplateZones: () => ({ mutateAsync: (...a: unknown[]) => zonesMutate(...a) }),
  // 2026-12-12 — Save is one request (PUT /templates/:id/document) and it carries
  // the layout, so it answers through the same mock as the layout write.
  useSaveTemplateDocument: () => ({ mutateAsync: (...a: unknown[]) => zonesMutate(...a) }),
  useCreateTemplate: () => ({ mutateAsync: (...a: unknown[]) => createMutate(...a) }),
  useDeleteTemplate: () => ({ mutateAsync: jest.fn() }),
  useTemplateVersions: () => ({ data: [], isLoading: false }),
  useRestoreTemplateVersion: () => ({ mutateAsync: jest.fn() }),
  useTemplate: () => ({ data: undefined, isLoading: false }),
}));
jest.mock('@/lib/put-on-screen', () => ({ usePutOnScreen: () => ({ putOnScreen: jest.fn(), puttingOnScreenId: null }) }));
jest.mock('@/lib/api-client', () => ({ apiFetch: jest.fn().mockResolvedValue([]) }));
jest.mock('@/components/ui/app-dialog', () => ({ appConfirm: jest.fn(), appPrompt: jest.fn(), appAlert: jest.fn() }));
jest.mock('../BuilderToolbar', () => {
  const actual = jest.requireActual('../BuilderToolbar');
  return { ...actual, BuilderToolbar: (p: Record<string, unknown>) => { toolbarProps.push(p); return null; } };
});
jest.mock('../BuilderCanvas', () => ({ BuilderCanvas: () => null }));
jest.mock('../CanvasContextMenu', () => ({ CanvasContextMenu: () => null }));
jest.mock('../VariantPicker', () => ({ VariantPicker: () => null }));
jest.mock('../../apps/AppLibraryPanel', () => ({ AppLibraryPanel: () => null }));
jest.mock('../LayersPanel', () => ({ LayersPanel: () => null }));
jest.mock('../ScenesPanel', () => ({ ScenesPanel: () => null }));
jest.mock('../PropertiesPanel', () => ({ PropertiesPanel: () => null, CanvasBackdropSection: () => null, AssetLibraryModal: () => null, measureZoneFontSize: () => 12 }));
jest.mock('../BrandKitPanel', () => ({ BrandKitPanel: () => null }));
jest.mock('../SuggestionsPanel', () => ({ SuggestionsPanel: () => null }));
jest.mock('../BackgroundPanel', () => ({ BackgroundPanel: () => null }));
jest.mock('../TemplatePreviewModal', () => ({ TemplatePreviewModal: () => null }));

type Z = Template['zones'][number];
function makeTemplate(zones: Array<Partial<Z>>): Template {
  return {
    id: 'tpl-1', name: 'Board', description: '', screenWidth: 1920, screenHeight: 1080, bgColor: '', bgGradient: '', bgImage: '', isSystem: false,
    zones: zones as unknown as Template['zones'], scenes: [], updatedAt: '2026-12-12T00:00:00.000Z',
  };
}
const key = (k: string, mods: Record<string, boolean> = {}) => act(() => { fireEvent.keyDown(window, { key: k, ...mods }); });

beforeEach(() => { toolbarProps.length = 0; try { window.localStorage.clear(); } catch { /* jsdom */ } });

describe('B08 — Ctrl+D on a multi-selection', () => {
  it('one undo restores the two originals; redo restores both copies; both copies are selected', () => {
    render(<BuilderShell template={makeTemplate([
      { id: 'headline', name: 'Headline', widgetType: 'CLOCK', x: 10, y: 10, width: 30, height: 10, zIndex: 1, sortOrder: 0, defaultConfig: {} },
      { id: 'date', name: 'Date', widgetType: 'CLOCK', x: 10, y: 40, width: 30, height: 10, zIndex: 2, sortOrder: 1, defaultConfig: {} },
    ])} onBack={() => {}} onSaved={() => {}} />);
    act(() => { useBuilderStore.getState().select(['headline', 'date']); });
    key('d', { ctrlKey: true });
    const s = useBuilderStore.getState();
    expect(s.zones).toHaveLength(4);
    const copies = s.zones.filter((z) => !['headline', 'date'].includes(z.id)).map((z) => z.id);
    expect([...s.selectedIds].sort()).toEqual([...copies].sort());
    key('z', { ctrlKey: true });
    expect(useBuilderStore.getState().zones.map((z) => z.id)).toEqual(['headline', 'date']);
    key('y', { ctrlKey: true });
    expect(useBuilderStore.getState().zones.map((z) => z.id).sort()).toEqual(['date', 'headline', ...copies].sort());
  });
});

describe('B12 — nudging a group keeps relative offsets', () => {
  function mount() {
    render(<BuilderShell template={makeTemplate([
      { id: 'a', name: 'A', widgetType: 'CLOCK', x: 50, y: 20, width: 15, height: 10, zIndex: 1, sortOrder: 0, defaultConfig: {} },
      { id: 'b', name: 'B', widgetType: 'CLOCK', x: 85, y: 60, width: 15, height: 10, zIndex: 2, sortOrder: 1, defaultConfig: {} },
    ])} onBack={() => {}} onSaved={() => {}} />);
    act(() => { useBuilderStore.getState().select(['a', 'b']); });
  }
  const pos = () => useBuilderStore.getState().zones.map((z) => [z.x, z.y]);

  it('Shift+Right ×3 at the right wall leaves 50 % / 85 % (no overlap)', () => {
    mount();
    key('ArrowRight', { shiftKey: true }); key('ArrowRight', { shiftKey: true }); key('ArrowRight', { shiftKey: true });
    expect(pos()).toEqual([[50, 20], [85, 60]]);
  });

  it('all four directions, arrow and Shift+arrow, move the block by one clamped delta', () => {
    mount();
    for (let i = 0; i < 7; i++) key('ArrowLeft', { shiftKey: true });   // left edge 50 → 0, then stops
    expect(pos()).toEqual([[0, 20], [35, 60]]);
    for (let i = 0; i < 4; i++) key('ArrowDown', { shiftKey: true });   // bottom 70 → 100 (+30), then stops
    expect(pos()).toEqual([[0, 50], [35, 90]]);
    key('ArrowUp'); key('ArrowRight');
    expect(pos()).toEqual([[1, 49], [36, 89]]);
    for (let i = 0; i < 60; i++) key('ArrowUp');                          // top 49 → 0
    expect(pos()).toEqual([[1, 0], [36, 40]]);
  });
});
