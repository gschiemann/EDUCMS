/**
 * Properties → "Position & size" number fields (2026-12-13, owner-reported).
 *
 * 1. Ctrl+S with a number field still focused saved the PREVIOUS value. The
 *    field keeps what the operator types as a local draft and only writes it
 *    on blur or Enter, so a keyboard save (focus never left the field) sent
 *    the old position while the field showed the new one. Every save now
 *    first commits any in-progress field value; an invalid one shows its
 *    correction and the save carries that corrected, visible value.
 * 2. Enter wrote the value and then the blur Enter triggers wrote it again.
 *    Enter, Tab and a click away are each exactly one undo step; Redo
 *    restores it in one step; typing the value already there is no step and
 *    does not mark the template unsaved.
 */
import { render as rtlRender, act, fireEvent, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactElement } from 'react';
import { BuilderShell } from '../BuilderShell';
import { useBuilderStore } from '../useBuilderStore';
import type { Template, Zone } from '../types';

const metaMutate = jest.fn();
const zonesMutate = jest.fn();
const toolbarProps: Array<Record<string, unknown>> = [];
jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn(), replace: jest.fn() }), useParams: () => ({ schoolId: 's1' }), usePathname: () => '/s1/templates/builder/tpl-1', useSearchParams: () => new URLSearchParams() }));
jest.mock('@/hooks/use-api', () => ({
  ...jest.requireActual('@/hooks/use-api'),
  useTemplateUsageSummary: () => ({ data: undefined }),
  useUpdateTemplate: () => ({ mutateAsync: (...a: unknown[]) => metaMutate(...a) }),
  useUpdateTemplateZones: () => ({ mutateAsync: (...a: unknown[]) => zonesMutate(...a) }),
  // The editor saves in one request; it carries the same `zones` the layout write did.
  useSaveTemplateDocument: () => ({ mutateAsync: (...a: unknown[]) => zonesMutate(...a) }),
  useCreateTemplate: () => ({ mutateAsync: jest.fn() }),
  useDeleteTemplate: () => ({ mutateAsync: jest.fn() }),
  useTemplateVersions: () => ({ data: [], isLoading: false }),
  useRestoreTemplateVersion: () => ({ mutateAsync: jest.fn() }),
  useTemplate: () => ({ data: undefined, isLoading: false }),
}));
jest.mock('@/lib/put-on-screen', () => ({ usePutOnScreen: () => ({ putOnScreen: jest.fn(), puttingOnScreenId: null }) }));
jest.mock('@/lib/api-client', () => ({ ...jest.requireActual('@/lib/api-client'), apiFetch: jest.fn(() => new Promise(() => undefined)) }));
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
// BuilderShell's own panel slot is stubbed; the test mounts the REAL panel
// next to it (below) so the field and the save share one store and one window.
jest.mock('../PropertiesPanel', () => ({ PropertiesPanel: () => null, CanvasBackdropSection: () => null, AssetLibraryModal: () => null, measureZoneFontSize: () => 12 }));
jest.mock('../BrandKitPanel', () => ({ BrandKitPanel: () => null }));
jest.mock('../SuggestionsPanel', () => ({ SuggestionsPanel: () => null }));
jest.mock('../BackgroundPanel', () => ({ BackgroundPanel: () => null }));
jest.mock('../TemplatePreviewModal', () => ({ TemplatePreviewModal: () => null }));

const { PropertiesPanel: RealPropertiesPanel } = jest.requireActual('../PropertiesPanel') as typeof import('../PropertiesPanel');

const TEXT: Partial<Zone> = { id: 'zone-1', name: 'Title', widgetType: 'TEXT', x: 10, y: 20, width: 30, height: 12, zIndex: 0, sortOrder: 0, defaultConfig: { content: 'Hello', _zoneRotation: 0, _zoneOpacity: 1 } };

function makeTemplate(): Template {
  return {
    id: 'tpl-1', name: 'Lobby', description: '', screenWidth: 1920, screenHeight: 1080, bgColor: '', bgGradient: '', bgImage: '', isSystem: false,
    zones: [TEXT] as unknown as Template['zones'], scenes: [], updatedAt: '2026-12-13T00:00:00.000Z',
  };
}

const render = (ui: ReactElement) => rtlRender(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, enabled: false } } })}>{ui}</QueryClientProvider>);

