"use client";

/**
 * ConciergeConnections — "Systems we found on your site" (2026-12-05).
 *
 * The business systems discover recognised (point of sale, reservations, online giving, the
 * school's SIS, sports data, class booking), resolved by `resolveConciergeConnections`: a
 * "Connect Toast" link to the settings page that connects it, or a plain line saying there is no
 * direct connection for it yet. Rendered by the onboarding apps step and the builder's Apps panel.
 * Static: no fetch, no timers.
 */
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { Link2, Plug } from 'lucide-react';
import type { DetectedConnection } from './concierge-map';

export function ConciergeConnections({ connections, compact = false }: { connections: DetectedConnection[]; compact?: boolean }) {
  const t = useTranslations('conciergeConnections');
  if (connections.length === 0) return null;
  const text = compact ? 'text-[11px]' : 'text-xs';
  return (
    <div data-testid="concierge-connections" className="rounded-lg border border-slate-200 bg-white px-2.5 py-2">
      <div className="mb-1.5 flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-600">
        <Plug className="h-3 w-3" aria-hidden />
        {t('heading')}
      </div>
      <ul className="space-y-1.5">
        {connections.map((c) => (
          <li key={c.id} className={`${text} leading-snug`}>
            {c.href ? (
              <Link
                href={c.href}
                data-testid={`concierge-connect-${c.id}`}
                className="inline-flex min-h-11 items-center gap-1.5 font-semibold text-violet-700 hover:text-violet-900 sm:min-h-0"
              >
                <Link2 className="h-3 w-3 shrink-0" aria-hidden />
                {t('connect', { name: c.name })}
              </Link>
            ) : (
              <span data-testid={`concierge-no-connection-${c.id}`} className="text-slate-600">
                {t('noConnection', { name: c.name })}
              </span>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
