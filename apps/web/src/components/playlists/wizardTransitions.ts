/**
 * Slide transitions chosen in the new-playlist wizard (2026-12-11).
 *
 * Greg: set the transition for image items right where the playlist is built.
 * Nothing here is new player behaviour — it only writes the field the player
 * already reads:
 *
 *   - `PlaylistItem.transitionType` is per ITEM (schema.prisma). There is no
 *     playlist-level column, so the wizard's "Image transition" is a default
 *     it copies onto each image when it saves, and a row may override it.
 *   - The player (app/player/page.tsx, the slide `trans` line) draws exactly
 *     FADE, SLIDE_LEFT, SLIDE_RIGHT, SLIDE_UP, SLIDE_DOWN; anything else cuts.
 *     NONE is listed because the editor already offers it and it cuts.
 *   - A video gets NO transition: the player cuts every normal-playlist video
 *     ("Videos switch directly when the next frame is ready"), so the wizard
 *     neither offers one nor writes one — a video row sends `null`, exactly
 *     what the wizard sent before this change. Audio has no picture to move.
 */

export const WIZARD_TRANSITIONS = ['NONE', 'FADE', 'SLIDE_LEFT', 'SLIDE_RIGHT', 'SLIDE_UP', 'SLIDE_DOWN'] as const;
export type WizardTransition = (typeof WIZARD_TRANSITIONS)[number];

/** The player's own fallback when an item carries no transition. */
export const DEFAULT_IMAGE_TRANSITION: WizardTransition = 'FADE';

/** i18n key (playlistsPage.*) for each option — the editor's existing labels. */
export const TRANSITION_LABEL_KEY: Record<WizardTransition, string> = {
  NONE: 'transNone',
  FADE: 'transFade',
  SLIDE_LEFT: 'transSlideLeft',
  SLIDE_RIGHT: 'transSlideRight',
  SLIDE_UP: 'transSlideUp',
  SLIDE_DOWN: 'transSlideDown',
};

export function isWizardTransition(value: unknown): value is WizardTransition {
  return typeof value === 'string' && (WIZARD_TRANSITIONS as readonly string[]).includes(value);
}

/** True when the item is shown as a still slide the player can transition. */
export function takesTransition(mimeType: string | null | undefined): boolean {
  const mime = typeof mimeType === 'string' ? mimeType : '';
  return !mime.startsWith('video/') && !mime.startsWith('audio/');
}

/**
 * What one item saves as `transitionType`: video and audio `null` (unchanged),
 * anything else its own override, else the playlist default.
 */
export function itemTransitionToSave(
  mimeType: string | null | undefined,
  override: string | null | undefined,
  playlistDefault: WizardTransition,
): WizardTransition | null {
  if (!takesTransition(mimeType)) return null;
  return isWizardTransition(override) ? override : playlistDefault;
}
