/**
 * Pages — the operator-facing name for the template's SCENES (2026-10-12).
 *
 * Owner: "SCENES → 'Pages' (rename everywhere user-facing): build it like
 * Canva / PowerPoint / Intuiface." The data model is unchanged — a page IS a
 * `TemplateScene` row, a zone's `sceneId` says which page it is on (null =
 * the shared layer, shown on every page) and a "Go to page" tap is the
 * existing `goto-scene` touch action. Only the words and the surfaces moved.
 *
 * Pages only make sense on an interactive (touch) screen, so the Pages tab
 * and the page strip are hidden unless the template is interactive — touch
 * mode on, a tap action somewhere, or more than one page already (existing
 * multi-page data must never become unreachable).
 */
import type { TemplateScene, Zone } from './types';
import { PREVIOUS_PAGE } from '@/app/player/touchPageHistory';

export function isInteractiveTemplate(s: {
  isTouchEnabled: boolean;
  scenes: TemplateScene[];
  zones: Pick<Zone, 'touchAction'>[];
}): boolean {
  if (s.isTouchEnabled) return true;
  if ((s.scenes?.length ?? 0) >= 2) return true;
  return s.zones.some((z) => !!z.touchAction);
}

/** Pages in strip order: sortOrder, then the default first, then name. */
export function sortPages(scenes: TemplateScene[]): TemplateScene[] {
  return scenes.slice().sort((a, b) =>
    (a.sortOrder ?? 0) - (b.sortOrder ?? 0)
    || Number(b.isDefault) - Number(a.isDefault)
    || a.name.localeCompare(b.name));
}

/** The first "Page N" name not already taken. `label(n)` localises it. */
export function nextPageName(scenes: TemplateScene[], label: (n: number) => string): string {
  const taken = new Set(scenes.map((s) => s.name.trim().toLowerCase()));
  for (let n = scenes.length + 1; n < scenes.length + 500; n++) {
    const name = label(n);
    if (!taken.has(name.trim().toLowerCase())) return name;
  }
  return label(scenes.length + 1);
}

/**
 * The sortOrder writes that move page `id` one step left (-1) or right (+1).
 * Renumbers 0..n-1 in the new order and returns only the rows that change,
 * so legacy pages that all share sortOrder 0 get a real order on first move.
 */
export function reorderPages(scenes: TemplateScene[], id: string, dir: -1 | 1): Array<{ sceneId: string; sortOrder: number }> {
  const list = sortPages(scenes);
  const i = list.findIndex((s) => s.id === id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= list.length) return [];
  [list[i], list[j]] = [list[j], list[i]];
  const out: Array<{ sceneId: string; sortOrder: number }> = [];
  list.forEach((s, idx) => { if (s.sortOrder !== idx) out.push({ sceneId: s.id, sortOrder: idx }); });
  return out;
}

/** Zones a page shows on its own (not counting the shared layer). */
export function zonesOnPage(zones: Zone[], sceneId: string | null): Zone[] {
  return zones.filter((z) => (z.sceneId ?? null) === sceneId);
}

/**
 * Is this zone on the canvas the operator is editing? (2026-12-12)
 *
 * The editor's own viewport filter (BuilderCanvas): a page shows its own
 * widgets plus the shared layer (sceneId null); the "Shared" view
 * (activeSceneId null) shows only the shared layer. Every page-aware edit —
 * the Layers list, Delete, paste, layer order — asks this, so nothing acts on
 * a widget the operator cannot see (owner-reported bugs: Layers deleted a
 * Home widget from the Events page; "Bring forward" spent its step on a
 * widget from another page).
 */
export function zoneVisibleInEditor(z: { sceneId?: string | null }, activeSceneId: string | null): boolean {
  if (!z.sceneId) return true;
  return activeSceneId !== null && z.sceneId === activeSceneId;
}

/** Widget types an operator reads as "a button" — they get the
 *  "When tapped → Go to page" control at the top of Properties. Any other
 *  zone can still be given a tap action further down. */
export function isTapTargetZone(z: Pick<Zone, 'widgetType' | 'touchAction'>): boolean {
  const t = String(z.widgetType || '').toUpperCase();
  return t === 'TOUCH_POINT' || t.startsWith('TOUCH_') || t.includes('BUTTON') || !!z.touchAction;
}

// ── 2026-12-02 — "a basic user builds a touch template from scratch" ───────

