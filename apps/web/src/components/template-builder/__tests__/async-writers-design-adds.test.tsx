/**
 * The newest choice wins — for the builder's writers that wait for a request
 * and then ADD to the open design or change it as a whole: the brand kit's
 * logo and website detection, "Design one with AI", making and deleting a
 * page, and an AI image made for a picker.
 *
 * Adding competes with nothing, so an unrelated edit made meanwhile is always
 * kept (and is asserted kept). What these must never do is write into a
 * design that is no longer the one the work was started in: another design
 * opened meanwhile, the same design reopened, or a design the builder left.
 */
import React from 'react';
import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';

const toast = jest.fn();
jest.mock('sonner', () => ({ toast: Object.assign((...a: unknown[]) => toast(...a), { error: (...a: unknown[]) => toast(...a), success: (...a: unknown[]) => toast(...a) }) }));

const apiFetch = jest.fn();
jest.mock('@/lib/api-client', () => ({ ...jest.requireActual('@/lib/api-client'), apiFetch: (...a: unknown[]) => apiFetch(...a) }));

const createScene = jest.fn();
const deleteScene = jest.fn();
const adoptKit = jest.fn();
const generateDesigner = jest.fn();
const generateImage = jest.fn();
const LOGO = 'https://x/brand-logo.png';
jest.mock('@/hooks/use-api', () => ({
  useTemplate: () => ({ data: { brandKit: { logoUrl: 'https://x/brand-logo.png', palette: { primary: '#112233', secondary: '#445566', accent: '#778899' } } }, isLoading: false }),
  useTenantBranding: () => ({ data: undefined }),
  useAdoptTemplateBrandKit: () => ({ mutateAsync: (...a: unknown[]) => adoptKit(...a), isPending: false }),
  useClearTemplateBrandKit: () => ({ mutateAsync: jest.fn(), isPending: false }),
  useRecordTemplateBrandStamp: () => ({ mutate: jest.fn(), mutateAsync: jest.fn() }),
  useTemplateScenes: () => ({ data: undefined, isFetching: false }),
  useCreateScene: () => ({ mutateAsync: (...a: unknown[]) => createScene(...a), isPending: false }),
  useUpdateScene: () => ({ mutateAsync: jest.fn().mockResolvedValue({}), isPending: false }),
  useDeleteScene: () => ({ mutateAsync: (...a: unknown[]) => deleteScene(...a), isPending: false }),
  useTenant: () => ({ data: undefined }),
  useGenerateDesignerCandidates: () => ({ mutateAsync: (...a: unknown[]) => generateDesigner(...a), isPending: false }),
  useGenerateImage: () => ({ mutateAsync: (...a: unknown[]) => generateImage(...a), isPending: false }),
  useAiAllowance: () => ({ data: undefined }),
}));
jest.mock('@/hooks/use-tenant-copy', () => ({ useTenantCopy: () => ({ vertical: 'VENUE' }) }));
jest.mock('@/components/ai/AiGenerateButton', () => ({
  getAiStatusSource: () => Promise.resolve('tenant'),
  aiStatusPlanRequired: () => false,
}));
jest.mock('next/dynamic', () => () => function DynamicStub() { return null; });
jest.mock('@/components/widgets/WidgetRenderer', () => ({ WidgetPreview: () => null }));
jest.mock('next/navigation', () => ({ useParams: () => ({ schoolId: 's1' }), useRouter: () => ({ push: jest.fn() }) }));
jest.mock('../media-sizing', () => ({
  ...jest.requireActual('../media-sizing'),
  readMediaDimensions: jest.fn().mockResolvedValue({ width: 400, height: 200 }),
}));
jest.mock('@/components/ui/app-dialog', () => ({
  appAlert: jest.fn().mockResolvedValue(undefined),
  appConfirm: jest.fn().mockResolvedValue(true),
}));

import { BrandKitPanel } from '../BrandKitPanel';
import { AppConfigForm } from '../../apps/AppConfigForm';
import { getApp } from '../../apps/app-registry';
import { AiImageGenerateButton } from '@/components/ai/AiImageGenerateButton';
import { usePages } from '../usePages';
import { useBuilderStore } from '../useBuilderStore';
import { readMediaDimensions } from '../media-sizing';
import { noteDesignClosed, resetUploadIntentForTests } from '../upload-intent';
import type { Zone } from '../types';

beforeAll(() => {
  const g = globalThis as unknown as Record<string, unknown>;
  g.ResizeObserver = g.ResizeObserver || class { observe() {} unobserve() {} disconnect() {} };
});

