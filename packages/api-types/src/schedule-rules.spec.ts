/**
 * Who plays when several schedules reach one screen (2026-12-26).
 *
 * Most cases here are a small screen, not a function call: `publish` does to
 * the list of rules what every go-live door does (make room, then store the new
 * rule), and `onAir` answers what the player shows at a moment. The first block
 * is the report that started this: a special for one future day switched the
 * daily Lunch and Dinner menus off at once and for good.
 */
import {
  FALLBACK_PRIORITY,
  isOnByDate,
  isTimeLimited,
  keepsAsFallback,
  liveFrom,
  orderRules,
  ruleOutcome,
  shouldDisplace,
  START_SLACK_MS,
  windowsCollide,
  type OrderableRule,
  type RuleFields,
} from './schedule-rules';

const at = (iso: string) => Date.parse(`${iso}:00Z`);
const ALL = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

type Rule = OrderableRule & { name: string };

/** One screen: rules of its own (`screenId`) and rules of the group it is in. */
class Screen {
  rules: Rule[] = [];
  private n = 0;

  /** What a publish does: make room, then store the rule with its live start. */
  publish(now: string, name: string, rule: RuleFields & { group?: boolean } = {}, opts: { replaceEverything?: boolean } = {}) {
    const nowMs = at(now);
    const { group, ...fields } = rule;
    const incoming: RuleFields = { startTime: new Date(nowMs), ...fields };
    // A screen's own publish never touches its group's rules: they play on the
    // other screens. A group publish reaches both.
    const reach = group ? this.rules : this.rules.filter((r) => r.screenId);
    const outcome = new Map(reach.map((r) => [r, ruleOutcome(r, incoming, { nowMs, ...opts })]));
    this.rules = this.rules
      .filter((r) => outcome.get(r) !== 'replaced')
      .map((r) => (outcome.get(r) === 'base' ? { ...r, priority: FALLBACK_PRIORITY } : r));
    this.rules.push({
      // Ids that sort against the order of publishing: nothing may hang on them.
      id: `${String(900 - this.n++)}`,
      name,
      screenId: group ? null : 's1',
      ...incoming,
      ...liveFrom(incoming, nowMs, this.rules),
    });
    return this;
  }

  switchOff(name: string) {
    const off = this.rules.find((r) => r.name === name)!;
    this.rules = this.rules.filter((r) => r !== off);
    return off;
  }

  /** The player's own choice: the first replace rule whose window is open. */
  onAir(moment: string): string | null {
    const ms = at(moment);
    const day = ALL[new Date(ms).getUTCDay()];
    const hhmm = moment.slice(11);
    const open = orderRules(this.rules.filter((r) => isOnByDate(r, ms)))
      .filter((r) => (r.mode ?? 'replace') !== 'append')
      .find((r) => (!r.daysOfWeek || r.daysOfWeek.split(',').includes(day))
        && hhmm >= (r.timeStart || '00:00') && hhmm < (r.timeEnd || '24:00'));
    return open?.name ?? null;
  }

  get names() {
    return this.rules.map((r) => r.name);
  }
}

const LUNCH = { timeStart: '11:00', timeEnd: '14:00' };
const DINNER = { timeStart: '17:00', timeEnd: '21:00' };
/** A whole day as the forms write it: the hours stay in the window fields. */
const only = (day: string) => ({ startTime: `${day}T00:00:00Z`, endTime: `${day}T23:59:59Z` });
const from = (day: string) => ({ startTime: `${day}T00:00:00Z` });

/** Saturday 26 December, two menus that play every day. */
const menus = () => new Screen()
  .publish('2026-11-02T09:00', 'lunch', LUNCH)
  .publish('2026-11-02T09:01', 'dinner', DINNER);

