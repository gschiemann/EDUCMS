/**
 * "This visitor is gone" for a touch board (2026-12-11).
 *
 * A touch widget can change something for the whole board on one screen —
 * the Language picker switches the language, the Accessibility tray makes the
 * text larger or the contrast higher. Those changes belong to ONE visitor and
 * must not stay for the next one. The player announces the moment a visitor's
 * session ends with this one window event:
 *
 *   - when the touch idle timer returns the board to its start page, and
 *   - when the board the screen shows changes (another playlist item, an
 *     alert taking the screen, the touch template going away).
 *
 * Whoever changed something board-wide listens and puts it back. Widget-local
 * state (a search box, a selected pin) needs nothing: the player remounts every
 * zone on the idle return.
 *
 * No timer, no network call: an event the player already had the moment for.
 */

export const TOUCH_BOARD_RESET_EVENT = 'edu:touch-board-reset';

/** Tell every listener the visitor's session on this board is over. Never throws. */
export function announceTouchBoardReset(): void {
  try {
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      window.dispatchEvent(new CustomEvent(TOUCH_BOARD_RESET_EVENT));
    }
  } catch {
    /* a reset signal must never break the player */
  }
}

/** Listen for the reset; returns the unsubscribe. */
export function onTouchBoardReset(cb: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const h = () => cb();
  window.addEventListener(TOUCH_BOARD_RESET_EVENT, h);
  return () => window.removeEventListener(TOUCH_BOARD_RESET_EVENT, h);
}
