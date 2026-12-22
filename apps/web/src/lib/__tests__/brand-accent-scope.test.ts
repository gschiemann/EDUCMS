/**
 * The tenant accent is a brand colour: it must never carry status meaning or
 * appear on a life-safety surface (owner, 2026-12-11). This scans the
 * emergency surfaces for the accent role tokens globals.css defines
 * (`--tenant-accent-*`, Tailwind `*-tenant-accent*`) and fails if one reads
 * them. The raw `--brand-accent` is left out on purpose: the broadcast
 * composer offers it as a banner colour the operator picks.
 */
import * as fs from 'fs';
import * as path from 'path';

const SRC = path.resolve(__dirname, '..', '..');
const LIFE_SAFETY = [
  'app/[schoolId]/emergency',
  'app/[schoolId]/settings/emergency',
  'app/panic',
  'app/player',
  'components/emergency',
  'components/settings/PanicContentEditor.tsx',
];

function walk(p: string, out: string[]) {
  if (!fs.existsSync(p)) return;
  const st = fs.statSync(p);
  if (st.isFile()) { if (/\.(tsx?|css)$/.test(p)) out.push(p); return; }
  for (const e of fs.readdirSync(p)) walk(path.join(p, e), out);
}

describe('tenant accent never reaches a life-safety surface', () => {
  it('no emergency / player file reads a tenant-accent role token', () => {
    const files: string[] = [];
    for (const rel of LIFE_SAFETY) walk(path.join(SRC, rel), files);
    expect(files.length).toBeGreaterThan(0);
    const hits = files.filter((f) => /tenant-accent/.test(fs.readFileSync(f, 'utf8')))
      .map((f) => path.relative(SRC, f));
    expect(hits).toEqual([]);
  });
});
