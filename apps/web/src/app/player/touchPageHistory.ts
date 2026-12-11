/**
 * Touch pages on the glass: which page a tap opens, what Back does, and what
 * an unknown page id does. Pure, no DOM, no timers — the player
 * (`app/player/page.tsx`) and the builder's Preview both call it, so a page
 * walk in Preview is the walk a visitor gets on the screen.
 *
 * The model:
 *   - `current` is the page on the glass; `null` means the start page (the
 *     player's own "nothing picked yet" value).
 *   - `history` is the pages a visitor came from, oldest first. Opening a page
 *     pushes the page being left. Back pops the newest one; with nothing to
 *     pop, Back opens the start page.
 *   - Opening the start page (a Home button, Back with an empty history)
 *     starts the visit over and clears the history: Back on the start page
 *     does nothing.
 *   - The idle return clears the history too (`resetPageNav`).
 *   - A page id the template does not have (a deleted page, a page of another
 *     template, a typo in an imported template) changes nothing: the visitor
 *     stays where they are, and the caller logs it once.
 *
 * Back is the `goto-scene` action with the `PREVIOUS_PAGE` target, so every
 * path that already carries a `goto-scene` (a zone's own tap, a Button list
 * row, a kiosk board button) carries Back with no new event.
 */

/** The `goto-scene` target that means "the page the visitor came from". */
export const PREVIOUS_PAGE = '__previous__';

/** Enough for any real kiosk walk; a cap so a visitor looping two pages for
 *  an hour cannot grow memory without bound. The oldest entries drop first. */
export const PAGE_HISTORY_LIMIT = 32;

export interface PageRef {
  id: string;
  isDefault?: boolean | null;
  sortOrder?: number | null;
}

export interface PageNav {
  /** The page on the glass; null = the start page. */
  current: string | null;
  /** Pages the visitor came from, oldest first. */
  history: string[];
}

export type PageNavOutcome =
  /** A different page is now on the glass. */
  | 'moved'
  /** The request named the page already on the glass, or Back on the start page. */
  | 'same'
  /** The request named a page this template does not have: nothing changed. */
  | 'unknown';

export interface PageNavResult {
  nav: PageNav;
  outcome: PageNavOutcome;
}

export const EMPTY_PAGE_NAV: PageNav = { current: null, history: [] };

/**
 * The start page: the one marked default, else the first by sort order (the
 * first in the list among equals). The ONE start-page rule on the player:
 * the page walk below and the renderer in page.tsx (`defaultScene`) both
 * call this, so Back and the page drawn on an untouched kiosk cannot
 * disagree.
 */
export function startPage<T extends PageRef>(pages: readonly T[] | null | undefined): T | null {
  if (!Array.isArray(pages) || pages.length === 0) return null;
  const marked = pages.find((p) => !!p && !!p.isDefault);
  if (marked) return marked;
  let first: T | null = null;
  for (const p of pages) {
    if (!p) continue;
    if (!first || (p.sortOrder ?? 0) < (first.sortOrder ?? 0)) first = p;
  }
  return first;
}

/** The start page's id (see startPage). */
export function startPageId(pages: readonly PageRef[] | null | undefined): string | null {
  const p = startPage(pages);
  return p ? p.id : null;
}

/** The idle return, a new template, a new playlist: back to the start, no history. */
export function resetPageNav(): PageNav {
  return { current: null, history: [] };
}

/**
 * Apply one page request (`goto-scene` target) to the visitor's walk.
 * Never throws; an unusable request returns the walk unchanged.
 */
