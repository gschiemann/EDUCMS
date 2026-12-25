import { applyManifestBrandPalette } from '../brandPalette';

const GREEN = { primary: '#0b6e4f', accent: '#f2a900' };
const RED = { primary: '#b3261e', accent: '#1e88e5' };
const template = { playlists: [{ template: { id: 't1' }, items: [] }] };
const slide = { playlists: [{ items: [{ kind: 'template' }] }] };
const images = { playlists: [{ items: [{ url: 'a.png' }, null] }, null] };

describe('which brand a screen draws its templates in after a manifest', () => {
  it('the key is the palette, for a template playlist and for a template slide', () => {
    expect(applyManifestBrandPalette(null, { ...template, brandPalette: GREEN }, false)).toEqual(GREEN);
    expect(applyManifestBrandPalette(GREEN as never, { ...slide, brandPalette: RED }, false)).toEqual(RED);
  });

  it('the same colours give back the same object', () => {
    const first = applyManifestBrandPalette(null, { ...template, brandPalette: { ...GREEN } }, false);
    expect(applyManifestBrandPalette(first, { ...template, brandPalette: { ...GREEN } }, false)).toBe(first);
  });

  it('template content without the key is a brand taken away, or an older API: the defaults', () => {
    expect(applyManifestBrandPalette(GREEN as never, template, false)).toBeNull();
    expect(applyManifestBrandPalette(GREEN as never, slide, false)).toBeNull();
    expect(applyManifestBrandPalette(null, template, false)).toBeNull();
  });

  it('content without a template says nothing: the template it replaces may still be on the glass', () => {
    expect(applyManifestBrandPalette(GREEN as never, images, false)).toBe(GREEN);
    expect(applyManifestBrandPalette(GREEN as never, { playlists: [] }, false)).toBe(GREEN);
  });

  it('an alert never moves it, whatever the manifest holds', () => {
    expect(applyManifestBrandPalette(GREEN as never, template, true)).toBe(GREEN);
    expect(applyManifestBrandPalette(GREEN as never, { ...template, brandPalette: RED }, true)).toBe(GREEN);
  });

  it.each([null, undefined, 'x', 7])('an unreadable manifest changes nothing: %j', (m) => {
    expect(applyManifestBrandPalette(GREEN as never, m, false)).toBe(GREEN);
  });

  it('a value that is not a colour never becomes one', () => {
    expect(applyManifestBrandPalette(null, { ...template, brandPalette: { primary: 'red; } body {' } }, false)).toBeNull();
    expect(applyManifestBrandPalette(null, { ...template, brandPalette: 'green' }, false)).toBeNull();
  });
});
