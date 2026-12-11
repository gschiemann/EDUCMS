"use client";
/**
 * Properties editors for the Touch & Engage widgets that work on the glass —
 * Feedback smileys, Trivia, Spin-to-Win, Donation thermometer — and the
 * "Coming soon — display only" badge / notice for Photo Booth and Visitor
 * Sign-In (see widgets/v2/touchEngageStatus.ts for why those two are not
 * built). Mounted from PropertiesPanel's TOUCH_POINT case and VariantPicker's
 * tile; plain labels in en / es / zh.
 */
import React, { useId } from 'react';
import { useTranslations } from 'next-intl';
import { TextField, SelectField } from './field-controls';
import { ColorPickerField } from '@/components/ui/color-picker';
import { useBuilderStore } from './useBuilderStore';
import type { EngageEditorVariantId } from '@/components/widgets/v2/touchEngageStatus';
import { TRIVIA_MAX_ANSWERS, TRIVIA_SAMPLE_QUESTION } from '@/components/widgets/v2/TriviaGameWidget';
import { spinSegments, SPIN_MAX_SEGMENTS, SPIN_MIN_SEGMENTS, SPIN_SAMPLE_COLORS, type SpinPrize } from '@/components/widgets/v2/SpinToWinWidget';
import { DONATION_CURRENCIES } from '@/components/widgets/v2/DonationThermometerWidget';

// Zone config is untyped JSON throughout the Properties panel.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Cfg = Record<string, any>;
type SetField = (patch: Record<string, unknown>) => void;

function NumberField({ label, value, min, max, placeholder, onChange, hint }: {
  label: string; value: number | '' ; min?: number; max?: number; placeholder?: string; hint?: string;
  onChange: (v: number | undefined) => void;
}) {
  const id = useId();
  const beginTransaction = useBuilderStore((s) => s.beginTransaction);
  const endTransaction = useBuilderStore((s) => s.endTransaction);
  return (
    <div>
      <label htmlFor={id} className="block text-[10px] font-semibold text-slate-500 mb-1.5">{label}</label>
      <input
        id={id}
        type="number"
        inputMode="decimal"
        min={min}
        max={max}
        value={value}
        placeholder={placeholder}
        onFocus={beginTransaction}
        onBlur={endTransaction}
        onChange={(e) => {
          const raw = e.target.value;
          if (raw === '') { onChange(undefined); return; }
          const n = Number(raw);
          if (Number.isFinite(n)) onChange(n);
        }}
        className="w-full px-3 py-2 rounded-lg bg-white border border-slate-200/60 text-xs font-medium focus:outline-none focus:ring-2 focus:ring-indigo-400 focus:border-indigo-400 transition-all shadow-sm"
      />
      {hint && <p className="text-[10px] text-slate-400 mt-1 leading-snug">{hint}</p>}
    </div>
  );
}

