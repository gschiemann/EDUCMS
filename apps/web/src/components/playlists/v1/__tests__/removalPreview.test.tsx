/**
 * What the delete dialogs say plays there next, in the reader's language, from
 * the answers the server gives (removal-preview.spec.ts pins those).
 */
import { renderHook } from '@testing-library/react';
import { __setTestLocale } from '../../../../../test-mocks/next-intl';
import en from '@/i18n/messages/en.json';
import es from '@/i18n/messages/es.json';
import zh from '@/i18n/messages/zh.json';
import { useRemovalWords, withLines, type FilesRemoval, type PlaylistRemoval } from '../removalPreview';

afterEach(() => __setTestLocale('en'));

const wordsIn = (locale: 'en' | 'es' | 'zh') => {
  if (locale === 'en') __setTestLocale('en');
  else __setTestLocale(locale, locale === 'es' ? es : zh);
  return renderHook(() => useRemovalWords()).result.current;
};

type Times = NonNullable<PlaylistRemoval['places'][number]['when']>;
const ALWAYS: Times = { startTime: '2026-01-01T00:00:00Z', endTime: null, daysOfWeek: null, timeStart: null, timeEnd: null };
const MORNING = { ...ALWAYS, timeStart: '06:00', timeEnd: '10:00' };
const WEEKDAYS = { ...MORNING, daysOfWeek: 'Mon,Tue,Wed,Thu,Fri' };
const NEW_YEAR = { ...ALWAYS, startTime: new Date(2099, 0, 1, 17, 0).toISOString() };

const PLAYLIST: PlaylistRemoval = {
  places: [
    { name: 'A1', next: 'nothing' },
    { name: 'A2', next: 'nothing', group: true },
    { name: 'A3', next: 'limited', playlist: 'P1', others: 0, when: WEEKDAYS },
    { name: 'A4', next: 'limited', playlist: 'P1', others: 2 },
    { name: 'A5', next: 'back', playlist: 'P2', when: ALWAYS },
    { name: 'A6', next: 'back', playlist: 'P2', when: MORNING },
    // A group with no older playlist: its screens get their own back.
    { name: 'G1', next: 'back', screens: 3 },
    { name: 'G2', next: 'back', screens: 2, playlist: 'P2', when: MORNING, empty: 1 },
    { name: 'G3', next: 'back', screens: 1, playlist: 'P2', when: ALWAYS, empty: 4 },
    { name: 'A7', next: 'booked', when: NEW_YEAR },
  ],
  more: 7,
  copies: 1,
};
const place = (name: string, when: Times = ALWAYS) => ({ place: name, when });
const FILES: FilesRemoval = {
  playlists: [
    { name: 'P1', schedules: [place('A1', MORNING)], more: 0 },
    { name: 'P2', schedules: [place('A1', MORNING), place('A2', WEEKDAYS)], more: 0 },
    { name: 'P3', schedules: ['A1', 'A2', 'A3', 'A4', 'A5'].map((n) => place(n)), more: 4 },
    { name: 'P4', schedules: [], more: 1 },
  ],
  morePlaylists: 2,
  places: [{ name: 'A1', next: 'nothing' }],
  more: 0,
};

