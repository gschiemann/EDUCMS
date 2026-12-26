"use client";

/**
 * The live alerts on /panic, each with its OWN all-clear (alert targeting,
 * 2026-10-05).
 *
 * Several alerts can be live at once now (all screens, one group, one
 * screen), so "the" all-clear no longer exists: the operator picks the alert
 * and holds to end exactly that one. The hold is the same 3-second
 * press-and-hold the trigger uses (apps/api/src/emergency/CLAUDE.md Key Safeguards #5) — the page's own
 * idiom for "this changes what every person in the building is told", and
 * the one gesture a pocket cannot perform by accident. Keyboard Space/Enter
 * hold works the same way (WCAG 2.1.1), exactly like the trigger buttons.
 *
 * A bottom sheet, so the trigger grid behind it keeps its size and position.
 */

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { CheckCircle2, Loader2, ShieldAlert, X } from 'lucide-react';
import { alertsOfferingSwitch, endableAlerts, raisedAboveLine, type ActiveAlert } from '@/lib/emergency-target';
import { SwitchToRaiser } from '@/components/emergency/SwitchToRaiser';
import { HoldAlternativeConfirm, useHoldAlternative } from '@/components/emergency/HoldAlternative';

const HOLD_TO_END_MS = 3000;

/**
 * The hold completes with the finger still down. When the sheet closes then,
 * lifting that finger can click whatever is behind it (Chromium on a phone):
 * a trigger button, or LIVE | DRILL. That one click is dropped. The next press
 * of any kind ends this at once, so nothing a person starts is ever ignored.
 */
function dropTheReleaseClick() {
  let timer: ReturnType<typeof setTimeout>;
  const stop = () => {
    clearTimeout(timer);
    window.removeEventListener('click', drop, true);
    window.removeEventListener('pointerdown', stop, true);
    window.removeEventListener('keydown', stop, true);
    window.removeEventListener('pointerup', lifted, true);
    window.removeEventListener('pointercancel', stop, true);
  };
  const drop = (e: Event) => {
    e.preventDefault();
    e.stopPropagation();
    stop();
  };
  // The click follows its release at once.
  const lifted = () => {
    clearTimeout(timer);
    timer = setTimeout(stop, 400);
  };
  timer = setTimeout(stop, 10_000);
  window.addEventListener('click', drop, true);
  window.addEventListener('pointerdown', stop, true);
  window.addEventListener('keydown', stop, true);
  window.addEventListener('pointerup', lifted, true);
  window.addEventListener('pointercancel', stop, true);
}

export interface PanicActiveAlertsSheetProps {
  alerts: ActiveAlert[];
  labelOf: (alert: ActiveAlert) => string;
  keyOf: (alert: ActiveAlert) => string;
  /** Send the all-clear for one alert. Resolves with the server's verdict. */
  onEnd: (alert: ActiveAlert) => Promise<{ ok: boolean; error?: string; raisedAbove?: ActiveAlert['raisedAbove'] }>;
  /**
   * 2026-12-25 — this page works on a dashboard session, so a person who also
   * works in the organisation that raised an alert can switch to it here and
   * end the alert there. The page reads the alerts again under the new session.
   */
  maySwitch?: boolean;
  onClose: () => void;
  /** The server confirmed an end from here and no alert is left: close, and say what ended. */
  onAllEnded: (label: string) => void;
  announce: (text: string) => void;
  /**
   * 2026-11-14 — a panic phone can raise, never release: when set, the alerts
   * are listed but the hold-to-end control is replaced by this message and a
   * sign-in button (ending an alert needs a full sign-in).
   */
  endBlocked?: { message: string; signInLabel: string; onSignIn: () => void };
}

