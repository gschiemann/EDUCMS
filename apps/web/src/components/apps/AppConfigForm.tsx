"use client";

/**
 * AppConfigForm — per-app config form + live preview + confirm.
 *
 * Renders generic fields from `app.configSchema`, builds a live zone config
 * on every keystroke via `app.build(values)`, and shows that config through
 * the SAME WidgetPreview component the canvas itself uses — so "what you
 * see in this form" and "what lands on the canvas" cannot drift apart.
 *
 * Confirm calls the identical addZone + updateZone sequence
 * VariantPicker.handlePick uses (apps/web/src/components/template-builder/
 * VariantPicker.tsx), so an Apps-added zone is a completely normal zone to
 * the rest of the builder — undo/redo, Properties panel, layers, save.
 *
 * World-class build (2026-07-01, see docs/research/2026-06-30-app-library/
 * 20-WORLDCLASS-BUILD-PLAN.md Tier 1): accepts `initialValues` for the
 * paste-first handoff, renders the WEBPAGE preview LIVE (debounced) instead
 * of a fake mockup, shows a numbered setup checklist instead of one prose
 * paragraph, and threads a smart `defaultSize` into addZone so an app
 * doesn't land as the same generic 40x30 box every time.
 *
 * Tier 2 (2026-07-01, see 20-WORLDCLASS-BUILD-PLAN.md Tier 2 "Finished-
 * board-per-app"): below the plain "Add to canvas" fast path, this form now
 * offers (a) 2-3 curated `app.starterLayouts` thumbnails that drop a WHOLE
 * multi-zone, on-brand board instead of one bare zone, and (b) a "✨ Design
 * one with AI" button that calls the SAME AI Designer pipeline the
 * Templates page's full-template generator uses (generate-designer/
 * candidates) to author a bespoke board featuring this app's content, then
 * adds the winning candidate as a single EXTERNAL_HTML zone. Both are
 * pure additions to the existing addZone/updateZone confirm path — neither
 * touches how "Add to canvas" already works.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ExternalLink, AlertTriangle, Loader2, Sparkles, LayoutTemplate } from 'lucide-react';
import dynamic from 'next/dynamic';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';

// Bundle-split step 2 (2026-07-20): WidgetRenderer is the widget world —
// a ~3.4 MB chunk when bundled statically. Load it on demand so this
// dashboard surface's first paint doesn't parse every widget theme. Same
// pattern as ScaledTemplateThumbnail (the repo's blessed dynamic mount).
// Player + board routes intentionally keep STATIC imports (offline
// life-safety rendering must never wait on a lazy chunk).
const WidgetPreview = dynamic(
  () => import('@/components/widgets/WidgetRenderer').then((m) => ({ default: m.WidgetPreview })),
  { ssr: false, loading: () => null },
);
import { apiFetch } from '@/lib/api-client';
import { useBuilderStore } from '@/components/template-builder/useBuilderStore';
import { beginDesignWork, beginZoneUpload, designStillOpen, zoneUploadTarget } from '@/components/template-builder/upload-intent';
import { useTenant, useGenerateDesignerCandidates } from '@/hooks/use-api';
import { aiNotStartedText } from '@/lib/ai-plan';
import { useTenantCopy } from '@/hooks/use-tenant-copy';
import { getAiStatusSource } from '@/components/ai/AiGenerateButton';
import type { AppDefinition, AppFieldSchema, AppStarterLayout } from './app-registry';
import { buildApp } from './build-app';
import {
  appDefaultValues,
  applyAppToZone,
  applyStarterLayout,
  planStarterLayout,
  removeAppZone,
  takeAppSetupFocus,
  APP_SETUP_FOCUS_EVENT,
  WIDGET_TYPE_DEFAULT_SIZE,
} from './app-zone';
import { AppIcon } from './ConciergeAppSuggestions';
import { rememberConnectReturn } from '@/lib/connect-return';
import { isUsableWebUrl } from './url-transforms';
import {
  fetchGoogleReviewsStatus,
  searchGooglePlaces,
  type GoogleReviewCandidate,
} from '@/lib/reviews/google-reviews-client';

// Defaults + the per-widget smart-placement sizes moved to app-zone.ts
// (2026-10-12) so the click/drag-to-add path and this form agree.
const defaultValues = appDefaultValues;

const URL_DEBOUNCE_MS = 600;

export function AppConfigForm({
  app, onBack, onDone, initialValues, zoneId, embedded, cancelLabel,
}: {
  app: AppDefinition;
  onBack: () => void;
  onDone: () => void;
  /** 2026-10-12 — set up an app zone that is ALREADY on the canvas (the
   *  Properties panel's setup card). Confirm writes into this zone instead of
   *  adding a new one; a finished layout / AI board replaces it. */
  zoneId?: string;
  /** Rendered inside another scrolling panel (Properties): no own scroller,
   *  no back chevron. */
  embedded?: boolean;
  /** Footer's secondary button copy (default "Cancel"). */
  cancelLabel?: string;
  /** Seed values from the paste-first detector or a Concierge suggestion —
   *  merged over the schema's own defaults so e.g. a pasted YouTube link
   *  arrives already in the `url` field and "Add to canvas" is instantly
   *  live (required field already satisfied). */
  initialValues?: Record<string, string>;
}) {
  const tApps = useTranslations('builderApps');
  const addZone = useBuilderStore((s) => s.addZone);
  const updateZone = useBuilderStore((s) => s.updateZone);
  const select = useBuilderStore((s) => s.select);

  const [values, setValues] = useState<Record<string, string>>(() => defaultValues(app, initialValues));
  const [touched, setTouched] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const formRef = useRef<HTMLDivElement>(null);
  const [flashField, setFlashField] = useState<string | null>(null);

  // a11y — focus the form heading on open so a keyboard/SR user's reading
  // position isn't orphaned on a card that just unmounted (2026-07-01
  // discovery/mobile/a11y workstream). NOT in Properties (embedded): that
  // form mounts whenever a pending app zone is merely SELECTED, and taking
  // focus there would steal the canvas's keyboard (Delete, arrow nudges).
  useEffect(() => {
    if (!embedded) headingRef.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // "Set up <App>" (canvas card), a fresh drop, or a finished layout asks for
  // the caret in the app's first field — scrolled into view and briefly
  // highlighted, so the click visibly lands somewhere (2026-10-12: "i click
  // setup and nothing happens").
  const focusKey = (app.configSchema.find((f) => f.required) ?? app.configSchema[0])?.key;
  useEffect(() => {
    if (!zoneId || !focusKey) return;
    const focusFirstField = () => {
      const wrap = formRef.current?.querySelector<HTMLElement>(`[data-app-field="${focusKey}"]`);
      if (!wrap) return;
      wrap.scrollIntoView({ block: 'center', behavior: 'smooth' });
      const target = wrap.querySelector<HTMLElement>('input, select, textarea, button');
      target?.focus({ preventScroll: true });
      setFlashField(focusKey);
      window.setTimeout(() => setFlashField(null), 1600);
    };
    if (takeAppSetupFocus(zoneId)) window.setTimeout(focusFirstField, 0);
    const onRequest = (e: Event) => {
      const detail = (e as CustomEvent<{ zoneId?: string }>).detail;
      if (detail?.zoneId !== zoneId) return;
      takeAppSetupFocus(zoneId);
      focusFirstField();
    };
    window.addEventListener(APP_SETUP_FOCUS_EVENT, onRequest);
    return () => window.removeEventListener(APP_SETUP_FOCUS_EVENT, onRequest);
  }, [zoneId, focusKey]);

  const setField = (key: string, v: string) => setValues((prev) => ({ ...prev, [key]: v }));

  // Cheap Concierge seed (zero-typing) — Weather's `location` and Maps'
  // `query` are literally already on file from onboarding (Tenant.address).
  // Only fills an EMPTY field the operator hasn't touched yet — never
  // clobbers a paste-first prefill or anything they've already typed.
  const { data: tenant } = useTenant() as { data?: { address?: string | null } };
  const tenantAddress = tenant?.address ?? undefined;
  useEffect(() => {
    if (!tenantAddress) return;
    if (app.id === 'weather' && !values.location?.trim()) {
      setField('location', tenantAddress);
    } else if (app.id === 'google-maps' && !values.query?.trim()) {
      setField('query', tenantAddress);
    }
    // Only re-run if the tenant address or the target app changes — not on
    // every keystroke (setField intentionally omitted from deps).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [app.id, tenantAddress]);

  // M6-1 (2026-09-12): this used to be a bare `app.build(values)` in a
  // try/catch that returned `{ widgetType:'WEBPAGE', defaultConfig:{} }` —
  // a parse ERROR became a "successful" EMPTY config, and the green Add
  // button wrote it to the canvas. `buildApp` returns ok/not-ok instead, so
  // a link that can't work is a visible reason, never a blank zone.
  const outcome = useMemo(() => buildApp(app, values), [app, values]);
  // Preview-only view of what build() produced. `outcome.preview` exists
  // solely so a half-filled form still previews; it is NEVER written to a
  // zone (every write path below re-runs buildApp and uses ITS payload).
  const built: { widgetType: string; defaultConfig: Record<string, unknown> } | null =
    outcome.ok
      ? { widgetType: outcome.widgetType, defaultConfig: outcome.defaultConfig }
      : outcome.code === 'missing' && outcome.preview
        ? outcome.preview
        : null;
  /** The one sentence that explains why Add is disabled, when the operator
   *  has actually typed something. 'missing' keeps the form's existing
   *  "Paste your X to continue" copy; 'coming-soon' has its own panel. */
  const blockingReason =
    !outcome.ok && outcome.code === 'invalid'
      ? (outcome.reasonKey ? tApps(outcome.reasonKey) : outcome.reason)
      : null;
  /** What the preview pane says when there is nothing truthful to draw.
   *  Only read when `built` is null. */
  const previewNotice: { text: string; tone: 'calm' | 'warn' } =
    outcome.ok || outcome.code === 'missing'
      ? { text: 'Paste a link above to preview it here.', tone: 'calm' }
      : { text: blockingReason ?? outcome.reason, tone: 'warn' };

  // Live-preview truthfulness — for WEBPAGE-backed apps (Slides, Sheets,
  // Canva, PowerPoint, Maps, Calendar, Web URL) the config-form preview used
  // to always render a FAKE browser mockup ("Web content will load here"),
  // never the operator's actual page. Debounce so we don't hammer the
  // SSRF-guarded proxy on every keystroke — only fire once the built URL is
  // a real https URL and has settled for URL_DEBOUNCE_MS.
  const builtUrl = built?.defaultConfig.url;
  const previewUrl: string = built?.widgetType === 'WEBPAGE' && typeof builtUrl === 'string' ? builtUrl : '';
  const isWebpagePreview = built?.widgetType === 'WEBPAGE';
  const [debouncedPreviewUrl, setDebouncedPreviewUrl] = useState('');
  const [previewLoading, setPreviewLoading] = useState(false);
  useEffect(() => {
    if (!isWebpagePreview) { setDebouncedPreviewUrl(''); setPreviewLoading(false); return; }
    if (!isUsableWebUrl(previewUrl)) { setDebouncedPreviewUrl(''); setPreviewLoading(false); return; }
    setPreviewLoading(true);
    const t = setTimeout(() => {
      setDebouncedPreviewUrl(previewUrl);
      setPreviewLoading(false);
    }, URL_DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [previewUrl, isWebpagePreview]);

  const showLiveWebpagePreview = isWebpagePreview && !!debouncedPreviewUrl;
  // STREAMING (YouTube/Vimeo/Twitch) already renders a real iframe at
  // live=false too (IframeStream only gates autoplay on `live`), so it's
  // truthful without any of this — only WEBPAGE needed the live flag.
  const previewLive = isWebpagePreview ? showLiveWebpagePreview : false;

  const requiredFields = app.configSchema.filter((f) => f.required);
  const missingRequired = requiredFields.filter((f) => !values[f.key]?.trim());
  const canConfirm = outcome.ok;
  const firstMissingLabel = missingRequired[0]?.label;

  const handleConfirm = () => {
    // Re-validate at the boundary that WRITES the zone. `canConfirm` is UI
    // state; UI state is not enforcement (M6-1).
    const fresh = buildApp(app, values);
    if (!fresh.ok) { setTouched(true); return; }
    if (zoneId) {
      if (applyAppToZone(zoneId, app, values)) { select(zoneId); onDone(); }
      return;
    }
    const size = app.defaultSize ?? WIDGET_TYPE_DEFAULT_SIZE[fresh.widgetType];
    const id = addZone(fresh.widgetType, undefined, size);
    updateZone(id, { defaultConfig: fresh.defaultConfig });
    // Keep the new zone selected (addZone already does this) and make sure
    // it's the one the operator's eyes land on — post-add focus-race fix
    // (placement-post-add workstream): ONE deterministic outcome instead of
    // a panel-reset racing an implicit properties-switch. Selecting here
    // again (cheap no-op if unchanged) plus onDone() closing the Apps form
    // is what hands off to BuilderShell's selection-subscription, which
    // switches to Properties — the operator lands directly on the field
    // editor for what they just added.
    select(id);
    onDone();
  };

  // ── Tier 2: Finished layouts (curated) ─────────────────────────────────
  // Adds the WHOLE multi-zone composition in one click instead of a bare
  // zone. Each zone in `layout.zones` either carries its own widgetType
  // (the complementary title bar / clock / accent strip) or omits it to
  // mean "this app's own widget here" — in which case it gets the app's
  // live `built` config (so the operator's already-typed URL/location/etc.
  // rides straight into the layout, exactly like plain "Add to canvas").
  // 2026-10-12 (owner: "the full bleed settings in the side bar … dont do
  // anything"). The cards were DISABLED until a valid link was typed, so a
  // click on them did nothing at all. A layout now always builds: with a
  // link the app is live in it; without one its slot is a "Set up <App>"
  // zone and the caret lands in the link field. One undo step (app-zone.ts).
  const handleStarterLayout = (layout: AppStarterLayout) => {
    const id = applyStarterLayout(app, layout, values, zoneId ? { replaceZoneId: zoneId } : undefined);
    if (id) onDone();
  };

  // ── Tier 2: "Design one with AI" ────────────────────────────────────────
  // Reuses the EXISTING AI Designer pipeline (the same generate-designer/
  // candidates endpoint the Templates page's full-template generator
  // calls) — no new AI plumbing. Runs on the tenant's BYOK creative-tier
  // key (never the platform Tier-1 key), so it degrades to a hidden button
  // exactly like the sparkle button when no provider is configured.
  const tenantCopy = useTenantCopy();
  const screenWidth = useBuilderStore((s) => s.meta.screenWidth);
  const screenHeight = useBuilderStore((s) => s.meta.screenHeight);
  const [aiStatus, setAiStatus] = useState<'loading' | 'none' | 'available'>('loading');
  useEffect(() => {
    let alive = true;
    getAiStatusSource().then((src) => { if (alive) setAiStatus(src === 'none' ? 'none' : 'available'); });
    return () => { alive = false; };
  }, []);
  const generateDesigner = useGenerateDesignerCandidates();
  const tPanel = useTranslations('builderPanel');
  const tPlan = useTranslations('aiPlan');
  const [aiDesignError, setAiDesignError] = useState<string | null>(null);
  const handleDesignWithAi = async () => {
    if (!buildApp(app, values).ok) { setTouched(true); return; }
    setAiDesignError(null);
    // The design takes a while: it lands only in the design it was asked for
    // (upload-intent.ts). Setting up an app zone, it replaces that zone only
    // if the zone is still there as it was (not removed, not turned into
    // another widget, not replaced by a layout meanwhile).
    const design = beginDesignWork();
    const intent = zoneId ? beginZoneUpload(zoneId, 'add') : null;
    try {
      const res = await generateDesigner.mutateAsync({
        prompt: `A finished, on-brand signage board featuring ${app.name}: ${app.blurb}`,
        screenWidth,
        screenHeight,
        vertical: (tenantCopy.vertical || 'venue').toLowerCase(),
        count: 1,
      });
      const board = res?.candidates?.[0];
      if (!board?.html) {
        setAiDesignError('The AI returned no design. Try again in a moment.');
        return;
      }
      // An AI design is kept nowhere else (a picture that loses is still in
      // the library): one that is not added is said out loud, never dropped
      // in silence.
      if (!designStillOpen(design)) { toast(tPanel('aiDesignNotAdded')); return; }
      const target = intent ? zoneUploadTarget(intent) : null;
      // The zone it was asked for is gone (or became something else): the
      // board it would have replaced is not dropped on top of whatever is there.
      if (intent && !target) { toast(tPanel('aiDesignNotAdded')); return; }
      if (target) removeAppZone(target);
      const id = addZone('EXTERNAL_HTML', undefined, { w: 100, h: 100 });
      updateZone(id, { x: 0, y: 0, width: 100, height: 100, zIndex: 1, defaultConfig: { html: board.html } });
      select(id);
      onDone();
    } catch (e: unknown) {
      const status = e && typeof e === 'object' && 'status' in e ? (e as { status?: number }).status : undefined;
      const notStarted = aiNotStartedText(tPlan, e);
      if (notStarted) setAiDesignError(notStarted);
      else if (status === 402) setAiDesignError('AI generation limit reached for now — try again later.');
      else if (status === 403) setAiDesignError("Your role can't generate AI boards — ask an admin.");
      else setAiDesignError('Could not reach the AI service. Try again.');
    }
  };

  return (
    <div
      ref={formRef}
      className={embedded ? 'flex flex-col rounded-xl border-2 border-indigo-200 bg-white overflow-hidden' : 'flex flex-col h-full min-h-0 overflow-hidden'}
      data-app-setup={zoneId ? app.id : undefined}
    >
      {/* Header */}
      <div className="px-4 py-3 border-b border-slate-100 shrink-0 flex items-center gap-2">
        {!embedded && (
          <button
            type="button"
            onClick={onBack}
            className="p-1 rounded hover:bg-slate-100 text-slate-500"
            aria-label="Back to Apps"
          >
            <ChevronLeft className="w-4 h-4" aria-hidden />
          </button>
        )}
        <h2 ref={headingRef} tabIndex={-1} className="text-sm font-bold text-slate-800 truncate flex-1 focus:outline-none">
          {zoneId ? tApps('setUpApp', { app: app.name }) : app.name}
        </h2>
      </div>

      {/* Embedded (Properties setup card): the link field comes FIRST — it is
          the one thing the operator came to do — and the preview only once
          there is something real to preview. */}
      <div className={embedded ? 'flex flex-col' : 'flex-1 overflow-y-auto'}>
        {/* Live preview — same WidgetPreview the canvas renders, so this is
            a truthful preview, not a mockup that can drift from reality.
            For WEBPAGE apps this now renders the operator's ACTUAL page
            (through the SSRF-guarded proxy) once the URL is valid, instead
            of a fake browser-chrome placeholder.

            task #290 (2026-07-03): `live={previewLive}` is a BUILDER
            signal here (gates WEBPAGE iframe autoplay-equivalent loading),
            not a player one — this pane is the App Library's config-time
            preview, never a scheduled screen. Deliberately NO
            `renderSurface` prop: that's reserved for the two components
            that render a REAL screen (player/page.tsx, TouchOverlay.tsx).
            Today no App Library entry builds a SCOREBOARD/CTS widgetType
            (see app-registry.ts), so this can't yet reach a sport widget
            — but if one is added, omitting `renderSurface` (defaulting to
            'builder' via RenderSurfaceContext) is what keeps this preview
            on the alive SAMPLE instead of a real screen's neutral/"no
            game bound" state. Do not add `renderSurface="player"` here. */}
        <div className={`p-3 border-b border-slate-100 bg-slate-50/60 ${embedded && !outcome.ok ? 'hidden' : ''}`}>
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1.5">Live preview</div>
          <div data-template-brand="true" className="relative w-full rounded-lg overflow-hidden border border-slate-200 bg-slate-900" style={{ aspectRatio: '16 / 9' }}>
            {/* A link that can't work gets the REASON here, not a spinner
                that resolves into an empty frame (M6-1). */}
            {!built ? (
              <div className="absolute top-0 right-0 bottom-0 left-0 flex items-center justify-center text-center px-4">
                <p className={`text-[11px] leading-snug ${previewNotice.tone === 'warn' ? 'text-amber-300' : 'text-slate-400'}`}>
                  {previewNotice.text}
                </p>
              </div>
            ) : isWebpagePreview && !isUsableWebUrl(previewUrl) ? (
              <div className="absolute top-0 right-0 bottom-0 left-0 flex items-center justify-center text-center px-4">
                <p className="text-[11px] text-slate-400">Paste a link above to preview it here.</p>
              </div>
            ) : isWebpagePreview && previewLoading ? (
              <div className="absolute top-0 right-0 bottom-0 left-0 flex items-center justify-center gap-1.5 text-slate-400">
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden />
                <span className="text-[11px]">Loading preview…</span>
              </div>
            ) : (
              <WidgetPreview
                key={isWebpagePreview ? debouncedPreviewUrl : app.id}
                widgetType={built.widgetType}
                config={isWebpagePreview ? { ...built.defaultConfig, url: debouncedPreviewUrl || previewUrl } : built.defaultConfig}
                width={100}
                height={100}
                live={previewLive}
              />
            )}
          </div>
        </div>

        {/* Tier 2 — Finished layouts + "Design one with AI" (2026-07-01).
            Never shown for comingSoon apps (nothing to add). The plain
            "Add to canvas" footer button below stays the fast/default
            path — this row is a richer alternative, not a required step. */}
        {!app.comingSoon && (app.starterLayouts?.length || aiStatus === 'available') && (
          <div className="p-3 border-b border-slate-100 space-y-2">
            {app.starterLayouts && app.starterLayouts.length > 0 && (
              <div>
                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                  {tApps('layoutsHeading')}
                </div>
                <p className="text-[11px] text-slate-500 leading-snug mb-2">
                  {canConfirm ? tApps('layoutsHintReady') : tApps('layoutsHintNoLink')}
                </p>
                <div className="grid grid-cols-2 gap-2">
                  {app.starterLayouts.map((layout) => {
                    const name = layout.nameKey ? tApps(layout.nameKey) : layout.name;
                    return (
                      <button
                        key={layout.id}
                        type="button"
                        data-app-layout={layout.id}
                        onClick={() => handleStarterLayout(layout)}
                        aria-label={tApps('layoutApply', { name })}
                        className="group text-left rounded-lg border-2 overflow-hidden transition-colors border-slate-200 hover:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-400 cursor-pointer"
                      >
                        <StarterLayoutThumbnail app={app} plan={planStarterLayout(app, layout, values)} />
                        <div className="px-2 py-1.5 bg-white border-t border-slate-100 flex items-center gap-1">
                          <LayoutTemplate className="w-3 h-3 text-slate-400 shrink-0" aria-hidden />
                          <span className="text-[10px] font-semibold text-slate-600 leading-tight">{name}</span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {aiStatus === 'available' && (
              <div>
                <button
                  type="button"
                  onClick={handleDesignWithAi}
                  disabled={!canConfirm || generateDesigner.isPending}
                  title={!canConfirm ? (blockingReason ?? 'Fill in the required field above first') : 'Design a bespoke on-brand board with AI'}
                  className={`w-full flex items-center justify-center gap-1.5 py-2 rounded-lg text-xs font-bold transition-colors ${
                    canConfirm && !generateDesigner.isPending
                      ? 'bg-violet-50 text-violet-700 border-2 border-violet-200 hover:bg-violet-100 hover:border-violet-300'
                      : 'bg-slate-50 text-slate-400 border-2 border-slate-100 cursor-not-allowed'
                  }`}
                >
                  {generateDesigner.isPending ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden />
                      Designing your board…
                    </>
                  ) : (
                    <>
                      <Sparkles className="w-3.5 h-3.5" aria-hidden />
                      Design one with AI
                    </>
                  )}
                </button>
                {aiDesignError && (
                  <p className="mt-1.5 text-[10px] text-rose-500 font-semibold">{aiDesignError}</p>
                )}
              </div>
            )}
          </div>
        )}

        <div className={`p-4 space-y-4 ${embedded ? 'order-first border-b border-slate-100' : ''}`}>
          <p className="text-xs text-slate-500 leading-snug">{app.blurb}</p>

          {app.comingSoon ? (
            <div className="flex gap-2 items-start text-[11px] text-violet-800 bg-violet-50 border border-violet-200 rounded-lg px-3 py-2.5 leading-snug">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden />
              <span>
                This app isn’t ready to add yet — nothing would show on your screens. It’s listed so you know
                it’s coming; nothing will be added to your canvas from this screen.
              </span>
            </div>
          ) : (
            <>
              {app.setupSteps && app.setupSteps.length > 0 ? (
                <div className="text-slate-600 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2.5">
                  <ol className="list-decimal list-inside space-y-1 text-[11px] leading-snug">
                    {app.setupSteps.map((step, i) => (
                      <li key={i}>{step}</li>
                    ))}
                  </ol>
                  {app.helpUrl && (
                    <a
                      href={app.helpUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mt-2 inline-flex items-center gap-1 text-[11px] font-semibold text-indigo-600 hover:text-indigo-700"
                    >
                      Open it now <ExternalLink className="w-3 h-3" aria-hidden />
                    </a>
                  )}
                </div>
              ) : app.setupNote ? (
                <div className="text-[11px] text-slate-600 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2.5 leading-snug">
                  {app.setupNote}
                </div>
              ) : null}

              {app.publicExposureWarning && (
                <div className="flex gap-2 items-start text-[11px] text-amber-800 bg-amber-50/70 border border-amber-200 rounded-lg px-3 py-2 leading-snug">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden />
                  <span>{app.publicExposureWarning}</span>
                </div>
              )}

              {app.configSchema.map((field) => (
                <div
                  key={field.key}
                  data-app-field={field.key}
                  className={`rounded-lg transition-shadow duration-300 ${flashField === field.key ? 'ring-4 ring-indigo-300 ring-offset-2' : ''}`}
                >
                  <AppField
                    field={field}
                    value={values[field.key] ?? ''}
                    onChange={(v) => setField(field.key, v)}
                    // `google-place` writes TWO keys at once (the opaque id plus
                    // the human name the board's header shows), which a single
                    // string `onChange` cannot express.
                    onChangeMany={(patch) => setValues((prev) => ({ ...prev, ...patch }))}
                    pickedLabel={field.type === 'google-place' ? (values.placeName ?? '') : ''}
                    showError={!!(touched && field.required && !values[field.key]?.trim())}
                  />
                </div>
              ))}

              {app.taurusNote && (
                <p className="text-[10px] text-slate-400 leading-snug">{app.taurusNote}</p>
              )}
            </>
          )}
        </div>
      </div>

      {/* Footer confirm — same visual weight as VariantPicker's implicit
          "click a tile to add" gesture, but Apps need an explicit confirm
          since there's a form to fill first. */}
      <div className="border-t border-slate-100 p-3 shrink-0">
        {/* Why Add is off, in the operator's language and where they're
            about to click (M6-1). A blank required field keeps its own
            "Paste your X to continue" button copy instead. */}
        {blockingReason && (
          <p
            role="status"
            className="mb-2 text-[11px] leading-snug text-amber-800 bg-amber-50 border border-amber-200 rounded-md px-2.5 py-1.5"
          >
            {blockingReason}
          </p>
        )}
        <div className="flex gap-2">
          <button
            type="button"
            onClick={onBack}
            className="flex-1 py-2 rounded-lg text-xs font-bold text-slate-600 bg-slate-100 hover:bg-slate-200 transition-colors"
          >
            {cancelLabel ?? 'Cancel'}
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            disabled={!canConfirm}
            title={!canConfirm ? (blockingReason ?? (firstMissingLabel ? `${firstMissingLabel} is required` : undefined)) : undefined}
            className={`flex-[2] py-2 rounded-lg text-xs font-bold text-white transition-colors flex items-center justify-center gap-1.5 px-2 text-center ${
              canConfirm ? 'bg-indigo-600 hover:bg-indigo-700' : 'bg-slate-300 cursor-not-allowed'
            }`}
          >
            {zoneId
              ? (canConfirm || !firstMissingLabel ? tApps('saveSetup') : tApps('fillToContinue', { field: firstMissingLabel.replace(/^Your\s+/i, '') }))
              : (canConfirm || !firstMissingLabel ? 'Add to canvas' : `Paste your ${firstMissingLabel.replace(/^Your\s+/i, '')} to continue`)}
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * A layout card's picture, drawn from `planStarterLayout` — the SAME plan
 * `applyStarterLayout` builds — so what the card shows is what lands
 * (2026-10-12). Static CSS, no live widgets: the operator is choosing a
 * composition here, and a real iframe per card per app would be a mobile-perf
 * cost for nothing. The app's slot shows the app's mark, a title zone shows
 * its words on the brand colour, a clock panel shows a time and date line.
 */
function StarterLayoutThumbnail({ app, plan }: { app: AppDefinition; plan: ReturnType<typeof planStarterLayout> }) {
  return (
    <div data-template-brand="true" className="relative w-full bg-slate-100 overflow-hidden" style={{ aspectRatio: '16 / 9' }} aria-hidden>
      {plan.map((z, i) => {
        const box = { left: `${z.x}%`, top: `${z.y}%`, width: `${z.width}%`, height: `${z.height}%` } as const;
        if (z.role === 'app') {
          return (
            <div key={i} className="absolute flex items-center justify-center bg-slate-800 text-slate-200" style={box}>
              <AppIcon appId={app.id} name={app.icon} className="w-4 h-4 opacity-80" />
            </div>
          );
        }
        if (z.role === 'title') {
          return (
            <div
              key={i}
              className="absolute flex items-center justify-center overflow-hidden px-0.5"
              style={{ ...box, background: 'var(--brand-primary, #4f46e5)', color: 'var(--brand-primary-ink, #fff)' }}
            >
              <span className="text-[7px] font-bold leading-none truncate" style={{ fontFamily: 'var(--brand-font-heading)' }}>
                {String(z.defaultConfig.content ?? '')}
              </span>
            </div>
          );
        }
        if (z.role === 'clock') {
          return (
            <div
              key={i}
              className="absolute flex flex-col items-center justify-center"
              style={{ ...box, background: 'var(--brand-primary, #4f46e5)', color: 'var(--brand-primary-ink, #fff)' }}
            >
              <span className="text-[8px] font-extrabold leading-none tabular-nums">10:42</span>
              <span className="mt-0.5 block h-[2px] w-1/2 rounded bg-current opacity-50" />
            </div>
          );
        }
        return <div key={i} className="absolute bg-slate-300" style={box} />;
      })}
    </div>
  );
}

/**
 * SocialConnectionField — the picker for a connected Instagram / Facebook
 * account (2026-09-12).
 *
 * Why this is not a text input: Instagram and Facebook posts need an OAuth
 * credential the API holds. A pasted profile URL authorises nothing, so a URL
 * field here would put a zone on the canvas that can never show a post — the
 * exact defect the connector replaced.
 *
 * Three states, each honest:
 *   • the deploy has no Meta app keys  → tell the operator who can fix it.
 *     `GET /integrations/social/status` answers `{enabled:false, missing:[…]}`
 *     rather than throwing, which is what makes this state reachable at all.
 *   • the tenant has no connection yet → a Connect button that opens Meta's
 *     own consent screen (`/integrations/social/oauth/:provider/authorize`
 *     returns the URL; the API minted the CSRF nonce server-side).
 *   • connections exist               → pick one.
 */
function SocialConnectionField({
  field, value, onChange, onChangeMany, showError,
}: {
  field: AppFieldSchema;
  value: string;
  onChange: (v: string) => void;
  onChangeMany: (patch: Record<string, string>) => void;
  showError: boolean;
}) {
  const provider = field.provider === 'facebook' ? 'facebook' : 'instagram';
  const providerName = provider === 'facebook' ? 'Facebook Page' : 'Instagram';
  const labelId = `app-field-${field.key}`;

  const [state, setState] = useState<{
    phase: 'loading' | 'ready' | 'unconfigured' | 'error';
    missing: string[];
    connections: Array<{ id: string; displayName: string | null; status: string }>;
  }>({ phase: 'loading', missing: [], connections: [] });
  const [connecting, setConnecting] = useState(false);
  const [connectError, setConnectError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const tApps = useTranslations('builderApps');

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const status = await apiFetch<{
          providers?: Array<{ id: string; enabled: boolean; missing: string[] }>;
        }>('/integrations/social/status');
        const mine = (status?.providers || []).find((p) => p.id === provider);
        if (cancelled) return;
        if (mine && !mine.enabled) {
          setState({ phase: 'unconfigured', missing: mine.missing || [], connections: [] });
          return;
        }
        const rows = await apiFetch<Array<{ id: string; displayName: string | null; status: string }>>(
          `/integrations/social/connections?provider=${provider}`,
        );
        if (cancelled) return;
        setState({ phase: 'ready', missing: [], connections: Array.isArray(rows) ? rows : [] });
      } catch {
        if (!cancelled) setState({ phase: 'error', missing: [], connections: [] });
      }
    })();
    return () => { cancelled = true; };
  }, [provider, attempt]);

  const startConnect = async () => {
    setConnecting(true);
    setConnectError(null);
    try {
      const r = await apiFetch<{ url: string }>(`/integrations/social/oauth/${provider}/authorize`);
      rememberConnectReturn(window.location.pathname + window.location.search);
      window.location.href = r.url;
    } catch (e) {
      setConnectError(e instanceof Error ? e.message : String(e));
      setConnecting(false);
    }
  };

  return (
    <div>
      <label htmlFor={labelId} className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1">
        {field.label}{field.required && <span className="text-rose-500 ml-0.5">*</span>}
      </label>

      {state.phase === 'loading' && (
        <p className="text-xs text-slate-400">Checking your connected accounts…</p>
      )}

      {state.phase === 'unconfigured' && (
        <p className="text-[11px] text-amber-800 bg-amber-50/70 border border-amber-200 rounded-lg px-3 py-2 leading-snug">
          Ask your admin to add the Meta app keys
          {state.missing.length > 0 ? ` (${state.missing.join(' / ')})` : ''} before connecting {providerName}.
        </p>
      )}

      {state.phase === 'error' && (
        <div className="flex items-center gap-2">
          <p className="text-[11px] text-slate-500 flex-1">
            Couldn’t check your connected accounts just now. Try again in a moment.
          </p>
          <button
            type="button"
            onClick={() => { setState({ phase: 'loading', missing: [], connections: [] }); setAttempt((n) => n + 1); }}
            className="shrink-0 px-2.5 py-1 text-[11px] font-bold rounded-md border border-slate-200 text-slate-600 hover:bg-slate-50"
          >
            {tApps('retry')}
          </button>
        </div>
      )}

      {state.phase === 'ready' && state.connections.length === 0 && (
        <div className="space-y-2">
          <button
            type="button"
            onClick={startConnect}
            disabled={connecting}
            className="w-full px-3 py-2 text-xs font-bold rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-50 inline-flex items-center justify-center"
          >
            {connecting && <Loader2 className="w-3 h-3 animate-spin mr-1.5" aria-hidden />}
            {provider === 'facebook' ? 'Connect a Facebook Page' : 'Connect Instagram'}
          </button>
          {connectError && <p className="text-[10px] text-rose-500 font-semibold">{connectError}</p>}
        </div>
      )}

      {state.phase === 'ready' && state.connections.length > 0 && (
        <select
          id={labelId}
          value={value}
          onChange={(e) => {
            const id = e.target.value;
            const picked = state.connections.find((c) => c.id === id);
            // Write the label alongside the id so the zone can name the
            // account before the first fetch resolves.
            onChangeMany({ [field.key]: id, accountLabel: picked?.displayName || '' });
            onChange(id);
          }}
          className={`w-full px-2.5 py-1.5 text-xs border rounded-md focus:outline-none focus:ring-2 focus:ring-indigo-400 bg-white ${showError ? 'border-rose-400' : 'border-slate-200'}`}
        >
          <option value="">Choose an account…</option>
          {state.connections.map((c) => (
            <option key={c.id} value={c.id}>
              {c.displayName || c.id}
              {c.status !== 'ACTIVE' ? ` — ${c.status.toLowerCase()}` : ''}
            </option>
          ))}
        </select>
      )}

      {field.help && <p className="mt-1 text-[10px] text-slate-400 leading-snug">{field.help}</p>}
      {showError && <p className="mt-1 text-[10px] text-rose-500 font-semibold">This field is required.</p>}
    </div>
  );
}

function AppField({
  field, value, onChange, onChangeMany, pickedLabel, showError,
}: {
  field: AppFieldSchema;
  value: string;
  onChange: (v: string) => void;
  /** `google-place` and `social-connection` each write TWO keys at once (an id plus a display name). */
  onChangeMany: (patch: Record<string, string>) => void;
  /** Only `google-place` uses this — the name of the currently picked row. */
  pickedLabel?: string;
  showError: boolean;
}) {
  const tApps = useTranslations('builderApps');
  const labelId = `app-field-${field.key}`;
  if (field.type === 'google-place') {
    return (
      <GooglePlaceField
        field={field}
        value={value}
        pickedLabel={pickedLabel ?? ''}
        onPick={(placeId, placeName) => onChangeMany({ [field.key]: placeId, placeName })}
      />
    );
  }
  if (field.type === 'social-connection') {
    return (
      <SocialConnectionField
        field={field}
        value={value}
        onChange={onChange}
        onChangeMany={onChangeMany}
        showError={showError}
      />
    );
  }
  return (
    <div>
      <label htmlFor={labelId} className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1">
        {field.label}{field.required && <span className="text-rose-500 ml-0.5">*</span>}
      </label>
      {field.type === 'textarea' ? (
        <textarea
          id={labelId}
          value={value}
          placeholder={field.placeholder}
          onChange={(e) => onChange(e.target.value)}
          rows={3}
          className={`w-full px-2.5 py-1.5 text-xs border rounded-md focus:outline-none focus:ring-2 focus:ring-indigo-400 ${showError ? 'border-rose-400' : 'border-slate-200'}`}
        />
      ) : field.type === 'select' ? (
        <select
          id={labelId}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className={`w-full px-2.5 py-1.5 text-xs border rounded-md focus:outline-none focus:ring-2 focus:ring-indigo-400 bg-white ${showError ? 'border-rose-400' : 'border-slate-200'}`}
        >
          {(field.options || []).map((opt) => (
            <option key={opt.value} value={opt.value}>{opt.label}</option>
          ))}
        </select>
      ) : field.type === 'checkbox' ? (
        <label className="flex items-center gap-2 text-xs text-slate-600 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={value === 'true' || value === '1'}
            onChange={(e) => onChange(e.target.checked ? 'true' : 'false')}
            className="w-3.5 h-3.5"
          />
          {field.help || 'Enabled'}
        </label>
      ) : (
        <input
          id={labelId}
          type={field.type === 'number' ? 'number' : field.type === 'url' ? 'url' : field.type === 'date' ? 'date' : 'text'}
          value={value}
          placeholder={field.placeholder}
          onChange={(e) => onChange(e.target.value)}
          className={`w-full px-2.5 py-1.5 text-xs border rounded-md focus:outline-none focus:ring-2 focus:ring-indigo-400 ${showError ? 'border-rose-400' : 'border-slate-200'}`}
        />
      )}
      {(field.helpKey || field.help) && field.type !== 'checkbox' && (
        <p className="mt-1 text-[11px] text-slate-500 leading-snug flex items-start gap-1">
          {field.helpKey ? tApps(field.helpKey) : field.help}
        </p>
      )}
      {showError && (
        <p className="mt-1 text-[10px] text-rose-500 font-semibold">This field is required.</p>
      )}
      {field.type === 'url' && value.trim() && /^https?:\/\//i.test(value.trim()) === false && !value.includes('@') && (
        <p className="mt-1 text-[10px] text-slate-400 flex items-center gap-1">
          <ExternalLink className="w-2.5 h-2.5" aria-hidden /> We’ll add https:// automatically if you leave it off.
        </p>
      )}
    </div>
  );
}

/**
 * `google-place` — the one field whose value the operator cannot type.
 *
 * A Google place id looks like `ChIJ_fixture_place_id_0000000000`. Asking for it in
 * a text box would mean sending an operator to Google's developer docs to find
 * a token, which is exactly the "you need an IT consultant" experience the
 * Concierge exists to delete. So this searches by BUSINESS NAME through
 * `POST /api/v1/integrations/google-reviews/places/search` (server-side, our
 * key) and stores the id plus the name behind the scenes.
 *
 * WHEN THE DEPLOY HAS NO KEY it shows the prerequisite INSTEAD of the search
 * box. A search box that can only ever return nothing is worse than no search
 * box: it makes a missing API key look like a business that Google has never
 * heard of. The status call answering `null` (we could not find out) still
 * shows the box — not knowing is not the same as knowing it is off.
 */
function GooglePlaceField({
  field,
  value,
  pickedLabel,
  onPick,
}: {
  field: AppFieldSchema;
  value: string;
  pickedLabel: string;
  onPick: (placeId: string, placeName: string) => void;
}) {
  const inputId = `app-field-${field.key}`;
  const [enabled, setEnabled] = useState<boolean | null | 'loading'>('loading');
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<GoogleReviewCandidate[]>([]);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    fetchGoogleReviewsStatus().then((v) => {
      if (alive) setEnabled(v);
    });
    return () => {
      alive = false;
    };
  }, []);

  // Debounced so a typed business name is one search, not one per keystroke —
  // each search is a billed Google Text Search call.
  useEffect(() => {
    const q = query.trim();
    if (q.length < 3) {
      setResults([]);
      setSearching(false);
      return;
    }
    setSearching(true);
    setError(null);
    const t = setTimeout(() => {
      searchGooglePlaces(q)
        .then((rows) => {
          setResults(rows);
          setSearching(false);
        })
        .catch(() => {
          setResults([]);
          setSearching(false);
          setError('Couldn’t reach Google just now. Try that search again in a moment.');
        });
    }, 450);
    return () => clearTimeout(t);
  }, [query]);

  if (enabled === false) {
    return (
      <div>
        <p className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1">{field.label}</p>
        <div className="flex gap-2 items-start text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2.5 leading-snug">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden />
          <span>Ask your admin to add a Google Maps API key with Places API (New) enabled.</span>
        </div>
      </div>
    );
  }

  if (value && pickedLabel) {
    return (
      <div>
        <p className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1">{field.label}</p>
        <div className="flex items-center justify-between rounded-md border border-slate-200 bg-slate-50 px-2.5 py-2">
          <span className="text-xs font-semibold text-slate-800 truncate">{pickedLabel}</span>
          <button
            type="button"
            onClick={() => {
              onPick('', '');
              setQuery('');
              setResults([]);
            }}
            className="ml-2 shrink-0 text-[11px] font-semibold text-indigo-600 hover:text-indigo-700"
          >
            Change
          </button>
        </div>
      </div>
    );
  }

  return (
    <div>
      <label htmlFor={inputId} className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1">
        {field.label}
      </label>
      <input
        id={inputId}
        type="text"
        value={query}
        placeholder={field.placeholder}
        onChange={(e) => setQuery(e.target.value)}
        className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-indigo-400"
      />
      {field.help && <p className="mt-1 text-[10px] text-slate-400 leading-snug">{field.help}</p>}
      {searching && (
        <p className="mt-1.5 text-[10px] text-slate-400 flex items-center gap-1">
          <Loader2 className="w-2.5 h-2.5 animate-spin" aria-hidden /> Searching Google…
        </p>
      )}
      {error && <p className="mt-1.5 text-[10px] text-rose-500 font-semibold">{error}</p>}
      {!searching && !error && query.trim().length >= 3 && results.length === 0 && (
        <p className="mt-1.5 text-[10px] text-slate-400">
          Google found nothing for that. Try the business name plus the town.
        </p>
      )}
      {results.length > 0 && (
        <ul className="mt-1.5 border border-slate-200 rounded-md overflow-hidden">
          {results.map((r) => (
            <li key={r.placeId}>
              <button
                type="button"
                onClick={() => {
                  onPick(r.placeId, r.name);
                  setResults([]);
                }}
                className="w-full text-left px-2.5 py-2 hover:bg-indigo-50 border-b border-slate-100 last:border-b-0"
              >
                <span className="block text-xs font-semibold text-slate-800">{r.name}</span>
                {r.address && <span className="block text-[10px] text-slate-500">{r.address}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
