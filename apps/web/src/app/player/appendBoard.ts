/**
 * A board published "combined" (schedule mode `append`) that is alone in its
 * time window.
 *
 * An append playlist adds its items to the rotation of the replace playlist
 * that holds the screen. A board (a full-screen template) has no items to add,
 * so it stays out while a replace playlist is on the screen - that part is
 * unchanged, and the player says so in its log.
 *
 * Alone in its window it used to stay out too: no replace playlist was open,
 * no append playlist had an item, and the screen was black for the whole
 * window while the dashboard called the schedule active (found 2026-12-25: a
 * breakfast menu board published 06:00-16:40 next to a lunch board that starts
 * at 16:40). With nothing else to show, the board is what was scheduled, so it
 * takes the screen.
 *
 * Pure: the answer depends only on the open playlists, in the server's order.
 */
export interface AppendBoardCandidate {
  template?: unknown;
  schedule?: { mode?: string | null } | null;
}

/**
 * @param open            the playlists whose window is open now, in the server's order
 * @param hasWinner       a replace playlist holds the screen
 * @param appendItemCount how many items the open append media playlists would play
 * @returns the board that takes the screen, or null when something else does
 *          (or when nothing was scheduled as a combined board)
 */
export function loneAppendBoard<T extends AppendBoardCandidate>(
  open: readonly T[],
  hasWinner: boolean,
  appendItemCount: number,
): T | null {
  if (hasWinner || appendItemCount > 0) return null;
  return open.find((pl) => pl?.schedule?.mode === 'append' && !!pl.template) ?? null;
}
