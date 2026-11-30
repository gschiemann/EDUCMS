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

/** A place-like key given a literal value: `location || 'X'`, `zipCode ?? "X"`, `location: 'X'`. */
const PLACE_DEFAULT = /\b(location|newsLocation|weatherLocation|zipCode|zip|city|latitude|longitude|lat|lng|lon)\b\s*(\|\||\?\?|:|=)\s*\(?\s*(['"`])[^'"`\s][^'"`]*\3/;
/** A sample-only place: `live.sample ? 'X' : ...`. */
const SAMPLE_PLACE = /\bsample\s*\?\s*(['"`])[A-Z][A-Za-z .,]+\1/;

/** Words a look prints where a place name would go. They name nowhere, so they are not a place. */
const GENERIC_LABEL = /\|\|\s*'(CAMPUS|Local|LOCAL|Our School|Local Weather)'/g;

function offenders(source: string): string[] {
  return source
    .replace(GENERIC_LABEL, '')
    .split('\n')
    .map((line, i) => ({ line, n: i + 1 }))
    .filter(({ line }) => !/^\s*(\/\/|\*|\/\*)/.test(line))
    .filter(({ line }) => PLACE_DEFAULT.test(line) || SAMPLE_PLACE.test(line))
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
  ])('flags %s', (line) => {
    expect(offenders(line).length).toBe(1);
  });

  it.each([
    "const location = (config?.location || config?.zipCode || '').trim();",
    'const location = live.locationName;',
    "const units = String(config.units || 'imperial');",
    "// const location = config.location || 'Springfield';",
  ])('passes %s', (line) => {
    expect(offenders(line)).toEqual([]);
  });
});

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
    const seeded = weather
      .filter((v) => ['location', 'zipCode', 'weatherLocation', 'latitude', 'longitude'].some((k) => {
        const value = (v.defaultConfig || {})[k];
        return value != null && String(value).trim() !== '';
      }))
      .map((v) => v.id);
    expect(seeded).toEqual([]);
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
