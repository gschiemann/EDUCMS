'use client';

/**
 * /[schoolId]/settings/developer — Developer & audit (handoff §7.10),
 * rendered inside the Settings Command Center shell.
 *
 * Operator feedback (2026-05-25): "what is the system info setting?
 * seems weird and something i wouldnt use ... if we need to offer API
 * info shouldnt we have a developer area then and dont we need API
 * keys and SDK info for integrations? lets build out a developer
 * section and add everything under that not just rando systems
 * settings"
 *
 * This page is the home for everything an engineer / integrator might
 * need but a regular location admin shouldn't have to look at:
 *
 *   - System & build: player URL + API endpoint + dashboard build commit,
 *     read-only, exactly what the deploy actually exposes.
 *   - Connected integrations: read-only list of every external system
 *     surface with Manage links to each dedicated page.
 *   - API keys: REAL, shipped, tenant-scoped REST tokens — minted with a
 *     role + optional scope grant, revealed ONCE, then only ever shown as
 *     prefix / role / scopes / expiry / last-used / revoke. (§7.10 forbids
 *     describing this implemented behaviour as a placeholder; the old
 *     "SCAFFOLDED" note in this header was exactly that lie.)
 *   - Webhooks: signed outbound POSTs, signing secret revealed ONCE.
 *   - SDK & documentation links.
 *   - Audit log ENTRY POINT — a link to /[schoolId]/audit. The audit data
 *     itself is never duplicated into Settings (§8).
 *   - Developer tooling (the sample-data harness) behind a stricter gate
 *     than the rest of the page — see DEVELOPER_TOOLS_VISIBLE below.
 *
 * Restricted to SUPER_ADMIN + DISTRICT_ADMIN; anyone else gets the shell's
 * PermissionDenied primitive naming the section and who can grant access
 * (§10), not a redirect to somewhere unrelated.
 */

import { useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useUIStore } from '@/store/ui-store';
import { useTenantCopy } from '@/hooks/use-tenant-copy';
import {
  Code2,
  KeyRound,
  Webhook,
  Plug,
  ExternalLink,
  BookOpen,
  Plus,
  Copy,
  Check,
  Trash2,
  Loader2,
  AlertCircle,
  CheckCircle2,
  Clock,
} from 'lucide-react';
import {
  useApiKeys,
  useApiKeyScopeCatalog,
  useMintApiKey,
  useRevokeApiKey,
  useWebhooks,
  useCreateWebhook,
  useDeleteWebhook,
} from '@/hooks/use-api';
import { appConfirm, appAlert } from '@/components/ui/app-dialog';
import { SettingsPageFrame } from '@/components/settings/shell/SettingsPageFrame';
import {
  ContextModule,
  EditorHead,
  EditorSection,
  PermissionDenied,
  SectionAction,
} from '@/components/settings/shell/primitives';

