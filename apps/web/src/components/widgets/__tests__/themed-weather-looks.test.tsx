/**
 * Themed weather looks — one live-weather path, no built-in place.
 *
 * Every themed weather look reads the weather through `useLiveWeather`
 * (`../use-live-weather`): one request per place and units, a refresh every
 * 15 minutes, °C or °F from the zone's setting, and a dash when there is no
 * reading. No look names a place the operator did not set.
 *
 * The rule proved here for each look:
 *   • real screen, no location  → a dash, no condition art, no request, no
 *     place name, never "Loading";
 *   • real screen, a location   → that place's reading and its condition art;
 *   • the units setting         → the request asks for metric;
 *   • a failed request          → the dash, never "Loading";
 *   • 15 minutes later          → the reading is refreshed;
 *   • a typed temperature       → wins over the live reading;
 *   • builder, no location      → the sample, stamped SAMPLE, with no place.
 * And for every registered weather look, on both surfaces: no word on the
 * glass that is there only because no place was set.
 */
import * as React from 'react';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import '@/components/widgets/variants-register';
import { listVariants } from '@/components/widgets/variants';
import { RenderSurfaceProvider } from '../render-surface';
import { WidgetPreview } from '../WidgetRenderer';
import { useLiveWeather } from '../use-live-weather';
import { fetchWeather } from '../weather-api';
import { RainbowRibbonWeather } from '../themes/rainbow-ribbon';
import { FieldDayWeather } from '../themes/field-day';
import { BulletinBoardWeather } from '../themes/bulletin-board';
import { StorybookWeather } from '../themes/storybook';
import { ScrapbookWeather } from '../themes/scrapbook';
import { LockerHallwayWeather } from '../themes/locker-hallway';
import { NewsStudioProWeather } from '../themes/news-studio-pro';
import { SpiritRallyWeather } from '../themes/spirit-rally';
import { StemLabWeather } from '../themes/stem-lab';
import { MorningNewsWeather } from '../themes/morning-news';
import { ArtStudioWeather } from '../themes/art-studio';
import { VarsityAthleticWeather } from '../themes/varsity-athletic';
import { SeniorCountdownWeather } from '../themes/senior-countdown';
import { CampusQuadWeather } from '../themes/campus-quad';
import { AchievementHallWeather } from '../themes/achievement-hall';
import { TrackDayWeather } from '../themes/track-day';
import { ScorebugWeather } from '../themes/scorebug';
import { JumbotronProWeather } from '../themes/jumbotron-pro';
import { SunshineAcademyWeather } from '../themes/sunshine-academy';
import { GymPEWeather } from '../themes/gym-pe';

jest.mock('../weather-api', () => {
  const actual = jest.requireActual('../weather-api');
  return { ...actual, fetchWeather: jest.fn() };
});
const fetchWeatherMock = fetchWeather as jest.MockedFunction<typeof fetchWeather>;

type Look = React.ComponentType<{ config: Record<string, unknown>; compact?: boolean }>;

/**
 * The themed looks that used to fetch for themselves, by registered id. The
 * registry holds lazy wrappers, so the components are imported directly; the
 * registry still supplies each look's seeded defaults.
 */
const LOOKS: Record<string, Look> = {
  'weather-rainbow-ribbon': RainbowRibbonWeather as Look,
  'weather-field-day': FieldDayWeather as Look,
  'weather-bulletin-board': BulletinBoardWeather as Look,
  'weather-storybook': StorybookWeather as Look,
  'weather-scrapbook': ScrapbookWeather as Look,
  'weather-locker-hallway': LockerHallwayWeather as Look,
  'weather-news-studio-pro': NewsStudioProWeather as Look,
  'weather-spirit-rally': SpiritRallyWeather as Look,
  'weather-stem-lab': StemLabWeather as Look,
  'weather-morning-news': MorningNewsWeather as Look,
  'weather-art-studio': ArtStudioWeather as Look,
  'weather-varsity-athletic': VarsityAthleticWeather as Look,
  'weather-senior-countdown': SeniorCountdownWeather as Look,
  'weather-campus-quad': CampusQuadWeather as Look,
  'weather-achievement-hall': AchievementHallWeather as Look,
  'weather-track-day': TrackDayWeather as Look,
  'weather-scorebug': ScorebugWeather as Look,
  'weather-jumbotron-pro': JumbotronProWeather as Look,
  'weather-sunshine': SunshineAcademyWeather as Look,
  'weather-gym': GymPEWeather as Look,
};

