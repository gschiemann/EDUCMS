import fs from 'fs';
import path from 'path';

/**
 * Packaged signage boards must not claim a live data source they do not have
 * (2026-12-05).
 *
 * The order-ready, mobile-pickup, counter-menu, cafeteria, emergency-info and
 * floor boards carried a pulsing "Live" pill, and the hotel lobby boards said
 * "Property PMS", "Auto schedule" and "Event system sync". No board reads a
 * POS queue, PMS or event system: the board shim ignores `data-source` and
 * `data-feed`, so every value on these boards is sample text the operator
 * types over. docs/design/FLAGSHIP-TEMPLATE-STANDARDS.md ("Keep operational
 * copy honest") forbids implying the feed.
 *
 * "Live" in its ordinary senses (live music, a bar's live taps, a gym-media
 * board bound to a real source) is not what this guards; the phrases below
 * are the source claims.
 */
const SIGNAGE = path.resolve(__dirname, '../../../../public/templates/signage');

const SOURCE_CLAIMS: Array<[string, RegExp]> = [
  ['live pill', /class="live"[^>]*>\s*Live\b/i],
  ['PMS label', />\s*Property PMS\s*</i],
  ['kitchen sync label', /synced w\/ kitchen/i],
  ['event system sync label', /Event system\s*(<br\s*\/?>)?\s*sync/i],
  ['auto schedule label', />\s*Auto schedule\s*</i],
  // A live-status pill the operator cannot click to edit or hide (no
  // data-field on it): nothing feeds it, so it is fixed product copy
  // claiming a live state. A pill whose text is a data-field is fine.
  ['uneditable live pill', /class="live"(?![^>]*data-field)[^>]*>\s*[^<\s]/i],
];

function boards(dir: string): string[] {
  const out: string[] = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name.startsWith('_')) continue;
    const abs = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...boards(abs));
    else if (e.name.endsWith('.html')) out.push(abs);
  }
  return out;
}

describe('signage boards do not claim a live source they lack', () => {
  const all = boards(SIGNAGE);

  it('walks the signage tree (negative control)', () => {
    expect(all.length).toBeGreaterThan(200);
  });

  it('no board ships a source-claim label', () => {
    const hits: string[] = [];
    for (const file of all) {
      const html = fs.readFileSync(file, 'utf8');
      for (const [label, re] of SOURCE_CLAIMS) {
        if (re.test(html)) hits.push(`${path.relative(SIGNAGE, file)}: ${label}`);
      }
    }
    expect(hits).toEqual([]);
  });
});
