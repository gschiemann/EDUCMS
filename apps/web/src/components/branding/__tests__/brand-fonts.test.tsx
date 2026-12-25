/**
 * Brand fonts on a page: only Google Fonts sheets are loaded, and only the
 * current organisation's (lib/brand-fonts, BrandStyleInjector, BrandingWizard).
 */
import { act, render, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { apiFetch } from '@/lib/api-client';
import { brandFontSheetUrl, setBrandFontSheets } from '@/lib/brand-fonts';
import type { TenantBranding } from '@/lib/branding';
import { useUIStore } from '@/store/ui-store';
import { BrandStyleInjector, pushBrandingPreview } from '../BrandStyleInjector';
import { BrandingWizard } from '../BrandingWizard';

jest.mock('@/lib/api-client', () => ({ apiFetch: jest.fn() }));
jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn(), refresh: jest.fn() }) }));

// jsdom has no ResizeObserver; the wizard's live preview measures itself with one.
class NoopResizeObserver { observe() {} unobserve() {} disconnect() {} }
(globalThis as unknown as { ResizeObserver?: unknown }).ResizeObserver ??= NoopResizeObserver;

const sheet = (family: string) =>
  `https://fonts.googleapis.com/css2?family=${encodeURIComponent(family)}:wght@400;600;700&display=swap`;
const brand = (family: string, url: string = sheet(family)): TenantBranding => ({
  displayName: family,
  palette: { primary: '#14532d' },
  fontHeading: family,
  fontBody: family,
  fontHeadingUrl: url,
  fontBodyUrl: url,
});
const OTHER_SHEET = 'https://styles.example/brand.css';

const sheets = () =>
  Array.from(document.head.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')).map((l) => l.href);
const headingFont = () => document.documentElement.style.getPropertyValue('--brand-font-heading');

/** Answer /branding/me per organisation. */
let rows: Record<string, TenantBranding | null>;
const signInTo = (tenantId: string, extra: Record<string, unknown> = {}) =>
  act(() => useUIStore.setState({ user: { id: 'u1', tenantId, ...extra } as never }));

let client: QueryClient;
const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={client}>{children}</QueryClientProvider>
);

beforeEach(() => {
  localStorage.clear();
  document.head.innerHTML = '';
  document.documentElement.removeAttribute('style');
  rows = {};
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  (apiFetch as jest.Mock).mockImplementation(async (path: string) =>
    path === '/branding/me' ? rows[useUIStore.getState().user?.tenantId ?? ''] ?? null : null);
});
afterEach(() => client.clear());

describe('brandFontSheetUrl', () => {
  it('accepts a Google Fonts stylesheet as it is', () => {
    expect(brandFontSheetUrl(sheet('Open Sans'))).toBe(sheet('Open Sans'));
  });

  it.each([
    ['another host', OTHER_SHEET],
    ['plain http', 'http://fonts.googleapis.com/css2?family=Lato'],
    ['a longer host name', 'https://fonts.googleapis.com.styles.example/css2?family=Lato'],
    ['a host name that only ends the same', 'https://my-fonts.googleapis.com/css2?family=Lato'],
    ['a trailing dot', 'https://fonts.googleapis.com./css2?family=Lato'],
    ['another port', 'https://fonts.googleapis.com:8443/css2?family=Lato'],
    ['the name in the user part', 'https://fonts.googleapis.com@styles.example/css2?family=Lato'],
    ['a user part', 'https://someone@fonts.googleapis.com/css2?family=Lato'],
    ['an address without a scheme', '//fonts.googleapis.com/css2?family=Lato'],
    ['inline text', 'data:text/css,body{}'],
    ['nothing', ''],
    ['no value', null],
    ['an object', { href: sheet('Lato') }],
  ])('refuses %s', (_what, value) => {
    expect(brandFontSheetUrl(value)).toBeNull();
  });
});

describe('setBrandFontSheets', () => {
  it('holds exactly the set asked for and keeps a sheet that is already loaded', () => {
    setBrandFontSheets('dashboard', [sheet('Lato'), sheet('Lato'), OTHER_SHEET, null]);
    expect(sheets()).toEqual([sheet('Lato')]);
    const lato = document.head.querySelector('link');
    setBrandFontSheets('dashboard', [sheet('Oswald'), sheet('Lato')]);
    expect(sheets().sort()).toEqual([sheet('Lato'), sheet('Oswald')].sort());
    expect(document.head.contains(lato)).toBe(true);
    setBrandFontSheets('dashboard', []);
    expect(sheets()).toEqual([]);
  });

  it('leaves the sheets of another owner, and links that are not ours, alone', () => {
    const theirs = document.createElement('link');
    theirs.rel = 'stylesheet';
    theirs.href = 'https://app.example/next.css';
    document.head.appendChild(theirs);
    setBrandFontSheets('dashboard', [sheet('Lato')]);
    setBrandFontSheets('wizard', [sheet('Oswald')]);
    setBrandFontSheets('dashboard', []);
    expect(sheets()).toEqual(['https://app.example/next.css', sheet('Oswald')]);
  });
});