/**
 * Registered looks that read the shared hook before the others were moved to
 * it. They get the place check below with every other registered look; the
 * rest of their behaviour is the hook's, proved in `live-data-real-screen.test.tsx`.
 */
const ALREADY_ON_THE_HOOK = [
  'weather-wood-sign', 'weather-hero', 'weather-glass', 'weather-diner-sign',
  'weather-hallway-phone', 'weather-bus-board', 'weather-final-chance', 'weather-lobby',
];
/** The v2 pack: its own refreshing data path and tests (`v2/__tests__`). It gets the place check below too. */
const V2_PACK = ['wx-crayon', 'wx-glass', 'wx-neon', 'wx-ops', 'wx-paper'];
/** The multi-day forecast: its own data path and tests (`forecast-customization.test.tsx`). */
const NOT_CURRENT_WEATHER = ['weather-outlook'];

const SunnyMeadow: Look = ({ config }) => (
  <WidgetPreview widgetType="WEATHER" config={{ ...config, theme: 'sunny-meadow' }} width={50} height={50} />
);

function looks(): Array<[string, Look, Record<string, unknown>]> {
  const all = listVariants({ widgetType: 'WEATHER', includeHidden: true });
  const found = Object.entries(LOOKS).map(([id, Component]) => {
    const v = all.find((x) => x.id === id);
    if (!v) throw new Error(`weather look ${id} is not registered`);
    return [id, Component, { ...(v.defaultConfig || {}) }] as [string, Look, Record<string, unknown>];
  });
  return [...found, ['weather (sunny-meadow theme)', SunnyMeadow, {}]];
}

function mount(Component: Look, config: Record<string, unknown>, surface: 'builder' | 'player') {
  const node = <Component config={config} compact={false} />;
  return render(surface === 'player' ? <RenderSurfaceProvider surface="player">{node}</RenderSurfaceProvider> : node);
}
/** What a viewer can read — <style> keyframes are not on the glass. */
function textIn(container: HTMLElement): string {
  const copy = container.cloneNode(true) as HTMLElement;
  copy.querySelectorAll('style, script').forEach((n) => n.remove());
  return (copy.textContent || '').replace(/\s+/g, ' ').trim();
}
const stamped = (c: HTMLElement) => c.querySelector('[data-live-data-sample]') !== null;
/** Drawn shapes on the look. Condition art adds to it; the frame alone is the floor. */
const shapes = (c: HTMLElement) =>
  c.querySelectorAll('svg path, svg circle, svg ellipse, svg line, svg rect, svg polygon, svg polyline').length
  // The STEM Lab look draws its condition as an element symbol, not a shape.
  + (/Ar|O₂|O₃|H₂O|e⁻/.test(c.textContent || '') ? 1 : 0);
/** The look with no reading on a real screen: the frame and a dash, no art. */
function bareShapes(Component: Look, defaults: Record<string, unknown>): number {
  const bare = mount(Component, defaults, 'player');
  const n = shapes(bare.container);
  bare.unmount();
  return n;
}
const settle = async () => { await act(async () => { await Promise.resolve(); await Promise.resolve(); }); };

// Fog (WMO 45) is the condition every look files under "anything else" —
// the same bucket an empty condition used to land in, so its art is the one
// that would be drawn for no reading if the art were not held back.
const READING = { temp: 48, feelsLike: 45, humidity: 80, wind: 5, weatherCode: 45, high: 52, low: 40, locationName: 'Erie, PA' };

// FitText (most looks size their text with it) observes its box; jsdom has no
// ResizeObserver, and without one the look throws before it renders.
const realResizeObserver = (globalThis as { ResizeObserver?: unknown }).ResizeObserver;
beforeAll(() => {
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});
afterAll(() => {
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = realResizeObserver;
});

afterEach(() => {
  cleanup();
  fetchWeatherMock.mockReset();
  jest.useRealTimers();
});

