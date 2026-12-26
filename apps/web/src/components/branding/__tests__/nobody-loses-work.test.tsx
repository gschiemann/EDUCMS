/**
 * The brand editor never replaces work without being asked:
 *  - it starts from the saved brand (and waits until it is known), and a save
 *    sends only what the person changed;
 *  - a scan that answers late keeps what was picked by hand;
 *  - Adopt saves the colours on the screen, not the ones of a moment before;
 *  - a failed scan keeps the draft of the one before.
 */
import { act, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api-client';
import { useUIStore } from '@/store/ui-store';
import { BrandingWizard } from '../BrandingWizard';

jest.mock('@/lib/api-client', () => ({ apiFetch: jest.fn() }));
jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn(), refresh: jest.fn() }) }));

class NoopResizeObserver { observe() {} unobserve() {} disconnect() {} }
(globalThis as unknown as { ResizeObserver?: unknown }).ResizeObserver ??= NoopResizeObserver;

const api = apiFetch as jest.Mock;
const PNG = new File([new Uint8Array([137, 80, 78, 71])], 'logo.png', { type: 'image/png' });

const saved = {
  displayName: 'Harborview Grill', tagline: 'By the water', logoUrl: 'https://cdn.example/old.png',
  palette: { primary: '#0f766e', accent: '#f59e0b', logoBackground: 'white' },
  sourceUrl: 'manual://admin', scrapedAt: '2026-12-26T00:00:00.000Z',
};
const scan = (name: string, primary: string) => ({
  sourceUrl: 'https://harborview.example/', finalUrl: 'https://harborview.example/', displayName: name, tagline: null,
  logos: [], favicon: null, ogImage: null, colors: [], palette: { primary, accent: '#111111' },
  fonts: { heading: null, body: null, all: [] }, fontsCssUrl: null, heroImages: [],
  confidence: { logo: 1, palette: 1, fonts: 1, displayName: 1, overall: 1 }, warnings: [],
  scrapedAt: '2026-12-26T00:00:00.000Z', durationMs: 10, logoBackground: 'dark',
});

type Handler = (body: Record<string, string>) => unknown;
let routes: Record<string, Handler>;
beforeEach(() => {
  localStorage.clear();
  useUIStore.setState({ user: { id: 'u1', tenantId: 't1', role: 'SCHOOL_ADMIN' } as never });
  routes = {
    '/branding/me': () => saved,
    '/branding/derive-palette': (b) => ({ primary: b.primaryHex, accent: b.accentHex }),
    '/branding/me/manual': () => ({ ok: true, branding: saved }),
    '/branding/adopt': () => ({ ok: true, branding: saved }),
  };
  api.mockReset();
  api.mockImplementation(async (path: string, init?: { body?: string }) =>
    routes[path]?.(init?.body ? JSON.parse(init.body) : {}) ?? null);
});

const open = (props: Record<string, unknown> = {}) =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, retryDelay: 1 } } })}>
      <BrandingWizard mode="authed" vertical="RESTAURANT" {...props} />
    </QueryClientProvider>,
  );
const primaryPicker = () => screen.getByLabelText('Primary color', { selector: 'input[type="color"]' }) as HTMLInputElement;
const adoptButton = () => screen.getAllByRole('button', { name: /adopt/i })[0];
const sent = (path: string) => api.mock.calls.filter(([p]) => p === path).map(([, i]) => JSON.parse(i.body));
const upload = async () => {
  fireEvent.change(document.querySelector('input[type="file"]')!, { target: { files: [PNG] } });
  await screen.findByAltText('Your logo');
};
const scanFor = (address: string) => {
  fireEvent.change(screen.getByLabelText('Your website address'), { target: { value: address } });
  fireEvent.submit(screen.getByLabelText('Your website address').closest('form')!);
};

describe('the editor starts from the saved brand', () => {
  it('a new logo alone leaves the name, tagline and colours as they are', async () => {
    open();
    await waitFor(() => expect(screen.getByDisplayValue('Harborview Grill')).toBeInTheDocument());
    expect(primaryPicker().value).toBe('#0f766e');
    await upload();
    fireEvent.click(adoptButton());
    await waitFor(() => expect(sent('/branding/me/manual')).toHaveLength(1));
    const body = sent('/branding/me/manual')[0];
    expect(body).toMatchObject({ primaryHex: '#0f766e', accentHex: '#f59e0b', logoBackground: 'white' });
    expect(body.logoDataUrl).toContain('data:image/png;base64,');
    expect(body).not.toHaveProperty('displayName');
    expect(body).not.toHaveProperty('tagline');
    expect(sent('/branding/adopt')).toHaveLength(0);
  });

  it('shows no editor until the saved brand is known, and offers to try again', async () => {
    let fail = true;
    routes['/branding/me'] = () => { if (fail) throw new Error('down'); return saved; };
    open();
    expect(screen.queryByRole('button', { name: /adopt/i })).toBeNull();
    // The read is retried a few times before it counts as failed.
    const retry = await screen.findByRole('button', { name: 'Try again' }, { timeout: 10_000 });
    expect(document.querySelector('input[type="file"]')).toBeNull();
    fail = false;
    fireEvent.click(retry);
    await waitFor(() => expect(screen.getByDisplayValue('Harborview Grill')).toBeInTheDocument());
  }, 20_000);

  it('Adopt with nothing changed saves nothing and still moves on', async () => {
    const onAdopted = jest.fn();
    open({ onAdopted });
    await waitFor(() => expect(screen.getByDisplayValue('Harborview Grill')).toBeInTheDocument());
    fireEvent.click(adoptButton());
    await waitFor(() => expect(onAdopted).toHaveBeenCalled());
    expect(sent('/branding/me/manual')).toHaveLength(0);
    expect(sent('/branding/adopt')).toHaveLength(0);
  });
});

