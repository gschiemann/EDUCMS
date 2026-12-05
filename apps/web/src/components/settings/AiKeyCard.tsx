/**
 * AiKeyCard — settings card for BYOK AI integration.
 *
 * 2026-05-04. Operator: "let the end user just type in their
 * credentials of their AI of choice and then use their account."
 *
 * Three states:
 *   - Not configured + platform fallback available — "AI works on
 *     our trial key. Add your own to remove the cap and route
 *     usage to your account."
 *   - Not configured + no platform fallback — "AI is unavailable.
 *     Add your provider key to enable the sparkle button."
 *   - Configured — show provider + masked key + when/by whom.
 *     "Replace" or "Disconnect."
 *
 * Providers come from GET /ai/key/catalog (OpenAI, Google, Anthropic). Adding more is a
 * three-line change in apps/api/src/ai/ai-providers.ts.
 *
 * Test-before-save: the backend POST /ai/key endpoint fires a tiny
 * test generation BEFORE persisting. If the key is wrong the operator
 * sees a clean error here and the bad key never touches the DB.
 */
'use client';

import { cn } from '@/lib/utils';
import { settingsButtonClass, settingsControlClass, settingsLabelClass } from '@/components/settings/shell/kit';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { useSettingsSave } from '@/components/settings/shell/SettingsShellContext';
import { apiFetch } from '@/lib/api-client';
import { aiAddonPrice, billingPlansHref } from '@/lib/ai-plan';
import { appConfirm } from '@/components/ui/app-dialog';
import { Sparkles, Key, Loader2, Check, AlertCircle, Trash2, Eye, EyeOff } from 'lucide-react';

type ProviderId = 'anthropic' | 'openai' | 'google';

interface AiKeyStatus {
  configured: boolean;
  provider: ProviderId | null;
  model: string | null;
  keyMask: string | null;
  setAt: string | null;
  setByUserId: string | null;
  platformFallbackAvailable: boolean;
  /** No key saved on this location, but its organisation's key covers it (who saved it + vendor/model). */
  inheritedFrom?: { tenantName: string | null; provider: string | null; model: string | null } | null;
  /** Whose key AI runs on here and, on ours, which plan covers it (GET /ai/key `usage`). */
  usage?: {
    source?: 'tenant' | 'platform' | 'none';
    plan?: 'ai' | 'trial' | 'none';
    planRequired?: boolean;
    aiAddonMonthlyCents?: number;
  } | null;
}

/**
 * Which sentence the card shows an organisation that has no key of its own. Each one states only
 * what the status read proves:
 *
 *   planRequired  our key exists, but AI on it is not on this organisation's plan
 *   included      the VenueOS + AI plan covers it
 *   trial         a free trial covers it
 *   platform      AI runs on our key and the API did not say which plan (no plan wording at all)
 *   addKey        nothing covers it: a key is the way to turn AI on
 *
 * Null when the organisation (or the organisation above it) has a key, or before the read lands.
 */
export type AiKeyBanner = 'planRequired' | 'included' | 'trial' | 'platform' | 'addKey';
export function aiKeyBanner(status: AiKeyStatus | null | undefined): AiKeyBanner | null {
  if (!status || status.configured || status.inheritedFrom) return null;
  const usage = status.usage;
  if (usage?.planRequired || usage?.plan === 'none') return 'planRequired';
  if (!status.platformFallbackAvailable || usage?.source === 'none') return 'addKey';
  if (usage?.plan === 'ai') return 'included';
  if (usage?.plan === 'trial') return 'trial';
  return 'platform';
}

/**
 * The vendor the key form starts on when nothing is saved (2026-12-05). OpenAI, then Google: either
 * key keeps every AI feature working — copy, board design and AI images. An Anthropic key writes
 * copy and chats, but has no image model, and board design is never steered toward Claude, so the
 * form never pre-selects it; the customer can still choose it, with what it enables said on its card.
 */
export function preferredProvider(providers: ReadonlyArray<{ id: ProviderId }> | null | undefined): ProviderId {
  const ids = (providers ?? []).map((p) => p.id);
  if (ids.includes('openai')) return 'openai';
  if (ids.includes('google')) return 'google';
  return ids.find((id) => id !== 'anthropic') ?? 'openai';
}

/** What a key from each vendor turns on — the line under its card in the form. */
const PROVIDER_ENABLES_KEY: Record<ProviderId, string> = {
  openai: 'settings.ai.enables.openai',
  google: 'settings.ai.enables.google',
  anthropic: 'settings.ai.enables.anthropic',
};