describe('the dashboard', () => {
  it("loads the organisation's fonts", async () => {
    rows.oak = brand('Playfair Display');
    signInTo('oak');
    render(<BrandStyleInjector />, { wrapper });
    await waitFor(() => expect(sheets()).toEqual([sheet('Playfair Display')]));
    expect(headingFont()).toContain('"Playfair Display"');
  });

  it('loads nothing from a stored address on another host, and still names the font', async () => {
    rows.oak = brand('Lato', OTHER_SHEET);
    // The copy kept on this device is held to the same rule.
    localStorage.setItem('edu-cms-branding-cache-v1:oak', JSON.stringify(rows.oak));
    signInTo('oak');
    render(<BrandStyleInjector />, { wrapper });
    await waitFor(() => expect(client.getQueryData(['branding', 'me', 'oak'])).toEqual(rows.oak));
    expect(headingFont()).toContain('"Lato"');
    expect(sheets()).toEqual([]);
  });

  it('swaps the sheet when the user moves to another organisation', async () => {
    rows.oak = brand('Playfair Display');
    rows.elm = brand('Oswald');
    signInTo('oak');
    render(<BrandStyleInjector />, { wrapper });
    await waitFor(() => expect(sheets()).toEqual([sheet('Playfair Display')]));
    signInTo('elm');
    // Gone at once, before the next organisation's brand has arrived.
    expect(sheets()).toEqual([]);
    await waitFor(() => expect(sheets()).toEqual([sheet('Oswald')]));
  });

  it('drops the sheet for an organisation without a brand, and when the dashboard closes', async () => {
    rows.oak = brand('Playfair Display');
    rows.elm = null;
    signInTo('oak');
    const view = render(<BrandStyleInjector />, { wrapper });
    await waitFor(() => expect(sheets()).toEqual([sheet('Playfair Display')]));
    signInTo('elm');
    await waitFor(() => expect(client.getQueryData(['branding', 'me', 'elm'])).toBeNull());
    expect(sheets()).toEqual([]);
    expect(headingFont()).toBe('');
    signInTo('oak');
    await waitFor(() => expect(sheets()).toEqual([sheet('Playfair Display')]));
    view.unmount();
    expect(sheets()).toEqual([]);
    expect(headingFont()).toBe('');
  });

  it("keeps the loaded sheet when only the user's own data changes", async () => {
    rows.oak = brand('Playfair Display');
    signInTo('oak');
    render(<BrandStyleInjector />, { wrapper });
    await waitFor(() => expect(sheets()).toHaveLength(1));
    const link = document.head.querySelector('link[rel="stylesheet"]');
    signInTo('oak', { firstName: 'Pat' });
    expect(document.head.querySelector('link[rel="stylesheet"]')).toBe(link);
    expect(headingFont()).toContain('"Playfair Display"');
  });

  it('follows a brand adopted while the page is open', async () => {
    rows.oak = brand('Playfair Display');
    signInTo('oak');
    render(<BrandStyleInjector />, { wrapper });
    await waitFor(() => expect(sheets()).toEqual([sheet('Playfair Display')]));
    act(() => pushBrandingPreview(brand('Poppins')));
    expect(sheets()).toEqual([sheet('Poppins')]);
  });
});

describe('the wizard preview', () => {
  /** What Settings > Brand hands the wizard for a stored row. */
  const initial = (fontsCssUrl: string | null) => ({
    sourceUrl: 'https://school.example', finalUrl: 'https://school.example', displayName: 'Oak', tagline: '',
    logos: [], favicon: null, ogImage: null, colors: [], palette: { primary: '#14532d' },
    fonts: { heading: { family: 'Lato', googleFont: 'Lato', score: 1 }, body: null, all: [] },
    fontsCssUrl, heroImages: [], warnings: [], scrapedAt: '2026-01-01T00:00:00.000Z', durationMs: 0,
    confidence: { logo: 1, palette: 1, fonts: 1, displayName: 1, overall: 1 },
  }) as never;

  it("shows the scanned site's fonts, and takes them away with the wizard", () => {
    signInTo('oak');
    const view = render(<BrandingWizard mode="authed" initial={initial(sheet('Lato'))} />, { wrapper });
    expect(sheets()).toEqual([sheet('Lato')]);
    view.unmount();
    expect(sheets()).toEqual([]);
  });

  it('loads nothing from an address on another host', () => {
    signInTo('oak');
    render(<BrandingWizard mode="authed" initial={initial(OTHER_SHEET)} />, { wrapper });
    expect(sheets()).toEqual([]);
  });
});
