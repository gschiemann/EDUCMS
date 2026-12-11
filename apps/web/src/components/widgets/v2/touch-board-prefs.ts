/**
 * The Accessibility tray's board-wide settings on ONE screen (2026-12-11):
 * larger text and high contrast. They belong to the visitor who tapped them:
 * the player's touch-board reset (idle return, or the board changing — see
 * lib/touch-board-reset.ts) puts both back to off.
 *
 * Applied as two attributes on <html> and one stylesheet this module owns:
 *   - larger text: `zoom: 1.25` on each board zone's content. Percent-placed
 *     layout keeps its place; pixel sizes (text set in px, padding) grow.
 *     Widgets that fit their text to their own box keep fitting it.
 *   - high contrast: `filter: contrast(1.5)` on each board zone.
 * Both work on Chromium 83 (NovaStar Taurus), Android WebView and WebKit.
 * The zone selector is the player's `[data-zone-id]`; nothing outside a board
 * zone (the alert overlay, the player's own menus) is touched.
 *
 * Only the PLAYER applies them (the tray passes `applyToPage` from its render
 * surface): in the builder and its preview a tap shows the setting in the tray
 * only, so the dashboard around it never changes.
 */
import { onTouchBoardReset } from '@/lib/touch-board-reset';

export interface TouchBoardPrefs {
  largeText: boolean;
  highContrast: boolean;
}

export const DEFAULT_TOUCH_BOARD_PREFS: TouchBoardPrefs = { largeText: false, highContrast: false };

export const LARGE_TEXT_ATTR = 'data-touch-large-text';
export const HIGH_CONTRAST_ATTR = 'data-touch-high-contrast';
export const LARGE_TEXT_ZOOM = 1.25;
const STYLE_ID = 'venueos-touch-board-prefs';

export const TOUCH_BOARD_PREFS_CSS =
  `html[${LARGE_TEXT_ATTR}] [data-zone-id] > :not(style) { zoom: ${LARGE_TEXT_ZOOM}; }\n` +
  `html[${HIGH_CONTRAST_ATTR}] [data-zone-id] { filter: contrast(1.5); }`;

/** Pure: the next settings after one tap on a toggle. */
export function togglePref(prefs: TouchBoardPrefs, key: keyof TouchBoardPrefs): TouchBoardPrefs {
  return { ...prefs, [key]: !prefs[key] };
}

let current: TouchBoardPrefs = DEFAULT_TOUCH_BOARD_PREFS;
let applied = false; // were the current settings put on the page?
const listeners = new Set<(p: TouchBoardPrefs) => void>();
let resetHooked = false;

function writeToPage(p: TouchBoardPrefs): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  if (p.largeText || p.highContrast) {
    if (!document.getElementById(STYLE_ID)) {
      const el = document.createElement('style');
      el.id = STYLE_ID;
      el.textContent = TOUCH_BOARD_PREFS_CSS;
      document.head.appendChild(el);
    }
  }
  if (p.largeText) root.setAttribute(LARGE_TEXT_ATTR, ''); else root.removeAttribute(LARGE_TEXT_ATTR);
  if (p.highContrast) root.setAttribute(HIGH_CONTRAST_ATTR, ''); else root.removeAttribute(HIGH_CONTRAST_ATTR);
}

function hookReset(): void {
  if (resetHooked) return;
  resetHooked = true;
  onTouchBoardReset(() => resetTouchBoardPrefs());
}

export function getTouchBoardPrefs(): TouchBoardPrefs {
  return current;
}

/** Change the settings; `applyToPage` only on a real screen. */
export function setTouchBoardPrefs(next: TouchBoardPrefs, applyToPage: boolean): void {
  hookReset();
  current = next;
  if (applyToPage) {
    applied = true;
    writeToPage(next);
  }
  listeners.forEach((l) => l(current));
}

/** Back to off (the visitor is gone). */
export function resetTouchBoardPrefs(): void {
  current = DEFAULT_TOUCH_BOARD_PREFS;
  if (applied) {
    applied = false;
    writeToPage(current);
  }
  listeners.forEach((l) => l(current));
}

export function subscribeTouchBoardPrefs(l: (p: TouchBoardPrefs) => void): () => void {
  hookReset();
  listeners.add(l);
  return () => { listeners.delete(l); };
}
