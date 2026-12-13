/**
 * Owner-reported bug: "Replace image" on an Image Carousel stored the new file
 * under `assetUrl`, but the carousel plays its `urls` list, so the old photo
 * kept playing. Replacing now edits the intended list item and nothing else.
 *
 * Owner-reported bug: with no explicit fit, Properties said "cover" while the
 * carousel drew "contain". The builder's store now reads every carousel's fit
 * through the one shared reader when a design is opened, so Properties (which
 * shows `fitMode`) reports what the screen draws, without a data migration.
 */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useBuilderStore } from '../useBuilderStore';
import type { Zone } from '../types';
import { openMediaPicker } from '../media-sizing';
import { carouselPhotos, replaceCarouselPhoto } from '../carousel-photos';

jest.mock('../media-sizing', () => ({
  ...jest.requireActual('../media-sizing'),
  readMediaDimensions: () => Promise.resolve({ width: 1200, height: 800 }),
}));
let mockPickUrl = '/landscape.png';
jest.mock('../PropertiesPanel', () => ({
  AssetLibraryModal: ({ onPick }: { onPick: (url: string, dims?: unknown) => void }) => (
    <div role="dialog" aria-label="Pick an image">
      <button type="button" data-testid="pick" onClick={() => onPick(mockPickUrl, { width: 1200, height: 800 })}>pick</button>
    </div>
  ),
}));
import { MediaInsertPicker } from '../MediaInsertPicker';

const META = { name: 'T', description: '', screenWidth: 1920, screenHeight: 1080, bgColor: '', bgGradient: '', bgImage: '' };
const carousel = (defaultConfig: Record<string, unknown>): Zone => ({ id: 'c', name: 'Photos', widgetType: 'IMAGE_CAROUSEL', x: 10, y: 10, width: 80, height: 80, zIndex: 1, sortOrder: 0, defaultConfig } as Zone);
const open = (zones: Zone[]) => useBuilderStore.getState().init({ id: 't', isSystem: false, zones, meta: META } as never);
const cfgOf = () => useBuilderStore.getState().zones[0].defaultConfig as Record<string, unknown>;

describe('replaceCarouselPhoto', () => {
  it('replaces only the chosen item; order, timing and captions kept; no assetUrl', () => {
    const cfg = { urls: ['/a.png', '/b.png', '/c.png'], intervalSec: 4, intervalMs: 4000, transition: 'slide', photos: [{ url: '/a.png', caption: 'A' }, { url: '/b.png', caption: 'B' }, { url: '/c.png', caption: 'C' }] };
    const next = { ...cfg, ...replaceCarouselPhoto(cfg, 1, '/z.png') };
    expect(next.urls).toEqual(['/a.png', '/z.png', '/c.png']);
    expect(next.photos).toEqual([{ url: '/a.png', caption: 'A' }, { url: '/z.png', caption: 'B' }, { url: '/c.png', caption: 'C' }]);
    expect(next).toMatchObject({ intervalSec: 4, intervalMs: 4000, transition: 'slide' });
    expect(next).not.toHaveProperty('assetUrl');
    expect(cfg.urls).toEqual(['/a.png', '/b.png', '/c.png']);
  });
  it('reads the legacy assetUrls list and writes urls', () => {
    const patch = replaceCarouselPhoto({ assetUrls: ['/a.png', '/b.png'] }, 0, '/z.png');
    expect(patch.urls).toEqual(['/z.png', '/b.png']);
    expect(patch.assetUrls).toBeUndefined();
    expect(carouselPhotos({ assetUrls: ['/a.png'] })).toEqual(['/a.png']);
  });
  it('an empty carousel gets the file as its first photo', () => {
    expect(replaceCarouselPhoto({}, 0, '/z.png').urls).toEqual(['/z.png']);
  });
  it('an out-of-range index appends instead of leaving a hole', () => {
    expect(replaceCarouselPhoto({ urls: ['/a.png'] }, 5, '/z.png').urls).toEqual(['/a.png', '/z.png']);
  });
});

