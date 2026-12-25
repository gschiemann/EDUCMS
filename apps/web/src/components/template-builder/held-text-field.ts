import { useEffect } from 'react';
import { registerPendingFieldCommit } from './pending-field-commit';
import { useBuilderStore } from './useBuilderStore';

/**
 * 2026-12-13 (owner-reported) — a Properties text field that keeps what is
 * typed as a local draft and writes it only when you leave the field (the
 * image URL box, the weather location box). While its draft differs from the
 * stored value:
 *  - the template counts as unsaved from the first keystroke (the unsaved
 *    indicator shows and the leave/reload warning is armed);
 *  - a save that runs with the caret still in the field (Ctrl/Cmd+S) writes
 *    the draft first, through the field's own write, so it stays one undo
 *    step (./pending-field-commit.ts).
 * When the draft ends without a write (typed back to what was there, or the
 * field went away), the unsaved state it caused alone is given back.
 *
 * The autosave draft does not carry this field's typed text: it holds the
 * last written state. Only canvas text (BuilderZone) has a draftable value.
 */
export function useHeldTextField(holding: boolean, commit: () => void): void {
  // Re-registered after every render, so it always commits this render's
  // draft against this render's value.
  useEffect(() => {
    if (!holding) return undefined;
    let done = false;
    return registerPendingFieldCommit(() => {
      if (done) return;
      done = true;
      commit();
    });
  });
  useEffect(() => {
    if (!holding) return undefined;
    useBuilderStore.getState().noteTextInProgress(null, null);
    return () => { useBuilderStore.getState().endTextInProgress(true); };
  }, [holding]);
}
