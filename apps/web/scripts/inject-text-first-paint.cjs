// Bake "a moved text is never drawn where the board first put it" into every
// board that loads the photo boards' last script (_native-image-carousel.js,
// whose text layout used to be the only thing that placed a moved text — after
// the first paint). See homebuilder-text-first-paint.ts for the design.
//
// Two parts per board, both replaced in place on every run:
//   <script>/*EDUCMS-TEXT-FIRST-PAINT-V1*/…</script>   right after <meta charset>, ahead of every other script
//   <script>/*EDUCMS-TEXT-FIRST-PAINT-PLACE*/…</script> right after the board's first body script (a fallback call)
//
//   node apps/web/scripts/inject-text-first-paint.cjs           # write
//   node apps/web/scripts/inject-text-first-paint.cjs --check   # exit 1 when a board is not current
//
// Run it after importing or editing a photo board (import-homebuilder-boards.py
// writes the boards without it), then the other injectors and
// apps/web/tools/check-board-editability.cjs, as for any board.
const fs = require('node:fs');
const path = require('node:path');
const { buildSync } = require('esbuild');

const MARKER = 'EDUCMS-TEXT-FIRST-PAINT-V1';
const PLACE_MARKER = 'EDUCMS-TEXT-FIRST-PAINT-PLACE';
const CAROUSEL_TAG = '<script src="/templates/_native-image-carousel.js"></script>';
const CHARSET = '<meta charset="utf-8">';

const code = buildSync({
  entryPoints: [path.join(__dirname, 'homebuilder-text-first-paint.ts')], bundle: true, minify: true,
  format: 'iife', target: ['chrome83', 'safari12'], write: false,
}).outputFiles[0].text.trim().replace(/<\//g, '<\\/');
const head = `<script>/*${MARKER}*/${code}</script>`;
const place = `<script>/*${PLACE_MARKER}*/window.__educmsPlaceMovedText&&window.__educmsPlaceMovedText()</script>`;
const OLD = /<script>\/\*EDUCMS-TEXT-FIRST-PAINT-(?:V\d+|PLACE)\*\/[\s\S]*?<\/script>/g;

const check = process.argv.includes('--check');
const root = path.join(__dirname, '../public/templates');
let boards = 0, changed = 0;
const stale = [];

function inject(file) {
  const before = fs.readFileSync(file, 'utf8');
  if (!before.includes(CAROUSEL_TAG)) return;
  boards++;
  const clean = before.replace(OLD, '');
  if (clean.split(CHARSET).length !== 2) throw new Error(`${path.relative(root, file)}: expected exactly one ${CHARSET}`);
  if (clean.split(CAROUSEL_TAG).length !== 2) throw new Error(`${path.relative(root, file)}: expected exactly one ${CAROUSEL_TAG}`);
  // The inline placement call goes right after the board's first body
  // script (the one that sizes, themes and fits the stage) — the fallback for
  // the observer in the <head> part, which places at the checkpoint after
  // that same script. Refuse a board with markup after the first body
  // script: placement there would miss it.
  const body = clean.search(/<body[\s>]/i);
  const firstScript = clean.indexOf('<script', body);
  if (body < 0 || firstScript < 0) throw new Error(`${path.relative(root, file)}: no <body> script`);
  // Strip every script after the first body one, in any letter case, until
  // none is left (a single pass can leave a script assembled from the pieces
  // around one it removed); whatever remains besides </body> is markup.
  let afterScripts = clean.slice(firstScript);
  for (let prev = ''; prev !== afterScripts;) {
    prev = afterScripts;
    afterScripts = afterScripts.replace(/<script\b[\s\S]*?<\/script\b[^>]*>/gi, '');
  }
  afterScripts = afterScripts.replace(/<\/body\s*>[\s\S]*$/i, '').trim();
  if (afterScripts) throw new Error(`${path.relative(root, file)}: markup after the first body script — placement there would miss it`);
  const firstEnd = clean.indexOf('</script>', firstScript) + '</script>'.length;
  if (!/--stage-scale/.test(clean.slice(firstScript, firstEnd))) throw new Error(`${path.relative(root, file)}: the first body script does not size the stage (--stage-scale)`);
  // Function replacers: the inlined code contains `$&`, which a string replacement would expand.
  const withPlace = clean.slice(0, firstEnd) + place + clean.slice(firstEnd);
  const after = withPlace.replace(CHARSET, () => CHARSET + head);
  if (after === before) return;
  if (check) { stale.push(path.relative(root, file)); return; }
  fs.writeFileSync(file, after);
  changed++;
}

function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('_')) continue;
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(file);
    else if (entry.name.endsWith('.html')) inject(file);
  }
}

walk(root);
if (check) {
  if (stale.length) {
    console.error(`${MARKER}: ${stale.length} of ${boards} boards are not current — run node apps/web/scripts/inject-text-first-paint.cjs\n  ${stale.join('\n  ')}`);
    process.exit(1);
  }
  console.log(`${MARKER}: ${boards} boards current`);
} else {
  console.log(`${MARKER}: ${boards} boards load the carousel; updated ${changed}`);
}