type PageLike = { id: string; isDefault?: boolean; sortOrder?: number };
type TapLike = { touchAction?: unknown };

function goToPageTarget(z: TapLike): string {
  const a = z.touchAction as { type?: string; target?: string } | null | undefined;
  return a && a.type === 'goto-scene' && typeof a.target === 'string' ? a.target : '';
}

/**
 * The page a screen opens on: the marked start page; with none marked (pages
 * made before the first one was auto-marked), the first in strip order. Same
 * answer as the player (`scenes.find(isDefault) || scenes[0]`; the API
 * returns pages by sortOrder).
 */
export function startPage<T extends PageLike>(scenes: readonly T[] | null | undefined): T | null {
  const list = (scenes || []).slice().sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
  return list.find((s) => !!s.isDefault) || list[0] || null;
}

/**
 * What a screen draws for one page: that page's own widgets plus the shared
 * ones. `currentSceneId` null = the start page. No pages at all = every zone
 * (a plain single-page template). This is the player's own filter
 * (app/player/page.tsx, "scene-aware zone filter"), so Preview, thumbnails
 * and the screen agree about which widgets are on the glass.
 */
export function zonesForPage<Z extends { sceneId?: string | null }>(
  zones: readonly Z[],
  scenes: readonly PageLike[] | null | undefined,
  currentSceneId: string | null,
): Z[] {
  const active = currentSceneId || startPage(scenes)?.id || null;
  if (!active) return zones.slice();
  return zones.filter((z) => !z.sceneId || z.sceneId === active);
}

// ── Page links kept INSIDE a widget (2026-12-03) ───────────────────────────
// A zone's own "When tapped" is `zone.touchAction`. Two widgets also keep a
// page link in their config: a Button list row ("Opens page" =
// `buttons[i].goToPage`, or an older row's `action`), and a Button saved
// before "When tapped" moved to the zone (`config.action`). The screen follows
// all of them (TouchMenuWidget / TouchButtonWidget), so everything that asks
// "what opens this page?" has to count all of them: the delete dialog, the
// clean-up after a delete, Review. The API's scene delete clears the same
// links (apps/api/src/templates/scene-links.ts — keep the two in step).
// 2026-12-11: Directory search entries and Floor map pins keep one too
// (`entries[i].goToPage`, `pins[i].goToPage`), and "Save as copy" points every
// one of these at the copy's own pages (configWithPageLinksRemapped).

type ConfigLike = { defaultConfig?: unknown };

function gotoSceneTarget(action: unknown): string {
  const a = action as { type?: unknown; target?: unknown } | null | undefined;
  return a && typeof a === 'object' && a.type === 'goto-scene' && typeof a.target === 'string' ? a.target.trim() : '';
}

/** A link target that names no page: Back (`PREVIOUS_PAGE`). Delete and copy
 *  leave it exactly as it is. */
function isPageSentinel(target: string): boolean {
  return target === PREVIOUS_PAGE;
}

/** The page one Button list row opens on a screen ('' = none). A row's own
 *  `action` wins over "Opens page", exactly as TouchMenuWidget fires it. */
export function rowPageTarget(row: unknown): string {
  const r = row as { goToPage?: unknown; action?: unknown } | null | undefined;
  if (!r || typeof r !== 'object') return '';
  if (r.action && typeof r.action === 'object') return gotoSceneTarget(r.action);
  return typeof r.goToPage === 'string' ? r.goToPage.trim() : '';
}

export type ConfigPageLink = {
  /** The page id the link opens. */
  target: string;
  /** Row index for a Button list row; -1 for the widget's own saved action. */
  row: number;
  /** The row's label, for a message a person reads. */
  label: string;
};

/** The page lists that keep a plain `goToPage` per item (2026-12-11):
 *  Directory search entries (`entries[i]`, named by `name`) and Floor map pins
 *  (`pins[i]`, named by `label`). The screen opens that page on a tap
 *  (DirectorySearchTouchWidget / FloorMapTouchWidget). */
const GO_TO_PAGE_LISTS: ReadonlyArray<{ key: 'entries' | 'pins'; labelKey: 'name' | 'label' }> = [
  { key: 'entries', labelKey: 'name' },
  { key: 'pins', labelKey: 'label' },
];

