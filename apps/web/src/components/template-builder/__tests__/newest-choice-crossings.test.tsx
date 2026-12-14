/**
 * The newest choice wins — across a save, leaving or reloading, and a copy.
 *
 * Work that finishes later than it started (an upload) must keep the rule of
 * upload-intent.ts when, while it is still running, the operator:
 *  - SAVES: the save carries what is on screen (never the file that has not
 *    landed); when the file lands after the save the template is unsaved
 *    again and the next save carries it; when it lands during the save, the
 *    follow-up save carries it. A newer choice made meanwhile is what is
 *    saved, and the late file changes nothing.
 *  - LEAVES OR RELOADS: nothing is written into a design no longer open, nor
 *    into another design (or the same one reopened); the draft a reload offers
 *    holds the newest choice, never an older one.
 *  - COPIES ("Save as copy", or a starter's "Save to my templates"): the rule,
 *    in one sentence — work still running that fills a place the design
 *    already has (the background, a widget's picture, a carousel's photos)
 *    follows the operator's unsaved work onto the copy, where it applies only
 *    if that place has had no newer choice; the source keeps what it last
 *    saved.
 *
 * Covered for the background, an image zone and a carousel, on the real
 * BuilderShell, BackgroundPanel and BuilderZone; uploads and saves are held
 * open with deferred promises.
 */
import React from 'react';
import { render, act, fireEvent, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const toast = jest.fn();
jest.mock('sonner', () => ({ toast: Object.assign((...a: unknown[]) => toast(...a), { error: (...a: unknown[]) => toast(...a), success: (...a: unknown[]) => toast(...a) }) }));

const metaMutate = jest.fn();
const zonesMutate = jest.fn();
const documentMutate = jest.fn();
const createMutate = jest.fn();
const deleteMutate = jest.fn();
const restoreMutate = jest.fn();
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
  useRestoreTemplateVersion: () => ({ mutateAsync: (...a: unknown[]) => restoreMutate(...a) }),
  useTemplate: () => ({ data: undefined, isLoading: false }),
  useTemplateScenes: () => ({ data: undefined, isFetching: false }),
  useCreateScene: () => ({ mutateAsync: jest.fn(), isPending: false }),
  useUpdateScene: () => ({ mutateAsync: jest.fn(), isPending: false }),
  useDeleteScene: () => ({ mutateAsync: jest.fn(), isPending: false }),
  useTemplateBackdrops: () => ({ data: [], isLoading: false }),
  useAssets: () => ({ data: [], isLoading: false }),
}));
jest.mock('@/lib/put-on-screen', () => ({ usePutOnScreen: () => ({ putOnScreen: jest.fn(), puttingOnScreenId: null }) }));
jest.mock('@/lib/api-client', () => ({ ...jest.requireActual('@/lib/api-client'), apiFetch: (...a: unknown[]) => apiFetch(...a) }));
jest.mock('@/components/ui/app-dialog', () => ({ appConfirm: jest.fn().mockResolvedValue(true), appChoose: jest.fn(), appPrompt: jest.fn().mockResolvedValue('Lobby copy'), appAlert: jest.fn() }));
const uploadAssetDirect = jest.fn();
jest.mock('@/lib/direct-upload', () => ({ ...jest.requireActual('@/lib/direct-upload'), uploadAssetDirect: (...a: unknown[]) => uploadAssetDirect(...a) }));
jest.mock('../media-sizing', () => ({ ...jest.requireActual('../media-sizing'), readMediaDimensions: jest.fn().mockResolvedValue({ width: 800, height: 600 }) }));
jest.mock('../BuilderToolbar', () => ({ BuilderToolbar: () => null }));
jest.mock('../BuilderCanvas', () => ({ BuilderCanvas: () => null }));
jest.mock('../CanvasContextMenu', () => ({ CanvasContextMenu: () => null }));
jest.mock('../VariantPicker', () => ({ VariantPicker: () => null }));
jest.mock('../../apps/AppLibraryPanel', () => ({ AppLibraryPanel: () => null }));
jest.mock('../LayersPanel', () => ({ LayersPanel: () => null }));
jest.mock('../ScenesPanel', () => ({ ScenesPanel: () => null }));
jest.mock('../PropertiesPanel', () => ({ PropertiesPanel: () => null, CanvasBackdropSection: () => null, AssetLibraryModal: () => null, TemplateBackdropPicker: () => null, measureZoneFontSize: () => 12 }));
jest.mock('../BrandKitPanel', () => ({ BrandKitPanel: () => null }));
jest.mock('../SuggestionsPanel', () => ({ SuggestionsPanel: () => null }));
// Inside the shell the panel is not needed; the real one is rendered beside it.
jest.mock('../BackgroundPanel', () => ({ BackgroundPanel: () => null }));
jest.mock('../TemplatePreviewModal', () => ({ TemplatePreviewModal: () => null }));
jest.mock('@/components/assets/StockPhotoSearch', () => ({ StockPhotoSearch: () => null }));

