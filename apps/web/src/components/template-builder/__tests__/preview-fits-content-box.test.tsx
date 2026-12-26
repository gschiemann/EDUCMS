/**
 * Owner-reported bug (2026-12-13): a 1920×1080 design in Preview at a
 * 1440×1000 window was scaled from the stage's BORDER box (which includes its
 * 16 px padding each side), so the 1440-px-wide composition sat inside a
 * 1408-px clip and lost 32 px of its right edge. The scale must come from the
 * measured CONTENT box. jsdom has no layout, so the stage's box is stubbed
 * with the numbers measured in the browser; the browser geometry itself is
 * asserted in tests/e2e/builder-preview-fit.spec.ts in both engines.
 */
import React from 'react';
import { render } from '@testing-library/react';

jest.mock('next/dynamic', () => () => () => null);
jest.mock('next-intl', () => ({
  useTranslations: () => Object.assign((key: string) => key, { rich: (key: string) => key }),
}));

import { TemplatePreviewModal } from '../TemplatePreviewModal';

class RO { observe() {} unobserve() {} disconnect() {} }
(global as unknown as { ResizeObserver: typeof RO }).ResizeObserver = RO;

const PAD = 16;
const isStage = (el: Element) => el.classList.contains('flex-1') && el.classList.contains('p-4');

function stubStage(borderW: number, borderH: number) {
  const proto = HTMLElement.prototype;
  const cw = jest.spyOn(proto, 'clientWidth', 'get').mockImplementation(function (this: HTMLElement) { return isStage(this) ? borderW : 0; });
  const ch = jest.spyOn(proto, 'clientHeight', 'get').mockImplementation(function (this: HTMLElement) { return isStage(this) ? borderH : 0; });
  const rect = jest.spyOn(proto, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const w = isStage(this) ? borderW : 0; const h = isStage(this) ? borderH : 0;
    return { x: 0, y: 0, top: 0, left: 0, right: w, bottom: h, width: w, height: h, toJSON() { return this; } } as DOMRect;
  });
  const realCs = window.getComputedStyle.bind(window);
  const cs = jest.spyOn(window, 'getComputedStyle').mockImplementation((el: Element, pseudo?: string | null) => {
    const real = realCs(el, pseudo);
    if (!isStage(el)) return real;
    return new Proxy(real, { get: (t, k) => (typeof k === 'string' && k.startsWith('padding') ? `${PAD}px` : Reflect.get(t, k)) });
  });
  return () => { cw.mockRestore(); ch.mockRestore(); rect.mockRestore(); cs.mockRestore(); };
}

function stageBox(container: HTMLElement) {
  const stage = Array.from(container.querySelectorAll('div')).find(isStage)!;
  const box = stage.firstElementChild as HTMLElement;
  return { w: parseFloat(box.style.width), h: parseFloat(box.style.height) };
}

it.each([
  // [design, stage border box measured at that window]
  ['1920×1080 at 1440×1000', 1920, 1080, 1440, 940],
  ['1920×1080 at 1280×720', 1920, 1080, 1280, 660],
  ['1080×1920 at 1440×1000', 1080, 1920, 1440, 940],
  ['1080×1080 at 390×844', 1080, 1080, 390, 760],
])('%s: the whole composition fits inside the padded content box', (_n, sw, sh, bw, bh) => {
  const restore = stubStage(bw, bh);
  try {
    const { container } = render(
      <TemplatePreviewModal open onClose={() => {}} zones={[]} screenWidth={sw} screenHeight={sh} />,
    );
    const { w, h } = stageBox(container);
    expect(w).toBeLessThanOrEqual(bw - 2 * PAD + 0.01);
    expect(h).toBeLessThanOrEqual(bh - 2 * PAD + 0.01);
    // …and it is the LARGEST fit: one axis touches the content box.
    expect(Math.max(w / (bw - 2 * PAD), h / (bh - 2 * PAD))).toBeCloseTo(1, 5);
  } finally {
    restore();
  }
});
