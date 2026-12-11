'use client';

/**
 * VerifyScreenFlow — "Verify this screen", three steps (2026-12-11 drawer
 * redesign). Replaces the Settings tab's old "Credential" section and its
 * three names for one condition ("Re-pair", "Device trust needs repair",
 * "Restore trust"). The player's own on-glass wording is unchanged.
 *
 *   1. Put the code on the screen — POST /screens/:id/restore-trust/show-code.
 *      The screen shows its restore code over its content for 10 minutes.
 *      Nothing acknowledges that it is SHOWING, so this step can only say
 *      "Asked <time>". An `alreadyProven: true` answer means the server
 *      already trusts the screen: we say so and stop, instead of promising a
 *      code that will never appear.
 *   2. Type the code you see — POST /screens/:id/restore-trust with the code.
 *      The code is what ties the click to the physical screen (2026-12-02).
 *   3. Wait for the screen to confirm — the server has only ARMED the heal;
 *      the device completes it at its next check-in. Green only once the
 *      screen's own `authState` changes, never on the click.
 *
 * The same two endpoints as before; no new request, no poller (the fleet
 * payload the page already refreshes carries `authState`).
 */

import { useId, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { CheckCircle2, Loader2, Monitor, ShieldCheck } from 'lucide-react';
import { apiFetch } from '@/lib/api-client';
import { compactAge } from './screenOps';

type Outcome = { screenId: string; kind: 'done' | 'already' };

/**
 * The flow's state, owned by the drawer so it survives a tab switch. Every
 * piece carries the screen id it belongs to, so pointing the drawer at another
 * row drops it without an effect.
 */
export function useVerifyScreen(
  screenId: string,
  opts: { canControl: boolean; onChanged?: () => void; announce: (s: string) => void },
) {
  const t = useTranslations('screens.verify');
  const showCode = useMutation({
    // The flow renders its own failure line — no second global toast.
    meta: { suppressGlobalError: true },
    mutationFn: (id: string) =>
      apiFetch<{ success: boolean; alreadyProven?: boolean }>(`/screens/${id}/restore-trust/show-code`, { method: 'POST' }),
  });
  const restore = useMutation({
    meta: { suppressGlobalError: true },
    mutationFn: ({ id, restoreCode }: { id: string; restoreCode: string }) =>
      apiFetch<{ success: boolean; alreadyProven?: boolean; message?: string }>(`/screens/${id}/restore-trust`, {
        method: 'POST',
        body: JSON.stringify({ restoreCode }),
      }),
  });

  const [asked, setAsked] = useState<{ screenId: string; at: number; already: boolean } | null>(null);
  const [askFailure, setAskFailure] = useState<{ screenId: string; message: string } | null>(null);
  const [draft, setDraft] = useState<{ screenId: string; value: string }>({ screenId, value: '' });
  const [sent, setSent] = useState<{ screenId: string; code: string } | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [failure, setFailure] = useState<{ screenId: string; message: string } | null>(null);

  const codeDraft = draft.screenId === screenId ? draft.value : '';
  /** The shape the server accepts: 6-8 letters and digits, spaces and dashes ignored. */
  const code = codeDraft.replace(/[\s-]/g, '').toUpperCase();
  const codeReady = /^[A-Z0-9]{6,8}$/.test(code);
  const result = outcome?.screenId === screenId ? outcome.kind : null;
  const latched = !!result && sent?.screenId === screenId && sent.code === code;

  const ask = () => {
    if (!opts.canControl || showCode.isPending) return;
    const id = screenId;
    setAskFailure(null);
    showCode.mutate(id, {
      onSuccess: (res) => {
        const already = !!res?.alreadyProven;
        setAsked({ screenId: id, at: Date.now(), already });
        opts.announce(already ? t('alreadyVerified') : t('announceAsked'));
        if (already) opts.onChanged?.();
      },
      onError: (e) => setAskFailure({ screenId: id, message: e?.message || '' }),
    });
  };

  const submit = () => {
    // Latched once a code was accepted, so a second click cannot repeat it —
    // until a DIFFERENT code is typed: a mistyped one is corrected by sending
    // the right one, and the server takes it without a second rotation.
    if (!opts.canControl || restore.isPending || !codeReady || latched) return;
    setFailure(null);
    const id = screenId;
    const sentCode = code;
    restore.mutate({ id, restoreCode: sentCode }, {
      onSuccess: (res) => {
        setSent({ screenId: id, code: sentCode });
        const already = !!res?.alreadyProven;
        setOutcome({ screenId: id, kind: already ? 'already' : 'done' });
        opts.announce(already ? t('alreadyVerified') : t('announceSent'));
        // The badge outside does not clear here: the server has only armed
        // the heal, and `authState` stays as the device last proved it.
        opts.onChanged?.();
      },
      onError: (e) => {
        const msg = e?.message || t('unknownError');
        setFailure({ screenId: id, message: msg });
        opts.announce(t('failed', { error: msg }));
      },
    });
  };

  return {
    screenId,
    canControl: opts.canControl,
    asked: asked?.screenId === screenId ? asked : null,
    askError: askFailure?.screenId === screenId ? askFailure.message : null,
    asking: showCode.isPending,
    ask,
    codeDraft,
    setCodeDraft: (value: string) => setDraft({ screenId, value }),
    codeReady,
    latched,
    sending: restore.isPending,
    result,
    error: failure?.screenId === screenId ? failure.message : null,
    submit,
    /** Anything happened in this session for this screen — keep the flow up to show step 3. */
    active: (asked?.screenId === screenId) || (outcome?.screenId === screenId),
  };
}

export type VerifyScreenState = ReturnType<typeof useVerifyScreen>;

function Step({ n, done, title, children }: { n: number; done?: boolean; title: string; children: React.ReactNode }) {
  return (
    <li className="flex items-start gap-3">
      <span
        className={`mt-0.5 w-6 h-6 shrink-0 rounded-full flex items-center justify-center text-[12px] font-black ${
          done ? 'bg-emerald-600 text-white' : 'bg-white border border-amber-300 text-amber-900'
        }`}
        aria-hidden
      >
        {done ? <CheckCircle2 className="w-3.5 h-3.5" /> : n}
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-[13px] font-bold text-slate-900 leading-snug">{title}</p>
        {children}
      </div>
    </li>
  );
}

export function VerifyScreenFlow({
  state,
  needsVerify,
  now,
}: {
  state: VerifyScreenState;
  /** `authState === 'REPAIR_REQUIRED'` as the server last saw it. */
  needsVerify: boolean;
  now: number;
}) {
  const t = useTranslations('screens.verify');
  const inputId = useId();
  const verified = !needsVerify && state.active;
  const askedAgo = state.asked ? compactAge(state.asked.at, Math.max(now, state.asked.at)) ?? '0s' : null;

  if (state.asked?.already && !state.result) {
    return (
      <p className="text-[12.5px] font-semibold text-emerald-800 leading-snug" role="status" data-testid="restore-trust-show-code-result">
        {t('alreadyVerified')}
      </p>
    );
  }

  return (
    <ol className="space-y-4" data-testid="verify-screen-flow" aria-label={t('title')}>
      <Step n={1} done={!!state.asked || !!state.result} title={t('step1Title')}>
        <p className="mt-0.5 text-[11.5px] font-semibold text-slate-600 leading-snug">{t('step1Body')}</p>
        <button
          type="button"
          data-testid="restore-trust-show-code"
          onClick={state.ask}
          disabled={!state.canControl || state.asking}
          className="mt-2 w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-left text-[12.5px] font-bold text-amber-950 border border-amber-300 bg-white disabled:opacity-70"
        >
          {state.asking
            ? <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden />
            : <Monitor className="w-4 h-4 shrink-0" aria-hidden />}
          <span className="flex-1 min-w-0">
            {t('showCode')}
            <span className="block text-[11px] font-semibold text-amber-900/80 mt-0.5">{t('showCodeSub')}</span>
          </span>
        </button>
        {(state.asked || state.askError !== null) && (
          <p
            data-testid="restore-trust-show-code-result"
            className={`mt-1.5 text-[11.5px] font-semibold leading-snug ${state.askError !== null ? 'text-rose-700' : 'text-amber-900'}`}
          >
            {state.askError !== null
              ? t('showCodeFailed', { error: state.askError })
              : t('asked', { ago: askedAgo ?? '0s' })}
          </p>
        )}
        <p className="mt-1.5 text-[11px] font-semibold text-slate-500 leading-snug">{t('remoteHint')}</p>
      </Step>

      <Step n={2} done={!!state.result} title={t('step2Title')}>
        <label htmlFor={inputId} className="sr-only">{t('codeLabel')}</label>
        <input
          id={inputId}
          data-testid="restore-trust-code"
          type="text"
          inputMode="text"
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          maxLength={12}
          value={state.codeDraft}
          onChange={(e) => state.setCodeDraft(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') state.submit(); }}
          disabled={!state.canControl}
          aria-describedby={`${inputId}-help`}
          className="mt-1.5 w-full rounded-lg border border-amber-300 bg-white px-3 py-2 text-[15px] font-bold tracking-widest text-slate-900 uppercase disabled:opacity-60"
        />
        <p id={`${inputId}-help`} className="mt-1 text-[11px] font-semibold text-slate-500 leading-snug">
          {t('codeHelp')}
        </p>
        <button
          type="button"
          data-testid="restore-trust-submit"
          onClick={state.submit}
          disabled={!state.canControl || state.sending || !state.codeReady || state.latched}
          className="mt-2 w-full flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-xl text-[13px] font-bold text-white disabled:opacity-60"
          style={{ background: state.latched ? '#059669' : 'var(--brand-primary, #4f46e5)' }}
        >
          {state.sending
            ? <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-label={t('sending')} />
            : <ShieldCheck className="w-4 h-4 shrink-0" aria-hidden />}
          {state.latched ? t('verifySent') : t('verify')}
        </button>
        {state.error && (
          <p className="mt-1.5 text-[11.5px] font-semibold text-rose-700 leading-snug">{t('failed', { error: state.error })}</p>
        )}
      </Step>

      <Step n={3} done={verified} title={t('step3Title')}>
        {verified ? (
          <p className="mt-0.5 text-[12px] font-bold text-emerald-700 leading-snug" role="status">{t('done')}</p>
        ) : state.result === 'already' ? (
          <p className="mt-0.5 text-[11.5px] font-semibold text-amber-900 leading-snug" role="status">{t('alreadyVerified')}</p>
        ) : state.result === 'done' ? (
          <p className="mt-0.5 text-[11.5px] font-semibold text-amber-900 leading-snug" role="status">{t('requested')}</p>
        ) : (
          <p className="mt-0.5 text-[11.5px] font-semibold text-slate-600 leading-snug">{t('step3Body')}</p>
        )}
      </Step>
    </ol>
  );
}
