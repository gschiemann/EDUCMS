"use client";

/**
 * AiGenerateButton — sparkle button + modal for Claude-backed copy generation.
 *
 * 2026-05-03 — operator: "get us at the top level of everyone". Drops
 * next to text fields in the PropertiesPanel so an operator typing an
 * announcement / quote / promo / menu-item description can hit "✨ AI"
 * and get 3 options back, ranked. Pick → fills the target field.
 *
 * Backend: POST /api/v1/ai/generate (apps/api/src/ai/ai.service.ts).
 * Cost-capped at 30 calls/hour/tenant, 300 max_tokens, on the catalog's
 * Standard-tier Claude Haiku 4.5 (see ai-providers.ts; the raw hyphenated
 * id in a comment trips the gitleaks generic-api-key rule).
 *
 * Why this is THE differentiator:
 *   - Yodeck / Rise Vision / BrightSign: zero AI features.
 *   - OptiSigns / ScreenCloud: AI suggestions in their template editor
 *     but for static design content, not the live copy in widgets.
 *   - VenueOS: AI generates the actual text the screen displays — the
 *     announcement, the daily special, the motivational quote — with
 *     intent-aware system prompts so a gym quote doesn't read like a
 *     restaurant promo.
 */

import { useState, useEffect, useRef, useId } from 'react';
import { useParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Sparkles, Loader2, X, RefreshCw, AlertCircle, Zap, Settings2 } from 'lucide-react';
import { apiFetch } from '@/lib/api-client';
import { AiPlanUpsell } from './AiPlanUpsell';
import { billingPlansHref, isAiPlanRequired } from '@/lib/ai-plan';
import { useTenantCopy } from '@/hooks/use-tenant-copy';

// 2026-05-04 — usage snapshot returned by both /ai/key (status) and
// /ai/generate (live update post-call). source 'platform' means we
// pay; 'tenant' means BYOK admin set their own key (unlimited);
// 'none' means AI is not available at all.
interface AiUsage {
  source: 'platform' | 'tenant' | 'none';
  /** Since 2026-09-22 these are CREDITS (1 credit = 1¢ of AI at list price) of the organisation's
   *  included allowance, not a generation count — shown as a percentage, never as a raw number. */
  used: number;
  cap: number | null;
  resetAt: string | null;
  unit?: 'credits';
  /** 2026-10-12 — our key exists but needs the VenueOS + AI plan: show "Add AI", not "Set up AI". */
  planRequired?: boolean;
  aiAddonMonthlyCents?: number;
}

export type AiIntent =
  | 'announcement'
  | 'quote'
  | 'menu_item'
  | 'promo'
  | 'daypart'
  | 'ticker';

const INTENT_LABELS: Record<AiIntent, string> = {
  announcement: 'announcement',
  quote: 'motivational quote',
  menu_item: 'menu item description',
  promo: 'daily promo',
  daypart: 'daypart copy',
  ticker: 'ticker line',
};

/**
 * The example in the "What's this about?" box, per intent AND per customer type (2026-12-05) — a
 * principal asking for a quote saw "Audience: cardio floor regulars". The three intents mounted in
 * the editor (announcement, quote, ticker) have an example per vertical group; menu_item / promo /
 * daypart are restaurant copy by nature and keep one each. Text lives in `aiCopy.placeholders`.
 */
export type PlaceholderGroup =
  | 'school' | 'worship' | 'food' | 'retail' | 'fitness' | 'sports' | 'workplace' | 'healthcare' | 'general';

const VERTICAL_PLACEHOLDER_GROUP: Record<string, PlaceholderGroup> = {
  K12: 'school',
  WORSHIP: 'worship',
  RESTAURANT: 'food',
  QSR: 'food',
  BAR: 'food',
  HOSPITALITY: 'food',
  RETAIL: 'retail',
  FASHION: 'retail',
  GYM: 'fitness',
  FITNESS: 'fitness',
  SPORTS: 'sports',
  CORPORATE: 'workplace',
  HEALTHCARE: 'healthcare',
};