describe('themed weather looks read the shared live-weather hook', () => {
  it('covers every registered weather look: a new one fails here until it is tested', () => {
    const registered = listVariants({ widgetType: 'WEATHER', includeHidden: true }).map((v) => v.id).sort();
    const accountedFor = [...Object.keys(LOOKS), ...ALREADY_ON_THE_HOOK, ...V2_PACK, ...NOT_CURRENT_WEATHER].sort();
    expect(registered).toEqual(accountedFor);
    // Sunny Meadow is a theme of the plain weather widget, not a registered look.
    expect(looks().length).toBe(Object.keys(LOOKS).length + 1);
  });

  for (const [id, Component, defaults] of looks()) {
    describe(id, () => {
      it('real screen, no location → a dash, no art, no request, no place, never "Loading"', async () => {
        fetchWeatherMock.mockResolvedValue(READING);
        const { container } = mount(Component, defaults, 'player');
        await settle();
        const text = textIn(container);
        expect(fetchWeatherMock).not.toHaveBeenCalled();
        expect(text).toContain('—');
        expect(text).not.toContain('—°');
        expect(text).not.toMatch(/loading|checking the sky|not found/i);
        expect(text).not.toMatch(/\d/);
        expect(stamped(container)).toBe(false);
      });

      it('real screen, a location → that reading, with its condition art', async () => {
        fetchWeatherMock.mockResolvedValue(READING);
        const { container } = mount(Component, { ...defaults, location: 'Erie' }, 'player');
        await waitFor(() => expect(textIn(container)).toContain('48'));
        expect(fetchWeatherMock).toHaveBeenCalledWith('Erie', false);
        // Its condition art is on the glass; with no reading it is not.
        const withArt = shapes(container);
        expect(withArt).toBeGreaterThan(bareShapes(Component, defaults));
        expect(stamped(container)).toBe(false);
      });

      it.each(['metric', 'celsius'])('units "%s" → the request asks for metric', async (units) => {
        fetchWeatherMock.mockResolvedValue({ ...READING, temp: 9 });
        const { container } = mount(Component, { ...defaults, location: 'Erie', units }, 'player');
        await waitFor(() => expect(textIn(container)).toContain('9'));
        expect(fetchWeatherMock).toHaveBeenCalledWith('Erie', true);
        expect(fetchWeatherMock).not.toHaveBeenCalledWith('Erie', false);
      });

      it('a failed request → the dash, never "Loading"', async () => {
        fetchWeatherMock.mockResolvedValue(null);
        const { container } = mount(Component, { ...defaults, location: 'Erie' }, 'player');
        await waitFor(() => expect(fetchWeatherMock).toHaveBeenCalledWith('Erie', false));
        await settle();
        const text = textIn(container);
        expect(text).toContain('—');
        expect(text).not.toMatch(/loading|checking the sky|not found/i);
        expect(text).not.toMatch(/\d/);
        const failed = shapes(container);
        expect(failed).toBe(bareShapes(Component, defaults));
      });

      it('refreshes 15 minutes later', async () => {
        jest.useFakeTimers();
        fetchWeatherMock.mockResolvedValueOnce(READING);
        fetchWeatherMock.mockResolvedValue({ ...READING, temp: 37 });
        const { container } = mount(Component, { ...defaults, location: 'Erie' }, 'player');
        await settle();
        expect(textIn(container)).toContain('48');
        await act(async () => { jest.advanceTimersByTime(15 * 60 * 1000); await Promise.resolve(); await Promise.resolve(); });
        expect(textIn(container)).toContain('37');
        expect(textIn(container)).not.toContain('48');
      });

      it('a typed temperature wins over the live reading', async () => {
        fetchWeatherMock.mockResolvedValue(READING);
        const { container } = mount(Component, { ...defaults, location: 'Erie', tempF: 99 }, 'player');
        await waitFor(() => expect(fetchWeatherMock).toHaveBeenCalledWith('Erie', false));
        await settle();
        expect(textIn(container)).toContain('99');
        expect(textIn(container)).not.toContain('48');
      });

      it('builder, no location → the sample, stamped, with no place name', async () => {
        fetchWeatherMock.mockResolvedValue(READING);
        const { container } = mount(Component, defaults, 'builder');
        await settle();
        expect(fetchWeatherMock).not.toHaveBeenCalled();
        expect(textIn(container)).toContain('72');
        expect(textIn(container)).not.toContain('Springfield');
        expect(stamped(container)).toBe(true);
      });
    });
  }
});

/**
 * The place check, for every registered weather look, through the component
 * the registry hands the builder and the screen.
 *
 * It names no banned city. Each look is drawn twice with no reading: once
 * with no location, once with a made-up location whose request fails. With
 * the made-up name taken out, the first drawing may hold no word the second
 * does not — any extra word is something the look printed because no place
 * was set, which is where a built-in place shows up. The only extra words
 * allowed are the generic ones listed here; they name nowhere.
 */
