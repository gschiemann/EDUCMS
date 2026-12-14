/**
 * A CLICK ON A BOARD TEXT WAITS FOR THE ROW THAT ANSWERS IT.
 *
 * The row is not always there when the click arrives: the Properties panel
 * may have to mount first (the click came from another tab), its board editor
 * is loaded on demand, and the editor lists a board's texts only after it has
 * read the board's file. The builder used to replay the click once, 60 ms
 * later; a panel that was not ready by then dropped it and the click did
 * nothing.
 *
 * Now the click waits (`board-click-handoff.ts`) until an editor answers it:
 * the editor that is mounted answers as soon as its rows exist, an editor
 * that mounts later finds the click still waiting, a newer click replaces a
 * waiting one, anything else the operator does in the builder ends the wait,
 * and a click nobody could answer is forgotten after `BOARD_CLICK_WAIT_MS`.
 */
import { render, screen, act, cleanup } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ContentFields } from '../PropertiesPanel';
import { BOARD_CLICK_WAIT_MS, boardClickAnswered, dropBoardClick, holdBoardClick, resetBoardClickHandoff, waitingBoardClick } from '../board-click-handoff';

jest.mock('@/lib/api-client', () => ({
  ...jest.requireActual('@/lib/api-client'),
  apiFetch: jest.fn(() => new Promise(() => undefined)),
}));

const BOARD = `<!doctype html><html><body><main id="stage">
  <div data-field="brand.name">HAVEN CHURCH</div>
  <div data-field="brand.tagline">A place to belong</div>
</main></body></html>`;

beforeAll(() => {
  // jsdom has no layout, so it does not implement scrollIntoView.
  Element.prototype.scrollIntoView = jest.fn();
});

afterEach(() => {
  cleanup();
  resetBoardClickHandoff();
  jest.useRealTimers();
});

/** Mounts the board editor; the board's file arrives when `deliver()` is called. */
function mount(url = '/templates/signage/worship/x.html') {
  let deliver: () => void = () => undefined;
  (global as unknown as { fetch: unknown }).fetch = jest.fn(() => new Promise((resolve) => {
    deliver = () => resolve({ ok: true, text: () => Promise.resolve(BOARD) });
  }));
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(
    <QueryClientProvider client={qc}>
      <ContentFields
        zone={{ id: 'z', widgetType: 'EXTERNAL_HTML', defaultConfig: { url } }}
        updateZone={jest.fn()}
      />
    </QueryClientProvider>,
  );
  return { deliver: async () => { await act(async () => { deliver(); await Promise.resolve(); }); }, view };
}

const click = (key: string) => ({ type: 'educms-field-click' as const, key, kind: 'text' });

/** The message as the panel hears it when it is already mounted. */
function boardClick(data: ReturnType<typeof click>) {
  act(() => {
    window.dispatchEvent(new MessageEvent('message', { data, source: window }));
  });
}

const editing = () => document.activeElement?.closest('[data-edit-field]')?.getAttribute('data-edit-field') ?? null;

describe('the editor is mounted but still reading the board', () => {
  it('a click made meanwhile opens its row when the rows appear', async () => {
    const { deliver } = mount();
    // The dynamic import of the editor resolves before its "Scanning" state shows.
    await screen.findByText(/Scanning template/);
    boardClick(click('brand.name'));
    expect(editing()).toBeNull();
    await deliver();
    await screen.findByDisplayValue('HAVEN CHURCH');
    expect(editing()).toBe('brand.name');
    expect(document.activeElement?.tagName).toBe('INPUT');
  });

  it('a second click made while the first waits is the one answered', async () => {
    const { deliver } = mount();
    await screen.findByText(/Scanning template/);
    boardClick(click('brand.name'));
    boardClick(click('brand.tagline'));
    await deliver();
    await screen.findByDisplayValue('HAVEN CHURCH');
    expect(editing()).toBe('brand.tagline');
  });

  it('a click that waited longer than the bound is forgotten', async () => {
    const { deliver } = mount();
    await screen.findByText(/Scanning template/);
    const realNow = Date.now;
    try {
      boardClick(click('brand.name'));
      // Read after the click, so the click is never younger than this.
      const t0 = realNow();
      Date.now = () => t0 + BOARD_CLICK_WAIT_MS + 1;
      await deliver();
      await screen.findByDisplayValue('HAVEN CHURCH');
      expect(editing()).toBeNull();
    } finally {
      Date.now = realNow;
    }
  });
});

