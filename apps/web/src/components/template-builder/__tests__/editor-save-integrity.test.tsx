/**
 * 2026-12-12 — three owner-reported save bugs in the template editor.
 *
 * 1. "My edits disappeared after it said Saved." A paste (and a draft restore)
 *    wrote the store with `useBuilderStore.setState`, which bypassed the
 *    editRev bump every in-store mutation gets. A paste that landed while a
 *    save was in flight therefore looked like "no edits during the save": the
 *    save marked the template clean, cleared the draft and showed "Saved" —
 *    for a state that did not contain the pasted widget. The chip also showed
 *    "Saved" whenever the last save succeeded, even with newer unsaved edits on
 *    screen.
 * 2. "Pasting a full-width element breaks saving." Paste offset every copy by
 *    +3/+3 and capped x/y at 95 without looking at the width, so a zone with
 *    x=0,w=100 pasted at x=3,w=100 — the API refuses x+w > 100
 *    (TEMPLATE_ZONE_OVERFLOWS_CANVAS) and the refusal only showed as a 10px
 *    "Save failed" chip with the reason in a tooltip.
 * 3. "Ctrl+S does nothing on a starter template." The shortcut always called
 *    the in-place Save, which the API refuses for a system template (403
 *    TEMPLATE_SYSTEM_READ_ONLY). It now does what the toolbar's "Save to my
 *    templates" button does.
 */
import { render, act, fireEvent, screen } from '@testing-library/react';
import { BuilderShell } from '../BuilderShell';
import { useBuilderStore } from '../useBuilderStore';
import { showsPutOnScreenCta } from '../BuilderToolbar';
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
function makeTemplate(over: Partial<Template> = {}, zones?: Array<Partial<Z>>): Template {
  return {
    id: 'tpl-1', name: 'Cafeteria Menu', description: '', screenWidth: 1920, screenHeight: 1080, bgColor: '', bgGradient: '', bgImage: '', isSystem: false,
    zones: (zones ?? [{ id: 'zone-1', name: 'Title', widgetType: 'TEXT', x: 0, y: 0, width: 50, height: 20, zIndex: 0, sortOrder: 0, defaultConfig: { text: 'Original' } }]) as unknown as Template['zones'],
    scenes: [], updatedAt: '2026-12-12T00:00:00.000Z',
    ...over,
  };
}
const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });
const lastStatus = () => toolbarProps[toolbarProps.length - 1]?.saveStatus;

/** The API's rule (templates.controller.ts validateZoneBounds), restated. */
function apiAcceptsZone(z: { x: number; y: number; width: number; height: number }): boolean {
  const n = [z.x, z.y, z.width, z.height];
  if (n.some((v) => typeof v !== 'number' || !Number.isFinite(v))) return false;
  if (z.x < 0 || z.y < 0 || z.width <= 0 || z.height <= 0) return false;
  return z.x + z.width <= 100.01 && z.y + z.height <= 100.01;
}

function copyPaste(ids: string[]) {
  act(() => { useBuilderStore.getState().select(ids); });
  act(() => { fireEvent.keyDown(window, { key: 'c', ctrlKey: true }); });
  act(() => { fireEvent.keyDown(window, { key: 'v', ctrlKey: true }); });
}

beforeEach(() => {
  metaMutate.mockReset(); zonesMutate.mockReset(); createMutate.mockReset(); routerPush.mockReset();
  toolbarProps.length = 0;
  try { window.localStorage.clear(); } catch { /* jsdom */ }
});

