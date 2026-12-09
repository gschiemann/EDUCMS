import { readFileSync } from 'fs';
import { join } from 'path';
import en from '@/i18n/messages/en.json';
import es from '@/i18n/messages/es.json';
import zh from '@/i18n/messages/zh.json';

/**
 * Every translation key the Live video settings page calls must exist in
 * en, es and zh. next-intl shows the raw key ("streamingSso.licensedHlsHelp")
 * when one is missing, so a missing key is customer-visible text.
 *
 * The page uses useTranslations() with no namespace, so every t('...')
 * literal is a full dotted path from the catalog root.
 */
const PAGE = join(__dirname, '..', 'page.tsx');

function keysUsed(source: string): string[] {
  const keys = new Set<string>();
  const re = /\bt\(\s*'([A-Za-z0-9_.]+)'/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(source))) keys.add(m[1]);
  return [...keys].sort();
}

function lookup(catalog: unknown, path: string): unknown {
  return path.split('.').reduce<unknown>(
    (node, part) => (node && typeof node === 'object' ? (node as Record<string, unknown>)[part] : undefined),
    catalog,
  );
}

describe('Live video settings page translation keys', () => {
  const used = keysUsed(readFileSync(PAGE, 'utf8'));

  it('finds the keys the page calls (negative control for the scan)', () => {
    expect(used.length).toBeGreaterThan(40);
    expect(used).toContain('streamingSso.licensedHlsHelp');
    expect(used).toContain('streamingSso.myVideoStreamTitle');
  });

  it.each([
    ['en', en],
    ['es', es],
    ['zh', zh],
  ])('every key exists as a non-empty string in %s', (_lang, catalog) => {
    const missing = used.filter((k) => {
      const v = lookup(catalog, k);
      return typeof v !== 'string' || v.trim() === '';
    });
    expect(missing).toEqual([]);
  });
});
