/**
 * The player's status surfaces (pairing splash, the white paired card, its
 * device / storage / activity cards, the update banner, the Back menu and the
 * remote questions) draw their words from `playerSplash` / `playerMenu`.
 * A key the source asks for that a catalog lacks renders as the raw key path
 * on the glass, so every key the source names must exist in en, es and zh —
 * and the es / zh entries must not simply be the English copied over.
 */
import { readFileSync } from 'fs';
import { join } from 'path';
import en from '@/i18n/messages/en.json';
import es from '@/i18n/messages/es.json';
import zh from '@/i18n/messages/zh.json';

type Catalog = Record<string, unknown>;
const lookup = (cat: Catalog, path: string): unknown =>
  path.split('.').reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Catalog)[k] : undefined), cat);

const src = (rel: string) => readFileSync(join(__dirname, '..', '..', '..', rel), 'utf8');
const used = (text: string, fn: string): string[] => {
  const re = new RegExp(`\\b${fn}(?:\\.rich)?\\(\\s*'([A-Za-z0-9_.]+)'`, 'g');
  return Array.from(new Set(Array.from(text.matchAll(re), (m) => m[1])));
};

const page = src('app/player/page.tsx');
const kiosk = src('components/player/KioskSplash.tsx');
const cases: Array<[string, string[]]> = [
  ['playerSplash', [...used(page, 'tSplash'), ...used(kiosk, 't')]],
  ['playerMenu', used(page, 'tPlayerMenu')],
];

// Words that are the same in every language on purpose (product names, "OK").
const SAME_EVERYWHERE = new Set(['playerSplash.chipManager', 'playerMenu.unpairPin.ok', 'playerMenu.unpairBlocked.ok', 'playerMenu.nothingToPlay.ok']);

describe.each(cases)('%s keys the player source uses', (ns, keys) => {
  it('are found in the source (the scan works)', () => {
    expect(keys.length).toBeGreaterThan(ns === 'playerSplash' ? 60 : 5);
  });

  it.each([['es', es], ['zh', zh]] as const)('exist in en and %s, translated', (_lang, cat) => {
    for (const k of keys) {
      const path = `${ns}.${k}`;
      const e = lookup(en as Catalog, path);
      const v = lookup(cat as Catalog, path);
      expect([path, typeof e]).toEqual([path, 'string']);
      expect([path, typeof v]).toEqual([path, 'string']);
      if (!SAME_EVERYWHERE.has(path) && !/^v?\{\w+\}$/.test(String(e))) {
        expect([path, v]).not.toEqual([path, e]);
      }
    }
  });
});