import { BuilderShell } from '../BuilderShell';
import { BuilderZone } from '../BuilderZone';
import { useBuilderStore } from '../useBuilderStore';
import { listDrafts } from '../draft-sessions';
import { resetUploadIntentForTests } from '../upload-intent';
import type { Template, Zone } from '../types';

const { BackgroundPanel: RealBackgroundPanel } = jest.requireActual('../BackgroundPanel') as typeof import('../BackgroundPanel');

beforeAll(() => {
  const g = globalThis as unknown as Record<string, unknown>;
  g.ResizeObserver = g.ResizeObserver || class { observe() {} unobserve() {} disconnect() {} };
  g.IntersectionObserver = g.IntersectionObserver || class { observe() {} unobserve() {} disconnect() {} takeRecords() { return []; } };
});

const NEW_IMG = 'https://x.supabase.co/storage/v1/object/public/assets/t/big-photo.jpg';
const SUNSET = 'linear-gradient(135deg, #ff6b6b 0%, #ffa94d 50%, #ffd93d 100%)';
const KEPT_BG = 'Your image finished uploading and is in your media library. It was not applied, because you chose a different background while it uploaded.';
const KEPT_MEDIA = 'Your file finished uploading and is in your media library. It was not applied, because that item changed while it uploaded.';

type Z = Template['zones'][number];
/** A save request body, as the editor sends it (only what these tests read). */
type SaveBody = { id: string; bgImage?: string | null; bgGradient?: string | null; zones: Array<{ defaultConfig: Record<string, unknown> }> };
const imageZone = (id = 'zi', sortOrder = 0) => ({ id, name: 'Photo', widgetType: 'IMAGE', x: 0, y: 0, width: 50, height: 50, zIndex: 1, sortOrder, sceneId: null, defaultConfig: { assetUrl: 'https://x/old.jpg' } }) as unknown as Z;
const carousel = (id = 'zc', sortOrder = 1) => ({ id, name: 'Carousel', widgetType: 'IMAGE_CAROUSEL', x: 50, y: 0, width: 50, height: 50, zIndex: 1, sortOrder, sceneId: null, defaultConfig: { urls: ['https://x/a.jpg'] } }) as unknown as Z;

function lobby(over: Partial<Template> = {}): Template {
  return {
    id: 'tpl-1', name: 'Lobby', description: '', screenWidth: 1920, screenHeight: 1080, bgColor: '#000000', bgGradient: '', bgImage: '', isSystem: false,
    isTouchEnabled: false, scenes: [], zones: [imageZone(), carousel()], updatedAt: '2026-12-14T00:00:00.000Z',
    ...over,
  } as unknown as Template;
}
const other = (): Template => ({ ...lobby(), id: 'tpl-2', name: 'Gym', zones: [imageZone(), carousel()], updatedAt: '2026-12-14T00:00:09.000Z' } as unknown as Template);
/** The copy as the API returns it when the builder opens it: its own zone ids. */
const copyFromServer = (): Template => ({
  ...lobby(), id: 'copy', name: 'Lobby copy', zones: [imageZone('copy-zi', 0), carousel('copy-zc', 1)], updatedAt: '2026-12-14T00:00:05.000Z',
} as unknown as Template);

