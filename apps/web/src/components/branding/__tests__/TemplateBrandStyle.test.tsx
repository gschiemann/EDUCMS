/**
 * What the dashboard draws of a TEMPLATE takes the brand a screen draws it in,
 * whatever the dashboard itself wears. In a browser, against the built
 * stylesheet: tests/e2e/template-brand-colours.spec.ts.
 */
import { render } from '@testing-library/react';
import { cssVarsFromPalette } from '@/lib/branding';

let data: unknown;
let tenantId: string | undefined;
jest.mock('@/hooks/use-api', () => ({ useTenantBranding: () => ({ data }) }));
jest.mock('@/lib/store', () => ({ useAppStore: (pick: (s: unknown) => unknown) => pick({ user: tenantId ? { tenantId } : null }) }));

import { TemplateBrandStyle } from '../TemplateBrandStyle';

const ORG = { primary: '#0b6e4f', accent: '#f2a900' };
const OWN = { primary: '#c2185b', accent: '#00897b' };
const rule = (brandKit?: unknown) => render(<TemplateBrandStyle brandKit={brandKit} />).container.querySelector('style')?.textContent ?? null;
const remember = (id: string, branding: unknown) => localStorage.setItem(`edu-cms-branding-cache-v1:${id}`, JSON.stringify(branding));

beforeEach(() => { localStorage.clear(); tenantId = 'org-a'; data = undefined; });

describe('the colours the dashboard draws templates in', () => {
  it.each(['branded', 'neutral', null])('are the organisation\'s in the %s appearance, and win over the stylesheet\'s defaults', (appearanceMode) => {
    data = { palette: ORG, appearanceMode };
    const css = rule()!;
    expect(css.startsWith('[data-template-brand] {')).toBe(true);
    for (const [k, v] of Object.entries(cssVarsFromPalette(ORG))) expect(css).toContain(`${k}: ${v} !important;`);
    expect(css.split(';').filter((d) => d.includes(': ') && !d.includes('!important'))).toEqual([]);
  });

  it('are the template\'s own when it has a brand, with or without one for the organisation', () => {
    data = { palette: ORG };
    expect(rule({ palette: OWN })).toContain('--brand-primary: #c2185b !important;');
    data = null;
    expect(rule({ palette: OWN })).toContain('--brand-primary: #c2185b !important;');
  });

  it('are the organisation\'s as they are now when the template holds a copy of them', () => {
    data = { palette: ORG };
    expect(rule({ palette: { primary: '#5d4037' }, inheritedFrom: 'tenant-branding' })).toContain('--brand-primary: #0b6e4f !important;');
  });

  it.each([null, {}, { palette: null }, { palette: { accent: '#f2a900' } }])('no brand, no rule: %j', (none) => {
    remember('org-a', { palette: ORG }); // the answer wins over what this browser remembers
    data = none;
    expect(rule()).toBeNull();
  });

  it('until the answer is here: this organisation\'s last known colours, never another\'s', () => {
    remember('org-b', { palette: { primary: '#b3261e' } });
    expect(rule()).toBeNull();
    remember('org-a', { palette: ORG });
    expect(rule()).toContain('--brand-primary: #0b6e4f !important;');
    tenantId = undefined;
    expect(rule()).toBeNull();
  });

  it('a stored copy that cannot be read is no brand', () => {
    localStorage.setItem('edu-cms-branding-cache-v1:org-a', '{not json');
    expect(rule()).toBeNull();
  });
});
