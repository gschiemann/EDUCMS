import { heartbeatState, HEARTBEAT_LATE_MS, reconnectKind, REFRESHING_REASON } from '../statusCopy';
import en from '../../../i18n/messages/en.json';
import es from '../../../i18n/messages/es.json';
import zh from '../../../i18n/messages/zh.json';

describe('heartbeatState — the diagnostics card claims only what a report proves', () => {
  const now = 1_000_000_000_000;
  it('no answered report yet → waiting, never "running"', () => {
    expect(heartbeatState(null, now)).toEqual({ kind: 'waiting' });
    expect(heartbeatState(undefined, now)).toEqual({ kind: 'waiting' });
  });
  it('a recent answered report → ok', () => {
    expect(heartbeatState(now - 30_000, now)).toEqual({ kind: 'ok' });
    expect(heartbeatState(now - HEARTBEAT_LATE_MS, now)).toEqual({ kind: 'ok' });
  });
  it('an old one → late, with whole minutes', () => {
    expect(heartbeatState(now - HEARTBEAT_LATE_MS - 60_000, now)).toEqual({ kind: 'late', minutes: 11 });
  });
});

describe('reconnectKind', () => {
  it('a deliberate refresh says so; anything else is "cannot reach VenueOS"', () => {
    expect(reconnectKind(REFRESHING_REASON)).toBe('refreshing');
    expect(reconnectKind('Registration HTTP 500 SCREEN_REGISTER_FAILED')).toBe('unreachable');
    expect(reconnectKind('Failed to fetch')).toBe('unreachable');
    expect(reconnectKind(null)).toBe('unreachable');
  });
});

describe('playerSplash catalog', () => {
  it('has the same keys in en, es and zh, and no engineering words', () => {
    const keys = (o: Record<string, unknown>) => Object.keys(o).sort();
    const s = (c: any) => c.playerSplash as Record<string, string>;
    expect(keys(s(es))).toEqual(keys(s(en)));
    expect(keys(s(zh))).toEqual(keys(s(en)));
    for (const c of [en, es, zh]) {
      for (const v of Object.values(s(c))) expect(v).not.toMatch(/\bCMS\b|HTTP|OTA worker|\bcfg\b/);
    }
  });
});