describe('a mark remembered from an earlier scan', () => {
  it('is not saved onto a brand without a logo until somebody picks it', async () => {
    routes['/branding/me'] = () => ({ ...saved, logoUrl: null });
    localStorage.setItem('edu-cms-branding-scan-cache-v1:t1', JSON.stringify({
      ...scan('Old scan', '#2222ff'), logos: [{ url: 'https://cdn.example/candidate.png', kind: 'icon', score: 9 }],
    }));
    open();
    await waitFor(() => expect(screen.getByDisplayValue('Harborview Grill')).toBeInTheDocument());
    fireEvent.change(primaryPicker(), { target: { value: '#b91c1c' } });
    fireEvent.click(adoptButton());
    await waitFor(() => expect(sent('/branding/me/manual')).toHaveLength(1));
    expect(sent('/branding/me/manual')[0]).not.toHaveProperty('logoUrl');
    expect(sent('/branding/adopt')).toHaveLength(0);
  });
});

describe('a scan that answers late', () => {
  it('keeps the colour and the logo background picked meanwhile', async () => {
    routes['/branding/me'] = () => null;
    let answer!: (v: unknown) => void;
    routes['/branding/scrape'] = () => new Promise((r) => { answer = r; });
    open();
    await screen.findByLabelText('Your website address');
    scanFor('harborview.example');
    fireEvent.change(primaryPicker(), { target: { value: '#b91c1c' } });
    await upload();
    fireEvent.click(screen.getByRole('button', { name: /Dark/ }));
    fireEvent.click(screen.getByRole('button', { name: /White/ }));
    await act(async () => { answer(scan('Scanned name', '#2222ff')); });
    expect(primaryPicker().value).toBe('#b91c1c');
    fireEvent.click(adoptButton());
    await waitFor(() => expect(sent('/branding/adopt')).toHaveLength(1));
    expect(sent('/branding/adopt')[0].palette).toMatchObject({ primary: '#b91c1c', accent: '#111111', logoBackground: 'white' });
  });
});

describe('Adopt saves what is on the screen', () => {
  const scanned = { ...scan('Harborview', '#2222ff') };

  it('a colour changed a moment ago is the one saved', async () => {
    open({ initial: scanned });
    fireEvent.change(primaryPicker(), { target: { value: '#b91c1c' } });
    fireEvent.click(adoptButton()); // before the 120 ms wait is over
    await waitFor(() => expect(sent('/branding/me/manual').concat(sent('/branding/adopt'))).toHaveLength(1));
    const body = sent('/branding/me/manual')[0] ?? sent('/branding/adopt')[0];
    expect(body.primaryHex ?? (body as never as { palette: { primary: string } }).palette.primary).toBe('#b91c1c');
  });

  it('after a scan, an older colour answer that comes late is ignored', async () => {
    routes['/branding/me'] = () => null;
    routes['/branding/scrape'] = () => scanned;
    const waiting: Array<() => void> = [];
    routes['/branding/derive-palette'] = (b) => new Promise((r) => waiting.push(() => r({ primary: b.primaryHex, accent: b.accentHex })));
    open();
    await screen.findByLabelText('Your website address');
    scanFor('harborview.example');
    await waitFor(() => expect(primaryPicker().value).toBe('#2222ff'));
    fireEvent.change(primaryPicker(), { target: { value: '#b91c1c' } });
    await waitFor(() => expect(waiting).toHaveLength(1));
    fireEvent.change(primaryPicker(), { target: { value: '#15803d' } });
    await waitFor(() => expect(waiting).toHaveLength(2));
    await act(async () => { waiting[1](); });
    await act(async () => { waiting[0](); });
    fireEvent.click(adoptButton());
    await waitFor(() => expect(sent('/branding/adopt')).toHaveLength(1));
    expect(sent('/branding/adopt')[0]).toMatchObject({ palette: { primary: '#15803d' } });
  });

  it('says so when the colours cannot be worked out, and saves nothing', async () => {
    routes['/branding/me'] = () => null;
    routes['/branding/scrape'] = () => scanned;
    routes['/branding/derive-palette'] = () => { throw new Error('down'); };
    open();
    await screen.findByLabelText('Your website address');
    scanFor('harborview.example');
    await waitFor(() => expect(primaryPicker().value).toBe('#2222ff'));
    fireEvent.change(primaryPicker(), { target: { value: '#b91c1c' } });
    fireEvent.click(adoptButton());
    expect(await screen.findByText(/could not work out the colors/i)).toBeInTheDocument();
    expect(sent('/branding/adopt')).toHaveLength(0);
  });
});

describe('a second scan that fails', () => {
  it('keeps the first draft and names the address that failed', async () => {
    routes['/branding/me'] = () => null;
    routes['/branding/scrape'] = (b) => {
      if (b.url.includes('broken')) throw new Error('The site refused.');
      return scan('First scan', '#2222ff');
    };
    open();
    await screen.findByLabelText('Your website address');
    scanFor('harborview.example');
    await waitFor(() => expect(primaryPicker().value).toBe('#2222ff'));
    scanFor('broken.example');
    expect(await screen.findByText(/could not scan https:\/\/broken\.example/i)).toBeInTheDocument();
    expect(screen.getByDisplayValue('First scan')).toBeInTheDocument();
    expect(primaryPicker().value).toBe('#2222ff');
    fireEvent.click(adoptButton());
    await waitFor(() => expect(sent('/branding/adopt')).toHaveLength(1));
    expect(sent('/branding/adopt')[0]).toMatchObject({ sourceUrl: 'https://harborview.example/', displayName: 'First scan' });
  });
});
