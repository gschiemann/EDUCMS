// Plain data split out of HsBroadcastPortraitWidget.tsx so the template builder can read the
// defaults without bundling the whole widget. HsBroadcastPortraitWidget.tsx re-exports it.

import type { HsBroadcastConfig } from './HsBroadcastWidget';

type Cfg = HsBroadcastConfig;

export const DEFAULTS: Omit<Required<Cfg>, '__styles'> = {
  schoolChip: 'WHS',
  schoolName: 'WESTRIDGE HIGH',
  schoolSub: 'CAMPUS NEWS NETWORK',
  statusLabel: 'ON AIR · MORNING REPORT',
  greetingEyebrow: 'TOP STORY · TUESDAY',
  greetingHeadline: 'GOOD MORNING, WESTRIDGE.',
  greetingSubtitle: "Doors open at 7:45. First bell rings at 8:05. Let's make it a great one.",
  clockTime: '7:53',
  clockCaption: 'Tuesday, April 21 · AM Broadcast',
  weatherTemp: '46°',
  weatherCondition: '☀ CLEAR · HI 62°',
  weatherLocation: '',
  weatherUnits: 'imperial',
  clockTimezone: '',
  teacherPortraitTag: '[ portrait ]',
  teacherLabel: 'FEATURED GUEST · TEACHER OF THE WEEK',
  teacherName: 'MS. KOWALSKI',
  teacherGrade: 'AP PHYSICS · ROOM 214 · 14 YEARS AT WHS',
  teacherQuote: '"The answer is in the free-body diagram. If you can draw it, you can solve it."',
  announcementTitle: '★ BREAKING · TODAY',
  announcementHeadline: 'COLLEGE FAIR IN THE GYM, 3rd PERIOD.',
  announcementBody: '48 schools, 60 programs, 3 food trucks. Pre-registered seniors go first — bring your pass.',
  announcementDate: '04.21 · 10:15 AM – 1:00 PM · MAIN GYM',
  event1When: 'MON · 3:30 PM',
  event1Name: 'Varsity Soccer vs. Central',
  event2When: 'WED · 7:00 PM',
  event2Name: 'Spring Band Concert',
  event3When: 'FRI · ALL DAY',
  event3Name: 'Prom Ticket Sales — Cafe',
  countdownLabel: 'DAYS TO PROM',
  countdownValue: 24,
  countdownUnit: 'DAYS · SAVE THE DATE',
  tickerTag: 'LATEST',
  tickerMessage: 'LUNCH TODAY · CHICKEN BOWL · SALAD BAR · VEGAN OPTION AVAILABLE  ●  SAT PRACTICE SIGN-UPS CLOSE FRIDAY  ●  LOST: SILVER EARBUDS IN LIBRARY — SEE FRONT OFFICE  ●  DRAMA CLUB AUDITIONS MONDAY 3:30 IN THE AUDITORIUM  ●  ',
};
