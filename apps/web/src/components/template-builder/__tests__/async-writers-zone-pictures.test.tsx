/**
 * The newest choice wins — for every writer that finishes later than it
 * started and writes a zone's picture (or another single choice for a zone),
 * beyond the uploads `upload-newest-choice-wins.test.tsx` covers.
 *
 * Each writer is held mid-flight (a deferred promise) on the REAL component,
 * and the same three things are asked of it:
 *  - the newest choice for the same place wins, whichever finishes first;
 *  - an unrelated edit made meanwhile survives and does not cancel the work;
 *  - a design reloaded, replaced or closed meanwhile is never written into.
 * A result that loses is never deleted (an upload's file is in the library)
 * and, where an upload or a pick lost, the operator is told.
 */
import fs from 'fs';
import path from 'path';
import React, { StrictMode } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const toast = jest.fn();
jest.mock('sonner', () => ({ toast: Object.assign((...a: unknown[]) => toast(...a), { error: (...a: unknown[]) => toast(...a), success: (...a: unknown[]) => toast(...a) }) }));
jest.mock('@/lib/api-client', () => ({
  ...jest.requireActual('@/lib/api-client'),
  apiFetch: jest.fn(() => new Promise(() => undefined)),
}));
const assets: Array<Record<string, unknown>> = [];
jest.mock('@/hooks/use-api', () => ({
  ...jest.requireActual('@/hooks/use-api'),
  useTemplate: () => ({ data: { brandKit: { palette: { primary: '#112233' } } }, isLoading: false }),
  useTemplateBackdrops: () => ({ data: [], isLoading: false }),
  useAssets: () => ({ data: assets, isLoading: false }),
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
const qrDataUrl = jest.fn();
jest.mock('qrcode', () => ({ toDataURL: (...a: unknown[]) => qrDataUrl(...a) }));

import { PropertiesPanel } from '../PropertiesPanel';
import { MediaInsertPicker } from '../MediaInsertPicker';
import { MediaQuickControls } from '../SelectionControls';
import { placeDroppedImageFiles } from '../BuilderCanvas';
import { QrUrlField } from '../ExternalHtmlTextEditor';
import { useBuilderStore } from '../useBuilderStore';
import { readMediaDimensions, OPEN_MEDIA_PICKER_EVENT } from '../media-sizing';
import { beginZoneUpload, zoneUploadStillWanted, resetUploadIntentForTests, noteDesignClosed } from '../upload-intent';
import { SELECTABLE_SIGNAGE_TEMPLATES } from '@/components/widgets/signage-templates';
import type { Zone } from '../types';

beforeAll(() => {
  const g = globalThis as unknown as Record<string, unknown>;
  g.ResizeObserver = g.ResizeObserver || class { observe() {} unobserve() {} disconnect() {} };
  g.IntersectionObserver = g.IntersectionObserver || class { observe() {} unobserve() {} disconnect() {} takeRecords() { return []; } };
});

const PICK_NOT_APPLIED = 'The picture you chose was not applied, because that item changed meanwhile. It is still in your media library.';

type Meta = ReturnType<typeof useBuilderStore.getState>['meta'];
function open(id: string, zones: Zone[] = [], scenes: Array<{ id: string; templateId: string; name: string; sortOrder: number; isDefault: boolean }> = []) {
  useBuilderStore.getState().init({
    id, isSystem: false, zones,
    meta: { name: id, description: '', screenWidth: 1920, screenHeight: 1080, bgColor: '#000000', bgGradient: '', bgImage: '' } as Meta,
    isTouchEnabled: false, idleResetMs: 60000, scenes,
  });
}
const st = () => useBuilderStore.getState();
const cfg = (id: string) => st().zones.find((z) => z.id === id)?.defaultConfig as Record<string, unknown>;
const zoneOf = (id: string) => st().zones.find((z) => z.id === id)!;
const wrap = (ui: React.ReactElement) => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
};
const settle = () => act(async () => { for (let i = 0; i < 5; i++) { await Promise.resolve(); await new Promise((r) => setTimeout(r, 0)); } });
function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}
/** Hold the next measurement of a picture's size. */
function holdMeasure() {
  const d = deferred<{ width: number; height: number } | null>();
  (readMediaDimensions as jest.Mock).mockReturnValueOnce(d.promise);
  return { finish: (v: { width: number; height: number } | null = { width: 800, height: 600 }) => act(async () => { d.resolve(v); }) };
}

const imageZone = (over: Partial<Zone> = {}): Zone => ({ id: 'zi', name: 'Photo', widgetType: 'IMAGE', x: 10, y: 10, width: 50, height: 50, zIndex: 1, sortOrder: 0, defaultConfig: { assetUrl: 'https://x/old.jpg' }, ...over } as Zone);

beforeEach(() => {
  toast.mockReset();
  uploadAssetDirect.mockReset();
  (readMediaDimensions as jest.Mock).mockReset().mockResolvedValue({ width: 800, height: 600 });
  qrDataUrl.mockReset();
  assets.length = 0;
  resetUploadIntentForTests();
});

// ─── Properties ▸ Image field (a picture typed, pasted or picked) ────────────

describe('Properties ▸ Image: the picture is measured, then applied', () => {
  function mountImage() {
    open('t1', [imageZone()]);
    act(() => { st().select('zi'); });
    wrap(<PropertiesPanel />);
  }
  async function choose(url: string) {
    const input = screen.getAllByPlaceholderText('https://… or pick from library')[0] as HTMLInputElement;
    await act(async () => {
      fireEvent.change(input, { target: { value: url } });
      fireEvent.blur(input);
    });
  }

  it('applies when nothing else changed', async () => {
    mountImage();
    const m = holdMeasure();
    await choose('https://x/new.jpg');
    await m.finish();
    await settle();
    expect(cfg('zi').assetUrl).toBe('https://x/new.jpg');
  });

  it('an unrelated change made while it is measured (corner radius) is kept, and does not cancel the picture', async () => {
    mountImage();
    const m = holdMeasure();
    await choose('https://x/new.jpg');
    act(() => { st().updateZone('zi', { defaultConfig: { ...cfg('zi'), borderRadius: 24 } }, true); });
    await m.finish();
    await settle();
    expect(cfg('zi').assetUrl).toBe('https://x/new.jpg');
    expect(cfg('zi').borderRadius).toBe(24);
  });

  it('a newer picture chosen for the zone meanwhile (a drop) wins, and the operator is told', async () => {
    mountImage();
    const m = holdMeasure();
    await choose('https://x/new.jpg');
    act(() => { st().updateZone('zi', { defaultConfig: { ...cfg('zi'), assetUrl: 'https://x/newer.jpg' } }, true); });
    await m.finish();
    await settle();
    expect(cfg('zi').assetUrl).toBe('https://x/newer.jpg');
    expect(toast).toHaveBeenCalledWith(PICK_NOT_APPLIED);
  });

  it('the same design reopened meanwhile is not written into', async () => {
    mountImage();
    const m = holdMeasure();
    await choose('https://x/new.jpg');
    act(() => { open('t1', [imageZone()]); });
    await m.finish();
    await settle();
    expect(cfg('zi').assetUrl).toBe('https://x/old.jpg');
    expect(st().isDirty).toBe(false);
  });
});

// ─── Properties ▸ an HTML board's "Switch template" (a board is fetched) ─────

describe('Properties ▸ board template picker: a directory board is fetched, then applied', () => {
  const DIRECTORY = SELECTABLE_SIGNAGE_TEMPLATES.find((t) => t.url.startsWith('/templates/signage/corporate/directory/'))!.url;
  const PLAIN = SELECTABLE_SIGNAGE_TEMPLATES.find((t) => !t.url.startsWith('/templates/signage/corporate/directory/') && !t.url.startsWith('/templates/signage/corporate/commercial-touch/'))!.url;
  // The real board as the server serves it.
  const DOC_HTML = fs.readFileSync(path.join(process.cwd(), 'public', DIRECTORY), 'utf8');
  let pending: Array<(html: string) => void> = [];
  beforeEach(() => {
    pending = [];
    (globalThis as unknown as { fetch: unknown }).fetch = jest.fn(() => new Promise((resolve) => {
      pending.push((html) => resolve({ ok: true, text: async () => html, json: async () => JSON.parse(html) }));
    }));
  });
  const boardZone = (): Zone => ({ id: 'zb', name: 'Board', widgetType: 'EXTERNAL_HTML', x: 0, y: 0, width: 100, height: 100, zIndex: 1, sortOrder: 0, defaultConfig: { url: '' } } as Zone);
  function mountBoard() {
    open('t1', [boardZone()]);
    act(() => { st().select('zb'); });
    wrap(<PropertiesPanel />);
  }
  const picker = () => document.getElementById('pp-ext-template-picker') as HTMLSelectElement;

  it('applies the directory board when nothing else was chosen', async () => {
    mountBoard();
    await act(async () => { fireEvent.change(picker(), { target: { value: DIRECTORY } }); });
    await act(async () => { pending[0](DOC_HTML); });
    await settle();
    expect(cfg('zb').url).toBe(DIRECTORY);
  });

  it('a different board chosen while the directory board loads wins', async () => {
    mountBoard();
    await act(async () => { fireEvent.change(picker(), { target: { value: DIRECTORY } }); });
    await act(async () => { fireEvent.change(picker(), { target: { value: PLAIN } }); });
    expect(cfg('zb').url).toBe(PLAIN);
    await act(async () => { pending[0](DOC_HTML); });
    await settle();
    expect(cfg('zb').url).toBe(PLAIN);
    expect(cfg('zb').directoryDocument ?? null).toBeNull();
  });

  it('an unrelated change made while it loads is kept, and the board still applies', async () => {
    mountBoard();
    await act(async () => { fireEvent.change(picker(), { target: { value: DIRECTORY } }); });
    act(() => { st().updateZone('zb', { defaultConfig: { ...cfg('zb'), opacity: 0.5 } }, true); });
    await act(async () => { pending[0](DOC_HTML); });
    await settle();
    expect(cfg('zb').url).toBe(DIRECTORY);
    expect(cfg('zb').opacity).toBe(0.5);
  });

  it('another design opened while it loads is not written into', async () => {
    mountBoard();
    await act(async () => { fireEvent.change(picker(), { target: { value: DIRECTORY } }); });
    act(() => { open('t2', [boardZone()]); });
    await act(async () => { pending[0](DOC_HTML); });
    await settle();
    expect(st().templateId).toBe('t2');
    expect(cfg('zb').url).toBe('');
  });
});

// ─── A board's streaming source (the source is connected, then bound) ────────

describe("a board's streaming source: the source is connected, then bound", () => {
  const GYM = '/templates/fitness/gym-media-pulsecast.html';
  const PROVIDERS = [
    { id: 'custom-hls', name: 'My own video stream', category: 'custom', integrationTier: 'DIRECT', blurb: 'Your own licensed HLS feed.', auth: 'customHls', commercialUseLegal: true },
    { id: 'soundtrack', name: 'Soundtrack', category: 'music', integrationTier: 'PARTNER', blurb: 'Licensed business audio.', auth: 'apiKey', commercialUseLegal: true },
  ];
  const video = (id: string, displayName: string) => ({ id, providerId: 'custom-hls', providerName: 'My own video stream', displayName, status: 'ACTIVE', mediaRole: 'RENDERS', isMusic: false });
  const music = (id: string) => ({ id, providerId: 'soundtrack', providerName: 'Soundtrack', status: 'PENDING', mediaRole: 'PENDING_ADAPTER', isMusic: true });
  let connections: Array<Record<string, unknown>> = [];
  // The two slow steps of a connect, each held: the provider checking the
  // source (the POST), then the list being read again.
  let created = deferred<{ id: string }>();
  let reread: ReturnType<typeof deferred<void>> | null = null;
  let refuseNext = false;
  const api = jest.requireMock('@/lib/api-client').apiFetch as jest.Mock;
  beforeEach(() => {
    connections = [video('c-video', 'Cardio floor feed'), video('c-video-2', 'Lobby feed'), music('c-music')];
    created = deferred<{ id: string }>();
    reread = null;
    refuseNext = false;
    api.mockImplementation((url: string, init?: { method?: string }) => {
      if (url === '/streaming/providers') return Promise.resolve(PROVIDERS);
      if (url === '/streaming/connections' && init?.method === 'POST') {
        if (refuseNext) { refuseNext = false; return Promise.reject(new Error('That address did not play.')); }
        return created.promise;
      }
      if (url === '/streaming/connections') return reread ? reread.promise.then(() => [...connections]) : Promise.resolve([...connections]);
      return new Promise(() => undefined);
    });
    (globalThis as unknown as { fetch: unknown }).fetch = jest.fn(() => new Promise(() => undefined));
  });
  afterEach(() => { api.mockImplementation(() => new Promise(() => undefined)); });

  const gymZone = (mediaSource?: Record<string, string>): Zone => ({ id: 'zg', name: 'Gym board', widgetType: 'EXTERNAL_HTML', x: 0, y: 0, width: 100, height: 100, zIndex: 1, sortOrder: 0,
    defaultConfig: { url: GYM, ...(mediaSource ? { mediaSource } : {}) } } as Zone);
  const source = () => (cfg('zg')?.mediaSource ?? {}) as Record<string, string | undefined>;
  const slot = (title: string) => screen.getByText(title).closest('div')!.parentElement!.querySelector('select') as HTMLSelectElement;

  /** Open the board, press "Connect a source" on a slot, fill the form and press Connect. The provider's answer is held. */
  async function startConnect(opts: { zone?: Zone; from?: 'video' | 'music'; provider?: 'My own video stream' | 'Soundtrack' } = {}) {
    open('t1', [opts.zone ?? gymZone()]);
    act(() => { st().select('zg'); });
    wrap(<PropertiesPanel />);
    await settle();
    const buttons = screen.getAllByText('Connect a source');
    fireEvent.click(buttons[opts.from === 'music' ? buttons.length - 1 : 0]);
    await settle();
    const provider = opts.provider ?? 'My own video stream';
    fireEvent.click(screen.getAllByText(provider).find((n) => n.closest('button'))!);
    if (provider === 'Soundtrack') fireEvent.change(screen.getByPlaceholderText(/API key/), { target: { value: 'k' } });
    else fireEvent.change(screen.getByPlaceholderText(/master\.m3u8/), { target: { value: 'https://feeds.example/a/master.m3u8' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Connect' })); });
  }
  /** The provider accepts the source; the new connection is in the list from now on. */
  const providerAnswers = (row: Record<string, unknown> = video('c-new', 'New feed')) => act(async () => {
    connections = [...connections, row];
    created.resolve({ id: String(row.id) });
  });

  it('binds the slot the operator opened when nothing else was chosen', async () => {
    await startConnect();
    expect(source()).toEqual({});
    await providerAnswers();
    await settle();
    expect(source()).toEqual({ programConnectionId: 'c-new' });
    expect(st().isDirty).toBe(true);
  });

  it('a music service connected from the video slot is bound as music', async () => {
    await startConnect({ provider: 'Soundtrack' });
    await providerAnswers(music('c-new'));
    await settle();
    expect(source()).toEqual({ musicConnectionId: 'c-new' });
  });

  it('another source chosen for that slot while the provider checks wins', async () => {
    await startConnect();
    await act(async () => { fireEvent.change(slot('Program video'), { target: { value: 'c-video-2' } }); });
    expect(source()).toEqual({ programConnectionId: 'c-video-2' });
    await providerAnswers();
    await settle();
    expect(source()).toEqual({ programConnectionId: 'c-video-2' });
  });

  it('another source chosen for that slot while the list is read again wins', async () => {
    await startConnect({ zone: gymZone({ programConnectionId: 'c-video' }) });
    reread = deferred<void>();
    await providerAnswers();
    await act(async () => { fireEvent.change(slot('Program video'), { target: { value: 'c-video-2' } }); });
    await act(async () => { reread!.resolve(); });
    await settle();
    expect(source()).toEqual({ programConnectionId: 'c-video-2' });
  });

  it('the slot cleared while it connects stays cleared', async () => {
    await startConnect({ zone: gymZone({ programConnectionId: 'c-video' }) });
    await act(async () => { fireEvent.change(slot('Program video'), { target: { value: '' } }); });
    await providerAnswers();
    await settle();
    expect(source().programConnectionId).toBeUndefined();
  });

  it('Undo that changes that slot while it connects wins', async () => {
    await startConnect();
    await act(async () => { fireEvent.change(slot('Program video'), { target: { value: 'c-video' } }); });
    await act(async () => { fireEvent.change(slot('Program video'), { target: { value: 'c-video-2' } }); });
    act(() => { st().undo(); });
    expect(source()).toEqual({ programConnectionId: 'c-video' });
    await providerAnswers();
    await settle();
    expect(source()).toEqual({ programConnectionId: 'c-video' });
  });

  it('the other slot chosen while the list is read again is kept, and the connect still binds', async () => {
    await startConnect();
    reread = deferred<void>();
    await providerAnswers();
    await act(async () => { fireEvent.change(slot('Business music'), { target: { value: 'c-music' } }); });
    await act(async () => { reread!.resolve(); });
    await settle();
    expect(source()).toEqual({ programConnectionId: 'c-new', musicConnectionId: 'c-music' });
  });

  it('an unrelated change made while it connects is kept, and the connect still binds', async () => {
    await startConnect();
    reread = deferred<void>();
    await providerAnswers();
    act(() => { st().updateZone('zg', { name: 'Cardio floor', defaultConfig: { ...cfg('zg'), opacity: 0.5 } }, true); });
    await act(async () => { reread!.resolve(); });
    await settle();
    expect(source()).toEqual({ programConnectionId: 'c-new' });
    expect(cfg('zg').opacity).toBe(0.5);
    expect(zoneOf('zg').name).toBe('Cardio floor');
  });

  it('the board deselected while it connects is still bound', async () => {
    await startConnect();
    act(() => { st().select(null); });
    await providerAnswers();
    await settle();
    expect(source()).toEqual({ programConnectionId: 'c-new' });
  });

  it('the same design reloaded while it connects is not written into', async () => {
    await startConnect();
    reread = deferred<void>();
    await providerAnswers();
    act(() => { open('t1', [gymZone()]); });
    await act(async () => { reread!.resolve(); });
    await settle();
    expect(source()).toEqual({});
    expect(st().isDirty).toBe(false);
  });

  it('another design opened while it connects is not written into', async () => {
    await startConnect();
    act(() => { open('t2', [gymZone()]); });
    await providerAnswers();
    await settle();
    expect(st().templateId).toBe('t2');
    expect(source()).toEqual({});
    expect(st().isDirty).toBe(false);
  });

  it('a design the builder has left is not written into', async () => {
    await startConnect();
    act(() => { noteDesignClosed('t1'); });
    await providerAnswers();
    await settle();
    expect(source()).toEqual({});
  });

  it('the board removed while it connects takes nothing, and nothing breaks', async () => {
    await startConnect();
    act(() => { st().removeSelected(); });
    expect(st().zones).toHaveLength(0);
    await providerAnswers();
    await settle();
    expect(st().zones).toHaveLength(0);
  });

  it('a second press after the provider refused the first is judged from that second press', async () => {
    refuseNext = true;
    await startConnect();
    await settle();
    expect(screen.getByText('That address did not play.')).toBeInTheDocument();
    // Between the two presses the operator picks a source: that is not a
    // choice made WHILE the second connect ran, so the second connect binds.
    await act(async () => { fireEvent.change(slot('Program video'), { target: { value: 'c-video' } }); });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Connect' })); });
    await providerAnswers();
    await settle();
    expect(source()).toEqual({ programConnectionId: 'c-new' });
  });
});

// ─── A board's QR field (the QR is drawn, then applied) ──────────────────────

describe('a board QR field: the code is drawn after a pause, then applied', () => {
  function mountQr() {
    const onChange = jest.fn();
    render(<QrUrlField label="QR" value="" onChange={onChange} />);
    return { onChange, input: screen.getByRole('textbox') as HTMLInputElement };
  }
  beforeEach(() => { jest.useFakeTimers(); });
  afterEach(() => { jest.useRealTimers(); });

  it('applies the drawn code when nothing else was typed', async () => {
    const { onChange, input } = mountQr();
    qrDataUrl.mockResolvedValueOnce('data:qr-one');
    fireEvent.change(input, { target: { value: 'https://one.example' } });
    await act(async () => { jest.advanceTimersByTime(450); });
    await act(async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); });
    expect(onChange).toHaveBeenLastCalledWith('data:qr-one');
  });

  it('clearing the link while the code is being drawn wins: the old code does not come back', async () => {
    const { onChange, input } = mountQr();
    const drawn = deferred<string>();
    qrDataUrl.mockReturnValueOnce(drawn.promise);
    fireEvent.change(input, { target: { value: 'https://one.example' } });
    await act(async () => { jest.advanceTimersByTime(450); });
    await act(async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); });
    expect(qrDataUrl).toHaveBeenCalledTimes(1);
    fireEvent.change(input, { target: { value: '' } });
    expect(onChange).toHaveBeenLastCalledWith('');
    await act(async () => { drawn.resolve('data:qr-one'); });
    await act(async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); });
    expect(onChange).toHaveBeenLastCalledWith('');
  });

  it('of two links, the code for the newer one wins even when the older finishes last', async () => {
    const { onChange, input } = mountQr();
    const first = deferred<string>();
    const second = deferred<string>();
    qrDataUrl.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    fireEvent.change(input, { target: { value: 'https://one.example' } });
    await act(async () => { jest.advanceTimersByTime(450); });
    await act(async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); });
    fireEvent.change(input, { target: { value: 'https://two.example' } });
    await act(async () => { jest.advanceTimersByTime(450); });
    await act(async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); });
    await act(async () => { second.resolve('data:qr-two'); });
    await act(async () => { first.resolve('data:qr-one'); });
    await act(async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); });
    expect(onChange).toHaveBeenLastCalledWith('data:qr-two');
  });

  // `next dev` renders in React Strict Mode, which unmounts and remounts every
  // component once as it first appears. A guard that only ever says "this
  // field is gone" then says it for the field on screen: the code was drawn
  // and thrown away, and the "drawing" state never cleared.
  it('still applies the drawn code in React Strict Mode (the field is mounted twice as it appears)', async () => {
    const onChange = jest.fn();
    render(<StrictMode><QrUrlField label="QR" value="" onChange={onChange} /></StrictMode>);
    qrDataUrl.mockResolvedValueOnce('data:qr-one');
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'https://one.example' } });
    await act(async () => { jest.advanceTimersByTime(450); });
    await act(async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); });
    expect(onChange).toHaveBeenLastCalledWith('data:qr-one');
  });

  it('a field closed while the code is being drawn writes nothing', async () => {
    const onChange = jest.fn();
    const view = render(<QrUrlField label="QR" value="" onChange={onChange} />);
    const drawn = deferred<string>();
    qrDataUrl.mockReturnValueOnce(drawn.promise);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'https://one.example' } });
    await act(async () => { jest.advanceTimersByTime(450); });
    await act(async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); });
    view.unmount();
    await act(async () => { drawn.resolve('data:qr-one'); });
    await act(async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); });
    expect(onChange).not.toHaveBeenCalled();
  });
});

