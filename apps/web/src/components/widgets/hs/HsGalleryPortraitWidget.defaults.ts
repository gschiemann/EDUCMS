// Plain data split out of HsGalleryPortraitWidget.tsx so the template builder can read the
// defaults without bundling the whole widget. HsGalleryPortraitWidget.tsx re-exports it.

import type { HsGalleryConfig } from './HsGalleryPortraitWidget';

type Cfg = HsGalleryConfig;

export const DEFAULTS: Omit<Required<Cfg>, '__styles'> = {
  schoolName: 'The Westridge High School Review',
  clockDate: 'Tuesday, April 21',
  clockTime: '7:53 a.m.',
  weatherCondition: 'Clear, 46°',
  weatherLocation: '',
  weatherUnits: 'imperial',
  clockTimezone: '',
  greetingEyebrow: 'Exhibition No. 142 · Spring 2026',
  greetingHeadline1: 'Today,',
  greetingHeadline2: 'as ever,',
  greetingHeadline3: 'begins here.',
  greetingSubtitle: 'A morning arrangement of bells, books, and bright fluorescent halls — curated daily by the students, faculty, and custodial staff of Westridge High School.',
  event0Num: 'I.', event0Name: 'Student Government — Open Meeting', event0Meta: 'Library · All Grades Welcome · Snacks Provided', event0Time: '3:30', event0Day: 'Today',
  event1Num: 'II.', event1Name: 'Spring Band Concert', event1Meta: 'Auditorium · All Grades · $5 Suggested Donation', event1Time: '7:00', event1Day: 'Wednesday',
  event2Num: 'III.', event2Name: '"Into the Woods" — Opening Night', event2Meta: 'Theater · Directed by Ms. Park · Tix at Door', event2Time: '7:00', event2Day: 'Friday',
  clockbigVal: '7:53',
  clockbigCap: 'First period begins at eight-oh-five',
  weatherbigVal: '46°',
  weatherbigCap: 'Clear skies, high of sixty-two',
  attendanceVal: '1,217',
  attendanceCap: 'Ninety-eight point two percent',
  countdownLabel: 'Days Until Commencement',
  countdownValue: 41,
  countdownSub: 'Seniors: caps ordered by Friday afternoon',
  teacherTag: 'Plate 14 · Kowalski, J.',
  teacherLabel: 'Teacher of the Week · Resident Faculty',
  teacherName: 'Ms. Kowalski',
  teacherMeta: 'AP Physics · Room 214 · Est. 2012',
  teacherQuote: '"The answer is in the free-body diagram. Draw the picture — every time. The math always follows."',
  teacherByline: 'Interviewed by the Editorial Staff · Page 12',
  announcementTag: "Curator's Note · Today",
  announcementHeadline: 'Pep Rally, 7th Period — Gymnasium A.',
  announcementBody: 'Seniors seated first. The marching band will enter from the southern doors. Please return to 8th period promptly at the final bell. Backpacks may not be brought into the gym.',
  announcementDate: '2:15 p.m. — 3:00 p.m. · Today',
  brandHours: 'Galleries Open',
  brandSpan: 'Monday — Friday, 7:30 to 3:30',
  brandClosed: 'Closed Weekends & Holidays',
  brandCoda: '— Admission is free & always has been.',
  tickerTag: "Docent's Note",
  tickerMessage: 'Bus 14 delayed ten minutes · Lunch today: chicken bowl, salad bar, vegan option · AP Psychology study hall moved to the library · Lost: silver earbuds — inquire at the front office · Spring sports photos tomorrow; please wear your jerseys ·  ',
};
