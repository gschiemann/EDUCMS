// Plain data split out of FitnessDiscothequeWidget.tsx so the template builder can read the
// defaults without bundling the whole widget. FitnessDiscothequeWidget.tsx re-exports it.

export const DEFAULTS: Record<string, string> = {
  // Instructor photo upload (optional — falls back to initials)
  'instructorPhotoUrl': '',
  // Gym logo image upload (optional)
  'gymLogoUrl':         '',
  'head.now':       '▸ NOW LIVE · STUDIO B · 7:30 — 8:30 AM',
  'head.t1':        'Power ',
  'head.t2':        'Yoga.',
  'head.sub':       '★ 22 BOOKED · 8 MATS LEFT · BRING WATER ★',
  'instr.lab':      "★ TODAY'S INSTRUCTOR",
  'instr.init':     'PN',
  'instr.t1':       'Priya ',
  'instr.t2':       'Nair.',
  'instr.role':     'LEAD YOGA · RYT-500',
  'instr.bio':      '12 years on the mat. No-nonsense alignment, zero incense, hard mid-class transitions.',
  'instr.social':   '@priya.flow',
  'timer.lab':      '▸ FLOW · POSE 6 / 24',
  'timer.count':    '00:42',
  'timer.phase':    'WARRIOR II',
  'timer.meta':     'HOLD 60S · BREATHE',
  'play.lab':       '▸ NOW PLAYING',
  'play.ti':        'Sweat It Out',
  'play.ar':        '★ The Class Mix · Vol 12',
  'play.next':      'UP NEXT — RUNAWAY (REMIX)',
  'ticker.tag':     '★ STUDIO B',
  'ticker.message': '★ NEXT CLASS — RESTORE YOGA · PRIYA · 7:00 PM ★ MATS WIPED BETWEEN EVERY CLASS ★ BOOK NEXT WEEK NOW — APP OR DESK ★',
};
