import { isPlayingNow, isTodays } from '../todaysSchedules';

// 2027-01-01 is a Friday.
const at = (day: number, hour: number, minute = 0) => new Date(2027, 0, day, hour, minute);
const bar = { daysOfWeek: 'Fri', timeStart: '17:00', timeEnd: '02:00' };

describe('what the dashboard calls today and playing now', () => {
  it.each([
    ['Friday noon', at(1, 12), true, false],
    ['Friday evening', at(1, 20), true, true],
    ['after midnight, still Friday night', at(2, 1), true, true],
    ['Saturday at three', at(2, 3), false, false],
    ['Saturday evening', at(2, 20), false, false],
    ['the night before, Friday at one', at(1, 1), true, false],
  ])('17:00 to 02:00 on Fridays: %s', (_name, now, todays, playing) => {
    expect(isTodays(bar, now)).toBe(todays);
    expect(isPlayingNow(bar, now)).toBe(playing);
  });

  it('every night 17:00 to 02:00 plays at one, not at noon', () => {
    const nightly = { timeStart: '17:00', timeEnd: '02:00' };
    expect(isPlayingNow(nightly, at(2, 1))).toBe(true);
    expect(isPlayingNow(nightly, at(2, 12))).toBe(false);
    expect(isTodays(nightly, at(2, 12))).toBe(true);
  });

  it('lunch plays at lunch, and one without limits always', () => {
    const lunch = { daysOfWeek: 'Fri,Sat', timeStart: '11:00', timeEnd: '14:00' };
    expect([at(1, 10, 59), at(1, 11), at(1, 14), at(1, 14, 1)].map((now) => isPlayingNow(lunch, now)))
      .toEqual([false, true, true, false]);
    expect(isPlayingNow({}, at(1, 3))).toBe(true);
  });

  it('one that is booked for later or over is neither', () => {
    const later = { startTime: at(9, 0) };
    const over = { endTime: at(1, 23, 59) };
    for (const rule of [later, over]) {
      expect(isTodays(rule, at(2, 12))).toBe(false);
      expect(isPlayingNow(rule, at(2, 12))).toBe(false);
    }
  });
});
