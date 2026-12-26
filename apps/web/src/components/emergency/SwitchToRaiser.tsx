"use client";

/**
 * The way to the organisation that can end the alert (2026-12-25).
 *
 * "Raised by {organisation}. Only they can end it." is the end of the road for
 * a school's own staff. For someone who also works in that organisation it is
 * not: they are only signed in to the wrong one, and the dashboard overlay
 * covers the location switcher. This button stands after that sentence, for
 * them alone: the organisation has to be in the person's own list.
 *
 * It changes which organisation the session is for, the way the switcher does.
 * It ends nothing: who may end an alert is the server's rule, unchanged, and
 * ending it still takes its own confirmation there.
 *
 * Information it cannot get (no list, an older API without the id) means no
 * button, and the sentence stands as before.
 */

import { useEffect, useRef } from 'react';
import { useTranslations } from 'next-intl';
import { Loader2 } from 'lucide-react';
import { NoticeBoundary } from '@/components/emergency/OtherOrganisationNotice';
import { useAccessibleTenants } from '@/hooks/use-api';
import { useTenantSwitch } from '@/hooks/use-tenant-switch';
import { useAppStore } from '@/lib/store';
import type { ActiveAlert } from '@/lib/emergency-target';

interface Props {
  raisedAbove: ActiveAlert['raisedAbove'] | null;
  /** Where the person lands once the session is the organisation's. */
  destination: (slug: string) => string;
  /** Take the current history entry's place (a page that stays where it is). */
  replace?: boolean;
  /** Something else on this surface is under way: a switch, or an all-clear. */
  disabled?: boolean;
  onBusyChange?: (busy: boolean) => void;
  onSwitched?: () => void;
  className?: string;
}

export function SwitchToRaiser(props: Props) {
  if (!props.raisedAbove?.tenantId) return null;
  return (
    <NoticeBoundary>
      <SwitchButton {...props} raiserId={props.raisedAbove.tenantId} />
    </NoticeBoundary>
  );
}

function SwitchButton({ raiserId, destination, replace, disabled, onBusyChange, onSwitched, className = '' }: Props & { raiserId: string }) {
  const t = useTranslations();
  const user = useAppStore((state) => state.user);
  const { data } = useAccessibleTenants();
  const { switchToTenant, switchingId, error } = useTenantSwitch();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  // Disabled while it ran, the button let go of the keyboard: a switch that did
  // not go through gives it back, inside the same dialog.
  useEffect(() => {
    if (error && document.activeElement === document.body) buttonRef.current?.focus();
  }, [error]);

  const tenants = data?.tenants ?? [];
  // `supportAccess: null` is the list saying the switch would be refused.
  const raiser = tenants.find((o) => o.id === raiserId && o.supportAccess !== null);
  // Already there: the list of alerts has not been read again yet.
  if (!raiser || user?.tenantId === raiserId) return null;

  const switching = switchingId !== null;
  const go = async () => {
    onBusyChange?.(true);
    try {
      const result = await switchToTenant(
        { id: raiser.id, slug: raiser.slug },
        () => destination(raiser.slug),
        {
          ...(replace ? { replace: true } : {}),
          // Closed, or the alert ended meanwhile: the session stays as it is.
          // On /panic a late switch would change where the next alert goes.
          isCurrent: () => mounted.current,
        },
      );
      if (result.ok) onSwitched?.();
    } finally {
      onBusyChange?.(false);
    }
  };

  return (
    <div className={className}>
      <button
        ref={buttonRef}
        type="button"
        onClick={() => void go()}
        disabled={disabled || switching}
        data-testid="emergency-switch-to-raiser"
        className="w-full min-h-[48px] px-4 py-2 rounded-lg border border-white/40 bg-white/10 hover:bg-white/20 text-white text-sm font-bold flex items-center justify-center text-center break-words transition-colors disabled:opacity-60 focus:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
      >
        {switching && <Loader2 className="w-4 h-4 mr-2 shrink-0 animate-spin" aria-hidden />}
        {switching ? t('switcher.openingNamed', { name: raiser.name }) : t('emergency.modal.switchTo', { page: raiser.name })}
      </button>
      <span role="status" className="sr-only">{switching ? t('switcher.openingNamed', { name: raiser.name }) : ''}</span>
      {error && !switching && (
        <p role="alert" data-testid="emergency-switch-to-raiser-failed" className="mt-2 text-sm font-semibold text-white text-left">
          {t('switcher.couldNotOpen', {
            name: tenants.find((o) => o.id === user?.tenantId)?.name ?? user?.tenantName ?? user?.tenantSlug ?? '',
          })}
        </p>
      )}
    </div>
  );
}
