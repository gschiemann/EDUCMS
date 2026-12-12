// Plain data split out of FitnessCornermanWidget.tsx so the template builder can read the
// defaults without bundling the whole widget. FitnessCornermanWidget.tsx re-exports it.

export const DEFAULTS: Record<string, string> = {
  // Fighter photo uploads (optional — corners render colored blocks when unset)
  'fighterAPhotoUrl': '',
  'fighterBPhotoUrl': '',
  // Gym logo image upload (optional)
  'gymLogoUrl':       '',
  'strap.l':    '★ NORTHGATE BOXING CLUB — EST. 1962',
  'strap.r':    'FIGHT NIGHT MARCH 22 — DOORS 6P',

  'hero.pre':   'SATURDAY NIGHT · 12 ROUNDS · TITLE ON THE LINE',
  'hero.t1':    'FIGHT ',
  'hero.t2':    'NIGHT.',

  'weigh.l':    '▸ WEIGH-IN — FRI 6P',
  'weigh.n1':   'FEATHER',
  'weigh.v1':   '126.0',
  'weigh.n2':   'LIGHT',
  'weigh.v2':   '134.4',
  'weigh.n3':   'WELTER',
  'weigh.v3':   '146.8',
  'weigh.n4':   'MIDDLE',
  'weigh.v4':   '159.6',
  'weigh.n5':   'HEAVY',
  'weigh.v5':   '214.0',

  'round.l':    '▸ SPARRING ROOM A · ROUND',
  'round.t':    '02:14',
  'round.r':    'R 4 / 6',
  'round.ph':   '★ 1 MIN REST · 6oz GLOVES · NO HEAD',

  'vs.lab1':    '▸ RED CORNER · 18-2',
  'vs.t1a':     'Anya ',
  'vs.t2a':     'Marek.',
  'vs.nick1':   '"the architect"',
  'vs.l1a':     'REC',
  'vs.v1a':     '18-2',
  'vs.l2a':     'KO',
  'vs.v2a':     '11',
  'vs.l3a':     'REACH',
  'vs.v3a':     '68"',

  'vs.big':     'VS',
  'vs.meta':    '★ NORTHGATE LIGHTWEIGHT TITLE\nSAT 3/22 · 8:00 PM\n★ ALL TICKETS $25 · BENEFIT',

  'vs.lab2':    '▸ BLUE CORNER · 16-1',
  'vs.t1b':     'Demi ',
  'vs.t2b':     'Sosa.',
  'vs.nick2':   '"the southside hammer"',
  'vs.l1b':     'REC',
  'vs.v1b':     '16-1',
  'vs.l2b':     'KO',
  'vs.v2b':     '13',
  'vs.l3b':     'REACH',
  'vs.v3b':     '66"',

  'mq.tag':     '★ UNDERCARD',
  'mq.message': 'ROSALES vs PARK · WELTER · 6R ★ DELANEY vs OBI · MIDDLE · 4R ★ AMATEUR SHOWCASE — 3 BOUTS · DOORS 5:30P · NORTHGATE FIELDHOUSE',
};
