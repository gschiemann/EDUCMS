/**
 * Owner-reported bug (2026-12-13): start uploading a large background image on
 * a slow connection; while it is still uploading choose the Sunset gradient (or
 * a solid colour, Remove background, Undo, or open another design). When the
 * upload finished, the image replaced the newer choice.
 *
 * The newest explicit choice wins: an upload's completion applies only if no
 * later choice has been made for the same target since it began (an intent
 * token — upload-intent.ts). If it lost, the file is still in the library and a
 * calm notice says so. Every upload below is HELD (a deferred promise) so the
 * later choice really happens mid-upload, on the REAL components.
 */
import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const toast = jest.fn();
jest.mock('sonner', () => ({ toast: (...a: unknown[]) => toast(...a) }));

jest.mock('@/lib/api-client', () => ({
  ...jest.requireActual('@/lib/api-client'),
  apiFetch: jest.fn(() => new Promise(() => undefined)),
}));

jest.mock('@/hooks/use-api', () => ({
  ...jest.requireActual('@/hooks/use-api'),
  useTemplate: () => ({ data: { brandKit: { palette: { primary: '#112233' } } }, isLoading: false }),
  useTemplateBackdrops: () => ({ data: [], isLoading: false }),
  useAssets: () => ({ data: [], isLoading: false }),
}));

const uploadAssetDirect = jest.fn();
jest.mock('@/lib/direct-upload', () => ({
  ...jest.requireActual('@/lib/direct-upload'),
  uploadAssetDirect: (...a: unknown[]) => uploadAssetDirect(...a),
}));
jest.mock('../media-sizing', () => ({
  ...jest.requireActual('../media-sizing'),
  readMediaDimensions: jest.fn().mockResolvedValue({ width: 800, height: 600 }),
}));
jest.mock('@/components/ui/app-dialog', () => ({
  appAlert: jest.fn().mockResolvedValue(undefined),
  appConfirm: jest.fn().mockResolvedValue(false),
}));

import { BackgroundPanel } from '../BackgroundPanel';
import { PropertiesPanel, AssetLibraryModal } from '../PropertiesPanel';
import { BuilderZone } from '../BuilderZone';
import { placeDroppedImageFiles } from '../BuilderCanvas';
import { useBuilderStore } from '../useBuilderStore';
import { ZONE_MEDIA_KEYS } from '../zone-media-keys';
import { readMediaDimensions } from '../media-sizing';
import type { Zone } from '../types';

beforeAll(() => {
  const g = globalThis as unknown as Record<string, unknown>;
  g.ResizeObserver = g.ResizeObserver || class { observe() {} unobserve() {} disconnect() {} };
  g.IntersectionObserver = g.IntersectionObserver || class { observe() {} unobserve() {} disconnect() {} takeRecords() { return []; } };
});

const SUNSET = 'linear-gradient(135deg, #ff6b6b 0%, #ffa94d 50%, #ffd93d 100%)';
const NEW_IMG = 'https://x.supabase.co/storage/v1/object/public/assets/t/big-photo.jpg';
const KEPT_BG = 'Your image finished uploading and is in your media library. It was not applied, because you chose a different background while it uploaded.';
const KEPT_MEDIA = 'Your file finished uploading and is in your media library. It was not applied, because that item changed while it uploaded.';

function held() {
  let resolve!: (v: { id: string; fileUrl: string; mimeType: string }) => void;
  const promise = new Promise<{ id: string; fileUrl: string; mimeType: string }>((r) => { resolve = r; });
  return { promise, finish: (url = NEW_IMG) => resolve({ id: 'asset-new', fileUrl: url, mimeType: 'image/jpeg' }) };
}

type Meta = ReturnType<typeof useBuilderStore.getState>['meta'];
function open(id: string, meta: Partial<Meta> = {}, zones: Zone[] = []) {
  useBuilderStore.getState().init({
    id, isSystem: false, zones,
    meta: { name: id, description: '', screenWidth: 1920, screenHeight: 1080, bgColor: '#000000', bgGradient: '', bgImage: '', ...meta } as Meta,
    isTouchEnabled: false, idleResetMs: 60000, scenes: [],
  });
}
const meta = () => useBuilderStore.getState().meta;
const photo = () => new File(['x'.repeat(10)], 'big-photo.jpg', { type: 'image/jpeg' });
const wrap = (ui: React.ReactElement) => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
};
const settle = () => act(async () => { await Promise.resolve(); await new Promise((r) => setTimeout(r, 0)); });

