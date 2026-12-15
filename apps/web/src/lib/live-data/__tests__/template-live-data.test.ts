/**
 * A template's live data is read from its widgets (template-live-data.ts):
 * the picker, the per-widget cards and the renderer ask the same functions, so
 * what the editor claims is what a screen does. An older template — one that
 * only ever had widget settings — reads the same as a new one: nothing to
 * migrate.
 */
import {
  deriveTemplateLiveData,
  isPosCapableZone,
  packagedBoardReadsMenu,
  zoneGameId,
  zoneReadsPos,
} from '../template-live-data';

const FEED = 'https://docs.example.test/feed.csv';
const GAME = 'game-1';
const MENU_BOARD = '/templates/signage/qsr/25-super-taco-tacos.html';

describe('deriveTemplateLiveData — the widgets are the one store', () => {
  it('nothing connected: no game, no POS, no feed', () => {
    expect(deriveTemplateLiveData([
      { widgetType: 'TICKER', defaultConfig: { messages: ['Hi'] } },
      { widgetType: 'SCORE_HOME', defaultConfig: {} },
      { widgetType: 'RESTAURANT_MENU_BOARD', defaultConfig: { posSync: false } },
    ])).toEqual({ cts: null, pos: false, custom: null });
  });

  it('a ticker switched to a feed gives its address and format — an older save with no top-level choice reads the same', () => {
    expect(deriveTemplateLiveData([
      { widgetType: 'TICKER', defaultConfig: { customSync: true, customUrl: FEED, customFormat: 'csv' } },
    ]).custom).toEqual({ url: FEED, format: 'csv', differs: false });
  });

  it('a ticker switched off keeps its address but is not a feed', () => {
    expect(deriveTemplateLiveData([
      { widgetType: 'TICKER', defaultConfig: { customSync: false, customUrl: FEED, customFormat: 'csv' } },
    ]).custom).toBeNull();
  });

  it('tickers on different feeds: the first is shown and the difference is said', () => {
    expect(deriveTemplateLiveData([
      { widgetType: 'TICKER', defaultConfig: { customSync: true, customUrl: FEED, customFormat: 'csv' } },
      { widgetType: 'TICKER', defaultConfig: { customSync: true, customUrl: 'https://other.example.test/a.json' } },
    ]).custom).toEqual({ url: FEED, format: 'csv', differs: true });
  });

  it('CTS is the game a scoreboard element reads — never a choice with no game', () => {
    expect(deriveTemplateLiveData([{ widgetType: 'SCORE_HOME', defaultConfig: { ctsField: 'homeScore' } }]).cts).toBeNull();
    expect(deriveTemplateLiveData([{ widgetType: 'SCORE_HOME', defaultConfig: { gameId: GAME } }]).cts).toEqual({ gameId: GAME, differs: false });
  });

  it('a scoreboard switched to hand-typed reads no game, whatever gameId it kept', () => {
    expect(zoneGameId({ widgetType: 'SCOREBOARD', defaultConfig: { gameId: GAME, dataMode: 'manual' } })).toBe('');
  });

  it('a gameId on a widget that does not read games is not CTS', () => {
    expect(zoneGameId({ widgetType: 'TEXT', defaultConfig: { gameId: GAME } })).toBe('');
  });

  it('POS: a native menu widget reads the POS exactly when posSync is on', () => {
    expect(zoneReadsPos({ widgetType: 'RESTAURANT_MENU_BOARD', defaultConfig: { posSync: true } })).toBe(true);
    expect(zoneReadsPos({ widgetType: 'RESTAURANT_MENU_BOARD', defaultConfig: {} })).toBe(false);
  });

  it('POS: a packaged menu board with its own runtime reads the menu with no posSync key (as the renderer does)', () => {
    expect(packagedBoardReadsMenu({ url: MENU_BOARD })).toBe(true);
    expect(deriveTemplateLiveData([{ widgetType: 'EXTERNAL_HTML', defaultConfig: { url: MENU_BOARD } }]).pos).toBe(true);
  });

  it('POS: a packaged menu board the operator set to Not connected (posSync: false) reads nothing', () => {
    expect(packagedBoardReadsMenu({ url: MENU_BOARD, posSync: false })).toBe(false);
    expect(packagedBoardReadsMenu({ url: MENU_BOARD, posSync: false, posItemBindings: { slots: { a: 'x' } } })).toBe(false);
    expect(deriveTemplateLiveData([{ widgetType: 'EXTERNAL_HTML', defaultConfig: { url: MENU_BOARD, posSync: false } }]).pos).toBe(false);
  });

  it('POS: a redesign board has no runtime and no bindings, so it reads nothing', () => {
    expect(packagedBoardReadsMenu({ url: '/templates/signage/qsr/redesign-01.html' })).toBe(false);
  });

  it('POS: the picker offers POS on a menu board even when it reads nothing yet', () => {
    expect(isPosCapableZone({ widgetType: 'EXTERNAL_HTML', defaultConfig: { url: '/templates/signage/bar/redesign-02.html' } })).toBe(true);
    expect(isPosCapableZone({ widgetType: 'EXTERNAL_HTML', defaultConfig: { url: '/templates/signage/k12/a.html' } })).toBe(false);
  });
});
