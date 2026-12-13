/**
 * Owner-reported bug: the builder's bottom bar, the Properties "Image fit" and
 * the drawn carousel each read a different key with a different fallback, so
 * the three disagreed about which part of a photo is visible.
 *
 * One reader now decides, for the bar, the builder's store (which Properties
 * reads) and every renderer: `resolveCarouselFit`.
 *  - `fitMode` (what Properties writes, and the only key a renderer ever drew);
 *  - else 'contain' — what the renderer has always drawn without one.
 *  The old bar's `fit` / `objectFit` were never drawn by any renderer, so they
 *  are not read: no saved board changes on a screen, and the controls report
 *  what the screen shows.
 *  'stretch' reads as 'fill' (the renderer's long-standing alias).
 */
import { render } from '@testing-library/react';
import { CAROUSEL_DEFAULT_FIT, carouselFitPatch, resolveCarouselFit } from '../carousel-fit';
import { WidgetPreview } from '../WidgetRenderer';

describe('resolveCarouselFit — one canonical value, one fallback', () => {
  // A saved board may still carry the old bar's keys; the resolver's type names only the one it reads.
  const legacy = (cfg: Record<string, unknown>) => resolveCarouselFit(cfg as { fitMode?: unknown });
  it('no explicit fit reads as the renderer default, contain', () => {
    expect(CAROUSEL_DEFAULT_FIT).toBe('contain');
    expect(resolveCarouselFit({})).toBe('contain');
    expect(resolveCarouselFit(null)).toBe('contain');
    expect(resolveCarouselFit(undefined)).toBe('contain');
  });
  it('fitMode wins over the old bar keys', () => {
    expect(legacy({ fitMode: 'cover', fit: 'contain', objectFit: 'contain' })).toBe('cover');
    expect(legacy({ fitMode: 'contain', fit: 'cover', objectFit: 'fill' })).toBe('contain');
  });
  it('a board saved by the old bar (fit / objectFit, no fitMode) reads as what its screens draw: contain', () => {
    expect(legacy({ fit: 'cover', objectFit: 'cover' })).toBe('contain');
    expect(legacy({ objectFit: 'cover' })).toBe('contain');
    expect(legacy({ fit: 'contain' })).toBe('contain');
    expect(legacy({ fit: 'fill', objectFit: 'fill' })).toBe('contain');
  });
  it('stretch is fill; unknown and empty values read as contain', () => {
    const legacy = (cfg: Record<string, unknown>) => resolveCarouselFit(cfg as { fitMode?: unknown });
    expect(resolveCarouselFit({ fitMode: 'stretch' })).toBe('fill');
    expect(legacy({ fitMode: '', fit: 'cover' })).toBe('contain');
    expect(legacy({ fitMode: 'bogus', objectFit: 'cover' })).toBe('contain');
    expect(resolveCarouselFit({ fitMode: 42 })).toBe('contain');
  });
  it('the write patch sets fitMode and clears the old keys', () => {
    expect(carouselFitPatch('cover')).toEqual({ fitMode: 'cover', fit: undefined, objectFit: undefined });
  });
});

describe('the renderer (Preview and the player both draw through WidgetPreview)', () => {
  const drawnFit = (config: Record<string, unknown>) => {
    const { container, unmount } = render(<WidgetPreview widgetType="IMAGE_CAROUSEL" config={{ urls: ['/p.png'], ...config }} width={50} height={50} live />);
    const img = container.querySelector('[data-native-image-carousel] img:not([aria-hidden="true"])') as HTMLImageElement;
    const fit = img.style.objectFit;
    unmount();
    return fit;
  };
  it('a carousel with no explicit fit draws contain — unchanged', () => {
    expect(drawnFit({})).toBe('contain');
  });
  it('fitMode is drawn', () => {
    expect(drawnFit({ fitMode: 'cover' })).toBe('cover');
    expect(drawnFit({ fitMode: 'stretch' })).toBe('fill');
  });
  it('a board saved by the old bar (objectFit + fit: cover, no fitMode) still draws contain — its screens do not change', () => {
    expect(drawnFit({ objectFit: 'cover', fit: 'cover' })).toBe('contain');
  });
});
