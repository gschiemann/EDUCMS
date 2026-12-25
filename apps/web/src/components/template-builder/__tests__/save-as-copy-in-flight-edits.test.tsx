/**
 * Edits made while a copy is being saved (owner-reported bug, 2026-12-13).
 *
 * "Save as copy" and a starter template's "Save to my templates" take several
 * requests (create the copy, make its pages, write its design) and then open
 * the copy. The operator can keep editing the whole time. Those edits must end
 * up in the copy: written to it before it is opened, or, when they land too
 * late for that, carried onto the opened copy as unsaved work (dirty, so the
 * next Save writes them). They are never dropped, and the copy is never shown
 * as saved while they are missing from it.
 *
 * The real BuilderShell and store; only the network hooks, the router and the
 * heavy panels are stubbed. The copy's create and design writes are held open
 * with deferred promises so an edit can land in between.
 */
import { render, act, fireEvent, screen } from '@testing-library/react';
import { BuilderShell } from '../BuilderShell';
import { useBuilderStore } from '../useBuilderStore';
import type { Template } from '../types';

const metaMutate = jest.fn();
const zonesMutate = jest.fn();
const documentMutate = jest.fn();
const createMutate = jest.fn();
const deleteMutate = jest.fn();
const routerPush = jest.fn();
const apiFetch = jest.fn();
jest.mock('next/navigation', () => ({ useRouter: () => ({ push: routerPush, replace: jest.fn() }), useParams: () => ({ schoolId: 's1' }), usePathname: () => '/s1/templates/builder/tpl-1', useSearchParams: () => new URLSearchParams() }));
jest.mock('@/hooks/use-api', () => ({
  useTemplateUsageSummary: () => ({ data: undefined }),
  useUpdateTemplate: () => ({ mutateAsync: (...a: unknown[]) => metaMutate(...a) }),
  useUpdateTemplateZones: () => ({ mutateAsync: (...a: unknown[]) => zonesMutate(...a) }),
  useSaveTemplateDocument: () => ({ mutateAsync: (...a: unknown[]) => documentMutate(...a) }),
  useCreateTemplate: () => ({ mutateAsync: (...a: unknown[]) => createMutate(...a) }),
  useDeleteTemplate: () => ({ mutateAsync: (...a: unknown[]) => deleteMutate(...a) }),
  useTemplateVersions: () => ({ data: [], isLoading: false }),
  useRestoreTemplateVersion: () => ({ mutateAsync: jest.fn() }),
  useTemplate: () => ({ data: undefined, isLoading: false }),
  useTemplateScenes: () => ({ data: undefined, isFetching: false }),
  useCreateScene: () => ({ mutateAsync: jest.fn(), isPending: false }),
  useUpdateScene: () => ({ mutateAsync: jest.fn(), isPending: false }),
  useDeleteScene: () => ({ mutateAsync: jest.fn(), isPending: false }),
}));
jest.mock('@/lib/put-on-screen', () => ({ usePutOnScreen: () => ({ putOnScreen: jest.fn(), puttingOnScreenId: null }) }));
jest.mock('@/lib/api-client', () => ({ apiFetch: (...a: unknown[]) => apiFetch(...a) }));
jest.mock('@/components/ui/app-dialog', () => ({ appConfirm: jest.fn(), appChoose: jest.fn(), appPrompt: jest.fn().mockResolvedValue('Lobby copy'), appAlert: jest.fn() }));
jest.mock('../BuilderToolbar', () => ({ BuilderToolbar: (p: { saveError?: string }) => (p.saveError ? <div role="alert" data-testid="toolbar-save-error">{p.saveError}</div> : null) }));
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
const textZone = (id: string, content: string, sceneId: string | null = 'home') =>
  ({ id, name: id, widgetType: 'TEXT', x: 0, y: 0, width: 20, height: 20, zIndex: 1, sortOrder: 0, sceneId, defaultConfig: { content } }) as unknown as Z;

function lobby(over: Partial<Template> = {}): Template {
  return {
    id: 'tpl-1', name: 'Lobby', description: 'Front entrance', screenWidth: 1920, screenHeight: 1080, bgColor: '', bgGradient: '', bgImage: '', isSystem: false,
    isTouchEnabled: false,
    scenes: [{ id: 'home', templateId: 'tpl-1', name: 'Home', sortOrder: 0, isDefault: true }],
    zones: [textZone('title', 'Welcome'), textZone('note', 'Friday')],
    updatedAt: '2026-12-13T00:00:00.000Z',
    ...over,
  } as unknown as Template;
}

