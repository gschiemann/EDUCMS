/**
 * A template's live data, read from the one place that holds it: its widgets.
 *
 * Every widget carries its own live-data settings, and those are what a screen
 * plays — and what every save, copy, duplicate, version restore and export
 * keeps (apps/api/src/templates/template-live-data.postgres.spec.ts):
 *
 *   Custom feed → a TICKER's `customSync` / `customUrl` / `customFormat`
 *   POS         → a native menu widget's `posSync`; a packaged HTML menu board
 *                 reads the menu exactly when `packagedBoardReadsMenu` says so
 *                 (the renderer asks the same function)
 *   CTS         → a game-state widget's `gameId` (the game it reads; a zone
 *                 switched to hand-typed `dataMode: 'manual'` reads none)
 *
 * The editor's "Live data" picker and the per-widget cards are a VIEW of these
 * settings, derived here, and write only to the widgets. There is no
 * template-level copy of the choice: one existed in the editor and was never
 * stored, so it always reopened as "Not connected" over widgets that were live.
 *
 * Pure, no React — shipped to the player (Chromium 83) through WidgetRenderer.
 */
import { boardHasMenuRuntime } from '@/lib/menu/menu-matching';
import { countMenuBindings, parseMenuBindings } from '@/lib/menu/resolve-menu-bindings';

type Cfg = Record<string, unknown> | null | undefined;
export interface LiveDataZone {
  widgetType: string;
  defaultConfig?: Cfg;
}

/** Every widget type that reads a game through `useGameState()`. */
export const GAME_STATE_WIDGET_TYPES = new Set<string>([
  'SCORE_HOME', 'SCORE_AWAY', 'GAME_CLOCK', 'GAME_SEGMENT', 'GAME_STAT',
  'SCOREBOARD',
  'SWIM_LANE_GRID', 'DIVE_LEADERBOARD', 'SWIM_RELAY_EXCHANGE',
  'SWIM_SPLITS_PANEL', 'SWIM_RECORD_LINE', 'DIVE_JUDGES_PANEL',
  'STADIUM_MEET_BOARD',
]);

/** Native menu / drink widgets that read the POS through `usePosMenuItems(posSync)`. */
export const POS_LIVE_TYPES = new Set<string>([
  'RESTAURANT_MENU_BOARD',
  'BAR_TAP_LIST',
  'BAR_COCKTAIL_MENU',
  'RESTAURANT_SPECIALS_CALLOUT',
  'RESTAURANT_COMBO_CAROUSEL',
]);

/** Widgets that render rows from a custom REST / CSV feed (`useCustomData`). */
export const DATA_CONSUMER_TYPES = new Set<string>(['TICKER']);

const cfgOf = (z: LiveDataZone): Record<string, unknown> => (z.defaultConfig && typeof z.defaultConfig === 'object' ? z.defaultConfig : {}) as Record<string, unknown>;
const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/**
 * Does a packaged HTML board ask for the menu? The renderer
 * (`ExternalHtmlWidget`) starts its menu poll exactly when this is true, so the
 * editor's "POS" claim and the screen's requests cannot disagree. A board
 * reads it when it carries its own menu runtime or explicit bindings, unless
 * the operator turned it off.
 */
export function packagedBoardReadsMenu(config: Cfg): boolean {
  const cfg = (config || {}) as Record<string, unknown>;
  // An operator's explicit "Not connected" (posSync: false) stops the board
  // asking for the menu. A board with no posSync key reads as it always has.
  if (cfg.posSync === false) return false;
  const inlineHtml = str(cfg.html);
  const bindings = parseMenuBindings(cfg.posItemBindings, cfg.textOverrides);
  const resolvable = inlineHtml ? bindings : { slots: {}, fields: bindings.fields };
  return (!inlineHtml && boardHasMenuRuntime(str(cfg.url))) || countMenuBindings(resolvable) > 0;
}

/**
 * A board that can read the POS at all: a native menu widget, or a packaged
 * HTML board that is a menu board (its own runtime, a POS flag, or a menu-board
 * address). The picker offers POS only on templates that hold one.
 */
export function isPosCapableZone(z: LiveDataZone): boolean {
  if (POS_LIVE_TYPES.has(z.widgetType)) return true;
  if (z.widgetType !== 'EXTERNAL_HTML') return false;
  const cfg = cfgOf(z);
  return cfg.posSync === true || cfg.dataSource === 'POS' || /\/signage\/(qsr|menus-pos|bar)\//.test(str(cfg.url)) || packagedBoardReadsMenu(cfg);
}

/** Does this zone read the POS menu on a screen? */
export function zoneReadsPos(z: LiveDataZone): boolean {
  if (POS_LIVE_TYPES.has(z.widgetType)) return cfgOf(z).posSync === true;
  if (z.widgetType === 'EXTERNAL_HTML') return packagedBoardReadsMenu(cfgOf(z));
  return false;
}

/** The game this zone reads on a screen, or '' when it reads none. */
export function zoneGameId(z: LiveDataZone): string {
  if (!GAME_STATE_WIDGET_TYPES.has(z.widgetType)) return '';
  const cfg = cfgOf(z);
  if (cfg.dataMode === 'manual') return '';
  return str(cfg.gameId);
}

/** Is this widget switched to a custom feed? (It asks for the feed once it also has an address.) */
export function zoneUsesCustomFeed(z: LiveDataZone): boolean {
  return DATA_CONSUMER_TYPES.has(z.widgetType) && cfgOf(z).customSync === true;
}

export interface TemplateLiveData {
  /** The game the template's scoreboard elements read; null when none reads one. */
  cts: { gameId: string; differs: boolean } | null;
  /** True when any board reads the POS menu. */
  pos: boolean;
  /** The feed the template's tickers are switched to; null when none is. */
  custom: { url: string; format: 'json' | 'csv'; differs: boolean } | null;
}

export function deriveTemplateLiveData(zones: readonly LiveDataZone[]): TemplateLiveData {
  const games = zones.map(zoneGameId).filter(Boolean);
  const feeds = zones.filter(zoneUsesCustomFeed).map((z) => {
    const cfg = cfgOf(z);
    return { url: str(cfg.customUrl), format: (cfg.customFormat === 'csv' ? 'csv' : 'json') as 'json' | 'csv' };
  });
  return {
    cts: games.length ? { gameId: games[0], differs: games.some((g) => g !== games[0]) } : null,
    pos: zones.some(zoneReadsPos),
    custom: feeds.length
      ? { ...feeds[0], differs: feeds.some((f) => f.url !== feeds[0].url || f.format !== feeds[0].format) }
      : null,
  };
}
