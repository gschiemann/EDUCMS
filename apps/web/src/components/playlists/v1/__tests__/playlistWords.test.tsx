/**
 * The playlist sentences in the operator's language: the schedule line, the
 * delivery line, the delete and pause dialogs, the schedule dialog. In English
 * each must still be the `playlistOps` sentence, word for word.
 */
import * as React from 'react';
import { render, renderHook, screen } from '@testing-library/react';
import { __setTestLocale } from '../../../../../test-mocks/next-intl';
import es from '@/i18n/messages/es.json';
import zh from '@/i18n/messages/zh.json';

jest.mock('@/hooks/use-api', () => ({
  useCreateSchedule: () => ({ mutateAsync: jest.fn(), isPending: false }),
  useUpdateSchedule: () => ({ mutateAsync: jest.fn(), isPending: false }),
  useSetScreenFaceMode: () => ({ mutate: jest.fn(), isPending: false }),
}));

import { reachWarnings } from '@/lib/blast-radius';
import { publicationOptimizationNotice } from '../../publish-media-notice';
import { BlastRadiusSummary } from '../../BlastRadiusSummary';
import { ScheduleDialog } from '../PlaylistDialogs';
import { usePlaylistWords } from '../playlistWords';
import {
  DELIVERY_UNAVAILABLE, describeReach, describeRemoveManyOutcome, deriveScheduleState, exactStamp, formatClock,
  pauseEverywhereCopy, removePlaylistCopy, removePlaylistsCopy, summarizeDelivery, timeAgo,
  type DeliveryTarget, type OpsScheduleRef, type PlaylistSummaryRow,
} from '../playlistOps';

afterEach(() => __setTestLocale('en'));

const wordsIn = (locale: 'en' | 'es' | 'zh') => {
  if (locale === 'en') __setTestLocale('en');
  else __setTestLocale(locale, locale === 'es' ? es : zh);
  return renderHook(() => usePlaylistWords()).result.current;
};
const latin = (s: string) => s.match(/[A-Za-z]{2,}/g);

const NOW = new Date(2026, 5, 10, 12, 0);
const rule = (over: Partial<OpsScheduleRef> = {}): OpsScheduleRef => ({ id: 'r', playlistId: 'p', isActive: true, ...over }) as OpsScheduleRef;
const RULES: Record<string, OpsScheduleRef[]> = {
  none: [],
  always: [rule()],
  more: [rule({ daysOfWeek: 'Mon,Tue,Wed,Thu,Fri', timeStart: '05:00', timeEnd: '22:00' }), rule({ daysOfWeek: 'Wed' })],
  starts: [rule({ startTime: new Date(2026, 8, 2).toISOString(), timeStart: '16:00' })],
  ended: [rule({ endTime: new Date(2026, 1, 2).toISOString() })],
};
const target = (name: string, state: string): DeliveryTarget =>
  ({ screenId: name, name, locationName: null, online: true, ackAt: null, lastProofAt: null, pushChannel: 'live', state }) as unknown as DeliveryTarget;
const row = { name: 'A', reach: { screens: 1, groups: 0, locations: 0 }, targetScreenIds: ['s1'], id: 'p' } as unknown as PlaylistSummaryRow;

