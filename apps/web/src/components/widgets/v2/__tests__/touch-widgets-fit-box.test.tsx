/**
 * Touch & interactive widgets fit their zone box on the glass (2026-12-11).
 *
 * They size off a pixel `height` and lay out for a landscape box; in a
 * portrait or square zone they used to be cut off at the sides. Each is now
 * wrapped in withScaleToFit: a box at least 16:10 draws exactly as before; a
 * narrower one lays out at 16:10 and scales down to the box's width.
 */
import React from 'react';
import { render } from '@testing-library/react';
import { TOUCH_ENGAGE_WIDGETS } from '../registry';
import { fitBox, TOUCH_WIDGET_MIN_ASPECT } from '../_shared/scaleToFit';

describe('fitBox', () => {
  it('a wide box draws at its own size', () => {
    expect(fitBox(1920, 1080)).toEqual({ innerW: 1920, innerH: 1080, scale: 1, left: 0, top: 0 });
    expect(fitBox(1600, 1000)).toMatchObject({ scale: 1 });
  });

  it('a narrow box lays out at 16:10 and scales down to its width, centred', () => {
    const f = fitBox(400, 800)!;
    expect(f.innerH).toBe(800);
    expect(f.innerW).toBeCloseTo(800 * TOUCH_WIDGET_MIN_ASPECT);
    expect(f.scale).toBeCloseTo(400 / (800 * TOUCH_WIDGET_MIN_ASPECT));
    // The scaled layout is exactly the box's width and fits its height.
    expect(f.innerW * f.scale).toBeCloseTo(400);
    expect(f.innerH * f.scale).toBeLessThanOrEqual(800);
    expect(f.top).toBe(Math.round((800 - 800 * f.scale) / 2));
  });

  it('an unmeasured box draws nothing yet', () => {
    expect(fitBox(0, 800)).toBeNull();
    expect(fitBox(400, 0)).toBeNull();
  });
});

describe('every Touch & interactive widget is fitted to its box', () => {
  const realW = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetWidth');
  const realH = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight');
  afterEach(() => {
    if (realW) Object.defineProperty(HTMLElement.prototype, 'offsetWidth', realW);
    if (realH) Object.defineProperty(HTMLElement.prototype, 'offsetHeight', realH);
  });
  const box = (w: number, h: number) => {
    Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, get: () => w });
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, get: () => h });
  };

  it('covers the ten widgets', () => {
    expect(TOUCH_ENGAGE_WIDGETS).toHaveLength(10);
  });

  for (const w of TOUCH_ENGAGE_WIDGETS) {
    it(`${w.type}: a portrait box scales the whole layout down; a wide box is untouched`, () => {
      box(540, 960);
      const portrait = render(<w.Component config={w.defaults} live={false} />);
      const fitted = portrait.container.querySelector('[data-scale-to-fit]') as HTMLElement | null;
      expect(fitted).not.toBeNull();
      expect(Number(fitted!.getAttribute('data-scale-to-fit'))).toBeLessThan(1);
      const layer = fitted!.firstElementChild as HTMLElement;
      expect(layer.style.transform).toMatch(/^scale\(0\.\d+\)$/);
      // Never four sides on screen-shipped code (Chromium 83).
      expect(layer.style.right).toBe('');
      expect(layer.style.bottom).toBe('');
      portrait.unmount();

      box(1280, 720);
      const wide = render(<w.Component config={w.defaults} live={false} />);
      const wideFit = wide.container.querySelector('[data-scale-to-fit]') as HTMLElement;
      expect(wideFit.getAttribute('data-scale-to-fit')).toBe('1');
      wide.unmount();
    });
  }
});
