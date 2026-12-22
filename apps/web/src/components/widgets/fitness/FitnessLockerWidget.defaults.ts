// Plain data split out of FitnessLockerWidget.tsx so the template builder can read the
// defaults without bundling the whole widget. FitnessLockerWidget.tsx re-exports it.

export const DEFAULTS: Record<string, string> = {
  // Gym logo image upload (optional — shown above the banner title)
  'gymLogoUrl':   '',
  'banner.top':   'EST. 1987 ★ MEMBERS ONLY ★ NORTH GATE',
  'banner.title': 'THE LOCKER.',
  'banner.sub':   '★ TUESDAY · MARCH 18 · 6:14 AM ★',

  'strip.l1': '▸ MEMBERS IN',  'strip.v1': '142',  'strip.u1': 'CHECKED IN TODAY',
  'strip.l2': '▸ FLOOR TEMP',  'strip.v2': '68°',  'strip.u2': 'SET POINT',
  'strip.l3': '▸ POOL',        'strip.v3': '82°',  'strip.u3': 'LANES OPEN · 4/6',
  'strip.l4': '▸ SAUNA',       'strip.v4': '185°', 'strip.u4': 'OPEN UNTIL 10P',
  'strip.l5': '▸ COURTS',      'strip.v5': '3/4',  'strip.u5': 'BOOK AT DESK',

  'mod.tag':   '★ MEMBER OF THE MONTH',
  'mod.init':  'DR',
  'mod.t1':    'Diane ',
  'mod.t2':    'Reyes.',
  'mod.role':  '★ 23 YEARS ON THE FLOOR · LANE 3 REGULAR',
  'mod.quote': '"Started swimming here when my kids were in elementary. They\'re grown now. I\'m still here at 5:45 every weekday."',
  'mod.s1v':   '847',  'mod.s1l': 'VISITS / YR',
  'mod.s2v':   '2.1k', 'mod.s2l': 'MILES SWUM',
  'mod.s3v':   '5:45', 'mod.s3l': 'USUAL TIME',

  'sched.tag': "▸ TODAY'S CLASSES · STUDIO B",
  'sched.t1':  '6:00A',  'sched.i1': 'SUNRISE SPIN',     'sched.r1': 'CYCLE',
  'sched.t2':  '7:30A',  'sched.i2': 'POWER YOGA',       'sched.r2': 'STUDIO B',
  'sched.t3':  '9:00A',  'sched.i3': 'AQUA FIT',         'sched.r3': 'POOL',
  'sched.t4':  '10:30A', 'sched.i4': 'SILVER STRENGTH',  'sched.r4': 'STUDIO A',
  'sched.t5':  '12:00P', 'sched.i5': 'EXPRESS HIIT',     'sched.r5': 'FUNC FLOOR',
  'sched.t6':  '5:30P',  'sched.i6': 'BARBELL CLUB',     'sched.r6': 'STRENGTH RM',
  'sched.t7':  '7:00P',  'sched.i7': 'RESTORE',          'sched.r7': 'STUDIO B',

  'lf.tag': '★ LOST & FOUND',
  'lf.n1': '#41', 'lf.i1': 'Black Hydroflask, "MARGO" sticker',     'lf.d1': '3/14',
  'lf.n2': '#42', 'lf.i2': 'Apple Watch, brown leather band',        'lf.d2': '3/14',
  'lf.n3': '#43', 'lf.i3': 'Pair of AirPods, scratched case',        'lf.d3': '3/15',
  'lf.n4': '#44', 'lf.i4': "Single nylon glove, women's M",          'lf.d4': '3/16',
  'lf.n5': '#45', 'lf.i5': 'Toyota key fob + house key',             'lf.d5': '3/16',
  'lf.n6': '#46', 'lf.i6': 'Reading glasses, tortoise frames',       'lf.d6': '3/17',
  'lf.n7': '#47', 'lf.i7': 'Wedding band, engraved "B+M 2014"',      'lf.d7': '3/17',

  'foot.l': '★ FRONT DESK · X1 · 7AM–10PM',
  'foot.c': 'SAUNA CLOSING TUE 11P FOR DEEP CLEAN — RE-OPEN WED 5A',
  'foot.r': 'EST <b>1987</b>',
};
