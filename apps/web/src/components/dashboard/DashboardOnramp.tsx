"use client";

/**
 * DashboardOnramp — the one "getting started" card on the day-1 dashboard.
 *
 * Steps, progress and role filtering come from `onramp.ts` (pure, tested).
 * Beside the steps it shows the starter board on its simulated TV while the
 * tenant has one and nothing else (StarterBoardPreview) — the board the
 * "Your first board is ready" step points at, in the same card, telling the
 * same story.
 *
 * Retires by itself when every step is done; the X hides it earlier (the
 * dashboard keeps that per-browser flag and a "Show getting started" pill).
 * On a phone the steps fold away, but the header still says how far along
 * you are and what comes next.
 */

import Link from 'next/link';
import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { ArrowRight, Check, ChevronDown, X } from 'lucide-react';
import { onrampProgress, type OnrampStep } from './onramp';
import { StarterBoardPreview } from './StarterBoardCard';

function stepKey(step: OnrampStep): string {
  if (step.id === 'board') return step.variant === 'ready' ? 'boardReady' : 'boardMake';
  return step.id;
}

export function DashboardOnramp({ steps, onDismiss }: { steps: OnrampStep[]; onDismiss: () => void }) {
  const t = useTranslations('dashboard.onramp');
  const tDash = useTranslations('dashboard');
  const [open, setOpen] = useState(false);
  const progress = onrampProgress(steps);
  if (steps.length === 0 || progress.complete) return null;
  const pct = Math.round((progress.done / progress.total) * 100);

  return (
    <section
      data-testid="dashboard-setup"
      aria-labelledby="dashboard-onramp-title"
      className="relative min-w-0 bg-gradient-to-br from-indigo-50 via-white to-violet-50 rounded-2xl border border-indigo-100 p-3 sm:p-6 shadow-sm"
    >
      <button
        type="button"
        onClick={onDismiss}
        title={tDash('hideGuide')}
        aria-label={tDash('hideGuideAria')}
        className="absolute top-2 right-2 sm:top-3 sm:right-3 min-w-[44px] min-h-[44px] flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 hover:bg-white/70 transition-colors"
      >
        <X className="w-4 h-4" aria-hidden />
      </button>

      <div className="pr-12">
        {/* One heading for both widths: on a phone it is the fold toggle. */}
        <h2 id="dashboard-onramp-title" className="text-sm sm:text-lg font-bold text-slate-800">
          <button
            type="button"
            className="flex min-h-[44px] w-full items-center justify-between text-left gap-2 sm:hidden"
            aria-expanded={open}
            aria-controls="dashboard-setup-steps"
            onClick={() => setOpen((o) => !o)}
          >
            {t('title')}
            <ChevronDown aria-hidden className={`w-4 h-4 shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} />
          </button>
          <span className="hidden sm:inline">{t('title')}</span>
        </h2>
        <p className="text-xs sm:text-sm font-semibold text-slate-500 truncate" data-testid="onramp-progress">
          {t('progress', { done: progress.done, total: progress.total })}
          {progress.next ? ` · ${t('next', { step: t(`${stepKey(progress.next)}.title`) })}` : ''}
        </p>
        <div
          className="hidden sm:block mt-2 h-1.5 rounded-full bg-indigo-100 overflow-hidden"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={progress.total}
          aria-valuenow={progress.done}
          aria-label={t('progress', { done: progress.done, total: progress.total })}
        >
          {/* Progress fill in the tenant accent (2026-12-11); the track stays the primary wash. */}
          <div className="h-full rounded-full bg-tenant-accent-line" style={{ width: `${pct}%` }} />
        </div>
      </div>

      {/* Phone spacing is tight on purpose (2026-12-14): five steps fit the
          expanded card under 330 px (local-dashboard-layout.spec.ts) with every
          row still a 44 px tap target. From `sm` up nothing changed. */}
      <div id="dashboard-setup-steps" className={`${open ? 'block' : 'hidden'} sm:block mt-1.5 sm:mt-5`}>
        <div className="flex flex-col gap-5 lg:flex-row lg:items-start">
          <div className="w-full lg:w-[44%] lg:shrink-0 empty:hidden">
            <StarterBoardPreview />
          </div>
          <ol className="min-w-0 flex-1 space-y-1 sm:space-y-2">
            {steps.map((step, i) => {
              const key = stepKey(step);
              const isNext = progress.next === step;
              return (
                <li key={step.id}>
                  <Link
                    href={step.href}
                    data-testid={`onramp-step-${step.id}`}
                    data-done={step.done ? '1' : '0'}
                    className={`group flex min-h-[44px] items-center sm:items-start gap-3 rounded-xl border px-2.5 py-1.5 sm:p-4 transition-colors ${
                      isNext
                        ? 'bg-white border-indigo-300 shadow-sm hover:border-indigo-400'
                        : 'bg-white/70 border-slate-200 hover:border-slate-300'
                    }`}
                  >
                    <span
                      aria-hidden
                      className={`sm:mt-0.5 flex h-6 w-6 sm:h-7 sm:w-7 shrink-0 items-center justify-center rounded-full text-xs font-bold ${
                        step.done ? 'bg-emerald-500 text-white' : isNext ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-500'
                      }`}
                    >
                      {step.done ? <Check className="h-3.5 w-3.5 sm:h-4 sm:w-4" /> : i + 1}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className={`block text-xs sm:text-sm font-bold ${step.done ? 'text-slate-500' : 'text-slate-800'}`}>
                        {t(`${key}.title`)}
                        {step.done && <span className="sr-only"> — {t('doneLabel')}</span>}
                      </span>
                      <span className="hidden sm:block text-xs text-slate-500 mt-0.5">{t(`${key}.desc`)}</span>
                    </span>
                    {step.done ? (
                      <span className="shrink-0 self-center text-[11px] font-semibold text-emerald-700">{t('doneLabel')}</span>
                    ) : (
                      <ArrowRight aria-hidden className="shrink-0 self-center h-4 w-4 text-slate-400 group-hover:text-indigo-600" />
                    )}
                  </Link>
                </li>
              );
            })}
          </ol>
        </div>
      </div>
    </section>
  );
}
