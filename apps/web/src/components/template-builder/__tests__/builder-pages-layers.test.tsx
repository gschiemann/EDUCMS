/**
 * 2026-12-12 — three owner-reported bugs on multi-page (touch) templates.
 *
 * B01 "Layers deletes an invisible object." On Events, the Layers panel listed
 *     every page's widgets; selecting "Admission" (a Home widget) and pressing
 *     Delete removed it from Home without the operator ever seeing it.
 * B02 "Paste edits the source page." A copy kept its source's sceneId, so
 *     copying "Welcome" on Home and pasting on Events added the copy to Home
 *     (invisible) and left Events unchanged.
 * B07 "Bring forward spends a step on another page." The stack is one list
 *     for every page, so "Bring forward" on Home swapped with an Events widget
 *     and nothing visible changed.
 *
 * The rule all three now share: an edit made in the editor acts on what the
 * canvas shows — the page being edited plus the shared layer
 * (`zoneVisibleInEditor` in pages.ts, the canvas's own filter).
 */
import { render, screen, fireEvent, act, within } from '@testing-library/react';
import { LayersPanel } from '../LayersPanel';
import { BuilderShell } from '../BuilderShell';
import { useBuilderStore } from '../useBuilderStore';
import { zoneVisibleInEditor } from '../pages';
import type { Template, TemplateScene, Zone } from '../types';

