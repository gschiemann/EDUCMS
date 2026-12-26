/**
 * The menu as a board receives it. The screen's route (GET /screens/:id/menu)
 * and the builder preview's route (GET /pos/menu) both answer with this, so the
 * two cannot disagree about sections, availability or "is there a source".
 */
import type { ResolvedMenu } from './menu.service';

/** `?includeUnavailable=1|true` keeps sold-out items, flagged `available:false`. */
export function wantsUnavailable(value?: string): boolean {
  return value === '1' || value === 'true';
}

export function menuFeed(resolved: ResolvedMenu, category?: string) {
  // 2026-09-23 (POS-A) — the board's SECTION filter: an exact match on the
  // section name. A section with nothing in it is an empty menu (data — the
  // list clears), never the whole menu. No `category` → everything.
  const section = typeof category === 'string' ? category.trim() : '';
  const items = section
    ? resolved.items.filter((it) => (it.category ?? '') === section)
    : resolved.items;
  const categories = section
    ? resolved.categories.filter((c) => c.name === section)
    : resolved.categories;

  // Shape compatible with what MenuBoardWidget maps (name / description
  // / priceCents / badges). `badges` mirrors PosMenuItem's contract so
  // the existing renderer drops in; we alias allergens+tags → badges.
  return {
    generatedAt: resolved.generatedAt,
    sourceConfigured: resolved.sourceConfigured,
    categories,
    items: items.map((it) => ({
      id: it.id,
      externalId: it.externalId,
      name: it.name,
      description: it.description ?? undefined,
      priceCents: it.priceCents,
      priceOverridden: it.priceOverridden,
      category: it.category ?? undefined,
      imageUrl: it.imageUrl ?? undefined,
      // The widget reads `badges`; surface allergens + tags there.
      badges: [...it.allergens, ...it.tags],
      allergens: it.allergens,
      tags: it.tags,
      // Pass through the resolver's flags. When includeUnavailable is
      // off, every item is available:true (86'd items were dropped);
      // when on, 86'd items appear flagged available:false so the board
      // can grey them out. soldOut distinguishes a timed temp-86.
      available: it.available,
      soldOut: it.soldOut,
      ...(it.variants ? { variants: it.variants } : {}),
    })),
  };
}
