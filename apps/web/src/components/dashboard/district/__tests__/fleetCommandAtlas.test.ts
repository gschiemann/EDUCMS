/**
 * fleetCommand — the Network Atlas derivation (2026-08-31).
 *
 * The Atlas draws THREE pictures of one derivation: the pin rings, the
 * grouped exception inbox, and the selected-location panel. These tests pin
 * the contract that keeps those three from ever disagreeing — and the
 * honesty rules (a category count is the real count; a city line is only
 * printed when the address actually carries one).
 */
import {
  atlasRowLines,
  buildLocationPanel,
  groupInbox,
  parseCityState,
  type ExceptionRow,
  type LocationRow,
} from '../fleetCommand';
import { createTestTranslator } from '../../../../../test-mocks/next-intl';
import en from '@/i18n/messages/en.json';

const t = createTestTranslator('fleetCommand');

function row(over: Partial<ExceptionRow> = {}): ExceptionRow {
  return {
    kind: 'content-behind',
    tenantId: 't1',
    tenantName: 'RIOT Sacramento',
    slug: 'sac',
    headline: 'G43 · Behind on content',
    detail: 'Content update published 18 minutes ago.',
    path: 'screens',
    count: 1,
    ...over,
  };
}

function loc(over: Partial<LocationRow> = {}): LocationRow {
  return {
    tenantId: 't1',
    name: 'RIOT Sacramento',
    slug: 'sac',
    isSelf: false,
    screensTotal: 3,
    screensOnline: 3,
    screensOffline: 0,
    notPainting: 0,
    readiness: 'READY',
    missingTypes: [],
    lockdownWired: true,
    pendingApprovals: 0,
    needsAttention: false,
    contentBehind: 0,
    screensPlaying: 3,
    screensSyncing: 0,
    screensUnconfirmed: 0,
    screensAppUpdating: 0,
    pushStale: 0,
    emergencyCached: 3,
    hasScreens: true,
    ...over,
  } as LocationRow;
}

describe('groupInbox — the mock’s collapsible categories', () => {
  it('buckets worst-first and reports the TRUE count per category', () => {
    const groups = groupInbox([
      row({ kind: 'push-stale', screenId: 'a', screenName: 'G09' }),
      row({ kind: 'content-behind', screenId: 'b', screenName: 'G43' }),
      row({ kind: 'content-behind', screenId: 'c', screenName: 'G17' }),
      row({ kind: 'not-painting', screenId: 'd', screenName: 'G02' }),
    ], t);
    expect(groups.map((g) => g.kind)).toEqual(['not-painting', 'content-behind', 'push-stale']);
    expect(groups.map((g) => g.count)).toEqual([1, 2, 1]);
    // Category headings are the operator's words, never the wire's.
    expect(groups.map((g) => g.label)).toEqual([
      'No picture confirmed', 'Behind on content', 'Push disconnected',
    ]);
  });

  it('never labels a category with the wire word for render proof', () => {
    expect(Object.values(en.fleetCommand.group).join(' ')).not.toMatch(/paint/i);
  });

  it('a capped category still reports its real total, and says what it hid', () => {
    const rows = Array.from({ length: 5 }, (_, i) =>
      row({ kind: 'offline', screenId: `s${i}`, screenName: `G${i}` }));
    const [g] = groupInbox(rows, t, 2);
    expect(g.rows).toHaveLength(2);
    expect(g.count).toBe(5);
    expect(g.hidden).toBe(3);
  });

  it('an empty inbox produces no groups at all — never seven empty headings', () => {
    expect(groupInbox([], t)).toEqual([]);
  });

  it('preserves within-category order (the derivation already ranked it)', () => {
    const groups = groupInbox([
      row({ kind: 'offline', screenId: 'old', screenName: 'Oldest', age: '3h' }),
      row({ kind: 'offline', screenId: 'new', screenName: 'Newest', age: '2m' }),
    ], t);
    expect(groups[0].rows.map((r) => r.screenName)).toEqual(['Oldest', 'Newest']);
  });
});

describe('atlasRowLines — LOCATION on top, screen underneath', () => {
  it('a screen row leads with the location and names the screen below it', () => {
    expect(atlasRowLines(row({ screenId: 'x', screenName: 'G43', age: '18m' }), t)).toEqual({
      title: 'RIOT Sacramento',
      sub: 'G43 · Behind on content',
      age: '18m',
    });
  });

  it('a location-level row falls back to its own detail sentence', () => {
    expect(atlasRowLines(row({
      kind: 'emergency',
      headline: 'RIOT Sacramento: no screen was online at the last alert check',
      detail: 'Alert messages are ready.',
    }), t)).toEqual({ title: 'RIOT Sacramento', sub: 'Alert messages are ready.', age: undefined });
  });

  it('an aggregate row leads with its own "+N more" headline', () => {
    expect(atlasRowLines(row({
      aggregate: true, count: 2, headline: '+2 more at RIOT Sacramento', detail: 'Also behind on content.',
    }), t).title).toBe('+2 more at RIOT Sacramento');
  });
});

describe('buildLocationPanel — the selected-location numbers', () => {
  // 2026-10-12: straight off the row's gradeMapScreen counts — never
  // "online minus behind", which called unconfirmed screens current.
  it('prints the row graded counts, never online-minus-behind', () => {
    const p = buildLocationPanel(loc({ screensTotal: 3, screensOnline: 3, contentBehind: 1, screensPlaying: 2 }), 'warn', t);
    expect(p.screensCurrent).toBe(2);
    expect(p.screensBehind).toBe(1);
    expect(p.statusLabel).toBe('Needs a look');
  });

  it('grades push off the location’s own stale count', () => {
    expect(buildLocationPanel(loc(), 'ok', t).push).toBe('live');
    expect(buildLocationPanel(loc({ pushStale: 1 }), 'warn', t).push).toBe('slow');
  });

  it('a location with nothing online cannot grade push at all', () => {
    expect(buildLocationPanel(loc({ screensOnline: 0, screensOffline: 3 }), 'bad', t).push).toBe('unknown');
  });

  it('takes its status word from the tone the RING was drawn with', () => {
    expect(buildLocationPanel(loc(), 'bad', t).statusLabel).toBe('Needs attention');
    expect(buildLocationPanel(loc(), 'ok', t).statusLabel).toBe('Healthy');
  });
});

describe('parseCityState — best-effort, silent when unsure', () => {
  it('reads the city + state off a US address', () => {
    expect(parseCityState('1200 K St, Sacramento, CA 95814')).toBe('Sacramento, CA');
    expect(parseCityState('55 Main St, Henderson, NV')).toBe('Henderson, NV');
  });

  it('ignores a trailing country segment', () => {
    expect(parseCityState('1 Peak Way, Walnut Creek, CA 94596, USA')).toBe('Walnut Creek, CA');
  });

  it('returns null rather than guessing', () => {
    expect(parseCityState(null)).toBeNull();
    expect(parseCityState('')).toBeNull();
    expect(parseCityState('1200 K St')).toBeNull();
    expect(parseCityState('Sacramento')).toBeNull();
    // No state token — a street line is not a city.
    expect(parseCityState('1200 K St, Sacramento')).toBeNull();
    // International shapes we cannot parse stay silent.
    expect(parseCityState('221B Baker Street, London NW1 6XE, United Kingdom')).toBeNull();
  });
});
