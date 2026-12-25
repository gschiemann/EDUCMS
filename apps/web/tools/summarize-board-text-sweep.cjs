#!/usr/bin/env node
/**
 * Summarise a report written by `board-text-click-sweep.spec.ts`
 * (`BOARD_TEXT_SWEEP_REPORT=<file>`: one JSON line per board).
 *
 *   node apps/web/tools/summarize-board-text-sweep.cjs <report.jsonl> [--fields]
 *
 * Prints the fields clicked, how each was asserted (its centre answered, or —
 * its centre did not — every visible point of its words), every miss with the
 * board and key, every point that was on two fields' painted words, every
 * point left out because the board moved over it or an empty picture slot is
 * on top of it, and the excused fields per
 * reason. `--fields` also names
 * every excused field, one per line: `reason  board  key`.
 */
const fs = require('fs');

const file = process.argv[2];
if (!file) { console.error('usage: summarize-board-text-sweep.cjs <report.jsonl> [--fields]'); process.exit(2); }
const rows = fs.readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));

const boards = new Set();
let fields = 0, centre = 0, visible = 0, visiblePoints = 0;
const misses = [];
const shared = [];
const centreOther = [];
const moved = [];
const emptyPic = [];
let pausedN = 0;
const excused = new Map();
for (const { board, clicks } of rows) {
  boards.add(board);
  for (const c of clicks) {
    fields++;
    if (c.paused) pausedN++;
    if (c.centre) centreOther.push(`${board}  ${c.key}  centre -> ${c.centre.reported ?? '(nothing)'}; then ${c.excused ? 'excused ' + c.excused : (c.points || []).length + ' visible points clicked'}`);
    if (c.excused) {
      if (!excused.has(c.excused)) excused.set(c.excused, []);
      excused.get(c.excused).push(`${board}  ${c.key}`);
      continue;
    }
    if (c.obscured) { // a report from before the visible-words pass: obscured, not classified
      if (!excused.has('obscured (unclassified)')) excused.set('obscured (unclassified)', []);
      excused.get('obscured (unclassified)').push(`${board}  ${c.key}`);
      continue;
    }
    if (c.via === 'visible-words') {
      visible++; visiblePoints += c.points.length;
      for (const p of c.points) if (p.shared) shared.push(`${board}  ${c.key}  (${p.x},${p.y}) -> ${p.shared}`);
      for (const p of c.points) if (p.emptyPicture) emptyPic.push(`${board}  ${c.key}  (${p.x},${p.y}) answered ${p.emptyPicture}, an empty picture slot on top`);
      for (const p of c.points) if (p.moved) moved.push(`${board}  ${c.key}  (${p.x},${p.y}) answered ${p.reported ?? '(nothing)'}; on a second look the words were not visible there`);
    } else centre++;
    const bad = c.via === 'visible-words'
      ? c.points.filter((p) => !p.moved && !p.emptyPicture && (!p.reported || !p.accepted.includes(p.reported)))
      : (c.reported !== c.expected ? [c] : []);
    if (bad.length) {
      misses.push(c.via === 'visible-words'
        ? `${board}  ${c.key}  ${bad.length}/${c.points.length} visible points -> ${[...new Set(bad.map((p) => p.reported ?? '(nothing)'))].join(', ')}  [on top: ${[...new Set(bad.map((p) => p.top))].join(' | ')}]`
        : `${board}  ${c.key}  centre -> ${c.reported ?? '(nothing)'} (expected ${c.expected})`);
    }
  }
}
const nExcused = [...excused.values()].reduce((n, l) => n + l.length, 0);
console.log(`boards ${boards.size} · text fields ${fields} · asserted ${centre + visible} (centre ${centre}, visible words ${visible} with ${visiblePoints} points clicked, ${shared.length} of them shared) · excused ${nExcused} · misses ${misses.length}`);
for (const [reason, list] of [...excused.entries()].sort()) console.log(`  excused ${reason}: ${list.length}`);
if (pausedN) console.log(`  fields read with the board's animations paused (their words never held still): ${pausedN}`);
if (misses.length) {
  console.log('\nmisses (board  key  what answered):');
  for (const m of misses.sort()) console.log('  ' + m);
}
if (shared.length) {
  console.log('\npoints on two fields\' painted words (board  key  point -> the field that answered):');
  for (const l of shared.sort()) console.log('  ' + l);
}
if (emptyPic.length) {
  console.log('\npoints not asserted because an empty picture slot is on top and answered (board  key  point):');
  for (const l of emptyPic.sort()) console.log('  ' + l);
}
if (moved.length) {
  console.log('\npoints not asserted because the board moved over them (board  key  point):');
  for (const l of moved.sort()) console.log('  ' + l);
}
if (centreOther.length) {
  console.log('\nfields whose centre answered as another field, then judged by their visible words:');
  for (const l of centreOther.sort()) console.log('  ' + l);
}
if (process.argv.includes('--fields')) {
  console.log('\nexcused fields (reason  board  key):');
  for (const [reason, list] of [...excused.entries()].sort()) for (const l of list.sort()) console.log(`  ${reason}  ${l}`);
}
