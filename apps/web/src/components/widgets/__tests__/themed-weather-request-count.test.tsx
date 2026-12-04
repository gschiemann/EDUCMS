/**
 * Themed weather looks share one request per place and units.
 *
 * Every look reads the weather through `useLiveWeather`, and the request
 * behind it (`fetchWeather` in `../weather-api`) keeps one cached reading and
 * one in-flight request per place and units. So a board with several looks
 * for the same place makes one request, and the count does not grow with the
 * number of looks. This runs the real `fetchWeather` against a counted
 * `fetch` that takes 300 ms to answer, as a real one does: an answer in zero
 * time hides how the 15-minute timer and the 15-minute cache line up.
 *
 * What it pins:
 *   • looks on their own ask every 15 minutes, and every second ask goes to
 *     the network (the first lands inside the cache window): 1 request at
 *     mount, still 1 at 15 minutes, 2 at 30 minutes;
 *   • on a screen the source-credit strip under the look asks for the same
 *     place just after the cache runs out, and the look shows that reading as
 *     soon as it lands: a new reading on the glass every 15 minutes, for one
 *     request per 15 minutes in all;
 *   • a look whose first request failed shows the reading the strip's retry
 *     brings in, without waiting for its own next tick.
 */
import * as React from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { RenderSurfaceProvider } from '../render-surface';
import { StorybookWeather } from '../themes/storybook';
import { ScorebugWeather } from '../themes/scorebug';
import { SunshineAcademyWeather } from '../themes/sunshine-academy';
import { GymPEWeather } from '../themes/gym-pe';
import { LobbyWelcomeWeather } from '../themes/lobby-welcome';
import { CurrentWeatherBoundary } from '../CurrentWeatherBoundary';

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
/** How long the counted request takes to answer. */
const ANSWER_MS = 300;
/** What the next requests do: 'fail' answers 503. Empty = answer. */
let script: Array<'ok' | 'fail'> = [];
/** The imperial temperature the n-th answered request carries (1-based): 48, 37, 26, … */
const tempOf = (n: number) => 59 - 11 * n;
let answered = 0;

beforeEach(() => {
  calls = [];
  script = [];
  answered = 0;
  jest.useFakeTimers();
  global.fetch = jest.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    calls.push(url);
    const outcome = script.shift() || 'ok';
    await new Promise((resolve) => setTimeout(resolve, ANSWER_MS));
    if (outcome === 'fail') return { ok: false, status: 503, json: async () => ({}) } as Response;
    answered += 1;
    const metric = url.includes('units=metric');
    const temp = metric ? 9 : tempOf(answered);
    return {
      ok: true,
      json: async () => ({
        temp, high: metric ? 11 : 52, low: metric ? 4 : 20, humidity: 80, wind: 5,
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

const MIN = 60 * 1000;
/**
 * Let this much time pass, in 100 ms steps with the promise queue drained
 * after each, so a request started by a timer is answered 300 ms after it was
 * made and not at the end of the wait.
 */
const STEP_MS = 100;
async function pass(ms: number) {
  let left = ms;
  while (left > 0) {
    const chunk = Math.min(left, 10 * 1000);
    await act(async () => {
      for (let done = 0; done < chunk; done += STEP_MS) {
        jest.advanceTimersByTime(Math.min(STEP_MS, chunk - done));
        for (let i = 0; i < 10; i++) await Promise.resolve();
      }
    });
    left -= chunk;
  }
}
const weatherCalls = () => calls.filter((u) => u.includes('/feeds/current-weather'));
const shown = (container: HTMLElement, temp: number) => ((container.textContent || '').match(new RegExp(`${temp}`, 'g')) || []).length;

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
/** A weather zone as a screen draws it: the look inside the source-credit strip. */
function Zone({ place }: { place: string }) {
  const config = { location: place };
  return (
    <RenderSurfaceProvider surface="player">
      <CurrentWeatherBoundary config={config}>
        <StorybookWeather config={config} />
      </CurrentWeatherBoundary>
    </RenderSurfaceProvider>
  );
}

describe('request count for themed weather looks', () => {
  it('five looks for one place share one request; on their own, every second 15-minute ask reaches the network', async () => {
    const { container } = render(<Board place="Request Count Town" />);
    await pass(ANSWER_MS + 50);
    expect(weatherCalls().length).toBe(1);
    expect(weatherCalls()[0]).toContain('units=imperial');
    expect(shown(container, tempOf(1))).toBeGreaterThanOrEqual(5);

    // 15 minutes: the ask lands 300 ms inside the cache window. No request.
    await pass(15 * MIN);
    expect(weatherCalls().length).toBe(1);
    expect(shown(container, tempOf(1))).toBeGreaterThanOrEqual(5);

    // 30 minutes: one request, shared by all five, and all five show it.
    await pass(15 * MIN);
    expect(weatherCalls().length).toBe(2);
    expect(shown(container, tempOf(2))).toBeGreaterThanOrEqual(5);
    expect(shown(container, tempOf(1))).toBe(0);

    await pass(30 * MIN);
    expect(weatherCalls().length).toBe(3);
  });

  it('on a screen the look shows a new reading every 15 minutes, for one request per 15 minutes', async () => {
    const { container } = render(<Zone place="Strip Town" />);
    await pass(2000);
    // The look and the strip under it share the first request.
    expect(weatherCalls().length).toBe(1);
    expect(shown(container, tempOf(1))).toBe(1);
    expect(container.textContent).toContain('MET Norway');

    // Just before 15 minutes nothing has been asked again.
    await pass(15 * MIN - 3000);
    expect(weatherCalls().length).toBe(1);
    // Just after, the strip has asked once and the look shows that reading.
    await pass(4000);
    expect(weatherCalls().length).toBe(2);
    expect(shown(container, tempOf(2))).toBe(1);
    expect(shown(container, tempOf(1))).toBe(0);

    await pass(15 * MIN);
    expect(weatherCalls().length).toBe(3);
    expect(shown(container, tempOf(3))).toBe(1);

    // Three requests in a little over 30 minutes: the mount and two refreshes.
    await pass(10 * MIN);
    expect(weatherCalls().length).toBe(3);
  });

  it('a look whose first request failed shows the reading the strip brings in a minute later', async () => {
    script = ['fail', 'fail'];
    const { container } = render(<Zone place="Recovery Town" />);
    await pass(2000);
    // The look asked and failed; the strip asked 600 ms later and failed too.
    expect(weatherCalls().length).toBe(2);
    expect(container.textContent).toContain('—');
    expect(container.textContent).not.toMatch(/\d/);
    expect(container.textContent).not.toMatch(/loading/i);
    expect(container.textContent).toContain('Weather forecast unavailable');

    // The strip tries again a minute later and gets a reading; the look shows it.
    await pass(61 * 1000);
    expect(weatherCalls().length).toBe(3);
    expect(container.textContent).toContain('MET Norway');
    expect(shown(container, tempOf(1))).toBe(1);
  });

  it('no place makes no request at all', async () => {
    render(<Board place="" />);
    await pass(60 * MIN);
    expect(weatherCalls().length).toBe(0);
  });

  it('the units setting is part of the request: metric asks for metric, once', async () => {
    const { container } = render(<Board place="Metric Count Town" units="metric" />);
    await pass(ANSWER_MS + 50);
    expect(weatherCalls().length).toBe(1);
    expect(weatherCalls()[0]).toContain('units=metric');
    expect(container.textContent).toContain('9°');
    expect(container.textContent).not.toContain(String(tempOf(1)));
  });
});