describe('the click arrived before any editor was mounted (the builder held it)', () => {
  it('the editor that mounts finds it and opens the row once the rows exist', async () => {
    holdBoardClick(click('brand.tagline'));
    const { deliver } = mount();
    await screen.findByText(/Scanning template/);
    await deliver();
    await screen.findByDisplayValue('A place to belong');
    expect(editing()).toBe('brand.tagline');
  });

  it('a held click is answered once: a later mount does not take the caret again', async () => {
    holdBoardClick(click('brand.name'));
    const first = mount();
    await screen.findByText(/Scanning template/);
    await first.deliver();
    await screen.findByDisplayValue('HAVEN CHURCH');
    expect(editing()).toBe('brand.name');
    cleanup();
    const second = mount();
    await screen.findByText(/Scanning template/);
    await second.deliver();
    await screen.findByDisplayValue('HAVEN CHURCH');
    expect(editing()).toBeNull();
  });

  it('a click the mounted editor already answered is not held for the next mount', async () => {
    const first = mount();
    await screen.findByText(/Scanning template/);
    await first.deliver();
    await screen.findByDisplayValue('HAVEN CHURCH');
    const data = click('brand.name');
    boardClick(data);
    expect(editing()).toBe('brand.name');
    // The builder's own listener hears the same message after the editor did.
    holdBoardClick(data);
    cleanup();
    const second = mount();
    await screen.findByText(/Scanning template/);
    await second.deliver();
    await screen.findByDisplayValue('HAVEN CHURCH');
    expect(editing()).toBeNull();
  });

  it('a held click older than the bound is not answered', async () => {
    const realNow = Date.now;
    const t0 = realNow();
    try {
      holdBoardClick(click('brand.name'), null, t0);
      Date.now = () => t0 + BOARD_CLICK_WAIT_MS + 1;
      const { deliver } = mount();
      await screen.findByText(/Scanning template/);
      await deliver();
      await screen.findByDisplayValue('HAVEN CHURCH');
      expect(editing()).toBeNull();
    } finally {
      Date.now = realNow;
    }
  });

  it('a click for a text this board does not have is left for the board that has it', async () => {
    // Another zone's editor is on screen with its rows; the click belongs to a
    // board whose editor has not mounted yet.
    const first = mount();
    await screen.findByText(/Scanning template/);
    await first.deliver();
    await screen.findByDisplayValue('HAVEN CHURCH');
    const data = { type: 'educms-field-click' as const, key: 'menu.item3', kind: 'text' };
    boardClick(data);
    holdBoardClick(data);
    expect(editing()).toBeNull();
    cleanup();
    // The editor of the clicked board mounts (here: a board that has the key).
    (global as unknown as { fetch: unknown }).fetch = jest.fn(() =>
      Promise.resolve({ ok: true, text: () => Promise.resolve('<!doctype html><html><body><p data-field="menu.item3">Old Fashioned</p></body></html>') }));
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <ContentFields zone={{ id: 'z2', widgetType: 'EXTERNAL_HTML', defaultConfig: { url: '/templates/signage/bar/y.html' } }} updateZone={jest.fn()} />
      </QueryClientProvider>,
    );
    await screen.findByDisplayValue('Old Fashioned');
    expect(editing()).toBe('menu.item3');
  });
});

describe('the operator went on to something else while the click was waiting', () => {
  it('the click is not answered late: the caret stays where the operator put it', async () => {
    const { deliver } = mount();
    await screen.findByText(/Scanning template/);
    boardClick(click('brand.name'));
    // What the builder does on a press or a key in its own document.
    dropBoardClick();
    await deliver();
    await screen.findByDisplayValue('HAVEN CHURCH');
    expect(editing()).toBeNull();
  });
});

describe('the waiting click itself', () => {
  const at = 1_000_000;
  it('is the newest one, keeps the zone the builder found for it, and ends when answered', () => {
    const first = click('brand.name');
    const second = click('brand.tagline');
    holdBoardClick(first, null, at);
    holdBoardClick(second, null, at + 5);
    expect(waitingBoardClick(at + 6)?.data).toBe(second);
    // The builder hears the same message after the editor did and knows its zone.
    holdBoardClick(second, 'zone-b', at + 7);
    expect(waitingBoardClick(at + 8)).toEqual({ data: second, zoneId: 'zone-b', at: at + 5 });
    boardClickAnswered(second);
    expect(waitingBoardClick(at + 9)).toBeNull();
    // Answered is remembered for a listener that hears the message later.
    holdBoardClick(second, 'zone-b', at + 10);
    expect(waitingBoardClick(at + 11)).toBeNull();
  });

  it('waits exactly as long as the bound, and no longer', () => {
    const data = click('brand.name');
    holdBoardClick(data, null, at);
    expect(waitingBoardClick(at + BOARD_CLICK_WAIT_MS)?.data).toBe(data);
    expect(waitingBoardClick(at + BOARD_CLICK_WAIT_MS + 1)).toBeNull();
    // Forgotten for good, not only hidden while the clock said so.
    expect(waitingBoardClick(at)).toBeNull();
  });
});
