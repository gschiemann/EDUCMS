/**
 * Puts the customer's own name on their first board.
 *
 * Every candidate in STARTER_PRESET_CANDIDATES has an entry here: either the
 * fields to set, or `showsNoName` with the reason. Field names are the board's
 * `data-field` values (EXTERNAL_HTML, sent as `textOverrides`) or widget
 * config keys (native widgets). Placeholders: {name}, {initial}, {initials}.
 *
 * No imports, so a render script can load this file on its own.
 */

export type StarterBoardNames =
  | { showsNoName: string }
  | {
      /** data-field -> value, for the board's EXTERNAL_HTML zone. */
      text?: Record<string, string>;
      /** config key -> value, for the native zone of this widgetType. */
      native?: { widgetType: string; config: Record<string, string> };
      /** Longest name {name} takes on this board, in Latin letter widths. */
      maxName?: number;
      /** A name wider than `over` gets this text size on these fields. */
      smaller?: { over: number; fontSize: string; fields: string[] };
    };

const NAME_ONLY = { 'brand.name': '{name}' };

export const STARTER_BOARD_NAMES: Readonly<Record<string, StarterBoardNames>> =
  {
    // ── Native widget boards ─────────────────────────────────────────
    'preset-lobby-animated-rainbow': {
      showsNoName: 'Says "Welcome, Friends!", names no school.',
    },
    'preset-lobby-animated-middle': {
      // An invented mascot. The widget's headline does not auto-fit, so no name here.
      native: {
        widgetType: 'ANIMATED_WELCOME_MS',
        config: {
          title: 'WELCOME',
          subtitle: '~ welcome back ~',
          tickerStamp: 'SCHOOL NEWS',
        },
      },
    },
    'preset-lobby-animated-high': {
      showsNoName: 'Says "Class of 2026", names no school.',
    },
    'fitness-lobby-welcome': {
      showsNoName: 'Clock, weather, classes and quotes; names no gym.',
    },
    'bar-tap-list-board': { showsNoName: 'Says "ON TAP", names no bar.' },
    // The team names come from the web widget's own fallback. A config override
    // here would also hide the team names of a live game, so none is set.
    'sports-gameday-tonight': {
      showsNoName: 'Team names follow the live game.',
    },
    'sports-gameday-lineup': {
      showsNoName: 'Team names follow the live game.',
    },

    // ── Packaged HTML boards ─────────────────────────────────────────
    'preset-sig-gym-01': { text: NAME_ONLY, maxName: 44 },
    'preset-sig-retail-01': {
      text: { ...NAME_ONLY, 'brand.location': '' },
      maxName: 32,
    },
    'preset-sig-retail-02': {
      text: { ...NAME_ONLY, 'brand.location': '' },
      maxName: 24,
      smaller: { over: 16, fontSize: '36px', fields: ['brand.name'] },
    },
    'preset-sig-corporate-01': {
      text: {
        ...NAME_ONLY,
        'brand.mono': '{initials}',
        'hero.eye': 'Welcome to {name}',
        m2v: 'GUEST',
      },
      maxName: 44,
    },
    'preset-sig-office-01': { text: NAME_ONLY },
    'preset-sig-qsr-12': { text: NAME_ONLY, maxName: 34 },
    'preset-sig-qsr-15': { text: NAME_ONLY, maxName: 34 },
    'preset-sig-fashion-01': {
      text: { ...NAME_ONLY, 'brand.mono': '{initial}', 'soc.s': '' },
    },
    'preset-sig-fashion-02': { text: NAME_ONLY },
    'preset-sig-bar-01': {
      text: {
        ...NAME_ONLY,
        'brand.mark': '{initials}',
        'brand.tagline': '',
        't.0.n': 'House Pilsner',
        't.0.r': 'House brew · crisp · 5.0%',
      },
      maxName: 56,
    },
    'preset-sig-healthcare-01': { text: NAME_ONLY },
    'preset-sig-clinic-01': { text: NAME_ONLY },
    'preset-sig-hospitality-01': {
      text: {
        ...NAME_ONLY,
        'brand.monogram': '{initial}',
        'brand.tagline': '',
        'lbl.weather': 'Weather',
        'hero.eyebrow': 'In residence',
        'hero.title_2': '{name}',
        'hero.lede':
          'We are glad you are here. Ask at the front desk for anything you need.',
        'board.today': 'Today at {name}',
        'amenities.0.name': 'The Restaurant',
        'wifi.network': 'GUEST',
      },
      maxName: 44,
    },
    'preset-sig-museum-01': { text: { ...NAME_ONLY, 'wifi.value': 'Guest' } },
    'preset-sig-menus-pos-01': {
      text: { ...NAME_ONLY, 'brand.mark': '{initials}', 'brand.tagline': '' },
    },
    'preset-sig-menus-pos-06': {
      text: { ...NAME_ONLY, 'brand.mark': '{initials}' },
      maxName: 44,
    },
    'preset-sig-worship-01': {
      text: { ...NAME_ONLY, 'brand.location': '' },
      maxName: 30,
    },
    'preset-sig-worship-02': {
      text: { ...NAME_ONLY, 'brand.location': '' },
      maxName: 30,
    },
  };

