// Plain data split out of MsAtlasWidget.tsx so the template builder can read the
// defaults without bundling the whole widget. MsAtlasWidget.tsx re-exports it.

import type { MsAtlasConfig } from './MsAtlasWidget';

export const DEFAULTS: Required<MsAtlasConfig> = {
  // Top band — brand
  'brand.logoUrl': '',
  'brand.eye': 'Middle School Atlas',
  'brand.name': 'WESTRIDGE.MS',
  'brand.sub': '42.3601° N · 71.0589° W · ',
  'brand.subDay': 'DAY B',
  // Top band — center date banner
  'banner.label': 'Entry · Volume 07',
  'banner.date': 'Tuesday, Apr 21',
  'banner.stamp': 'Field Day · 12 days out',
  // Top band — meta tiles
  'meta.temp.label': 'Temp',
  'meta.temp.value': '46°',
  'meta.sky.label': 'Sky',
  'meta.sky.value': '☀',
  'meta.time.label': 'Time',
  'meta.time.value': '07:53',
  // Hero — poster
  'poster.chapter': 'Chapter 147 · Morning Edition',
  'poster.h1.go': 'Go ',
  'poster.h1.em': 'forth,',
  'poster.h1.mark': 'Otters.',
  'poster.lede':
    'Today’s journey assembles at 08:05. Pack pencil, journal, and a quiet bit of courage. Mr. Nguyen awaits in Room 108 — the poetry workshop has a new chapter for you.',
  'poster.dest.0': 'Rm 108 · Poetry',
  'poster.dest.1': 'Gym A · Mile Run',
  'poster.dest.2': 'Lib · Sign-ups Close Fri',
  'poster.dest.3': 'Aud · Drama Auditions',
  // Hero — map
  'map.title': 'Campus Map',
  'map.scale.label': 'Scale',
  'map.scale.value': '1in : 50ft',
  'map.pin.0.tag': 'RM 108 · POETRY',
  'map.pin.1.tag': 'GYM A · MILE RUN',
  'map.pin.2.tag': 'DRAMA AUDITIONS',
  'map.pin.3.tag': 'LUNCH · A PERIOD',
  'map.legend.0': 'Today’s stops',
  'map.legend.1': 'PE',
  'map.legend.2': 'Dining',
  'map.legend.3': 'Activities',
  'map.legend.compass': '↑ N',
  // Lines — header
  'lines.title.go': 'Today’s ',
  'lines.title.em': 'Routes',
  'lines.meta': '4 lines · 22 stops · on schedule',
  // Lines — Morning
  'lines.morning.badge': 'AM',
  'lines.morning.name': 'Morning Line',
  'lines.morning.periods': 'P1 · P2 · P3',
  'lines.morning.stop.0': 'MATH',
  'lines.morning.stop.1': 'ENG',
  'lines.morning.stop.2': 'SCI',
  'lines.morning.next.title': 'Now arriving',
  'lines.morning.next.sub': 'Rm 108 · Mr. Nguyen',
  'lines.morning.status': 'On time',
  // Lines — Afternoon
  'lines.afternoon.badge': 'PM',
  'lines.afternoon.name': 'Afternoon Line',
  'lines.afternoon.periods': 'P4 · P5 · P6',
  'lines.afternoon.stop.0': 'PE',
  'lines.afternoon.stop.1': 'SS',
  'lines.afternoon.stop.2': 'ART',
  'lines.afternoon.next.title': 'Next departure',
  'lines.afternoon.next.sub': 'Gym A · Mile run · 10:50',
  'lines.afternoon.status': '10:50',
  // Lines — Lunch
  'lines.lunch.badge': 'LN',
  'lines.lunch.name': 'Lunch Line',
  'lines.lunch.periods': 'A · B · C Period',
  'lines.lunch.stop.0': '7TH',
  'lines.lunch.stop.1': '8TH',
  'lines.lunch.stop.2': '6TH',
  'lines.lunch.next.title': 'Chicken & rice',
  'lines.lunch.next.sub': 'A-period · 7th grade · 11:45',
  'lines.lunch.status': '11:45',
  // Lines — Clubs
  'lines.clubs.badge': 'CL',
  'lines.clubs.name': 'Clubs Line',
  'lines.clubs.periods': 'After School',
  'lines.clubs.stop.0': 'ROB',
  'lines.clubs.stop.1': 'DRM',
  'lines.clubs.stop.2': 'BND',
  'lines.clubs.next.title': 'Robotics build week',
  'lines.clubs.next.sub': 'Rm 207 · 3:00 · rare loot',
  'lines.clubs.status': 'On time',
  // Bottom — destination spotlight
  'spot.eyebrow': 'Destination Today',
  'spot.title': 'Picture Day — Thu',
  'spot.sub': 'Full uniform · permission slips to front office by Wed',
  // Bottom — ticker
  'ticker.tag': 'NEWS',
  'ticker.0': 'Bus 14 running +10',
  'ticker.1': 'Sub covering Rm B-12',
  'ticker.2': 'Spelling bee sign-ups end Friday',
  'ticker.3': '8th grade field trip forms due tomorrow',
  'ticker.4': 'Library returns due this week',
  'ticker.5': 'Lost blue water bottle → front office',
};