interface AiModelInfo {
  id: string;
  label: string;
  tagline: string;
  inputPer1M: number;
  outputPer1M: number;
  estCostPerCallUsd: number;
  default?: boolean;
}
interface AiProviderInfo {
  id: ProviderId;
  label: string;
  description: string;
  getKeyUrl: string;
  models: AiModelInfo[];
}

function formatPerCallCost(t: ReturnType<typeof useTranslations>, usd: number): string {
  if (usd <= 0) return '—';
  if (usd < 0.001) return t('settings.ai.costUnderThousandth');
  if (usd < 0.01) return t('settings.ai.costPerGeneration', { cost: `$${usd.toFixed(4)}` });
  return t('settings.ai.costPerGeneration', { cost: `$${usd.toFixed(3)}` });
}

export function AiKeyCard({
  onKeyChanged,
}: {
  /**
   * A key was saved or removed (2026-09-23). Whose key draws the AI boards changes with it — the
   * boards card beside this one goes from "14 of 20 left" to "no board limit" and back.
   */
  onKeyChanged?: () => void;
} = {}) {
  const t = useTranslations();
  const locale = useLocale();
  const params = useParams<{ schoolId?: string | string[] }>();
  const schoolId = Array.isArray(params?.schoolId) ? params.schoolId[0] : params?.schoolId;
  const [status, setStatus] = useState<AiKeyStatus | null>(null);
  const [catalog, setCatalog] = useState<AiProviderInfo[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [provider, setProvider] = useState<ProviderId>('openai');
  const [model, setModel] = useState<string>('');
  const [apiKey, setApiKey] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState(false);
  const [switchingModel, setSwitchingModel] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const currentProviderInfo = catalog?.find((p) => p.id === provider);
  const currentModelInfo = currentProviderInfo?.models.find((m) => m.id === model);

  const load = async () => {
    setLoading(true);
    try {
      const [s, c] = await Promise.all([
        apiFetch<AiKeyStatus>('/ai/key'),
        apiFetch<{ providers: AiProviderInfo[] }>('/ai/key/catalog').catch(() => ({ providers: [] })),
      ]);
      setStatus(s);
      setCatalog(c.providers);
      setProvider(s.provider || preferredProvider(c.providers));
      // Saved model wins; otherwise pick the provider's default
      // (marked in the catalog) so the form lands on a known-good
      // cheap tier instead of an empty select.
      if (s.model) {
        setModel(s.model);
      } else {
        const initialProvider = s.provider || preferredProvider(c.providers);
        const p = c.providers.find((x) => x.id === initialProvider);
        const def = p?.models.find((m) => m.default) || p?.models[0];
        if (def) setModel(def.id);
      }
    } catch (e: any) {
      // Pre-migration / backend-not-redeployed case — surface gently.
      setStatus({ configured: false, provider: null, model: null, keyMask: null, setAt: null, setByUserId: null, platformFallbackAvailable: false });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void load(); }, []);

  // When the operator changes provider, jump to that provider's
  // default model so the cost line + key placeholder both reflect
  // the new choice immediately.
  const onProviderChange = (next: ProviderId) => {
    setProvider(next);
    const p = catalog?.find((x) => x.id === next);
    const def = p?.models.find((m) => m.default) || p?.models[0];
    setModel(def?.id || '');
  };

  // Switch ONLY the model on an already-connected provider, reusing the
  // stored key (no re-pasting). 2026-06-28 — the connected card had no
  // model picker, so changing models meant Replace-key-and-retype.
  const handleModelChange = async (nextModel: string) => {
    if (!nextModel || nextModel === status?.model) return;
    setSwitchingModel(true);
    setMsg(null);
    try {
      const res = await apiFetch<{ ok: true; provider: string; model: string }>('/ai/key/model', {
        method: 'POST',
        body: JSON.stringify({ model: nextModel }),
      });
      const pInfo = catalog?.find((p) => p.id === res.provider);
      const mInfo = pInfo?.models.find((m) => m.id === res.model);
      setStatus((s) => (s ? { ...s, model: res.model } : s));
      setMsg({ kind: 'ok', text: t('settings.ai.switchedModel', { model: mInfo?.label || res.model }) });
    } catch (e: any) {
      setMsg({ kind: 'err', text: e?.message || t('settings.ai.switchModelFailed') });
    } finally {
      setSwitchingModel(false);
    }
  };

  const handleSave = async () => {
    setMsg(null);
    setSaving(true);
    try {
      const res = await apiFetch<{ ok: true; provider: string; model: string; keyMask: string }>('/ai/key', {
        method: 'POST',
        body: JSON.stringify({ provider, apiKey, model }),
      });
      const providerLabel = catalog?.find((p) => p.id === res.provider)?.label || res.provider;
      const modelLabel = catalog?.find((p) => p.id === res.provider)?.models.find((m) => m.id === res.model)?.label || res.model;
      setMsg({ kind: 'ok', text: t('settings.ai.savedRoute', { provider: providerLabel, model: modelLabel }) });
      setApiKey('');
      setEditing(false);
      onKeyChanged?.();
      await load();
    } catch (e: any) {
      setMsg({ kind: 'err', text: e?.message || t('settings.ai.saveKeyFailed') });
      // Rejects so the page's Save bar can say the key was not saved. The
      // card's own button (outside Settings) swallows it below.
      throw e;
    } finally {
      setSaving(false);
    }
  };

  // One save rule (2026-12-04): on a Settings page a typed key is saved by
  // the page's Save bar and covered by the leave-page prompt — the key is
  // still TESTED before it is stored, exactly as before. The card draws its
  // own "Test and save" only when it is rendered outside the Settings shell.
  const { managed } = useSettingsSave('ai-key', {
    dirty: apiKey.trim().length > 0,
    saving,
    onSave: handleSave,
    onDiscard: () => { setApiKey(''); setEditing(false); setMsg(null); },
  });

  const handleDisconnect = async () => {
    if (!(await appConfirm({
      title: t('settings.ai.disconnectConfirmTitle'),
      message: t('settings.ai.disconnectConfirmMessage'),
      confirmLabel: t('settings.common.disconnect'),
      tone: 'danger',
    }))) return;
    setSaving(true);
    setMsg(null);
    try {
      await apiFetch('/ai/key', { method: 'DELETE' });
      setMsg({ kind: 'ok', text: t('settings.ai.disconnected') });
      setApiKey('');
      setEditing(false);
      onKeyChanged?.();
      await load();
    } catch (e: any) {
      setMsg({ kind: 'err', text: e?.message || t('settings.ai.disconnectFailed') });
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center gap-3 text-[13px] text-slate-500">
        <Loader2 className="w-4 h-4 animate-spin" /> {t('settings.ai.loadingIntegration')}
      </div>
    );
  }

  return (
    <div className="space-y-4" data-testid="ai-key-section">
      {/* 2026-05-25 — dropped the inner card header; the page header
          above already says "AI provider" with a one-liner. Keeping
          both was just noise. */}

      {/* CONFIGURED STATE */}
      {status?.configured && !editing && (() => {
        const cfgProvider = catalog?.find((p) => p.id === status.provider);
        const cfgModel = cfgProvider?.models.find((m) => m.id === status.model);
        return (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50/50 p-4 space-y-3">
          <div className="flex items-start gap-2">
            <Check className="w-4 h-4 text-emerald-600 flex-shrink-0 mt-0.5" />
            <div className="flex-1 min-w-0">
              <div className="text-sm font-semibold text-emerald-900">
                {t('settings.ai.connectedTo', { provider: cfgProvider?.label || status.provider || '' })}
                {cfgModel && (
                  <span className="font-normal text-emerald-800"> · {cfgModel.label}</span>
                )}
              </div>
              <div className="text-xs text-emerald-700 mt-0.5 font-mono truncate">{status.keyMask}</div>
              {cfgModel && (
                <div className="text-[12px] text-emerald-700/80 mt-0.5">
                  {t('settings.ai.paidTo', { cost: formatPerCallCost(t, cfgModel.estCostPerCallUsd), provider: cfgProvider?.label || '' })}
                </div>
              )}
              {status.setAt && (
                <div className="text-[12px] text-emerald-700/80 mt-0.5">
                  {t('settings.ai.setAt', { date: `${new Date(status.setAt).toLocaleDateString()} ${new Date(status.setAt).toLocaleTimeString()}` })}
                </div>
              )}
            </div>
          </div>
          {/* Inline MODEL SWITCHER — change the model without re-entering
              the key. 2026-06-28: the connected card previously had no model
              picker; the only way to switch was Replace-key + retype. */}
          {cfgProvider && cfgProvider.models.length > 0 && (
            <div>
              <label htmlFor="ai-model-current" className={settingsLabelClass}>{t('settings.ai.modelLabel')}</label>
              <select
                id="ai-model-current"
                value={status.model || ''}
                disabled={switchingModel || saving}
                onChange={(e) => handleModelChange(e.target.value)}
                className={settingsControlClass}
              >
                {!status.model && <option value="">{t('settings.ai.chooseModel')}</option>}
                {cfgProvider.models.map((m) => (
                  <option key={m.id} value={m.id}>{m.label}</option>
                ))}
              </select>
              <div className="text-[12px] text-emerald-700/80 mt-1 inline-flex items-center gap-1">
                {switchingModel ? (
                  <><Loader2 className="w-3 h-3 animate-spin" /> {t('settings.ai.switchingModel')}</>
                ) : (
                  t('settings.ai.switchAnytime')
                )}
              </div>
            </div>
          )}
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => { setEditing(true); setMsg(null); setApiKey(''); }}
              className={settingsButtonClass('secondary', 'flex-1')}
            >
              {t('settings.ai.replaceKey')}
            </button>
            <button
              type="button"
              onClick={handleDisconnect}
              disabled={saving}
              className={settingsButtonClass('danger')}
            >
              <Trash2 className="w-3 h-3" /> {t('settings.common.disconnect')}
            </button>
          </div>
        </div>
        );
      })()}

      {/* 2026-09-22 — a location with no key of its own uses its organisation's key; say so, and
          don't offer the free-trial / add-a-key banners for a key it already has. */}
      {!status?.configured && status?.inheritedFrom && (() => {
        const inh = status.inheritedFrom;
        const pInfo = catalog?.find((p) => p.id === inh.provider);
        const details = [pInfo?.label || inh.provider, pInfo?.models.find((m) => m.id === inh.model)?.label || inh.model]
          .filter(Boolean)
          .join(' · ');
        return (
          <div className="rounded-lg border border-emerald-200 bg-emerald-50/60 px-4 py-3 text-xs text-emerald-900 flex items-start gap-2">
            <Check className="w-4 h-4 flex-shrink-0 mt-0.5" />
            <div>
              {t('settings.ai.inheritedBanner', {
                org: inh.tenantName || t('settings.ai.inheritedOrgFallback'),
                details,
              })}
            </div>
          </div>
        );
      })()}
      {/* One line for an organisation with no key of its own, worded for its plan (`aiKeyBanner`). */}
      {(() => {
        const banner = aiKeyBanner(status);
        if (!banner) return null;
        if (banner === 'addKey') {
          return (
            <div data-testid="ai-key-banner" data-banner={banner} className="rounded-lg border border-amber-200 bg-amber-50/50 px-4 py-3 text-xs text-amber-900 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" />
              <div>{t('settings.ai.addKeyBanner')}</div>
            </div>
          );
        }
        if (banner === 'planRequired') {
          return (
            <div data-testid="ai-key-banner" data-banner={banner} className="rounded-lg border border-violet-200 bg-violet-50/50 px-4 py-3 text-xs text-violet-800">
              {t('settings.ai.planRequiredBanner', { price: aiAddonPrice(status?.usage, locale) })}{' '}
              <Link
                href={billingPlansHref(schoolId)}
                className="font-semibold underline underline-offset-2 hover:text-violet-950 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 rounded-sm"
              >
                {t('settings.ai.planRequiredLink')}
              </Link>
            </div>
          );
        }
        return (
          <div data-testid="ai-key-banner" data-banner={banner} className="rounded-lg border border-violet-200 bg-violet-50/50 px-4 py-3 text-xs text-violet-800">
            {banner === 'included'
              ? t('settings.ai.planIncludedBanner')
              : banner === 'trial'
              ? t('settings.ai.freeTrialBanner')
              : t('settings.ai.platformKeyBanner')}
          </div>
        );
      })()}

      {/* FORM (always shown when not configured, or when "Replace" is hit) */}
      {(!status?.configured || editing) && (
        <div className="space-y-3">
          {/* Provider picker — driven by GET /ai/key/catalog so the
              FE picks up new providers (e.g. Google added 2026-05-25)
              without a redeploy of this card. */}
          <div>
            <label className={settingsLabelClass}>{t('settings.ai.providerLabel')}</label>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {(catalog || []).map((p) => (
                <label
                  key={p.id}
                  className={`flex flex-col gap-1 rounded-lg border p-3 cursor-pointer transition-colors ${
                    provider === p.id ? 'border-violet-400 bg-violet-50/40 ring-2 ring-violet-200' : 'border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  <input
                    type="radio"
                    name="ai-provider"
                    value={p.id}
                    checked={provider === p.id}
                    onChange={() => onProviderChange(p.id)}
                    className="sr-only"
                  />
                  <div className="text-sm font-semibold text-slate-900">{p.label}</div>
                  <div className="text-[12px] text-slate-500 leading-snug">{p.description}</div>
                  {PROVIDER_ENABLES_KEY[p.id] && (
                    <div
                      data-testid={`ai-provider-enables-${p.id}`}
                      className={`text-[12px] leading-snug ${p.id === 'anthropic' ? 'text-amber-700' : 'text-emerald-700'}`}
                    >
                      {t(PROVIDER_ENABLES_KEY[p.id])}
                    </div>
                  )}
                  <a
                    href={p.getKeyUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center min-h-[44px] md:min-h-0 text-[12px] text-violet-600 hover:text-violet-700 font-medium mt-auto"
                    onClick={(e) => e.stopPropagation()}
                  >
                    {t('settings.ai.getKey')}
                  </a>
                </label>
              ))}
            </div>
          </div>

          {/* Model picker. 2026-05-25 — dropped the verbose token-
              math detail panel underneath ("Cost: $X / 1M input,
              $Y / 1M output, a typical generation runs ~300
              tokens..."). The dropdown option already shows the
              per-call cost; the short tagline tells the operator
              what each tier is for. Token math scares non-technical
              admins. */}
          {currentProviderInfo && (
            <div>
              <label htmlFor="ai-model-new" className={settingsLabelClass}>{t('settings.ai.modelLabel')}</label>
              <select
                id="ai-model-new"
                value={model}
                onChange={(e) => setModel(e.target.value)}
                className={settingsControlClass}
              >
                {currentProviderInfo.models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label} — {formatPerCallCost(t, m.estCostPerCallUsd)}
                  </option>
                ))}
              </select>
              {currentModelInfo && (
                <p className="mt-1.5 text-[12px] text-slate-500">{currentModelInfo.tagline}</p>
              )}
            </div>
          )}

          {/* Key input */}
          <div>
            <label htmlFor="ai-api-key" className={settingsLabelClass}>{t('settings.ai.apiKeyLabel')}</label>
            <div className="relative">
              <input
                id="ai-api-key"
                type={showKey ? 'text' : 'password'}
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder={
                  provider === 'anthropic' ? 'sk-ant-api03-…'
                  : provider === 'openai' ? 'sk-…'
                  : 'AIza…'
                }
                className={cn(settingsControlClass, 'font-mono')}
                autoComplete="off"
                spellCheck={false}
              />
              <Key className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <button
                type="button"
                onClick={() => setShowKey((s) => !s)}
                data-testid="ai-show-key"
                className="absolute right-0 top-1/2 -translate-y-1/2 grid place-items-center w-11 h-11 text-slate-400 hover:text-slate-600"
                aria-label={showKey ? t('settings.ai.hideKey') : t('settings.ai.showKey')}
              >
                {showKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
            <p className="text-[12px] text-slate-500 mt-1.5">
              {t('settings.ai.testBeforeSave')}
            </p>
          </div>

          {/* Action buttons */}
          <div className="flex gap-2">
            {!managed && <button
              type="button"
              onClick={() => { void handleSave().catch(() => {}); }}
              disabled={saving || !apiKey.trim()}
              className={settingsButtonClass('primary', 'flex-1')}
              style={{ background: 'var(--brand-primary)' }}
            >
              {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
              {saving ? t('settings.ai.testingKey') : t('settings.ai.testAndSave')}
            </button>}
            {editing && (
              <button
                type="button"
                onClick={() => { setEditing(false); setMsg(null); setApiKey(''); }}
                className={settingsButtonClass('secondary')}
              >
                {t('settings.common.cancel')}
              </button>
            )}
          </div>
        </div>
      )}

      {msg && (
        <div className={`rounded-lg px-3 py-2 text-xs flex items-start gap-2 ${
          msg.kind === 'ok' ? 'bg-emerald-50 border border-emerald-200 text-emerald-800' : 'bg-rose-50 border border-rose-200 text-rose-800'
        }`}>
          {msg.kind === 'ok' ? <Check className="w-4 h-4 flex-shrink-0 mt-0.5" /> : <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" />}
          {msg.text}
        </div>
      )}
    </div>
  );
}
