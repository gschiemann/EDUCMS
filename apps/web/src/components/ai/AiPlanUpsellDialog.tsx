'use client';

/**
 * The AI entry point's answer when AI is not available yet (2026-12-05).
 *
 * The Templates page's "Generate with AI" (the hero button, the empty-state CTA and the create
 * flow's "Describe it instead") asks the cached `/ai/key` status first. Three answers:
 *
 *   'open'        a key is usable (ours on the AI plan or a trial, or the organisation's own) → open the generator
 *   'upsell'      our key exists but the organisation is not on the AI plan → this dialog, with the
 *                 SAME AiPlanUpsell card every other AI surface shows (Add AI · Connect my own key)
 *   'notEnabled'  no key at all on this deploy → this dialog, pointing at Settings → AI (own key)
 *
 * No new price, no new billing path: the card's links are the existing billing page and AI settings.
 */
import { useEffect, useRef } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { KeyRound, X } from 'lucide-react';
import { AiPlanUpsell } from './AiPlanUpsell';

export type AiEntryAction = 'open' | 'upsell' | 'notEnabled';

/** Pure: what the AI entry point does for a status source + the plan-required flag. */
export function aiEntryAction(source: 'platform' | 'tenant' | 'none', planRequired: boolean): AiEntryAction {
  if (source !== 'none') return 'open';
  return planRequired ? 'upsell' : 'notEnabled';
}

export interface AiPlanUpsellDialogProps {
  mode: Exclude<AiEntryAction, 'open'>;
  addonCents?: number | null;
  onClose: () => void;
}

export function AiPlanUpsellDialog({ mode, addonCents, onClose }: AiPlanUpsellDialogProps) {
  const t = useTranslations('aiPlan');
  const params = useParams<{ schoolId?: string | string[] }>();
  const schoolId = Array.isArray(params?.schoolId) ? params.schoolId[0] : params?.schoolId;
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="ai-entry-dialog-title"
      data-testid="ai-entry-dialog"
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 md:items-center md:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-md space-y-3 rounded-t-2xl bg-white p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-2xl md:rounded-2xl md:pb-5">
        <div className="flex items-start justify-between gap-3">
          <h2 id="ai-entry-dialog-title" className="text-base font-bold text-slate-900">
            {mode === 'upsell' ? t('upsell.title') : t('notEnabled.title')}
          </h2>
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            aria-label={t('dialog.close')}
            className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg text-slate-400 hover:text-slate-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 sm:min-h-9 sm:min-w-9"
          >
            <X className="h-5 w-5" aria-hidden />
          </button>
        </div>
        {mode === 'upsell' ? (
          <AiPlanUpsell compact addonCents={addonCents} />
        ) : (
          <>
            <p className="text-sm text-slate-600">{t('notEnabled.body')}</p>
            <Link
              href={schoolId ? `/${schoolId}/settings/ai` : '/settings/ai'}
              data-testid="ai-entry-own-key"
              className="inline-flex min-h-11 items-center gap-1.5 rounded-lg bg-violet-600 px-3 text-xs font-bold text-white shadow-sm hover:bg-violet-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 sm:min-h-9"
            >
              <KeyRound className="h-3.5 w-3.5 shrink-0" aria-hidden />
              {t('notEnabled.ownKey')}
            </Link>
          </>
        )}
      </div>
    </div>
  );
}