export function navigatePage(
  nav: PageNav,
  requested: unknown,
  pages: readonly PageRef[] | null | undefined,
): PageNavResult {
  const list = Array.isArray(pages) ? pages : [];
  const start = startPageId(list);
  const here = nav.current ?? start;
  const known = (id: string) => list.some((p) => p.id === id);
  // Pages the visitor came from that the template has since lost (a manifest
  // swap mid-visit) are skipped, never opened.
  const cleanHistory = nav.history.filter((id) => known(id));

  if (typeof requested !== 'string' || !requested) {
    return { nav, outcome: 'unknown' };
  }

  if (requested === PREVIOUS_PAGE) {
    if (!start) return { nav, outcome: 'same' };
    const history = cleanHistory.slice();
    let back: string | undefined;
    while (history.length > 0) {
      const candidate = history.pop() as string;
      if (candidate !== here) { back = candidate; break; }
    }
    if (back === undefined || back === start) {
      // Nothing left to go back to: the start page, and the visit starts over.
      return { nav: { current: null, history: [] }, outcome: here === start ? 'same' : 'moved' };
    }
    return { nav: { current: back, history }, outcome: 'moved' };
  }

  if (!known(requested)) return { nav, outcome: 'unknown' };

  if (requested === start) {
    // Home: the visit starts over.
    return { nav: { current: null, history: [] }, outcome: here === start ? 'same' : 'moved' };
  }

  if (requested === here) return { nav, outcome: 'same' };

  const history = here ? cleanHistory.concat(here) : cleanHistory.slice();
  while (history.length > PAGE_HISTORY_LIMIT) history.shift();
  return { nav: { current: requested, history }, outcome: 'moved' };
}

/**
 * What touch analytics records as a tap's target. A Back tap's target is
 * PREVIOUS_PAGE; it reports the page Back opens instead (computed from the
 * walk as it is at the tap, before the scene-change listener moves it), so
 * the report shows where visitors went back to. With no pages known it
 * keeps the PREVIOUS_PAGE literal. Every other target is passed through.
 */
export function analyticsTargetFor(
  type: unknown,
  target: string | undefined,
  nav: PageNav,
  pages: readonly PageRef[] | null | undefined,
): string | undefined {
  if (type !== 'goto-scene' || target !== PREVIOUS_PAGE) return target;
  const list = Array.isArray(pages) ? pages : [];
  const start = startPageId(list);
  if (!start) return target;
  const after = navigatePage(nav, PREVIOUS_PAGE, list).nav;
  return after.current ?? start;
}

/**
 * Back tiles saved before Back meant "the previous page" were linked to the
 * start page when dropped (`defaultTapActionFor`). On the glass a Back tile
 * linked to the start page means "go back", which is what the visitor reads
 * on it; a Back tile the operator pointed at another page keeps that page.
 */
export function tapTargetForZone(
  action: { type?: unknown; target?: unknown } | null | undefined,
  zoneConfig: unknown,
  pages: readonly PageRef[] | null | undefined,
): unknown {
  if (!action || action.type !== 'goto-scene') return action?.target;
  const variant = zoneConfig && typeof zoneConfig === 'object'
    ? String((zoneConfig as { variant?: unknown }).variant ?? '').toLowerCase().replace(/^touch-/, '')
    : '';
  if (variant === 'back' && action.target === startPageId(pages)) return PREVIOUS_PAGE;
  return action.target;
}

/** "Are you still there?" lead time before the idle return, in ms. 0 = no
 *  notice (an idle return so short a notice would be most of it). */
export function stillThereLeadMs(idleResetMs: number): number {
  if (!Number.isFinite(idleResetMs) || idleResetMs < 15_000) return 0;
  return Math.min(10_000, Math.floor(idleResetMs / 4));
}

/** The still-there notice's own layer (`data-touch-still-there` in page.tsx). */
export const STILL_THERE_SELECTOR = '[data-touch-still-there]';

/**
 * Whether a pointerdown may hide the "Are you still there?" notice from the
 * window listener. Not when it lands on the notice itself: hiding it on
 * pointerdown re-renders before the click, so the click (on a touch screen,
 * a fresh hit test at tap time) would land on the tile UNDER the notice and
 * open a page the visitor never meant to tap. The notice hides itself in its
 * own onClick instead, which swallows that click. A key always hides it.
 */
export function pointerDownHidesStillThere(target: EventTarget | null | undefined): boolean {
  const el = target as { closest?: (sel: string) => unknown } | null | undefined;
  if (!el || typeof el.closest !== 'function') return true;
  try { return !el.closest(STILL_THERE_SELECTOR); } catch { return true; }
}
