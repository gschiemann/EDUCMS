/**
 * Brand accent everywhere (2026-12-11). Pins the contrast helpers in
 * lib/brand-contrast.ts and the accent block cssVarsFromPalette paints onto
 * :root, so every accent ROLE stays legible whatever colour a tenant picks,
 * and a tenant with no accent still gets one.
 */
import {
  contrastRatio,
  ensureReadableOn,
  readableInk,
  deriveAccentFromPrimary,
  DARK_SURFACE,
} from '../brand-contrast';
import { accentVars, cssVarsFromPalette, paletteToCssVars, brandDefaultPalette } from '../branding';

const WHITE = '#ffffff';
const HEX = /^#[0-9a-f]{6}$/i;

describe('contrast helpers', () => {
  it('ensureReadableOn darkens on a light background and leaves a passing colour alone', () => {
    expect(ensureReadableOn('#0A3D91', WHITE, 4.5)).toBe('#0A3D91');
    const gold = ensureReadableOn('#F2A900', WHITE, 4.5);
    expect(contrastRatio(gold, WHITE)).toBeGreaterThanOrEqual(4.5);
    expect(gold).not.toBe('#000000');
  });

  it('ensureReadableOn lightens on a dark background', () => {
    const navy = ensureReadableOn('#0A3D91', DARK_SURFACE, 4.5);
    expect(contrastRatio(navy, DARK_SURFACE)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(navy, WHITE)).toBeLessThan(contrastRatio('#0A3D91', WHITE));
  });

  it('readableInk reaches 4.5:1 on every fill, including the mid-luminance worst case', () => {
    for (const bg of ['#F2A900', '#0A3D91', '#ec4899', '#777777', '#7a7a7a', '#ffffff', '#000000', '#22c55e']) {
      expect(contrastRatio(readableInk(bg), bg)).toBeGreaterThanOrEqual(4.5);
    }
    expect(readableInk('#F2A900')).toBe('#0f172a');
    expect(readableInk('#0A3D91')).toBe('#ffffff');
  });

  it('deriveAccentFromPrimary is never empty and differs from primary', () => {
    const a = deriveAccentFromPrimary('#0A3D91');
    expect(a).toMatch(HEX);
    expect(a.toLowerCase()).not.toBe('#0a3d91');
    expect(deriveAccentFromPrimary('#808080')).toMatch(HEX); // no hue → fallback gold
    expect(deriveAccentFromPrimary(undefined)).toMatch(HEX);
    expect(deriveAccentFromPrimary('not-a-colour')).toMatch(HEX);
  });
});

describe('accentVars — every role meets its contrast floor', () => {
  const palettes = [
    { primary: '#0A3D91', accent: '#F2A900' }, // the owner's sample brand
    { primary: '#0A3D91' }, // no accent stored
    { primary: '#fcf9e2', accent: '#fff8c4' }, // VisionCore-style pale palette
    { primary: '#4f46e5', accent: '#ec4899', accentInk: '#ffffff' }, // ink that fails
    { primary: '#111111', accent: '#00ff00' },
    { primary: '#0A3D91', accent: '#F2A900', accentSoft: '#333333' }, // a "soft" that is not
  ];

  it.each(palettes)('%o', (pal) => {
    const v = accentVars(pal);
    for (const val of Object.values(v)) expect(val).toMatch(HEX);
    expect(contrastRatio(v['--brand-accent-ink'], v['--brand-accent'])).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(v['--brand-accent-text'], v['--brand-accent-soft'])).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(v['--brand-accent-text'], WHITE)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(v['--brand-accent-strong'], WHITE)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(v['--brand-accent-ui'], WHITE)).toBeGreaterThanOrEqual(3);
    expect(contrastRatio(v['--brand-accent-on-dark'], v['--brand-accent-wash-dark'])).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(v['--brand-accent-on-dark'], DARK_SURFACE)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(v['--brand-accent-ui-on-dark'], DARK_SURFACE)).toBeGreaterThanOrEqual(3);
  });

  it("keeps the tenant's own accent as the raw fill", () => {
    expect(accentVars({ primary: '#0A3D91', accent: '#F2A900' })['--brand-accent']).toBe('#F2A900');
  });

  it('keeps a given ink that passes and replaces one that fails', () => {
    expect(accentVars({ primary: '#000', accent: '#0A3D91', accentInk: '#ffffff' })['--brand-accent-ink']).toBe('#ffffff');
    expect(accentVars({ primary: '#000', accent: '#F2A900', accentInk: '#ffffff' })['--brand-accent-ink']).toBe('#0f172a');
  });
});

