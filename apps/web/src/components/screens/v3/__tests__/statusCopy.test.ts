/**
 * Every Screens-page status carries a catalogue reference, and the English the
 * descriptor carries IS what en.json renders — so a Spanish or Chinese
 * operator reads the row in their language, and the English row cannot drift
 * from the catalogue. es / zh must have every key (parity is checked by
 * check-i18n-parity.cjs; this checks the descriptor side).
 */
import en from '@/i18n/messages/en.json';
import es from '@/i18n/messages/es.json';
import zh from '@/i18n/messages/zh.json';
import { createTestTranslator } from '../../../../../test-mocks/next-intl';
import { deriveScreenStatus, STATUS_ORDER, type OpsScreen, type StatusDescriptor } from '../screenOps';
import { ACTION_KEYS, FILTER_KEYS, STATUS_COPY_EN, ageParts } from '../statusCopy';
import { parseBundleHistory } from '../../bundleSkew';

const NOW = Date.parse('2026-08-31T17:00:00.000Z');
const MIN = 60_000;
const SHA = 'abc123def456';

function scr(over: Partial<OpsScreen> = {}): OpsScreen {
  return {
    id: 'scr-1', name: 'G43', status: 'ONLINE',
    lastPingAt: new Date(NOW - 8_000).toISOString(),
    renderHealth: 'OK', renderStale: false,
    lastRenderedAt: new Date(NOW - 20_000).toISOString(),
    lastRenderedHash: 'content:9f2',
    lastBundleSha: SHA, pendingRefreshAt: null, pushChannel: 'live',
    lastPushConnectedAt: new Date(NOW - 30_000).toISOString(),
    authState: 'PROVEN',
    ...over,
  };
}
const status = (over: Partial<OpsScreen> = {}) =>
  deriveScreenStatus({
    screen: scr(over),
    deployedSha: SHA,
    // 2026-12-11: only a MISSED web update is a status — 'oldsha000000' is
    // older than this history's whole window, whose newest bundle change was
    // three days ago.
    deployedHistory: parseBundleHistory(`v1;${Math.floor((NOW - 3 * 24 * 60 * MIN) / 1000)};${SHA}:0`),
    now: NOW,
  });

const SCENARIOS: Array<[string, Partial<OpsScreen>]> = [
  ['current', {}],
  ['confirming', { renderHealth: 'STALE', renderStale: true, lastRenderedAt: new Date(NOW - 2 * MIN).toISOString() }],
  ['not-painting', { renderHealth: 'STALE', renderStale: true, lastRenderedAt: new Date(NOW - 20 * MIN).toISOString() }],
  ['media-stalled', { lastRenderedHash: 'stall|content:9f2' }],
  ['content-behind', { pendingRefreshAt: new Date(NOW - 18 * MIN).toISOString() }],
  ['update-missed', { lastBundleSha: 'oldsha000000' }],
  ['offline', { status: 'OFFLINE', lastPingAt: new Date(NOW - 18 * MIN).toISOString() }],
  ['offline', { status: 'OFFLINE', lastPingAt: new Date(NOW - 1 * 60 * MIN).toISOString() }],
  ['offline', { status: 'OFFLINE', lastPingAt: null }],
  ['repair-required', { authState: 'REPAIR_REQUIRED' }],
  ['idle', { lastRenderedHash: 'idle:boot' }],
  ['paused', { lastRenderedHash: 'paused:pl-42' }],
  ['unknown', { renderHealth: 'UNKNOWN', lastRenderedAt: null, lastRenderedHash: null }],
  ['alert-unconfirmed', { lastRenderedHash: 'unconfirmed|em:lockdown', pendingRefreshAt: new Date(NOW - 30 * MIN).toISOString(), pushChannel: 'stale' }],
  ['stale-chronic', { renderHealth: 'STALE', renderStale: true, lastRenderedAt: new Date(NOW - 60 * 3600_000).toISOString() }],
  ['pending', { status: 'PENDING', lastPingAt: null }],
  ['revoked', { status: 'REVOKED' }],
];

function resolve(cat: unknown, key: string): unknown {
  return key.split('.').reduce<unknown>((n, p) => (n && typeof n === 'object' ? (n as Record<string, unknown>)[p] : undefined), cat);
}

const t = createTestTranslator();

describe('status descriptors are catalogue-backed', () => {
  it.each(SCENARIOS)('%s', (key, over) => {
    const s: StatusDescriptor = status(over);
    expect(s.key).toBe(key);
    // The row's words: label (and evidence when shown) must be translatable.
    expect(s.messages?.label).toBeDefined();
    expect(t(s.messages!.label!.key, s.messages!.label!.values)).toBe(s.label);
    if (s.evidence) {
      expect(s.messages?.evidence).toBeDefined();
      expect(t(s.messages!.evidence!.key, s.messages!.evidence!.values)).toBe(s.evidence);
    }
    expect(s.messages?.detail).toBeDefined();
    expect(t(s.messages!.detail!.key, s.messages!.detail!.values)).toBe(s.detail);
    for (const m of [s.messages!.label!, s.messages!.detail!, ...(s.messages?.evidence ? [s.messages.evidence] : [])]) {
      for (const cat of [es, zh]) {
        const v = resolve(cat, m.key);
        expect(typeof v).toBe('string');
        expect(v).not.toBe(resolve(en, m.key));
      }
    }
  });

  it('covers most of the taxonomy (a sweep over nothing proves nothing)', () => {
    const covered = new Set(SCENARIOS.map(([k]) => k));
    expect(covered.size).toBeGreaterThanOrEqual(15);
    for (const k of covered) expect(STATUS_ORDER).toContain(k);
  });

  it('STATUS_COPY_EN is en.json', () => {
    for (const [key, value] of Object.entries(STATUS_COPY_EN)) expect(resolve(en, key)).toBe(value);
  });

  it('action verbs and filter chips have es / zh words', () => {
    for (const key of [...Object.values(ACTION_KEYS), ...Object.values(FILTER_KEYS)]) {
      for (const cat of [en, es, zh]) expect(typeof resolve(cat, key)).toBe('string');
    }
  });

  it('ageParts splits an age the way the catalogue pluralises it', () => {
    expect(ageParts(NOW - 18 * MIN, NOW)).toEqual({ unit: 'minute', count: 18 });
    expect(ageParts(NOW - 3600_000, NOW)).toEqual({ unit: 'hour', count: 1 });
    expect(ageParts(null, NOW)).toEqual({ unit: 'none', count: 0 });
    expect(ageParts(NOW + MIN, NOW)).toEqual({ unit: 'none', count: 0 });
  });
});
