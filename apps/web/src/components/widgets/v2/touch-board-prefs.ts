/**
 * The Accessibility tray's board-wide setting on ONE screen (2026-12-11):
 * high contrast. It belongs to the visitor who tapped it: the player's
 * touch-board reset (idle return, an alert taking the screen, or the board
 * changing — see lib/touch-board-reset.ts) puts it back to off.
 *
 * Applied as an attribute on <html> and one stylesheet this module owns:
 * `filter: contrast(1.5)` on each board zone (`[data-zone-id]`). Nothing
 * outside a board zone (the alert overlay, the player's own menus) is
 * touched, and a zone inside an emergency surface (`[data-edu-emergency-root]`
 * — the alert template, the emergency media playlist) is explicitly put
 * back to no filter, so an alert never paints with it even for one frame
 * before the reset lands. Works on Chromium 83 (NovaStar Taurus): no :not()
 * with a complex selector (Chromium 88), an override rule instead.
 *
 * "Larger text" was removed after review: `zoom: 1.25` on a zone made every
 * widget that sizes from its measured height measure the zoomed box smaller
 * and draw the same size, while text set in px clipped. A layout whose sizes
 * are all fractions of its height looks the same at any uniform scale that
 * fits the zone, so no scale applied around the widget can make its text
 * larger without clipping. A real Larger text needs each widget to reflow.
 *
 * Only the PLAYER applies them (the tray passes `applyToPage` from its render
 * surface): in the builder and its preview a tap shows the setting in the tray
 * only, so the dashboard around it never changes.
 */
import { onTouchBoardReset } from '@/lib/touch-board-reset';

export interface TouchBoardPrefs {
  highContrast: boolean;
}

export const DEFAULT_TOUCH_BOARD_PREFS: TouchBoardPrefs = { highContrast: false };

export const HIGH_CONTRAST_ATTR = 'data-touch-high-contrast';
/** The attribute every emergency surface's root carries (player page.tsx). */
export const EMERGENCY_ROOT_SELECTOR = '[data-edu-emergency-root]';
const STYLE_ID = 'venueos-touch-board-prefs';

export const TOUCH_BOARD_PREFS_CSS =
  `html[${HIGH_CONTRAST_ATTR}] [data-zone-id] { filter: contrast(1.5); }\n` +
  `html[${HIGH_CONTRAST_ATTR}] ${EMERGENCY_ROOT_SELECTOR} [data-zone-id] { filter: none !important; }`;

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
  // A board left with the attribute from a build that still had Larger text.
  root.removeAttribute('data-touch-large-text');
  if (p.highContrast) {
    if (!document.getElementById(STYLE_ID)) {
      const el = document.createElement('style');
      el.id = STYLE_ID;
      el.textContent = TOUCH_BOARD_PREFS_CSS;
      document.head.appendChild(el);
    }
  }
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
