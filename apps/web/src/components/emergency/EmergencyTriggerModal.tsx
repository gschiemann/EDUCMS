import { useAppStore } from '@/lib/store';
import { X, Flame, ShieldAlert, FlaskConical, Hand, Lock, HeartPulse, CloudLightning, AlertTriangle, RotateCcw } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useMemo, useState, useTransition } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useOverlayLock } from '@/hooks/use-overlay-lock';
import { broadcastEmergency } from '@/actions/trigger-emergency';
import { clog } from '@/lib/client-logger';
import * as Sentry from '@sentry/nextjs';
import { useEmergencyAnnouncer } from '@/components/emergency/EmergencyLiveRegion';
// 2026-10-05 — alert targeting: All screens (default) / one group / one screen.
import { EmergencyTargetPicker } from '@/components/emergency/EmergencyTargetPicker';
import { EmergencyTargetBar } from '@/components/emergency/EmergencyTargetBar';
// 2026-10-10 — LIVE | DRILL. Local state, defaults to LIVE on every open,
// never persisted (see LiveDrillSwitch.tsx for the rule).
import { LiveDrillSwitch } from '@/components/emergency/LiveDrillSwitch';
import { fetchActiveAlertsForConfirm, fetchEmergencyTargets } from '@/lib/emergency-api';
import { CONFIRM_INPUT_PROPS, isConfirmEnter, typedConfirms } from '@/lib/emergency-confirm';
import {
  DEFAULT_EMERGENCY_MODE,
  allScreensTarget,
  isAllScreens,
  otherLocationAlerts,
  targetChipLabel,
  targetSummary,
  typeIdOf,
  type EmergencyMode,
  type EmergencyTarget,
} from '@/lib/emergency-target';

/**
 * Emergency Trigger — the red button on the dashboard.
 *
 * Trigger-only modal. Setup (which playlist + media plays for each
 * SRP type) happens in /settings → Emergency Content. This modal is
 * for the life-safety moment: pick the type, type the confirm word,
 * fire.
 *
 * The server looks up the right playlist for the tenant by type
 * (panicHoldPlaylistId, panicSecurePlaylistId, panicLockdownPlaylistId,
 * etc.) and broadcasts it on the tenant's signed channel. No playlist
 * selection happens here — that shortens the time-to-trigger and stops
 * operators from pairing a Hold with an Evacuate playlist by mistake.
 *
 * SAFETY: local emergencyActive state is ONLY flipped after the server
 * confirms the broadcast. If the server call rejects, a loud error
 * banner is shown and emergencyActive stays null so the operator knows
 * screens did NOT receive the alert.
 */

interface Props {
  onClose: () => void;
}