type Meta = ReturnType<typeof useBuilderStore.getState>['meta'];
const textZone = (): Zone => ({ id: 'zt', name: 'Title', widgetType: 'TEXT', x: 0, y: 0, width: 40, height: 20, zIndex: 1, sortOrder: 0, defaultConfig: { content: 'Hello', color: '#000000' } } as Zone);
function open(id: string, zones: Zone[] = [textZone()], scenes = [{ id: `${id}-home`, templateId: id, name: 'Home', sortOrder: 0, isDefault: true }]) {
  useBuilderStore.getState().init({
    id, isSystem: false, zones,
    meta: { name: id, description: '', screenWidth: 1920, screenHeight: 1080, bgColor: '#000000', bgGradient: '', bgImage: '' } as Meta,
    isTouchEnabled: false, idleResetMs: 60000, scenes, updatedAt: `${id}-saved`,
  });
}
const st = () => useBuilderStore.getState();
function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}
const settle = () => act(async () => { for (let i = 0; i < 6; i++) { await Promise.resolve(); await new Promise((r) => setTimeout(r, 0)); } });
/** The design as it stands — for "nothing was written into it". */
const snapshot = () => JSON.stringify({ zones: st().zones, meta: st().meta, scenes: st().scenes, active: st().activeSceneId, saved: st().serverUpdatedAt, dirty: st().isDirty });

beforeEach(() => {
  toast.mockReset();
  apiFetch.mockReset();
  createScene.mockReset();
  deleteScene.mockReset();
  adoptKit.mockReset();
  generateDesigner.mockReset();
  generateImage.mockReset();
  (readMediaDimensions as jest.Mock).mockReset().mockResolvedValue({ width: 400, height: 200 });
  resetUploadIntentForTests();
});

// ─── Brand kit ▸ Add logo (the logo's size is read, then a zone is added) ────

describe('Brand kit ▸ Add logo', () => {
  async function startAddLogo() {
    const measured = deferred<{ width: number; height: number }>();
    (readMediaDimensions as jest.Mock).mockReturnValueOnce(measured.promise);
    render(<BrandKitPanel />);
    await settle();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Add logo/i })); });
    return measured;
  }
  const logoZones = () => st().zones.filter((z) => z.widgetType === 'LOGO');

  it('adds the logo when nothing else happened, and an edit made meanwhile is kept', async () => {
    open('t1');
    const measured = await startAddLogo();
    act(() => { st().updateZone('zt', { defaultConfig: { ...st().zones[0].defaultConfig, content: 'Edited' } }, true); });
    await act(async () => { measured.resolve({ width: 400, height: 200 }); });
    await settle();
    expect(logoZones()).toHaveLength(1);
    expect((logoZones()[0].defaultConfig as Record<string, unknown>).logoUrl).toBe(LOGO);
    expect((st().zones.find((z) => z.id === 'zt')!.defaultConfig as Record<string, unknown>).content).toBe('Edited');
  });

  it('the same design reopened while the logo is measured: nothing is added to it', async () => {
    open('t1');
    const measured = await startAddLogo();
    act(() => { open('t1'); });
    const before = snapshot();
    await act(async () => { measured.resolve({ width: 400, height: 200 }); });
    await settle();
    expect(snapshot()).toBe(before);
  });
});

// ─── Brand kit ▸ Detect from website (detected, adopted, then applied) ───────

describe('Brand kit ▸ Detect from website', () => {
  async function startDetect() {
    const scraped = deferred<Record<string, unknown>>();
    apiFetch.mockImplementation((url: string) => (url === '/branding/scrape' ? scraped.promise : new Promise(() => undefined)));
    adoptKit.mockImplementation(async (kit: Record<string, unknown>) => ({ brandKit: kit }));
    render(<BrandKitPanel />);
    await settle();
    fireEvent.change(screen.getByRole('textbox', { name: /Website address/i }), { target: { value: 'example.com' } });
    await act(async () => { fireEvent.keyDown(screen.getByRole('textbox', { name: /Website address/i }), { key: 'Enter' }); });
    return scraped;
  }
  const preview = { palette: { primary: '#ff0000', secondary: '#00ff00', accent: '#0000ff' }, colors: ['#ff0000'], logos: [] };

  it('applies the detected brand when the design is still open', async () => {
    open('t1');
    const scraped = await startDetect();
    const before = snapshot();
    await act(async () => { scraped.resolve(preview); });
    await settle();
    expect(adoptKit).toHaveBeenCalledTimes(1);
    expect(snapshot()).not.toBe(before);
  });

  it('another design opened while the website is read: the brand is not applied to it', async () => {
    open('t1');
    const scraped = await startDetect();
    act(() => { open('t2'); });
    const before = snapshot();
    await act(async () => { scraped.resolve(preview); });
    await settle();
    expect(st().templateId).toBe('t2');
    expect(snapshot()).toBe(before);
  });
});

