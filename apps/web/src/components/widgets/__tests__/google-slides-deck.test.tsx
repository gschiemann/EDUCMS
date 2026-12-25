/**
 * A Google Slides zone, through the real `WidgetPreview` and `TemplateSlide`:
 * what is on the glass for each answer, and when that changes. The rules and
 * their pace: src/lib/__tests__/slides-deck.test.ts; in a browser, with the
 * alert over it: tests/e2e/google-slides-deck.spec.ts.
 */
import { act, cleanup, render, screen } from '@testing-library/react';
import { DEVICE_TOKEN_STORAGE_KEY } from '@/app/player/trustGuards';
import { DECK_HOLD_MS, _forgetDecksForTests } from '@/lib/slides-deck';
import { TemplateSlide } from '@/app/player/TemplateSlide';
import { WidgetPreview } from '../WidgetRenderer';

jest.mock('@/app/player/lazyRenderer', () => ({ LazyPlayerZoneWidget: jest.requireActual('@/app/player/rendererBundle').default }));

const SAVED = 'https://docs.google.com/presentation/d/1AbC/embed?start=true&loop=true&delayms=5000';
const DECK = `${SAVED}&rm=minimal`;
const MIN = 60_000;

const net = { site: {} as Record<string, unknown>, server: true, google: true };
let asked: string[];
const checks = () => asked.filter((u) => u.endsWith('/proxy/site-check')).length;
const realFetch = global.fetch;

beforeEach(() => {
  jest.useFakeTimers();
  _forgetDecksForTests();
  localStorage.setItem(DEVICE_TOKEN_STORAGE_KEY, 'screen-token');
  Object.assign(net, { site: {}, server: true, google: true });
  asked = [];
  global.fetch = (async (url: string) => {
    asked.push(url);
    const up = url.startsWith('https://docs.google.com/') ? net.google : net.server;
    if (!up) throw new TypeError('Failed to fetch');
    return { ok: url.endsWith('/proxy/site-check'), json: async () => ({ status: 200, finalUrl: DECK, embed: 'ok', reason: null, ...net.site }) };
  }) as unknown as typeof fetch;
});
afterEach(() => { cleanup(); jest.useRealTimers(); global.fetch = realFetch; localStorage.clear(); });

const draw = (config: Record<string, unknown>, where: { live: boolean; renderSurface?: 'player' }) =>
  <WidgetPreview widgetType="WEBPAGE" config={{ url: SAVED, staticMode: true, ...config }} width={100} height={100} {...where} />;
const zone = (config: Record<string, unknown> = {}) => draw(config, { live: true, renderSurface: 'player' });
const pass = (ms = 0) => act(async () => { await jest.advanceTimersByTimeAsync(ms); });
const frame = () => document.querySelector('iframe');
/** Counts how often the frame is told to load again. */
function loads(): { count: number } {
  const n = { count: 0 };
  Object.defineProperty(frame()!, 'src', { configurable: true, get: () => DECK, set: (v) => { if (v === DECK) n.count++; } });
  return n;
}
const still = () => frame()?.getAttribute('src')?.startsWith(`http://localhost:8080/api/v1/proxy/web?url=${encodeURIComponent(SAVED)}&v=3`)
  && frame()?.getAttribute('sandbox') === 'allow-scripts allow-popups-to-escape-sandbox';

