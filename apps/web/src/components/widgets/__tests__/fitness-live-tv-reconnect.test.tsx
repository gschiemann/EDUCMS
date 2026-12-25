/** A dropped gym TV stream comes back on its own, with growing waits. */
import React from 'react';
import { render, act } from '@testing-library/react';
import { FitnessLiveTVWidget } from '../fitness/FitnessLiveTVWidget';

const sessions: { fail: () => void; destroyed: boolean }[] = [];
jest.mock('hls.js', () => ({
  __esModule: true,
  default: class {
    static isSupported() { return true; }
    static Events: Record<string, string> = { ERROR: 'hlsError' };
    private me = { fail: () => {}, destroyed: false };
    constructor() { sessions.push(this.me); }
    loadSource() {}
    attachMedia() {}
    on(_e: string, cb: (e: string, d: { fatal: boolean }) => void) { this.me.fail = () => cb('hlsError', { fatal: true }); }
    destroy() { this.me.destroyed = true; }
  },
}));

const tick = async (ms: number) => {
  await act(async () => { jest.advanceTimersByTime(ms); });
  for (let i = 0; i < 5; i++) await act(async () => {});
};

beforeEach(() => {
  jest.useFakeTimers();
  jest.spyOn(Math, 'random').mockReturnValue(0.5);
  jest.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
  jest.spyOn(HTMLMediaElement.prototype, 'canPlayType').mockReturnValue('');
  sessions.length = 0;
});
afterEach(() => { jest.useRealTimers(); jest.restoreAllMocks(); });

it('starts a new session after a fatal error, waiting longer each time', async () => {
  const { container, unmount } = render(
    <FitnessLiveTVWidget live config={{ provider: 'hls', streamUrl: 'https://tv.example.com/a.m3u8' }} />,
  );
  await tick(0);
  expect(sessions).toHaveLength(1);

  await act(async () => sessions[0].fail());
  expect(container.textContent).toContain('OFFLINE');
  expect(sessions[0].destroyed).toBe(false);
  await tick(500);
  expect(sessions).toHaveLength(1);
  await tick(1000);
  expect(sessions).toHaveLength(2);
  expect(sessions[0].destroyed).toBe(true);

  await act(async () => sessions[1].fail());
  await tick(1500);
  expect(sessions).toHaveLength(2);
  await tick(1500);
  expect(sessions).toHaveLength(3);

  await act(async () => sessions[2].fail());
  unmount();
  await tick(60_000);
  expect(sessions).toHaveLength(3);
});
