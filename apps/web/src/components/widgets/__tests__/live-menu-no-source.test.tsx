/**
 * What a real screen shows for each answer to its menu request.
 *
 *   no point-of-sale source  -> the items the operator typed stay
 *   a source with items      -> the live items
 *   a request that fails     -> the last good list, or the typed items at boot
 *
 * All five native menu widgets are driven through the real hook and the real
 * device fetch; only the network is replaced.
 */
import type { ComponentType } from 'react';
import { act, render } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const apiFetch = jest.fn();
jest.mock('@/lib/api-client', () => ({
  ...jest.requireActual('@/lib/api-client'),
  apiFetch: (...a: unknown[]) => apiFetch(...a),
}));

import { MENU_NO_SOURCE_RETRY_MS, MENU_POLL_INTERVAL_MS } from '@/lib/menu/device-menu';
import { MenuBoardWidget } from '../restaurant/MenuBoardWidget';
import { ComboCarouselWidget } from '../restaurant/ComboCarouselWidget';
import { SpecialsCalloutWidget } from '../restaurant/SpecialsCalloutWidget';
import { CocktailMenuWidget } from '../bar/CocktailMenuWidget';
import { TapListWidget } from '../bar/TapListWidget';
import { WidgetPreview } from '../WidgetRenderer';

class FakeResizeObserver { observe() {} unobserve() {} disconnect() {} }
(global as unknown as { ResizeObserver: unknown }).ResizeObserver =
  (global as unknown as { ResizeObserver?: unknown }).ResizeObserver ?? FakeResizeObserver;

const TYPED = 'Typed by hand';
const LIVE = 'Live from the till';
type Props = { config?: Record<string, unknown>; live?: boolean };
const WIDGETS: Array<[string, ComponentType<Props>, Record<string, unknown>]> = [
  ['MenuBoardWidget', MenuBoardWidget as ComponentType<Props>, { items: [{ name: TYPED, price: '$1.00' }] }],
  ['ComboCarouselWidget', ComboCarouselWidget as ComponentType<Props>, { combos: [{ name: TYPED, price: '$1.00' }] }],
  ['SpecialsCalloutWidget', SpecialsCalloutWidget as ComponentType<Props>, { itemName: TYPED, price: '$1.00' }],
  ['CocktailMenuWidget', CocktailMenuWidget as ComponentType<Props>, { cocktails: [{ name: TYPED, price: '$1.00' }] }],
  ['TapListWidget', TapListWidget as ComponentType<Props>, { taps: [{ name: TYPED, price: '$1.00' }] }],
];

const realFetch = global.fetch;
const fetchMock = jest.fn();
const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body });
const noSource = ok({ sourceConfigured: false, items: [] });
const liveMenu = ok({ sourceConfigured: true, items: [{ name: LIVE, priceCents: 500 }] });
const emptyMenu = ok({ sourceConfigured: true, items: [] });
const wait = (ms: number) => act(async () => { await jest.advanceTimersByTimeAsync(ms); });

beforeEach(() => {
  jest.useFakeTimers();
  fetchMock.mockReset();
  apiFetch.mockReset();
  global.fetch = fetchMock as unknown as typeof fetch;
  localStorage.setItem('edu_device_token', 'tok_test');
  localStorage.setItem('edu_manifest_cache_v1', JSON.stringify({ m: { screenId: 'scr_test' } }));
  window.history.pushState({}, '', '/player');
});
afterEach(() => {
  jest.useRealTimers();
  global.fetch = realFetch;
  localStorage.clear();
  window.history.pushState({}, '', '/');
});

