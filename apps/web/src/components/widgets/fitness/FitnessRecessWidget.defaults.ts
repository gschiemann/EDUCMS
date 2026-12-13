// Plain data split out of FitnessRecessWidget.tsx so the template builder can read the
// defaults without bundling the whole widget. FitnessRecessWidget.tsx re-exports it.

export const DEFAULTS: Record<string, string> = {
  // Gym logo image upload (optional — falls back to text heading)
  'gymLogoUrl':     '',
  'head.pre':       '★ FAMILY GYM · DROP-IN OPEN ★',
  'head.t1':        'Recess ',
  'head.t2':        'Time!',

  'feature.tag':    '▸ COACH OF THE WEEK',
  'feature.t1':     'Coach ',
  'feature.t2':     'Maya!',
  'feature.ini':    'M',
  'feature.who':    '★ KIDS NINJA + TINY TUMBLERS',
  'feature.body':   '"My favorite part of the day is when a kid lands a cartwheel for the first time. Their face lights up like the whole world cracked open."',
  'feature.meta':   '▸ ASK FOR MAYA AT THE FRONT DESK',

  'b.tag':          '▸ THIS AFTERNOON',
  'b.h':            'FAMILY SWIM',
  'b.age':          'ALL AGES · POOL DECK',
  'b.body':         'Whole shallow end open. Toys + noodles. Lifeguards on duty.',
  'b.meta':         '▸ SAT/SUN · 12:00 — 3:00 PM',

  'c.tag':          '▸ SPRING BREAK CAMP',
  'c.h':            'NINJA WEEK!',
  'c.age':          'AGES 6 — 11',
  'c.body':         'Obstacle course, parkour basics, dodgeball. Lunch + snack included.',
  'c.meta':         '▸ MAR 25 — 29 · 9A — 3P · $185',

  'd.tag':          '▸ PARENT & ME',
  'd.h':            'TINY TOTS',
  'd.age':          'AGES 18m — 3y',
  'd.body':         'Wiggle, climb, sing. Bring sock feet + a snack. No registration needed.',
  'd.meta':         '▸ TUE/THU · 10:00 AM · GYM 2',

  'ksched.tag':     '▸ KID-OPEN PLAY · TODAY',
  'ksched.h':       'Free Play.',
  'ksched.t1':      '9:30A',
  'ksched.i1':      'Toddler tumble — gym 2',
  'ksched.t2':      '11:00A',
  'ksched.i2':      'Bounce house — gym 1',
  'ksched.t3':      '2:00P',
  'ksched.i3':      "Kids' wall climbs — bouldering",
  'ksched.t4':      '4:30P',
  'ksched.i4':      'After-school dodgeball — gym 1',
  'ksched.t5':      '6:00P',
  'ksched.i5':      'Family swim — pool deck',

  'strip.tag':      '★ TODAY',
  'strip.message':  'Free childcare during your workout — drop off at the Sunshine Room (max 2 hrs) · Spring Break sign-ups close Friday · Birthday parties book at the front desk',
};
