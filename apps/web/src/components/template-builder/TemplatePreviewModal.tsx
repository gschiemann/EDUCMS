"use client";

/**
 * TemplatePreviewModal — fullscreen "what does this look like on a TV?"
 * preview for the template builder.
 *
 * 2026-05-10 — operator: "we need a preview button to see the template
 * before we post it". The existing "Live preview" toggle in the
 * builder toolbar only hides the side panels — the canvas is still at
 * builder zoom and widgets render with `live={false}` (videos don't
 * autoplay, transitions don't fire). What the operator actually wants
 * is a true preview: full template at native resolution (e.g.
 * 1920×1080), scaled to fit their browser viewport, with widgets
 * running in `live={true}` mode so videos play, IMAGE_CAROUSEL rotates,
 * and animations run.
 *
 * Behavior:
 *   - Modal opens fullscreen, dark backdrop, single template canvas
 *     centered + letterboxed if aspect ratios don't match.
 *   - Esc / X button / backdrop click closes.
 *   - Renders every zone via WidgetPreview with `live={true}`.
 *   - Uses the same transform:scale pattern as ScaledTemplateThumbnail.
 *
 * Out of scope (intentionally):
 *   - This is NOT the player — there's no playlist rotation,
 *     emergency override, or device pairing. It's a single-template
 *     preview for "did I build the right layout?" review before
 *     publishing.
 *
 * task #290 (2026-07-03) — `live={true}` here is deliberately a BUILDER
 * signal, not a player one: it means "run this preview as if it's really
 * playing" (autoplay video, rotate carousels) for a genuinely un-scheduled
 * template. Do NOT add `renderSurface="player"` to the WidgetPreview call
 * below — that prop is reserved for the two components that render a REAL
 * screen (apps/web/src/app/player/page.tsx, apps/web/src/components/
 * player/TouchOverlay.tsx). Sport widgets (CtsScoreboard/CtsRibbonWidgets,
 * MainScoreboardWidget, SwimDiveWidgets) read RenderSurfaceContext to
 * decide SAMPLE-vs-NEUTRAL; omitting `renderSurface` here (defaulting to
 * 'builder') is what keeps this preview showing the alive SAMPLE instead
 * of a "NO GAME BOUND" / neutral-dash state a real screen would show.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { X as XIcon, Home as HomeIcon, Hand, Play, MonitorPlay } from 'lucide-react';
import dynamic from 'next/dynamic';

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
import { WidgetErrorBoundary } from '@/components/widgets/WidgetErrorBoundary';
import type { Zone, TemplateScene } from './types';
import { sortPages, zonesForPage } from './pages';
import { EMPTY_PAGE_NAV, navigatePage, tapTargetForZone, type PageNav } from '@/app/player/touchPageHistory';
import { PAGE_ROTATION_MS, nextRotationPage, playablePages, resolveActivePage, rotationKey } from '@/app/player/pageRotation';
import { buildZoneStyleCss } from '@/components/widgets/zone-style-css';
import { templateBackground } from '@/lib/template-background';
import { TEMPLATE_DEFAULT_BG } from '@cms/api-types';

type Props = {
  open: boolean;
  onClose: () => void;
  zones: Zone[];
  screenWidth: number;
  screenHeight: number;
  bgColor?: string;
  bgGradient?: string;
  bgImage?: string;
  templateName?: string;
  /**
   * 2026-12-02 — the template's pages. With them, Preview shows ONE page at a
   * time (the start page first) exactly as a screen does, instead of every
   * page drawn on top of the others.
   */
  scenes?: TemplateScene[];
  /**
   * The template's stored Touch setting (2026-12-12). On: Preview waits for
   * taps, like a touch screen. Off: Preview plays the pages in turn exactly as
   * the player does (app/player/pageRotation.ts) — it used to infer touch from
   * the page count and sit on the start page while the screen moved on.
   */
  touchEnabled?: boolean;
};

