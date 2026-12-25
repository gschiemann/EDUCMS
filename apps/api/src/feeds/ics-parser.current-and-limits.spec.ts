/**
 * Two more parts of the calendar parser's contract:
 *   - "still current" is judged for a screen anywhere, so today's all-day
 *     event does not leave the result when the day ends in UTC;
 *   - a rule the parser cannot honour exactly, and a document it has to cut
 *     short, are flagged — never expanded approximately, never cut silently;
 *   - reading a calendar takes time in proportion to its size.
 *
 * Expected values were worked out by hand, not by running the parser.
 */
import { parseIcs, MAX_CALENDAR_EVENTS, MAX_COLLECTED_EVENTS } from './ics-parser';
import { wallTimeToInstant } from './ics-timezone';
import { expectLinear } from '../../test/linear-time';

function wrap(vevents: string, head = ''): string {
  return `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Test//Test//EN\r\n${head}${vevents}END:VCALENDAR\r\n`;
}
function vevent(...lines: string[]): string {
  return `BEGIN:VEVENT\r\n${lines.join('\r\n')}\r\nEND:VEVENT\r\n`;
}
const starts = (ics: string, now: Date) => parseIcs(ics, now).events.map((e) => e.start);

// Same harness as ics-parser.exact-dates.spec.ts: the real process, so the
// zone switch is real; the first test in each block proves it took.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const realProcess: NodeJS.Process = require('vm').runInThisContext('process');
const ORIGINAL_TZ = realProcess.env.TZ;
afterAll(() => {
  if (ORIGINAL_TZ === undefined) delete realProcess.env.TZ;
  else realProcess.env.TZ = ORIGINAL_TZ;
});

const THANKSGIVING = vevent('DTSTART;VALUE=DATE:20261126', 'DTEND;VALUE=DATE:20261127', 'SUMMARY:No School - Thanksgiving');

describe.each(['America/Chicago', 'Pacific/Honolulu', 'Asia/Tokyo', 'UTC'])('what is still current, with the process in %s', (tz) => {
  beforeAll(() => {
    realProcess.env.TZ = tz;
  });

  it('really runs in that zone (the harness would otherwise prove nothing)', () => {
    const expected: Record<string, number> = { 'America/Chicago': 360, 'Pacific/Honolulu': 600, 'Asia/Tokyo': -540, UTC: 0 };
    expect(new Date('2026-11-26T12:00:00Z').getTimezoneOffset()).toBe(expected[tz]);
  });

  it("keeps today's all-day event after the day has ended in UTC", () => {
    // 00:30 UTC on the 27th is 6:30 pm on the 26th in Chicago and 2:30 pm in
    // Honolulu: Thanksgiving is still today on those screens.
    expect(starts(wrap(THANKSGIVING), new Date('2026-11-27T00:30:00Z'))).toEqual(['2026-11-26T00:00:00.000Z']);
  });

  it('keeps an all-day event for as long as a timed one: a day after it started, on the westernmost screen', () => {
    // At UTC-12 the 26th starts at 12:00 UTC on the 26th; a day later is
    // 12:00 UTC on the 27th.
    expect(starts(wrap(THANKSGIVING), new Date('2026-11-27T12:00:00Z'))).toEqual(['2026-11-26T00:00:00.000Z']);
    expect(starts(wrap(THANKSGIVING), new Date('2026-11-27T12:00:01Z'))).toEqual([]);
  });

  it("keeps today's occurrence of an all-day series the same way", () => {
    const daily = vevent('DTSTART;VALUE=DATE:20261123', 'SUMMARY:Book Fair', 'RRULE:FREQ=DAILY;UNTIL=20261127');
    expect(starts(wrap(daily), new Date('2026-11-27T00:30:00Z'))).toEqual([
      '2026-11-26T00:00:00.000Z',
      '2026-11-27T00:00:00.000Z',
    ]);
  });

  it('keeps a time written without a zone the same way', () => {
    const concert = vevent('DTSTART:20261126T193000', 'SUMMARY:Winter Concert');
    // 7:30 pm as written. On a Honolulu screen that moment is 05:30 UTC on
    // the 27th, so at 20:00 UTC on the 27th it started less than a day ago.
    expect(starts(wrap(concert), new Date('2026-11-27T20:00:00Z'))).toEqual(['2026-11-26T19:30:00.000Z']);
    expect(starts(wrap(concert), new Date('2026-11-28T07:30:01Z'))).toEqual([]);
  });

  it('does not keep a real instant any longer than before', () => {
    const meeting = vevent('DTSTART:20261125T230000Z', 'SUMMARY:Board Meeting');
    expect(starts(wrap(meeting), new Date('2026-11-26T23:00:00Z'))).toEqual(['2026-11-25T23:00:00.000Z']);
    expect(starts(wrap(meeting), new Date('2026-11-27T00:30:00Z'))).toEqual([]);
    const zoned = vevent('DTSTART;TZID=America/Chicago:20261125T170000', 'SUMMARY:Board Meeting');
    expect(starts(wrap(zoned), new Date('2026-11-27T00:30:00Z'))).toEqual([]);
  });
});

