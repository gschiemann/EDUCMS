/**
 * A red brand must not read as danger: inside Settings the primary fill comes
 * from `--settings-primary`, which `SettingsKitScope` swaps to ink when the
 * brand colour is itself a red. An inline `background: var(--brand-primary)`
 * on a button skips that swap, so a red "Save" sits next to a red "Remove".
 *
 * This walks the Settings and Account sources and fails on that inline fill.
 * Decorations (a soft tint, an icon colour, a progress bar) are not buttons
 * and are not matched. The Emergency setup page is outside this check: it
 * moves onto the kit as its own life-safety change.
 */
import * as fs from 'fs';
import * as path from 'path';

const SRC = path.resolve(__dirname, '../../../..');
const ROOTS = [
  'components/settings',
  'components/support-access',
  'app/[schoolId]/settings',
  'app/[schoolId]/account',
];
const EXCLUDED = [
  'app/[schoolId]/settings/emergency/',
  'components/settings/PanicContentEditor.tsx',
  'components/settings/ScreenEmergencyContentConfig.tsx',
];
const INLINE_FILL = /style=\{\{\s*background:\s*'var\(--brand-primary\)'\s*\}\}/;

function walk(dir: string, out: string[]) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === '__tests__' || entry.name === 'node_modules') continue;
      walk(full, out);
    } else if (/\.tsx?$/.test(entry.name)) {
      out.push(full);
    }
  }
}

describe('Settings primary buttons take their fill from the kit', () => {
  it('no Settings source paints a button with an inline brand background', () => {
    const files: string[] = [];
    for (const root of ROOTS) {
      const dir = path.join(SRC, root);
      if (fs.existsSync(dir)) walk(dir, files);
    }
    expect(files.length).toBeGreaterThan(20);
    const offenders = files
      .map((f) => path.relative(SRC, f).split(path.sep).join('/'))
      .filter((rel) => !EXCLUDED.some((x) => rel.startsWith(x)))
      .filter((rel) => INLINE_FILL.test(fs.readFileSync(path.join(SRC, rel), 'utf8')));
    expect(offenders).toEqual([]);
  });
});
