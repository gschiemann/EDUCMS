/**
 * create-template-flow — the pure decisions behind "New template".
 *
 * WHY THIS FILE EXISTS SEPARATELY: the rules below (what shape did the
 * operator ask for, which presets match it, what do we show when we don't
 * know the industry) are the part that can be wrong in a way nobody sees
 * until a demo. They are pure functions so they can be tested without
 * mounting a 5.9k-line page — and the component that consumes them is
 * mounted in its own test, because a green predicate test is not proof of
 * a wiring (apps/web/CLAUDE.md rule #9).
 *
 * THE ONE QUESTION. Research across Canva / Yodeck / ScreenCloud /
 * OptiSigns / Rise Vision / Figma / Adobe Express / Google Slides / Wix
 * converges on a single up-front decision: CANVAS SHAPE. It is the only
 * one that cannot be deferred, because it filters everything after it.
 * Exact resolution is a refinement of that answer, not a separate
 * question — hence `DEFAULT_CANVAS` plus an "exact size" disclosure,
 * rather than a 16-tile grid as step one.
 */

export type CreateOrientation = 'LANDSCAPE' | 'PORTRAIT';

/**
 * What the operator has decided by the time we create anything. Carried
 * through every door (preset / blank / describe-it) so the answer to the
 * one question is never asked twice.
 */
export interface CreateDraft {
  name: string;
  description: string;
  category: string;
  width: number;
  height: number;
  orientation: CreateOrientation;
  /**
   * "Will people touch this screen?" (2026-12-02). Optional so every existing
   * caller and test that builds a draft without it means "no". Only the
   * blank door reads it: a ready-made board already is, or is not, a kiosk.
   */
  touch?: boolean;
}

/**
 * Sensible default canvas per shape. These are byte-identical to the
 * first two entries of the existing RESOLUTION_PRESETS grid and to the
 * page's previous default state (3840×2160), so picking "Landscape" and
 * nothing else produces exactly the template the old modal produced.
 */
export const DEFAULT_CANVAS: Record<CreateOrientation, { w: number; h: number }> = {
  LANDSCAPE: { w: 3840, h: 2160 },
  PORTRAIT: { w: 2160, h: 3840 },
};

/** Square-ish means "works either way" — see matchesOrientation. */
const SQUARE_TOLERANCE = 0.08;

export function orientationOfSize(w: number, h: number): CreateOrientation {
  return h > w ? 'PORTRAIT' : 'LANDSCAPE';
}

/** The minimum a preset has to look like for this module to reason about it. */
export interface PresetLike {
  id: string;
  name: string;
  description?: string;
  category?: string;
  isSystem?: boolean;
  screenWidth: number;
  screenHeight: number;
  orientation?: string;
}

/**
 * A preset's real shape. Dimensions win over the `orientation` column:
 * the column is free text on some rows and the canvas is what actually
 * renders.
 */
export function presetOrientation(t: PresetLike): CreateOrientation {
  if (t.screenWidth > 0 && t.screenHeight > 0) return orientationOfSize(t.screenWidth, t.screenHeight);
  return (t.orientation || '').toUpperCase() === 'PORTRAIT' ? 'PORTRAIT' : 'LANDSCAPE';
}

/**
 * Does this preset belong in the gallery for the chosen shape? A
 * square-ish board (1:1 totem, 1080×1080 social panel) qualifies for
 * BOTH — it adapts either way, and excluding it would hand a portrait
 * operator a thinner gallery for no reason.
 */
export function matchesOrientation(t: PresetLike, want: CreateOrientation): boolean {
  const w = t.screenWidth || 0;
  const h = t.screenHeight || 0;
  if (w > 0 && h > 0 && Math.abs(w / h - 1) <= SQUARE_TOLERANCE) return true;
  return presetOrientation(t) === want;
}

/**
 * Interleave one item per category, round-robin, until everything is
 * placed. Used when we do NOT know the tenant's industry: it guarantees
 * the first screenful spans categories instead of leading with a dozen
 * boards from whichever one happens to sort first.
 */
function roundRobinByCategory<T extends PresetLike>(items: T[]): T[] {
  const buckets = new Map<string, T[]>();
  for (const t of items) {
    const key = (t.category || 'OTHER').toUpperCase();
    const b = buckets.get(key);
    if (b) b.push(t);
    else buckets.set(key, [t]);
  }
  const queues = [...buckets.values()];
  const out: T[] = [];
  let placed = true;
  for (let i = 0; placed; i++) {
    placed = false;
    for (const q of queues) {
      if (i < q.length) {
        out.push(q[i]);
        placed = true;
      }
    }
  }
  return out;
}

/** Stable sort by the tenant's own category order; unknown categories last. */
function orderByCategoryPreference<T extends PresetLike>(items: T[], order: readonly string[]): T[] {
  const rank = new Map<string, number>();
  order.forEach((k, i) => {
    if (k) rank.set(k.toUpperCase(), i);
  });
  return items
    .map((t, i) => ({ t, i, r: rank.get((t.category || '').toUpperCase()) ?? Number.MAX_SAFE_INTEGER }))
    .sort((a, b) => (a.r - b.r) || (a.i - b.i))
    .map((x) => x.t);
}

