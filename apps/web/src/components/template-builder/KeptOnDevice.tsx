'use client';

/**
 * Two surfaces for what this browser keeps for a design (owner-reported
 * defects, 2026-12-14). Mounted by BuilderShell only.
 *
 * BackupFailedNotice — a standing notice (not a toast) while the autosave
 *   cannot store the unsaved changes on this device: what is happening, why,
 *   and the ways out. Saving does not depend on this storage.
 *
 * KeptOnDeviceDialog — EVERY stored draft and kept copy of the design, each
 *   with when it was written, whether it is older than the current saved copy,
 *   and Restore / Discard. Reachable from the recovery bar and from History,
 *   so nothing kept on this device is ever out of reach. Opening and closing
 *   it only READS storage: it writes nothing and marks nothing unsaved.
 *   An entry that belongs to this design open in ANOTHER tab is listed and
 *   named as such, with no buttons: that tab is still writing it, so Discard
 *   here would delete the other tab's only recovery copy, and Restore here
 *   would fork work that is still being done there (found in review).
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { AlertTriangle, X } from 'lucide-react';
import { listDrafts, countDrafts, draftStanding, type DraftOffer, type StoredDraft } from './draft-sessions';
import type { DraftStoreProblem } from './draft-storage';
import { backupFailedReason } from './recovery-copy';

export function BackupFailedNotice({ reason, onSave, onSaveAs }: { reason: DraftStoreProblem; onSave: () => void; onSaveAs: () => void }) {
  const t = useTranslations('builderRecovery');
  return (
    <div data-testid="backup-failed-notice" role="alert" className="shrink-0 flex items-center gap-3 px-4 py-2.5 bg-rose-50 border-b border-rose-200">
      <AlertTriangle className="w-4 h-4 shrink-0 text-rose-500" aria-hidden />
      <p className="text-xs font-medium text-rose-900 flex-1 min-w-0">
        <span className="font-bold">{backupFailedReason(t, reason)}</span>{' '}{t('backupFailedNext')}
      </p>
      <button
        type="button"
        onClick={onSaveAs}
        className="shrink-0 px-3 py-1.5 bg-white border border-rose-200 hover:bg-rose-100 text-rose-700 text-xs font-bold rounded-lg transition-colors focus:outline-none focus:ring-2 focus:ring-rose-400"
      >
        {t('saveAsCopy')}
      </button>
      <button
        type="button"
        onClick={onSave}
        className="shrink-0 px-3 py-1.5 bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold rounded-lg transition-colors focus:outline-none focus:ring-2 focus:ring-rose-400"
      >
        {t('save')}
      </button>
    </div>
  );
}

/**
 * How many entries this device keeps for a design (a key count, no parsing),
 * counted again when the offers change or History or the list opens.
 */
export function useKeptCount(templateId: string | readonly string[], offers: unknown, historyOpen: boolean, listOpen: boolean, owner?: string | null): number {
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the others say when to count again
  return useMemo(() => countDrafts(templateId, owner), [templateId, owner, offers, historyOpen, listOpen]);
}

function rowLabelKey(stored: StoredDraft, onScreen: boolean): string {
  if (onScreen) return 'keptRowOnScreen';
  if (stored.draft.kind !== 'replaced') return 'keptRowUnsaved';
  if (stored.draft.replacedBy === 'saved-copy') return 'keptRowBeforeReload';
  if (stored.draft.replacedBy === 'draft') return 'keptRowBeforeDraft';
  return 'keptRowBeforeRestore';
}