beforeEach(() => { uploadAssetDirect.mockReset(); toast.mockReset(); });

// ─── Background tab ─────────────────────────────────────────────────────────

describe('Background tab upload', () => {
  async function startUpload() {
    const up = held();
    uploadAssetDirect.mockReturnValueOnce(up.promise);
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    await act(async () => { fireEvent.change(input, { target: { files: [photo()] } }); });
    expect(uploadAssetDirect).toHaveBeenCalled();
    return up;
  }
  const expectKept = () => {
    expect(meta().bgImage).toBe('');
    expect(toast).toHaveBeenCalledWith(KEPT_BG);
  };

  it('an ordinary upload with no later choice still applies exactly as before', async () => {
    open('t1');
    wrap(<BackgroundPanel />);
    const up = await startUpload();
    await act(async () => { up.finish(); });
    await settle();
    expect(meta().bgImage).toBe(NEW_IMG);
    expect(toast).not.toHaveBeenCalled();
  });

  it('the Sunset gradient chosen mid-upload wins', async () => {
    open('t1');
    wrap(<BackgroundPanel />);
    const up = await startUpload();
    act(() => { fireEvent.click(screen.getByTitle('Sunset')); });
    await act(async () => { up.finish(); });
    await settle();
    expect(meta().bgGradient).toBe(SUNSET);
    expectKept();
  });

  it('a solid colour chosen mid-upload wins', async () => {
    open('t1');
    wrap(<BackgroundPanel />);
    const up = await startUpload();
    act(() => { fireEvent.click(screen.getByTitle('Primary • #112233')); });
    await act(async () => { up.finish(); });
    await settle();
    expect(meta().bgColor).toBe('#112233');
    expectKept();
  });

  it('Remove background mid-upload wins', async () => {
    open('t1', { bgColor: '#336699' });
    wrap(<BackgroundPanel />);
    const up = await startUpload();
    act(() => { fireEvent.click(screen.getByTitle('Remove background')); });
    await act(async () => { up.finish(); });
    await settle();
    expect([meta().bgColor, meta().bgGradient, meta().bgImage]).toEqual(['', '', '']);
    expect(toast).toHaveBeenCalledWith(KEPT_BG);
  });

  it('Undo mid-upload wins', async () => {
    open('t1');
    act(() => { useBuilderStore.getState().setMeta({ bgColor: '', bgGradient: SUNSET, bgImage: '' }); });
    wrap(<BackgroundPanel />);
    const up = await startUpload();
    act(() => { useBuilderStore.getState().undo(); });
    await act(async () => { up.finish(); });
    await settle();
    expect(meta().bgColor).toBe('#000000');
    expect(meta().bgGradient).toBe('');
    expectKept();
  });

  it('choosing the gradient that is already applied still counts as a later choice', async () => {
    open('t1', { bgColor: '', bgGradient: SUNSET });
    wrap(<BackgroundPanel />);
    const up = await startUpload();
    act(() => { fireEvent.click(screen.getByTitle('Sunset')); });
    await act(async () => { up.finish(); });
    await settle();
    expect(meta().bgGradient).toBe(SUNSET);
    expectKept();
  });

  it('opening another design mid-upload: never applied to the other design', async () => {
    open('t1');
    wrap(<BackgroundPanel />);
    const up = await startUpload();
    act(() => { open('t2', { bgColor: '#abcdef' }); });
    await act(async () => { up.finish(); });
    await settle();
    expect(useBuilderStore.getState().templateId).toBe('t2');
    expect(meta().bgColor).toBe('#abcdef');
    expect(meta().bgImage).toBe('');
  });

  it('re-opening the same design mid-upload: the reloaded design is not overwritten', async () => {
    open('t1');
    wrap(<BackgroundPanel />);
    const up = await startUpload();
    act(() => { open('t1', { bgColor: '#fedcba' }); });
    await act(async () => { up.finish(); });
    await settle();
    expect(meta().bgColor).toBe('#fedcba');
    expect(meta().bgImage).toBe('');
  });

  it('of two overlapping uploads, only the newer one applies', async () => {
    open('t1');
    wrap(<BackgroundPanel />);
    const first = await startUpload();
    const second = await startUpload();
    await act(async () => { second.finish('https://x/second.jpg'); });
    await settle();
    await act(async () => { first.finish('https://x/first.jpg'); });
    await settle();
    expect(meta().bgImage).toBe('https://x/second.jpg');
  });
});

