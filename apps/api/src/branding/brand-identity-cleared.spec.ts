/**
 * An explicit "no tagline" / "no name" is a real choice.
 *
 * Owner, 2026-12-11: "If I don't want a tagline — or a name and a tagline —
 * in my digital signage, it doesn't allow me to not have one. It forces me
 * to put that in."
 *
 * A brand whose tagline (or name) is the EMPTY STRING was cleared on purpose;
 * null / absent still means "never set" and writes nothing, as before. When
 * cleared, the board fields the brand owns (what a previous brand stamped, a
 * blank, or the board's own default copy that nobody typed) are blanked and
 * collapsed (`hidden` in the per-field style map the shim reads). Text typed
 * by hand survives, in every mode.
 */
import {
  BOARD_INITIALS_FIELDS,
  BOARD_MONOGRAM_FIELDS,
  BOARD_NAME_FIELDS,
  BOARD_TAGLINE_FIELDS,
  BrandLike,
  identityFromBrand,
  patchZoneIdentity,
} from './brand-identity';

const OLD: BrandLike = {
  displayName: 'Westridge High School',
  tagline: 'Home of the Wildcats',
  logoUrl: 'https://cdn.example/old-logo.png',
};
const NO_TAGLINE: BrandLike = { ...OLD, tagline: '' };
const NO_NAME_NO_TAGLINE: BrandLike = { ...OLD, displayName: '', tagline: '' };

const board = (cfg: Record<string, unknown> = {}) => ({
  widgetType: 'EXTERNAL_HTML',
  cfg,
});
const textOf = (cfg: Record<string, unknown>) =>
  cfg.textOverrides as Record<string, unknown>;
const stylesOf = (cfg: Record<string, unknown>, key = '_styles') =>
  (cfg[key] || {}) as Record<string, Record<string, unknown>>;

describe('identityFromBrand — cleared vs never set', () => {
  it('an empty string is cleared; null / absent is not', () => {
    expect(identityFromBrand({ tagline: '' }).taglineCleared).toBe(true);
    expect(identityFromBrand({ tagline: '   ' }).taglineCleared).toBe(true);
    expect(identityFromBrand({ tagline: null }).taglineCleared).toBe(false);
    expect(identityFromBrand({}).taglineCleared).toBe(false);
    expect(identityFromBrand({ displayName: '' }).nameCleared).toBe(true);
    expect(identityFromBrand({ displayName: 'X' }).nameCleared).toBe(false);
  });
});

