"use client";

import {
  ArrowLeft, Save, Copy, Tv,
  RotateCw, Loader2, CheckCircle2, AlertCircle, Undo2, Hand, X,
  // C3 (Wave C, 2026-07-02) — the History trigger button beside SaveStatusChip.
  History as HistoryIcon,
  // E3 (CRUSH Wave E, 2026-07-03) — the "Put on a screen" express-lane arrow.
  ArrowRight, Tv2,
} from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { useBuilderStore } from './useBuilderStore';
import { validateTouchHitTargets } from './constants';
import { TranslateBoardButton } from '@/components/ai/TranslateBoardButton';

interface Props {
  onBack: () => void;
  onSave: () => void;
  onSaveAs?: () => void;
  /** One-click fork for starter/system templates → the operator's own
   *  editable copy. BuilderShell passes this; shown only when isSystem. */
  onCustomize?: () => void;
  /** Throw away UNSAVED changes and go back to the last save (2026-12-02:
   *  it used to delete the whole template). BuilderShell passes this only
   *  for non-system templates; a missing handler hides the button. */
  onDiscard?: () => void;
  /** Open the fullscreen TemplatePreviewModal. Owned by BuilderShell so
   *  the modal can render OVER the entire builder, not just the toolbar. */
  onPreview?: () => void;
  saveStatus: 'idle' | 'saving' | 'saved' | 'error';
  saveError?: string;
  /** The editor's save-error bar is showing this failure: the chip stays quiet (one message, not two). */
  saveErrorInBar?: boolean;
  lastSavedAt?: number | null;
  /** C3 (Wave C, 2026-07-02) — opens BuilderShell's version-history
   *  panel. Owned by BuilderShell (same pattern as onPreview) so the
   *  panel can render as its own overlay; the toolbar is just the
   *  trigger button, placed beside SaveStatusChip. Hidden entirely for
   *  system templates (they never save, so they never have versions). */
  onOpenHistory?: () => void;
  /** E3 (CRUSH Wave E, 2026-07-03) — express-lane publish, reusing the
   *  gallery's exact `putOnScreen` handler (see lib/put-on-screen.ts).
   *  Owned by BuilderShell (same pattern as onOpenHistory/onPreview) so
   *  it can call handleSave first when the template is dirty. Hidden
   *  entirely for system templates — same reasoning as onOpenHistory:
   *  a starter preset was never saved into the operator's tenant, so
   *  there's nothing of theirs yet to put on a screen. Renders as the
   *  SaveStatusChip's "Saved ✓ — Put on a screen →" morph per
   *  05-EDITOR-CRUSH-LENSES.md:353. */
  onPutOnScreen?: () => void;
  /** True while the express-lane playlist is being created (per
   *  usePutOnScreen's puttingOnScreenId). Drives the CTA's spinner. */
  puttingOnScreenBusy?: boolean;
  /** How many screens a schedule eligible right now reaches with this
   *  template (the gallery's usage summary, deriveTemplateUsage 'live'), or
   *  null when that is not proven — then nothing is shown, never "0". A
   *  schedule count, not proof of what any screen shows. */
  scheduledScreens?: number | null;
}

/**
 * How many labels give way when the words do not fit on one line, in this
 * order: Discard changes, Save as copy, the touch switch, Put on a screen,
 * Preview. Each keeps its icon, and its name as title and aria-label; Save and
 * Close never give way. NO_ROOM is a bar too narrow even for that: labels may
 * wrap, as they always did.
 */
const NO_ROOM = 6;
/** Below this window width the bar is the phone's, left as it is. */
const MEASURED_FROM = 768;
const NAME_MIN = 96;

/**
 * Measured, not a breakpoint: how wide the words are depends on the language
 * and on which chips show. `content` names what changes the words. A new
 * `content` or a new width starts again from every label shown; anything that
 * grows by itself (a chip that arrives late, a font) only takes labels away,
 * so the bar cannot flicker between two states.
 */
