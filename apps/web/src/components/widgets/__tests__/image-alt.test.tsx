/**
 * Owner-reported bug (2026-12-12, B23): image alt text never reached the image.
 * Repro: add a native IMAGE, type "North entrance with ramp" into Properties →
 * "Alt text (for screen readers)", save, reload → the canvas, fullscreen
 * Preview and the player all rendered `alt=""` with no aria-label. The field
 * wrote `config.assetName` (which the classic editor uses for the FILE name),
 * and ImageWidget hard-coded `alt=""`.
 *
 * All three surfaces render through `WidgetPreview` → ImageWidget, so this
 * suite renders that exact path. Accessibility tree in real browsers:
 * tests/e2e/builder-a11y-touch.spec.ts (WebKit + Chromium).
 */
import { render, screen } from '@testing-library/react';
import { WidgetPreview } from '../WidgetRenderer';
import { authoredImageAlt, looksLikeFileName, resolveImageAlt } from '../image-alt';

class FakeRO { observe() {} unobserve() {} disconnect() {} }
(global as unknown as { ResizeObserver: unknown }).ResizeObserver =
  (global as unknown as { ResizeObserver?: unknown }).ResizeObserver ?? FakeRO;

const URL = 'https://cdn.example.com/u/abc/north-entrance.jpg';

describe('resolveImageAlt', () => {
  it('uses the authored alt', () => {
    expect(resolveImageAlt({ assetUrl: URL, alt: 'North entrance with ramp' })).toBe('North entrance with ramp');
  });
  it('decorative is alt="" whatever the description or file name says', () => {
    expect(resolveImageAlt({ assetUrl: URL, alt: 'North entrance with ramp', altDecorative: true })).toBe('');
    expect(resolveImageAlt({ assetUrl: URL, assetName: 'Our mascot', altDecorative: true })).toBe('');
  });
  it('reads alt text saved by the old builder field into assetName', () => {
    expect(resolveImageAlt({ assetUrl: URL, assetName: 'North entrance with ramp' })).toBe('North entrance with ramp');
    expect(authoredImageAlt({ assetUrl: URL, assetName: 'North entrance with ramp' })).toBe('North entrance with ramp');
  });
  it('never announces a file name stored in assetName (today\'s behaviour kept)', () => {
    expect(resolveImageAlt({ assetUrl: URL, assetName: 'IMG_2041.JPG' })).toBe('');
    expect(resolveImageAlt({ assetUrl: URL, assetName: 'north-entrance.jpg' })).toBe('');
    expect(resolveImageAlt({ assetUrl: 'https://cdn.example.com/u/abc/IMG_2041', assetName: 'IMG_2041' })).toBe('');
    expect(authoredImageAlt({ assetUrl: URL, assetName: 'photo.png' })).toBe('');
    expect(looksLikeFileName('logo.webp')).toBe(true);
    expect(looksLikeFileName('School logo')).toBe(false);
  });
  it('an alt key that is present wins even when empty — the author cleared it', () => {
    expect(resolveImageAlt({ assetUrl: URL, alt: '', assetName: 'Old words' })).toBe('');
    expect(authoredImageAlt({ assetUrl: URL, alt: '', assetName: 'Old words' })).toBe('');
  });
  it('no authored text at all → alt=""', () => {
    expect(resolveImageAlt({ assetUrl: URL })).toBe('');
    expect(resolveImageAlt(undefined)).toBe('');
  });
});

function renderImage(config: Record<string, unknown>, live = false) {
  return render(<WidgetPreview widgetType="IMAGE" config={{ assetUrl: URL, ...config }} width={40} height={40} live={live} />);
}

describe('ImageWidget puts the alt on the <img> (canvas, Preview and player share this path)', () => {
  it.each([false, true])('informative image is announced with the author\'s words (live=%s)', (live) => {
    renderImage({ alt: 'North entrance with ramp' }, live);
    const img = screen.getByRole('img', { name: 'North entrance with ramp' });
    expect(img).toHaveAttribute('alt', 'North entrance with ramp');
  });

  it('a template saved before the fix (text in assetName) is announced too', () => {
    renderImage({ assetName: 'North entrance with ramp' });
    expect(screen.getByRole('img', { name: 'North entrance with ramp' })).toBeInTheDocument();
  });

  it('decorative image has alt="" and is out of the accessibility tree', () => {
    const { container } = renderImage({ alt: 'North entrance with ramp', altDecorative: true });
    const img = container.querySelector('img')!;
    expect(img).toHaveAttribute('alt', '');
    expect(screen.queryByRole('img')).toBeNull();
  });

  it('an image with only a file name keeps today\'s alt=""', () => {
    const { container } = renderImage({ assetName: 'IMG_2041.JPG' });
    expect(container.querySelector('img')).toHaveAttribute('alt', '');
  });
});
