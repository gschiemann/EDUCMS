"use client";

/**
 * Apply a switch or a select AT ONCE (redesign R3, the other half of the one
 * save rule): no Save button, no dirty state — the change goes to the server,
 * a toast confirms it, and the toast carries Undo when the change can be put
 * back.
 *
 *   const applyNow = useApplyNow();
 *   <ToggleRow
 *     checked={enabled}
 *     onChange={(next) => applyNow({
 *       message: next ? t('approvalOn') : t('approvalOff'),
 *       apply: () => setApproval.mutateAsync(next),
 *       undo: () => setApproval.mutateAsync(!next),
 *     })}
 *   />
 *
 * `apply` rejects → an error toast, and the promise this returns rejects too,
 * so an optimistic caller can put its control back. Leave `undo` out when the
 * API cannot reverse the change (a key that was revoked, an invitation that
 * was sent): the toast then has no Undo, which is the honest answer.
 *
 * Toasts are event-driven — nothing here polls or sets a timer of its own.
 */
import { useCallback, useRef } from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';

export interface ApplyNowOptions {
  /** What the toast says once the server has accepted the change. */
  message: string;
  apply: () => unknown | Promise<unknown>;
  /** Puts the previous value back. Omit when the API cannot. */
  undo?: () => unknown | Promise<unknown>;
  /** Replaces the generic "could not save" line. */
  errorMessage?: string;
}

export function useApplyNow(): (options: ApplyNowOptions) => Promise<void> {
  const t = useTranslations('settings.shell');
  // useTranslations returns a new function every render; keep the callback stable.
  const tRef = useRef(t);
  tRef.current = t;
  return useCallback(async ({ message, apply, undo, errorMessage }: ApplyNowOptions) => {
    const tt = tRef.current;
    try {
      await apply();
    } catch (e) {
      toast.error(errorMessage ?? tt('applyFailed'));
      throw e;
    }
    toast.success(message, undo
      ? {
          action: {
            label: tt('undo'),
            onClick: () => {
              void Promise.resolve()
                .then(() => undo())
                .then(() => toast.success(tt('undone')))
                .catch(() => toast.error(tt('undoFailed')));
            },
          },
        }
      : undefined);
  }, []);
}