// ─── Properties ▸ Backdrop (the design's Properties panel) ───────────────────

describe('Properties panel backdrop upload', () => {
  async function startUpload() {
    const up = held();
    uploadAssetDirect.mockReturnValueOnce(up.promise);
    const input = document.querySelector('input[type="file"][accept*="image"]') as HTMLInputElement
      ?? document.querySelector('input[type="file"]') as HTMLInputElement;
    await act(async () => { fireEvent.change(input, { target: { files: [photo()] } }); });
    expect(uploadAssetDirect).toHaveBeenCalled();
    return up;
  }

  it('applies when nothing else was chosen', async () => {
    open('t1');
    wrap(<PropertiesPanel />);
    const up = await startUpload();
    await act(async () => { up.finish(); });
    await settle();
    expect(meta().bgImage).toBe(NEW_IMG);
  });

  it('a background chosen elsewhere mid-upload wins', async () => {
    open('t1');
    wrap(<PropertiesPanel />);
    const up = await startUpload();
    act(() => { useBuilderStore.getState().setMeta({ bgColor: '', bgGradient: SUNSET, bgImage: '' }); });
    await act(async () => { up.finish(); });
    await settle();
    expect(meta().bgGradient).toBe(SUNSET);
    expect(meta().bgImage).toBe('');
    expect(toast).toHaveBeenCalledWith(KEPT_BG);
  });
});

// ─── A picture dropped on an image / carousel zone ───────────────────────────

