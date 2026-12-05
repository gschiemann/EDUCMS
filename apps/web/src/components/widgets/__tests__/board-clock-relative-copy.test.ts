import fs from 'fs';
import path from 'path';

/**
 * A board that shows a live wall clock must not ship default copy that only
 * holds at one time of day (2026-12-05).
 *
 * "Good afternoon" beside a clock reading 6:16 AM, or "NOW · 33 MIN REMAIN"
 * at 3:30 AM, reads as a malfunction. Copy the board computes from the clock
 * (the hospitality flagship's "● Now / Up next") is fine; this guard covers
 * the authored default text of `data-field` elements only. Operators can
 * still type any of these phrases; the rule is about what we ship.
 */
const TEMPLATES = path.resolve(__dirname, '../../../../public/templates');

const CLOCK_FIELD = /data-field="(clock|clock\.time|meta\.time|header\.time|now\.time|time\.now)"/;
const TIME_RELATIVE =
  /\b(good (morning|afternoon|evening)|min(utes)? remain(ing)?|happening now|worship in progress)\b/i;
const FIELD_TEXT = /<[a-z0-9]+\b[^>]*\bdata-field="([^"]+)"[^>]*>([^<]*)</gi;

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

describe('boards with a live clock ship time-neutral default copy', () => {
  const all = boards(TEMPLATES);
  const withClock = all.filter((f) => CLOCK_FIELD.test(fs.readFileSync(f, 'utf8')));

  it('finds clock boards to check (negative control)', () => {
    expect(withClock.length).toBeGreaterThan(20);
    expect(withClock.map((f) => path.relative(TEMPLATES, f))).toEqual(
      expect.arrayContaining(['signage/hospitality/lobby-v2-resort-current-landscape.html']),
    );
  });

  it('no default data-field text names a time of day the clock may contradict', () => {
    const hits: string[] = [];
    for (const file of withClock) {
      const html = fs.readFileSync(file, 'utf8');
      for (const m of html.matchAll(FIELD_TEXT)) {
        if (TIME_RELATIVE.test(m[2])) hits.push(`${path.relative(TEMPLATES, file)} ${m[1]}: ${m[2].trim()}`);
      }
    }
    expect(hits).toEqual([]);
  });
});
