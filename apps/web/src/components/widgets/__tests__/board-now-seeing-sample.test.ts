import fs from 'fs';
import path from 'path';

/**
 * The healthcare waiting-room board's default "now seeing" line does not name
 * a doctor (2026-12-09).
 *
 * The board is sample text the clinic types over (it connects to no queue or
 * appointment system), but its default read "NOW SEEING B-247 with
 * Dr. Castellanos · Room 4": a named provider a patient could take as real.
 * The default now names no one; the field stays editable (`now.dr`).
 */
const BOARD = path.resolve(
  __dirname,
  '../../../../public/templates/signage/healthcare/01-waiting-room-flagship.html',
);

describe('healthcare waiting-room sample', () => {
  const html = fs.readFileSync(BOARD, 'utf8');
  const m = html.match(/data-field="now\.dr"[^>]*>([^<]*)</);

  it('keeps the provider line as an editable field (negative control)', () => {
    expect(m).not.toBeNull();
  });

  it('does not name a doctor by default', () => {
    expect(m && m[1]).not.toMatch(/\bDr\.?\s+[A-Z]/);
  });
});