// ─── The media picker ("Replace image" / "Choose image") ─────────────────────

describe('media picker: a library picture whose size is unknown is measured, then applied', () => {
  function mountPicker() {
    open('t1', [imageZone()]);
    assets.push({ id: 'a1', fileUrl: 'https://x/library.jpg', mimeType: 'image/jpeg', originalName: 'library.jpg', fileSize: 10, createdAt: '2026-12-01T00:00:00Z' });
    wrap(<MediaInsertPicker />);
  }
  async function pickFromLibrary() {
    await act(async () => { window.dispatchEvent(new CustomEvent(OPEN_MEDIA_PICKER_EVENT, { detail: { kind: 'image', zoneId: 'zi' } })); });
    await settle();
    const tile = document.querySelector('[data-asset-id="a1"]') as HTMLElement
      ?? screen.getAllByRole('button').find((b) => b.textContent?.includes('library.jpg') || b.querySelector('img[src*="library"]'))!;
    await act(async () => { fireEvent.click(tile); });
    const confirm = screen.queryAllByRole('button').find((b) => /^(Use|Choose|Insert|Select)\b/.test(b.textContent || ''));
    if (confirm) await act(async () => { fireEvent.click(confirm); });
  }

  it('applies when nothing else changed', async () => {
    mountPicker();
    const m = holdMeasure();
    await pickFromLibrary();
    await m.finish();
    await settle();
    expect(cfg('zi').assetUrl).toBe('https://x/library.jpg');
  });

  it('a picture dropped on the zone while the pick is measured wins', async () => {
    mountPicker();
    const m = holdMeasure();
    await pickFromLibrary();
    act(() => { st().updateZone('zi', { defaultConfig: { ...cfg('zi'), assetUrl: 'https://x/dropped.jpg' } }, true); });
    await m.finish();
    await settle();
    expect(cfg('zi').assetUrl).toBe('https://x/dropped.jpg');
    expect(toast).toHaveBeenCalledWith(PICK_NOT_APPLIED);
  });

  it('an unrelated change made while it is measured is kept, and the pick applies', async () => {
    mountPicker();
    const m = holdMeasure();
    await pickFromLibrary();
    act(() => { st().updateZone('zi', { defaultConfig: { ...cfg('zi'), opacity: 0.4 } }, true); });
    await m.finish();
    await settle();
    expect(cfg('zi').assetUrl).toBe('https://x/library.jpg');
    expect(cfg('zi').opacity).toBe(0.4);
  });

  it('the same design reopened while it is measured is not written into', async () => {
    mountPicker();
    const m = holdMeasure();
    await pickFromLibrary();
    act(() => { open('t1', [imageZone()]); });
    await m.finish();
    await settle();
    expect(cfg('zi').assetUrl).toBe('https://x/old.jpg');
    expect(st().isDirty).toBe(false);
  });
});

