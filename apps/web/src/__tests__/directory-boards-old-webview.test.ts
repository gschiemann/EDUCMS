/**
 * @jest-environment node
 *
 * The corporate boards also play on Android 9 screens (Chrome 66 WebView). A
 * single `?.` there stops the script that draws the board, and the screen stays
 * black.
 */
import fs from 'node:fs';
import path from 'node:path';
import { transformSync } from 'esbuild';

const root = path.resolve(__dirname, '../../public/templates/signage/corporate');
const files = ['directory', 'commercial-touch'].flatMap((folder) =>
  fs.readdirSync(path.join(root, folder)).filter((n) => n.endsWith('.html')).map((n) => `${folder}/${n}`));
const shared = ['commercial-touch/shared/app.js', 'commercial-touch/shared/core.js'];

/** esbuild lowering to Chrome 66 leaves nothing to lower in code that already parses there. */
function needsLowering(code: string): boolean {
  const print = (target: string) => transformSync(code, { target, charset: 'utf8', minifyWhitespace: true }).code;
  return print('chrome66') !== print('esnext');
}
const scripts = (html: string) => [...html.matchAll(/<script(\s[^>]*)?>([\s\S]*?)<\/script\b[^>]*>/gi)]
  .filter((m) => !/type="application/.test(m[1] || '') && m[2].trim()).map((m) => m[2]);

describe('corporate boards on an old system WebView', () => {
  it('covers the 32 directory and 12 touch boards', () => expect(files).toHaveLength(44));

  it.each(files)('%s has no syntax Chrome 66 cannot read, and brings the missing functions', (file) => {
    const html = fs.readFileSync(path.join(root, file), 'utf8');
    expect(scripts(html).filter(needsLowering).map((s) => s.slice(0, 80))).toEqual([]);
    expect(html.indexOf('EDUCMS-OLD-ENGINE-V1')).toBeGreaterThan(-1);
    expect(html.indexOf('EDUCMS-OLD-ENGINE-V1')).toBeLessThan(html.indexOf('</head>'));
    const styles = [...html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1]).join('');
    expect(styles).not.toContain(':is(');
  });

  it.each(shared)('%s reads on Chrome 66', (file) => {
    expect(needsLowering(fs.readFileSync(path.join(root, file), 'utf8'))).toBe(false);
  });
});