/** Every page link kept inside a widget's config (see the note above). */
export function configPageLinks(defaultConfig: unknown): ConfigPageLink[] {
  const cfg = defaultConfig as { action?: unknown; buttons?: unknown; label?: unknown; entries?: unknown; pins?: unknown } | null | undefined;
  if (!cfg || typeof cfg !== 'object') return [];
  const out: ConfigPageLink[] = [];
  const own = gotoSceneTarget(cfg.action);
  if (own) out.push({ target: own, row: -1, label: typeof cfg.label === 'string' ? cfg.label : '' });
  if (Array.isArray(cfg.buttons)) cfg.buttons.forEach((b, i) => {
    const target = rowPageTarget(b);
    const label = (b as { label?: unknown } | null)?.label;
    if (target) out.push({ target, row: i, label: typeof label === 'string' ? label : '' });
  });
  for (const { key, labelKey } of GO_TO_PAGE_LISTS) {
    const list = cfg[key];
    if (!Array.isArray(list)) continue;
    list.forEach((item, i) => {
      const it = item as Record<string, unknown> | null;
      if (!it || typeof it !== 'object') return;
      const target = typeof it.goToPage === 'string' ? it.goToPage.trim() : '';
      const label = it[labelKey];
      if (target) out.push({ target, row: i, label: typeof label === 'string' ? label : '' });
    });
  }
  return out;
}

/**
 * Every page link inside `defaultConfig` passed through `retarget`: the same
 * id back keeps the link, another id points it there, '' removes it (the row,
 * entry or pin keeps everything else and goes back to "Nothing"). Returns the
 * SAME object when nothing changed, so callers can tell by identity.
 */
function retargetConfigPageLinks<C>(defaultConfig: C, retargetPage: (target: string) => string): C {
  // Ids are compared trimmed (the widgets trim what they open); Back and an
  // empty link are never touched.
  const retarget = (t: string): string => (!t || isPageSentinel(t) ? t : retargetPage(t));
  const cfg = defaultConfig as unknown as Record<string, unknown> | null | undefined;
  if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) return defaultConfig;
  let next: Record<string, unknown> | null = null;
  const own = gotoSceneTarget(cfg.action);
  if (own) {
    const to = retarget(own);
    if (to !== own) {
      next = { ...cfg };
      if (to) next.action = { ...(cfg.action as Record<string, unknown>), target: to };
      else delete next.action;
    }
  }
  const retargetItem = (item: unknown, withAction: boolean): unknown => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return item;
    const row = item as Record<string, unknown>;
    let clean: Record<string, unknown> | null = null;
    const act = withAction ? gotoSceneTarget(row.action) : '';
    if (act) {
      const to = retarget(act);
      if (to !== act) {
        clean = { ...row };
        if (to) clean.action = { ...(row.action as Record<string, unknown>), target: to };
        else delete clean.action;
      }
    }
    const page = typeof row.goToPage === 'string' ? row.goToPage.trim() : '';
    if (page) {
      const to = retarget(page);
      if (to !== page) {
        clean = clean ?? { ...row };
        if (to) clean.goToPage = to;
        else delete clean.goToPage;
      }
    }
    return clean ?? item;
  };
  for (const [key, withAction] of [['buttons', true], ['entries', false], ['pins', false]] as const) {
    const list = cfg[key];
    if (!Array.isArray(list)) continue;
    const rows = list.map((item) => retargetItem(item, withAction));
    if (rows.some((r, i) => r !== list[i])) next = { ...(next ?? cfg), [key]: rows };
  }
  return (next ?? cfg) as unknown as C;
}

/**
 * `defaultConfig` with every link to `sceneId` removed: the row keeps its
 * label, colours and place and goes back to "Nothing". Returns the SAME object
 * when there was nothing to remove, so callers can tell by identity.
 */
export function configWithoutPageLinks<C>(defaultConfig: C, sceneId: string): C {
  if (!sceneId) return defaultConfig;
  return retargetConfigPageLinks(defaultConfig, (t) => (t === sceneId ? '' : t));
}

/**
 * `defaultConfig` for a copy of the board: every page link points at the
 * copy's page (`ids`: source page id → copy's page id). A link to a page the
 * copy does not have is removed — it must never keep pointing at a page of
 * the board it was copied from. Same object back when nothing changed.
 */
export function configWithPageLinksRemapped<C>(defaultConfig: C, ids: ReadonlyMap<string, string>): C {
  return retargetConfigPageLinks(defaultConfig, (t) => ids.get(t) || '');
}

/** A zone's own "When tapped" for a copy of the board: a Go to page points
 *  at the copy's page, or is dropped (null) when the copy has no such page.
 *  Any other action comes back as it is. */
