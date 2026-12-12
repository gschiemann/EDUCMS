// Pure helper split out of MusicPlayerWidget.tsx so the template builder can use
// it without bundling the widget. MusicPlayerWidget.tsx re-exports it.

import type { MusicDisplay } from './MusicPlayerWidget';

/**
 * How the player looks on screen. Owner, 2026-10-12: background music should
 * not sit on top of the content, so a NEW music zone is `hidden` (its seed
 * carries `display: 'hidden'`). A zone saved before `display` existed keeps
 * what it had: the card, unless its old `hideOnScreen` toggle was on.
 */
export function resolveMusicDisplay(c: { display?: unknown; hideOnScreen?: unknown }): MusicDisplay {
  if (c.display === 'hidden' || c.display === 'badge' || c.display === 'card') return c.display;
  return c.hideOnScreen === true ? 'hidden' : 'card';
}