function deferred<T = unknown>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}
const flush = async () => { for (let i = 0; i < 20; i++) await act(async () => { await Promise.resolve(); }); };
const st = () => useBuilderStore.getState();
/** An edit no upload touches: the design's name. */
const unrelatedEdit = () => act(() => { st().setMeta({ name: `${st().meta.name} (edited)` }); expect(st().isDirty).toBe(true); });
const cfg = (id: string) => st().zones.find((z) => z.id === id)?.defaultConfig as Record<string, unknown>;
const saves = (id = 'tpl-1') => documentMutate.mock.calls.map((c) => c[0] as SaveBody).filter((b) => b?.id === id);
const lastSave = (id = 'tpl-1') => saves(id)[saves(id).length - 1];

const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
let view: ReturnType<typeof render>;
function ui(t: Template, opts: { zones?: boolean } = {}) {
  const noop = () => undefined;
  const onConfigChange = (id: string, patch: Record<string, unknown>) => {
    const z = useBuilderStore.getState().zones.find((x) => x.id === id);
    if (z) useBuilderStore.getState().updateZone(id, { defaultConfig: { ...z.defaultConfig, ...patch } }, true);
  };
  return (
    <QueryClientProvider client={qc}>
      <BuilderShell template={t} onBack={noop} onSaved={noop} />
      <RealBackgroundPanel />
      {opts.zones !== false && (t.zones || []).map((z) => (
        <BuilderZone key={z.id} zone={z as unknown as Zone} selected={false} previewMode={false} onPointerDown={noop} onResizePointerDown={noop} onSelect={noop} onConfigChange={onConfigChange} />
      ))}
    </QueryClientProvider>
  );
}
let strict = false;
const wrapStrict = (el: React.ReactElement) => (strict ? <React.StrictMode>{el}</React.StrictMode> : el);
async function open(t: Template) { view = render(wrapStrict(ui(t))); await flush(); }
async function show(t: Template) { view.rerender(wrapStrict(ui(t))); await flush(); }
async function save() { await act(async () => { fireEvent.keyDown(window, { key: 's', metaKey: true }); }); await flush(); }
async function saveAsCopy() { await act(async () => { fireEvent.keyDown(window, { key: 's', metaKey: true, shiftKey: true }); }); await flush(); }

function held() {
  const d = deferred<{ id: string; fileUrl: string; mimeType: string }>();
  return { promise: d.promise, finish: (url = NEW_IMG) => act(async () => { d.resolve({ id: 'asset-new', fileUrl: url, mimeType: 'image/jpeg' }); }) };
}
async function uploadBackground() {
  const up = held();
  uploadAssetDirect.mockReturnValueOnce(up.promise);
  const input = document.querySelector('input[type="file"]') as HTMLInputElement;
  await act(async () => { fireEvent.change(input, { target: { files: [new File(['x'], 'big-photo.jpg', { type: 'image/jpeg' })] } }); });
  return up;
}
async function dropOn(zoneId: string) {
  const up = held();
  uploadAssetDirect.mockReturnValueOnce(up.promise);
  const el = document.querySelector(`[data-zone-id="${zoneId}"]`)!;
  await act(async () => { fireEvent.drop(el, { dataTransfer: { files: [new File(['x'], 'big-photo.jpg', { type: 'image/jpeg' })], types: ['Files'] } }); });
  return up;
}

