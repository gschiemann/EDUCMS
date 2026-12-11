/**
 * brand-identity — the rebrand rule.
 *
 * Owner, before a demo: "when I update the branding it does give me the new
 * logo but it doesn't try to apply the new name and tagline". A brand is a
 * name, a tagline, initials and a logo as well as colours, and a SECOND brand
 * must replace what the first one stamped — but never text typed by hand.
 */
import {
  BOARD_INITIALS_FIELDS,
  BOARD_LOGO_SLOTS,
  BOARD_MONOGRAM_FIELDS,
  BOARD_NAME_FIELDS,
  BOARD_TAGLINE_FIELDS,
  BrandLike,
  appendStampedBrand,
  brandKitAsBrand,
  brandKitSnapshot,
  deriveInitials,
  duplicateBrandKit,
  previousBrands,
  replaceBrandKit,
  sameBrandKit,
  identityFromBrand,
  isBrandOwned,
  isPlaceholder,
  patchTemplateBackground,
  patchZoneIdentity,
  patchZoneStyle,
  rolesWithHistory,
  styleFromBrand,
} from './brand-identity';

const OLD: BrandLike = {
  displayName: 'Westridge High School',
  tagline: 'Home of the Wildcats',
  logoUrl: 'https://cdn.example/old-logo.png',
  palette: {
    primary: '#112233',
    accent: '#445566',
    ink: '#0a0a0a',
    surface: '#fafafa',
  },
  fontHeading: 'Oswald',
  fontBody: 'Inter',
};
const NEW: BrandLike = {
  displayName: 'Buena Park Academy',
  tagline: 'Learning without limits',
  logoUrl: 'https://cdn.example/new-logo.png',
  palette: {
    primary: '#aa0000',
    accent: '#00aa00',
    ink: '#222222',
    surface: '#ffffee',
  },
  fontHeading: 'Montserrat',
  fontBody: 'Lato',
};

describe('deriveInitials / identityFromBrand', () => {
  it('first letter of up to three words, skipping stop words, uppercase', () => {
    expect(deriveInitials('Buena Park High School')).toBe('BPH');
    expect(deriveInitials('The Academy of Arts')).toBe('AA');
    expect(deriveInitials('north-east/central_campus')).toBe('NEC');
    expect(deriveInitials('')).toBe('');
    expect(deriveInitials(null)).toBe('');
  });

  it('only reports values the brand actually has', () => {
    expect(
      identityFromBrand({ displayName: '  ', tagline: null, logoUrl: '' }),
    ).toEqual({
      name: null,
      tagline: null,
      initials: null,
      monogram: null,
      logoUrl: null,
      // A whitespace-only name was cleared; a null tagline was never set.
      nameCleared: true,
      taglineCleared: false,
    });
    expect(identityFromBrand(NEW)).toEqual({
      name: 'Buena Park Academy',
      tagline: 'Learning without limits',
      initials: 'BPA',
      monogram: 'B',
      logoUrl: 'https://cdn.example/new-logo.png',
      nameCleared: false,
      taglineCleared: false,
    });
  });

  it('isBrandOwned: blank, or the previous brand case-insensitively; override always', () => {
    expect(isBrandOwned(undefined, [], 'fill-blanks')).toBe(true);
    expect(isBrandOwned('  ', [], 'fill-blanks')).toBe(true);
    expect(
      isBrandOwned(
        'WESTRIDGE HIGH SCHOOL',
        ['Westridge High School'],
        'fill-blanks',
      ),
    ).toBe(true);
    expect(
      isBrandOwned('Our own words', ['Westridge High School'], 'fill-blanks'),
    ).toBe(false);
    expect(
      isBrandOwned('Our own words', ['Westridge High School'], 'override'),
    ).toBe(true);
  });
});