describe('rules that are not expanded', () => {
  const NOW = new Date('2026-11-20T15:00:00Z');

  it('COUNT together with UNTIL: only the event\'s own start, flagged', () => {
    const result = parseIcs(
      wrap(vevent('DTSTART;TZID=America/Chicago:20261123T090000', 'SUMMARY:Standup', 'RRULE:FREQ=DAILY;COUNT=5;UNTIL=20261125T150000Z')),
      NOW,
    );
    expect(result.events.map((e) => e.start)).toEqual(['2026-11-23T15:00:00.000Z']);
    expect(result.meta.hasUnexpandedRecurrence).toBe(true);
  });

  it('a series trimmed by an exclusion rule: only the event\'s own start, flagged', () => {
    // Mon 23 – Fri 27 Nov, with Tuesday and Wednesday excluded by rule.
    const result = parseIcs(
      wrap(
        vevent('DTSTART:20261123T150000Z', 'SUMMARY:Tutoring', 'RRULE:FREQ=DAILY;COUNT=5', 'EXRULE:FREQ=DAILY;BYDAY=TU,WE'),
      ),
      NOW,
    );
    expect(result.events.map((e) => e.start)).toEqual(['2026-11-23T15:00:00.000Z']);
    expect(result.meta.hasUnexpandedRecurrence).toBe(true);
  });

  it('the same series without the exclusion rule is expanded in full, unflagged', () => {
    const result = parseIcs(wrap(vevent('DTSTART:20261123T150000Z', 'SUMMARY:Tutoring', 'RRULE:FREQ=DAILY;COUNT=5')), NOW);
    expect(result.events).toHaveLength(5);
    expect(result.meta.hasUnexpandedRecurrence).toBe(false);
  });
});

describe('a document cut short', () => {
  const NOW = new Date('2026-11-20T15:00:00Z');
  const oneOff = (i: number) => vevent('DTSTART:20261201T150000Z', `SUMMARY:Event ${i}`);

  it('says so when there were more events than it collects', () => {
    const doc = wrap(Array.from({ length: MAX_COLLECTED_EVENTS + 1 }, (_, i) => oneOff(i)).join(''));
    const result = parseIcs(doc, NOW);
    expect(result.events).toHaveLength(MAX_CALENDAR_EVENTS);
    expect(result.meta.collectionLimitReached).toBe(true);
  });

  it('says so when one series alone passes the limit', () => {
    const series = vevent('DTSTART:20261121T000000Z', 'SUMMARY:Bell', 'RRULE:FREQ=DAILY');
    const doc = wrap(Array.from({ length: 80 }, () => series).join('')); // 80 x 30 days
    expect(parseIcs(doc, NOW).meta.collectionLimitReached).toBe(true);
  });

  it('does not say so for a document read to the end', () => {
    const exactly = wrap(Array.from({ length: MAX_COLLECTED_EVENTS }, (_, i) => oneOff(i)).join(''));
    expect(parseIcs(exactly, NOW).meta).not.toHaveProperty('collectionLimitReached');
    expect(parseIcs(wrap(oneOff(1)), NOW).meta).not.toHaveProperty('collectionLimitReached');
  });
});