export function TemplatePreviewModal({
  open, onClose, zones, screenWidth, screenHeight,
  bgColor, bgGradient, bgImage, templateName, scenes, touchEnabled,
}: Props) {
  const tx = useTranslations('builderPreview');
  const t = useTranslations('touchBuild');
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [scale, setScale] = useState(1);
  // The page last asked for — the player's `currentSceneId` (null = the start
  // page). The page DRAWN is derived from it on every render by the player's
  // own rule (app/player/pageRotation.ts `resolveActivePage`), so Preview and
  // the screen draw the same page: an empty start page, a stale or empty
  // requested page, Touch on or off.
  const [requested, setRequested] = useState<string | null>(null);
  // The visitor's page walk (touchPageHistory), kept apart from the requested
  // page exactly as the player keeps `pageNavRef` apart from `currentSceneId`:
  // the rotation moves the requested page and never the walk, so Back in
  // Preview opens what it opens on the screen.
  const [nav, setNav] = useState<PageNav>(EMPTY_PAGE_NAV);
  // The editor's own page picker: shows that page as it is, even one the
  // screen would never draw. Not something a visitor can do; cleared by a
  // tap, by "Play like the screen" and by reopening.
  const [editorPage, setEditorPage] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const pages = scenes ?? [];
  const isTouch = !!touchEnabled;
  const hasPages = pages.length > 0;
  const editorPageKnown = editorPage && pages.some((p) => p.id === editorPage) ? editorPage : null;
  const activePageId = editorPageKnown ?? resolveActivePage({ pages, zones, requested, isTouch });
  const shownPage = pages.find((p) => p.id === activePageId) ?? null;
  // Touch off with two or more pages: the screen plays the populated ones.
  const playback = !isTouch && pages.length >= 2;
  const playableCount = playback ? playablePages(pages, zones).length : 0;
  // The player's own timer key: touch mode, the start page and the ordered
  // populated pages. Empty = no rotation.
  const pageRotationKey = rotationKey(pages, zones, isTouch);
  const paused = !!editorPageKnown;
  const [playRun, setPlayRun] = useState(0);
  const visibleZones = useMemo(
    () => zonesForPage(zones, pages, activePageId),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [zones, scenes, activePageId],
  );
  const goTo = (sceneId: string | null) => {
    setNote(null);
    setEditorPage(null);
    if (!sceneId) { setRequested(null); setNav(EMPTY_PAGE_NAV); return; }
    const r = navigatePage(nav, sceneId, pages);
    if (r.outcome === 'unknown') { setNote(t('previewMissingPage')); return; }
    setNav(r.nav);
    // The player: `if (result.outcome === 'moved') setCurrentSceneId(result.nav.current)`.
    if (r.outcome === 'moved') setRequested(r.nav.current);
  };
  const playLikeTheScreen = () => {
    setNote(null); setEditorPage(null); setRequested(null); setNav(EMPTY_PAGE_NAV); setPlayRun((n) => n + 1);
  };

  // Every open starts like a screen that just woke up: nothing requested,
  // so the player's rule picks the page. (Adjusted while rendering when
  // `open` flips, React's "reset state on a prop change" pattern, not in an
  // effect: no extra render of the old page.)
  const [openSeen, setOpenSeen] = useState(open);
  if (open !== openSeen) {
    setOpenSeen(open);
    if (open) { setRequested(null); setNav(EMPTY_PAGE_NAV); setNote(null); setEditorPage(null); }
  }

  // Touch off: the player's rotation effect (page.tsx, keyed on rotationKey):
  // every PAGE_ROTATION_MS the requested page moves to `nextRotationPage`
  // from the page on the glass, so after a tap the next turn carries on from
  // the page the tap opened.
  useEffect(() => {
    if (!open || paused || !pageRotationKey) return;
    const pagesNow = pages;
    const zonesNow = zones;
    const timer = setInterval(() => {
      setRequested((prev) => nextRotationPage({ pages: pagesNow, zones: zonesNow, requested: prev, isTouch: false }) ?? prev);
    }, PAGE_ROTATION_MS);
    return () => clearInterval(timer);
    // The key stands for pages + zones (same key = same next page); playRun
    // restarts the timer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, paused, pageRotationKey, playRun]);

  // A Button list row announces its page the way the player hears it. The
  // player listens whatever the Touch setting (page.tsx registers it
  // globally), so Preview does too.
  useEffect(() => {
    if (!open) return;
    const onScene = (e: Event) => {
      const id = (e as CustomEvent<{ sceneId?: string }>).detail?.sceneId;
      if (typeof id === 'string' && id) goTo(id);
    };
    window.addEventListener('edu:touch-scene-change', onScene as EventListener);
    return () => window.removeEventListener('edu:touch-scene-change', onScene as EventListener);
    // goTo reads the page walk, so the listener re-binds when it moves.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, scenes, requested, nav]);

  // Esc closes. Mounted only when open so the listener doesn't
  // intercept Esc during normal builder use.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  // Compute the largest scale that fits the template inside the
  // available viewport (minus padding for the close button + name pill).
  useEffect(() => {
    if (!open) return;
    // Owner-reported bug (2026-12-13): this read getBoundingClientRect(),
    // which INCLUDES the stage's padding — a 1920×1080 design in a 1440-wide
    // window was scaled to 1440 px inside a 1408 px box and lost 32 px of its
    // right edge. Fit the measured CONTENT box (client size minus the
    // computed padding), whatever the padding is.
    const compute = () => {
      const el = stageRef.current;
      if (!el) return;
      const cs = window.getComputedStyle(el);
      const w = el.clientWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0);
      const h = el.clientHeight - (parseFloat(cs.paddingTop) || 0) - (parseFloat(cs.paddingBottom) || 0);
      if (w <= 0 || h <= 0 || screenWidth <= 0 || screenHeight <= 0) return;
      setScale(Math.min(w / screenWidth, h / screenHeight));
    };
    compute();
    const raf = requestAnimationFrame(compute);
    const ro = new ResizeObserver(compute);
    if (stageRef.current) ro.observe(stageRef.current);
    window.addEventListener('resize', compute);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      window.removeEventListener('resize', compute);
    };
  }, [open, screenWidth, screenHeight]);

  if (!open) return null;

  const paint = templateBackground({ bgColor, bgGradient, bgImage }, { emptyFallback: TEMPLATE_DEFAULT_BG });
  const stageW = screenWidth * scale;
  const stageH = screenHeight * scale;

  return (
    <div
      className="fixed inset-0 z-[10000] bg-slate-950/95 backdrop-blur-md flex flex-col"
      role="dialog"
      aria-modal="true"
      aria-label={tx('previewOf', { name: templateName || tx('template') })}
    >
      {/* Top bar — name + close */}
      <div className="flex items-center justify-between px-4 py-2.5 border-b border-white/10 shrink-0">
        <div className="text-white/90 text-sm font-bold truncate">
          {templateName || tx('templatePreview')}
          <span className="ml-3 text-[10px] font-mono text-white/50">
            {screenWidth}&times;{screenHeight}
          </span>
        </div>
        {hasPages && (touchEnabled || playback) && (
          <div className="flex items-center gap-2 min-w-0" data-preview-touch-bar="true" data-preview-mode={playback ? 'playback' : 'touch'}>
            {playback ? (
              <span className="hidden md:inline-flex items-center gap-1.5 text-[11px] font-semibold text-sky-200 min-w-0" data-preview-playback-cue="true">
                <MonitorPlay className="w-3.5 h-3.5 shrink-0" aria-hidden />
                <span className="truncate">
                  {playableCount >= 2
                    ? t('previewPlaybackCue', { seconds: Math.round(PAGE_ROTATION_MS / 1000) })
                    : playableCount === 1 ? t('previewPlaybackOne') : t('previewPlaybackNone')}
                </span>
              </span>
            ) : (
              <span className="hidden md:inline-flex items-center gap-1.5 text-[11px] font-semibold text-emerald-200">
                <Hand className="w-3.5 h-3.5" aria-hidden /> {t('previewCue')}
              </span>
            )}
            <span className="px-2 py-1 rounded bg-white/10 text-white text-[11px] font-bold truncate max-w-[180px]" data-preview-page-name="true" aria-live="polite">
              {shownPage?.name ?? ''}
            </span>
            {playback ? (
              <button
                type="button"
                onClick={playLikeTheScreen}
                data-preview-play="true"
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white text-[11px] font-bold focus:outline-none focus:ring-2 focus:ring-indigo-400"
              >
                <Play className="w-3.5 h-3.5" aria-hidden /> {paused ? t('previewPaused') : t('previewPlayAgain')}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => goTo(null)}
                disabled={!requested && !editorPageKnown}
                data-preview-home="true"
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white text-[11px] font-bold disabled:opacity-40 disabled:cursor-not-allowed focus:outline-none focus:ring-2 focus:ring-indigo-400"
              >
                <HomeIcon className="w-3.5 h-3.5" aria-hidden /> {t('previewStartOver')}
              </button>
            )}
            <label className="inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-amber-200/90">
              {t('previewEditorPage')}
              <select
                value=""
                onChange={(e) => { if (e.target.value) { setNote(null); setEditorPage(e.target.value); } }}
                aria-label={t('previewEditorPageAria')}
                data-preview-editor-page="true"
                className="max-w-[140px] rounded bg-white/10 text-white text-[11px] font-semibold normal-case tracking-normal px-1.5 py-1 focus:outline-none focus:ring-2 focus:ring-indigo-400"
              >
                <option value="" className="text-slate-900">{t('previewEditorPagePick')}</option>
                {sortPages(pages).map((p) => <option key={p.id} value={p.id} className="text-slate-900">{p.name}</option>)}
              </select>
            </label>
          </div>
        )}
        <div className="flex items-center gap-3">
          <span className="hidden sm:inline text-[10px] font-bold uppercase tracking-wider text-white/50">
            {tx.rich('escToClose', { key: () => <kbd className="px-1.5 py-0.5 rounded bg-white/10 font-mono">Esc</kbd> })}
          </span>
          <button
            type="button"
            onClick={onClose}
            aria-label={tx('closePreview')}
            className="w-9 h-9 rounded-lg flex items-center justify-center text-white/70 hover:text-white hover:bg-white/10 focus:outline-none focus:ring-2 focus:ring-indigo-400"
          >
            <XIcon className="w-5 h-5" aria-hidden />
          </button>
        </div>
      </div>

      {/* Stage — fills the remaining viewport, centered. Click on the
          backdrop closes; click on the stage itself does not.
          a11y wave (2026-08-24) — mouse-only convenience; the labeled
          "Close preview" button above is the keyboard/AT-accessible path
          (same pattern as app-dialog.tsx's backdrop). */}
      {/* eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions */}
      <div
        ref={stageRef}
        className="flex-1 flex items-center justify-center overflow-hidden p-4"
        onClick={onClose}
      >
        {/* Swallows the click so it doesn't bubble to the backdrop above
            and close the preview — not itself a user-facing interaction. */}
        {/* eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions */}
        <div
          className="relative shadow-2xl ring-1 ring-white/10 overflow-hidden"
          data-template-brand="true"
          style={{
            width: stageW,
            height: stageH,
            backgroundColor: paint.base,
          }}
          onClick={(e) => e.stopPropagation()}
        >
          {/* The template's background — the same stack as the canvas and the
              screen (lib/template-background.ts; owner-reported 2026-12-13:
              Preview dropped the base colour under an image and wrapped an
              existing url(...) a second time). Keyed by form: the forms use
              different CSS keys. */}
          <div
            key={paint.form}
            data-preview-backdrop={paint.form}
            aria-hidden="true"
            style={{ position: 'absolute', top: 0, left: 0, width: '100%', height: '100%', ...paint.layer }}
          />
          {/* Native-resolution stage; transform:scale shrinks it to fit. */}
          <div
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              width: screenWidth,
              height: screenHeight,
              transform: `scale(${scale})`,
              transformOrigin: 'top left',
            }}
          >
            {visibleZones.map((zone) => {
              // The player attaches the tap handler to every zone with a
              // touchAction whatever the Touch setting or the page count, so
              // Preview does too (on a touch-off screen the page a tap opens
              // stays until the rotation's next turn).
              const action = zone.touchAction as { type?: string; target?: string } | null | undefined;
              const css = buildZoneStyleCss(`[data-preview-zone="${zone.id}"]`, zone.widgetType, zone.defaultConfig);
              return (
              // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions
              <div
                key={zone.id}
                className="absolute overflow-hidden"
                data-preview-zone={zone.id}
                onClick={action?.type ? () => {
                  // "Go to page" is followed here; anything else (a web
                  // page, a video, a help request) only runs on a screen.
                  if (action.type === 'goto-scene') {
                    const target = tapTargetForZone(action, zone.defaultConfig, pages);
                    goTo(typeof target === 'string' && target ? target : null);
                  }
                  else setNote(t('previewOtherAction'));
                } : undefined}
                style={{
                  cursor: action?.type ? 'pointer' : undefined,
                  left: `${zone.x}%`,
                  top: `${zone.y}%`,
                  width: `${zone.width}%`,
                  height: `${zone.height}%`,
                  zIndex: zone.zIndex || 0,
                  // Zone rotation + opacity, exactly as BuilderZone and the
                  // player apply them (2026-10-12: Preview ignored a rotated
                  // video carousel, so it was not a preview of the design).
                  ...(() => {
                    const c = (zone.defaultConfig || {}) as Record<string, unknown>;
                    const rot = typeof c._zoneRotation === 'number' ? c._zoneRotation : 0;
                    const opa = typeof c._zoneOpacity === 'number' ? c._zoneOpacity : 1;
                    const extra: React.CSSProperties = {};
                    if (rot) extra.transform = `rotate(${rot}deg)`;
                    if (opa < 1) extra.opacity = opa;
                    return extra;
                  })(),
                }}
              >
                {css && <style>{css}</style>}
                <WidgetErrorBoundary resetKey={zone.id} widgetLabel={zone.widgetType}>
                  {/* live={true} — videos autoplay (muted), carousels
                      rotate, animations run. The WHOLE point of preview:
                      see what the screen actually does. NO `renderSurface`
                      — this is a builder surface (task #290); sport
                      widgets must keep showing their alive SAMPLE here,
                      never the "no game bound" neutral state a real
                      screen shows. */}
                  <WidgetPreview
                    widgetType={zone.widgetType}
                    config={zone.defaultConfig || {}}
                    width={zone.width}
                    height={zone.height}
                    live={true}
                  />
                </WidgetErrorBoundary>
              </div>
              );
            })}
          </div>
        </div>
      </div>
      {playback && !note && (
        <div data-preview-taps-note="true" className="absolute bottom-5 left-1/2 -translate-x-1/2 max-w-[min(520px,calc(100%_-_32px))] px-4 py-2 rounded-xl bg-slate-900/90 text-white/80 text-[11px] font-semibold shadow-2xl ring-1 ring-white/10 text-center">
          {t('previewPlaybackTaps')}
        </div>
      )}
      {note && (
        <div role="status" data-preview-note="true" className="absolute bottom-5 left-1/2 -translate-x-1/2 max-w-[min(520px,calc(100%_-_32px))] px-4 py-2.5 rounded-xl bg-slate-900 text-white text-xs font-semibold shadow-2xl ring-1 ring-white/20">
          {note}
        </div>
      )}
    </div>
  );
}