describe('patchZoneIdentity — EXTERNAL_HTML boards', () => {
  const board = (cfg: Record<string, unknown> = {}) => ({
    widgetType: 'EXTERNAL_HTML',
    cfg,
  });

  it('the first brand fills every name / tagline / initials / logo field', () => {
    const r = patchZoneIdentity(board(), NEW, null, 'fill-blanks');
    const text = r.cfg.textOverrides as Record<string, string>;
    for (const k of BOARD_NAME_FIELDS)
      expect(text[k]).toBe('Buena Park Academy');
    for (const k of BOARD_TAGLINE_FIELDS)
      expect(text[k]).toBe('Learning without limits');
    expect(text['school.initials']).toBe('BPA');
    expect(text['brand.initials']).toBe('BPA');
    expect(text['brand.mark']).toBe('BPA');
    expect(text['brand.monogram']).toBe('B');
    const img = r.cfg.imageOverrides as Record<string, string>;
    for (const k of BOARD_LOGO_SLOTS)
      expect(img[k]).toBe('https://cdn.example/new-logo.png');
    expect(r.changed.sort()).toEqual(['initials', 'logo', 'name', 'tagline']);
  });

  it('a rebrand replaces what the previous brand stamped (name, tagline, initials, logo)', () => {
    const first = patchZoneIdentity(
      board({ title: 'kept' }),
      OLD,
      null,
      'fill-blanks',
    ).cfg;
    const r = patchZoneIdentity(board(first), NEW, OLD, 'fill-blanks');
    const text = r.cfg.textOverrides as Record<string, string>;
    expect(text['brand.name']).toBe('Buena Park Academy');
    expect(text['brand.tagline']).toBe('Learning without limits');
    expect(text['school.initials']).toBe('BPA');
    expect(text['brand.monogram']).toBe('B');
    expect((r.cfg.imageOverrides as Record<string, string>)['brand.logo']).toBe(
      'https://cdn.example/new-logo.png',
    );
    expect(r.cfg.title).toBe('kept');
  });

  it('recognises the old logo held as a one-item list', () => {
    const r = patchZoneIdentity(
      board({
        imageOverrides: { 'brand.logo': ['https://cdn.example/old-logo.png'] },
      }),
      NEW,
      OLD,
      'fill-blanks',
    );
    expect(
      (r.cfg.imageOverrides as Record<string, unknown>)['brand.logo'],
    ).toBe('https://cdn.example/new-logo.png');
  });

  it('a hand-typed name and a rotating photo list survive fill-blanks, and are replaced in override', () => {
    const cfg = {
      textOverrides: {
        'brand.name': 'Our Cafe',
        'brand.tagline': 'Home of the Wildcats',
        'menu.item1': 'Tacos',
      },
      imageOverrides: {
        'brand.logo': [
          'https://cdn.example/a.png',
          'https://cdn.example/b.png',
        ],
      },
    };
    const kept = patchZoneIdentity(board(cfg), NEW, OLD, 'fill-blanks').cfg;
    const t = kept.textOverrides as Record<string, string>;
    expect(t['brand.name']).toBe('Our Cafe');
    expect(t['brand.tagline']).toBe('Learning without limits'); // was the old brand's → brand-owned
    expect(t['menu.item1']).toBe('Tacos');
    expect(
      (kept.imageOverrides as Record<string, unknown>)['brand.logo'],
    ).toEqual(['https://cdn.example/a.png', 'https://cdn.example/b.png']);

    const forced = patchZoneIdentity(board(cfg), NEW, OLD, 'override').cfg;
    expect((forced.textOverrides as Record<string, string>)['brand.name']).toBe(
      'Buena Park Academy',
    );
    expect((forced.textOverrides as Record<string, string>)['menu.item1']).toBe(
      'Tacos',
    );
    expect(
      (forced.imageOverrides as Record<string, unknown>)['brand.logo'],
    ).toBe('https://cdn.example/new-logo.png');
  });

  it('no previous brand: blanks only — existing text is never replaced', () => {
    const r = patchZoneIdentity(
      board({ textOverrides: { 'brand.name': 'Westridge High School' } }),
      NEW,
      null,
      'fill-blanks',
    );
    expect((r.cfg.textOverrides as Record<string, string>)['brand.name']).toBe(
      'Westridge High School',
    );
    expect((r.cfg.textOverrides as Record<string, string>)['school.name']).toBe(
      'Buena Park Academy',
    );
  });

  it('a brand with no name / tagline / logo never blanks existing content', () => {
    const cfg = {
      textOverrides: { 'brand.name': 'Westridge High School' },
      imageOverrides: { 'brand.logo': 'x.png' },
    };
    const r = patchZoneIdentity(
      board(cfg),
      { displayName: null, tagline: null, logoUrl: null },
      OLD,
      'override',
    );
    expect(r.cfg).toEqual(cfg);
    expect(r.changed).toEqual([]);
  });

  it('never touches the mixed-meaning keys', () => {
    const cfg = {
      textOverrides: {
        'brand.tag': 'EST 1952',
        'school.sub': 'Go cats',
        'brand.promise': 'p',
        'brand.descriptor': 'd',
        'school.systemName': 's',
      },
    };
    const r = patchZoneIdentity(board(cfg), NEW, OLD, 'override');
    const t = r.cfg.textOverrides as Record<string, string>;
    expect(t['brand.tag']).toBe('EST 1952');
    expect(t['school.sub']).toBe('Go cats');
    expect(t['brand.promise']).toBe('p');
    expect(t['brand.descriptor']).toBe('d');
    expect(t['school.systemName']).toBe('s');
  });

  it('does not mutate its input', () => {
    const cfg = { textOverrides: { 'brand.name': '' } };
    patchZoneIdentity(board(cfg), NEW, null, 'fill-blanks');
    expect(cfg).toEqual({ textOverrides: { 'brand.name': '' } });
  });
});

describe('patchZoneIdentity — React widgets', () => {
  it('LOGO gets the logo, name and tagline; initials only where the key exists', () => {
    const r = patchZoneIdentity(
      { widgetType: 'LOGO', cfg: { theme: 'scorebug' } },
      NEW,
      null,
      'fill-blanks',
    );
    expect(r.cfg).toMatchObject({
      logoUrl: 'https://cdn.example/new-logo.png',
      assetUrl: 'https://cdn.example/new-logo.png',
      schoolName: 'Buena Park Academy',
      tagline: 'Learning without limits',
    });
    expect('initials' in r.cfg).toBe(false);
    const withInitials = patchZoneIdentity(
      { widgetType: 'LOGO', cfg: { initials: 'WHS' } },
      NEW,
      OLD,
      'fill-blanks',
    );
    expect(withInitials.cfg.initials).toBe('BPA');
  });

  it('HS_* stores the name uppercased; a rebrand recognises the uppercased old name', () => {
    const first = patchZoneIdentity(
      { widgetType: 'HS_VARSITY', cfg: {} },
      OLD,
      null,
      'fill-blanks',
    ).cfg;
    expect(first).toMatchObject({
      schoolName: 'WESTRIDGE HIGH SCHOOL',
      schoolInitials: 'WHS',
    });
    const r = patchZoneIdentity(
      { widgetType: 'HS_VARSITY', cfg: first },
      NEW,
      OLD,
      'fill-blanks',
    );
    expect(r.cfg).toMatchObject({
      schoolName: 'BUENA PARK ACADEMY',
      schoolInitials: 'BPA',
    });
  });

  it("other widgets: only when the config carries schoolName (a person's initials / a sponsor tagline stay)", () => {
    const staff = patchZoneIdentity(
      { widgetType: 'STAFF_SPOTLIGHT', cfg: { initials: 'JD' } },
      NEW,
      OLD,
      'override',
    );
    expect(staff.cfg).toEqual({ initials: 'JD' });
    const sponsor = patchZoneIdentity(
      { widgetType: 'SPONSOR_BANNER', cfg: { tagline: '' } },
      NEW,
      null,
      'fill-blanks',
    );
    expect(sponsor.cfg).toEqual({ tagline: '' });
    const themed = patchZoneIdentity(
      {
        widgetType: 'CLOCK',
        cfg: {
          schoolName: 'Westridge High School',
          initials: 'WHS',
          tagline: 'Home of the Wildcats',
        },
      },
      NEW,
      OLD,
      'fill-blanks',
    );
    expect(themed.cfg).toEqual({
      schoolName: 'Buena Park Academy',
      initials: 'BPA',
      tagline: 'Learning without limits',
    });
    const clock = patchZoneIdentity(
      { widgetType: 'CLOCK', cfg: {} },
      NEW,
      null,
      'fill-blanks',
    );
    expect(clock.cfg).toEqual({});
  });
});

