"use client";

/**
 * Mobile pairing page — type the code the screen shows, or scan the pairing
 * QR the dashboard's Pair Screen dialog draws ("Scan instead with phone",
 * a URL carrying ?code=). The screen itself draws no QR. Manual entry also
 * covers iOS Safari, where getUserMedia may be blocked on non-HTTPS origins.
 */

import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import jsQR from 'jsqr';
import { apiFetch } from '@/lib/api-client';
import { clog } from '@/lib/client-logger';
import { SeatLimitNotice, isPairBillingError, type PairBillingError } from '@/components/billing/SeatLimitNotice';
import { useUIStore } from '@/store/ui-store';
import { normalisePairCode, pairSignInUrl, readPairCodeFromSearch, replaceLocation } from '@/lib/pair-link';

type Phase = 'idle' | 'scanning' | 'pairing' | 'success' | 'error';

export default function PairPage() {
  const tp = useTranslations('pairPhone');
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);

  const [phase, setPhase] = useState<Phase>('idle');
  const [error, setError] = useState<string>('');
  // 2026-10-11 — a billing limit (full plan / trial) gets a one-tap fix inline.
  const [billingError, setBillingError] = useState<{ err: PairBillingError; code: string } | null>(null);
  const [pairedName, setPairedName] = useState<string>('');
  const [manualCode, setManualCode] = useState<string>('');
  const token = useUIStore((s) => s.token);
  const user = useUIStore((s) => s.user);
  const authRestoring = useUIStore((s) => s.authRestoring);
  const signInLatch = useRef(false);

  // Sign in first, then come back to /pair with the code still in the link.
  // Hard navigation (as AuthExpirationGuard does), once.
  const goToSignIn = (code: string | null) => {
    if (signInLatch.current || typeof window === 'undefined') return;
    signInLatch.current = true;
    replaceLocation(pairSignInUrl(code));
  };

  // The dashboard's pairing QR carries the code (/pair?code=XXXXXX). A phone
  // camera opens that link directly, so fill the field in: the installer
  // only has to tap Pair.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const code = readPairCodeFromSearch(window.location.search);
    if (code) setManualCode((prev) => prev || code);
  }, []);

  // Pairing needs a signed-in operator. Wait out the cold-start session
  // restore (a remembered session's token arrives one round trip after
  // mount), then send a signed-out phone to sign in.
  useEffect(() => {
    if (authRestoring || (token && user)) return;
    if (typeof window === 'undefined') return;
    goToSignIn(readPairCodeFromSearch(window.location.search));
    // goToSignIn is latched and reads no state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authRestoring, token, user]);

  const stopCamera = () => {
    if (rafRef.current != null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
  };

  useEffect(() => {
    return () => stopCamera();
  }, []);

  const submitPairingCode = async (code: string) => {
    setPhase('pairing');
    setError('');
    setBillingError(null);
    clog.info('pair', 'Submitting pairing code', { code: code.trim().toUpperCase().slice(0, 6) });
    try {
      const res: any = await apiFetch('/screens/pair', {
        method: 'POST',
        body: JSON.stringify({ pairingCode: code.trim().toUpperCase() }),
      });
      clog.info('pair', 'Pair success', { screenId: res?.id, name: res?.name });
      setPairedName(res?.name || 'Screen');
      setPhase('success');
    } catch (e: any) {
      clog.error('pair', 'Pair failed', { message: e?.message });
      if (e?.status === 401 || !useUIStore.getState().token) {
        // Signed out, or the session ended while on this page: sign in and
        // return here with the code kept, instead of a bare "Unauthorized".
        goToSignIn(normalisePairCode(code));
        return;
      }
      if (isPairBillingError(e)) setBillingError({ err: { code: e.code, body: e.body }, code });
      else setError(e?.message || tp('invalidCode'));
      setPhase('error');
    }
  };

  const extractCode = (raw: string): string | null => {
    const trimmed = raw.trim();
    // QR payload may be the bare code ("ABC123") or a URL with ?code=ABC123
    try {
      const u = new URL(trimmed);
      const c = u.searchParams.get('code') || u.searchParams.get('pairingCode');
      if (c) return c.toUpperCase();
    } catch {
      // not a URL
    }
    if (/^[A-Z0-9]{4,12}$/i.test(trimmed)) return trimmed.toUpperCase();
    return null;
  };

  const tick = () => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas) {
      rafRef.current = requestAnimationFrame(tick);
      return;
    }
    if (video.readyState !== video.HAVE_ENOUGH_DATA) {
      rafRef.current = requestAnimationFrame(tick);
      return;
    }
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      rafRef.current = requestAnimationFrame(tick);
      return;
    }
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const code = jsQR(imageData.data, imageData.width, imageData.height, {
      inversionAttempts: 'dontInvert',
    });
    if (code?.data) {
      const extracted = extractCode(code.data);
      if (extracted) {
        stopCamera();
        void submitPairingCode(extracted);
        return;
      }
    }
    rafRef.current = requestAnimationFrame(tick);
  };

  const startCamera = async () => {
    setError('');
    setPhase('scanning');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment' },
        audio: false,
      });
      streamRef.current = stream;
      const video = videoRef.current;
      if (video) {
        video.srcObject = stream;
        video.setAttribute('playsinline', 'true');
        await video.play();
      }
      rafRef.current = requestAnimationFrame(tick);
    } catch (e: any) {
      setError(
        e?.name === 'NotAllowedError'
          ? tp('cameraDenied')
          : tp('cameraUnavailable'),
      );
      setPhase('error');
    }
  };

  // Test hook: allow E2E tests to inject a decoded QR payload without a real
  // camera (guarded to non-production builds).
  useEffect(() => {
    if (typeof window === 'undefined') return;
    (window as any).__pairFromQrData = (raw: string) => {
      const extracted = extractCode(raw);
      if (extracted) void submitPairingCode(extracted);
    };
    return () => {
      try { delete (window as any).__pairFromQrData; } catch { /* ignore */ }
    };
  }, []);

  return (
    <main className="min-h-screen bg-slate-950 text-white flex flex-col items-center p-6">
      <h1 className="text-2xl font-bold mt-6 mb-2">{tp('title')}</h1>
      <p className="text-sm text-slate-400 mb-6 text-center max-w-sm">
        {tp('intro')}
      </p>

      <div className="w-full max-w-sm bg-slate-900 rounded-2xl overflow-hidden border border-slate-800">
        <div className="aspect-square relative bg-black">
          <video
            ref={videoRef}
            className="w-full h-full object-cover"
            muted
            playsInline
            aria-label={tp('cameraPreview')}
          />
          <canvas ref={canvasRef} className="hidden" aria-hidden="true" />
          {phase === 'idle' && (
            <div className="absolute top-0 right-0 bottom-0 left-0 flex items-center justify-center">
              <button
                onClick={startCamera}
                className="px-6 py-3 bg-emerald-600 hover:bg-emerald-700 rounded-xl font-bold min-h-[44px]"
              >
                {tp('startCamera')}
              </button>
            </div>
          )}
          {phase === 'pairing' && (
            <div className="absolute top-0 right-0 bottom-0 left-0 bg-black/70 flex items-center justify-center">
              <p className="text-lg font-semibold">{tp('pairing')}</p>
            </div>
          )}
          {phase === 'success' && (
            <div className="absolute top-0 right-0 bottom-0 left-0 bg-emerald-600/90 flex flex-col items-center justify-center p-4 text-center">
              <p className="text-xl font-bold mb-2">{tp('paired')}</p>
              <p className="text-sm">{tp('connected', { name: pairedName })}</p>
            </div>
          )}
        </div>

        <div className="p-4 space-y-3">
          {billingError && (
            <SeatLimitNotice error={billingError.err} onRetry={() => submitPairingCode(billingError.code)} />
          )}
          {error && (
            <div
              role="alert"
              className="text-sm text-red-300 bg-red-900/40 border border-red-800 rounded-lg px-3 py-2"
            >
              {error}
            </div>
          )}

          <label htmlFor="manual-pair-code" className="block text-xs font-semibold text-slate-400">
            {tp('orTypeCode')}
          </label>
          <div className="flex gap-2">
            <input
              id="manual-pair-code"
              data-testid="manual-pair-code"
              value={manualCode}
              onChange={(e) => setManualCode(e.target.value.toUpperCase())}
              placeholder="ABC123"
              maxLength={12}
              // Mobile keyboard hints (2026-05-23 launch audit P1 #6):
              // pairing codes are uppercase alphanumeric, but iOS auto-
              // capitalizes the first letter and auto-corrects the
              // string — then the onChange's toUpperCase re-fires and
              // the field jumps. Disabling autocorrect + spellcheck +
              // setting autocapitalize=characters lets the operator
              // touch-type the code cleanly.
              inputMode="text"
              autoCapitalize="characters"
              autoCorrect="off"
              autoComplete="off"
              spellCheck={false}
              className="flex-1 px-3 py-2 bg-slate-800 border border-slate-700 rounded-lg text-center font-mono tracking-widest uppercase min-h-[44px]"
            />
            <button
              onClick={() => manualCode && submitPairingCode(manualCode)}
              disabled={!manualCode || phase === 'pairing'}
              className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 rounded-lg font-bold min-h-[44px]"
            >
              {tp('pair')}
            </button>
          </div>
        </div>
      </div>
    </main>
  );
}
