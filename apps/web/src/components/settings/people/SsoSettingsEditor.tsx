"use client";

/**
 * SSO configuration — the editor body of /[schoolId]/settings/people/sso
 * (and the preserved old URL /[schoolId]/settings/sso, §8).
 *
 * MOVED, not rewritten, from `app/[schoolId]/settings/sso/page.tsx`:
 * SAML/OIDC config, SP metadata, domain + auto-provision, the rank-limited
 * `defaultRole` picker (`tenantRoleOptions` — SUPER_ADMIN is never offered
 * from a tenant surface) and the test-configuration flow all survive
 * unchanged. The API (`@RequireRoles('SUPER_ADMIN','DISTRICT_ADMIN')` on
 * GET/POST/test) remains the authority.
 *
 * 2026-10-26 — WHY THIS PAGE COULD NOT LOAD OR SAVE FOR ~6–7 WEEKS (root
 * cause, settings audit 3.10). It was the one Settings page that did its own
 * networking: four hand-rolled `fetch()` calls that built their own
 * `Authorization` header from a storage key nothing had written since
 * SEC-010 moved the access token — so every load, save, test and domain
 * check went out as "Bearer " and 401'd. 886cd9db repointed the header at
 * the right store, but the page still bypassed the shared client, so it kept
 * missing everything else the client does: the one-shot session refresh
 * after the 1-hour token expires (a remembered admin who left the tab open
 * still got a 401 here and only here), the CSRF header on writes, network
 * retries, and the structured `err.code`. The fix is the class, not the
 * symptom: every call goes through `apiFetch`, like the People page that
 * reads the same endpoint (`useSsoSettings`), and a test pins it
 * (`SsoSettingsEditor.test.tsx` fails if a raw `fetch(` comes back).
 *
 * SAML cannot run in this build (its library was removed for CVE-2025-54419
 * and the API refuses to arm it), so a first-time admin no longer opens on
 * it: the form starts on OpenID Connect and the SAML choice is shown only
 * when this organization already HAS a stored SAML configuration (so the
 * page never hides what is saved).
 *
 * What the shell migration adds (§13.2 — access/SSO is a critical setting):
 *   - a real dirty count driving the shared Save / Discard header buttons
 *   - no optimistic success: Save awaits the server, then RE-READS the
 *     stored config before the form reports itself clean
 *   - an ErrorSummary at the top of the editor on failure, focused after
 *     submit, with every typed value preserved
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { useParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { Shield, Loader2, CheckCircle2, AlertCircle, Copy } from 'lucide-react';
import { apiFetch } from '@/lib/api-client';
import { useUIStore } from '@/store/ui-store';
import { tenantRoleOptions } from '@/lib/role-assignment';
import { useTenantCopy } from '@/hooks/use-tenant-copy';
import { useTenant } from '@/hooks/use-api';
import { SettingsPageFrame } from '@/components/settings/shell/SettingsPageFrame';
import {
  EditorHead, EditorSection, ErrorSummary, EditorSkeleton, PermissionDenied, StatusPill,
  ContextModule, ContextAction, HelpText,
} from '@/components/settings/shell/primitives';

type Provider = 'SAML' | 'OIDC';

export interface SsoConfigSafe {
  id: string;
  tenantId: string;
  provider: Provider;
  enabled: boolean;
  metadataUrl?: string | null;
  entityId?: string | null;
  acsUrl?: string | null;
  hasX509Cert?: boolean;
  oidcIssuer?: string | null;
  oidcClientId?: string | null;
  hasOidcClientSecret?: boolean;
  defaultRole: string;
  allowedEmailDomain?: string | null;
  autoProvision: boolean;
  /** V-2 (2026-10-11): the claimed domain routes sign-in only once verified. */
  domainVerification?: {
    domain: string;
    txtRecord: string | null;
    verifiedAt: string | null;
    method: 'dns' | 'manual' | null;
  } | null;
}

