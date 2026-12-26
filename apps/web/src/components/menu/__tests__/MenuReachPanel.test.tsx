/**
 * "what the hell is this entire menu dashboard used for, i added a few
 * menu items but then what no fucking clue."
 *
 * The console was the middle of a pipeline with no visible ends. These
 * tests hold the ends visible: when nothing reads the price book it says
 * so and offers the way out, when something does it names it, and an item
 * that lands nowhere is called out rather than left to look fine.
 */
import type { ReactNode } from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { useTranslations } from 'next-intl';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { __setTestLocale } from '../../../../test-mocks/next-intl';
import es from '@/i18n/messages/es.json';
import zh from '@/i18n/messages/zh.json';
import { MenuReachPanel, type ReachItem } from '../MenuReachPanel';

const apiFetch = jest.fn();
jest.mock('@/lib/api-client', () => ({ apiFetch: (...a: unknown[]) => apiFetch(...a) }));

const MENU_BOARD_HTML = `<!doctype html><html><body><main id="stage">
  <div data-field="item.0.name">Burger</div><div data-field="item.0.price">$8</div>
  <div data-field="item.1.name">Fries</div><div data-field="item.1.price">$3</div>
  <div data-field="item.2.name">Onion Rings</div><div data-field="item.2.price">$4</div>
</main></body></html>`;

const named = (names: string[]): ReachItem[] => names.map((name) => ({ name, externalId: `x-${name}` }));

function mount(templates: unknown[], catalog: string[] | ReachItem[], html = MENU_BOARD_HTML) {
  apiFetch.mockImplementation(() => Promise.resolve(templates));
  (global as unknown as { fetch: unknown }).fetch = jest.fn(() =>
    Promise.resolve({ ok: true, text: () => Promise.resolve(html) }));
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <MenuReachPanel schoolId="s1" items={catalog.map((c) => (typeof c === 'string' ? named([c])[0] : c))} />
    </QueryClientProvider>,
  );
}

const menuTemplate = {
  id: 'tpl-1', name: 'Counter Menu',
  zones: [{ widgetType: 'EXTERNAL_HTML', defaultConfig: { url: '/templates/signage/qsr/02-counter-menu.html' } }],
};
const nonMenuTemplate = {
  id: 'tpl-2', name: 'Varsity',
  zones: [{ widgetType: 'EXTERNAL_HTML', defaultConfig: { url: '/templates/hs/varsity.html' } }],
};

beforeEach(() => apiFetch.mockReset());

it('with no menu board it says so plainly, and offers the way out', async () => {
  mount([nonMenuTemplate], ['burger', 'fries']);
  await waitFor(() => expect(screen.getByText(/None of your own boards show/i)).toBeInTheDocument());
  // With no menu board at all, the useful thing to say is what one IS —
  // not how name-matching works against boards that don't exist.
  expect(screen.getByText(/Driven by your POS/i)).toBeInTheDocument();
  expect(screen.getByRole('link', { name: /Open a menu board/i })).toHaveAttribute('href', '/s1/templates');
});

it('does not list every board that shows nothing — that is one number, not a wall', async () => {
  // 15 menu templates, none matching: the first version rendered 15 rows
  // each saying "none of your items match its rows".
  const many = Array.from({ length: 15 }, (_, i) => ({
    id: `t${i}`, name: `Bar · Tap List ${i}`,
    zones: [{ widgetType: 'EXTERNAL_HTML', defaultConfig: { url: '/templates/signage/bar/x.html' } }],
  }));
  // Their rows must genuinely not match, or they'd be boards that DO show
  // your items — a different (and fine) outcome.
  apiFetch.mockImplementation(() => Promise.resolve(many));
  (global as unknown as { fetch: unknown }).fetch = jest.fn(() => Promise.resolve({
    ok: true,
    text: () => Promise.resolve(
      '<!doctype html><html><body><main id="stage"><div data-field="t.0.name">Lager</div><div data-field="t.1.name">Stout</div></main></body></html>'),
  }));
  const qc2 = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc2}>
      <MenuReachPanel schoolId="s1" items={named(['burger', 'fries', 'shake'])} />
    </QueryClientProvider>,
  );
  await waitFor(() => expect(screen.getByText(/None of your own boards show/i)).toBeInTheDocument());
  expect(screen.queryAllByText(/none of your items match/i)).toHaveLength(0);
  // Every board is accounted for, as a count.
  expect(screen.getByText(/none of your 15 menu boards has/i)).toBeInTheDocument();
});

