/**
 * No system preset may ship a place for the weather (or the local news).
 *
 * A preset's zone config is copied into every board made from it. A city, ZIP
 * or coordinates written here would put that place's weather on the screens
 * of every customer who uses the preset, as their own. A preset ships the
 * field empty; the screen then shows its "no location" state until someone
 * sets the place.
 *
 * The boot-time defaultConfig sync in ensure-system-presets.ts pushes a
 * change here to the existing single-zone system rows. Boards a customer
 * already made from a preset keep what they were created with.
 */
import { ALL_PRESETS } from './ensure-system-presets';
import { SYSTEM_TEMPLATE_PRESETS } from './system-presets';
import { DIRECTORY_TEMPLATE_PRESETS } from './directory-presets';
import { TOUCH_PROPERTY_TEMPLATE_PRESETS } from './touch-property-presets';
import { GAP_TEMPLATE_PRESETS } from './gap-presets';
import { HOMEBUILDER_TEMPLATE_PRESETS } from './homebuilder-presets';

type Zone = { widgetType?: string; defaultConfig?: Record<string, unknown> };
type Preset = { id: string; zones?: Zone[] };

/** Keys that only ever hold the place a feed is asked for. */
const PLACE_KEYS = new Set([
  'weatherlocation',
  'newslocation',
  'zipcode',
  'zip',
  'postalcode',
  'lat',
  'lon',
  'lng',
  'latitude',
  'longitude',
]);
/** Keys that hold the weather's place on a zone that shows current weather (elsewhere `location` can be an event's room). */
const WEATHER_ZONE_KEYS = new Set(['location', 'city']);
/** Zone types that draw current weather. Mirrors `hasCurrentWeather` in the web renderer. */
const showsWeather = (widgetType: string) =>
  /WEATHER/.test(widgetType) ||
  /^(?:MS_|HS_|ANIMATED_WELCOME)/.test(widgetType);

const holdsSomething = (value: unknown) =>
  (typeof value === 'string' && value.trim() !== '') ||
  typeof value === 'number';

/** `preset → key = value` for every place a preset ships. */
function shippedPlaces(presets: Preset[]): string[] {
  const found: string[] = [];
  const walk = (
    presetId: string,
    node: unknown,
    weatherZone: boolean,
    top: boolean,
  ) => {
    if (Array.isArray(node)) {
      node.forEach((item) => walk(presetId, item, weatherZone, false));
      return;
    }
    if (!node || typeof node !== 'object') return;
    for (const [key, value] of Object.entries(
      node as Record<string, unknown>,
    )) {
      const k = key.toLowerCase();
      const isPlace =
        PLACE_KEYS.has(k) || (weatherZone && top && WEATHER_ZONE_KEYS.has(k));
      if (isPlace && holdsSomething(value))
        found.push(`${presetId} → ${key} = ${String(value)}`);
      else walk(presetId, value, weatherZone, false);
    }
  };
  for (const preset of presets) {
    for (const zone of preset.zones || []) {
      walk(
        preset.id,
        zone.defaultConfig,
        showsWeather(String(zone.widgetType || '')),
        true,
      );
    }
  }
  return found;
}

function everyPreset(): Preset[] {
  const byId = new Map<string, Preset>();
  for (const preset of [
    ...ALL_PRESETS,
    ...SYSTEM_TEMPLATE_PRESETS,
    ...DIRECTORY_TEMPLATE_PRESETS,
    ...TOUCH_PROPERTY_TEMPLATE_PRESETS,
    ...GAP_TEMPLATE_PRESETS,
    ...HOMEBUILDER_TEMPLATE_PRESETS,
  ] as Preset[])
    byId.set(preset.id, preset);
  return [...byId.values()];
}

describe('system presets ship no weather place', () => {
  it('reads the presets, weather zones included', () => {
    const presets = everyPreset();
    expect(presets.length).toBeGreaterThan(100);
    const weatherZones = presets
      .flatMap((p) => p.zones || [])
      .filter((z) => showsWeather(String(z.widgetType || '')));
    expect(weatherZones.length).toBeGreaterThan(3);
  });

  it('the check sees a place in each form it can take', () => {
    const preset = (
      widgetType: string,
      defaultConfig: Record<string, unknown>,
    ): Preset[] => [{ id: 'p', zones: [{ widgetType, defaultConfig }] }];
    expect(
      shippedPlaces(
        preset('ANIMATED_WELCOME_PORTRAIT', { weatherLocation: 'Anytown, ST' }),
      ),
    ).toEqual(['p → weatherLocation = Anytown, ST']);
    expect(shippedPlaces(preset('WEATHER', { location: 'Anytown' }))).toEqual([
      'p → location = Anytown',
    ]);
    expect(shippedPlaces(preset('WEATHER', { zipCode: 12345 }))).toEqual([
      'p → zipCode = 12345',
    ]);
    expect(
      shippedPlaces(preset('RSS_FEED', { newsLocation: '12345' })),
    ).toEqual(['p → newsLocation = 12345']);
    expect(
      shippedPlaces(
        preset('EXTERNAL_HTML', { data: { weather: { lat: 1.5, lon: -2.5 } } }),
      ),
    ).toEqual(['p → lat = 1.5', 'p → lon = -2.5']);
    // Empty is what a preset ships; an event's room on a non-weather zone is not the weather's place.
    expect(
      shippedPlaces(preset('ANIMATED_WELCOME', { weatherLocation: '' })),
    ).toEqual([]);
    expect(
      shippedPlaces(preset('WEATHER', { location: '  ', units: 'imperial' })),
    ).toEqual([]);
    expect(
      shippedPlaces(
        preset('EXTERNAL_HTML', {
          data: { listing: { location: 'A district' } },
        }),
      ),
    ).toEqual([]);
  });

  it('no preset ships a city, ZIP or coordinates for the weather or the local news', () => {
    expect(shippedPlaces(everyPreset())).toEqual([]);
  });
});
