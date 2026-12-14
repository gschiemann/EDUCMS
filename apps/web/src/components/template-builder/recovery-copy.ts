/**
 * What the editor says and offers when the copy kept on this device could not
 * be written (owner-reported defects, 2026-12-14).
 *
 * The rule BuilderShell follows: nothing replaces unsaved work unless a copy
 * of exactly that work is verified to be stored (`writeKeptCopy` returned
 * `ok: true`: written and read back), or the operator has just said, in so
 * many words, to discard it. When the copy fails, nothing has been replaced
 * and nothing has been sent; this question is how the operator is told why
 * and offered what is safe. The "lose my changes" answer is always the
 * alternate, differently worded third choice — never the default.
 *
 *   restore — a version restore: confirm = "Save, then restore"
 *   reload  — "Reload theirs":   confirm = "Save as copy"
 *   draft   — restoring kept changes over newer unsaved work: "Save as copy"
 *   late    — work typed while a restore was out (the restore has landed on
 *             the server; the canvas still shows the work): "Save as copy"
 */
import { appChoose, type AppChoice } from '@/components/ui/app-dialog';
import type { DraftStoreProblem } from './draft-storage';

// next-intl's translator for the `builderRecovery` namespace.
type Translate = (key: string, values?: Record<string, string | number>) => string;

export type CopyFailedCase = 'restore' | 'reload' | 'draft' | 'late';

const REASON_KEY: Record<DraftStoreProblem, string> = {
  full: 'copyFailedFull',
  'too-large': 'copyFailedTooLarge',
  blocked: 'copyFailedBlocked',
};

const BACKUP_KEY: Record<DraftStoreProblem, string> = {
  full: 'backupFailedFull',
  'too-large': 'backupFailedTooLarge',
  blocked: 'backupFailedBlocked',
};

/** The sentence that says why this device could not keep the changes. */
export const copyFailedReason = (t: Translate, reason: DraftStoreProblem) => t(REASON_KEY[reason]);
/** The standing notice's first sentence: the changes are NOT being backed up, and why. */
export const backupFailedReason = (t: Translate, reason: DraftStoreProblem) => t(BACKUP_KEY[reason]);

/** The words of the question, by case (exported for the tests and the handoff). */
export function copyFailedQuestion(t: Translate, what: CopyFailedCase, reason: DraftStoreProblem) {
  const next = { restore: 'copyFailedRestoreNext', reload: 'copyFailedReloadNext', draft: 'copyFailedDraftNext', late: 'copyFailedLateNext' }[what];
  return {
    title: t(what === 'late' ? 'copyFailedLateTitle' : 'copyFailedTitle'),
    message: `${copyFailedReason(t, reason)} ${t(next)}`,
    tone: 'warn' as const,
    confirmLabel: t(what === 'restore' ? 'saveThenRestore' : 'saveAsCopy'),
    alternateLabel: t({ restore: 'copyFailedRestoreLose', reload: 'copyFailedReloadLose', draft: 'copyFailedRestoreLose', late: 'copyFailedLateLose' }[what]),
    cancelLabel: t('keepEditing'),
  };
}

/**
 * 'confirm' — the safe way through (save first / save as a copy);
 * 'alternate' — go ahead and lose the changes (said in so many words);
 * 'cancel' — keep editing: nothing changes.
 */
export function askWhenCopyFails(t: Translate, what: CopyFailedCase, reason: DraftStoreProblem): Promise<AppChoice> {
  return appChoose(copyFailedQuestion(t, what, reason));
}