export function PanicActiveAlertsSheet({ alerts, labelOf, keyOf, onEnd, maySwitch, onClose, onAllEnded, announce, endBlocked }: PanicActiveAlertsSheetProps) {
  const t = useTranslations();
  // An alert an organisation above raised is listed, never offered to end.
  const endable = endableAlerts(alerts);
  // One "Switch to ..." per organisation: in the list, and beside a refusal
  // only while the list does not offer that organisation.
  const switchInList = alertsOfferingSwitch(alerts);
  const listOffers = (raiser: ActiveAlert['raisedAbove'] | null) =>
    [...switchInList].some((a) => a.raisedAbove?.tenantId === raiser?.tenantId);
  const [selectedKey, setSelectedKey] = useState<string | null>(endable.length === 1 ? keyOf(endable[0]) : null);
  const [holding, setHolding] = useState(false);
  const [progress, setProgress] = useState(0);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  /** With a refusal that named the organisation above: who that is. */
  const [errorRaiser, setErrorRaiser] = useState<ActiveAlert['raisedAbove'] | null>(null);
  const [switching, setSwitching] = useState(false);
  const holdTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const progressTimer = useRef<ReturnType<typeof setInterval> | null>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  /** The alert the server just confirmed ended, until the list has caught up. */
  const endedRef = useRef<{ key: string; label: string } | null>(null);
  const fingerDownRef = useRef(false);

  // The list can change under the sheet (another device cleared one). A
  // selection that vanished is dropped; a single remaining alert is THE one.
  const selected =
    endable.find((a) => keyOf(a) === selectedKey) ?? (endable.length === 1 ? endable[0] : null);

  const clearTimers = () => {
    if (holdTimer.current) { clearTimeout(holdTimer.current); holdTimer.current = null; }
    if (progressTimer.current) { clearInterval(progressTimer.current); progressTimer.current = null; }
  };
  const stopHold = () => {
    clearTimers();
    setHolding(false);
    setProgress(0);
  };

  const send = async (alert: ActiveAlert) => {
    stopHold();
    setSending(true);
    setError('');
    setErrorRaiser(null);
    announce(t('emergency.target.ending'));
    const label = labelOf(alert);
    let result: Awaited<ReturnType<typeof onEnd>>;
    try {
      result = await onEnd(alert);
      if (result.ok) endedRef.current = { key: keyOf(alert), label };
    } catch {
      // No answer is not a yes: the alert counts as still on.
      result = { ok: false, error: t('emergency.target.endNoAnswer') };
    } finally {
      setSending(false);
    }
    if (!result.ok) {
      const msg = result.error || t('emergency.panic.errGeneric');
      setError(msg);
      setErrorRaiser(result.raisedAbove ?? null);
      announce(t('emergency.target.endFailed', { error: msg }));
      return;
    }
    announce(t('emergency.target.ended', { label }));
    setSelectedKey(null);
  };

  // 2026-12-25 — ended, and nothing else is on: the sheet is done. Only after
  // the server's own yes and a list read without that alert; a refusal, an
  // error, or another alert still on keeps it open.
  useEffect(() => {
    const ended = endedRef.current;
    if (!ended || sending || alerts.some((a) => keyOf(a) === ended.key)) return;
    endedRef.current = null;
    if (alerts.length > 0) return;
    if (fingerDownRef.current) dropTheReleaseClick();
    onAllEnded(ended.label);
  });

  // The hold button can be gone before the finger lifts: watch the window.
  useEffect(() => {
    const lifted = () => { fingerDownRef.current = false; };
    window.addEventListener('pointerup', lifted, true);
    window.addEventListener('pointercancel', lifted, true);
    return () => {
      window.removeEventListener('pointerup', lifted, true);
      window.removeEventListener('pointercancel', lifted, true);
    };
  }, []);

  // 2026-12-25 — whose screens this all-clear reaches, by name.
  const reachWords = (a: ActiveAlert): React.ReactNode => {
    if (!a.tenantName) return null;
    const b = (chunks: React.ReactNode) => <strong className="font-bold text-white">{chunks}</strong>;
    return a.scopeType === 'tenant'
      ? t.rich('emergency.target.endReachAll', { org: a.tenantName, count: a.screenCount, b })
      : t.rich('emergency.target.endReachOne', { org: a.tenantName, count: a.screenCount, b });
  };

  const switchTo = (raisedAbove: ActiveAlert['raisedAbove'] | null, className: string) =>
    maySwitch ? (
      <SwitchToRaiser
        raisedAbove={raisedAbove}
        // The same page, under the other organisation.
        destination={() => `/panic${window.location.search}`}
        replace
        disabled={switching || sending || holding}
        onBusyChange={setSwitching}
        onSwitched={() => {
          setError('');
          setErrorRaiser(null);
          // The button goes; the reader stays in the sheet.
          sheetRef.current?.focus();
        }}
        className={className}
      />
    ) : null;

  // Same 3-second press-and-hold as the trigger buttons on /panic.
  const startHold = () => {
    if (!selected || sending) return;
    const alert = selected;
    setError('');
    setHolding(true);
    setProgress(0);
    const started = performance.now();
    progressTimer.current = setInterval(() => {
      setProgress(Math.min(((performance.now() - started) / HOLD_TO_END_MS) * 100, 100));
    }, 50);
    holdTimer.current = setTimeout(() => void send(alert), HOLD_TO_END_MS);
  };

  // Focus the sheet on open; Escape closes it unless an all-clear is in
  // flight; timers never outlive the sheet.
  // The hold's second way in (2026-12-02): a click with no press of its own —
  // a screen reader, switch or voice control — arms the all-clear for the
  // selected alert, and a confirmation ends it no sooner than the hold would
  // have (@/components/emergency/HoldAlternative).
  const holdAlt = useHoldAlternative<ActiveAlert>({
    holdMs: HOLD_TO_END_MS,
    onExpire: () => announce(t('emergency.holdAlt.endExpired')),
  });
  const armedRef = useRef(false);
  const isArmed = holdAlt.armed !== null;
  useLayoutEffect(() => {
    armedRef.current = isArmed;
  }, [isArmed]);

  const sendingRef = useRef(sending);
  useEffect(() => {
    sendingRef.current = sending;
  }, [sending]);
  useEffect(() => {
    sheetRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      // While the confirmation is open, Escape is its Cancel, not this sheet's.
      if (armedRef.current) return;
      if (e.key === 'Escape' && !sendingRef.current) onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      clearTimers();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="fixed top-0 right-0 bottom-0 left-0 z-[110] flex items-end justify-center bg-black/60">
      <div
        ref={sheetRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="panic-alerts-title"
        tabIndex={-1}
        data-testid="panic-alerts-sheet"
        className="w-full max-w-lg rounded-t-3xl border-t border-white/10 px-5 pt-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] text-white outline-none max-h-[85dvh] overflow-y-auto"
        style={{ background: 'linear-gradient(180deg, #16203b 0%, #0b1124 100%)' }}
      >
        <div className="flex items-center justify-between gap-3 mb-3">
          <h2 id="panic-alerts-title" className="text-lg font-black tracking-tight">
            {alerts.length > 1 || (alerts.length === 1 && endable.length === 0)
              ? t('emergency.target.activeTitle')
              : t('emergency.target.endTitle')}
          </h2>
          <button
            type="button"
            onClick={onClose}
            disabled={sending}
            aria-label={t('emergency.target.cancel')}
            className="inline-flex items-center justify-center w-11 h-11 rounded-xl text-white/75 hover:bg-white/10 disabled:opacity-40 focus:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
          >
            <X className="w-5 h-5" aria-hidden />
          </button>
        </div>

        {alerts.length === 0 ? (
          <p className="flex items-center gap-2 text-emerald-300 font-semibold py-4">
            <CheckCircle2 className="w-5 h-5" aria-hidden /> {t('emergency.panic.allClearTitle')}
          </p>
        ) : (
          <ul className="space-y-2 mb-4">
            {alerts.map((a) => {
              if (a.raisedAbove) {
                return (
                  <li
                    key={keyOf(a)}
                    data-testid="panic-alert-raised-above"
                    data-drill={a.isDrill === true ? 'true' : 'false'}
                    className="w-full min-h-[56px] px-4 py-3 rounded-xl border border-white/10 bg-white/[0.03] flex items-center gap-3 text-left"
                  >
                    <ShieldAlert className={`w-5 h-5 shrink-0 ${a.isDrill ? 'text-[#a5b4fc]' : 'text-red-300'}`} aria-hidden />
                    <div className="flex-1 min-w-0 text-sm font-semibold">
                      {labelOf(a)}
                      <span className="block mt-0.5 font-normal text-white/75">
                        {raisedAboveLine(t, a.raisedAbove.tenantName)}
                      </span>
                      {switchInList.has(a) && switchTo(a.raisedAbove, 'mt-2')}
                    </div>
                  </li>
                );
              }
              const on = selected !== null && keyOf(selected) === keyOf(a);
              return (
                <li key={keyOf(a)}>
                  <button
                    type="button"
                    onClick={() => { if (!sending) { stopHold(); setSelectedKey(keyOf(a)); setError(''); } }}
                    aria-pressed={on}
                    data-testid={`panic-alert-${keyOf(a)}`}
                    data-drill={a.isDrill === true ? 'true' : 'false'}
                    className="w-full min-h-[56px] px-4 py-2 rounded-xl border flex items-center gap-3 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
                    style={{
                      background: !on ? 'rgba(255,255,255,0.03)' : a.isDrill ? 'rgba(99,102,241,0.22)' : 'rgba(239,68,68,0.18)',
                      borderColor: !on ? 'rgba(255,255,255,0.10)' : a.isDrill ? 'rgba(129,140,248,0.85)' : 'rgba(248,113,113,0.85)',
                    }}
                  >
                    <ShieldAlert className={`w-5 h-5 shrink-0 ${a.isDrill ? 'text-[#a5b4fc]' : 'text-red-300'}`} aria-hidden />
                    <span className="flex-1 min-w-0 text-sm font-semibold">{labelOf(a)}</span>
                    {endable.length > 1 && (
                      <span className="shrink-0 text-[11px] font-bold uppercase tracking-wider text-white/70">
                        {t('emergency.target.endAlert')}
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        )}

        {/* Outside the end control: a refusal can take that control away
            (the alert turned out to be raised above) and must still be read. */}
        {error && (
          <p role="alert" className="mb-3 text-sm font-semibold text-red-100 rounded-xl border border-red-400/60 bg-red-900/50 p-3">
            {t('emergency.target.endFailed', { error })}
          </p>
        )}
        {error && !listOffers(errorRaiser) && switchTo(errorRaiser, 'mb-3')}

        {selected && endBlocked && (
          <div className="space-y-3" data-testid="panic-end-blocked">
            <p className="text-sm text-white/80">{endBlocked.message}</p>
            <button
              type="button"
              onClick={endBlocked.onSignIn}
              className="w-full min-h-[52px] rounded-2xl font-bold uppercase tracking-wider text-sm bg-white/[0.08] border border-white/15 text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
            >
              {endBlocked.signInLabel}
            </button>
          </div>
        )}

        {selected && !endBlocked && (
          <div className="space-y-3">
            {selected.tenantName && (
              <p className="text-sm text-white/90 break-words" data-testid="panic-end-reach">{reachWords(selected)}</p>
            )}
            <p className="text-sm text-white/70">{t('emergency.target.endBody')}</p>
            <button
              type="button"
              data-testid="panic-hold-to-end"
              aria-label={t('emergency.target.holdToEndAria', { label: labelOf(selected) })}
              disabled={sending}
              onPointerDown={(e) => {
                e.preventDefault();
                try { (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId); } catch { /* old WebView */ }
                holdAlt.notePress('end');
                fingerDownRef.current = true;
                startHold();
              }}
              // The click this release produces is the end of the hold, however
              // long the finger stayed down.
              onPointerUp={() => {
                holdAlt.noteRelease('end');
                stopHold();
              }}
              onPointerCancel={stopHold}
              onBlur={stopHold}
              onKeyDown={(e) => {
                if (e.key !== ' ' && e.key !== 'Enter') return;
                if (e.repeat) return;
                e.preventDefault();
                holdAlt.notePress('end');
                startHold();
              }}
              // A click that ended no press of its own: arm the confirmation.
              onClick={() => {
                if (holdAlt.pressEnds('end')) return;
                if (!selected || sending || holding) return;
                holdAlt.arm(selected);
              }}
              onKeyUp={(e) => {
                if (e.key !== ' ' && e.key !== 'Enter') return;
                e.preventDefault();
                holdAlt.noteRelease('end');
                stopHold();
              }}
              onContextMenu={(e) => e.preventDefault()}
              className="relative w-full min-h-[64px] rounded-2xl overflow-hidden font-black uppercase tracking-wider text-sm text-white disabled:opacity-70 outline-none focus-visible:ring-2 focus-visible:ring-white/70"
              style={{
                WebkitTapHighlightColor: 'transparent',
                touchAction: 'none',
                background: 'linear-gradient(180deg, rgba(16,185,129,0.22) 0%, rgba(4,120,87,0.30) 100%)',
                border: '1px solid rgba(52,211,153,0.65)',
              }}
            >
              <span
                className="absolute top-0 bottom-0 left-0 bg-emerald-500/80 transition-[width] duration-75"
                style={{ width: `${holding ? progress : 0}%` }}
                aria-hidden
              />
              <span className="relative flex items-center justify-center gap-2">
                {sending ? (
                  <><Loader2 className="w-4 h-4 animate-spin" aria-hidden /> {t('emergency.target.ending')}</>
                ) : (
                  t('emergency.target.holdToEnd')
                )}
              </span>
            </button>
            <p className="text-center text-xs text-white/55">{t('emergency.target.holdToEndHint')}</p>
          </div>
        )}
      </div>
      {holdAlt.armed && (
        <HoldAlternativeConfirm
          testId="panic-end-confirm"
          tone="end"
          title={t('emergency.holdAlt.titleEnd')}
          body={t('emergency.holdAlt.bodyEnd', { label: labelOf(holdAlt.armed) })}
          waiting={t('emergency.holdAlt.waiting')}
          readyText={t('emergency.holdAlt.ready')}
          confirmLabel={t('emergency.holdAlt.sendAllClear')}
          cancelLabel={t('emergency.holdAlt.cancel')}
          reach={reachWords(holdAlt.armed)}
          ready={holdAlt.ready}
          onConfirm={() => {
            const alert = holdAlt.take();
            if (alert && !sendingRef.current) void send(alert);
          }}
          onCancel={() => {
            holdAlt.cancel();
            announce(t('emergency.holdAlt.endCancelled'));
          }}
        />
      )}
    </div>
  );
}
