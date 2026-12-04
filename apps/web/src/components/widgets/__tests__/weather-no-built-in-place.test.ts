/**
 * No built-in place in a weather look, its registered defaults, or the
 * Newsroom look's local column.
 *
 * A look that falls back to a city, ZIP or coordinates nobody set shows that
 * place's weather (or news) as the screen's own. This is a source check: it
 * fails when a literal place default comes back, and when a themed look goes
 * back to requesting the weather for itself instead of through the shared
 * hook (`../use-live-weather`).
 */
import * as fs from 'fs';
import * as path from 'path';
import '@/components/widgets/variants-register';
import { listVariants } from '@/components/widgets/variants';

const WIDGETS = path.resolve(__dirname, '..');
const read = (...p: string[]) => fs.readFileSync(path.join(WIDGETS, ...p), 'utf8');
const themeFiles = fs.readdirSync(path.join(WIDGETS, 'themes')).filter((f) => f.endsWith('.tsx'));

/**
 * Names that hold a place. An identifier counts when any of its camelCase or
 * snake_case words is one of these, so `locationName`, `weatherLocation`,
 * `DEFAULT_CITY`, `townName` and `zipCode` all count, and `opacity`,
 * `placeholder` and `translate` do not.
 */
const PLACE_WORDS = new Set([
  'location', 'place', 'city', 'town', 'zip', 'zipcode', 'postal', 'postcode',
  'lat', 'lon', 'lng', 'latitude', 'longitude', 'coords', 'coordinates',
]);
/** Of those, the ones a bare number is a place for (`zip = 62704`, `lat: 30.27`). */
const NUMERIC_PLACE_WORDS = new Set([
  'zip', 'zipcode', 'postal', 'postcode', 'lat', 'lon', 'lng', 'latitude', 'longitude', 'coords', 'coordinates',
]);
/** CSS properties that happen to start with "place". */
const NOT_A_PLACE = new Set(['placeItems', 'placeContent', 'placeSelf']);

const wordsOf = (identifier: string) =>
  identifier.replace(/([a-z0-9])([A-Z])/g, '$1 $2').split(/[\s_]+/).map((w) => w.toLowerCase()).filter(Boolean);
const isPlaceName = (identifier: string) =>
  !NOT_A_PLACE.has(identifier) && wordsOf(identifier).some((w) => PLACE_WORDS.has(w));
const isNumericPlaceName = (identifier: string) => wordsOf(identifier).some((w) => NUMERIC_PLACE_WORDS.has(w));

/**
 * A name (plain, or a quoted key in brackets), then anything that still reads
 * that name (`?.trim()`, `.trim()`, a closing bracket, `|| ''`), then a
 * default or an assignment, then a literal. The literal is group 3 (a
 * non-blank string) or group 4 (a number).
 */
