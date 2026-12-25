#!/usr/bin/env node
/**
 * Bake the additive edit-mode click resolver (EDUCMS-CLICK-RESOLVE-V1 — the
 * rule is written in `board-click-resolver.cjs`) into the boards named on the
 * command line: paths relative to `apps/web/public/templates`, or absolute.
 *
 *   node apps/web/scripts/inject-click-resolver.cjs signage/bar/02-cocktail-menu.html kiosk/qsr.html
 *   node apps/web/scripts/inject-click-resolver.cjs --list   # the boards that carry it
 *
 * It is given only to the boards on which a click on visible text did not
 * reach that text (the full `board-text-click-sweep.spec.ts` run names them);
 * every other board, and every existing shim, is left byte-for-byte as it is.
 * The block goes just before `</head>`. Idempotent: a board that already
 * carries this version is skipped; an older version of the block is replaced.
 */
const fs = require('fs');
const path = require('path');
const { MARKER, BLOCK } = require('./board-click-resolver.cjs');

const ROOT = path.resolve(__dirname, '../public/templates');
const OLD_MARKERS = []; // earlier EDUCMS-CLICK-RESOLVE-V<n> markers, once there are some

function walk(dir) {
  let out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name.startsWith('_')) continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) out = out.concat(walk(full));
    else if (e.name.endsWith('.html')) out.push(full);
  }
  return out;
}

const args = process.argv.slice(2);
if (args.includes('--list')) {
  for (const f of walk(ROOT).sort()) if (fs.readFileSync(f, 'utf8').includes(MARKER)) console.log(path.relative(ROOT, f));
  process.exit(0);
}
if (!args.length) {
  console.error('usage: inject-click-resolver.cjs <board.html> [...]   (paths under apps/web/public/templates)');
  process.exit(2);
}

let injected = 0, replaced = 0, skipped = 0;
for (const arg of args) {
  const file = path.isAbsolute(arg) ? arg : path.join(ROOT, arg);
  let html = fs.readFileSync(file, 'utf8');
  if (html.includes(MARKER)) { skipped++; continue; }
  let had = false;
  for (const old of OLD_MARKERS) {
    const re = new RegExp(`<script>/\\*${old}\\*/[\\s\\S]*?</script>\\n?`, 'g');
    if (re.test(html)) { html = html.replace(re, ''); had = true; }
  }
  const idx = html.search(/<\/head>/i);
  if (idx === -1) { console.error(`no </head> in ${arg} — nothing written`); process.exit(1); }
  html = html.slice(0, idx) + BLOCK + '\n' + html.slice(idx);
  fs.writeFileSync(file, html);
  if (had) replaced++; else injected++;
}
console.log(`click-resolver ${MARKER}: injected ${injected}, replaced ${replaced}, skipped ${skipped} up-to-date (of ${args.length} named)`);