const COPY_CREATED = { id: 'copy', createdAt: '2026-12-14T00:00:01.000Z', updatedAt: '2026-12-14T00:00:01.000Z' };
beforeEach(() => {
  try { window.localStorage.clear(); } catch { /* not available */ }
  toast.mockReset();
  uploadAssetDirect.mockReset();
  metaMutate.mockReset().mockResolvedValue({ updatedAt: '2026-12-14T00:00:04.000Z' });
  zonesMutate.mockReset().mockImplementation(async (b: SaveBody) => ({ id: b.id, updatedAt: '2026-12-14T00:00:05.000Z' }));
  documentMutate.mockReset().mockImplementation(async (b: SaveBody) => ({ id: b.id, updatedAt: `${b.id}-saved-${documentMutate.mock.calls.length}` }));
  // As the API answers a create: the copy, with its revision (created = updated).
  createMutate.mockReset().mockResolvedValue(COPY_CREATED);
  deleteMutate.mockReset().mockResolvedValue({});
  restoreMutate.mockReset();
  routerPush.mockReset();
  apiFetch.mockReset().mockImplementation(async (url: string, init?: { method?: string }) => {
    if (url === '/templates/copy/scenes' && !init?.method) return [];
    return new Promise(() => undefined);
  });
  resetUploadIntentForTests();
});
afterEach(() => { view?.unmount(); });

// ─── 1. Save while the work is in flight ─────────────────────────────────────

describe.each([
  // The save sends an empty background as null.
  ['the background', async () => uploadBackground(), () => st().meta.bgImage, (b: SaveBody) => b.bgImage ?? ''],
  ['an image zone', async () => dropOn('zi'), () => cfg('zi').assetUrl, (b: SaveBody) => String(b.zones[0].defaultConfig.assetUrl)],
  ['a carousel', async () => dropOn('zc'), () => (cfg('zc').urls as string[]).join(' '), (b: SaveBody) => (b.zones[1].defaultConfig.urls as string[]).join(' ')],
] as const)('Save while an upload for %s is in flight', (_name, start, onScreen, inSave) => {
  it('the save carries what is on screen; the file landing after it makes the template unsaved, and the next save carries it', async () => {
    await open(lobby());
    const before = onScreen();
    const up = await start();
    // Something to save: since 2026-12-14 a save with nothing unsaved sends
    // nothing. An unrelated edit, which must not cancel the upload either.
    unrelatedEdit();
    await save();
    expect(inSave(lastSave())).toBe(before);
    expect(st().isDirty).toBe(false);

    await up.finish();
    await flush();
    expect(onScreen()).toContain(NEW_IMG);
    expect(st().isDirty).toBe(true);

    await save();
    expect(inSave(lastSave())).toContain(NEW_IMG);
    expect(st().isDirty).toBe(false);
  });

  it('the file landing DURING the save: the template stays unsaved and the follow-up save carries it', async () => {
    await open(lobby());
    const before = onScreen();
    const up = await start();
    const answer = deferred<{ id: string; updatedAt: string }>();
    documentMutate.mockImplementationOnce(() => answer.promise);
    unrelatedEdit(); // something to save (see above)
    await save();
    expect(saves()).toHaveLength(1);
    await up.finish();
    await flush();
    await act(async () => { answer.resolve({ id: 'tpl-1', updatedAt: 'first' }); });
    await flush();
    expect(inSave(saves()[0])).toBe(before);
    expect(saves()).toHaveLength(2);
    expect(inSave(saves()[1])).toContain(NEW_IMG);
    expect(st().isDirty).toBe(false);
  });
});

