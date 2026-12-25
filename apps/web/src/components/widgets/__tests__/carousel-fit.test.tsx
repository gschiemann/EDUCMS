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
 *
 * The reader must answer what a screen ALREADY draws for every stored value,
 * so adopting it changes no pixel: the table at the bottom runs each value
 * through the old renderer's own expression and a real `object-fit` parse,
 * and compares.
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
  it('stretch is fill; an empty value is contain; the old bar keys never decide', () => {
    expect(resolveCarouselFit({ fitMode: 'stretch' })).toBe('fill');
    expect(legacy({ fitMode: '', fit: 'cover' })).toBe('contain');
    expect(legacy({ fitMode: null, objectFit: 'cover' })).toBe('contain');
    expect(resolveCarouselFit({ fitMode: 0 })).toBe('contain');
  });
  it('none and scale-down are real fits a screen draws — they are kept, in any letter case', () => {
    expect(resolveCarouselFit({ fitMode: 'none' })).toBe('none');
    expect(resolveCarouselFit({ fitMode: 'scale-down' })).toBe('scale-down');
    expect(resolveCarouselFit({ fitMode: 'COVER' })).toBe('cover');
    expect(resolveCarouselFit({ fitMode: ' Contain ' })).toBe('contain');
  });
  it('a value CSS does not accept reads as fill — what the browser has been drawing — never as contain', () => {
    expect(legacy({ fitMode: 'bogus', objectFit: 'cover' })).toBe('fill');
    expect(resolveCarouselFit({ fitMode: 42 })).toBe('fill');
    expect(resolveCarouselFit({ fitMode: 'inherit' })).toBe('fill');
    expect(resolveCarouselFit({ fitMode: 'cover !important' })).toBe('fill');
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

/**
 * No pixel changes on a running screen. For every stored value, compare the
 * reader with what the renderer drew before there was a reader: it handed
 * `fitMode === 'stretch' ? 'fill' : fitMode || 'contain'` to `object-fit`
 * (WidgetRenderer passed `config.fitMode || 'contain'` down, which is the same
 * expression), and the browser kept the value if it was one it knows and
 * otherwise drew its initial value, 'fill'. `CSS_KNOWS` is the specification's
 * list for `object-fit`, matched the way CSS matches keywords (trimmed, any
 * letter case); the browser run in builder-carousel-media.spec.ts checks the
 * same table against real engines' computed style.
 */
describe('adopting the reader changes no pixel: it equals what the old renderer drew, value by value', () => {
  const CSS_KNOWS = ['contain', 'cover', 'fill', 'none', 'scale-down'];
  const drawnBefore = (stored: unknown): string => {
    const handed = stored === 'stretch' ? 'fill' : (stored || 'contain');
    if (typeof handed !== 'string') return 'fill'; // a number becomes "42px", a boolean nothing: not a fit
    const word = handed.trim().toLowerCase();
    return CSS_KNOWS.includes(word) ? word : 'fill';
  };
  const STORED: unknown[] = [
    undefined, null, '', 0, false,
    'contain', 'cover', 'fill', 'none', 'scale-down', 'stretch',
    'Cover', 'CONTAIN', ' cover ', 'Scale-Down', 'Stretch',
    'bogus', 'crop', 'fit', 'auto', 'inherit', 'initial', 'unset', 'cover !important', 'contain cover', '   ',
    42, true, 1,
  ];
  it.each(STORED.map((v) => [JSON.stringify(v) ?? String(v), v]))('stored %s', (_label, stored) => {
    expect(resolveCarouselFit({ fitMode: stored })).toBe(drawnBefore(stored));
  });
  it('the table is not vacuous: it holds values of every kind', () => {
    const answers = new Set(STORED.map(drawnBefore));
    expect([...answers].sort()).toEqual(['contain', 'cover', 'fill', 'none', 'scale-down']);
  });
});
