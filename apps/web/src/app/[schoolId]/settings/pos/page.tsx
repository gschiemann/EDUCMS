'use client';

/**
 * /[schoolId]/settings/pos — POS providers admin.
 *
 * Sprint 8d (2026-05-03). Connect a POS, sync the catalog, surface
 * synced items to menu-board widgets. Same UX shape as
 * /settings/streaming (provider tile grid → connect modal → list of
 * connections + sync status).
 *
 * What is listed (Settings simplification Phase 1, 2026-10-26 — owner:
 * "show ONLY providers that actually connect"):
 *   • every provider `posProviderConnectable()` says yes to — Square,
 *     Clover, Lightspeed, Shopify (OAuth), a custom feed (you POST your
 *     catalog to us) and Toast (API credentials: store discovery, menu sync,
 *     store → screen mapping; apps/api/src/pos/providers/toast.ts);
 *   • any provider this organization already has a connection to.
 * Providers with no connector yet (Stripe catalog, MINDBODY) and info-only
 * ones (Aloha/NCR) are no longer drawn as tiles: a tile that opens
 * "connector in development" is a choice that is not a choice.
 */
import { cn } from '@/lib/utils';
import { useState, useMemo, useEffect, useRef } from 'react';
import { useTranslations } from 'next-intl';
import { useLocaleSwitch } from '@/i18n/I18nProvider';
import { useParams } from 'next/navigation';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api-client';
import { appConfirm, appAlert } from '@/components/ui/app-dialog';
import { useOverlayLock } from '@/hooks/use-overlay-lock';
import { Loader2, ExternalLink, Trash2, X, AlertCircle, CheckCircle2, ShieldAlert, RefreshCw, Utensils } from 'lucide-react';
import { SettingsPageFrame } from '@/components/settings/shell/SettingsPageFrame';
import { WebhookSecretReveal } from './WebhookSecretReveal';
import { posProviderConnectable } from '@/components/settings/integrations/connectable';
import { ContextModule, EditorHead, EditorSection, StatusPill, type SettingsStatusKind } from '@/components/settings/shell/primitives';
import { Button, settingsButtonClass, settingsControlClass } from '@/components/settings/shell/kit';
import { useSingleLocation } from '@/components/settings/shell/inside-shell';

interface PosProvider {
  id: string;
  name: string;
  scope: string;
  integrationTier: 'DIRECT' | 'PARTNER' | 'CLOSED';
  blurb: string;
  iconEmoji?: string;
  iconUrl?: string;
  auth: 'oauth2' | 'apiKey' | 'partnerKey' | 'machineClient' | 'webhook';
  pricingNote?: string;
  docsUrl?: string;
  websiteUrl?: string;
  bestFor?: string[];
  capabilities: {
    menuSync?: boolean;
    categorySync?: boolean;
    availabilitySync?: boolean;
    locationsSync?: boolean;
    realtimeUpdates?: boolean;
  };
  salesLedOnly?: boolean;
  tierReason?: string;
  /** Self-serve OAuth providers only: does this deploy hold the provider's
   *  OAuth app? false = the sign-in would be refused, so say so up front. */
  oauthConfigured?: boolean;
  /** Square / Clover only: true when this deploy talks to the provider's
   *  sandbox, where a real merchant account cannot sign in. */
  oauthSandbox?: boolean;
}

interface PosConnection {
  id: string;
  providerId: string;
  providerName: string;
  status: 'PENDING' | 'ACTIVE' | 'EXPIRED' | 'REVOKED' | 'ERROR';
  statusReason?: string;
  lastSyncedAt?: string;
  itemCount: number;
}

/** Group headings: an emoji for a glance, the words translated. */
const SCOPE_EMOJI: Record<string, string> = {
  'restaurant-qsr': '🍔',
  'restaurant-table': '🍽',
  'retail': '🛍',
  'bar': '🍺',
  'universal': '🔗',
};
const SCOPE_KEYS = new Set(Object.keys(SCOPE_EMOJI));