describe('patchZoneStyle — colours, fonts, board tokens', () => {
  const nextStyle = styleFromBrand(NEW, true);

  it('no previous brand: exactly the old fill-blanks behaviour', () => {
    const blank = patchZoneStyle(
      { widgetType: 'TEXT', cfg: {} },
      nextStyle,
      null,
      'fill-blanks',
    );
    expect(blank.cfg).toEqual({
      color: '#222222',
      fontFamily: 'Montserrat',
      accentColor: '#00aa00',
    });
    const custom = patchZoneStyle(
      { widgetType: 'TEXT', cfg: { color: '#0a0a0a', fontFamily: 'Oswald' } },
      nextStyle,
      null,
      'fill-blanks',
    );
    expect(custom.cfg).toMatchObject({
      color: '#0a0a0a',
      fontFamily: 'Oswald',
    });
    const definedBrand = patchZoneStyle(
      { widgetType: 'EXTERNAL_HTML', cfg: { brand: { primary: '#112233' } } },
      nextStyle,
      null,
      'fill-blanks',
    );
    expect(definedBrand.cfg.brand).toEqual({ primary: '#112233' });
  });

  it("a rebrand replaces the previous brand's colours and fonts, keeps a hand-picked one", () => {
    const r = patchZoneStyle(
      {
        widgetType: 'TEXT',
        cfg: { color: '#0A0A0A', fontFamily: 'Oswald', accentColor: '#ff00ff' },
      },
      nextStyle,
      OLD,
      'fill-blanks',
    );
    expect(r.cfg).toEqual({
      color: '#222222',
      fontFamily: 'Montserrat',
      accentColor: '#ff00ff',
    });
    expect(r.changed).toBe(true);
  });

  it('a board token map the previous brand stamped is replaced whole; a hand-edited key stays', () => {
    const prevTokens = styleFromBrand(OLD, false).tokens;
    const whole = patchZoneStyle(
      { widgetType: 'EXTERNAL_HTML', cfg: { brand: { ...prevTokens } } },
      nextStyle,
      OLD,
      'fill-blanks',
    );
    expect(whole.cfg.brand).toEqual(nextStyle.tokens);
    const mixed = patchZoneStyle(
      {
        widgetType: 'EXTERNAL_HTML',
        cfg: { brand: { ...prevTokens, text: '#ffffff' } },
      },
      nextStyle,
      OLD,
      'fill-blanks',
    );
    expect(mixed.cfg.brand).toMatchObject({
      primary: '#aa0000',
      accent: '#00aa00',
      text: '#ffffff',
      fontDisplay: 'Montserrat',
    });
    // The editor's shape (fontBody falls back to the heading font) is recognised too.
    const editor = patchZoneStyle(
      {
        widgetType: 'EXTERNAL_HTML',
        cfg: {
          brand: {
            primary: '#112233',
            accent: '#445566',
            fontDisplay: 'Oswald',
            fontBody: 'Oswald',
          },
        },
      },
      nextStyle,
      { ...OLD, fontBody: null },
      'fill-blanks',
    );
    expect(editor.cfg.brand).toEqual(nextStyle.tokens);
  });

  it('idempotent: applying the same brand twice changes nothing', () => {
    const once = patchZoneStyle(
      { widgetType: 'EXTERNAL_HTML', cfg: {} },
      nextStyle,
      null,
      'fill-blanks',
    ).cfg;
    const twice = patchZoneStyle(
      { widgetType: 'EXTERNAL_HTML', cfg: once },
      nextStyle,
      NEW,
      'fill-blanks',
    );
    expect(twice.changed).toBe(false);
    const named = patchZoneIdentity(
      {
        widgetType: 'EXTERNAL_HTML',
        cfg: patchZoneIdentity(
          { widgetType: 'EXTERNAL_HTML', cfg: {} },
          NEW,
          null,
          'fill-blanks',
        ).cfg,
      },
      NEW,
      NEW,
      'fill-blanks',
    );
    expect(named.changed).toEqual([]);
  });
});

describe('patchTemplateBackground', () => {
  const nextStyle = styleFromBrand(NEW, true);
  const newBg = {
    bgColor: '#aa0000',
    bgGradient: 'linear-gradient(135deg, #aa0000 0%, #00aa00 100%)',
  };

  it('no background → the brand; a designed background stays without a previous brand', () => {
    expect(
      patchTemplateBackground(
        { bgColor: null, bgGradient: null, bgImage: null },
        nextStyle,
        null,
        'fill-blanks',
      ),
    ).toEqual(newBg);
    expect(
      patchTemplateBackground(
        { bgColor: '#fafafa', bgGradient: null, bgImage: null },
        nextStyle,
        null,
        'fill-blanks',
      ),
    ).toEqual({});
  });

  it("the previous brand's gradient or surface is replaced; a photo or a custom colour is not", () => {
    expect(
      patchTemplateBackground(
        {
          bgColor: '#112233',
          bgGradient: 'linear-gradient(135deg, #112233 0%, #445566 100%)',
          bgImage: null,
        },
        nextStyle,
        OLD,
        'fill-blanks',
      ),
    ).toEqual(newBg);
    expect(
      patchTemplateBackground(
        { bgColor: '#fafafa', bgGradient: null, bgImage: null },
        nextStyle,
        OLD,
        'fill-blanks',
      ),
    ).toEqual(newBg);
    expect(
      patchTemplateBackground(
        { bgColor: '#fafafa', bgGradient: null, bgImage: 'photo.jpg' },
        nextStyle,
        OLD,
        'fill-blanks',
      ),
    ).toEqual({});
    expect(
      patchTemplateBackground(
        { bgColor: '#123456', bgGradient: null, bgImage: null },
        nextStyle,
        OLD,
        'fill-blanks',
      ),
    ).toEqual({});
    expect(
      patchTemplateBackground(
        { bgColor: '#123456', bgGradient: null, bgImage: null },
        nextStyle,
        OLD,
        'override',
      ),
    ).toEqual(newBg);
  });
});

