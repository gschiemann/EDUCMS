// Plain data split out of HsYearbookPortraitWidget.tsx so the template builder can read the
// defaults without bundling the whole widget. HsYearbookPortraitWidget.tsx re-exports it.

import type { HsYearbookConfig } from './HsYearbookPortraitWidget';

type Cfg = HsYearbookConfig;

export const DEFAULTS: Omit<Required<Cfg>, '__styles'> = {
  schoolName: 'Westridge Weekly',
  schoolIssue: 'VOL. LXIX · NO. 142 · TUESDAY, APRIL 21, 2026',
  schoolSection: 'CALENDAR · SECTION B',
  clockTime: '7:53 a.m.',
  clockCaption: 'Tuesday · April 21 · 46° clear',
  greetingEyebrow: 'MORNING EDITION · FEATURE',
  greetingHeadline: 'Today, we begin again.',
  greetingSubtitle: "A quiet hallway, a fresh notebook, a first-period bell you've heard a thousand times. The best mornings are the ones that feel exactly like this one — the building waking up, the lights coming on row by row, the smell of coffee from the front office, and the soft echo of the first lockers opening down the east wing.",
  announcementTag: "EDITOR'S NOTE",
  announcementHeadline: 'The yearbook deadline just moved up.',
  announcementBody: 'Senior portraits, club pages, and candid submissions due Friday, April 28 at 3:30 PM. Drop off in Room 217 or upload through the portal.',
  announcementDate: 'DEADLINE · FRI APR 28 · 3:30 PM',
  weatherTemp: '46°',
  weatherCondition: 'Clear skies · HI 62° · LO 38°',
  weatherLocation: '',
  weatherUnits: 'imperial',
  clockTimezone: '',
  countdownLabel: 'DAYS TO GRADUATION',
  countdownValue: 41,
  countdownUnit: 'Seniors — caps ordered by Friday',
  featurePhotoTag: '[ photo · auditorium · april 18 ]',
  featureNum: '01',
  featureTitle: 'Spring musical opens Friday — "Into the Woods."',
  featureBody: 'Directed by Ms. Park and the theater tech crew. Three nights: Friday 7pm, Saturday 2pm & 7pm. Tickets $8 students · $12 general. Sensory-friendly matinee on Saturday.',
  teacherPhotoTag: '[ portrait · J. Kowalski ]',
  teacherLabel: 'FEATURED · TEACHER OF THE WEEK',
  teacherName: 'Ms. Kowalski',
  teacherGrade: 'AP PHYSICS · ROOM 214 · 14 YRS AT WHS',
  teacherQuote: '"The answer is in the free-body diagram. Draw the picture — every time. The math always follows."',
  teacherByline: 'PROFILE BY THE EDITORIAL STAFF · P. 12',
  folioPage: '— p. 01 —',
  event1When: 'MON · 3:30 PM',
  event1Name: 'Student government — open meeting, library.',
  event2When: 'WED · 7:00 PM',
  event2Name: 'Spring band concert, auditorium.',
  event3When: 'FRI · 7:00 PM',
  event3Name: '"Into the Woods" opening night.',
  tickerTag: 'WIRE · LATE',
  tickerMessage: 'NEWS DESK ANNOUNCEMENT — BUS 14 RUNNING LATE, NEW DEPARTURE 7:58 AM · LUNCH TODAY: CHICKEN BOWL, SALAD BAR, VEGAN OPT · AP PSYCH STUDY HALL MOVED TO LIBRARY · LOST: SILVER EARBUDS — FRONT OFFICE · ',
};