describe('Save while an upload is in flight, with a newer choice made meanwhile', () => {
  it('the background: the newer gradient is what is saved, and the late file changes nothing', async () => {
    await open(lobby());
    const up = await uploadBackground();
    act(() => { fireEvent.click(screen.getByTitle('Sunset')); });
    await save();
    expect(lastSave().bgGradient).toBe(SUNSET);
    expect(lastSave().bgImage).toBeNull();
    await up.finish();
    await flush();
    expect(st().meta.bgImage).toBe('');
    expect(st().isDirty).toBe(false);
    expect(toast).toHaveBeenCalledWith(KEPT_BG);
  });

  it('an image zone: a newer picture is what is saved, and the late file changes nothing', async () => {
    await open(lobby());
    const up = await dropOn('zi');
    act(() => { st().updateZone('zi', { defaultConfig: { ...cfg('zi'), assetUrl: 'https://x/newer.jpg' } }, true); });
    await save();
    expect(lastSave().zones[0].defaultConfig.assetUrl).toBe('https://x/newer.jpg');
    await up.finish();
    await flush();
    expect(cfg('zi').assetUrl).toBe('https://x/newer.jpg');
    expect(st().isDirty).toBe(false);
    expect(toast).toHaveBeenCalledWith(KEPT_MEDIA);
  });
});

// ─── 2. Leave or reload while the work is in flight ──────────────────────────

describe.each([
  ['the background', async () => uploadBackground(), () => st().meta.bgImage, KEPT_BG],
  ['an image zone', async () => dropOn('zi'), () => String(cfg('zi')?.assetUrl), KEPT_MEDIA],
  ['a carousel', async () => dropOn('zc'), () => (cfg('zc')?.urls as string[] | undefined)?.join(' ') ?? '', KEPT_MEDIA],
] as const)('Leave or reload while an upload for %s is in flight', (_name, start, onScreen, kept) => {
  it('leaving the builder: the file landing afterwards writes nothing into the design left behind', async () => {
    await open(lobby());
    const up = await start();
    const before = onScreen();
    view.unmount();
    render(<QueryClientProvider client={qc}><BuilderZone zone={imageZone() as unknown as Zone} selected={false} previewMode={false} onPointerDown={() => undefined} onResizePointerDown={() => undefined} onSelect={() => undefined} /></QueryClientProvider>);
    await up.finish();
    await flush();
    expect(onScreen()).toBe(before);
    expect(st().isDirty).toBe(false);
    expect(toast).toHaveBeenCalledWith(kept);
  });

  it('another design opened meanwhile is never written into', async () => {
    await open(lobby());
    const up = await start();
    await show(other());
    const before = onScreen();
    await up.finish();
    await flush();
    expect(st().templateId).toBe('tpl-2');
    expect(onScreen()).toBe(before);
    expect(st().isDirty).toBe(false);
  });

  it('the same design reopened meanwhile is not written into', async () => {
    await open(lobby());
    const up = await start();
    view.unmount();
    await open(lobby());
    const before = onScreen();
    await up.finish();
    await flush();
    expect(onScreen()).toBe(before);
    expect(st().isDirty).toBe(false);
  });
});

describe('the draft a reload offers', () => {
  beforeEach(() => { jest.useFakeTimers({ doNotFake: ['queueMicrotask', 'nextTick', 'setImmediate'] }); });
  afterEach(() => { jest.useRealTimers(); });
  const draftBg = () => listDrafts('tpl-1')[0]?.draft.meta as { bgImage?: string; bgGradient?: string } | undefined;

  it('holds the uploaded background when the page is closed right after the file lands (before the 3-second pause)', async () => {
    await open(lobby());
    act(() => { st().setMeta({ bgColor: '#123456' }); });
    await act(async () => { jest.advanceTimersByTime(3500); });
    expect(draftBg()?.bgImage ?? '').toBe('');
    const up = await uploadBackground();
    await up.finish();
    await flush();
    expect(st().meta.bgImage).toBe(NEW_IMG);
    act(() => { window.dispatchEvent(new Event('pagehide')); });
    expect(draftBg()?.bgImage).toBe(NEW_IMG);
  });

  it('holds the newer gradient, not the image that lost to it', async () => {
    await open(lobby());
    const up = await uploadBackground();
    act(() => { fireEvent.click(screen.getByTitle('Sunset')); });
    await up.finish();
    await flush();
    act(() => { window.dispatchEvent(new Event('pagehide')); });
    expect(draftBg()?.bgGradient).toBe(SUNSET);
    expect(draftBg()?.bgImage ?? '').toBe('');
  });
});

