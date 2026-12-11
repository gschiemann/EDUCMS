'use client';

import { useEffect, useRef } from 'react';
import type { UploadItem, UploadPhase } from '@/lib/upload-job-store';

/** How long a finished, all-good batch stays on screen before it tidies itself away. */
export const UPLOAD_AUTO_DISMISS_MS = 4_000;

const DONE: readonly UploadPhase[] = ['success', 'pending-review'];

/** Every row finished and none failed — the only state that dismisses itself. */
export function uploadsAllSucceeded(items: readonly Pick<UploadItem, 'phase'>[]): boolean {
  return items.length > 0 && items.every(item => DONE.includes(item.phase));
}

/** Nothing is waiting, sending or being checked — a close button may clear the window. */
export function uploadsSettled(items: readonly Pick<UploadItem, 'phase'>[]): boolean {
  return items.every(item => DONE.includes(item.phase) || item.phase === 'error');
}

/**
 * The uploads window used to stay until someone pressed "Clear" (2026-12-11
 * owner report: "it never goes away, even after navigating" — the jobs live in
 * an app-wide store, so returning to the page showed the same finished list).
 *
 * Once every row has succeeded, the rows that were on screen are cleared after
 * `delayMs`. A single timer, armed only by that state and cancelled by any
 * change to it (a new file, a retry) — no polling. A failed row keeps the
 * window open so the failure stays readable; the window's close button
 * dismisses it then.
 */
export function useUploadAutoDismiss(
  items: readonly UploadItem[],
  clear: (ids: string[]) => void,
  delayMs: number = UPLOAD_AUTO_DISMISS_MS,
) {
  const clearRef = useRef(clear);
  useEffect(() => { clearRef.current = clear; }, [clear]);
  const done = uploadsAllSucceeded(items);
  // The ids decide WHICH rows the timer may clear; a row added later is not one of them.
  const key = done ? items.map(item => item.id).join('|') : '';
  useEffect(() => {
    if (!key) return;
    const ids = key.split('|');
    const timer = setTimeout(() => clearRef.current(ids), delayMs);
    return () => clearTimeout(timer);
  }, [key, delayMs]);
}
