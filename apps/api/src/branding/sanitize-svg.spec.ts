/**
 * The logo cleaner with the real DOMPurify behind it. jest cannot load the package
 * itself (one dependency of jsdom is an ES module), so Node loads it, as in production.
 */
jest.mock('isomorphic-dompurify', () => {
  const { createRequire } = process.getBuiltinModule('node:module');
  return createRequire(__filename)('isomorphic-dompurify') as unknown;
});

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expectLinear } from '../../test/linear-time';
import { LogoTooDetailedException, LOGO_SVG_BOUNDS, LOGO_SVG_MAX_CHARS, sanitizeLogoSvg } from './sanitize-svg';

jest.setTimeout(60_000);

const svg = (inner: string) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9">${inner}</svg>`;
/** As many whole pieces as fit. */
const fill = (piece: string, size: number) => piece.repeat(Math.max(1, Math.floor((size - 80) / piece.length)));
const refused = (text: string) => {
  try {
    sanitizeLogoSvg(text);
  } catch (e) {
    return e;
  }
  return null;
};

describe('sanitizeLogoSvg', () => {
  it('takes out what could run and keeps the drawing', () => {
    const cleaned = sanitizeLogoSvg(
      svg('<script>alert(1)</script><g onclick="alert(1)"><path d="M0 0h9v9z" fill="#c81e1e"/></g>'),
    );
    expect(cleaned).toBe(svg('<g><path d="M0 0h9v9z" fill="#c81e1e"></path></g>'));
    expect(sanitizeLogoSvg('')).toBe('');
    expect(sanitizeLogoSvg(null)).toBe('');
  });

  it('takes the most detailed drawings of this repository whole', () => {
    const plans = join(__dirname, '../../../web/public/templates/signage/corporate/homebuilder/_assets');
    for (const file of ['plan-upper.svg', 'plan-main.svg']) {
      const plan = readFileSync(join(plans, file), 'utf8');
      const cleaned = sanitizeLogoSvg(plan);
      for (const tag of ['path', 'rect', 'text']) {
        const starts = (text: string) => [...text.matchAll(new RegExp(`<${tag}[ >]`, 'g'))].length;
        expect(starts(cleaned)).toBe(starts(plan));
      }
    }
  });

  it.each([
    ['more nodes', svg('<g/>'.repeat(LOGO_SVG_BOUNDS.nodes))],
    ['more levels', svg('<g>'.repeat(LOGO_SVG_BOUNDS.open) + '</g>'.repeat(LOGO_SVG_BOUNDS.open))],
    ['more attributes', svg('<g a="" b="" c="" d="" e="" f=""/>'.repeat(LOGO_SVG_BOUNDS.attributes / 6))],
    ['more on one element', svg(`<g ${Array.from({ length: LOGO_SVG_BOUNDS.attributesOfOne + 1 }, (_, i) => `a${i}=""`).join(' ')}/>`)],
    ['more text', svg(`<path d="${'L9 9'.repeat(LOGO_SVG_MAX_CHARS / 4)}"/>`)],
  ])('refuses a drawing with %s than a logo has, in plain words', (_what, text) => {
    const answer = refused(text) as LogoTooDetailedException;
    expect(answer).toBeInstanceOf(LogoTooDetailedException);
    expect(answer.getStatus()).toBe(400);
    expect(answer.getResponse()).toEqual({
      code: 'BRANDING_LOGO_TOO_DETAILED',
      message: expect.stringMatching(/^This SVG is too large or too detailed .* PNG instead\.$/),
    });
  });

  const shapes: Array<[string, (size: number) => string]> = [
    ['groups in groups', (size) => svg('<g>'.repeat((size - 80) / 7) + '</g>'.repeat((size - 80) / 7))],
    ['titles in titles', (size) => svg(fill('<title>', size))],
    ['elements that are taken out', (size) => svg(fill('<x>a</x>', size))],
    ['small paths', (size) => svg(fill('<path d="M0 0L9 9"/>', size))],
    ['one long path', (size) => svg(`<path d="${fill('L9 9', size)}"/>`)],
    ['one long text', (size) => svg(`<text>${fill('a &amp; b ', size)}</text>`)],
  ];
  it.each(shapes)('takes linear time: %s', async (_what, make) => {
    await expectLinear(make, refused);
  });
});