// ─── 3. Copy while the work is in flight ─────────────────────────────────────

describe('Save as copy while an upload is in flight', () => {
  it('the background: the file landing after the copy opened goes onto the copy as unsaved work, and the source is not written', async () => {
    await open(lobby());
    const up = await uploadBackground();
    await saveAsCopy();
    expect(routerPush).toHaveBeenCalledWith('/s1/templates/builder/copy');
    await show(copyFromServer());
    expect(st().templateId).toBe('copy');
    const sourceWrites = saves('tpl-1').length;
    await up.finish();
    await flush();
    expect(st().meta.bgImage).toBe(NEW_IMG);
    expect(st().isDirty).toBe(true);
    expect(toast).not.toHaveBeenCalled();
    await save();
    expect(lastSave('copy').bgImage).toBe(NEW_IMG);
    expect(saves('tpl-1')).toHaveLength(sourceWrites);
  });

  // `next dev` renders in React Strict Mode, which runs every effect twice
  // as a component mounts. The copy must still get the file (and the edits
  // the copy carries over) when the shell opening it is mounted that way.
  it('the background, in React Strict Mode: the file still lands on the copy', async () => {
    strict = true;
    try {
      await open(lobby());
      const up = await uploadBackground();
      await saveAsCopy();
      view.unmount();
      await open(copyFromServer());
      expect(st().templateId).toBe('copy');
      await up.finish();
      await flush();
      expect(st().meta.bgImage).toBe(NEW_IMG);
      expect(st().isDirty).toBe(true);
    } finally { strict = false; }
  });

  it('an edit landing while the copy opens, in React Strict Mode: it is carried onto the copy', async () => {
    strict = true;
    try {
      await open(lobby());
      routerPush.mockImplementation(() => { st().updateZone('zi', { defaultConfig: { assetUrl: 'https://x/late-edit.jpg' } }, true); });
      await saveAsCopy();
      view.unmount();
      await open(copyFromServer());
      expect(st().templateId).toBe('copy');
      expect(JSON.stringify(st().zones)).toContain('late-edit');
      expect(st().isDirty).toBe(true);
    } finally { strict = false; }
  });

  it('an image zone: the file goes onto the copy of that zone', async () => {
    await open(lobby());
    const up = await dropOn('zi');
    await saveAsCopy();
    await show(copyFromServer());
    await up.finish();
    await flush();
    expect(cfg('copy-zi').assetUrl).toBe(NEW_IMG);
    expect(st().isDirty).toBe(true);
    await save();
    expect(lastSave('copy').zones[0].defaultConfig.assetUrl).toBe(NEW_IMG);
  });

  it('a carousel: the photo is added to the copy of that carousel', async () => {
    await open(lobby());
    const up = await dropOn('zc');
    await saveAsCopy();
    await show(copyFromServer());
    await up.finish();
    await flush();
    expect(cfg('copy-zc').urls).toEqual(['https://x/a.jpg', NEW_IMG]);
  });

  it('a newer choice made on the copy before the file lands wins there', async () => {
    await open(lobby());
    const up = await uploadBackground();
    await saveAsCopy();
    await show(copyFromServer());
    act(() => { fireEvent.click(screen.getByTitle('Sunset')); });
    await up.finish();
    await flush();
    expect(st().meta.bgGradient).toBe(SUNSET);
    expect(st().meta.bgImage).toBe('');
    expect(toast).toHaveBeenCalledWith(KEPT_BG);
  });

  it('a newer choice made on the source before the copy was made wins on the copy too', async () => {
    await open(lobby());
    const up = await dropOn('zi');
    act(() => { st().updateZone('zi', { defaultConfig: { ...cfg('zi'), assetUrl: 'https://x/newer.jpg' } }, true); });
    await saveAsCopy();
    expect(lastSave('copy').zones[0].defaultConfig.assetUrl).toBe('https://x/newer.jpg');
    await show(copyFromServer());
    await up.finish();
    await flush();
    expect(cfg('copy-zi').assetUrl).toBe('https://x/old.jpg'); // the copy as saved: it was written with "newer"
    expect(JSON.stringify(st().zones)).not.toContain(NEW_IMG);
  });

  it('the file landing while the copy is being written is written into the copy before it opens', async () => {
    await open(lobby());
    const up = await uploadBackground();
    const first = deferred<{ id: string; updatedAt: string }>();
    documentMutate.mockImplementationOnce(() => first.promise);
    await saveAsCopy();
    await up.finish();
    await flush();
    // A revision as the API states it (a date): the copy's next write is guarded on it.
    await act(async () => { first.resolve({ id: 'copy', updatedAt: '2026-12-14T00:00:06.000Z' }); });
    await flush();
    expect(lastSave('copy').bgImage).toBe(NEW_IMG);
  });
});

