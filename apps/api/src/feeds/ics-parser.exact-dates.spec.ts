/**
 * The calendar parser's contract: a date it returns is exactly what the
 * calendar says, wherever the server and the screen are. Every case runs with
 * the process in three zones — the old tests passed only because CI is UTC.
 *
 * Expected values were worked out by hand from a wall calendar and the zone's
 * published offsets (US daylight saving ended 1 November 2026), not by running
 * the parser.
 */
import { parseIcs, MAX_CALENDAR_EVENTS } from './ics-parser';
import { resolveTimeZone, wallTimeToInstant } from './ics-timezone';

function wrap(vevents: string, head = ''): string {
  return `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Test//Test//EN\r\n${head}${vevents}END:VCALENDAR\r\n`;
}
function vevent(...lines: string[]): string {
  return `BEGIN:VEVENT\r\n${lines.join('\r\n')}\r\nEND:VEVENT\r\n`;
}
const starts = (ics: string, now: Date) => parseIcs(ics, now).events.map((e) => e.start);

// Friday 20 November 2026, 9 am in Chicago.
const NOW = new Date('2026-11-20T15:00:00Z');

// Jest hands a test a COPY of process.env, so assigning TZ there changes
// nothing. vm.runInThisContext evaluates outside Jest's sandbox and returns
// the real process, whose TZ setter
// re-reads the zone. The first test in each block proves the switch took.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const realProcess: NodeJS.Process = require('vm').runInThisContext('process');
const ORIGINAL_TZ = realProcess.env.TZ;
afterAll(() => {
  if (ORIGINAL_TZ === undefined) delete realProcess.env.TZ;
  else realProcess.env.TZ = ORIGINAL_TZ;
});