it('shows only the boards that carry your items, and counts the rest', async () => {
  const matching = {
    id: 'good', name: 'Counter Menu',
    zones: [{ widgetType: 'EXTERNAL_HTML', defaultConfig: { url: '/templates/signage/qsr/02-counter-menu.html' } }],
  };
  const others = Array.from({ length: 9 }, (_, i) => ({
    id: `n${i}`, name: `Bar · Other ${i}`,
    zones: [{ widgetType: 'EXTERNAL_HTML', defaultConfig: { url: `/templates/signage/bar/${i}.html` } }],
  }));
  // Only the qsr board's HTML matches; the bar boards get HTML with no menu rows.
  apiFetch.mockImplementation(() => Promise.resolve([matching, ...others]));
  (global as unknown as { fetch: unknown }).fetch = jest.fn((u: string) =>
    Promise.resolve({
      ok: true,
      text: () => Promise.resolve(String(u).includes('qsr')
        ? MENU_BOARD_HTML
        : '<!doctype html><html><body><main id="stage"><div data-field="x.0.name">Nothing</div></main></body></html>'),
    }));
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <MenuReachPanel schoolId="s1" items={named(['Burger', 'Fries'])} />
    </QueryClientProvider>,
  );
  await waitFor(() => expect(screen.getByText(/On 1 board/i)).toBeInTheDocument());
  expect(screen.getByRole('link', { name: 'Counter Menu' })).toBeInTheDocument();
  expect(screen.getByText(/9 other menu boards show none of them/i)).toBeInTheDocument();
});

it('names the board that reads these prices, and how much of it lands', async () => {
  mount([menuTemplate], ['Burger', 'Fries']);
  await waitFor(() => expect(screen.getByText(/On 1 board/i)).toBeInTheDocument());
  // The builder route — /s1/templates/tpl-1 is not a route and 404s.
  expect(screen.getByRole('link', { name: 'Counter Menu' }))
    .toHaveAttribute('href', '/s1/templates/builder/tpl-1');
  // The summary is assembled from several JSX expressions, so match on the
  // rendered text of the row rather than a single text node.
  const row = screen.getByRole('link', { name: 'Counter Menu' }).closest('li')!;
  expect(row.textContent).toMatch(/2 items/i);
  // The board's third row has no catalog item — it keeps its typed price.
  expect(row.textContent).toMatch(/1 row still on a typed price/i);
});

it('an item that reaches no board is named, not left looking fine', async () => {
  mount([menuTemplate], ['Burger', 'Fries', 'Milkshake']);
  await waitFor(() => expect(screen.getByText(/Not on any board:/i)).toBeInTheDocument());
  expect(screen.getByText(/Milkshake/)).toBeInTheDocument();
});

it('a board whose rows match nothing does not count as working', async () => {
  mount([menuTemplate], ['Pad Thai', 'Green Curry']);
  await waitFor(() => expect(screen.getByText(/None of your own boards show/i)).toBeInTheDocument());
  expect(screen.queryByText(/^On \\d+ board/)).not.toBeInTheDocument();
});

it('matching is case- and punctuation-insensitive, exactly as the board is', async () => {
  mount([menuTemplate], ['BURGER', 'fries', 'onion-rings']);
  await waitFor(() => expect(screen.getByText(/On 1 board/i)).toBeInTheDocument());
  expect(screen.queryByText(/Not on any board:/i)).not.toBeInTheDocument();
});

it('every board link points at a route that exists', async () => {
  // The first version linked /templates/<id>, which 404s. The app's real
  // editor route is /templates/builder/<id>; assert the shape rather than
  // one id, so a future rename fails here instead of in the operator's face.
  mount([menuTemplate], ['Burger', 'Fries']);
  await waitFor(() => expect(screen.getByText(/On 1 board/i)).toBeInTheDocument());
  for (const a of screen.getAllByRole('link')) {
    const href = a.getAttribute('href') || '';
    if (href.includes('/templates/')) {
      expect(href).toMatch(/^\/[^/]+\/templates(\/builder\/[^/]+)?$/);
    }
  }
});

/**
 * The boards that take a menu without matching names. The panel used to look
 * only at packaged HTML boards, so four pasted items on a menu widget that was
 * playing them read "Your 4 items aren't on a screen yet".
 */
const DISHES: ReachItem[] = [
  { name: 'Ramen', externalId: 'r1', category: 'Mains' },
  { name: 'Gyoza', externalId: 'g1', category: 'Sides' },
];
const widget = (cfg: Record<string, unknown>, over: Record<string, unknown> = {}) => ({
  id: 'own', name: 'Lunch board', zones: [{ widgetType: 'RESTAURANT_MENU_BOARD', defaultConfig: cfg }], ...over,
});

