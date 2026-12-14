/**
 * lib/template-background.ts — the one background stack (owner-reported bugs,
 * 2026-12-13). The component and browser halves are in
 * components/template-builder/__tests__/background-truth.test.tsx,
 * app/player/__tests__/template-background-composition.test.tsx and
 * tests/e2e/background-truth.spec.ts.
 */
import type { CSSProperties } from 'react';
import { healPatternCss } from '../pattern-css';
import { TEMPLATE_UNDERLAY, templateBackground, templateBackgroundImageCss, templateLetterboxColour } from '../template-background';

/**
 * The player's paint before 2026-12-13, verbatim from player/page.tsx. Screens
 * are running this; the helper must produce the same final CSS for every row.
 */
function legacyPlayerPaint(tpl: { bgColor?: string | null; bgGradient?: string | null; bgImage?: string | null }): CSSProperties {
  return {
    backgroundColor: tpl.bgColor || '#000000',
    ...(tpl.bgGradient ? { background: healPatternCss(tpl.bgGradient) as string } : {}),
    ...(tpl.bgImage ? { backgroundImage: tpl.bgImage.trim().startsWith('url(') ? tpl.bgImage : `url(${tpl.bgImage})`, backgroundSize: 'cover', backgroundPosition: 'center' } : {}),
  };
}

/** What a browser ends up with after applying a style object in key order (as React does on mount). */
function computed(style: CSSProperties): Record<string, string> {
  const el = document.createElement('div');
  for (const [k, v] of Object.entries(style)) {
    if (v == null) continue;
    (el.style as unknown as Record<string, string>)[k] = String(v);
  }
  const image = el.style.backgroundImage;
  // Size and position paint nothing without an image.
  const painted = !!image && image !== 'none';
  return {
    color: el.style.backgroundColor,
    image: painted ? image : '',
    size: painted ? el.style.backgroundSize : '',
    position: painted ? el.style.backgroundPosition : '',
  };
}

const IMG = 'https://cdn.example.test/a.png';
const GRAD = 'linear-gradient(135deg, #1e3a8a 0%, #9333ea 100%)';

describe('templateBackgroundImageCss — one normaliser (bug 3)', () => {
  it('wraps a raw URL once', () => expect(templateBackgroundImageCss(IMG)).toBe(`url(${IMG})`));
  it('keeps an existing url(...) as it is', () => {
    expect(templateBackgroundImageCss(`url(${IMG})`)).toBe(`url(${IMG})`);
    expect(templateBackgroundImageCss(`  url("${IMG}")  `)).toBe(`  url("${IMG}")  `);
    expect(templateBackgroundImageCss(`URL(${IMG})`)).toBe(`URL(${IMG})`);
  });
  it('empty is no image', () => {
    for (const v of ['', '   ', null, undefined]) expect(templateBackgroundImageCss(v)).toBeNull();
  });
});

describe('templateBackground — the stack', () => {
  it('an image sits on the base colour (bug 1)', () => {
    const p = templateBackground({ bgColor: '#ffffff', bgImage: IMG });
    expect(p.form).toBe('image');
    expect(p.layer).toEqual({ backgroundColor: '#ffffff', backgroundImage: `url(${IMG})`, backgroundSize: 'cover', backgroundPosition: 'center' });
    expect(p.base).toBe('#ffffff');
  });

  it('an image with NO base colour sits on black on EVERY surface — what screens already paint', () => {
    for (const emptyFallback of [undefined, '#ffffff']) {
      const p = templateBackground({ bgImage: IMG, bgColor: '' }, { emptyFallback });
      expect(p.layer.backgroundColor).toBe(TEMPLATE_UNDERLAY);
      expect(p.base).toBe(TEMPLATE_UNDERLAY);
    }
  });

  it('a gradient owns the colour channel; black behind it', () => {
    const p = templateBackground({ bgColor: '#ff0000', bgGradient: GRAD });
    expect(p.form).toBe('gradient');
    expect(p.layer).toEqual({ background: GRAD });
    expect(p.base).toBe(TEMPLATE_UNDERLAY);
  });

  it('a pattern saved double-encoded is healed', () => {
    const p = templateBackground({ bgGradient: '#fff url("data:image/svg+xml;utf8,%2523abc") repeat' });
    expect(String(p.layer.background)).toContain('%23abc');
  });

  it('nothing at all: the surface\'s own fallback (white paper in the editor, black on the screen)', () => {
    expect(templateBackground({}, { emptyFallback: '#ffffff' }).layer).toEqual({ backgroundColor: '#ffffff' });
    expect(templateBackground({}).layer).toEqual({ backgroundColor: '#000000' });
  });

  it('a colour that is not fully opaque is never the base: black is (the screen has always shown its black through it)', () => {
    for (const c of ['transparent', 'rgba(0,0,0,0)', 'rgba(255, 255, 255, 0)', '#ffffff00', '#fff0', 'hsla(0, 0%, 0%, 0)']) {
      expect(templateBackground({ bgColor: c, bgImage: IMG }).base).toBe(TEMPLATE_UNDERLAY);
      expect(templateBackground({ bgColor: c }, { emptyFallback: '#ffffff' }).base).toBe(TEMPLATE_UNDERLAY);
    }
    const half = templateBackground({ bgColor: 'rgba(255,255,255,0.5)' });
    expect(half.base).toBe(TEMPLATE_UNDERLAY);
    expect(half.layer.backgroundColor).toBe('rgba(255,255,255,0.5)');
    for (const c of ['#123456', '#abc', '#123456ff', 'rgb(1,2,3)', 'rgba(1,2,3,1)', 'navy']) expect(templateBackground({ bgColor: c }).base).toBe(c);
  });

  it('the letterbox colour is the base: the colour, else black — never the picture', () => {
    expect(templateLetterboxColour({ bgColor: '#123456', bgImage: IMG })).toBe('#123456');
    expect(templateLetterboxColour({ bgImage: IMG })).toBe('#000000');
    expect(templateLetterboxColour({ bgGradient: GRAD, bgColor: '#123456' })).toBe('#000000');
  });
});

describe('the screen\'s picture does not change (every row shape)', () => {
  const colours = [null, '', '#ffffff', '#123456', 'transparent'];
  const gradients = [null, '', '   ', GRAD, '#fff url("data:image/svg+xml;utf8,%23abc") repeat'];
  const images = [null, '', IMG, `url(${IMG})`, `  ${IMG}  `];
  for (const bgColor of colours) {
    for (const bgGradient of gradients) {
      for (const bgImage of images) {
        it(`colour ${JSON.stringify(bgColor)} · gradient ${JSON.stringify(bgGradient)} · image ${JSON.stringify(bgImage)}`, () => {
          const legacy = computed(legacyPlayerPaint({ bgColor, bgGradient, bgImage }));
          const now = computed(templateBackground({ bgColor, bgGradient, bgImage }).layer);
          expect(now).toEqual(legacy);
        });
      }
    }
  }
});