describe('drop a picture on a zone', () => {
  const imageZone = (): Zone => ({ id: 'zi', name: 'Photo', widgetType: 'IMAGE', x: 0, y: 0, width: 50, height: 50, zIndex: 1, sortOrder: 0, defaultConfig: { url: 'https://x/old.jpg' } } as Zone);
  const carousel = (): Zone => ({ id: 'zc', name: 'Carousel', widgetType: 'IMAGE_CAROUSEL', x: 0, y: 0, width: 50, height: 50, zIndex: 1, sortOrder: 0, defaultConfig: { urls: ['https://x/a.jpg'] } } as Zone);

  function mountZone(zone: Zone) {
    const onConfigChange = (id: string, patch: Record<string, unknown>) => {
      const z = useBuilderStore.getState().zones.find((x) => x.id === id)!;
      useBuilderStore.getState().updateZone(id, { defaultConfig: { ...z.defaultConfig, ...patch } }, true);
    };
    const noop = () => undefined;
    wrap(<BuilderZone zone={zone} selected={false} previewMode={false} onPointerDown={noop} onResizePointerDown={noop} onSelect={noop} onConfigChange={onConfigChange} />);
  }
  async function drop(zoneId: string) {
    const up = held();
    uploadAssetDirect.mockReturnValueOnce(up.promise);
    const el = document.querySelector(`[data-zone-id="${zoneId}"]`)!;
    await act(async () => {
      fireEvent.drop(el, { dataTransfer: { files: [photo()], types: ['Files'] } });
    });
    expect(uploadAssetDirect).toHaveBeenCalled();
    return up;
  }
  const cfg = (id: string) => useBuilderStore.getState().zones.find((z) => z.id === id)?.defaultConfig as Record<string, unknown>;

  it('an image zone: applies when nothing changed', async () => {
    open('t1', {}, [imageZone()]);
    mountZone(imageZone());
    const up = await drop('zi');
    await act(async () => { up.finish(); });
    await settle();
    expect(JSON.stringify(cfg('zi'))).toContain(NEW_IMG);
  });

  it('an image zone: a newer picture chosen mid-upload wins', async () => {
    open('t1', {}, [imageZone()]);
    mountZone(imageZone());
    const up = await drop('zi');
    act(() => { useBuilderStore.getState().updateZone('zi', { defaultConfig: { url: 'https://x/newer.jpg' } }, true); });
    await act(async () => { up.finish(); });
    await settle();
    expect(cfg('zi').url).toBe('https://x/newer.jpg');
    expect(JSON.stringify(cfg('zi'))).not.toContain(NEW_IMG);
    expect(toast).toHaveBeenCalledWith(KEPT_MEDIA);
  });

  it('an image zone: Undo mid-upload wins (even back to the very same config object)', async () => {
    open('t1', {}, [imageZone()]);
    act(() => { useBuilderStore.getState().updateZone('zi', { defaultConfig: { url: 'https://x/second.jpg' } }, true); });
    mountZone(useBuilderStore.getState().zones[0]);
    const up = await drop('zi');
    act(() => { useBuilderStore.getState().undo(); });
    await act(async () => { up.finish(); });
    await settle();
    expect(cfg('zi').url).toBe('https://x/old.jpg');
    expect(JSON.stringify(cfg('zi'))).not.toContain(NEW_IMG);
  });

  it('an image zone: opening another design mid-upload — never applied there', async () => {
    open('t1', {}, [imageZone()]);
    mountZone(imageZone());
    const up = await drop('zi');
    act(() => { open('t2', {}, [imageZone()]); });
    await act(async () => { up.finish(); });
    await settle();
    expect(useBuilderStore.getState().templateId).toBe('t2');
    expect(cfg('zi').url).toBe('https://x/old.jpg');
    expect(JSON.stringify(cfg('zi'))).not.toContain(NEW_IMG);
  });

  it('a carousel: appends when nothing changed, using the list as it is now', async () => {
    open('t1', {}, [carousel()]);
    mountZone(carousel());
    const up = await drop('zc');
    await act(async () => { up.finish(); });
    await settle();
    expect(cfg('zc').urls).toEqual(['https://x/a.jpg', NEW_IMG]);
  });

  // A drop on a carousel ADDS a photo. It is never in competition with the
  // photos already there, so it is added to the list as it stands when the
  // upload finishes — never written over it, and never thrown away because
  // the list moved.
  it('a carousel: photos changed mid-upload — the upload is added to the list as it is now', async () => {
    open('t1', {}, [carousel()]);
    mountZone(carousel());
    const up = await drop('zc');
    act(() => { useBuilderStore.getState().updateZone('zc', { defaultConfig: { urls: ['https://x/a.jpg', 'https://x/b.jpg'] } }, true); });
    await act(async () => { up.finish(); });
    await settle();
    expect(cfg('zc').urls).toEqual(['https://x/a.jpg', 'https://x/b.jpg', NEW_IMG]);
    expect(toast).not.toHaveBeenCalled();
  });

  it('a carousel: two drops in a row both land, whichever finishes first', async () => {
    open('t1', {}, [carousel()]);
    mountZone(carousel());
    const first = await drop('zc');
    const second = await drop('zc');
    await act(async () => { second.finish('https://x/second.jpg'); });
    await settle();
    await act(async () => { first.finish('https://x/first.jpg'); });
    await settle();
    expect(cfg('zc').urls).toEqual(['https://x/a.jpg', 'https://x/second.jpg', 'https://x/first.jpg']);
    expect(toast).not.toHaveBeenCalled();
  });

  it('a carousel deleted mid-upload: nothing is applied, and the notice says the file is in the library', async () => {
    open('t1', {}, [carousel()]);
    mountZone(carousel());
    const up = await drop('zc');
    act(() => { useBuilderStore.getState().select('zc'); useBuilderStore.getState().removeSelected(); });
    await act(async () => { up.finish(); });
    await settle();
    expect(useBuilderStore.getState().zones).toHaveLength(0);
    expect(toast).toHaveBeenCalledWith(KEPT_MEDIA);
  });

  it('a carousel: another design opened mid-upload — never added there', async () => {
    open('t1', {}, [carousel()]);
    mountZone(carousel());
    const up = await drop('zc');
    act(() => { open('t2', {}, [carousel()]); });
    await act(async () => { up.finish(); });
    await settle();
    expect(cfg('zc').urls).toEqual(['https://x/a.jpg']);
  });

  // A replacement loses only to a later choice of PICTURE for the same item.
  // Changing something else about the item while the file uploads (corner
  // radius, fit, rotation) is not a competing choice: the picture still
  // arrives, and the other change is kept.
  it.each([
    ['the corner radius', { borderRadius: 24 }],
    ['the fit', { fitMode: 'contain' }],
    ['the rotation', { _zoneRotation: 15 }],
    ['the opacity', { opacity: 0.5 }],
  ])('an image zone: changing %s mid-upload does not cancel the upload', async (_name, patch) => {
    open('t1', {}, [imageZone()]);
    mountZone(imageZone());
    const up = await drop('zi');
    act(() => {
      const z = useBuilderStore.getState().zones.find((x) => x.id === 'zi')!;
      useBuilderStore.getState().updateZone('zi', { defaultConfig: { ...z.defaultConfig, ...patch } }, true);
    });
    await act(async () => { up.finish(); });
    await settle();
    expect(JSON.stringify(cfg('zi'))).toContain(NEW_IMG);
    expect(cfg('zi')).toMatchObject(patch);
    expect(toast).not.toHaveBeenCalled();
  });

  it('an image zone: moving or resizing it mid-upload does not cancel the upload', async () => {
    open('t1', {}, [imageZone()]);
    mountZone(imageZone());
    const up = await drop('zi');
    act(() => { useBuilderStore.getState().updateZone('zi', { x: 20, y: 30, width: 40, height: 40 }, true); });
    await act(async () => { up.finish(); });
    await settle();
    const z = useBuilderStore.getState().zones.find((x) => x.id === 'zi')!;
    expect(JSON.stringify(z.defaultConfig)).toContain(NEW_IMG);
    expect([z.x, z.y, z.width, z.height]).toEqual([20, 30, 40, 40]);
    expect(toast).not.toHaveBeenCalled();
  });

  it('an image zone: of two overlapping drops only the newer one applies', async () => {
    open('t1', {}, [imageZone()]);
    mountZone(imageZone());
    const first = await drop('zi');
    const second = await drop('zi');
    await act(async () => { second.finish('https://x/second.jpg'); });
    await settle();
    await act(async () => { first.finish('https://x/first.jpg'); });
    await settle();
    expect(JSON.stringify(cfg('zi'))).toContain('https://x/second.jpg');
    expect(JSON.stringify(cfg('zi'))).not.toContain('https://x/first.jpg');
    expect(toast).toHaveBeenCalledWith(KEPT_MEDIA);
  });

  it('an image zone deleted mid-upload: nothing is applied, and the notice says the file is in the library', async () => {
    open('t1', {}, [imageZone()]);
    mountZone(imageZone());
    const up = await drop('zi');
    act(() => { useBuilderStore.getState().select('zi'); useBuilderStore.getState().removeSelected(); });
    await act(async () => { up.finish(); });
    await settle();
    expect(useBuilderStore.getState().zones).toHaveLength(0);
    expect(toast).toHaveBeenCalledWith(KEPT_MEDIA);
  });

  it('an image zone: the picture removed mid-upload is a later choice — the upload does not bring one back', async () => {
    open('t1', {}, [imageZone()]);
    mountZone(imageZone());
    const up = await drop('zi');
    act(() => { useBuilderStore.getState().updateZone('zi', { defaultConfig: { url: '' } }, true); });
    await act(async () => { up.finish(); });
    await settle();
    expect(JSON.stringify(cfg('zi'))).not.toContain(NEW_IMG);
    expect(toast).toHaveBeenCalledWith(KEPT_MEDIA);
  });

  // The window after the upload: the picture's size is read before it is
  // applied. The same rule holds there.
  it('an image zone: a newer picture chosen while the uploaded one is being measured wins, with the notice', async () => {
    open('t1', {}, [imageZone()]);
    mountZone(imageZone());
    let measured!: (v: { width: number; height: number }) => void;
    (readMediaDimensions as jest.Mock).mockReturnValueOnce(new Promise((r) => { measured = r; }));
    const up = await drop('zi');
    await act(async () => { up.finish(); });
    await settle();
    act(() => { useBuilderStore.getState().updateZone('zi', { defaultConfig: { url: 'https://x/newer.jpg' } }, true); });
    await act(async () => { measured({ width: 800, height: 600 }); });
    await settle();
    expect(cfg('zi').url).toBe('https://x/newer.jpg');
    expect(JSON.stringify(cfg('zi'))).not.toContain(NEW_IMG);
    expect(toast).toHaveBeenCalledWith(KEPT_MEDIA);
  });

  it('an image zone: an unrelated change while the uploaded picture is being measured is kept, and the picture applies', async () => {
    open('t1', {}, [imageZone()]);
    mountZone(imageZone());
    let measured!: (v: { width: number; height: number }) => void;
    (readMediaDimensions as jest.Mock).mockReturnValueOnce(new Promise((r) => { measured = r; }));
    const up = await drop('zi');
    await act(async () => { up.finish(); });
    await settle();
    act(() => {
      const z = useBuilderStore.getState().zones.find((x) => x.id === 'zi')!;
      useBuilderStore.getState().updateZone('zi', { defaultConfig: { ...z.defaultConfig, borderRadius: 24 } }, true);
    });
    await act(async () => { measured({ width: 800, height: 600 }); });
    await settle();
    expect(JSON.stringify(cfg('zi'))).toContain(NEW_IMG);
    expect(cfg('zi').borderRadius).toBe(24);
    expect(toast).not.toHaveBeenCalled();
  });

  // The rule above only holds if every key a drop writes is one the store
  // watches. A handler that starts writing a new picture key fails here
  // until that key is added to ZONE_MEDIA_KEYS.
  it.each(['IMAGE', 'LOGO', 'STAFF_SPOTLIGHT'])('every key a drop writes on a %s is a watched picture key (or the measured size)', async (widgetType) => {
    const zone = { id: 'zk', name: 'K', widgetType, x: 0, y: 0, width: 50, height: 50, zIndex: 1, sortOrder: 0, defaultConfig: { keep: 'me' } } as unknown as Zone;
    open('t1', {}, [zone]);
    mountZone(zone);
    const before = { ...cfg('zk') };
    const up = await drop('zk');
    await act(async () => { up.finish(); });
    await settle();
    const after = cfg('zk');
    const written = Array.from(new Set([...Object.keys(before), ...Object.keys(after)])).filter((k) => before[k] !== after[k]);
    expect(written.length).toBeGreaterThan(0); // the drop really wrote something
    const watched = new Set<string>([...ZONE_MEDIA_KEYS, '_mediaWidth', '_mediaHeight']);
    expect(written.filter((k) => !watched.has(k))).toEqual([]);
    expect(written.some((k) => (ZONE_MEDIA_KEYS as readonly string[]).includes(k))).toBe(true);
    expect(after.keep).toBe('me');
  });
});