describe('bug 1 — "Saved" only for the state on screen', () => {
  it('a store write from outside the store (setState) still advances editRev', () => {
    const before = useBuilderStore.getState().editRev;
    act(() => { useBuilderStore.setState({ isDirty: true }); });
    expect(useBuilderStore.getState().editRev).toBe(before + 1);
  });

  it('a paste during an in-flight save keeps the template dirty and the follow-up save carries the pasted zone', async () => {
    metaMutate.mockResolvedValue({ id: 'tpl-1', updatedAt: '2026-12-12T00:00:01.000Z' });
    let releaseFirst!: (v: unknown) => void; let releaseSecond!: (v: unknown) => void;
    zonesMutate
      .mockImplementationOnce(() => new Promise((res) => { releaseFirst = res; }))
      .mockImplementationOnce(() => new Promise((res) => { releaseSecond = res; }));
    render(<BuilderShell template={makeTemplate()} onBack={() => {}} onSaved={() => {}} />);
    act(() => { useBuilderStore.getState().updateZone('zone-1', { x: 5 }, true); });
    act(() => { fireEvent.keyDown(window, { key: 's', ctrlKey: true }); });
    await flush();
    expect(zonesMutate).toHaveBeenCalledTimes(1);

    copyPaste(['zone-1']);                                   // paste lands DURING the save
    expect(useBuilderStore.getState().zones).toHaveLength(2);
    await act(async () => { releaseFirst({ updatedAt: '2026-12-12T00:00:01.500Z' }); });
    await flush();

    expect(useBuilderStore.getState().isDirty).toBe(true);  // the first save did not claim the paste
    expect(lastStatus()).not.toBe('saved');                 // and the chip did not say "Saved"
    expect(zonesMutate).toHaveBeenCalledTimes(2);
    expect((zonesMutate.mock.calls[1][0] as { zones: unknown[] }).zones).toHaveLength(2);
    await act(async () => { releaseSecond({ updatedAt: '2026-12-12T00:00:02.000Z' }); });
    await flush();
    expect(useBuilderStore.getState().isDirty).toBe(false);
    expect(lastStatus()).toBe('saved');
  });

  it('the chip never reads "Saved" while there are unsaved edits', () => {
    expect(showsPutOnScreenCta('saved', true, Date.now())).toBe(false);
    expect(showsPutOnScreenCta('saved', false, Date.now())).toBe(true);
  });
});

describe('bug 2 — pasting a full-width zone', () => {
  it('a pasted full-width / full-height zone stays inside the canvas and the save payload is one the API accepts', async () => {
    metaMutate.mockResolvedValue({ id: 'tpl-1', updatedAt: '2026-12-12T00:00:01.000Z' });
    zonesMutate.mockResolvedValue({ updatedAt: '2026-12-12T00:00:01.500Z' });
    render(<BuilderShell template={makeTemplate({}, [
      { id: 'bg', name: 'Background', widgetType: 'IMAGE', x: 0, y: 0, width: 100, height: 100, zIndex: 0, sortOrder: 0, defaultConfig: {} },
      { id: 'band', name: 'Band', widgetType: 'TEXT', x: 0, y: 80, width: 100, height: 20, zIndex: 1, sortOrder: 1, defaultConfig: {} },
      { id: 'side', name: 'Side', widgetType: 'TEXT', x: 70, y: 10, width: 30, height: 50, zIndex: 2, sortOrder: 2, defaultConfig: {} },
    ] as Array<Partial<Z>>)} onBack={() => {}} onSaved={() => {}} />);
    copyPaste(['bg', 'band', 'side']);
    const zones = useBuilderStore.getState().zones;
    expect(zones).toHaveLength(6);
    expect(new Set(zones.map((z) => z.id)).size).toBe(6);
    for (const z of zones) expect(apiAcceptsZone(z)).toBe(true);

    act(() => { fireEvent.keyDown(window, { key: 's', ctrlKey: true }); });
    await flush(); await flush();
    const sent = (zonesMutate.mock.calls[0][0] as { zones: Array<{ x: number; y: number; width: number; height: number }> }).zones;
    expect(sent).toHaveLength(6);
    for (const z of sent) expect(apiAcceptsZone(z)).toBe(true);
    expect(useBuilderStore.getState().isDirty).toBe(false);
  });

  it('a pasted zone still moves off its source when there is room', () => {
    render(<BuilderShell template={makeTemplate()} onBack={() => {}} onSaved={() => {}} />);
    copyPaste(['zone-1']);
    const pasted = useBuilderStore.getState().zones[1];
    expect(pasted.x).toBe(3);
    expect(pasted.y).toBe(3);
    expect(pasted.width).toBe(50);
  });

  it('a refused save is shown in words with a way to retry, not only as a tooltip', async () => {
    metaMutate.mockResolvedValue({ id: 'tpl-1', updatedAt: '2026-12-12T00:00:01.000Z' });
    const refusal = Object.assign(new Error('Zone overflows the canvas (100×100). x+w=103, y+h=103'), { status: 400, code: 'TEMPLATE_ZONE_OVERFLOWS_CANVAS' });
    zonesMutate.mockRejectedValueOnce(refusal).mockResolvedValueOnce({ updatedAt: '2026-12-12T00:00:02.000Z' });
    render(<BuilderShell template={makeTemplate()} onBack={() => {}} onSaved={() => {}} />);
    act(() => { useBuilderStore.getState().updateZone('zone-1', { x: 5 }, true); });
    act(() => { fireEvent.keyDown(window, { key: 's', ctrlKey: true }); });
    await flush(); await flush();
    const bar = screen.getByTestId('save-error-bar');
    expect(bar).toHaveAttribute('role', 'alert');
    expect(bar.textContent).toMatch(/past the edge of the canvas/i);
    expect(useBuilderStore.getState().isDirty).toBe(true);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /try again/i })); });
    await flush(); await flush();
    expect(zonesMutate).toHaveBeenCalledTimes(2);
    expect(screen.queryByTestId('save-error-bar')).toBeNull();
    expect(useBuilderStore.getState().isDirty).toBe(false);
  });
});