describe('a special for one day', () => {
  it('plays on its date; the daily menus play every other day, before and after', () => {
    const s = menus().publish('2026-12-26T10:00', 'special', { ...LUNCH, ...only('2027-01-02') });
    expect(s.names).toEqual(['lunch', 'dinner', 'special']);
    expect(s.onAir('2026-12-26T12:00')).toBe('lunch');
    expect(s.onAir('2027-01-01T12:00')).toBe('lunch');
    expect(s.onAir('2027-01-02T12:00')).toBe('special');
    expect(s.onAir('2027-01-02T18:00')).toBe('dinner');
    expect(s.onAir('2027-01-03T12:00')).toBe('lunch');
  });

  it('all day long: it takes the whole date, and only the date', () => {
    const s = menus().publish('2026-12-26T10:00', 'closed today', only('2027-01-02'));
    expect(s.onAir('2027-01-02T12:00')).toBe('closed today');
    expect(s.onAir('2027-01-02T18:00')).toBe('closed today');
    expect(s.onAir('2027-01-03T18:00')).toBe('dinner');
  });

  it('all day long and booked first: a menu with hours published later leaves it its date', () => {
    const s = new Screen()
      .publish('2026-12-20T10:00', 'closed today', only('2027-01-02'))
      .publish('2026-12-26T10:00', 'lunch', LUNCH)
      .publish('2026-12-27T10:00', 'lobby');
    expect(s.names).toEqual(['closed today', 'lobby']);
    expect(s.onAir('2027-01-01T12:00')).toBe('lobby');
    expect(s.onAir('2027-01-02T12:00')).toBe('closed today');
    expect(s.onAir('2027-01-02T20:00')).toBe('closed today');
    expect(s.onAir('2027-01-03T12:00')).toBe('lobby');
  });

  it('a lunch special on the day of an all-day special: each has its hours, before the daily menus', () => {
    const s = menus()
      .publish('2026-12-26T10:00', 'open house', only('2027-01-02'))
      .publish('2026-12-26T11:00', 'open house lunch', { ...LUNCH, ...only('2027-01-02') });
    expect(s.names).toEqual(['lunch', 'dinner', 'open house', 'open house lunch']);
    expect(s.onAir('2027-01-02T12:00')).toBe('open house lunch');
    expect(s.onAir('2027-01-02T10:00')).toBe('open house');
    expect(s.onAir('2027-01-02T18:00')).toBe('open house');
    expect(s.onAir('2027-01-03T18:00')).toBe('dinner');
  });

  it('lunch published during an all-day special: the special keeps the rest of its day', () => {
    const s = new Screen()
      .publish('2026-12-26T08:00', 'open house', only('2026-12-26'))
      .publish('2026-12-26T09:00', 'lunch', LUNCH);
    expect(s.onAir('2026-12-26T12:00')).toBe('lunch');
    expect(s.onAir('2026-12-26T15:00')).toBe('open house');
    expect(s.onAir('2026-12-27T15:00')).toBeNull();
  });

  it('for today: it plays although its midnight lies before the menu was published', () => {
    const s = new Screen()
      .publish('2026-12-26T08:00', 'lunch', LUNCH)
      .publish('2026-12-26T10:00', 'special', { ...LUNCH, ...only('2026-12-26') });
    expect(s.onAir('2026-12-26T12:00')).toBe('special');
    expect(s.onAir('2026-12-27T12:00')).toBe('lunch');
  });

  it('beside an always-on playlist: that one is the base for every other hour', () => {
    const s = new Screen()
      .publish('2026-11-01T09:00', 'lobby')
      .publish('2026-11-02T09:00', 'lunch', LUNCH)
      .publish('2026-12-26T10:00', 'special', { ...LUNCH, ...only('2027-01-02') });
    expect(s.onAir('2027-01-02T12:00')).toBe('special');
    expect(s.onAir('2027-01-02T15:00')).toBe('lobby');
    expect(s.onAir('2027-01-03T12:00')).toBe('lunch');
  });

  it('a second special for the same date and hours takes over from the first', () => {
    const s = menus()
      .publish('2026-12-26T10:00', 'special', { ...LUNCH, ...only('2027-01-02') })
      .publish('2026-12-26T11:00', 'better special', { ...LUNCH, ...only('2027-01-02') });
    expect(s.names).toEqual(['lunch', 'dinner', 'better special']);
    expect(s.onAir('2027-01-02T12:00')).toBe('better special');
  });

  it('booked, it survives a new everyday menu published after it', () => {
    const s = menus()
      .publish('2026-12-26T10:00', 'special', { ...LUNCH, ...only('2027-01-02') })
      .publish('2026-12-28T10:00', 'new lunch', LUNCH);
    expect(s.names).toEqual(['dinner', 'special', 'new lunch']);
    expect(s.onAir('2026-12-29T12:00')).toBe('new lunch');
    expect(s.onAir('2027-01-02T12:00')).toBe('special');
    expect(s.onAir('2027-01-03T12:00')).toBe('new lunch');
  });

  it('booked for the whole group, it takes the date on a screen with menus of its own', () => {
    const s = menus().publish('2026-12-26T10:00', 'group special', { group: true, ...only('2027-01-02') });
    expect(s.names).toEqual(['lunch', 'dinner', 'group special']);
    expect(s.onAir('2027-01-01T12:00')).toBe('lunch');
    expect(s.onAir('2027-01-02T12:00')).toBe('group special');
    expect(s.onAir('2027-01-03T12:00')).toBe('lunch');
  });

  it('booked for the whole group, it also survives a menu the screen gets of its own', () => {
    const s = new Screen()
      .publish('2026-12-26T10:00', 'group special', { group: true, ...only('2027-01-02') })
      .publish('2026-12-28T10:00', 'lunch', LUNCH);
    expect(s.onAir('2026-12-29T12:00')).toBe('lunch');
    expect(s.onAir('2027-01-02T12:00')).toBe('group special');
  });
});