// ─── The media picker (image replace, logo, video poster, carousel photos) ───

describe('media picker upload (AssetLibraryModal)', () => {
  async function chooseFile() {
    const up = held();
    uploadAssetDirect.mockReturnValueOnce(up.promise);
    await settle();
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    await act(async () => { fireEvent.change(input, { target: { files: [photo()] } }); });
    expect(uploadAssetDirect).toHaveBeenCalled();
    return up;
  }

  it('picks the uploaded file when the picker is still open', async () => {
    const onPick = jest.fn();
    wrap(<AssetLibraryModal kind="image" onPick={onPick} onClose={jest.fn()} />);
    const up = await chooseFile();
    await act(async () => { up.finish(); });
    await settle();
    expect(onPick.mock.calls.map((c: unknown[]) => c[0])).toEqual([NEW_IMG]);
  });

  it('closing the picker mid-upload: the file is not applied, and the notice says it is in the library', async () => {
    const onPick = jest.fn();
    const view = wrap(<AssetLibraryModal kind="image" onPick={onPick} onClose={jest.fn()} />);
    const up = await chooseFile();
    view.unmount();
    await act(async () => { up.finish(); });
    await settle();
    expect(onPick).not.toHaveBeenCalled();
    expect(toast).toHaveBeenCalledWith(KEPT_MEDIA);
  });
});

