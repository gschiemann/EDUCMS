/**
 * Themed weather looks share one request per place and units.
 *
 * Every look reads the weather through `useLiveWeather`, and the request
 * behind it (`fetchWeather` in `../weather-api`) keeps one cached reading and
 * one in-flight request per place and units. So a board with several looks
 * for the same place makes one request, and one more per refresh — the count
 * does not grow with the number of looks. This runs the real `fetchWeather`
 * against a counted `fetch`.
 */
import * as React from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { RenderSurfaceProvider } from '../render-surface';
import { StorybookWeather } from '../themes/storybook';
import { ScorebugWeather } from '../themes/scorebug';
import { SunshineAcademyWeather } from '../themes/sunshine-academy';
import { GymPEWeather } from '../themes/gym-pe';
import { LobbyWelcomeWeather } from '../themes/lobby-welcome';

const realFetch = global.fetch;
const realResizeObserver = (globalThis as { ResizeObserver?: unknown }).ResizeObserver;
let calls: string[] = [];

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
beforeEach(() => {
  calls = [];
  jest.useFakeTimers();
  global.fetch = jest.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    calls.push(url);
    const metric = url.includes('units=metric');
    return {
      ok: true,
      json: async () => ({
        temp: metric ? 9 : 48, high: metric ? 11 : 52, low: metric ? 4 : 40, humidity: 80, wind: 5,
        weatherCode: 45, locationName: 'Erie, PA', source: 'MET Norway', forecastAt: new Date().toISOString(),
      }),
    } as Response;
  }) as unknown as typeof fetch;
});
afterEach(() => {
  cleanup();
  global.fetch = realFetch;
  jest.useRealTimers();
});

const flush = async () => { await act(async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); }); };
const weatherCalls = () => calls.filter((u) => u.includes('/feeds/current-weather'));

function Board({ place, units }: { place: string; units?: string }) {
  const config = { location: place, units };
  return (
    <RenderSurfaceProvider surface="player">
      <div style={{ position: 'relative' }}><StorybookWeather config={config} /></div>
      <div style={{ position: 'relative' }}><ScorebugWeather config={config} /></div>
      <div style={{ position: 'relative' }}><SunshineAcademyWeather config={config} /></div>
      <div style={{ position: 'relative' }}><GymPEWeather config={config} /></div>
      <div style={{ position: 'relative' }}><LobbyWelcomeWeather config={config} /></div>
    </RenderSurfaceProvider>
  );
}

describe('request count for themed weather looks', () => {
  it('five looks for one place make one request, and one per 15-minute refresh', async () => {
    const { container } = render(<Board place="Request Count Town" />);
    await flush();
    expect(weatherCalls().length).toBe(1);
    expect(weatherCalls()[0]).toContain('units=imperial');
    expect((container.textContent || '').match(/48/g)!.length).toBeGreaterThanOrEqual(5);

    await act(async () => { jest.advanceTimersByTime(15 * 60 * 1000); });
    await flush();
    expect(weatherCalls().length).toBe(2);

    await act(async () => { jest.advanceTimersByTime(15 * 60 * 1000); });
    await flush();
    expect(weatherCalls().length).toBe(3);
  });

  it('no place makes no request at all', async () => {
    render(<Board place="" />);
    await flush();
    await act(async () => { jest.advanceTimersByTime(60 * 60 * 1000); });
    await flush();
    expect(weatherCalls().length).toBe(0);
  });

  it('the units setting is part of the request: metric asks for metric, once', async () => {
    const { container } = render(<Board place="Metric Count Town" units="metric" />);
    await flush();
    expect(weatherCalls().length).toBe(1);
    expect(weatherCalls()[0]).toContain('units=metric');
    expect(container.textContent).toContain('9°');
    expect(container.textContent).not.toContain('48');
  });
});
