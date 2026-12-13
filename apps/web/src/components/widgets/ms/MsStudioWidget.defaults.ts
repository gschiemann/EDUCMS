// Plain data split out of MsStudioWidget.tsx so the template builder can read the
// defaults without bundling the whole widget. MsStudioWidget.tsx re-exports it.

import type { MsStudioConfig } from './MsStudioWidget';

export const DEFAULTS: Required<MsStudioConfig> = {
  // HUD — ON AIR cabochon
  'status.label': 'ON AIR',
  // HUD — school lockup
  'school.logoUrl': '',
  'school.eye': 'Otter Radio · Ep. 142',
  'school.name': 'WESTRIDGE',
  'school.callsign': '.MS',
  'school.team': '88.7 FM · House Otters',
  'school.day': 'Day B',
  // HUD — meta tiles
  'clock.label': 'Studio Time',
  'clock.time': '7:53',
  'weather.label': 'Outside',
  'weather.temp': '46°',
  'countdown.label': 'Field Day',
  'countdown.value': '12d',
  // Hero — broadcast poster
  'greeting.episode': 'Morning Show · Episode 142',
  'greeting.h1': 'GOOD',
  'greeting.h2': 'MORNING.',
  'greeting.subtitle':
    "Broadcasting live from the front office. First bell at 08:05. Mr. Nguyen wants journals out for poetry in P2 — you heard it here first. Up next: science lab, mile run, and the greatest chicken & rice the cafeteria's ever cooked.",
  'greeting.c0': 'Rm 108 · Poetry',
  'greeting.c1': 'Gym A · Mile Run',
  'greeting.c2': 'Lib · Sign-ups Fri',
  'greeting.c3': 'Aud · Drama Auditions',
  // Hero — turntable feature
  'feature.eye': 'NOW SPINNING',
  'feature.label': 'Spotlight',
  'feature.title': 'Spring Band Concert',
  'feature.sub': 'Wed · 7 PM',
  'feature.nw': '7th & 8th Grade Band',
  'feature.tag': '04 · "Echoes"',
  // VU meter
  'vu.k': 'Master Output',
  'vu.v': '+3 dB',
  'vu.feet0': 'Peak / RMS',
  'vu.feet1': '88.7 FM',
  // Mixer
  'mixer.k': 'Channel Faders',
  'mixer.v': '4 / 4 Hot',
  'mixer.s0': 'MIC',
  'mixer.s1': 'DECK',
  'mixer.s2': 'BAND',
  'mixer.s3': 'FX',
  // Lineup — header
  'segments.title': "Today's",
  'segments.subtitle': 'Lineup',
  'segments.meta': 'Day B · 6 segments queued',
  'segments.metar': 'on schedule',
  // Lineup — tapes
  'segments.0.n': 'Side A · Track 01 · P1',
  'segments.0.t': 'Math 7',
  'segments.0.host': 'Ms. Patel · Rm 214',
  'segments.0.time': '8:05 — 8:55 · DONE',
  'segments.1.n': 'On Air · Track 02 · P2',
  'segments.1.t': 'English Poetry',
  'segments.1.host': 'Mr. Nguyen · Rm 108',
  'segments.1.time': '9:00 — 9:50 · LIVE',
  'segments.2.n': 'Side A · Track 03 · P3',
  'segments.2.t': 'Science Lab',
  'segments.2.host': 'Ms. Okafor · Rm 207',
  'segments.2.time': '9:55 — 10:45 · UP NEXT',
  'segments.3.n': 'Side B · Track 04 · P4',
  'segments.3.t': 'PE Mile Run',
  'segments.3.host': 'Coach Reyes · Gym A',
  'segments.3.time': '10:50 — 11:40 · 10:50',
  // Lower — breaking-news slate
  'announcement.tag': 'Breaking',
  'announcement.message':
    'Picture day moved to Thursday — full uniform. Permission slips to front office by Wednesday end of day.',
  'announcement.when_eye': 'Cue Sheet',
  'announcement.when': 'THU · ALL DAY',
  // Lower — VFD frequency display
  'big.label': 'Otters Here',
  'big.sub': '98.2% attendance',
  'big.value': '1,217',
  // Ticker
  'ticker.tag': 'Now Playing',
  'ticker.m0': 'Bus 14 running +10 min',
  'ticker.m1': 'Substitute teacher in Rm B-12',
  'ticker.m2': 'Spelling bee sign-ups end Friday',
  'ticker.m3': '8th grade field trip forms due tomorrow',
  'ticker.m4': 'Library returns due this week',
  'ticker.m5': 'Lost blue water bottle → front office',
  'ticker.m6': 'Robotics Club · 3 PM · Rm 207',
  'ticker.callsign': '88.7 FM · WMS',
};