describe('zone names in one document', () => {
  const NOW = new Date('2026-11-20T15:00:00Z');

  it('looks up a bounded number of unknown names; known names keep resolving, unknown ones stay as written', () => {
    const known = (i: number) => vevent(`DTSTART;TZID=America/Chicago:20261201T09${String(i).padStart(2, '0')}00`, `SUMMARY:Known ${i}`);
    const unknown = Array.from({ length: 150 }, (_, i) =>
      vevent(`DTSTART;TZID=Nowhere/Zone_${i}:20261202T100000`, `SUMMARY:Unknown ${i}`),
    ).join('');
    const construct = jest.spyOn(Intl, 'DateTimeFormat');
    const result = parseIcs(wrap(known(0) + unknown + known(1)), NOW);
    const lookups = construct.mock.calls.filter((c) => String(c[1]?.timeZone).includes('Zone_')).length;
    construct.mockRestore();

    expect(result.events).toHaveLength(152);
    expect(result.events.filter((e) => e.title.startsWith('Known')).map((e) => [e.start, e.floating])).toEqual([
      ['2026-12-01T15:00:00.000Z', undefined],
      ['2026-12-01T15:01:00.000Z', undefined],
    ]);
    const others = result.events.filter((e) => e.title.startsWith('Unknown'));
    expect(others.every((e) => e.start === '2026-12-02T10:00:00.000Z' && e.floating === true)).toBe(true);
    // 64 names, each tried as "Nowhere/Zone_n" and as "Zone_n".
    expect(lookups).toBe(64 * 2);
  });

  it('asks Intl about a zone once, however many calendars name it and in whatever capitals', () => {
    const zones = Intl.supportedValuesOf('timeZone');
    const calendar = (spell: (zone: string) => string) =>
      wrap(zones.map((zone) => vevent(`DTSTART;TZID=${spell(zone)}:20261201T100000`, `SUMMARY:${zone}`)).join(''));
    const first = parseIcs(calendar(String), NOW);
    const construct = jest.spyOn(Intl, 'DateTimeFormat');
    const again = [String, (z: string) => z.toLowerCase(), (z: string) => z.toUpperCase()].map((spell) => parseIcs(calendar(spell), NOW));
    const lookups = construct.mock.calls.length;
    construct.mockRestore();
    expect(first.events.every((e) => !e.floating)).toBe(true);
    expect(again).toEqual([first, first, first]);
    expect(lookups).toBe(0);
  });
});

describe('days named more than once, or far away', () => {
  const NOW = new Date('2026-11-20T15:00:00Z');

  it('a day a rule names twice is one day', () => {
    const series = (rule: string) => starts(wrap(vevent('DTSTART:20261101T150000Z', 'SUMMARY:Club', `RRULE:${rule}`)), NOW);
    // The first and third Tuesday of December 2026, and its last Thursday (the 31st is out of the window).
    expect(series('FREQ=MONTHLY;BYDAY=1TU,3TU,1TU,+1TU,3TU')).toEqual(['2026-12-01T15:00:00.000Z', '2026-12-15T15:00:00.000Z']);
    // November and December: the 24th, and the last day of the month as -1 and as its number.
    expect(series('FREQ=MONTHLY;BYMONTHDAY=24,-1,24,30,30')).toEqual(['2026-11-24T15:00:00.000Z', '2026-11-30T15:00:00.000Z']);
    // The first and the last weekday of the month, each named twice.
    expect(series('FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR,MO;BYSETPOS=1,-1,1,-1')).toEqual(['2026-11-30T15:00:00.000Z', '2026-12-01T15:00:00.000Z']);
  });

  it('an excluded time counts on every day shown, up to the last', () => {
    // A single event is shown up to 120 days ahead: 20 March 2027, 15:00 UTC.
    const event = (at: string) => vevent(`DTSTART;TZID=America/Chicago:${at}`, `EXDATE;TZID=America/Chicago:19700101T100000,${at}`);
    expect(starts(wrap(event('20270320T100000')), NOW)).toEqual([]);
    expect(starts(wrap(event('20270320T100000').replace(/EXDATE.*\r\n/, '')), NOW)).toEqual(['2027-03-20T15:00:00.000Z']);
    expect(starts(wrap(event('20261119T090000')), NOW)).toEqual([]);
    expect(starts(wrap(event('20261119T090000').replace(/EXDATE.*\r\n/, '')), NOW)).toEqual(['2026-11-19T15:00:00.000Z']);
  });
});

