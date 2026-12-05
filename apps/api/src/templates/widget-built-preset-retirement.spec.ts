import { ALL_PRESETS, SUPERSEDED_PRESET_IDS } from './ensure-system-presets';

/**
 * Widget-built restaurant and retail presets on a 4K canvas stay out of the
 * gallery (2026-12-05).
 *
 * The RESTAURANT_* and RETAIL_* widgets size their type with pixel ceilings
 * (a menu item name tops out at 26px). On a 3840×2160 canvas that is about 1%
 * of the screen height, far under the 50px support / 60px body floors in
 * docs/design/FLAGSHIP-TEMPLATE-STANDARDS.md, and the menu zones carry no
 * sample rows, so a tenant without a POS opened a near-blank board. Until the
 * widgets scale type to the canvas, every such preset is retired through
 * SUPERSEDED_PRESET_IDS (archived, not deleted; one line restores it).
 *
 * If you make the widgets scale and give the presets sample rows, delete the
 * ids from SUPERSEDED_PRESET_IDS and narrow this guard in the same change.
 */
const WIDGET_FAMILY = /^(RESTAURANT|RETAIL)_/;

function isWidgetBuiltOn4k(preset: any): boolean {
  const longSide = Math.max(Number(preset.screenWidth) || 0, Number(preset.screenHeight) || 0);
  if (longSide < 3840) return false;
  const zones: any[] = Array.isArray(preset.zones) ? preset.zones : [];
  return zones.some((z) => WIDGET_FAMILY.test(String(z?.widgetType ?? '')));
}

describe('widget-built restaurant/retail presets on a 4K canvas', () => {
  const offending = ALL_PRESETS.filter(isWidgetBuiltOn4k).map((p: any) => p.id as string);

  it('finds the presets it is meant to guard (negative control)', () => {
    expect(offending).toEqual(
      expect.arrayContaining(['qsr-fine-dining-wine', 'qsr-artisan-pizza', 'retail-holiday-seasonal']),
    );
  });

  it('are all retired from the gallery', () => {
    const stillOffered = offending.filter((id) => !SUPERSEDED_PRESET_IDS.has(id));
    expect(stillOffered).toEqual([]);
  });

  it('every retired id is a real preset (no typos)', () => {
    const known = new Set(ALL_PRESETS.map((p: any) => p.id as string));
    expect([...SUPERSEDED_PRESET_IDS].filter((id) => !known.has(id))).toEqual([]);
  });
});