const MADE_UP_PLACE = 'Zqxv';
/** Every piece of text on the look, kept apart: neighbouring elements must not read as one word. */
function piecesIn(container: HTMLElement): string {
  const copy = container.cloneNode(true) as HTMLElement;
  copy.querySelectorAll('style, script').forEach((n) => n.remove());
  const pieces: string[] = [];
  const walker = document.createTreeWalker(copy, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) pieces.push(n.textContent || '');
  return pieces.join(' ').replace(/\s+/g, ' ').trim();
}
const GENERIC_WORDS = new Set<string>(['set', 'location', 'local', 'weather', 'forecast', 'campus', 'our', 'school', 'city', 'or', 'zip', 'code']);
const wordsIn = (text: string) => (text.toLowerCase().match(/\p{L}{2,}/gu) || []);
function extraWords(withNoPlace: string, withMadeUpPlace: string): string[] {
  const allowed = new Map<string, number>();
  for (const w of wordsIn(withMadeUpPlace.replace(new RegExp(MADE_UP_PLACE, 'gi'), ' '))) allowed.set(w, (allowed.get(w) || 0) + 1);
  const extra: string[] = [];
  for (const w of wordsIn(withNoPlace)) {
    const left = allowed.get(w) || 0;
    if (left > 0) allowed.set(w, left - 1);
    else if (!GENERIC_WORDS.has(w)) extra.push(w);
  }
  return extra;
}

describe('no registered weather look prints a place nobody set', () => {
  const registered = listVariants({ widgetType: 'WEATHER', includeHidden: true });

  // Every registered look is a lazy proxy, and Jest compiles the look's module
  // the first time one is drawn. On a loaded runner that compile has outlasted
  // waitFor's one second, so the first look from each module failed with an
  // empty container. Draw every look once here, with room for the compile, so
  // the tests below time drawing and not compiling. A look that never draws
  // still fails, here, by name.
  beforeAll(async () => {
    fetchWeatherMock.mockResolvedValue(null);
    const realFetch = global.fetch;
    global.fetch = jest.fn(() => new Promise<Response>(() => {})) as unknown as typeof fetch;
    try {
      for (const variant of registered) {
        const view = mount(variant.render as unknown as Look, { ...(variant.defaultConfig || {}), location: '' }, 'player');
        try {
          await waitFor(() => expect(view.container.firstChild).not.toBeNull(), { timeout: 20_000 });
        } catch (err) {
          throw new Error(`weather look ${variant.id} never drew: ${(err as Error).message}`);
        } finally {
          view.unmount();
        }
      }
    } finally {
      global.fetch = realFetch;
      cleanup();
      fetchWeatherMock.mockReset();
    }
  }, 120_000);

  it('reads the registry', () => {
    expect(registered.length).toBeGreaterThan(25);
  });

  it('the comparison sees a built-in place, and passes a generic label', () => {
    expect(extraWords('Austin, TX — Set a location', 'ZQXV —')).toEqual(['austin', 'tx']);
    expect(extraWords('72° Sunny SAMPLE springfield', '72° Sunny SAMPLE Zqxv')).toEqual(['springfield']);
    expect(extraWords('Local Weather —', 'Zqxv —')).toEqual([]);
    expect(extraWords('— SAMPLE', 'ZQXV · — SAMPLE')).toEqual([]);
  });

  async function drawn(variant: (typeof registered)[number], config: Record<string, unknown>, surface: 'builder' | 'player') {
    const view = mount(variant.render as unknown as Look, { ...(variant.defaultConfig || {}), ...config }, surface);
    // The registry hands out a proxy that draws once its module has loaded.
    await waitFor(() => expect(view.container.firstChild).not.toBeNull());
    await settle();
    const text = piecesIn(view.container);
    view.unmount();
    return text;
  }

  for (const variant of registered) {
    it.each(['player', 'builder'] as const)(`${variant.id} on the %s`, async (surface) => {
      fetchWeatherMock.mockResolvedValue(null);
      // The multi-day outlook polls /feeds/forecast itself; watch that path too.
      const realFetch = global.fetch;
      const fetchSpy = jest.fn(() => new Promise<Response>(() => {}));
      global.fetch = fetchSpy as unknown as typeof fetch;
      let withNoPlace: string;
      try {
        withNoPlace = await drawn(variant, { location: '' }, surface);
      } finally {
        global.fetch = realFetch;
      }
      // No place set means no weather request at all: a look that fetched a
      // built-in place but never printed its name would otherwise pass.
      expect(fetchWeatherMock).not.toHaveBeenCalled();
      const placedForecasts = fetchSpy.mock.calls
        .map((call) => String((call as unknown[])[0]))
        .filter((url) => /\/feeds\/forecast\?location=[^&]/.test(url));
      expect(placedForecasts).toEqual([]);
      const withMadeUpPlace = await drawn(variant, { location: MADE_UP_PLACE }, surface);
      expect(withNoPlace).not.toBe('');
      expect(extraWords(withNoPlace, withMadeUpPlace)).toEqual([]);
    });
  }
});