describe('in English nothing changed', () => {
  it('the schedule, reach, age and delivery lines are the playlistOps sentences', () => {
    const w = wordsIn('en');
    for (const rules of Object.values(RULES)) {
      const s = deriveScheduleState(rules, NOW);
      expect(w.schedule({ scheduleSummary: s.summary, scheduleWords: s.words })).toBe(s.summary);
    }
    for (const r of [[0, 0, 0], [1, 0, 0], [3, 1, 0], [4, 2, 2]]) {
      const reach = { screens: r[0], groups: r[1], locations: r[2] };
      expect(w.reach(reach)).toBe(describeReach(reach));
    }
    const now = NOW.getTime();
    for (const min of [0, 5, 90, 30 * 60, 72 * 60, 15 * 24 * 60, 100 * 24 * 60]) {
      expect(w.ago(new Date(now - min * 60_000), now)).toBe(timeAgo(new Date(now - min * 60_000), now));
    }
    expect(w.exact(NOW)).toBe(exactStamp(NOW));
    expect(w.clock('17:30')).toBe(formatClock('17:30'));
    for (const state of ['playback-issue', 'content-mismatch', 'no-picture', 'not-updated', 'offline', 'unknown', 'acknowledged', 'pushing']) {
      for (const names of [['G43'], ['G43', 'Hall'], ['G43', 'Hall', 'Gym']]) {
        const d = summarizeDelivery(names.map((n) => target(n, state)));
        expect(w.delivery(d)).toEqual({ label: d.label, sub: d.sub ?? null, detail: d.detail ?? null });
      }
    }
  });

  it('one rule in full: its dates, its days and its hours', () => {
    const { rule: words } = wordsIn('en');
    const now = NOW.getTime();
    const at = (day: number, h = 0, m = 0) => new Date(2026, 5, day, h, m).toISOString();
    const lunch = { daysOfWeek: 'Mon,Tue,Wed,Thu,Fri', timeStart: '11:00', timeEnd: '14:00' };
    expect(words({ startTime: at(1) }, now)).toBe('Always');
    expect(words({ startTime: at(1), ...lunch }, now)).toBe('Weekdays · 11:00 AM–2:00 PM');
    expect(words({ startTime: at(13), endTime: at(13, 23, 59), timeStart: '11:00', timeEnd: '14:00' }, now))
      .toBe('Only on Sat, Jun 13 · Every day · 11:00 AM–2:00 PM');
    expect(words({ startTime: at(13), endTime: at(20, 23, 59) }, now)).toBe('Sat, Jun 13 to Sat, Jun 20 · Always');
    expect(words({ startTime: at(13), ...lunch }, now)).toBe('From Sat, Jun 13 · Weekdays · 11:00 AM–2:00 PM');
    expect(words({ startTime: at(1), endTime: at(20, 23, 59) }, now)).toBe('Until Sat, Jun 20 · Always');
  });

  it('the dates alone, null when a rule has none', () => {
    const { dates } = wordsIn('en');
    const now = NOW.getTime();
    const at = (day: number, h = 0, m = 0) => new Date(2026, 5, day, h, m).toISOString();
    expect(dates({ startTime: at(13), endTime: at(13, 23, 59) }, now)).toBe('Only on Sat, Jun 13');
    expect(dates({ startTime: at(1), endTime: at(20, 23, 59) }, now)).toBe('Until Sat, Jun 20');
    expect(dates({ startTime: at(1), endTime: null }, now)).toBeNull();
    expect(dates({}, now)).toBeNull();
  });

  it('the dialogs say the same with and without the catalogue', () => {
    const { say } = wordsIn('en');
    const reaches = [{ screens: 0, groups: 0, locations: 0 }, { screens: 1, groups: 0, locations: 0 }, { screens: 4, groups: 0, locations: 3 }];
    for (const reach of reaches) {
      expect(pauseEverywhereCopy('A', reach, 1, say)).toEqual(pauseEverywhereCopy('A', reach, 1));
      for (const copies of [0, 1, 2]) for (const rules of [0, 1]) {
        const r = { ...row, reach };
        expect(removePlaylistCopy(r, rules, { copies, say })).toEqual(removePlaylistCopy(r, rules, { copies }));
      }
    }
    const many = Array.from({ length: 9 }, (_, i) => ({ ...row, id: `p${i}`, name: `P${i}` }));
    for (const n of [2, 3, 9]) for (const used of [0, 1, 2, n]) {
      const count = (id: string) => (Number(id.slice(1)) < used ? 1 : 0);
      const rows = many.slice(0, n).map((r, i) => (i < used ? r : { ...r, reach: reaches[0], targetScreenIds: [] }));
      expect(removePlaylistsCopy(rows, count, say)).toEqual(removePlaylistsCopy(rows, count));
    }
    const result = { removed: ['p0'], failed: [{ id: 'x', name: 'X', reason: 'try again' }] } as never;
    expect(describeRemoveManyOutcome(2, result, say)).toEqual(describeRemoveManyOutcome(2, result));
  });
});

