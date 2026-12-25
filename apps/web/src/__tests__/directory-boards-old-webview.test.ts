/**
 * @jest-environment node
 *
 * Every board also plays on Android 9 screens (Chrome 66 WebView). A single
 * `?.` there stops the script that draws the board, and the screen stays black.
 * It happened to the corporate boards, which carry two more checks.
 */
import fs from 'node:fs';
import path from 'node:path';
import { transformSync } from 'esbuild';
import ts from 'typescript';

const root = path.resolve(__dirname, '../../public/templates/signage/corporate');
const files = ['directory', 'commercial-touch'].flatMap((folder) =>
  fs.readdirSync(path.join(root, folder)).filter((n) => n.endsWith('.html')).map((n) => `${folder}/${n}`));
const shared = ['commercial-touch/shared/app.js', 'commercial-touch/shared/core.js'];

/** Two things esbuild prints alike for every engine, so comparing its output cannot show them: 60_000 and /(?i:a)/. */
function hidesNewerSyntax(code: string): boolean {
  const file = ts.createSourceFile('board.js', code, ts.ScriptTarget.ESNext, false, ts.ScriptKind.JS);
  const find = (node: ts.Node): boolean => (ts.isNumericLiteral(node) && node.getText(file).includes('_'))
    || (ts.isRegularExpressionLiteral(node) && /(?<!\\)\(\?[ims-]+:/.test(node.text))
    || ts.forEachChild(node, (child) => find(child) || undefined) === true;
  return find(file);
}
/** esbuild lowering to Chrome 66 leaves nothing to lower in code that already parses there. */
function needsLowering(code: string): boolean {
  if (hidesNewerSyntax(code)) return true;
  const print = (target: string) => transformSync(code, { target, charset: 'utf8', minifyWhitespace: true, logLevel: 'silent' }).code;
  const newest = print('esnext'); // code that no engine can read fails here
  try { return print('chrome66') !== newest; } catch { return true; } // newer, and nothing to lower it to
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

describe('every board on an old system WebView', () => {
  const pub = path.resolve(__dirname, '../../public');
  const read = (file: string) => fs.readFileSync(path.join(pub, file), 'utf8');
  // A name that starts with `_` is a part or an editor page, never a board.
  const boardsIn = (dir: string): string[] => fs.readdirSync(path.join(pub, dir), { withFileTypes: true })
    .filter((entry) => !entry.name.startsWith('_'))
    .flatMap((entry) => (entry.isDirectory() ? boardsIn(`${dir}/${entry.name}`) : entry.name.endsWith('.html') ? [`${dir}/${entry.name}`] : []));
  const boards = ['templates', 'holiday-templates'].flatMap(boardsIn);
  const essentials = boards.filter((file) => read(file).includes('Written by apps/web/scripts/build-essentials.cjs'));

  it('covers the whole library', () => {
    expect(boards.length).toBeGreaterThan(390);
    expect(essentials).toHaveLength(15);
  });

  it.each(['a?.b', 'a ?? b', 'a ||= b', 'a(b, 60_000)', 'a = 10n', 'class A { b = 1 }', 'class A { #b() {} }', 'class A { static { b() } }', 'a = /b/v', 'a = /(?i:b)/'])(
    'sees that %s is too new', (code) => expect(needsLowering(code)).toBe(true));

  it.each(['try { a() } catch { b() }', 'a = { ...b }', 'async () => { for await (const a of b) c(a) }', 'a = /(?<b>c)(?:d)\\(?i:/su', 'a_1 = "60_000"'])(
    'lets %s through: Chrome 66 reads it', (code) => expect(needsLowering(code)).toBe(false));

  it('no board carries a script Chrome 66 cannot read', () => {
    const carriers = new Map<string, string[]>(); // most boards share the same few scripts
    for (const file of boards) for (const code of scripts(read(file))) carriers.set(code, [...(carriers.get(code) || []), file]);
    expect(carriers.size).toBeGreaterThan(200);
    expect([...carriers].filter(([code]) => needsLowering(code)).flatMap(([code, files]) => files.map((file) => `${file}: ${code.slice(0, 80)}`))).toEqual([]);
  });

  it('no board loads a script Chrome 66 cannot read', () => {
    const loaded = new Set(boards.flatMap((file) => [...read(file).matchAll(/<script\s[^>]*?\bsrc\s*=\s*["']([^"'?]+)/gi)]
      .map(([, src]) => (src.startsWith('/') ? src.slice(1) : path.posix.join(path.posix.dirname(file), src)))));
    expect([...loaded]).toEqual(expect.arrayContaining(['templates/_native-image-carousel.js', 'templates/kiosk/_edit-shim.js']));
    expect([...loaded].filter((file) => needsLowering(read(file)))).toEqual([]);
  });

  it.each(essentials)('%s uses no style these screens drop', (file) => {
    const styles = [...read(file).matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1]).join('').replace(/\/\*[\s\S]*?\*\/|url\([^)]*\)/g, '');
    expect(styles.match(/[{;]\s*(?:inset|gap|row-gap|column-gap|aspect-ratio|backdrop-filter)\s*:|\b(?:clamp|min|max|color-mix)\(|:(?:is|where|has)\(/g)).toBeNull();
  });
});
