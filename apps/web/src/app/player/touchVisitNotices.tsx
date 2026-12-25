"use client";
/**
 * The touch board's visitor notices and the one rule that ends a visit when
 * an alert takes the screen (2026-12-11, after review).
 *
 *  - `alertTakesScreen` / `useEndVisitOnAlert`: the moment ANY emergency
 *    signal the player already has is up, the visitor's choices end — the
 *    language they picked, high contrast (lib/touch-board-reset.ts) and the
 *    "Are you still there?" notice. From a LAYOUT effect, so it lands before
 *    the alert paints. This file only READS the signals the player passes
 *    in; it changes nothing about how an alert is raised, held or released.
 *  - `StillThereNotice`: the notice itself. A press on it that never
 *    becomes a click hides it too (pointercancel at once; pointerup after a
 *    short grace, so a real click lands on the notice first and never falls
 *    through to the tile underneath).
 *  - `TOUCH_NOTICE_SIZES`: the notice and the empty-page card sit outside
 *    TemplateScaler, so their sizes follow the screen (vmin) instead of
 *    fixed rem/px. Chromium 83 supports vmin and max().
 *
 * Statically imported by the player page: nothing here may pull in the widget
 * world (see the import note at the top of page.tsx). Longhand sides only, no
 * flex gap (Taurus).
 */
import React, { useEffect, useLayoutEffect, useRef } from 'react';
import { announceTouchBoardReset } from '@/lib/touch-board-reset';

/** Every emergency signal the player page has, read as-is. */
export interface TouchAlertSignals {
  /** The typed alert on the glass (page state `activeEmergency`). */
  activeEmergency: unknown;
  /** The display hold is raised (`emergencyRenderHold`). */
  renderHold: boolean;
  /** Playback is held for an alert (`emergencyPlaybackHold`). */
  playbackHold: boolean;
  /** A pushed emergency message is shown (`pushedEmergencyMessage`). */
  pushedMessage: unknown;
  /** The overlay's own poll holds an alert (`polledEmergencyHeld`). */
  polledHeld: boolean;
  /** The overlay's own poll says it takes the screen (`polledEmergencyTakeover`). */
  polledTakeover: boolean;
  /** The playlist on the glass is the emergency playlist. */
  playlistIsEmergency: boolean;
  /** The staged emergency template is ready to show (`emergencyTemplateReady`). */
  emergencyTemplateReady: boolean;
}

/** Pure: whether any emergency signal is up. Any one is enough. */
export function alertTakesScreen(s: TouchAlertSignals): boolean {
  return !!s.activeEmergency
    || s.renderHold === true
    || s.playbackHold === true
    || !!s.pushedMessage
    || s.polledHeld === true
    || s.polledTakeover === true
    || s.playlistIsEmergency === true
    || s.emergencyTemplateReady === true;
}

/**
 * When `alertUp` turns true (or is true on mount), call `onEnd` (the page
 * hides its notice) and announce the touch-board reset, in a layout effect:
 * React applies the state those trigger before the browser paints, and the
 * visitor-language and contrast listeners restore synchronously.
 */
export function useEndVisitOnAlert(alertUp: boolean, onEnd: () => void): void {
  const onEndRef = useRef(onEnd);
  onEndRef.current = onEnd;
  useLayoutEffect(() => {
    if (!alertUp) return;
    try { onEndRef.current(); } catch { /* never break the alert path */ }
    announceTouchBoardReset();
  }, [alertUp]);
}

/** Notice and empty-page card sizes, from the screen (they sit outside TemplateScaler). */
export const TOUCH_NOTICE_SIZES = {
  card: { maxWidth: '80vmin', padding: '3.5vmin 4.5vmin', borderRadius: '2vmin' } as React.CSSProperties,
  title: { fontSize: 'max(24px, 4.4vmin)', lineHeight: 1.1, marginBottom: '1.2vmin' } as React.CSSProperties,
  body: { fontSize: 'max(16px, 2.4vmin)', lineHeight: 1.35, marginBottom: '3vmin' } as React.CSSProperties,
  button: { fontSize: 'max(16px, 2.4vmin)', padding: '1.8vmin 3.4vmin', borderRadius: '1.4vmin', minHeight: 44, minWidth: 44 } as React.CSSProperties,
};

/** After a pointerup on the notice with no click, how long before it hides. */
export const STILL_THERE_RELEASE_GRACE_MS = 350;

export function StillThereNotice({
  title, body, keepLabel, onDismiss,
}: {
  title: string;
  body: string;
  keepLabel: string;
  onDismiss: () => void;
}) {
  const graceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearGrace = () => {
    if (graceRef.current) clearTimeout(graceRef.current);
    graceRef.current = null;
  };
  useEffect(() => clearGrace, []);
  const dismiss = () => { clearGrace(); onDismiss(); };

  return (
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions, jsx-a11y/click-events-have-key-events
    <div
      className="absolute flex items-center justify-center text-center z-[950]"
      style={{ top: 0, right: 0, bottom: 0, left: 0, backgroundColor: 'rgba(15, 23, 42, 0.55)', padding: '0 4vmin' }}
      // A tap hides it here, on the click, which this layer swallows; the
      // window pointerdown listener leaves taps on the notice alone
      // (pointerDownHidesStillThere), or the click would land underneath.
      onClick={(e) => { e.stopPropagation(); dismiss(); }}
      // A press that never clicks: a cancelled pointer (a drag the browser
      // took) gets no click at all; a release with no click (a long press)
      // hides after a short grace that a real click always beats.
      onPointerCancel={() => dismiss()}
      onPointerUp={() => {
        clearGrace();
        graceRef.current = setTimeout(() => { graceRef.current = null; onDismiss(); }, STILL_THERE_RELEASE_GRACE_MS);
      }}
      role="alertdialog"
      aria-live="assertive"
      aria-labelledby="touch-still-there-title"
      data-touch-still-there="true"
    >
      <div
        className="shadow-2xl"
        style={{ ...TOUCH_NOTICE_SIZES.card, backgroundColor: '#0f172a', color: '#ffffff', border: '2px solid rgba(255, 255, 255, 0.35)' }}
      >
        <h2 id="touch-still-there-title" className="font-black" style={{ ...TOUCH_NOTICE_SIZES.title, color: '#ffffff' }}>{title}</h2>
        <p style={{ ...TOUCH_NOTICE_SIZES.body, color: 'rgba(255, 255, 255, 0.85)' }}>{body}</p>
        <button
          type="button"
          autoFocus
          onClick={(e) => { e.stopPropagation(); dismiss(); }}
          className="font-bold text-slate-900 bg-white border-4 border-white focus:outline-none focus:ring-4 focus:ring-sky-400"
          style={TOUCH_NOTICE_SIZES.button}
        >
          {keepLabel}
        </button>
      </div>
    </div>
  );
}
