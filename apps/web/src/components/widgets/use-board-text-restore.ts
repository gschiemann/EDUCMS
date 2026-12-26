'use client';

import { useEffect, useRef, type RefObject } from 'react';

/** A board's page is loaded again at most once in this time. */
export const BOARD_RELOAD_MIN_MS = 60_000;
/** While the board's page does not answer, the wait doubles up to this. */
export const BOARD_ASK_MAX_MS = 15 * 60_000;
const PAGE_ANSWER_TIMEOUT_MS = 10_000;

/** Is the board's page there to be loaded? Off line, the frame keeps what it has. */
async function pageAnswers(src: string): Promise<boolean> {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const giveUp = setTimeout(() => { controller?.abort(); }, PAGE_ANSWER_TIMEOUT_MS);
  try {
    const res = await fetch(src, { mode: 'no-cors', signal: controller?.signal });
    return res.ok || res.type === 'opaque';
  } catch {
    return false;
  } finally {
    clearTimeout(giveUp);
  }
}

/**
 * A packaged board writes live values over its own text and has no way back to
 * it. When something it was given is no longer in the current answer (an item
 * left the menu, the menu is empty, the source was taken away), its page is
 * loaded again: same frame, same address, so its own text returns, and the load
 * listeners send it what is still live.
 *
 * `written` names what the board is being given now; null = no live menu. A
 * failed request must not change it: the last answer stands.
 *
 * Bounds: one attempt per BOARD_RELOAD_MIN_MS. Until its turn the board keeps
 * the old value, and a value that comes back in the meantime cancels the
 * reload. The page is asked for first; if it does not answer, nothing on the
 * glass changes and the wait grows (1, 2, 4, 8, then 15 minutes) until it
 * does, or until nothing is left to restore.
 */
export function useBoardTextRestore(
  frameRef: RefObject<HTMLIFrameElement | null>,
  written: ReadonlySet<string> | null,
): void {
  const frame = useRef<HTMLIFrameElement | null>(null);
  const onBoard = useRef<Set<string>>(new Set());
  const current = useRef<ReadonlySet<string> | null>(null);
  // performance.now(), not the wall clock: a kiosk's clock can jump.
  const lastAttempt = useRef<number | null>(null);
  /** Asks in a row that got no answer; they alone make the wait longer. */
  const misses = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const asking = useRef(false);
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
    };
  }, []);

  useEffect(() => {
    const el = frameRef.current;
    // A new frame starts with the board's own text, and was given the answer
    // that stood when it was made.
    if (el !== frame.current) {
      frame.current = el;
      onBoard.current = new Set(current.current ?? []);
    }
    current.current = written;
    written?.forEach((k) => onBoard.current.add(k));

    const somethingLeft = () =>
      Array.from(onBoard.current).some((k) => !current.current?.has(k));

    const attempt = async () => {
      if (!mounted.current || asking.current) return;
      if (!somethingLeft()) {
        // All is right again: a later loss waits the short turn, not the long one.
        misses.current = 0;
        if (timer.current) clearTimeout(timer.current);
        timer.current = null;
        return;
      }
      if (timer.current) return;
      const waited = lastAttempt.current === null ? Infinity : performance.now() - lastAttempt.current;
      const turn = Math.min(BOARD_RELOAD_MIN_MS * 2 ** Math.max(0, misses.current - 1), BOARD_ASK_MAX_MS);
      if (waited < turn) {
        timer.current = setTimeout(() => { timer.current = null; void attempt(); }, turn - waited);
        return;
      }
      const target = frameRef.current;
      const src = target?.getAttribute('src');
      if (!target || !src) return;
      lastAttempt.current = performance.now();
      asking.current = true;
      const there = await pageAnswers(src);
      asking.current = false;
      misses.current = there ? 0 : misses.current + 1;
      // The board may have been edited, removed or put right while we asked.
      if (there && mounted.current && frameRef.current === target && somethingLeft()) {
        onBoard.current = new Set(current.current ?? []);
        target.setAttribute('src', src);
      } else {
        void attempt();
      }
    };
    void attempt();
  }, [frameRef, written]);
}
