/**
 * Editor-only chrome and the canvas transform (2026-12-03).
 *
 * The builder draws each widget body through `transform: scale(factor)`. Two
 * things inside the body must not follow it blindly:
 *   - chrome only an operator sees (a "Set up" card, a paused video's play
 *     button, an "Add Image" empty state) keeps its UI size;
 *   - a fit that measures a box and its text measures both in ONE space.
 * The real-browser proof is tests/e2e/touch-template-from-scratch.spec.ts;
 * these pin the arithmetic.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CANVAS_SCALE_VAR, editorChromeBadgeStyle, editorChromeLayerStyle, editorChromePx, editorChromeShare } from '../editor-chrome';
import { CANVAS_SCALE_VAR as BUILDER_VAR, designSizeBodyStyle } from '../../template-builder/canvas-scale';
import { layoutWidthOfDrawn } from '../themes/sunshine-academy';

const F = `var(${CANVAS_SCALE_VAR}, 1)`;

describe('editor-only chrome keeps its UI size inside a scaled widget body', () => {
  it('reads the variable the canvas publishes', () => {
    expect(BUILDER_VAR).toBe(CANVAS_SCALE_VAR);
    expect(String(designSizeBodyStyle().transform)).toContain(CANVAS_SCALE_VAR);
  });

  it('a layer is the exact inverse of the body: parent size x factor, scaled by 1 / factor, pinned top-left by two sides', () => {
    const style = editorChromeLayerStyle();
    expect(style.width).toBe(`calc(100% * ${F})`);
    expect(style.height).toBe(`calc(100% * ${F})`);
    expect(style.transform).toBe(`scale(calc(1 / ${F}))`);
    expect(style.transformOrigin).toBe('0 0');
    expect(style).toMatchObject({ position: 'absolute', top: 0, left: 0 });
    // Four sides in one style object re-serialise to the `inset` shorthand.
    expect(style).not.toHaveProperty('right');
    expect(style).not.toHaveProperty('bottom');
  });

  it('a badge is pinned by two sides and grows from its own corner', () => {
    const br = editorChromeBadgeStyle('bottom-right', 6, 4);
    expect(br).toMatchObject({ position: 'absolute', bottom: `calc(4px / ${F})`, right: `calc(6px / ${F})`, transformOrigin: '100% 100%' });
    expect(br.transform).toBe(`scale(calc(1 / ${F}))`);
    expect(br).not.toHaveProperty('top');
    expect(br).not.toHaveProperty('left');
    const tl = editorChromeBadgeStyle('top-left', 2, 2);
    expect(tl).toMatchObject({ top: `calc(2px / ${F})`, left: `calc(2px / ${F})`, transformOrigin: '0 0' });
  });

  it('a UI length is written in body pixels', () => {
    expect(editorChromePx(2)).toBe(`calc(2px / ${F})`);
  });

  it('a share of the parent is reduced by the factor before the element is scaled back up', () => {
    // 90 % of a 1080 px body, scaled by 1 / 0.39, would be drawn wider than the zone.
    expect(editorChromeShare(90)).toBe(`calc(90% * ${F})`);
  });

  it('the "Missing style" badge is a corner badge whose width limit stays inside the zone', () => {
    const src = readFileSync(join(__dirname, '../WidgetRenderer.tsx'), 'utf8');
    const badge = src.slice(src.indexOf('function SubstitutedVariantFrame'), src.indexOf('Missing style\n'));
    expect(badge).toContain("editorChromeBadgeStyle('top-right', 2, 2)");
    expect(badge).toContain('maxWidth: editorChromeShare(90)');
    expect(badge).not.toContain("maxWidth: '90%'");
  });

  it('the scoreboard SAMPLE stamp, which sits outside the fitted stage, is a corner badge at UI size', () => {
    const src = readFileSync(join(__dirname, '../v2/SportsScoreboardWidgets.tsx'), 'utf8');
    const at = src.indexOf('data-sb-sample-stamp=""');
    expect(at).toBeGreaterThan(0);
    const stamp = src.slice(at, at + 400);
    expect(stamp).toContain("editorChromeBadgeStyle('bottom-right', 14, 12)");
    expect(stamp).not.toMatch(/position: 'absolute', bottom: 12/);
  });

  it('the "Set up <App>" card is drawn beside the widget body, never inside its transform', () => {
    const src = readFileSync(join(__dirname, '../../template-builder/BuilderZone.tsx'), 'utf8');
    const open = src.indexOf('data-widget-content="true"');
    const close = src.indexOf('</WidgetErrorBoundary>', open);
    expect(open).toBeGreaterThan(0);
    expect(close).toBeGreaterThan(open);
    expect(src.slice(open, close)).not.toContain('<AppSetupCard');
    expect(src.slice(close)).toContain('<AppSetupCard');
  });
});

describe('a fit measures the box and the text in one space', () => {
  it('no transform: the drawn width is the layout width', () => {
    expect(layoutWidthOfDrawn(812.4, 1080, 1080)).toBe(812.4);
  });

  it('under the canvas transform the drawn text width is taken back to layout pixels', () => {
    // A 1080 px strip drawn 402 px wide (factor 0.3722): text drawn 302.4 px is 812.4 px of layout.
    expect(layoutWidthOfDrawn(302.4, 402, 1080)).toBeCloseTo(812.42, 1);
  });

  it('an unmeasurable reference changes nothing', () => {
    expect(layoutWidthOfDrawn(300, 0, 1080)).toBe(300);
    expect(layoutWidthOfDrawn(300, 402, 0)).toBe(300);
  });
});