interface SpMeta {
  entityId: string;
  acsUrl: string;
  oidcRedirectUri: string;
}

/** Roles the SSO read endpoint accepts. Presentation mirror only. */
export const SSO_ROLES = ['SUPER_ADMIN', 'DISTRICT_ADMIN'];

/**
 * SAML sign-in cannot run in this build (library removed for CVE-2025-54419;
 * the API refuses `enabled: true` for SAML). While false, SAML is offered
 * only to show a configuration that is already stored.
 */
export const SAML_AVAILABLE = false;

/**
 * GET /tenants/:tenantSlug/sso — shared by this editor and the People
 * context rail so the summary and the form never disagree.
 */
export function useSsoSettings(tenantSlug: string, enabled: boolean) {
  return useQuery<{ config: SsoConfigSafe | null; sp: SpMeta | null }>({
    queryKey: ['sso-config', tenantSlug],
    queryFn: () => apiFetch(`/tenants/${tenantSlug}/sso`),
    enabled: enabled && !!tenantSlug,
  });
}

function CopyField({ label, value }: { label: string; value: string }) {
  const t = useTranslations();
  const [copied, setCopied] = useState(false);
  return (
    <div className="rounded-[10px] bg-slate-50 border border-slate-200 p-3">
      <p className="text-[12px] font-medium tracking-[.06em] uppercase text-slate-500 mb-1">{label}</p>
      <div className="flex items-center gap-2">
        <code className="flex-1 text-[12px] text-slate-700 select-all break-all">{value}</code>
        <button
          type="button"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(value);
              setCopied(true);
              setTimeout(() => setCopied(false), 1200);
            } catch { /* clipboard unavailable — the value is selectable */ }
          }}
          className="shrink-0 w-11 h-11 grid place-items-center rounded-[8px] text-slate-400 hover:text-slate-900 hover:bg-white"
          aria-label={`${t('settings.common.copy')} ${label}`}
        >
          {copied ? <CheckCircle2 className="w-4 h-4 text-emerald-500" aria-hidden /> : <Copy className="w-4 h-4" aria-hidden />}
        </button>
      </div>
    </div>
  );
}

function Field({ id, label, value, onChange, placeholder, type = 'text' }: {
  id: string; label: string; value: string; onChange: (v: string) => void; placeholder?: string; type?: string;
}) {
  return (
    <div>
      <label htmlFor={id} className="block text-[12px] font-medium text-slate-700 mb-1">{label}</label>
      <input
        spellCheck={false}
        id={id}
        type={type}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="w-full min-h-[44px] md:min-h-[42px] px-3 rounded-[9px] border border-slate-300 bg-white text-[13px]"
      />
    </div>
  );
}

const EMPTY_FORM = {
  // Never open on an option that cannot be turned on (owner, 2026-10-24).
  provider: (SAML_AVAILABLE ? 'SAML' : 'OIDC') as Provider,
  enabled: false,
  metadataUrl: '',
  entityId: '',
  acsUrl: '',
  x509Cert: '',
  oidcIssuer: '',
  oidcClientId: '',
  oidcClientSecret: '',
  defaultRole: 'RESTRICTED_VIEWER',
  allowedEmailDomain: '',
  autoProvision: false,
};
type Form = typeof EMPTY_FORM;

function formFromConfig(c: SsoConfigSafe | null | undefined): Form {
  if (!c) return { ...EMPTY_FORM };
  return {
    provider: c.provider,
    enabled: c.enabled,
    metadataUrl: c.metadataUrl || '',
    entityId: c.entityId || '',
    acsUrl: c.acsUrl || '',
    x509Cert: '',
    oidcIssuer: c.oidcIssuer || '',
    oidcClientId: c.oidcClientId || '',
    oidcClientSecret: '',
    defaultRole: c.defaultRole || 'RESTRICTED_VIEWER',
    allowedEmailDomain: c.allowedEmailDomain || '',
    autoProvision: c.autoProvision,
  };
}

