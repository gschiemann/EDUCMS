/**
 * A calendar-feed date reads the same on a screen in any time zone.
 *
 * The API sends an all-day event as midnight UTC of its calendar date. A
 * formatter that prints it in the screen's own zone shows the day before on
 * every screen west of UTC — invisible to a test suite that only runs in UTC,
 * so every case here runs with the process in three zones plus UTC.
 */
import { render, screen, waitFor } from '@testing-library/react';
import { WidgetPreview, formatIcsEventDate } from '../WidgetRenderer';
import { calendarDisplayEvents, withCalendarFeed } from '../CalendarFeedBoundary';
import { formatCalendarEventDate, formatCalendarEventTime } from '../calendar-feed-format';
import { RenderSurfaceProvider } from '../render-surface';
import type { CalendarFeedEvent } from '../feed-types';

// Jest hands a test a COPY of process.env, so assigning TZ there changes
// nothing. vm.runInThisContext evaluates outside Jest's sandbox and returns
// the real process, whose TZ setter re-reads the zone. The first test in each
// block proves the switch took.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const realProcess: NodeJS.Process = require('vm').runInThisContext('process');
const ORIGINAL_TZ = realProcess.env.TZ;
const originalFetch = global.fetch;
afterAll(() => {
  if (ORIGINAL_TZ === undefined) delete realProcess.env.TZ;
  else realProcess.env.TZ = ORIGINAL_TZ;
});
afterEach(() => {
  global.fetch = originalFetch;
});

const thanksgiving: CalendarFeedEvent = {
  title: 'No School - Thanksgiving',
  start: '2026-11-26T00:00:00.000Z',
  end: '2026-11-27T00:00:00.000Z',
  location: null,
  allDay: true,
};
/** 6:00 pm in Chicago (CST), a real instant. */
const boardMeeting: CalendarFeedEvent = {
  title: 'Board Meeting',
  start: '2026-12-02T00:00:00.000Z',
  end: null,
  location: null,
  allDay: false,
};
/** "7:30 PM" written by the calendar with no time zone. */
const concert: CalendarFeedEvent = {
  title: 'Winter Concert',
  start: '2026-12-10T19:30:00.000Z',
  end: null,
  location: null,
  allDay: false,
  floating: true,
};

const OFFSETS: Record<string, number> = { 'America/Chicago': 360, 'America/Los_Angeles': 480, 'Asia/Tokyo': -540, UTC: 0 };
/** The board meeting's own date and time as a person in each zone reads it. */
const MEETING_LOCAL: Record<string, [string, string]> = {
  'America/Chicago': ['Dec 1', '6:00 PM'],
  'America/Los_Angeles': ['Dec 1', '4:00 PM'],
  'Asia/Tokyo': ['Dec 2', '9:00 AM'],
  UTC: ['Dec 2', '12:00 AM'],
};
const plain = (s: string) => s.replace(/ /g, ' ');
/** 7:00 pm on 25 Nov in Chicago, a real instant (01:00 UTC on the 26th). */
const eveMeeting: CalendarFeedEvent = { title: 'Evening Meeting', start: '2026-11-26T01:00:00.000Z', end: null, location: null, allDay: false };
/** 8:00 am on 26 Nov in Tokyo, a real instant (23:00 UTC on the 25th). */
const tokyoMorning: CalendarFeedEvent = { title: 'Morning Assembly', start: '2026-11-25T23:00:00.000Z', end: null, location: null, allDay: false };
/** What a person in each zone expects, top to bottom, by their own clock. */
const LOCAL_ORDER: Record<string, string[]> = {
  'America/Chicago': ['Morning Assembly', 'Evening Meeting', 'No School - Thanksgiving'],
  'America/Los_Angeles': ['Morning Assembly', 'Evening Meeting', 'No School - Thanksgiving'],
  'Asia/Tokyo': ['No School - Thanksgiving', 'Morning Assembly', 'Evening Meeting'],
  UTC: ['Morning Assembly', 'No School - Thanksgiving', 'Evening Meeting'],
};