describe.each(WIDGETS)('%s on a screen', (_name, Widget, typed) => {
  const show = async () => {
    const view = render(<Widget config={{ ...typed, posSync: true }} live />);
    await wait(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    return view.container;
  };

  it('no source: the typed items stay', async () => {
    fetchMock.mockResolvedValue(noSource);
    const glass = await show();
    expect(glass).toHaveTextContent(TYPED);
  });

  it('a source with items: the live items replace the typed ones', async () => {
    fetchMock.mockResolvedValue(liveMenu);
    const glass = await show();
    expect(glass).toHaveTextContent(LIVE);
    expect(glass).not.toHaveTextContent(TYPED);
  });

  it.each([
    ['the network', () => fetchMock.mockRejectedValue(new Error('offline'))],
    ['a 401', () => fetchMock.mockResolvedValue({ ok: false, status: 401 })],
    ['a 404', () => fetchMock.mockResolvedValue({ ok: false, status: 404 })],
    ['a 503', () => fetchMock.mockResolvedValue({ ok: false, status: 503 })],
  ])('%s fails: typed items at boot, the last good list after a load', async (_what, fail) => {
    fail();
    const boot = render(<Widget config={{ ...typed, posSync: true }} live />);
    await wait(0);
    expect(boot.container).toHaveTextContent(TYPED);
    boot.unmount();

    fetchMock.mockReset();
    fetchMock.mockResolvedValue(liveMenu);
    const glass = await show();
    fail();
    await wait(MENU_POLL_INTERVAL_MS * 3);
    expect(fetchMock.mock.calls.length).toBeGreaterThan(2);
    expect(glass).toHaveTextContent(LIVE);
  });

  it('a source that is taken away gives the typed items back', async () => {
    fetchMock.mockResolvedValueOnce(liveMenu).mockResolvedValue(noSource);
    const glass = await show();
    await wait(MENU_POLL_INTERVAL_MS);
    expect(glass).toHaveTextContent(TYPED);
    expect(glass).not.toHaveTextContent(LIVE);
  });
});

it('an empty section of a connected source clears the menu board, typed items included', async () => {
  fetchMock.mockResolvedValue(emptyMenu);
  const { container } = render(<MenuBoardWidget config={{ posSync: true, items: [{ name: TYPED, price: '$1.00' }] }} live />);
  await wait(0);
  expect(container).not.toHaveTextContent(TYPED);
});

it('a failure after "no source" does not make the screen ask sooner', async () => {
  fetchMock.mockResolvedValueOnce(noSource).mockRejectedValue(new Error('offline'));
  render(<MenuBoardWidget config={{ posSync: true, items: [{ name: TYPED, price: '$1.00' }] }} live />);
  await wait(0);
  await wait(MENU_NO_SOURCE_RETRY_MS);
  expect(fetchMock).toHaveBeenCalledTimes(2);
  await wait(MENU_NO_SOURCE_RETRY_MS - 1000);
  expect(fetchMock).toHaveBeenCalledTimes(2);
  await wait(1000);
  expect(fetchMock).toHaveBeenCalledTimes(3);
});

/** The sixth caller: a packaged or AI board, which is sent its menu by message. */
describe('an HTML menu board on a screen', () => {
  const menusPosted = async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { container } = render(
      <QueryClientProvider client={client}>
        <WidgetPreview widgetType="EXTERNAL_HTML" config={{ url: '/templates/signage/menus-pos/01-fullservice-menu.html', posSync: true }} width={100} height={100} live />
      </QueryClientProvider>,
    );
    const frame = container.querySelector('iframe') as HTMLIFrameElement;
    const messages: Array<{ menu?: { items: unknown[] } }> = [];
    (frame.contentWindow as unknown as { postMessage: (d: unknown) => void }).postMessage = (d) => { messages.push(d as { menu?: { items: unknown[] } }); };
    await wait(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    act(() => { frame.dispatchEvent(new Event('load')); });
    return messages.filter((m) => m.menu).map((m) => m.menu!.items);
  };

  it('no source: the board is sent no menu and keeps its own text', async () => {
    fetchMock.mockResolvedValue(noSource);
    expect(await menusPosted()).toEqual([]);
  });

  it('a connected source: items are sent, and so is an empty menu', async () => {
    fetchMock.mockResolvedValue(liveMenu);
    expect((await menusPosted()).pop()).toHaveLength(1);
    fetchMock.mockReset();
    fetchMock.mockResolvedValue(emptyMenu);
    expect((await menusPosted()).pop()).toEqual([]);
  });
});
