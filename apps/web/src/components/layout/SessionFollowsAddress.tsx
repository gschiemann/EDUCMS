"use client";

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { useAccessibleTenants, useTenant } from '@/hooks/use-api';
import { useTenantSwitch } from '@/hooks/use-tenant-switch';
import { useUIStore } from '@/store/ui-store';
import { clog } from '@/lib/client-logger';
import { pathUnderTenant, readTenantAddress } from '@/lib/tenant-url';

/**
 * The longest the backdrop may stand in for the page. A request that never
 * comes back must not leave a blank screen: past this the person gets the
 * page of the organization their session is for. Longer than the API client's
 * own network retries (1 + 3 + 7 s).
 */
export const FOLLOW_ADDRESS_MAX_WAIT_MS = 20_000;

/**
 * How long the plain backdrop stands alone. A switch normally lands well inside
 * this, and the page simply appears. Past it the person is told what they are
 * waiting for: a blank page for several seconds reads as a broken one.
 */
export const FOLLOW_ADDRESS_SAY_SO_MS = 1_000;

/** Refusals the API client answers by leaving for a page that explains them. */
const LEAVES_THE_PAGE = new Set(['SUPPORT_ACCESS_REQUIRED', 'ORG_SUSPENDED']);

/**
 * Organizations that would not open, as `user:organization`, until the page is
 * reloaded — so an address that is refused is asked about once, not every time
 * a link leads there. Outside React because the refusal itself unmounts this
 * component (Next re-creates the `[schoolId]` layout for another segment).
 * Opening the organization any other way clears its entry.
 */
const refused = new Set<string>();
/** Test seam. */
export function __resetRefusedOrganizations(): void { refused.clear(); }

const firstSegmentOf = (pathname: string) => pathname.split('/')[1] ?? '';
const fullAddress = () => window.location.pathname + window.location.search + window.location.hash;

/** One stay on one first segment. Everything remembered about it dies with it. */
interface Arrival {
  segment: string;
  /** The organization the session was for when address and session last agreed. */
  settledAs: string | null;
  /** The one switch this arrival may ask for has been asked for. */
  started: boolean;
  /** The one second look at a failed read has been taken. */
  reread: boolean;
  /** Sent away; whatever still answers is too late. */
  closed: boolean;
}

/**
 * THE SESSION FOLLOWS THE ADDRESS.
 *
 * The heading of a page follows the address and every request follows the
 * token. A bookmark, a link, a typed address or a new tab can open
 * `/<school>/…` while the session is for the district; a screen paired there
 * was stored under the district. So when the address names another
 * organization the person may open, this switches the session to it, the way
 * the switcher does, and keeps the whole address. Until heading and session
 * agree it renders `placeholder` instead of the shell and the page.
 *
 *  - One switch per arrival, and only for an ARRIVAL. A session that changes
 *    while the address stays put is somebody using the switcher, whose
 *    navigation has not landed yet; switching back then would undo it.
 *  - Not opened (refused, failed, no answer): the same page under the
 *    session's own organization, and one line saying so.
 *  - An answer that comes after the person has left, or signed out, is
 *    dropped before it touches the session (`isCurrent`).
 */
