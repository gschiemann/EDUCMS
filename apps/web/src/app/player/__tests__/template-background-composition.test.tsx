/**
 * Owner-reported bug (2026-12-13): on a square display the template's
 * background slid away from its foreground. The screen element painted the
 * background with `cover` over the WHOLE viewport while TemplateScaler fitted
 * the foreground (contain, or cover at a near aspect) — two transforms. A
 * marker sitting on a colour boundary of the background image at native size
 * was 210 px away from it on a 1080×1080 screen.
 *
 * Fixed: the background is painted by TemplateScaler itself, on exactly the
 * rectangle the scaled design occupies, in every fit mode; the area outside
 * the composition gets a calm fill (the base colour, else black). On a display
 * whose aspect matches the design the backdrop is the whole box — the same
 * paint as before, pixel for pixel (proved in a real browser by
 * tests/e2e/background-truth.spec.ts at 1920×1080 and 3840×2160).
 *
 * These tests drive the real TemplateSlide (a template slide in a mixed
 * playlist) and the real TemplateScaler that page.tsx's template path uses.
 */
import React from 'react';
import { act, render } from '@testing-library/react';

jest.mock('../lazyRenderer', () => ({ LazyPlayerZoneWidget: () => null }));

import { TemplateSlide } from '../TemplateSlide';

const PNG = 'https://cdn.example.test/boundary.png';

let box = { w: 1920, h: 1080 };
beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, get() { return box.w; } });
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, get() { return box.h; } });
});
afterAll(() => {
  delete (HTMLElement.prototype as unknown as Record<string, unknown>).offsetWidth;
  delete (HTMLElement.prototype as unknown as Record<string, unknown>).offsetHeight;
});

type Rect = { left: number; top: number; width: number; height: number };

/** Where TemplateScaler puts the scaled design box, from its own transform. */
function sceneRect(root: Element, w: number, h: number, designW: number, designH: number): Rect {
  const scene = Array.from(root.querySelectorAll<HTMLElement>('div')).find((d) => /scale\(/.test(d.style.transform || ''))!;
  const s = Number(/scale\(([^)]+)\)/.exec(scene.style.transform)![1]);
  const leftAligned = scene.style.transformOrigin.startsWith('left');
  return { left: leftAligned ? 0 : (w - designW * s) / 2, top: (h - designH * s) / 2, width: designW * s, height: designH * s };
}

/** The rect of the element painting the background image, from its inline geometry. */
function paintRect(root: Element, w: number, h: number): Rect | null {
  const all = [root, ...Array.from(root.querySelectorAll<HTMLElement>('*'))] as HTMLElement[];
  const el = all.find((e) => (e.style?.backgroundImage || '').includes(PNG));
  if (!el) return null;
  const px = (v: string, of: number) => (v.endsWith('%') ? (parseFloat(v) / 100) * of : v ? parseFloat(v) : 0);
  return {
    left: px(el.style.left, w),
    top: px(el.style.top, h),
    width: px(el.style.width || '100%', w),
    height: px(el.style.height || '100%', h),
  };
}

function slide(w: number, h: number, fitMode: 'contain' | 'cover' | 'auto', designW = 1920, designH = 1080, bgColor = '') {
  box = { w, h };
  const utils = render(
    <TemplateSlide
      template={{ id: 't1', screenWidth: designW, screenHeight: designH, bgColor, bgImage: PNG, zones: [] } as unknown as React.ComponentProps<typeof TemplateSlide>['template']}
      screenTimeZone={null}
      fitMode={fitMode}
      active
    />,
  );
  return utils.container.querySelector('[data-template-slide]') as HTMLElement;
}

const near = (a: Rect, b: Rect) => {
  for (const k of ['left', 'top', 'width', 'height'] as const) expect(Math.abs(a[k] - b[k])).toBeLessThanOrEqual(1);
};

describe('the background takes the SAME transform as the foreground', () => {
  const displays: Array<[string, number, number]> = [
    ['native 1920×1080', 1920, 1080],
    ['square 1080×1080', 1080, 1080],
    ['portrait 1080×1920', 1080, 1920],
    ['ultrawide 3840×1080', 3840, 1080],
    ['near-16:10 1920×1200', 1920, 1200],
  ];
  for (const fit of ['auto', 'contain', 'cover'] as const) {
    for (const [name, w, h] of displays) {
      it(`${fit} · ${name}`, async () => {
        const root = slide(w, h, fit);
        await act(async () => { await new Promise((r) => setTimeout(r, 40)); });
        const paint = paintRect(root, w, h);
        expect(paint).not.toBeNull();
        near(paint!, sceneRect(root, w, h, 1920, 1080));
      });
    }
  }

  it('an LED poster (320×1080 on a 1920 frame, left-anchored) keeps its background under it', async () => {
    const root = slide(1920, 1080, 'auto', 320, 1080);
    await act(async () => { await new Promise((r) => setTimeout(r, 40)); });
    const scene = sceneRect(root, 1920, 1080, 320, 1080);
    expect(scene.left).toBe(0);
    near(paintRect(root, 1920, 1080)!, scene);
  });

  it('outside the composition: the base colour, never the image at another scale', async () => {
    const root = slide(1080, 1080, 'auto', 1920, 1080, '#123456');
    await act(async () => { await new Promise((r) => setTimeout(r, 40)); });
    expect(root.style.backgroundImage || '').not.toContain(PNG);
    expect(root.style.backgroundColor || root.style.background).toMatch(/rgb\(18, 52, 86\)|#123456/);
  });
});
