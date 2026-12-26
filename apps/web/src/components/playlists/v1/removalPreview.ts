/**
 * What a delete does to the screens, for the dialog that asks first (2026-12-26):
 * where an older playlist comes back, where nothing is left, which schedules go
 * with a file. The server works it out (apps/api/src/schedules/removal-preview.ts);
 * here it is asked and put into words.
 *
 * Asking never holds a delete up: no answer within two seconds, or none at all,
 * and the dialog says what it always said.
 */
import { useMemo } from 'react';
import { useLocale } from 'next-intl';
import { LOCALE_HTML_LANG, isAppLocale } from '@/i18n/config';
import { apiFetch } from '@/lib/api-client';
import { isTimeLimited, type OpsScheduleRef } from './playlistOps';
import { usePlaylistWords } from './playlistWords';

const WAIT_MS = 2000;
/** A file dialog names schedules and screens: this many lines for both. */
const FILE_LINES = 5;

type RuleTimes = Pick<OpsScheduleRef, 'startTime' | 'endTime' | 'daysOfWeek' | 'timeStart' | 'timeEnd'>;

interface PlaceAfterRemoval {
  name: string;
  next: 'nothing' | 'limited' | 'back' | 'booked';
  playlist?: string;
  others?: number;
  when?: RuleTimes;
  group?: true;
  /** back, for a group: on how many of its screens, and how many are left empty. */
  screens?: number;
  empty?: number;
}
interface PlacesAfterRemoval {
  places: PlaceAfterRemoval[];
  more: number;
}
/** `GET /playlists/:id/removal` */
export interface PlaylistRemoval extends PlacesAfterRemoval {
  copies: number;
}
/** `removal` of `GET /assets/:id/usage` and of `POST /assets/bulk-delete/preview` */
export interface FilesRemoval extends PlacesAfterRemoval {
  playlists: Array<{ name: string; schedules: Array<{ place: string; when: RuleTimes }>; more: number }>;
  morePlaylists: number;
}

function ask<T extends PlacesAfterRemoval>(request: (signal: AbortSignal) => Promise<T | null | undefined>): Promise<T | null> {
  const stop = new AbortController();
  return new Promise((resolve) => {
    const timer = setTimeout(() => { resolve(null); stop.abort(); }, WAIT_MS);
    request(stop.signal)
      .then((answer) => resolve(Array.isArray(answer?.places) ? answer : null), () => resolve(null))
      .finally(() => clearTimeout(timer));
  });
}

export const askPlaylistRemoval = (id: string): Promise<PlaylistRemoval | null> =>
  ask((signal) => apiFetch<PlaylistRemoval>(`/playlists/${encodeURIComponent(id)}/removal`, { signal, _noRetry: true }));

export const askFilesRemoval = (ids: string[]): Promise<FilesRemoval | null> =>
  ask(async (signal) => (await apiFetch<{ removal: FilesRemoval | null }>('/assets/bulk-delete/preview', {
    method: 'POST', body: JSON.stringify({ ids }), signal, _noRetry: true,
  }))?.removal);

/** Names can be long, and a line has to stay a line. */
const short = (name: string | undefined): string => {
  const text = (name ?? '').replace(/\s+/g, ' ').trim();
  return text.length > 40 ? `${text.slice(0, 39).trimEnd()}…` : text;
};

/** The lines under the question, in the reader's language. None when there is nothing to add. */
export function useRemovalWords() {
  const { say, rule } = usePlaylistWords();
  const locale = useLocale();
  return useMemo(() => {
    const and = new Intl.ListFormat(isAppLocale(locale) ? LOCALE_HTML_LANG[locale] : locale, { type: 'conjunction' });
    /** Its hours and dates; empty for all day, every day. */
    const hours = (when: RuleTimes | undefined): string => (when && isTimeLimited(when)
      ? rule(when).replace(`${say('everyDay')} · `, '').replace(` · ${say('window.always')}`, '')
      : '');
    const withHours = (text: string, when: RuleTimes | undefined): string => {
      const at = hours(when);
      return at ? say('after.when', { text, when: at }) : text;
    };
    const line = (p: PlaceAfterRemoval): string => {
      let key: string = p.next;
      if (p.next === 'nothing' && p.group) key = 'nothingGroup';
      if (p.next === 'limited' && p.others) key = 'limitedMore';
      if (p.next === 'back' && p.screens) key = p.playlist ? 'backScreens' : 'backOwn';
      const values = { place: short(p.name), playlist: short(p.playlist), n: p.screens ?? p.others ?? 0 };
      const text = withHours(say(`after.${key}`, values), p.when);
      return p.empty ? say('after.empty', { text, n: p.empty }) : text;
    };
    const lines = ({ places, more }: PlacesAfterRemoval): string[] =>
      [...places.map(line), ...(places.length && more > 0 ? [say('removeMany.more', { n: more })] : [])];
    const emptied = ({ name, schedules, more }: FilesRemoval['playlists'][number]): string => {
      const places = [...new Set(schedules.map((s) => short(s.place)))];
      const named = places.slice(0, 3);
      const rest = places.length - named.length + more;
      const where = and.format(rest > 0 ? [...named, say('after.others', { n: rest })] : named);
      const sameHours = new Set(schedules.map((s) => hours(s.when))).size === 1 && more === 0;
      return say(named.length ? 'after.emptied' : 'after.emptiedAll', {
        playlist: short(name),
        places: sameHours ? withHours(where, schedules[0].when) : where,
        n: schedules.length + more,
      });
    };
    return {
      playlist: (removal: PlaylistRemoval | null): string[] => (removal
        ? [...lines(removal), ...(removal.copies > 0 ? [say('after.copies', { n: removal.copies })] : [])]
        : []),
      files: (removal: FilesRemoval | null | undefined): string[] => {
        if (!removal) return [];
        const gone = [
          ...removal.playlists.map(emptied),
          ...(removal.morePlaylists > 0 ? [say('after.emptiedMore', { n: removal.morePlaylists })] : []),
        ];
        const places = removal.places.slice(0, Math.max(1, FILE_LINES - gone.length));
        return [...gone, ...lines({ places, more: removal.more + removal.places.length - places.length })];
      },
    };
  }, [say, rule, locale]);
}

/** A dialog's sentence with the lines below it, one bullet each; "…and 7 more" has none. */
export const withLines = (sentence: string, lines: string[]): string =>
  (lines.length ? `${sentence}\n\n${lines.map((l) => (l.startsWith('…') ? l : `• ${l}`)).join('\n')}` : sentence);