export default function PosSettingsPage() {
  const t = useTranslations();
  // The catalog for the chosen language loads after the first (English) render;
  // `locale` is the dependency that changes when it does.
  const { locale } = useLocaleSwitch();
  const params = useParams();
  const schoolId = params?.schoolId as string;
  const qc = useQueryClient();
  const providers = useQuery<PosProvider[]>({ queryKey: ['pos-providers'], queryFn: () => apiFetch<PosProvider[]>('/pos/providers') });
  const connections = useQuery<PosConnection[]>({ queryKey: ['pos-connections'], queryFn: () => apiFetch<PosConnection[]>('/pos/connections') });
  const [connectModalProvider, setConnectModalProvider] = useState<PosProvider | null>(null);
  // `?connect=<provider>` (2026-10-26): "Connect" on a Connections row opens
  // that provider's form straight away — once, after the list has loaded,
  // and only for a provider that can really be connected and is not yet.
  const connectRequestHandled = useRef(false);
  useEffect(() => {
    if (connectRequestHandled.current || !providers.data || !connections.data) return;
    connectRequestHandled.current = true;
    let wanted: string | null = null;
    try { wanted = new URLSearchParams(window.location.search).get('connect'); } catch { /* nothing to read */ }
    if (!wanted) return;
    const p = providers.data.find((x) => x.id === wanted);
    if (p && posProviderConnectable(p) && !connections.data.some((c) => c.providerId === p.id)) setConnectModalProvider(p);
  }, [providers.data, connections.data]);

  // Only what can really be connected — plus anything already connected.
  const listed = (providers.data || []).filter(
    (p) => posProviderConnectable(p) || (connections.data || []).some((c) => c.providerId === p.id),
  );
  const grouped = listed.reduce<Record<string, PosProvider[]>>((acc, p) => {
    (acc[p.scope] = acc[p.scope] || []).push(p);
    return acc;
  }, {});

  // Context rail (§6.6) — derived from the same `/pos/connections` rows
  // the list renders, plus the newest `lastSyncedAt` those rows carry.
  const activeCount = (connections.data || []).filter((c) => c.status === 'ACTIVE').length;
  const attentionCount = (connections.data || []).filter((c) => c.status !== 'ACTIVE').length;
  const lastSyncedAt = (connections.data || [])
    .map((c) => c.lastSyncedAt)
    .filter((d): d is string => !!d)
    .sort()
    .pop();
  const searchItems = useMemo(() => ([{ label: t('billingCommerce.yourConnections'), keywords: ['pos', 'menu', 'catalog', 'square', 'toast', 'clover'] }] as const), [locale]); // eslint-disable-line react-hooks/exhaustive-deps

  // MUST be memoized: <SettingsPageFrame> lists `context` / `searchItems`
  // in its registration effect's dependency array, so an inline node or a
  // fresh array re-registers on every render and the shell's setState
  // re-renders us - an unbounded loop ("Maximum update depth exceeded").
  const context = useMemo(
    () => (
    <>
      <ContextModule
        label={t('settings.cc.integrations.providerRail.connectionsLabel')}
        title={t('settings.cc.integrations.providerRail.connections', { count: activeCount })}
      >
        {t('settings.cc.integrations.providerRail.attention', { count: attentionCount })}
      </ContextModule>
      <ContextModule label={t('settings.cc.integrations.providerRail.lastSyncLabel')}>
        {lastSyncedAt
          ? new Date(lastSyncedAt).toLocaleString()
          : t('settings.cc.integrations.providerRail.noSync')}
      </ContextModule>
    </>
    ),
    // `t` is intentionally NOT a dependency: useTranslations() returns a
    // fresh function identity on every render, which would defeat the
    // memo and re-register the page in a loop. Copy is static per locale.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [locale, schoolId, activeCount, attentionCount, lastSyncedAt],
  );

  const singleLocation = useSingleLocation();
  const hasConnections = (connections.data?.length ?? 0) > 0;
  return (
    <SettingsPageFrame
      section="integrations"
      subtitle={t('settings.cc.integrations.families.pos')}
      title={t('settings.cc.integrations.pages.pos.title')}
      description={t('settings.cc.integrations.pages.pos.description')}
      context={context}
      searchItems={searchItems}
    >
    <div className="space-y-6">
      <EditorHead
        icon={Utensils}
        title={t('billingCommerce.posCatalogSync')}
        description={t('billingCommerce.posHeroSubtitle')}
      />

      {/* The action leads. With nothing connected yet the providers come
          first; once something is connected, the connections do. The
          explanation closes the page. */}
      {hasConnections ? (
        <>
      {/* Connections */}
      <EditorSection id="pos-connections" title={t('billingCommerce.yourConnections')}>
        {connections.isLoading ? (
          <div className="flex justify-center py-8"><Loader2 className="w-5 h-5 animate-spin text-slate-400" /></div>
        ) : connections.data && connections.data.length > 0 ? (
          <div className="divide-y divide-slate-200">
            {connections.data.map((c) => (
              <ConnectionRow
                key={c.id}
                connection={c}
                onSync={async () => {
                  const r: any = await apiFetch(`/pos/connections/${c.id}/sync`, { method: 'POST' });
                  if (r?.message) await appAlert({ title: t('billingCommerce.posSync'), message: r.message, tone: 'info' });
                  qc.invalidateQueries({ queryKey: ['pos-connections'] });
                }}
                onDisconnect={async () => {
                  if (!(await appConfirm({
                    title: t('billingCommerce.disconnectPosProvider'),
                    message: t('billingCommerce.posDisconnectMessage', { name: c.providerName }),
                    confirmLabel: t('billingCommerce.disconnect'),
                    tone: 'danger',
                  }))) return;
                  await apiFetch(`/pos/connections/${c.id}`, { method: 'DELETE' });
                  qc.invalidateQueries({ queryKey: ['pos-connections'] });
                }}
              />
            ))}
          </div>
        ) : (
          <p className="text-[13px] leading-[19px] text-slate-600">
            {t('billingCommerce.noPosConnected')}
          </p>
        )}
      </EditorSection>

      {/* Provider catalog */}
      <EditorSection id="pos-providers" title={t('billingCommerce.availablePosProviders')}>
        {providers.isLoading ? (
          <div className="flex justify-center py-8"><Loader2 className="w-5 h-5 animate-spin text-slate-400" /></div>
        ) : (
          <div className="space-y-6">
            {Object.entries(grouped).map(([scope, list]) => (
              <div key={scope}>
                <h3 className="text-[12px] font-bold text-slate-400 uppercase tracking-widest mb-2">
                  {SCOPE_KEYS.has(scope) ? `${SCOPE_EMOJI[scope]} ${t(`billingCommerce.posScopes.${scope}`)}` : scope}
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {list.map((p) => (
                    <ProviderTile
                      key={p.id}
                      provider={p}
                      connected={connections.data?.some((c) => c.providerId === p.id)}
                      onConnect={() => setConnectModalProvider(p)}
                      singleLocation={singleLocation}
                    />
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </EditorSection>

        </>
      ) : (
        <>
      {/* Provider catalog */}
      <EditorSection id="pos-providers" title={t('billingCommerce.availablePosProviders')}>
        {providers.isLoading ? (
          <div className="flex justify-center py-8"><Loader2 className="w-5 h-5 animate-spin text-slate-400" /></div>
        ) : (
          <div className="space-y-6">
            {Object.entries(grouped).map(([scope, list]) => (
              <div key={scope}>
                <h3 className="text-[12px] font-bold text-slate-400 uppercase tracking-widest mb-2">
                  {SCOPE_KEYS.has(scope) ? `${SCOPE_EMOJI[scope]} ${t(`billingCommerce.posScopes.${scope}`)}` : scope}
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {list.map((p) => (
                    <ProviderTile
                      key={p.id}
                      provider={p}
                      connected={connections.data?.some((c) => c.providerId === p.id)}
                      onConnect={() => setConnectModalProvider(p)}
                      singleLocation={singleLocation}
                    />
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </EditorSection>

      {/* Connections */}
      <EditorSection id="pos-connections" title={t('billingCommerce.yourConnections')}>
        {connections.isLoading ? (
          <div className="flex justify-center py-8"><Loader2 className="w-5 h-5 animate-spin text-slate-400" /></div>
        ) : connections.data && connections.data.length > 0 ? (
          <div className="divide-y divide-slate-200">
            {connections.data.map((c) => (
              <ConnectionRow
                key={c.id}
                connection={c}
                onSync={async () => {
                  const r: any = await apiFetch(`/pos/connections/${c.id}/sync`, { method: 'POST' });
                  if (r?.message) await appAlert({ title: t('billingCommerce.posSync'), message: r.message, tone: 'info' });
                  qc.invalidateQueries({ queryKey: ['pos-connections'] });
                }}
                onDisconnect={async () => {
                  if (!(await appConfirm({
                    title: t('billingCommerce.disconnectPosProvider'),
                    message: t('billingCommerce.posDisconnectMessage', { name: c.providerName }),
                    confirmLabel: t('billingCommerce.disconnect'),
                    tone: 'danger',
                  }))) return;
                  await apiFetch(`/pos/connections/${c.id}`, { method: 'DELETE' });
                  qc.invalidateQueries({ queryKey: ['pos-connections'] });
                }}
              />
            ))}
          </div>
        ) : (
          <p className="text-[13px] leading-[19px] text-slate-600">
            {t('billingCommerce.noPosConnected')}
          </p>
        )}
      </EditorSection>

        </>
      )}

      {/* 2026-06-02: catalog sync is LIVE for self-serve providers. */}
      <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 flex items-start gap-3 text-emerald-900">
        <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
        <div className="text-xs leading-relaxed">
          <strong className="font-bold">{t('billingCommerce.catalogSyncIsLive')}</strong> {t('billingCommerce.catalogSyncLiveDetail')}
          {/* An account with one location is not told how chains map stores. */}
          {!singleLocation && (
            <>
              {' '}<strong>{t('billingCommerce.multiLocationChains')}</strong>{' '}
              {t('billingCommerce.onceConnectedMapStore')} <em>{t('billingCommerce.storesLabel')}</em> {t('billingCommerce.posDrivesPricesDetail')}
            </>
          )}
        </div>
      </div>

      {connectModalProvider && (
        <ConnectModal
          provider={connectModalProvider}
          onClose={() => setConnectModalProvider(null)}
          onConnected={() => {
            qc.invalidateQueries({ queryKey: ['pos-connections'] });
            setConnectModalProvider(null);
          }}
        />
      )}
    </div>
    </SettingsPageFrame>
  );
}

function ConnectionRow({ connection, onSync, onDisconnect }: { connection: PosConnection; onSync: () => void; onDisconnect: () => void }) {
  const t = useTranslations();
  const statusKind: SettingsStatusKind =
    connection.status === 'ACTIVE' ? 'connected' :
    connection.status === 'PENDING' ? 'attention' :
    'blocked';
  const lastSync = connection.lastSyncedAt
    ? new Date(connection.lastSyncedAt).toLocaleString()
    : t('billingCommerce.never');
  return (
    <div className="py-3 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-center gap-3">
        <div className="w-10 h-10 rounded-lg bg-gradient-to-br from-amber-500 to-orange-500 flex items-center justify-center text-white font-bold text-lg flex-shrink-0">
          {connection.providerName.charAt(0)}
        </div>
        <div className="flex-1 min-w-0 basis-[55%]">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-bold text-slate-800">{connection.providerName}</span>
            <StatusPill kind={statusKind} label={t('billingCommerce.posStatusLabel', { status: connection.status })} />
          </div>
          <div className="text-xs text-slate-500 mt-0.5">
            {t('billingCommerce.itemsLastSynced', { count: connection.itemCount, lastSync })}
            {connection.statusReason && <span className="ml-2 text-rose-600">· {connection.statusReason}</span>}
          </div>
        </div>
        <Button onClick={onSync} data-testid="pos-sync-now">
          <RefreshCw className="w-4 h-4" aria-hidden /> {t('billingCommerce.syncNow')}
        </Button>
        <button type="button" onClick={onDisconnect} data-testid="pos-disconnect" aria-label={t('billingCommerce.disconnectNamed', { name: connection.providerName })} title={t('billingCommerce.disconnect')} className="shrink-0 ml-2 md:ml-0 grid place-items-center w-11 h-11 md:w-8 md:h-8 rounded-lg text-slate-400 hover:bg-rose-50 hover:text-rose-600">
          <Trash2 className="w-4 h-4" />
        </button>
      </div>
      {connection.status === 'ACTIVE' && (
        <div className="pt-3">
          <StoreMappingPanel connectionId={connection.id} providerName={connection.providerName} />
        </div>
      )}
    </div>
  );
}

/**
 * Multi-location store→location mapping (2026-06-02). Lists the POS stores
 * synced under this connection (Square locations, etc.) and lets the operator
 * map each to one of their locations. Mapping a store is what lets the POS
 * drive THAT store's per-location pricing — the bridge writes per-location
 * overrides only for mapped stores. Renders nothing for single-location
 * connections (no synced POS locations).
 */
interface PosStore { id: string; externalId: string; name: string; address?: string | null; locationTenantId?: string | null; isActive?: boolean }
function StoreMappingPanel({ connectionId, providerName }: { connectionId: string; providerName: string }) {
  const t = useTranslations();
  const qc = useQueryClient();
  const locations = useQuery({
    queryKey: ['pos-locations', connectionId],
    queryFn: () => apiFetch<PosStore[]>(`/pos/connections/${connectionId}/locations`),
  });
  const children = useQuery({
    queryKey: ['tenant-children-for-pos'],
    queryFn: () =>
      apiFetch<{ districtId: string; children: { id: string; name: string }[] }>('/tenants/children')
        .catch(() => ({ districtId: '', children: [] as { id: string; name: string }[] })),
  });
  const mapStore = useMutation({
    mutationFn: ({ locationId, locationTenantId }: { locationId: string; locationTenantId: string | null }) =>
      apiFetch(`/pos/connections/${connectionId}/locations/${locationId}`, {
        method: 'PUT',
        body: JSON.stringify({ locationTenantId }),
      }),
    onSettled: () => qc.invalidateQueries({ queryKey: ['pos-locations', connectionId] }),
  });

  const stores = locations.data || [];
  if (locations.isLoading || stores.length === 0) return null;
  const kids = children.data?.children || [];
  const mapped = stores.filter((s) => s.locationTenantId).length;

  return (
    <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
      <div className="text-xs font-bold text-slate-600 mb-2">
        {t('billingCommerce.storesMappedCount', { total: stores.length, mapped })}
        <span className="font-normal text-slate-400">{t('billingCommerce.mapStoreHint')}</span>
      </div>
      <div className="space-y-1.5">
        {stores.map((s) => (
          <div key={s.id} className="flex flex-wrap items-center gap-2 text-xs">
            <span className="flex-1 min-w-0 truncate font-medium text-slate-700">
              {s.name}
              {s.address ? <span className="text-slate-400"> · {s.address}</span> : null}
            </span>
            <select
              aria-label={t('billingCommerce.storeLocationFor', { store: s.name })}
              value={s.locationTenantId || ''}
              onChange={(e) => mapStore.mutate({ locationId: s.id, locationTenantId: e.target.value || null })}
              className={cn(settingsControlClass, 'max-w-[13rem]')}
            >
              <option value="">{t('billingCommerce.notMapped')}</option>
              {children.data?.districtId && <option value={children.data.districtId}>{t('billingCommerce.toast.mainAccount')}</option>}
              {kids.map((k) => <option key={k.id} value={k.id}>{k.name}</option>)}
            </select>
          </div>
        ))}
      </div>
      {mapped < stores.length && <p className="mt-2 text-[12px] text-amber-700">{t('billingCommerce.mapEveryStoreNamed', { provider: providerName })}</p>}
      {mapStore.isError && <p className="mt-2 text-[12px] text-rose-700">{mapStore.error instanceof Error ? mapStore.error.message : t('billingCommerce.toast.mapFailed')}</p>}
    </div>
  );
}

function ProviderTile({ provider, connected, onConnect, singleLocation }: { provider: PosProvider; connected?: boolean; onConnect: () => void; singleLocation?: boolean }) {
  const t = useTranslations();
  const caps = provider.capabilities;
  const isClosed = provider.integrationTier === 'CLOSED';
  // A partner provider that really connects (Toast) looks like every other one.
  const isPartner = provider.integrationTier === 'PARTNER' && !posProviderConnectable(provider);
  return (
    <button
      onClick={isClosed ? () => provider.docsUrl && window.open(provider.docsUrl, '_blank') : onConnect}
      disabled={connected}
      className={`text-left p-4 rounded-xl border-2 transition-all ${
        connected ? 'bg-emerald-50 border-emerald-200 cursor-default'
                  : isClosed ? 'bg-slate-50 border-slate-200 opacity-75'
                  : isPartner ? 'bg-amber-50/30 border-amber-200 hover:border-amber-400 hover:shadow-md'
                  : 'bg-white border-slate-200 hover:border-amber-300 hover:shadow-md'
      }`}
    >
      <div className="flex items-start justify-between gap-2 mb-2">
        <div className="text-2xl">{provider.iconEmoji || '🛒'}</div>
        <div className="flex items-center gap-1">
          {connected && <CheckCircle2 className="w-5 h-5 text-emerald-600" />}
          {isClosed && <span className="text-[12px] font-bold px-1.5 py-0.5 rounded bg-slate-200 text-slate-600 uppercase tracking-wider">{t('billingCommerce.infoOnly')}</span>}
          {isPartner && provider.id !== 'toast' && <span className="text-[12px] font-bold px-1.5 py-0.5 rounded bg-amber-100 text-amber-700 uppercase tracking-wider">{t('billingCommerce.partnership')}</span>}
          {provider.integrationTier === 'DIRECT' && !connected && (
            provider.oauthConfigured === false ? (
              <span className="text-[12px] font-bold px-1.5 py-0.5 rounded bg-slate-200 text-slate-600 uppercase tracking-wider">{t('billingCommerce.oauthNotSetUp')}</span>
            ) : provider.oauthSandbox ? (
              <span className="text-[12px] font-bold px-1.5 py-0.5 rounded bg-amber-100 text-amber-700 uppercase tracking-wider">{t('billingCommerce.oauthTestMode')}</span>
            ) : (
              <span className="text-[12px] font-bold px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-700 uppercase tracking-wider">{t('billingCommerce.selfServe')}</span>
            )
          )}
        </div>
      </div>
      <div className="font-bold text-slate-800 text-sm">{provider.name}</div>
      <div className="text-[12px] text-slate-500 mt-1 leading-snug line-clamp-2">
        {t.has(`settings.cc.integrations.blurbs.${provider.id}`) ? t(`settings.cc.integrations.blurbs.${provider.id}`) : provider.blurb}
      </div>
      <div className="flex items-center gap-1.5 mt-2 flex-wrap">
        {t.has(`billingCommerce.posHow.${provider.id}`) ? (
          <span className="text-[12px] font-bold px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">{t(`billingCommerce.posHow.${provider.id}`)}</span>
        ) : provider.pricingNote ? (
          <span className="text-[12px] font-bold px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">{provider.pricingNote}</span>
        ) : null}
        {caps.realtimeUpdates && (
          <span className="text-[12px] font-bold px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-700">{t('billingCommerce.realtimeBadge')}</span>
        )}
        {caps.locationsSync && !singleLocation && (
          <span className="text-[12px] font-bold px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-700">{t('billingCommerce.multiLoc')}</span>
        )}
      </div>
    </button>
  );
}

function ConnectModal({ provider, onClose, onConnected }: { provider: PosProvider; onClose: () => void; onConnected: () => void }) {
  const t = useTranslations();
  useOverlayLock(); // hide mobile tab bar so the modal footer clears it
  const [credentials, setCredentials] = useState<Record<string, string>>({});
  const [displayName, setDisplayName] = useState('');
  const [toastLocations, setToastLocations] = useState('');
  const [discoveredStores, setDiscoveredStores] = useState<Array<{ guid: string; name: string }> | null>(null);
  const [selectedStores, setSelectedStores] = useState<string[]>([]);
  const [manualToastStores, setManualToastStores] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  // Custom webhook: the server-generated secret, shown once after create.
  const [issuedSecret, setIssuedSecret] = useState<string | null>(null);
  // Once a secret has been issued the connection exists; any dismissal must
  // refresh the list rather than look like a cancel.
  const close = issuedSecret ? onConnected : onClose;

  const submit = async () => {
    setSubmitting(true); setErr(null);
    try {
      let stores = discoveredStores?.filter((store) => selectedStores.includes(store.guid)) || [];
      if (provider.id === 'toast' && !manualToastStores && discoveredStores === null) {
        const result = await apiFetch<{ restaurants: Array<{ guid: string; name: string }>; manualRequired: boolean }>('/pos/toast/discover-stores', {
          method: 'POST',
          body: JSON.stringify({ credentials: { ...credentials, apiBaseUrl: credentials.apiBaseUrl || 'https://ws-api.toasttab.com' } }),
        });
        if (result.manualRequired || !result.restaurants.length) {
          setManualToastStores(true);
          setErr(t('billingCommerce.toast.noDiscovery'));
          return;
        }
        setDiscoveredStores(result.restaurants);
        if (result.restaurants.length > 1) {
          setSelectedStores([]);
          return;
        }
        stores = result.restaurants;
        setSelectedStores([stores[0].guid]);
      }
      if (provider.id === 'toast' && !manualToastStores && discoveredStores && !stores.length) {
        setErr(t('billingCommerce.toast.pickStore'));
        return;
      }
      const toastCredentials = provider.id === 'toast' ? {
        ...credentials,
        apiBaseUrl: credentials.apiBaseUrl || 'https://ws-api.toasttab.com',
        restaurants: manualToastStores ? toastLocations.split('\n').map((line) => line.trim()).filter(Boolean).map((line) => {
          const [name, guid] = line.split('|').map((part) => part.trim());
          return { name, guid };
        }) : stores,
      } : credentials;
      const created = await apiFetch<{ id: string; webhookSecret?: string }>('/pos/connections', {
        method: 'POST',
        body: JSON.stringify({ providerId: provider.id, displayName: displayName || undefined, credentials: toastCredentials }),
      });
      if (provider.id === 'toast') {
        try {
          const synced = await apiFetch<{ status: string; message: string }>(`/pos/connections/${created.id}/sync`, { method: 'POST' });
          if (synced.status !== 'ok') await appAlert({ title: t('billingCommerce.toast.needsAttention'), message: synced.message, tone: 'info' });
        } catch (syncError) {
          await appAlert({ title: t('billingCommerce.toast.needsAttention'), message: syncError instanceof Error ? syncError.message : String(syncError), tone: 'info' });
        }
      }
      if (created.webhookSecret) {
        setIssuedSecret(created.webhookSecret);
        return;
      }
      onConnected();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    // Backdrop — mouse-only convenience; the X icon button and Close/Cancel
    // button below are the keyboard/AT-accessible dismissal paths.
    // a11y wave (2026-08-24).
    // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions
    <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4" onClick={close}>
      {/* eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions */}
      <div className="bg-white rounded-2xl shadow-2xl max-w-lg w-full max-h-[85dvh] overflow-y-auto p-6 space-y-4" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between">
          <div className="flex items-center gap-3">
            <div className="text-4xl">{provider.iconEmoji || '🛒'}</div>
            <div>
              <h2 className="text-lg font-bold text-slate-800">{t('billingCommerce.connectProvider', { name: provider.name })}</h2>
              <p className="text-xs text-slate-500">{t.has(`settings.cc.integrations.blurbs.${provider.id}`) ? t(`settings.cc.integrations.blurbs.${provider.id}`) : provider.blurb}</p>
            </div>
          </div>
          <button onClick={close} className="text-slate-400 hover:text-slate-600"><X className="w-5 h-5" /></button>
        </div>

        {issuedSecret ? (
          <WebhookSecretReveal secret={issuedSecret} onDone={onConnected} />
        ) : (
        <>

        {provider.docsUrl && (
          <a href={provider.docsUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs text-amber-600 hover:underline">
            <ExternalLink className="w-3 h-3" /> {t('billingCommerce.providerDocumentation')}
          </a>
        )}

        <div className="space-y-3">
          {/* PARTNER-tier providers without a live sync handler show an honest
              "on the roadmap" panel instead of a credential form that
              saves a PENDING row which can never sync. Mirrors the
              streaming page's PARTNER treatment. DIRECT providers
              (Square OAuth + Custom Webhook) keep their real forms. */}
          {provider.integrationTier === 'PARTNER' && provider.id !== 'toast' ? (
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-xs text-amber-800 space-y-2">
              <p className="font-bold flex items-center gap-1.5">
                <ShieldAlert className="w-4 h-4" /> {t('billingCommerce.connectorInDevelopment', { name: provider.name })}
              </p>
              <p>
                {provider.tierReason ||
                  t('billingCommerce.requiresPartnerIntegration', { name: provider.name })}
              </p>
              <p className="text-amber-700">
                {t('billingCommerce.wantThisPrioritized')}{' '}
                <a href="mailto:sales@venue-os.app" className="font-bold underline">sales@venue-os.app</a>{' '}
                {t('billingCommerce.fastTrackIt')}{' '}
                <strong>Custom Webhook</strong> {t('billingCommerce.webhookWorksToday')}
              </p>
            </div>
          ) : (
          <>
          <Field words label={t('billingCommerce.displayNameOptional')} placeholder={provider.name} value={displayName} onChange={setDisplayName} />

          {provider.id === 'toast' && (
            <>
              <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                {t('billingCommerce.toast.intro')}
              </p>
              <Field label={t('billingCommerce.toast.clientId')} value={credentials.clientId || ''} onChange={(v) => { setCredentials({ ...credentials, clientId: v }); setDiscoveredStores(null); }} />
              <Field label={t('billingCommerce.toast.clientSecret')} type="password" value={credentials.clientSecret || ''} onChange={(v) => { setCredentials({ ...credentials, clientSecret: v }); setDiscoveredStores(null); }} />
              <details className="text-xs text-slate-600"><summary className="cursor-pointer">{t('billingCommerce.toast.advancedEndpoint')}</summary>
                <div className="mt-2"><Field label={t('billingCommerce.toast.endpoint')} placeholder="https://ws-api.toasttab.com" value={credentials.apiBaseUrl || ''} onChange={(v) => { setCredentials({ ...credentials, apiBaseUrl: v }); setDiscoveredStores(null); }} /></div>
              </details>
              {discoveredStores && !manualToastStores && (
                <fieldset className="rounded-lg border border-slate-200 p-3 space-y-2">
                  <legend className="text-xs font-bold text-slate-700">{t('billingCommerce.toast.chooseStores')}</legend>
                  {discoveredStores.map((store) => <label key={store.guid} className="flex items-center gap-2 text-sm text-slate-700">
                    <input type="checkbox" checked={selectedStores.includes(store.guid)} onChange={(e) => setSelectedStores((current) => e.target.checked ? [...current, store.guid] : current.filter((guid) => guid !== store.guid))} />
                    {store.name}
                  </label>)}
                </fieldset>
              )}
              {manualToastStores && <label className="block">
                <span className="text-xs font-bold text-slate-600">{t('billingCommerce.toast.manualLabel')}</span>
                <textarea spellCheck={false} className={cn(settingsControlClass, 'mt-1 py-2')} placeholder={t('billingCommerce.toast.manualPlaceholder')} value={toastLocations} onChange={(e) => setToastLocations(e.target.value)} />
                <span className="text-[12px] text-slate-500">{t('billingCommerce.toast.manualHint')}</span>
              </label>}
            </>
          )}

          {provider.auth === 'apiKey' && (
            <>
              <Field label={t('billingCommerce.apiKey')} placeholder="..." value={credentials.apiKey || ''} onChange={(v) => setCredentials({ ...credentials, apiKey: v })} />
              <Field label={t('billingCommerce.accountIdOptional')} placeholder="..." value={credentials.accountId || ''} onChange={(v) => setCredentials({ ...credentials, accountId: v })} />
            </>
          )}
          {provider.auth === 'partnerKey' && (
            <Field label={t('billingCommerce.partnerKey')} placeholder="..." value={credentials.partnerKey || ''} onChange={(v) => setCredentials({ ...credentials, partnerKey: v })} />
          )}
          {provider.auth === 'webhook' && (
            <>
              <p className="text-xs text-slate-600">
                <span className="font-bold text-slate-700">{t('billingCommerce.webhookSecret')}:</span> {t('billingCommerce.webhookSecretGenerated')}
              </p>
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-[12px] text-slate-600 space-y-2">
                <p>
                  {t('billingCommerce.webhookAfterConnecting')} <code className="font-mono">POST</code> {t('billingCommerce.webhookYourCatalogTo')}{' '}
                  <code className="font-mono break-all">/api/v1/pos/webhook/{provider.id}</code> {t('billingCommerce.webhookWithThisSecret')} <code className="font-mono">X-Webhook-Secret</code> {t('billingCommerce.webhookHeaderRepost')} <code className="font-mono">id</code>{' '}
                  {t('billingCommerce.webhookUpdatedInPlace')}
                </p>
                <p className="font-bold text-slate-700">{t('billingCommerce.bodyApplicationJson')}</p>
                <pre className="bg-white border border-slate-200 rounded-md p-2 overflow-x-auto text-[12px] leading-relaxed text-slate-700">{`{
  "items": [
    {
      "id": "burger-01",
      "name": "Classic Burger",
      "priceCents": 799,
      "description": "1/4 lb, lettuce, tomato",
      "category": "Burgers",
      "available": true,
      "imageUrl": "https://...",
      "salePriceCents": 599,
      "badges": ["GF"]
    }
  ]
}`}</pre>
                <p className="text-slate-500">
                  {t('billingCommerce.webhookRequiredPerItem')} <code className="font-mono">id</code> {t('billingCommerce.webhookOr')}{' '}
                  <code className="font-mono">externalId</code>{t('billingCommerce.webhookAnd')} <code className="font-mono">name</code>{t('billingCommerce.webhookPriceCents')}<code className="font-mono">priceCents</code>{t('billingCommerce.webhookOrDollar')}<code className="font-mono">price</code>{t('billingCommerce.webhookEg')} <code className="font-mono">7.99</code>{t('billingCommerce.webhookEverythingOptional')} <code className="font-mono">available</code> {t('billingCommerce.webhookItemShows')} <code className="font-mono">{`{ ok: true, upserted, skipped }`}</code>.
                </p>
              </div>
            </>
          )}
          {provider.auth === 'oauth2' && provider.integrationTier === 'DIRECT' && (
            <OAuthConnectPanel provider={provider} onStart={onClose} />
          )}
          </>
          )}
        </div>

        {err && (
          <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700 flex items-start gap-2">
            <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" /> {err}
          </div>
        )}

        <div className="flex gap-2 justify-end pt-2">
          <button onClick={onClose} className={settingsButtonClass('secondary')}>{provider.integrationTier === 'PARTNER' && provider.id !== 'toast' ? t('billingCommerce.close') : t('billingCommerce.cancel')}</button>
          {/* No Connect for PARTNER (no handler — would save a dead row)
              or oauth2 (uses its own redirect button). */}
          {provider.auth !== 'oauth2' && (provider.integrationTier !== 'PARTNER' || provider.id === 'toast') && (
            <button
              onClick={submit}
              disabled={submitting}
              className={settingsButtonClass('primary')}
            >
              {submitting && <Loader2 className="w-3 h-3 animate-spin" />}
              {provider.id === 'toast' && !manualToastStores && !discoveredStores ? t('billingCommerce.toast.findAndConnect') : t('billingCommerce.connect')}
            </button>
          )}
        </div>
        </>
        )}
      </div>
    </div>
  );
}

/**
 * Generic OAuth connect button for any DIRECT-tier OAuth POS provider
 * (Square / Clover / Lightspeed / Shopify). Fetches the authorize URL from
 * `/pos/oauth/{id}/authorize` (which mints CSRF state server-side + resolves
 * the right connector) then redirects the operator to the provider. After
 * approval the provider redirects back to `/api/v1/pos/oauth/{id}/callback`,
 * which lands on `/connect/{id}/done?status=...`.
 *
 * Shopify needs the shop domain BEFORE the redirect (its authorize URL is
 * per-shop), so for that provider we collect it here and pass `?shop=`.
 */
function OAuthConnectPanel({ provider, onStart }: { provider: { id: string; name: string; oauthConfigured?: boolean; oauthSandbox?: boolean }; onStart: () => void }) {
  const t = useTranslations();
  const needsShop = provider.id === 'shopify-pos';
  const [shop, setShop] = useState('');
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const start = async () => {
    setLoading(true); setErr(null);
    try {
      const qs = needsShop ? `?shop=${encodeURIComponent(shop.trim())}` : '';
      const r = await apiFetch<{ url: string }>(`/pos/oauth/${provider.id}/authorize${qs}`);
      onStart();
      window.location.href = r.url;
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
      setLoading(false);
    }
  };
  // This deploy cannot complete the sign-in: say so instead of offering a
  // button that would end in an error (GET /pos/providers `oauthConfigured`).
  if (provider.oauthConfigured === false) {
    return (
      <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700 space-y-2" data-testid="pos-oauth-not-set-up">
        <p className="font-bold">{t('billingCommerce.connectWithProvider', { name: provider.name })}</p>
        <p>{t('billingCommerce.oauthNotSetUpBody', { name: provider.name })}</p>
      </div>
    );
  }
  return (
    <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800 space-y-2">
      <p className="font-bold">{t('billingCommerce.connectWithProvider', { name: provider.name })}</p>
      {provider.oauthSandbox && (
        <p className="rounded border border-amber-200 bg-amber-50 px-2 py-1 text-amber-800" data-testid="pos-oauth-test-mode">
          {t('billingCommerce.oauthTestModeBody', { name: provider.name })}
        </p>
      )}
      <p>{t('billingCommerce.redirectedToAuthorize', { name: provider.name })}</p>
      {needsShop && (
        <label className="block">
          <span className="font-bold">{t('billingCommerce.yourStoreDomain')}</span>
          <input
            type="text"
            value={shop}
            onChange={(e) => setShop(e.target.value)}
            placeholder="your-store.myshopify.com"
            className={cn(settingsControlClass, 'mt-1')}
          />
        </label>
      )}
      <button
        onClick={start}
        disabled={loading || (needsShop && !shop.trim())}
        className={settingsButtonClass('primary')}
      >
        {loading ? <Loader2 className="w-3 h-3 animate-spin" /> : <ExternalLink className="w-3 h-3" />}
        {t('billingCommerce.signInWith', { name: provider.name })}
      </button>
      {err && <p className="text-rose-700 text-[12px]">{err}</p>}
    </div>
  );
}

// Every Field here holds a key, ID, secret or URL — except the display name,
// which passes `words` so the dashboard's spell-check default applies to it.
function Field({ label, value, onChange, placeholder, type = 'text', words = false }: { label: string; value: string; onChange: (v: string) => void; placeholder?: string; type?: string; words?: boolean }) {
  return (
    <label className="block">
      <span className="text-xs font-bold text-slate-600">{label}</span>
      <input
        spellCheck={words ? undefined : false}
        type={type}
        value={value}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
        className={cn(settingsControlClass, 'mt-1')}
      />
    </label>
  );
}