describe.each(['America/Chicago', 'America/Los_Angeles', 'Asia/Tokyo', 'UTC'])('parseIcs with the process in %s', (tz) => {
  beforeAll(() => {
    realProcess.env.TZ = tz;
  });

  it('really runs in that zone (the harness would otherwise prove nothing)', () => {
    const expected: Record<string, number> = { 'America/Chicago': 360, 'America/Los_Angeles': 480, 'Asia/Tokyo': -540, UTC: 0 };
    expect(new Date('2026-11-26T12:00:00Z').getTimezoneOffset()).toBe(expected[tz]);
  });

  describe('all-day events', () => {
    it('returns the calendar date itself, as midnight UTC, flagged all-day', () => {
      const result = parseIcs(wrap(vevent('DTSTART;VALUE=DATE:20261126', 'DTEND;VALUE=DATE:20261127', 'SUMMARY:No School - Thanksgiving')), NOW);
      expect(result.events).toEqual([
        { title: 'No School - Thanksgiving', start: '2026-11-26T00:00:00.000Z', end: '2026-11-27T00:00:00.000Z', location: null, allDay: true },
      ]);
    });

    it('refuses a date that does not exist instead of rolling it into the next month', () => {
      expect(starts(wrap(vevent('DTSTART;VALUE=DATE:20261131', 'SUMMARY:Not a date')), NOW)).toEqual([]);
    });
  });

  describe('times with a zone', () => {
    it('resolves an IANA TZID to the real instant (winter)', () => {
      const result = parseIcs(
        wrap(vevent('DTSTART;TZID=America/Chicago:20261201T180000', 'DTEND;TZID=America/Chicago:20261201T193000', 'SUMMARY:Board Meeting')),
        NOW,
      );
      // 6:00 pm Central Standard Time is 00:00 UTC the next day.
      expect(result.events).toEqual([
        { title: 'Board Meeting', start: '2026-12-02T00:00:00.000Z', end: '2026-12-02T01:30:00.000Z', location: null, allDay: false },
      ]);
    });

    it('resolves an IANA TZID to the real instant (summer, daylight time)', () => {
      const july = new Date('2026-07-01T12:00:00Z');
      // 9:00 am Eastern Daylight Time is 13:00 UTC.
      expect(starts(wrap(vevent('DTSTART;TZID=America/New_York:20260706T090000', 'SUMMARY:Summer School')), july)).toEqual([
        '2026-07-06T13:00:00.000Z',
      ]);
    });

    it.each([
      ['Central Standard Time', '2026-12-02T00:00:00.000Z'],
      ['"Central Standard Time"', '2026-12-02T00:00:00.000Z'],
      ['"(UTC-06:00) Central Time (US & Canada)"', '2026-12-02T00:00:00.000Z'],
      ['Eastern Standard Time', '2026-12-01T23:00:00.000Z'],
      ['Pacific Standard Time', '2026-12-02T02:00:00.000Z'],
      ['Tokyo Standard Time', '2026-12-01T09:00:00.000Z'],
      ['/mozilla.org/20050126_1/America/Los_Angeles', '2026-12-02T02:00:00.000Z'],
      ['/freeassociation.sourceforge.net/Tzfile/America/New_York', '2026-12-01T23:00:00.000Z'],
      ['America/Argentina/Buenos_Aires', '2026-12-01T21:00:00.000Z'],
    ])('resolves the zone name %s', (tzid, expected) => {
      expect(starts(wrap(vevent(`DTSTART;TZID=${tzid}:20261201T180000`, 'SUMMARY:Zoned')), NOW)).toEqual([expected]);
    });

    it('keeps a weekly event at the same wall-clock time across the end of daylight saving', () => {
      const october = new Date('2026-10-25T12:00:00Z');
      const got = starts(
        wrap(vevent('DTSTART;TZID=America/Chicago:20261027T150000', 'SUMMARY:Practice', 'RRULE:FREQ=WEEKLY;COUNT=3')),
        october,
      );
      // 3 pm CDT (UTC-5) on 27 Oct; 3 pm CST (UTC-6) on 3 and 10 Nov.
      expect(got).toEqual(['2026-10-27T20:00:00.000Z', '2026-11-03T21:00:00.000Z', '2026-11-10T21:00:00.000Z']);
    });

    it('uses the calendar X-WR-TIMEZONE for a time written without a zone', () => {
      const result = parseIcs(wrap(vevent('DTSTART:20261201T180000', 'SUMMARY:Concert'), 'X-WR-TIMEZONE:America/Denver\r\n'), NOW);
      // 6:00 pm Mountain Standard Time is 01:00 UTC the next day.
      expect(result.events.map((e) => [e.start, e.floating])).toEqual([['2026-12-02T01:00:00.000Z', undefined]]);
    });

    it('returns a time with no zone as written, marked floating, never shifted', () => {
      const result = parseIcs(wrap(vevent('DTSTART:20261201T180000', 'SUMMARY:Concert')), NOW);
      expect(result.events).toEqual([
        { title: 'Concert', start: '2026-12-01T18:00:00.000Z', end: null, location: null, allDay: false, floating: true },
      ]);
    });

    it('returns a time whose zone name is unknown as written, marked floating', () => {
      const result = parseIcs(wrap(vevent('DTSTART;TZID=Customized Time Zone:20261201T180000', 'SUMMARY:Concert')), NOW);
      expect(result.events.map((e) => [e.start, e.floating])).toEqual([['2026-12-01T18:00:00.000Z', true]]);
    });

    it('does not mark a UTC time as floating', () => {
      const result = parseIcs(wrap(vevent('DTSTART:20261201T180000Z', 'SUMMARY:Webinar')), NOW);
      expect(result.events[0]).toEqual({ title: 'Webinar', start: '2026-12-01T18:00:00.000Z', end: null, location: null, allDay: false });
    });
  });

  describe('recurrence rules it honours exactly', () => {
    it('WEEKLY with several BYDAY days lands only on those days', () => {
      const result = parseIcs(
        wrap(vevent('DTSTART;VALUE=DATE:20261116', 'SUMMARY:MWF Practice', 'RRULE:FREQ=WEEKLY;BYDAY=MO,WE,FR;UNTIL=20261204')),
        NOW,
      );
      // Window opens 19 Nov 15:00Z: Fri 20, Mon 23, Wed 25, Fri 27, Mon 30, Wed 2, Fri 4.
      expect(result.events.map((e) => e.start.slice(0, 10))).toEqual([
        '2026-11-20', '2026-11-23', '2026-11-25', '2026-11-27', '2026-11-30', '2026-12-02', '2026-12-04',
      ]);
      expect(result.meta.hasUnexpandedRecurrence).toBe(false);
    });

    it('WEEKLY every other week on two days, counted from the first week', () => {
      const got = starts(
        wrap(vevent('DTSTART;TZID=America/Chicago:20261103T090000', 'SUMMARY:Club', 'RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=TU,TH')),
        NOW,
      );
      // Weeks of 2 Nov, 16 Nov, 30 Nov, 14 Dec. 9 am CST is 15:00 UTC.
      expect(got).toEqual([
        '2026-11-19T15:00:00.000Z', '2026-12-01T15:00:00.000Z', '2026-12-03T15:00:00.000Z',
        '2026-12-15T15:00:00.000Z', '2026-12-17T15:00:00.000Z',
      ]);
    });

    it('COUNT counts occurrences from the first one, not from today', () => {
      const got = starts(wrap(vevent('DTSTART;VALUE=DATE:20261116', 'SUMMARY:Four sessions', 'RRULE:FREQ=WEEKLY;BYDAY=MO,WE;COUNT=4')), NOW);
      // 16, 18, 23, 25 Nov — the first two are already past.
      expect(got.map((s) => s.slice(0, 10))).toEqual(['2026-11-23', '2026-11-25']);
    });

    it('MONTHLY on the second Tuesday (BYDAY=2TU)', () => {
      const got = starts(wrap(vevent('DTSTART;VALUE=DATE:20260908', 'SUMMARY:PTA', 'RRULE:FREQ=MONTHLY;BYDAY=2TU')), NOW);
      expect(got.map((s) => s.slice(0, 10))).toEqual(['2026-12-08']);
    });

    it('MONTHLY on the second Tuesday, the form Apple Calendar writes (BYDAY=TU;BYSETPOS=2)', () => {
      const got = starts(wrap(vevent('DTSTART;VALUE=DATE:20260908', 'SUMMARY:PTA', 'RRULE:FREQ=MONTHLY;BYDAY=TU;BYSETPOS=2')), NOW);
      expect(got.map((s) => s.slice(0, 10))).toEqual(['2026-12-08']);
    });

    it('MONTHLY on the last Friday (BYDAY=-1FR)', () => {
      const got = starts(wrap(vevent('DTSTART;VALUE=DATE:20260925', 'SUMMARY:Assembly', 'RRULE:FREQ=MONTHLY;BYDAY=-1FR')), NOW);
      expect(got.map((s) => s.slice(0, 10))).toEqual(['2026-11-27']);
    });

    it('MONTHLY by day of month, including the last day (BYMONTHDAY=15,-1)', () => {
      const got = starts(wrap(vevent('DTSTART;VALUE=DATE:20260915', 'SUMMARY:Payroll', 'RRULE:FREQ=MONTHLY;BYMONTHDAY=15,-1')), NOW);
      expect(got.map((s) => s.slice(0, 10))).toEqual(['2026-11-30', '2026-12-15']);
    });

    it('MONTHLY on the 31st skips a month that has no 31st', () => {
      const february = new Date('2026-02-10T15:00:00Z');
      // Window is 9 Feb – 12 Mar: February has no 31st, and 31 March is outside.
      expect(starts(wrap(vevent('DTSTART;VALUE=DATE:20260131', 'SUMMARY:Month end', 'RRULE:FREQ=MONTHLY')), february)).toEqual([]);
    });

    it('YEARLY on the fourth Thursday of November', () => {
      const got = starts(wrap(vevent('DTSTART;VALUE=DATE:20201126', 'SUMMARY:Thanksgiving', 'RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=4TH')), NOW);
      expect(got).toEqual(['2026-11-26T00:00:00.000Z']);
    });

    it('YEARLY on 29 February skips a year that has none', () => {
      const feb2027 = new Date('2027-02-20T15:00:00Z');
      expect(starts(wrap(vevent('DTSTART;VALUE=DATE:20240229', 'SUMMARY:Leap day', 'RRULE:FREQ=YEARLY')), feb2027)).toEqual([]);
    });

    it('a daily event that began many years ago still shows this month', () => {
      const got = starts(wrap(vevent('DTSTART:20100101T140000Z', 'SUMMARY:Morning announcements', 'RRULE:FREQ=DAILY')), NOW);
      expect(got[0]).toBe('2026-11-20T14:00:00.000Z'); // window opens 19 Nov 15:00Z
      expect(got).toHaveLength(31);
    });
  });

  describe('recurrence rules it does not honour', () => {
    it.each([
      ['FREQ=WEEKLY;BYDAY=MO;BYHOUR=9,15'],
      ['FREQ=YEARLY;BYWEEKNO=48'],
      ['FREQ=YEARLY;BYYEARDAY=327'],
      ['FREQ=YEARLY;BYDAY=20MO'],
      ['FREQ=WEEKLY;INTERVAL=0'],
      ['FREQ=WEEKLY;UNTIL=someday'],
      ['FREQ=DAILY;COUNT=abc'],
    ])('%s shows only the event\'s own start date and flags the calendar', (rrule) => {
      const result = parseIcs(wrap(vevent('DTSTART:20261123T150000Z', 'SUMMARY:Unusual rule', `RRULE:${rrule}`)), NOW);
      expect(result.events.map((e) => e.start)).toEqual(['2026-11-23T15:00:00.000Z']);
      expect(result.meta.hasUnexpandedRecurrence).toBe(true);
      expect(result.meta.recurringEventCount).toBe(1);
    });

    it('shows nothing for such a rule once its own start date has passed', () => {
      const result = parseIcs(wrap(vevent('DTSTART:20260105T150000Z', 'SUMMARY:Unusual rule', 'RRULE:FREQ=YEARLY;BYWEEKNO=2')), NOW);
      expect(result.events).toEqual([]);
      expect(result.meta.hasUnexpandedRecurrence).toBe(true);
    });
  });

  describe('cancelled and excluded occurrences', () => {
    it('drops a cancelled event', () => {
      const ics = wrap(
        vevent('DTSTART;VALUE=DATE:20261124', 'SUMMARY:Book Fair', 'STATUS:CANCELLED') +
          vevent('DTSTART;VALUE=DATE:20261125', 'SUMMARY:Early Release', 'STATUS:CONFIRMED'),
      );
      expect(parseIcs(ics, NOW).events.map((e) => e.title)).toEqual(['Early Release']);
    });

    it('drops every occurrence of a cancelled recurring event', () => {
      const ics = wrap(vevent('DTSTART:20261116T180000Z', 'SUMMARY:Rehearsal', 'RRULE:FREQ=WEEKLY', 'STATUS:CANCELLED'));
      expect(parseIcs(ics, NOW).events).toEqual([]);
    });

    it('drops the dates listed in EXDATE (zoned, comma-separated and repeated)', () => {
      const got = starts(
        wrap(
          vevent(
            'DTSTART;TZID=America/Chicago:20261116T180000',
            'SUMMARY:Rehearsal',
            'RRULE:FREQ=WEEKLY',
            'EXDATE;TZID=America/Chicago:20261123T180000,20261207T180000',
            'EXDATE:20261215T000000Z',
          ),
        ),
        NOW,
      );
      // Mondays 6 pm CST are Tuesdays 00:00 UTC. In the window: 24 Nov, 1 Dec,
      // 8 Dec, 15 Dec (UTC). Excluded: Mon 23 Nov and Mon 7 Dec by wall time,
      // and Mon 14 Dec written as its UTC instant. Only 1 Dec (UTC) remains.
      expect(got).toEqual(['2026-12-01T00:00:00.000Z']);
    });

    it('drops an all-day occurrence listed in a DATE-valued EXDATE', () => {
      const got = starts(
        wrap(vevent('DTSTART;VALUE=DATE:20261123', 'SUMMARY:Spirit Week', 'RRULE:FREQ=DAILY;COUNT=5', 'EXDATE;VALUE=DATE:20261126')),
        NOW,
      );
      expect(got.map((s) => s.slice(0, 10))).toEqual(['2026-11-23', '2026-11-24', '2026-11-25', '2026-11-27']);
    });

    it('shows a moved occurrence once, at its new time', () => {
      const ics = wrap(
        vevent('UID:series-1', 'DTSTART:20261123T180000Z', 'SUMMARY:Rehearsal', 'RRULE:FREQ=WEEKLY;COUNT=2') +
          vevent('UID:series-1', 'RECURRENCE-ID:20261130T180000Z', 'DTSTART:20261201T190000Z', 'SUMMARY:Rehearsal (moved)'),
      );
      expect(parseIcs(ics, NOW).events.map((e) => [e.title, e.start])).toEqual([
        ['Rehearsal', '2026-11-23T18:00:00.000Z'],
        ['Rehearsal (moved)', '2026-12-01T19:00:00.000Z'],
      ]);
    });

    it('drops a single cancelled occurrence of a series', () => {
      const ics = wrap(
        vevent('UID:series-2', 'DTSTART:20261123T180000Z', 'SUMMARY:Rehearsal', 'RRULE:FREQ=WEEKLY;COUNT=3') +
          vevent('UID:series-2', 'RECURRENCE-ID:20261130T180000Z', 'DTSTART:20261130T180000Z', 'SUMMARY:Rehearsal', 'STATUS:CANCELLED'),
      );
      expect(starts(ics, NOW)).toEqual(['2026-11-23T18:00:00.000Z', '2026-12-07T18:00:00.000Z']);
    });
  });

  it('a busy recurring event listed first does not push out an earlier one-off', () => {
    const busy = Array.from({ length: 8 }, (_, i) => vevent('DTSTART:20261119T160000Z', `SUMMARY:Daily ${i}`, 'RRULE:FREQ=DAILY')).join('');
    const result = parseIcs(wrap(busy + vevent('DTSTART:20261120T170000Z', 'SUMMARY:Picture Day')), NOW);
    expect(result.events).toHaveLength(MAX_CALENDAR_EVENTS);
    expect(result.events.map((e) => e.title)).toContain('Picture Day');
  });

  it('stays fast on a document full of long-running rules', () => {
    const many = Array.from({ length: 3000 }, (_, i) =>
      vevent('DTSTART;TZID=America/Chicago:19900101T090000', `SUMMARY:Old ${i}`, 'RRULE:FREQ=DAILY;COUNT=100000'),
    ).join('');
    const began = Date.now();
    const result = parseIcs(wrap(many), NOW);
    expect(Date.now() - began).toBeLessThan(3000);
    expect(result.events.length).toBeLessThanOrEqual(MAX_CALENDAR_EVENTS);
    expect(result.meta.hasUnexpandedRecurrence).toBe(true);
  });
});

describe('time-zone resolution', () => {
  it('returns null for a name it does not know', () => {
    expect(resolveTimeZone('Customized Time Zone')).toBeNull();
    expect(resolveTimeZone('')).toBeNull();
    expect(resolveTimeZone('-0600')).toBeNull();
    expect(wallTimeToInstant(0, 'Not/AZone')).toBeNull();
  });

  it('reads a wall time that happens twice as its first occurrence', () => {
    // 1:30 am on 1 Nov 2026 in Chicago happens at 06:30Z (CDT) and 07:30Z (CST).
    expect(new Date(wallTimeToInstant(Date.UTC(2026, 10, 1, 1, 30), 'America/Chicago')!).toISOString()).toBe('2026-11-01T06:30:00.000Z');
  });

  it('reads a wall time that never happens with the offset before the change', () => {
    // 2:30 am on 8 Mar 2026 does not exist in Chicago; read as CST it is 08:30Z.
    expect(new Date(wallTimeToInstant(Date.UTC(2026, 2, 8, 2, 30), 'America/Chicago')!).toISOString()).toBe('2026-03-08T08:30:00.000Z');
  });
});