function useCompactLabels(content: string) {
  const bar = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState({ level: 0, round: 0 });
  const tight = useCallback(() => {
    const el = bar.current;
    if (!el || !el.clientWidth || window.innerWidth < MEASURED_FROM) return false;
    const name = el.querySelector<HTMLElement>('[data-board-name]')!;
    const nameBox = name.parentElement!;
    const pad = parseFloat(getComputedStyle(el).paddingRight) || 0;
    return el.lastElementChild!.getBoundingClientRect().right > el.getBoundingClientRect().right - pad + 1
      || nameBox.scrollWidth > nameBox.clientWidth + 1
      || (name.scrollWidth > name.clientWidth + 1 && name.clientWidth < NAME_MIN);
  }, []);
  useLayoutEffect(() => { setFit((f) => ({ level: 0, round: f.round + 1 })); }, [content]);
  useLayoutEffect(() => {
    if (fit.level < NO_ROOM && tight()) setFit((f) => ({ ...f, level: f.level + 1 }));
  }, [fit, tight]);
  useEffect(() => {
    const el = bar.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    let width = el.clientWidth;
    const seen = new ResizeObserver(() => {
      if (el.clientWidth !== width) {
        width = el.clientWidth;
        setFit((f) => ({ level: 0, round: f.round + 1 }));
      } else if (tight()) {
        setFit((f) => (f.level < NO_ROOM ? { ...f, level: f.level + 1 } : f));
      }
    });
    seen.observe(el);
    for (const part of el.children) seen.observe(part);
    return () => seen.disconnect();
  }, [tight]);
  return { bar, level: fit.level };
}

