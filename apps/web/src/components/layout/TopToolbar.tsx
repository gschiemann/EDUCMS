"use client";

import { useAppStore } from '@/lib/store';
import { hasPanicAuthority } from '@/lib/emergency-capability';
import { showsAlertSetup, showsAlertTrigger } from '@/lib/emergency-content';
import { canSeeSettings } from '@/components/settings/shell/registry';
import { ShieldAlert, Menu } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useTenantStatus } from '@/hooks/use-api';
import { useEmergencyDrillOnly } from '@/hooks/use-emergency-drill';
import { useState, useEffect } from 'react';
import { EmergencyTriggerModal } from '../emergency/EmergencyTriggerModal';
import { HelpDrawer } from '../help/HelpDrawer';
import { NotificationsBell } from './NotificationsBell';
import { SchoolSwitcher } from './SchoolSwitcher';
import { AccountMenu } from './AccountMenu';
import { ProfileEditModal } from './ProfileEditModal';
import { useMobileShell } from '@/lib/mobile-shell-pref';
import { BrandMark } from './BrandMark';
import { cn } from '@/lib/utils';

export function TopToolbar() {
  const t = useTranslations();
  const isEmergencyActive = useAppStore((state) => state.isEmergencyActive);
  const user = useAppStore((state) => state.user);
  const params = useParams<{ schoolId?: string }>();
  const schoolId = params?.schoolId || '';
  // Mirror the Sidebar's gate: the trigger shows wherever alerts are on
  // (every type has standard wording, so an alert is delivered with no content
  // set up); the "set up alerts" nudge takes its place where they are not.
  const { data: tenantInfo } = useTenantStatus();
  // A practice drill is worded as one (launch QA U16). Reads what the page
  // already has — no query of its own.
  const drillOnly = useEmergencyDrillOnly();
  // 2026-12-02 — all six types and their portrait twins count, and delegated
  // staff (who cannot open Emergency settings) always get the trigger. The
  // one rule, shared with the Sidebar: @/lib/emergency-content.
  const showTrigger = showsAlertTrigger(tenantInfo, canSeeSettings(user?.role));
  const toggleMobileSidebar = useAppStore((state) => state.toggleMobileSidebar);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [showProfileModal, setShowProfileModal] = useState(false);
  const [mounted, setMounted] = useState(false);
  // Which mobile shell this browser gets. `shellLoaded` gates every v1/classic
  // branch below so the header never paints one and swaps to the other.
  const { shell, loaded: shellLoaded } = useMobileShell();
  // One control in this slot: the set-up link shows only when the trigger does
  // not. The menu (the Sidebar) carries the link under the trigger.
  const showSetup = showsAlertSetup(tenantInfo, canSeeSettings(user?.role)) && !showTrigger;

  useEffect(() => { setMounted(true); }, []);

  /**
   * The active alert's own name, when the tenant row carries one
   * ("Lockdown"), so the strip says WHICH emergency rather than a generic
   * word. `emergencyStatus` is the same field DashboardLayout reads to set
   * `isEmergencyActive`; anything other than a recognizable type falls back
   * to the generic label rather than printing a raw enum at an operator.
   */
  const emergencyTypeLabel = (() => {
    const raw = String((tenantInfo as any)?.emergencyStatus || '').trim();
    if (!raw || raw.toUpperCase() === 'INACTIVE' || raw.toUpperCase() === 'ACTIVE') return null;
    return raw.charAt(0).toUpperCase() + raw.slice(1).toLowerCase();
  })();

  return (
    <>
      {/* 2026-06-16 mobile-perf: backdrop-blur-xl is one of the most expensive
          mobile composites (it re-samples + blurs everything behind the sticky
          header on every repaint). On phones use a near-opaque solid bg and NO
          backdrop-filter; keep the premium glass on md+ where it's cheap. */}
      <header className="h-[73px] bg-white/90 backdrop-blur-none md:bg-white/60 md:backdrop-blur-xl px-4 sm:px-8 flex items-center justify-between sticky top-0 z-20 transition-all duration-300">
        {/* Left — mobile v1 puts the compact location switcher here (§6.3:
            "Left: compact active-location switcher"); classic keeps the
            hamburger. Desktop is a spacer in both, unchanged. */}
        {/* `pr-2`: the header is `justify-between` with no gap, so once the
            phone's left side filled up (mark + switcher) the pill ended
            exactly where the bell began. Desktop's left side is a spacer, so
            the padding costs it nothing. */}
        <div className="flex-1 flex items-center min-w-0 gap-2 pr-2">
          {shellLoaded && shell === 'v1' && (
            <>
              {/* 2026-09-21 — the tenant mark, phone only. Operator: "Dashboard
                  should still look good and have the logo and name". Desktop
                  carries it in the Sidebar; the phone had nothing. `shrink-0`
                  + the switcher's own min-w-0 means the mark keeps its size
                  (never below 36px) and the LOCATION NAME is what truncates at
                  360px — the bell and the emergency control on the right are
                  untouched. The mark is standalone here (the switcher prints
                  the location, not the brand), so it carries a real label. */}
              <div className="md:hidden shrink-0">
                <BrandMark size="sm" />
              </div>
              <div className="md:hidden min-w-0">
                {/* Left edge of the phone toolbar — the panel must open
                    rightward or it lands off-screen (2026-09-03). */}
                <SchoolSwitcher align="left" />
              </div>
            </>
          )}
          {shellLoaded && shell === 'classic' && (
          <button
            type="button"
            onClick={toggleMobileSidebar}
            // 2026-05-25 — restored takeover sprint #1: hover/focus
            // colors read var(--brand-primary) so the tenant's
            // primary tint shows in the chrome instead of fixed
            // indigo. Falls back to #4f46e5 when no brand adopted.
            className="md:hidden inline-flex items-center justify-center w-10 h-10 rounded-xl text-slate-600 hover:bg-slate-100 transition-colors focus:outline-none focus:ring-2"
            style={{
              ['--tw-ring-color' as any]: 'var(--brand-primary, #4f46e5)',
            }}
            onMouseEnter={(e) => {
              e.currentTarget.style.color = 'var(--brand-primary, #4f46e5)';
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.color = '';
            }}
            aria-label={t('toolbar.openNav')}
          >
            <Menu className="w-5 h-5" aria-hidden="true" />
          </button>
          )}
        </div>

        {/* Right Side. Tighter gap on phones so the switcher + bell +
            emergency + avatar all fit once the emergency control is added. */}
        <div className="flex items-center gap-2 sm:gap-3">
          {/* v1 moved the switcher to the left on phones (§6.3), so the
              right-hand copy is desktop-only there. Classic keeps it here. */}
          <div className={shellLoaded && shell === 'v1' ? 'hidden md:block' : undefined}>
            <SchoolSwitcher />
          </div>
          <NotificationsBell />
          {/* Emergency control — TOP-RIGHT on MOBILE. Operator 2026-06-03:
              "that alert button at the bottom is really the emergency trigger;
              put it top-right and clear up space at the bottom." On desktop the
              Sidebar already carries the emergency control, so this is md:hidden
              to avoid a duplicate. Three states mirror the Sidebar exactly:
                • active   → pulsing "Emergency Active" status
                • armed    → red trigger button → opens EmergencyTriggerModal
                            (the same typed-confirm modal the Sidebar uses)
                • alerts off, nothing set up → a "set up alerts" link in
                            the trigger's place. */}
          {/* CAPABILITY, NOT ROLE (2026-09-01 — mobile design package §10:
              "Emergency discovery follows `canTriggerPanic`, not administrator
              role"). This was `<RoleGate allowedRoles={['admin']}>`, which hid
              Emergency from a CONTRIBUTOR whose administrator had granted
              canTriggerPanic — the delegated staffer the flag exists for. The
              API would have accepted their trigger (@AllowPanicBypass); only
              the phone's navigation refused to show them the way in. `mounted`
              gates the read so SSR and the first client paint agree. */}
          {mounted && hasPanicAuthority(user) && (
            <div className="md:hidden">
              {isEmergencyActive ? (
                // A DRILL says so (launch QA U16): indigo, "Drill in progress",
                // never the red live pill. Wording only.
                <span
                  data-testid="toolbar-emergency-pill"
                  data-drill={drillOnly ? 'true' : 'false'}
                  className={cn(
                    'inline-flex items-center gap-1.5 px-3 min-h-[44px] rounded-xl text-white text-xs font-bold animate-pulse',
                    drillOnly ? 'drill-palette bg-indigo-600' : 'bg-red-600',
                  )}
                >
                  <ShieldAlert className="w-4 h-4" aria-hidden />
                  <span className="hidden sm:inline">{drillOnly ? t('emergency.drill.inProgress') : t('emergency.active')}</span>
                </span>
              ) : showTrigger ? (
                // §6.3: "It opens the safe trigger surface; it never triggers
                // directly." v1 routes to /panic — the immersive M17 surface
                // with the 3-second hold, hidden app navigation and (since
                // wave 0) silence by default — so the phone has ONE emergency
                // surface instead of a modal here and a full page there.
                // Classic keeps the typed-confirm modal it always had.
                shellLoaded && shell === 'v1' ? (
                  <Link
                    href={`/panic?schoolId=${schoolId}`}
                    aria-label={t('emergency.triggerAria')}
                    className="inline-flex items-center gap-1.5 px-3 min-h-[44px] rounded-xl bg-red-600 hover:bg-red-700 active:bg-red-800 text-white text-xs font-bold shadow-sm transition-colors focus:outline-none focus:ring-2 focus:ring-red-400"
                  >
                    <ShieldAlert className="w-4 h-4" aria-hidden />
                    <span className="hidden sm:inline">{t('emergency.trigger')}</span>
                  </Link>
                ) : (
                  <button
                    type="button"
                    onClick={() => setIsModalOpen(true)}
                    aria-label={t('emergency.triggerAria')}
                    className="inline-flex items-center gap-1.5 px-3 min-h-[44px] rounded-xl bg-red-600 hover:bg-red-700 active:bg-red-800 text-white text-xs font-bold shadow-sm transition-colors focus:outline-none focus:ring-2 focus:ring-red-400"
                  >
                    <ShieldAlert className="w-4 h-4" aria-hidden />
                    <span className="hidden sm:inline">{t('emergency.trigger')}</span>
                  </button>
                )
              ) : showSetup ? (
                <Link
                  href={`/${schoolId}/settings/emergency`}
                  aria-label={t('emergency.setUpAria')}
                  title={t('emergency.setUpTitle')}
                  className="inline-flex items-center justify-center w-11 h-11 rounded-xl text-rose-500 hover:bg-rose-50 transition-colors"
                >
                  <ShieldAlert className="w-5 h-5" aria-hidden />
                </Link>
              ) : null}
            </div>
          )}

          {/* In-app help drawer — desktop only. On a phone we keep the header
              compact (hamburger + switcher + bell + emergency + avatar) so the
              new top-right emergency control fits without pushing the avatar
              off-screen; help stays reachable on tablet/desktop. */}
          {/* Only the button is hidden on a phone: the drawer itself must still
              be able to open there (Settings search → "Search Help instead"). */}
          <HelpDrawer triggerClassName="hidden sm:flex" />

          {/* User avatar + menu.
              §6.3: "Move profile/account into More." On v1 phones this is
              desktop-only — Account, language and sign-out all live in the
              More sheet, so the header keeps exactly the three controls the
              spec names (location · notifications · emergency). Classic keeps
              the avatar where it was. */}
          <div className={cn('relative', shellLoaded && shell === 'v1' && 'hidden md:block')}>
            <AccountMenu settingsSlug={schoolId} onEditProfile={() => setShowProfileModal(true)} />
          </div>
        </div>
      </header>

      {/* ACTIVE-EMERGENCY STRIP (§6.3) — "When an emergency is active, replace
          the ordinary emergency icon with a full-width status strip
          immediately beneath the header."

          The spec's own example line is
            LOCKDOWN ACTIVE · 42/45 screens confirmed · View incident
          and this deliberately does NOT print that fraction. §11.5 forbids
          "Confirmed" without a matching expected and rendered revision, and
          no per-screen emergency acknowledgement exists in any payload this
          component can read — so a count here would be invented. It states
          what the tenant row actually proves (an alert is active, of this
          type) and routes to the surface that can say more. When a real
          acknowledgement count lands, this is the one line to change. */}
      {/* DRILL (launch QA U16, 2026-10-24): during a practice drill this
          strip read "CRITICAL ACTIVE · View incident" — `emergencyStatus` is
          the alert's SEVERITY, so the "type" label printed "Critical". A drill
          is indigo and says "Drill in progress · View drill"; the live strip
          is unchanged. Wording only — the link goes to the same place. */}
      {mounted && isEmergencyActive && (
        <div
          role="status"
          aria-live="polite"
          data-testid="toolbar-emergency-strip"
          data-drill={drillOnly ? 'true' : 'false'}
          className={cn(
            'sticky top-[73px] z-20 md:hidden text-white px-4 py-2 flex items-center gap-2',
            drillOnly ? 'drill-palette bg-indigo-700' : 'bg-red-700',
          )}
        >
          <ShieldAlert className="w-4 h-4 shrink-0 motion-safe:animate-pulse" aria-hidden />
          <span className="text-[12px] font-black uppercase tracking-wide truncate">
            {drillOnly
              ? t('emergency.drill.inProgress')
              : emergencyTypeLabel ? `${emergencyTypeLabel} active` : t('emergency.active')}
          </span>
          <Link
            href={`/panic?schoolId=${schoolId}`}
            className="ml-auto shrink-0 text-[12px] font-bold underline underline-offset-2 min-h-[44px] flex items-center px-1"
          >
            {drillOnly ? t('emergency.drill.viewDrill') : t('emergency.viewIncident')}
          </Link>
        </div>
      )}

      {isModalOpen && <EmergencyTriggerModal onClose={() => setIsModalOpen(false)} />}
      {showProfileModal && <ProfileEditModal onClose={() => setShowProfileModal(false)} />}
    </>
  );
}