describe('brandKitSnapshot / brandKitAsBrand', () => {
  it('the snapshot carries the tagline so the next rebrand can recognise it', () => {
    const snap = brandKitSnapshot(
      { ...NEW, scrapedAt: new Date('2026-01-01T00:00:00Z') },
      new Date('2026-11-23T00:00:00Z'),
    );
    expect(snap).toMatchObject({
      displayName: 'Buena Park Academy',
      tagline: 'Learning without limits',
      logoUrl: 'https://cdn.example/new-logo.png',
      fontHeading: 'Montserrat',
      scrapedAt: '2026-01-01T00:00:00.000Z',
      inheritedAt: '2026-11-23T00:00:00.000Z',
      inheritedFrom: 'tenant-branding',
    });
    expect(brandKitAsBrand(snap)).toBe(snap);
    expect(brandKitAsBrand(JSON.stringify(snap))).toMatchObject({
      tagline: 'Learning without limits',
    });
    expect(brandKitAsBrand(null)).toBeNull();
    expect(brandKitAsBrand([])).toBeNull();
    expect(brandKitAsBrand('not json')).toBeNull();
  });
});

// ── Parity with the web editor ───────────────────────────────────────
// apps/web/src/components/template-builder/__tests__/brand-kit-actions.test.ts
// pins the SAME lists and initials table. A rebrand recognises what the
// editor's "Brand this template" stamped only if both sides agree.
describe('parity with the web editor (brand-kit-actions.ts)', () => {
  const PINNED = {
    BOARD_NAME_FIELDS: ['brand.name', 'school.name', 'brand.restaurant'],
    BOARD_TAGLINE_FIELDS: ['brand.tagline', 'school.motto'],
    BOARD_INITIALS_FIELDS: ['school.initials', 'brand.initials', 'brand.mark'],
    BOARD_MONOGRAM_FIELDS: ['brand.monogram'],
    BOARD_LOGO_SLOTS: ['brand.logo', 'school.logo'],
  };
  const INITIALS: Array<[string, string]> = [
    ['Lincoln High School', 'LHS'],
    ['The Academy of Arts', 'AA'],
    ['Buena Park High School', 'BPH'],
    ['north-west elementary', 'NWE'],
    ['St. Mary_Catholic/School', 'SMC'],
    ['A School for the Arts', 'SA'],
    ['Lincoln & Sons', 'L&S'],
    ['   ', ''],
    ['', ''],
  ];

  it('pins the board field lists', () => {
    expect([...BOARD_NAME_FIELDS]).toEqual(PINNED.BOARD_NAME_FIELDS);
    expect([...BOARD_TAGLINE_FIELDS]).toEqual(PINNED.BOARD_TAGLINE_FIELDS);
    expect([...BOARD_INITIALS_FIELDS]).toEqual(PINNED.BOARD_INITIALS_FIELDS);
    expect([...BOARD_MONOGRAM_FIELDS]).toEqual(PINNED.BOARD_MONOGRAM_FIELDS);
    expect([...BOARD_LOGO_SLOTS]).toEqual(PINNED.BOARD_LOGO_SLOTS);
  });

  it.each(INITIALS)('initials of %j are %j', (name, want) => {
    expect(deriveInitials(name)).toBe(want);
    const id = identityFromBrand({ displayName: name });
    expect(id.initials).toBe(want || null);
    expect(id.monogram).toBe(want ? want[0] : null);
  });

  it('the web file declares the same lists and the same skip words', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const fs = require('fs') as typeof import('fs');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const path = require('path') as typeof import('path');
    const webFile = path.resolve(
      __dirname,
      '../../../web/src/components/template-builder/brand-kit-actions.ts',
    );
    const web = fs.readFileSync(webFile, 'utf8');
    const own = fs.readFileSync(
      path.resolve(__dirname, 'brand-identity.ts'),
      'utf8',
    );
    const lists = (src: string): Record<string, string[]> => {
      const out: Record<string, string[]> = {};
      const re = /export const (BOARD_[A-Z_]+)\s*=\s*\[([^\]]*)\]/g;
      let m: RegExpExecArray | null;
      while ((m = re.exec(src))) {
        out[m[1]] = Array.from(m[2].matchAll(/'([^']+)'/g), (x) => x[1]);
      }
      return out;
    };
    const skipWords = (src: string) =>
      /\/\^\(([a-z|]+)\)\$\/i/.exec(src)?.[1] ?? null;
    expect(lists(web)).toEqual(PINNED);
    expect(lists(own)).toEqual(PINNED);
    expect(skipWords(web)).toBe('the|of|at|and|for|in|a|an');
    expect(skipWords(own)).toBe(skipWords(web));
  });
});

describe('patchZoneIdentity — schoolInitials on a widget that carries schoolName (web parity)', () => {
  it('fills schoolInitials only where the key exists', () => {
    const r = patchZoneIdentity(
      {
        widgetType: 'THEME_CREST',
        cfg: { schoolName: '', schoolInitials: '' },
      },
      { displayName: 'Lincoln High School' },
      null,
      'fill-blanks',
    );
    expect(r.cfg).toEqual({
      schoolName: 'Lincoln High School',
      schoolInitials: 'LHS',
    });
    const none = patchZoneIdentity(
      { widgetType: 'THEME_CREST', cfg: { schoolName: '' } },
      { displayName: 'Lincoln High School' },
      null,
      'fill-blanks',
    );
    expect(none.cfg).toEqual({ schoolName: 'Lincoln High School' });
  });
});

describe('blank style keys (behaviour pinned)', () => {
  it("an empty-string color / fontFamily / accentColor counts as blank and is filled (master tested '=== undefined')", () => {
    const r = patchZoneStyle(
      {
        widgetType: 'TEXT',
        cfg: { color: '', fontFamily: '  ', accentColor: '' },
      },
      styleFromBrand(NEW, true),
      null,
      'fill-blanks',
    );
    expect(r.cfg).toEqual({
      color: '#222222',
      fontFamily: 'Montserrat',
      accentColor: '#00aa00',
    });
  });
});