describe('CSS variable output', () => {
  const ACCENT_KEYS = [
    '--brand-accent', '--brand-accent-hover', '--brand-accent-soft', '--brand-accent-ink',
    '--brand-accent-mid', '--brand-accent-strong', '--brand-accent-strong-hover', '--brand-accent-stronger',
    '--brand-accent-text', '--brand-accent-ui', '--brand-accent-on-dark', '--brand-accent-ui-on-dark',
    '--brand-accent-wash-dark',
  ];

  it('cssVarsFromPalette paints the full accent family for the sample brand', () => {
    const vars = cssVarsFromPalette({ primary: '#0A3D91', accent: '#F2A900' });
    for (const k of ACCENT_KEYS) expect(vars[k]).toMatch(HEX);
    expect(vars['--brand-primary']).toBe('#0A3D91');
    expect(vars['--brand-accent']).toBe('#F2A900');
    expect(vars['--brand-accent-ink']).toBe('#0f172a'); // white on gold is 2:1
  });

  it('a palette with no accent still paints one — derived from primary, never empty', () => {
    const vars = cssVarsFromPalette({ primary: '#0A3D91' });
    for (const k of ACCENT_KEYS) expect(vars[k]).toMatch(HEX);
    expect(vars['--brand-accent']).toBe(deriveAccentFromPrimary('#0A3D91'));
  });

  it('the vendor default (neutral appearance / no branding row) paints the accent family too', () => {
    const vars = cssVarsFromPalette(brandDefaultPalette({ primary: '#4f46e5', primaryHover: '#4338ca', accent: '#ec4899' }));
    for (const k of ACCENT_KEYS) expect(vars[k]).toMatch(HEX);
  });

  it('the SSR serialiser emits the accent, derived when absent', () => {
    const css = paletteToCssVars({ palette: { primary: '#0A3D91' } });
    expect(css).toMatch(/--brand-accent: #[0-9a-f]{6};/i);
    expect(css).toMatch(/--brand-accent-text: #[0-9a-f]{6};/i);
    expect(paletteToCssVars({ palette: { primary: '#0A3D91', accent: '#F2A900' } })).toContain('--brand-accent: #F2A900;');
  });

  it('never emits an accent into a status token', () => {
    const vars = cssVarsFromPalette({ primary: '#0A3D91', accent: '#F2A900' });
    expect(Object.keys(vars).some((k) => /success|warn|danger|error|emergency/.test(k))).toBe(false);
  });
});

describe('globals.css accent roles', () => {
  // Jest maps *.css imports to a stub, so read the file as text.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const css: string = require('fs').readFileSync(require('path').resolve(__dirname, '../../app/globals.css'), 'utf8');

  it('light mode reads the light-surface derivatives', () => {
    expect(css).toMatch(/--tenant-accent-text:\s*var\(--brand-accent-text\)/);
    expect(css).toMatch(/--tenant-accent-line:\s*var\(--brand-accent-ui\)/);
    expect(css).toMatch(/--tenant-accent-wash:\s*var\(--brand-accent-soft\)/);
  });

  it('dark mode swaps to the dark-surface derivatives', () => {
    const dark = css.match(/\.dark\s*\{\s*--tenant-accent-text[^}]*\}/);
    expect(dark?.[0]).toMatch(/--tenant-accent-text:\s*var\(--brand-accent-on-dark\)/);
    expect(dark?.[0]).toMatch(/--tenant-accent-line:\s*var\(--brand-accent-ui-on-dark\)/);
    expect(dark?.[0]).toMatch(/--tenant-accent-wash:\s*var\(--brand-accent-wash-dark\)/);
  });

  it('focus rings and the second chart series follow the accent', () => {
    expect(css).toMatch(/--ring:\s*var\(--tenant-accent-line\)/);
    expect(css).toMatch(/--chart-2:\s*var\(--brand-accent\)/);
  });
});
