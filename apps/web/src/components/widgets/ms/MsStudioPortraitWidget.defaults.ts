// Plain data split out of MsStudioPortraitWidget.tsx so the template builder can read the
// defaults without bundling the whole widget. MsStudioPortraitWidget.tsx re-exports it.

import type { MsStudioPortraitConfig } from './MsStudioPortraitWidget';

export const DEFAULTS: Required<MsStudioPortraitConfig> = {
  // HUD — ON AIR cabochon
  'status.label': 'ON AIR',
  // HUD — school lockup
  'school.logoUrl': '',
  'school.eye': '★ Otter Radio · Ep. 142',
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
  'greeting.episode': '● Morning Show · Episode 142',
  'greeting.h1': 'GOOD',
  'greeting.h2': 'MORNING.',
  'greeting.subtitle':
    "Broadcasting live from the front office. First bell at 08:05. Mr. Nguyen wants journals out for poetry in P2 — you heard it here first. Up next: science lab, mile run, and the greatest chicken & rice the cafeteria's ever cooked.",
  'greeting.c0': '● Live mic on',
  'greeting.c1': '● Cue sheet',
  'greeting.c2': '● Phone lines',
  'greeting.c3': '● Standby',
  // Hero — turntable feature
  'feature.eye': '▼ Studer · 33⅓',
  'feature.label': 'Now Spinning · A-Side',
  'feature.title': 'Spring Band Concert',
  'feature.sub': 'Wed · 7 PM',
  'feature.nw': '▶ Spotlight · Spring Band Concert',
  'feature.tag': '04 · "Echoes"',
  // VU meter
  'vu.k': '▼ Master Output',
  'vu.v': '+3 dB',
  'vu.feet0': 'Peak / RMS',
  'vu.feet1': '88.7 FM',
  // Mixer
  'mixer.k': 'Channel Faders',
  'mixer.v': '4 / 4 Hot',
  'mixer.s0': 'Mic · Ch 1',
  'mixer.s1': 'Deck · Ch 2',
  'mixer.s2': 'Band · Ch 3',
  'mixer.s3': 'FX · Ch 4',
  // Lineup — header
  'segments.title': "Today's",
  'segments.subtitle': 'Lineup',
  'segments.meta': 'Day B · 6 segments queued',
  'segments.metar': 'On schedule',
  // Lineup — tapes
  'segments.0.n': 'Side A · Track 01 · P1',
  'segments.0.t': 'Math 7 · Ms. Patel',
  'segments.0.host': 'Rm 214',
  'segments.0.time': '8:05 — 8:55 · DONE · 50 MIN',
  'segments.1.n': '★ ON AIR · Track 02 · P2',
  'segments.1.t': 'English Poetry · Mr. Nguyen',
  'segments.1.host': 'Rm 108',
  'segments.1.time': '9:00 — 9:50 · LIVE · RM 108',
  'segments.2.n': 'Side A · Track 03 · P3',
  'segments.2.t': 'Science Lab · Ms. Okafor',
  'segments.2.host': 'Rm 207',
  'segments.2.time': '9:55 — 10:45 · UP NEXT · RM 207',
  'segments.3.n': 'Side B · Track 04 · P4',
  'segments.3.t': 'PE — Mile Run · Coach Reyes',
  'segments.3.host': 'Gym A',
  'segments.3.time': '10:50 — 11:40 · LATER · GYM A',
  // Footer — slate
  'announcement.tag': 'Breaking',
  'announcement.message':
    'Picture day moved to Thursday — full uniform. Permission slips to front office by Wednesday.',
  'announcement.when_eye': 'All Day',
  'announcement.when': 'THU',
  // Footer — VFD
  'big.label': 'Otters Here',
  'big.sub': '98.2% attendance',
  'big.value': '1,217',
  // Footer — ticker
  'ticker.tag': '▶ Now Playing',
  'ticker.m0': 'Substitute teacher in Rm B-12',
  'ticker.m1': 'Spelling bee sign-ups end Friday',
  'ticker.m2': '8th grade field trip forms due tomorrow',
  'ticker.m3': 'Library returns due this week',
  'ticker.m4': 'Lost blue water bottle → front office',
  'ticker.m5': 'Robotics Club · 3 PM · Rm 207',
  'ticker.m6': 'Bus 14 running +10 min',
  'ticker.callsign': '88.7 FM · WMS',
};