describe('brand history (Template.brandKit.stamped)', () => {
  const snapA = brandKitSnapshot(OLD);
  const snapB = brandKitSnapshot(NEW);

  it('appendStampedBrand keeps the snapshot and adds the brand once', () => {
    const once = appendStampedBrand(snapA, NEW)!;
    expect(once).toMatchObject({ displayName: 'Westridge High School' });
    expect(previousBrands(once).map((b) => b.displayName)).toEqual([
      'Westridge High School',
      'Buena Park Academy',
    ]);
    expect(sameBrandKit(appendStampedBrand(once, NEW), once)).toBe(true);
    // The snapshot's own brand is never duplicated into the history.
    expect(sameBrandKit(appendStampedBrand(snapA, OLD), snapA)).toBe(true);
    // No kit at all: a history-only kit (no palette, so nothing reads it as a brand).
    const bare = appendStampedBrand(null, NEW)!;
    expect(Object.keys(bare)).toEqual(['stamped']);
  });

  it('replaceBrandKit carries the replaced snapshot and its history, capped', () => {
    const after = replaceBrandKit(
      snapB,
      appendStampedBrand(snapA, {
        displayName: 'Interim Name',
      }),
    );
    expect(previousBrands(after).map((b) => b.displayName)).toEqual([
      'Buena Park Academy',
      'Interim Name',
      'Westridge High School',
    ]);
    let kit: Record<string, unknown> | null = snapA;
    for (let i = 0; i < 12; i++)
      kit = appendStampedBrand(kit, { displayName: `Brand ${i}` });
    expect((kit!.stamped as unknown[]).length).toBe(6);
  });

  it('sameBrandKit ignores key order (jsonb) and the inheritedAt timestamp', () => {
    const reordered = JSON.parse(
      JSON.stringify(Object.fromEntries(Object.entries(snapB).reverse())),
    );
    expect(
      sameBrandKit(reordered, {
        ...snapB,
        inheritedAt: '2020-01-01T00:00:00Z',
      }),
    ).toBe(true);
    expect(sameBrandKit(snapA, snapB)).toBe(false);
  });

  it('a duplicate of an organisation-brand template takes the CURRENT snapshot, keeping the old one as history', () => {
    const dup = duplicateBrandKit(snapA, snapB)!;
    expect(dup.displayName).toBe('Buena Park Academy');
    expect(previousBrands(dup).map((b) => b.displayName)).toContain(
      'Westridge High School',
    );
    // A per-template kit stays; the organisation brand joins its history.
    const own = { ...OLD, sourceUrl: 'https://sponsor.example' };
    const kept = duplicateBrandKit(own, snapB)!;
    expect(kept.displayName).toBe('Westridge High School');
    expect(previousBrands(kept).map((b) => b.displayName)).toContain(
      'Buena Park Academy',
    );
    // No organisation brand: the source's kit as it is.
    expect(duplicateBrandKit(own, null)).toEqual(own);
    expect(duplicateBrandKit(null, null)).toBeNull();
  });

  it('a rebrand recognises values from any brand in the history', () => {
    const third: BrandLike = { displayName: 'Third Brand', tagline: 'Third' };
    const prev = previousBrands(appendStampedBrand(snapA, NEW));
    const r = patchZoneIdentity(
      {
        widgetType: 'EXTERNAL_HTML',
        cfg: {
          textOverrides: {
            'brand.name': 'Buena Park Academy',
            'school.name': 'Westridge High School',
            'brand.tagline': 'Hand typed',
          },
        },
      },
      third,
      prev,
      'fill-blanks',
    );
    expect(r.cfg.textOverrides).toMatchObject({
      'brand.name': 'Third Brand',
      'school.name': 'Third Brand',
      'brand.tagline': 'Hand typed',
    });
  });
});

