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
import { PLAYBACK_PAGE_MS, playbackPages, playbackStartIndex, sortPages, startPage, zonesForPage } from './pages';
import { EMPTY_PAGE_NAV, navigatePage, tapTargetForZone, type PageNav } from '@/app/player/touchPageHistory';
import { buildZoneStyleCss } from '@/components/widgets/zone-style-css';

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
   * the player does (pages.ts `playbackPages`) — it used to infer touch from
   * the page count and sit on the start page while the screen moved on.
   */
  touchEnabled?: boolean;
};

function bgStyle(bgImage?: string, bgGradient?: string, bgColor?: string): React.CSSProperties {
  // Match the canvas's layered approach: solid color underneath, then
  // gradient, then image on top. Keeps templates that mix all three
  // (e.g. Sunny Meadow) looking right in preview.
  const layers: string[] = [];
  if (bgImage) layers.push(`url(${bgImage}) center/cover no-repeat`);
  if (bgGradient) layers.push(bgGradient);
  return {
    background: layers.length > 0 ? layers.join(', ') : (bgColor || '#ffffff'),
    backgroundColor: layers.length === 0 ? bgColor : undefined,
  };
}

export function TemplatePreviewModal({
  open, onClose, zones, screenWidth, screenHeight,
  bgColor, bgGradient, bgImage, templateName, scenes, touchEnabled,
}: Props) {
  const t = useTranslations('touchBuild');
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [scale, setScale] = useState(1);
  // The page on the glass. null = the start page — the player's own model.
  const [currentSceneId, setCurrentSceneId] = useState<string | null>(null);
  // The visitor's page walk (touchPageHistory), kept apart from the page on
  // the glass exactly as the player keeps `pageNavRef` apart from
  // `currentSceneId`: on a touch-off screen the rotation moves the glass and
  // never the walk, so Back in Preview opens what it opens on the screen.
  const [nav, setNav] = useState<PageNav>(EMPTY_PAGE_NAV);
  const [note, setNote] = useState<string | null>(null);
  const pages = scenes ?? [];
  const start = startPage(pages);
  const hasPages = pages.length > 0;
  const shownPage = pages.find((p) => p.id === currentSceneId) ?? start;
  // Touch off with two or more pages: the screen plays them in turn.
  const playback = !touchEnabled && pages.length >= 2;
  const playList = useMemo(
    () => (playback ? playbackPages(pages, zones) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [playback, scenes, zones],
  );
  const playStart = playbackStartIndex(playList, pages);
  // The editor's own page picker pauses the rotation; "Play like the screen"
  // starts it again from the beginning.
  const [paused, setPaused] = useState(false);
  const [playRun, setPlayRun] = useState(0);
  const visibleZones = useMemo(
    () => zonesForPage(zones, pages, currentSceneId),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [zones, scenes, currentSceneId],
  );
  const goTo = (sceneId: string | null) => {
    setNote(null);
    if (!sceneId) { setCurrentSceneId(null); setNav(EMPTY_PAGE_NAV); return; }
    const r = navigatePage(nav, sceneId, pages);
    if (r.outcome === 'unknown') { setNote(t('previewMissingPage')); return; }
    setNav(r.nav);
    // The player: `if (result.outcome === 'moved') setCurrentSceneId(result.nav.current)`.
    if (r.outcome === 'moved') setCurrentSceneId(r.nav.current && r.nav.current !== start?.id ? r.nav.current : null);
  };
  // The editor's own control: show any page. Not something a visitor can do.
  const editorShow = (sceneId: string) => {
    setNote(null);
    const id = sceneId && sceneId !== start?.id ? sceneId : null;
    setCurrentSceneId(id);
    setNav({ current: id, history: [] });
    if (playback) setPaused(true);
  };

  // Every open starts like a screen that just woke up: the start page, or on
  // a touch-off screen the first page of the rotation. (Adjusted while
  // rendering when `open` flips, React's "reset state on a prop change"
  // pattern, not in an effect: no extra render of the old page.)
  const [openSeen, setOpenSeen] = useState(open);
  if (open !== openSeen) {
    setOpenSeen(open);
    if (open) {
      setCurrentSceneId(playback && playList[playStart] && playList[playStart].id !== start?.id ? playList[playStart].id : null);
      setNav(EMPTY_PAGE_NAV); setNote(null); setPaused(false);
    }
  }

  // Touch off: the player's rotation — the populated pages in order, 8 s
  // each, looping, from the start page (or the first populated page when the
  // start page is empty). Its own counter, like the player's: a tap opens a
  // page and the next turn carries on from where the rotation was.
  const playIds = playList.map((p) => p.id).join('|');
  useEffect(() => {
    if (!open || !playback || paused || playList.length === 0) return;
    let idx = playStart;
    const show = (i: number) => {
      const id = playList[i]?.id ?? null;
      setCurrentSceneId(id && id !== start?.id ? id : null);
    };
    show(idx);
    if (playList.length < 2) return;
    const timer = setInterval(() => {
      idx = (idx + 1) % playList.length;
      show(idx);
    }, PLAYBACK_PAGE_MS);
    return () => clearInterval(timer);
    // playIds stands for playList; playRun restarts it from the beginning.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, playback, paused, playIds, playRun]);

  // A Button list row announces its page the way the player hears it. The
  // player listens whatever the Touch setting (page.tsx registers it
  // globally), so a tap works in both kinds of Preview.
  useEffect(() => {
    if (!open || !hasPages) return;
    const onScene = (e: Event) => {
      const id = (e as CustomEvent<{ sceneId?: string }>).detail?.sceneId;
      if (typeof id === 'string' && id) goTo(id);
    };
    window.addEventListener('edu:touch-scene-change', onScene as EventListener);
    return () => window.removeEventListener('edu:touch-scene-change', onScene as EventListener);
    // goTo reads the page walk, so the listener re-binds when it moves.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, hasPages, scenes, currentSceneId, nav]);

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
    const compute = () => {
      const el = stageRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const sx = rect.width / screenWidth;
      const sy = rect.height / screenHeight;
      setScale(Math.min(sx, sy));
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

  const stageW = screenWidth * scale;
  const stageH = screenHeight * scale;

  return (
    <div
      className="fixed inset-0 z-[10000] bg-slate-950/95 backdrop-blur-md flex flex-col"
      role="dialog"
      aria-modal="true"
      aria-label={`Preview: ${templateName || 'Template'}`}
    >
      {/* Top bar — name + close */}
      <div className="flex items-center justify-between px-4 py-2.5 border-b border-white/10 shrink-0">
        <div className="text-white/90 text-sm font-bold truncate">
          {templateName || 'Template Preview'}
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
                  {playList.length >= 2
                    ? t('previewPlaybackCue', { seconds: Math.round(PLAYBACK_PAGE_MS / 1000) })
                    : playList.length === 1 ? t('previewPlaybackOne') : t('previewPlaybackNone')}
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
                onClick={() => { setNote(null); setNav(EMPTY_PAGE_NAV); setPaused(false); setPlayRun((n) => n + 1); }}
                data-preview-play="true"
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white text-[11px] font-bold focus:outline-none focus:ring-2 focus:ring-indigo-400"
              >
                <Play className="w-3.5 h-3.5" aria-hidden /> {paused ? t('previewPaused') : t('previewPlayAgain')}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => goTo(null)}
                disabled={!currentSceneId}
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
                onChange={(e) => { if (e.target.value) editorShow(e.target.value); }}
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
            Press <kbd className="px-1.5 py-0.5 rounded bg-white/10 font-mono">Esc</kbd> to close
          </span>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close preview"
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
          style={{
            width: stageW,
            height: stageH,
            ...bgStyle(bgImage, bgGradient, bgColor),
          }}
          onClick={(e) => e.stopPropagation()}
        >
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
              // The player follows a tap whatever the Touch setting (its
              // zone click handler and page listener are not gated on it),
              // so Preview does too — on a touch-off screen until the
              // rotation's next turn.
              const action = hasPages || touchEnabled ? (zone.touchAction as { type?: string; target?: string } | null | undefined) : null;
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