/** The copy as the API returns it once the builder opens it (GET /templates/copy). */
function copyFromServer(): Template {
  return {
    ...lobby(),
    id: 'copy',
    name: 'Lobby copy',
    isSystem: false,
    scenes: [{ id: 'copy-home', templateId: 'copy', name: 'Home', sortOrder: 0, isDefault: true }],
    zones: [{ ...textZone('saved-0', 'Welcome', 'copy-home') }, { ...textZone('saved-1', 'Friday', 'copy-home') }],
    updatedAt: '2026-12-13T00:00:05.000Z',
  } as unknown as Template;
}

function deferred<T = unknown>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}
const flush = async () => { for (let i = 0; i < 20; i++) await act(async () => { await Promise.resolve(); }); };
const st = () => useBuilderStore.getState();
const edit = (id: string, content: string) => act(() => { st().updateZone(id, { defaultConfig: { content } }, true); });

/** Every design the copy was sent, in order: the document write, or the older two-request write's layout. */
function designWrites(): Array<{ zones: Array<{ defaultConfig: any; sceneId: string | null }>; description?: string }> {
  const calls = [...documentMutate.mock.calls, ...zonesMutate.mock.calls]
    .map((c) => c[0] as any)
    .filter((b) => b?.id === 'copy');
  return calls;
}
const lastDesign = () => designWrites()[designWrites().length - 1];
const contents = (d: ReturnType<typeof lastDesign> | undefined) => (d?.zones ?? []).map((z) => z.defaultConfig?.content);

/**
 * Answers for the copy's design writes, whichever route the editor uses (the
 * one-request document write, or the older layout write): each queued answer
 * is used once, in order; then every write succeeds.
 */
let designQueue: Array<() => Promise<unknown>> = [];
async function designWrite(b: any) {
  const next = b?.id === 'copy' ? designQueue.shift() : undefined;
  if (next) return next();
  return { id: b.id, updatedAt: '2026-12-13T00:00:05.000Z' };
}
const allDesignCallOrders = () => [...documentMutate.mock.invocationCallOrder, ...zonesMutate.mock.invocationCallOrder];

let view: ReturnType<typeof render>;
async function open(t: Template) {
  view = render(<BuilderShell template={t} onBack={() => {}} onSaved={() => {}} />);
  await flush();
}
async function saveAsCopy() {
  await act(async () => { fireEvent.keyDown(window, { key: 's', metaKey: true, shiftKey: true }); });
}
async function saveToMyTemplates() {
  await act(async () => { fireEvent.keyDown(window, { key: 's', metaKey: true }); });
}

const COPY_CREATED = { id: 'copy', createdAt: '2026-12-13T00:00:01.000Z', updatedAt: '2026-12-13T00:00:01.000Z' };
beforeEach(() => {
  try { window.localStorage.clear(); } catch { /* not available */ }
  metaMutate.mockReset().mockResolvedValue({ updatedAt: '2026-12-13T00:00:04.000Z' });
  designQueue = [];
  zonesMutate.mockReset().mockImplementation(designWrite);
  documentMutate.mockReset().mockImplementation(designWrite);
  // As the API answers a create: the copy, with its revision (created = updated).
  createMutate.mockReset().mockResolvedValue(COPY_CREATED);
  deleteMutate.mockReset().mockResolvedValue({});
  routerPush.mockReset();
  apiFetch.mockReset().mockImplementation(async (url: string, init?: { method?: string; body?: string }) => {
    if (url === '/templates/copy/scenes' && !init?.method) return [];
    if (url === '/templates/copy/scenes' && init?.method === 'POST') {
      const { name } = JSON.parse(init.body || '{}');
      return { id: `copy-${String(name).toLowerCase()}`, name };
    }
    return {};
  });
});