export function KeptOnDeviceDialog({
  templateId, owner, serverUpdatedAt, isOwnSession, liveElsewhere, shownKeys, ageText, onRestore, onDiscard, onClose,
}: {
  templateId: string | readonly string[];
  /** Whose entries to list (draftOwner): another person's are not shown. */
  owner?: string | null;
  serverUpdatedAt: string | null;
  /** True for this editor's own writing session (its draft is the canvas). */
  isOwnSession: (sessionId: string) => boolean;
  /** Writing sessions of this design that are open in other tabs right now. */
  liveElsewhere: ReadonlySet<string>;
  /** Offers on the recovery bar with buttons right now. */
  shownKeys: ReadonlySet<string>;
  ageText: (ts: number) => string;
  onRestore: (offer: DraftOffer) => void;
  /** Resolves true when the entry was removed. */
  onDiscard: (offer: DraftOffer, opts: { neverShown: boolean }) => Promise<boolean>;
  onClose: () => void;
}) {
  const t = useTranslations('builderRecovery');
  const [rev, setRev] = useState(0);
  const closeRef = useRef<HTMLButtonElement | null>(null);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `rev` re-reads after a discard
  const items = useMemo(() => listDrafts(templateId, owner), [templateId, owner, rev]);
  const onCloseRef = useRef(onClose);
  useEffect(() => { onCloseRef.current = onClose; }, [onClose]);
  // On open: focus goes to Close; on close it goes back where it was.
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    // Escape closes the list (and only the list: the editor's own Escape
    // handling does not see it).
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      onCloseRef.current();
    };
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      opener?.focus?.();
    };
  }, []);

  return (
    <>
      <div className="fixed top-0 right-0 bottom-0 left-0 z-[1100] bg-slate-900/20" onClick={onClose} aria-hidden />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="kept-on-device-title"
        data-builder-overlay-id="kept-on-device"
        className="fixed right-4 top-16 z-[1101] w-96 max-w-[calc(100vw-2rem)] max-h-[75vh] overflow-y-auto bg-white border border-slate-200 rounded-xl shadow-xl"
      >
        <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
          <h3 id="kept-on-device-title" className="text-sm font-bold text-slate-800">{t('keptListTitle')}</h3>
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            aria-label={t('close')}
            className="p-1 hover:bg-slate-100 rounded text-slate-400 hover:text-slate-600 focus:outline-none focus:ring-2 focus:ring-indigo-400"
          >
            <X className="w-3.5 h-3.5" aria-hidden />
          </button>
        </div>
        <p className="px-4 pt-3 text-[11px] text-slate-500">{t('keptListIntro')}</p>
        <ul className="p-2">
          {items.length === 0 && <li className="text-xs text-slate-400 px-2 py-3 text-center">{t('keptListEmpty')}</li>}
          {items.map((stored) => {
            const onScreen = isOwnSession(stored.draft.sessionId) && stored.draft.kind !== 'replaced';
            // The same test offerableDrafts applies to the bar: whatever a
            // live session in another tab wrote is that tab's to answer.
            const otherTab = !isOwnSession(stored.draft.sessionId) && liveElsewhere.has(stored.draft.sessionId);
            const standing = draftStanding(stored.draft, serverUpdatedAt);
            const offer: DraftOffer = { ...stored, standing };
            const what = t(otherTab && stored.draft.kind !== 'replaced' ? 'keptRowOtherTab' : rowLabelKey(stored, onScreen), { age: ageText(stored.draft.savedAt) });
            const neverShown = stored.draft.kind !== 'replaced' && !stored.draft.passedOverAt && !shownKeys.has(stored.key);
            return (
              <li key={stored.key} data-testid="kept-item" data-draft-key={stored.key} data-other-tab={otherTab ? 'true' : undefined} className="px-2 py-2 rounded-lg hover:bg-slate-50">
                <p className="text-xs font-semibold text-slate-700" title={new Date(stored.draft.savedAt).toLocaleString()}>
                  {what}{' '}
                  <span className="font-normal text-slate-500">({t('keptRowElements', { count: stored.draft.zones.length })})</span>
                </p>
                <p className="text-[11px] text-slate-500">
                  {standing === 'current' ? t('keptRowCurrent') : t('keptRowOlder')}
                  {stored.draft.passedOverAt && stored.draft.kind !== 'replaced' ? <>{' '}{t('keptRowHidden')}</> : null}
                </p>
                {otherTab && <p className="mt-1 text-[11px] font-medium text-amber-700">{t('keptRowOtherTabNote')}</p>}
                {!onScreen && !otherTab && (
                  <div className="mt-1.5 flex justify-end">
                    <button
                      type="button"
                      aria-label={t('discardItem', { what })}
                      onClick={async () => { if (await onDiscard(offer, { neverShown })) setRev((r) => r + 1); }}
                      className="px-2.5 py-1 bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 text-[11px] font-bold rounded-lg transition-colors focus:outline-none focus:ring-2 focus:ring-indigo-400"
                    >
                      {t('discard')}
                    </button>
                    <button
                      type="button"
                      aria-label={t('restoreItem', { what })}
                      onClick={() => { onClose(); onRestore(offer); }}
                      className="ml-2 px-2.5 py-1 bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-bold rounded-lg transition-colors focus:outline-none focus:ring-2 focus:ring-indigo-400"
                    >
                      {t('restore')}
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </div>
    </>
  );
}
