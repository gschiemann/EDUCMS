import { HttpException } from '@nestjs/common';
import { manifestWebRefresh, parseWebRefreshMinutes, WEB_REFRESH_MINUTES_ALLOWED } from './web-refresh';

describe('parseWebRefreshMinutes — only the offered choices', () => {
  it('accepts exactly 30, 120 and 1440 minutes', () => {
    expect(WEB_REFRESH_MINUTES_ALLOWED).toEqual([30, 120, 1440]);
    expect(parseWebRefreshMinutes(30)).toBe(30);
    expect(parseWebRefreshMinutes(120)).toBe(120);
    expect(parseWebRefreshMinutes(1440)).toBe(1440);
    expect(parseWebRefreshMinutes('120')).toBe(120);
  });

  it('reads null / 0 / "" / "never" as never, and an absent field as "leave it"', () => {
    expect(parseWebRefreshMinutes(null)).toBeNull();
    expect(parseWebRefreshMinutes(0)).toBeNull();
    expect(parseWebRefreshMinutes('')).toBeNull();
    expect(parseWebRefreshMinutes('never')).toBeNull();
    expect(parseWebRefreshMinutes(undefined)).toBeUndefined();
  });

  it.each([1, 5, 15, 29, 31, 60, 1441, -30, 30.5, '30m', 'abc', true, {}, [30], Infinity, NaN])(
    'refuses %p with a 400',
    (v) => {
      let err: unknown;
      try { parseWebRefreshMinutes(v); } catch (e) { err = e; }
      expect(err).toBeInstanceOf(HttpException);
      expect((err as HttpException).getStatus()).toBe(400);
      expect((err as HttpException).getResponse()).toMatchObject({ code: 'ASSET_WEB_REFRESH_INVALID' });
    },
  );
});

describe('manifestWebRefresh — the manifest carries the field', () => {
  it('carries the interval on a web page item', () => {
    expect(manifestWebRefresh({ mimeType: 'text/html', webRefreshMinutes: 120 })).toEqual({ web_refresh_minutes: 120 });
  });

  it('adds no key at all when never, so an unchanged manifest hashes the same', () => {
    expect(manifestWebRefresh({ mimeType: 'text/html', webRefreshMinutes: null })).toEqual({});
    expect(Object.keys(manifestWebRefresh({ mimeType: 'text/html' }))).toHaveLength(0);
    expect(manifestWebRefresh(null)).toEqual({});
  });

  it('never on a non-web item, and never an out-of-range stored value', () => {
    expect(manifestWebRefresh({ mimeType: 'image/png', webRefreshMinutes: 30 })).toEqual({});
    expect(manifestWebRefresh({ mimeType: 'application/pdf', webRefreshMinutes: 30 })).toEqual({});
    expect(manifestWebRefresh({ mimeType: 'text/html', webRefreshMinutes: 1 })).toEqual({});
  });
});