// ─── Apps ▸ "Design one with AI" ─────────────────────────────────────────────

const AI_DESIGN_NOT_ADDED = 'Your AI design is ready, but it was not added, because the place it was for was closed or removed while it was made.';

describe('Apps ▸ Design one with AI', () => {
  async function startDesign() {
    const made = deferred<{ candidates: Array<{ html: string }> }>();
    generateDesigner.mockReturnValueOnce(made.promise);
    render(<AppConfigForm app={getApp('web-url')!} onBack={jest.fn()} onDone={jest.fn()} initialValues={{ url: 'https://example.com' }} />);
    await settle();
    await act(async () => { fireEvent.click(screen.getByTitle('Design a bespoke on-brand board with AI')); });
    expect(generateDesigner).toHaveBeenCalledTimes(1);
    return made;
  }
  const boards = () => st().zones.filter((z) => z.widgetType === 'EXTERNAL_HTML');

  it('adds the board when the design is still open, and an edit made meanwhile is kept', async () => {
    open('t1');
    const made = await startDesign();
    act(() => { st().updateZone('zt', { defaultConfig: { ...st().zones[0].defaultConfig, content: 'Edited' } }, true); });
    await act(async () => { made.resolve({ candidates: [{ html: '<p>AI</p>' }] }); });
    await settle();
    expect(boards()).toHaveLength(1);
    expect((st().zones.find((z) => z.id === 'zt')!.defaultConfig as Record<string, unknown>).content).toBe('Edited');
  });

  it('a request that was not started says why, and the design stays as it was', async () => {
    open('t1');
    const before = snapshot();
    generateDesigner.mockRejectedValueOnce(Object.assign(new Error('the API’s own words'), { status: 429, code: 'AI_CALLS_TOO_FAST' }));
    render(<AppConfigForm app={getApp('web-url')!} onBack={jest.fn()} onDone={jest.fn()} initialValues={{ url: 'https://example.com' }} />);
    await settle();
    await act(async () => { fireEvent.click(screen.getByTitle('Design a bespoke on-brand board with AI')); });
    await settle();
    expect(screen.getByText(/more than 10 AI requests in a minute, so this one didn’t start/)).toBeInTheDocument();
    expect(snapshot()).toBe(before);
  });

  it('another design opened while the AI works: the board is not added to it', async () => {
    open('t1');
    const made = await startDesign();
    act(() => { open('t2'); });
    const before = snapshot();
    await act(async () => { made.resolve({ candidates: [{ html: '<p>AI</p>' }] }); });
    await settle();
    expect(snapshot()).toBe(before);
    // An AI design is not kept anywhere else: a result that is not added is
    // said out loud, never dropped in silence.
    expect(toast).toHaveBeenCalledWith(AI_DESIGN_NOT_ADDED);
  });

  it('setting up an app widget that was removed while the AI works: nothing is added in its place, and the operator is told', async () => {
    open('t1');
    act(() => { st().addZone('WEBPAGE'); });
    const appZone = st().zones.find((z) => z.widgetType === 'WEBPAGE')!.id;
    const made = deferred<{ candidates: Array<{ html: string }> }>();
    generateDesigner.mockReturnValueOnce(made.promise);
    render(<AppConfigForm app={getApp('web-url')!} zoneId={appZone} onBack={jest.fn()} onDone={jest.fn()} initialValues={{ url: 'https://example.com' }} />);
    await settle();
    await act(async () => { fireEvent.click(screen.getByTitle('Design a bespoke on-brand board with AI')); });
    act(() => { st().select(appZone); st().removeSelected(); });
    expect(st().zones.some((z) => z.id === appZone)).toBe(false);
    const before = snapshot();
    await act(async () => { made.resolve({ candidates: [{ html: '<p>AI</p>' }] }); });
    await settle();
    expect(snapshot()).toBe(before);
    expect(boards()).toHaveLength(0);
    expect(toast).toHaveBeenCalledWith(AI_DESIGN_NOT_ADDED);
  });
});

// ─── Pages ▸ Add page / Delete page ──────────────────────────────────────────