export function SsoSettingsEditor() {
  const t = useTranslations();
  const tenantCopy = useTenantCopy();
  const { schoolId } = useParams<{ schoolId: string }>();
  const role = useUIStore((s) => s.user?.role as string | undefined);
  const { data: tenant } = useTenant();
  const tenantName = (tenant as { name?: string } | undefined)?.name ?? '';
  const allowed = !!role && SSO_ROLES.includes(role);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Which request failed: a failed READ must never be reported as a failed
  // save ("Could not save" on a page the operator has not touched yet).
  const [errorKind, setErrorKind] = useState<'load' | 'save'>('save');
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [config, setConfig] = useState<SsoConfigSafe | null>(null);
  const [sp, setSp] = useState<SpMeta | null>(null);
  const [form, setForm] = useState<Form>({ ...EMPTY_FORM });
  const [baseline, setBaseline] = useState<Form>({ ...EMPTY_FORM });
  const errorRef = useRef<HTMLDivElement>(null);

  const set = <K extends keyof Form>(key: K, value: Form[K]) =>
    setForm((f) => ({ ...f, [key]: value }));

  // Every request goes through the shared client (see the file header for
  // why this page could not load or save for weeks when it did not).
  const loadConfig = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiFetch<{ config: SsoConfigSafe | null; sp: SpMeta | null }>(`/tenants/${schoolId}/sso`);
      setSp(data?.sp ?? null);
      setConfig(data?.config ?? null);
      const next = formFromConfig(data?.config);
      setForm(next);
      setBaseline(next);
    } catch (e) {
      setErrorKind('load');
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [schoolId]);

  useEffect(() => {
    if (schoolId && allowed) loadConfig();
    else if (!allowed) setLoading(false);
  }, [schoolId, allowed, loadConfig]);

  // Dirty count drives the shared header Save button ("Save 2 changes", §6.2).
  const dirtyCount = useMemo(() => {
    let n = 0;
    (Object.keys(EMPTY_FORM) as (keyof Form)[]).forEach((k) => {
      if (form[k] !== baseline[k]) n += 1;
    });
    return n;
  }, [form, baseline]);

  const handleSave = useCallback(async () => {
    setSaving(true);
    setError(null);
    setTestResult(null);
    try {
      const body: Record<string, unknown> = {
        provider: form.provider,
        // SAML can't be armed in this build (the library was removed for
        // CVE-2025-54419 and the API forbids arming it) — never submit
        // enabled:true for SAML, which matches the disabled checkbox.
        enabled: form.provider === 'SAML' ? false : form.enabled,
        defaultRole: form.defaultRole,
        autoProvision: form.autoProvision,
        allowedEmailDomain: form.allowedEmailDomain || null,
      };
      if (form.provider === 'SAML') {
        body.metadataUrl = form.metadataUrl || null;
        body.entityId = form.entityId || null;
        body.acsUrl = form.acsUrl || null;
        if (form.x509Cert) body.x509Cert = form.x509Cert;
      } else {
        body.oidcIssuer = form.oidcIssuer || null;
        body.oidcClientId = form.oidcClientId || null;
        if (form.oidcClientSecret) body.oidcClientSecret = form.oidcClientSecret;
      }
      await apiFetch(`/tenants/${schoolId}/sso`, {
        method: 'POST',
        body: JSON.stringify(body),
      });
      // §13.2 — no optimistic success. Re-read the stored config; only the
      // values that came BACK from the server become the new baseline.
      await loadConfig();
    } catch (e) {
      setErrorKind('save');
      setError((e as Error).message);
      // Keep every typed value; move focus to the summary after a failed submit.
      setTimeout(() => errorRef.current?.focus(), 0);
      throw e;
    } finally {
      setSaving(false);
    }
  }, [form, schoolId, loadConfig]);

  const handleDiscard = useCallback(() => {
    setForm({ ...baseline });
    setError(null);
  }, [baseline]);

  // V-2 (2026-10-11) — prove the saved email domain (DNS TXT), or, for VenueOS
  // support only, record a manual verification with a reason. The server is
  // the authority; this only reports what it answered.
  const [verifying, setVerifying] = useState(false);
  const [verifyNote, setVerifyNote] = useState<{ ok: boolean; message: string } | null>(null);
  const [manualReason, setManualReason] = useState('');
  const handleVerifyDomain = async (manual: boolean) => {
    setVerifying(true);
    setVerifyNote(null);
    try {
      let data: { verified?: boolean } | null;
      try {
        data = await apiFetch<{ verified?: boolean }>(`/tenants/${schoolId}/sso/domain/verify`, {
          method: 'POST',
          body: JSON.stringify(manual ? { manual: true, reason: manualReason } : {}),
        });
      } catch (e) {
        const err = e as { code?: string; message?: string };
        setVerifyNote({
          ok: false,
          message: err?.code === 'SSO_DOMAIN_VERIFIED_ELSEWHERE'
            ? t('settings.cc.people.ssoDomainTakenElsewhere')
            : (err?.message || t('settings.cc.people.ssoSaveFailed')),
        });
        return;
      }
      setVerifyNote(data?.verified
        ? { ok: true, message: t('settings.cc.people.ssoDomainVerifiedNow') }
        : { ok: false, message: t('settings.cc.people.ssoDomainRecordNotFound') });
      if (data?.verified) await loadConfig();
    } catch (e) {
      setVerifyNote({ ok: false, message: (e as Error).message });
    } finally {
      setVerifying(false);
    }
  };

  const handleTest = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const data = await apiFetch<{ ok: boolean; message: string }>(`/tenants/${schoolId}/sso/test`, { method: 'POST' });
      setTestResult(data);
    } catch (e) {
      setTestResult({ ok: false, message: (e as Error).message });
    } finally {
      setTesting(false);
    }
  };

  const roleOptions = tenantRoleOptions(role, form.defaultRole);

  const statusKind = !config ? 'notConfigured' : config.enabled ? 'ready' : 'attention';
  const statusLabel = !config
    ? t('settings.cc.people.ssoNotConfigured')
    : config.enabled
      ? t('settings.cc.people.ssoEnabled')
      : t('settings.cc.people.ssoStored');

  const context = (
    <>
      <ContextModule label={t('settings.cc.people.railStatus')} title={statusLabel}>
        {t('settings.cc.people.ssoStatusHelp')}
      </ContextModule>
      <ContextModule label={t('settings.cc.people.railAppliesTo')} title={t('settings.cc.people.ssoAppliesTo')}>
        {t('settings.cc.people.ssoAppliesToHelp')}
        <ContextAction href={`/${schoolId}/settings/people`}>{t('settings.cc.people.backToPeople')}</ContextAction>
      </ContextModule>
    </>
  );

  return (
    <SettingsPageFrame
      section="people"
      title={t('settings.cc.people.ssoTitle')}
      description={t('settings.cc.people.ssoDescription')}
      subtitle={t('settings.cc.people.ssoBreadcrumb')}
      scope={{ kind: 'organization', label: tenantName }}
      save={allowed ? { dirty: dirtyCount, saving, onSave: handleSave, onDiscard: handleDiscard } : undefined}
      context={context}
      searchItems={[
        { label: t('settings.cc.people.ssoTitle'), keywords: ['sso', 'saml', 'oidc', 'login', 'okta'], href: `/${schoolId}/settings/people/sso` },
      ]}
    >
      {!allowed ? (
        <PermissionDenied sectionLabel={t('settings.cc.people.ssoTitle')} />
      ) : loading ? (
        <EditorSkeleton groups={3} />
      ) : (
        <>
          {error && (
            <div ref={errorRef} tabIndex={-1} className="focus:outline-none">
              <ErrorSummary title={t(errorKind === 'load' ? 'settings.cc.people.ssoLoadFailed' : 'settings.cc.people.ssoSaveFailed')} errors={[{ message: error }]} />
            </div>
          )}

          <EditorHead
            icon={Shield}
            title={t('settings.cc.people.ssoTitle')}
            description={t('settings.cc.people.ssoEditorDescription')}
            badge={<StatusPill kind={statusKind} label={statusLabel} className="ml-auto" />}
          />

          {sp && (
            <EditorSection
              id="sso-sp"
              title={t('streamingSso.spMetadata')}
              description={t('settings.cc.people.spMetadataHelp')}
            >
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {form.provider === 'SAML' ? (
                  <>
                    <CopyField label={t('streamingSso.entityIdAudience')} value={sp.entityId} />
                    <CopyField label={t('streamingSso.acsUrlLabel')} value={sp.acsUrl} />
                  </>
                ) : (
                  <CopyField label={t('streamingSso.oidcRedirectUri')} value={sp.oidcRedirectUri} />
                )}
              </div>
            </EditorSection>
          )}

          <EditorSection
            id="sso-provider"
            title={t('streamingSso.identityProvider')}
            description={config?.enabled ? t('streamingSso.ssoEnabledForTenant') : t('streamingSso.ssoNotEnabled')}
          >
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label htmlFor="sso-provider-select" className="block text-[12px] font-medium text-slate-700 mb-1">
                  {t('streamingSso.providerType')}
                </label>
                <select
                  id="sso-provider-select"
                  value={form.provider}
                  onChange={(e) => set('provider', e.target.value as Provider)}
                  className="w-full min-h-[44px] md:min-h-[42px] px-3 rounded-[9px] border border-slate-300 bg-white text-[13px]"
                >
                  <option value="OIDC">{t('settings.cc.people.ssoOidcOption')}</option>
                  {(SAML_AVAILABLE || config?.provider === 'SAML') && (
                    <option value="SAML">{t('streamingSso.samlOption')}</option>
                  )}
                </select>
              </div>
              <div className="flex items-end">
                <label className={`inline-flex items-center gap-2 min-h-[44px] md:min-h-[42px] text-[13px] font-medium ${form.provider === 'SAML' ? 'text-slate-400' : 'text-slate-700'}`}>
                  <input
                    type="checkbox"
                    checked={form.provider === 'SAML' ? false : form.enabled}
                    disabled={form.provider === 'SAML'}
                    onChange={(e) => set('enabled', e.target.checked)}
                    className="w-4 h-4 rounded border-slate-300 disabled:opacity-50"
                  />
                  {t('streamingSso.enabled')}
                </label>
              </div>
            </div>

            {form.provider === 'SAML' ? (
              <div className="mt-3 space-y-3">
                {/* Honest state — SAML login cannot run in this build. */}
                <div className="flex items-start gap-2 px-3 py-2.5 bg-amber-50 border border-amber-200 rounded-[10px]">
                  <AlertCircle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" aria-hidden />
                  <p className="text-[12px] leading-[17px] text-amber-900">
                    <span className="font-semibold">{t('streamingSso.samlUnavailableBold')}</span>{' '}
                    {t('settings.cc.people.samlUnavailableBody')}
                  </p>
                </div>
                <Field id="sso-metadata-url" label={t('streamingSso.metadataUrlLabel')} value={form.metadataUrl}
                  onChange={(v) => set('metadataUrl', v)} placeholder="https://idp.example.com/saml/sso" />
                <Field id="sso-entity-id" label={t('streamingSso.idpEntityIdLabel')} value={form.entityId}
                  onChange={(v) => set('entityId', v)} placeholder="https://idp.example.com/saml/metadata" />
                <Field id="sso-acs-url" label={t('streamingSso.acsUrlLabel')} value={form.acsUrl}
                  onChange={(v) => set('acsUrl', v)} placeholder={sp?.acsUrl} />
                <div>
                  <label htmlFor="sso-x509" className="block text-[12px] font-medium text-slate-700 mb-1">
                    {t('streamingSso.idpSigningCert')}
                    {config?.hasX509Cert && (
                      <span className="ml-2 font-normal text-emerald-700">{t('streamingSso.currentlySetLeaveBlank')}</span>
                    )}
                  </label>
                  <textarea
                    spellCheck={false}
                    id="sso-x509"
                    value={form.x509Cert}
                    onChange={(e) => set('x509Cert', e.target.value)}
                    rows={5}
                    className="w-full px-3 py-2 rounded-[9px] border border-slate-300 bg-white text-[12px] font-mono"
                  />
                </div>
              </div>
            ) : (
              <div className="mt-3 space-y-3">
                <Field id="sso-oidc-issuer" label={t('streamingSso.oidcIssuerUrl')} value={form.oidcIssuer}
                  onChange={(v) => set('oidcIssuer', v)} placeholder="https://accounts.google.com" />
                <Field id="sso-oidc-client" label={t('streamingSso.clientId')} value={form.oidcClientId}
                  onChange={(v) => set('oidcClientId', v)} placeholder="abc.apps.googleusercontent.com" />
                <div>
                  <label htmlFor="sso-oidc-secret" className="block text-[12px] font-medium text-slate-700 mb-1">
                    {t('streamingSso.clientSecret')}
                    {config?.hasOidcClientSecret && (
                      <span className="ml-2 font-normal text-emerald-700">{t('streamingSso.currentlySetLeaveBlank')}</span>
                    )}
                  </label>
                  <input
                    id="sso-oidc-secret"
                    type="password"
                    value={form.oidcClientSecret}
                    onChange={(e) => set('oidcClientSecret', e.target.value)}
                    placeholder="••••••••••••"
                    className="w-full min-h-[44px] md:min-h-[42px] px-3 rounded-[9px] border border-slate-300 bg-white text-[13px]"
                  />
                </div>
              </div>
            )}
          </EditorSection>

          <EditorSection
            id="sso-provisioning"
            title={t('settings.cc.people.ssoProvisioningTitle')}
            description={t('settings.cc.people.ssoProvisioningDescription')}
          >
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label htmlFor="sso-default-role" className="block text-[12px] font-medium text-slate-700 mb-1">
                  {t('streamingSso.defaultRoleNewUsers')}
                </label>
                <select
                  id="sso-default-role"
                  value={form.defaultRole}
                  onChange={(e) => set('defaultRole', e.target.value)}
                  aria-describedby="sso-default-role-help"
                  className="w-full min-h-[44px] md:min-h-[42px] px-3 rounded-[9px] border border-slate-300 bg-white text-[13px]"
                >
                  {roleOptions.map((r) => (
                    <option key={r} value={r}>{tenantCopy.roleLabel(r)}</option>
                  ))}
                </select>
                <p id="sso-default-role-help" className="mt-1 text-[12px] text-slate-500">
                  {t('streamingSso.defaultRoleRankNote')}
                </p>
              </div>
              <Field id="sso-domain" label={t('streamingSso.allowedEmailDomain')} value={form.allowedEmailDomain}
                onChange={(v) => set('allowedEmailDomain', v)} placeholder={t('settings.cc.people.ssoDomainPlaceholder')} />
            </div>
            <label className="mt-3 inline-flex items-center gap-2 min-h-[44px] text-[13px] font-medium text-slate-700">
              <input
                type="checkbox"
                checked={form.autoProvision}
                onChange={(e) => set('autoProvision', e.target.checked)}
                className="w-4 h-4 rounded border-slate-300"
              />
              {t('streamingSso.autoCreateAccounts')}
            </label>

            {config?.domainVerification && form.allowedEmailDomain.trim().toLowerCase() === config.domainVerification.domain && (
              <div className="mt-4 rounded-[10px] border border-slate-200 p-3 space-y-3" aria-labelledby="sso-domain-verify-title">
                <div className="flex items-center justify-between gap-2">
                  <p id="sso-domain-verify-title" className="text-[13px] font-semibold text-slate-800">
                    {t('settings.cc.people.ssoDomainVerifyTitle', { domain: config.domainVerification.domain })}
                  </p>
                  {config.domainVerification.verifiedAt ? (
                    <span className="inline-flex items-center gap-1 text-[12px] font-medium text-emerald-700">
                      <CheckCircle2 className="w-4 h-4" aria-hidden /> {t('settings.cc.people.ssoDomainVerified')}
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-[12px] font-medium text-amber-700">
                      <AlertCircle className="w-4 h-4" aria-hidden /> {t('settings.cc.people.ssoDomainNotVerified')}
                    </span>
                  )}
                </div>
                {!config.domainVerification.verifiedAt && (
                  <>
                    <HelpText className="text-[12px] text-slate-600" text={t('settings.cc.people.ssoDomainVerifyHelp')} />
                    {config.domainVerification.txtRecord && (
                      <CopyField label={t('settings.cc.people.ssoDomainTxtRecord')} value={config.domainVerification.txtRecord} />
                    )}
                    <button
                      type="button"
                      onClick={() => handleVerifyDomain(false)}
                      disabled={verifying}
                      className="inline-flex items-center gap-1.5 min-h-[44px] md:min-h-[42px] px-4 rounded-[10px] border border-slate-200 bg-white text-[13px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
                    >
                      {verifying ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden /> : null}
                      {t('settings.cc.people.ssoDomainCheckDns')}
                    </button>
                    {role === 'SUPER_ADMIN' && (
                      <div className="pt-2 border-t border-slate-100 space-y-2">
                        <label htmlFor="sso-domain-manual-reason" className="block text-[12px] font-medium text-slate-700">
                          {t('settings.cc.people.ssoDomainManualReason')}
                        </label>
                        <input
                          id="sso-domain-manual-reason"
                          value={manualReason}
                          onChange={(e) => setManualReason(e.target.value)}
                          className="w-full min-h-[44px] md:min-h-[42px] px-3 rounded-[9px] border border-slate-300 bg-white text-[13px]"
                        />
                        <button
                          type="button"
                          onClick={() => handleVerifyDomain(true)}
                          disabled={verifying || manualReason.trim().length < 5}
                          className="inline-flex items-center gap-1.5 min-h-[44px] md:min-h-[42px] px-4 rounded-[10px] border border-slate-200 bg-white text-[13px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
                        >
                          {t('settings.cc.people.ssoDomainManualVerify')}
                        </button>
                      </div>
                    )}
                  </>
                )}
                {verifyNote && (
                  <p role="status" className={`text-[12px] font-medium ${verifyNote.ok ? 'text-emerald-700' : 'text-amber-800'}`}>
                    {verifyNote.message}
                  </p>
                )}
              </div>
            )}
          </EditorSection>

          <EditorSection
            id="sso-test"
            title={t('settings.cc.people.ssoTestTitle')}
            description={t('settings.cc.people.ssoTestDescription')}
          >
            <button
              type="button"
              onClick={handleTest}
              disabled={testing}
              className="inline-flex items-center gap-1.5 min-h-[44px] md:min-h-[42px] px-4 rounded-[10px] border border-slate-200 bg-white text-[13px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
            >
              {testing ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden /> : null}
              {testing ? t('streamingSso.testing') : t('streamingSso.testConnection')}
            </button>
            {testResult && (
              <div
                role="status"
                className={`mt-3 flex items-start gap-2 px-3 py-2.5 rounded-[10px] border text-[12px] ${
                  testResult.ok
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    : 'bg-amber-50 border-amber-200 text-amber-900'
                }`}
              >
                {testResult.ok
                  ? <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden />
                  : <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden />}
                <p className="font-medium">{testResult.message}</p>
              </div>
            )}
          </EditorSection>
        </>
      )}
    </SettingsPageFrame>
  );
}
