import { VERTICAL_TEMPLATE_CATEGORIES } from '@cms/api-types';
import {
  ALL_PRESETS,
  QUARANTINED_PRESET_IDS,
  SUPERSEDED_PRESET_IDS,
  resolvePresetVerticalTag,
  verticalTagIncludes,
} from './ensure-system-presets';

/**
 * Every restaurant gallery tab has at least one board (2026-12-09).
 *
 * The gallery hides a category tab with no templates
 * (apps/web/src/app/[schoolId]/templates/page.tsx, `cat.count > 0`), and no
 * preset carried the restaurant 'SPECIALS' or 'WINE' categories, so the
 * "Specials" and "Wine & bar" tabs never appeared. The gallery count skips
 * portrait siblings, so a landscape preset must carry each category.
 */
describe('restaurant gallery tabs', () => {
  const visible = (ALL_PRESETS as Array<{ id: string; category: string }>).filter(
    (p) =>
      !SUPERSEDED_PRESET_IDS.has(p.id) &&
      !QUARANTINED_PRESET_IDS.has(p.id) &&
      !p.id.endsWith('-portrait') &&
      verticalTagIncludes(resolvePresetVerticalTag(p.id), 'RESTAURANT'),
  );

  it('sees restaurant presets at all (negative control)', () => {
    expect(visible.length).toBeGreaterThan(10);
  });

  for (const tab of VERTICAL_TEMPLATE_CATEGORIES.RESTAURANT) {
    if (!tab.key) continue;
    it(`the "${tab.label}" tab has a board`, () => {
      expect(visible.filter((p) => p.category === tab.key).map((p) => p.id)).not.toEqual([]);
    });
  }

  it('wine and cocktail lists sit under Wine & bar; the prix fixe under Specials', () => {
    const cat = (id: string) => visible.find((p) => p.id === id)?.category;
    expect(cat('preset-sig-menus-pos-02')).toBe('WINE');
    expect(cat('preset-sig-menus-pos-04')).toBe('WINE');
    expect(cat('preset-sig-menus-pos-07')).toBe('SPECIALS');
  });
});