const metaMutate = jest.fn();
const zonesMutate = jest.fn();
jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn(), replace: jest.fn() }), useParams: () => ({ schoolId: 's1' }), usePathname: () => '/s1/templates/builder/tpl-1', useSearchParams: () => new URLSearchParams() }));
jest.mock('@/hooks/use-api', () => ({
  useTouchAggregate: () => ({ data: undefined }),
  useTemplateUsageSummary: () => ({ data: undefined }),
  useUpdateTemplate: () => ({ mutateAsync: (...a: unknown[]) => metaMutate(...a) }),
  useUpdateTemplateZones: () => ({ mutateAsync: (...a: unknown[]) => zonesMutate(...a) }),
  // 2026-12-12 — Save is one request (PUT /templates/:id/document) and it carries
  // the layout, so it answers through the same mock as the layout write.
  useSaveTemplateDocument: () => ({ mutateAsync: (...a: unknown[]) => zonesMutate(...a) }),
  useCreateTemplate: () => ({ mutateAsync: jest.fn() }),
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
  return { ...actual, BuilderToolbar: () => null };
});
jest.mock('../BuilderCanvas', () => ({ BuilderCanvas: () => null }));
jest.mock('../CanvasContextMenu', () => ({ CanvasContextMenu: () => null }));
jest.mock('../VariantPicker', () => ({ VariantPicker: () => null }));
jest.mock('../../apps/AppLibraryPanel', () => ({ AppLibraryPanel: () => null }));
jest.mock('../ScenesPanel', () => ({ ScenesPanel: () => null }));
jest.mock('../PageStrip', () => ({ PageStrip: () => null, EmptyPageHint: () => null }));
jest.mock('../PropertiesPanel', () => ({ PropertiesPanel: () => null, CanvasBackdropSection: () => null, AssetLibraryModal: () => null, measureZoneFontSize: () => 12 }));
jest.mock('../BrandKitPanel', () => ({ BrandKitPanel: () => null }));
jest.mock('../SuggestionsPanel', () => ({ SuggestionsPanel: () => null }));
jest.mock('../BackgroundPanel', () => ({ BackgroundPanel: () => null }));
jest.mock('../TemplatePreviewModal', () => ({ TemplatePreviewModal: () => null }));

const HOME = 's0';
const EVENTS = 's1';
const SCENES: TemplateScene[] = [
  { id: HOME, templateId: 'tpl-1', name: 'Home', sortOrder: 0, isDefault: true },
  { id: EVENTS, templateId: 'tpl-1', name: 'Events', sortOrder: 1, isDefault: false },
];

function zone(over: Partial<Zone>): Zone {
  return { id: 'z', name: 'Zone', widgetType: 'TEXT', x: 10, y: 10, width: 20, height: 10, zIndex: 0, sortOrder: 0, defaultConfig: {}, ...over };
}

/** Home: Admission (z0) and Welcome (z2); Events: Concert (z1); a shared Logo on top. */
function pagesFixture(): Zone[] {
  return [
    zone({ id: 'admission', name: 'Admission', sceneId: HOME, zIndex: 0, sortOrder: 0 }),
    zone({ id: 'concert', name: 'Concert', sceneId: EVENTS, zIndex: 1, sortOrder: 1 }),
    zone({ id: 'welcome', name: 'Welcome', sceneId: HOME, zIndex: 2, sortOrder: 2 }),
    zone({ id: 'logo', name: 'Logo', sceneId: null, zIndex: 3, sortOrder: 3 }),
  ];
}

function initStore(zones: Zone[], scenes: TemplateScene[] = SCENES) {
  useBuilderStore.getState().init({
    id: 'tpl-1', isSystem: false, zones,
    meta: { name: 'T', description: '', screenWidth: 1920, screenHeight: 1080, bgColor: '', bgGradient: '', bgImage: '' },
    isTouchEnabled: true, idleResetMs: 60000, scenes,
  });
}

const st = () => useBuilderStore.getState();
const ids = () => st().zones.map((z) => z.id).sort();
const stackOrder = () => st().zones.slice().sort((a, b) => a.zIndex - b.zIndex).map((z) => z.id);

describe('zoneVisibleInEditor — the canvas filter, shared by every page-aware edit', () => {
  it('a page shows its own widgets plus the shared layer; the Shared view shows only shared', () => {
    expect(zoneVisibleInEditor({ sceneId: HOME }, HOME)).toBe(true);
    expect(zoneVisibleInEditor({ sceneId: null }, HOME)).toBe(true);
    expect(zoneVisibleInEditor({ sceneId: EVENTS }, HOME)).toBe(false);
    expect(zoneVisibleInEditor({ sceneId: null }, null)).toBe(true);
    expect(zoneVisibleInEditor({ sceneId: HOME }, null)).toBe(false);
  });
});

describe('B01 — Layers never deletes something the operator cannot see', () => {
  beforeEach(() => { initStore(pagesFixture()); act(() => { st().setActiveSceneId(EVENTS); }); });

  it('on Events, Layers lists Events widgets and shared ones — not Home\'s Admission', () => {
    render(<LayersPanel />);
    const list = screen.getByRole('list', { name: 'Layers' });
    expect(within(list).queryByText('Admission')).toBeNull();
    expect(within(list).queryByText('Welcome')).toBeNull();
    expect(within(list).getByText('Concert')).toBeInTheDocument();
    expect(within(list).getByText('Logo')).toBeInTheDocument();
  });

  it('a shared layer says it is on every page, so deleting it is not a surprise', () => {
    render(<LayersPanel />);
    const logoRow = screen.getByText('Logo').closest('li') as HTMLElement;
    expect(within(logoRow).getByText('On every page')).toBeInTheDocument();
    const concertRow = screen.getByText('Concert').closest('li') as HTMLElement;
    expect(within(concertRow).queryByText('On every page')).toBeNull();
    // Deleting the visible shared layer from Layers still works.
    act(() => { fireEvent.click(screen.getByLabelText('Delete Logo')); });
    expect(ids()).toEqual(['admission', 'concert', 'welcome']);
  });

  it('a selection that holds a widget from another page deletes nothing hidden (Delete key path)', () => {
    act(() => { st().select(['admission', 'concert']); });
    act(() => { st().removeSelected(); });
    expect(ids()).toEqual(['admission', 'logo', 'welcome']);
    act(() => { st().select(['admission']); });
    const pastBefore = st().past.length;
    act(() => { st().removeSelected(); });
    expect(ids()).toEqual(['admission', 'logo', 'welcome']);
    expect(st().past.length).toBe(pastBefore); // a delete that deletes nothing costs no undo step
  });

  it('single-page templates are unchanged: every layer is listed and deletable', () => {
    initStore([zone({ id: 'a', name: 'Alpha' }), zone({ id: 'b', name: 'Beta', zIndex: 1 })], []);
    render(<LayersPanel />);
    expect(screen.getByText('Alpha')).toBeInTheDocument();
    expect(screen.getByText('Beta')).toBeInTheDocument();
    expect(screen.queryByText('On every page')).toBeNull();
    act(() => { fireEvent.click(screen.getByLabelText('Delete Alpha')); });
    expect(ids()).toEqual(['b']);
  });
});

describe('B07 — layer order moves against the next VISIBLE layer', () => {
  beforeEach(() => {
    initStore([
      zone({ id: 'admission', name: 'Admission', sceneId: HOME, zIndex: 0 }),
      zone({ id: 'concert', name: 'Concert', sceneId: EVENTS, zIndex: 1 }),
      zone({ id: 'welcome', name: 'Welcome', sceneId: HOME, zIndex: 2 }),
    ]);
    act(() => { st().setActiveSceneId(HOME); });
  });

  it('bring forward once on Home puts Admission above Welcome (the reported case)', () => {
    act(() => { st().moveLayer('admission', 'up'); });
    expect(stackOrder()).toEqual(['concert', 'welcome', 'admission']);
  });

  it('send back once on Home puts Welcome below Admission; Concert keeps its order with others', () => {
    act(() => { st().moveLayer('welcome', 'down'); });
    const order = stackOrder();
    expect(order.indexOf('welcome')).toBeLessThan(order.indexOf('admission'));
    expect(order.filter((id) => id !== 'welcome')).toEqual(['admission', 'concert']);
  });

  it('forward past the top visible layer is a no-op (no history, not dirty)', () => {
    const before = st().past.length;
    act(() => { st().moveLayer('welcome', 'up'); });
    expect(stackOrder()).toEqual(['admission', 'concert', 'welcome']);
    expect(st().past.length).toBe(before);
    expect(st().isDirty).toBe(false);
    act(() => { st().moveLayer('admission', 'down'); });
    expect(st().past.length).toBe(before);
  });

  it('to front / to back move relative to the visible stack', () => {
    act(() => { st().moveLayer('admission', 'top'); });
    let o = stackOrder();
    expect(o.indexOf('admission')).toBeGreaterThan(o.indexOf('welcome'));
    act(() => { st().moveLayer('admission', 'bottom'); });
    o = stackOrder();
    expect(o.indexOf('admission')).toBeLessThan(o.indexOf('welcome'));
    expect(o.filter((id) => id !== 'admission')).toEqual(['concert', 'welcome']);
  });

  it('a shared layer counts as visible on the page: forward steps over it in one move', () => {
    initStore([
      zone({ id: 'admission', sceneId: HOME, zIndex: 0 }),
      zone({ id: 'concert', sceneId: EVENTS, zIndex: 1 }),
      zone({ id: 'logo', sceneId: null, zIndex: 2 }),
      zone({ id: 'welcome', sceneId: HOME, zIndex: 3 }),
    ]);
    act(() => { st().setActiveSceneId(HOME); });
    act(() => { st().moveLayer('admission', 'up'); });
    expect(stackOrder()).toEqual(['concert', 'logo', 'admission', 'welcome']);
    // zIndex stays unique after a move
    expect(new Set(st().zones.map((z) => z.zIndex)).size).toBe(4);
  });
});

describe('B02 — paste lands on the page being edited', () => {
  type Z = Template['zones'][number];
  function makeTemplate(): Template {
    return {
      id: 'tpl-1', name: 'Kiosk', description: '', screenWidth: 1920, screenHeight: 1080, bgColor: '', bgGradient: '', bgImage: '', isSystem: false,
      isTouchEnabled: true,
      zones: [
        { id: 'welcome', name: 'Welcome', widgetType: 'TEXT', x: 0, y: 0, width: 50, height: 20, zIndex: 0, sortOrder: 0, defaultConfig: {}, sceneId: HOME },
        { id: 'admission', name: 'Admission', widgetType: 'TEXT', x: 0, y: 40, width: 50, height: 20, zIndex: 1, sortOrder: 1, defaultConfig: {}, sceneId: HOME },
        { id: 'concert', name: 'Concert', widgetType: 'TEXT', x: 0, y: 0, width: 50, height: 20, zIndex: 2, sortOrder: 2, defaultConfig: {}, sceneId: EVENTS },
      ] as unknown as Template['zones'],
      scenes: SCENES, updatedAt: '2026-12-12T00:00:00.000Z',
    } as unknown as Template;
  }
  const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });
  beforeEach(() => { metaMutate.mockReset(); zonesMutate.mockReset(); try { window.localStorage.clear(); } catch { /* jsdom */ } });

  it('copy Welcome on Home, Ctrl+V on Events: the copy is on Events, visible and selected; Home is unchanged', async () => {
    metaMutate.mockResolvedValue({ id: 'tpl-1', updatedAt: '2026-12-12T00:00:01.000Z' });
    zonesMutate.mockResolvedValue({ updatedAt: '2026-12-12T00:00:01.500Z' });
    render(<BuilderShell template={makeTemplate()} onBack={() => {}} onSaved={() => {}} />);
    act(() => { st().setActiveSceneId(HOME); });
    act(() => { st().select(['welcome']); });
    act(() => { fireEvent.keyDown(window, { key: 'c', ctrlKey: true }); });
    act(() => { st().setActiveSceneId(EVENTS); });
    act(() => { fireEvent.keyDown(window, { key: 'v', ctrlKey: true }); });

    const zones = st().zones;
    expect(zones).toHaveLength(4);
    const copy = zones.find((z) => !['welcome', 'admission', 'concert'].includes(z.id)) as Zone;
    expect(copy.sceneId).toBe(EVENTS);
    expect(zoneVisibleInEditor(copy, st().activeSceneId)).toBe(true);
    expect(st().selectedIds).toEqual([copy.id]);
    expect(zones.filter((z) => z.sceneId === HOME)).toHaveLength(2);

    act(() => { fireEvent.keyDown(window, { key: 's', ctrlKey: true }); });
    await flush(); await flush();
    const sent = (zonesMutate.mock.calls[0][0] as { zones: Array<Z & { sceneId?: string | null }> }).zones;
    expect(sent.filter((z) => z.sceneId === EVENTS)).toHaveLength(2);
    expect(sent.filter((z) => z.sceneId === HOME)).toHaveLength(2);
  });

  it('pasting a shared widget while on a page gives that page its own copy', () => {
    const t = makeTemplate();
    (t.zones as unknown as Array<Record<string, unknown>>).push({ id: 'logo', name: 'Logo', widgetType: 'TEXT', x: 60, y: 0, width: 20, height: 10, zIndex: 3, sortOrder: 3, defaultConfig: {}, sceneId: null });
    render(<BuilderShell template={t} onBack={() => {}} onSaved={() => {}} />);
    act(() => { st().setActiveSceneId(EVENTS); });
    act(() => { st().select(['logo']); });
    act(() => { fireEvent.keyDown(window, { key: 'c', ctrlKey: true }); });
    act(() => { fireEvent.keyDown(window, { key: 'v', ctrlKey: true }); });
    const copy = st().zones.find((z) => z.id === st().selectedIds[0]) as Zone;
    expect(copy.id).not.toBe('logo');
    expect(copy.sceneId).toBe(EVENTS);
    expect(st().zones.find((z) => z.id === 'logo')?.sceneId ?? null).toBeNull();
  });

  it('paste is one undo step and the undo removes only the copy', () => {
    render(<BuilderShell template={makeTemplate()} onBack={() => {}} onSaved={() => {}} />);
    act(() => { st().setActiveSceneId(HOME); });
    act(() => { st().select(['welcome']); });
    act(() => { fireEvent.keyDown(window, { key: 'c', ctrlKey: true }); });
    act(() => { st().setActiveSceneId(EVENTS); });
    act(() => { fireEvent.keyDown(window, { key: 'v', ctrlKey: true }); });
    expect(st().zones).toHaveLength(4);
    act(() => { st().undo(); });
    expect(ids()).toEqual(['admission', 'concert', 'welcome']);
  });
});
