/**
 * Where a screen sets a template's brand colours: on the template's own box
 * and nowhere else. A page draws a template three ways (full screen, as a
 * slide of a mixed playlist, and one a visitor tapped to); the alert overlays
 * and the splash live outside those boxes and keep the page's colours.
 *
 * jsdom does not resolve `var()`, so this pins the variables and their place;
 * tests/e2e/template-brand-colours.spec.ts reads the drawn colours.
 */
import React from 'react';
import { render } from '@testing-library/react';

jest.mock('../lazyRenderer', () => ({ LazyPlayerZoneWidget: () => null, LazyTouchZoneWidget: () => null }));

import { cssVarsFromPalette } from '@/lib/branding';
import { templateBrandVars } from '@/lib/template-brand';
import { TouchNavOverlay } from '@/components/player/TouchOverlay';
import { TemplateScaler } from '../TemplateScaler';
import { TemplateSlide } from '../TemplateSlide';

class FakeResizeObserver { observe() {} unobserve() {} disconnect() {} }
(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver ??= FakeResizeObserver;

const ORG = { primary: '#0b6e4f', accent: '#f2a900' };
const OWN = { primary: '#c2185b', accent: '#00897b' };
const primary = (el: Element | null) => (el as HTMLElement).style.getPropertyValue('--brand-primary');

/** Every element that sets a brand variable itself (one that only uses `var(--brand-…)` does not count). */
const setters = (root: Element) => Array.from(root.querySelectorAll<HTMLElement>('*')).filter((el) => /(?:^|;)\s*--brand-[a-z-]+\s*:/.test(el.getAttribute('style') || ''));

type SlideProps = React.ComponentProps<typeof TemplateSlide>;
function slide(template: Partial<SlideProps['template']>, brandPalette?: SlideProps['brandPalette']) {
  const { container } = render(
    <TemplateSlide template={{ id: 't1', screenWidth: 1920, screenHeight: 1080, zones: [], ...template }} screenTimeZone={null} brandPalette={brandPalette} active />,
  );
  return container;
}

function tappedTo(template: Record<string, unknown>, brandPalette?: object | null) {
  const { container } = render(
    <TouchNavOverlay
      template={{ id: 't2', screenWidth: 1920, screenHeight: 1080, zones: [{ id: 'z', widgetType: 'TEXT', x: 0, y: 0, width: 10, height: 10 }], ...template }}
      onBack={() => undefined}
      brandPalette={brandPalette}
    />,
  );
  return container;
}

describe('a template as a slide of a mixed playlist', () => {
  it('takes the organisation\'s colours on its own box, once', () => {
    const root = slide({}, ORG);
    expect(setters(root)).toEqual([root.querySelector('[data-template-slide]')]);
    for (const [k, v] of Object.entries(cssVarsFromPalette(ORG))) {
      expect((root.querySelector('[data-template-slide]') as HTMLElement).style.getPropertyValue(k)).toBe(v);
    }
  });

  it('its own brand wins over the organisation\'s', () => {
    expect(primary(slide({ brandPalette: OWN }, ORG).querySelector('[data-template-slide]'))).toBe('#c2185b');
    expect(primary(slide({ brandPalette: OWN }, null).querySelector('[data-template-slide]'))).toBe('#c2185b');
  });

  it('without a palette (an older API, or no brand) it is drawn exactly as before', () => {
    const before = slide({}).innerHTML;
    expect(before).not.toContain('--brand-');
    expect(slide({}, null).innerHTML).toBe(before);
    expect(slide({ brandPalette: { accent: '#f2a900' } }, {}).innerHTML).toBe(before);
  });

  it('as alert content it takes no brand at all, not even its own', () => {
    expect(setters(slide({ brandPalette: OWN }, false))).toEqual([]);
  });
});

describe('a template that owns the screen', () => {
  const full = (brandVars?: Record<string, string>) => render(
    <TemplateScaler designW={1920} designH={1080} brandVars={brandVars} backdrop={{ key: 'solid', style: { background: 'var(--brand-primary)' } }}><i data-zone="z" /></TemplateScaler>,
  ).container;

  it('the box that holds its background and its zones carries the colours, nothing inside or around it', () => {
    const root = full(templateBrandVars(ORG));
    const [box, ...others] = setters(root);
    expect(others).toEqual([]);
    expect(box).toBe(root.firstElementChild);
    expect(primary(box)).toBe('#0b6e4f');
    expect(box.querySelector('[data-zone]')).not.toBeNull();
  });

  it('without a palette it is drawn exactly as before', () => {
    expect(setters(full(undefined))).toEqual([]);
  });
});

describe('a template a visitor tapped to', () => {
  it('takes the organisation\'s colours; its own brand wins; a copy of the organisation\'s does not count', () => {
    expect(primary(setters(tappedTo({}, ORG))[0])).toBe('#0b6e4f');
    expect(primary(setters(tappedTo({ brandKit: { palette: OWN } }, ORG))[0])).toBe('#c2185b');
    expect(primary(setters(tappedTo({ brandKit: { palette: OWN, inheritedFrom: 'tenant-branding' } }, ORG))[0])).toBe('#0b6e4f');
  });

  it('only the scene is coloured: the Back button around it is the page\'s', () => {
    const root = tappedTo({}, ORG);
    expect(setters(root)).toHaveLength(1);
    expect(setters(root)[0].contains(root.querySelector('button'))).toBe(false);
  });

  it('without a palette nothing is set', () => {
    expect(setters(tappedTo({}))).toEqual([]);
    expect(setters(tappedTo({ brandKit: null }, null))).toEqual([]);
  });
});