describe('from a date on, and until a date', () => {
  it('"from 5 January on" leaves today’s menu on until then, and is not taken back', () => {
    const s = menus().publish('2026-12-26T10:00', 'winter lunch', { ...LUNCH, ...from('2027-01-05') });
    expect(s.onAir('2027-01-04T12:00')).toBe('lunch');
    expect(s.onAir('2027-01-05T12:00')).toBe('winter lunch');
    expect(s.onAir('2027-06-05T12:00')).toBe('winter lunch');
  });

  it('the same for a group: from its first day it takes over on a screen with menus of its own', () => {
    const s = menus().publish('2026-12-26T10:00', 'group winter', { group: true, ...from('2027-01-05') });
    expect(s.onAir('2027-01-04T18:00')).toBe('dinner');
    expect(s.onAir('2027-01-05T12:00')).toBe('group winter');
    expect(s.onAir('2027-01-05T18:00')).toBe('group winter');
  });

  it('a special inside a promotion, whichever was published first', () => {
    const promo = { ...LUNCH, startTime: '2026-12-20T00:00:00Z', endTime: '2027-01-31T23:59:59Z' };
    const special = { ...LUNCH, ...only('2027-01-02') };
    const promoFirst = menus().publish('2026-12-19T10:00', 'promo', promo).publish('2026-12-26T10:00', 'special', special);
    const specialFirst = menus().publish('2026-12-18T10:00', 'special', special).publish('2026-12-19T10:00', 'promo', promo);
    for (const s of [promoFirst, specialFirst]) {
      expect(s.onAir('2026-12-19T12:00')).toBe('lunch');
      expect(s.onAir('2027-01-01T12:00')).toBe('promo');
      expect(s.onAir('2027-01-02T12:00')).toBe('special');
      expect(s.onAir('2027-01-03T12:00')).toBe('promo');
      expect(s.onAir('2027-02-01T12:00')).toBe('lunch');
    }
  });

  it('booked for the same first day: the shorter one goes first', () => {
    const promo = { ...LUNCH, startTime: '2027-01-02T00:00:00Z', endTime: '2027-01-31T23:59:59Z' };
    const s = menus()
      .publish('2026-12-19T10:00', 'promo', promo)
      .publish('2026-12-26T10:00', 'special', { ...LUNCH, ...only('2027-01-02') });
    expect(s.onAir('2027-01-02T12:00')).toBe('special');
    expect(s.onAir('2027-01-03T12:00')).toBe('promo');
  });

  it('"until the 24th" over "until the 31st": the longer one comes back', () => {
    const s = new Screen()
      .publish('2026-12-01T10:00', 'december', { ...LUNCH, endTime: '2026-12-31T23:59:59Z' })
      .publish('2026-12-20T10:00', 'christmas', { ...LUNCH, endTime: '2026-12-24T23:59:59Z' });
    expect(s.onAir('2026-12-23T12:00')).toBe('christmas');
    expect(s.onAir('2026-12-28T12:00')).toBe('december');
  });
});

