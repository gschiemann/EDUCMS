import * as fs from 'fs';
import * as path from 'path';
import { SCREEN_ONLINE_GRACE_MS, liveScreenStatus, screenOnlineCutoff } from './online-grace';
import { onlineScreensWhere } from '../stats/stats.controller';

/**
 * A screen whose player stopped pinging must read OFFLINE on every dashboard
 * surface. The stored `Screen.status` column is written on register, pair and
 * ping and never back, so each route derives the shown status at read time.
 */
describe('liveScreenStatus — the status a dashboard shows', () => {
  const now = Date.parse('2026-12-09T12:00:00Z');
  const fresh = new Date(now - (SCREEN_ONLINE_GRACE_MS - 1000));
  const stale = new Date(now - (SCREEN_ONLINE_GRACE_MS + 1000));

  it('a stored ONLINE screen whose last ping is older than the grace reads OFFLINE', () => {
    expect(liveScreenStatus({ status: 'ONLINE', tenantId: 't', lastPingAt: stale }, now)).toBe('OFFLINE');
  });

  it('a stored ONLINE screen that never pinged reads OFFLINE', () => {
    expect(liveScreenStatus({ status: 'ONLINE', tenantId: 't', lastPingAt: null }, now)).toBe('OFFLINE');
  });

  it('a fresh ping reads ONLINE whatever the stored column says', () => {
    expect(liveScreenStatus({ status: 'OFFLINE', tenantId: 't', lastPingAt: fresh }, now)).toBe('ONLINE');
    expect(liveScreenStatus({ status: 'ONLINE', tenantId: 't', lastPingAt: fresh.toISOString() }, now)).toBe('ONLINE');
  });

  it('REVOKED always stays REVOKED', () => {
    expect(liveScreenStatus({ status: 'REVOKED', tenantId: 't', lastPingAt: fresh }, now)).toBe('REVOKED');
  });

  it('an unpaired PENDING row keeps its stored value', () => {
    expect(liveScreenStatus({ status: 'PENDING', tenantId: null, lastPingAt: fresh }, now)).toBe('PENDING');
    expect(liveScreenStatus({ status: 'PENDING', tenantId: null, lastPingAt: null }, now)).toBe('PENDING');
  });

  it('a paired screen that is stale reads OFFLINE even when stored as PENDING', () => {
    expect(liveScreenStatus({ status: 'PENDING', tenantId: 't', lastPingAt: stale }, now)).toBe('OFFLINE');
  });
});

describe('GET /stats/overview counts online screens by the last ping', () => {
  const now = Date.parse('2026-12-09T12:00:00Z');

  it('constrains the tenant, excludes revoked screens and uses the shared cutoff', () => {
    expect(onlineScreensWhere('tenant-a', now)).toEqual({
      tenantId: 'tenant-a',
      status: { not: 'REVOKED' },
      lastPingAt: { gt: screenOnlineCutoff(now) },
    });
  });
});

describe('no dashboard route hands the stored status column through as "online"', () => {
  const read = (f: string) => fs.readFileSync(path.join(__dirname, f), 'utf8');

  it('the stats overview does not count the stored ONLINE column', () => {
    expect(read('../stats/stats.controller.ts')).not.toMatch(/status:\s*'ONLINE'/);
  });

  it('the sports screen list and the scoreboard console derive online from the last ping', () => {
    const sports = read('../sports/sports.service.ts');
    expect(sports).not.toMatch(/status:\s*s\.status,/);
    expect(sports).toMatch(/liveScreenStatus\(s, nowMs\)/);
    const consoleSrc = read('../sports/scoreboard-console.service.ts');
    expect(consoleSrc).not.toMatch(/\.status === 'ONLINE'/);
  });

  it('the grouped screen list uses the shared rule', () => {
    expect(read('../screen-groups/screen-groups.controller.ts')).toMatch(/liveScreenStatus\(s, now\)/);
  });
});
