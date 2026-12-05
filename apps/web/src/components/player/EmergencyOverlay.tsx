"use client";

/**
 * Sprint 5: Emergency overlay for the player/kiosk.
 *
 * Subscribes to active emergency messages for a tenant via HTTP polling
 * (matches the existing fallback pattern — WebSocket attachment is wired
 * at the player page level; this overlay only needs the latest state).
 *
 * Renders on top of the running playlist. Severity drives the visual:
 *   INFO     — yellow banner, non-intrusive
 *   WARN     — orange banner with accent
 *   CRITICAL — full-screen red, flashing border
 *
 * SOS and MEDIA_ALERT render the full overlay. TEXT_BROADCAST shows a
 * banner-style overlay unless severity is CRITICAL.
 */

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ShieldAlert, Volume2 } from 'lucide-react';
import { useEmergencyFaceStage } from './useEmergencyFaceStage';
import { emergencyPaintIdentity } from '@/app/player/emergencyPaintProof';
import { isBannerEmergencyMessage } from '@/app/player/emergencySurface';
import { compareEmergencyMessages, emergencyMessageFromPollRow } from '@/app/player/pushedMessages';
import type { BannerOptions } from '@cms/api-types';
import { BroadcastBannerBar, BANNER_SEVERITY_STYLES } from './BroadcastBannerBar';
import { updateBroadcastBannerInset } from '@/app/player/emergencyHold';
import { FoldedHalves, useLedFolded } from '@/app/player/ledFold';
import type { BroadcastLayout } from '@/app/player/broadcastLayout';

/** The API accepts only https:// emergency media (media-url-guard.ts); refuse
 *  anything else here too, so a pushed message can never inject a script URL. */
export function safeEmergencyMediaUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
}

/**
 * P0 (2026-06-27, Greg live-tested on the 960×1080 LED) — the full-screen
 * emergency render used FIXED sizes (text-8xl headline, w-32 icon, p-12) and
 * centered with NO fit. On a portrait / non-1080p canvas a real lockdown
 * message wraps taller than the viewport and centered overflow CLIPS it top
 * AND bottom → unreadable life-safety text. Unacceptable.
 *
 * FitToViewport measures the natural content size vs the available space and
 * scales the whole block DOWN (never up) with a CSS transform so the message
 * is ALWAYS the largest size that fully fits — on 960×1080, 320×1080 ribbons,
 * 4K, anything. transform:scale is Chromium-83-safe (Taurus). Re-measures on
 * resize + font load. A one-frame unscaled flash self-corrects instantly.
 */
function FitToViewport({ children, padding = 40 }: { children: React.ReactNode; padding?: number }) {
  const outerRef = useRef<HTMLDivElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  const faceStage = useEmergencyFaceStage();

  useEffect(() => {
    if (faceStage) return;
    const measure = () => {
      const outer = outerRef.current;
      const inner = innerRef.current;
      if (!outer || !inner) return;
      const aw = outer.clientWidth - padding * 2;
      const ah = outer.clientHeight - padding * 2;
      // scrollWidth/Height = the UNtransformed natural size (transform is
      // visual only, doesn't change the layout box), so this never feeds back.
      const cw = inner.scrollWidth;
      const ch = inner.scrollHeight;
      if (cw <= 0 || ch <= 0 || aw <= 0 || ah <= 0) return;
      const s = Math.min(1, aw / cw, ah / ch);
      setScale(s > 0 && Number.isFinite(s) ? s : 1);
    };
    measure();
    let ro: ResizeObserver | undefined;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(measure);
      if (outerRef.current) ro.observe(outerRef.current);
      if (innerRef.current) ro.observe(innerRef.current);
    }
    const fonts = (document as { fonts?: { ready?: Promise<unknown> } }).fonts;
    if (fonts?.ready?.then) fonts.ready.then(measure).catch(() => {});
    window.addEventListener('resize', measure);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [children, padding, faceStage]);

  if (faceStage) return <div style={{ position: 'absolute', top: 0, left: 0, width: '100%', height: '100%',
    boxSizing: 'border-box', padding, overflow: 'auto', display: 'flex', flexDirection: 'column' }}>
    <div style={{ width: '100%', margin: 'auto 0', flexShrink: 0, display: 'flex', flexDirection: 'column', alignItems: 'center' }}>{children}</div>
  </div>;

  return (
    <div
      ref={outerRef}
      style={{
        position: 'absolute',
        top: 0,
        right: 0,
        bottom: 0,
        left: 0,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        overflow: 'hidden',
      }}
    >
      <div
        ref={innerRef}
        style={{
          transform: scale < 1 ? `scale(${scale})` : undefined,
          transformOrigin: 'center center',
        }}
      >
        {children}
      </div>
    </div>
  );
}

