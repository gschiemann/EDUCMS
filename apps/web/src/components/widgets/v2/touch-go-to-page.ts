/**
 * "Go to page" from inside a v2 touch widget (2026-12-11) — the same two
 * events a Button's or a Button list row's "Go to page" sends
 * (WidgetRenderer.tsx `fireTouchAction`): `edu:touch-scene-change`, which the
 * player and the builder preview turn into a page switch, and
 * `edu:touch-action`, which the player's idle timer counts as a touch.
 * Nothing leaves the screen. Never throws.
 */
export function goToTouchPage(sceneId: string | null | undefined): boolean {
  if (!sceneId || typeof sceneId !== 'string') return false;
  try {
    if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function') return false;
    window.dispatchEvent(new CustomEvent('edu:touch-scene-change', { detail: { sceneId, transition: 'cut' } }));
    window.dispatchEvent(new CustomEvent('edu:touch-action', { detail: { type: 'goto-scene', target: sceneId } }));
    return true;
  } catch {
    return false;
  }
}