describe('in Chinese and Spanish', () => {
  it('the schedule line, with its "+N more"', () => {
    const line = (w: ReturnType<typeof wordsIn>, rules: OpsScheduleRef[]) => {
      const s = deriveScheduleState(rules, NOW);
      return w.schedule({ scheduleSummary: s.summary, scheduleWords: s.words });
    };
    expect(line(wordsIn('es'), RULES.more)).toMatch(/^Entre semana · .+ \+1 más$/);
    const w = wordsIn('zh');
    for (const rules of Object.values(RULES)) expect(latin(line(w, rules))).toBeNull();
  });

  it('one rule in full', () => {
    const special = { startTime: new Date(2026, 5, 13).toISOString(), endTime: new Date(2026, 5, 13, 23, 59).toISOString(), timeStart: '11:00', timeEnd: '14:00' };
    expect(wordsIn('es').rule(special, NOW.getTime())).toMatch(/^Solo el sáb.* 13 .*jun.* · Todos los días · .+/);
    expect(latin(wordsIn('zh').rule(special, NOW.getTime()))).toBeNull();
  });

  it('the delivery line and the dialogs carry no English', () => {
    const w = wordsIn('zh');
    for (const state of ['playback-issue', 'content-mismatch', 'no-picture', 'not-updated', 'offline', 'unknown', 'acknowledged', 'pushing']) {
      const d = w.delivery(summarizeDelivery([target('1', state), target('2', state)]));
      expect(latin(`${d.label}${d.sub}${d.detail}`.replace(/null/g, ''))).toBeNull();
    }
    expect(latin(w.delivery(DELIVERY_UNAVAILABLE).detail ?? '')).toBeNull();
    expect(latin(removePlaylistCopy(row, 1, { say: w.say }).message)).toBeNull();
    expect(latin(removePlaylistsCopy([row, row], () => 1, w.say).message.replace(/A/g, ''))).toBeNull();
    const notice = publicationOptimizationNotice(
      [{ mimeType: 'video/mp4', processingMeta: { processedDimensions: { w: 3840, h: 2160 } } }] as never,
      [{ resolution: '1920 x 1080' }], (k, v) => w.say(`../reach.${k}`, v),
    );
    expect(notice).not.toContain('playback copy');
  });

  it('the schedule dialog', () => {
    __setTestLocale('zh', zh);
    render(<ScheduleDialog open onClose={jest.fn()} playlistId="p1" onDone={jest.fn()} schedule={null} replacementLists={{ state: "loading" } as never} targetCount={1} applyToIds={[]} addTargets={{ screenIds: ['s1'], groupIds: [] }} />);
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('保存排期');
    expect(latin(dialog.textContent ?? '')).toBeNull();
  });

  it('the reach summary and its warnings', () => {
    __setTestLocale('zh', zh);
    const radius = { screenCount: 1, screenNames: ['1'], groupCount: 1, groups: [{ id: 'g', name: '2', screenCount: 1, screenNames: ['1'], empty: false }], ungroupedScreenNames: [], emptyGroupNames: ['3'] };
    const warnings = reachWarnings(radius as never, { mode: 'scheduled', days: [] } as never);
    const { container } = render(<BlastRadiusSummary radius={radius as never} warnings={warnings} />);
    expect(container.textContent).toContain('发布到 1 个分组的 1 块屏幕');
    expect(latin(container.textContent ?? '')).toBeNull();
  });
});