// ── A value nobody typed: the renderer's own placeholder (2026-11-23) ──
// The gap #347's round-2 review named: in fill-blanks, a themed widget's
// schoolName / tagline / initials still showing the preset's sample text is
// neither blank nor a previous brand, so it was never replaced. The registry
// (@cms/api-types brand-identity-keys.ts) names each renderer's placeholders.
describe('patchZoneIdentity — a renderer placeholder is brand-owned', () => {
  const LINCOLN: BrandLike = {
    displayName: 'Lincoln Academy',
    tagline: 'Learning for life',
    logoUrl: 'https://cdn.example/lincoln.png',
  };
  const apply = (
    widgetType: string,
    cfg: Record<string, unknown>,
    brand: BrandLike = LINCOLN,
    previous: BrandLike | null = null,
    mode: 'fill-blanks' | 'override' = 'fill-blanks',
  ) => patchZoneIdentity({ widgetType, cfg }, brand, previous, mode);

  it("HS_VARSITY's own sample name and initials become the organisation's (no previous brand)", () => {
    const r = apply('HS_VARSITY', {
      schoolName: 'WESTRIDGE WILDCATS',
      schoolInitials: 'WHS',
    });
    expect(r.cfg).toEqual({
      schoolName: 'LINCOLN ACADEMY',
      schoolInitials: 'LA',
    });
    expect(r.changed.sort()).toEqual(['initials', 'name']);
  });

  it('matches an innerText capture: newlines, runs of spaces, NBSP, any case', () => {
    expect(
      apply('HS_VARSITY', { schoolName: 'Westridge   Wildcats\n' }).cfg
        .schoolName,
    ).toBe('LINCOLN ACADEMY');
    expect(
      apply('HS_VARSITY', { schoolName: 'WESTRIDGE WILDCATS' }).cfg.schoolName,
    ).toBe('LINCOLN ACADEMY');
  });

  it("the v2 logo variants' FALLBACK name and tagline, and the office dashboard's name", () => {
    const ops = apply('LOGO', {
      variant: 'logo-ops',
      schoolName: 'ROOSEVELT ACADEMY',
    });
    expect(ops.cfg.schoolName).toBe('Lincoln Academy');
    const glass = apply('LOGO', {
      variant: 'logo-glass',
      tagline: 'EXCELLENCE · HONOR · SERVICE',
    });
    expect(glass.cfg.tagline).toBe('Learning for life');
    const dash = apply('LOGO', {
      theme: 'office-dashboard',
      schoolName: 'Central Administration',
    });
    expect(dash.cfg.schoolName).toBe('Lincoln Academy');
    const dashVariant = apply('LOGO', {
      variant: 'logo-dashboard',
      schoolName: 'CENTRAL ADMINISTRATION',
    });
    expect(dashVariant.cfg.schoolName).toBe('Lincoln Academy');
  });

  it('typed text is kept in fill-blanks — including a placeholder of ANOTHER renderer', () => {
    expect(
      apply('LOGO', {
        variant: 'logo-ops',
        schoolName: 'Roosevelt Academy of Fine Arts',
      }).cfg.schoolName,
    ).toBe('Roosevelt Academy of Fine Arts');
    expect(
      apply('LOGO', { theme: 'high-school-athletics', initials: 'LHS' }).cfg
        .initials,
    ).toBe('LHS');
    expect(
      apply('HS_BROADCAST', { schoolName: 'Roosevelt Academy' }).cfg.schoolName,
    ).toBe('Roosevelt Academy');
    // An unknown LOGO variant has no placeholders: HS_VARSITY's sample is typed text there.
    expect(
      apply('LOGO', {
        variant: 'logo-unknown',
        schoolName: 'WESTRIDGE WILDCATS',
      }).cfg.schoolName,
    ).toBe('WESTRIDGE WILDCATS');
    // A variant wins over the theme (WidgetRenderer dispatches the variant).
    expect(
      apply('LOGO', {
        variant: 'logo-neon',
        theme: 'office-dashboard',
        schoolName: 'CENTRAL ADMINISTRATION',
      }).cfg.schoolName,
    ).toBe('CENTRAL ADMINISTRATION');
  });

  it('override still replaces typed values', () => {
    const r = apply(
      'LOGO',
      { variant: 'logo-ops', schoolName: 'Roosevelt Academy of Fine Arts' },
      LINCOLN,
      null,
      'override',
    );
    expect(r.cfg.schoolName).toBe('Lincoln Academy');
  });

  it('absent keys: each renderer gets exactly the keys it reads', () => {
    expect(apply('MS_ARCADE', {}).cfg).toEqual({
      'school.name': 'LINCOLN ACADEMY',
      'school.logoUrl': 'https://cdn.example/lincoln.png',
    });
    expect(apply('MS_ATLAS_PORTRAIT', {}).cfg).toEqual({
      'brand.name': 'LINCOLN ACADEMY',
      'brand.logoUrl': 'https://cdn.example/lincoln.png',
    });
    expect(apply('MS_HOMEROOM', {}).cfg).toEqual({
      'school.name': 'Lincoln Academy',
      'school.logoUrl': 'https://cdn.example/lincoln.png',
    });
    expect(apply('MS_PAPER', {}).cfg).toEqual({
      'masthead.logoUrl': 'https://cdn.example/lincoln.png',
    });
    expect(apply('MS_PLAYLIST', {}).cfg).toEqual({
      'brand.logoUrl': 'https://cdn.example/lincoln.png',
    });
    expect(apply('MS_GREENHOUSE', {}).cfg).toEqual({
      'school.logoUrl': 'https://cdn.example/lincoln.png',
    });
    expect(apply('FITNESS_STADIUM', {}).cfg).toEqual({
      gymLogoUrl: 'https://cdn.example/lincoln.png',
    });
    expect(apply('FITNESS_CORNERMAN', {}).cfg).toEqual({});
    expect(apply('ANIMATED_WELCOME', {}).cfg).toEqual({
      logoUrl: 'https://cdn.example/lincoln.png',
    });
    expect(apply('ANIMATED_HALLWAY_SCHEDULE', {}).cfg).toEqual({
      tagline: 'Learning for life',
    });
    expect(apply('HS_GALLERY', {}).cfg).toEqual({
      schoolName: 'LINCOLN ACADEMY',
    });
    expect(apply('HS_TERMINAL', {}).cfg).toEqual({});
    expect(apply('HS_TRANSIT_PORTRAIT', {}).cfg).toEqual({});
    // Initials: written absent on the athletics crest (it does not derive
    // them from schoolName), not on a plain LOGO.
    expect(apply('LOGO', { theme: 'high-school-athletics' }).cfg.initials).toBe(
      'LA',
    );
    expect(apply('LOGO', { variant: 'logo-athletics' }).cfg.initials).toBe(
      'LA',
    );
    expect(
      apply('LOGO', { theme: 'high-school-athletics', initials: 'HS' }).cfg
        .initials,
    ).toBe('LA');
    expect('initials' in apply('LOGO', {}).cfg).toBe(false);
  });

  it('MS placeholders on the flat key, uppercased where the design is', () => {
    expect(
      apply('MS_ARCADE', { 'school.name': 'WESTRIDGE.MS' }).cfg['school.name'],
    ).toBe('LINCOLN ACADEMY');
    expect(
      apply('MS_FIELDNOTES', { 'school.name': 'Westridge' }).cfg['school.name'],
    ).toBe('Lincoln Academy');
    expect(
      apply('MS_STUDIO', { 'school.name': 'westridge' }).cfg['school.name'],
    ).toBe('LINCOLN ACADEMY');
    expect(
      apply('ANIMATED_HALLWAY_SCHEDULE_PORTRAIT', {
        tagline: 'Every day a new adventure',
      }).cfg.tagline,
    ).toBe('Learning for life');
  });

  it('a nested shadow (old inline edit pick() never read): typed text keeps the flat key; a placeholder does not', () => {
    const typed = apply('MS_ARCADE', { school: { name: 'Typed' } });
    expect(typed.cfg).toEqual({
      school: { name: 'Typed' },
      'school.logoUrl': 'https://cdn.example/lincoln.png',
    });
    expect(typed.changed).toEqual(['logo']);
    const sample = apply('MS_ARCADE', { school: { name: 'WESTRIDGE.MS' } });
    expect(sample.cfg['school.name']).toBe('LINCOLN ACADEMY');
    expect(sample.cfg.school).toEqual({ name: 'WESTRIDGE.MS' });
    // Override writes the flat key regardless.
    expect(
      apply(
        'MS_ARCADE',
        { school: { name: 'Typed' } },
        LINCOLN,
        null,
        'override',
      ).cfg['school.name'],
    ).toBe('LINCOLN ACADEMY');
  });

  it('a brand with no tagline (or logo) writes none, and never blanks a placeholder', () => {
    const r = apply(
      'LOGO',
      { variant: 'logo-glass', tagline: 'Excellence · Honor · Service' },
      { displayName: 'Lincoln Academy' },
    );
    expect(r.cfg.tagline).toBe('Excellence · Honor · Service');
    expect(r.cfg.schoolName).toBe('Lincoln Academy');
    expect('logoUrl' in r.cfg).toBe(false);
    expect(
      apply('ANIMATED_HALLWAY_SCHEDULE', {}, { displayName: 'X' }).cfg,
    ).toEqual({});
  });

  it('a second apply with the same brand writes nothing', () => {
    for (const [type, cfg] of [
      [
        'HS_VARSITY',
        { schoolName: 'WESTRIDGE WILDCATS', schoolInitials: 'WHS' },
      ],
      ['MS_ARCADE', {}],
      ['LOGO', { variant: 'logo-ops', schoolName: 'Roosevelt Academy' }],
      ['FITNESS_STADIUM', {}],
    ] as Array<[string, Record<string, unknown>]>) {
      const first = apply(type, cfg);
      expect(first.changed.length).toBeGreaterThan(0);
      const second = apply(type, first.cfg, LINCOLN, LINCOLN);
      expect(second.changed).toEqual([]);
      expect(second.cfg).toEqual(first.cfg);
    }
  });

  it('a rebrand still replaces the previous brand on registry keys (rule b unchanged)', () => {
    const first = apply('MS_ARCADE', {}).cfg;
    const r = apply('MS_ARCADE', first, NEW, LINCOLN);
    expect(r.cfg).toEqual({
      'school.name': 'BUENA PARK ACADEMY',
      'school.logoUrl': 'https://cdn.example/new-logo.png',
    });
  });

  it('isPlaceholder: one-item lists, normalisation, and nothing for an empty list', () => {
    expect(isPlaceholder(['  WHS '], ['WHS'])).toBe(true);
    expect(isPlaceholder(['WHS', 'X'], ['WHS'])).toBe(false);
    expect(isPlaceholder('whs', [])).toBe(false);
    expect(isPlaceholder('', ['WHS'])).toBe(false);
    expect(isPlaceholder(42, ['42'])).toBe(false);
  });
});