describe('some weekdays', () => {
  it('Tuesday’s special leaves the daily lunch on every other day', () => {
    const s = menus().publish('2026-12-26T10:00', 'tacos', { ...LUNCH, daysOfWeek: 'Tue' });
    expect(s.onAir('2026-12-28T12:00')).toBe('lunch');
    expect(s.onAir('2026-12-29T12:00')).toBe('tacos');
    expect(s.onAir('2026-12-30T12:00')).toBe('lunch');
  });

  it('a weekday loop keeps the rest of the day beside a lunch menu', () => {
    const s = new Screen()
      .publish('2026-12-21T08:00', 'weekday loop', { daysOfWeek: 'Mon,Tue,Wed,Thu,Fri' })
      .publish('2026-12-22T08:00', 'lunch', LUNCH);
    expect(s.onAir('2026-12-28T12:00')).toBe('lunch');
    expect(s.onAir('2026-12-28T09:00')).toBe('weekday loop');
    expect(s.onAir('2026-12-26T12:00')).toBe('lunch');
    expect(s.onAir('2026-12-26T09:00')).toBeNull();
  });

  it('a new menu for every day replaces the one for some days', () => {
    const s = new Screen()
      .publish('2026-11-02T09:00', 'weekday lunch', { ...LUNCH, daysOfWeek: 'Mon,Tue,Wed,Thu,Fri' })
      .publish('2026-12-26T10:00', 'lunch', LUNCH);
    expect(s.names).toEqual(['lunch']);
  });
});

