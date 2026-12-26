/**
 * True for the second press of a double click or a double tap. The first one has
 * changed what is under the pointer (a row went away, a picture closed, a page
 * opened), so the second would decide something nobody looked at.
 *
 * A mouse counts its presses in `detail`. Of a finger both engines say "first"
 * again once the element under it was replaced (measured 2026-12-26), so there
 * the time between two taps tells. A key press has `detail` 0 and always counts.
 */
const PAUSE_MS = 500;
let finger = false;
let last = -Infinity;
let before = -Infinity;

if (typeof document !== 'undefined') {
  document.addEventListener('pointerup', (e) => {
    finger = e.pointerType !== 'mouse';
    before = last;
    last = e.timeStamp;
  }, true);
}

export function isSecondPress(e: { detail: number }): boolean {
  return e.detail > 1 || (e.detail === 1 && finger && Math.abs(last - before) < PAUSE_MS);
}