it('a menu widget with live items on counts, with every item it lists', async () => {
  mount([widget({ posSync: true })], DISHES);
  await waitFor(() => expect(screen.getByText(/On 1 board/i)).toBeInTheDocument());
  expect(screen.getByRole('link', { name: 'Lunch board' }).closest('li')!.textContent).toMatch(/2 items/);
  expect(screen.queryByText(/None of your own boards show/i)).not.toBeInTheDocument();
});

it('a widget set to one section carries that section only', async () => {
  mount([widget({ posSync: true, posCategory: 'Mains' })], DISHES);
  await waitFor(() => expect(screen.getByText(/Not on any board:/i)).toBeInTheDocument());
  expect(screen.getByText(/Gyoza/)).toBeInTheDocument();
  expect(screen.queryByText(/Ramen/)).not.toBeInTheDocument();
});

it('a widget set to a section that holds nothing: says why, without the name rule', async () => {
  mount([widget({ posSync: true, posCategory: 'Desserts' })], DISHES);
  await waitFor(() => expect(screen.getByText(/Your menu board is set to show another section/i)).toBeInTheDocument());
  expect(screen.queryByText(/by name/i)).not.toBeInTheDocument();
});

it('a widget that shows typed items does not read the menu', async () => {
  mount([widget({ posSync: false })], DISHES);
  await waitFor(() => expect(screen.getByText(/None of your own boards show/i)).toBeInTheDocument());
});

it('a board with a row tied to an item counts', async () => {
  mount([{ id: 'ai', name: 'AI board', zones: [{ widgetType: 'EXTERNAL_HTML', defaultConfig: { html: '<html></html>', posSync: true, posItemBindings: { 'item.0': 'r1' } } }] }], DISHES);
  await waitFor(() => expect(screen.getByRole('link', { name: 'AI board' })).toBeInTheDocument());
});

it('a gallery starter is not one of the account’s boards', async () => {
  mount([widget({ posSync: true }, { isSystem: true })], DISHES);
  await waitFor(() => expect(screen.getByText(/None of your own boards show/i)).toBeInTheDocument());
});

it('a board file that cannot be read: no claim that nothing shows the items', async () => {
  mount([menuTemplate], ['Burger']);
  (global as unknown as { fetch: unknown }).fetch = jest.fn(() => Promise.resolve({ ok: false }));
  await waitFor(() => expect(screen.queryByText(/Checking which boards/i)).not.toBeInTheDocument());
  expect(screen.queryByText(/None of your own boards show/i)).not.toBeInTheDocument();
});

describe('in the operator\'s language', () => {
  afterEach(() => __setTestLocale('en'));

  it('Spanish: no board shows the item, and the way out is named', async () => {
    __setTestLocale('es', es);
    mount([menuTemplate], ['Taco']);
    expect(await screen.findByText("Ninguno de tus tableros muestra todavía este artículo")).toBeInTheDocument();
    const panel = document.body.textContent ?? '';
    expect(panel).toContain('Taco');
    expect(panel).not.toMatch(/None of your|Boards match|Open a menu board|Use my price book/);
  });

  it('Chinese: a board that shows some of the items', async () => {
    __setTestLocale('zh', zh);
    mount([{ ...menuTemplate, name: 'A' }], ['Burger', 'Taco']);
    await waitFor(() => expect(screen.getByRole('link', { name: 'A' })).toBeInTheDocument());
    expect((document.body.textContent ?? '').match(/[A-Za-z]{2,}/g)).toEqual(['Taco']);
  });
});

