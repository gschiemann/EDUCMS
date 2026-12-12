/**
 * Which page of a multi-page template is on the glass, and which pages a
 * Touch-off board rotates through. Pure, no DOM, no timers, no network: the
 * player (`app/player/page.tsx`) derives both from the CURRENT content on
 * every render and re-derives them whenever that content changes, so a new
 * content revision under the same template id is reconciled at once.
 *
 * Owner-reported bugs this replaces (2026-12-12):
 *   1. Touch off, the start page empty, one other page with content: the
 *      rotation dropped the empty page and stopped (one page left), but the
 *      renderer still drew the empty start page — a blank screen.
 *   2. Touch on, a revision removed the page the visitor was on: the stale
 *      page id filtered every page's zones out, a shared footer hid the
 *      empty-page notice, and only the footer stayed.
 *   3. Touch off, a revision added a second page to a running board: the
 *      rotation timer was set up only when the template id changed, so it
 *      never started until a reload.
 *
 * The model:
 *   - A zone with a page id belongs to that page; a zone with none is shared
 *     and drawn on every page (a footer). A page is POPULATED when it has at
 *     least one zone of its own: shared zones alone do not make a page worth
 *     showing (it would be the footer on an empty board).
 *   - `requested` is the page the player last asked for (`currentSceneId`;
 *     null = the start page). It may be stale: a page a newer revision
 *     deleted is treated as no request at all.
 *   - Touch on: the visitor's page is kept while it exists (an empty one gets
 *     the empty-page notice). Otherwise the start page — unless it would draw
 *     nothing at all while another page has content.
 *   - Touch off: only populated pages are shown. The requested page if it is
 *     one, else the start page if it is one, else the first populated page.
 *     With no populated page the start page is drawn (its shared zones).
 */

import { startPage, type PageNav, type PageRef } from './touchPageHistory';

export interface PageZone {
  sceneId?: string | null;
}

/** About 8 s a page on a Touch-off board. */
export const PAGE_ROTATION_MS = 8000;

function pageList<T extends PageRef>(pages: readonly T[] | null | undefined): T[] {
  return Array.isArray(pages) ? pages.filter((p): p is T => !!p && typeof p.id === 'string' && !!p.id) : [];
}

function zoneList(zones: readonly PageZone[] | null | undefined): PageZone[] {
  return Array.isArray(zones) ? zones.filter((z): z is PageZone => !!z) : [];
}

function hasOwnZones(pageId: string, zones: readonly PageZone[]): boolean {
  return zones.some((z) => z.sceneId === pageId);
}

function hasSharedZones(zones: readonly PageZone[]): boolean {
  return zones.some((z) => !z.sceneId);
}

/**
 * The populated pages in play order: by sort order, list order among equals.
 * Ids only.
 */
export function playablePages(
  pages: readonly PageRef[] | null | undefined,
  zones: readonly PageZone[] | null | undefined,
): string[] {
  const zs = zoneList(zones);
  return pageList(pages)
    .map((p, i) => ({ p, i }))
    .sort((a, b) => ((a.p.sortOrder ?? 0) - (b.p.sortOrder ?? 0)) || (a.i - b.i))
    .filter(({ p }) => hasOwnZones(p.id, zs))
    .map(({ p }) => p.id);
}

export interface ActivePageInput {
  pages: readonly PageRef[] | null | undefined;
  zones: readonly PageZone[] | null | undefined;
  /** The page last asked for (`currentSceneId`); null = the start page. */
  requested: string | null | undefined;
  isTouch: boolean;
}

/**
 * The page to draw now, or null when the template has no pages (a legacy
 * board: every zone is drawn).
 */
export function resolveActivePage(input: ActivePageInput): string | null {
  const list = pageList(input.pages);
  if (list.length === 0) return null;
  const zs = zoneList(input.zones);
  const start = startPage(list)?.id ?? null;
  const requested = typeof input.requested === 'string' && list.some((p) => p.id === input.requested)
    ? input.requested
    : null;
  const playable = playablePages(list, zs);

  if (input.isTouch) {
    if (requested) return requested;
    // The start page, unless it would draw nothing while another page has
    // content: never a blank kiosk when there is something to show.
    if (start && !hasOwnZones(start, zs) && !hasSharedZones(zs) && playable.length > 0) return playable[0];
    return start;
  }

  if (requested && playable.includes(requested)) return requested;
  if (start && playable.includes(start)) return start;
  if (playable.length > 0) return playable[0];
  return start;
}

/**
 * The page a Touch-off rotation moves to next, from the page drawn now
 * (computed from `requested` with the same rule as resolveActivePage, so a
 * stale request continues from what is on the glass). Null when there is
 * nothing to rotate (fewer than two populated pages, or touch on).
 */
export function nextRotationPage(input: ActivePageInput): string | null {
  if (input.isTouch) return null;
  const order = playablePages(input.pages, input.zones);
  if (order.length < 2) return null;
  const here = resolveActivePage(input);
  const idx = here ? order.indexOf(here) : -1;
  return order[(idx + 1) % order.length];
}

/**
 * A key that changes exactly when the rotation must be set up again: touch
 * mode, the start page, or the ordered populated pages. Empty when no timer
 * is needed. A revision that only changes a page's content keeps the key,
 * so the running timer is neither restarted nor duplicated.
 */
export function rotationKey(
  pages: readonly PageRef[] | null | undefined,
  zones: readonly PageZone[] | null | undefined,
  isTouch: boolean,
): string {
  if (isTouch) return '';
  const order = playablePages(pages, zones);
  if (order.length < 2) return '';
  return `${startPage(pageList(pages))?.id ?? ''}>${order.join('|')}`;
}

/**
 * A visitor's page walk against a new content revision: a page that still
 * exists is kept with its Back history (minus pages that are gone); a page
 * that is gone sends the visitor to the start page and the visit starts
 * over. Returns the same object when nothing changed.
 */
export function reconcilePageNav(nav: PageNav, pages: readonly PageRef[] | null | undefined): PageNav {
  const list = pageList(pages);
  const known = (id: string) => list.some((p) => p.id === id);
  if (nav.current !== null && !known(nav.current)) return { current: null, history: [] };
  const history = nav.history.filter(known);
  if (history.length === nav.history.length) return nav;
  return { current: nav.current, history };
}

/**
 * The `currentSceneId` to keep after a content revision: unchanged while the
 * page exists, else null (the start page).
 */
export function reconcileRequestedPage(
  requested: string | null | undefined,
  pages: readonly PageRef[] | null | undefined,
): string | null {
  if (typeof requested !== 'string' || !requested) return null;
  return pageList(pages).some((p) => p.id === requested) ? requested : null;
}
