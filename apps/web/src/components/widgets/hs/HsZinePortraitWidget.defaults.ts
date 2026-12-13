// Plain data split out of HsZinePortraitWidget.tsx so the template builder can read the
// defaults without bundling the whole widget. HsZinePortraitWidget.tsx re-exports it.

import type { HsZineConfig } from './HsZinePortraitWidget';

type Cfg = HsZineConfig;

export const DEFAULTS: Omit<Required<Cfg>, '__styles'> = {
  schoolName: 'WESTRIDGE!',
  schoolSub: 'vol. 142 · morning edition · photocopied by hand · free',
  brandStamp1: '★ WILDCATS FOREVER',
  brandStamp2: '// issue 142',
  brandStamp3: '4/21 · tue · 7:53am',
  greetingEyebrow: '// hi everybody,',
  greetingHeadline1: 'BE',
  greetingHeadline2: 'LOUD',
  greetingHeadline3: 'TODAY.',
  greetingSubtitle:
    "the bell rings at 8:05. bring a pen. eat something. tell somebody good morning. you've got this — we all do. xo — the zine kids.",
  teacherCaption: 'MS. KOWALSKI!!',
  teacherSub: '>> teacher of the week · ap physics · rm 214 <<',
  attendanceValue: '1,217',
  attendanceCap: '98.2% · nice work',
  countdownLabel: '// grad in',
  countdownValue: 41,
  countdownSub: 'days & counting!!',
  event0When: 'MON 3:30',
  event0Name: 'stu. gov. open mtg · library',
  event1When: 'WED 7pm',
  event1Name: 'spring band concert · aud.',
  event2When: 'FRI 7pm',
  event2Name: '"into the woods" — opening!',
  countdownBigValue: 41,
  countdownBigLabel: "DAYS 'TIL GRAD!!",
  announcementTag: 'URGENT & COOL',
  announcementHeadline: 'PEP RALLY — 7TH PERIOD · GYM A',
  announcementBody:
    'seniors front row! marching band enters south doors. no backpacks in gym. go back to 8th when the bell rings. be loud!',
  announcementDate: '→ today · 2:15 to 3:00 ←',
  clockLabel: '// right now',
  clockTime: '7:53',
  weatherCondition: 'tue · apr 21 · 46° · clear · high 62°',
  weatherLocation: '',
  weatherUnits: 'imperial',
  clockTimezone: '',
  tickerTag: 'xeroxwire',
  tickerMessage:
    'bus 14 running late !! · lunch: chicken bowl, salad bar, vegan opt · ap psych → library · LOST: silver earbuds — front desk · sports photos tmrw bring your jersey · submit to the zine rm 217 · ',
};