describe('Save as copy keeps the edits made while it was saving', () => {
  it('an edit made while the copy is being created is in the copy that opens', async () => {
    const create = deferred<{ id: string }>();
    createMutate.mockReturnValue(create.promise);
    await open(lobby());
    await saveAsCopy();
    await flush();
    expect(createMutate).toHaveBeenCalledTimes(1);

    edit('note', 'Saturday'); // typed while the copy request is still open
    await act(async () => { create.resolve(COPY_CREATED); });
    await flush();

    expect(contents(lastDesign())).toEqual(['Welcome', 'Saturday']);
    expect(routerPush).toHaveBeenCalledWith('/s1/templates/builder/copy');
  });

  it('an edit made while the copy\'s design is being written is written too, before the copy opens', async () => {
    const first = deferred<{ id: string; updatedAt: string }>();
    designQueue.push(() => first.promise);
    await open(lobby());
    await saveAsCopy();
    await flush();
    expect(designWrites()).toHaveLength(1);
    expect(routerPush).not.toHaveBeenCalled();

    edit('title', 'Welcome back');
    await act(async () => { first.resolve({ id: 'copy', updatedAt: '2026-12-13T00:00:05.000Z' }); });
    await flush();

    expect(contents(lastDesign())).toEqual(['Welcome back', 'Friday']);
    // The copy opens only after the write that holds the edit.
    const pushedAt = routerPush.mock.invocationCallOrder[0];
    const lastWriteAt = Math.max(...allDesignCallOrders());
    expect(pushedAt).toBeGreaterThan(lastWriteAt);
  });

  it('settings changed while the copy is saving (the description) reach the copy too', async () => {
    const create = deferred<{ id: string }>();
    createMutate.mockReturnValue(create.promise);
    await open(lobby());
    await saveAsCopy();
    await flush();

    act(() => { st().setMeta({ description: 'North door' }); });
    await act(async () => { create.resolve(COPY_CREATED); });
    await flush();

    expect(lastDesign()?.description).toBe('North door');
  });

  it('a starter template\'s "Save to my templates" keeps an edit made while it is saving', async () => {
    const create = deferred<{ id: string }>();
    createMutate.mockReturnValue(create.promise);
    await open(lobby({ isSystem: true }));
    await saveToMyTemplates();
    await flush();
    expect(createMutate).toHaveBeenCalledTimes(1);

    edit('note', 'Saturday');
    await act(async () => { create.resolve(COPY_CREATED); });
    await flush();

    expect(contents(lastDesign())).toEqual(['Welcome', 'Saturday']);
    expect(routerPush).toHaveBeenCalledWith('/s1/templates/builder/copy');
  });

  it('if writing the newer edits fails, the copy is not opened as done and the edits stay unsaved', async () => {
    const first = deferred<{ id: string; updatedAt: string }>();
    designQueue.push(() => first.promise, async () => { throw Object.assign(new Error('offline'), { status: 503 }); });
    await open(lobby());
    await saveAsCopy();
    await flush();

    edit('title', 'Welcome back');
    await act(async () => { first.resolve({ id: 'copy', updatedAt: '2026-12-13T00:00:05.000Z' }); });
    await flush();

    expect(routerPush).not.toHaveBeenCalled();
    expect(screen.getByTestId('toolbar-save-error')).toBeTruthy();
    expect(st().isDirty).toBe(true);
    expect(st().zones.find((z) => z.id === 'title')?.defaultConfig).toEqual({ content: 'Welcome back' });
  });

  it('an edit that lands after the last write, while the copy is opening, comes onto the copy as unsaved work and the next Save writes it', async () => {
    await open(lobby());
    // The copy is being opened: the operator types once more before the
    // builder switches over to it.
    routerPush.mockImplementation(() => { st().updateZone('note', { defaultConfig: { content: 'Sunday' } }, true); });
    await saveAsCopy();
    await flush();
    expect(routerPush).toHaveBeenCalledTimes(1);
    expect(contents(lastDesign())).toEqual(['Welcome', 'Friday']);

    // The route now shows the copy.
    view.rerender(<BuilderShell template={copyFromServer()} onBack={() => {}} onSaved={() => {}} />);
    await flush();

    expect(st().templateId).toBe('copy');
    expect(st().zones.map((z) => (z.defaultConfig as any)?.content)).toEqual(['Welcome', 'Sunday']);
    expect(st().zones.every((z) => z.sceneId === 'copy-home')).toBe(true);
    expect(st().isDirty).toBe(true);

    documentMutate.mockClear();
    await act(async () => { fireEvent.keyDown(window, { key: 's', metaKey: true }); });
    await flush();
    const saved = documentMutate.mock.calls.map((c) => c[0] as any).find((b) => b.id === 'copy');
    expect(saved?.zones.map((z: any) => z.defaultConfig?.content)).toEqual(['Welcome', 'Sunday']);
    expect(saved?.zones.map((z: any) => z.sceneId)).toEqual(['copy-home', 'copy-home']);
    expect(saved?.expectedUpdatedAt).toBe('2026-12-13T00:00:05.000Z');
  });

  it('with no edit in flight, the copy opens clean and nothing extra is written', async () => {
    await open(lobby());
    await saveAsCopy();
    await flush();
    expect(designWrites()).toHaveLength(1);
    expect(routerPush).toHaveBeenCalledTimes(1);
    view.rerender(<BuilderShell template={copyFromServer()} onBack={() => {}} onSaved={() => {}} />);
    await flush();
    expect(st().templateId).toBe('copy');
    expect(st().isDirty).toBe(false);
  });
});
