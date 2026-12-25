/**
 * A CLICK ON A BOARD WAITS FOR THE ROW THAT ANSWERS IT (2026-12-14).
 *
 * A click on an editable part of a packaged board arrives as a message
 * (`educms-field-click`). The row that answers it lives in the Properties
 * panel, and it is not always there when the message arrives:
 *
 *   - the panel may have to mount first (the click came from another tab);
 *   - the board editor inside it is a chunk loaded on demand;
 *   - that editor lists a board's texts only after it has read the board's
 *     file over the network.
 *
 * The builder used to replay the click once, 60 ms after switching tabs, and
 * an editor without its rows dropped whatever it heard. Everything above had
 * to finish inside those 60 ms; when it did not, the first click did nothing.
 *
 * Here no timer decides. The newest unanswered click waits in this module:
 *
 *   - the builder holds every board click it hears (`holdBoardClick`), and so
 *     does an editor that hears one it cannot answer yet;
 *   - an editor that puts the caret in the click's row says so
 *     (`boardClickAnswered`);
 *   - an editor whose rows appear later, or that mounts later, asks for the
 *     click still waiting (`waitingBoardClick`) and answers it then;
 *   - a newer click takes the place of a waiting one;
 *   - anything else the operator does in the builder ends the wait
 *     (`dropBoardClick`): a caret must not jump into a board text while the
 *     operator is typing somewhere else;
 *   - a click nobody could answer is forgotten after `BOARD_CLICK_WAIT_MS`.
 */

export interface BoardFieldClick {
  type: 'educms-field-click';
  key: string;
  kind?: string;
  [extra: string]: unknown;
}

export interface WaitingBoardClick {
  data: BoardFieldClick;
  /** The zone whose board was clicked, when the builder could tell. */
  zoneId: string | null;
  at: number;
}

/** How long a click may wait for its row. Long enough for a slow connection
 *  to deliver the board; short enough that the answer still belongs to it. */
export const BOARD_CLICK_WAIT_MS = 10_000;

let waiting: WaitingBoardClick | null = null;
// Message objects already answered. The builder and an editor hear the same
// message in an order nobody controls, so "answered" has to be remembered for
// the listener that runs second.
let answered = new WeakSet<object>();

/** A board click nobody has answered yet waits here. */
export function holdBoardClick(data: BoardFieldClick, zoneId: string | null = null, at: number = Date.now()): void {
  if (answered.has(data)) return;
  // The same message heard by a second listener keeps what the first knew.
  if (waiting?.data === data) {
    if (zoneId && !waiting.zoneId) waiting = { ...waiting, zoneId };
    return;
  }
  waiting = { data, zoneId, at };
}

/** An editor opened the row of this click. */
export function boardClickAnswered(data: unknown): void {
  if (!data || typeof data !== 'object') return;
  answered.add(data);
  if (waiting?.data === data) waiting = null;
}

/** The click still waiting for its row, if there is one and it is not too old. */
export function waitingBoardClick(now: number = Date.now()): WaitingBoardClick | null {
  if (waiting && now - waiting.at > BOARD_CLICK_WAIT_MS) waiting = null;
  return waiting;
}

/** The operator went on to something else: the click is not answered late. */
export function dropBoardClick(): void {
  waiting = null;
}

/** Tests only. */
export function resetBoardClickHandoff(): void {
  waiting = null;
  answered = new WeakSet<object>();
}
