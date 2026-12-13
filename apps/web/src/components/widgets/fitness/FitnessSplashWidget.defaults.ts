// Plain data split out of FitnessSplashWidget.tsx so the template builder can read the
// defaults without bundling the whole widget. FitnessSplashWidget.tsx re-exports it.

export const DEFAULTS: Record<string, string> = {
  // Gym logo image upload (optional — replaces the text circle logo)
  'gymLogoUrl': '',
  'head.lg':  '★',
  'head.t1':  'Splash ',
  'head.t2':  'City.',
  'head.lab': '▸ POOL OPEN — 6:14 AM',
  'head.v':   '82°',

  'lanes.t1':   'Lane ',
  'lanes.t2':   'Status.',
  'lanes.meta': '25 YD POOL · 6 LANES · UPDATED 6:14A',

  'lanes.l1n': '1', 'lanes.l1t': 'SLOW LAP',        'lanes.l1p': '2:30 / 100',     'lanes.l1o': '2 swimmers · circle',                   'lanes.l1s': 'OPEN',
  'lanes.l2n': '2', 'lanes.l2t': 'MEDIUM',          'lanes.l2p': '1:55 / 100',     'lanes.l2o': '3 swimmers · circle',                   'lanes.l2s': 'OPEN',
  'lanes.l3n': '3', 'lanes.l3t': 'FAST',            'lanes.l3p': '1:20 / 100',     'lanes.l3o': '4 swimmers · circle',                   'lanes.l3s': 'FULL',
  'lanes.l4n': '4', 'lanes.l4t': 'FAST',            'lanes.l4p': '1:15 / 100',     'lanes.l4o': '2 swimmers · split',                    'lanes.l4s': 'OPEN',
  'lanes.l5n': '5', 'lanes.l5t': 'AQUA FIT CLASS',  'lanes.l5p': '7:00–7:45A',     'lanes.l5o': '14 / 18 spots — Coach Marlene',         'lanes.l5s': 'CLASS',
  'lanes.l6n': '6', 'lanes.l6t': 'MAINT.',          'lanes.l6p': 'RE-OPEN 9A',     'lanes.l6o': 'tile repair, lane rope replacement',    'lanes.l6s': 'CLOSED',

  'stats.l1': '▸ WATER',    'stats.v1': '82°', 'stats.u1': 'F · TARGET 80–84',
  'stats.l2': '▸ AIR',      'stats.v2': '80°', 'stats.u2': 'F · 65% RH',
  'stats.l3': '▸ pH',       'stats.v3': '7.4', 'stats.u3': 'IDEAL — 7.2–7.6',
  'stats.l4': '▸ CHLORINE', 'stats.v4': '2.1', 'stats.u4': 'PPM · OK',

  'meet.tag':  '★ HOME MEET — SAT',
  'meet.t1':   'Sharks ',
  'meet.t2':   'vs Vikings.',
  'meet.body': 'Spectator deck opens at 9:00 sharp. Lanes 1–6 closed all day Saturday for the meet. Free admission for members; $3 guests.',
  'meet.when': '▸ SAT 3/22 · WARM-UPS 8A · FIRST HEAT 9A',

  'rules.tag': '▸ POOL RULES — TODAY',
  'rules.r1':  'Shower before entering — chlorine reacts to oils/lotions',
  'rules.r2':  'Circle swim when 3+ in a lane (counter-clockwise)',
  'rules.r3':  'No diving in shallow end (south wall)',

  'ticker.tag':     '★ AQUATICS',
  'ticker.message': '★ FAMILY SWIM — SAT/SUN 12–3P · WHOLE DEEP END OPEN ★ MASTERS WED/FRI 6A · COACH ENA TAKING NEW SWIMMERS ★',
};