// One photo of a carousel and a board's own picture slot are places too: the
// zone's picture counter does not move for them (a carousel's list and a
// board's slots are not the zone's picture), so each is checked on its own.
describe('media picker: a pick for one slot — a carousel photo, a board picture — is measured, then applied', () => {
  const carousel = (): Zone => ({ id: 'zc', name: 'Photos', widgetType: 'IMAGE_CAROUSEL', x: 0, y: 0, width: 50, height: 50, zIndex: 1, sortOrder: 0,
    defaultConfig: { urls: ['https://x/one.jpg', 'https://x/two.jpg'] } } as Zone);
  const board = (): Zone => ({ id: 'zb', name: 'Board', widgetType: 'EXTERNAL_HTML', x: 0, y: 0, width: 100, height: 100, zIndex: 1, sortOrder: 0,
    defaultConfig: { url: '/templates/x.html', imageOverrides: { hero: 'https://x/old-hero.jpg', side: 'https://x/side.jpg' } } } as Zone);
  function mountPicker(zone: Zone) {
    open('t1', [zone]);
    assets.push({ id: 'a1', fileUrl: 'https://x/library.jpg', mimeType: 'image/jpeg', originalName: 'library.jpg', fileSize: 10, createdAt: '2026-12-01T00:00:00Z' });
    wrap(<MediaInsertPicker />);
  }
  async function pickFromLibrary(detail: Record<string, unknown>) {
    await act(async () => { window.dispatchEvent(new CustomEvent(OPEN_MEDIA_PICKER_EVENT, { detail: { kind: 'image', ...detail } })); });
    await settle();
    const tile = document.querySelector('[data-asset-id="a1"]') as HTMLElement
      ?? screen.getAllByRole('button').find((b) => b.textContent?.includes('library.jpg') || b.querySelector('img[src*="library"]'))!;
    await act(async () => { fireEvent.click(tile); });
    const confirm = screen.queryAllByRole('button').find((b) => /^(Use|Choose|Insert|Select)\b/.test(b.textContent || ''));
    if (confirm) await act(async () => { fireEvent.click(confirm); });
  }
  const photos = () => (cfg('zc').urls as string[]);
  const slots = () => (cfg('zb').imageOverrides as Record<string, string>);

  it('a carousel photo: applies to that photo when nothing else changed', async () => {
    mountPicker(carousel());
    const m = holdMeasure();
    await pickFromLibrary({ zoneId: 'zc', carouselPhoto: 1 });
    await m.finish();
    await settle();
    expect(photos()).toEqual(['https://x/one.jpg', 'https://x/library.jpg']);
  });

  it('a carousel photo: another picture put in that slot while the pick is measured wins, and the operator is told', async () => {
    mountPicker(carousel());
    const m = holdMeasure();
    await pickFromLibrary({ zoneId: 'zc', carouselPhoto: 1 });
    act(() => { st().updateZone('zc', { defaultConfig: { ...cfg('zc'), urls: ['https://x/one.jpg', 'https://x/newer.jpg'] } }, true); });
    await m.finish();
    await settle();
    expect(photos()).toEqual(['https://x/one.jpg', 'https://x/newer.jpg']);
    expect(toast).toHaveBeenCalledWith(PICK_NOT_APPLIED);
  });

  it('a carousel photo: a change to ANOTHER photo meanwhile is kept, and the pick applies', async () => {
    mountPicker(carousel());
    const m = holdMeasure();
    await pickFromLibrary({ zoneId: 'zc', carouselPhoto: 1 });
    act(() => { st().updateZone('zc', { defaultConfig: { ...cfg('zc'), urls: ['https://x/other.jpg', 'https://x/two.jpg'] } }, true); });
    await m.finish();
    await settle();
    expect(photos()).toEqual(['https://x/other.jpg', 'https://x/library.jpg']);
    expect(toast).not.toHaveBeenCalled();
  });

  it('a board picture: applies to that slot when nothing else changed', async () => {
    mountPicker(board());
    const m = holdMeasure();
    await pickFromLibrary({ zoneId: 'zb', fieldKey: 'hero' });
    await m.finish();
    await settle();
    expect(slots()).toEqual({ hero: 'https://x/library.jpg', side: 'https://x/side.jpg' });
  });

  it('a board picture: another picture put in that slot while the pick is measured wins, and the operator is told', async () => {
    mountPicker(board());
    const m = holdMeasure();
    await pickFromLibrary({ zoneId: 'zb', fieldKey: 'hero' });
    act(() => { st().updateZone('zb', { defaultConfig: { ...cfg('zb'), imageOverrides: { ...slots(), hero: 'https://x/newer-hero.jpg' } } }, true); });
    await m.finish();
    await settle();
    expect(slots().hero).toBe('https://x/newer-hero.jpg');
    expect(toast).toHaveBeenCalledWith(PICK_NOT_APPLIED);
  });

  it('a board picture: a change to ANOTHER slot meanwhile is kept, and the pick applies', async () => {
    mountPicker(board());
    const m = holdMeasure();
    await pickFromLibrary({ zoneId: 'zb', fieldKey: 'hero' });
    act(() => { st().updateZone('zb', { defaultConfig: { ...cfg('zb'), imageOverrides: { ...slots(), side: 'https://x/new-side.jpg' } } }, true); });
    await m.finish();
    await settle();
    expect(slots()).toEqual({ hero: 'https://x/library.jpg', side: 'https://x/new-side.jpg' });
    expect(toast).not.toHaveBeenCalled();
  });
});