describe('what is still a replacement', () => {
  it('the same hours, the same days, no end: the new one takes over', () => {
    expect(menus().publish('2026-12-26T10:00', 'new lunch', LUNCH).names).toEqual(['dinner', 'new lunch']);
  });

  it('overlapping hours on the same days: brunch takes breakfast', () => {
    const s = new Screen()
      .publish('2026-11-02T09:00', 'breakfast', { timeStart: '06:00', timeEnd: '10:00' })
      .publish('2026-12-26T10:00', 'brunch', { timeStart: '09:00', timeEnd: '12:00' });
    expect(s.names).toEqual(['brunch']);
  });

  it('an always-on playlist without an end takes everything that has begun', () => {
    expect(menus().publish('2026-12-26T10:00', 'all day').names).toEqual(['all day']);
  });

  it('"Replace everything" keeps nothing but what is booked for a later date', () => {
    const s = new Screen()
      .publish('2026-11-01T09:00', 'lobby')
      .publish('2026-11-02T09:00', 'lunch', LUNCH)
      .publish('2026-12-01T09:00', 'new year', only('2027-01-01'))
      .publish('2026-12-26T10:00', 'today', { ...LUNCH, ...only('2026-12-26') }, { replaceEverything: true });
    // The lobby playlist was the fallback already: that tier is never touched.
    expect(s.names).toEqual(['lobby', 'new year', 'today']);
    expect(ruleOutcome({}, { ...LUNCH }, { nowMs: at('2026-12-26T10:00'), replaceEverything: true })).toBe('replaced');
  });

  it('"Replace everything" also stops a loop that begins later: the question named it', () => {
    const now = { nowMs: at('2026-12-26T10:00') };
    const loop = from('2027-01-05');
    expect(ruleOutcome(loop, LUNCH, now)).toBe('base');
    expect(ruleOutcome(loop, LUNCH, { ...now, replaceEverything: true })).toBe('replaced');
    // They never meet: nothing to ask, nothing to stop.
    expect(ruleOutcome(loop, only('2026-12-26'), { ...now, replaceEverything: true })).toBe('apart');
  });

  it('"Replace everything" from a later date on switches nothing off today: the screen would be dark until then', () => {
    const answered = { nowMs: at('2026-12-26T10:00'), replaceEverything: true };
    const fromJanuary = { ...LUNCH, ...from('2027-01-05') };
    expect(ruleOutcome({}, fromJanuary, answered)).toBe('base');
    expect(ruleOutcome(LUNCH, fromJanuary, answered)).toBe('kept');
    expect(ruleOutcome({ mode: 'append' }, fromJanuary, answered)).toBe('kept');
  });

  it('a loop booked for a date keeps its place when a special for a day after it is booked', () => {
    // Lunch every day; from 5 January one loop all day; 7 January a special.
    const s = new Screen()
      .publish('2026-11-02T09:00', 'lunch', LUNCH)
      .publish('2026-12-26T10:00', 'new loop', from('2027-01-05'))
      .publish('2026-12-26T10:05', 'special', only('2027-01-07'));
    expect(s.onAir('2027-01-04T12:00')).toBe('lunch');
    expect(s.onAir('2027-01-06T12:00')).toBe('new loop');
    expect(s.onAir('2027-01-07T12:00')).toBe('special');
    expect(s.onAir('2027-01-08T12:00')).toBe('new loop');
    // The special on the loop's own first day.
    const first = new Screen()
      .publish('2026-11-02T09:00', 'lunch', LUNCH)
      .publish('2026-12-26T10:00', 'new loop', from('2027-01-05'))
      .publish('2026-12-26T10:05', 'special', only('2027-01-05'));
    expect(first.onAir('2027-01-05T12:00')).toBe('special');
    expect(first.onAir('2027-01-06T12:00')).toBe('new loop');
  });

  it('booking a playlist for a later date leaves the rule that plays it today', () => {
    const own = { nowMs: at('2026-12-26T10:00'), samePlaylist: true };
    for (const today of [{}, LUNCH, from('2026-12-01'), { mode: 'append' }]) {
      expect(ruleOutcome(today, only('2027-01-05'), own)).toBe('kept');
      expect(ruleOutcome(today, from('2027-01-05'), own)).toBe('kept');
    }
  });

  it('a playlist’s own rules: none beside the new one for the same time, bookings for later dates stay', () => {
    const own = { nowMs: at('2026-12-26T10:00'), samePlaylist: true };
    expect(ruleOutcome({}, LUNCH, own)).toBe('replaced');
    expect(ruleOutcome(LUNCH, { ...LUNCH, daysOfWeek: 'Tue' }, own)).toBe('replaced');
    expect(ruleOutcome(from('2027-01-05'), LUNCH, own)).toBe('apart');
    expect(ruleOutcome(only('2027-01-02'), only('2027-01-09'), own)).toBe('apart');
    expect(ruleOutcome(only('2027-01-02'), only('2027-01-02'), own)).toBe('replaced');
  });

  it('a rule that would go first even while the new one is on (a higher priority)', () => {
    const nowMs = at('2026-12-26T10:00');
    const special = { ...LUNCH, ...only('2026-12-26') };
    expect(ruleOutcome({ ...LUNCH, priority: 5 }, special, { nowMs })).toBe('replaced');
    expect(ruleOutcome({ ...LUNCH, priority: 5 }, { ...special, priority: 5 }, { nowMs })).toBe('kept');
  });

  it('added content stops when a "Replace" begins now, and stays when it is booked', () => {
    const nowMs = at('2026-12-26T10:00');
    expect(ruleOutcome({ mode: 'append' }, { ...LUNCH }, { nowMs })).toBe('replaced');
    expect(ruleOutcome({ mode: 'append' }, { ...LUNCH, ...only('2027-01-02') }, { nowMs })).toBe('kept');
  });
});

