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
 *   • builder, no location      → the sample, stamped SAMPLE, with no place.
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
  it('covers every registered themed look that is not already proved elsewhere', () => {
    expect(looks().length).toBe(21);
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

  it('a typed condition carries its nearest weather code', () => {
    const { getByTestId } = render(<Probe config={{ tempF: 40, condition: 'Light rain' }} />);
    expect(getByTestId('t').textContent).toBe('40|°F|61|');
  });
});
