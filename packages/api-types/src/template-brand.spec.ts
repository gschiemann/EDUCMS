import { TEMPLATE_BRAND_COLOURS, ownTemplateBrandPalette, templateBrandPalette } from './template-brand';

describe('templateBrandPalette: the colours of a stored palette', () => {
  it('keeps the known colours, drops everything that is not one', () => {
    expect(
      templateBrandPalette({
        contrastReport: { ok: true },
        accent: '#F2A900',
        primary: '#0b6e4f',
        success: '#16a34a',
        logoBackground: 'tile',
        ramp: { '50': '#eefaf5' },
        surface: '#fff',
      }),
    ).toEqual({ primary: '#0b6e4f', accent: '#F2A900', surface: '#fff' });
  });

  it('gives the same text for the same palette, whatever order it was stored in', () => {
    const a = templateBrandPalette({ primary: '#0b6e4f', accent: '#f2a900', ink: '#10231c' });
    const b = templateBrandPalette({ ink: '#10231c', accent: '#f2a900', primary: '#0b6e4f' });
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });

  it('a value that is not a plain hex colour never leaves', () => {
    const out = templateBrandPalette({
      primary: '#0b6e4f',
      accent: '#f2a900; } body { display: none',
      ink: 'url(https://example.com/x)',
      surface: '#12345',
      border: 7,
      inkMuted: null,
    });
    expect(out).toEqual({ primary: '#0b6e4f' });
  });

  it.each([null, undefined, 'indigo', 5, [], {}, { accent: '#f2a900' }, { primary: 'indigo' }])(
    'no usable primary colour is no palette: %j',
    (v) => expect(templateBrandPalette(v)).toBeNull(),
  );

  it('round-trips: what a screen receives reads back as the same palette', () => {
    const full = Object.fromEntries(TEMPLATE_BRAND_COLOURS.map((k, i) => [k, `#0000${(16 + i).toString(16)}`]));
    const sent = templateBrandPalette(full);
    expect(Object.keys(sent!)).toEqual([...TEMPLATE_BRAND_COLOURS]);
    expect(templateBrandPalette(JSON.parse(JSON.stringify(sent)))).toEqual(sent);
  });
});

describe('ownTemplateBrandPalette: the brand a template has for itself', () => {
  const palette = { primary: '#c2185b', accent: '#00897b' };

  it('a brand detected for this template is its own', () => {
    expect(ownTemplateBrandPalette({ palette, displayName: 'Snack bar', stamped: [] })).toEqual(palette);
  });

  it('a copy of the organisation brand is not, however old', () => {
    expect(ownTemplateBrandPalette({ palette, inheritedFrom: 'tenant-branding', inheritedAt: '2026-05-04' })).toBeNull();
  });

  it.each([null, undefined, 'kit', {}, { stamped: [{ displayName: 'Riverside' }] }, { palette: {} }, { logoUrl: '/logo.svg' }])(
    'a kit with no colours has none: %j',
    (v) => expect(ownTemplateBrandPalette(v)).toBeNull(),
  );
});
