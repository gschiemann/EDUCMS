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
import { fireEvent, render, screen } from '@testing-library/react';
import { WidgetPreview } from '../WidgetRenderer';
import { authoredImageAlt, looksLikeFileName, resolveImageAlt } from '../image-alt';

class FakeRO { observe() {} unobserve() {} disconnect() {} }
(global as unknown as { ResizeObserver: unknown }).ResizeObserver =
  (global as unknown as { ResizeObserver?: unknown }).ResizeObserver ?? FakeRO;

const URL = 'https://cdn.example.com/u/abc/north-entrance.jpg';
const ALT_TEXT = 'North entrance with ramp';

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

describe('a failed load paints nothing, even with authored alt text', () => {
  // With alt="" a broken image drew nothing on the glass. With a description,
  // browsers draw a broken-image icon plus the alt text, which a screen must
  // never show (offline asset, expired URL). The alt stays for assistive tech;
  // the element is hidden until an image actually loads.
  it('error hides the image; load shows it again', () => {
    const { container } = renderImage({ alt: ALT_TEXT });
    const img = container.querySelector('img')!;
    expect(img.style.visibility).toBe('');
    fireEvent.error(img);
    expect(img).toHaveAttribute('alt', ALT_TEXT);
    expect(img.style.visibility).toBe('hidden');
    fireEvent.load(img);
    expect(img.style.visibility).toBe('');
  });

  it('a new assetUrl after an error shows again once it loads', () => {
    const { container, rerender } = renderImage({ alt: ALT_TEXT });
    const img = container.querySelector('img')!;
    fireEvent.error(img);
    expect(img.style.visibility).toBe('hidden');
    rerender(<WidgetPreview widgetType="IMAGE" config={{ assetUrl: 'https://cdn.example.com/u/abc/replacement.jpg', alt: ALT_TEXT }} width={40} height={40} />);
    const next = container.querySelector('img')!;
    expect(next).toHaveAttribute('src', 'https://cdn.example.com/u/abc/replacement.jpg');
    fireEvent.load(next);
    expect(next.style.visibility).toBe('');
  });

  it('the success path keeps its opacity, fit and Ken Burns animation', () => {
    const { container } = renderImage({ alt: ALT_TEXT, opacity: 0.4, fit: 'cover', entrance: { ambient: 'kenburns' } });
    const img = container.querySelector('img')!;
    fireEvent.load(img);
    expect(img.style.opacity).toBe('0.4');
    expect(img.style.objectFit).toBe('cover');
    expect(img.className).toContain('sigd-anim');
    expect(img.style.animation).toContain('sigd-kenburns');
    expect(img.style.visibility).toBe('');
  });
});