// As the API answers a create: the copy, with its revision (created = updated).
const COPY_AS_MADE = { id: 'tpl-copy', createdAt: '2026-12-12T00:00:01.000Z', updatedAt: '2026-12-12T00:00:01.000Z' };

describe('bug 3 — Ctrl+S / Cmd+S on a starter template', () => {
  it('saves the operator\'s own copy (same as "Save to my templates") and blocks the browser save dialog', async () => {
    createMutate.mockResolvedValue(COPY_AS_MADE);
    zonesMutate.mockResolvedValue({ updatedAt: '2026-12-12T00:00:02.000Z' });
    render(<BuilderShell template={makeTemplate({ isSystem: true })} onBack={() => {}} onSaved={() => {}} />);
    act(() => { useBuilderStore.getState().updateZone('zone-1', { x: 5 }, true); });
    let notCancelled = true;
    act(() => { notCancelled = fireEvent.keyDown(window, { key: 's', ctrlKey: true }); });
    await flush(); await flush(); await flush();
    expect(notCancelled).toBe(false);                       // preventDefault ran
    expect(metaMutate).not.toHaveBeenCalled();              // no in-place PUT on the preset
    expect(createMutate).toHaveBeenCalledTimes(1);
    const body = createMutate.mock.calls[0][0] as { name: string; zones: Array<{ x: number }> };
    expect(body.name).toBe('Cafeteria Menu');
    expect(body.zones[0].x).toBe(5);                        // carries the unsaved edit
    expect(routerPush).toHaveBeenCalledWith('/s1/templates/builder/tpl-copy');
  });

  it('Cmd+S works the same way', async () => {
    createMutate.mockResolvedValue(COPY_AS_MADE);
    zonesMutate.mockResolvedValue({});
    render(<BuilderShell template={makeTemplate({ isSystem: true })} onBack={() => {}} onSaved={() => {}} />);
    act(() => { fireEvent.keyDown(window, { key: 's', metaKey: true }); });
    await flush(); await flush();
    expect(metaMutate).not.toHaveBeenCalled();
    expect(createMutate).toHaveBeenCalledTimes(1);
  });

  it('holding the key (auto-repeat) creates only one copy', async () => {
    let release!: (v: unknown) => void;
    createMutate.mockImplementation(() => new Promise((res) => { release = res; }));
    zonesMutate.mockResolvedValue({});
    render(<BuilderShell template={makeTemplate({ isSystem: true })} onBack={() => {}} onSaved={() => {}} />);
    act(() => { fireEvent.keyDown(window, { key: 's', ctrlKey: true }); });
    act(() => { fireEvent.keyDown(window, { key: 's', ctrlKey: true, repeat: true }); });
    act(() => { fireEvent.keyDown(window, { key: 's', ctrlKey: true }); });
    await flush();
    expect(createMutate).toHaveBeenCalledTimes(1);
    await act(async () => { release(COPY_AS_MADE); });
    await flush();
  });
});
