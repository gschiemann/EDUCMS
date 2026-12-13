// Plain data split out of FitnessIronWidget.tsx so the template builder can read the
// defaults without bundling the whole widget. FitnessIronWidget.tsx re-exports it.

export const DEFAULTS: Record<string, string> = {
  // Gym logo image upload (optional — falls back to text stencil)
  'gymLogoUrl':              '',
  // Tutorial video thumbnail (optional — shown in the tutorial pane background)
  'tutorialThumbnailUrl':    '',
  'header.num':         '02',
  'header.t1':          'Iron',
  'header.t2':          'floor.',
  'header.kicker':      'PLATFORM 1 — 8',
  'header.time':        '07:42 · TUE · 68°F',
  'tutorial.stamp':     '▸ FORM CHECK · LOOP',
  'tutorial.t1':        'Romanian ',
  'tutorial.t2':        'deadlift.',
  'tutorial.c1k':       'SETUP',
  'tutorial.c1v':       'Bar at hip · soft knees · neutral spine',
  'tutorial.c2k':       'DESCENT',
  'tutorial.c2v':       'Hinge — do not squat. 3 sec down.',
  'tutorial.c3k':       'FINISH',
  'tutorial.c3v':       'Squeeze glutes. Stand tall. Reset.',
  'timer.tag':          '▸ SUPERSET · ROUND 4 / 8',
  'timer.count':        '00:32',
  'timer.phase':        'WORK',
  'timer.protocol':     '40s ON · 20s OFF · 8 RDS',
  'quote.t1':           "The bar doesn't ",
  'quote.t2':           'care',
  'quote.t3':           ' about your feelings.',
  'quote.by':           '— PLATFORM C · ANONYMOUS',
  'ticker.badge':       '★ HEAVY HOUR',
  'ticker.t1':          '5:30 PM SHARP · BACK SQUAT ',
  'ticker.t2':          'PR FRIDAY',
  'ticker.t3':          ' · BRING A SPOTTER, BRING CHALK',
};
