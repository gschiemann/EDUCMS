import fs from 'node:fs';
import path from 'node:path';
import { TEMPLATE_BRAND_COLOURS } from '@cms/api-types';
import { cssVarsFromPalette } from '../branding';
import { ownTemplateBrandVars, resolveTemplateBrandColour, templateBrandVars } from '../template-brand';

const GREEN = { primary: '#0b6e4f', accent: '#f2a900', logoBackground: 'tile', success: '#16a34a' };

describe('a template\'s brand variables', () => {
  it('are the ones the dashboard paints for the same palette', () => {
    expect(templateBrandVars(GREEN)).toEqual(cssVarsFromPalette({ primary: '#0b6e4f', accent: '#f2a900' }));
    expect(templateBrandVars(GREEN)).toMatchObject({ '--brand-primary': '#0b6e4f', '--brand-accent': '#f2a900' });
  });

  it('a palette without an accent gets the derived one, as the dashboard does', () => {
    const accent = templateBrandVars({ primary: '#0b6e4f' })!['--brand-accent'];
    expect(accent).toMatch(/^#[0-9a-f]{6}$/);
    expect(accent).toBe(cssVarsFromPalette({ primary: '#0b6e4f' })['--brand-accent']);
  });

  it('the same palette object gives the same result object (a screen re-renders often)', () => {
    expect(templateBrandVars(GREEN)).toBe(templateBrandVars(GREEN));
  });

  it.each([null, undefined, 'x', {}, { accent: '#f2a900' }, { primary: 'url(x)' }])('no usable colours, no variables: %j', (p) => {
    expect(templateBrandVars(p)).toBeUndefined();
  });

  it('a template\'s own brand counts, a copy of the organisation\'s does not', () => {
    const palette = { primary: '#c2185b' };
    expect(ownTemplateBrandVars({ palette })!['--brand-primary']).toBe('#c2185b');
    expect(ownTemplateBrandVars({ palette, inheritedFrom: 'tenant-branding' })).toBeUndefined();
    expect(ownTemplateBrandVars(null)).toBeUndefined();
  });
});

describe('the colour around a fitted design', () => {
  const vars = templateBrandVars(GREEN);
  it.each([
    ['var(--brand-primary)', '#0b6e4f'],
    ['var(--brand-accent, #ec4899)', '#f2a900'],
    ['#123456', '#123456'],
    ['var(--brand-danger)', 'var(--brand-danger)'],
  ])('%s is %s', (css, want) => expect(resolveTemplateBrandColour(css, vars)).toBe(want));

  it('without a brand the text is untouched, so the page\'s defaults apply as before', () => {
    expect(resolveTemplateBrandColour('var(--brand-primary)', undefined)).toBe('var(--brand-primary)');
  });
});

describe('globals.css: what a template shows without a brand', () => {
  const css = fs.readFileSync(path.join(__dirname, '../../app/globals.css'), 'utf8');
  const block = /:root,\s*\[data-template-brand\]\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';

  it('the screen\'s defaults also apply to the dashboard\'s template surfaces, for every colour a palette holds', () => {
    // The last eight are derived shades; the page gives them no default either.
    const derived = /Mid$|Strong$|StrongHover$|Stronger$/;
    const wanted = TEMPLATE_BRAND_COLOURS.filter((k) => !derived.test(k)).map((k) => `--brand-${k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`);
    expect(wanted.filter((name) => !new RegExp(`${name}:\\s*#[0-9a-f]{6};`).test(block))).toEqual([]);
    expect(block).toContain('--brand-primary: #4f46e5;');
    expect(block).toContain('--brand-accent: #ec4899;');
  });

  it('fonts stay the page\'s: this rule is about colours', () => {
    expect(block).not.toContain('--brand-font');
  });
});