const NAMED_LITERAL = new RegExp(
  String.raw`(?:\b([A-Za-z_$][\w$]*)|\[\s*['"]([\w$]+)['"]\s*\])`
  + String.raw`(?:\s*\?\.|\s*\.)?(?:trim\(\)|toString\(\))?[\s)]*`
  + String.raw`(?:\|\|\s*(?:''|""|` + '``' + String.raw`)\s*\)?\s*(?:\.trim\(\))?\s*)*`
  + String.raw`(?:\|\||\?\?|:(?!:)|=(?![=>]))\s*\(?\s*`
  + String.raw`(?:(['"` + '`' + String.raw`])\s*([^'"` + '`' + String.raw`\s][^'"` + '`' + String.raw`]*)\3|(-?\d+(?:\.\d+)?)\b)`,
  'g',
);
/** A sample-only place: `live.sample ? 'X' : ...`. Any wording, any case; a snake_case token is a code, not a place. */
const SAMPLE_PLACE = /\bsample\s*\?\s*(['"`])\s*[A-Za-z][^'"`_]*\1/;

/** Words a look prints where a place name would go. They name nowhere, so they are not a place. */
const GENERIC_LABELS = new Set(['CAMPUS', 'Local', 'LOCAL', 'Our School', 'Local Weather', 'Newsroom']);

function lineOffends(line: string): boolean {
  if (SAMPLE_PLACE.test(line)) return true;
  NAMED_LITERAL.lastIndex = 0;
  for (let m = NAMED_LITERAL.exec(line); m; m = NAMED_LITERAL.exec(line)) {
    const name = m[1] ?? m[2];
    const text = m[4];
    const number = m[5];
    if (text !== undefined && isPlaceName(name) && !GENERIC_LABELS.has(text.trim())) return true;
    if (number !== undefined && isNumericPlaceName(name)) return true;
    // Look again from just past this name, so `a || b || 'X'` is read for `b` too.
    NAMED_LITERAL.lastIndex = m.index + Math.max(1, (m[1] ?? m[2]).length);
  }
  return false;
}

function offenders(source: string): string[] {
  return source
    .split('\n')
    .map((line, i) => ({ line, n: i + 1 }))
    .filter(({ line }) => !/^\s*(\/\/|\*|\/\*)/.test(line))
    .filter(({ line }) => lineOffends(line))
    .map(({ line, n }) => `${n}: ${line.trim().slice(0, 140)}`);
}

describe('the detector itself', () => {
  it.each([
    "const location = config.location || 'Springfield';",
    "const loc = config.location || (live.sample ? 'Springfield' : '');",
    'const typed = String(config.newsLocation || "94583").trim();',
    "defaultConfig: { theme: 'storybook', location: 'Springfield', units: 'imperial' }",
    "const zip = cfg.zipCode ?? '62704';",
    "const lat = '39.78';",
    // The forms a fallback takes once the look reads the shared hook.
    "const location = live.locationName || 'Austin, TX';",
    "{config.location?.trim() || 'Austin'}",
    "const place = (config.location || '').trim() || 'Austin';",
    "const where = String(config.location || '').trim() || \"Austin\";",
    "const DEFAULT_PLACE = 'Austin, TX';",
    "const FALLBACK_CITY = `Austin`;",
    "const loc = config['location'] || 'Austin';",
    "const place = cfg.place ?? 'Austin';",
    "const townName = props.townName || 'Austin';",
    'const zip = config.zipCode || 78701;',
    "defaultConfig: { theme: 'storybook', lat: 30.27, lon: -97.74 }",
    'const latitude = 30.27;',
    "const label = live.sample ? 'austin' : live.locationName;",
    "weatherLocation: 'Anytown, ST',",
  ])('flags %s', (line) => {
    expect(offenders(line).length).toBe(1);
  });

  it.each([
    "const location = (config?.location || config?.zipCode || '').trim();",
    'const location = live.locationName;',
    "const units = String(config.units || 'imperial');",
    "// const location = config.location || 'Springfield';",
    "const label = live.locationName || 'Local Weather';",
    "<input placeholder='City or ZIP' />",
    "style={{ placeItems: 'center', opacity: '0.5', translate: '0 2px' }}",
    "const locationName = weather?.locationName || location || '';",
    "weatherLocation: '',",
    "const hi = live.sample ? Number(config.high || 78) : live.high;",
    'const zipCode = config.zipCode;',
    "if (location === 'x') return null;",
    "const onPick = (location) => 'picked';",
    "const feed = w.loaded ? 'forecast_feed_ok' : w.sample ? 'sample_data' : 'no_data';",
    '{scopes.includes("local") && place ? place : "Newsroom"}',
  ])('passes %s', (line) => {
    expect(offenders(line)).toEqual([]);
  });
});

/** `id.key` for every place-like key a default config gives a value. */
function seededPlaces(variants: Array<{ id: string; defaultConfig?: Record<string, unknown> }>): string[] {
  return variants.flatMap((v) =>
    Object.entries(v.defaultConfig || {})
      .filter(([key, value]) => isPlaceName(key) && value != null && String(value).trim() !== '')
      .map(([key]) => `${v.id}.${key}`),
  );
}

describe('weather looks have no built-in place', () => {
  it('finds the themed looks', () => {
    expect(themeFiles.length).toBeGreaterThan(30);
  });

  it.each(themeFiles)('themes/%s names no default place', (file) => {
    expect(offenders(read('themes', file))).toEqual([]);
  });

  it.each(themeFiles)('themes/%s reads the weather through the shared hook', (file) => {
    const src = read('themes', file);
    expect(/\bfetchWeather\s*\(/.test(src)).toBe(false);
    expect(/from ['"]\.\.\/weather-api['"]/.test(src) && /\bfetchWeather\b/.test(src)).toBe(false);
  });

  it.each(['use-live-weather.ts', 'weather-api.ts', 'CurrentWeatherBoundary.tsx', 'ForecastWeatherWidget.tsx', 'NewsroomWidget.tsx', path.join('v2', 'WeatherWidgets.tsx'), path.join('lib', 'useLiveTemplateData.ts')])(
    '%s names no default place',
    (file) => {
      expect(offenders(read(file))).toEqual([]);
    },
  );

  it('the weather section of WidgetRenderer names no default place', () => {
    const src = read('WidgetRenderer.tsx');
    const weatherLines = src
      .split('\n')
      .filter((l) => /\b(location|zipCode|newsLocation)\b/.test(l))
      .join('\n');
    expect(offenders(weatherLines)).toEqual([]);
  });

  it('no registered weather look seeds a place into a new zone', () => {
    const weather = listVariants({ widgetType: 'WEATHER', includeHidden: true });
    expect(weather.length).toBeGreaterThan(25);
    expect(seededPlaces(weather)).toEqual([]);
  });

  it('the seeded-place check sees a place under any place-like key, text or number', () => {
    const variant = (defaultConfig: Record<string, unknown>) => [{ id: 'x', defaultConfig }];
    expect(seededPlaces(variant({ location: 'Austin' }))).toEqual(['x.location']);
    expect(seededPlaces(variant({ lat: 30.27, lon: -97.74 }))).toEqual(['x.lat', 'x.lon']);
    expect(seededPlaces(variant({ zip: 78701 }))).toEqual(['x.zip']);
    expect(seededPlaces(variant({ city: 'Austin', weatherLocation: 'Austin' }))).toEqual(['x.city', 'x.weatherLocation']);
    expect(seededPlaces(variant({ theme: 'storybook', units: 'imperial', location: '', forecastDays: 5 }))).toEqual([]);
  });

  it('the Newsroom look seeds no place either, in its defaults or its settings field', () => {
    const newsroom = listVariants({ widgetType: 'RSS_FEED', includeHidden: true }).find((v) => v.id === 'rss-newsroom');
    expect(newsroom).toBeDefined();
    expect((newsroom!.defaultConfig || {}).newsLocation ?? '').toBe('');
    const panel = fs.readFileSync(path.resolve(WIDGETS, '..', 'template-builder', 'PropertiesPanel.tsx'), 'utf8');
    const field = panel.split('\n').filter((l) => l.includes('key="newsLocation"')).join('\n');
    expect(field).not.toBe('');
    expect(/\d{5}/.test(field)).toBe(false);
    expect(offenders(field)).toEqual([]);
  });
});