export function SessionFollowsAddress({ placeholder, children }: { placeholder: ReactNode; children: ReactNode }) {
  const t = useTranslations('switcher');
  const router = useRouter();
  const pathname = usePathname() ?? '';
  const user = useUIStore((s) => s.user);
  const tenantQuery = useTenant();
  const accessibleQuery = useAccessibleTenants();
  const { switchToTenant } = useTenantSwitch();

  const segment = firstSegmentOf(pathname);
  const own = tenantQuery.data as { id?: string; slug?: string; name?: string } | undefined;
  const reading = readTenantAddress(pathname, user, own, accessibleQuery.data?.tenants);
  const holding = reading.kind !== 'here';

  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const [overdue, setOverdue] = useState(false);
  useEffect(() => {
    if (!holding) return;
    const timer = setTimeout(() => setOverdue(true), FOLLOW_ADDRESS_MAX_WAIT_MS);
    return () => { clearTimeout(timer); setOverdue(false); };
  }, [holding, segment]);

  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!holding) return;
    const timer = setTimeout(() => setSlow(true), FOLLOW_ADDRESS_SAY_SO_MS);
    return () => { clearTimeout(timer); setSlow(false); };
  }, [holding, segment]);

  const arrival = useRef<Arrival | null>(null);
  // Runs after every render on purpose: `arrival`, not a dependency list, is
  // what makes each step happen once.
  useEffect(() => {
    if (arrival.current?.segment !== segment) {
      arrival.current = { segment, settledAs: null, started: false, reread: false, closed: false };
    }
    const here = arrival.current;
    const sessionTenantId = user?.tenantId;
    if (!user || !sessionTenantId) return;

    if (reading.kind === 'here') {
      here.settledAs = sessionTenantId;
      refused.delete(`${user.id}:${sessionTenantId}`);
      return;
    }
    // Back / Forward moves the address bar before React: that address is judged when it lands.
    if (here.closed || firstSegmentOf(window.location.pathname) !== segment) return;

    const openOwn = (say: boolean) => {
      here.closed = true;
      const current = own?.id === sessionTenantId ? own : undefined;
      router.replace(
        pathUnderTenant(fullAddress(), current?.slug, user.tenantSlug, sessionTenantId),
        { scroll: false },
      );
      if (say) {
        const name = current?.name || user.tenantName || current?.slug || user.tenantSlug || '';
        toast.error(t('couldNotOpen', { name }), { id: 'organization-not-opened' });
      }
    };

    // The switcher changed the session here and its own navigation is on the way.
    if (here.settledAs && here.settledAs !== sessionTenantId) {
      if (overdue) openOwn(false);
      return;
    }

    if (reading.kind === 'wait') {
      const failed = [tenantQuery, accessibleQuery].filter((q) => q.isError && !q.data);
      if (failed.length > 0 && !here.reread) {
        // These reads may have failed before a remembered session was back.
        here.reread = true;
        failed.forEach((q) => { void q.refetch(); });
      } else if (overdue || failed.length > 0) {
        clog.warn('auth', 'Could not tell whose address this is — opening the session\'s own organization', { segment });
        openOwn(true);
      }
      return;
    }

    const target = reading.tenant;
    const key = `${user.id}:${target.id}`;
    // `supportAccess: null` is the list saying this switch would be refused
    // (a VenueOS administrator without the customer's approval).
    if (overdue || refused.has(key) || target.supportAccess === null) {
      if (here.started) refused.add(key);
      openOwn(true);
      return;
    }
    if (here.started) return;
    here.started = true;
    clog.info('auth', 'Address names another organization — switching the session to it', { to: target.id });
    void switchToTenant(
      { id: target.id, slug: target.slug },
      () => pathUnderTenant(fullAddress(), target.slug, target.id),
      {
        replace: true,
        isCurrent: () => {
          const now = useUIStore.getState();
          return mounted.current && arrival.current === here && !here.closed
            && firstSegmentOf(window.location.pathname) === segment
            && !!now.token && now.user?.id === user.id && now.user?.tenantId === sessionTenantId;
        },
      },
    ).then((result) => {
      if (result.ok || result.superseded) return;
      if (result.code && LEAVES_THE_PAGE.has(result.code)) return;
      refused.add(key);
      openOwn(true);
    });
  });

  if (!holding) return <>{children}</>;
  if (!slow) return <>{placeholder}</>;
  const opening = reading.kind === 'other' ? (reading.tenant as { name?: string }).name : undefined;
  return (
    <div
      className="min-h-screen w-full bg-slate-50 flex items-center justify-center px-6"
      role="status"
      data-testid="opening-organization"
    >
      <p className="text-sm text-slate-500 text-center">
        {opening ? t('openingNamed', { name: opening }) : t('opening')}
      </p>
    </div>
  );
}
