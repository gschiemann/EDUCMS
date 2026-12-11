/**
 * Tap tallies for the touch engagement widgets (Feedback smileys, Trivia,
 * Spin-to-Win).
 *
 * This is the same tally path the Quick Poll widget uses on the glass
 * (`QuickPollWidget` in WidgetRenderer.tsx): every tap adds one to a count
 * held ON THIS SCREEN. Quick Poll has no server endpoint (its own comment
 * names the missing `POST /polls/:id/vote`), so neither do these — no new
 * endpoint, no schema change, nothing leaves the screen. The one difference
 * is where the count lives: Quick Poll keeps it in component state, which a
 * page change or the player's idle return throws away; here it lives in this
 * module for the life of the player page, keyed by the widget's own content,
 * so a smiley tally survives the kiosk going back to its start page.
 *
 * Counts are anonymous: a choice key ("5", "right", "Free drink"), never a
 * person. Tests mock `recordTally`.
 */

export type Tally = Readonly<Record<string, number>>;

const store = new Map<string, Record<string, number>>();

/** Pure: a new tally with one more vote for `choice`. */
export function addVote(tally: Tally, choice: string): Tally {
  return { ...tally, [choice]: (tally[choice] ?? 0) + 1 };
}

/** Total votes in a tally. */
export function tallyTotal(tally: Tally): number {
  let n = 0;
  for (const v of Object.values(tally)) n += v;
  return n;
}

/** Whole-number share (0–100) of `choice`; 0 when nothing has been counted. */
export function tallyShare(tally: Tally, choice: string): number {
  const total = tallyTotal(tally);
  return total ? Math.round(((tally[choice] ?? 0) / total) * 100) : 0;
}

/** Count one tap for `choice` under `key`; returns the tally after the tap. */
export function recordTally(key: string, choice: string): Tally {
  const next = addVote(store.get(key) ?? {}, choice);
  store.set(key, { ...next });
  return next;
}

/** The tally under `key` (empty when nothing was counted yet). */
export function readTally(key: string): Tally {
  return { ...(store.get(key) ?? {}) };
}

/** Test seam: forget every tally. */
export function __resetTallies(): void {
  store.clear();
}
