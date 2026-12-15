/**
 * THE ONE PLACE the lost-work hunt is told about defects it is expected to
 * find (`../lost-work-hunt.test.tsx`, `../lost-work-replays.test.tsx`).
 *
 * The six owner-reported defects and the classes the hunt found since (N1–N8,
 * C-rev as first found) are fixed, and the hunt runs with the API as built
 * (`SERVER_RULES = 'agreed'`). What is left is a path found later and not yet
 * fixed, one line each: what it is, why it is still here, the hunt seeds that
 * find it and the replay that reproduces it. A seed or replay listed here is
 * EXPECTED to fail with that class (and fails the suite when it stops failing
 * that way — "fixed? then delete the line"); everything else must pass.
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
  { id: 'N5', what: 'an autosave refused by the browser, then storage recovers and the tab closes: the unsaved work is not written and is lost', why: 'found by a fresh-seed probe on the fixed editor (40-step seeds 3039, 3154, 3252, 3299); the failed write leaves no timer pending, and `pagehide` / `visibilitychange` write only a pending draft (`createAutosaveScheduler` `flushPending`). Not one of the classes this branch was asked to fix', seeds: [], replay: 'N5b a failed autosave, then the tab closes' },
  { id: 'C-rev', what: 'a Save whose answer is lost, "Try again" refused as a conflict with that save, then Overwrite sends the identical design: the revision advances', why: 'found by a fresh-seed probe on the fixed editor; the client cannot know the server already holds its design, and Overwrite always sends (`saveHasWork`). Closing it needs the API to skip a write equal to the live design, or the client to read the copy first — a decision for the Lead', seeds: [], replay: 'C-rev Overwrite after a lost answer' },
];

export function knownForSeed(seed: number): KnownDefect | undefined {
  return KNOWN_DEFECTS.find((k) => k.seeds.includes(seed));
}

export function knownForReplay(name: string): KnownDefect | undefined {
  return KNOWN_DEFECTS.find((k) => k.replay === name);
}