const EXPECTED = {
  en: {
    playlist: [
      'A1: nothing else to play',
      'A2: nothing else is scheduled for this group',
      'A3: only “P1” is still scheduled (Weekdays · 6:00 AM–10:00 AM)',
      'A4: only “P1” and 2 more are still scheduled, at set times',
      'A5: “P2” comes back',
      'A6: “P2” comes back (6:00 AM–10:00 AM)',
      'G1: 3 screens go back to their own playlists',
      'G2: 2 screens go back to “P2” (6:00 AM–10:00 AM), 1 stays empty',
      'G3: 1 screen goes back to “P2”, 4 stay empty',
      'A7: its booking goes too (From Thu, Jan 1)',
      '…and 7 more',
      'At 1 other location, the playlist that played before comes back where nothing else is scheduled.',
    ],
    files: [
      '“P1” has no other files. Its schedule on A1 (6:00 AM–10:00 AM) goes too.',
      '“P2” has no other files. Its schedules on A1 and A2 go too.',
      '“P3” has no other files. Its schedules on A1, A2, A3, and 6 more go too.',
      '“P4” has no other files. Its schedule goes too.',
      '2 more playlists lose their schedules too.',
      'A1: nothing else to play',
    ],
  },
  es: {
    playlist: [
      'A1: no hay nada más que reproducir',
      'A2: no hay nada más programado para este grupo',
      'A3: solo queda programada «P1» (Entre semana · 6:00–10:00)',
      'A4: solo quedan programadas «P1» y 2 más, en horarios fijos',
      'A5: vuelve «P2»',
      'A6: vuelve «P2» (6:00–10:00)',
      'G1: 3 pantallas vuelven a sus propias listas',
      'G2: 2 pantallas vuelven a «P2» (6:00–10:00), 1 se queda vacía',
      'G3: 1 pantalla vuelve a «P2», 4 se quedan vacías',
      'A7: su programación futura también se elimina (Desde el jue, 1 ene)',
      '…y 7 más',
      'En otra ubicación, donde no haya nada más programado, vuelve la lista que se reproducía antes.',
    ],
    files: [
      '«P1» no tiene más archivos. Su programación en A1 (6:00–10:00) también se elimina.',
      '«P2» no tiene más archivos. Sus programaciones en A1 y A2 también se eliminan.',
      '«P3» no tiene más archivos. Sus programaciones en A1, A2, A3 y 6 más también se eliminan.',
      '«P4» no tiene más archivos. Su programación también se elimina.',
      '2 listas más pierden su programación.',
      'A1: no hay nada más que reproducir',
    ],
  },
  zh: {
    playlist: [
      'A1：没有其他内容可播放',
      'A2：此分组没有其他排期',
      'A3：只剩“P1”仍有排期（工作日 · 6:00–10:00）',
      'A4：只剩“P1”和另外 2 个播放列表仍有排期，仅在设定的时间播放',
      'A5：“P2”将恢复播放',
      'A6：“P2”将恢复播放（6:00–10:00）',
      'G1：3 块屏幕将恢复各自的播放列表',
      'G2：2 块屏幕将恢复播放“P2”（6:00–10:00），1 块没有内容',
      'G3：1 块屏幕将恢复播放“P2”，4 块没有内容',
      'A7：它之后的排期也会删除（1月1日周四起）',
      '……还有 7 个',
      '在另外 1 个地点，没有其他排期的屏幕将恢复播放之前的播放列表。',
    ],
    files: [
      '“P1”没有其他文件。它在A1（6:00–10:00）的 1 条排期也会删除。',
      '“P2”没有其他文件。它在A1和A2的 2 条排期也会删除。',
      '“P3”没有其他文件。它在A1、A2、A3和另外 6 处的 9 条排期也会删除。',
      '“P4”没有其他文件。它的 1 条排期也会删除。',
      '另外 2 个播放列表的排期也会删除。',
      'A1：没有其他内容可播放',
    ],
  },
} as const;

describe.each(['en', 'es', 'zh'] as const)('in %s', (locale) => {
  it('deleting a playlist: one short line per screen or group', () => {
    expect(wordsIn(locale).playlist(PLAYLIST)).toEqual(EXPECTED[locale].playlist);
  });
  it('deleting files: the schedules that go, then what plays there', () => {
    expect(wordsIn(locale).files(FILES)).toEqual(EXPECTED[locale].files);
  });
});

it('every sentence is there in all three languages', () => {
  const keys = Object.keys(en.playlistsPage.words.after).sort();
  for (const catalog of [es, zh]) expect(Object.keys(catalog.playlistsPage.words.after).sort()).toEqual(keys);
  for (const key of keys) {
    const [a, b, c] = [en, es, zh].map((m) => (m.playlistsPage.words.after as Record<string, string>)[key]);
    expect(new Set([a, b, c].filter((text) => text !== '{text} ({when})')).size).toBeGreaterThan(key === 'when' ? 0 : 2);
  }
});

it('files: five lines for the schedules and the screens together, the rest is a number', () => {
  const places = ['A1', 'A2', 'A3', 'A4', 'A5'].map((name) => ({ name, next: 'nothing' as const }));
  const lines = wordsIn('en').files({ ...FILES, playlists: FILES.playlists.slice(0, 2), morePlaylists: 0, places, more: 7 });
  expect(lines.slice(2)).toEqual(['A1: nothing else to play', 'A2: nothing else to play', 'A3: nothing else to play', '…and 9 more']);
});

it('no answer adds nothing, and a long name does not break the line', () => {
  const words = wordsIn('en');
  expect(words.playlist(null)).toEqual([]);
  expect(words.files(undefined)).toEqual([]);
  expect(withLines('As before.', [])).toBe('As before.');
  expect(withLines('As before.', ['One', 'Two', '…and 7 more'])).toBe('As before.\n\n• One\n• Two\n…and 7 more');
  const [line] = words.playlist({ places: [{ name: `Hall\n${'x'.repeat(60)}`, next: 'nothing' }], more: 0, copies: 0 });
  expect(line).toBe(`Hall ${'x'.repeat(34)}…: nothing else to play`);
});
