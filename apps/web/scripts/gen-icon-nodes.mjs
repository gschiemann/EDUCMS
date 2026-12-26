#!/usr/bin/env node
/*
 * Write the drawing of every lucide icon into one file per first letter:
 * src/components/widgets/icon-nodes/{a…z}.json, plus names.json.
 *
 * WHY (2026-12-26): `lucide-react/dynamic` is one `import()` per icon. The
 * bundler repeats those ~1,900 loaders for every page that can draw a template
 * (ten copies, 1.5 MB of the build, before a single icon), a screen parsed
 * 200 KB of them to draw one star, and the editor's picker made 48 requests.
 * One file per letter is 26 loaders and one small download.
 *
 *   node scripts/gen-icon-nodes.mjs           write the files (after a lucide-react bump)
 *   node scripts/gen-icon-nodes.mjs --check   exit 1 when they differ from the installed
 *                                             lucide-react (icon-nodes.test.ts runs this)
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const WEB = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(WEB, 'src/components/widgets/icon-nodes');
const LUCIDE = path.join(fs.realpathSync(path.join(WEB, 'node_modules/lucide-react')), 'dist/esm');
const load = async (file) => import(pathToFileURL(path.join(LUCIDE, file)).href);

const loaders = (await load('dynamicIconImports.js')).default;
const names = Object.keys(loaders);
/** Two names can share one drawing; the drawing is kept under the file's own name. */
const drawingOf = (name) => {
  const file = /icons\/([a-z0-9-]+)\.js/.exec(loaders[name].toString())?.[1];
  if (!file) throw new Error(`no icon file found for "${name}"`);
  return file;
};

const aliases = {};
const letters = {};
await Promise.all(names.map(async (name) => {
  const drawing = drawingOf(name);
  if (drawing !== name) {
    aliases[name] = drawing;
    return;
  }
  const { __iconNode } = await load(`icons/${name}.js`);
  if (!Array.isArray(__iconNode) || !/^[a-z]/.test(name)) throw new Error(`unexpected shape for "${name}"`);
  (letters[name[0]] ??= {})[name] = __iconNode;
}));
for (const [alias, drawing] of Object.entries(aliases)) {
  if (!letters[drawing[0]]?.[drawing]) throw new Error(`"${alias}" points at "${drawing}", which has no drawing`);
}

/** One entry per line, sorted, so that a version bump reads as a list of icons. */
const lines = (entries) => `{\n${entries.map(([k, v]) => `${JSON.stringify(k)}:${JSON.stringify(v)}`).join(',\n')}\n}\n`;
const byName = (object) => Object.entries(object).sort(([a], [b]) => (a < b ? -1 : 1));
const files = {
  // The library's own order: it is the order the editor's picker lists.
  'names.json': `{\n"names":${JSON.stringify(names)},\n"aliases":${lines(byName(aliases)).trimEnd()}\n}\n`,
  ...Object.fromEntries(Object.entries(letters).map(([letter, icons]) => [`${letter}.json`, lines(byName(icons))])),
};

if (process.argv.includes('--check')) {
  const stale = Object.entries(files).filter(([file, text]) => {
    const at = path.join(OUT, file);
    return !fs.existsSync(at) || fs.readFileSync(at, 'utf8') !== text;
  }).map(([file]) => file);
  const left = fs.existsSync(OUT) ? fs.readdirSync(OUT).filter((f) => f.endsWith('.json') && !files[f]) : [];
  if (stale.length || left.length) {
    console.error(`icon-nodes do not match the installed lucide-react (${[...stale, ...left].join(', ')}). Run: node apps/web/scripts/gen-icon-nodes.mjs`);
    process.exit(1);
  }
  console.log(`OK: ${names.length} icon names, ${names.length - Object.keys(aliases).length} drawings, match the installed lucide-react.`);
} else {
  fs.mkdirSync(OUT, { recursive: true });
  for (const [file, text] of Object.entries(files)) fs.writeFileSync(path.join(OUT, file), text);
  console.log(`wrote ${Object.keys(files).length} files: ${names.length} names, ${names.length - Object.keys(aliases).length} drawings.`);
}