/** Pure: the translation key of the example for this intent and tenant. Unknown industry → 'general'. */
export function intentPlaceholderKey(intent: AiIntent, vertical: string | null | undefined, verticalKnown = true): string {
  if (intent === 'menu_item' || intent === 'promo' || intent === 'daypart') return intent;
  const group = (verticalKnown && vertical && VERTICAL_PLACEHOLDER_GROUP[vertical.toUpperCase()]) || 'general';
  return `${intent}.${group}`;
}

interface AiOption { text: string; tag?: string }

// 2026-05-26 audit AI-P0-3 — module-level cache of the /ai/key status
// so the button can know upfront whether AI is configured, without
// every <AiGenerateButton> instance firing its own GET on mount
// (PropertiesPanel renders 4 of them — was 4 redundant calls). Cache
// is invalidated on auth events; the worst case (stale cache after an
// admin enables/disables AI in another tab) is a 60s window where the
// button is hidden/shown incorrectly — the next mount refreshes.
type AiStatusSource = 'platform' | 'tenant' | 'none';
let __aiStatusCache: { source: AiStatusSource; planRequired: boolean; addonCents?: number; fetchedAt: number } | null = null;
let __aiStatusInflight: Promise<AiStatusSource> | null = null;
const AI_STATUS_TTL_MS = 60_000;

/**
 * 2026-10-12 — after getAiStatusSource() resolves: is AI on our key held back only by the plan
 * (source 'none' + planRequired)? Read from the same cached status, so no extra request.
 */
export function aiStatusPlanRequired(): boolean {
  return !!__aiStatusCache?.planRequired;
}

/** The AI add-on price (cents) the same cached status carried, when it said; else undefined. */
export function aiStatusAddonCents(): number | undefined {
  return __aiStatusCache?.addonCents;
}

export async function getAiStatusSource(): Promise<AiStatusSource> {
  const now = Date.now();
  if (__aiStatusCache && now - __aiStatusCache.fetchedAt < AI_STATUS_TTL_MS) {
    return __aiStatusCache.source;
  }
  if (__aiStatusInflight) return __aiStatusInflight;
  __aiStatusInflight = (async () => {
    try {
      const r = await apiFetch<{ usage?: AiUsage }>('/ai/key');
      const src = (r?.usage?.source as AiStatusSource) || 'none';
      const cents = r?.usage?.aiAddonMonthlyCents;
      __aiStatusCache = {
        source: src,
        planRequired: src === 'none' && r?.usage?.planRequired === true,
        addonCents: typeof cents === 'number' && cents > 0 ? cents : undefined,
        fetchedAt: Date.now(),
      };
      return src;
    } catch {
      // 2026-05-29 audit §3 — reconcile the old FAIL-OPEN quirk. The
      // previous behavior returned 'platform' on a status-fetch error,
      // which rendered a fully-active generate button for a no-key
      // tenant → click → POST /ai/generate → 503. We now treat an
      // unreachable status endpoint as 'none', which renders the
      // unobtrusive "Set up AI" affordance (a LINK to /settings/ai —
      // it never calls generate, so it can never 503). The worst case
      // is a configured tenant briefly sees "Set up AI" during an
      // outage; clicking it lands on settings (where their key shows
      // configured) instead of throwing. Do NOT cache the error result
      // so the next mount re-checks promptly once the endpoint recovers.
      return 'none';
    } finally {
      __aiStatusInflight = null;
    }
  })();
  return __aiStatusInflight;
}

/**
 * Test-only: clear the module-level AI-status cache so each test starts
 * from a clean slate (the status is cached globally with a 60s TTL).
 * Mirrors the `__resetSessionLogoutFired` escape hatch in api-client.ts.
 * Never called in app code.
 */
export function __resetAiStatusCacheForTests() {
  __aiStatusCache = null;
  __aiStatusInflight = null;
}

