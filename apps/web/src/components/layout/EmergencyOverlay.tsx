"use client";

import { useAppStore } from '@/lib/store';
import { AlertTriangle, ShieldAlert, ShieldCheck, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useMemo, useRef, useState, useTransition } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { allClearEmergency } from '@/lib/emergency-send';
import { useOverlayLock } from '@/hooks/use-overlay-lock';
import { stepFocus } from '@/hooks/use-bottom-sheet';
import { useTenantStatus } from '@/hooks/use-api';
import { canSendAllClear, hasPanicAuthority } from '@/lib/emergency-capability';
import { fetchActiveAlerts } from '@/lib/emergency-api';
import { CONFIRM_INPUT_PROPS, isConfirmEnter, typedConfirms } from '@/lib/emergency-confirm';
import {
  activeAlertLabel,
  allAlertsAreDrills,
  alertsOfferingSwitch,
  allClearScopeOf,
  emergencyAllClearBody,
  endableAlerts,
  listsSeveralTenantAlerts,
  raisedAboveLine,
  typeIdOf,
  type ActiveAlert,
} from '@/lib/emergency-target';
import { EmergencyTriggerModal } from '@/components/emergency/EmergencyTriggerModal';
import { useEmergencyAnnouncer } from '@/components/emergency/EmergencyLiveRegion';
import { SwitchToRaiser } from '@/components/emergency/SwitchToRaiser';
import { AlertDeliveryLine } from '@/components/emergency/AlertDeliveryLine';

/**
 * A stable key for one live alert. EMG-01 review round 2: a tenant-wide entry
 * is keyed by its tenant AND its id, so two entries can never share a key
 * (React's list key, the selection) even if a server lists one alert on two
 * tenants. A group / one-screen alert keeps its id; one with no id (raised
 * before alert identity) keeps its scope.
 */
const alertKey = (a: ActiveAlert) =>
  a.scopeType === 'tenant'
    ? `tenant:${a.scopeId}:${a.alertId ?? ''}`
    : a.alertId ?? `${a.scopeType}:${a.scopeId}`;

// 2026-12-25 — SHORT WINDOWS (860 px and under: a 13-inch laptop's browser is
// 758). At full size the CLEAR field and its button were half below the edge.
// The same content takes less height: a smaller icon and title, tighter gaps
// and paddings. Nothing is hidden, and a longer list still scrolls.
const VIEW = {
  root: 'p-6 [@media(max-height:860px)]:py-4',
  stack: 'space-y-8 [@media(max-height:860px)]:space-y-4',
  iconBox: 'w-32 h-32 [@media(max-height:860px)]:w-16 [@media(max-height:860px)]:h-16',
  icon: 'w-16 h-16 [@media(max-height:860px)]:w-8 [@media(max-height:860px)]:h-8',
  words: 'space-y-4 [@media(max-height:860px)]:space-y-1',
  title: 'text-5xl [@media(max-height:860px)]:text-4xl',
  desc: 'text-xl mt-2 [@media(max-height:860px)]:text-base [@media(max-height:860px)]:mt-0',
  card: 'p-8 mt-8 space-y-6 [@media(max-height:860px)]:p-5 [@media(max-height:860px)]:mt-0 [@media(max-height:860px)]:space-y-4',
} as const;

const DRILL_INK = 'text-[#eef2ff]';

/** Said after an all-clear that ended nothing: at `scope`, the alert `now` took the place of `replaced` (`scope|id`). */
interface AlertChanged {
  scope: string;
  replaced: string | null;
  now: string | null;
  type: string | null;
}

/**
 * Is a dialog open on top of the alert view? One opened from it ("Send another
 * alert", "Choose screens") is inside it and keeps Tab itself. One that was
 * open on the page before counts only while it can be seen: an alert being
 * written in the Emergency dialog stays usable, a covered dialog does not.
 */
function dialogOnTopOf(view: HTMLElement): boolean {
  return Array.from(document.querySelectorAll<HTMLElement>('[aria-modal="true"]')).some((d) => {
    if (d === view || d.contains(view)) return false;
    if (view.contains(d)) return true;
    const r = d.getBoundingClientRect();
    return d.contains(document.elementFromPoint?.(r.left + r.width / 2, r.top + r.height / 2) ?? null);
  });
}

