/**
 * Templates mixed into playlists (2026-12-11) — the pure rules for a template
 * SLIDE: a playlist item that shows a template for its duration between the
 * images and videos (manifest `kind: 'template'`, see
 * apps/api/src/screens/manifest-template.ts).
 *
 * The decisions, in one place and unit-tested without mounting the page:
 *
 * 1. A slide advances exactly like an image: the free-run heartbeat moves on
 *    when `duration_ms` has elapsed, and under frame-locked sync the conductor
 *    moves it at its timeline boundary. What is on the glass stays a pure
 *    function of (manifest, syncedNow): a slide's timeline length is its
 *    `duration_ms`, nothing about it depends on the device's own clock.
 *
 * 2. Touch inside a mixed playlist: a slide whose template is a TOUCH template
 *    receives taps (the playlist turns interactive), and while a visitor is
 *    using it the rotation waits — the slide stays on the glass until nobody
 *    has touched it for the template's own idle time (`idleResetMs`, 60 s when
 *    unset), then the playlist moves on at once. Never under sync: a synced
 *    group must stay in lockstep, so taps there never hold the rotation (the
 *    heartbeat that applies the hold is stood down while sync drives). A slide
 *    of a NON-touch template is signage: taps change nothing.
 *
 * 3. Inside a mixed playlist a slide shows its template's START page only.
 *    Page-to-page navigation (goto-scene) and the other zone tap actions
 *    belong to a template that owns the whole screen (a template playlist,
 *    which keeps its full touch behaviour unchanged); a slide does not
 *    dispatch them. Interactive widgets (a web page, website tabs) still take
 *    taps themselves, because the pointer reaches them.
 *
 * Pure: no React, no DOM, no clock of its own.
 */

/** The MIME the API sets on a template slide (TEMPLATE_ITEM_MIME). */
export const TEMPLATE_SLIDE_MIME = 'application/x-venueos-template';

/** Default idle time of a touch template, as the full-screen template uses. */
export const TEMPLATE_SLIDE_DEFAULT_IDLE_MS = 60_000;

export interface TemplateSlideLike {
  template?: { isTouchEnabled?: boolean | null; idleResetMs?: number | null } | null;
  asset?: { mimeType?: string | null } | null;
}

/** True for a playlist item that is a template slide (a renderable payload is present). */
export function isTemplateSlideItem(item: TemplateSlideLike | null | undefined): boolean {
  return !!item && !!item.template && typeof item.template === 'object';
}

/** True for a template slide whose template takes touch. */
export function templateSlideIsTouch(item: TemplateSlideLike | null | undefined): boolean {
  return isTemplateSlideItem(item) && item!.template!.isTouchEnabled === true;
}

/**
 * Whether the rotation waits on this slide because a visitor is using it.
 *
 * @param item        the slide on the glass
 * @param touchedAt   when (ms, same clock as `now`) this SAME slide was last
 *                    touched, or null if it has not been touched since it went up
 * @param now         the caller's clock
 */
export function templateSlideHeldByTouch(
  item: TemplateSlideLike | null | undefined,
  touchedAt: number | null,
  now: number,
): boolean {
  if (!templateSlideIsTouch(item) || touchedAt === null || !Number.isFinite(touchedAt)) return false;
  const raw = item!.template!.idleResetMs;
  const idle = typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? raw : TEMPLATE_SLIDE_DEFAULT_IDLE_MS;
  // A touch stamped in the future (a clock step) holds at most one idle period.
  const since = now - touchedAt;
  return since >= -idle && since < idle;
}

/**
 * The zones a slide draws: its START page — the scene marked default, else
 * the first by order — and every zone with no page; all zones for a template
 * with no pages. Same rule as the full-screen template's first render.
 */
export function templateSlideZones<Z extends { sceneId?: string | null }>(
  zones: ReadonlyArray<Z> | null | undefined,
  scenes: ReadonlyArray<{ id: string; isDefault?: boolean | null }> | null | undefined,
): Z[] {
  const all = Array.isArray(zones) ? zones.slice() : [];
  const list = Array.isArray(scenes) ? scenes : [];
  const start = list.find((s) => s && s.isDefault) || list[0] || null;
  if (!start) return all;
  return all.filter((z) => !z.sceneId || z.sceneId === start.id);
}
