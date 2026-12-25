import { act, renderHook } from '@testing-library/react';
import {
  isWebRefreshable,
  normalizeWebRefreshMinutes,
  useWebRefreshEpoch,
  webRefreshKeySuffix,
  WEB_REFRESH_FLOOR_MINUTES,
} from '../webRefresh';

const MIN = 60_000;

describe('normalizeWebRefreshMinutes — floor 30, never is null', () => {
  it('passes the offered choices through', () => {
    expect(normalizeWebRefreshMinutes(30)).toBe(30);
    expect(normalizeWebRefreshMinutes(120)).toBe(120);
    expect(normalizeWebRefreshMinutes(1440)).toBe(1440);
  });
  it('raises anything shorter to the floor', () => {
    expect(WEB_REFRESH_FLOOR_MINUTES).toBe(30);
    expect(normalizeWebRefreshMinutes(1)).toBe(30);
    expect(normalizeWebRefreshMinutes(0.01)).toBe(30);
  });
  it('reads missing / zero / negative / junk as never', () => {
    for (const v of [undefined, null, 0, -5, 'abc', '', NaN, Infinity, {}]) {
      expect(normalizeWebRefreshMinutes(v)).toBeNull();
    }
  });
  it('only a web page refreshes', () => {
    expect(isWebRefreshable('text/html')).toBe(true);
    expect(isWebRefreshable('application/pdf')).toBe(false);
    expect(isWebRefreshable('video/mp4')).toBe(false);
    expect(isWebRefreshable(undefined)).toBe(false);
  });
  it('the slide key is unchanged until the first refresh, and for a never item', () => {
    expect(webRefreshKeySuffix(30, 0)).toBe('');
    expect(webRefreshKeySuffix(null, 5)).toBe('');
    expect(webRefreshKeySuffix(30, 2)).toBe('#w2');
  });
});

describe('useWebRefreshEpoch — remount timing (fake timers)', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('a solo web item refreshes at the interval, and again at each interval', () => {
    const { result } = renderHook(() => useWebRefreshEpoch('item-1', 30, false));
    expect(result.current).toBe(0);
    act(() => { jest.advanceTimersByTime(30 * MIN - 1); });
    expect(result.current).toBe(0);
    act(() => { jest.advanceTimersByTime(1); });
    expect(result.current).toBe(1);
    act(() => { jest.advanceTimersByTime(30 * MIN); });
    expect(result.current).toBe(2);
    for (let i = 0; i < 46; i++) act(() => { jest.advanceTimersByTime(30 * MIN); }); // the rest of a day
    expect(result.current).toBe(48); // 48 reloads a day: the request-budget row
    expect(jest.getTimerCount()).toBe(1); // one timer, never a pile-up
  });

  it('2 hours means 2 hours', () => {
    const { result } = renderHook(() => useWebRefreshEpoch('item-1', 120, false));
    act(() => { jest.advanceTimersByTime(119 * MIN); });
    expect(result.current).toBe(0);
    act(() => { jest.advanceTimersByTime(MIN); });
    expect(result.current).toBe(1);
  });

  it('never → never', () => {
    const { result } = renderHook(() => useWebRefreshEpoch('item-1', null, false));
    act(() => { jest.advanceTimersByTime(7 * 24 * 60 * MIN); });
    expect(result.current).toBe(0);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('no web item on glass → no timer', () => {
    const { result } = renderHook(() => useWebRefreshEpoch(null, 30, false));
    act(() => { jest.advanceTimersByTime(24 * 60 * MIN); });
    expect(result.current).toBe(0);
  });

  it('paused (an emergency, a stopped screen) holds the timer; resuming restarts the full interval', () => {
    const { result, rerender } = renderHook(({ paused }) => useWebRefreshEpoch('item-1', 30, paused), {
      initialProps: { paused: false },
    });
    act(() => { jest.advanceTimersByTime(29 * MIN); });
    rerender({ paused: true });
    act(() => { jest.advanceTimersByTime(10 * 60 * MIN); });
    expect(result.current).toBe(0);
    rerender({ paused: false });
    act(() => { jest.advanceTimersByTime(29 * MIN); });
    expect(result.current).toBe(0); // never early after a resume
    act(() => { jest.advanceTimersByTime(MIN); });
    expect(result.current).toBe(1);
  });

  it('a value under the floor is held at 30 minutes', () => {
    const { result } = renderHook(() => useWebRefreshEpoch('item-1', 1, false));
    act(() => { jest.advanceTimersByTime(29 * MIN); });
    expect(result.current).toBe(0);
    act(() => { jest.advanceTimersByTime(MIN); });
    expect(result.current).toBe(1);
  });

  it('a different slide coming on glass restarts the interval (it mounted fresh anyway)', () => {
    const { result, rerender } = renderHook(({ id }) => useWebRefreshEpoch(id, 30, false), {
      initialProps: { id: 'item-1' },
    });
    act(() => { jest.advanceTimersByTime(20 * MIN); });
    rerender({ id: 'item-2' });
    act(() => { jest.advanceTimersByTime(20 * MIN); });
    expect(result.current).toBe(0);
    act(() => { jest.advanceTimersByTime(10 * MIN); });
    expect(result.current).toBe(1);
  });
});