describe('hours past midnight: a bar open from 17:00 to 02:00', () => {
  const BAR = { timeStart: '17:00', timeEnd: '02:00' };
  const now = { nowMs: at('2026-12-26T10:00') };

  it('meets what is on in the evening and what is on after midnight, and nothing else', () => {
    for (const w of [BAR, { timeStart: '18:00', timeEnd: '22:00' }, { timeStart: '01:00', timeEnd: '03:00' }, { timeStart: '23:00', timeEnd: '05:00' }, {}]) {
      expect(windowsCollide(BAR, w)).toBe(true);
      expect(windowsCollide(w, BAR)).toBe(true);
    }
    for (const w of [LUNCH, { timeStart: '02:00', timeEnd: '17:00' }]) {
      expect(windowsCollide(BAR, w)).toBe(false);
      expect(windowsCollide(w, BAR)).toBe(false);
    }
  });

  it('belongs to the day it begins on: Saturday night runs into Sunday, Sunday night into Monday', () => {
    const early = { timeStart: '00:00', timeEnd: '06:00' };
    const saturday = { ...BAR, daysOfWeek: 'Sat' };
    expect(windowsCollide(saturday, { ...early, daysOfWeek: 'Sun' })).toBe(true);
    expect(windowsCollide(saturday, { ...early, daysOfWeek: 'Sat' })).toBe(false);
    expect(windowsCollide({ ...BAR, daysOfWeek: 'Sun' }, { ...early, daysOfWeek: 'Mon' })).toBe(true);
    expect(windowsCollide({ ...early, daysOfWeek: 'Mon' }, { ...BAR, daysOfWeek: 'Sun' })).toBe(true);
  });

  it('a new evening menu takes the old one, as in the daytime; other weekdays keep theirs', () => {
    expect(ruleOutcome(BAR, { ...BAR }, now)).toBe('replaced');
    expect(ruleOutcome(BAR, { ...BAR, daysOfWeek: 'Fri,Sat' }, now)).toBe('kept');
    expect(ruleOutcome({ ...BAR, daysOfWeek: 'Fri' }, { daysOfWeek: 'Sat' }, now)).toBe('kept');
  });
});

describe('the newest decision wins, wherever it was made', () => {
  const PROMO = { group: true, startTime: '2026-12-20T00:00:00Z', endTime: '2026-12-31T23:59:59Z' };

  it('a screen’s own publish plays over a group promotion that is running', () => {
    const s = new Screen()
      .publish('2026-12-01T10:00', 'group promo', PROMO)
      .publish('2026-12-26T10:00', 'lunch', LUNCH);
    expect(s.onAir('2026-12-27T12:00')).toBe('lunch');
    expect(s.onAir('2026-12-27T15:00')).toBe('group promo');
  });

  it('a rule switched on again is a new decision: it carries the moment it was switched on', () => {
    const s = new Screen().publish('2026-11-02T09:00', 'lunch', LUNCH);
    const lunch = s.switchOff('lunch');
    s.publish('2026-12-01T10:00', 'group promo', PROMO);
    const now = at('2026-12-26T10:00');
    s.rules.push({ ...lunch, ...liveFrom(lunch, now) });
    expect(s.onAir('2026-12-27T12:00')).toBe('lunch');
  });

  it('a kept base of the group does not give way to an older one of the screen', () => {
    const s = new Screen()
      .publish('2026-11-01T09:00', 'old screen loop')
      .publish('2026-12-01T10:00', 'group promo', { group: true, endTime: '2026-12-31T23:59:59Z' })
      .publish('2026-12-05T10:00', 'group lunch', { group: true, ...LUNCH });
    // A promotion with an end date keeps its place; only a loop without one is a base.
    expect(s.rules.map((r) => [r.name, r.priority ?? 0])).toEqual([
      ['old screen loop', FALLBACK_PRIORITY], ['group promo', 0], ['group lunch', 0],
    ]);
    expect(s.onAir('2026-12-27T12:00')).toBe('group lunch');
    expect(s.onAir('2026-12-27T15:00')).toBe('group promo');
    expect(s.onAir('2027-01-01T15:00')).toBe('old screen loop');
  });
});

/**
 * The promise behind every sentence the operator reads: what is not switched
 * off gives way while the new rule is on. Tried on all pairs of a small set of
 * rules (own or group, since long ago, from today, two booked days; without an
 * end or with one; weekdays; hours), at four hours of the next two weeks.
 */