function CheckField({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  const id = useId();
  return (
    <div className="flex items-center gap-2">
      <input id={id} type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="w-4 h-4 accent-indigo-600" />
      <label htmlFor={id} className="text-[11px] font-semibold text-slate-600">{label}</label>
    </div>
  );
}

function Help({ children }: { children: React.ReactNode }) {
  return <p className="text-[11px] text-slate-500 bg-slate-50/80 border border-slate-100 rounded-lg px-3 py-2 leading-snug">{children}</p>;
}

const numOrEmpty = (v: unknown): number | '' => (v === undefined || v === null || v === '' || !Number.isFinite(Number(v)) ? '' : Number(v));

/** The answers the editor shows: the saved ones, or the sample, padded to four. */
export function triviaEditorAnswers(cfg: Cfg, samples: string[]): string[] {
  const raw: string[] = Array.isArray(cfg.options) && cfg.options.length ? cfg.options.map((o: unknown) => String(o ?? '')) : samples;
  const out = raw.slice(0, TRIVIA_MAX_ANSWERS);
  while (out.length < TRIVIA_MAX_ANSWERS) out.push('');
  return out;
}

/** The right answer's index as the widget reads it (see resolveTrivia). */
export function triviaEditorCorrect(cfg: Cfg): number {
  if (Number.isInteger(cfg.correctIndex)) return cfg.correctIndex;
  const q = String(cfg.question || '').trim();
  return !q || q === TRIVIA_SAMPLE_QUESTION ? 1 : 0;
}

function SmileyEditor({ cfg, setField }: { cfg: Cfg; setField: SetField }) {
  const t = useTranslations('touchEngage');
  return (
    <>
      <Help>{t('editorSmileyHelp')}</Help>
      <TextField label={t('editorQuestion')} value={cfg.question ?? ''} placeholder={t('smileyDefaultQuestion')} onChange={(v) => setField({ question: v })} />
      <TextField label={t('editorThanks')} value={cfg.thanks ?? ''} placeholder={t('smileyThanks')} onChange={(v) => setField({ thanks: v })} />
      <NumberField label={t('editorThanksSec')} value={numOrEmpty(cfg.thanksSec)} min={1} max={30} placeholder="4" onChange={(v) => setField({ thanksSec: v })} />
    </>
  );
}

function TriviaEditor({ cfg, setField }: { cfg: Cfg; setField: SetField }) {
  const t = useTranslations('touchEngage');
  const samples = [t('triviaSampleA'), t('triviaSampleB'), t('triviaSampleC'), t('triviaSampleD')];
  const answers = triviaEditorAnswers(cfg, samples);
  const correct = triviaEditorCorrect(cfg);
  const letters = ['A', 'B', 'C', 'D'];
  // Only answers with text can be marked right; a right answer left blank shows
  // as a pick-me placeholder and the glass gives no verdict until one is chosen.
  const choices: [string, string][] = answers
    .map((a, i) => [i, a.trim()] as const)
    .filter(([, a]) => a.length > 0)
    .map(([i, a]) => [String(i), t('editorAnswerChoice', { letter: letters[i], answer: a })] as [string, string]);
  if (!answers[correct]?.trim()) choices.unshift([String(correct), t('editorAnswerPickRight')]);
  return (
    <>
      <Help>{t('editorTriviaHelp')}</Help>
      <TextField label={t('editorQuestion')} value={cfg.question ?? ''} placeholder={t('triviaSampleQuestion')} onChange={(v) => setField({ question: v })} />
      {answers.map((a, i) => (
        <TextField
          key={`answer-${i}`}
          label={t('editorAnswer', { letter: letters[i] })}
          value={a}
          onChange={(v) => {
            const next = [...answers];
            next[i] = v;
            setField({ options: next, correctIndex: correct });
          }}
        />
      ))}
      <SelectField label={t('editorCorrect')} value={String(correct)} options={choices} onChange={(v) => setField({ correctIndex: Number(v), options: answers })} />
      <CheckField label={t('editorCountAnswers')} checked={cfg.countAnswers !== false} onChange={(on) => setField({ countAnswers: on })} />
      <NumberField label={t('editorRevealSec')} value={numOrEmpty(cfg.revealSec)} min={2} max={30} placeholder="6" onChange={(v) => setField({ revealSec: v })} />
    </>
  );
}

function SpinEditor({ cfg, setField }: { cfg: Cfg; setField: SetField }) {
  const t = useTranslations('touchEngage');
  const samples: SpinPrize[] = SPIN_SAMPLE_COLORS.map((color, i) => ({ label: t(`spinSample${i + 1}` as 'spinSample1'), color }));
  // Edit the saved list as typed (blank rows allowed while typing); start
  // from what the wheel shows when nothing is saved yet.
  const saved: SpinPrize[] = Array.isArray(cfg.prizes) && cfg.prizes.length ? cfg.prizes : spinSegments(cfg, samples);
  const write = (next: SpinPrize[]) => setField({ prizes: next });
  return (
    <>
      <Help>{t('editorSpinHelp', { min: SPIN_MIN_SEGMENTS, max: SPIN_MAX_SEGMENTS })}</Help>
      <TextField label={t('editorSpinIntro')} value={cfg.intro ?? ''} placeholder={t('spinIntro')} onChange={(v) => setField({ intro: v })} />
      <TextField label={t('editorSpinTitle')} value={cfg.title ?? ''} placeholder={t('spinTitle')} onChange={(v) => setField({ title: v })} />
      {saved.map((p, i) => (
        <div key={`seg-${i}`} className="rounded-lg border border-slate-200 p-2 space-y-2">
          <TextField
            label={t('editorSegment', { n: i + 1 })}
            value={p.label ?? ''}
            onChange={(v) => write(saved.map((s, j) => (j === i ? { ...s, label: v } : s)))}
          />
          <ColorPickerField
            label={t('editorSegmentColor')}
            value={p.color || ''}
            onChange={(v) => write(saved.map((s, j) => (j === i ? { ...s, color: v || SPIN_SAMPLE_COLORS[j % SPIN_SAMPLE_COLORS.length] } : s)))}
          />
          {saved.length > SPIN_MIN_SEGMENTS && (
            <button type="button" onClick={() => write(saved.filter((_, j) => j !== i))} className="text-[11px] font-semibold text-red-600 hover:underline">
              {t('editorRemoveSegment')}
            </button>
          )}
        </div>
      ))}
      {saved.length < SPIN_MAX_SEGMENTS && (
        <button
          type="button"
          onClick={() => write([...saved, { label: t('editorNewSegment'), color: SPIN_SAMPLE_COLORS[saved.length % SPIN_SAMPLE_COLORS.length] }])}
          className="w-full px-3 py-2 rounded-lg border border-dashed border-indigo-300 text-[11px] font-semibold text-indigo-600 hover:bg-indigo-50"
        >
          {t('editorAddSegment')}
        </button>
      )}
    </>
  );
}

function DonationEditor({ cfg, setField }: { cfg: Cfg; setField: SetField }) {
  const t = useTranslations('touchEngage');
  const currencies: [string, string][] = DONATION_CURRENCIES.map((c) => [c, c]);
  const current = String(cfg.currency || 'USD').toUpperCase();
  if (!currencies.some(([c]) => c === current)) currencies.unshift([current, current]);
  return (
    <>
      <Help>{t('editorDonationHelp')}</Help>
      <TextField label={t('editorDonationLabel')} value={cfg.label ?? ''} placeholder={t('donationLabel')} onChange={(v) => setField({ label: v })} />
      <TextField label={t('editorDonationTitle')} value={cfg.title ?? ''} placeholder={t('donationTitle')} onChange={(v) => setField({ title: v })} />
      {/* A cleared goal / amount saves 0: an `undefined` key is dropped from
          the saved JSON and the widget would show its sample numbers. */}
      <NumberField label={t('editorGoal')} value={numOrEmpty(cfg.goal)} min={0} onChange={(v) => setField({ goal: v ?? 0 })} />
      <NumberField label={t('editorRaised')} value={numOrEmpty(cfg.raised)} min={0} onChange={(v) => setField({ raised: v ?? 0 })} />
      <SelectField label={t('editorCurrency')} value={current} options={currencies} onChange={(v) => setField({ currency: v })} />
      <NumberField label={t('editorDonors')} value={numOrEmpty(cfg.donors)} min={0} hint={t('editorOptionalHint')} onChange={(v) => setField({ donors: v })} />
      <NumberField label={t('editorDaysLeft')} value={numOrEmpty(cfg.daysLeft)} min={0} hint={t('editorOptionalHint')} onChange={(v) => setField({ daysLeft: v })} />
      <TextField label={t('editorQrUrl')} value={cfg.qrUrl ?? ''} placeholder="https://" onChange={(v) => setField({ qrUrl: v })} />
      <TextField label={t('editorQrLabel')} value={cfg.qrLabel ?? ''} onChange={(v) => setField({ qrLabel: v })} />
    </>
  );
}

/** The editor for a working Touch & Engage widget. */
export function TouchEngageEditor({ variant, cfg, setField }: { variant: EngageEditorVariantId; cfg: Cfg; setField: SetField }) {
  return (
    <div className="space-y-3" data-testid={`engage-editor-${variant}`}>
      {variant === 'nps-smiley' && <SmileyEditor cfg={cfg} setField={setField} />}
      {variant === 'trivia-game' && <TriviaEditor cfg={cfg} setField={setField} />}
      {variant === 'spin-to-win' && <SpinEditor cfg={cfg} setField={setField} />}
      {variant === 'donation-thermometer' && <DonationEditor cfg={cfg} setField={setField} />}
    </div>
  );
}

/** Small badge on a palette tile for a widget that is only a picture for now. */
export function ComingSoonBadge() {
  const t = useTranslations('touchEngage');
  return (
    <span
      data-testid="coming-soon-badge"
      className="absolute top-1.5 left-1.5 z-10 rounded-full bg-amber-100 border border-amber-300 px-2 py-0.5 text-[9px] font-bold text-amber-800 shadow-sm pointer-events-none"
    >
      {t('comingSoonBadge')}
    </span>
  );
}

/** Properties notice for Photo Booth / Visitor Sign-In. */
export function ComingSoonNotice() {
  const t = useTranslations('touchEngage');
  return (
    <div data-testid="coming-soon-notice" className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 space-y-1">
      <div className="text-[11px] font-bold text-amber-800">{t('comingSoonBadge')}</div>
      <p className="text-[11px] text-amber-900 leading-snug">{t('comingSoonNotice')}</p>
    </div>
  );
}
