'use client';

/**
 * The press-and-hold's second way in: arm, then confirm (2026-12-02).
 *
 * /panic sends an alert, and ends one, with a 3-second press-and-hold
 * (apps/api/src/emergency/CLAUDE.md, Key Safeguards #5). A finger and a
 * keyboard can hold — Space or Enter held down is the same hold. A screen
 * reader, switch control or voice control usually cannot: it activates a
 * control with a single click and no press of its own, so the hold never
 * starts and the alert cannot be sent from this page at all.
 *
 * Such a click now ARMS the control instead. A confirmation opens naming
 * exactly what will happen (the type, the screens, LIVE or DRILL — fixed at
 * the moment it was armed, as the hold fixes them when it starts); its
 * Confirm button does nothing until the same 3 seconds have passed, and the
 * confirmation withdraws itself, unanswered, after 30 seconds. Cancel and
 * Escape close it with nothing sent; a tap beside it does nothing (and never
 * reaches the buttons behind it). Confirming calls
 * the page's own send — the same credential check, the same request, the
 * same audit row as a completed hold.
 *
 * WHY THIS IS NOT WEAKER THAN THE HOLD. The hold is one deliberate act that
 * lasts 3 seconds. This is two deliberate acts on two different controls, at
 * least 3 seconds apart, the second one on a control that names the alert.
 *
 * WHO GETS IT. Only a click with no pointer or key press of its own on that
 * control (`useHoldAlternative().pressEnds`): a finger tap or a mouse click
 * starts the hold (pointerdown) and its click is the tail of that press, so
 * it never arms; Space and Enter start the keyboard hold the same way. What
 * touch and keyboard users see is unchanged.
 */

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useBottomSheet } from '@/hooks/use-bottom-sheet';

/** An armed confirmation is withdrawn, unanswered, after this long. */
export const HOLD_ALTERNATIVE_EXPIRES_MS = 30_000;

/**
 * A click this soon after a pointer or key press on the same control, or
 * after its release, is the end of that press (the hold's own release), never
 * an arming click. Longer than any hold (3 s) plus the release.
 */
const PRESS_TAIL_MS = 5_000;

interface Armed<T> {
  payload: T;
  armedAt: number;
}

export function useHoldAlternative<T>(opts: { holdMs: number; onExpire?: (payload: T) => void }) {
  const { holdMs } = opts;
  const pressRef = useRef<{ key: string; at: number } | null>(null);
  const [armed, setArmed] = useState<Armed<T> | null>(null);
  const [ready, setReady] = useState(false);
  // The latest callback for the expiry timer, without re-arming it each render.
  const onExpireRef = useRef(opts.onExpire);
  useLayoutEffect(() => {
    onExpireRef.current = opts.onExpire;
  });

  useEffect(() => {
    if (!armed) return;
    const readyTimer = setTimeout(() => setReady(true), Math.max(0, armed.armedAt + holdMs - Date.now()));
    const expireTimer = setTimeout(() => {
      setArmed(null);
      setReady(false);
      onExpireRef.current?.(armed.payload);
    }, HOLD_ALTERNATIVE_EXPIRES_MS);
    return () => {
      clearTimeout(readyTimer);
      clearTimeout(expireTimer);
    };
  }, [armed, holdMs]);

  return {
    armed: armed?.payload ?? null,
    ready,
    /** Call from the control's onPointerDown and from its hold keys' onKeyDown. */
    notePress(key: string) {
      pressRef.current = { key, at: Date.now() };
    },
    /**
     * Call from the control's onPointerUp and from its hold keys' onKeyUp. The
     * click a release produces follows it at once, however long the press
     * lasted, so the release renews the press: a finger kept down past the
     * tail still owns its own click. A release with no press before it on the
     * same control renews nothing.
     */
    noteRelease(key: string) {
      if (pressRef.current?.key === key) pressRef.current = { key, at: Date.now() };
    },
    /**
     * Call from the control's onClick: true when this click is the end of a
     * pointer or key press on the same control (the hold path), false when it
     * came with no press of its own (a screen reader, switch or voice control).
     */
    pressEnds(key: string): boolean {
      const press = pressRef.current;
      pressRef.current = null;
      return !!press && press.key === key && Date.now() - press.at < PRESS_TAIL_MS;
    },
    arm(payload: T) {
      setReady(false);
      setArmed({ payload, armedAt: Date.now() });
    },
    cancel() {
      setArmed(null);
      setReady(false);
    },
    /**
     * The armed payload once the wait is over, and disarm; null before. The
     * guard itself, not only the button's state: a Confirm reached any other
     * way still cannot act early.
     */
    take(): T | null {
      if (!armed || Date.now() - armed.armedAt < holdMs) return null;
      setArmed(null);
      setReady(false);
      return armed.payload;
    },
  };
}