export function EmergencyTriggerModal({ onClose }: Props) {
  // Life-safety modal — hide the mobile tab bar so the confirm/fire footer
  // (bottom-anchored on mobile, items-end) is never occluded by the tab bar.
  useOverlayLock();
  // i18n (X7, 2026-08-25): every operator-visible string on this life-safety
  // surface resolves through the catalog. The SRP CONFIRM WORDS
  // (HOLD/SECURE/LOCKDOWN/EVACUATE/SHELTER/MEDICAL) deliberately stay
  // English everywhere — they are the drilled safety-protocol vocabulary,
  // not UI copy. Only the instructions AROUND them are translated.
  const t = useTranslations();
  const setEmergencyActive = useAppStore((state) => state.setEmergencyActive);
  const user = useAppStore((state) => state.user);
  const token = useAppStore((state) => state.token);

  const [selectedType, setSelectedType] = useState<string | null>(null);
  const [confirmKey, setConfirmKey] = useState('');
  const [isPending, startTransition] = useTransition();
  const [dispatchError, setDispatchError] = useState<string | null>(null);
  // A11y / life-safety (P1-9, 2026-05-28): screen-reader live region +
  // best-effort speech, mirroring the mobile /panic page. A blind admin
  // firing a lockdown from this desktop modal now hears type-select →
  // sending → success/failure.
  const { announce, region: liveRegion } = useEmergencyAnnouncer();
  const queryClient = useQueryClient();

  // ── WHERE the alert goes (2026-10-05) ──────────────────────────────────
  // Default: All screens — the target every trigger has always had, so the
  // flow below is unchanged and costs zero extra taps. The list behind
  // "Choose screens" is read once per open (never polled) and is never on the
  // critical path: if it fails, All screens still sends.
  const schoolId = user?.tenantId || 'global';
  const targetsQuery = useQuery({
    queryKey: ['emergency-targets', schoolId],
    queryFn: () => fetchEmergencyTargets(token),
    enabled: !!token,
    staleTime: 60_000,
    retry: 1,
  });
  const allScreens = useMemo(
    () => allScreensTarget(schoolId, targetsQuery.data?.allScreensCount ?? null),
    [schoolId, targetsQuery.data?.allScreensCount],
  );
  const [chosenTarget, setChosenTarget] = useState<EmergencyTarget | null>(null);
  const target = chosenTarget ?? allScreens;
  const [pickerOpen, setPickerOpen] = useState(false);
  // ── Locations below with their own alert (2026-12-02) ─────────────────
  // An alert for All screens reaches every location below the operator's
  // own; a location may already hold its own alert. The confirm step names
  // those locations before the operator sends. Read once per open (never
  // polled, no refetch on focus) and never on the critical path: a failed
  // or slow read shows no note and the trigger sends exactly as before.
  const confirmActiveQuery = useQuery({
    queryKey: ['emergency-active-confirm', schoolId],
    queryFn: () => fetchActiveAlertsForConfirm(token),
    enabled: !!token,
    staleTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const otherAlerts = useMemo(
    () => otherLocationAlerts(confirmActiveQuery.data?.alerts, user?.tenantId ?? null),
    [confirmActiveQuery.data?.alerts, user?.tenantId],
  );
  const alertTypeName = (apiType: string | null) => {
    const id = typeIdOf(apiType);
    return id ? t(`emergency.types.${id}.name`) : (apiType || t('emergency.active'));
  };
  const OTHER_ALERTS_LISTED = 6;
  // ── LIVE or DRILL (2026-10-10) ─────────────────────────────────────────
  // `useState(DEFAULT_EMERGENCY_MODE)` is the whole persistence story: the
  // modal mounts in LIVE every time it opens. A drill changes the WORDS and
  // the COLOUR of everything below (indigo, never red) and adds `isDrill` to
  // the request; the type grid, the typed confirm word and the fire ceremony
  // are exactly the live ones.
  const [mode, setMode] = useState<EmergencyMode>(DEFAULT_EMERGENCY_MODE);
  const isDrill = mode === 'drill';
  // Live = red; drill = indigo. Raw triplets for the inline rgba() glows.
  const accent = isDrill ? '#6366f1' : '#ef4444';
  const accentRgb = isDrill ? '99,102,241' : '239,68,68';
  const accentText = isDrill ? '#a5b4fc' : '#f87171';

  // Stores the last-attempted payload so the retry button re-fires the
  // same broadcast without requiring the operator to re-fill the form.
  const [lastPayload, setLastPayload] = useState<{
    schoolId: string;
    type: string;
    triggeredBy: string;
    token?: string;
    target?: { scopeType: 'group' | 'device'; scopeId: string };
    /** A drill (2026-10-10). Absent = live, the request as it always was. */
    isDrill?: true;
    /** For the words only — what the operator confirmed. */
    summaryTarget: EmergencyTarget;
  } | null>(null);

  // Full Standard Response Protocol — used by the vast majority of US
  // K-12 districts. Each type has its own confirm word so an operator
  // tense under pressure can't accidentally fire Lockdown when they
  // meant Hold. Order matches SRP training materials so muscle memory
  // aligns.
  // 2026-06-16: per-type semantic SRP accent (same palette as the mobile
  // /panic board) so this desktop surface matches — each type keeps its
  // life-safety color as a glow accent at rest that ignites on select.
  // accent = live color, rgb = same color as a raw triplet for rgba() glow.
  const types = [
    { id: 'hold',     name: t('emergency.types.hold.name'),     description: t('emergency.types.hold.desc'),     icon: Hand,           confirm: 'HOLD',     accent: '#f5a623', rgb: '245,166,35'  },
    { id: 'secure',   name: t('emergency.types.secure.name'),   description: t('emergency.types.secure.desc'),   icon: Lock,           confirm: 'SECURE',   accent: '#3b82f6', rgb: '59,130,246'  },
    { id: 'lockdown', name: t('emergency.types.lockdown.name'), description: t('emergency.types.lockdown.desc'), icon: ShieldAlert,    confirm: 'LOCKDOWN', accent: '#ef4444', rgb: '239,68,68'   },
    { id: 'evacuate', name: t('emergency.types.evacuate.name'), description: t('emergency.types.evacuate.desc'), icon: Flame,          confirm: 'EVACUATE', accent: '#f97316', rgb: '249,115,22'  },
    { id: 'weather',  name: t('emergency.types.weather.name'),  description: t('emergency.types.weather.desc'),  icon: CloudLightning, confirm: 'SHELTER',  accent: '#22d3ee', rgb: '34,211,238'  },
    { id: 'medical',  name: t('emergency.types.medical.name'),  description: t('emergency.types.medical.desc'),  icon: HeartPulse,     confirm: 'MEDICAL',  accent: '#10b981', rgb: '16,185,129'  },
  ];

  const currentType = types.find((tt) => tt.id === selectedType);
  const confirmWord = currentType?.confirm || '';
  // The ONE comparison behind the fire button, the Enter key and
  // handleTrigger: the value as typed, upper-cased, ignoring only whitespace
  // at its ends (a phone keyboard appends a space when a suggestion is
  // accepted). The word itself must still be exact — see
  // `lib/emergency-confirm.ts`.
  const confirmed = typedConfirms(confirmKey, confirmWord);

  const fireTrigger = (payload: {
    schoolId: string;
    type: string;
    triggeredBy: string;
    token?: string;
    target?: { scopeType: 'group' | 'device'; scopeId: string };
    isDrill?: true;
    summaryTarget: EmergencyTarget;
  }) => {
    setDispatchError(null);
    setLastPayload(payload);
    const typeName = types.find((tt) => tt.id === payload.type)?.name || payload.type;
    const summary = targetSummary(t, typeName, payload.summaryTarget);
    const drill = payload.isDrill === true;
    // `summaryTarget` is for the words only; the server action gets exactly
    // what it always got, plus `target` when a group / screen was chosen,
    // plus `isDrill` only for a drill.
    const actionPayload = {
      schoolId: payload.schoolId,
      type: payload.type,
      triggeredBy: payload.triggeredBy,
      token: payload.token,
      ...(payload.target ? { target: payload.target } : {}),
      ...(drill ? { isDrill: true } : {}),
    };
    announce(drill ? t('emergency.drill.announceSending', { summary }) : t('emergency.target.announceSending', { summary }));
    startTransition(async () => {
      const started = performance.now();
      clog.warn('emergency', `TRIGGER: ${payload.type}${drill ? ' (DRILL)' : ''}`, {
        schoolId: payload.schoolId,
        triggeredBy: payload.triggeredBy,
        role: user?.role,
        scopeType: payload.target?.scopeType ?? 'tenant',
        isDrill: drill,
      });
      try {
        const result = await broadcastEmergency(actionPayload);
        // Guard: the server action returns { success: false, error: "..." } on
        // rejection (HTTP 200 body) rather than throwing. Treat that as a
        // failure — do NOT flip local emergency state until the server confirms.
        if (result && result.success === false) {
          throw new Error(result.error || t('emergency.modal.errServerRejected'));
        }
        if (!result || typeof result.success === 'undefined') {
          throw new Error(t('emergency.modal.errUnexpectedResponse'));
        }
        clog.info('emergency', `TRIGGER success: ${payload.type}`, {
          elapsedMs: Math.round(performance.now() - started),
          overrideId: result.overrideId,
        });
        announce(drill ? t('emergency.drill.announceSent', { summary }) : t('emergency.target.announceSent', { summary }));
        // ONLY flip local emergency state after the server confirms the broadcast.
        // Carry the overrideId into the store so EmergencyOverlay can pass it
        // back on all-clear (audit P2 #3 — forensic chain-of-custody fix).
        setEmergencyActive(true, result.overrideId);
        // The overlay lists live alerts by target; make it read the new one.
        void queryClient.invalidateQueries({ queryKey: ['emergency-active'] });
        void queryClient.invalidateQueries({ queryKey: ['tenant-status'] });
        onClose();
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        clog.error('emergency', `TRIGGER FAILED: ${payload.type}`, {
          err: message,
          elapsedMs: Math.round(performance.now() - started),
        });
        console.error('[EmergencyTriggerModal] Dispatch FAILED — alert was NOT sent to screens:', err);
        Sentry.captureException(err, {
          tags: { component: 'EmergencyTriggerModal', emergencyType: payload.type },
          extra: { schoolId: payload.schoolId, triggeredBy: payload.triggeredBy },
        });
        setDispatchError(message || t('emergency.modal.errUnknown'));
        announce(t('emergency.target.announceFailed', { summary, error: message }));
        // Local emergency state intentionally NOT set — server did not confirm broadcast.
      }
    });
  };

  const handleTrigger = () => {
    if (!selectedType || !confirmed) return;
    fireTrigger({
      schoolId,
      type: selectedType,
      // No playlistId — the server resolves the right panic playlist
      // for this type from the tenant's stored settings.
      triggeredBy: user?.id || 'unknown',
      token: token || undefined,
      // All screens sends NO target — the exact request of every trigger
      // before targeting existed. Only a chosen group / screen adds one.
      ...(isAllScreens(target)
        ? {}
        : { target: { scopeType: target.scopeType as 'group' | 'device', scopeId: target.scopeId } }),
      // A drill adds exactly one key; LIVE adds nothing.
      ...(isDrill ? { isDrill: true as const } : {}),
      summaryTarget: target,
    });
  };

  const handleRetry = () => {
    if (!lastPayload) return;
    fireTrigger(lastPayload);
  };

  return (
    // z-[100] (was z-50): a life-safety modal must always sit above the
    // mobile tab bar (z-60). The tab bar is also hidden while this is open
    // (useOverlayLock), so this is belt-and-suspenders.
    // 2026-06-16: premium-dark "command surface" — ALWAYS dark regardless of
    // dashboard theme, matching the mobile /panic board so the two emergency
    // trigger surfaces feel like one serious life-safety product.
    <div className="fixed top-0 right-0 bottom-0 left-0 z-[100] flex items-end md:items-center justify-center bg-slate-950/70 backdrop-blur-sm p-4 animate-in fade-in duration-200">
      {liveRegion}
      <div
        className="w-full max-w-2xl max-h-[90dvh] rounded-2xl shadow-2xl border border-white/10 overflow-hidden flex flex-col text-white"
        style={{ background: 'linear-gradient(180deg, #121a30 0%, #0b1020 100%)' }}
      >
        {/* Header */}
        <div
          className="px-6 py-4 border-b border-white/10 flex justify-between items-center"
          style={{ background: `linear-gradient(180deg, rgba(${accentRgb},0.14) 0%, rgba(${accentRgb},0.04) 100%)` }}
        >
          <div>
            <h2 className="text-lg font-bold flex items-center gap-2" style={{ color: accentText }} data-testid="emergency-modal-title">
              <ShieldAlert className="w-5 h-5" />
              {isDrill ? t('emergency.drill.modalTitle') : t('emergency.modal.title')}
              {isDrill && (
                <span
                  className="ml-1 px-2 py-0.5 rounded-md text-[10px] font-black tracking-[0.2em] uppercase"
                  style={{ background: '#4f46e5', color: '#fff' }}
                  data-testid="emergency-drill-badge"
                >
                  {t('emergency.drill.modeBadge')}
                </span>
              )}
            </h2>
            <p className="text-xs text-white/65 mt-0.5">
              {isDrill
                ? t.rich('emergency.drill.configuredIn', {
                    b: (chunks) => <strong className="text-white/85">{chunks}</strong>,
                  })
                : t.rich('emergency.modal.configuredIn', {
                    b: (chunks) => <strong className="text-white/85">{chunks}</strong>,
                  })}
            </p>
          </div>
          <button
            onClick={onClose}
            className="text-white/70 hover:text-white transition-colors"
            aria-label={t('emergency.modal.close')}
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-6 flex-1 overflow-y-auto">
          {/* LIVE | DRILL (2026-10-10). Defaults to LIVE on every open. */}
          <LiveDrillSwitch
            mode={mode}
            disabled={isPending}
            onChange={(next) => {
              setMode(next);
              setDispatchError(null);
              announce(next === 'drill' ? t('emergency.drill.announceModeDrill') : t('emergency.drill.announceModeLive'));
            }}
          />
          {/* WHERE (2026-10-05). Defaults to All screens — the target every
              trigger has always had — so the steps below are unchanged. */}
          <EmergencyTargetBar
            target={target}
            disabled={isPending}
            onChoose={() => setPickerOpen(true)}
            onReset={() => {
              setChosenTarget(null);
              setDispatchError(null);
              announce(t('emergency.target.announceTargetSet', { target: t('emergency.target.allScreens') }));
            }}
          />
          {/* Step 1 — pick the SRP type */}
          <div>
            <h3 className="text-sm font-semibold tracking-tight text-white mb-3">
              {t('emergency.modal.step1')}
            </h3>
            <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
              {types.map((type) => {
                const isSel = selectedType === type.id;
                // Rest = dark-glass with the semantic color as a faint inner
                // glow + ring. Selected = the color ignites (tinted fill +
                // solid ring + glow), mirroring the /panic hold state.
                const restBg =
                  `radial-gradient(120% 90% at 50% 0%, rgba(${type.rgb},0.10) 0%, rgba(255,255,255,0.012) 60%),` +
                  ' linear-gradient(180deg, rgba(22,28,46,0.9) 0%, rgba(13,18,32,0.95) 100%)';
                const selBg =
                  `radial-gradient(120% 90% at 50% 0%, rgba(${type.rgb},0.26) 0%, rgba(${type.rgb},0.06) 70%),` +
                  ' linear-gradient(180deg, rgba(22,28,46,0.95) 0%, rgba(13,18,32,0.98) 100%)';
                return (
                  <button
                    key={type.id}
                    onClick={() => { setSelectedType(type.id); setConfirmKey(''); setDispatchError(null); announce(t('emergency.modal.annSelected', { type: type.name, word: type.confirm })); }}
                    className="p-3 rounded-xl text-left transition-all outline-none"
                    style={{
                      background: isSel ? selBg : restBg,
                      border: `1px solid ${isSel ? type.accent : `rgba(${type.rgb},0.30)`}`,
                      boxShadow: isSel
                        ? `0 0 0 1px ${type.accent}, 0 0 28px rgba(${type.rgb},0.35)`
                        : '0 6px 18px rgba(0,0,0,0.35)',
                    }}
                  >
                    <type.icon className="w-6 h-6 mb-2 transition-colors" style={{ color: type.accent }} />
                    <div className="font-bold text-sm transition-colors" style={{ color: isSel ? '#ffffff' : 'rgba(255,255,255,0.85)' }}>
                      {type.name}
                    </div>
                    <div className="text-[11px] text-white/65 mt-1 leading-snug">
                      {type.description}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Step 2 — type the confirm word */}
          {selectedType && (
            <div className="animate-in fade-in slide-in-from-top-4 duration-200 pt-5 border-t border-white/10">
              <h3 className="text-sm font-semibold tracking-tight text-white mb-3">
                {t('emergency.modal.step2')}
              </h3>
              <div
                className="rounded-xl p-4 border space-y-3"
                style={{ background: `rgba(${accentRgb},0.06)`, borderColor: `rgba(${accentRgb},0.25)` }}
              >
                {/* The confirmation states target and count in plain words:
                    "Lockdown on all 24 screens" / "Lockdown on 1 screen — Lobby".
                    A drill says DRILL in the sentence itself. */}
                <p className="text-sm text-white/80" data-testid="emergency-confirm-summary">
                  {isDrill
                    ? t.rich('emergency.drill.willSend', {
                        summary: targetSummary(t, currentType?.name ?? '', target),
                        b: (chunks) => <strong className="font-bold text-white">{chunks}</strong>,
                      })
                    : t.rich('emergency.modal.willSend', {
                        summary: targetSummary(t, currentType?.name ?? '', target),
                        b: (chunks) => <strong className="font-bold text-white">{chunks}</strong>,
                      })}
                </p>
                {/* 2026-12-02 — locations below that hold their own alert.
                    Words only: what is sent does not change. */}
                {isAllScreens(target) && otherAlerts.length > 0 && (
                  <div
                    role="note"
                    data-testid="emergency-confirm-other-alerts"
                    className="rounded-lg border p-3 text-xs space-y-1.5"
                    style={{ background: 'rgba(245,158,11,0.10)', borderColor: 'rgba(245,158,11,0.45)', color: '#fde68a' }}
                  >
                    <p className="font-semibold">
                      {t('emergency.modal.otherAlertsHeading', { count: otherAlerts.length })}
                    </p>
                    <ul className="space-y-0.5 text-white/85">
                      {otherAlerts.slice(0, OTHER_ALERTS_LISTED).map((o) => (
                        <li key={o.tenantId} data-testid="emergency-confirm-other-alert">
                          {o.isDrill
                            ? t('emergency.modal.otherAlertLineDrill', {
                                location: o.tenantName ?? t('emergency.modal.otherAlertUnnamed'),
                                type: alertTypeName(o.type),
                              })
                            : t('emergency.modal.otherAlertLine', {
                                location: o.tenantName ?? t('emergency.modal.otherAlertUnnamed'),
                                type: alertTypeName(o.type),
                              })}
                        </li>
                      ))}
                    </ul>
                    {otherAlerts.length > OTHER_ALERTS_LISTED && (
                      <p>{t('emergency.modal.otherAlertsMore', { count: otherAlerts.length - OTHER_ALERTS_LISTED })}</p>
                    )}
                    <p>
                      {/* A drill is refused while a live alert is up anywhere
                          in the organisation (refuseDrillOverLiveAlert). */}
                      {isDrill && otherAlerts.some((o) => !o.isDrill)
                        ? t('emergency.modal.otherAlertsDrillRefused')
                        : confirmActiveQuery.data?.stacks !== true
                          ? t('emergency.modal.otherAlertsReplaced')
                          : isDrill
                            ? t('emergency.modal.otherAlertsKeptDrill')
                            : t('emergency.modal.otherAlertsKept')}
                    </p>
                    {confirmActiveQuery.data?.stacks === true && !isDrill && otherAlerts.some((o) => o.isDrill) && (
                      <p>{t('emergency.modal.otherAlertsDrillsEnd')}</p>
                    )}
                  </div>
                )}
                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wider text-white/65 mb-1.5">
                    {t.rich('emergency.modal.typeToConfirm', {
                      word: confirmWord,
                      w: (chunks) => <span className="font-mono font-bold" style={{ color: isDrill ? '#c7d2fe' : '#fca5a5' }}>{chunks}</span>,
                    })}
                  </label>
                  <input
                    type="text"
                    value={confirmKey}
                    // The value is kept as typed (the capitals on screen are
                    // the `uppercase` class): rewriting it while a keyboard is
                    // still composing the word fights the keyboard.
                    onChange={(e) => setConfirmKey(e.target.value)}
                    // Keyboard equivalence (a11y §18-1): Enter in the confirm
                    // field fires the SAME guarded handleTrigger — it still
                    // requires the same `confirmed`, so this is purely an
                    // added keyboard path, not a weakened safeguard. The fire
                    // button (also keyboard-operable) remains the primary CTA.
                    // The Enter that commits an IME composition is not a
                    // submit (`isConfirmEnter`), as on the all-clear field.
                    onKeyDown={(e) => {
                      if (isConfirmEnter(e) && !isPending && selectedType && confirmed) {
                        e.preventDefault();
                        handleTrigger();
                      }
                    }}
                    placeholder={confirmWord}
                    autoFocus
                    {...CONFIRM_INPUT_PROPS}
                    aria-label={t('emergency.modal.confirmAria', { word: confirmWord })}
                    className={`w-full px-4 py-2.5 border border-white/15 rounded-md bg-slate-950/60 text-white placeholder-white/60 font-mono text-sm outline-none focus:ring-2 ${isDrill ? 'focus:ring-indigo-500' : 'focus:ring-red-500'} focus:border-transparent transition-all uppercase tracking-wider`}
                  />
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Dispatch error banner — shown only when the server call failed */}
        {dispatchError && (
          <div
            className="mx-6 mb-4 rounded-lg border p-4 flex items-start gap-3"
            style={{ background: 'rgba(239,68,68,0.10)', borderColor: 'rgba(239,68,68,0.45)' }}
          >
            <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" style={{ color: '#f87171' }} />
            <div className="flex-1">
              <p className="text-sm font-bold" style={{ color: '#fecaca' }}>
                {t('emergency.modal.dispatchFailed')}
              </p>
              <p className="text-xs text-red-200/90 mt-1 font-mono break-all">
                {dispatchError}
              </p>
            </div>
            <button
              onClick={handleRetry}
              disabled={isPending}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white text-xs font-bold rounded shrink-0 transition-colors"
              aria-label={t('emergency.modal.retryAria')}
            >
              <RotateCcw className="w-3.5 h-3.5" />
              {t('emergency.modal.retry')}
            </button>
          </div>
        )}

        {/* Footer */}
        <div className="px-6 py-4 border-t border-white/10 bg-black/20 flex justify-end gap-3">
          <button
            onClick={onClose}
            className="px-4 py-2 text-sm font-medium text-white/60 hover:text-white transition-colors"
          >
            {t('emergency.modal.cancel')}
          </button>
          <button
            onClick={handleTrigger}
            disabled={!selectedType || !confirmed || isPending}
            data-testid="emergency-fire"
            data-mode={mode}
            className="px-6 py-2.5 text-white text-sm font-bold rounded-md shadow-sm transition-all flex justify-center items-center gap-2 min-w-[160px] disabled:opacity-40 active:scale-[0.99]"
            style={{
              background: isDrill
                ? 'linear-gradient(160deg, #6366f1 0%, #4338ca 100%)'
                : 'linear-gradient(160deg, #ef4444 0%, #b91c1c 100%)',
              boxShadow: `0 0 24px rgba(${accentRgb},0.30)`,
            }}
          >
            {isPending ? (
              <span className="animate-pulse">
                {lastPayload
                  ? t(lastPayload.isDrill ? 'emergency.drill.sendingTo' : 'emergency.modal.sendingTo', {
                      summary: targetSummary(
                        t,
                        types.find((tt) => tt.id === lastPayload.type)?.name ?? lastPayload.type,
                        lastPayload.summaryTarget,
                      ),
                    })
                  : t(isDrill ? 'emergency.drill.sending' : 'emergency.modal.sending')}
              </span>
            ) : (
              <span className="flex items-center gap-2">
                {isDrill ? <FlaskConical className="w-4 h-4" aria-hidden="true" /> : <ShieldAlert className="w-4 h-4" aria-hidden="true" />} {isDrill ? t('emergency.drill.fire') : t('emergency.modal.title')}
              </span>
            )}
          </button>
        </div>
      </div>
      <EmergencyTargetPicker
        open={pickerOpen}
        targets={targetsQuery.data ?? null}
        status={targetsQuery.isError ? 'error' : targetsQuery.data ? 'ready' : 'loading'}
        selected={target}
        allScreens={allScreens}
        onSelect={(next) => {
          setChosenTarget(isAllScreens(next) ? null : next);
          setDispatchError(null);
          announce(t('emergency.target.announceTargetSet', { target: targetChipLabel(t, next) }));
        }}
        onClose={() => setPickerOpen(false)}
        onRetry={() => void targetsQuery.refetch()}
      />
    </div>
  );
}