// ─── 4. The builder's own requests across a switch of design ─────────────────

describe('a save, a reload or a copy that finishes after another design was opened', () => {
  it('a save of the first design does not hand its saved revision to the second', async () => {
    await open(lobby());
    act(() => { st().setMeta({ bgColor: '#123456' }); });
    const answer = deferred<{ id: string; updatedAt: string }>();
    documentMutate.mockImplementationOnce(() => answer.promise);
    await save();
    await show(other());
    expect(st().serverUpdatedAt).toBe('2026-12-14T00:00:09.000Z');
    await act(async () => { answer.resolve({ id: 'tpl-1', updatedAt: 'tpl-1-after-save' }); });
    await flush();
    expect(st().templateId).toBe('tpl-2');
    expect(st().serverUpdatedAt).toBe('2026-12-14T00:00:09.000Z');
  });

  it('"Save as copy" never writes the design opened meanwhile into the copy', async () => {
    await open(lobby());
    const create = deferred<{ id: string }>();
    createMutate.mockReturnValueOnce(create.promise);
    await saveAsCopy();
    await show(other());
    act(() => { st().updateZone('zi', { defaultConfig: { assetUrl: 'https://x/gym-only.jpg' } }, true); });
    await act(async () => { create.resolve(COPY_CREATED); });
    await flush();
    expect(saves('copy').length).toBeGreaterThan(0);
    for (const b of saves('copy')) expect(JSON.stringify(b)).not.toContain('gym-only');
  });

  it('"Reload theirs" answered after another design was opened does not replace that design', async () => {
    await open(lobby());
    act(() => { st().setMeta({ bgColor: '#123456' }); });
    documentMutate.mockImplementationOnce(async () => { throw Object.assign(new Error('stale'), { status: 409, code: 'TEMPLATE_STALE', body: { serverUpdatedAt: '2026-12-14T00:00:07.000Z' } }); });
    await save();
    const fresh = deferred<Template>();
    apiFetch.mockImplementation((url: string) => (url === '/templates/tpl-1' ? fresh.promise : new Promise(() => undefined)));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Reload/i })); });
    await show(other());
    const before = JSON.stringify({ zones: st().zones, meta: st().meta, saved: st().serverUpdatedAt });
    await act(async () => { fresh.resolve({ ...lobby(), name: 'Lobby (theirs)', bgColor: '#abcdef', updatedAt: '2026-12-14T00:00:07.000Z' } as unknown as Template); });
    await flush();
    expect(st().templateId).toBe('tpl-2');
    expect(JSON.stringify({ zones: st().zones, meta: st().meta, saved: st().serverUpdatedAt })).toBe(before);
  });
});
