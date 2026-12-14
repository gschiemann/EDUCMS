"use client";

// "Put on a screen" from the editor (2026-12-14): what is published is what is
// on the canvas.
//
//  1. A value still being typed is committed, and unsaved work is saved FIRST
//     with the editor's own Save (the button's title says so). A save that does
//     not land (a conflict, an error, an edit made while it ran) publishes
//     nothing: its own bar or chip is already showing.
//  2. The request names the revision on the canvas (the store's
//     `serverUpdatedAt`, which that save just moved). If the design was saved
//     elsewhere since, the API creates nothing (409) and the operator is told,
//     with "Load the newer version" (the editor's own Reload theirs, with all
//     its protection of unsaved work) or "Not now". Neither answer publishes,
//     so Enter never puts an unseen version on a screen. Once the newer
//     version is on the canvas, the editor offers to put THAT version on a
//     screen; focus rests on "Look first", so publishing takes a deliberate
//     press (and goes through the same checks, naming the new revision).
//  3. Work done while the playlist was being created is asked about with the
//     editor's own dialog before the page is left (save and continue, or keep
//     editing). Keeping editing leaves "Put on a screen" working, and the next
//     press goes on with the playlist already made (lib/put-on-screen.ts).
import { appConfirm } from '@/components/ui/app-dialog';
import type { PutOnScreenOptions, PutOnScreenOutcome, PutOnScreenTarget } from '@/lib/put-on-screen';
import { sameRevision } from '@/lib/put-on-screen';
import { useBuilderStore } from './useBuilderStore';
import { commitPendingFieldEdits } from './pending-field-commit';

export interface EditorPutOnScreenDeps {
  template: { id: string; name: string; updatedAt?: string | null };
  /** The Save button's handler (never throws; leaves the store dirty when it did not land). */
  save: () => Promise<void>;
  /** The conflict bar's "Reload theirs" (unsaved work is kept and offered back). */
  reloadTheirs: () => Promise<void>;
  putOnScreen: (target: PutOnScreenTarget, opts?: PutOnScreenOptions) => Promise<PutOnScreenOutcome>;
  /** The `putOnScreen` message namespace. */
  t: (key: string) => string;
}

/** Saves what is unsaved. True when the canvas and the saved copy now agree. */
async function settleUnsaved(save: () => Promise<void>): Promise<boolean> {
  commitPendingFieldEdits(); // a focused field's typed value is part of what is on the canvas
  if (!useBuilderStore.getState().isDirty) return true;
  await save();
  return !useBuilderStore.getState().isDirty;
}

/** One press at a time, dialogs included (see `running` below). */
let running = false;

/**
 * The focused "Put on a screen" control loses focus once the question about a
 * changed design is answered: the dialog gives focus back to the control that
 * opened it, and a reflex Enter there (or WebKit's keypress after the Enter
 * that closed the dialog) would press it again.
 */
function releasePublishFocus() {
  const el = typeof document !== 'undefined' ? (document.activeElement as HTMLElement | null) : null;
  if (el && el !== document.body && /put on a screen|put-on-screen/i.test(`${el.getAttribute('aria-label') ?? ''} ${el.getAttribute('data-put-on-screen') ? 'put-on-screen' : ''} ${el.textContent ?? ''}`)) el.blur();
}

export async function putOnScreenFromEditor(deps: EditorPutOnScreenDeps): Promise<void> {
  // A press while the last one is still asking or loading does nothing.
  if (running) return;
  running = true;
  try {
    await run(deps);
  } finally {
    running = false;
  }
}

async function run(deps: EditorPutOnScreenDeps): Promise<void> {
  const { template, save, reloadTheirs, putOnScreen, t } = deps;
  if (!(await settleUnsaved(save))) return;
  const state = useBuilderStore.getState();
  const reviewed = state.serverUpdatedAt ?? template.updatedAt ?? null;
  const outcome = await putOnScreen(
    { id: template.id, name: state.meta.name || template.name, updatedAt: reviewed },
    {
      beforeLeave: async () => {
        commitPendingFieldEdits();
        if (!useBuilderStore.getState().isDirty) return true;
        const ok = await appConfirm({
          title: t('editedTitle'),
          message: t('editedBody'),
          tone: 'warn',
          confirmLabel: t('saveAndContinue'),
          cancelLabel: t('keepEditing'),
        });
        if (!ok) return false;
        return settleUnsaved(save);
      },
    },
  );
  if (outcome.kind !== 'changed') return;

  const load = await appConfirm({
    title: t('changedTitle'),
    message: t('changedBody'),
    tone: 'warn',
    confirmLabel: t('loadNewer'),
    cancelLabel: t('notNow'),
  });
  // The dialog hands focus back on the next frame; take it off the button.
  await new Promise<void>((r) => (typeof requestAnimationFrame === 'function' ? requestAnimationFrame(() => r()) : r()));
  releasePublishFocus();
  if (!load) return;
  await reloadTheirs();
  releasePublishFocus();
  // Offer to publish only what is now on the canvas: the reload landed (it can
  // fail, or be declined when work was made meanwhile).
  const after = useBuilderStore.getState();
  if (after.isDirty || !after.serverUpdatedAt || sameRevision(after.serverUpdatedAt, reviewed)) return;
  // Asked in the editor's own dialog (a toast would sit below the full-screen
  // editor). Focus rests on "Look first": Enter never publishes from here.
  const publish = await appConfirm({
    title: t('loadedTitle'),
    message: t('loadedBody'),
    tone: 'info',
    confirmLabel: t('publishThis'),
    cancelLabel: t('lookFirst'),
    initialFocus: 'cancel',
  });
  if (publish) await run(deps);
}
