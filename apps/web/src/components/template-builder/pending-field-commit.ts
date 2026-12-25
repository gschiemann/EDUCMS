/**
 * Fields that hold what the operator is typing as a local draft, and write it
 * to the store only on blur or Enter (Properties' number fields: a half-typed
 * "1" must not resize the canvas). A save that runs while such a field still
 * has focus — Ctrl/Cmd+S, or anything that calls the save without moving
 * focus — must first write that draft, or it saves the previous value while
 * the field shows the new one.
 *
 * A field registers a commit function while it holds a draft; every save
 * path calls `commitPendingFieldEdits()` first. The commit writes the value
 * through the field's normal path (same clamping, same single undo step) and
 * leaves focus where it is. An invalid draft is corrected the way a blur
 * would correct it, so the save carries what the field then shows.
 */

type Commit = () => void;

const pending = new Set<Commit>();

/** Register a draft's commit. Returns the unregister function. */
export function registerPendingFieldCommit(commit: Commit): () => void {
  pending.add(commit);
  return () => { pending.delete(commit); };
}

/** Write every in-progress field draft to the store. Safe to call any time. */
export function commitPendingFieldEdits(): void {
  for (const commit of Array.from(pending)) {
    try {
      commit();
    } catch {
      // One field failing to commit must not stop the save or the others.
    }
  }
}
