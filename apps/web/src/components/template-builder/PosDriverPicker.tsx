"use client";

// Moved verbatim out of PropertiesPanel.tsx so it loads on demand (next/dynamic) instead of in the builder's main chunk.

import { useTranslations } from 'next-intl';
import { useId } from 'react';
import { useParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api-client';
import { boardHasMenuRuntime } from '@/lib/menu/menu-matching';
import { parseMenuBindings } from '@/lib/menu/resolve-menu-bindings';

/**
 * PosDriverPicker — the top-level "which POS system drives this menu board"
 * picker (operator 2026-06-01: "I should be able to pick which POS system I am
 * using and then it gets applied to the correct fields automatically but I can
 * still edit them"). Shown at the TOP of the EXTERNAL_HTML editor for menu
 * boards. Picking a system flips the board to live POS (config.posSync) and
 * records the intended provider (config.posProvider). The actual catalog comes
 * from whatever POS the tenant connected in Settings → POS — the live feed
 * (usePosMenuItems) name-matches it onto the board's items, and any field stays
 * editable below as an override. CLOSED-tier providers are hidden. Defensive:
 * falls back to the known provider list if the /pos/providers call hasn't
 * resolved, so the picker is never empty.
 */
interface PosProviderLite { id: string; name: string; integrationTier: 'DIRECT' | 'PARTNER' | 'CLOSED'; iconEmoji?: string }

interface PosConnectionLite { providerId: string; status: string }

// 2026-06-06 — this fallback only renders when GET /pos/providers hasn't
// resolved, so it MUST mirror the canonical registry (POS_PROVIDERS in
// packages/api-types/src/pos.ts), minus CLOSED-tier rows the picker hides.
// The previous list had drifted: Clover was re-tiered DIRECT, and Lightspeed
// / Shopify use the ids `lightspeed-retail` / `shopify-pos` — so on an API
// blip the picker showed the wrong tier badges + ids that don't match a
// connection. Kept in sync by hand; if you add a provider in api-types,
// add it here too (or this fallback lies).
const POS_FALLBACK: PosProviderLite[] = [
  { id: 'square', name: 'Square', integrationTier: 'DIRECT', iconEmoji: '◾' },
  { id: 'toast', name: 'Toast', integrationTier: 'PARTNER', iconEmoji: '🍞' },
  { id: 'clover', name: 'Clover', integrationTier: 'DIRECT', iconEmoji: '🍀' },
  { id: 'lightspeed-retail', name: 'Lightspeed Retail', integrationTier: 'DIRECT', iconEmoji: '⚡' },
  { id: 'shopify-pos', name: 'Shopify POS', integrationTier: 'DIRECT', iconEmoji: '🛍' },
  { id: 'stripe-terminal', name: 'Stripe Terminal', integrationTier: 'PARTNER', iconEmoji: '💳' },
  { id: 'mindbody', name: 'Mindbody', integrationTier: 'PARTNER', iconEmoji: '🧘' },
  { id: 'custom-webhook', name: 'Custom Webhook', integrationTier: 'DIRECT', iconEmoji: '🔗' },
];

export function PosDriverPicker({ cfg, setField }: { cfg: Record<string, unknown>; setField: (patch: Record<string, unknown>) => void }) {
  const t = useTranslations('posPicker');
  // a11y wave (2026-08-24) — jsx-a11y/label-has-associated-control.
  const posPickerId = useId();
  const params = useParams<{ schoolId: string }>();
  const schoolId = params?.schoolId || '';
  const providersQ = useQuery<PosProviderLite[]>({ queryKey: ['pos-providers'], queryFn: () => apiFetch<PosProviderLite[]>('/pos/providers'), staleTime: 300_000, retry: false });
  const connsQ = useQuery<PosConnectionLite[]>({ queryKey: ['pos-connections'], queryFn: () => apiFetch<PosConnectionLite[]>('/pos/connections'), staleTime: 60_000, retry: false });

  const list = ((providersQ.data && providersQ.data.length ? providersQ.data : POS_FALLBACK)).filter((p) => p.integrationTier !== 'CLOSED');
  const connectedIds = new Set((connsQ.data || []).filter((c) => c.status === 'ACTIVE').map((c) => c.providerId));
  const posOn = cfg?.posSync === true || cfg?.dataSource === 'POS';
  const selected = posOn ? (typeof cfg?.posProvider === 'string' ? (cfg.posProvider as string) : '__any') : '';
  const chosen = list.find((p) => p.id === selected);
  const chosenConnected = chosen ? connectedIds.has(chosen.id) : connectedIds.size > 0;
  // 2026-09-23 (POS-A) — what can actually reach THIS board. Only a packaged
  // board with its own menu runtime fills rows by name; any other board (the
  // redesign-* boards, an AI board) reaches the POS only through a field bound
  // to a specific item. "LIVE FROM YOUR POS" used to be claimed for all of them.
  const readsByName = boardHasMenuRuntime(cfg?.url);
  const boundFields = Object.keys(parseMenuBindings(cfg?.posItemBindings, cfg?.textOverrides).fields).length;
  const reachesPos = readsByName || boundFields > 0;

  const onPick = (val: string) => {
    if (!val) { setField({ posSync: false, posProvider: undefined, dataSource: 'NONE' }); return; }
    setField({ posSync: true, posProvider: val === '__any' ? undefined : val, dataSource: 'POS' });
  };

  const header = !posOn ? t('static') : !chosenConnected ? t('notConnected') : reachesPos ? t('live') : t('nothingBound');
  return (
    <div style={{ borderRadius: 10, border: '1px solid', borderColor: posOn ? '#b45309' : '#e2e8f0', background: posOn ? '#431407' : '#f8fafc', padding: '10px 12px' }}>
      <div style={{ display: 'flex', alignItems: 'center', marginBottom: 8 }}>
        <span style={{ display: 'inline-block', width: 8, height: 8, borderRadius: '50%', background: posOn ? (chosenConnected && reachesPos ? '#22c55e' : '#f59e0b') : '#94a3b8', marginRight: 8, flexShrink: 0 }} />
        <span style={{ fontSize: 11, fontWeight: 700, letterSpacing: 1, textTransform: 'uppercase', color: posOn ? '#fcd34d' : '#64748b' }}>
          {header}
        </span>
      </div>
      {/* a11y wave (2026-08-24) — jsx-a11y/label-has-associated-control */}
      <label htmlFor={posPickerId} className="block text-[10px] font-semibold uppercase tracking-wider" style={{ color: posOn ? '#fcd34d' : '#64748b', marginBottom: 4 }}>
        {t('label')}
      </label>
      <select
        id={posPickerId}
        value={selected}
        onChange={(e) => onPick(e.target.value)}
        style={{ width: '100%', padding: '6px 8px', borderRadius: 6, border: '1px solid', borderColor: posOn ? '#b45309' : '#cbd5e1', background: posOn ? '#7c2d12' : '#ffffff', color: posOn ? '#fde68a' : '#334155', fontSize: 11, fontWeight: 600, cursor: 'pointer', appearance: 'auto' }}
      >
        <option value="">{t('optStatic')}</option>
        <option value="__any">{t('optAny')}</option>
        {list.map((p) => (
          <option key={p.id} value={p.id}>{(p.iconEmoji ? `${p.iconEmoji} ` : '') + p.name}{connectedIds.has(p.id) ? ` ${t('connected')}` : ''}</option>
        ))}
      </select>
      {posOn && (
        <div className="text-[10px] mt-2 leading-relaxed" style={{ color: '#fde68a' }}>
          {readsByName ? t('byName') : t('noRuntime')}
          {boundFields > 0 && <>{' '}{t('boundFields', { count: boundFields })}</>}
          {!chosenConnected && (
            <>
              {' '}<a href={`/${schoolId}/settings/pos`} className="underline font-semibold">{t('connect', { name: chosen ? chosen.name : t('yourPos') })}</a>
            </>
          )}
        </div>
      )}
      <a href={`/${schoolId}/settings/pos`} className="text-[10px] underline mt-1 inline-block" style={{ color: posOn ? '#fbbf24' : '#6366f1' }}>
        {t('manage')}
      </a>
    </div>
  );
}