export function EmergencyOverlay() {
  // P0-10 (mobile-UX audit 2026-05-29) — LIFE-SAFETY. The fixed
  // MobileTabBar (z-60) rendered tappable OVER this overlay (z-50 inside a
  // relative dashboard container), so a user could navigate AWAY from the
  // all-clear screen mid-incident. Registering the overlay with the global
  // overlay lock bumps `overlayOpenCount`, which makes MobileTabBar.isHidden
  // true and unmounts the tab bar entirely while the emergency overlay is up
  // — so the all-clear control owns the screen. (Paired with the z-[60] bump
  // on the overlay root below as defense-in-depth.) This touches ONLY
  // overlay layering — no trigger / broadcast / all-clear / audit logic.
  useOverlayLock();
  // i18n (X7, 2026-08-25): the all-clear CONFIRM WORD stays the English
  // literal 'CLEAR' — drilled protocol vocabulary, identical in every
  // locale. Only the instructions around it are translated.
  const t = useTranslations();
  const queryClient = useQueryClient();
  const setEmergencyActive = useAppStore((state) => state.setEmergencyActive);
  const user = useAppStore((state) => state.user);
  const token = useAppStore((state) => state.token);
  // 2026-05-23 audit P2 #3 — pass the active overrideId back to the
  // all-clear so the AuditLog can pair trigger+clear events. The
  // EmergencyTriggerModal puts the overrideId into the store on
  // successful broadcast; previously this component minted a
  // synthetic `clear_<uuid>` every time and the chain was broken.
  const activeOverrideId = useAppStore((state) => state.activeEmergencyOverrideId);
  const [confirmKey, setConfirmKey] = useState('');
  const [isPending, startTransition] = useTransition();
  const [clearError, setClearError] = useState<string | AlertChanged | null>(null);
  const [sendAnotherOpen, setSendAnotherOpen] = useState(false);
  // "Alert sent" for "Send another alert" (2026-12-02). The trigger modal
  // closes the moment the server confirms, taking its own live region with
  // it; this region stays mounted in the overlay, so the confirmation is
  // still spoken.
  const { announce: announceSendAnother, region: sendAnotherRegion } = useEmergencyAnnouncer();

  // ── WHICH alerts are live (alert targeting, 2026-10-05) ──────────────
  // An operator can now aim an alert at all screens, one group or one
  // screen, so several can be live at once and each needs its own all-clear.
  // This list is read only while the overlay is mounted (i.e. only during an
  // emergency), every 15 s while the tab is visible and on return — never in
  // the always-mounted chrome. Only someone who may send the all-clear can
  // read it (the API applies the trigger's own authorization); everyone else
  // sees the lock and who to ask.
  const mayClear = canSendAllClear(user);
  const { data: tenant, dataUpdatedAt: tenantReadAt } = useTenantStatus();
  const activeQuery = useQuery({
    queryKey: ['emergency-active', user?.tenantId ?? null],
    queryFn: () => fetchActiveAlerts(token),
    enabled: mayClear && !!token,
    refetchInterval: 15_000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
  });
  const alerts: ActiveAlert[] = useMemo(() => activeQuery.data ?? [], [activeQuery.data]);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  // 2026-12-25 — an alert an organisation above raised is listed with who can
  // end it, and is never offered to end: the server refuses it from here.
  const endable = useMemo(() => endableAlerts(alerts), [alerts]);
  const onlyRaisedAbove = alerts.length > 0 && endable.length === 0;
  // The way to that organisation, for someone who works there too: this
  // overlay covers the location switcher. It lands on their dashboard, where
  // the alert is listed as their own to end.
  const [switching, setSwitching] = useState(false);
  // One button per organisation: with nothing here to end, the block below the
  // list has the first raiser's, and the list only another organisation's.
  // 2026-12-25 — this organisation's own alert has just ended and `ownEnded`,
  // raised above, is still on the screens. Said in the view itself, which
  // stays up and covers the toasts; for 20 s, until closed, or until it is no
  // longer true (that alert left the list, or a new one was sent).
  const [ownEnded, setOwnEnded] = useState<ActiveAlert | null>(null);
  const ownEndedStillOn = ownEnded && alerts.find((a) => alertKey(a) === alertKey(ownEnded));
  const ownEndedRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!ownEnded) return;
    ownEndedRef.current?.scrollIntoView?.({ block: 'nearest' });
    const timer = setTimeout(() => setOwnEnded(null), 20_000);
    return () => clearTimeout(timer);
  }, [ownEnded]);
  // "Sent: …" is not left for a screen reader to find once an alert has ended.
  const listedCount = useRef(0);
  useEffect(() => {
    if (alerts.length < listedCount.current) announceSendAnother('');
    listedCount.current = alerts.length;
  }, [alerts.length, announceSendAnother]);
  const switchInList = alertsOfferingSwitch(alerts, onlyRaisedAbove ? alerts[0].raisedAbove?.tenantId : null);
  const switchTo = (raisedAbove: ActiveAlert['raisedAbove'] | null, className?: string) => (
    <SwitchToRaiser
      raisedAbove={raisedAbove}
      destination={(slug) => `/${slug}/dashboard`}
      disabled={switching || isPending}
      onBusyChange={setSwitching}
      className={className}
    />
  );
  // One alert (the common case) is simply THE alert — no extra choice.
  const selected: ActiveAlert | null =
    endable.find((a) => alertKey(a) === selectedKey) ?? (endable.length === 1 ? endable[0] : null);
  const tenantWideActive =
    alerts.some((a) => a.scopeType === 'tenant') ||
    (!activeQuery.data && !!tenant?.emergencyStatus && tenant.emergencyStatus !== 'INACTIVE');
  // ── DRILL vs LIVE (2026-10-10) ───────────────────────────────────────
  // The overlay is indigo and says DRILL only when EVERY live alert is a
  // drill (with the list unavailable, when the tenant-wide alert is one).
  // One live alert among drills keeps the red live chrome: the real thing
  // always wins the screen.
  // 2026-12-26 — and never when the newest answer says live: a live alert that
  // GET /tenants reports after this list was read is not called a drill.
  const tenantIsDrill = (tenant as { emergencyIsDrill?: boolean } | undefined)?.emergencyIsDrill === true;
  const liveSinceTheList =
    tenantReadAt > activeQuery.dataUpdatedAt &&
    !!tenant?.emergencyStatus &&
    tenant.emergencyStatus !== 'INACTIVE' &&
    !tenantIsDrill;
  const tenantAlertId = (tenant as { emergencyAlertId?: string | null } | undefined)?.emergencyAlertId;
  // Review round 2 — the alert a 409 said is live now, and the id it replaced.
  // If the list cannot be re-read (or the tenant status is stale), the next
  // all-clear would otherwise name the replaced id again and get another 409,
  // forever. A freshly confirmed CLEAR that would name `replacedId` on that
  // target names `current` instead — the alert the message just told the
  // operator is active. Another 409 (a third alert) simply moves it on.
  // At any target since 2026-12-26: `scope` is the one the all-clear was sent to.
  const [superseded, setSuperseded] = useState<{
    scope: string;
    replacedId: string;
    current: { alertId: string; isDrill: boolean };
  } | null>(null);
  // 2026-12-26 — the alert an all-clear sent now WOULD name: the selected one
  // or, with the list unreadable, the one GET /tenants names, else the one this
  // browser sent. The view is drawn, and a typed CLEAR kept, for that alert.
  const listed = selected
    ? {
        scope: `${selected.scopeType}:${selected.scopeId}`,
        id: selected.alertId ?? (selected.scopeType === 'tenant' ? activeOverrideId : null),
        type: selected.type,
      }
    : alerts.length === 0 && tenantWideActive
      ? { scope: `tenant:${user?.tenantId}`, id: tenantAlertId || activeOverrideId, type: null }
      : null;
  const inItsPlace =
    listed && superseded && listed.scope === superseded.scope && listed.id === superseded.replacedId ? superseded.current : null;
  const wouldEnd = listed && inItsPlace ? { ...listed, id: inItsPlace.alertId, type: null } : listed;
  const drillOnly =
    (activeQuery.data ? allAlertsAreDrills(alerts) && !liveSinceTheList : tenantIsDrill) &&
    inItsPlace?.isDrill !== false;
  // 2026-10-24 (launch QA U16) — publish THIS answer, unchanged, so the rest
  // of the dashboard (the phone strip and pill, the Sidebar pill, the
  // dashboard card), which runs no query of its own, says DRILL exactly when
  // this overlay does. Wording only: the all-clear below still sends what it
  // always sent.
  const setEmergencyDrillOnly = useAppStore((state) => state.setEmergencyDrillOnly);
  useEffect(() => {
    setEmergencyDrillOnly(drillOnly);
  }, [drillOnly, setEmergencyDrillOnly]);
  useEffect(() => () => setEmergencyDrillOnly(null), [setEmergencyDrillOnly]);
  // 2026-12-25 — indigo here MEANS drill, so the root carries `drill-palette`
  // (globals.css): the same indigo at every organisation, whatever its colour.
  // Labels and icons use one light tint of it, DRILL_INK.
  const tone = drillOnly
    ? { root: 'drill-palette bg-indigo-950/90 border-indigo-500', bar: 'bg-indigo-500', iconBg: 'bg-indigo-500/20', icon: DRILL_INK, desc: 'text-indigo-200', label: DRILL_INK, hint: 'text-indigo-200', ring: 'focus:ring-indigo-500', border: 'border-indigo-500/30', input: 'border-indigo-500/30', button: 'bg-indigo-600 hover:bg-indigo-700 disabled:hover:bg-indigo-600 hover:shadow-indigo-500/20', link: 'border-indigo-300/80 text-indigo-100 hover:bg-indigo-500/20', item: DRILL_INK, itemOn: 'rgba(99,102,241,0.30)', itemOnBorder: 'rgba(199,210,254,0.9)', itemOff: 'rgba(99,102,241,0.35)', selectText: 'text-indigo-200' }
    : { root: 'bg-red-950/90 border-red-500', bar: 'bg-red-500', iconBg: 'bg-red-500/20', icon: 'text-red-500', desc: 'text-red-200', label: 'text-red-400', hint: 'text-red-200', ring: 'focus:ring-red-500', border: 'border-red-500/30', input: 'border-red-500/30', button: 'bg-red-600 hover:bg-red-700 disabled:hover:bg-red-600 hover:shadow-red-500/20', link: 'border-red-300/50 text-red-100 hover:bg-red-500/20', item: 'text-red-300', itemOn: 'rgba(239,68,68,0.30)', itemOnBorder: 'rgba(254,202,202,0.9)', itemOff: 'rgba(239,68,68,0.35)', selectText: 'text-red-200' };

  // Nothing live any more (cleared from another device, or expired): let the
  // server's own tenant state decide whether the lock comes down, rather than
  // closing on one possibly-early list read.
  const listedEmpty = activeQuery.isSuccess && alerts.length === 0;
  useEffect(() => {
    if (listedEmpty) void queryClient.invalidateQueries({ queryKey: ['tenant-status'] });
  }, [listedEmpty, queryClient]);

  const typeName = (apiType: string | null) => {
    const id = typeIdOf(apiType);
    return id ? t(`emergency.types.${id}.name`) : (apiType || t('emergency.active'));
  };
  // Review round 3 — with two tenant-wide alerts listed (the district's and a
  // school's own), each is named by its location, or they read the same.
  const nameLocation = listsSeveralTenantAlerts(alerts);
  const labelOf = (a: ActiveAlert) =>
    activeAlertLabel(t, typeName(a.type), a, { nameLocation, homeTenantId: user?.tenantId ?? null });

  // ── THE ALERT CHANGED (EMG-01, 2026-11-21) ───────────────────────────
  // The tenant-wide alert now carries an id, and the server refuses (409
  // ALERT_CHANGED) an all-clear that names an alert a newer one replaced —
  // another operator escalated a Hold to a Lockdown while this overlay was
  // open. Nothing was cleared then. Say so, show the current list, and make
  // the operator confirm again for the alert that is actually live.
  const alertChangedMessage = (apiType: string | null | undefined) =>
    t('emergency.overlay.alertChanged', { type: typeName(apiType ?? null) });
  const clearScope = (body: Parameters<typeof allClearEmergency>[0]) => {
    const to = emergencyAllClearBody(body);
    return `${to.scopeType}:${to.scopeId}`;
  };
  const aimAtCurrent = (body: Parameters<typeof allClearEmergency>[0]): Parameters<typeof allClearEmergency>[0] => {
    const s = superseded;
    if (!s || clearScope(body) !== s.scope || body.overrideId !== s.replacedId) return body;
    // The drill flag follows the alert now live, never the one it replaced.
    const next = { ...body, overrideId: s.current.alertId };
    delete next.isDrill;
    if (s.current.isDrill) next.isDrill = true;
    return next;
  };
  // The same rule on this side of the wire: if the alert under a typed CLEAR
  // is replaced by another one when the list refreshes (the operator did not
  // pick it — `selectedKey` is not it), the CLEAR does not carry over to it.
  // Review round 1: only when a typed CLEAR is actually dropped (a refresh
  // with the box empty says nothing), and in words that fit: the same target
  // now holding a different alert is "a newer alert"; the alert the operator
  // had picked simply being gone (another one is auto-selected) is not.
  //
  // 2026-12-26 — the typed CLEAR belongs to the alert an all-clear sent now
  // would name (`wouldEnd`). Whenever that changes, or there is none any more,
  // the box is emptied.
  const wouldEndKey = wouldEnd && `${wouldEnd.scope}|${wouldEnd.id ?? ''}`;
  const lastWouldEnd = useRef<{ key: string; scope: string } | null>(null);
  useEffect(() => {
    const prev = lastWouldEnd.current;
    lastWouldEnd.current = wouldEnd && wouldEndKey ? { key: wouldEndKey, scope: wouldEnd.scope } : null;
    if (confirmKey === '' || (prev?.key ?? null) === wouldEndKey) return;
    if (selected && alertKey(selected) === selectedKey) {
      // Their own choice needs no message. Typed before any choice, it was
      // typed for no other alert and stays.
      if (prev) setConfirmKey('');
      return;
    }
    setConfirmKey('');
    // An all-clear on its way answers for itself.
    if (isPending) return;
    setClearError(
      wouldEnd && (!prev || prev.scope === wouldEnd.scope)
        ? { scope: wouldEnd.scope, replaced: prev?.key ?? null, now: wouldEndKey, type: wouldEnd.type }
        : t('emergency.overlay.selectionChanged'),
    );
    // The rest is read only when the alert to end moved.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wouldEndKey]);
  // "A newer alert is now active" names the alert the next CLEAR ends,
  // whichever that is when it is read: the one it was said about, or one that
  // took its place since. With several alerts and none picked, it stays as said.
  const alertChangedNow = (said: AlertChanged) => {
    if (!wouldEnd) return onlyRaisedAbove ? null : alertChangedMessage(said.type);
    if (wouldEnd.scope !== said.scope) return t('emergency.overlay.selectionChanged');
    return alertChangedMessage(wouldEndKey === said.now || wouldEndKey === said.replaced ? said.type : wouldEnd.type);
  };
  const clearErrorText = clearError === null || typeof clearError === 'string' ? clearError : alertChangedNow(clearError);

  // A11y audit 2026-05-12 — the takeover overlay was a bare <div> that
  // never told assistive tech "this is a blocking dialog" and let Tab
  // wander into the disabled main content underneath. role="alertdialog"
  // + focus-on-mount + focus-trap fixes both. We deliberately do NOT
  // bind Esc here: an emergency overlay must be dismissed via the
  // explicit "type CLEAR" gate, not a stray keystroke.
  const overlayRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    // Focus the "type CLEAR" field on mount so an SR/keyboard operator
    // lands directly on the interactive element. Sighted operators
    // can still click the rest of the overlay. Without that field (nothing
    // here is this person's to end) the view itself takes the focus.
    const takeFocus = () => (inputRef.current ?? overlayRef.current)?.focus();
    const covered = () => !!overlayRef.current && dialogOnTopOf(overlayRef.current);
    // 2026-12-25 — not while a dialog is open on top of it: a person writing
    // an alert there keeps their focus and their text. The view takes the
    // focus once the last such dialog has closed (and has handed its own back).
    let settle: ReturnType<typeof setTimeout> | undefined;
    const closing = new MutationObserver(() => {
      if (settle || covered()) return;
      settle = setTimeout(() => {
        settle = undefined;
        if (covered()) return;
        closing.disconnect();
        if (!overlayRef.current?.contains(document.activeElement)) takeFocus();
      }, 50);
    });
    if (covered()) closing.observe(document.body, { childList: true, subtree: true });
    else takeFocus();
    // 2026-12-25 — every Tab is moved here, not only the one off the last
    // control: Safari's Tab skips buttons, and focus that was on the covered
    // page stayed there, where End and the arrow keys no longer scroll this.
    const trap = (e: KeyboardEvent) => {
      const root = overlayRef.current;
      if (e.key !== 'Tab' || !root || dialogOnTopOf(root)) return;
      e.preventDefault();
      if (!stepFocus(root, e.shiftKey)) root.focus();
    };
    document.addEventListener('keydown', trap);
    return () => {
      document.removeEventListener('keydown', trap);
      closing.disconnect();
      clearTimeout(settle);
    };
  }, []);

  // The CLEAR field held the focus and has just been taken away (nothing here
  // is this organisation's to end): keep the keyboard inside the dialog.
  useEffect(() => {
    const view = overlayRef.current;
    if (onlyRaisedAbove && view && document.activeElement === document.body && !dialogOnTopOf(view)) view.focus();
  }, [onlyRaisedAbove]);

  // With several alerts the operator picks one first; with the list
  // unavailable the all-clear falls back to the whole tenant, exactly as
  // before targeting existed (only when a tenant-wide alert is known).
  const canSubmit =
    mayClear &&
    typedConfirms(confirmKey, 'CLEAR') &&
    !isPending &&
    (selected !== null || (alerts.length === 0 && tenantWideActive));

  const handleAllClear = () => {
    if (!canSubmit) return;
    const target = selected;
    setClearError(null);
    startTransition(async () => {
      try {
        const base: Parameters<typeof allClearEmergency>[0] =
          target
            ? {
                // The tenant-wide entry's scopeId IS the tenant to clear (a
                // district admin may end one school's own alert).
                schoolId: target.scopeType === 'tenant' ? target.scopeId : user?.tenantId || 'global',
                token: token || undefined,
                // Exactly this alert. Since EMG-01 the tenant-wide entry carries
                // its id too; one raised before that (id null) keeps the id the
                // modal recorded, which the server treats as before.
                overrideId: target.alertId ?? (target.scopeType === 'tenant' ? activeOverrideId || undefined : undefined),
                // Its own scope — or, if that target was deleted mid-alert, the
                // scope the server says still reaches it.
                ...allClearScopeOf(target),
                // "End Drill" may end drill state only — never a live alert
                // that replaced the drill while this overlay was open.
                ...(target.isDrill === true ? { isDrill: true } : {}),
              }
            : {
                schoolId: user?.tenantId || 'global',
                token: token || undefined,
                // The list is unavailable: name the alert the tenant status
                // this overlay describes says is live (EMG-01), else the one
                // this browser sent.
                overrideId: tenantAlertId || activeOverrideId || undefined,
                ...(drillOnly ? { isDrill: true } : {}),
              };
        const request = aimAtCurrent(base);
        const result = await allClearEmergency(request);
        // EMG-01 — a newer alert replaced the one this all-clear named, and
        // the server cleared NOTHING. Show the live list and ask for a fresh
        // confirmation for the alert that is actually on the screens.
        if (result && result.success !== true && result.code === 'ALERT_CHANGED') {
          setConfirmKey('');
          setSelectedKey(null);
          const current = result.currentAlert ?? null;
          const scope = wouldEnd?.scope ?? clearScope(request);
          setClearError({
            scope,
            replaced: wouldEndKey,
            now: current && `${scope}|${current.alertId}`,
            type: result.currentAlertType ?? null,
          });
          // Keyed on what this CLEAR named before any aim, so a third alert
          // replacing the one aimed at moves the aim on, never back.
          const replacedId = base.overrideId;
          const sup =
            current && replacedId && replacedId !== current.alertId
              ? {
                  scope: clearScope(request),
                  replacedId,
                  current: { alertId: current.alertId, isDrill: current.isDrill === true },
                }
              : null;
          setSuperseded(sup);
          void queryClient.invalidateQueries({ queryKey: ['tenant-status'] });
          inputRef.current?.focus();
          if (mayClear && token) {
            const refreshed = await activeQuery.refetch().catch(() => null);
            // Review round 2 — the re-read failed (react-query keeps the old
            // list) or still shows the replaced id: show the alert the 409
            // named in its place, so the list matches the message. The next
            // successful read replaces it.
            if (sup && current && target) {
              queryClient.setQueryData<ActiveAlert[]>(['emergency-active', user?.tenantId ?? null], (old) =>
                old?.map((a) =>
                  a.scopeType === target.scopeType && a.scopeId === target.scopeId && a.alertId === sup.replacedId
                    ? { ...a, alertId: current.alertId, type: current.type ?? a.type, isDrill: current.isDrill === true }
                    : a,
                ),
              );
            }
            // A 409 that did not carry the newer alert's type (an API older
            // than review round 1, or a proxy that stripped the body): name it
            // from the list just re-read, for the same target.
            if (!result.currentAlertType && target) {
              const now = refreshed?.data?.find(
                (a) =>
                  a.scopeType === target.scopeType && a.scopeId === target.scopeId && (!current || a.alertId === current.alertId),
              );
              if (now?.type) setClearError((said) => (said && typeof said === 'object' ? { ...said, type: now.type } : said));
            }
          }
          return;
        }
        // 2026-12-25 — an organisation above raised it: nothing was cleared,
        // and nobody here can end it. Say who can, and show the list that way
        // (marked here too, in case the list cannot be re-read).
        if (result && result.success !== true && result.code === 'ALERT_RAISED_ABOVE') {
          const raisedAbove = { tenantId: result.raisedById ?? null, tenantName: result.raisedByName ?? null };
          setConfirmKey('');
          setSelectedKey(null);
          setClearError(
            t('emergency.overlay.clearFailed', { error: raisedAboveLine(t, raisedAbove.tenantName) }),
          );
          if (target) {
            queryClient.setQueryData<ActiveAlert[]>(['emergency-active', user?.tenantId ?? null], (old) =>
              old?.map((a) => (alertKey(a) === alertKey(target) ? { ...a, raisedAbove } : a)),
            );
          }
          if (token) await activeQuery.refetch().catch(() => null);
          return;
        }
        // 2026-12-26 — the server could not tell whose alert it is, and
        // cleared nothing. A second try is judged afresh.
        if (result && result.success !== true && result.code === 'ALERT_RAISER_UNKNOWN') {
          setClearError(t('emergency.overlay.clearFailed', { error: t('emergency.target.raiserUnknown') }));
          return;
        }
        // LIFE-SAFETY: the action reports failure in its RESULT. It used to
        // be ignored and the overlay closed anyway — telling the operator the
        // incident was over while every screen stayed locked down.
        if (!result || result.success !== true) {
          setClearError(t('emergency.overlay.clearFailed', { error: result?.error || t('emergency.modal.errUnknown') }));
          return;
        }
        setConfirmKey('');
        setSelectedKey(null);
        setSuperseded(null);
        // Review round 2 — a district all-clear that left child locations in
        // their own alert says so. The dashboard lock follows the district's
        // own row and can come down a moment from now, taking this overlay
        // with it, so the note is a toast that outlives it.
        // Review round 3 — it counts ALERTS (the server sends one entry per
        // kept alert, the entry the alert list shows), and it says "open
        // Emergency Trigger, where it is listed" only when the server says
        // this operator's list shows it. A school admin's list shows only
        // their own tenant, so they are told who can end it instead.
        const keptAlertCount = new Set(result.keptTenantIds ?? []).size;
        if (keptAlertCount > 0) {
          toast.warning(
            t(
              result.keptListedForCaller === true
                ? 'emergency.overlay.keptOwnAlert'
                : 'emergency.overlay.keptOwnAlertNotListed',
              { count: keptAlertCount },
            ),
            { duration: 20_000 },
          );
        }
        void queryClient.invalidateQueries({ queryKey: ['tenant-status'] });
        if (!mayClear || !token) {
          setEmergencyActive(false);
          return;
        }
        // Other alerts may still be live — only drop the lock when none is.
        const remaining = await queryClient.fetchQuery({
          queryKey: ['emergency-active', user?.tenantId ?? null],
          queryFn: () => fetchActiveAlerts(token),
          staleTime: 0,
        }).catch(() => null);
        if (remaining && remaining.length === 0) setEmergencyActive(false);
        // 2026-12-25 — this organisation's own alert ended, and one raised
        // above it is still on the screens. The view stays up for that one
        // (GET /tenants reports it) and says what ended and what did not.
        const stillOn = remaining?.find((a) => a.raisedAbove);
        if (stillOn) setOwnEnded(stillOn);
      } catch (e) {
        console.error("Failed to clear emergency", e);
        setClearError(
          t('emergency.overlay.clearFailed', { error: e instanceof Error ? e.message : String(e) }),
        );
      }
    });
  };

  return (
    <div
      ref={overlayRef}
      tabIndex={-1}
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="emergency-overlay-title"
      aria-describedby="emergency-overlay-desc"
      // A11y audit (2026-05-25): mirror the player overlay's
      // role="alert" + aria-live="assertive" pattern (see
      // apps/web/src/components/player/EmergencyOverlay.tsx). The
      // dashboard overlay already declared alertdialog which is great
      // for modal semantics but does NOT itself trigger an SR
      // announcement when the overlay mounts. Adding role="alert" on
      // a nested wrapper + aria-live="assertive" + aria-atomic ensures
      // the SR speaks the title+desc the moment the overlay appears
      // (which is exactly the life-safety moment we need it to).
      // z-[60] (was z-50): defense-in-depth alongside useOverlayLock() above
      // so the overlay is never painted under the fixed MobileTabBar (z-[60])
      // even on a frame before the tab bar unmounts. Life-safety: the
      // all-clear control must always own the screen during an active
      // emergency (mobile-UX audit P0-10, 2026-05-29).
      // 2026-06-27 (LANE 1 life-safety) — added `overflow-y-auto` so the
      // all-clear control is ALWAYS reachable. The overlay centers its content
      // with `items-center`; on a short viewport (a phone in landscape, a
      // small browser window) the stacked content — icon + title + desc + the
      // tall "type CLEAR" card — exceeded the viewport and, with no scroll, the
      // input + Terminate button were pushed off-screen, leaving the operator
      // unable to clear the emergency. `overflow-y-auto` lets it scroll; the
      // `my-auto` on the inner block keeps it centered when it DOES fit.
      // (Dashboard surface, not a Taurus player — inset-0 / blur are fine here.)
      className={`absolute inset-0 z-[60] flex items-center justify-center ${VIEW.root} overflow-y-auto outline-none backdrop-blur-3xl border-8 transition-all duration-300 ${tone.root}`}
      data-testid="emergency-overlay"
      data-drill={drillOnly ? 'true' : 'false'}
    >
      {/* Inner alert region — announces the title + description on mount.
          The outer alertdialog handles focus + modal semantics; this
          inner role="alert" handles the live announcement. Per WAI-ARIA
          authoring practices, alertdialog is for confirmation prompts
          and does not imply aria-live="assertive". */}
      <div
        role="alert"
        aria-live="assertive"
        aria-atomic="true"
        className="sr-only"
      >
        {onlyRaisedAbove
          ? `${drillOnly ? t('emergency.drill.overlayDesc') : t('emergency.overlay.desc')} ${raisedAboveLine(t, alerts[0].raisedAbove?.tenantName)}`
          : drillOnly
          ? t('emergency.drill.overlaySr')
          : tenantWideActive
            ? t('emergency.overlay.srAlert')
            : t('emergency.overlay.srAlertScoped')}
      </div>
      {sendAnotherRegion}
      {/* Flashing global indicator — clamped by the
          @media (prefers-reduced-motion: reduce) rule in globals.css
          so users with vestibular / photosensitive sensitivity
          don't see sustained pulsing red. The static border + the
          word "EMERGENCY ACTIVE" + the unmissable contrast still
          convey severity without motion. */}
      <div className={`absolute inset-x-0 top-0 h-2 animate-pulse ${tone.bar}`} aria-hidden />
      <div className={`absolute inset-x-0 bottom-0 h-2 animate-pulse ${tone.bar}`} aria-hidden />

      <div className={`max-w-2xl w-full my-auto flex flex-col items-center justify-center text-center animate-in zoom-in-95 duration-500 ${VIEW.stack}`}>
        <div className={`${VIEW.iconBox} rounded-full flex items-center justify-center animate-pulse ${tone.iconBg}`}>
          <AlertTriangle className={`${VIEW.icon} ${tone.icon}`} />
        </div>

        <div className={VIEW.words}>
          <h1 id="emergency-overlay-title" className={`${VIEW.title} font-black tracking-tighter text-white`}>
            {drillOnly ? t('emergency.drill.overlayTitle') : t('emergency.overlay.title')}
          </h1>
          <p id="emergency-overlay-desc" className={`${VIEW.desc} font-medium ${tone.desc}`}>
            {drillOnly
              ? t('emergency.drill.overlayDesc')
              : tenantWideActive
                ? t('emergency.overlay.desc')
                : t('emergency.overlay.descScoped')}
          </p>
        </div>

        {/* The status region is always here, so what is put in it is spoken;
            empty, it takes no room. */}
        <div
          ref={ownEndedRef}
          className={ownEndedStillOn
            ? `w-full max-w-md flex items-start gap-3 rounded-lg border bg-black/60 py-2 pl-4 pr-1 text-left ${drillOnly ? 'border-indigo-300/80' : 'border-red-300/50'}`
            : '!m-0'}
          data-testid={ownEndedStillOn ? 'emergency-own-ended' : undefined}
        >
          {ownEndedStillOn && <ShieldCheck className={`w-5 h-5 mt-2.5 shrink-0 ${drillOnly ? DRILL_INK : 'text-red-200'}`} aria-hidden />}
          <p role="status" className={ownEndedStillOn ? 'flex-1 min-w-0 py-2 text-sm font-semibold text-white break-words' : undefined}>
            {ownEndedStillOn && t('emergency.overlay.stillOnAbove', {
              label: labelOf(ownEndedStillOn),
              raised: raisedAboveLine(t, ownEndedStillOn.raisedAbove?.tenantName),
            })}
          </p>
          {ownEndedStillOn && (
            <button
              type="button"
              onClick={() => { setOwnEnded(null); overlayRef.current?.focus(); }}
              aria-label={t('emergency.modal.close')}
              className="shrink-0 inline-flex items-center justify-center w-11 h-11 rounded-lg text-white hover:bg-white/10 focus:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
            >
              <X className="w-5 h-5" aria-hidden />
            </button>
          )}
        </div>

        {/* EVERY live alert, each with its target — "Lockdown — Gym group,
            6 screens". Several alerts are listed separately; the one chosen
            here is the one the all-clear below ends, and nothing else. */}
        {mayClear && alerts.length > 0 && (
          <div className="w-full max-w-md text-left" data-testid="emergency-active-alerts">
            <h2 className={`text-sm font-bold uppercase tracking-wider mb-2 ${tone.item}`}>
              {endable.length > 1 ? t('emergency.overlay.chooseAlert') : t('emergency.overlay.alertsTitle')}
            </h2>
            <ul className="space-y-2">
              {alerts.map((a) => {
                if (a.raisedAbove) {
                  return (
                    <li key={alertKey(a)} data-testid="emergency-alert-raised-above">
                      <div
                        className="w-full min-h-[52px] px-4 py-2 rounded-lg border flex items-center gap-3 text-left"
                        style={{ background: 'rgba(0,0,0,0.35)', borderColor: tone.itemOff }}
                      >
                        <ShieldAlert className={`w-5 h-5 shrink-0 ${a.isDrill ? DRILL_INK : 'text-red-300'}`} aria-hidden />
                        <span className="flex-1 min-w-0 font-semibold text-white">
                          {labelOf(a)}
                          <span className={`block text-sm font-medium ${tone.hint}`}>
                            {raisedAboveLine(t, a.raisedAbove.tenantName)}
                          </span>
                        </span>
                      </div>
                      {switchInList.has(a) && switchTo(a.raisedAbove, 'mt-2')}
                      <AlertDeliveryLine
                        alert={a}
                        testId="emergency-alert-delivery"
                        className={`block mt-1 px-1 text-sm font-medium ${tone.hint}`}
                      />
                    </li>
                  );
                }
                const on = selected !== null && alertKey(selected) === alertKey(a);
                return (
                  <li key={alertKey(a)}>
                    <button
                      type="button"
                      onClick={() => { setSelectedKey(alertKey(a)); setClearError(null); inputRef.current?.focus(); }}
                      aria-pressed={on}
                      className="w-full min-h-[52px] px-4 py-2 rounded-lg border flex items-center gap-3 text-left transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
                      style={{
                        background: on ? tone.itemOn : 'rgba(0,0,0,0.35)',
                        borderColor: on ? tone.itemOnBorder : tone.itemOff,
                      }}
                    >
                      <ShieldAlert className={`w-5 h-5 shrink-0 ${a.isDrill ? DRILL_INK : 'text-red-300'}`} aria-hidden />
                      <span className="flex-1 min-w-0 font-semibold text-white">{labelOf(a)}</span>
                      {a.isDrill && (
                        <span className="shrink-0 px-1.5 py-0.5 rounded text-[10px] font-black uppercase tracking-[0.18em]" style={{ background: '#4f46e5', color: '#fff' }} data-testid="emergency-alert-drill-badge">
                          {t('emergency.drill.badge')}
                        </span>
                      )}
                      {endable.length > 1 && (
                        <span className={`shrink-0 text-xs font-bold uppercase tracking-wider ${tone.selectText}`}>
                          {on ? t('emergency.overlay.selected') : t('emergency.overlay.select')}
                        </span>
                      )}
                    </button>
                    {/* 2026-12-02 — how far this alert got, from the same list
                        read (no request of its own): sent to N, X confirmed. */}
                    <AlertDeliveryLine
                      alert={a}
                      testId="emergency-alert-delivery"
                      className={`block mt-1 px-1 text-sm font-medium ${tone.hint}`}
                    />
                  </li>
                );
              })}
            </ul>
          </div>
        )}
        {mayClear && activeQuery.isError && (
          <p className={`text-sm ${tone.hint}`} role="status">{t('emergency.overlay.loadFailed')}</p>
        )}

        <div className={`w-full max-w-md bg-black/40 backdrop-blur-md rounded-xl border ${VIEW.card} ${tone.border}`}>
          {mayClear && onlyRaisedAbove ? (
            <>
              {clearErrorText && (
                <p className="text-sm font-semibold text-red-100 bg-red-900/60 border border-red-400/60 rounded-lg p-3 text-left" role="alert">
                  {clearErrorText}
                </p>
              )}
              {!clearErrorText && (
                <p className={`text-sm ${tone.hint}`} data-testid="emergency-overlay-not-yours">
                  {raisedAboveLine(t, alerts[0].raisedAbove?.tenantName)}
                </p>
              )}
              {switchTo(alerts[0].raisedAbove)}
            </>
          ) : mayClear ? (
            <>
              <div>
                <label htmlFor="all-clear-input" className={`block text-sm font-bold uppercase tracking-wider mb-2 ${tone.label}`}>
                  {t('emergency.overlay.authLabel')}
                </label>
                {alerts.length > 1 && selected && (
                  <p className="text-sm font-semibold text-white mb-2" data-testid="emergency-overlay-ending">
                    {t('emergency.overlay.ending', { label: labelOf(selected) })}
                  </p>
                )}
                <p className={`text-sm mb-4 opacity-80 ${tone.hint}`}>
                  {t.rich('emergency.overlay.authHint', { b: (chunks) => <strong>{chunks}</strong> })}
                </p>
                <input
                  ref={inputRef}
                  id="all-clear-input"
                  type="text"
                  value={confirmKey}
                  // Kept as typed (the capitals on screen are the `uppercase`
                  // class): the page never rewrites a word a keyboard is
                  // still composing.
                  onChange={(e) => setConfirmKey(e.target.value)}
                  // Keyboard equivalence (a11y §18-1), as the trigger modal's
                  // confirm field has: Enter fires the SAME guarded
                  // handleAllClear, which returns unless canSubmit (CLEAR typed,
                  // a target chosen when several alerts are live, nothing in
                  // flight) — an added keyboard path, not a weaker gate. Enter
                  // that commits an IME composition is not a submit: Safari
                  // sends that Enter AFTER compositionend with isComposing
                  // false, so keyCode 229 (the IME marker) is checked too —
                  // both in `isConfirmEnter`, shared with the trigger modal.
                  onKeyDown={(e) => {
                    if (isConfirmEnter(e) && canSubmit) {
                      e.preventDefault();
                      handleAllClear();
                    }
                  }}
                  placeholder={t('emergency.overlay.placeholder')}
                  {...CONFIRM_INPUT_PROPS}
                  className={`w-full px-4 py-3 bg-black/50 border rounded-lg text-white font-mono text-center tracking-[0.5em] focus:ring-2 outline-none uppercase ${tone.input} ${tone.ring}`}
                />
              </div>

              {clearErrorText && (
                <p className="text-sm font-semibold text-red-100 bg-red-900/60 border border-red-400/60 rounded-lg p-3 text-left" role="alert">
                  {clearErrorText}
                </p>
              )}

              <button
                onClick={handleAllClear}
                disabled={!canSubmit}
                data-testid="emergency-overlay-terminate"
                className={`w-full py-4 px-6 disabled:opacity-50 text-white font-bold rounded-lg shadow-xl transition-all flex justify-center items-center gap-2 ${tone.button}`}
              >
                {isPending ? (
                  <span className="flex items-center gap-2 animate-pulse">
                    <ShieldCheck className="w-5 h-5" /> {t('emergency.overlay.submitting')}
                  </span>
                ) : (
                  <span className="flex items-center gap-2">
                    <ShieldCheck className="w-5 h-5" />{' '}
                    {drillOnly && (selected?.isDrill ?? true) ? t('emergency.drill.terminate') : t('emergency.overlay.terminate')}
                  </span>
                )}
              </button>
            </>
          ) : (
            <p className={`text-sm ${drillOnly ? 'text-indigo-100' : 'text-red-100'}`}>{t('emergency.overlay.noAuthority')}</p>
          )}
        </div>

        {/* One alert per target: an operator who needs a second target (a
            second group, one more screen) sends a second alert. */}
        {hasPanicAuthority(user) && (
          <button
            type="button"
            onClick={() => setSendAnotherOpen(true)}
            data-testid="emergency-overlay-send-another"
            className={`min-h-[44px] px-5 rounded-lg border text-sm font-bold focus:outline-none focus-visible:ring-2 focus-visible:ring-white/70 ${tone.link}`}
          >
            {t('emergency.overlay.sendAnother')}
          </button>
        )}
      </div>
      {sendAnotherOpen && (
        <EmergencyTriggerModal
          announceOutcome={(text) => {
            setOwnEnded(null);
            announceSendAnother(text);
          }}
          onClose={() => {
            setSendAnotherOpen(false);
            void activeQuery.refetch();
          }}
        />
      )}
    </div>
  );
}
