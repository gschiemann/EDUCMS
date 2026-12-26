/**
 * A brand made by hand (colour and/or logo, no website scanned):
 *  - a new customer gets the logo upload and the colour pickers at once;
 *  - the API's `manual://admin` marker is never shown as an address, no
 *    confidence is claimed and no website is blamed;
 *  - saving goes to the hand-made endpoint.
 */
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api-client';
import { useUIStore } from '@/store/ui-store';
import { BrandingWizard } from '../BrandingWizard';

jest.mock('@/lib/api-client', () => ({ apiFetch: jest.fn(async () => null) }));
jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn(), refresh: jest.fn() }) }));

class NoopResizeObserver { observe() {} unobserve() {} disconnect() {} }
(globalThis as unknown as { ResizeObserver?: unknown }).ResizeObserver ??= NoopResizeObserver;

const api = apiFetch as jest.Mock;

const open = (initial?: Record<string, unknown>) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <BrandingWizard mode="authed" vertical="RESTAURANT" initial={initial as never} />
    </QueryClientProvider>,
  );

/** What the settings page builds from a row saved by POST /branding/me/manual. */
const handMade = {
  sourceUrl: 'manual://admin',
  finalUrl: 'manual://admin',
  displayName: 'Harborview Grill',
  tagline: null,
  logos: [],
  favicon: null,
  ogImage: null,
  colors: [],
  palette: { primary: '#0f766e', accent: '#f59e0b' },
  fonts: { heading: null, body: null, all: [] },
  fontsCssUrl: null,
  heroImages: [],
  confidence: { logo: 1, palette: 1, fonts: 1, displayName: 1, overall: 1 },
  warnings: [],
  scrapedAt: '2026-12-26T00:00:00.000Z',
  durationMs: 0,
};

const fileInput = () => document.querySelector('input[type="file"]');

beforeEach(() => {
  api.mockReset();
  api.mockImplementation(async (path: string) =>
    path === '/branding/me' ? null
      : path === '/branding/derive-palette' ? { primary: '#b91c1c', accent: '#f59e0b' } : { branding: {} });
  useUIStore.setState({ user: { id: 'u1', tenantId: 't1', role: 'SCHOOL_ADMIN' } as never });
  localStorage.clear();
});

it('with no brand saved, the logo file field and the colour pickers are there', async () => {
  open();
  await screen.findByLabelText('Your website address');
  expect(fileInput()).not.toBeNull();
  expect(screen.getByLabelText('Primary color', { selector: 'input[type="color"]' })).toBeInTheDocument();
  // Nothing was scanned, so nothing is claimed about a site.
  expect(screen.queryByText(/How sure we are/i)).toBeNull();
  expect(screen.queryByText(/couldn’t get a logo|couldn't get a logo/i)).toBeNull();
});

it('a colour picked with no scan saves as a hand-made brand', async () => {
  open();
  await screen.findByLabelText('Your website address');
  fireEvent.change(screen.getByLabelText('Primary color', { selector: 'input[type="color"]' }), { target: { value: '#b91c1c' } });
  fireEvent.click(screen.getAllByRole('button', { name: /adopt|save/i })[0]);
  await waitFor(() => expect(api.mock.calls.some(([p]) => p === '/branding/me/manual')).toBe(true));
  const [, init] = api.mock.calls.find(([p]) => p === '/branding/me/manual')!;
  expect(JSON.parse(init.body)).toMatchObject({ primaryHex: '#b91c1c' });
  expect(api.mock.calls.some(([p]) => p === '/branding/adopt')).toBe(false);
});

it('a saved hand-made brand shows no marker, no confidence and blames no website', () => {
  const view = open(handMade);
  expect((screen.getByLabelText('Your website address') as HTMLInputElement).value).toBe('');
  expect(view.container.innerHTML).not.toContain('manual://');
  expect(screen.queryByText(/How sure we are/i)).toBeNull();
  expect(view.container.textContent).not.toMatch(/block automatic scans/);
  expect(screen.queryByRole('button', { name: /re-scan/i })).toBeNull();
  expect(fileInput()).not.toBeNull();
});

it('a scanned brand still says how sure we are and where it came from', () => {
  open({ ...handMade, sourceUrl: 'https://harborview.example/', finalUrl: 'https://harborview.example/' });
  expect(screen.getByText(/How sure we are/i)).toBeInTheDocument();
  expect((screen.getByLabelText('Your website address') as HTMLInputElement).value).toBe('https://harborview.example/');
  expect(screen.getByRole('link', { name: 'https://harborview.example/' })).toBeInTheDocument();
});