export function BuilderToolbar({ onBack, onSave, onSaveAs, onCustomize, onDiscard, onPreview, saveStatus, saveError, saveErrorInBar, lastSavedAt, onOpenHistory, onPutOnScreen, puttingOnScreenBusy, scheduledScreens }: Props) {
  const tx = useTranslations('builderBar');
  // Atomic selectors — one subscription per key lets Zustand skip this
  // toolbar's re-render when only zone geometry (BuilderCanvas concern)
  // or property fields (PropertiesPanel concern) changed.
  const meta = useBuilderStore((s) => s.meta);
  const zones = useBuilderStore((s) => s.zones);
  const isDirty = useBuilderStore((s) => s.isDirty);
  const isSystem = useBuilderStore((s) => s.isSystem);
  // 2026-05-12 toolbar simplification — Clean View, Hand touch-mode
  // toggle, and "+ Touch point" buttons removed. Selectors / setters
  // dropped along with them. isTouchEnabled is still read because
  // the warnings chip below the toolbar surfaces hit-target audit
  // when touch mode is on (the toggle lives in Properties panel now).
  const isTouchEnabled = useBuilderStore((s) => s.isTouchEnabled);
  const setTouchEnabled = useBuilderStore((s) => s.setTouchEnabled);
  const tTouch = useTranslations('touchBuild');
  const flipCanvas = useBuilderStore((s) => s.flipCanvas);
  // Whole-board Translate (2026-07-05) commits like PropertiesPanel's
  // ChatToEditBox — one updateZones call = one undo step.
  const updateZones = useBuilderStore((s) => s.updateZones);

  const touchWarnings = useMemo(
    () => isTouchEnabled ? validateTouchHitTargets(zones, meta.screenWidth, meta.screenHeight).warnings : [],
    [isTouchEnabled, zones, meta.screenWidth, meta.screenHeight],
  );

  const isPortrait = meta.screenHeight > meta.screenWidth;
  // A square canvas has no other orientation to flip to (owner-reported bug,
  // 2026-12-13: the flip did nothing but marked the design changed).
  const isSquare = meta.screenWidth === meta.screenHeight;
  const tPanel = useTranslations('builderPanel');
  const flipLabel = isSquare ? tPanel('flipSquareDisabled') : tPanel(isPortrait ? 'flipToLandscape' : 'flipToPortrait');
  // A square is neither: it used to read "Landscape".
  const orientationLabel = tPanel(isSquare ? 'orientationSquare' : isPortrait ? 'orientationPortrait' : 'orientationLandscape');

  const locale = useLocale();
  const { bar, level } = useCompactLabels([
    locale, saveStatus, isDirty, lastSavedAt, saveErrorInBar, isTouchEnabled, touchWarnings.length,
    isSystem, meta.name, meta.screenWidth, meta.screenHeight, zones.length, scheduledScreens,
  ].join('|'));
  // `iconOnly(n)`: label n of the list above has given way.
  const iconOnly = (n: number) => level >= n && level < NO_ROOM;
  const oneLine = level < NO_ROOM ? 'md:whitespace-nowrap md:shrink-0' : '';

  return (
    <div ref={bar} className="h-14 bg-white border-b border-slate-200 flex items-center justify-between md:gap-2 px-4 shrink-0 shadow-sm">
      <div className={`flex items-center gap-3 min-w-0 ${level < NO_ROOM ? 'md:whitespace-nowrap' : ''}`}>
        <button
          type="button"
          onClick={onBack}
          aria-label={tx('backToTemplateGallery')}
          className="p-2 hover:bg-slate-100 rounded-lg text-slate-500 transition-colors focus:outline-none focus:ring-2 focus:ring-indigo-400"
        >
          <ArrowLeft className="w-4 h-4" aria-hidden />
        </button>
        <div className="h-6 w-px bg-slate-200" aria-hidden />
        <div className="min-w-0">
          <div data-board-name="true" className="text-sm font-bold text-slate-800 truncate">{meta.name || tx('untitledTemplate')}</div>
          <div className="text-[10px] text-slate-500">{tTouch('widgetCount', { count: zones.length })}</div>
        </div>
        {isSystem && (
          <span className="shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 text-amber-700 text-[10px] font-bold uppercase tracking-wide">
            {tx('starter')}
          </span>
        )}
      </div>

      <div className={`flex items-center gap-1 ${oneLine}`}>
        {/* Undo/Redo + Grid/Snap + Zoom moved to the floating bottom bar
            (BuilderBottomBar in BuilderShell.tsx) — single source of truth
            for canvas-state controls. Top toolbar keeps only the things
            unique to it: preview/touch toggles + save/discard cluster. */}

        {/* 2026-05-12 — toolbar cleanup. Removed three redundant
            buttons after operator feedback:
              - "Clean view" (Eye) — operators kept hitting it
                expecting fullscreen and got the builder canvas at
                builder-zoom instead. The Tv Preview button below
                does the actual "show me on a TV" surface.
              - Hand touch-mode toggle — auto-enables when ANY touch
                widget is dropped (Phase D2.9); the manual override
                still exists as a tiny checkbox at the bottom of
                the Properties panel.
              - "+ Touch point" — redundant with the 25-tile Touch
                palette pinned at the top of Widgets.
            Result: one Preview button. Less ceremony. */}
        {/* 2026-12-02 — the touch switch, where a first-time builder looks.
            It was removed from here on 2026-05-12 as redundant with the
            auto-enable on a touch tile; a new user starting from a blank
            board never found the one left at the bottom of Properties.
            Hidden on a starter preset (nothing to save the choice into). */}
        {!isSystem && (
          <button
            type="button"
            role="switch"
            aria-checked={isTouchEnabled}
            data-touch-toggle="true"
            onClick={() => setTouchEnabled(!isTouchEnabled)}
            aria-label={iconOnly(3) ? tTouch('touchToggle') : undefined}
            title={iconOnly(3) ? `${tTouch('touchToggle')}: ${tTouch('touchToggleHint')}` : tTouch('touchToggleHint')}
            className={`mr-1 inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-[11px] font-bold transition-colors focus:outline-none focus:ring-2 focus:ring-indigo-400 ${
              isTouchEnabled
                ? 'bg-violet-50 border-violet-300 text-violet-800'
                : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
            }`}
          >
            <Hand className="w-3.5 h-3.5" aria-hidden />
            {!iconOnly(3) && <span>{tTouch('touchToggle')}</span>}
            <span className={`px-1.5 py-0.5 rounded text-[10px] ${isTouchEnabled ? 'bg-violet-600 text-white' : 'bg-slate-100 text-slate-500'}`}>
              {isTouchEnabled ? tTouch('on') : tTouch('off')}
            </span>
          </button>
        )}
        {onPreview && (
          <ToolbarBtn
            label={tx('openFullscreenPreviewAtNativeResolution')}
            onClick={onPreview}
          >
            <Tv className="w-3.5 h-3.5" aria-hidden />
            {!iconOnly(5) && <span className="ml-1 text-[10px] font-bold uppercase tracking-wider hidden md:inline">{isTouchEnabled ? tTouch('previewTest') : tx('preview')}</span>}
          </ToolbarBtn>
        )}

        {/* Whole-board Translate (2026-07-05, #282) — localize every text
            element in one undoable commit. Self-gates: hidden unless AI is
            configured AND the board has translatable text. */}
        <TranslateBoardButton
          zones={zones as any}
          vertical={(meta as any).vertical}
          onApply={(diff) => {
            const byId = new Map(diff.map((d) => [d.zoneId, d.patch]));
            updateZones(
              diff.map((d) => d.zoneId),
              (z: any) => {
                const p = byId.get(z.id);
                if (!p) return {};
                const { defaultConfig: cfgPatch, ...zoneKeys } = p;
                const merged: Record<string, any> = { ...zoneKeys };
                if (cfgPatch) merged.defaultConfig = { ...(z.defaultConfig || {}), ...cfgPatch };
                return merged;
              },
              true,
            );
          }}
        />
        {isTouchEnabled && touchWarnings.length > 0 && (
          <span
            className="text-[10px] font-bold text-amber-700 bg-amber-50 border border-amber-200 px-2 py-1 rounded flex items-center gap-1"
            title={touchWarnings.map(w => `${w.zoneName}: ${w.reason}`).join('\n')}
            role="status"
            data-testid="touch-warnings"
          >
            <AlertCircle className="w-3 h-3" aria-hidden />
            {tx('hitTargetWarnings', { count: touchWarnings.length })}
          </span>
        )}
      </div>

      <div className={`flex items-center gap-2 ${oneLine}`}>
        {/* a11y wave (2026-08-24) — both badges measured 2.51:1
            (text-slate-400 on bg-slate-50) via axe-core; text-slate-600
            comfortably clears WCAG AA's 4.5:1 floor at this text size
            (text-slate-500's own ~4.76:1-on-white margin narrows against
            the slightly darker slate-50 backdrop these sit on, so this
            pair goes one shade further than the plain-white fixes
            elsewhere in this wave). */}
        <span className="text-[10px] font-mono text-slate-600 bg-slate-50 px-2 py-1 rounded">
          {meta.screenWidth}&times;{meta.screenHeight}
        </span>
        {/* aria-disabled, not disabled: a disabled button cannot take focus,
            and the reason must be reachable by keyboard as well as hover. */}
        <span className="relative group inline-flex">
        <button
          type="button"
          onClick={isSquare ? undefined : flipCanvas}
          aria-disabled={isSquare || undefined}
          aria-label={flipLabel}
          title={flipLabel}
          data-flip-square={isSquare ? 'true' : undefined}
          className={`p-1.5 rounded transition-colors focus:outline-none focus:ring-2 focus:ring-indigo-400 ${isSquare ? 'text-slate-300 cursor-not-allowed' : 'hover:bg-indigo-50 text-slate-400 hover:text-indigo-600'}`}
        >
          <RotateCw className="w-3.5 h-3.5" aria-hidden />
        </button>
        {isSquare && (
          <span
            role="tooltip"
            data-flip-square-reason="true"
            className="pointer-events-none absolute right-0 top-full mt-1.5 z-50 hidden w-56 whitespace-normal rounded-md bg-slate-900 px-2.5 py-1.5 text-[11px] font-medium leading-snug text-white shadow-lg group-hover:block group-focus-within:block"
          >
            {flipLabel}
          </span>
        )}
        </span>
        <span data-canvas-orientation={isSquare ? 'square' : isPortrait ? 'portrait' : 'landscape'} className="text-[10px] font-bold text-slate-600 bg-slate-50 px-2 py-1 rounded">
          {orientationLabel}
        </span>

        <SaveStatusChip
          status={saveStatus}
          isDirty={isDirty}
          error={saveError}
          errorShownElsewhere={saveErrorInBar}
          lastSavedAt={lastSavedAt ?? null}
          onPutOnScreen={!isSystem ? onPutOnScreen : undefined}
          puttingOnScreenBusy={puttingOnScreenBusy}
        />

        {/* 2026-12-11 — "Put on a screen" is always there, not only right
            after a save: the handler saves unsaved changes first. When the
            chip above already IS the green call to action, this one hides. */}
        {!isSystem && onPutOnScreen && !showsPutOnScreenCta(saveStatus, isDirty, lastSavedAt ?? null) && (
          <button
            type="button"
            onClick={onPutOnScreen}
            disabled={puttingOnScreenBusy || saveStatus === 'saving'}
            data-put-on-screen="true"
            aria-label={tTouch('putOnScreen')}
            title={isDirty ? tTouch('putOnScreenSavesFirst') : tTouch('putOnScreen')}
            className="px-3 py-2 bg-white hover:bg-emerald-50 text-emerald-700 text-xs font-bold rounded-lg shadow-sm flex items-center gap-1.5 transition-colors focus:outline-none focus:ring-2 focus:ring-emerald-400 border border-emerald-200 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {puttingOnScreenBusy
              ? <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden />
              : <Tv2 className="w-3.5 h-3.5" aria-hidden />}
            {!iconOnly(4) && <span className="hidden xl:inline">{tTouch('putOnScreen')}</span>}
          </button>
        )}

        {/* C3 — version history. Hidden for system templates (they
            never go through Save, so they never accumulate versions). */}
        {!isSystem && onOpenHistory && (
          <button
            type="button"
            onClick={onOpenHistory}
            title={tx('versionHistoryRestoreOneOfThe')}
            className="p-1.5 hover:bg-slate-100 rounded text-slate-400 hover:text-slate-700 transition-colors focus:outline-none focus:ring-2 focus:ring-indigo-400"
          >
            <HistoryIcon className="w-3.5 h-3.5" aria-hidden />
          </button>
        )}

        {/* Discard — delete the in-progress (non-system) template and
            exit. Red tint so it's clearly destructive; only renders when
            BuilderShell passes the handler (system presets hide it). */}
        {onDiscard && (
          <button
            type="button"
            onClick={onDiscard}
            disabled={!isDirty || saveStatus === 'saving'}
            data-discard-changes="true"
            aria-label={iconOnly(1) ? tTouch('discardChanges') : undefined}
            title={`${iconOnly(1) ? `${tTouch('discardChanges')}: ` : ''}${isDirty ? tTouch('discardHint') : tTouch('discardNothing')}`}
            className="px-3 py-2 bg-white hover:bg-slate-50 text-slate-600 text-xs font-bold rounded-lg shadow-sm flex items-center gap-1.5 transition-colors focus:outline-none focus:ring-2 focus:ring-slate-400 border border-slate-200 disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <Undo2 className="w-3.5 h-3.5" aria-hidden />
            {!iconOnly(1) && tTouch('discardChanges')}
          </button>
        )}

        {/* Custom templates keep the secondary "Save as copy". Hidden on
            starter/system templates — there the PRIMARY action below IS the
            copy (you can't overwrite a shared starter). */}
        {onSaveAs && !isSystem && (
          <button
            type="button"
            onClick={onSaveAs}
            disabled={saveStatus === 'saving'}
            aria-label={iconOnly(2) ? tx('saveAsCopy') : undefined}
            title={tx('saveAsCopyCtrlShiftS')}
            className="px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold rounded-lg shadow-sm flex items-center gap-1.5 transition-colors disabled:opacity-50 focus:outline-none focus:ring-2 focus:ring-indigo-400"
          >
            <Copy className="w-3.5 h-3.5" aria-hidden />
            {!iconOnly(2) && tx('saveAsCopy')}
          </button>
        )}

        {/* Starter/system templates: the primary action is the one-click fork
            into the operator's own editable copy. Always enabled (forking is
            valid even before edits) so the path to "make this mine" is never
            hidden — the fix for "I couldn't update anything." */}
        {isSystem && onCustomize && (
          <button
            type="button"
            onClick={onCustomize}
            disabled={saveStatus === 'saving'}
            title={tx('saveAnEditableCopyToYour')}
            className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold rounded-lg shadow-sm flex items-center gap-1.5 transition-colors disabled:opacity-50 focus:outline-none focus:ring-2 focus:ring-indigo-400"
          >
            {saveStatus === 'saving'
              ? <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden />
              : <Copy className="w-3.5 h-3.5" aria-hidden />}
            {tx('saveToMyTemplates')}
          </button>
        )}

        {/* The primary "Save" writes into the current template. Hidden
            for system presets — those can never be overwritten; the
            operator can only Save-as-copy into their tenant. Disabled
            until there are actual changes — previously the bright
            indigo button was always active even on a freshly-opened
            template, which made 'Save' look like a required step. */}
        {/* "Active · N screens" beside Save — the gallery's words for the
            same fact (usagePillLabel): schedule reach, only when the server
            proves it. Never "live": it is not proof of the glass. */}
        {!isSystem && typeof scheduledScreens === 'number' && scheduledScreens > 0 && (
          <span
            data-scheduled-screens="true"
            role="status"
            className="text-[11px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-1 rounded-full flex items-center gap-1 whitespace-nowrap"
            title={tTouch('activeOnScreensHint')}
          >
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" aria-hidden />
            {tTouch('activeOnScreens', { count: scheduledScreens })}
          </span>
        )}

        {!isSystem && (
          <button
            type="button"
            onClick={onSave}
            disabled={saveStatus === 'saving' || !isDirty}
            title={isDirty ? tx('saveCtrlS') : tx('noChangesToSave')}
            className={`px-4 py-2 text-xs font-bold rounded-lg shadow-sm flex items-center gap-1.5 transition-colors focus:outline-none focus:ring-2 focus:ring-indigo-400 ${
              isDirty && saveStatus !== 'saving'
                ? 'bg-indigo-600 hover:bg-indigo-700 text-white'
                : 'bg-slate-100 text-slate-400 cursor-not-allowed'
            }`}
          >
            {saveStatus === 'saving'
              ? <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden />
              : <Save className="w-3.5 h-3.5" aria-hidden />}
            {tx('save')}
          </button>
        )}

        {/* Explicit Close button — user feedback: the top-left back arrow
            wasn't obvious after landing on a new Save-as-copy. A labeled
            Close on the right-cluster where the save actions are gives
            the operator a clear exit. Falls through to onBack() which
            prompts for unsaved changes. */}
        <button
          type="button"
          onClick={onBack}
          title={tx('closeTemplate')}
          className="px-3 py-2 bg-white border border-slate-200 hover:bg-slate-50 text-slate-600 text-xs font-bold rounded-lg shadow-sm flex items-center gap-1.5 transition-colors focus:outline-none focus:ring-2 focus:ring-slate-400"
        >
          <X className="w-3.5 h-3.5" aria-hidden />
          {tx('close')}
        </button>
      </div>
    </div>
  );
}