/**
 * CJK and other full-width letters take about two Latin letters of room.
 * Written as numbers: U+F900 becomes another letter when a file is normalized.
 */
const WIDE =
  /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6]|\p{Extended_Pictographic}/u;
const widthOf = (s: string) =>
  Array.from(s).reduce((n, c) => n + (WIDE.test(c) ? 2 : 1), 0);

/** Cut at a word boundary and add "…" when the name is wider than `max`. */
export function shortenName(name: string, max: number): string {
  if (widthOf(name) <= max) return name;
  let kept = '';
  for (const c of Array.from(name)) {
    if (widthOf(kept + c) > max - 1) break;
    kept += c;
  }
  // Drop a half word, unless that would leave almost nothing.
  if (name.charAt(kept.length) !== ' ') {
    const space = kept.lastIndexOf(' ');
    if (space >= max / 3) kept = kept.slice(0, space);
  }
  return `${kept.replace(/[\s\-–—,.;:&/|(·]+$/u, '')}…`;
}

/** Up to two initials (the bar's mark box holds two), skipping filler words. */
function initialsOf(name: string): string {
  return name
    .split(/[\s\-_/]+/)
    .filter((w) => !/^(the|of|and|for|at|a|an)$/i.test(w))
    .map((w) => w.match(/[\p{L}\p{N}]/u)?.[0] ?? '')
    .join('')
    .slice(0, 2)
    .toUpperCase();
}

/**
 * Returns the zone config with the tenant's name in it. Returns the config
 * unchanged for an empty name or a board with nothing to set. Never throws.
 */
export function applyStarterBoardNames(
  presetId: string,
  widgetType: string,
  cfg: Record<string, any>,
  tenantName: string,
): Record<string, any> {
  try {
    const entry = STARTER_BOARD_NAMES[presetId];
    const name = (tenantName || '').replace(/\s+/g, ' ').trim().slice(0, 120);
    if (!name || !entry || 'showsNoName' in entry) return cfg;

    const shown = entry.maxName ? shortenName(name, entry.maxName) : name;
    const initials = initialsOf(name);
    const fill = (template: string) =>
      template
        .split('{initials}')
        .join(initials)
        .split('{initial}')
        .join(Array.from(initials)[0] ?? '')
        .split('{name}')
        .join(shown);

    if (entry.text && widgetType === 'EXTERNAL_HTML') {
      const text = { ...(cfg.textOverrides as Record<string, string>) };
      for (const [field, template] of Object.entries(entry.text)) {
        // As typed: the board writes it with textContent, so it is never markup.
        text[field] = fill(template);
      }
      const next: Record<string, any> = { ...cfg, textOverrides: text };
      const small = entry.smaller;
      if (small && widthOf(name) > small.over) {
        const styles = {
          ...(cfg.textStyles as Record<string, Record<string, unknown>>),
        };
        for (const field of small.fields)
          styles[field] = { ...styles[field], fontSize: small.fontSize };
        next.textStyles = styles;
      }
      return next;
    }
    if (entry.native && widgetType === entry.native.widgetType) {
      const next = { ...cfg };
      for (const [key, template] of Object.entries(entry.native.config))
        next[key] = fill(template);
      return next;
    }
    return cfg;
  } catch {
    return cfg;
  }
}
