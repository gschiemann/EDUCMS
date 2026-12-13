// Plain data split out of HsTransitPortraitWidget.tsx so the template builder can read the
// defaults without bundling the whole widget. HsTransitPortraitWidget.tsx re-exports it.

import type { HsTransitConfig } from './HsTransitPortraitWidget';

type Cfg = HsTransitConfig;

export const DEFAULTS: Omit<Required<Cfg>, '__styles'> = {
  schoolCode: 'WHS',
  brandStation: 'WESTRIDGE INTERNATIONAL',
  brandMeta: 'GRADES 9–12 · TERM SPRING 2026 · ON TIME 94%',
  clockTime: '07:53',
  clockDate: 'TUE · APR 21',
  clockTz: 'LOCAL · UTC-05:00',
  greetingEyebrow: 'NOW BOARDING · PERIOD 1',
  greetingHeadline: 'HAVE A GREAT DAY, WILDCATS.',
  greetingSubtitle: 'Doors open 7:55 · late bell 8:05 · report to first period before the second bell.',
  greetingGate: '1A',
  weatherTemp: '46°F',
  weatherCondition: 'CLEAR · HI 62°',
  weatherStatus: 'ON TIME',
  weatherLocation: '',
  weatherUnits: 'imperial',
  clockTimezone: '',
  dep0Time: '08:05', dep0Code: 'APE-301', dep0Dest: 'AP ENGLISH LIT', dep0Note: 'essay drafts due · bring laptop', dep0Room: '214', dep0Teacher: 'Ms. Park', dep0Status: 'BOARDING',
  dep1Time: '09:00', dep1Code: 'PHY-242', dep1Dest: 'AP PHYSICS C', dep1Note: 'lab 3 — frictionless carts', dep1Room: '107', dep1Teacher: 'Ms. Kowalski', dep1Status: 'ON TIME',
  dep2Time: '10:15', dep2Code: 'HIST-210', dep2Dest: 'U.S. HISTORY', dep2Note: 'chapter 12 quiz · 25 min', dep2Room: 'CAFÉ', dep2Teacher: 'Mr. Rivera', dep2Status: 'RM CHANGE',
  dep3Time: '11:30', dep3Code: 'ART-150', dep3Dest: 'CERAMICS II', dep3Note: 'kiln open · wear apron', dep3Room: 'B-12', dep3Teacher: 'Ms. Okafor', dep3Status: 'SCHEDULED',
  dep4Time: '13:45', dep4Code: 'MUSIC-220', dep4Dest: 'CONCERT BAND', dep4Note: 'rehearsal for spring concert', dep4Room: 'AUD', dep4Teacher: 'Mr. Thornton', dep4Status: 'OPEN SEATS',
  dep5Time: '14:30', dep5Code: 'CHEM-110', dep5Dest: 'CHEMISTRY I', dep5Note: 'titration lab · goggles required', dep5Room: '202', dep5Teacher: 'Dr. Nguyen', dep5Status: 'ON TIME',
  dep6Time: '15:15', dep6Code: 'PE-099', dep6Dest: 'CONDITIONING', dep6Note: 'mile run · indoor backup if rain', dep6Room: 'GYM B', dep6Teacher: 'Coach Reyes', dep6Status: 'SCHEDULED',
  teacherLabel: 'TODAY\'S CREW · SPOTLIGHT',
  teacherName: 'MS. KOWALSKI',
  teacherMeta: 'AP PHYSICS · RM 214 · 14 YRS AT WHS',
  teacherQuote: '"The answer is in the free-body diagram. Draw the picture — every time. The math always follows."',
  teacherNum: '14',
  announcementTag: '*PASSENGER ANNOUNCEMENT*',
  announcementHeadline: 'PEP RALLY — 7TH PERIOD · GYM A',
  announcementBody: 'Seniors board first · marching band enters from south doors · no backpacks in gym.',
  announcementDate: 'DEPART 14:15 · ARRIVE 15:00',
  countdownLabel: 'DAYS TO GRADUATION',
  countdownValue: 41,
  countdownSub: 'Seniors — cap & gown pickup by Fri 17:00',
  tickerTag: 'PA · ALL TERMINALS',
  tickerMessage: 'BUS 14 DELAYED 10 MIN — NEW ARRIVAL 07:58  ●  LUNCH TODAY: CHICKEN BOWL, SALAD BAR, VEGAN OPT  ●  AP PSYCH STUDY HALL MOVED TO LIBRARY  ●  LOST: SILVER EARBUDS — FRONT OFFICE  ●  ',
};