const st = () => useBuilderStore.getState();
const zone = () => st().zones.find((z) => z.id === 'zone-1') as Zone;
const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });
const sentZone = (call = 0) => (zonesMutate.mock.calls[call][0] as { zones: Array<Record<string, unknown>> }).zones[0];

function mountEditor(opts: { px?: boolean } = {}) {
  render(<><BuilderShell template={makeTemplate()} onBack={() => {}} onSaved={() => {}} /><RealPropertiesPanel /></>);
  act(() => { st().select('zone-1'); });
  fireEvent.click(screen.getByRole('button', { name: /Position & size \(advanced\)/i }));
  if (opts.px) fireEvent.click(screen.getByRole('tab', { name: 'px' }));
}

/** Type into a field and leave the caret there (no blur, no Enter). */
function typeAndStay(label: string, text: string): HTMLInputElement {
  const input = screen.getByLabelText(label) as HTMLInputElement;
  act(() => { input.focus(); });
  fireEvent.change(input, { target: { value: text } });
  expect(document.activeElement).toBe(input);
  return input;
}

beforeEach(() => {
  metaMutate.mockReset(); zonesMutate.mockReset();
  metaMutate.mockResolvedValue({ id: 'tpl-1', updatedAt: '2026-12-13T00:00:01.000Z' });
  zonesMutate.mockResolvedValue({ updatedAt: '2026-12-13T00:00:01.500Z' });
  toolbarProps.length = 0;
  try { window.localStorage.clear(); } catch { /* jsdom */ }
});

describe('a save commits the number the field shows', () => {
  it('the owner\'s steps: X is 10%, type 35, Ctrl+S without leaving the field — the save carries 35', async () => {
    mountEditor();
    const input = typeAndStay('X (%)', '35');
    act(() => { fireEvent.keyDown(input, { key: 's', ctrlKey: true }); });
    await flush();
    expect(zonesMutate).toHaveBeenCalledTimes(1);
    expect(sentZone().x).toBe(35);
    expect(zone().x).toBe(35);
    expect(input.value).toBe('35');
  });

  it('Cmd+S does the same', async () => {
    mountEditor();
    const input = typeAndStay('Y (%)', '44');
    act(() => { fireEvent.keyDown(input, { key: 's', metaKey: true }); });
    await flush();
    expect(sentZone().y).toBe(44);
  });

  it('on a template that already has unsaved edits', async () => {
    mountEditor();
    act(() => { st().updateZone('zone-1', { y: 30 }, true); });
    expect(st().isDirty).toBe(true);
    const input = typeAndStay('Width (%)', '25');
    act(() => { fireEvent.keyDown(input, { key: 's', ctrlKey: true }); });
    await flush();
    expect(sentZone()).toMatchObject({ y: 30, width: 25 });
  });

  it.each([
    ['X (%)', '35', { x: 35 }],
    ['Y (%)', '40', { y: 40 }],
    ['Width (%)', '45', { width: 45 }],
    ['Height (%)', '33', { height: 33 }],
  ] as Array<[string, string, Record<string, number>]>)('percent mode: %s typed as %s is saved', async (label, text, expected) => {
    mountEditor();
    typeAndStay(label, text);
    act(() => { fireEvent.keyDown(document.activeElement as Element, { key: 's', ctrlKey: true }); });
    await flush();
    expect(sentZone()).toMatchObject(expected);
  });

  it.each([
    ['X (px)', '480', { x: 25 }],
    ['Y (px)', '540', { y: 50 }],
    ['Width (px)', '960', { width: 50 }],
    ['Height (px)', '216', { height: 20 }],
  ] as Array<[string, string, Record<string, number>]>)('pixel mode: %s typed as %s is saved', async (label, text, expected) => {
    mountEditor({ px: true });
    typeAndStay(label, text);
    act(() => { fireEvent.keyDown(document.activeElement as Element, { key: 's', ctrlKey: true }); });
    await flush();
    expect(sentZone()).toMatchObject(expected);
  });

  it('rotation and opacity are saved', async () => {
    mountEditor();
    typeAndStay('Rotation (°)', '15');
    act(() => { fireEvent.keyDown(document.activeElement as Element, { key: 's', ctrlKey: true }); });
    await flush();
    expect((sentZone(0).defaultConfig as Record<string, number>)._zoneRotation).toBe(15);

    typeAndStay('Opacity (0–1)', '0.4');
    act(() => { fireEvent.keyDown(document.activeElement as Element, { key: 's', ctrlKey: true }); });
    await flush();
    expect((sentZone(1).defaultConfig as Record<string, number>)._zoneOpacity).toBe(0.4);
  });

  it('the toolbar Save button while the field still has focus', async () => {
    mountEditor();
    typeAndStay('X (%)', '35');
    const onSave = toolbarProps[toolbarProps.length - 1].onSave as () => Promise<void>;
    await act(async () => { await onSave(); });
    await flush();
    expect(sentZone().x).toBe(35);
  });

  it('an out-of-range value shows its correction and the save carries the corrected, visible value', async () => {
    mountEditor();
    const input = typeAndStay('X (%)', '150');
    act(() => { fireEvent.keyDown(input, { key: 's', ctrlKey: true }); });
    await flush();
    // The field clamps to 100, then the canvas keeps the 30%-wide layer on it: x = 70.
    expect(sentZone().x).toBe(70);
    expect(input.value).toBe('70');
  });

  it('an empty value shows the value it keeps, and the save carries that', async () => {
    mountEditor();
    const input = typeAndStay('X (%)', '');
    act(() => { fireEvent.keyDown(input, { key: 's', ctrlKey: true }); });
    await flush();
    expect(sentZone().x).toBe(10);
    expect(input.value).toBe('10');
  });

  it('after the save the field is clean: leaving it does not dirty the template again', async () => {
    mountEditor();
    const input = typeAndStay('X (%)', '35');
    act(() => { fireEvent.keyDown(input, { key: 's', ctrlKey: true }); });
    await flush();
    expect(st().isDirty).toBe(false);
    act(() => { fireEvent.blur(input); });
    expect(st().isDirty).toBe(false);
  });
});

