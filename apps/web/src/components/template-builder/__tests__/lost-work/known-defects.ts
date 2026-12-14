/**
 * THE ONE PLACE the lost-work hunt is told about defects it is expected to
 * find (`../lost-work-hunt.test.tsx`, `../lost-work-replays.test.tsx`).
 *
 * One line per owner-reported defect: what it is, the hunt seeds that find it
 * on this base, and the hand-written replay that reproduces it. A seed or a
 * replay listed here is EXPECTED to fail with that defect (and fails the suite
 * if it stops failing that way — "fixed? then delete the line"); everything
 * else must pass.
 *
 * When the fixes for these six are merged:
 *   1. set SERVER_RULES to 'agreed' (the API keeps the version a save names,
 *      and a save that changes nothing changes nothing);
 *   2. delete KNOWN_DEFECTS' entries (leave the array empty).
 * The suite then goes green by the fixes, not by this list.
 */
import type { Rules } from './pretend-server';

export const SERVER_RULES: Rules = 'today';

export interface KnownDefect {
  defect: 1 | 2 | 3 | 4 | 5 | 6;
  what: string;
  seeds: number[];
  replay: string;
}

export const KNOWN_DEFECTS: KnownDefect[] = [
  { defect: 1, what: 'five versions + unsaved edits, restore the OLDEST with "Save, then restore": the save pushes it out, the restore fails TEMPLATE_VERSION_NOT_FOUND', seeds: [121, 123], replay: 'defect 1' },
  { defect: 2, what: 'Ctrl+S with nothing unsaved still saves: each press replaces a different version with an identical one', seeds: [6, 18], replay: 'defect 2' },
  { defect: 3, what: '"Restore and keep a copy" while the browser refuses the write: the restore goes ahead and nothing was kept', seeds: [67, 96], replay: 'defect 3' },
  { defect: 4, what: '"Save as copy" whose design write fails (503), someone saves into the copy, then "Try again" overwrites their work unasked', seeds: [195, 421], replay: 'defect 4' },
  { defect: 5, what: 'four stored drafts, three shown: a save marks all four passed over and the never-shown one is never offered again', seeds: [50, 63], replay: 'defect 5' },
  { defect: 6, what: 'a failed autosave in design B (storage full) deletes the oldest draft in the store — design A\'s kept copy — and still fails', seeds: [10, 11], replay: 'defect 6' },
];

export function knownForSeed(seed: number): KnownDefect | undefined {
  return KNOWN_DEFECTS.find((k) => k.seeds.includes(seed));
}

export function knownForReplay(name: string): KnownDefect | undefined {
  return KNOWN_DEFECTS.find((k) => k.replay === name);
}
