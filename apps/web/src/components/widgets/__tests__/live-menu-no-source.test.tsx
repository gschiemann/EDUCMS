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
import { RenderSurfaceProvider } from '../render-surface';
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

/** What must stay on the glass when the widget's section holds nothing. */
const FRAME: Record<string, { config: Record<string, unknown>; stays: string }> = {
  MenuBoardWidget: { config: { title: 'Lunch at the pier' }, stays: 'Lunch at the pier' },
  ComboCarouselWidget: { config: { title: 'Lunch at the pier' }, stays: 'Lunch at the pier' },
  SpecialsCalloutWidget: { config: { headline: 'Lunch at the pier' }, stays: 'Lunch at the pier' },
  CocktailMenuWidget: { config: { title: 'Lunch at the pier' }, stays: 'Lunch at the pier' },
  TapListWidget: { config: { title: 'Lunch at the pier' }, stays: 'Lunch at the pier' },
};
it.each(WIDGETS)('%s: an empty section keeps the frame and title, and no item, typed or live', async (name, Widget, typed) => {
  fetchMock.mockResolvedValueOnce(emptyMenu).mockResolvedValueOnce(liveMenu).mockResolvedValue(emptyMenu);
  const { container } = render(
    <RenderSurfaceProvider surface="player">
      <Widget config={{ ...typed, ...FRAME[name].config, posSync: true }} live />
    </RenderSurfaceProvider>,
  );
  const onlyTheFrame = () => {
    expect(container).toHaveTextContent(FRAME[name].stays);
    expect(container).not.toHaveTextContent(TYPED);
    expect(container).not.toHaveTextContent(LIVE);
    expect(container.textContent).not.toMatch(/\$\d/);
  };
  await wait(0);
  onlyTheFrame();
  await wait(MENU_POLL_INTERVAL_MS);
  expect(container).toHaveTextContent(LIVE);
  await wait(MENU_POLL_INTERVAL_MS);
  onlyTheFrame();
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

  it('says it is ready before its pictures load: the menu is sent then, too', async () => {
    fetchMock.mockResolvedValue(liveMenu);
    const { frame, posted } = await board();
    posted.length = 0;
    act(() => { window.dispatchEvent(new MessageEvent('message', { data: { type: 'educms-ready' }, source: window })); });
    expect(posted).toEqual([]);
    act(() => { window.dispatchEvent(new MessageEvent('message', { data: { type: 'educms-ready' }, source: frame.contentWindow })); });
    expect(posted.filter((m) => m.menu)).toHaveLength(1);
  });

  /** The board writes live values over its own text; only a reload undoes that. */
  const BOARD = '/templates/signage/menus-pos/01-fullservice-menu.html';
  const OYSTERS = { name: 'Carolina oysters', priceCents: 2688 };
  const SLAW = { name: 'Harbor Slaw', priceCents: 415 };
  const menuOf = (...items: unknown[]) => ok({ sourceConfigured: true, items });
  const board = async (config: Record<string, unknown> = {}) => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { container, unmount } = render(
      <QueryClientProvider client={client}>
        <WidgetPreview widgetType="EXTERNAL_HTML" config={{ url: BOARD, posSync: true, ...config }} width={100} height={100} live />
      </QueryClientProvider>,
    );
    const frame = container.querySelector('iframe') as HTMLIFrameElement;
    const posted: Array<{ menu?: { items: unknown[] } }> = [];
    // Again after a reload: the frame has a new window then.
    const listen = () => { (frame.contentWindow as unknown as { postMessage: (d: unknown) => void }).postMessage = (d) => { posted.push(d as { menu?: { items: unknown[] } }); }; };
    listen();
    const address = frame.getAttribute('src');
    const setAttribute = jest.spyOn(frame, 'setAttribute');
    const reloads = () => {
      expect(container.querySelector('iframe')).toBe(frame);
      const calls = setAttribute.mock.calls.filter(([n]) => n === 'src');
      calls.forEach(([, v]) => expect(v).toBe(address));
      return calls.length;
    };
    await wait(0);
    expect(reloads()).toBe(0);
    return { frame, posted, listen, reloads, unmount };
  };
  /** One menu answer per poll, the last one standing; the board's own page answers apart. */
  const answers = (menus: unknown[], page: () => unknown = () => ({ ok: true, status: 200 })) => {
    const asked = { menu: 0, page: 0 };
    fetchMock.mockImplementation(async (url: string) => {
      const isPage = String(url).startsWith('/templates/');
      const answer = isPage ? page() : menus[Math.min(asked.menu, menus.length - 1)];
      asked[isPage ? 'page' : 'menu'] += 1;
      if (answer instanceof Error) throw answer;
      return answer;
    });
    return asked;
  };

  it.each([
    ['the source is taken away', noSource],
    ['an item leaves while another source remains', menuOf(SLAW)],
    ['the menu is empty', emptyMenu],
    ['an item is renamed', menuOf({ ...OYSTERS, name: 'Raw oysters' }, SLAW)],
  ])('%s: the board loads again within one poll, once, with its own text', async (_what, second) => {
    const asked = answers([menuOf(OYSTERS, SLAW), second]);
    const { reloads } = await board();
    await wait(MENU_POLL_INTERVAL_MS);
    expect(reloads()).toBe(1);
    await wait(10 * MENU_POLL_INTERVAL_MS);
    expect(reloads()).toBe(1);
    expect(asked.page).toBe(1);
  });

  it.each([
    ['the request fails', new Error('offline')],
    ['the API answers 503', { ok: false, status: 503 }],
    ['a price changes and an item sells out', menuOf({ ...OYSTERS, priceCents: 2200 }, { ...SLAW, available: false })],
    ['an item is added', menuOf(OYSTERS, SLAW, { name: 'Ribs', priceCents: 1 })],
  ])('%s: nothing is loaded again', async (_what, second) => {
    const asked = answers([menuOf(OYSTERS, SLAW), second]);
    const { reloads } = await board();
    await wait(10 * MENU_POLL_INTERVAL_MS);
    expect(reloads()).toBe(0);
    expect(asked.page).toBe(0);
  });

  it('after a reload only what is still live is sent', async () => {
    answers([menuOf(OYSTERS, SLAW), menuOf(SLAW)]);
    const { frame, posted, listen, reloads } = await board();
    await wait(MENU_POLL_INTERVAL_MS);
    expect(reloads()).toBe(1);
    posted.length = 0;
    listen();
    act(() => { frame.dispatchEvent(new Event('load')); });
    expect(posted.filter((m) => m.menu).map((m) => (m.menu!.items as Array<{ name: string }>).map((x) => x.name))).toEqual([['Harbor Slaw']]);
  });

  it('an item that comes and goes loads the board again at most once a minute', async () => {
    const both = menuOf(OYSTERS, SLAW);
    const one = menuOf(SLAW);
    // Polls at 0, 30, 60 ... seconds: here, gone, here, gone, gone.
    answers([both, one, both, one, one]);
    const { reloads } = await board();
    await wait(30_000);
    expect(reloads()).toBe(1);
    await wait(30_000); // back at 60 s
    await wait(29_000);
    expect(reloads()).toBe(1);
    await wait(2_000); // 91 s: gone again at 90 s, a minute after the first
    expect(reloads()).toBe(2);
    await wait(300_000);
    expect(reloads()).toBe(2);
  });

  it('a second item that leaves inside the minute waits its turn, and is not forgotten', async () => {
    const third = { name: 'Ribs', priceCents: 1 };
    answers([menuOf(OYSTERS, SLAW, third), menuOf(SLAW, third), noSource]);
    const { reloads } = await board();
    await wait(30_000);
    expect(reloads()).toBe(1);
    await wait(30_000); // the source is gone at 60 s
    expect(reloads()).toBe(1);
    await wait(29_000);
    expect(reloads()).toBe(1);
    await wait(2_000);
    expect(reloads()).toBe(2);
  });

  it('the board page does not answer: the glass is left alone and asked again a minute later', async () => {
    let there: unknown = new Error('offline');
    const asked = answers([menuOf(OYSTERS, SLAW), menuOf(SLAW)], () => there);
    const { reloads } = await board();
    await wait(MENU_POLL_INTERVAL_MS);
    expect(reloads()).toBe(0);
    await wait(59_000);
    expect(asked.page).toBe(1);
    there = { ok: true, status: 200 };
    await wait(2_000);
    expect(reloads()).toBe(1);
    expect(asked.page).toBe(2);
  });

  it('a page that never answers is asked at 0, 1, 3, 7, 15 and 30 minutes; one that answers puts the wait back', async () => {
    const minute = 60_000;
    let menu: unknown = menuOf(OYSTERS, SLAW);
    let there = false;
    const asks: number[] = [];
    fetchMock.mockImplementation(async (url: string) => {
      if (!String(url).startsWith('/templates/')) return menu;
      asks.push(Date.now());
      if (!there) throw new Error('offline');
      return { ok: true, status: 200 };
    });
    const { reloads } = await board();
    menu = menuOf(SLAW);
    await wait(MENU_POLL_INTERVAL_MS); // the oysters are gone: the first ask
    const minutes = () => asks.map((at) => (at - asks[0]) / minute);
    for (let i = 0; i < 44 * 2; i++) await wait(minute / 2);
    expect(minutes().map(Math.round)).toEqual([0, 1, 3, 7, 15, 30]);
    expect(reloads()).toBe(0);

    there = true;
    for (let i = 0; i < 4; i++) await wait(minute / 2); // the ask at 45 minutes
    expect(minutes().map(Math.round)).toEqual([0, 1, 3, 7, 15, 30, 45]);
    expect(reloads()).toBe(1);

    there = false;
    menu = emptyMenu;
    for (let i = 0; i < 6; i++) await wait(minute / 2);
    // Asked within a poll of the loss, a minute after the last ask; then again a minute later.
    expect(asks).toHaveLength(9);
    expect(Math.round((asks[8] - asks[7]) / 1000)).toBe(60);
    expect(reloads()).toBe(1);
  });

  it('an item that comes back ends a long wait: the next loss is asked for at once, then a minute later', async () => {
    let menu: unknown = menuOf(OYSTERS, SLAW);
    const asks: number[] = [];
    fetchMock.mockImplementation(async (url: string) => {
      if (!String(url).startsWith('/templates/')) return menu;
      asks.push(Date.now());
      throw new Error('offline');
    });
    const { reloads } = await board();
    menu = menuOf(SLAW);
    for (let i = 0; i < 20; i++) await wait(30_000); // asked at 0, 1, 3 and 7 minutes; next at 15
    expect(asks).toHaveLength(4);
    menu = menuOf(OYSTERS, SLAW);
    await wait(30_000);
    menu = menuOf(SLAW);
    await wait(30_000);
    expect(asks).toHaveLength(5);
    await wait(30_000);
    await wait(30_000);
    expect(asks).toHaveLength(6);
    expect(Math.round((asks[5] - asks[4]) / 1000)).toBe(60);
    expect(reloads()).toBe(0);
  });

  it('a removed board asks for nothing more', async () => {
    const asked = answers([menuOf(OYSTERS), menuOf(SLAW), noSource]);
    const { unmount } = await board();
    await wait(30_000);
    await wait(30_000); // a second reload is waiting its turn
    unmount();
    const before = { ...asked };
    await wait(300_000);
    expect(asked).toEqual(before);
  });

  it('a Super Taco wall draws an empty menu itself: only a lost source loads it again', async () => {
    const url = '/templates/signage/qsr/25-super-taco-tacos.html';
    answers([menuOf(OYSTERS), menuOf(SLAW), emptyMenu]);
    const kept = await board({ url });
    await wait(10 * MENU_POLL_INTERVAL_MS);
    expect(kept.reloads()).toBe(0);
    kept.unmount();
    answers([menuOf(OYSTERS), noSource]);
    const lost = await board({ url });
    await wait(MENU_POLL_INTERVAL_MS);
    expect(lost.reloads()).toBe(1);
  });

  it('a field tied to an item goes back to the board when the item leaves', async () => {
    const tied = { posItemBindings: { 'x.title': { externalId: 'oy', field: 'name' } } };
    answers([menuOf({ ...OYSTERS, externalId: 'oy' }), menuOf({ ...OYSTERS, externalId: 'other' })]);
    const { posted, reloads } = await board(tied);
    expect(posted.some((m) => (m as { text?: Record<string, string> }).text?.['x.title'] === 'Carolina oysters')).toBe(true);
    await wait(MENU_POLL_INTERVAL_MS);
    expect(reloads()).toBe(1);
  });
});

/**
 * The builder's preview has no device; it asks for the signed-in user's menu.
 * The body below is what both routes answer with (apps/api/src/pos/menu-feed.ts).
 */
describe.each(WIDGETS)('%s in the builder shows what the screen shows', (_name, Widget, typed) => {
  const preview = async (body: unknown) => {
    window.history.pushState({}, '', '/school/templates/builder/t1');
    localStorage.clear();
    apiFetch.mockResolvedValue(body);
    const { container } = render(<Widget config={{ ...typed, posSync: true, posCategory: 'Mains' }} />);
    await wait(0);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(apiFetch.mock.calls.map((c) => c[0])).toEqual(['/pos/menu?category=Mains']);
    return container;
  };

  it('no source (a sample connection delivers no menu): the typed items', async () => {
    expect(await preview({ sourceConfigured: false, items: [] })).toHaveTextContent(TYPED);
  });

  it('a source: its items; an empty section: none, typed ones included', async () => {
    expect(await preview({ sourceConfigured: true, items: [{ name: LIVE, priceCents: 500 }] })).toHaveTextContent(LIVE);
    apiFetch.mockReset();
    expect(await preview({ sourceConfigured: true, items: [] })).not.toHaveTextContent(TYPED);
  });
});
