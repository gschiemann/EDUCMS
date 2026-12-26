import { slugFromName, TENANT_SLUG_MAX_LENGTH } from './tenant-slug';

describe('slugFromName', () => {
  it.each([
    ['Taquería La Paloma', 'taqueria-la-paloma'],
    ['Señor', 'senor'],
    ['Café Crème', 'cafe-creme'],
    // The same name typed with separate accent characters.
    ['Taqueri\u0301a', 'taqueria'],
    ['  Lincoln High — East!  ', 'lincoln-high-east'],
  ])('%s -> %s', (name, slug) => {
    expect(slugFromName(name)).toBe(slug);
  });

  it('gives nothing for a name with no Latin letter or digit: no transliteration', () => {
    expect(slugFromName('海港办公室')).toBe('');
    expect(slugFromName('!!!')).toBe('');
  });

  it('is at most 60 characters and never ends on a hyphen', () => {
    expect(slugFromName('x'.repeat(80))).toHaveLength(TENANT_SLUG_MAX_LENGTH);
    expect(slugFromName(`${'x'.repeat(59)} tail`)).toBe('x'.repeat(59));
  });
});