describe('the new rule goes first whenever it is on', () => {
  const NOW = at('2026-12-26T12:00');
  const DAY = 24 * 3_600_000;
  const midnight = at('2026-12-26T00:00');
  const every: RuleFields[] = [];
  for (const start of [-30, 0, 7, 9]) {
    for (const end of [null, 7, 10]) {
      if (end !== null && end < start) continue;
      for (const daysOfWeek of [null, 'Mon,Tue', 'Tue,Wed,Sat']) {
        for (const [timeStart, timeEnd] of [[null, null], ['11:00', '14:00'], ['10:00', '12:00']]) {
          every.push({
            startTime: new Date(midnight + start * DAY),
            endTime: end === null ? null : new Date(midnight + (end + 1) * DAY - 1000),
            daysOfWeek, timeStart, timeEnd,
          });
        }
      }
    }
  }
  const moments: { ms: number; day: string; hhmm: string }[] = [];
  for (let d = 0; d <= 14; d++) {
    for (const hhmm of ['09:00', '11:30', '13:00', '20:00']) {
      const ms = midnight + d * DAY + Number(hhmm.slice(0, 2)) * 3_600_000;
      if (ms >= NOW) moments.push({ ms, day: ALL[new Date(ms).getUTCDay()], hhmm });
    }
  }
  const openAt = (r: RuleFields) => moments.map((m) => isOnByDate(r, m.ms)
    && (!r.daysOfWeek || r.daysOfWeek.split(',').includes(m.day))
    && m.hhmm >= (r.timeStart || '00:00') && m.hhmm < (r.timeEnd || '24:00'));

  it.each([
    ['the screen’s own over its own', 's1', 's1'],
    ['the screen’s own over its group’s', null, 's1'],
    ['the group’s over a screen’s own', 's1', null],
    ['the group’s over the group’s', null, null],
  ])('%s', (_what, thereId, newId) => {
    const failed: string[] = [];
    let kept = 0;
    for (const there of every) {
      const seen = openAt(there);
      for (const incoming of every) {
        const outcome = ruleOutcome(there, incoming, { nowMs: NOW });
        if (outcome !== 'kept' && outcome !== 'base') continue;
        kept++;
        // Ids that sort against the promise: nothing may hang on them.
        const old = { ...there, id: 'a', screenId: thereId, priority: outcome === 'base' ? FALLBACK_PRIORITY : 0 };
        const fresh = { ...incoming, id: 'b', screenId: newId, ...liveFrom(incoming, NOW, [there]) };
        if (orderRules<OrderableRule>([old, fresh])[0].id === 'b') continue;
        const on = openAt(incoming);
        const both = moments.findIndex((_, i) => seen[i] && on[i]);
        if (both >= 0) failed.push(`${JSON.stringify(there)} + ${JSON.stringify(incoming)} at ${new Date(moments[both].ms).toISOString()}`);
      }
    }
    expect(kept).toBeGreaterThan(1000);
    expect(failed.slice(0, 5)).toEqual([]);
  });
});