export function touchActionRemapped<A>(action: A, ids: ReadonlyMap<string, string>): A | null {
  if (action == null) return null;
  const target = gotoSceneTarget(action);
  if (!target || isPageSentinel(target)) return action;
  const to = ids.get(target);
  return to ? ({ ...(action as unknown as Record<string, unknown>), target: to } as unknown as A) : null;
}

/** The calls "Save as copy" makes to give the copy its pages. */
export type PageCopyApi = {
  /** The copy's pages as the API has them (normally none yet). */
  listPages: () => Promise<Array<{ id?: string; name?: string; isDefault?: boolean }> | null | undefined>;
  createPage: (name: string) => Promise<{ id?: string } | null | undefined>;
  markStart: (pageId: string) => Promise<unknown>;
};

/**
 * Gives a fresh copy every page of the source (owner-reported bug,
 * 2026-12-12): in strip order, with the copy of the source's start page
 * marked as the start page. Returns source page id → copy page id, and the
 * names of the source pages the copy did NOT get whole (a page that could not
 * be made, or a start page that could not be marked when it is not first in
 * order — the screen would open on another page).
 *
 * This used to swallow every failure ("pages are best-effort"): a page that
 * failed was skipped, its widgets became shared and every link to it was
 * cleared, and the copy was opened as if it were whole. The caller now fails
 * the save when `missing` is not empty.
 */
export async function copyPagesToTemplate(
  scenes: TemplateScene[],
  api: PageCopyApi,
): Promise<{ pageIds: Map<string, string>; missing: string[] }> {
  const pageIds = new Map<string, string>();
  const missing: string[] = [];
  const src = sortPages(scenes || []);
  if (src.length === 0) return { pageIds, missing };
  const srcStart = startPage(src);
  let existing: Array<{ id?: string; name?: string; isDefault?: boolean }> = [];
  try {
    existing = (await api.listPages()) || [];
  } catch {
    // A failed read only means every page is created below; a clash with a
    // page the copy already had fails that page's create, which is reported.
  }
  const existingStart = existing.find((s) => s.isDefault && s.id);
  if (srcStart && existingStart?.id) pageIds.set(srcStart.id, existingStart.id);
  // 2026-12-12 — finishing a copy an earlier attempt started ("Try again"):
  // a page that attempt already made is used, not made a second time. Matched
  // by name, each existing page at most once (two pages may share a name).
  const taken = new Set<string>(pageIds.values());
  const reuse = (name: string): string | undefined => {
    const hit = existing.find((e) => e.id && e.name === name && !taken.has(e.id));
    if (hit?.id) taken.add(hit.id);
    return hit?.id;
  };
  for (const s of src) {
    if (pageIds.has(s.id)) continue;
    const already = reuse(s.name);
    if (already) {
      pageIds.set(s.id, already);
      continue;
    }
    let made: { id?: string } | null | undefined;
    try {
      made = await api.createPage(s.name);
    } catch {
      made = null;
    }
    if (!made?.id) {
      missing.push(s.name);
      continue;
    }
    pageIds.set(s.id, made.id);
    if (s.id === srcStart?.id) {
      try {
        await api.markStart(made.id);
      } catch {
        // The screen opens on the first page in order when none is marked, so
        // this is only a loss when the start page is not first.
        if (src[0]?.id !== s.id) missing.push(s.name);
      }
    }
  }
  return { pageIds, missing };
}

/** Zones that open `sceneId`: by their own tap, or from inside (a Button list
 *  row, an older Button's saved action). */
export function zonesLinkingTo<Z extends TapLike & ConfigLike>(zones: readonly Z[], sceneId: string): Z[] {
  return zones.filter((z) => goToPageTarget(z) === sceneId || configPageLinks(z.defaultConfig).some((l) => l.target === sceneId));
}

/**
 * A page delete applied to the builder's own copy: the page's widgets go with
 * it (the API deletes them too) and every button or Button list row that
 * opened it goes back to "does nothing" instead of pointing at a page that no
 * longer exists.
 */