// ─── "Fit frame to image" (the picture's size is read, then the frame set) ───

describe('Fit frame: the picture is measured, then the frame is fitted', () => {
  function mountFit() {
    open('t1', [imageZone()]);
    render(<MediaQuickControls zone={zoneOf('zi')} />);
  }
  const fitButton = () => screen.getAllByRole('button').find((b) => /fit/i.test(b.getAttribute('aria-label') || b.textContent || ''))!;

  it('fits when nothing else changed', async () => {
    mountFit();
    const m = holdMeasure();
    await act(async () => { fireEvent.click(fitButton()); });
    await m.finish({ width: 1000, height: 1000 });
    await settle();
    const z = zoneOf('zi');
    expect([z.x, z.y, z.width, z.height]).not.toEqual([10, 10, 50, 50]);
  });

  it('the frame moved or resized by the operator while it measures is kept', async () => {
    mountFit();
    const m = holdMeasure();
    await act(async () => { fireEvent.click(fitButton()); });
    act(() => { st().updateZone('zi', { x: 5, y: 6, width: 30, height: 20 }, true); });
    await m.finish({ width: 1000, height: 1000 });
    await settle();
    const z = zoneOf('zi');
    expect([z.x, z.y, z.width, z.height]).toEqual([5, 6, 30, 20]);
  });

  it('the same design reopened while it measures is not written into', async () => {
    mountFit();
    const m = holdMeasure();
    await act(async () => { fireEvent.click(fitButton()); });
    act(() => { open('t1', [imageZone()]); });
    await m.finish({ width: 1000, height: 1000 });
    await settle();
    const z = zoneOf('zi');
    expect([z.x, z.y, z.width, z.height]).toEqual([10, 10, 50, 50]);
    expect(st().isDirty).toBe(false);
  });
});