// ─── A picture dropped on the canvas (adds a new image) ──────────────────────

describe('drop a picture on the canvas', () => {
  const pages = [
    { id: 'p1', templateId: 't1', name: 'One', sortOrder: 0, isDefault: true },
    { id: 'p2', templateId: 't1', name: 'Two', sortOrder: 1, isDefault: false },
  ];
  function openPaged() {
    useBuilderStore.getState().init({
      id: 't1', isSystem: false, zones: [],
      meta: { name: 't1', description: '', screenWidth: 1920, screenHeight: 1080, bgColor: '', bgGradient: '', bgImage: '' },
      isTouchEnabled: false, idleResetMs: 60000, scenes: pages,
    });
  }

  it('lands on the page it was dropped on', async () => {
    openPaged();
    const up = held();
    uploadAssetDirect.mockReturnValueOnce(up.promise);
    const done = placeDroppedImageFiles([photo()]);
    await act(async () => { up.finish(); });
    expect(await done).toHaveLength(1);
  });

  it('another page opened mid-upload: not placed there; the notice says it is in the library', async () => {
    openPaged();
    const up = held();
    uploadAssetDirect.mockReturnValueOnce(up.promise);
    const kept = jest.fn();
    const done = placeDroppedImageFiles([photo()], undefined, kept);
    act(() => { useBuilderStore.getState().setActiveSceneId('p2'); });
    await act(async () => { up.finish(); });
    expect(await done).toEqual([]);
    expect(useBuilderStore.getState().zones).toHaveLength(0);
    expect(kept).toHaveBeenCalledTimes(1);
  });
});