/**
 * P0 (2026-06-28, Greg live-caught on the 960×1080 LED): "the emergency text
 * is cut off by half — it thinks it's 1920×1080."
 *
 * Root cause: the full-screen emergency root is `position: fixed` and, on a
 * NovaStar/Taurus controller, `position:fixed` resolves to the WebView's
 * frame-buffer VIEWPORT (forced 1920×1080 minimum) — NOT the LED's actual
 * visible canvas (e.g. 960×1080). So FitToViewport measured 1920 wide, sized
 * the message to 1920, and the panel only shows the top-left 960 → the right
 * half is cropped off the wall. Normal playlist content doesn't have this
 * problem because it renders inside TemplateScaler, which measures its
 * canvas-pinned parent (960) and scales to fit; the emergency overlay is
 * mounted OUTSIDE that scaler.
 *
 * Fix: size the emergency takeover to the LED's real canvas — read the same
 * `edu_canvasW/edu_canvasH` (URL param → localStorage) that TemplateScaler /
 * layout.tsx use, and anchor the overlay TOP-LEFT (the region a NovaStar/TB
 * controller lights up by default with zero pixel-mapping). When no canvas
 * override is set (a normal 1920×1080 screen / admin browser preview) we fall
 * back to the full viewport via top/right/bottom/left:0 — no vw/vh (those are
 * unreliable inside a 90°-rotated preview body on Taurus). Re-reads on resize
 * + storage so a late canvas-set (manifest applies it after mount) is honored.
 */