describe('what a look prints from the hook', () => {
  it('Sunny Meadow prints °C on a metric zone and °F otherwise', async () => {
    fetchWeatherMock.mockResolvedValue({ ...READING, temp: 9, high: 11, low: 4 });
    const metric = mount(SunnyMeadow, { location: 'Erie', units: 'metric' }, 'player');
    await waitFor(() => expect(textIn(metric.container)).toContain('9'));
    expect(textIn(metric.container)).toContain('°C');
    expect(textIn(metric.container)).not.toContain('°F');
    metric.unmount();
    fetchWeatherMock.mockResolvedValue(READING);
    const imperial = mount(SunnyMeadow, { location: 'Erie' }, 'player');
    await waitFor(() => expect(textIn(imperial.container)).toContain('48'));
    expect(textIn(imperial.container)).toContain('°F');
    expect(textIn(imperial.container)).not.toContain('°C');
  });

  it('Scorebug prints the live wind, and no wind line without a reading', async () => {
    fetchWeatherMock.mockResolvedValue(READING);
    const live = mount(ScorebugWeather as Look, { location: 'Erie' }, 'player');
    await waitFor(() => expect(textIn(live.container)).toContain('48'));
    expect(textIn(live.container)).toContain('WIND 5 MPH');
    live.unmount();
    const bare = mount(ScorebugWeather as Look, {}, 'player');
    await settle();
    expect(textIn(bare.container)).not.toMatch(/WIND/);
  });
});

describe('useLiveWeather', () => {
  function Probe({ config }: { config: Record<string, unknown> }) {
    const w = useLiveWeather(config);
    return <div data-testid="t">{`${w.temp}|${w.unit}|${w.code}|${w.locationName}`}</div>;
  }

  it('the builder sample follows the units setting', () => {
    const f = render(<Probe config={{}} />);
    expect(f.getByTestId('t').textContent).toBe('72|°F|null|');
    f.unmount();
    const c = render(<Probe config={{ units: 'metric' }} />);
    expect(c.getByTestId('t').textContent).toBe('22|°C|null|');
  });

  it('exposes the live weather code and the resolved place', async () => {
    fetchWeatherMock.mockResolvedValue(READING);
    const { getByTestId } = render(
      <RenderSurfaceProvider surface="player"><Probe config={{ location: 'Erie' }} /></RenderSurfaceProvider>,
    );
    await waitFor(() => expect(getByTestId('t').textContent).toBe('48|°F|45|Erie, PA'));
  });

  it('a typed temperature wins over a live reading', async () => {
    fetchWeatherMock.mockResolvedValue(READING);
    const { getByTestId } = render(
      <RenderSurfaceProvider surface="player"><Probe config={{ location: 'Erie', tempF: 99 }} /></RenderSurfaceProvider>,
    );
    await waitFor(() => expect(fetchWeatherMock).toHaveBeenCalled());
    // The reading lands from a resolved promise, outside act, so a fixed
    // number of ticks raced React's scheduler on a loaded runner. Wait for the
    // reading's own fields (its code and place), then check once more after
    // settling that the typed temperature is still the one shown.
    await waitFor(() => expect(getByTestId('t').textContent).toBe('99|°F|45|Erie, PA'));
    await settle();
    expect(getByTestId('t').textContent).toBe('99|°F|45|Erie, PA');
  });

  it('a typed condition carries its nearest weather code', () => {
    const { getByTestId } = render(<Probe config={{ tempF: 40, condition: 'Light rain' }} />);
    expect(getByTestId('t').textContent).toBe('40|°F|61|');
  });
});