export interface SelectCreatePresetsArgs<T extends PresetLike> {
  /** Everything the list endpoint returned (already vertical-filtered server-side). */
  templates: readonly T[];
  orientation: CreateOrientation;
  /**
   * Whether the tenant's industry is actually KNOWN (useTenantCopy's
   * `verticalKnown`), NOT the K12 value `normalizeVertical()` invents for
   * a missing one. An inferred vertical must never drive industry chrome
   * or industry ordering — a CORPORATE operator was shown school-grade
   * filters exactly this way (2026-09-11).
   */
  verticalKnown: boolean;
  /** The tenant's own category order, used ONLY when the vertical is known. */
  categoryOrder?: readonly string[];
  /** Optional free-text filter over name / description / category. */
  query?: string;
  /**
   * The canvas the operator chose in step one. When given, presets authored
   * at exactly that size float to the front — see `preferExactCanvas`. Omit
   * it and ordering is exactly what it was before this option existed.
   */
  canvas?: { width: number; height: number };
}

/**
 * The gallery an operator lands on after answering the one question.
 *
 * Vertical handling is the load-bearing part. The API already filters
 * system presets to the tenant's vertical, so this function never has to
 * manufacture relevance — but when the CLIENT cannot prove the industry
 * it must not pretend either: no industry-affinity ordering, just an
 * even cross-category spread. Never K-12 by default.
 */
export function selectCreatePresets<T extends PresetLike>(args: SelectCreatePresetsArgs<T>): T[] {
  const { templates, orientation, verticalKnown, categoryOrder, query, canvas } = args;
  const q = (query || '').trim().toLowerCase();
  const pool = (templates || []).filter((t) => {
    if (!t || t.isSystem !== true) return false;
    if (!matchesOrientation(t, orientation)) return false;
    if (!q) return true;
    const hay = `${t.name || ''} ${t.description || ''} ${t.category || ''}`.toLowerCase();
    return hay.includes(q);
  });
  const ordered = verticalKnown && categoryOrder && categoryOrder.length > 0
    ? orderByCategoryPreference(pool, categoryOrder)
    : roundRobinByCategory(pool);
  return canvas ? preferExactCanvas(ordered, canvas) : ordered;
}

/**
 * Float presets authored at the operator's EXACT canvas to the front,
 * preserving the relative order of each group (2026-09-11).
 *
 * The flow asks exactly one question — what shape is the screen — and then
 * ignored half the answer. An operator who said "Landscape, 3840 × 2160" was
 * shown five 1920×1080 TOUCH KIOSK boards first, because ordering was purely
 * by category preference and Touch Kiosks leads the K-12 category list. A
 * kiosk is a touchscreen, not a wall; leading a 4K landscape build with one is
 * the wrong first impression, and the size mismatch is the one signal we had
 * just been handed and were discarding.
 *
 * Deliberately a STABLE PARTITION, not a new sort key: it never changes WHICH
 * presets appear (a mismatched preset still works — the create path resizes
 * it, see needsResize), and within each group the category preference that
 * ran first is untouched. Off by default so any caller that has no canvas
 * gets byte-identical behaviour to before this existed.
 */
function preferExactCanvas<T extends PresetLike>(
  items: T[],
  canvas: { width: number; height: number },
): T[] {
  if (!(canvas.width > 0) || !(canvas.height > 0)) return items;
  const exact: T[] = [];
  const rest: T[] = [];
  for (const t of items) {
    if (t.screenWidth === canvas.width && t.screenHeight === canvas.height) exact.push(t);
    else rest.push(t);
  }
  return exact.length > 0 ? [...exact, ...rest] : items;
}

/**
 * The category a ready-made touch kiosk carries (the gallery's "Touch Kiosks"
 * tab). Picking it for a new template means the operator is building for a
 * touch screen, so it answers "Will people touch this screen?" with yes.
 */
export const TOUCH_CATEGORY = 'KIOSK';

/**
 * The touch answer after the operator picks a category (2026-12-11). Picking
 * Touch Kiosks switches touch on; any other category leaves the answer as it
 * was, so a deliberate "yes" is never undone by a category change and a
 * kiosk-category pick can still be turned back to "no" by hand afterwards.
 */
export function touchAfterCategoryPick(category: string, touch: boolean): boolean {
  return (category || '').toUpperCase() === TOUCH_CATEGORY ? true : touch;
}

/** "3840 × 2160" — one place, so the label never drifts between surfaces. */
export function canvasLabel(w: number, h: number): string {
  return `${w} × ${h}`;
}

/**
 * Does the operator's chosen canvas actually differ from what the preset
 * was authored at? Drives whether we resize the created copy at all — a
 * no-op resize is a pointless extra write on the create path.
 */
export function needsResize(preset: PresetLike, draft: Pick<CreateDraft, 'width' | 'height'>): boolean {
  return preset.screenWidth !== draft.width || preset.screenHeight !== draft.height;
}
