// Plain data split out of HsBlueprintPortraitWidget.tsx so the template builder can read the
// defaults without bundling the whole widget. HsBlueprintPortraitWidget.tsx re-exports it.

import type { HsBlueprintConfig } from './HsBlueprintWidget';

type Cfg = HsBlueprintConfig;

export const DEFAULTS: Omit<Required<Cfg>, '__styles'> = {
  schoolCode: 'WHS',
  schoolName: 'WESTRIDGE HIGH · EST 1956',
  brandLabel1: 'PROJECT · TITLE',
  brandProject: 'MORNING ASSEMBLY · DAILY BRIEF',
  clockLabel: 'DATE · TIME · STAMP',
  clockDate: '2026-04-21',
  clockTime: '07:53',
  brandSheet: 'A-01',
  brandRev: '142',
  greetingDimTop: 'W 2080 PX — FULL BLEED HEADLINE ELEVATION',
  greetingDimLeft: 'H 1700 PX — CL DATUM',
  greetingEyebrow: 'DETAIL 01 · HELLO, WILDCATS',
  greetingHeadline: "LET'S BUILD A GOOD DAY.",
  greetingSubtitle:
    'Doors open 7:55 · first period 8:05 · plans are fine but showing up on time is the actual load-bearing wall.',
  clockbigLabel: 'LOCAL TIME',
  clockbigVal: '7:53',
  clockbigCap: 'TUE · APR 21 · PERIOD 1 START T-12M',
  weatherTemp: '46°',
  weatherCondition: 'CLEAR · HI 62 · LO 38 · WIND 6MPH SW',
  weatherLocation: '',
  weatherUnits: 'imperial',
  clockTimezone: '',
  attendanceValue: '1,217',
  attendanceCap: '98.2% · CAPACITY 1,240',
  countdownLabel: 'DAYS TO COMMENCEMENT',
  countdownValue: 41,
  countdownSub: 'SENIORS · CAP ORDER DEADLINE FRI 17:00',
  event0Time: '08:05', event0Code: 'APE-301', event0Name: 'AP ENGLISH LITERATURE', event0Room: 'RM 214', event0Who: 'Ms. Park',
  event1Time: '09:00', event1Code: 'PHY-242', event1Name: 'AP PHYSICS C · LAB 3', event1Room: 'RM 107', event1Who: 'Ms. Kowalski',
  event2Time: '10:15', event2Code: 'HIST-210', event2Name: 'U.S. HISTORY · CH.12 QUIZ', event2Room: 'CAFÉ *', event2Who: 'Mr. Rivera',
  teacherNum: '14',
  teacherLabel: 'TEACHER OF THE WEEK',
  teacherName: 'MS. KOWALSKI',
  teacherMeta: "AP PHYSICS · RM 214 · EST. 2012 · ALUMNA '02",
  teacherQuote:
    '"The answer is in the free-body diagram. Draw the picture — every time. The math always follows."',
  announcementTag: '! NOTICE · BELL-SCHEDULE DEVIATION',
  announcementHeadline: 'PEP RALLY — 7TH PERIOD, GYM A',
  announcementBody:
    'Seniors front row · marching band enters from south doors · no backpacks in gym · return to 8th period at final bell.',
  announcementDate: 'SCHED · 14:15 — 15:00 · TODAY',
  tickerTag: 'REVISION LOG',
  tickerMessage:
    'R3 · 2026-04-27 · SCHED REV · R2 · 2026-04-20 · LUNCH MENU · R1 · 2026-04-13 · BELL DEVIATION · RFI-2261 · BUS 14 DELAY 10M · RFI-2262 · RM-210 TONER · RFI-2263 · AP PSYCH STUDY HALL → LIBRARY · ',
};