function ToolbarBtn({
  label, onClick, disabled, pressed, children,
}: {
  label: string; onClick: () => void; disabled?: boolean; pressed?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={label}
      aria-pressed={pressed ?? undefined}
      className={`p-1.5 rounded transition-colors focus:outline-none focus:ring-2 focus:ring-indigo-400 ${
        pressed
          ? 'bg-indigo-100 text-indigo-700'
          : 'text-slate-500 hover:bg-slate-100 hover:text-slate-700'
      } disabled:opacity-30 disabled:cursor-not-allowed`}
    >
      {children}
    </button>
  );
}

/** Does the save chip show itself as the green "Saved · Put on a screen"
 *  button? (Saved, and nothing unsaved since.) Shared with the toolbar so
 *  the permanent button never doubles it. */
export function showsPutOnScreenCta(status: Props['saveStatus'], isDirty: boolean, lastSavedAt: number | null): boolean {
  // 2026-12-12 (owner-reported) — never "Saved" over unsaved edits: an edit
  // made in the 2.5 s the chip stays on 'saved' used to keep reading "Saved".
  if (isDirty) return false;
  return status === 'saved' || (status === 'idle' && !!lastSavedAt);
}

export function SaveStatusChip({
  status, isDirty, error, errorShownElsewhere, lastSavedAt, onPutOnScreen, puttingOnScreenBusy,
}: {
  status: Props['saveStatus']; isDirty: boolean; error?: string; errorShownElsewhere?: boolean; lastSavedAt: number | null;
  onPutOnScreen?: () => void; puttingOnScreenBusy?: boolean;
}) {
  const tx = useTranslations('builderBar');
  if (status === 'saving') {
    return (
      <span className="text-[10px] font-bold text-indigo-600 bg-indigo-50 px-2 py-1 rounded flex items-center gap-1" role="status">
        <Loader2 className="w-3 h-3 animate-spin" aria-hidden />{' '}{tx('saving')}
      </span>
    );
  }
  // E3 (CRUSH Wave E, 2026-07-03) — a persisted, non-dirty template has
  // something publishable. Once Save has succeeded at least once
  // (status==='saved' right after Save, or lastSavedAt from an earlier
  // save this session) AND there are no unsaved edits, morph the chip
  // into the express-lane CTA per 05-EDITOR-CRUSH-LENSES.md:353: "Saved
  // ✓ — Put on a screen →". `onPutOnScreen` is undefined for system
  // templates (BuilderToolbar gates it), so this simply falls through to
  // the plain chip there.
  if (showsPutOnScreenCta(status, isDirty, lastSavedAt)) {
    if (onPutOnScreen) {
      return (
        <button
          type="button"
          onClick={onPutOnScreen}
          disabled={puttingOnScreenBusy}
          title={tx('createAPlaylistFromThisTemplate')}
          /* 2026-08-25 — PROMOTED from a 10px pale chip to a solid button.
             The express lane existed since 2026-07-03 and the operator never
             saw it: "when i hit save on my template shouldnt it take me out
             then so i can quickly publish it?" — he was asking for a way to
             publish that he already had, because at 10px in a toolbar of grey
             chips it did not read as the next step. Solid fill + real button
             sizing so the one action you want after saving is the one thing
             that stands out. */
          className="text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 border border-emerald-700 px-3 py-2 rounded-lg shadow-sm flex items-center gap-1.5 transition-colors disabled:opacity-60 disabled:cursor-not-allowed focus:outline-none focus:ring-2 focus:ring-emerald-400"
        >
          {puttingOnScreenBusy
            ? <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden />
            : <CheckCircle2 className="w-3.5 h-3.5" aria-hidden />}
          {tx('saved')}
          <span className="text-emerald-200 font-normal">&middot;</span>
          <Tv2 className="w-3.5 h-3.5" aria-hidden />
          {tx('putOnAScreen')}
          <ArrowRight className="w-3.5 h-3.5" aria-hidden />
        </button>
      );
    }
    if (status === 'saved') {
      return (
        <span className="text-[10px] font-bold text-emerald-600 bg-emerald-50 px-2 py-1 rounded flex items-center gap-1" role="status">
          <CheckCircle2 className="w-3 h-3" aria-hidden />{' '}{tx('saved')}
        </span>
      );
    }
  }
  // 2026-12-12 (owner-reported) — a failed save used to be announced twice:
  // this chip (role="alert") and the save-error bar under the toolbar. When
  // the bar is up the chip falls through to the plain "Unsaved" state.
  if (status === 'error' && !errorShownElsewhere) {
    return (
      <span className="text-[10px] font-bold text-rose-600 bg-rose-50 px-2 py-1 rounded flex items-center gap-1" role="alert" title={error || tx('saveFailed')}>
        <AlertCircle className="w-3 h-3" aria-hidden />{' '}{tx('saveFailed')}
      </span>
    );
  }
  if (isDirty) {
    return (
      <span className="text-[10px] font-bold text-amber-600 bg-amber-50 px-2 py-1 rounded" role="status" title={tx('clickSaveToPersistChanges')}>
        {tx('unsaved')}
      </span>
    );
  }
  if (lastSavedAt) {
    return (
      <span className="text-[10px] font-semibold text-slate-400 px-2 py-1" title={new Date(lastSavedAt).toLocaleString()}>
        {tx('saved2', { lastSavedAt: formatRelative(lastSavedAt) })}
      </span>
    );
  }
  return null;
}

function formatRelative(ts: number): string {
  const delta = Math.max(0, Date.now() - ts);
  const sec = Math.floor(delta / 1000);
  if (sec < 10) return 'just now';
  if (sec < 60) return `${sec}s ago`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  return new Date(ts).toLocaleDateString();
}