export function zonesAfterPageDelete<Z extends TapLike & ConfigLike & { sceneId?: string | null }>(zones: readonly Z[], sceneId: string): Z[] {
  return zones
    .filter((z) => (z.sceneId ?? null) !== sceneId)
    .map((z) => {
      const cfg = configWithoutPageLinks(z.defaultConfig, sceneId);
      const tapDead = goToPageTarget(z) === sceneId;
      if (!tapDead && cfg === z.defaultConfig) return z;
      return { ...z, ...(tapDead ? { touchAction: null } : {}), ...(cfg !== z.defaultConfig ? { defaultConfig: cfg } : {}) };
    });
}

/** Tiles a visitor reads as "take me back": dropped already linked to the start page. */
const BACK_TO_START_VARIANTS = new Set(['home', 'back', 'close']);

/**
 * The tap a freshly dropped touch tile starts with. A Home / Back / Close
 * button on a template that has a start page opens that page (the operator
 * can change it under "When tapped"). Everything else starts with no action.
 */
export function defaultTapActionFor(
  variantId: string | undefined,
  scenes: readonly PageLike[] | null | undefined,
): { type: 'goto-scene'; target: string } | null {
  const v = String(variantId || '').toLowerCase().replace(/^touch-/, '');
  if (!BACK_TO_START_VARIANTS.has(v)) return null;
  const start = startPage(scenes);
  return start ? { type: 'goto-scene', target: start.id } : null;
}

/** Page ids a wired kiosk-board button opens (`actionOverrides[key]` with a
 *  Go to page). The player runs those through the same dispatcher as a
 *  zone's own tap (page.tsx `onKioskAction` → `dispatchTouchAction`). */
function kioskPageTargets(defaultConfig: unknown): string[] {
  const cfg = defaultConfig as { actionOverrides?: unknown } | null | undefined;
  const map = cfg && typeof cfg === 'object' ? cfg.actionOverrides : null;
  if (!map || typeof map !== 'object' || Array.isArray(map)) return [];
  return Object.values(map as Record<string, unknown>).map(gotoSceneTarget).filter(Boolean);
}

/** Every page a tap on this zone can open on a screen: its own "When
 *  tapped", the links kept inside it (configPageLinks) and a kiosk board's
 *  wired buttons. Back is left out — it only returns to a page the visitor
 *  has already seen. */
function pagesOpenedBy(z: TapLike & ConfigLike): string[] {
  const out = [goToPageTarget(z).trim(), ...configPageLinks(z.defaultConfig).map((l) => l.target), ...kioskPageTargets(z.defaultConfig)];
  return out.filter((t) => !!t && !isPageSentinel(t));
}

/**
 * The pages a visitor can get to on a touch screen (owner-reported bug,
 * 2026-12-12): a walk from the start page, following the links on each page
 * reached. A page's links are its own widgets' links plus the shared layer's
 * (shown on every page). A link on a page nobody reaches reaches nothing:
 * two pages that only link to each other stay out. Back opens only pages
 * already reached, so it adds none.
 */
export function reachablePageIds<S extends PageLike>(
  scenes: readonly S[],
  zones: ReadonlyArray<TapLike & ConfigLike & { sceneId?: string | null }>,
): Set<string> {
  const known = new Set(scenes.map((s) => s.id));
  const start = startPage(scenes);
  const reached = new Set<string>();
  if (!start) return reached;
  const linksFrom = new Map<string, string[]>();
  const shared: string[] = [];
  for (const z of zones) {
    const targets = pagesOpenedBy(z);
    if (targets.length === 0) continue;
    const on = z.sceneId ?? null;
    if (!on) shared.push(...targets);
    else linksFrom.set(on, (linksFrom.get(on) ?? []).concat(targets));
  }
  const queue = [start.id];
  reached.add(start.id);
  for (const t of shared) if (known.has(t) && !reached.has(t)) { reached.add(t); queue.push(t); }
  while (queue.length > 0) {
    const page = queue.shift() as string;
    for (const t of linksFrom.get(page) ?? []) {
      if (known.has(t) && !reached.has(t)) { reached.add(t); queue.push(t); }
    }
  }
  return reached;
}

/** Pages a visitor cannot get to from the start page (see reachablePageIds). */
export function unreachablePages<S extends PageLike>(
  scenes: readonly S[],
  zones: ReadonlyArray<TapLike & ConfigLike & { sceneId?: string | null }>,
): S[] {
  if (scenes.length < 2) return [];
  const reached = reachablePageIds(scenes, zones);
  return scenes.filter((s) => !reached.has(s.id));
}