describe.each(Object.keys(OFFSETS))('calendar feed dates on a screen in %s', (tz) => {
  beforeAll(() => {
    realProcess.env.TZ = tz;
  });

  it('really runs in that zone (the harness would otherwise prove nothing)', () => {
    expect(new Date('2026-11-26T12:00:00Z').getTimezoneOffset()).toBe(OFFSETS[tz]);
  });

  it('formats an all-day event as its own calendar date', () => {
    expect(formatCalendarEventDate(thanksgiving, 'en-US')).toBe('Nov 26');
    expect(formatCalendarEventTime(thanksgiving, 'en-US')).toBe('');
  });

  it('formats a time written without a zone exactly as written', () => {
    expect(formatCalendarEventDate(concert, 'en-US')).toBe('Dec 10');
    expect(plain(formatCalendarEventTime(concert, 'en-US'))).toBe('7:30 PM');
  });

  it('formats a real instant in the screen\'s own zone', () => {
    expect(formatCalendarEventDate(boardMeeting, 'en-US')).toBe(MEETING_LOCAL[tz][0]);
    expect(plain(formatCalendarEventTime(boardMeeting, 'en-US'))).toBe(MEETING_LOCAL[tz][1]);
  });

  it('gives every calendar design the right date for an all-day event', () => {
    const [row] = calendarDisplayEvents([thanksgiving]);
    expect(row.date).toMatch(/26/);
    expect(row.date).not.toMatch(/25|27/);
    expect(row.time).toBe('All day');
  });

  it('shows the right date through a calendar design on a screen', () => {
    const Design = ({ config }: { config: any }) => (
      <ul>
        {config.events.map((e: any, i: number) => (
          <li key={i} data-testid="row">{`${e.title} | ${e.date} | ${e.time}`}</li>
        ))}
      </ul>
    );
    const Calendar = withCalendarFeed(Design);
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ events: [thanksgiving], meta: { recurringEventCount: 0, recurrenceExpansionDays: 30, hasUnexpandedRecurrence: false } }),
    }) as any;
    render(
      <RenderSurfaceProvider surface="player">
        <Calendar config={{ feedUrl: 'https://school.example/calendar.ics' }} />
      </RenderSurfaceProvider>,
    );
    return waitFor(() => {
      const text = screen.getByTestId('row').textContent || '';
      expect(text).toMatch(/No School - Thanksgiving \| .*26.* \| All day/);
      expect(text).not.toMatch(/25/);
    });
  });

  it('shows the right date in the standard calendar widget', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        events: [thanksgiving, boardMeeting],
        meta: { recurringEventCount: 0, recurrenceExpansionDays: 30, hasUnexpandedRecurrence: false },
      }),
    }) as any;
    const view = render(
      <div style={{ position: 'relative', width: 400, height: 300 }}>
        <WidgetPreview widgetType="CALENDAR" config={{ feedUrl: 'https://school.example/calendar.ics' }} width={50} height={50} live={false} />
      </div>,
    );
    await waitFor(() => expect(screen.getByText('No School - Thanksgiving')).toBeInTheDocument());
    const text = plain(view.container.textContent || '');
    // The month is printed in the machine's own language here, so only the
    // day numbers are matched: the 26th, never the 25th or 27th.
    expect(text).toMatch(/(?<!\d)26(?!\d)/);
    expect(text).not.toMatch(/(?<!\d)(25|27)(?!\d)/);
    // This design prints a row's date only; a timed event's date is the
    // screen's own (1 or 2 December).
    expect(text).toMatch(new RegExp(`(?<!\\d)${MEETING_LOCAL[tz][0].replace('Dec ', '')}(?!\\d)`));
    expect(text).not.toMatch(new RegExp(`(?<!\\d)${MEETING_LOCAL[tz][0] === 'Dec 1' ? 2 : 1}(?!\\d)`));
  });

  it('gives every calendar design a time written without a zone exactly as written', () => {
    const [row] = calendarDisplayEvents([concert]);
    expect(row.date).toMatch(/(?<!\d)10(?!\d)/);
    expect(plain(row.time)).toMatch(/(?<!\d)(7:30|19:30)(?!\d)/);
  });

  it('lists events in the order a person in this zone reads them, not on one UTC axis', () => {
    // The API's order is one UTC axis: 23:00Z on the 25th, the 26th as a date, 01:00Z on the 26th.
    const rows = calendarDisplayEvents([tokyoMorning, thanksgiving, eveMeeting]);
    expect(rows.map((r) => r.title)).toEqual(LOCAL_ORDER[tz]);
  });

  it('formats the merged-list row of the standard calendar widget the same way', () => {
    expect(formatIcsEventDate(thanksgiving)).toBe('Nov 26');
    expect(plain(formatIcsEventDate(concert))).toBe('Dec 10 · 7:30 PM');
    expect(plain(formatIcsEventDate(boardMeeting))).toBe(`${MEETING_LOCAL[tz][0]} · ${MEETING_LOCAL[tz][1]}`);
  });
});

describe('a calendar the API could not refresh', () => {
  it('is labelled as delayed, not as connected', async () => {
    const Design = ({ config }: { config: any }) => <p>{config.events.map((e: any) => e.title).join(',')}</p>;
    const Calendar = withCalendarFeed(Design);
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        events: [thanksgiving],
        cached: true,
        stale: true,
        meta: { recurringEventCount: 0, recurrenceExpansionDays: 30, hasUnexpandedRecurrence: false },
      }),
    }) as any;
    render(
      <RenderSurfaceProvider surface="player">
        <Calendar config={{ feedUrl: 'https://school.example/stale.ics' }} />
      </RenderSurfaceProvider>,
    );
    await waitFor(() => expect(screen.getByText('No School - Thanksgiving')).toBeInTheDocument());
    expect(screen.getByText('Calendar refresh delayed')).toBeInTheDocument();
    expect(screen.queryByText('Connected calendar')).toBeNull();
  });
});