describe('time to read a calendar', () => {
  const NOW = new Date('2026-11-20T15:00:00Z');
  const OLD = 'DTSTART:17000101T100000';
  // Whole items only: a rule with half a day's name in it is refused, not read.
  const whole = (item: string, size: number) => Array.from({ length: Math.ceil(size / item.length) }, () => item);
  const oneRule = (head: string, item: string) => (size: number) => wrap(vevent(OLD, `RRULE:FREQ=${head}=${whole(item, size).join(',')}`));
  const manyEvents = (rule: string) => (size: number) => wrap(whole(vevent(OLD, `RRULE:FREQ=${rule}`), size).join(''));
  const positions = Array.from({ length: 366 }, (_, i) => `${i + 1},-${i + 1}`).join(',');

  it.each<[string, (size: number) => string]>([
    ['one daily rule, a long list of weekdays', oneRule('DAILY;COUNT=99999;BYDAY', 'MO')],
    ['one daily rule, a long list of days of the month', oneRule('DAILY;COUNT=99999;BYMONTHDAY', '31')],
    ['one weekly rule, a long list of weekdays', oneRule('WEEKLY;COUNT=99999;BYDAY', 'MO,TU')],
    ['one monthly rule, a long list of weekdays', oneRule('MONTHLY;COUNT=99999;BYDAY', '1MO,-1FR')],
    ['one monthly rule, a long list of days', oneRule('MONTHLY;COUNT=99999;BYMONTHDAY', '1,31')],
    ['one monthly rule, a long list of positions', oneRule('MONTHLY;COUNT=99999;BYDAY=MO;BYSETPOS', '1,-1')],
    ['many monthly rules, every day and position', manyEvents(`MONTHLY;COUNT=99999;BYDAY=SU,MO,TU,WE,TH,FR,SA;BYSETPOS=${positions}`)],
    ['many yearly rules, every month, day and position', manyEvents(`YEARLY;COUNT=99999;BYMONTH=1,2,3,4,5,6,7,8,9,10,11,12;BYDAY=SU,MO,TU,WE,TH,FR,SA;BYSETPOS=${positions}`)],
  ])('is in proportion to its size: %s', (_, make) => expectLinear(make, (text) => parseIcs(text, NOW)));
});

describe('wall clock to instant, against Intl directly', () => {
  // For an instant t, the zone's wall clock is read from Intl here, with no
  // code shared with the parser; converting that wall clock back must give t
  // — or, for a wall time that happens twice, the earlier of the two.
  const wallOf = (t: number, zone: string): number => {
    const parts: Record<string, number> = {};
    const fmt = new Intl.DateTimeFormat('en-GB', {
      timeZone: zone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    for (const p of fmt.formatToParts(new Date(t))) if (p.type !== 'literal') parts[p.type] = Number(p.value);
    return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  };

  it.each([
    'America/Chicago',
    'America/Los_Angeles',
    'America/St_Johns',
    'Europe/London',
    'Australia/Lord_Howe',
    'Australia/Sydney',
    'Asia/Kolkata',
    'Pacific/Honolulu',
    'Pacific/Kiritimati',
  ])('round-trips every 90 minutes of 2026 and 2027 in %s', (zone) => {
    const STEP = 90 * 60 * 1000;
    let checked = 0;
    let twice = 0;
    for (let t = Date.UTC(2026, 0, 1, 0, 15); t < Date.UTC(2028, 0, 1); t += STEP) {
      const wall = wallOf(t, zone);
      const back = wallTimeToInstant(wall, zone)!;
      if (back !== t) {
        // Only a repeated wall time may differ, and then by being earlier.
        expect(back).toBeLessThan(t);
        expect(wallOf(back, zone)).toBe(wall);
        twice++;
      }
      checked++;
    }
    expect(checked).toBe(11680);
    // A repeated hour (half-hour on Lord Howe) is 0 or 1 of the 90-minute
    // samples per autumn; never a systematic difference.
    expect(twice).toBeLessThanOrEqual(2);
  });
});