describe('patchZoneIdentity — a cleared tagline blanks what the brand stamped', () => {
  it("blanks and collapses the previous brand's tagline on every tagline field", () => {
    const stamped = patchZoneIdentity(board(), OLD, null, 'fill-blanks').cfg;
    const r = patchZoneIdentity(board(stamped), NO_TAGLINE, OLD, 'fill-blanks');
    for (const k of BOARD_TAGLINE_FIELDS) {
      expect(textOf(r.cfg)[k]).toBe('');
      expect(stylesOf(r.cfg)[k]).toEqual({ hidden: true, brandHidden: true });
    }
    // The name is still the brand's: untouched.
    for (const k of BOARD_NAME_FIELDS)
      expect(textOf(r.cfg)[k]).toBe('Westridge High School');
    expect(r.changed).toEqual(['tagline']);
  });

  it("collapses the board's own default copy (no override yet) on a fresh template", () => {
    const r = patchZoneIdentity(board(), NO_TAGLINE, null, 'fill-blanks');
    for (const k of BOARD_TAGLINE_FIELDS) {
      expect(textOf(r.cfg)[k]).toBe('');
      expect(stylesOf(r.cfg)[k].hidden).toBe(true);
    }
  });

  it('leaves a tagline typed by hand alone — in fill-blanks AND override', () => {
    for (const mode of ['fill-blanks', 'override'] as const) {
      const cfg = {
        textOverrides: {
          'brand.tagline': 'Our own words',
          'school.motto': 'Home of the Wildcats',
        },
      };
      const r = patchZoneIdentity(board(cfg), NO_TAGLINE, OLD, mode);
      expect(textOf(r.cfg)['brand.tagline']).toBe('Our own words');
      expect(stylesOf(r.cfg)['brand.tagline']).toBeUndefined();
      // The other alias still held the brand's value: that one goes.
      expect(textOf(r.cfg)['school.motto']).toBe('');
    }
  });

  it('writes the hide into textStyles when the zone uses that map (the renderer reads it first)', () => {
    const cfg = {
      textOverrides: { 'brand.tagline': 'Home of the Wildcats' },
      textStyles: { 'brand.tagline': { color: '#fff' } },
    };
    const r = patchZoneIdentity(board(cfg), NO_TAGLINE, OLD, 'fill-blanks');
    expect(stylesOf(r.cfg, 'textStyles')['brand.tagline']).toEqual({
      color: '#fff',
      hidden: true,
      brandHidden: true,
    });
    expect(r.cfg._styles).toBeUndefined();
  });

  it('does not re-collapse a field the operator un-hid by hand', () => {
    const cfg = {
      textOverrides: { 'brand.tagline': '' },
      _styles: { 'brand.tagline': { hidden: false } },
    };
    const r = patchZoneIdentity(board(cfg), NO_TAGLINE, OLD, 'fill-blanks');
    expect(stylesOf(r.cfg)['brand.tagline']).toEqual({ hidden: false });
  });

  it('does not re-collapse a brand-collapsed field the operator then un-hid in the editor', () => {
    const cfg = {
      textOverrides: { 'brand.tagline': '' },
      // The editor merges its patch over the existing style entry.
      _styles: { 'brand.tagline': { hidden: false, brandHidden: true } },
    };
    const r = patchZoneIdentity(board(cfg), NO_TAGLINE, OLD, 'fill-blanks');
    expect(stylesOf(r.cfg)['brand.tagline']).toEqual({
      hidden: false,
      brandHidden: true,
    });
  });

  it('applying the same cleared brand twice changes nothing the second time', () => {
    const once = patchZoneIdentity(board(), NO_TAGLINE, null, 'fill-blanks');
    const twice = patchZoneIdentity(
      board(once.cfg),
      NO_TAGLINE,
      null,
      'fill-blanks',
    );
    expect(twice.cfg).toEqual(once.cfg);
    expect(twice.changed).toEqual([]);
  });

  it("a later brand WITH a tagline fills the field and lifts only the brand's own hide", () => {
    const blanked = patchZoneIdentity(
      board(),
      NO_TAGLINE,
      null,
      'fill-blanks',
    ).cfg;
    const r = patchZoneIdentity(
      board(blanked),
      { ...OLD, tagline: 'Back again' },
      NO_TAGLINE,
      'fill-blanks',
    );
    for (const k of BOARD_TAGLINE_FIELDS) {
      expect(textOf(r.cfg)[k]).toBe('Back again');
      expect(stylesOf(r.cfg)[k]).toBeUndefined();
    }
    // An operator's own hide stays.
    const own = {
      textOverrides: { 'brand.tagline': '' },
      _styles: { 'brand.tagline': { hidden: true } },
    };
    const r2 = patchZoneIdentity(
      board(own),
      { ...OLD, tagline: 'Back again' },
      null,
      'fill-blanks',
    );
    expect(stylesOf(r2.cfg)['brand.tagline']).toEqual({ hidden: true });
  });

  it('null (never set) still writes nothing', () => {
    const stamped = patchZoneIdentity(board(), OLD, null, 'fill-blanks').cfg;
    const r = patchZoneIdentity(
      board(stamped),
      { ...OLD, tagline: null },
      OLD,
      'fill-blanks',
    );
    expect(r.cfg).toEqual(stamped);
    expect(r.changed).toEqual([]);
  });
});

describe('patchZoneIdentity — a cleared name blanks the brand-stamped name and its initials', () => {
  it('name, initials and monogram go; hand-typed text stays', () => {
    const stamped = patchZoneIdentity(board(), OLD, null, 'fill-blanks').cfg;
    (stamped.textOverrides as Record<string, unknown>)['brand.restaurant'] =
      'Typed by hand';
    const r = patchZoneIdentity(
      board(stamped),
      NO_NAME_NO_TAGLINE,
      OLD,
      'fill-blanks',
    );
    const text = textOf(r.cfg);
    for (const k of [
      ...BOARD_NAME_FIELDS,
      ...BOARD_INITIALS_FIELDS,
      ...BOARD_MONOGRAM_FIELDS,
      ...BOARD_TAGLINE_FIELDS,
    ]) {
      if (k === 'brand.restaurant') continue;
      expect(text[k]).toBe('');
      expect(stylesOf(r.cfg)[k].hidden).toBe(true);
    }
    expect(text['brand.restaurant']).toBe('Typed by hand');
    expect(r.changed.sort()).toEqual(['initials', 'name', 'tagline']);
  });

  it('React widgets are not blanked (their renderers paint a placeholder for an empty key)', () => {
    const cfg = {
      variant: 'logo-glass',
      schoolName: 'Westridge High School',
      tagline: 'Home of the Wildcats',
    };
    const r = patchZoneIdentity(
      { widgetType: 'LOGO', cfg },
      NO_NAME_NO_TAGLINE,
      OLD,
      'fill-blanks',
    );
    expect(r.cfg.schoolName).toBe('Westridge High School');
    expect(r.cfg.tagline).toBe('Home of the Wildcats');
  });
});