describe('Pages ▸ add and delete wait for the server', () => {
  it('Add page: the new page shows when the design is still open', async () => {
    open('t1');
    const made = deferred<{ id: string; name: string; sortOrder: number; isDefault: boolean; templateId: string }>();
    createScene.mockReturnValueOnce(made.promise);
    const { result } = renderHook(() => usePages());
    let added: Promise<string | null>;
    act(() => { added = result.current.addPage(); });
    await act(async () => { made.resolve({ id: 'p2', name: 'Page 2', sortOrder: 1, isDefault: false, templateId: 't1' }); });
    expect(await added!).toBe('p2');
    expect(st().scenes.map((s) => s.id)).toEqual(['t1-home', 'p2']);
    expect(st().activeSceneId).toBe('p2');
  });

  it('Add page: another design opened meanwhile gets neither the page nor a switch to it', async () => {
    open('t1');
    const made = deferred<{ id: string; name: string; sortOrder: number; isDefault: boolean; templateId: string }>();
    createScene.mockReturnValueOnce(made.promise);
    const { result } = renderHook(() => usePages());
    let added: Promise<string | null>;
    act(() => { added = result.current.addPage(); });
    act(() => { open('t2'); });
    const before = snapshot();
    await act(async () => { made.resolve({ id: 'p2', name: 'Page 2', sortOrder: 1, isDefault: false, templateId: 't1' }); });
    expect(await added!).toBeNull();
    expect(snapshot()).toBe(before);
  });

  it('Delete page: another design opened meanwhile keeps its own pages and its own save baseline', async () => {
    open('t1', [textZone()], [
      { id: 't1-home', templateId: 't1', name: 'Home', sortOrder: 0, isDefault: true },
      { id: 't1-two', templateId: 't1', name: 'Two', sortOrder: 1, isDefault: false },
    ]);
    const deleted = deferred<{ updatedAt: string }>();
    deleteScene.mockReturnValueOnce(deleted.promise);
    const { result } = renderHook(() => usePages());
    let done: Promise<void>;
    act(() => { done = result.current.deletePage('t1-two') as unknown as Promise<void>; });
    await settle();
    expect(deleteScene).toHaveBeenCalledTimes(1);
    act(() => { open('t2', [textZone()], [
      { id: 't1-two', templateId: 't2', name: 'Same id elsewhere', sortOrder: 0, isDefault: false },
      { id: 't2-home', templateId: 't2', name: 'Home', sortOrder: 1, isDefault: true },
    ]); });
    const before = snapshot();
    await act(async () => { deleted.resolve({ updatedAt: 't1-after-delete' }); });
    await done!;
    expect(snapshot()).toBe(before);
    expect(st().serverUpdatedAt).toBe('t2-saved');
  });
});

// ─── An AI image made for a picker ───────────────────────────────────────────

describe('Generate with AI (an image for a picker)', () => {
  async function startImage(onGenerated: jest.Mock) {
    const made = deferred<{ id: string; fileUrl: string; name: string; status: string }>();
    generateImage.mockReturnValueOnce(made.promise);
    const view = render(<AiImageGenerateButton onGenerated={onGenerated} />);
    await settle();
    await act(async () => { fireEvent.click(screen.getByTestId('ai-image-generate-button')); });
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'A sunset over the gym' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Generate image/i })); });
    expect(generateImage).toHaveBeenCalledTimes(1);
    return { made, view };
  }
  const asset = { id: 'ai1', fileUrl: 'https://x/ai.png', name: 'Sunset', status: 'PUBLISHED' };

  it('the image is used when the picker that asked for it is still open', async () => {
    const onGenerated = jest.fn();
    const { made } = await startImage(onGenerated);
    await act(async () => { made.resolve(asset); });
    await settle();
    expect(onGenerated).toHaveBeenCalledWith(asset);
  });

  it('the picker closed while the image was made: it is not used, and the operator is told it is in the library', async () => {
    const onGenerated = jest.fn();
    const { made, view } = await startImage(onGenerated);
    view.unmount();
    await act(async () => { made.resolve(asset); });
    await settle();
    expect(onGenerated).not.toHaveBeenCalled();
    expect(toast).toHaveBeenCalledWith('Your AI image is ready and is in your media library. It was not applied, because the place it was for was closed while it was made.');
  });
});

// ─── A design the builder left ───────────────────────────────────────────────

describe('a design the builder has left takes nothing', () => {
  it('Add page finishing after the builder left the design writes nothing into it', async () => {
    open('t1');
    const made = deferred<{ id: string; name: string; sortOrder: number; isDefault: boolean; templateId: string }>();
    createScene.mockReturnValueOnce(made.promise);
    const { result } = renderHook(() => usePages());
    let added: Promise<string | null>;
    act(() => { added = result.current.addPage(); });
    act(() => { noteDesignClosed('t1'); });
    const before = snapshot();
    await act(async () => { made.resolve({ id: 'p2', name: 'Page 2', sortOrder: 1, isDefault: false, templateId: 't1' }); });
    expect(await added!).toBeNull();
    expect(snapshot()).toBe(before);
  });
});