/** Every counting sentence of the Menu page, for none, one and two. */
describe.each([
  ['en', undefined, {
    'menuPage.reachNoBoard': ['None of your own boards show any items yet', 'None of your own boards show this item yet', 'None of your own boards show these 2 items yet'],
    'menuPage.reachOtherSection': ['You have no menu board yet.', 'Your menu board is set to show another section or other items.', 'Your 2 menu boards are set to show other sections or other items.'],
    'menuPage.bulkUpdateAppliedMessage': ['No location was updated.', 'Updated 1 location.', 'Updated 2 locations.'],
    'menuReach.onBoards': ['On no board', 'On 1 board', 'On 2 boards'],
    'menuReach.itemsOnBoard': [' — no items', ' — 1 item', ' — 2 items'],
    'menuReach.typedRows': ['; no rows still on a typed price', '; 1 row still on a typed price', '; 2 rows still on a typed price'],
    'menuReach.moreBoards': ['No other board shows your items.', '1 more board shows your items.', '2 more boards show your items.'],
    'menuReach.silentBoards': ['Every menu board shows some of them.', '1 other menu board shows none of them.', '2 other menu boards show none of them.'],
    'menuReach.noRows': ['and no menu board of yours has a row called “A”.', 'and your menu board does not have a row called “A”.', 'and none of your 2 menu boards has a row called “A”.'],
  }],
  ['es', es, {
    'menuPage.reachNoBoard': ['Ninguno de tus tableros muestra todavía ningún artículo', 'Ninguno de tus tableros muestra todavía este artículo', 'Ninguno de tus tableros muestra todavía estos 2 artículos'],
    'menuPage.reachOtherSection': ['Aún no tienes ningún tablero de menú.', 'Tu tablero de menú está configurado para mostrar otra sección u otros artículos.', 'Tus 2 tableros de menú están configurados para mostrar otras secciones u otros artículos.'],
    'menuPage.bulkUpdateAppliedMessage': ['No se actualizó ninguna ubicación.', 'Se actualizó 1 ubicación.', 'Se actualizaron 2 ubicaciones.'],
    'menuReach.onBoards': ['En ningún tablero', 'En 1 tablero', 'En 2 tableros'],
    'menuReach.itemsOnBoard': [': ningún artículo', ': 1 artículo', ': 2 artículos'],
    'menuReach.typedRows': ['; ninguna fila con precio escrito a mano', '; 1 fila con precio escrito a mano', '; 2 filas con precio escrito a mano'],
    'menuReach.moreBoards': ['Ningún otro tablero muestra tus artículos.', '1 tablero más muestra tus artículos.', '2 tableros más muestran tus artículos.'],
    'menuReach.silentBoards': ['Todos los tableros de menú muestran alguno.', '1 tablero de menú más no muestra ninguno.', 'Otros 2 tableros de menú no muestran ninguno.'],
    'menuReach.noRows': ['y ningún tablero de menú tuyo tiene una fila llamada “A”.', 'y tu tablero de menú no tiene una fila llamada “A”.', 'y ninguno de tus 2 tableros de menú tiene una fila llamada “A”.'],
  }],
  ['zh', zh, {
    'menuPage.reachNoBoard': ['你自己的看板都还没有显示任何菜品', '你自己的看板都还没有显示这 1 个菜品', '你自己的看板都还没有显示这 2 个菜品'],
    'menuPage.reachOtherSection': ['你还没有菜单看板。', '你的 1 个菜单看板设置为显示其他分类或其他菜品。', '你的 2 个菜单看板设置为显示其他分类或其他菜品。'],
    'menuPage.bulkUpdateAppliedMessage': ['没有更新任何门店。', '已更新 1 个门店。', '已更新 2 个门店。'],
    'menuReach.onBoards': ['不在任何看板上', '在 1 个看板上', '在 2 个看板上'],
    'menuReach.itemsOnBoard': [' — 没有菜品', ' — 1 个菜品', ' — 2 个菜品'],
    'menuReach.typedRows': ['；没有行仍使用手动输入的价格', '；1 行仍使用手动输入的价格', '；2 行仍使用手动输入的价格'],
    'menuReach.moreBoards': ['没有其他看板显示你的菜品。', '另有 1 个看板显示你的菜品。', '另有 2 个看板显示你的菜品。'],
    'menuReach.silentBoards': ['每个菜单看板都显示了其中的菜品。', '另外 1 个菜单看板未显示任何菜品。', '另外 2 个菜单看板未显示任何菜品。'],
    'menuReach.noRows': ['而你没有任何菜单看板含有名为 “A” 的行。', '而你的 1 个菜单看板中没有名为 “A” 的行。', '而你的 2 个菜单看板中没有名为 “A” 的行。'],
  }],
] as Array<[string, Record<string, unknown> | undefined, Record<string, string[]>]>)('the counts read right in %s', (locale, messages, sentences) => {
  afterEach(() => __setTestLocale('en'));

  function Say({ k, n }: { k: string; n: number }) {
    const t = useTranslations();
    return <p data-testid="s">{t.rich(k, { b: (c: ReactNode) => <b>{c}</b>, count: n, n, boards: n, names: '“A”' })}</p>;
  }
  it.each(Object.entries(sentences))('%s', (k, expected) => {
    __setTestLocale(locale, messages);
    expected.forEach((words, n) => {
      const { unmount } = render(<Say k={k} n={n} />);
      expect(screen.getByTestId('s').textContent).toContain(words);
      unmount();
    });
  });
});