// ── A document put back over a different set of pages (2026-12-13) ──────────
// A version restore removes the pages the version did not have and makes the
// ones it did under NEW ids; a page delete is saved at once. Neither can be
// undone from the editor. Two things use the helpers below: the restore
// itself (a changed page set ends the undo history) and a kept copy or draft
// being applied (its widgets may sit on pages that are gone).

type PageRef = { id: string; name?: string | null };

/** True when both lists hold exactly the same page ids. Names and order are
 *  not compared: a rename or a move is the same set of pages. */
export function samePageSet(a: readonly { id: string }[] | null | undefined, b: readonly { id: string }[] | null | undefined): boolean {
  const ids = new Set((a || []).map((p) => p.id));
  const other = b || [];
  return ids.size === new Set(other.map((p) => p.id)).size && other.every((p) => ids.has(p.id));
}

export type PageFit<Z> = {
  /** The zones, fitted to the pages that exist. Never fewer than came in. */
  zones: Z[];
  /** False = every page the zones name exists; `zones` is the input, as it was. */
  changed: boolean;
  /** Widgets whose page is gone: they are put on "Shared" (no page). */
  toShared: number;
  /** Names of those pages, when the document recorded them. */
  goneNames: string[];
  /** Widgets whose page was removed and made again (one page with that name
   *  exists now): they go on that page. */
  rejoined: number;
  rejoinedNames: string[];
  /** Links ("When tapped", list rows, entries, pins) to a page that is gone: cleared. */
  linksCleared: number;
};

/**
 * Fit a stored document's zones (a kept copy, a recovery draft) to the pages
 * the design has NOW. `docPages` is what the document recorded about its own
 * pages (id and name; absent on a draft written before 2026-12-13).
 *
 * A page id that no longer exists is matched to the ONE current page with the
 * same name that the document did not itself know under another id (the page
 * a restore made again); otherwise the page is gone, its widgets go to
 * "Shared" and links to it are cleared. Nothing is ever dropped, and the
 * counts are returned so the caller can say all of it BEFORE applying
 * (`changed` true = ask first).
 */
export function fitZonesToPages<Z extends TapLike & ConfigLike & { sceneId?: string | null }>(
  zones: readonly Z[],
  docPages: readonly PageRef[] | null | undefined,
  livePages: readonly PageRef[],
): PageFit<Z> {
  const live = new Set(livePages.map((p) => p.id));
  const docNames = new Map((docPages || []).map((p) => [p.id, (p.name || '').trim()]));
  const ids = new Map<string, string>(livePages.map((p) => [p.id, p.id]));
  const resolve = (id: string): string | null => {
    if (ids.has(id)) return ids.get(id) as string;
    const name = docNames.get(id);
    if (!name) return null;
    const same = livePages.filter((p) => (p.name || '').trim() === name && !docNames.has(p.id));
    if (same.length !== 1) return null;
    ids.set(id, same[0].id);
    return same[0].id;
  };
  const gone = new Set<string>();
  const back = new Set<string>();
  let toShared = 0;
  let rejoined = 0;
  let linksCleared = 0;
  const linkEnds = (target: string) => {
    if (!target || isPageSentinel(target) || live.has(target)) return;
    if (resolve(target) === null) linksCleared += 1;
  };
  for (const z of zones) {
    linkEnds(goToPageTarget(z).trim());
    for (const l of configPageLinks(z.defaultConfig)) linkEnds(l.target);
  }
  let changed = false;
  const out = zones.map((z) => {
    let next: Z = z;
    const page = z.sceneId ?? null;
    if (page && !live.has(page)) {
      const to = resolve(page);
      if (to) { rejoined += 1; back.add(docNames.get(page) || ''); }
      else { toShared += 1; gone.add(docNames.get(page) || ''); }
      next = { ...next, sceneId: to };
    }
    const tapTarget = goToPageTarget(z).trim();
    if (tapTarget && !isPageSentinel(tapTarget) && !live.has(tapTarget)) {
      next = { ...next, touchAction: touchActionRemapped((z as { touchAction?: unknown }).touchAction, ids) };
    }
    const cfg = configWithPageLinksRemapped(z.defaultConfig, ids);
    if (cfg !== z.defaultConfig) next = { ...next, defaultConfig: cfg };
    if (next !== z) changed = true;
    return next;
  });
  const names = (s: Set<string>) => [...s].filter(Boolean);
  return { zones: changed ? out : (zones as Z[]), changed, toShared, goneNames: names(gone), rejoined, rejoinedNames: names(back), linksCleared };
}
