/**
 * THE ONE PLACE the lost-work hunt is told about defects it is expected to
 * find (`../lost-work-hunt.test.tsx`, `../lost-work-replays.test.tsx`).
 *
 * The six owner-reported defects are fixed and gone from this list: the hunt
 * now runs with the API as built (`SERVER_RULES = 'agreed'`), and every seed
 * and replay of the six must pass. What is left is what still fails on the
 * fixed editor, one line each: what it is, why it is still here, the hunt
 * seeds that find it and the replay that reproduces it. A seed or replay
 * listed here is EXPECTED to fail with that class (and fails the suite when it
 * stops failing that way — "fixed? then delete the line"); everything else
 * must pass.
 */
import type { Rules } from './pretend-server';

export const SERVER_RULES: Rules = 'agreed';

export interface KnownDefect {
  /** The class `classifyFailure` gives it (driver.tsx DEFECT_NAMES). */
  id: string;
  what: string;
  /** Why it is still here. */
  why: string;
  seeds: number[];
  replay: string;
}

export const KNOWN_DEFECTS: KnownDefect[] = [
  { id: 'N2', what: 'a version restore takes unsaved-work offers off the bar; with the bar gone nothing on screen says they are kept', why: 'handleRestoreVersion keeps only `replaced` offers; "Kept on this device" lists the draft but is shown only inside History', seeds: [2, 3], replay: 'N2 a version restore over a shown offer' },
  { id: 'N5', what: 'unsaved work in a tab left open past 14 days is pruned when the design is next opened', why: 'a draft\'s age is counted from its last write; nothing rewrites it while the tab stays open with no new edits', seeds: [18, 251], replay: 'N5 a tab left open past 14 days' },
  { id: 'C-rev', what: 'an accepted save of an unchanged design (undo back to the saved state, then Save) advances the revision; a design with no version gets one', why: 'a decision, not a defect, until ruled: the API writes every accepted save (`commitDesign`); check C says a save that changes nothing changes nothing', seeds: [22, 25], replay: 'C-rev undo back, then Save' },
  { id: 'N7', what: 'after a version restore, an edit undone and Save: History gets a second copy of the restored version, and the oldest goes', why: 'found by the hunt once N2 and N5 were patched; `writeVersionRow` compares with the NEWEST version only, and after a restore the live design is an older one', seeds: [], replay: 'N7 restore, edit, undo, Save' },
  { id: 'N8', what: 'a restore with "Restore and keep a copy" that does not complete (refused as stale, or its answer lost) while this session\'s draft cannot be rewritten leaves the kept copy stored but never offered', why: 'found by the soak on the fixed editor (60-step seeds 1073, 1161, 1213); `handleRestoreVersion`\'s catch removes the kept copy only when the session draft is rewritten, and never offers it otherwise. Not reached by the 40-step CI seeds; no replay yet', seeds: [], replay: '' },
  { id: 'N6', what: 'seven unanswered drafts of one design: the next open deletes the oldest by count', why: 'closed on the Lead\'s tree (drafts leave by count only when passed over); still open on the scratch merge of the three fix branches', seeds: [69, 78], replay: 'N6 seven unanswered drafts' },
];

export function knownForSeed(seed: number): KnownDefect | undefined {
  return KNOWN_DEFECTS.find((k) => k.seeds.includes(seed));
}

export function knownForReplay(name: string): KnownDefect | undefined {
  return KNOWN_DEFECTS.find((k) => k.replay === name);
}