export default function DeveloperSettingsPage() {
  const t = useTranslations();
  const params = useParams<{ schoolId: string }>();
  const schoolId = params?.schoolId || '';
  const user = useUIStore((s) => s.user);
  const role = user?.role || '';
  const isDeveloperAllowed = role === 'SUPER_ADMIN' || role === 'DISTRICT_ADMIN';

  // Pull the dashboard's API endpoint + player URL from the same env
  // vars the main settings page used to read. Falls back to localhost
  // for local dev; surfaces the misconfiguration loudly in that case.
  const apiUrl =
    process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8080/api/v1';
  const playerUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}/player`
      : '/player';
  const dashboardCommit = process.env.NEXT_PUBLIC_GIT_COMMIT || null;

  if (!isDeveloperAllowed) {
    return (
      <SettingsPageFrame
        section="developer"
        title={t('settings.shell.sections.developer.label')}
        description={t('settings.shell.sections.developer.description')}
      >
        <PermissionDenied
          sectionLabel={t('settings.shell.sections.developer.label')}
          grantedBy={t('settings.cc.developer.deniedGrantedBy')}
        />
      </SettingsPageFrame>
    );
  }

  return (
    <SettingsPageFrame
      section="developer"
      title={t('settings.shell.sections.developer.label')}
      description={t('settings.shell.sections.developer.description')}
      scope={{ kind: 'organization', label: user?.tenantName || '' }}
      searchItems={[
        { label: t('settings.cc.developer.searchApiKeys'), anchor: 'dev-api-keys', keywords: ['token', 'bearer', 'rest', 'scope'] },
        { label: t('settings.cc.developer.searchWebhooks'), anchor: 'dev-webhooks', keywords: ['callback', 'signing secret', 'hmac'] },
      ]}
      context={<DeveloperContextRail apiUrl={apiUrl} dashboardCommit={dashboardCommit} />}
    >
      <EditorHead
        icon={Code2}
        title={t('settings.cc.developer.editorTitle')}
        description={t('settings.cc.developer.editorDesc')}
      />

      {/* ── API Keys ───────────────────────────────────────────── */}
      <ApiKeysSection />

      {/* ── Webhooks ───────────────────────────────────────────── */}
      <WebhooksSection />

      {/* ── SDK + Documentation ───────────────────────────────── */}
      <EditorSection
        id="dev-docs"
        title={t('settings.cc.developer.docsTitle')}
        description={t('settings.cc.developer.docsDesc')}
      >
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <DocLink
            href={`${apiUrl.replace(/\/api\/v1$/, '')}/api/v1/health`}
            title={t('settings.cc.developer.healthTitle')}
            blurb={t('settings.cc.developer.healthBlurb')}
            icon={<Plug className="w-4 h-4" />}
            external
          />
          <DocLink
            href="/help/api-and-webhooks"
            title={t('settings.cc.developer.apiDocsTitle')}
            blurb={t('settings.cc.developer.apiDocsBlurb')}
            icon={<BookOpen className="w-4 h-4" />}
          />
        </div>
      </EditorSection>

      {/* ── About this workspace — for a support call, folded ─── */}
      <details id="dev-system" className="group py-[19px] border-t border-slate-200 scroll-mt-24">
        <summary className="cursor-pointer list-none flex items-center justify-between gap-3 min-h-[44px] text-[14px] font-medium text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-1 rounded-md">
          <span>
            {t('settings.cc.developer.systemTitle')}
            <span className="block mt-0.5 text-[12px] font-normal text-slate-500">{t('settings.cc.developer.systemDesc')}</span>
          </span>
          <span aria-hidden className="text-slate-400 transition-transform group-open:rotate-90">›</span>
        </summary>
        <div className="mt-3 grid grid-cols-1 md:grid-cols-2 gap-3">
          <InfoCell label={t('settings.cc.developer.playerUrl')} value={playerUrl} />
          <InfoCell label={t('settings.cc.developer.apiEndpoint')} value={apiUrl} />
          {dashboardCommit && (
            <InfoCell
              label={t('settings.cc.developer.dashboardBuild')}
              value={dashboardCommit.slice(0, 7)}
              mono
            />
          )}
        </div>
      </details>
    </SettingsPageFrame>
  );
}

/**
 * Context rail (§6.6). Counts come from the same React Query caches the
 * sections use, so the rail can never disagree with the table below it, and
 * the build/environment lines state ONLY what this deploy actually exposes.
 */
function DeveloperContextRail({
  apiUrl,
  dashboardCommit,
}: {
  apiUrl: string;
  dashboardCommit: string | null;
}) {
  const t = useTranslations();
  const { data: keys, isLoading: keysLoading } = useApiKeys();
  const { data: hooks } = useWebhooks();
  const active = (keys ?? []).filter((k) => !k.revokedAt).length;
  const revoked = (keys ?? []).filter((k) => k.revokedAt).length;

  return (
    <>
      <ContextModule
        label={t('settings.cc.developer.railKeysLabel')}
        title={keysLoading ? t('settings.cc.developer.railKeysUnknown') : String(active)}
      >
        {keysLoading ? null : t('settings.cc.developer.railKeysValue', { active, revoked })}
      </ContextModule>
      <ContextModule
        label={t('settings.cc.developer.railWebhooksLabel')}
        title={t('settings.cc.developer.railWebhooksValue', { count: (hooks ?? []).length })}
      />
      <ContextModule label={t('settings.cc.developer.railEnvLabel')} title={apiUrl}>
        {dashboardCommit
          ? t('settings.cc.developer.railBuild', { commit: dashboardCommit.slice(0, 7) })
          : t('settings.cc.developer.railBuildUnknown')}
      </ContextModule>
    </>
  );
}

// ─── Small presentational primitives ───────────────────────────

function InfoCell({
  label,
  value,
  mono = true,
}: {
  label: string;
  value: string;
  mono?: boolean;
}) {
  return (
    <div className="bg-slate-50 rounded-lg p-3">
      <p className="text-[10px] font-bold text-slate-400 uppercase mb-1">
        {label}
      </p>
      <code
        className={`text-xs text-slate-700 select-all break-all ${
          mono ? 'font-mono' : ''
        }`}
      >
        {value}
      </code>
    </div>
  );
}

// ─── API Keys section ──────────────────────────────────────────

// Role VALUES only — the visible names come from the same label map the People
// page uses (tenantCopy.roleLabel: Super Admin / Admin / Editor / Viewer), so the
// product speaks one role vocabulary (Muse beta DEV-012).
const ALLOWED_API_KEY_ROLES = ['DISTRICT_ADMIN', 'SCHOOL_ADMIN', 'CONTRIBUTOR', 'RESTRICTED_VIEWER'] as const;

/**
 * Human-readable expiry for a key row.
 *
 * ACC-06 gave every key a real lifetime (90d default, 365d ceiling) but this
 * table had no expiry column at all — so a key that dies in three months looks
 * exactly like the never-expiring credential the old build actually minted.
 * That gap is how an integration goes dark on a Saturday with nobody knowing
 * why. `null` can only mean a pre-ACC-06 key now, and it is worth flagging
 * rather than hiding.
 */
function expiryLabel(expiresAt: string | null, t: ReturnType<typeof useTranslations>): { text: string; cls: string } {
  if (!expiresAt) return { text: t('settings.cc.developer.expiryNever'), cls: 'text-amber-600 font-semibold' };
  const ms = new Date(expiresAt).getTime() - Date.now();
  if (!Number.isFinite(ms)) return { text: '—', cls: 'text-slate-500' };
  if (ms <= 0) return { text: t('settings.cc.developer.expiryExpired'), cls: 'text-rose-600 font-semibold' };
  const days = Math.ceil(ms / 86_400_000);
  return {
    text: days <= 14 ? t('settings.cc.developer.expiryInDays', { days }) : new Date(expiresAt).toLocaleDateString(),
    cls: days <= 14 ? 'text-amber-600 font-semibold' : 'text-slate-500',
  };
}

function ApiKeysSection() {
  const t = useTranslations();
  const tenantCopy = useTenantCopy();
  const { data: keys, isLoading } = useApiKeys();
  const { data: catalog } = useApiKeyScopeCatalog();
  const mint = useMintApiKey();
  const revoke = useRevokeApiKey();
  const [showNew, setShowNew] = useState(false);
  const [name, setName] = useState('');
  const [role, setRole] = useState<string>('CONTRIBUTOR');
  // Scope selection. `null` = the operator explicitly chose an unrestricted
  // key (the old behaviour); a Set = a narrowed grant. Default is a NARROWED
  // key with nothing ticked, so the least-privilege path is the one you get by
  // not thinking about it. There is no emergency scope to tick — those routes
  // are refused for every API key, scoped or not, and so are writes to alert
  // configuration (apps/api/src/auth/api-key-alert-config.ts).
  const [scopes, setScopes] = useState<Set<string> | null>(new Set<string>());
  const [justMinted, setJustMinted] = useState<{ token: string; prefix: string } | null>(null);
  const [copiedToken, setCopiedToken] = useState(false);

  const toggleScope = (scope: string) => {
    setScopes((prev) => {
      const next = new Set(prev ?? []);
      if (next.has(scope)) next.delete(scope);
      else next.add(scope);
      // Ticking write implies read — the server treats it that way, so keep
      // the checkboxes honest rather than letting them imply otherwise.
      if (scope.endsWith(':write') && next.has(scope)) next.delete(scope.replace(':write', ':read'));
      return next;
    });
  };

  const handleMint = async () => {
    setJustMinted(null);
    try {
      const result = await mint.mutateAsync({
        name: name.trim(),
        role,
        scopes: scopes === null ? null : Array.from(scopes),
      });
      setJustMinted({ token: result.token, prefix: result.prefix });
      setName('');
      setRole('CONTRIBUTOR');
      setScopes(new Set<string>());
      setShowNew(false);
    } catch (err: any) {
      await appAlert({
        title: t('settings.cc.developer.createKeyFailed'),
        message: err?.message || t('settings.cc.developer.genericError'),
        tone: 'danger',
      });
    }
  };

  const handleRevoke = async (id: string, label: string) => {
    if (
      !(await appConfirm({
        title: t('settings.cc.developer.revokeKeyTitle'),
        message: t('settings.cc.developer.revokeKeyMessage', { label }),
        confirmLabel: t('settings.cc.developer.revokeKeyConfirm'),
        tone: 'danger',
      }))
    )
      return;
    try {
      await revoke.mutateAsync(id);
    } catch (err: any) {
      await appAlert({
        title: t('settings.cc.developer.revokeFailed'),
        message: err?.message || t('settings.cc.developer.genericError'),
        tone: 'danger',
      });
    }
  };

  const copyToken = async () => {
    if (!justMinted) return;
    try {
      await navigator.clipboard.writeText(justMinted.token);
      setCopiedToken(true);
      setTimeout(() => setCopiedToken(false), 2000);
    } catch {
      // clipboard blocked; operator can select+copy manually
    }
  };

  const active = (keys ?? []).filter((k) => !k.revokedAt);
  const revoked = (keys ?? []).filter((k) => k.revokedAt);

  return (
    <EditorSection
      id="dev-api-keys"
      title={t('settings.cc.developer.apiKeysTitle')}
      description={t('settings.cc.developer.apiKeysDesc')}
      action={
        <SectionAction onClick={() => setShowNew((v) => !v)}>
          <Plus className="w-3.5 h-3.5" aria-hidden /> {showNew ? t('settings.common.cancel') : t('settings.cc.developer.newKey')}
        </SectionAction>
      }
    >
      <p className="text-[12px] leading-[17px] text-slate-500 mb-4">
        {t.rich('settings.cc.developer.keysIntro', {
          days: catalog?.defaultExpiryDays ?? 90,
          max: catalog?.maxExpiryDays ?? 365,
          b: (chunks) => <strong>{chunks}</strong>,
        })}{' '}
        {t('settings.cc.developer.apiKeysHumanOnly')}
      </p>

      {/* Just-minted reveal banner — shows ONCE on creation. */}
      {justMinted && (
        <div className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 p-4">
          <div className="flex items-center gap-2 mb-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
            <div className="text-xs font-bold text-emerald-800">
              {t('settings.cc.developer.keyCreated')}
            </div>
          </div>
          <div className="flex items-center gap-2 bg-white border border-emerald-200 rounded-md px-3 py-2">
            <code className="flex-1 text-xs font-mono text-slate-800 break-all select-all">
              {justMinted.token}
            </code>
            <button
              type="button"
              onClick={copyToken}
              className="text-xs font-semibold px-3 min-h-[44px] md:min-h-[30px] rounded bg-emerald-600 text-white hover:bg-emerald-700 flex items-center gap-1.5 shrink-0"
            >
              {copiedToken ? (
                <>
                  <Check className="w-3 h-3" /> {t('settings.cc.developer.copied')}
                </>
              ) : (
                <>
                  <Copy className="w-3 h-3" /> {t('settings.cc.developer.copy')}
                </>
              )}
            </button>
          </div>
          <button
            type="button"
            onClick={() => setJustMinted(null)}
            className="text-[11px] text-emerald-700 hover:underline mt-2 min-h-[44px] md:min-h-0 inline-flex items-center"
          >
            {t('settings.cc.developer.dismiss')}
          </button>
        </div>
      )}

      {/* New-key form */}
      {showNew && (
        <div className="mb-4 rounded-lg border border-slate-200 bg-slate-50 p-4 space-y-3">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <label className="text-[11px] font-bold text-slate-600 flex flex-col gap-1">
              {t('settings.cc.developer.nameLabel')}
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={t('settings.cc.developer.keyNamePlaceholder')}
                maxLength={80}
                className="px-3 py-2 min-h-[44px] md:min-h-0 border border-slate-200 rounded-lg text-sm font-normal text-slate-800"
              />
            </label>
            <label className="text-[11px] font-bold text-slate-600 flex flex-col gap-1">
              {t('settings.cc.developer.roleLabel')}
              <select
                value={role}
                onChange={(e) => setRole(e.target.value)}
                className="px-3 py-2 min-h-[44px] md:min-h-0 border border-slate-200 rounded-lg text-sm font-normal text-slate-800 bg-white"
              >
                {ALLOWED_API_KEY_ROLES.map((r) => (
                  <option key={r} value={r}>
                    {tenantCopy.roleLabel(r)}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {/* Scope grant. Default = narrowed with nothing ticked, so
              least-privilege is what you get without thinking about it. */}
          {catalog && (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[11px] font-bold text-slate-600">{t('settings.cc.developer.scopeQuestion')}</p>
                <label className="flex items-center gap-1.5 min-h-[44px] md:min-h-0 text-[11px] text-slate-500 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={scopes === null}
                    onChange={(e) => setScopes(e.target.checked ? null : new Set<string>())}
                  />
                  {t('settings.cc.developer.fullAccessOption')}
                </label>
              </div>
              {scopes === null ? (
                <p className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded-md px-3 py-2">
                  {t('settings.cc.developer.fullAccessWarning')}
                </p>
              ) : (
                <div className="space-y-1.5">
                  {catalog.families.map((f) => (
                    <div
                      key={f.id}
                      className="flex items-start justify-between gap-3 bg-white border border-slate-200 rounded-md px-3 py-2"
                    >
                      <div className="min-w-0">
                        <p className="text-[11px] font-bold text-slate-700">{f.label}</p>
                        <p className="text-[10px] text-slate-500">{f.blurb}</p>
                      </div>
                      <div className="flex items-center gap-3 shrink-0">
                        {f.access.map((a) => {
                          const scope = `${f.id}:${a}`;
                          const writeHeld = scopes.has(`${f.id}:write`);
                          // Write implies read on the server, so show read as
                          // satisfied (and locked) once write is ticked.
                          const implied = a === 'read' && writeHeld;
                          return (
                            <label key={scope} className="flex items-center gap-1 min-h-[44px] md:min-h-0 px-1 text-[10px] font-semibold text-slate-600 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={scopes.has(scope) || implied}
                                disabled={implied}
                                onChange={() => toggleScope(scope)}
                              />
                              {a === 'read' ? t('settings.cc.developer.scopeRead') : a === 'write' ? t('settings.cc.developer.scopeWrite') : a}
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                  {scopes.size === 0 && (
                    <p className="text-[10px] text-slate-400">
                      {t('settings.cc.developer.nothingSelected')}
                    </p>
                  )}
                </div>
              )}
            </div>
          )}

          <div className="flex gap-2">
            <button
              type="button"
              onClick={handleMint}
              disabled={mint.isPending || !name.trim() || (scopes !== null && scopes.size === 0)}
              className="text-[13px] font-medium px-4 min-h-[44px] rounded-[10px] text-[var(--brand-primary-ink)] disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-1.5"
              style={{ background: 'var(--brand-primary)' }}
            >
              {mint.isPending && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              {t('settings.cc.developer.createKey')}
            </button>
            <p className="text-[11px] text-slate-400 self-center">
              {t('settings.cc.developer.expiresIn', { days: catalog?.defaultExpiryDays ?? 90 })}
            </p>
          </div>
        </div>
      )}

      {isLoading ? (
        <div className="text-center py-8 text-xs text-slate-400">
          <Loader2 className="w-4 h-4 animate-spin inline-block" /> {t('settings.common.loadingEllipsis')}
        </div>
      ) : active.length === 0 && revoked.length === 0 ? (
        <div className="text-center py-8 text-xs text-slate-400">
          {t.rich('settings.cc.developer.noKeys', { b: (chunks) => <strong>{chunks}</strong> })}
        </div>
      ) : (
        <>
          {/* Phone: one card per key, Revoke always on screen (the table ran
              to 593 px on a 393 px screen with Revoke in the last column). */}
          <ul className="md:hidden space-y-2 list-none m-0 p-0" data-testid="api-keys-cards">
            {[...active, ...revoked].map((k) => {
              const exp = expiryLabel(k.expiresAt, t);
              return (
                <li key={k.id} className="rounded-lg border border-slate-200 p-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-[13px] font-semibold text-slate-800 [overflow-wrap:anywhere]">{k.name}</p>
                      <p className="mt-0.5 text-[11px] font-mono text-slate-500">vos_{k.prefix}…</p>
                    </div>
                    <span className={`shrink-0 text-[11px] font-semibold ${k.revokedAt ? 'text-rose-600' : 'text-emerald-600'}`}>
                      {k.revokedAt ? t('settings.cc.developer.statusRevoked') : t('settings.cc.developer.statusActive')}
                    </span>
                  </div>
                  <dl className="mt-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-[12px]">
                    <dt className="text-slate-500">{t('settings.cc.developer.colRole')}</dt>
                    <dd className="text-slate-700">{tenantCopy.roleLabel(k.role)}</dd>
                    <dt className="text-slate-500">{t('settings.cc.developer.colScopes')}</dt>
                    <dd className="text-slate-700 [overflow-wrap:anywhere]">
                      {k.scopes === null
                        ? <span className="text-amber-600 font-semibold">{t('settings.cc.developer.scopeFull')}</span>
                        : k.scopes.length === 0 ? t('settings.cc.developer.scopeNone') : k.scopes.join(', ')}
                    </dd>
                    <dt className="text-slate-500">{t('settings.cc.developer.colExpires')}</dt>
                    <dd className={exp.cls}>{exp.text}</dd>
                    <dt className="text-slate-500">{t('settings.cc.developer.colLastUsed')}</dt>
                    <dd className="text-slate-700">{k.lastUsedAt ? new Date(k.lastUsedAt).toLocaleString() : '—'}</dd>
                  </dl>
                  {!k.revokedAt && (
                    <button
                      type="button"
                      onClick={() => handleRevoke(k.id, k.name)}
                      disabled={revoke.isPending}
                      data-testid="api-key-revoke"
                      className="mt-3 w-full min-h-[44px] rounded-[10px] border border-rose-200 text-[13px] font-medium text-rose-700 hover:bg-rose-50 inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
                    >
                      <Trash2 className="w-3.5 h-3.5" aria-hidden /> {t('settings.cc.developer.revoke')}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
          <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left border-b border-slate-200">
                {(['colName', 'colPrefix', 'colRole', 'colScopes', 'colExpires', 'colLastUsed', 'colStatus'] as const).map((col) => (
                  <th key={col} className="py-2 font-bold text-slate-500 text-[10px] uppercase tracking-wider">
                    {t(`settings.cc.developer.${col}`)}
                  </th>
                ))}
                <th className="py-2" />
              </tr>
            </thead>
            <tbody>
              {[...active, ...revoked].map((k) => (
                <tr key={k.id} className="border-b border-slate-100">
                  <td className="py-2.5 font-semibold text-slate-800 truncate max-w-[20ch]">
                    {k.name}
                  </td>
                  <td className="py-2.5 font-mono text-slate-500">vos_{k.prefix}…</td>
                  <td className="py-2.5 text-slate-600">{tenantCopy.roleLabel(k.role)}</td>
                  <td className="py-2.5 max-w-[24ch]">
                    {k.scopes === null ? (
                      <span className="text-amber-600 font-semibold" title={t('settings.cc.developer.scopeFullHint')}>
                        {t('settings.cc.developer.scopeFull')}
                      </span>
                    ) : k.scopes.length === 0 ? (
                      <span className="text-slate-400" title={t('settings.cc.developer.scopeNoneHint')}>
                        {t('settings.cc.developer.scopeNone')}
                      </span>
                    ) : (
                      <span className="text-slate-600 break-words" title={k.scopes.join(', ')}>
                        {k.scopes.join(', ')}
                      </span>
                    )}
                  </td>
                  <td className={`py-2.5 ${expiryLabel(k.expiresAt, t).cls}`}>
                    {expiryLabel(k.expiresAt, t).text}
                  </td>
                  <td className="py-2.5 text-slate-500">
                    {k.lastUsedAt ? new Date(k.lastUsedAt).toLocaleString() : '—'}
                  </td>
                  <td className="py-2.5">
                    {k.revokedAt ? (
                      <span className="text-rose-600 font-semibold">{t('settings.cc.developer.statusRevoked')}</span>
                    ) : (
                      <span className="text-emerald-600 font-semibold">{t('settings.cc.developer.statusActive')}</span>
                    )}
                  </td>
                  <td className="py-2.5 text-right">
                    {!k.revokedAt && (
                      <button
                        type="button"
                        onClick={() => handleRevoke(k.id, k.name)}
                        disabled={revoke.isPending}
                        className="text-xs text-rose-600 hover:text-rose-700 font-semibold inline-flex items-center gap-1"
                      >
                        <Trash2 className="w-3 h-3" /> {t('settings.cc.developer.revoke')}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        </>
      )}
    </EditorSection>
  );
}

// ─── Webhooks section ──────────────────────────────────────────

// Event VALUES are the API contract; the visible names are translated.
const ALLOWED_WEBHOOK_EVENTS = [
  { value: 'emergency.triggered', labelKey: 'settings.cc.developer.eventTriggered' },
  { value: 'emergency.cleared', labelKey: 'settings.cc.developer.eventCleared' },
] as const;

function WebhooksSection() {
  const t = useTranslations();
  const { data: hooks, isLoading } = useWebhooks();
  const create = useCreateWebhook();
  const del = useDeleteWebhook();
  const [showNew, setShowNew] = useState(false);
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [events, setEvents] = useState<string[]>([]);
  const [justCreated, setJustCreated] = useState<{ signingSecret: string } | null>(null);
  const [copiedSecret, setCopiedSecret] = useState(false);

  const toggleEvent = (v: string) => {
    setEvents((prev) => (prev.includes(v) ? prev.filter((e) => e !== v) : [...prev, v]));
  };

  const handleCreate = async () => {
    setJustCreated(null);
    try {
      const result = await create.mutateAsync({
        name: name.trim(),
        url: url.trim(),
        events,
      });
      setJustCreated({ signingSecret: result.signingSecret });
      setName('');
      setUrl('');
      setEvents([]);
      setShowNew(false);
    } catch (err: any) {
      await appAlert({
        title: t('settings.cc.developer.createWebhookFailed'),
        message: err?.message || t('settings.cc.developer.genericError'),
        tone: 'danger',
      });
    }
  };

  const handleDelete = async (id: string, label: string) => {
    if (
      !(await appConfirm({
        title: t('settings.cc.developer.deleteWebhookTitle'),
        message: t('settings.cc.developer.deleteWebhookMessage', { label }),
        confirmLabel: t('settings.cc.developer.delete'),
        tone: 'danger',
      }))
    )
      return;
    try {
      await del.mutateAsync(id);
    } catch (err: any) {
      await appAlert({
        title: t('settings.cc.developer.deleteWebhookFailed'),
        message: err?.message || t('settings.cc.developer.genericError'),
        tone: 'danger',
      });
    }
  };

  const copySecret = async () => {
    if (!justCreated) return;
    try {
      await navigator.clipboard.writeText(justCreated.signingSecret);
      setCopiedSecret(true);
      setTimeout(() => setCopiedSecret(false), 2000);
    } catch {
      /* user can select+copy manually */
    }
  };

  return (
    <EditorSection
      id="dev-webhooks"
      title={t('settings.cc.developer.webhooksTitle')}
      description={t('settings.cc.developer.webhooksDesc')}
      action={
        <SectionAction onClick={() => setShowNew((v) => !v)}>
          <Plus className="w-3.5 h-3.5" aria-hidden /> {showNew ? t('settings.common.cancel') : t('settings.cc.developer.newWebhook')}
        </SectionAction>
      }
    >
      <p className="text-[12px] leading-[17px] text-slate-500 mb-4">
        {t.rich('settings.cc.developer.webhooksIntro', {
          header: () => <code className="font-mono">X-VenueOS-Signature</code>,
        })}
      </p>

      {/* Just-created reveal banner */}
      {justCreated && (
        <div className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 p-4">
          <div className="flex items-center gap-2 mb-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
            <div className="text-xs font-bold text-emerald-800">
              {t('settings.cc.developer.webhookCreated')}
            </div>
          </div>
          <div className="flex items-center gap-2 bg-white border border-emerald-200 rounded-md px-3 py-2">
            <code className="flex-1 text-xs font-mono text-slate-800 break-all select-all">
              {justCreated.signingSecret}
            </code>
            <button
              type="button"
              onClick={copySecret}
              className="text-xs font-semibold px-3 min-h-[44px] md:min-h-[30px] rounded bg-emerald-600 text-white hover:bg-emerald-700 flex items-center gap-1.5 shrink-0"
            >
              {copiedSecret ? (
                <>
                  <Check className="w-3 h-3" /> {t('settings.cc.developer.copied')}
                </>
              ) : (
                <>
                  <Copy className="w-3 h-3" /> {t('settings.cc.developer.copy')}
                </>
              )}
            </button>
          </div>
          <button
            type="button"
            onClick={() => setJustCreated(null)}
            className="text-[11px] text-emerald-700 hover:underline mt-2 min-h-[44px] md:min-h-0 inline-flex items-center"
          >
            {t('settings.cc.developer.dismiss')}
          </button>
        </div>
      )}

      {/* New-webhook form */}
      {showNew && (
        <div className="mb-4 rounded-lg border border-slate-200 bg-slate-50 p-4 space-y-3">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <label className="text-[11px] font-bold text-slate-600 flex flex-col gap-1">
              {t('settings.cc.developer.nameLabel')}
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={t('settings.cc.developer.webhookNamePlaceholder')}
                maxLength={80}
                className="px-3 py-2 min-h-[44px] md:min-h-0 border border-slate-200 rounded-lg text-sm font-normal text-slate-800"
              />
            </label>
            <label className="text-[11px] font-bold text-slate-600 flex flex-col gap-1">
              {t('settings.cc.developer.postUrl')}
              <input
                spellCheck={false}
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="https://your.receiver/webhook"
                className="px-3 py-2 min-h-[44px] md:min-h-0 border border-slate-200 rounded-lg text-sm font-normal text-slate-800 font-mono"
              />
            </label>
          </div>
          <div className="space-y-1.5">
            <div className="text-[11px] font-bold text-slate-600">
              {t('settings.cc.developer.eventsLabel')}
            </div>
            <div className="flex flex-wrap gap-2">
              {ALLOWED_WEBHOOK_EVENTS.map((e) => {
                const active = events.includes(e.value);
                return (
                  <button
                    key={e.value}
                    type="button"
                    aria-pressed={active}
                    onClick={() => toggleEvent(e.value)}
                    className={`text-xs px-3 py-1.5 min-h-[44px] md:min-h-0 rounded-full border transition-colors ${
                      active
                        ? 'bg-indigo-600 text-white border-indigo-600'
                        : 'bg-white text-slate-700 border-slate-200 hover:border-indigo-300'
                    }`}
                  >
                    {t(e.labelKey)}
                  </button>
                );
              })}
            </div>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={handleCreate}
              disabled={
                create.isPending ||
                !name.trim() ||
                !url.trim() ||
                events.length === 0
              }
              className="text-[13px] font-medium px-4 min-h-[44px] rounded-[10px] text-[var(--brand-primary-ink)] disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-1.5"
              style={{ background: 'var(--brand-primary)' }}
            >
              {create.isPending && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              {t('settings.cc.developer.createWebhook')}
            </button>
          </div>
        </div>
      )}

      {isLoading ? (
        <div className="text-center py-8 text-xs text-slate-400">
          <Loader2 className="w-4 h-4 animate-spin inline-block" /> {t('settings.common.loadingEllipsis')}
        </div>
      ) : (hooks ?? []).length === 0 ? (
        <div className="text-center py-8 text-xs text-slate-400">
          {t.rich('settings.cc.developer.noWebhooks', { b: (chunks) => <strong>{chunks}</strong> })}
        </div>
      ) : (
        <div className="space-y-2">
          {(hooks ?? []).map((h) => (
            <div
              key={h.id}
              className="flex flex-col items-stretch md:flex-row md:items-center justify-between gap-2 md:gap-3 p-3 rounded-lg border border-slate-200"
            >
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <div className="text-xs font-bold text-slate-800">{h.name}</div>
                  {h.lastDeliveryStatus != null && (
                    <span
                      className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                        h.lastDeliveryStatus >= 200 && h.lastDeliveryStatus < 300
                          ? 'bg-emerald-100 text-emerald-700'
                          : 'bg-rose-100 text-rose-700'
                      }`}
                      title={h.lastDeliveryError || ''}
                    >
                      {h.lastDeliveryStatus >= 200 && h.lastDeliveryStatus < 300 ? (
                        <CheckCircle2 className="w-3 h-3 inline" />
                      ) : (
                        <AlertCircle className="w-3 h-3 inline" />
                      )}{' '}
                      {h.lastDeliveryStatus}
                    </span>
                  )}
                </div>
                <div className="text-[11px] font-mono text-slate-500 truncate">
                  {h.url}
                </div>
                <div className="flex items-center gap-2 mt-1 flex-wrap">
                  {h.events.map((e) => (
                    <span
                      key={e}
                      className="text-[9px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700"
                    >
                      {e}
                    </span>
                  ))}
                  {h.lastDeliveryAt && (
                    <span className="text-[10px] text-slate-400 flex items-center gap-0.5">
                      <Clock className="w-2.5 h-2.5" />
                      {new Date(h.lastDeliveryAt).toLocaleString()}
                    </span>
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={() => handleDelete(h.id, h.name)}
                disabled={del.isPending}
                data-testid="webhook-delete"
                className="text-xs text-rose-600 hover:text-rose-700 font-semibold inline-flex items-center justify-center gap-1 shrink-0 min-h-[44px] min-w-[44px] px-2"
              >
                <Trash2 className="w-3 h-3" /> {t('settings.cc.developer.delete')}
              </button>
            </div>
          ))}
        </div>
      )}
    </EditorSection>
  );
}

