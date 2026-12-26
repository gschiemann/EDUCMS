/**
 * The network page, the browser rule and the list of outside services say what
 * the code does: weather and ZIP codes go through our API, and the address
 * fields ask Nominatim from the browser when our own lookup finds nothing.
 */
import { readFileSync } from 'fs';
import { resolve } from 'path';
import { SUBPROCESSORS } from '../legal-entity';

const read = (path: string) => readFileSync(resolve(__dirname, '../../..', path), 'utf8');
const PAGES = ['', '.es', '.zh'].map((l) => read(`src/content/help/network-requirements${l}.md`));
const CONFIG = read('next.config.ts');
const ADDRESS_FIELDS = [
  read('src/components/ui/AddressAutocomplete.tsx'),
  read('src/components/screens/ScreenLocationModal.tsx'),
];

describe('outside hosts', () => {
  it.each([
    'api.open-meteo.com', 'geocoding-api.open-meteo.com', 'ipapi.co', 'api.zippopotam.us', 'photon.komoot.io',
  ])('no browser asks %s, so neither the network page nor the browser rule names it', (host) => {
    for (const text of [...PAGES, CONFIG, ...ADDRESS_FIELDS]) expect(text).not.toContain(host);
  });

  it('the address fields call Nominatim and no other address service', () => {
    const host = 'nominatim.openstreetmap.org';
    for (const source of ADDRESS_FIELDS) {
      const called = [...source.matchAll(/`https:\/\/([a-z0-9.-]+)\//g)].map((m) => m[1]);
      expect(new Set(called)).toEqual(new Set([host]));
    }
    for (const page of PAGES) expect(page).toContain(`\`${host}\``);
    expect(CONFIG).toContain(`'https://${host}'`);
    expect(SUBPROCESSORS.some((s) => s.name.includes('Nominatim'))).toBe(true);
  });

  it.each([
    ['src/components/screens/ScreenMap.tsx', 'tile.openstreetmap.org', 'OpenStreetMap Foundation (map pictures)'],
    ['src/lib/website-preview.ts', 's.wordpress.com', 'WordPress.com'],
    ['../api/src/feeds/news.service.ts', 'api.zippopotam.us', 'Zippopotam.us'],
    ['../api/src/feeds/news.service.ts', 'api.gdeltproject.org', 'GDELT'],
    ['../api/src/branding/google-fonts.ts', 'fonts.googleapis.com', 'Google Fonts'],
  ])('%s calls %s, and the list of outside services names it', (file, host, name) => {
    expect(read(file)).toContain(`https://${host}/`);
    expect(SUBPROCESSORS.some((s) => s.name.includes(name))).toBe(true);
  });
});