// ─── A picture dropped on the canvas ─────────────────────────────────────────

describe('drop a picture on the canvas: another design opened meanwhile', () => {
  it('is not placed there, and the operator is told the file is in the library', async () => {
    open('t1');
    const up = deferred<{ id: string; fileUrl: string; mimeType: string }>();
    uploadAssetDirect.mockReturnValueOnce(up.promise);
    const kept = jest.fn();
    const done = placeDroppedImageFiles([new File(['x'], 'a.jpg', { type: 'image/jpeg' })], undefined, kept);
    act(() => { open('t2'); });
    await act(async () => { up.resolve({ id: 'a', fileUrl: 'https://x/a.jpg', mimeType: 'image/jpeg' }); });
    expect(await done).toEqual([]);
    expect(st().zones).toHaveLength(0);
    expect(kept).toHaveBeenCalledTimes(1);
  });

  it('a design closed meanwhile (the builder left it) is not placed into', async () => {
    open('t1');
    const up = deferred<{ id: string; fileUrl: string; mimeType: string }>();
    uploadAssetDirect.mockReturnValueOnce(up.promise);
    const kept = jest.fn();
    const done = placeDroppedImageFiles([new File(['x'], 'a.jpg', { type: 'image/jpeg' })], undefined, kept);
    act(() => { noteDesignClosed('t1'); });
    await act(async () => { up.resolve({ id: 'a', fileUrl: 'https://x/a.jpg', mimeType: 'image/jpeg' }); });
    expect(await done).toEqual([]);
    expect(st().zones).toHaveLength(0);
    expect(kept).toHaveBeenCalledTimes(1);
  });
});

// ─── The rule itself: a closed design takes nothing ──────────────────────────

describe('upload-intent: a design the builder has left takes nothing', () => {
  it('a zone upload that finishes after the design was closed is not wanted', () => {
    open('t1', [imageZone()]);
    const token = beginZoneUpload('zi');
    noteDesignClosed('t1');
    expect(zoneUploadStillWanted(token)).toBe(false);
  });
  it('closing another design does not affect this one', () => {
    open('t1', [imageZone()]);
    const token = beginZoneUpload('zi');
    noteDesignClosed('t2');
    expect(zoneUploadStillWanted(token)).toBe(true);
  });
});
