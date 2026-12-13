/**
 * Owner-reported bug: the builder's bottom bar, the Properties "Image fit" and
 * the drawn carousel each read a different key with a different fallback, so
 * the three disagreed about which part of a photo is visible.
 *
 * One reader now decides, for the bar, the builder's store (which Properties
 * reads) and every renderer: `resolveCarouselFit`.
 *  - `fitMode` (what Properties writes) wins;
 *  - else the old bar's `fit`, else its `objectFit` (boards saved by that bar
 *    keep the choice it showed);
 *  - else 'contain' — what the renderer has always drawn for a board with no
 *    explicit fit, so no saved board changes on a screen.
 *  'stretch' reads as 'fill' (the renderer's long-standing alias).
 */
import { render } from '@testing-library/react';
import { CAROUSEL_DEFAULT_FIT, carouselFitPatch, resolveCarouselFit } from '../carousel-fit';
import { WidgetPreview } from '../WidgetRenderer';

describe('resolveCarouselFit — one canonical value, one fallback', () => {
  it('no explicit fit reads as the renderer default, contain', () => {
    expect(CAROUSEL_DEFAULT_FIT).toBe('contain');
    expect(resolveCarouselFit({})).toBe('contain');
    expect(resolveCarouselFit(null)).toBe('contain');
    expect(resolveCarouselFit(undefined)).toBe('contain');
  });
  it('fitMode wins over the old bar keys', () => {
    expect(resolveCarouselFit({ fitMode: 'cover', fit: 'contain', objectFit: 'contain' })).toBe('cover');
    expect(resolveCarouselFit({ fitMode: 'contain', fit: 'cover', objectFit: 'fill' })).toBe('contain');
  });
  it('a board saved by the old bar (fit / objectFit, no fitMode) keeps its choice', () => {
    expect(resolveCarouselFit({ fit: 'cover', objectFit: 'cover' })).toBe('cover');
    expect(resolveCarouselFit({ objectFit: 'cover' })).toBe('cover');
    expect(resolveCarouselFit({ fit: 'contain' })).toBe('contain');
    expect(resolveCarouselFit({ fit: 'fill', objectFit: 'fill' })).toBe('fill');
    expect(resolveCarouselFit({ fit: 'cover', objectFit: 'fill' })).toBe('cover');
  });
  it('stretch is fill; unknown and empty values fall through', () => {
    expect(resolveCarouselFit({ fitMode: 'stretch' })).toBe('fill');
    expect(resolveCarouselFit({ fitMode: '', fit: 'cover' })).toBe('cover');
    expect(resolveCarouselFit({ fitMode: 'bogus', objectFit: 'cover' })).toBe('cover');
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
  it('a board saved by the old bar with Fill (objectFit + fit: cover) draws cover', () => {
    expect(drawnFit({ objectFit: 'cover', fit: 'cover' })).toBe('cover');
  });
});
