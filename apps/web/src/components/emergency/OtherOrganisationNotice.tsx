"use client";

/**
 * "You are looking at Cedar, but you are signed in to the district. This alert
 * goes to the district." (2026-12-25)
 *
 * An alert goes to the SESSION's organisation. The page is named by its
 * ADDRESS, and a person who may open several organisations can have the two
 * apart (a bookmark, a link, a typed address, a new tab). The trigger dialog
 * shows this at its top when they differ. It is information only: it never
 * disables, delays or redirects a send, and when the list of organisations
 * cannot be read there is simply no notice.
 */

import { Component, type ReactNode } from 'react';
import { useParams, usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { AlertTriangle } from 'lucide-react';
import { useAccessibleTenants } from '@/hooks/use-api';
import { useTenantSwitch } from '@/hooks/use-tenant-switch';
import { useAppStore } from '@/lib/store';

interface Organisation {
  id: string;
  name: string;
  slug: string;
}

interface Props {
  /** The organisation the alert goes to: the session's. */
  sessionTenantId: string;
  /** Its name from the targets answer, when that has arrived. */
  sessionName: string | null;
  /** True while an alert is being sent: the session must not change under it. */
  sending: boolean;
  onSwitched: () => void;
}

/** A notice that cannot be drawn is no notice; the trigger dialog around it stays. */
export class NoticeBoundary extends Component<{ children: ReactNode }, { broke: boolean }> {
  state = { broke: false };
  static getDerivedStateFromError() {
    return { broke: true };
  }
  render() {
    return this.state.broke ? null : this.props.children;
  }
}

export function OtherOrganisationNotice(props: Props) {
  return (
    <NoticeBoundary>
      <NoticeWhenApart {...props} />
    </NoticeBoundary>
  );
}

function NoticeWhenApart(props: Props) {
  const params = useParams<{ schoolId?: string }>();
  const activeTenant = useAppStore((state) => state.activeTenant);
  const { data } = useAccessibleTenants();
  const tenants: Organisation[] = data?.tenants ?? [];
  const find = (key: string | null | undefined) =>
    key ? tenants.find((o) => o.slug === key || o.id === key) : undefined;
  // The address first: restoring a session puts the session's organisation in
  // the store while the address still names the other one.
  const page = find(params?.schoolId) ?? find(activeTenant);
  if (!page || page.id === props.sessionTenantId) return null;
  return (
    <Notice
      {...props}
      page={page}
      sessionName={props.sessionName ?? find(props.sessionTenantId)?.name ?? null}
    />
  );
}

function Notice({ page, sessionName, sending, onSwitched }: Props & { page: Organisation }) {
  const t = useTranslations();
  const pathname = usePathname() || '';
  const { switchToTenant, switchingId, error } = useTenantSwitch();

  const switchHere = async () => {
    // Stay on the same page of the organisation, as the location switcher does.
    const parts = pathname.split('/').filter(Boolean);
    if (parts.length > 0) parts[0] = page.slug;
    const result = await switchToTenant(
      { id: page.id, slug: page.slug },
      parts.length > 0 ? `/${parts.join('/')}` : undefined,
    );
    if (result.ok) onSwitched();
  };

  return (
    <div
      role="alert"
      data-testid="emergency-other-organisation"
      className="rounded-lg border p-4 flex items-start gap-3"
      style={{ background: 'rgba(239,68,68,0.10)', borderColor: 'rgba(239,68,68,0.45)' }}
    >
      <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" style={{ color: '#f87171' }} aria-hidden="true" />
      <div className="flex-1 min-w-0">
        <p className="text-sm font-bold" style={{ color: '#fecaca' }}>
          {sessionName
            ? t('emergency.modal.otherOrganisation', { page: page.name, session: sessionName })
            : t('emergency.modal.otherOrganisationUnnamed', { page: page.name })}
        </p>
        {error && (
          <p className="text-xs text-red-200/90 mt-1" data-testid="emergency-switch-failed">
            {t('emergency.modal.switchFailed', { page: page.name })}
          </p>
        )}
        <button
          type="button"
          onClick={() => void switchHere()}
          disabled={sending || switchingId !== null}
          data-testid="emergency-switch-organisation"
          className="mt-3 min-h-[44px] px-3 py-1.5 bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white text-xs font-bold rounded transition-colors focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
        >
          {t('emergency.modal.switchTo', { page: page.name })}
        </button>
      </div>
    </div>
  );
}