describe('orderRules', () => {
  const d = (iso: string) => new Date(iso);
  const names = (rules: OrderableRule[]) => orderRules(rules).map((r) => r.id);

  it('own rule first, unless the group’s began later; a lower priority does not get in front', () => {
    const own = { id: 'own', screenId: 's1', startTime: d('2026-08-01T00:00:00Z') };
    expect(names([{ id: 'grp', startTime: d('2026-07-01T00:00:00Z') }, own])).toEqual(['own', 'grp']);
    expect(names([{ id: 'grp', startTime: d('2026-09-01T00:00:00Z') }, own])).toEqual(['grp', 'own']);
    expect(names([{ id: 'grp', startTime: d('2026-09-01T00:00:00Z'), priority: -1, timeStart: '08:00' }, own])).toEqual(['own', 'grp']);
    expect(names([{ id: 'grp', startTime: own.startTime }, own])).toEqual(['own', 'grp']);
  });

  it('the order never depends on the order the rows arrive in', () => {
    const rules: OrderableRule[] = [
      { id: 'a', screenId: 's1', startTime: d('2026-08-01T00:00:00Z') },
      { id: 'b', screenId: 's1', startTime: d('2026-10-01T00:00:00Z'), priority: -1 },
      { id: 'c', startTime: d('2026-09-01T00:00:00Z'), timeStart: '11:00', timeEnd: '14:00' },
      { id: 'd', startTime: d('2026-07-01T00:00:00Z'), priority: 3 },
      { id: 'e', screenId: 's1', startTime: d('2026-08-01T00:00:00Z'), endTime: d('2026-12-01T00:00:00Z') },
      { id: 'f', mode: 'append', startTime: d('2026-12-01T00:00:00Z') },
      { id: 'g', startTime: d('2026-11-01T00:00:00Z'), priority: -1 },
    ];
    const expected = names(rules);
    expect(expected).toEqual(['d', 'c', 'e', 'a', 'g', 'b', 'f']);
    for (let i = 0; i < rules.length; i++) {
      const turned = [...rules.slice(i), ...rules.slice(0, i)];
      expect(names(turned)).toEqual(expected);
      expect(names([...turned].reverse())).toEqual(expected);
    }
  });

  it('begun together: the one that ends sooner, then the one on fewer weekdays, then the one for fewer hours', () => {
    const start = { screenId: 's1', startTime: d('2026-08-01T00:00:00Z') };
    expect(names([{ id: 'a', ...start }, { id: 'b', ...start, endTime: d('2026-08-02T00:00:00Z') }])).toEqual(['b', 'a']);
    expect(names([{ id: 'a', ...start }, { id: 'b', ...start, daysOfWeek: 'Tue' }])).toEqual(['b', 'a']);
    expect(names([{ id: 'a', ...start }, { id: 'b', ...start, timeStart: '11:00', timeEnd: '14:00' }])).toEqual(['b', 'a']);
    // 22:00 to 06:00 is eight hours, not a negative number of them.
    const night = { ...start, timeStart: '22:00', timeEnd: '06:00' };
    expect(names([{ id: 'n', ...night }, { id: 'b', ...start, timeStart: '20:00', timeEnd: '23:00' }])).toEqual(['b', 'n']);
  });
});

describe('dates', () => {
  const NOW = at('2026-12-26T10:00');

  it('a start already passed becomes the moment it goes live; one still ahead is kept', () => {
    expect(liveFrom({ startTime: '2026-12-26T00:00:00Z' }, NOW)).toEqual({ startTime: new Date(NOW) });
    expect(liveFrom({ startTime: new Date(NOW + START_SLACK_MS / 2) }, NOW)).toEqual({ startTime: new Date(NOW) });
    expect(liveFrom({}, NOW)).toEqual({ startTime: new Date(NOW) });
    expect(liveFrom({ startTime: '2027-01-02T00:00:00Z' }, NOW)).toEqual({});
  });

  it('is it on by date: begun (a clock a little behind included) and not over', () => {
    expect(isOnByDate({ startTime: new Date(NOW) }, NOW)).toBe(true);
    expect(isOnByDate({ startTime: new Date(NOW + START_SLACK_MS / 2) }, NOW)).toBe(true);
    expect(isOnByDate({ startTime: '2027-01-02T00:00:00Z' }, NOW)).toBe(false);
    expect(isOnByDate({ endTime: '2026-12-25T23:59:59Z' }, NOW)).toBe(false);
    expect(isOnByDate({ endTime: '2026-12-26T23:59:59Z' }, NOW)).toBe(true);
    expect(isOnByDate({}, NOW)).toBe(true);
  });

  it('what is over, or never on together, is left alone', () => {
    expect(ruleOutcome({ ...LUNCH, endTime: '2026-12-25T23:59:59Z' }, LUNCH, { nowMs: NOW })).toBe('apart');
    expect(ruleOutcome({ endTime: '2026-12-31T23:59:59Z' }, { ...LUNCH, ...from('2027-01-05') }, { nowMs: NOW })).toBe('apart');
  });

  it('the helpers say the same as the outcome', () => {
    const special = { ...LUNCH, ...only('2027-01-02') };
    expect(isTimeLimited(special, NOW)).toBe(true);
    expect(keepsAsFallback({}, special, NOW)).toBe(true);
    expect(shouldDisplace(LUNCH, special, { nowMs: NOW })).toBe(false);
    expect(shouldDisplace(LUNCH, LUNCH, { nowMs: NOW })).toBe(true);
    // Callers that do not name the window going live displace everything.
    expect(shouldDisplace({ priority: FALLBACK_PRIORITY })).toBe(true);
  });
});
