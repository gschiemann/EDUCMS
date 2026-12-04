/**
 * A weather reading reaches only the looks set to its own place and units.
 *
 * The shared live-weather hook hands one fetched reading to every look
 * watching the same key (place + units). These cases fail if a reading for
 * one place, or in one unit, ever reaches a look set to another.
 */
import * as React from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { RenderSurfaceProvider } from '../render-surface';
import { StorybookWeather } from '../themes/storybook';
import { ScorebugWeather } from '../themes/scorebug';

const realFetch = global.fetch;
const realRO = (globalThis as { ResizeObserver?: unknown }).ResizeObserver;
beforeAll(() => { (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class { observe() {} unobserve() {} disconnect() {} }; });
afterAll(() => { (globalThis as { ResizeObserver?: unknown }).ResizeObserver = realRO; });
let calls: string[] = [];
beforeEach(() => {
  calls = [];
  jest.useFakeTimers();
  global.fetch = jest.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    calls.push(url);
    await new Promise((r) => setTimeout(r, 300));
    // Place B (any units) fails; Place A answers 48 imperial / 9 metric.
    if (url.includes('Place%20B') || url.includes('Place+B')) return { ok: false, status: 503, json: async () => ({}) } as Response;
    const metric = url.includes('units=metric');
    return { ok: true, json: async () => ({ temp: metric ? 9 : 48, high: 52, low: 20, humidity: 80, wind: 5, weatherCode: 45, locationName: 'A town', source: 'MET Norway', forecastAt: new Date().toISOString() }) } as Response;
  }) as unknown as typeof fetch;
});
afterEach(() => { cleanup(); global.fetch = realFetch; jest.useRealTimers(); });
async function pass(ms: number) { await act(async () => { for (let d = 0; d < ms; d += 100) { jest.advanceTimersByTime(100); for (let i = 0; i < 10; i++) await Promise.resolve(); } }); }

it('a reading for one place never reaches a look for another place', async () => {
  const b = render(<RenderSurfaceProvider surface="player"><div><StorybookWeather config={{ location: 'Place B' }} /></div></RenderSurfaceProvider>);
  const a = render(<RenderSurfaceProvider surface="player"><div><ScorebugWeather config={{ location: 'Place A Iso' }} /></div></RenderSurfaceProvider>);
  await pass(1000);
  expect(a.container.textContent).toContain('48');
  expect(b.container.textContent).toContain('—');
  expect(b.container.textContent).not.toMatch(/\d/);
});

it('a reading in one unit never reaches a look set to the other unit', async () => {
  const metric = render(<RenderSurfaceProvider surface="player"><div><StorybookWeather config={{ location: 'Place A Units', units: 'metric' }} /></div></RenderSurfaceProvider>);
  await pass(1000);
  expect(metric.container.textContent).toContain('9');
  const imperial = render(<RenderSurfaceProvider surface="player"><div><ScorebugWeather config={{ location: 'Place A Units' }} /></div></RenderSurfaceProvider>);
  await pass(1000);
  expect(imperial.container.textContent).toContain('48');
  expect(metric.container.textContent).not.toContain('48');
});