describe('the picker replaces a carousel photo', () => {
  beforeEach(() => { mockPickUrl = '/landscape.png'; });
  it('one photo: the chosen file replaces it in urls (not assetUrl)', async () => {
    open([carousel({ urls: ['/portrait.png'], intervalSec: 7 })]);
    render(<MediaInsertPicker />);
    act(() => openMediaPicker({ kind: 'image', zoneId: 'c', carouselPhoto: 'ask' }));
    fireEvent.click(await screen.findByTestId('pick'));
    await waitFor(() => expect(cfgOf().urls).toEqual(['/landscape.png']));
    expect(cfgOf().intervalSec).toBe(7);
    expect(cfgOf().assetUrl).toBeUndefined();
    expect(useBuilderStore.getState().zones[0].widgetType).toBe('IMAGE_CAROUSEL');
  });
  it('several photos and none chosen: asks which, then replaces only that one', async () => {
    open([carousel({ urls: ['/a.png', '/b.png', '/c.png'] })]);
    render(<MediaInsertPicker />);
    act(() => openMediaPicker({ kind: 'image', zoneId: 'c', carouselPhoto: 'ask' }));
    const which = await screen.findByRole('dialog', { name: 'Which photo do you want to replace?' });
    expect(screen.queryByTestId('pick')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Photo 3 of 3' }));
    expect(which).not.toBeInTheDocument();
    fireEvent.click(await screen.findByTestId('pick'));
    await waitFor(() => expect(cfgOf().urls).toEqual(['/a.png', '/b.png', '/landscape.png']));
  });
  it('the "which photo" step closes on Escape and on Cancel without a change', async () => {
    open([carousel({ urls: ['/a.png', '/b.png'] })]);
    render(<MediaInsertPicker />);
    act(() => openMediaPicker({ kind: 'image', zoneId: 'c', carouselPhoto: 'ask' }));
    fireEvent.keyDown(await screen.findByRole('dialog', { name: 'Which photo do you want to replace?' }), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    act(() => openMediaPicker({ kind: 'image', zoneId: 'c', carouselPhoto: 'ask' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(cfgOf().urls).toEqual(['/a.png', '/b.png']);
  });
});

describe('opening a design reads each carousel fit through the shared reader', () => {
  it('no explicit fit: the store holds contain (what Properties shows = what renders)', () => {
    open([carousel({ urls: ['/p.png'] })]);
    expect(cfgOf().fitMode).toBe('contain');
    expect(useBuilderStore.getState().isDirty).toBe(false);
    expect(useBuilderStore.getState().past).toHaveLength(0);
  });
  it('a board saved by the old bar (objectFit + fit, no fitMode) reads as what its screens draw: contain', () => {
    // No renderer ever drew those two keys, so reading them now would change
    // the picture on a running screen. The store reports what is drawn.
    open([carousel({ urls: ['/p.png'], objectFit: 'cover', fit: 'cover' })]);
    expect(cfgOf().fitMode).toBe('contain');
    expect(useBuilderStore.getState().isDirty).toBe(false);
  });
  it('a stored fit CSS does not know reads as fill — what the browser has been drawing — not as a tidier contain', () => {
    open([carousel({ urls: ['/p.png'], fitMode: 'bogus' })]);
    expect(cfgOf().fitMode).toBe('fill');
    expect(useBuilderStore.getState().isDirty).toBe(false);
  });
  it('an explicit fitMode is untouched; non-carousel zones are untouched', () => {
    const image = { ...carousel({ assetUrl: '/i.png' }), id: 'i', widgetType: 'IMAGE' } as Zone;
    open([carousel({ urls: ['/p.png'], fitMode: 'cover', fit: 'contain' }), image]);
    expect(cfgOf().fitMode).toBe('cover');
    expect(useBuilderStore.getState().zones[1].defaultConfig).toEqual({ assetUrl: '/i.png' });
  });
});
