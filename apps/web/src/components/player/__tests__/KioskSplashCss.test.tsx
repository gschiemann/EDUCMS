/**
 * The splash's own stylesheet has to outrank the flattened Tailwind reset.
 *
 * The build flattens cascade layers for Chromium 95 panels, which leaves the
 * reset (`margin:0; padding:0; border:0 solid`, transparent buttons) at two
 * IDs of specificity. A plain `.kiosk-orient-btn { padding: 8px 18px }` loses
 * to that wherever it sits in the document, so the pairing screen rendered
 * with every margin, padding and border at zero. The splash CSS is therefore
 * emitted through `sceneCss`, like the network card's.
 *
 * jsdom does not resolve the cascade, so this pins the selectors; the computed
 * values are measured in a real browser by tests/e2e/player-pairing-splash-spacing.spec.ts.
 */
import { render } from '@testing-library/react';
import { KioskSplash } from '../KioskSplash';
import { SCENE_BOOST } from '@/components/widgets/scene-css';

function splashCss(): string {
  render(<KioskSplash mode="pairing" pairingCode="ABC123" onOrientationChange={() => {}} orientation="LANDSCAPE" />);
  // The splash's own sheet is the <style> that is a direct child of the root.
  const style = document.querySelector('.kiosk-splash > style');
  return style?.textContent ?? '';
}

/** Every style-rule selector in `css`, at any nesting depth, minus keyframe stops. */
function selectors(css: string): string[] {
  const bare = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const out: string[] = [];
  const stack: string[] = [];
  let buf = '';
  for (const ch of bare) {
    if (ch === '{') {
      const prelude = buf.trim();
      const inKeyframes = stack.some((p) => /^@(-webkit-)?keyframes/.test(p));
      if (prelude && !prelude.startsWith('@') && !inKeyframes) out.push(...prelude.split(',').map((s) => s.trim()));
      stack.push(prelude);
      buf = '';
    } else if (ch === '}') {
      stack.pop();
      buf = '';
    } else if (ch === ';') {
      buf = '';
    } else {
      buf += ch;
    }
  }
  return out;
}

describe('KioskSplash — its CSS outranks the flattened reset', () => {
  it('the rules whose spacing collapsed are boosted', () => {
    const css = splashCss();
    for (const sel of ['.kiosk-orient-btn', '.kiosk-instructions', '.kiosk-code-row', '.kiosk-stage', '.kiosk-brand', '.kiosk-orient-buttons']) {
      expect(css).toContain(`${SCENE_BOOST} ${sel} {`);
    }
  });

  it('no rule is left at plain class specificity', () => {
    const all = selectors(splashCss());
    expect(all.length).toBeGreaterThan(100);
    const unboosted = all.filter((s) => !s.includes(SCENE_BOOST));
    expect(unboosted).toEqual([]);
  });

  it('the rules inside the small-viewport media queries are boosted too, so their !important still wins', () => {
    const css = splashCss();
    const block = css.slice(css.indexOf('@media (max-height: 560px)'));
    expect(block).toContain(`${SCENE_BOOST} .kiosk-orient-btn { padding: 5px 12px !important; }`);
  });

  it('narrow-LED rules stay anchored on <html> and outrank every other splash rule', () => {
    const all = selectors(splashCss());
    const led = all.filter((s) => s.includes('data-led-narrow'));
    expect(led.length).toBeGreaterThan(20);
    for (const s of led) {
      // The attribute is set on <html>, which has no ancestor: a descendant
      // prefix in front of it would never match. The boost sits ON the root
      // compound instead, which also keeps these above the boosted base and
      // media-query rules they are written to override.
      expect(s.startsWith(`html[data-led-narrow]${SCENE_BOOST} .kiosk-`)).toBe(true);
    }
    expect(splashCss()).not.toContain(`${SCENE_BOOST} html`);
    expect(splashCss()).not.toContain(`${SCENE_BOOST} [data-led-narrow]`);
  });

  it('keyframes and the font import are untouched', () => {
    const css = splashCss();
    expect(css).toMatch(/@keyframes aurora-drift-1 \{\s*0%\s+\{/);
    expect(css).not.toMatch(/:not\(#\\#\)\s+(\d+%|from|to)\s*\{/);
    expect(css).toMatch(/^\s*@import url\(/);
  });
});