export interface HoldAlternativeConfirmProps {
  title: string;
  body: string;
  /** The organisation and the screens this reaches, when known. Read out with the body. */
  reach?: React.ReactNode;
  /** Said until Confirm unlocks. */
  waiting: string;
  /** Said once it has. */
  readyText: string;
  confirmLabel: string;
  cancelLabel: string;
  ready: boolean;
  tone: 'live' | 'drill' | 'end';
  onConfirm: () => void;
  onCancel: () => void;
  testId: string;
}

const TONE = {
  live: { border: 'rgba(248,113,113,0.6)', confirm: 'linear-gradient(160deg, #ef4444 0%, #b91c1c 100%)' },
  drill: { border: 'rgba(129,140,248,0.7)', confirm: 'linear-gradient(160deg, #6366f1 0%, #4338ca 100%)' },
  end: { border: 'rgba(52,211,153,0.65)', confirm: 'linear-gradient(160deg, #10b981 0%, #047857 100%)' },
} as const;

/**
 * The confirmation itself: an alert dialog over the page. Focus moves to
 * Cancel (the safe control), Tab stays inside, Escape cancels, and focus
 * returns to the control that armed it. The scrim takes no action: Cancel
 * and Escape are the ways out, and a stray tap neither cancels nor reaches
 * the page behind.
 */
export function HoldAlternativeConfirm(props: HoldAlternativeConfirmProps) {
  const { title, body, reach, waiting, readyText, confirmLabel, cancelLabel, ready, tone, onConfirm, onCancel, testId } = props;
  const dialogRef = useRef<HTMLDivElement>(null);
  useBottomSheet({ open: true, onClose: onCancel, sheetRef: dialogRef });
  const colours = TONE[tone];
  return (
    <div className="fixed top-0 right-0 bottom-0 left-0 z-[120] flex items-end sm:items-center justify-center bg-black/70 p-4">
      <div
        ref={dialogRef}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={`${testId}-title`}
        aria-describedby={`${reach ? `${testId}-reach ` : ''}${testId}-body ${testId}-status`}
        data-testid={testId}
        data-ready={ready ? 'true' : 'false'}
        className="w-full max-w-md rounded-3xl border px-5 pt-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] text-white"
        style={{ background: 'linear-gradient(180deg, #16203b 0%, #0b1124 100%)', borderColor: colours.border }}
      >
        <h2 id={`${testId}-title`} className="text-lg font-black tracking-tight">{title}</h2>
        {reach && (
          <p id={`${testId}-reach`} data-testid={`${testId}-reach`} className="mt-2 text-sm text-white/90 break-words">{reach}</p>
        )}
        <p id={`${testId}-body`} className="mt-2 text-sm text-white/80">{body}</p>
        <p id={`${testId}-status`} role="status" className="mt-3 text-sm font-semibold text-white" data-testid={`${testId}-status`}>
          {ready ? readyText : waiting}
        </p>
        <div className="mt-5 grid grid-cols-2 gap-3">
          <button
            type="button"
            onClick={onCancel}
            data-testid={`${testId}-cancel`}
            className="min-h-[52px] rounded-2xl font-bold uppercase tracking-wider text-sm bg-white/[0.08] border border-white/20 text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            // aria-disabled, not disabled: the button stays focusable and is
            // read out while it waits; the click handler is the guard.
            aria-disabled={!ready}
            onClick={() => {
              if (ready) onConfirm();
            }}
            data-testid={`${testId}-confirm`}
            className="min-h-[52px] rounded-2xl font-bold uppercase tracking-wider text-sm text-white aria-disabled:opacity-40 focus:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
            style={{ background: colours.confirm }}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