describe('one commit, one undo step', () => {
  function mountPanel(px = false) {
    useBuilderStore.getState().init({
      id: 't1', isSystem: false, zones: [TEXT as Zone],
      meta: { name: 'T', description: '', screenWidth: 1920, screenHeight: 1080, bgColor: '', bgGradient: '', bgImage: '' },
      isTouchEnabled: false, idleResetMs: 60000, scenes: [],
    });
    act(() => { st().select('zone-1'); });
    render(<RealPropertiesPanel />);
    fireEvent.click(screen.getByRole('button', { name: /Position & size \(advanced\)/i }));
    if (px) fireEvent.click(screen.getByRole('tab', { name: 'px' }));
  }

  const FIELDS: Array<[string, string, (z: Zone) => number, number, number]> = [
    ['X (%)', '35', (z) => z.x, 10, 35],
    ['Width (%)', '45', (z) => z.width, 30, 45],
    ['Opacity (0–1)', '0.4', (z) => (z.defaultConfig as Record<string, number>)._zoneOpacity, 1, 0.4],
  ];

  describe.each(FIELDS)('%s', (label, text, read, before, after) => {
    it.each(['Enter', 'Tab', 'click away'])('%s is one undo step, and Redo restores it in one step', (how) => {
      mountPanel();
      const pastBefore = st().past.length;
      const input = typeAndStay(label, text);
      act(() => {
        if (how === 'Enter') fireEvent.keyDown(input, { key: 'Enter' });
        else { if (how === 'Tab') fireEvent.keyDown(input, { key: 'Tab' }); input.blur(); }
      });
      expect(read(zone())).toBe(after);
      expect(st().past.length).toBe(pastBefore + 1);

      act(() => st().undo());
      expect(read(zone())).toBe(before);
      act(() => st().redo());
      expect(read(zone())).toBe(after);
    });

    it('typing the value already there is not an undo step and does not mark the template unsaved', () => {
      mountPanel();
      const pastBefore = st().past.length;
      const input = typeAndStay(label, String(before));
      act(() => { fireEvent.keyDown(input, { key: 'Enter' }); });
      expect(st().past.length).toBe(pastBefore);
      expect(st().isDirty).toBe(false);
    });
  });

  it('pixel mode: Enter on X is one undo step', () => {
    mountPanel(true);
    const pastBefore = st().past.length;
    const input = typeAndStay('X (px)', '480');
    act(() => { fireEvent.keyDown(input, { key: 'Enter' }); });
    expect(zone().x).toBe(25);
    expect(st().past.length).toBe(pastBefore + 1);
    act(() => st().undo());
    expect(zone().x).toBe(10);
  });
});