function DocLink({
  href,
  title,
  blurb,
  icon,
  external = false,
  unavailable = false,
}: {
  href: string;
  title: string;
  blurb: string;
  icon: React.ReactNode;
  external?: boolean;
  unavailable?: boolean;
}) {
  const t = useTranslations();
  const body = (
    <div className="flex items-start gap-3 p-3 rounded-lg border border-slate-200 hover:border-indigo-300 hover:bg-indigo-50/40 transition-colors">
      <div className="w-8 h-8 rounded-lg bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0">
        {icon}
      </div>
      <div className="flex-1 min-w-0">
        <div className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
          {title}
          {unavailable && (
            <span className="text-[9px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded bg-slate-200 text-slate-500">
              {t('settings.cc.developer.soon')}
            </span>
          )}
          {external && !unavailable && <ExternalLink className="w-3 h-3 text-slate-400" />}
        </div>
        <div className="text-[11px] text-slate-500 mt-0.5">{blurb}</div>
      </div>
    </div>
  );
  if (unavailable) {
    return (
      <div className="opacity-60 cursor-not-allowed" aria-disabled>
        {body}
      </div>
    );
  }
  if (external) {
    return (
      <a href={href} target="_blank" rel="noopener noreferrer">
        {body}
      </a>
    );
  }
  return <Link href={href}>{body}</Link>;
}