export function AiGenerateButton({
  intent,
  onPick,
  buttonClassName,
  buttonLabel,
  defaultContext,
}: {
  intent: AiIntent;
  /** Called with the picked option's text. */
  onPick: (text: string) => void;
  /** Override the default sparkle-button styling. */
  buttonClassName?: string;
  /** Override the default "AI" / "AI Generate" label. */
  buttonLabel?: string;
  /** Pre-fill the modal's context box (e.g. existing field text). */
  defaultContext?: string;
}) {
  const [open, setOpen] = useState(false);
  // 2026-05-26 audit AI-P0-3 + 2026-05-29 §3 discoverability.
  // Three render states driven by the cached /ai/key status:
  //   - null  (loading)          → render nothing yet (avoids a flash;
  //                                resolves within one round-trip)
  //   - 'none' (no key anywhere) → render an UNOBTRUSIVE "Set up AI"
  //                                affordance that LINKS to /settings/ai.
  //                                It never calls generate, so it can
  //                                never 503 — it just shows the
  //                                operator that AI EXISTS and how to
  //                                turn it on. Before this, the button
  //                                vanished entirely and operators
  //                                literally couldn't find the feature.
  //   - 'platform' | 'tenant'    → render the real sparkle generate
  //                                button (opens the modal).
  const [aiSource, setAiSource] = useState<AiStatusSource | null>(null);
  useEffect(() => {
    let alive = true;
    void getAiStatusSource().then((s) => { if (alive) setAiSource(s); });
    return () => { alive = false; };
  }, []);

  // Resolve the schoolId from the dynamic route so the "Set up AI" link
  // points at /[schoolId]/settings/ai (the real, tenant-scoped route),
  // not a bare /settings/ai which 404s — same fix pattern as the
  // streaming-picker links in PropertiesPanel. Falls back to the
  // unscoped path only if we're somehow rendered outside the route.
  const routeParams = useParams<{ schoolId?: string | string[] }>();
  const schoolId = Array.isArray(routeParams?.schoolId)
    ? routeParams.schoolId[0]
    : routeParams?.schoolId;
  const aiSettingsHref = schoolId ? `/${schoolId}/settings/ai` : '/settings/ai';
  // Vendor-neutral: which vendor writes depends on routing and on the
  // tenant's own key, so the button says "AI", never a vendor name.
  const tSparkle = useTranslations('aiBoards.sparkle');

  // Loading — don't flash anything.
  if (aiSource === null) return null;

  // 2026-10-12 — our key exists, but this organisation is not on the VenueOS + AI plan: the same
  // subtle link, to Settings → Billing where AI is added ("Add AI"). Never calls /ai/generate.
  if (aiSource === 'none' && aiStatusPlanRequired()) {
    return (
      <a
        href={billingPlansHref(schoolId)}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex items-center gap-1 text-[10px] font-semibold text-violet-500 hover:text-violet-700 px-1.5 py-0.5 rounded hover:bg-violet-50 transition-colors"
        title="Add AI to your plan — or use your own AI key"
        data-testid="ai-plan-affordance"
      >
        <Sparkles className="w-3 h-3" /> Add AI
      </a>
    );
  }

  // No AI configured — show the discoverable "Set up AI" link. It is a
  // real <a> (keyboard-focusable, opens settings in a new tab) styled
  // subtly so it doesn't compete with the operator's content fields.
  // Crucially it does NOT call /ai/generate, so no click→503.
  if (aiSource === 'none') {
    return (
      <a
        href={aiSettingsHref}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex items-center gap-1 text-[10px] font-semibold text-slate-400 hover:text-violet-600 px-1.5 py-0.5 rounded hover:bg-violet-50 transition-colors"
        title="Add your AI provider key to generate copy with AI"
        data-testid="ai-setup-affordance"
      >
        <Settings2 className="w-3 h-3" /> Set up AI
      </a>
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={buttonClassName ?? 'inline-flex items-center gap-1 text-[10px] font-bold text-violet-600 hover:text-violet-700 px-1.5 py-0.5 rounded hover:bg-violet-50 transition-colors'}
        title={tSparkle('buttonTitle')}
      >
        <Sparkles className="w-3 h-3" /> {buttonLabel ?? 'AI'}
      </button>
      {open && (
        <AiGenerateModal
          intent={intent}
          defaultContext={defaultContext}
          onClose={() => setOpen(false)}
          onPick={(text) => {
            onPick(text);
            setOpen(false);
          }}
        />
      )}
    </>
  );
}

function AiGenerateModal({
  intent,
  defaultContext,
  onClose,
  onPick,
}: {
  intent: AiIntent;
  defaultContext?: string;
  onClose: () => void;
  onPick: (text: string) => void;
}) {
  const tenantCopy = useTenantCopy();
  const tAi = useTranslations('aiBoards');
  const tPlaceholder = useTranslations('aiCopy.placeholders');
  const [context, setContext] = useState(defaultContext ?? '');
  const [tone, setTone] = useState<'energetic' | 'elegant' | 'playful' | 'serious' | 'casual'>('casual');
  const [running, setRunning] = useState(false);
  const [options, setOptions] = useState<AiOption[]>([]);
  const [error, setError] = useState<string | null>(null);
  // Live usage badge + cap-reached upgrade prompt. Initialized null
  // so we don't flash a stale "200/200" before the status fetch
  // completes.
  const [usage, setUsage] = useState<AiUsage | null>(null);
  const [capHit, setCapHit] = useState(false);
  // 2026-10-12 — refused with AI_PLAN_REQUIRED: the AI plan upsell replaces the form.
  const [planRequired, setPlanRequired] = useState(false);

  // Resolve the tenant-scoped schoolId from the dynamic route so the
  // cap-reached overlay's "Open Settings" link lands on the REAL
  // /[schoolId]/settings/ai BYOK provider card (the whole point of the
  // cap prompt is "connect your own key"), not a bare /settings that
  // 404s. Same fix pattern as the "Set up AI" affordance in
  // AiGenerateButton above + the streaming-picker links in
  // PropertiesPanel.tsx. Falls back to the unscoped path only when
  // schoolId is absent.
  const routeParams = useParams<{ schoolId?: string | string[] }>();
  const schoolId = Array.isArray(routeParams?.schoolId)
    ? routeParams.schoolId[0]
    : routeParams?.schoolId;
  const aiSettingsHref = schoolId ? `/${schoolId}/settings/ai` : '/settings/ai';

  // ai-imports-006 fix: a11y + focus management.
  //  - role="dialog" + aria-modal="true" + aria-labelledby tells screen
  //    readers this is a modal and points at its title.
  //  - Auto-focus the textarea on open so keyboard users land in the
  //    primary input instead of having to tab in.
  //  - Restore focus to the previously-focused element on close so the
  //    user's keyboard place isn't lost.
  //  - Trap Tab / Shift+Tab inside the modal's focusable elements so
  //    focus can't leak to background page content while the modal is
  //    open (per ARIA APG dialog pattern).
  const abortRef = useRef<AbortController | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const contextId = useId();
  const titleId = 'ai-generate-modal-title';

  useEffect(() => {
    const previouslyFocused = (typeof document !== 'undefined'
      ? (document.activeElement as HTMLElement | null)
      : null);
    // Auto-focus the textarea when the modal mounts.
    textareaRef.current?.focus();

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
        return;
      }
      // Tab-trap. Find every focusable element inside the dialog and
      // cycle Tab / Shift+Tab between first and last.
      if (e.key === 'Tab' && dialogRef.current) {
        const focusable = dialogRef.current.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
        );
        if (focusable.length === 0) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        const active = document.activeElement as HTMLElement | null;
        if (e.shiftKey) {
          if (active === first || !dialogRef.current.contains(active)) {
            e.preventDefault();
            last.focus();
          }
        } else {
          if (active === last) {
            e.preventDefault();
            first.focus();
          }
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      abortRef.current?.abort();
      // Restore focus to whatever opened the modal.
      previouslyFocused?.focus?.();
    };
  }, [onClose]);

  // Auto-trigger first generation when the modal opens with a non-empty
  // default context (e.g. operator already typed something and hit ✨).
  useEffect(() => {
    if (defaultContext && defaultContext.trim()) {
      void run();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Fetch current usage snapshot when modal mounts so the badge ("12% of
  // this month's included AI used") renders before the first click. Falls
  // through silently on error — usage is decoration, never blocking.
  useEffect(() => {
    void apiFetch<{ usage?: AiUsage }>('/ai/key')
      .then((s) => { if (s?.usage) setUsage(s.usage); })
      .catch(() => { /* status endpoint unavailable, hide badge */ });
  }, []);

  const run = async () => {
    if (!context.trim()) {
      setError('Type some context for the AI — what is this about?');
      return;
    }
    setError(null);
    setRunning(true);
    setOptions([]);
    abortRef.current?.abort();
    abortRef.current = new AbortController();
    try {
      // CYCLE-5 ai-NaN-count fix — clamp count to a positive integer before
      // sending. If a future caller passes a non-numeric count via prop /
      // env / form input, the backend would receive NaN which serialized to
      // `Generate NaN options` in the prompt. Defensive clamp here so the
      // server-side `Math.min(Math.max(count ?? 3, 1), 5)` always sees a
      // finite number — NaN passes the ?? but breaks min/max.
      const rawCount = 3;
      const safeCount = Number.isFinite(rawCount) ? Math.max(1, Math.min(5, Math.trunc(rawCount))) : 3;
      const res = await apiFetch<{ options: AiOption[]; usage?: AiUsage }>('/ai/generate', {
        method: 'POST',
        body: JSON.stringify({
          intent,
          context,
          tone,
          count: safeCount,
          vertical: tenantCopy.vertical,
        }),
        signal: abortRef.current.signal,
      });
      setOptions(res.options || []);
      // Live usage update — server returns the post-bump count so
      // the badge advances without a second fetch.
      if (res.usage) setUsage(res.usage);
    } catch (e: any) {
      // Aborted requests are expected on unmount/regenerate — silent.
      if (e?.name === 'AbortError') return;
      const msg = String(e?.message || e || '');
      // 2026-05-25 (audit-W8) — was regex-matching the human error
      // message ("monthly free AI cap"). Server now stamps a
      // STRUCTURED `code` field on the error envelope; apiFetch
      // surfaces it as `e.code`. Branch on the code first; fall
      // back to message-pattern matching only for legacy paths
      // that don't yet emit a code.
      const code = String(e?.code || '');
      const status = Number(e?.status || 0);
      // 2026-05-26 audit AI-P0-1 — provider-side "out of credit" is
      // distinct from "I'm out of platform free credits" (AI_CAP_REACHED).
      // The server's mapProviderQuotaError() helper recognizes OpenAI
      // insufficient_quota / Anthropic credit_balance_too_low / Google
      // RESOURCE_EXHAUSTED and emits AI_PROVIDER_OUT_OF_CREDIT. The
      // message it ships already contains the right "go add money at
      // platform.openai.com / console.anthropic.com / etc." instructions
      // so we just display it. keySource tells us whether to point the
      // operator at THEIR provider (BYOK) or escalate to admin (platform).
      if (code === 'AI_PROVIDER_OUT_OF_CREDIT') {
        setError(e?.body?.message || msg || 'Your AI provider is out of credit. Add credits with your provider and try again.');
      } else if (isAiPlanRequired(e)) {
        setPlanRequired(true);
        setError(null);
      } else if (code === 'AI_CAP_REACHED' || status === 402) {
        setCapHit(true);
        setError(null);
      } else if (code === 'AI_FAILURE_CAP_REACHED' || (status === 429 && /failed AI/i.test(msg))) {
        setError('Too many failed AI requests in the last hour. Wait an hour, or contact support if you think this is wrong.');
      } else if (/not configured/i.test(msg)) {
        // The ONLY true "no key on file" case — backend message is literally
        // "AI is not configured…". (Was `status === 503 || …`, which
        // mislabeled EVERY downstream 503 — bad key, empty/truncated model
        // reply, provider 4xx — as "not configured", hiding the real,
        // fixable error from the operator.)
        setError('AI is not configured for this deployment. Ask your admin to add a provider key in Settings → Connections → AI, then try again.');
      } else if (/rejected|re-enter/i.test(msg)) {
        setError(msg); // BYOK key invalid/expired — server message is actionable
      } else if (status === 429 || /hourly AI cap|rate.?limit/i.test(msg)) {
        // No plan raises the hourly cap, so the message offers no upgrade.
        setError(tAi('sparkle.hourlyLimit'));
      } else if (/empty response/i.test(msg)) {
        setError(msg); // model truncated — server message says how to fix
      } else if (status === 503 && msg) {
        // Any other backend 503: surface the server's own (operator-friendly)
        // message rather than a misleading generic.
        setError(msg);
      } else {
        setError(msg || 'AI request failed. Try rephrasing your context.');
      }
    } finally {
      setRunning(false);
    }
  };

  /**
   * Format the usage badge: "12% of this month's included AI used". The allowance is dollars of AI
   * per paired screen (pooled across the organisation), so a percentage is the honest unit — a
   * caption and a full board draw very different amounts.
   */
  const usageBadgeText = () => {
    if (!usage) return null;
    if (usage.source === 'tenant') return 'Unlimited (your provider)';
    if (usage.source === 'none') return null;
    if (usage.cap == null || usage.cap <= 0) return null;
    const pct = Math.min(100, Math.max(0, Math.round((usage.used / usage.cap) * 100)));
    return `${pct}% of this month's included AI used`;
  };

  return (
    <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4" onClick={onClose}>
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="bg-white rounded-2xl shadow-2xl max-w-2xl w-full max-h-[90vh] overflow-y-auto relative"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="p-6 border-b border-slate-100 flex items-start justify-between sticky top-0 bg-white rounded-t-2xl">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-xl bg-gradient-to-br from-violet-500 to-fuchsia-500 flex items-center justify-center text-white">
              <Sparkles className="w-6 h-6" />
            </div>
            <div>
              <h2 id={titleId} className="text-lg font-bold text-slate-800 capitalize">Generate {INTENT_LABELS[intent]} with AI</h2>
              <p className="text-xs text-slate-500 mt-0.5">{tAi('sparkle.modalSubtitle')}</p>
            </div>
          </div>
          <button onClick={onClose} aria-label="Close" className="text-slate-400 hover:text-slate-600"><X className="w-5 h-5" /></button>
        </div>

        <div className="p-6 space-y-4">
          {/* Context input */}
          <div>
            <label htmlFor={contextId} className="block text-xs font-bold text-slate-700 mb-1.5">What's this about?</label>
            <textarea
              id={contextId}
              ref={textareaRef}
              value={context}
              onChange={(e) => setContext(e.target.value)}
              placeholder={tPlaceholder(intentPlaceholderKey(intent, tenantCopy.vertical, tenantCopy.verticalKnown))}
              rows={3}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-violet-400"
            />
            <p className="text-[10px] text-slate-400 mt-1">
              Be specific — names, numbers, hours, the actual menu item. The more real detail you give, the better the copy.
            </p>
          </div>

          {/* Tone picker */}
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">Tone</label>
            <div className="flex flex-wrap gap-1.5">
              {(['casual', 'energetic', 'elegant', 'playful', 'serious'] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setTone(t)}
                  className={`text-[11px] font-bold uppercase tracking-wider px-2.5 py-1 rounded transition-colors ${
                    tone === t
                      ? 'bg-violet-600 text-white shadow-sm'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  {t}
                </button>
              ))}
            </div>
          </div>

          {/* Generate button */}
          <button
            onClick={run}
            disabled={running || !context.trim()}
            className="w-full px-4 py-2.5 rounded-lg bg-gradient-to-r from-violet-600 to-fuchsia-600 text-white text-sm font-bold inline-flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed hover:from-violet-700 hover:to-fuchsia-700 transition-all"
          >
            {running ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
            {running ? 'Generating…' : options.length > 0 ? 'Regenerate' : 'Generate 3 options'}
          </button>

          {error && (
            <div className="rounded-lg bg-rose-50 border border-rose-200 p-3 text-xs text-rose-800 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" /> {error}
            </div>
          )}

          {/* Options */}
          {options.length > 0 && (
            <div className="space-y-2">
              <h3 className="text-xs font-bold text-slate-700 flex items-center gap-2">
                <RefreshCw className="w-3.5 h-3.5" /> Pick one — click to use
              </h3>
              {options.map((opt, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => onPick(opt.text)}
                  className="w-full text-left rounded-lg border-2 border-slate-200 hover:border-violet-400 hover:bg-violet-50/40 p-3 text-sm text-slate-800 transition-all"
                >
                  <div className="flex items-start gap-2">
                    <span className="flex-shrink-0 w-6 h-6 rounded-full bg-violet-100 text-violet-700 text-[11px] font-bold flex items-center justify-center">
                      {i + 1}
                    </span>
                    <span className="flex-1 leading-relaxed">{opt.text}</span>
                  </div>
                </button>
              ))}
            </div>
          )}

          <p className="text-[10px] text-slate-400 text-center pt-2">
            {/* 2026-10-11 — vendor-neutral: AI is routed across several vendors
                (apps/api/src/ai/ai-model-catalog.ts), so naming one was wrong. */}
            {usageBadgeText() || tAi('includedFooter')}
          </p>
        </div>

        {/*
          Cap-reached overlay. Replaces the form area with a friendly
          upgrade prompt. The "Connect provider key" link drops the
          operator on Settings → Brand kit + AI provider; the BYOK
          card there walks them through the Anthropic / OpenAI key
          paste flow. RESTRICTED_VIEWER + CONTRIBUTOR can't reach
          that page so they see only the wait-message.
        */}
        {planRequired && (
          <div className="absolute top-0 right-0 bottom-0 left-0 bg-white rounded-2xl flex flex-col items-center justify-center p-6" data-testid="ai-plan-overlay">
            <AiPlanUpsell addonCents={usage?.aiAddonMonthlyCents} className="max-w-md w-full" />
            <button
              onClick={onClose}
              type="button"
              className="mt-3 px-4 py-2 rounded-lg bg-slate-100 text-slate-700 text-sm font-bold hover:bg-slate-200"
            >
              {tAi('credits.sheet.close')}
            </button>
          </div>
        )}
        {capHit && (
          <div className="absolute inset-0 bg-white/95 backdrop-blur-sm rounded-2xl flex flex-col items-center justify-center p-6 text-center">
            <div className="w-16 h-16 rounded-full bg-gradient-to-br from-amber-400 to-orange-500 flex items-center justify-center text-white mb-4">
              <Zap className="w-8 h-8" />
            </div>
            <h3 className="text-lg font-bold text-slate-900 mb-1">
              This month&apos;s included AI is used up
            </h3>
            <p className="text-sm text-slate-600 max-w-md leading-relaxed mb-5">
              Your plan includes AI for every screen you run, shared across your locations.
              {usage?.resetAt
                ? ` It resets ${new Date(usage.resetAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' })}.`
                : ''}
              {' '}Connect your own Anthropic, OpenAI or Google key in Settings to keep going — you pay your provider directly, with no limit here.
            </p>
            <div className="flex gap-2">
              <a
                href={aiSettingsHref}
                target="_blank"
                rel="noopener noreferrer"
                className="px-4 py-2 rounded-lg bg-gradient-to-r from-violet-600 to-fuchsia-600 text-white text-sm font-bold hover:from-violet-700 hover:to-fuchsia-700"
              >
                Open Settings
              </a>
              <button
                onClick={onClose}
                type="button"
                className="px-4 py-2 rounded-lg bg-slate-100 text-slate-700 text-sm font-bold hover:bg-slate-200"
              >
                Got it
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
