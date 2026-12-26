import { nextAutoSlug } from '../location-slug';

describe('location slug (DEV-003)', () => {
  it.each([
    ['  Lincoln High — East!  ', 'lincoln-high-east'],
    // The same examples the API tests use: both sides give the same label.
    ['Taquería La Paloma', 'taqueria-la-paloma'],
    ['Señor', 'senor'],
    ['Café Crème', 'cafe-creme'],
    // No Latin letters: left empty, and the API picks a neutral label.
    ['海港办公室', ''],
  ])('slugifies %s', (name, slug) => {
    expect(nextAutoSlug('', '', name).slug).toBe(slug);
  });

  it('follows the name keystroke by keystroke (never freezes at one letter)', () => {
    let state = { slug: '', lastAuto: '' };
    for (const name of ['L', 'Li', 'Lin', 'Linc', 'Lincoln', 'Lincoln H', 'Lincoln High']) {
      state = nextAutoSlug(state.slug, state.lastAuto, name);
    }
    expect(state.slug).toBe('lincoln-high');
  });

  it('keeps a slug the operator typed themselves', () => {
    const next = nextAutoSlug('custom', 'lincoln', 'Lincoln High');
    expect(next.slug).toBe('custom');
    expect(next.lastAuto).toBe('lincoln');
  });
});
