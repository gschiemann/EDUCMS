/**
 * The network page and the list of outside services say what the code does:
 * weather goes through our API, and the address field asks Photon and Nominatim
 * from the browser when our own lookup finds nothing.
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
  it.each(['api.open-meteo.com', 'geocoding-api.open-meteo.com', 'ipapi.co'])(
    '%s is neither on the network page nor in the browser rule',
    (host) => {
      for (const text of [...PAGES, CONFIG]) expect(text).not.toContain(host);
    },
  );

  it.each(['photon.komoot.io', 'nominatim.openstreetmap.org'])(
    '%s: the address fields call it, so the page names it and the rule allows it',
    (host) => {
      for (const source of ADDRESS_FIELDS) expect(source).toContain(`https://${host}/`);
      for (const page of PAGES) expect(page).toContain(`\`${host}\``);
      expect(CONFIG).toContain(`'https://${host}'`);
    },
  );

  it('Photon is on the list of outside services', () => {
    expect(SUBPROCESSORS.find((s) => s.name.startsWith('Photon'))).toMatchObject({ location: 'Germany' });
  });
});