describe('on a screen', () => {
  it('plays Google\'s own page once the answer is in', async () => {
    render(zone());
    expect(frame()).toBeNull();
    await pass();
    expect(frame()).toHaveAttribute('src', DECK);
    expect(frame()).toHaveAttribute('sandbox', 'allow-scripts allow-same-origin');
    expect(frame()).toHaveAttribute('referrerpolicy', 'no-referrer');
    expect(frame()).toHaveStyle({ pointerEvents: 'none' });
    expect(frame()!.style.zIndex).toBe('');
  });

  it('a deck that is not shared says so, and plays once it is', async () => {
    net.site = { status: 401, embed: 'unreachable', reason: 'http-status' };
    render(zone());
    await pass();
    expect(await screen.findByText('This Google Slides deck can\'t be shown')).toBeInTheDocument();
    expect(screen.getByText(/isn't shared or published/)).toBeInTheDocument();
    expect(frame()).toBeNull();
    net.site = {};
    await pass(15 * MIN);
    expect(frame()).toHaveAttribute('src', DECK);
    expect(screen.queryByText(/can't be shown/)).toBeNull();
  });

  it('a deck Google refuses to frame is the still page of before', async () => {
    net.site = { embed: 'blocked', reason: 'x-frame-options' };
    render(zone());
    await pass();
    expect(still()).toBe(true);
  });

  it('without a network it is the page of before, and the deck when the network is back', async () => {
    Object.assign(net, { server: false, google: false });
    render(zone());
    await pass();
    expect(still()).toBe(true);
    await pass(15 * MIN);
    expect(still()).toBe(true);
    Object.assign(net, { server: true, google: true });
    act(() => { window.dispatchEvent(new Event('online')); });
    await pass();
    expect(frame()).toHaveAttribute('src', DECK);
  });

  it('an edited deck arrives every 5.5 hours; a lost network leaves the one that plays', async () => {
    render(zone());
    await pass();
    const n = loads();
    await pass(DECK_HOLD_MS - MIN);
    expect(n.count).toBe(0);
    expect(checks()).toBe(1);
    await pass(15 * MIN);
    expect(n.count).toBe(1);
    Object.assign(net, { server: false, google: false });
    await pass(12 * 60 * MIN);
    expect(n.count).toBe(1);
    expect(frame()).toHaveAttribute('sandbox', 'allow-scripts allow-same-origin');
    expect(checks()).toBeLessThan(18); // about one an hour
    Object.assign(net, { server: true, google: true });
    await pass(5 * 60 * MIN);
    expect(n.count).toBe(2);
  });

  it('the zone\'s own refresh is kept', async () => {
    render(zone({ refreshIntervalMs: 60_000 }));
    await pass();
    const n = loads();
    await pass(3 * MIN);
    expect(n.count).toBe(3);
    expect(checks()).toBe(1);
    net.google = false;
    await pass(3 * MIN);
    expect(n.count).toBe(3);
  });

  it('a fast refresh does not ask a server in trouble any faster', async () => {
    net.server = false;
    render(zone({ refreshIntervalMs: 5_000 }));
    await pass();
    expect(frame()).toHaveAttribute('src', DECK);
    await pass(9 * MIN);
    expect(checks()).toBe(1);
    await pass(22 * MIN);
    expect(checks()).toBe(3);
  });

  it('in a slide it starts with its turn, and one question serves every turn', async () => {
    const slide = (active: boolean) => (
      <TemplateSlide active={active} screenTimeZone={null} template={{ id: 't', zones: [{ id: 'z', widgetType: 'WEBPAGE', x: 0, y: 0, width: 100, height: 100, defaultConfig: { url: SAVED, staticMode: true } }] }} />
    );
    const { rerender } = render(slide(false));
    await pass();
    expect(frame()).toBeNull();
    expect(checks()).toBe(1);
    for (let turn = 0; turn < 3; turn++) {
      rerender(slide(true));
      expect(frame()).toHaveAttribute('src', DECK);
      await pass(MIN);
      rerender(slide(false));
      expect(frame()).toBeNull();
      await pass(MIN);
    }
    expect(checks()).toBe(1);

    // The network goes while it waits: no frame that cannot load.
    Object.assign(net, { server: false, google: false });
    await pass(DECK_HOLD_MS);
    rerender(slide(true));
    expect(still()).toBe(true);
  });
});

describe('in the editor', () => {
  it('a preview asks each time it opens, and when the operator comes back to it', async () => {
    net.site = { status: 401 };
    render(draw({}, { live: true })).unmount();
    await pass();
    render(draw({}, { live: true }));
    await pass();
    expect(checks()).toBe(2);
    expect(await screen.findByText('This Google Slides deck can\'t be shown')).toBeInTheDocument();
    net.site = {};
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    await pass();
    expect(frame()).toHaveAttribute('src', DECK);
  });

  it('the canvas and thumbnails load nothing, as before', async () => {
    render(draw({}, { live: false }));
    await pass(20 * MIN);
    expect(frame()).toBeNull();
    expect(asked).toEqual([]);
  });
});