// ── A GENERIC placeholder is nobody's only before a brand named the role ──
// #347 round-3 review: 'WILDCATS', 'WHS', 'HS' and 'CENTRAL ADMINISTRATION'
// are words a tenant types as their own (a mascot wordmark, a real school
// abbreviation, a district office). Once a brand has named the template,
// clone and apply have written that brand over the placeholder, so the same
// word back in the key was typed: fill-blanks keeps it. With no brand
// history the word can still be the click-blur capture of the sample, so it
// is still replaced. Override replaces it either way.
describe('patchZoneIdentity — a generic placeholder needs a template with no brand history', () => {
  const LINCOLN_HS: BrandLike = { displayName: 'Lincoln High School' };
  const WILSON: BrandLike = { displayName: 'Wilson High' };
  const run = (
    widgetType: string,
    cfg: Record<string, unknown>,
    brand: BrandLike,
    previous: BrandLike | null,
    mode: 'fill-blanks' | 'override' = 'fill-blanks',
    history?: BrandLike[],
  ) =>
    patchZoneIdentity({ widgetType, cfg }, brand, previous, mode, {
      history,
    });

  it("typed 'WILDCATS', 'Central Administration', 'WHS' and 'HS' survive fill-blanks on a template a brand has named", () => {
    // The reviewer's reproductions, each with the template's own previous brand.
    const portrait = run(
      'HS_VARSITY_PORTRAIT',
      { schoolName: 'WILDCATS', schoolInitials: 'LHS' },
      LINCOLN_HS,
      LINCOLN_HS,
    );
    expect(portrait.cfg).toEqual({
      schoolName: 'WILDCATS',
      schoolInitials: 'LHS',
    });
    expect(portrait.changed).toEqual([]);
    expect(
      run(
        'LOGO',
        { theme: 'office-dashboard', schoolName: 'Central Administration' },
        LINCOLN_HS,
        LINCOLN_HS,
      ).cfg.schoolName,
    ).toBe('Central Administration');
    expect(
      run('HS_VARSITY', { schoolInitials: 'WHS' }, WILSON, WILSON).cfg
        .schoolInitials,
    ).toBe('WHS');
    expect(
      run(
        'LOGO',
        { variant: 'logo-athletics', initials: 'HS' },
        LINCOLN_HS,
        LINCOLN_HS,
      ).cfg.initials,
    ).toBe('HS');
    // A rebrand (a different previous brand with a name) keeps them too.
    expect(
      run('HS_VARSITY_PORTRAIT', { schoolName: 'Wildcats' }, NEW, OLD).cfg
        .schoolName,
    ).toBe('Wildcats');
  });

  it('the same words on a template with no brand history are still replaced', () => {
    expect(
      run(
        'HS_VARSITY_PORTRAIT',
        { schoolName: 'WILDCATS', schoolInitials: 'WHS' },
        LINCOLN_HS,
        null,
      ).cfg,
    ).toEqual({ schoolName: 'LINCOLN HIGH SCHOOL', schoolInitials: 'LHS' });
    expect(
      run(
        'LOGO',
        { theme: 'office-dashboard', schoolName: 'Central Administration' },
        LINCOLN_HS,
        null,
      ).cfg.schoolName,
    ).toBe('Lincoln High School');
    expect(
      run('HS_VARSITY', { schoolInitials: 'WHS' }, WILSON, null).cfg
        .schoolInitials,
    ).toBe('WH');
    expect(
      run(
        'LOGO',
        { variant: 'logo-athletics', initials: 'HS' },
        LINCOLN_HS,
        null,
      ).cfg.initials,
    ).toBe('LHS');
  });

  it('a previous brand with no name does not count: it never named the role', () => {
    const logoOnly: BrandLike = {
      logoUrl: 'https://cdn.example/old-logo.png',
      palette: { primary: '#112233' },
    };
    expect(
      run(
        'HS_VARSITY_PORTRAIT',
        { schoolName: 'WILDCATS', schoolInitials: 'WHS' },
        LINCOLN_HS,
        logoOnly,
      ).cfg,
    ).toEqual({ schoolName: 'LINCOLN HIGH SCHOOL', schoolInitials: 'LHS' });
  });

  it('override replaces them whatever the history', () => {
    expect(
      run(
        'HS_VARSITY_PORTRAIT',
        { schoolName: 'WILDCATS', schoolInitials: 'WHS' },
        WILSON,
        LINCOLN_HS,
        'override',
      ).cfg,
    ).toEqual({ schoolName: 'WILSON HIGH', schoolInitials: 'WH' });
    expect(
      run(
        'LOGO',
        { theme: 'office-dashboard', schoolName: 'Central Administration' },
        WILSON,
        LINCOLN_HS,
        'override',
      ).cfg.schoolName,
    ).toBe('Wilson High');
  });

  it('a sample ORGANISATION (not generic) still matches on a named template', () => {
    expect(
      run('HS_VARSITY', { schoolName: 'WESTRIDGE WILDCATS' }, NEW, OLD).cfg
        .schoolName,
    ).toBe('BUENA PARK ACADEMY');
    expect(
      run(
        'LOGO',
        { variant: 'logo-ops', schoolName: 'Roosevelt Academy' },
        NEW,
        OLD,
      ).cfg.schoolName,
    ).toBe('Buena Park Academy');
  });

  it('replaced once, typed back by hand: the next apply keeps it', () => {
    const first = run(
      'HS_VARSITY',
      { schoolInitials: 'WHS' },
      LINCOLN_HS,
      null,
    ).cfg;
    expect(first.schoolInitials).toBe('LHS');
    const typedBack = { ...first, schoolInitials: 'WHS' };
    expect(
      run('HS_VARSITY', typedBack, LINCOLN_HS, LINCOLN_HS).cfg.schoolInitials,
    ).toBe('WHS');
  });

  it('opts.history (the duplicate path) blocks generic matching without making its values replaceable', () => {
    // previous = null, history names the role: the generic word stays...
    const kept = run(
      'HS_VARSITY_PORTRAIT',
      { schoolName: 'WILDCATS', schoolInitials: 'WHS' },
      NEW,
      null,
      'fill-blanks',
      [OLD],
    );
    expect(kept.cfg).toEqual({ schoolName: 'WILDCATS', schoolInitials: 'WHS' });
    // ...a history brand's own value is NOT brand-owned (that is `previous`)...
    expect(
      run(
        'HS_VARSITY',
        { schoolName: 'WESTRIDGE HIGH SCHOOL' },
        NEW,
        null,
        'fill-blanks',
        [OLD],
      ).cfg.schoolName,
    ).toBe('WESTRIDGE HIGH SCHOOL');
    // ...a sample organisation is still replaced, and blanks still fill.
    expect(
      run(
        'HS_VARSITY',
        { schoolName: 'WESTRIDGE WILDCATS' },
        NEW,
        null,
        'fill-blanks',
        [OLD],
      ).cfg,
    ).toEqual({ schoolName: 'BUENA PARK ACADEMY', schoolInitials: 'BPA' });
    // An empty history is no history.
    expect(
      run(
        'HS_VARSITY_PORTRAIT',
        { schoolName: 'WILDCATS' },
        NEW,
        null,
        'fill-blanks',
        [],
      ).cfg.schoolName,
    ).toBe('BUENA PARK ACADEMY');
  });

  it('genericPlaceholders: false (POST /templates) never matches a generic word, whatever the history', () => {
    const r = patchZoneIdentity(
      {
        widgetType: 'HS_VARSITY_PORTRAIT',
        cfg: { schoolName: 'WILDCATS', schoolInitials: 'WHS' },
      },
      NEW,
      null,
      'fill-blanks',
      { genericPlaceholders: false },
    );
    expect(r.cfg).toEqual({ schoolName: 'WILDCATS', schoolInitials: 'WHS' });
    // A sample organisation and a blank still fill; override is unaffected.
    expect(
      patchZoneIdentity(
        { widgetType: 'HS_VARSITY', cfg: { schoolName: 'WESTRIDGE WILDCATS' } },
        NEW,
        null,
        'fill-blanks',
        { genericPlaceholders: false },
      ).cfg,
    ).toEqual({ schoolName: 'BUENA PARK ACADEMY', schoolInitials: 'BPA' });
    expect(
      patchZoneIdentity(
        { widgetType: 'HS_VARSITY_PORTRAIT', cfg: { schoolName: 'WILDCATS' } },
        NEW,
        null,
        'override',
        { genericPlaceholders: false },
      ).cfg.schoolName,
    ).toBe('BUENA PARK ACADEMY');
  });

  it('rolesWithHistory: a name names the initials too; nothing for no brand', () => {
    expect([...rolesWithHistory(OLD)].sort()).toEqual([
      'initials',
      'logo',
      'name',
      'tagline',
    ]);
    expect([...rolesWithHistory(null, [{ tagline: 'x' }])]).toEqual([
      'tagline',
    ]);
    expect(rolesWithHistory(null, undefined, []).size).toBe(0);
  });

  it('a non-string nested shadow (a number, an object) counts as typed: the flat key is left alone', () => {
    for (const name of [5, { first: 'Typed' }]) {
      const r = patchZoneIdentity(
        { widgetType: 'MS_ARCADE', cfg: { school: { name } } },
        NEW,
        null,
        'fill-blanks',
      );
      expect('school.name' in r.cfg).toBe(false);
      expect(r.cfg['school.logoUrl']).toBe('https://cdn.example/new-logo.png');
      expect(r.changed).toEqual(['logo']);
    }
  });
});