function useLedCanvas(activeKey: string | null): { w: number | null; h: number | null } {
  const [dims, setDims] = useState<{ w: number | null; h: number | null }>({ w: null, h: null });
  useEffect(() => {
    const read = () => {
      try {
        const p = new URLSearchParams(window.location.search);
        const uw = parseInt(p.get('canvasW') || '', 10);
        const uh = parseInt(p.get('canvasH') || '', 10);
        const lw = parseInt(localStorage.getItem('edu_canvasW') || '', 10);
        const lh = parseInt(localStorage.getItem('edu_canvasH') || '', 10);
        const w = uw > 0 ? uw : (lw > 0 ? lw : null);
        const h = uh > 0 ? uh : (lh > 0 ? lh : null);
        setDims((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
      } catch {
        /* ignore — fall back to viewport */
      }
    };
    read();
    // CRITICAL (2026-06-28, Greg live-caught round 2 — still cut off at 1920):
    // the player writes `edu_canvasW` to localStorage only AFTER it fetches the
    // manifest, which is AFTER this overlay has mounted — and a same-tab
    // `localStorage.setItem` does NOT fire a `storage` event. So a mount-only
    // read caches null and the takeover falls back to the 1920 frame-buffer
    // viewport FOREVER (the playlist fits 960 via its own manifest-watching
    // effect, but the emergency overlay had no such effect → it alone stayed at
    // 1920). Poll so we pick up the canvas within ~1s of it being set, and
    // re-read whenever an emergency becomes active (activeKey changes) so the
    // value is always fresh at the moment the alert is shown.
    const iv = setInterval(read, 1000);
    window.addEventListener('storage', read);
    window.addEventListener('resize', read);
    return () => {
      clearInterval(iv);
      window.removeEventListener('storage', read);
      window.removeEventListener('resize', read);
    };
  }, [activeKey]);
  return dims;
}

export interface EmergencyMessageView {
  id: string;
  type: 'SOS' | 'TEXT_BROADCAST' | 'MEDIA_ALERT';
  severity: 'INFO' | 'WARN' | 'CRITICAL';
  textBlob: string | null;
  mediaUrls: string[];
  audioUrl: string | null;
  expiresAt: number | null;
  createdAt: string;
  /** INFO / WARN text broadcasts only: sender's colour + scrolling choice. */
  banner?: BannerOptions;
}

interface Props {
  /** Pre-resolved active message (e.g. pushed via WebSocket).  */
  message?: EmergencyMessageView | null;
  /** Optional polling config — when provided, overlay self-fetches. */
  tenantId?: string;
  apiUrl?: string;
  pollMs?: number;
  /**
   * Deep-audit F2b (2026-08-30) — the manifest-independent lockdown
   * backstop. The device-authed /emergency/messages response has ALWAYS
   * carried `tenantStatus` (the tenant's live emergencyStatus) and the
   * player never read it: a tenant-wide alert reached the glass through
   * exactly one path, the manifest. When this poll sees an active tenant
   * emergency, it invokes the hint (rate-limited to 1/15 s) so the page
   * can force an immediate manifest reconcile — a second, independent leg
   * for the one payload that must never depend on a single code path. The
   * PAGE decides whether it is already displaying the alert.
   */
  onTenantEmergencyHint?: () => void;
  /**
   * The page keeps regular playback held while a poll-only message is
   * visible. `takeover` (2026-10-23, B3) says whether that message is a
   * FULL-SCREEN one (SOS / media / CRITICAL text) — a banner-style INFO /
   * WARN broadcast overlays the content instead of taking it down.
   */
  onPolledActiveChange?: (active: boolean, takeover: boolean) => void;
  /**
   * EMG-04 (2026-11-21) — the message this overlay's OWN poll is showing (or
   * null). The page keeps it so that, when the first pushed message takes the
   * overlay over (this poll stops while `message` is set), the polled one
   * stays in the running and a lower-severity push cannot hide it.
   */
  onPolledMessageChange?: (message: EmergencyMessageView | null) => void;
  onBannerLayoutChange?: (layout: BroadcastLayout | null) => void;
  /**
   * 2026-11-02 — the app refused banner posture for this screen (its live
   * native video could not be proven correct under a banner), so an INFO /
   * WARN broadcast renders the FULL presentation instead of a top banner.
   */
  fullPresentation?: boolean;
  /**
   * 2026-11-23 — a tenant alert (manifest override, live or drill; a signed
   * OVERRIDE being confirmed; the staged emergency board) is on the glass and
   * outranks an INFO / WARN broadcast banner. The banner-class message stays
   * HELD (the page keeps it, this overlay's poll stays stopped because
   * `message` is still set) but renders NOTHING — neither the top banner nor,
   * when the app refused banner posture (`fullPresentation`), the full-screen
   * broadcast form, which would otherwise cover the alert completely. Its
   * layout is withdrawn, so the content (the staged board) is not inset under
   * a banner that is not there. SOS / MEDIA_ALERT / CRITICAL text are not
   * affected. At the all-clear the page drops this flag and the banner is
   * back, unchanged.
   */
  suppressBanner?: boolean;
  /**
   * P0-2 (life-safety) — paired kiosks carry a DEVICE JWT, not a user
   * session cookie. When set, the overlay polls the DEVICE-authed
   * GET /emergency/messages endpoint with `Authorization: Bearer`
   * instead of the user-session GET /emergency/status (which 401s for
   * devices). `screenId` is required by the device endpoint's auth
   * (the token's sub must match), but the server reads it from the
   * token — we pass it only to gate which path we take.
   */
  screenId?: string | null;
  deviceToken?: string | null;
}

// `solidBg` is a raw hex applied via INLINE style so the emergency takeover
// ALWAYS paints opaque — even if Tailwind fails to load on the kiosk WebView
// (a real Taurus failure mode, cf. the 2026-05-13 "template went black"
// bug). Relying on the `bg-*` CLASS alone meant that when Tailwind didn't
// load, the overlay was transparent and the running playlist showed straight
// through behind the alert (Greg live-caught this on the 960×1080 LED). Hex
// values match the Tailwind classes (yellow-400 / orange-500 / red-700) at
// FULL opacity — a life-safety takeover must never be see-through.
const severityStyles = {
  INFO: BANNER_SEVERITY_STYLES.INFO,
  WARN: BANNER_SEVERITY_STYLES.WARN,
  CRITICAL: {
    bg: 'bg-red-700',
    solidBg: '#b91c1c',
    border: 'border-red-900',
    text: 'text-white',
    icon: ShieldAlert,
    animate: 'animate-pulse',
  },
} as const;

export function EmergencyOverlay({ message, tenantId, apiUrl, pollMs = 10000, deviceToken, onTenantEmergencyHint, onPolledActiveChange, onPolledMessageChange, onBannerLayoutChange, fullPresentation = false, suppressBanner = false }: Props) {
  // F2b hint rate-limiter — survives effect re-runs, deliberately not state.
  const lastTenantHintAtRef = useRef(0);
  // E-P1-05 — consecutive-empty counter for the polled overlay (see below).
  const emptyPollStreakRef = useRef(0);
  const [polled, setPolled] = useState<EmergencyMessageView | null>(null);
  const polledActive = !!polled;
  const polledTakeover = polledActive && !isBannerEmergencyMessage(polled);
  useEffect(() => { onPolledActiveChange?.(polledActive, polledTakeover); }, [polledActive, polledTakeover, onPolledActiveChange]);
  useEffect(() => { onPolledMessageChange?.(polled); }, [polled, onPolledMessageChange]);
  // LED canvas (960×1080 etc.) so the takeover sizes to the visible panel, not
  // the 1920 frame-buffer viewport. See useLedCanvas above (Greg's "cut off by
  // half / thinks it's 1920×1080" P0). Pass the active message id so the canvas
  // is re-read the instant an alert fires (the value is set by the manifest
  // after this overlay first mounts).
  const canvas = useLedCanvas(message?.id ?? polled?.id ?? null);
  const faceStage = useEmergencyFaceStage();
  // 2026-12-05 — folded LED poster (ledFold.tsx): the takeover is drawn on both halves.
  const ledFolded = useLedFolded();
  const bannerRef = useRef<HTMLDivElement>(null);
  const displayed = message || polled;
  const bannerSuppressed = suppressBanner && isBannerEmergencyMessage(displayed);
  const bannerVisible = isBannerEmergencyMessage(displayed) && !fullPresentation && !bannerSuppressed;
  useLayoutEffect(() => {
    if (!bannerVisible) { onBannerLayoutChange?.(null); updateBroadcastBannerInset(0); return; }
    const banner = bannerRef.current;
    if (!banner) return;
    const measure = () => {
      const height = faceStage?.height ?? canvas.h ?? (parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--led-h')) || document.body.clientHeight);
      const layout = { width: banner.offsetWidth, height, bannerHeight: banner.offsetHeight };
      onBannerLayoutChange?.(layout);
      updateBroadcastBannerInset(height > 0 ? layout.bannerHeight / height : 0, document.body.style.transform.includes('rotate(90deg)') ? 90 : 0);
    };
    measure();
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    observer?.observe(banner);
    const bodyObserver = new MutationObserver(measure);
    bodyObserver.observe(document.body, { attributes: true, attributeFilter: ['style'] });
    window.addEventListener('resize', measure);
    return () => { observer?.disconnect(); bodyObserver.disconnect(); window.removeEventListener('resize', measure); onBannerLayoutChange?.(null); updateBroadcastBannerInset(0); };
  }, [bannerVisible, displayed?.textBlob, displayed?.banner?.mode, displayed?.banner?.speed, displayed?.banner?.size, canvas.h, canvas.w, faceStage?.height, faceStage?.width, onBannerLayoutChange]);

  useEffect(() => {
    if (message) {
      // EMG-04 (2026-11-21): when a pushed message takes this overlay over,
      // the page has already taken what this poll was showing into its held
      // set (`onPolledMessageChange`), where it is ranked, cleared by id and
      // reconciled. Drop the local copy: kept, it came back on the glass the
      // moment the pushed set emptied, even when it had been cleared since.
      emptyPollStreakRef.current = 0;
      // eslint-disable-next-line react-hooks/set-state-in-effect -- a one-shot reset when the prop takes over, not a render loop
      setPolled(null);
      return;
    }
    if (!apiUrl) return;
    // A paired kiosk needs EITHER a device token (device-authed path)
    // or a tenantId (user-session path). Without either we can't poll.
    if (!deviceToken && !tenantId) return;

    let stopped = false;
    const tick = async () => {
      try {
        // P0-2 (life-safety): a paired kiosk has a DEVICE JWT, not a
        // session cookie. Hit the device-authed /emergency/messages
        // endpoint with a Bearer token. Only fall back to the
        // user-session /emergency/status (cookie) when no device token
        // exists (admin browser preview of the player). Previously this
        // ALWAYS used credentials:'include' → 401 on kiosks → the
        // `if (!res.ok) return` below swallowed it, so SOS / broadcast
        // / media alerts never reached the wall when the WS was down.
        const res = deviceToken
          ? await fetch(`${apiUrl}/emergency/messages`, {
              headers: { Authorization: `Bearer ${deviceToken}` },
            })
          : await fetch(`${apiUrl}/emergency/status?tenantId=${encodeURIComponent(tenantId || '')}`, {
              credentials: 'include',
            });
        if (stopped) return;
        if (!res.ok) {
          // Do NOT swallow silently (the old bug). A 401/403 here means
          // the kiosk can't read its own emergency state — a life-safety
          // delivery failure that must be visible in the player console.
          console.warn(
            `[EmergencyOverlay] poll failed: ${res.status} ${res.statusText} ` +
              `(${deviceToken ? 'device' : 'session'} path) — alerts may not reach this screen if the WebSocket is also down`,
          );
          return;
        }
        const json = await res.json();
        // F2b — tenant-wide emergency hint (see the prop's doc above).
        if (
          onTenantEmergencyHint &&
          typeof json.tenantStatus === 'string' &&
          json.tenantStatus !== 'INACTIVE' &&
          Date.now() - lastTenantHintAtRef.current > 15_000
        ) {
          lastTenantHintAtRef.current = Date.now();
          onTenantEmergencyHint();
        }
        // One row mapper and one order for the poll AND the page's pushed
        // set (`pushedMessages.ts`, EMG-04), so the two can never disagree.
        const active: EmergencyMessageView[] = (json.active || []).map(emergencyMessageFromPollRow);
        // Highest severity first, then newest.
        active.sort(compareEmergencyMessages);
        // Deepest-audit E-P1-05 (2026-08-30): ONE empty poll must not drop
        // a displayed alert — the manifest path already requires repeated
        // confirmation before clearing, and a single blip (replica race, a
        // proxy serving a stale empty, a mid-deploy 200) here could take an
        // SOS off the wall for a poll cycle. Clearing now requires TWO
        // consecutive empty results; any active result resets the streak.
        if (active[0]) {
          emptyPollStreakRef.current = 0;
          setPolled(active[0]);
        } else {
          emptyPollStreakRef.current += 1;
          if (emptyPollStreakRef.current >= 2) setPolled(null);
        }
      } catch {
        /* ignore — offline; overlay stays on last known state */
      }
    };

    tick();
    const h = setInterval(tick, pollMs);
    return () => { stopped = true; clearInterval(h); };
  }, [message, tenantId, apiUrl, pollMs, deviceToken, onTenantEmergencyHint]);

  const active = message || polled;
  if (!active) return null;
  // A tenant alert outranks a banner (see `suppressBanner`): held, not drawn —
  // in either presentation.
  if (bannerSuppressed) return null;

  const style = severityStyles[active.severity] || severityStyles.CRITICAL;
  const Icon = style.icon;

  // Banner-style for INFO text broadcasts, full-screen for everything else.
  // Shared with the page's surface decision (`emergencySurface.ts`) so the
  // two can never disagree about which messages take the content down.
  const isBanner = isBannerEmergencyMessage(active) && !fullPresentation;

  // 2026-05-26 P0-5 — Chromium-83 sweep on a life-safety surface.
  // NovaStar Taurus LED controllers ship Chromium 83 and several K-12
  // pilots play on Taurus walls. apps/web/CLAUDE.md rule #10 bans flex GAP
  // utilities (Chrome 84+; on 83 they collapse and icon+text stick
  // together → unreadable lockdown banner), Tailwind BLUR utilities
  // (Chromium 76+ but flaky on older Android WebView; renders as
  // transparent on Taurus), and vh/vw inside rotated bodies (player
  // preview mode). Fix: explicit margins instead of flex GAP, drop
  // the BLUR utility entirely (the /95 bg opacity is already nearly
  // opaque; blur was aesthetic polish, not load-bearing). Same render
  // on modern engines; correct render on Chromium 83.
  if (isBanner) {
    // 2026-06-27 (LANE 1 life-safety) — the banner is top-anchored and was a
    // plain `flex` row with `text-xl` and NO height bound + NO word-break. On a
    // narrow 320×1080 ribbon a long broadcast (or one long unbreakable word /
    // URL) overflowed horizontally and pushed the icon offscreen; on a short
    // canvas an unbounded banner could grow to cover the whole screen.
    // Fix — all readability, no logic change:
    //   • cap the banner at 40vh + `overflow-hidden` so it can NEVER become
    //     the whole canvas (40vh at text-xl holds ~12 lines — more than any
    //     real broadcast), and
    //   • `min-w-0` + `whitespace-pre-wrap` + `break-words` so a long word /
    //     URL wraps instead of running off a narrow ribbon edge.
    // Taurus-safe (no `inset`, no flex `gap` — the ml-4 stands in for a row
    // gap; vh on a top-anchored fixed bar is fine).
    const stageWidth = faceStage?.width ?? canvas.w ?? (parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--led-w')) || window.innerWidth);
    return createPortal(
      <BroadcastBannerBar
        barRef={bannerRef}
        severity={active.severity === 'INFO' ? 'INFO' : 'WARN'}
        text={active.textBlob ?? ''}
        options={active.banner}
        stageWidth={stageWidth}
        className={`fixed top-0 left-0 z-[9999]`}
        rootProps={{
          role: 'alert',
          'aria-live': 'assertive',
          'data-edu-emergency-root': 'banner',
          'data-edu-emergency-identity': emergencyPaintIdentity(active),
        }}
        // Width pinned to the LED canvas (960 etc.) so the banner spans only the
        // visible panel, not the 1920 frame buffer. maxHeight in px off canvasH
        // when known (vh is unreliable in a rotated Taurus preview body).
        style={{
          // 2026-09-01 (G-fleet P0): never the layout viewport. A `right: 0`
          // fixed bar spans the LAYOUT viewport, which on the 3x 2160x3840
          // WebViews is ~720 CSS px. The canonical canvas (--led-w/--led-h,
          // published by player/layout.tsx on every boot) is the width; the
          // operator's LED canvas override still wins when set.
          width: faceStage?.width ?? (canvas.w ? `${canvas.w}px` : 'var(--led-w, 100vw)'),
          maxHeight: faceStage ? faceStage.height * 0.4 : canvas.h
            ? `${Math.round(canvas.h * 0.4)}px`
            : 'calc(var(--led-h, 100vh) * 0.4)',
          ...(faceStage ? { overflowY: 'auto' as const } : {}),
        }}
      />, document.body
    );
  }

  return (
    <div
      role="alert"
      aria-live="assertive"
      data-edu-emergency-root="full"
      data-edu-emergency-identity={emergencyPaintIdentity(active)}
      className={`fixed z-[9999] ${style.bg} ${style.text} ${style.animate}`}
      // FULL-VIEWPORT opaque backdrop — ALWAYS covers the entire frame buffer
      // so the running playlist can NEVER show behind a life-safety takeover.
      // (2026-06-28, Greg live-caught round 3: when the WHOLE overlay was shrunk
      // to the 960 canvas, the playlist showed through — the LED's visible panel
      // is WIDER than 960, so a 960-wide overlay only covered part of it and the
      // rest kept playing the playlist, even cycling slides. The pre-shrink
      // full-viewport overlay WAS solid; we keep that for the background and
      // confine only the TEXT to the canvas below.) Longhand only (Taurus-safe);
      // backgroundColor is the guaranteed-opaque paint even if Tailwind's bg
      // class fails to load on the kiosk WebView.
      style={{
        position: 'fixed',
        top: 0,
        left: 0,
        // ── THE CANONICAL CANVAS, NOT THE VIEWPORT (2026-09-01, G-fleet P0) ──
        // A `position: fixed` box with four zero sides is sized by the LAYOUT
        // viewport. On the 3× Android WebViews of the 2160×3840 portrait
        // fleet that is ~720×1280 CSS px, while player/layout.tsx has pinned
        // the document to the panel's real 2160×3840 — so this life-safety
        // takeover covered ONE THIRD of the glass, top-left, and the
        // operator's drill photographed "tiny emergency images" on every G
        // screen. Explicit width/height from the canonical canvas (same var
        // the media branch and the splash use); only two sides are set so
        // this object can never serialize to the four-side shorthand
        // (apps/web/CLAUDE.md rule #10, third variant).
        width: faceStage?.width ?? 'var(--led-w, 100vw)',
        height: faceStage?.height ?? 'var(--led-h, 100vh)',
        backgroundColor: style.solidBg,
      }}
    >
      {/* Content region confined to the LED canvas (e.g. 960×1080), anchored
          TOP-LEFT (where a NovaStar/TB controller lights up by default), so the
          message FITS the visible panel instead of being sized to the 1920
          frame buffer (Greg's "cut off / thinks it's 1920" P0). Falls back to
          the full overlay (100%/100%) when no canvas override is set. The
          opaque background above always covers the whole panel regardless. */}
      <div
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          width: faceStage ? '100%' : canvas.w ? `${canvas.w}px` : '100%',
          height: faceStage ? '100%' : canvas.h ? `${canvas.h}px` : '100%',
        }}
      >
      {active.severity === 'CRITICAL' && (
        <div className="pointer-events-none absolute top-0 right-0 bottom-0 left-0 border-[12px] border-red-500 animate-pulse z-10" aria-hidden />
      )}

      {/* P0 2026-06-27 — scale-to-fit so the message is never clipped on a
          960×1080 / portrait / ribbon canvas (Greg live-caught the cutoff).
          max-w-6xl keeps long copy wrapping; FitToViewport shrinks the whole
          block to the largest size that fully fits. */}
      {/* 2026-12-05 — folded LED poster: the message is drawn on both halves
          (ledFold.tsx); the side-B copy never plays the audio a second time. */}
      <FoldedHalves folded={ledFolded && !faceStage}>{(side) => (
      <FitToViewport padding={40}>
      <div className="relative max-w-6xl text-center" style={faceStage ? { width: '100%', minWidth: 0 } : undefined}>
        <Icon className="w-32 h-32 mx-auto mb-6" />
        <div className="text-sm uppercase tracking-[0.4em] font-bold opacity-80 mb-2">
          {active.type === 'SOS' ? 'Staff SOS' : active.type === 'MEDIA_ALERT' ? 'Emergency Alert' : 'Broadcast'}
        </div>
        {active.textBlob && (
          <h1 className="text-6xl md:text-8xl font-black leading-tight mb-8 whitespace-pre-wrap break-words">
            {active.textBlob}
          </h1>
        )}

        {active.mediaUrls && active.mediaUrls.length > 0 && (
          // Grid `gap-*` requires Chrome 84+. Use a negative-margin /
          // positive-padding pair instead — works on every engine.
          // max-h uses a fixed pixel cap rather than `vh` so the
          // 90°-rotated preview-mode body doesn't size against the
          // wrong axis on Taurus.
          <div className="grid grid-cols-1 md:grid-cols-2 mt-6 -m-2" style={{ maxHeight: '432px', ...(faceStage ? { gridTemplateColumns: faceStage.orientation === 'portrait' ? 'minmax(0, 1fr)' : 'repeat(2, minmax(0, 1fr))' } : {}) }}>
            {active.mediaUrls.slice(0, 4).map(safeEmergencyMediaUrl).filter((url): url is string => !!url).map((url) => {
              const isVideo = /\.(mp4|webm|ogg)(\?|$)/i.test(url);
              return (
                <div key={url} className="p-2">
                  {isVideo ? (
                    <video src={url} autoPlay muted loop playsInline className="w-full h-full object-cover rounded-lg border-2 border-white/40" style={faceStage ? { objectFit: 'contain' } : undefined} />
                  ) : (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={url} alt="Emergency media" className="w-full h-full object-cover rounded-lg border-2 border-white/40" style={faceStage ? { objectFit: 'contain' } : undefined} />
                  )}
                </div>
              );
            })}
          </div>
        )}

        {active.audioUrl && side === 'a' && (
          <div className="mt-6 flex items-center justify-center text-lg">
            <Volume2 className="w-6 h-6" />
            {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
            <audio src={active.audioUrl} autoPlay controls className="max-w-md ml-3" />
          </div>
        )}
      </div>
      </FitToViewport>
      )}</FoldedHalves>
      </div>
    </div>
  );
}

export default EmergencyOverlay;
