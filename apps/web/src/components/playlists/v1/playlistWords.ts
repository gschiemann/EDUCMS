/**
 * What `playlistOps` says in English — day ranges, clock times, ages, reach,
 * delivery — in the reader's language. In English every answer is the
 * `playlistOps` helper's own (pinned by playlistWords.test.tsx), so the two
 * cannot drift.
 */
import { useMemo } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { LOCALE_HTML_LANG, isAppLocale } from '@/i18n/config';
import type { OpsMessage } from '@/components/screens/contentDownload';
import {
  describeDays, describeWindows, exactStamp, formatClock, windowWords,
  type DeliverySummary, type OpsScheduleRef, type PlaylistReach, type PlaylistSay, type PlaylistSummaryRow,
} from './playlistOps';

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/** `statusLabel` → `status.*`. The English pill keeps its own capitals. */
const STATUS_KEYS: Record<string, string> = {
  ACTIVE: 'active', PAUSED: 'paused', SCHEDULED: 'scheduled', ENDED: 'ended', UNASSIGNED: 'unassigned',
  'PREPARING 1080P': 'preparing', 'MEDIA FAILED': 'mediaFailed',
};

type Translate = (key: string, values?: Record<string, string | number>) => string;

export function usePlaylistWords() {
  const translate = useTranslations() as unknown as Translate;
  const locale = useLocale();
  return useMemo(() => {
    const en = locale === 'en';
    const lang = isAppLocale(locale) ? LOCALE_HTML_LANG[locale] : locale;
    const say: PlaylistSay = (key, values) => translate(`playlistsPage.words.${key}`, values);

    /** A stored day token ("Mon") as the reader writes it; the token itself never changes. */
    const day = (token: string): string => {
      const i = DAYS.indexOf(token);
      if (en || i < 0) return token;
      // 2024-01-01 was a Monday: only the weekday is read.
      return new Intl.DateTimeFormat(lang, { weekday: 'short', timeZone: 'UTC' }).format(new Date(Date.UTC(2024, 0, 1 + i)));
    };
    const days = (daysOfWeek: string | null | undefined): string => {
      const text = describeDays(daysOfWeek);
      if (en) return text;
      if (text === 'Every day') return say('everyDay');
      if (text === 'Weekdays') return say('weekdays');
      if (text === 'Weekends') return say('weekends');
      return text.replace(/[A-Z][a-z]{2}/g, day);
    };
    const clock = (hhmm: string | null | undefined): string => {
      const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm ?? '');
      if (en || !m) return formatClock(hhmm);
      return new Intl.DateTimeFormat(lang, { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' })
        .format(new Date(Date.UTC(2024, 0, 1, Number(m[1]), Number(m[2]))));
    };
    const ago = (value: string | Date | null | undefined, nowMs: number = Date.now()): string => {
      const ms = value ? new Date(value).getTime() : NaN;
      if (!Number.isFinite(ms)) return say('ago.unknown');
      const sec = Math.max(0, Math.round((nowMs - ms) / 1000));
      if (sec < 60) return say('ago.now');
      const min = Math.floor(sec / 60);
      if (min < 60) return say('ago.minutes', { n: min });
      const hr = Math.floor(min / 60);
      if (hr < 24) return say('ago.hours', { n: hr });
      const d = Math.floor(hr / 24);
      if (d === 1) return say('ago.yesterday');
      if (d < 7) return say('ago.days', { n: d });
      if (d < 60) return say('ago.weeks', { n: Math.floor(d / 7) });
      return shortDate(ms);
    };
    const shortDate = (ms: number) => new Date(ms).toLocaleDateString(en ? 'en-US' : lang, { month: 'short', day: 'numeric' });
    /**
     * When it plays. In English this is the row's own sentence, which may be the
     * server's; in another language it is said from the schedules themselves.
     */
    const schedule = (row: Pick<PlaylistSummaryRow, 'scheduleSummary' | 'scheduleWords'>): string => {
      const w = row.scheduleWords;
      if (en || !w) return row.scheduleSummary;
      if (w.kind === 'runningAt') return say('window.runningAt', { locations: w.locations });
      if (w.kind === 'ended') return say('window.ended', { date: shortDate(w.ms) });
      if (w.kind === 'starts') return `${say('window.starts', { date: shortDate(w.ms) })}${w.timeStart ? ` · ${clock(w.timeStart)}` : ''}`;
      if (w.kind !== 'window') return say(`window.${w.kind}`);
      const { daysOfWeek, timeStart, timeEnd } = w.window;
      const values = { days: days(daysOfWeek), start: clock(timeStart), end: clock(timeEnd) };
      const head = timeStart && timeEnd ? say('window.span', values)
        : timeStart ? say('window.from', values)
          : timeEnd ? say('window.until', values) : values.days;
      return w.extra > 0 ? say('window.more', { window: head, n: w.extra }) : head;
    };
    /** The dates of a rule ("Only on Sat, Jan 2"), null when it has none. A start that has passed is left out. */
    const dates = (r: Pick<OpsScheduleRef, 'startTime' | 'endTime'>, nowMs: number = Date.now()): string | null => {
      const at = (v: string | Date | null | undefined) => (v ? new Date(v).getTime() : NaN);
      const date = (ms: number) =>
        new Date(ms).toLocaleDateString(en ? 'en-US' : lang, { weekday: 'short', month: 'short', day: 'numeric' });
      const start = at(r.startTime);
      const end = at(r.endTime);
      const from = start > nowMs + 60_000 ? date(start) : null;
      const to = Number.isFinite(end) ? date(end) : null;
      return from && to
        ? (from === to ? say('dates.only', { date: from }) : say('dates.span', { from, to }))
        : from ? say('dates.from', { date: from })
          : to ? say('dates.until', { date: to }) : null;
    };
    /** One rule in full: its dates, its days and its hours ("Only on Sat, Jan 2 · Every day · 11:00 AM–2:00 PM"). */
    const rule = (r: Omit<OpsScheduleRef, 'id' | 'playlistId'>, nowMs: number = Date.now()): string => {
      const one = [r as OpsScheduleRef];
      const hours = schedule({ scheduleSummary: describeWindows(one), scheduleWords: windowWords(one) });
      const when = dates(r, nowMs);
      return when ? `${when} · ${hours}` : hours;
    };
    /** The status pill (`statusLabel`); a label with no translation is shown as it came. */
    const status = (label: string): string => {
      const key = STATUS_KEYS[label];
      return en || !key ? label : say(`status.${key}`);
    };
    const exact = (value: string | Date | null | undefined): string => {
      const ms = value ? new Date(value).getTime() : NaN;
      if (en || !Number.isFinite(ms)) return Number.isFinite(ms) ? exactStamp(value) : say('ago.unknown');
      return new Date(ms).toLocaleString(lang, { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
    };
    const reach = (r: PlaylistReach): string => {
      if (r.screens === 0 && r.locations === 0) return say('reach.none');
      if (r.locations > 1) return say('reach.locations', { locations: r.locations, screens: r.screens });
      return r.groups > 0 ? say('reach.groups', { screens: r.screens, groups: r.groups }) : say('reach.screens', { screens: r.screens });
    };
    /** The rollup's lines; a line with no catalogue reference is shown as it came. */
    const delivery = (d: DeliverySummary): { label: string; sub: string | null; detail: string | null } => {
      const w = d.worstNames;
      const names = w.length > 2 ? `${w[0]} +${w.length - 1}` : new Intl.ListFormat(lang, { type: 'conjunction' }).format(w);
      const line = (m: OpsMessage | undefined, text: string | null | undefined) =>
        m ? translate(m.key, { ...m.values, names, named: w.length }) : text ?? null;
      return { label: line(d.messages?.label, d.label) ?? '', sub: line(d.messages?.sub, d.sub), detail: line(d.messages?.detail, d.detail) };
    };
    return { say, day, days, clock, ago, exact, reach, schedule, dates, rule, status, delivery };
  }, [translate, locale]);
}
