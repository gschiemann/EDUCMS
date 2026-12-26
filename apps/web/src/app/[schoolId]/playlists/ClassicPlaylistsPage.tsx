"use client";

import { useState, useMemo, useRef, useEffect } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { LOCALE_HTML_LANG, isAppLocale } from '@/i18n/config';
import { Play, Plus, Clock, Loader2, Trash2, Save, GripVertical, Image as ImageIcon, Video, Music, Globe, File, Calendar, CalendarDays, Power, Eye, LayoutTemplate, Pencil, Monitor, Layers, ChevronRight, ChevronLeft, Tv2, Wifi, WifiOff, ArrowLeft, Smartphone, FolderOpen, Home, CheckSquare, Search, Settings, Upload, AlertCircle, Download, Usb, Check, RefreshCw, Building2 } from 'lucide-react';
import { useUIStore } from '@/store/ui-store';
import { useTenantCopy } from '@/hooks/use-tenant-copy';
import { categoryName } from '@/lib/template-category';
import { usePlaylistWords } from '@/components/playlists/v1/playlistWords';
import { PlaylistPreviewThumb, derivePlaylistContentLabel, type TemplateLookupEntry } from '@/components/playlists/PlaylistPreviewThumb';
import { AddTemplateSlideButton, TemplateSlidePicker, TemplateSlidePreview, isTemplateSlide, newTemplateSlideItem, playlistItemPayload } from '@/components/playlists/TemplateSlideParts';
import { PlaylistCreateWizard, ScheduleWindowFields } from '@/components/playlists/PlaylistCreateWizard';
import { PLAYLIST_ACCEPT, PLAYLIST_UPLOAD_KINDS, playlistCanPlay } from '@/components/playlists/playlistMedia';
import { PublishToLocationsModal } from '@/components/playlists/PublishToLocationsModal';
import {
  describeScreenConflicts, findScreenConflicts, retryPublishPayload,
  type OpsGroupRef, type OpsPlaylistRef, type OpsScheduleRef, type OpsScreenRef,
} from '@/components/playlists/v1/playlistOps';
import { ScheduleDialog } from '@/components/playlists/v1/PlaylistDialogs';
import { askAgain, confirmReplacement, type ReplacementLists } from '@/components/playlists/v1/confirmReplacement';
import { allKnown, knownFromQuery, sendReplacingRules, type Known } from '@/components/playlists/v1/replacingRules';
import { useUsbExport, UsbExportToast } from '@/components/playlists/UsbExport';
import { useQueryClient } from '@tanstack/react-query';
import { isOnByDate } from '@cms/api-types';
import {
  DndContext, closestCenter, KeyboardSensor, MouseSensor, TouchSensor, useSensor, useSensors, DragEndEvent
} from '@dnd-kit/core';
import {
  arrayMove, SortableContext, sortableKeyboardCoordinates, verticalListSortingStrategy, useSortable,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { restrictToVerticalAxis } from '@dnd-kit/modifiers';

import {
  usePlaylists, useCreatePlaylist, useDeletePlaylist, useAssets,
  useReorderPlaylistItems, useScreenGroups, useCreateSchedule, type ScheduleCreateBody,
  useSchedules, useDeleteSchedule, useToggleSchedule, useUpdateSchedule, useScreens,
  useTemplates, useAssetFolders, useSetPlaylistActive,
  useUsers, useCreateSubmission, useFleet,
} from '@/hooks/use-api';
import { appConfirm, appAlert } from '@/components/ui/app-dialog';
import { TimeField } from '@/components/ui/time-field';
import { StatusPill } from '@/components/ui/status-pill';
import { useOverlayLock } from '@/hooks/use-overlay-lock';
import { transformedImageUrl } from '@/lib/asset-image';
import { websitePreviewUrl } from '@/lib/website-preview';
import { computeBlastRadius, reachWarnings } from '@/lib/blast-radius';
import { scheduleDates, toLocalIsoDate } from '@/lib/date-time-entry';
import { BlastRadiusSummary } from '@/components/playlists/BlastRadiusSummary';
import { AssetPreviewOverlay } from '@/components/playlists/AssetPreviewOverlay';
import { VideoPreviewThumb, assetPosterUrl } from '@/components/playlists/VideoPreviewThumb';
import { AssetEncodeBadge } from '@/components/assets/VideoEncode';
import { ScreenReadinessPill } from '@/components/assets/ScreenReadinessPill';
import { pdfItemLine } from '@/lib/pdf-pages-copy';
import { notPlayingOnScreens, screenReadinessOf } from '@/lib/screen-readiness-copy';
import { PlaylistEncodeBanner } from '@/components/playlists/PlaylistEncodeBanner';
import { SELECTED_TILE_CLASS, SelectionCheckbox, SelectionTileCheckbox, selectAllTitle, selectionState } from '@/components/common/SelectionCheckbox';
import { imageShape, type ImageShape } from '@/lib/image-shape';
import { uploadAssetDirect } from '@/lib/direct-upload';
import { useUploadErrorText, useUploadTooLargeText } from '@/lib/use-upload-error-text';
import { uploadProblemFor, useUploadProblemText } from '@/lib/upload-accept';
import { registerUnsavedWork } from '@/lib/unsaved-work';

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;
/** A new window starts as every day: a weekend nobody chose to leave out is a dark screen. */
const EVERY_DAY: string[] = [...DAYS];
const apiBase = (process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8080/api/v1').replace('/api/v1', '');
type PlaylistSort = 'latest' | 'oldest' | 'az' | 'za' | 'creator' | 'modified' | 'assigned';
type AssignmentFilter = 'all' | 'assigned' | 'unassigned';

function fmtPlaylistDate(value?: string | Date | null) {
  if (!value) return 'Unknown';
  return new Date(value).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function creatorLabel(playlist: any) {
  return playlist?.createdBy?.email || 'Unknown creator';
}

function playlistStamp(playlist: any, field: 'createdAt' | 'updatedAt') {
  const value = playlist?.[field] || playlist?.createdAt || playlist?.updatedAt;
  const time = value ? new Date(value).getTime() : 0;
  return Number.isFinite(time) ? time : 0;
}

function thumbUrl(asset: any) {
  if (!asset) return null;
  // 2026-05-13 — Videos get a real preview too, not just an icon.
  // Operator: "the playlists with videos are not showing the preview
  // of the video like the images one". Previously this returned null
  // for video/* so every video item rendered the generic file icon.
  // Callers must check the mime to decide between <img> and <video>;
  // see <AssetThumb> below for the canonical pattern.
  // 2026-05-19 — URL/webpage assets get a preview too. Operator: "in
  // the playlist picker you dont see the preview". The asset library
  // already used WordPress's free mshots service to render a homepage
  // screenshot for text/html assets; the playlist surfaces (picker,
  // editor, card preview) used this different thumbUrl that returned
  // null and rendered a generic globe icon. Mirror the mshots branch
  // so all three playlist surfaces show the same preview as the
  // library. First mshots hit can return a warming placeholder — see
  // the onError retry in <AssetThumb> below.
  // The shared builder (lib/website-preview.ts): the same string as before for
  // a public site; null — so every caller falls to its globe icon — for a URL
  // that must not be handed to a third party.
  if (asset.mimeType === 'text/html' && asset.fileUrl) {
    return websitePreviewUrl(asset.fileUrl);
  }
  if (
    !asset.mimeType?.startsWith('image/') &&
    !asset.mimeType?.startsWith('video/')
  ) return null;
  const raw = asset.fileUrl?.startsWith('http') ? asset.fileUrl : `${apiBase}${asset.fileUrl}`;
  // 2026-05-30 — EGRESS FIX: transform image thumbnails to 320 px via
  // Supabase render/image endpoint. Video URLs pass through unchanged.
  if (asset.mimeType?.startsWith('image/')) {
    return transformedImageUrl(raw, { width: 320, quality: 60 });
  }
  return raw;
}

/**
 * Renders the right inline media element for any asset's thumbnail.
 * Image → <img>. Video → <VideoPreviewThumb>: its poster frame at rest,
 * hover-to-play, first-frame fallback when it has no poster. Returns
 * null for assets without a thumb.
 *
 * Use this anywhere you'd otherwise have written `{thumb && <img />}`
 * — keeps every preview surface (playlist editor, asset picker,
 * scheduled item card) consistent with the asset library.
 */
function AssetThumb({ asset, className, onDimensions }: { asset: any; className?: string; onDimensions?: (width: number, height: number) => void }) {
  const url = thumbUrl(asset);
  if (!url) return null;
  if (asset?.mimeType?.startsWith('video/')) {
    // 2026-09-24 — Greg, on an iPad: the first row's thumbnail "is a blank
    // grey box". This was a <video preload="none"> with a hover-load
    // trick, and a touch screen has no hover, so every video tile on a
    // phone or tablet was an empty box. The shared component draws the
    // poster frame and plays on hover — see VideoPreviewThumb for the
    // rules (never on mount, never with sound, never on touch, and no
    // video bytes until a real pointer hovers, so the 2026-05-30 egress
    // fix still holds).
    return <VideoPreviewThumb src={url} posterUrl={assetPosterUrl(asset)} className={className} onDimensions={onDimensions} />;
  }
  // eslint-disable-next-line @next/next/no-img-element
  return (
    <img
      src={url}
      alt=""
      className={className}
      onLoad={(e) => onDimensions?.(e.currentTarget.naturalWidth, e.currentTarget.naturalHeight)}
      onError={(e) => {
        // mshots' first hit on a fresh URL can return a "warming"
        // placeholder that fails to load; the screenshot is ready
        // within ~1–3 s. Retry up to 3× with backoff before hiding.
        // For non-mshots images this is just a transient-network retry.
        const img = e.currentTarget;
        const tries = Number(img.dataset.tries || 0);
        if (tries < 3) {
          img.dataset.tries = String(tries + 1);
          setTimeout(() => {
            img.src = url + (url.includes('?') ? '&' : '?') + 'retry=' + tries;
          }, 1500 * (tries + 1));
        } else {
          img.style.display = 'none';
        }
      }}
    />
  );
}

function mimeIcon(mime: string, cls = 'w-4 h-4') {
  if (mime?.startsWith('video/')) return <Video className={`${cls} text-violet-500`} />;
  if (mime?.startsWith('audio/')) return <Music className={`${cls} text-amber-500`} />;
  if (mime === 'text/html') return <Globe className={`${cls} text-emerald-500`} />;
  if (mime?.startsWith('image/')) return <ImageIcon className={`${cls} text-sky-500`} />;
  return <File className={`${cls} text-slate-400`} />;
}

function assetName(asset: any) {
  if (!asset) return 'Unknown';
  if (asset.originalName) return asset.originalName;
  if (asset.mimeType === 'text/html') {
    try { return new URL(asset.fileUrl).hostname; } catch { return asset.fileUrl; }
  }
  return asset.fileUrl?.split('/').pop() || 'file';
}

// --- Sortable item ---
// The full-size preview moved to components/playlists/AssetPreviewOverlay.tsx
// (2026-09-21) so the new-playlist wizard's "Selected media" list can use the
// very same one — two copies of a dialog is how one of them goes stale.

/**
 * An add-media picker tile that shows the WHOLE picture and says its shape
 * (2026-09-21). Same fix, same day, as the new-playlist wizard's picker: these
 * tiles were `object-cover` in a 16:9 box, which crops a portrait slide to a
 * landscape-shaped slice — "i cant tell whats is landscap vs porterait because
 * you made them all look identical". The shape is MEASURED from the loaded
 * image (the Asset row stores no dimensions); nothing is drawn until known.
 */
function PickerTileThumb({ asset }: { asset: any }) {
  const [shape, setShape] = useState<ImageShape | null>(null);
  return (
    <>
      <AssetThumb
        asset={asset}
        className="w-full h-full object-contain"
        onDimensions={(w, h) => setShape(imageShape(w, h))}
      />
      {/* A video tile without a poster is a bare <video preload="none"> (the
          2026-05-30 egress rule), so on the dark mat it would be an empty
          black box; with a poster it is a still that looks exactly like a
          photo. Either way, say what it is. */}
      {String(asset?.mimeType || '').startsWith('video/') && (
        <span className="absolute top-0 right-0 bottom-0 left-0 flex items-center justify-center pointer-events-none" aria-hidden>
          <span className="w-9 h-9 rounded-full bg-white/25 flex items-center justify-center">
            <Play className="w-4 h-4 text-white" fill="currentColor" />
          </span>
        </span>
      )}
      {/* Encode grade (2026-09-24): a video that will stutter on the wall
          says so BEFORE it is picked. Green / unknown render nothing. */}
      <AssetEncodeBadge asset={asset} variant="onImage" className="absolute top-2 right-2" />
      {/* 2026-10-05 — not playing on screens yet (converting) / can't play:
          said BEFORE it is picked. Bottom-left: the badge owns the top-right,
          the shape chip the bottom-right. */}
      <ScreenReadinessPill asset={asset} variant="onImage" className="absolute bottom-1.5 left-1.5 max-w-[60%]" />
      {shape && (
        <span
          data-testid="asset-orientation"
          className="absolute bottom-1.5 right-1.5 rounded-md bg-black/70 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider text-white"
        >
          {shape}
        </span>
      )}
    </>
  );
}

function SortableItem({ item, index, onRemove, onDurationChange, onUpdate, isSelected, onToggle, isViewer, isEmergencyContent }: any) {
  const t = useTranslations();
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: item.id });
  const [showSettings, setShowSettings] = useState(false);
  // Greg, 2026-09-16: "i should be able to click on the image and it pulls up
  // a preview so i can make sure its the correct content".
  const [preview, setPreview] = useState(false);
  const style = { transform: CSS.Transform.toString(transform), transition, zIndex: isDragging ? 50 : undefined, opacity: isDragging ? 0.5 : 1 };
  // Templates mixed into playlists (2026-12-11): a template SLIDE plays for
  // its duration between the images and videos. Same row, same grip, seconds,
  // transition and trash as an image; its thumbnail is the template's saved
  // artwork (hover runs it live), and Edit opens the builder.
  const slideTemplate = isTemplateSlide(item) ? item.template : null;
  const thumb = slideTemplate ? null : thumbUrl(item.asset);
  const name = slideTemplate ? (slideTemplate.name || t('playlistsPage.templateSlideKind')) : assetName(item.asset);
  // 2026-10-05 — the screens are not being handed this video (converting / failed).
  const notPlaying = !slideTemplate && notPlayingOnScreens(screenReadinessOf(item.asset));
  // 2026-10-05 — a PDF plays as its pages, each for this item's duration:
  // "12 pages · 10 s each = 2 min" (or "Preparing pages… 7 of 12").
  const pdfLine = slideTemplate ? null : pdfItemLine(t, item.asset, item.durationMs || 10000);

  return (
    <div ref={setNodeRef} style={style} className={`bg-white rounded-2xl border ${isSelected ? 'border-indigo-400 ring-2 ring-indigo-100 shadow-[0_4px_20px_rgba(99,102,241,0.12)]' : 'border-slate-100 group hover:shadow-[0_4px_20px_rgba(0,0,0,0.04)]'} transition-all overflow-hidden flex flex-col`}>
      {/* The row div carries only dnd-kit's `attributes` (role, aria,
          tabIndex). The `listeners` — the thing that actually starts a
          drag — are on the grip <button> alone (see below). So a press on
          the checkbox, the thumbnail, the duration input, the gear or the
          trash is a plain click on every input, never a drag activation.
          An earlier version of this comment described a drag-anywhere
          row; that was reverted on 2026-05-14 for the iOS reason below,
          and the row-control tests pin the grip-only contract. */}
      {/* 2026-05-14 — single-row playlist item, mobile-honest.
          Operator: "now you just shifted the 10 sec and settings
          below....fit them into a single row somehow". Then:
          "i need something that shows me i can drag and drop the
          order of the playlist...if i try now it highlights the
          text and then pulls up an apple menu asking if i want to
          copy/lookup/trnslate".

          Strategy: drop visual chrome that's redundant on a small
          screen (index number — items render in order anyway;
          mime-type subtitle; the literal "sec" label — the input is
          obviously seconds in context). Keeps the actionable bits
          inline: visible drag grip (now mobile too), checkbox,
          thumbnail, name, duration input, gear, trash. Reverts to
          the rich desktop chrome at md+.

          Drag is grip-only now (vs prior "drag-anywhere on the
          row"). Why: on iOS, pressing anywhere on the row triggers
          Safari's text-selection + context-menu (copy / lookup /
          translate) BEFORE dnd-kit can promote the press into a
          drag. Confining drag to a single dedicated handle lets us
          apply `touch-action: none` + `-webkit-touch-callout: none`
          ONLY to that element — the rest of the row keeps normal
          touch behavior (tap a duration input, tap a button, etc.). */}
      <div
        {...(isViewer ? {} : attributes)}
        title={isViewer ? 'Read-only — viewer role' : undefined}
        className={`playlist-item-card flex flex-wrap md:flex-nowrap items-center gap-1.5 md:gap-3 p-2 md:p-3.5 ${isViewer ? 'cursor-not-allowed opacity-90' : ''}`}
        style={{
          // Suppress iOS Safari's text selection + long-press
          // context menu on the row chrome. The duration <input>
          // and editable buttons inside still get default behavior
          // since these properties don't inherit through focus.
          WebkitUserSelect: 'none',
          userSelect: 'none',
          WebkitTouchCallout: 'none',
        }}
      >
        {/* Drag grip — VISIBLE ON MOBILE (was md:block-only before).
            Doubles as both the visual affordance ("this row can
            reorder") AND the drag activator. dnd-kit listeners are
            on this <button> only, not the whole row.
            touch-action:none keeps the browser from interpreting a
            press here as a scroll/zoom gesture, so the TouchSensor
            with delay:150ms can win the activation race over iOS's
            ~500ms long-press menu. */}
        <button
          type="button"
          {...(isViewer ? {} : listeners)}
          aria-label={t('playlistsPage.dragToReorder')}
          disabled={isViewer}
          className={`shrink-0 -ml-0.5 md:-ml-1 px-1 py-2 md:py-1 rounded touch-none ${isViewer ? 'opacity-40 cursor-not-allowed' : 'text-slate-400 md:text-slate-300 hover:text-indigo-500 hover:bg-slate-100 cursor-grab active:cursor-grabbing active:bg-slate-200'}`}
          style={{ touchAction: 'none' }}
        >
          <GripVertical className="w-5 h-5 md:w-4 md:h-4" aria-hidden="true" />
        </button>
        <SelectionCheckbox compact checked={isSelected} label={t('selection.selectItem', { name })} onChange={() => onToggle(item.id)} />
        {/* Index number — desktop only; visually redundant on mobile
            where rows are obviously sequential. */}
        <span className="text-xs font-bold text-slate-400 w-5 text-center shrink-0 hidden md:inline-block">{index + 1}</span>
        <button
          type="button"
          onClick={() => setPreview(true)}
          aria-label={`Preview ${name}`}
          title={`Preview ${name}`}
          className="w-10 h-10 md:w-14 md:h-10 p-0 rounded-lg bg-slate-50 border border-slate-100 hover:border-indigo-300 flex items-center justify-center overflow-hidden shrink-0 cursor-zoom-in focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
        >
          {slideTemplate
            ? <PlaylistPreviewThumb playlist={{ name, template: slideTemplate, items: [] }} size="list" className="w-full h-full" />
            : thumb
            ? <AssetThumb asset={item.asset} className="w-full h-full object-cover" />
            : mimeIcon(item.asset?.mimeType)}
        </button>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-1.5">
            <p className="text-xs font-medium text-slate-700 line-clamp-2 break-all md:block md:truncate" title={name}>{name}</p>
            {/* Encode grade (2026-09-24) — the row-level half of the
                publish-time warning: an amber/red video carries a small mark
                beside its name. Hover for the reasons; tap for the details
                popover (a phone has no hover). The banner above the list
                carries the full sentences. */}
            {slideTemplate
              ? <StatusPill tone="brand" className="uppercase tracking-wider shrink-0" data-testid="template-slide-pill">{t('playlistsPage.templateSlideKind')}</StatusPill>
              : <AssetEncodeBadge asset={item.asset} interactive className="shrink-0" />}
          </div>
          {/* 2026-10-05 — a video the screens are NOT being handed (still
              converting for screens, or its conversion failed) says so: the
              manifest skips it, and an operator must never be surprised by
              that. Under the name from md up; on a phone this column is a few
              pixels wide, so the mark gets its own line under the row (below). */}
          {notPlaying && (
            <span className="hidden md:block mt-0.5" data-testid="screen-ready-mark-desktop">
              <ScreenReadinessPill asset={item.asset} />
            </span>
          )}
          {pdfLine && (
            <p className="text-[10px] font-semibold text-slate-500 truncate" data-testid="pdf-item-line" title={pdfLine}>
              {pdfLine}
            </p>
          )}
          {/* Mime label is desktop-only — secondary info, eats a
              line on mobile that we can't afford. Available via
              the row's title attribute for accessibility. */}
          <p className="text-[10px] text-slate-400 truncate hidden md:block">
            {slideTemplate
              ? `${slideTemplate.screenWidth || 1920}×${slideTemplate.screenHeight || 1080}${slideTemplate.isTouchEnabled ? ` · ${t('playlistsPage.templateItemTouch')}` : ''}`
              : item.asset?.mimeType}
          </p>
        </div>
        {/* A phone has no room for name and controls on one line: the name
            was cut to four letters. The controls take the second line there;
            from md up this box is not there (`contents`) and the row is as
            it was. */}
        <div className="w-full flex items-center justify-end gap-1.5 md:contents">
        {/* Duration input + side-controls. data-allow-small-input
            opts this number field out of the global 16px iOS-zoom
            floor so it can stay compact in the row — the field
            doesn't take focus often enough for the zoom-stuck UX
            issue to bite here, and the larger floor would balloon
            the row past one line. */}
        {/* ONE fixed-width column for both branches. Greg, 2026-09-16: "the
            auto and 10 sec pill buttons are all off center, looks crazy" — an
            AUTO pill is sized by its own text while the seconds branch is a
            w-14 input PLUS a separate "sec" span, so as bare siblings in this
            flex row every row put its control at a different x (and pushed the
            gear and trash along with it). Centred in a shared box, the column
            lines up whatever the row holds. */}
        <div className="flex items-center justify-center gap-1.5 w-[64px] md:w-[92px] shrink-0">
          {(item.asset?.mimeType?.startsWith('video/') || item.asset?.mimeType?.startsWith('audio/')) ? (
            // Video & audio play their full length, then the playlist
            // advances/loops — read-only "Auto", no editable seconds.
            // (2026-06-16 — extended to audio to match the New-Playlist wizard.)
            <span className="text-[10px] font-bold text-slate-500 bg-slate-100 px-2 md:px-3 py-1 rounded-md uppercase tracking-wide shrink-0">{t('playlistsPage.auto')}</span>
          ) : (
            <>
              <input
                type="number" min={1} max={300}
                value={Math.round((item.durationMs || 10000) / 1000)}
                onChange={(e) => onDurationChange(item.id, parseInt(e.target.value) || 10)}
                disabled={isViewer}
                title={isViewer ? t('playlistsPage.readOnlyViewer') : t('playlistsPage.durationSeconds')}
                data-allow-small-input
                className="w-12 md:w-14 px-1.5 py-2 md:py-1 text-xs bg-slate-50 border border-slate-200 rounded-md text-center font-medium outline-none focus:ring-2 focus:ring-indigo-500 disabled:opacity-50 disabled:cursor-not-allowed shrink-0"
              />
              {/* "sec" label desktop-only — input context makes it
                  obvious on mobile. */}
              <span className="text-[10px] text-slate-400 font-medium hidden md:inline">{t('playlistsPage.sec')}</span>
            </>
          )}
        </div>
        {/* Gear + trash are ALWAYS visible (2026-09-24). Both used to carry
            `md:opacity-0 md:group-hover:opacity-100`: invisible on desktop
            until the pointer hovered the row, and a touch screen has no
            hover, so on an iPad the trash never appeared at all and the
            gear only surfaced once a blind tap had toggled it. Greg: "i cant
            delete content once it has been added...we should have the
            little trash can just like other menus" / "the gear icon only
            shows up once you click on the content itself". Same treatment
            as the Screens tab's power / trash / gear (PlaylistWorkspace):
            persistent, p-2 hit area, tinted hover, plus the repo's 44 px
            floor on phones. Neither button carries dnd-kit listeners —
            those live on the grip alone — so a press here is a click on
            touch and mouse alike, never the start of a drag. */}
        <button
          type="button"
          onClick={() => setShowSettings(!showSettings)}
          aria-label={t('playlistsPage.slideSettings')}
          title={t('playlistsPage.slideSettings')}
          aria-expanded={showSettings}
          className={`min-h-11 min-w-11 sm:min-h-0 sm:min-w-0 inline-flex items-center justify-center p-2 rounded-lg transition-colors shrink-0 ${showSettings ? 'text-indigo-600 bg-indigo-50' : 'text-slate-400 hover:text-indigo-600 hover:bg-indigo-50'}`}
        >
          <Settings className="w-4 h-4" aria-hidden />
        </button>
        <button
          type="button"
          onClick={() => onRemove(item.id)}
          disabled={isViewer}
          title={isViewer ? t('playlistsPage.readOnlyViewer') : t('playlistsPage.remove')}
          aria-label={t('playlistsPage.removeSlide')}
          className="min-h-11 min-w-11 sm:min-h-0 sm:min-w-0 inline-flex items-center justify-center p-2 rounded-lg text-slate-400 hover:text-red-500 hover:bg-red-50 transition-colors disabled:opacity-40 disabled:cursor-not-allowed shrink-0"
        >
          <Trash2 className="w-4 h-4" aria-hidden />
        </button>
        </div>
      </div>
      {notPlaying && (
        // The phone placement of the mark above: its own full-width line.
        <div className="md:hidden px-3 pb-2.5 -mt-0.5" data-testid="screen-ready-mark-phone">
          <ScreenReadinessPill asset={item.asset} />
        </div>
      )}

      {preview && !slideTemplate && (
        <AssetPreviewOverlay url={item.asset?.fileUrl} mimeType={item.asset?.mimeType} name={name} onClose={() => setPreview(false)} />
      )}
      {preview && slideTemplate && (
        <TemplateSlidePreview template={slideTemplate} name={name} onClose={() => setPreview(false)} />
      )}

      {showSettings && (
        <div className="border-t border-slate-100 bg-slate-50/50 p-4">
          {/* Greg, 2026-09-16: "i dont thnk we need the schedule per image, just
              the overall playlist". Per-slide day/time limits are gone. They
              were never real either: `daysOfWeek`, `timeStart` and `timeEnd`
              are editable on a PlaylistItem, but the manifest has never sent
              them to a player, so a slide "scheduled" here played all day
              anyway. Scheduling belongs to the playlist, in its own tab. The
              columns stay on the row; nothing writes them now. */}
          {(!item.asset?.mimeType?.startsWith('video/') || isEmergencyContent) && <div>
            <label htmlFor={`transition-${item.id}`} className="text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-2 block">{t('playlistsPage.transitionEffect')}</label>
            <select
              id={`transition-${item.id}`}
              value={item.transitionType || 'FADE'}
              onChange={(e) => onUpdate(item.id, { transitionType: e.target.value })}
              className="w-full xl:w-1/2 px-2 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-200 rounded outline-none focus:ring-1 focus:ring-indigo-500 focus:border-indigo-500"
            >
              <option value="NONE">{t('playlistsPage.transNone')}</option>
              <option value="FADE">{t('playlistsPage.transFade')}</option>
              <option value="SLIDE_LEFT">{t('playlistsPage.transSlideLeft')}</option>
              <option value="SLIDE_RIGHT">{t('playlistsPage.transSlideRight')}</option>
              <option value="SLIDE_UP">{t('playlistsPage.transSlideUp')}</option>
              <option value="SLIDE_DOWN">{t('playlistsPage.transSlideDown')}</option>
            </select>
          </div>}
          {item.asset?.mimeType?.startsWith('video/') && !isEmergencyContent && <p className="text-xs text-slate-600">{t('playlistsPage.videoSwitchNote')}</p>}
          {slideTemplate && (
            <div className="mt-4 pt-4 border-t border-slate-200/60">
              <p className="text-[11px] text-slate-500 leading-snug">
                {slideTemplate.isTouchEnabled ? t('playlistsPage.templateSlideTouchHelp') : t('playlistsPage.templateSlideHelp')}
              </p>
              <button
                type="button"
                onClick={() => {
                  const schoolSlug = window.location.pathname.split('/')[1] || '';
                  window.location.href = `/${schoolSlug}/templates/builder/${slideTemplate.id}`;
                }}
                className="mt-2 min-h-11 sm:min-h-9 px-3 py-1.5 bg-violet-600 hover:bg-violet-700 text-white text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 transition-colors"
              >
                <Pencil className="w-3.5 h-3.5" aria-hidden /> {t('playlistsPage.templateEdit')}
              </button>
            </div>
          )}

          {/* 2026-05-05 — per-video audio toggle. Only shown for video
              items because images and webpages don't have an audio
              track. Default behavior matches pre-fix: muted=true so
              existing playlists don't unexpectedly start blasting
              sound after the column ships. Operator flips off per
              video they want to play with sound. The Android Player
              kiosk has mediaPlaybackRequiresUserGesture=false so
              unmuted autoplay works there; web preview may show a
              paused first frame if Chrome blocks autoplay-with-sound. */}
          {item.asset?.mimeType?.startsWith('video/') && (
            <div className="mt-4 pt-4 border-t border-slate-200/60">
              <p className="text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-2">{t('playlistsPage.audio')}</p>
              <button
                type="button"
                onClick={() => onUpdate(item.id, { muted: !(item.muted === false ? false : true) })}
                className={`flex items-center gap-2 px-3 py-2 rounded-lg border text-xs font-semibold transition-colors ${item.muted === false ? 'bg-emerald-50 border-emerald-300 text-emerald-700' : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'}`}
                title={item.muted === false ? t('playlistsPage.soundOn') : t('playlistsPage.muted')}
              >
                <span className={`inline-flex items-center justify-center w-4 h-4 rounded ${item.muted === false ? 'bg-emerald-500 text-white' : 'bg-slate-200 text-slate-500'}`}>
                  {item.muted === false ? '♪' : '🔇'}
                </span>
                {item.muted === false ? 'Play with sound' : 'Muted (no audio)'}
              </button>
              <p className="text-[10px] text-slate-400 mt-1.5 leading-snug">
                {t('playlistsPage.muteHelp')}
              </p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// --- Dashboard Playlist Card ---
// `layout` decides between the big card (grid view) and the compact row
// (list view). Grid renders per-slide thumbnails under the header so the
// operator can spot "which playlist is this again?" at a glance; list
// mode hides the thumbs to fit more rows per screen — intentionally
// matching the density of the Screens page list mode.
//
// The on/off toggle flips all the playlist's schedules at once via
// PUT /playlists/:id/active. When a playlist has zero schedules we
// deep-link into the editor (onOpen) instead — we can't guess a target
// to schedule to.
function PlaylistCard({ playlist, screenMap, onOpen, onDelete, onToggleActive, togglePending, layout = 'grid', isViewer = false, templateLookup }: {
  playlist: any;
  screenMap: { screens: any[]; groups: any[]; scheduleCount: number; activeCount: number };
  onOpen: () => void;
  onDelete: () => void;
  onToggleActive: (active: boolean) => void;
  togglePending: boolean;
  layout?: 'grid' | 'list';
  isViewer?: boolean;
  /** Map of templateId → zones + bg + dimensions, so the card can
   * render a live template thumbnail without refetching per row.
   * Built by the caller from useTemplates() data. */
  templateLookup?: Record<string, TemplateLookupEntry | undefined>;
}) {
  const t = useTranslations();
  const isTemplate = !!playlist.template;
  const slideCount = playlist.items?.length || 0;
  const hasScreens = screenMap.screens.length > 0 || screenMap.groups.length > 0;
  const onlineScreens = screenMap.screens.filter((s: any) => s.status === 'ONLINE');
  const hasSchedules = screenMap.scheduleCount > 0;
  // Fleet-publish state (Phase 2c): this playlist may have copies scheduled in
  // child locations. The card must reflect + control those even when the source
  // itself has zero own schedules.
  const fleetLocations = (playlist as any).fleetLocations ?? 0;
  const hasFleet = fleetLocations > 0;
  const fleetActive = ((playlist as any).fleetActiveSchedules ?? 0) > 0;
  // A playlist is "on" when at least one of its OWN or its fleet copies' schedules is active.
  const isLive = screenMap.activeCount > 0 || fleetActive;
  // Content-type label — replaces the old binary "Media" vs "Layout".
  // Operator (2026-05-25): "the words on the playlist descriptions
  // that say media and layout dont make sense ... maybe just say
  // image, video, template, or mixed content for multiple media
  // types". Single source of truth in PlaylistPreviewThumb so the
  // detail header, list row, and tile card stay in sync.
  const contentLabel = derivePlaylistContentLabel(playlist);
  // WHO IS THIS PLAYLIST ON — one source of truth for every layout.
  // `assignments` carries exactly the names `assignedNames` always carried, in
  // the same order (screens first, then groups), but keeps each entry's KIND
  // and — for screens — whether it is up right now. That's what lets the LIST
  // row print "Gym Lobby / Cafeteria" instead of a bare count without inventing
  // a second truncation rule: everything below still derives from this array.
  // Note screens reached THROUGH a group are already expanded into
  // `screenMap.screens` upstream (see playlistScreenMap), so a group assignment
  // surfaces its real screens as well as the group itself.
  const assignments: Array<{
    key: string;
    name: string;
    kind: 'screen' | 'group';
    online: boolean;
    screenCount?: number;
  }> = [
    ...screenMap.screens.map((s: any) => ({
      key: `screen:${s.id}`,
      name: s.name,
      kind: 'screen' as const,
      online: s.status === 'ONLINE',
    })),
    ...screenMap.groups.map((g: any) => ({
      key: `group:${g.id}`,
      name: g.name,
      kind: 'group' as const,
      online: false,
      screenCount: g.screenCount,
    })),
  ].filter((a) => !!a.name);
  const assignedNames = assignments.map((a) => a.name);
  // THE truncation rule — first two, then "+N". Shared by the grid footer and
  // the list row so the two can never disagree about what "+2" means.
  const ASSIGNMENT_PREVIEW = 2;
  const assignmentOverflow = Math.max(0, assignedNames.length - ASSIGNMENT_PREVIEW);
  const assignmentSummary = assignedNames.length > 0
    ? assignedNames.slice(0, ASSIGNMENT_PREVIEW).join(', ') + (assignmentOverflow > 0 ? ` +${assignmentOverflow}` : '')
    : hasFleet
      ? `${fleetLocations} location${fleetLocations === 1 ? '' : 's'}`
      : 'Unassigned';
  // The backstop behind "+N": the FULL roster, one per line, and the only place
  // an offline screen's state is spelled out in words rather than a dot.
  const assignmentTitle = assignments.length > 0
    ? assignments
        .map((a) => (a.kind === 'group'
          ? `${a.name} - ${t('playlistsPage.screenGroup')}`
          : `${a.name} - ${a.online ? t('playlistsPage.statusOnline') : t('playlistsPage.statusOffline')}`))
        .join('\n')
    : assignmentSummary;
  const creator = creatorLabel(playlist);

  // Click handler for the toggle button. If the playlist has no
  // schedules yet, open the editor so the operator can set one up —
  // we can't flip "active" on a playlist that has nothing to flip.
  const handleToggleClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!hasSchedules && !hasFleet) { onOpen(); return; }
    onToggleActive(!isLive);
  };

  if (layout === 'list') {
    return (
      <div className="group relative bg-white rounded-2xl border border-slate-100 hover:border-indigo-200 hover:shadow-[0_4px_20px_rgba(99,102,241,0.06)] transition-all overflow-hidden">
        <button
          onClick={onOpen}
          aria-label={`Open playlist ${playlist.name}`}
          className="absolute inset-0 w-full h-full cursor-pointer focus:outline-none focus:ring-2 focus:ring-inset focus:ring-indigo-500 z-0"
        />
        <div className="relative z-10 flex items-center gap-2 sm:gap-4 px-4 py-3 pointer-events-none">
          {/* Mini thumbnail (operator: "add mini previews when we
              switch it from tile mode to list mode...we still have
              room for small thumbnails"). Replaces the old colored
              accent bar with the actual content. Sized 56×40 so the
              row height stays compact. */}
          <PlaylistPreviewThumb
            playlist={playlist}
            templateLookup={templateLookup}
            size="list"
          />
          {/* 2026-05-29 — P0-5 fix: on a phone this row over-packed (thumb +
              name + content badge + a 4-item metadata strip + Live chip +
              toggle + delete + chevron all in one non-wrapping flex row), and
              flex-shrink collapsed the `flex-1` name container to 0px wide —
              the playlist name rendered invisible. Fix: hide the metadata
              strip and the content badge below `sm` so the name owns the full
              width; both return on desktop. */}
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2">
              <h3 className="text-sm font-bold text-slate-800 truncate min-w-0">{playlist.name}</h3>
              <span className={`hidden sm:inline-block shrink-0 text-[9px] font-bold px-1.5 py-0.5 rounded uppercase tracking-wider ${isTemplate ? 'bg-violet-100 text-violet-600' : 'bg-indigo-100 text-indigo-600'}`}>
                {contentLabel}
              </span>
            </div>
            {/* 2026-08-25 — operator: "line view still needs to tell me what
                screens its playing on". This strip printed COUNTS only, so a row
                could read "2/3 · 1/2 online" and still leave you guessing which
                board was dark. Names now ride the SAME first-two + "+N" rule the
                grid footer uses, each with the grid's own Monitor / Layers icon
                and a live status dot; the full roster (with each screen's state
                in words) is the row `title`, which is the backstop behind "+N".
                `flex-wrap` on purpose: nothing gets dropped to make room — at a
                narrow desktop width the strip flows onto a second line instead
                of truncating the answer away.
                EVERYTHING here stays INSIDE the `hidden sm:flex` container — see
                the P0-5 note above: on a phone this row over-packs and
                flex-shrink collapses the playlist NAME to 0px. Desktop only. */}
            <div className="hidden sm:flex flex-wrap items-center gap-x-3 gap-y-0.5 mt-0.5 text-[10px] text-slate-400">
              <span className="shrink-0">{isTemplate ? `${playlist.template.screenWidth}×${playlist.template.screenHeight}` : `${slideCount} slide${slideCount !== 1 ? 's' : ''}`}</span>
              <span className="truncate max-w-36" title={creator}>{creator}</span>
              <span className="shrink-0">Updated {fmtPlaylistDate(playlist.updatedAt || playlist.createdAt)}</span>
              <span className="inline-flex items-center gap-1 shrink-0">
                <CalendarDays className="w-3 h-3" />
                {screenMap.activeCount}/{screenMap.scheduleCount || 0}
              </span>
              {assignments.length > 0 ? (
                <span
                  className="inline-flex items-center gap-1.5 min-w-0"
                  data-testid="row-assignments"
                  title={assignmentTitle}
                >
                  {assignments.slice(0, ASSIGNMENT_PREVIEW).map((a) => (
                    <span key={a.key} className="inline-flex items-center gap-1 min-w-0 max-w-40">
                      {/* Dot carries the state the row has no room to spell out:
                          emerald = up, amber = assigned but DARK (the case the
                          operator actually needs to catch), sky = a group. */}
                      <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${a.kind === 'group' ? 'bg-sky-400' : a.online ? 'bg-emerald-500' : 'bg-amber-400'}`} />
                      {a.kind === 'group'
                        ? <Layers className="w-3 h-3 shrink-0" />
                        : <Monitor className="w-3 h-3 shrink-0" />}
                      <span className={`truncate ${a.kind === 'screen' && !a.online ? 'text-amber-600 font-semibold' : 'text-slate-500'}`}>
                        {a.name}
                      </span>
                    </span>
                  ))}
                  {assignmentOverflow > 0 && (
                    <span className="shrink-0 font-semibold text-slate-400">+{assignmentOverflow}</span>
                  )}
                </span>
              ) : (
                <span
                  className="inline-flex items-center gap-1 shrink-0 text-amber-600 font-semibold"
                  data-testid="row-assignments"
                  title={assignmentTitle}
                >
                  <WifiOff className="w-3 h-3" />
                  {hasFleet ? assignmentSummary : t('playlistsPage.notAssigned')}
                </span>
              )}
              {hasScreens && (
                <span className="inline-flex items-center gap-1 shrink-0">
                  <Monitor className="w-3 h-3" />
                  {onlineScreens.length}/{screenMap.screens.length} online
                </span>
              )}
            </div>
          </div>
          {/* Live chip */}
          <div className="shrink-0 pointer-events-auto">
            {hasSchedules ? (
              <StatusPill tone={isLive ? 'success' : 'neutral'} className="uppercase tracking-wider">
                {isLive ? '● Live' : '○ Off'}
              </StatusPill>
            ) : (
              <StatusPill tone="warning" className="uppercase tracking-wider">{t('playlistsPage.unscheduled')}</StatusPill>
            )}
          </div>
          {/* On/off toggle */}
          <button
            onClick={handleToggleClick}
            disabled={togglePending || isViewer}
            title={isViewer ? 'Read-only — viewer role' : (hasSchedules ? (isLive ? 'Turn playlist off — pauses all schedules' : 'Turn playlist on — activates all schedules') : 'Set a schedule first')}
            aria-label={isLive ? 'Turn off' : 'Turn on'}
            className={`relative z-10 shrink-0 inline-flex items-center h-6 w-11 rounded-full transition-colors pointer-events-auto ${isLive ? 'bg-emerald-500' : 'bg-slate-300'} ${togglePending ? 'opacity-50' : ''} disabled:opacity-50 disabled:cursor-not-allowed`}
          >
            <span className={`inline-block w-4 h-4 bg-white rounded-full shadow-sm transform transition-transform ${isLive ? 'translate-x-6' : 'translate-x-1'}`} />
          </button>
          {/* Delete is hover-gated → undiscoverable on touch; hide it below
              sm so it doesn't steal width from the name (mobile delete lives
              in the detail view). */}
          <button
            onClick={(e) => { e.stopPropagation(); onDelete(); }}
            disabled={isViewer}
            title={isViewer ? 'Read-only — viewer role' : undefined}
            aria-label={`Delete playlist ${playlist.name}`}
            className="relative z-10 shrink-0 hidden sm:flex p-1.5 rounded-lg text-slate-200 hover:text-red-500 hover:bg-red-50 opacity-0 group-hover:opacity-100 transition-all pointer-events-auto disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
          <ChevronRight className="shrink-0 w-4 h-4 text-slate-300 group-hover:text-indigo-500 group-hover:translate-x-0.5 transition-all" />
        </div>
      </div>
    );
  }

  // Grid view (default)
  return (
    <div className="group relative bg-white rounded-2xl border border-slate-100 hover:border-indigo-200 hover:shadow-[0_8px_30px_rgba(99,102,241,0.08)] transition-all duration-300 overflow-hidden">
      <button
        onClick={onOpen}
        aria-label={`Open playlist ${playlist.name}`}
        className="absolute inset-0 w-full h-full cursor-pointer focus:outline-none focus:ring-2 focus:ring-inset focus:ring-indigo-500 z-0"
      />
      {/* Top accent bar */}
      <div className={`h-1 ${isTemplate ? 'bg-gradient-to-r from-violet-500 to-purple-500' : hasScreens ? 'bg-gradient-to-r from-emerald-400 to-teal-400' : 'bg-slate-200'}`} />

      <div className="p-5">
        {/* Header row */}
        <div className="flex items-start justify-between mb-3">
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 mb-1">
              <h3 className="text-sm font-bold text-slate-800 truncate">{playlist.name}</h3>
              {hasSchedules && (
                <StatusPill tone={isLive ? 'success' : 'neutral'} className="uppercase tracking-wider">
                  {isLive ? '● Live' : '○ Off'}
                </StatusPill>
              )}
            </div>
            <div className="flex items-center gap-2">
              <StatusPill tone={isTemplate ? 'brand' : 'info'} className="uppercase tracking-wider">
                {contentLabel}
              </StatusPill>
              <span className="text-[10px] text-slate-400">
                {isTemplate
                  ? `${playlist.template.screenWidth}x${playlist.template.screenHeight}`
                  : `${slideCount} slide${slideCount !== 1 ? 's' : ''}`
                }
              </span>
            </div>
            <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[10px] text-slate-400">
              <span className="truncate max-w-44" title={creator}>By {creator}</span>
              <span>Created {fmtPlaylistDate(playlist.createdAt)}</span>
              <span>Updated {fmtPlaylistDate(playlist.updatedAt || playlist.createdAt)}</span>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            {/* On/off toggle — always visible on the card so the
                operator doesn't have to drill in to flip state. */}
            <button
              onClick={handleToggleClick}
              disabled={togglePending || isViewer}
              title={isViewer ? 'Read-only — viewer role' : (hasSchedules ? (isLive ? 'Turn playlist off — pauses all schedules' : 'Turn playlist on — activates all schedules') : 'Set a schedule first — opens editor')}
              aria-label={isLive ? 'Turn off' : 'Turn on'}
              className={`relative z-10 shrink-0 inline-flex items-center h-6 w-11 rounded-full transition-colors ${isLive ? 'bg-emerald-500' : hasSchedules ? 'bg-slate-300' : 'bg-amber-200'} ${togglePending ? 'opacity-50' : ''} disabled:opacity-50 disabled:cursor-not-allowed`}
            >
              <span className={`inline-block w-4 h-4 bg-white rounded-full shadow-sm transform transition-transform ${isLive ? 'translate-x-6' : 'translate-x-1'}`} />
            </button>
            <button
              onClick={(e) => { e.stopPropagation(); onDelete(); }}
              disabled={isViewer}
              title={isViewer ? 'Read-only — viewer role' : undefined}
              aria-label={`Delete playlist ${playlist.name}`}
              className="relative z-10 p-1.5 rounded-lg text-slate-200 hover:text-red-500 hover:bg-red-50 opacity-0 group-hover:opacity-100 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Hero preview thumbnail (operator 2026-05-25: "playlists
            should all have a preview, even a custom template should
            give a preview in the playlist...and if its multiple
            images, a slow scroll thru them would be really nice").
            Single component handles all variants: cross-fade
            slideshow for image playlists ≥2, first-frame for video,
            live ScaledTemplateThumbnail render for templates, 2×2
            grid for mixed content. Pauses when offscreen and on
            prefers-reduced-motion. Previously: a flat 4-thumb strip
            shown only for asset (non-template) playlists; templates
            had no preview at all. */}
        <div className="mb-3">
          <PlaylistPreviewThumb
            playlist={playlist}
            templateLookup={templateLookup}
            size="tile"
          />
        </div>

        {/* Screen Assignments — the hero section */}
        <div className="mt-1">
          {hasScreens ? (
            <div className="space-y-1.5">
              {/* Individual screens with status */}
              {screenMap.screens.map((screen: any) => (
                <div key={screen.id} className="flex items-center gap-2 py-1.5 px-2.5 rounded-lg bg-slate-50/80">
                  <span className={`w-2 h-2 rounded-full shrink-0 ${screen.status === 'ONLINE' ? 'bg-emerald-500 shadow-[0_0_6px_rgba(16,185,129,0.4)]' : 'bg-slate-300'}`} />
                  <Monitor className="w-3 h-3 text-slate-400 shrink-0" />
                  <span className="text-[11px] font-medium text-slate-600 truncate">{screen.name}</span>
                  <span className={`text-[9px] font-bold ml-auto shrink-0 ${screen.status === 'ONLINE' ? 'text-emerald-600' : 'text-slate-400'}`}>
                    {screen.status === 'ONLINE' ? 'LIVE' : 'OFF'}
                  </span>
                </div>
              ))}
              {/* Screen groups */}
              {screenMap.groups.map((group: any) => (
                <div key={group.id} className="flex items-center gap-2 py-1.5 px-2.5 rounded-lg bg-slate-50/80">
                  <span className="w-2 h-2 rounded-full shrink-0 bg-sky-400" />
                  <Layers className="w-3 h-3 text-slate-400 shrink-0" />
                  <span className="text-[11px] font-medium text-slate-600 truncate">{group.name}</span>
                  <span className="text-[9px] font-bold text-sky-600 ml-auto shrink-0">{group.screenCount} screen{group.screenCount !== 1 ? 's' : ''}</span>
                </div>
              ))}
              {/* Schedule summary */}
              <div className="flex items-center gap-1.5 mt-1 pt-1.5 border-t border-slate-100">
                <CalendarDays className="w-3 h-3 text-slate-400" />
                <span className="text-[10px] text-slate-400">
                  {screenMap.activeCount} active schedule{screenMap.activeCount !== 1 ? 's' : ''}
                  {screenMap.scheduleCount > screenMap.activeCount && ` (${screenMap.scheduleCount - screenMap.activeCount} paused)`}
                </span>
              </div>
            </div>
          ) : (
            <div className="flex items-center gap-2 py-3 px-3 rounded-lg bg-amber-50/60 border border-amber-100/60">
              <WifiOff className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span className="text-[11px] text-amber-600 font-medium">{t('playlistsPage.notAssigned')}</span>
            </div>
          )}
        </div>
      </div>

      {/* Footer — click prompt */}
      <div className="px-5 py-2.5 border-t border-slate-50 bg-slate-50/30 flex items-center justify-between">
        <span className="text-[10px] text-slate-400 font-medium truncate" title={assignmentSummary}>
          {screenMap.scheduleCount > 0
            ? `${assignmentSummary} - ${onlineScreens.length} screen${onlineScreens.length !== 1 ? 's' : ''} online`
            : 'No schedules'
          }
        </span>
        <ChevronRight className="w-3.5 h-3.5 text-slate-300 group-hover:text-indigo-500 group-hover:translate-x-0.5 transition-all" />
      </div>
    </div>
  );
}

// --- Main page ---
/**
 * ClassicPlaylistsPage — the pre-Operations-v1 Playlists page, PRESERVED.
 *
 * It is reachable three ways, and nothing about its behaviour changed when the
 * v1 library landed in front of it:
 *
 *   1. `Classic view` in the v1 library footer (per-user, persisted, no deploy).
 *   2. A `?classic=<id>` deep link, opened at one playlist.
 *   3. EMBEDDED inside the v1 workspace's Content and Publishing tabs.
 *
 * (3) is why this file is not byte-for-byte what it was: rather than
 * re-implementing drag-and-drop ordering, per-item windows, the asset picker,
 * the publish sheet, blast radius, submit-for-review and unsaved-change
 * protection in a second place — and losing one of them by accident — the
 * workspace MOUNTS THIS EDITOR. The embed contract below is the whole change:
 * four optional props that pin it to one playlist and let the workspace own
 * the surrounding chrome. Every code path an operator can reach is the same
 * code that has been running in production.
 *
 * The classic page's own detail view already separated content from scheduling
 * as internal `editor` / `schedules` tabs, which is exactly the Content /
 * Publishing split the handoff asks for — `embedSection` selects between them.
 */
export interface ClassicPlaylistsPageProps {
  /**
   * Render ONLY this playlist's detail view — no library, no page header.
   * The workspace supplies its own header, tabs and back button.
   */
  embedPlaylistId?: string;
  /** Which half of the detail view to show while embedded. */
  embedSection?: 'content' | 'publishing';
  /**
   * Standalone deep link (`?classic=`): start on this playlist, but keep
   * the page's own chrome and let Back return to the library as usual.
   */
  initialPlaylistId?: string;
}

export default function ClassicPlaylistsPage({
  embedPlaylistId,
  embedSection,
  initialPlaylistId,
}: ClassicPlaylistsPageProps = {}) {
  const tx = useTranslations('playlistsPage.editor');
  const tReach = useTranslations('playlistsPage.reach');
  const uiLocale = useLocale();
  const dateLocale = uiLocale !== 'en' && isAppLocale(uiLocale) ? LOCALE_HTML_LANG[uiLocale] : undefined;
  const words = usePlaylistWords();
  const t = useTranslations();
  const tTemplates = useTranslations('templatesPage');
  const templateCategories = useTenantCopy().templateCategories;
  const embedded = !!embedPlaylistId;
  const playlistsQuery = usePlaylists();
  const { data: playlists, isLoading, isError, refetch } = playlistsQuery;
  const { data: assets } = useAssets();
  const { data: folders } = useAssetFolders();
  const screenGroupsQuery = useScreenGroups();
  const { data: screenGroups } = screenGroupsQuery;
  const schedulesQuery = useSchedules();
  const { data: schedules } = schedulesQuery;
  const screensQuery = useScreens();
  const { data: screens } = screensQuery;
  /**
   * The lists the "one screen, two playlists" question reads, as values that
   * can say "not known yet". A list that has not loaded, or failed to, is
   * never treated as empty: no replacing rule is sent until all four arrived.
   */
  const replacementLists: Known<ReplacementLists> = allKnown({
    playlists: knownFromQuery(playlistsQuery, (d) => d as OpsPlaylistRef[]),
    schedules: knownFromQuery(schedulesQuery, (d) => d as OpsScheduleRef[]),
    screens: knownFromQuery(screensQuery, (d) => d as OpsScreenRef[]),
    groups: knownFromQuery(screenGroupsQuery, (d) => d as OpsGroupRef[]),
  });
  const conflictT = (key: string, values?: Record<string, string | number>) => t(`playlistConflict.${key}`, values as never);
  /** Say why nothing was sent, and refetch what failed. */
  const refuseUnchecked = async (retry?: () => void) => {
    retry?.();
    await appAlert({
      title: t('playlistDialogs.wizardUncheckedTitle'),
      message: retry ? t('playlistDialogs.checkFailed') : t('playlistDialogs.checking'),
      tone: 'warn',
    });
  };
  const { data: templates } = useTemplates();
  const createPlaylist = useCreatePlaylist();
  const deletePlaylist = useDeletePlaylist();
  const saveItems = useReorderPlaylistItems();
  const createSchedule = useCreateSchedule();
  const deleteSchedule = useDeleteSchedule();
  const toggleSchedule = useToggleSchedule();
  const updateSchedule = useUpdateSchedule();
  const setPlaylistActive = useSetPlaylistActive();

  // Grid (tile) vs list (compact row) view — persisted per-tab in
  // sessionStorage so a refresh doesn't reset the operator's choice.
  // Matches the Screens page pattern.
  const [playlistView, setPlaylistView] = useState<'grid' | 'list'>('grid');
  const [playlistSort, setPlaylistSort] = useState<PlaylistSort>('latest');
  const [playlistSearch, setPlaylistSearch] = useState('');
  const [creatorFilter, setCreatorFilter] = useState('all');
  const [assignmentFilter, setAssignmentFilter] = useState<AssignmentFilter>('all');
  const [targetFilter, setTargetFilter] = useState('all');
  useEffect(() => {
    try {
      const v = sessionStorage.getItem('edu_playlist_view');
      if (v === 'grid' || v === 'list') setPlaylistView(v);
    } catch { /* sessionStorage may be unavailable */ }
  }, []);
  useEffect(() => {
    try { sessionStorage.setItem('edu_playlist_view', playlistView); } catch {}
  }, [playlistView]);

  const [editingScheduleId, setEditingScheduleId] = useState<string | null>(null);
  const [editSchedTarget, setEditSchedTarget] = useState('');
  const [editSchedMode, setEditSchedMode] = useState<'always' | 'scheduled'>('always');
  const [editSchedDays, setEditSchedDays] = useState<string[]>([]);
  const [editSchedTimeStart, setEditSchedTimeStart] = useState('08:00');
  const [editSchedTimeEnd, setEditSchedTimeEnd] = useState('15:00');
  const [publishMode, setPublishMode] = useState<'append' | 'replace'>('replace');

  // Embedded: pinned to one playlist for the life of the mount. Deep-linked:
  // seeded once, then behaves exactly as a click on that row would have.
  const [selectedId, setSelectedId] = useState<string | null>(
    embedPlaylistId ?? initialPlaylistId ?? null,
  );
  // 2026-05-26 — `showCreate` now drives the modal <PlaylistCreateWizard>
  // mounted at the bottom of the page. The legacy mid-page card with
  // its `createMode` / `newName` / `selectedTemplateId` state was retired
  // because the operator wanted a proper guided modal:
  //   "i dont like how hitting new playlist just pops open a menu in
  //    the middle of the playlist dashboard, it should open a window
  //    inside the dashboard area where i do all of my playlist
  //    configuration, so i click new playlist popup comes up, i name
  //    it, i pick asset or template, then it takes me to select the
  //    media, then it take me to select the screen or screens, then it
  //    take me to the publishing section....just flows through so
  //    clean it makes sense to everyone"
  // The wizard self-contains every step (name + type → content →
  // screens → publish → review). When it returns onCreated, we drop
  // straight into the new playlist's editor.
  const [showCreate, setShowCreate] = useState(false);
  // Assets → "Create playlist" handoff: the Assets page stashes the
  // selected asset ids in sessionStorage + navigates here with
  // ?newPlaylist=1. On mount we open the wizard pre-seeded with them,
  // then clear both so a manual "New Playlist" later starts blank.
  const [pendingAssetIds, setPendingAssetIds] = useState<string[] | undefined>(undefined);
  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const params = new URLSearchParams(window.location.search);
      const wants = params.get('newPlaylist') === '1';
      const raw = sessionStorage.getItem('edu_new_playlist_assets');
      if (!wants && !raw) return;
      let ids: string[] = [];
      if (raw) {
        try { const p = JSON.parse(raw); if (Array.isArray(p)) ids = p.filter((x) => typeof x === 'string'); } catch { /* ignore */ }
      }
      sessionStorage.removeItem('edu_new_playlist_assets');
      if (wants) {
        params.delete('newPlaylist');
        const qs = params.toString();
        window.history.replaceState(null, '', window.location.pathname + (qs ? `?${qs}` : ''));
      }
      if (ids.length > 0) setPendingAssetIds(ids);
      setShowCreate(true);
    } catch { /* ignore */ }
  }, []);
  const [showPicker, setShowPicker] = useState(false);
  // Templates mixed into playlists (2026-12-11) — the "Add template" picker.
  const [showTemplatePicker, setShowTemplatePicker] = useState(false);
  const [showPublishModal, setShowPublishModal] = useState(false);
  /**
   * The Schedule tab's own dialog (2026-09-16). `schedule: null` adds a new
   * window; a row edits that one. Separate from `showPublishModal` on purpose
   * — that sheet still owns the FIRST publish, where picking screens is the
   * point. This one never mentions a screen.
   */
  const [scheduleDialog, setScheduleDialog] = useState<{
    open: boolean; schedule: any | null; applyToIds?: string[];
  }>({
    open: false,
    schedule: null,
  });
  // Submit-for-review (Sprint 1.5). CONTRIBUTOR role can submit a
  // playlist + its items for admin approval instead of publishing
  // directly. The button only shows for that role.
  const [showSubmitModal, setShowSubmitModal] = useState(false);
  const [submitNote, setSubmitNote] = useState('');
  const [submitReviewerIds, setSubmitReviewerIds] = useState<string[]>([]);
  // 2026-05-26 P0-4 — Submit-for-Review must deliver the partner's
  // verbatim ask from CLAUDE.md: "they should be able to add assets,
  // customize templates, then CREATE AND SCHEDULE the playlist." Before
  // this fix the frontend hard-coded `scheduleIds: []` so the schedule
  // half of that sentence never happened — admin approves, playlist
  // never plays. The Submit modal now carries an optional target +
  // schedule-mode picker. If the contributor fills it in, draft
  // Schedule rows are created (isActive=false) and their ids ride
  // along in createSubmission(); the backend's approve handler
  // (submissions.controller.ts) flips them to isActive=true on
  // approval. If left empty, behavior is unchanged — admin picks
  // targets after approval.
  const [submitTargets, setSubmitTargets] = useState<string[]>([]);
  const [submitSchedMode, setSubmitSchedMode] = useState<'always' | 'scheduled'>('always');
  const [submitSchedDays, setSubmitSchedDays] = useState<string[]>(EVERY_DAY);
  const [submitSchedTimeStart, setSubmitSchedTimeStart] = useState<string>('08:00');
  const [submitSchedTimeEnd, setSubmitSchedTimeEnd] = useState<string>('17:00');
  // Which time control the submit-for-review window draws. Coarse pointer
  // (phone / tablet) keeps the NATIVE input — iOS and Android already draw a
  // big, well-tuned wheel, and a text field would pop the keyboard over the
  // modal. Read once, lazily: /[schoolId]'s layout renders a neutral
  // placeholder until `mounted`, so there is no SSR pass to mismatch.
  const [coarsePointer] = useState(
    () => typeof window !== 'undefined' && !!window.matchMedia?.('(pointer: coarse)').matches,
  );
  // Hide the mobile tab bar while any of this page's overlays are open so
  // their footers (Choose Media / Submit / Publish action rows) clear the
  // bottom of the screen. The Publish modal in particular is a bottom-sheet
  // on mobile (items-end). PlaylistCreateWizard manages its own lock.
  useOverlayLock(showPicker || showPublishModal || showSubmitModal);
  const toggleSubmitTarget = (target: string) =>
    setSubmitTargets((prev) =>
      prev.includes(target) ? prev.filter((t) => t !== target) : [...prev, target],
    );
  const toggleSubmitDay = (day: string) =>
    setSubmitSchedDays((prev) =>
      prev.includes(day) ? prev.filter((d) => d !== day) : [...prev, day],
    );
  const currentUser = useUIStore((s) => s.user);
  const isContributor = currentUser?.role === 'CONTRIBUTOR';
  const isViewer = currentUser?.role === 'RESTRICTED_VIEWER';
  // Phase 2c — HQ "publish to locations". Only a parent tenant (corporate with
  // child locations) sees the button; useFleet returns >1 location for those.
  const canFleetPublish = currentUser?.role === 'SUPER_ADMIN' || currentUser?.role === 'DISTRICT_ADMIN';
  const fleetForPublish = useFleet({ enabled: canFleetPublish });
  const isHQ = (fleetForPublish.data?.locations?.length ?? 0) > 1;
  const [showPublishToLocations, setShowPublishToLocations] = useState(false);
  const { data: tenantUsers } = useUsers();
  const tenantAdmins = (tenantUsers as any[] | undefined)?.filter((u) => u.role === 'SUPER_ADMIN' || u.role === 'DISTRICT_ADMIN' || u.role === 'SCHOOL_ADMIN') || [];
  const createSubmission = useCreateSubmission();
  const handleSubmitForReview = async () => {
    if (!selectedId) return;
    try {
      // Save unsaved items first — same race as publish: empty playlist
      // gets submitted otherwise.
      if (hasChanges) {
        await saveItems.mutateAsync({
          playlistId: selectedId,
          // One row shape for a file or a template slide (TemplateSlideParts).
          // `muted` is persisted as the operator set it for video only.
          items: localItems.map((item, i) => playlistItemPayload(item, i)),
        });
        setHasChanges(false);
      }
      const assetIds = localItems.map((it: any) => it.assetId || it.asset?.id).filter(Boolean);
      // 2026-05-26 P0-4 — Create draft Schedule rows (isActive=false)
      // for each picked target so the admin's approve flips them live
      // automatically. Empty targets = no schedule pre-staged (admin
      // chooses on approval) — preserves the old behavior. Failures
      // here surface as an error so the contributor doesn't think a
      // schedule was attached when it wasn't.
      const draftScheduleIds: string[] = [];
      if (selectedId && submitTargets.length > 0) {
        const draftScheduleParamsFor = (target: string): ScheduleCreateBody => {
          const isGroup = target.startsWith('group-');
          const targetId = target.replace(/^(group-|screen-)/, '');
          return {
            playlistId: selectedId,
            screenGroupId: isGroup ? targetId : undefined,
            screenId: !isGroup ? targetId : undefined,
            ...scheduleDates('', ''),
            daysOfWeek: submitSchedMode === 'scheduled' ? submitSchedDays.join(',') : undefined,
            timeStart: submitSchedMode === 'scheduled' ? submitSchedTimeStart : undefined,
            timeEnd: submitSchedMode === 'scheduled' ? submitSchedTimeEnd : undefined,
            priority: 0,
            // 'replace' is what the API accepts and what an approval acts on:
            // approving the draft stands down what plays there, as a direct
            // publish does. This line said 'ADD', a value the API has never
            // known, so an Editor who picked screens here was refused (400).
            mode: 'replace',
            // CRITICAL: draft state. Backend's submissions.approve handler
            // (apps/api/src/submissions/submissions.controller.ts:271-273)
            // flips this to true on approval. CONTRIBUTOR can't accidentally
            // publish content live — the gate IS the admin's click.
            isActive: false,
          };
        };
        const results = await Promise.all(
          submitTargets.map((t) => createSchedule.mutateAsync(draftScheduleParamsFor(t))),
        );
        for (const r of results) {
          const id = (r as any)?.id;
          if (typeof id === 'string') draftScheduleIds.push(id);
        }
      }
      await createSubmission.mutateAsync({
        note: submitNote.trim() || undefined,
        notifyUserIds: submitReviewerIds,
        assetIds: Array.from(new Set(assetIds)),
        playlistIds: [selectedId],
        scheduleIds: draftScheduleIds,
      });
      setShowSubmitModal(false);
      setSubmitNote('');
      setSubmitReviewerIds([]);
      setSubmitTargets([]);
      setSubmitSchedMode('always');
      await appAlert({
        title: t('playlistsPage.submittedForReview'),
        message: draftScheduleIds.length > 0
          ? tx('sentToYourReviewerWithDraft', { count: draftScheduleIds.length })
          : tx('theReviewersYouPickedWillSee'),
        tone: 'info',
        confirmLabel: tx('gotIt'),
      });
    } catch (err: any) {
      await appAlert({
        title: tx('couldntSubmitForReview'),
        message: err.message || tx('somethingWentWrongWhileCreatingThe'),
        tone: 'danger',
      });
    }
  };
  // (Retired 2026-05-26) The legacy create flow tracked `newName`,
  // `selectedTemplateId`, and `customTemplates` here. All three now
  // live inside <PlaylistCreateWizard /> — see the showCreate state
  // declaration above for context.
  const [localItems, setLocalItems] = useState<any[]>([]);
  const [selectedItemIds, setSelectedItemIds] = useState<Set<string>>(new Set());
  const [hasChanges, setHasChanges] = useState(false);
  const [pickerFilter, setPickerFilter] = useState<'all' | 'images' | 'videos' | 'urls'>('all');
  const [pickerFolderId, setPickerFolderId] = useState<string | null>(null);
  const [selectedPickerAssets, setSelectedPickerAssets] = useState<Set<string>>(new Set());
  // Inline-upload from the asset picker (so users don't have to leave the
  // playlist they're building, go to /assets, upload, then come back).
  type PickerUpload = {
    id: string;
    name: string;
    progress: number;
    phase: 'uploading' | 'success' | 'error';
    error?: string;
    /** "Connection dropped — resuming…" while a resumable upload reconnects. */
    note?: string;
  };
  const [pickerUploads, setPickerUploads] = useState<PickerUpload[]>([]);
  const pickerUploadErrorText = useUploadErrorText();
  const pickerTooLargeText = useUploadTooLargeText();
  const pickerProblemText = useUploadProblemText();
  const [pickerDragOver, setPickerDragOver] = useState(false);
  const pickerFileInputRef = useRef<HTMLInputElement>(null);
  const queryClient = useQueryClient();
  const [tabRaw, setTabRaw] = useState<'editor' | 'schedules'>('editor');
  // While embedded the workspace's tab strip is the source of truth; the
  // internal tab state stays but is overridden on read, so nothing below has
  // to know which surface it is rendering inside.
  const tab: 'editor' | 'schedules' = embedded
    ? (embedSection === 'publishing' ? 'schedules' : 'editor')
    : tabRaw;
  const setTab = (v: 'editor' | 'schedules') => { if (!embedded) setTabRaw(v); };
  // (Retired 2026-05-26) The legacy `createNameInputRef` + focus
  // effect lived here. The wizard now manages its own name-input
  // focus internally on Step 1 mount.

  // Schedule form state
  const [schedTargets, setSchedTargets] = useState<string[]>([]);
  const toggleTarget = (t: string) => setSchedTargets(prev => prev.includes(t) ? prev.filter(x => x !== t) : [...prev, t]);
  const [schedDays, setSchedDays] = useState<string[]>(EVERY_DAY);
  const [schedTimeStart, setSchedTimeStart] = useState('08:00');
  const [schedTimeEnd, setSchedTimeEnd] = useState('15:00');
  // 2026-05-14 — date-range bounds for the schedule itself (separate
  // from timeStart/timeEnd which are time-of-DAY). Operator: "we
  // should have the ability to publish on a specific date, so like
  // from this date to this date and start at this time". When set,
  // the schedule only runs on calendar days between schedStartDate
  // and schedEndDate (inclusive); when empty, falls back to current
  // behavior (starts now, never ends). Format: YYYY-MM-DD from the
  // native <input type="date"> picker.
  const [schedStartDate, setSchedStartDate] = useState<string>('');
  const [schedEndDate, setSchedEndDate] = useState<string>('');
  const [schedMode, setSchedMode] = useState<'always' | 'scheduled'>('always');
  // 2026-05-05 — schedule-level audio override picked at publish time.
  // true  = force every video on this schedule muted
  // false = force every video on this schedule unmuted
  // Sent as schedule.mutedOverride to the API; manifest resolver
  // applies this BEFORE per-item PlaylistItem.muted. Defaults true
  // (mute) to match the prior always-muted behavior — operator flips
  // off when they want sound on the targeted screens.
  const [schedMuted, setSchedMuted] = useState<boolean>(true);

  const selectedPlaylist = playlists?.find((p: any) => p.id === selectedId);
  // A board fills the screen, so it has no rotation to join: it always replaces.
  const isBoard = !!selectedPlaylist?.template;
  const sheetMode = isBoard ? 'replace' : publishMode;

  // ── A playlist selected WITHOUT a click still needs its items ──────────
  //
  // Greg, 2026-09-15: "why does the playlist show empty when i click on it? all
  // my content should be there". `localItems` is the working copy this editor
  // edits AND SAVES, and it was filled in exactly two places: a click on a row
  // (handleSelect) and the ?publishPlaylist hand-off. Opened any other way —
  // the v1 playlist page mounting this editor with `embedPlaylistId`, or "Open
  // full editor" deep-linking `initialPlaylistId` — the playlist was selected
  // with an EMPTY working copy. Reproduced in the sandbox on both routes:
  // "Empty playlist" over a playlist holding 3 items. Because Save writes the
  // working copy, adding one item there and saving would have REPLACED the
  // playlist's real items with that one.
  //
  // So the first time a selected playlist is available, and nothing has been
  // edited, its items are copied in — once per selection. This runs during
  // render (React's "adjust state when a value changes" pattern) rather than in
  // an effect, so the editor never paints an empty list first, and a later
  // background refetch of the same playlist cannot overwrite edits in progress.
  const [hydratedForId, setHydratedForId] = useState<string | null>(null);
  if (selectedPlaylist && hydratedForId !== selectedPlaylist.id && !hasChanges) {
    setHydratedForId(selectedPlaylist.id);
    setLocalItems(selectedPlaylist.items || []);
  }
  const playlistSchedules = (schedules || []).filter((s: any) => s.playlistId === selectedId);

  /**
   * One card per WINDOW, not per row (Greg, 2026-09-16: "it should not show
   * multiple schedules per screen, one schedule covers all screens...we could
   * have multiple schedules but it covers every displays not a huge list like
   * this").
   *
   * The data model is one Schedule row per TARGET, so a playlist on ten screens
   * and a group produced eleven cards that all read "Every day · All day". They
   * are one decision wearing eleven rows. Grouped on the fields that actually
   * differ — days, times, and the audio override, since a muted rule and an
   * unmuted one at the same hours are genuinely different — and every action on
   * the card applies to every row behind it.
   *
   * A plain const, NOT useMemo: `playlistSchedules` is rebuilt every render, so
   * a memo keyed on it would recompute anyway while adding a hook.
   */
  const scheduleWindows = (() => {
    const byWindow = new Map<string, {
      key: string; sample: any; ids: string[];
      screenIds: Set<string>; groupIds: Set<string>; activeCount: number;
      /** Every distinct audio setting inside this window — >1 means mixed. */
      mutes: Set<boolean | 'per-item'>;
      /**
       * Rule 16 (2026-09-26): rules held for a 1080p playback copy (the sweep
       * starts them), and rules whose copy FAILED (inert until retried).
       */
      pendingIds: string[];
      failedRules: any[];
    }>();
    const activeByWindow = new Map<string, Set<string>>();
    const pendingByWindow = new Map<string, Set<string>>();
    for (const s of playlistSchedules) {
      // WINDOW ONLY. Greg, 2026-09-16: "how do i have two schedules for the
      // same playlist but 1 has only 1 screen assigned....that shouldnt be
      // possible". It was possible because I had put the audio override in this
      // key, so one screen saved as Muted split away from nine on per-video
      // audio and presented as a second schedule. It is not a second schedule —
      // it is the same window with one screen's audio set differently. The card
      // says so below ("Mixed audio") instead of fracturing.
      // The dates are part of the window: one playlist can be booked for two
      // days at the same hours. A start that has passed is no date of its own.
      const from = s.startTime && !isOnByDate({ startTime: s.startTime }) ? toLocalIsoDate(new Date(s.startTime)) : '';
      const to = s.endTime ? toLocalIsoDate(new Date(s.endTime)) : '';
      const key = `${s.daysOfWeek || ''}|${s.timeStart || ''}|${s.timeEnd || ''}|${from}|${to}`;
      let e = byWindow.get(key);
      if (!e) {
        e = { key, sample: s, ids: [], screenIds: new Set(), groupIds: new Set(), activeCount: 0, mutes: new Set(), pendingIds: [], failedRules: [] };
        byWindow.set(key, e);
      }
      e.mutes.add(s.mutedOverride ?? 'per-item');
      e.ids.push(s.id);
      if (s.screenId) e.screenIds.add(s.screenId);
      if (s.screenGroupId) e.groupIds.add(s.screenGroupId);
      if (s.pendingMedia && !s.isActive) {
        if (s.pendingMediaError) e.failedRules.push(s);
        else {
          e.pendingIds.push(s.id);
          let pend = pendingByWindow.get(key);
          if (!pend) { pend = new Set<string>(); pendingByWindow.set(key, pend); }
          if (s.screenId) pend.add(s.screenId);
          if (s.screenGroupId) pend.add(`group:${s.screenGroupId}`);
        }
      }
      if (s.isActive) {
        e.activeCount += 1;
        // Track WHICH screens are still running, not just how many rules are.
        // A window with one paused screen is not an off schedule (see below).
        let act = activeByWindow.get(key);
        if (!act) { act = new Set<string>(); activeByWindow.set(key, act); }
        if (s.screenId) act.add(s.screenId);
        if (s.screenGroupId) act.add(`group:${s.screenGroupId}`);
      }
    }
    // Resolve what each window actually reaches, so the card can say it.
    const groupById = new Map((screenGroups || []).map((g: any) => [g.id, g]));
    return Array.from(byWindow.values()).map((e) => {
      const reached = new Set<string>(e.screenIds);
      for (const gid of e.groupIds) {
        const g: any = groupById.get(gid);
        const members = g?.screens ?? (screens || []).filter((sc: any) => sc.screenGroupId === gid);
        for (const m of members) if (m?.id) reached.add(m.id);
      }
      // Which of the reached screens are actually still running?
      const resolveMarks = (marks: Set<string>) => {
        const out = new Set<string>();
        for (const mark of marks) {
          if (mark.startsWith('group:')) {
            const gid = mark.slice('group:'.length);
            const g: any = groupById.get(gid);
            const members = g?.screens ?? (screens || []).filter((sc: any) => sc.screenGroupId === gid);
            for (const m of members) if (m?.id) out.add(m.id);
          } else {
            out.add(mark);
          }
        }
        return out;
      };
      const activeReached = resolveMarks(activeByWindow.get(e.key) ?? new Set<string>());
      const pendingReached = resolveMarks(pendingByWindow.get(e.key) ?? new Set<string>());
      // A screen whose copy is preparing is waiting, not paused: it is not
      // counted in "Paused on N of M" (seen live 2026-09-26 — one held screen
      // read as both).
      const pausedReached = new Set([...reached].filter((id) => !activeReached.has(id) && !pendingReached.has(id)));
      return {
        ...e,
        screenCount: reached.size,
        activeScreenCount: activeReached.size,
        pausedScreenCount: pausedReached.size,
        // Screens whose 1080p copy is preparing: they start by themselves.
        pendingScreenCount: pendingReached.size,
        pendingCount: e.pendingIds.length,
        failedError: e.failedRules[0]?.pendingMediaError ?? null,
        allActive: e.activeCount === e.ids.length,
        // 2026-09-16 — Greg, on a schedule showing 10 screens under an ACTIVE
        // playlist: "why does this look like its not active...". It was dimmed
        // to 60% with a grey dot because ONE of its rules was paused, and
        // `allActive` demands every one. A schedule still running on nine of ten
        // screens is RUNNING; saying otherwise sends the operator hunting a
        // problem that is one paused screen, and hides the paused one behind a
        // blanket "off" look. Three states now, not two.
        anyActive: e.activeCount > 0,
      };
    });
  })();

  // ── Express lane handoff: "Put on a screen" from the Templates page ──
  // The templates page creates a template-backed playlist, then navigates here
  // with ?publishPlaylist=<id>. We auto-select that playlist and open the
  // existing single-tenant Publish-to-Screens sheet (role-correct + mobile
  // bottom-sheet) so the operator picks screens and publishes — no layout
  // builder, no desktop wall. Mirrors the Assets → ?newPlaylist=1 pattern.
  //
  // Two-phase so a brief stale-cache first paint can't drop the handoff:
  //  1. On first mount, capture the id into a ref and STRIP the param (so a
  //     refresh / back never re-triggers the sheet).
  //  2. On each `playlists` update, once the target row is present, open the
  //     sheet and clear the pending id. If the row never shows (deleted / wrong
  //     tenant), it simply no-ops — fail safe.
  const publishHandoffIdRef = useRef<string | null>(null);
  const publishHandoffCapturedRef = useRef(false);
  useEffect(() => {
    if (publishHandoffCapturedRef.current) return;
    if (typeof window === 'undefined') return;
    publishHandoffCapturedRef.current = true;
    const params = new URLSearchParams(window.location.search);
    const wantId = params.get('publishPlaylist');
    if (!wantId) return;
    publishHandoffIdRef.current = wantId;
    params.delete('publishPlaylist');
    const qs = params.toString();
    window.history.replaceState(null, '', window.location.pathname + (qs ? `?${qs}` : ''));
  }, []);
  useEffect(() => {
    const wantId = publishHandoffIdRef.current;
    if (!wantId || !playlists) return;
    const target = playlists.find((p: { id: string }) => p.id === wantId);
    if (!target) return; // not loaded yet (or gone) — wait for the next update
    publishHandoffIdRef.current = null; // consume — open exactly once
    // Select it (same state handleSelect sets) + open Publish with fresh
    // defaults, matching the in-page "Publish" button's onClick.
    setSelectedId(target.id);
    setLocalItems(target.items || []);
    setHasChanges(false);
    setTab('editor');
    setEditingScheduleId(null);
    setSchedTargets([]);
    setSchedMode('always');
    setSchedMuted(true);
    setShowPublishModal(true);
  }, [playlists]);

  // --- Build playlist → screen mapping for dashboard cards ---
  const playlistScreenMap = useMemo(() => {
    const map: Record<string, { screens: any[]; groups: any[]; scheduleCount: number; activeCount: number }> = {};
    if (!playlists) return map;
    const screenLookup = new Map((screens || []).map((s: any) => [s.id, s]));
    const groupLookup = new Map((screenGroups || []).map((g: any) => [g.id, g]));

    for (const pl of playlists) {
      const plSchedules = (schedules || []).filter((s: any) => s.playlistId === pl.id);
      const screenSet = new Map<string, any>();
      const groupSet = new Map<string, any>();

      for (const sched of plSchedules) {
        // Direct screen assignment
        if (sched.screenId) {
          const liveScreen = screenLookup.get(sched.screenId) || sched.screen;
          if (liveScreen) screenSet.set(sched.screenId, liveScreen);
        }
        // Screen group assignment — expand to individual screens
        if (sched.screenGroupId) {
          const liveGroup = groupLookup.get(sched.screenGroupId) || sched.screenGroup;
          if (!liveGroup) continue;
          groupSet.set(sched.screenGroupId, {
            ...liveGroup,
            screenCount: liveGroup.screens?.length || 0,
          });
          // Also add individual screens from the group
          if (liveGroup.screens) {
            for (const s of liveGroup.screens) {
              screenSet.set(s.id, s);
            }
          }
        }
      }

      map[pl.id] = {
        screens: Array.from(screenSet.values()),
        groups: Array.from(groupSet.values()),
        scheduleCount: plSchedules.length,
        activeCount: plSchedules.filter((s: any) => s.isActive).length,
      };
    }
    return map;
  }, [playlists, schedules, screens, screenGroups]);

  // Template → zone-rich lookup so PlaylistCard can render a live
  // ScaledTemplateThumbnail for template-based playlists without
  // refetching per row. The /templates list endpoint already returns
  // zones + bg + dimensions (see templates.controller.ts list()),
  // and useTemplates() is called once at the page level — this just
  // reshapes it into a Map for O(1) lookup by the cards.
  const templateLookup = useMemo<Record<string, TemplateLookupEntry | undefined>>(() => {
    const map: Record<string, TemplateLookupEntry | undefined> = {};
    for (const t of (templates as any[] | undefined) || []) {
      if (!t?.id) continue;
      map[t.id] = {
        zones: t.zones || [],
        screenWidth: t.screenWidth || 1920,
        screenHeight: t.screenHeight || 1080,
        bgImage: t.bgImage || null,
        bgGradient: t.bgGradient || null,
        bgColor: t.bgColor || null,
      };
    }
    return map;
  }, [templates]);

  // --- Quick stats ---
  const totalScreensOnline = (screens || []).filter((s: any) => s.status === 'ONLINE').length;
  const totalScreens = (screens || []).length;
  const activeSchedules = (schedules || []).filter((s: any) => s.isActive).length;
  const unassignedPlaylists = (playlists || []).filter((pl: any) => {
    const m = playlistScreenMap[pl.id];
    return !m || m.scheduleCount === 0;
  }).length;
  const creatorOptions = useMemo(() => {
    const seen = new Map<string, string>();
    for (const pl of playlists || []) {
      if (pl.createdBy?.id && pl.createdBy?.email) seen.set(pl.createdBy.id, pl.createdBy.email);
    }
    return Array.from(seen.entries()).sort((a, b) => a[1].localeCompare(b[1]));
  }, [playlists]);
  const displayedPlaylists = useMemo(() => {
    const q = playlistSearch.trim().toLowerCase();
    const list = (playlists || []).filter((pl: any) => {
      const map = playlistScreenMap[pl.id] || { screens: [], groups: [], scheduleCount: 0, activeCount: 0 };
      const creator = creatorLabel(pl);
      const assignmentNames = [
        ...map.screens.map((s: any) => s.name),
        ...map.groups.map((g: any) => g.name),
      ].filter(Boolean);

      if (q) {
        const haystack = [pl.name, creator, ...assignmentNames].join(' ').toLowerCase();
        if (!haystack.includes(q)) return false;
      }

      if (creatorFilter === 'me' && pl.createdBy?.id !== currentUser?.id) return false;
      if (creatorFilter === 'others' && (!pl.createdBy?.id || pl.createdBy.id === currentUser?.id)) return false;
      if (creatorFilter.startsWith('user:') && pl.createdBy?.id !== creatorFilter.slice(5)) return false;
      if (assignmentFilter === 'assigned' && map.scheduleCount === 0) return false;
      if (assignmentFilter === 'unassigned' && map.scheduleCount > 0) return false;
      if (targetFilter.startsWith('screen:') && !map.screens.some((s: any) => s.id === targetFilter.slice(7))) return false;
      if (targetFilter.startsWith('group:') && !map.groups.some((g: any) => g.id === targetFilter.slice(6))) return false;

      return true;
    });

    return [...list].sort((a: any, b: any) => {
      const mapA = playlistScreenMap[a.id] || { screens: [], groups: [] };
      const mapB = playlistScreenMap[b.id] || { screens: [], groups: [] };
      const assignedA = [...mapA.screens, ...mapA.groups].map((x: any) => x.name).filter(Boolean).sort()[0] || '';
      const assignedB = [...mapB.screens, ...mapB.groups].map((x: any) => x.name).filter(Boolean).sort()[0] || '';
      switch (playlistSort) {
        case 'oldest':
          return playlistStamp(a, 'createdAt') - playlistStamp(b, 'createdAt') || a.name.localeCompare(b.name);
        case 'az':
          return a.name.localeCompare(b.name);
        case 'za':
          return b.name.localeCompare(a.name);
        case 'creator':
          return creatorLabel(a).localeCompare(creatorLabel(b)) || a.name.localeCompare(b.name);
        case 'modified':
          return playlistStamp(b, 'updatedAt') - playlistStamp(a, 'updatedAt') || a.name.localeCompare(b.name);
        case 'assigned':
          return assignedA.localeCompare(assignedB) || a.name.localeCompare(b.name);
        case 'latest':
        default:
          return playlistStamp(b, 'updatedAt') - playlistStamp(a, 'updatedAt') || playlistStamp(b, 'createdAt') - playlistStamp(a, 'createdAt') || a.name.localeCompare(b.name);
      }
    });
  }, [playlists, playlistScreenMap, playlistSearch, creatorFilter, assignmentFilter, targetFilter, playlistSort, currentUser?.id]);

  // Activation constraint so clicks on interactive children (duration
  // input, settings button, checkbox) don't accidentally start a drag.
  // 2026-05-14 — split into separate Mouse + Touch sensors. Previously a
  // single PointerSensor with `distance: 8` handled both, but on iOS that
  // setup loses the race against Safari's built-in long-press handler:
  // the user holds the row, iOS fires its text-selection + copy/lookup
  // /translate context menu, and dnd-kit never gets to start the drag
  // because the user lifts their finger reacting to the unexpected menu.
  // The fix:
  //   - MouseSensor with `distance: 8` — desktop unchanged; a click that
  //     stays put still behaves like a click, drag starts after 8px of
  //     pointer movement.
  //   - TouchSensor with `delay: 150ms` — drag wins against iOS's ~500ms
  //     long-press timeout. 150ms is long enough that an accidental tap
  //     on the grip handle doesn't immediately start a drag, but short
  //     enough that the operator's intentional "press + drag" feels
  //     responsive. `tolerance: 6` allows tiny finger jitter during the
  //     150ms hold without canceling the activation.
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 8 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 150, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  // 2026-08-24 — silent-data-loss guard. Both transitions below replace
  // `localItems` wholesale (switch to a different playlist / leave the
  // editor entirely) — without this check an in-progress reorder,
  // duration edit, or time-window edit vanishes with no warning. Mirrors
  // the appConfirm pattern used in 41 other files rather than the native
  // confirm(). See also the beforeunload effect below (handleSave) for
  // the reload/close-tab case, which appConfirm cannot cover.
  const confirmDiscardChanges = async () => {
    if (!hasChanges) return true;
    return appConfirm({
      title: tx('unsavedChanges'),
      message: tx('youHaveUnsavedPlaylistChangesDiscard'),
      confirmLabel: tx('discard'),
      cancelLabel: tx('keepEditing'),
      tone: 'danger',
    });
  };

  const handleSelect = async (pl: any) => {
    if (!(await confirmDiscardChanges())) return;
    setSelectedId(pl.id);
    setLocalItems(pl.items || []);
    setHasChanges(false);
    setTab('editor');
  };

  const handleBack = async () => {
    if (!(await confirmDiscardChanges())) return;
    setSelectedId(null);
    setLocalItems([]);
    setHasChanges(false);
  };

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (over && active.id !== over.id) {
      setLocalItems((items) => {
        const oi = items.findIndex((i: any) => i.id === active.id);
        const ni = items.findIndex((i: any) => i.id === over.id);
        return arrayMove(items, oi, ni);
      });
      setHasChanges(true);
    }
  };

  // (Retired 2026-05-26) `handleCreate` is now owned by
  // <PlaylistCreateWizard>. The wizard's onCreated callback
  // hands the finished playlist back to handleSelect so we drop
  // straight into the editor — see the wizard mount near the bottom
  // of this component.

  // Add a template as one slide of this playlist (templates mixed into
  // playlists, 2026-12-11). A working-copy edit like adding media: Save is the
  // commit point.
  const handleAddTemplateSlide = (template: any) => {
    setLocalItems(prev => [...prev, newTemplateSlideItem(template, prev.length)]);
    setHasChanges(true);
  };

  const handleAddAsset = (asset: any) => {
    const dur = asset.mimeType?.startsWith('video/') || asset.mimeType?.startsWith('audio/') ? 30000 : 10000;
    const generateId = () => {
      try { return crypto.randomUUID(); } catch { return Math.random().toString(36).substring(2, 10); }
    };
    setLocalItems(prev => [...prev, {
      id: `new-${generateId()}`,
      assetId: asset.id,
      durationMs: dur,
      sequenceOrder: prev.length,
      // The working copy carries what the row and the picker RENDER from —
      // the poster (VideoPreviewThumb) and the probe facts behind the encode
      // grade (2026-09-24). Without them a video added this session showed a
      // bare black tile and no warning until the next save + refetch.
      asset: {
        id: asset.id,
        fileUrl: asset.fileUrl,
        mimeType: asset.mimeType,
        originalName: asset.originalName,
        posterUrl: asset.posterUrl ?? null,
        processingMeta: asset.processingMeta ?? null,
        createdAt: asset.createdAt ?? null,
      },
    }]);
    setHasChanges(true);
  };

  const handleRemove = (id: string) => { setLocalItems(prev => prev.filter(i => i.id !== id)); setSelectedItemIds(prev => { const n = new Set(prev); n.delete(id); return n; }); setHasChanges(true); };
  // Bulk remove for the selection toolbar (2026-09-24). Same contract as
  // handleRemove: it edits the working copy and flags it dirty — Save is
  // the commit point, so there is no confirm step here either. The
  // selection is cleared because every id in it is gone.
  const handleRemoveSelected = () => {
    const ids = selectedItemIds;
    if (ids.size === 0) return;
    setLocalItems(prev => prev.filter(i => !ids.has(i.id)));
    setSelectedItemIds(new Set());
    setHasChanges(true);
  };
  const handleDuration = (id: string, sec: number) => { setLocalItems(prev => prev.map(i => i.id === id ? { ...i, durationMs: sec * 1000 } : i)); setHasChanges(true); };
  const handleUpdateItem = (id: string, updates: any) => { setLocalItems(prev => prev.map(i => i.id === id ? { ...i, ...updates } : i)); setHasChanges(true); };
  
  const handleToggleSelect = (id: string) => {
    setSelectedItemIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleSelectAll = (select: boolean) => {
    if (select) setSelectedItemIds(new Set(localItems.map(i => i.id)));
    else setSelectedItemIds(new Set());
  };
  const itemsState = selectionState(selectedItemIds.size, localItems.length);

  const handleSave = async () => {
    if (!selectedId) return;
    await saveItems.mutateAsync({
      playlistId: selectedId,
      // A file or a template slide — one row shape (TemplateSlideParts).
      items: localItems.map((item, i) => playlistItemPayload(item, i)),
    });
    setHasChanges(false);
  };

  useEffect(() => {
    // 2026-08-24 — silent-data-loss guard, part 2. beforeunload is the
    // LAST line of defence against losing unsaved reorders/duration/
    // time-window edits when the operator hits ⌘R / F5 / closes the tab
    // — in-page transitions (switch playlist, Back button) are guarded
    // separately via confirmDiscardChanges/appConfirm above; this covers
    // the paths React can't intercept. Browsers intentionally hardcode
    // the dialog message ("Leave site? Changes you made may not be
    // saved") for security — we cannot replace it with our themed
    // AppDialog. Mirrors BuilderShell.tsx's template-editor pattern
    // (apps/web/src/components/template-builder/BuilderShell.tsx).
    const warn = (e: BeforeUnloadEvent) => {
      if (hasChanges) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', warn);
    // Same answer for the unsaved-work registry (StaleBundleWatcher).
    const unregister = registerUnsavedWork(() => hasChanges);
    return () => {
      window.removeEventListener('beforeunload', warn);
      unregister();
    };
  }, [hasChanges]);

  // 2026-05-04 — operator: "when i edit a playlist and add a new
  // screen to it, it makes me hit publish 3 times before it
  // publishes, its like each time i hit its saving or adding
  // instead of doing it all in one button push of publish".
  //
  // Cause: the Publish button's loading state was bound to
  // `createSchedule.isPending` only — but submitSchedule does
  // saveItems FIRST, then createSchedule second. During the
  // saveItems phase (which can take several seconds on a
  // multi-asset playlist), the button STILL says "Publish" with
  // no spinner. Operator clicks again. Each click fires another
  // submitSchedule call. The click flood eventually completes
  // the whole pipeline by accident.
  //
  // Fix: a single `publishSubmitting` flag covers the ENTIRE
  // pipeline (save → schedule loop → state cleanup). Button
  // disabled + "Publishing…" text shows from first click to
  // final completion. Subsequent clicks are dropped.
  const [publishSubmitting, setPublishSubmitting] = useState(false);
  // Unified submit for the Publish/Save modal. `activate=false` = save
  // as a draft (isActive: false server-side). The UI wires two buttons
  // to this function — "Save" (activate=false) and "Publish"
  // (activate=true) — so the operator can stage a schedule ahead of
  // time and then flip it live from the playlist card's on/off toggle.
  const submitSchedule = async (activate: boolean) => {
    if (schedTargets.length === 0) return;
    if (publishSubmitting) return; // dedupe rapid clicks

    // 2026-05-05 — operator: "hitting publish is painfully slow,
    // find out why, i should hit the button and it should publish
    // and not keep me there with the wheel spinning".
    //
    // Two bottlenecks fixed in this rewrite:
    //
    // (1) The for-loop over schedTargets called createSchedule
    //     sequentially. For 2 targets that's 2 round-trips
    //     end-to-end (probably 4-8s on a cold-start Railway pod).
    //     Each createSchedule is independent (different target,
    //     different DB rows) so they can run concurrently. Promise.all
    //     cuts wall-time to ~max(roundtrip), not sum.
    //
    // (2) The modal stayed open with a spinner from the moment the
    //     operator clicked Publish until the LAST mutation resolved.
    //     UX pattern reads as "stuck", reported as "wheel spinning".
    //     Fix: close the modal IMMEDIATELY after click, advance to
    //     Schedules tab, and run the mutation pipeline in the
    //     background. The publishSubmitting flag still prevents
    //     concurrent re-clicks but the operator's screen is no
    //     longer hostage to the round-trip.
    //
    // Failure handling: if anything in the background pipeline
    // throws (saveItems hangs, createSchedule rejects), surface
    // an appAlert pointing the operator at the Schedules tab to
    // verify and retry. Partial success (1 of 2 schedules created)
    // shows up in the schedule list immediately because each
    // createSchedule's onSuccess refetches.

    // Capture inputs before we clear the modal state — the optimistic
    // close path resets schedTargets etc. for the next time the modal
    // opens, but the in-flight pipeline still needs the snapshot.
    const targets = [...schedTargets];
    const playlistId = selectedId;
    const editId = editingScheduleId;
    const itemsSnapshot = localItems.map((item, i) => playlistItemPayload(item, i));
    const needsSave = hasChanges;
    // Launch QA U15 — set only when the operator answers "Replace everything"
    // below; the default keeps a playlist that has time of its own left.
    let replaceAlwaysOn = false;
    /** The active rules the operator agreed to switch off. */
    let confirmedDisplaced: string[] | null = null;
    const targetOf = (target: string) => target.startsWith('group-')
      ? { screenGroupId: target.slice('group-'.length) }
      : { screenId: target.replace(/^screen-/, '') };
    // The date range belongs to the window: on "Always" its fields are not on
    // the sheet, so what is still in them does not count.
    const dates = schedMode === 'scheduled' ? scheduleDates(schedStartDate, schedEndDate) : scheduleDates('', '');
    const scheduleParamsFor = (target: string) => {
      const isGroup = target.startsWith('group-');
      const targetId = target.replace(/^(group-|screen-)/, '');
      return {
        playlistId: playlistId!,
        screenGroupId: isGroup ? targetId : undefined,
        screenId: !isGroup ? targetId : undefined,
        ...dates,
        daysOfWeek: schedMode === 'scheduled' ? schedDays.join(',') : undefined,
        timeStart: schedMode === 'scheduled' ? schedTimeStart : undefined,
        timeEnd: schedMode === 'scheduled' ? schedTimeEnd : undefined,
        priority: 0,
        mode: sheetMode,
        mutedOverride: schedMuted,
        isActive: activate,
        ...(replaceAlwaysOn ? { replaceAlwaysOn: true } : {}),
        ...(confirmedDisplaced ? { confirmedDisplacedScheduleIds: confirmedDisplaced } : {}),
      } as const;
    };

    // One screen, two playlists — THE OTHER DOOR (2026-09-16).
    //
    // Greg, minutes after the Add-screens dialog got this warning: "i was just
    // able to add a screen to a playlist that was already in another
    // playlist...did that fix hit yet?" It had not shipped — and it would not
    // have caught him regardless, because THIS sheet is a second route onto the
    // same act and I had only guarded the dialog and the on/off toggle. Four
    // surfaces create schedules; closing one and calling the job done is how a
    // fix gets reported as shipped while the operator keeps hitting the bug.
    //
    // Gated exactly as the server gates its own displacement
    // (schedules.controller: `willBeActive && mode !== 'append'`): a draft
    // displaces nothing, and an append publish is a deliberate request to
    // coexist with whatever is already on the screen.
    //
    // Placed BEFORE the optimistic close on purpose — after it the sheet is
    // gone and schedTargets is cleared, so a cancel would have nothing to
    // return to. publishSubmitting is still false here, so an early return
    // cannot strand the button.
    if (activate && sheetMode !== 'append' && playlistId) {
      const answer = await confirmReplacement({
        lists: replacementLists,
        targets: targets.map(targetOf),
        // Every target carries the same window and dates: the rule the publish
        // will actually write.
        window: scheduleParamsFor(targets[0] ?? 'screen-'),
        excludePlaylistId: playlistId,
        playlistName: selectedPlaylist?.name || t('playlistDialogs.thisPlaylist'),
        t: conflictT,
        cancelLabel: t('playlistConflict.cancel'),
      });
      // Unknown: nothing is sent, and the sheet stays open with its picks.
      if (answer.state === 'unknown') { await refuseUnchecked(answer.retry); return; }
      // Refusing leaves the sheet open with the picks intact, so the operator
      // can deselect the screens they did not mean to take over.
      if (answer.state === 'cancelled') return;
      replaceAlwaysOn = answer.replaceAlwaysOn;
      confirmedDisplaced = answer.confirmed;
    }

    // OPTIMISTIC CLOSE: operator's modal disappears within the React
    // tick. publishSubmitting stays true so a second click anywhere
    // is still a no-op until the pipeline drains.
    setPublishSubmitting(true);
    setShowPublishModal(false);
    setSchedTargets([]);
    setTab('schedules');
    if (editId) setEditingScheduleId(null);

    // Run the actual work asynchronously.
    (async () => {
      try {
        // CRITICAL: persist playlist items BEFORE creating schedules.
        // Empty-playlist races put screens on the splash. If save
        // fails we abort BEFORE scheduling so we never schedule an
        // empty playlist.
        if (needsSave && playlistId) {
          try {
            await saveItems.mutateAsync({
              playlistId,
              items: itemsSnapshot,
            });
            setHasChanges(false);
          } catch (err) {
            console.error('[playlists] save-before-publish failed:', err);
            await appAlert({
              title: tx('couldntSaveBeforePublishing'),
              message: tx('yourPlaylistEditsFailedToSave'),
              tone: 'danger',
              confirmLabel: tx('gotIt'),
            });
            return;
          }
        }

        if (editId) {
          // Edit mode: drop the original, recreate per target. The
          // delete is awaited first because the parallel creates
          // would otherwise race with it on dedupeKey.
          await deleteSchedule.mutateAsync(editId);
        } else if (!playlistId) {
          return;
        }
        // Each target its own result. A rule the server finds would switch
        // off something the operator was not shown comes back as a 409 and
        // is put to them with the server's list; nothing is resent otherwise.
        const outcome = await sendReplacingRules<string, ScheduleCreateBody>({
          targets,
          confirmed: confirmedDisplaced ?? [],
          create: (body) => createSchedule.mutateAsync(body),
          bodyFor: (target, ids) => ({
            ...scheduleParamsFor(target),
            ...(confirmedDisplaced ? { confirmedDisplacedScheduleIds: ids } : {}),
          }),
          askAgain: (displaced) => askAgain(displaced, {
            screens: (screens || []) as OpsScreenRef[],
            groups: (screenGroups || []) as OpsGroupRef[],
            playlistName: selectedPlaylist?.name || t('playlistDialogs.thisPlaylist'),
            t: conflictT,
            cancelLabel: t('playlistConflict.cancel'),
          }),
        });
        if (outcome.failed.length > 0 || outcome.declined.length > 0) {
          const nameOf = (target: string) => {
            const { screenId, screenGroupId } = targetOf(target) as { screenId?: string; screenGroupId?: string };
            return screenGroupId
              ? (screenGroups || []).find((g: any) => g.id === screenGroupId)?.name || screenGroupId
              : (screens || []).find((sc: any) => sc.id === screenId)?.name || screenId || '';
          };
          throw new Error(t('playlistDialogs.wizardPartial', {
            added: outcome.added.length,
            total: targets.length,
            names: [
              ...outcome.failed.map((f) => `${nameOf(f.target)} (${(f.error as any)?.message || t('playlistDialogs.genericError')})`),
              ...outcome.declined.map((d) => `${nameOf(d)} (${t('playlistDialogs.rowDeclined')})`),
            ].join('; '),
          }));
        }
      } catch (err: any) {
        console.error('[playlists] publish failed:', err);
        await appAlert({
          title: t('playlistsPage.publishError'),
          message: err?.message || tx('someSchedulesMayNotHaveBeen'),
          tone: 'danger',
        });
      } finally {
        setPublishSubmitting(false);
      }
    })();
  };

  // ─── Publish blast radius ────────────────────────────────────────────
  //
  // The sheet's target list mixes `group-<id>` and `screen-<id>` entries, so
  // "3 selected" could mean 3 screens or 300. Resolve it from the screens +
  // screenGroups this page ALREADY has loaded (no new fetch) and show the
  // operator the real number, with the real names, before they commit.
  // Same helper the wizard's Review step and the HQ modal use.
  const publishBlast = useMemo(() => computeBlastRadius({
    screens: screens || [],
    groups: screenGroups || [],
    selectedScreenIds: schedTargets
      .filter((tgt) => tgt.startsWith('screen-'))
      .map((tgt) => tgt.slice('screen-'.length)),
    selectedGroupIds: schedTargets
      .filter((tgt) => tgt.startsWith('group-'))
      .map((tgt) => tgt.slice('group-'.length)),
  }), [screens, screenGroups, schedTargets]);
  const publishReach = useMemo(
    () => reachWarnings(publishBlast, {
      windowed: schedMode === 'scheduled',
      days: schedDays,
      startDate: schedStartDate,
      endDate: schedEndDate,
      alwaysLabel: tx('always247'),
      locale: uiLocale,
    }),
    [publishBlast, schedMode, schedDays, schedStartDate, schedEndDate, tx, uiLocale],
  );
  // P7: a windowed schedule with zero days runs zero days, and so does one
  // whose dates hold none of the days picked — block both Publish AND Save (a
  // zero-day draft is just as broken as a zero-day live schedule).
  const publishBlockedBy = publishReach.find((w) => w.blocking);
  const publishBlocked = !!publishBlockedBy;
  /** Why the buttons are dead; `noDays` is the sentence for "no day is picked". */
  const publishBlockedText = (noDays: string) => (!publishBlockedBy ? undefined
    : publishBlockedBy.kind === 'no-days' ? noDays : tReach(publishBlockedBy.words.key, publishBlockedBy.words.values));

  // Back-compat alias so older call-sites keep working while we migrate.
  // Both re-check the blocking reach warning so no keyboard/Enter path can
  // slip a zero-day schedule past the disabled buttons.
  const handlePublish = () => { if (publishBlocked) return; submitSchedule(true); };
  const handleSaveDraft = () => { if (publishBlocked) return; submitSchedule(false); };

  const totalMs = localItems.reduce((a: number, i: any) => a + (i.durationMs || 0), 0);
  const totalDur = `${Math.floor(totalMs / 60000)}m ${Math.round((totalMs % 60000) / 1000)}s`;

  const pickerAssets = (assets || []).filter((a: any) => {
    if (a.folderId !== pickerFolderId) return false;
    if (!playlistCanPlay(a.mimeType)) return false;
    if (pickerFilter === 'all') return true;
    if (pickerFilter === 'images') return a.mimeType?.startsWith('image/');
    if (pickerFilter === 'videos') return a.mimeType?.startsWith('video/');
    if (pickerFilter === 'urls') return a.mimeType === 'text/html';
    return true;
  });

  const pickerCurrentFolderChildren = (folders || []).filter((f: any) => f.parentId === pickerFolderId);
  const pickerCurrentFolder = pickerFolderId ? (folders || []).find((f: any) => f.id === pickerFolderId) : null;
  const pickerBreadcrumbs: { id: string | null; name: string }[] = [{ id: null, name: tx('allFiles') }];
  if (pickerCurrentFolder) {
    const trail: any[] = [];
    let f = pickerCurrentFolder;
    while (f) {
      trail.unshift(f);
      f = f.parentId ? (folders || []).find((x: any) => x.id === f.parentId) : null;
    }
    trail.forEach((t: any) => pickerBreadcrumbs.push({ id: t.id, name: t.name }));
  }

  const handleTogglePickerAsset = (assetId: string) => {
    setSelectedPickerAssets(prev => {
      const next = new Set(prev);
      if (next.has(assetId)) next.delete(assetId);
      else next.add(assetId);
      return next;
    });
  };

  // Inline upload from the asset picker, through the same direct-to-storage
  // client the /assets page uses (src/lib/direct-upload.ts — 2026-09-23: this
  // used to POST multipart, i.e. through the API's RAM, capped at 500 MB).
  // Large files go up RESUMABLE, so a 4K video survives a dropped connection;
  // video may be up to the storage limit (500 MB today — src/lib/direct-upload.ts
  // videoUploadLimitBytes). The upload lands in whichever folder the picker
  // is browsing. On success we (a) invalidate the assets cache so it
  // refetches and (b) auto-select the new asset so "Add Selected" picks it up
  // without an extra click.
  const handlePickerUploadFiles = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const folderId = pickerFolderId; // capture current folder for the batch
    const genId = () => { try { return crypto.randomUUID(); } catch { return Math.random().toString(36).substring(2, 10); } };
    const list = Array.from(files);

    const newItems: PickerUpload[] = list.map(file => {
      // 2026-10-05 — the same answer as the Media Library (lib/upload-accept.ts):
      // a MOV / HEIC … is taken and converted; an SVG or an unknown file is refused
      // before a byte moves. This dialog used to take anything and let the server say no.
      // Audio is refused here (`kinds`): a playlist would skip it on the screen.
      const problem = uploadProblemFor(file, { kinds: PLAYLIST_UPLOAD_KINDS });
      const refused = problem ? pickerProblemText(problem, file) : pickerTooLargeText(file);
      return {
        id: genId(),
        name: file.name,
        progress: 0,
        phase: refused ? 'error' : 'uploading',
        error: refused ?? undefined,
      };
    });
    setPickerUploads(prev => [...newItems, ...prev]);

    const patch = (id: string, next: Partial<PickerUpload>) =>
      setPickerUploads(prev => prev.map(u => (u.id === id ? { ...u, ...next } : u)));

    // Three at a time, like the /assets page — the rest wait their turn.
    const queue = list.map((file, i) => ({ file, item: newItems[i] })).filter(({ item }) => item.phase !== 'error');
    const worker = async () => {
      for (let next = queue.shift(); next; next = queue.shift()) {
        const { file, item } = next;
        try {
          const created = await uploadAssetDirect(file, {
            folderId: folderId || null,
            onProgress: (p) => patch(item.id, { progress: Math.round(p.fraction * 100) }),
            onPhase: (ph) => {
              if (ph === 'reconnecting') patch(item.id, { note: t('directUpload.resuming') });
              else if (ph === 'uploading') patch(item.id, { note: undefined });
            },
          });
          patch(item.id, { progress: 100, phase: 'success', note: undefined });
          if (created?.id) setSelectedPickerAssets(prev => new Set(prev).add(created.id));
          queryClient.invalidateQueries({ queryKey: ['assets'] });
          // Sweep this row out after a short success flash.
          setTimeout(() => {
            setPickerUploads(prev => prev.filter(u => u.id !== item.id));
          }, 1500);
        } catch (err) {
          patch(item.id, { phase: 'error', note: undefined, error: pickerUploadErrorText(err, file) });
        }
      }
    };
    void Promise.all(Array.from({ length: Math.min(3, queue.length) }, () => worker()));
  };

  // The box above the files — the same one the Media Library has. Tri-state over the files
  // SHOWN: empty or "some" selects every file shown, "all" clears them. A pick made in another
  // folder stays (the old button replaced the whole selection).
  const pickerShownState = selectionState(
    pickerAssets.filter((a: any) => selectedPickerAssets.has(a.id)).length,
    pickerAssets.length,
  );
  const handleSelectAllPickerAssets = (select: boolean) => {
    setSelectedPickerAssets((prev) => {
      const next = new Set(prev);
      for (const a of pickerAssets) { if (select) next.add(a.id); else next.delete(a.id); }
      return next;
    });
  };

  const handleBulkAddPickerAssets = () => {
    if (selectedPickerAssets.size === 0) return;
    const toAdd = (assets || []).filter((a: any) => selectedPickerAssets.has(a.id));
    
    setLocalItems(prev => {
      const newItems = [...prev];
      for (const asset of toAdd) {
        const dur = asset.mimeType?.startsWith('video/') || asset.mimeType?.startsWith('audio/') ? 30000 : 10000;
        const generateId = () => { try { return crypto.randomUUID(); } catch { return Math.random().toString(36).substring(2, 10); } };
        newItems.push({
          id: `new-${generateId()}`,
          assetId: asset.id,
          durationMs: dur,
          sequenceOrder: newItems.length,
          asset: { id: asset.id, fileUrl: asset.fileUrl, mimeType: asset.mimeType, originalName: asset.originalName },
        });
      }
      return newItems;
    });
    setHasChanges(true);
    setSelectedPickerAssets(new Set());
    setShowPicker(false);
  };

  // ─── DETAIL / EDITOR VIEW ───
  // Embedded, the library branch below must never render — the workspace owns
  // that surface. Until the row arrives, hold a quiet spinner rather than
  // flashing a full playlist library inside a playlist's own workspace.
  if (embedded && !selectedPlaylist) {
    return (
      <div className="flex items-center justify-center py-16" aria-busy="true">
        <Loader2 className="w-6 h-6 animate-spin" style={{ color: 'var(--brand-primary, #6366f1)' }} />
      </div>
    );
  }
  if (selectedId && selectedPlaylist) {
    // Greg, 2026-09-16: "these button are sitting on top of the other window,
    // need to be a little separation". Embedded, this wrapper carried NO
    // vertical rhythm at all, so the action row — Add Media, Download, Publish
    // — sat flush on the panel below it. The workspace owns the outer padding,
    // so the embed gets a smaller gap than the standalone page, not the same one.
    return (
      <div className={embedded ? 'space-y-3' : 'space-y-6'}>
        {/* Back + header. While embedded the workspace owns the identity block
            (back / name / meta) — but NOT the action row: Add Media, Save,
            Publish and Submit for review are the editor's real work and must
            survive the embed. */}
        <div className={`flex flex-col sm:flex-row ${embedded ? 'justify-end' : 'justify-between'} items-start sm:items-center gap-4`}>
          <div className={`${embedded ? 'hidden' : 'flex'} items-center gap-3`}>
            <button onClick={handleBack} className="p-2 rounded-xl hover:bg-slate-100 text-slate-400 hover:text-slate-700 transition-colors">
              <ArrowLeft className="w-5 h-5" />
            </button>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-xl font-bold tracking-tight text-slate-800">{selectedPlaylist.name}</h1>
                <StatusPill tone={selectedPlaylist.template ? 'brand' : 'info'} className="uppercase tracking-wider">
                  {t(`playlistsPage.kind.${derivePlaylistContentLabel(selectedPlaylist).split(' ')[0]}`)}
                </StatusPill>
              </div>
              <p className="text-xs text-slate-400 mt-0.5">
                {selectedPlaylist.template
                  ? tx('xTemplate', { screenWidth: selectedPlaylist.template.screenWidth, screenHeight: selectedPlaylist.template.screenHeight })
                  : tx('slides', { count: localItems.length, totalDur })
                }
                {playlistSchedules.length > 0 && tx('activeSchedules', { count: playlistSchedules.filter((s: any) => s.isActive).length })}
              </p>
            </div>
          </div>
          {/* 2026-05-14 — action row was a single non-wrapping flex
              which jammed the buttons into hard-to-read wrapped text
              on phone-width viewports (operator screenshot showed
              "Add Media" wrapping mid-word). flex-wrap + justify-end
              lets the buttons reflow gracefully. Each button now has
              `whitespace-nowrap` so the labels themselves don't break
              mid-text, AND `flex-1 md:flex-initial` on the primary
              action so the Schedule/Submit button claims the full
              available row width on mobile (the operator's main
              destination button after editing). */}
          <div className="flex flex-wrap gap-2 justify-end">
            {tab === 'editor' && !selectedPlaylist.template && (
              <>
                <button
                  onClick={() => setShowPicker(true)}
                  disabled={isViewer}
                  title={isViewer ? tx('readOnlyViewerRole') : undefined}
                  className="px-3 py-2 md:py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold rounded-lg flex items-center justify-center gap-1 whitespace-nowrap disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <Plus className="w-3.5 h-3.5" /> {t('playlistsPage.addMedia')}
                </button>
                {/* A template as one slide among the media (2026-12-11).
                    Never on emergency content: its boards are files only. */}
                {!(selectedPlaylist.isProtected || selectedPlaylist.isEmergency) && (
                  <AddTemplateSlideButton onClick={() => setShowTemplatePicker(true)} disabled={isViewer} />
                )}
                {hasChanges && (
                  <button
                    onClick={handleSave}
                    disabled={saveItems.isPending || isViewer}
                    title={isViewer ? tx('readOnlyViewerRole') : undefined}
                    className="px-3 py-2 md:py-1.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-semibold rounded-lg flex items-center justify-center gap-1 whitespace-nowrap"
                  >
                    <Save className="w-3.5 h-3.5" /> {saveItems.isPending ? tx('saving') : tx('save')}
                  </button>
                )}
              </>
            )}
            {/* Greg, 2026-09-16: "we have 2 download button here". The workspace
                header carries the playlist's Download; this row had a second
                copy of the same control. */}
            {isContributor && (
              // CONTRIBUTOR sends to admin queue instead of scheduling
              // directly. Sprint 1.5 workflow.
              <button
                onClick={() => setShowSubmitModal(true)}
                disabled={isViewer}
                title={isViewer ? tx('readOnlyViewerRole') : undefined}
                className="px-3 py-2 md:py-1.5 bg-violet-600 hover:bg-violet-700 text-white text-xs font-semibold rounded-lg flex items-center justify-center gap-1 whitespace-nowrap shadow-sm disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <CheckSquare className="w-3.5 h-3.5" />{' '}{tx('submitForReview')}
              </button>
            )}
            {/* Greg, 2026-09-16: "i think we can get rid of the publish button
                and just keep the Pause/Active button to enable the already
                created playlist". Publishing is the Schedule tab's job now —
                it has its own Add Schedule — and the header's Pause everywhere
                is what turns a built playlist on and off. */}
          </div>
        </div>

        {/* Tabs — the workspace renders Content/Screens/Schedule. */}
        <div className={`${embedded ? 'hidden' : 'flex'} bg-slate-100 rounded-xl p-1 w-fit`}>
          <button onClick={() => setTab('editor')} className={`px-4 py-2 text-xs font-semibold rounded-lg transition-colors ${tab === 'editor' ? 'bg-white text-slate-700 shadow-sm' : 'text-slate-400 hover:text-slate-600'}`}>
            {selectedPlaylist.template ? tx('template') : tx('editor')}
          </button>
          <button onClick={() => setTab('schedules')} className={`px-4 py-2 text-xs font-semibold rounded-lg transition-colors ${tab === 'schedules' ? 'bg-white text-slate-700 shadow-sm' : 'text-slate-400 hover:text-slate-600'}`}>
            {tx('schedules')}{' '}{playlistSchedules.length > 0 && <span className="text-emerald-500 ml-0.5">({playlistSchedules.length})</span>}
          </button>
        </div>

        {/* Content. p-3 on mobile (operator on iPhone screenshot
            showed the 24px p-6 chewing up usable width) → p-6 on
            md+ where there's no width pressure. */}
        <div className="bg-white rounded-3xl shadow-[0_8px_30px_rgb(0,0,0,0.04)] overflow-hidden min-h-[400px]">
          <div className="p-3 md:p-6">
            {tab === 'editor' && selectedPlaylist.template ? (
              // 2026-12-11 — a template playlist's content reads like a media
              // item (Greg: it "shows just template"): the template's own
              // saved artwork — the same PlaylistPreviewThumb the library card
              // draws, hover runs it live — its name, shape, size and kind,
              // and Edit. No grip, duration or trash: a template is the WHOLE
              // playlist, not one slide in it — the player shows it alone and
              // ignores items (player/page.tsx, `templateWinner`), so those
              // controls would promise behaviour no screen has.
              <div className="flex flex-col">
                <div className="bg-white rounded-2xl border border-slate-100 overflow-hidden" data-testid="template-content-item">
                  <div className="flex flex-col sm:flex-row sm:items-center gap-3 p-3 md:p-3.5">
                    <div className="w-full sm:w-48 shrink-0" title={t('playlistsPage.templatePreviewTitle')}>
                      <PlaylistPreviewThumb playlist={selectedPlaylist} templateLookup={templateLookup} size="tile" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <LayoutTemplate className="w-4 h-4 text-violet-500 shrink-0" aria-hidden />
                        <p className="text-sm font-semibold text-slate-800 truncate" title={selectedPlaylist.template.name}>{selectedPlaylist.template.name}</p>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                        <StatusPill tone="brand" className="uppercase tracking-wider">{t('playlistsPage.templateItemKind')}</StatusPill>
                        <StatusPill tone="neutral">
                          {(selectedPlaylist.template.screenHeight || 1080) > (selectedPlaylist.template.screenWidth || 1920)
                            ? t('playlistsPage.v2.portrait')
                            : t('playlistsPage.v2.landscape')}
                        </StatusPill>
                        <span className="text-[11px] font-medium text-slate-500 tabular-nums">
                          {selectedPlaylist.template.screenWidth || 1920}×{selectedPlaylist.template.screenHeight || 1080}
                        </span>
                        {selectedPlaylist.template.category && (
                          <StatusPill tone="info" className="uppercase tracking-wider">{categoryName(tTemplates, selectedPlaylist.template.category, templateCategories)}</StatusPill>
                        )}
                        {selectedPlaylist.template.isTouchEnabled && (
                          <StatusPill tone="neutral">{t('playlistsPage.templateItemTouch')}</StatusPill>
                        )}
                      </div>
                      <p className="text-[11px] text-slate-500 mt-1.5 leading-snug">{t('playlistsPage.templateItemPlaysAlone')}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        // 2026-05-26 — was navigating to /templates?edit=<id>
                        // (the templates LIST page, which ignored the query
                        // param) instead of the actual builder route. Operator:
                        // "when i click on a playlist and open up the editor
                        // and hit edit template, it takes me to the main template
                        // page and not into the template i just clicked edit on."
                        // The builder route is /[schoolId]/templates/builder/[id].
                        const schoolSlug = window.location.pathname.split('/')[1] || '';
                        window.location.href = `/${schoolSlug}/templates/builder/${selectedPlaylist.template.id}`;
                      }}
                      className="self-start sm:self-center shrink-0 min-h-11 sm:min-h-9 px-4 py-2 bg-violet-600 hover:bg-violet-700 text-white text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 transition-colors"
                    >
                      <Pencil className="w-3.5 h-3.5" aria-hidden /> {t('playlistsPage.templateEdit')}
                    </button>
                  </div>
                </div>
                <p className="text-xs text-slate-400 mt-3 px-1">{t('playlistsPage.templateLayoutHelp')}</p>
              </div>
            ) : tab === 'editor' ? (
              localItems.length > 0 ? (
                <div className="flex flex-col h-full">
                  {/* Encode warning (2026-09-24) — publish-time half of the
                      grade: names each video that may not play smoothly on the
                      screens, with the reason and the export that fixes it.
                      Renders nothing when every item is fine. */}
                  <PlaylistEncodeBanner items={localItems} />
                  {/* Bulk Actions Header */}
                  <div className="flex flex-wrap items-center justify-between mb-4 px-2 py-2 bg-slate-50/50 rounded-xl border border-slate-100/50 gap-y-2">
                    <div className="flex items-center gap-3">
                      {/* The one select-all box (components/common/SelectionCheckbox): tri-state over
                          the items shown. Every item is shown here, so there is no "Select all N". */}
                      <SelectionCheckbox
                        compact
                        checked={itemsState === 'all'}
                        indeterminate={itemsState === 'some'}
                        label={t('playlistsPage.selectAllItemsShown')}
                        title={selectAllTitle(itemsState, t('playlistsPage.selectAllItemsShown'), t('selection.clearSelection'))}
                        onChange={handleSelectAll}
                      />
                      <div className="flex items-center gap-2">
                        <Layers className="w-4 h-4 text-slate-400" />
                        <span className="text-xs font-bold text-slate-600">
                          {selectedItemIds.size > 0 ? tx('selected', { size: selectedItemIds.size }) : tx('items', { count: localItems.length })}
                        </span>
                      </div>
                    </div>
                    
                    <div className="flex items-center gap-2">
                      {/* REMOVED 2026-09-16 — the "Assign Block:
                          Always/Breakfast/Lunch" bulk bar. It wrote
                          PlaylistItem.timeStart/timeEnd, which NO PLAYER HAS
                          EVER READ: the manifest item serializer emits nine
                          keys and none of them is a window, and the player's
                          combinedItems mapping never assigns them either, so
                          `isItemValid` saw three undefineds and returned true
                          for every item, forever. The control saved, persisted
                          and even distributed to child tenants — and changed
                          nothing on any screen. Its values also disagreed with
                          its own labels ("Breakfast (8a - 12p)" wrote
                          08:00|11:59). Zero rows in production or the sandbox
                          had ever used it, checked two ways, so removal is free
                          today and would not have been once someone tried it.
                          Scheduling belongs to the playlist — see the Schedule
                          tab. */}
                      {/* Bulk remove (2026-09-24) — beside SET ALL, only while
                          something is selected. Greg could not delete content
                          on an iPad at all (the per-row trash was hover-only);
                          with the row trash back, "select a few, remove them"
                          is the obvious next ask. A working-copy edit with no
                          modal: Save is the commit point, exactly as for the
                          single-row trash. */}
                      {selectedItemIds.size > 0 && (
                        <button
                          type="button"
                          onClick={handleRemoveSelected}
                          disabled={isViewer}
                          title={isViewer ? t('playlistsPage.readOnlyViewer') : t('playlistsPage.removeSelectedHint')}
                          aria-label={t('playlistsPage.removeSelectedAria', { count: selectedItemIds.size })}
                          className="min-h-11 sm:min-h-0 px-3 py-2 sm:py-1.5 bg-rose-50 hover:bg-rose-600 text-rose-600 hover:text-white text-[11px] font-bold rounded-lg flex items-center gap-1.5 transition-colors disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:bg-rose-50 disabled:hover:text-rose-600"
                        >
                          <Trash2 className="w-3.5 h-3.5" aria-hidden />
                          {t('playlistsPage.removeSelected', { count: selectedItemIds.size })}
                        </button>
                      )}
                      <div className="flex items-center gap-2 bg-white p-1 rounded-lg shadow-sm border border-slate-200/60">
                        <div className="flex items-center pl-2 pr-1 gap-1">
                        <Clock className="w-3.5 h-3.5 text-indigo-400" />
                        <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider mx-1">{t('playlistsPage.setAll')}</span>
                      </div>
                      <input 
                        type="number" 
                        min="1" max="300"
                        id="bulk-time-input"
                        defaultValue="10"
                        className="w-14 px-2 py-1 text-xs bg-slate-50 border border-slate-100 rounded-md text-center font-bold text-slate-700 outline-none focus:ring-2 focus:ring-indigo-400 focus:bg-white transition-all" 
                      />
                      <span className="text-[10px] text-slate-400 font-semibold mr-1">{tx('sec')}</span>
                      <button
                        onClick={() => {
                          const el = document.getElementById('bulk-time-input') as HTMLInputElement;
                          const val = parseInt(el?.value) || 10;
                          setLocalItems(prev => prev.map(item => ({ ...item, durationMs: val * 1000 })));
                          setHasChanges(true);

                          // Optional: Little flash animation on the items to show they updated
                          const items = document.querySelectorAll('.playlist-item-card');
                          items.forEach(item => {
                            item.classList.add('ring-2', 'ring-indigo-400', 'bg-indigo-50');
                            setTimeout(() => item.classList.remove('ring-2', 'ring-indigo-400', 'bg-indigo-50'), 400);
                          });
                        }}
                        disabled={isViewer}
                        title={isViewer ? tx('readOnlyViewerRole') : undefined}
                        className="px-3 py-1 bg-indigo-50 hover:bg-indigo-600 text-indigo-600 hover:text-white text-[10px] font-bold rounded-md transition-all duration-200 disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        {tx('apply')}
                      </button>
                    </div>
                  </div>
                </div>

                  <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd} modifiers={[restrictToVerticalAxis]}>
                    <SortableContext items={localItems.map((s: any) => s.id)} strategy={verticalListSortingStrategy}>
                      <div className="space-y-2">
                        {localItems.map((item: any, i: number) => (
                          <SortableItem isEmergencyContent={selectedPlaylist.isProtected || selectedPlaylist.isEmergency} key={item.id} item={item} index={i} onRemove={handleRemove} onDurationChange={handleDuration} onUpdate={handleUpdateItem} isSelected={selectedItemIds.has(item.id)} onToggle={handleToggleSelect} isViewer={isViewer} />
                        ))}
                      </div>
                    </SortableContext>
                  </DndContext>
                </div>
              ) : (
                <div className="flex flex-col items-center justify-center py-16 text-center">
                  <Play className="w-10 h-10 text-slate-200 mb-3" />
                  <p className="text-sm font-medium text-slate-400">{t('playlistsPage.emptyPlaylist')}</p>
                  <p className="text-xs text-slate-300 mt-1 mb-4">{t('playlistsPage.emptyPlaylistHint')}</p>
                  <button
                    onClick={() => setShowPicker(true)}
                    disabled={isViewer}
                    title={isViewer ? tx('readOnlyViewerRole') : undefined}
                    className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold rounded-lg flex items-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    <Plus className="w-3.5 h-3.5" /> {t('playlistsPage.addMedia')}
                  </button>
                  {!(selectedPlaylist.isProtected || selectedPlaylist.isEmergency) && (
                    <AddTemplateSlideButton
                      onClick={() => setShowTemplatePicker(true)}
                      disabled={isViewer}
                      className="mt-2 px-4 py-2 bg-violet-600 hover:bg-violet-700 text-white text-xs font-semibold rounded-lg flex items-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed"
                    />
                  )}
                </div>
              )
            ) : (
              <div className="space-y-4">
                {/* Greg, 2026-09-16: "allow me to update the schedule from
                    here". Adding was only ever offered by the EMPTY state, so
                    once one schedule existed there was no way to add another
                    from this tab. Each card below already carries its days,
                    its times and its own edit. */}
                {playlistSchedules.length > 0 && (
                  <div className="flex items-center justify-between gap-3 flex-wrap">
                    <p className="text-xs font-semibold text-slate-500">
                      {tx('whenThisPlaylistPlays')}
                    </p>
                    <button
                      onClick={() => setScheduleDialog({ open: true, schedule: null })}
                      disabled={isViewer}
                      title={isViewer ? tx('readOnlyViewerRole') : undefined}
                      className="px-3 py-1.5 bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold rounded-lg flex items-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      <Plus className="w-3.5 h-3.5" />{' '}{tx('addSchedule')}
                    </button>
                  </div>
                )}
                {playlistSchedules.length === 0 ? (
                  <div className="flex flex-col items-center justify-center py-16 text-center">
                    <CalendarDays className="w-10 h-10 text-slate-200 mb-3" />
                    <p className="text-sm font-medium text-slate-400">{t('playlistsPage.noSchedulesYet')}</p>
                    <p className="text-xs text-slate-300 mt-1 mb-4">{t('playlistsPage.noSchedulesHint')}</p>
                    {/* THE EMPTY STATE KEEPS THE PUBLISH SHEET, deliberately.
                        This is the FIRST publish: there are no screens to
                        inherit, so something has to pick them — and the sheet
                        is also the only surface that carries replace/append and
                        the mute override. Repointing this one at ScheduleDialog
                        (which schedules onto screens the playlist already has)
                        left a playlist with no screens unable to publish at
                        all, and the classic standalone page — which has no
                        Screens tab — unable to publish ever. Caught by
                        publish-sheet-blast-radius.test.tsx, which comes through
                        this exact door. Once a schedule exists, "Add schedule"
                        and the pencil above are about WHEN, and use the
                        schedule dialog. */}
                    <button
                      onClick={() => { setEditingScheduleId(null); setSchedTargets([]); setSchedMode('always'); setSchedMuted(true); setShowPublishModal(true); }}
                      disabled={isViewer}
                      title={isViewer ? tx('readOnlyViewerRole') : undefined}
                      className="px-4 py-2 bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold rounded-lg flex items-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      <Plus className="w-3.5 h-3.5" />{' '}{tx('addSchedule2')}
                    </button>
                  </div>
                ) : (
                  scheduleWindows.map((win: any) => {
                    const sched = win.sample;
                    // Rule 16 (2026-09-26): a window with rules held for a
                    // 1080p copy is WAITING — neither running nor paused, and
                    // never dimmed like a paused one. A window whose copy
                    // failed is inert until retried.
                    const preparing = win.pendingCount > 0;
                    const failedOnly = !!win.failedError && !win.anyActive && !preparing;
                    return (
                    <div
                      key={win.key}
                      data-testid="schedule-window"
                      data-playback={preparing ? 'preparing' : win.failedError ? 'failed' : undefined}
                      className={`p-5 rounded-2xl transition-all duration-300 border ${win.anyActive ? 'bg-emerald-50/50 border-emerald-100 hover:bg-emerald-50/80' : preparing ? 'bg-indigo-50/50 border-indigo-100' : 'bg-slate-50 border-slate-100 opacity-60'}`}
                    >
                      {/* ── Read-only Card ── */}
                        <div className="flex items-start justify-between gap-4">
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-2 mb-1">
                              <span className={`w-2 h-2 rounded-full ${win.allActive ? 'bg-emerald-500' : win.anyActive && win.pausedScreenCount > 0 ? 'bg-amber-400' : preparing ? 'bg-indigo-500 animate-pulse' : win.anyActive ? 'bg-emerald-500' : 'bg-slate-300'}`} title={win.allActive ? tx('running') : win.anyActive && win.pausedScreenCount > 0 ? tx('pausedOnOfScreens', { pausedScreenCount: win.pausedScreenCount, screenCount: win.screenCount }) : preparing ? t('playlistsPage.preparingCopy') : win.anyActive ? tx('running') : tx('pausedEverywhere')} />
                              <CalendarDays className="w-3.5 h-3.5 text-slate-400" />
                              <p className="text-sm font-bold text-slate-700">
                                {words.days(sched.daysOfWeek)}
                                {' · '}
                                {sched.timeStart && sched.timeEnd
                                  ? `${words.clock(sched.timeStart)}–${words.clock(sched.timeEnd)}`
                                  : t('playlistsPage.allDay')}
                              </p>
                              {/* One card now stands for every rule that shares
                                  this window, so it states how far it reaches.
                                  Collapsing eleven rows into one must not hide
                                  the blast radius. */}
                              <span className="text-[11px] font-semibold text-slate-400 shrink-0">
                                {tx('screens', { screenCount: win.screenCount })}
                              </span>
                            </div>
                            {/* Greg, 2026-09-16: "schedule is a new menu that just schedules the
                                time, days of the week" — and, of the screens: "just move over
                                here", meaning the Screens tab.

                                This line was the last thing on the card that talked about
                                screens. Softening it from a NAME to a COUNT earlier today was
                                not enough: any mention of screens here is what keeps making
                                this tab read as a screen list. Which screens this playlist
                                reaches is the Screens tab's subject, and that tab now states
                                it and can add to it. */}
                            <div className="flex flex-wrap gap-2 text-[10px] font-semibold mt-2">
                              {/* 2026-05-05 — audio override pill so the
                                  operator can confirm at a glance whether
                                  this schedule plays sound. Null in DB →
                                  fall back to per-item PlaylistItem.muted
                                  (the morning fix); we surface that as
                                  "Per-video" so it's not mistaken for
                                  forced mute. */}
                              {win.mutes.size > 1 ? (
                                /* The window is one schedule, but its rows do
                                   not all agree on audio. Showing the sample
                                   row's setting would state one screen's choice
                                   as if it spoke for all of them — the same
                                   overclaim in a new place. Say it is mixed. */
                                <span className="bg-slate-100 text-slate-500 px-2 py-0.5 rounded" title={tx('screensOnThisScheduleDoNot')}>
                                  {tx('mixedAudio')}
                                </span>
                              ) : sched.mutedOverride === false ? (
                                <span className="bg-amber-100 text-amber-700 px-2 py-0.5 rounded inline-flex items-center gap-1" title={t('playlistsPage.audioSoundOn')}>
                                  {tx('soundOn')}
                                </span>
                              ) : sched.mutedOverride === true ? (
                                <span className="bg-slate-200 text-slate-600 px-2 py-0.5 rounded inline-flex items-center gap-1" title={t('playlistsPage.audioSilent')}>
                                  {tx('muted')}
                                </span>
                              ) : (
                                <span className="bg-slate-100 text-slate-500 px-2 py-0.5 rounded" title={t('playlistsPage.audioPerItem')}>
                                  {tx('perVideoAudio')}
                                </span>
                              )}
                              <span className="bg-slate-100 text-slate-500 px-2 py-0.5 rounded">
                                {words.dates(sched) ?? tx('since', { toLocaleDateString: new Date(sched.startTime).toLocaleDateString(dateLocale) })}
                              </span>
                              {/* Partly paused is its own state and has to be
                                  said, or the amber dot is the only clue. The
                                  screen-by-screen switches live on the Screens
                                  tab, which is where this points. */}
                              {!win.allActive && win.anyActive && win.pausedScreenCount > 0 && (
                                <span className="bg-amber-100 text-amber-700 px-2 py-0.5 rounded" title={tx('turnIndividualScreensBackOnFrom')}>
                                  {tx('pausedOnOfScreens', { pausedScreenCount: win.pausedScreenCount, screenCount: win.screenCount })}
                                </span>
                              )}
                              {/* PREPARING 1080P, per window (rule 16). It says
                                  what is waiting and that it starts by itself —
                                  never a countdown, never "delivered". */}
                              {preparing && (
                                <span className="bg-indigo-100 text-indigo-700 px-2 py-0.5 rounded" data-testid="window-preparing" title={t('playlistsPage.preparingCopyHint')}>
                                  {t('playlistsPage.windowPreparing', { count: win.pendingScreenCount })}
                                </span>
                              )}
                              {win.failedError && (
                                <span className="bg-amber-100 text-amber-800 px-2 py-0.5 rounded" data-testid="window-failed" title={win.failedError}>
                                  {t('playlistsPage.copyFailed')} · {win.failedError}
                                </span>
                              )}
                              {!win.anyActive && !preparing && !win.failedError && (
                                <span className="bg-slate-200 text-slate-600 px-2 py-0.5 rounded">
                                  {tx('pausedEverywhere')}
                                </span>
                              )}
                            </div>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            {/* Greg, 2026-09-16: "if i hit edit or add schcule it
                                pulls up this screen" — the wizard's Publishing
                                step. This used to open the Publish to Screens
                                sheet, which made the operator re-pick a screen
                                target just to change a start time, and is why
                                the tab kept reading as a screen list. Editing a
                                schedule changes WHEN; the screens it reaches
                                are the Screens tab's subject and are left
                                exactly as they are. */}
                            <button
                              onClick={() => setScheduleDialog({ open: true, schedule: sched, applyToIds: win.ids })}
                              disabled={isViewer}
                              className="p-1.5 rounded-lg text-slate-300 hover:text-indigo-600 hover:bg-indigo-50 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                              title={isViewer ? tx('readOnlyViewerRole') : tx('editSchedule')}
                            >
                              <Pencil className="w-4 h-4" />
                            </button>
                            {failedOnly ? (
                              /* A failed copy leaves the rule inert (bdb3f59a).
                                 The way forward is a FRESH publish of the same
                                 window and target — the server collapses the
                                 failed row and runs the gate again. */
                              <button
                                type="button"
                                onClick={async () => {
                                  try {
                                    // A retry is a fresh replacing publish: asked
                                    // again, from lists that really arrived —
                                    // what plays there may have changed since.
                                    for (const rule of win.failedRules) {
                                      const payload = retryPublishPayload(rule);
                                      const answer = await confirmReplacement({
                                        lists: replacementLists,
                                        targets: [rule.screenGroupId ? { screenGroupId: rule.screenGroupId } : { screenId: rule.screenId ?? undefined }],
                                        window: payload,
                                        excludePlaylistId: rule.playlistId,
                                        playlistName: selectedPlaylist?.name || t('playlistDialogs.thisPlaylist'),
                                        t: conflictT,
                                        cancelLabel: t('playlistConflict.cancel'),
                                      });
                                      if (answer.state === 'unknown') { await refuseUnchecked(answer.retry); return; }
                                      if (answer.state === 'cancelled') return;
                                      await createSchedule.mutateAsync({
                                        ...payload,
                                        ...(answer.replaceAlwaysOn ? { replaceAlwaysOn: true } : {}),
                                        confirmedDisplacedScheduleIds: answer.confirmed,
                                      });
                                    }
                                  } catch (err: any) {
                                    await appAlert({
                                      title: t('playlistsPage.retryFailedTitle'),
                                      message: err?.message || t('playlistsPage.retryFailedMessage'),
                                      tone: 'danger',
                                    });
                                  }
                                }}
                                disabled={isViewer || createSchedule.isPending}
                                data-testid="window-retry"
                                className="h-8 px-3 rounded-lg border border-amber-300 bg-white text-[12px] font-bold text-amber-800 hover:bg-amber-50 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                                title={isViewer ? tx('readOnlyViewerRole') : t('playlistsPage.retryPublish')}
                              >
                                {createSchedule.isPending ? t('playlistsPage.retrying') : t('playlistsPage.retryPublish')}
                              </button>
                            ) : (
                            <button
                              // Every row behind this card. Toggling one of
                              // eleven would leave the card claiming a reach it
                              // no longer has — worse than the duplicate list.
                              //
                              // While a 1080p copy is preparing, this is "Stop
                              // and cancel publish": the server clears the held
                              // rules. Confirmed and named — never a silent
                              // cancel behind a pause icon (rule 16).
                              onClick={async () => {
                                if (preparing) {
                                  const ok = await appConfirm({
                                    title: t('playlistsPage.windowCancelTitle'),
                                    message: t('playlistsPage.windowCancelMessage', { pending: win.pendingScreenCount, count: win.screenCount }),
                                    tone: 'danger',
                                    confirmLabel: t('playlistsPage.stopCancelPublish'),
                                  });
                                  if (!ok) return;
                                }
                                win.ids.forEach((id: string) => toggleSchedule.mutate(id));
                              }}
                              disabled={isViewer}
                              aria-label={preparing ? t('playlistsPage.stopCancelPublish') : undefined}
                              className={`p-1.5 rounded-lg transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${win.allActive ? 'text-emerald-600 hover:bg-emerald-100' : preparing ? 'text-indigo-600 hover:bg-indigo-100' : 'text-slate-400 hover:bg-slate-100'}`}
                              title={isViewer
                                ? tx('readOnlyViewerRole')
                                : preparing
                                  ? t('playlistsPage.stopCancelPublish')
                                  : t(win.allActive ? 'playlistsPage.pauseScheduleOn' : 'playlistsPage.resumeScheduleOn', { count: win.screenCount })}
                            >
                              <Power className="w-4 h-4" />
                            </button>
                            )}
                            <button
                              onClick={async () => {
                                // State the real reach before removing it: this
                                // card can stand for eleven rows.
                                const ok = await appConfirm({
                                  title: t('playlistsPage.deleteScheduleTitle'),
                                  message: tx('thisStopsThePlaylistOnScreens', { screenCount: win.screenCount })
                                    + (preparing ? ` ${t('playlistsPage.deleteScheduleCancelsCopy')}` : ''),
                                  tone: 'danger',
                                  confirmLabel: tx('delete'),
                                });
                                if (ok) win.ids.forEach((id: string) => deleteSchedule.mutate(id));
                              }}
                              disabled={isViewer}
                              title={isViewer ? tx('readOnlyViewerRole') : undefined}
                              className="p-1.5 rounded-lg text-slate-300 hover:text-red-500 hover:bg-red-50 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </div>
                    </div>
                    );
                  })
                )}
              </div>
            )}
          </div>
        </div>

        {showTemplatePicker && (
          <TemplateSlidePicker
            templates={templates as any[] | undefined}
            onPick={handleAddTemplateSlide}
            onClose={() => setShowTemplatePicker(false)}
          />
        )}

        {/* ─── Asset Picker Modal ─── */}
        {showPicker && (
          <div
            className="fixed top-0 right-0 bottom-0 left-0 bg-black/50 backdrop-blur-sm z-50 flex items-center justify-center p-4"
            style={{
              paddingTop: 'max(16px, env(safe-area-inset-top, 0px))',
              paddingBottom: 'max(16px, env(safe-area-inset-bottom, 0px))',
            }}
            role="dialog"
            aria-modal="true"
            aria-label={t('playlistsPage.chooseMedia')}
          >
            <button className="absolute top-0 right-0 bottom-0 left-0 cursor-default" aria-label={tx('closeDialog')} onClick={() => setShowPicker(false)} />
            <div className="bg-white rounded-2xl shadow-2xl w-full max-w-3xl max-h-[85vh] overflow-hidden flex flex-col relative z-10">

              {/* Modal Header — wraps on narrow phones so the action buttons
                  (Upload / Cancel / Add Selected) never overflow off the right
                  edge and get clipped. The old single non-wrapping row pushed
                  "Add Selected" off-screen at ~390px (mobile bug, 2026-06-27).
                  flex-wrap + ml-auto keeps the actions right-aligned on desktop
                  but lets them drop to their own full row on a phone. */}
              <div className="px-4 sm:px-5 py-3 sm:py-4 border-b border-slate-100 flex flex-wrap items-center gap-x-3 gap-y-2 bg-white z-10">
                <div className="flex items-center gap-2 min-w-0">
                  <h3 className="text-base font-bold text-slate-800 truncate">{t('playlistsPage.chooseMedia')}</h3>
                  <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider shrink-0">{tx('selected', { size: selectedPickerAssets.size })}</span>
                </div>
                <div className="flex items-center gap-2 ml-auto shrink-0">
                  {/* Inline upload — keeps the operator inside the playlist they're building */}
                  <input
                    ref={pickerFileInputRef}
                    type="file"
                    multiple
                    accept={PLAYLIST_ACCEPT}
                    className="hidden"
                    onChange={(e) => { handlePickerUploadFiles(e.target.files); if (pickerFileInputRef.current) pickerFileInputRef.current.value = ''; }}
                  />
                  <button
                    onClick={() => pickerFileInputRef.current?.click()}
                    disabled={isViewer}
                    className="px-3 py-1.5 text-xs font-bold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg flex items-center gap-1.5 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                    title={isViewer ? tx('readOnlyViewerRole') : tx('uploadFilesIntoThisFolderWithout')}
                  >
                    <Upload className="w-3.5 h-3.5" />{' '}{tx('upload')}
                  </button>
                  <button onClick={() => setShowPicker(false)} className="px-3 py-1.5 text-xs font-semibold text-slate-500 hover:text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors">
                    {tx('cancel')}
                  </button>
                  <button
                    onClick={handleBulkAddPickerAssets}
                    disabled={selectedPickerAssets.size === 0}
                    className="px-4 py-1.5 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-bold rounded-lg transition-colors shadow-sm"
                  >
                    {tx('addSelected')}
                  </button>
                </div>
              </div>

              {/* Filter and Breadcrumbs Bar */}
              <div className="px-5 py-3 border-b border-slate-50 bg-slate-50/80 flex flex-col sm:flex-row gap-3 justify-between items-start sm:items-center">
                <div className="flex items-center gap-1 text-[11px]">
                  {pickerBreadcrumbs.map((bc, i) => (
                    <span key={bc.id ?? 'root'} className="flex items-center gap-1">
                      {i > 0 && <ChevronRight className="w-3 h-3 text-slate-300" />}
                      <button
                        onClick={() => setPickerFolderId(bc.id)}
                        className={`px-1.5 py-1 rounded transition-colors ${
                          i === pickerBreadcrumbs.length - 1
                            ? 'font-bold text-slate-800'
                            : 'text-slate-500 hover:text-indigo-600 font-medium'
                        }`}
                      >
                        {i === 0 && <Home className="w-3 h-3 inline mr-1 -mt-0.5 text-slate-400" />}
                        {bc.name}
                      </button>
                    </span>
                  ))}
                </div>
                <div className="flex gap-2 items-center">
                  <div className="flex gap-1">
                    {(['all', 'images', 'videos', 'urls'] as const).map(f => (
                      <button key={f} onClick={() => setPickerFilter(f)} className={`px-2.5 py-1 text-[10px] font-bold rounded-md ${pickerFilter === f ? 'bg-white text-slate-700 shadow-sm border border-slate-200' : 'text-slate-500 hover:text-slate-700'}`}>
                        {f.charAt(0).toUpperCase() + f.slice(1)}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div
                className={`flex-1 overflow-y-auto p-5 transition-colors ${pickerDragOver ? 'bg-emerald-50/60 ring-2 ring-emerald-300 ring-inset' : 'bg-slate-50/30'}`}
                onDragOver={(e) => { e.preventDefault(); if (!pickerDragOver) setPickerDragOver(true); }}
                onDragLeave={(e) => {
                  // Only clear when actually leaving the body, not just moving over a child.
                  if (e.currentTarget === e.target) setPickerDragOver(false);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  setPickerDragOver(false);
                  if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
                    handlePickerUploadFiles(e.dataTransfer.files);
                  }
                }}
              >
                {pickerDragOver && (
                  <div className="mb-4 px-4 py-3 rounded-lg border-2 border-dashed border-emerald-400 bg-white text-center text-xs font-bold text-emerald-700 flex items-center justify-center gap-2">
                    <Upload className="w-4 h-4" />{' '}{tx('dropToUploadInto')}{' '}{pickerCurrentFolder?.name || tx('thisFolder')}
                  </div>
                )}

                {/* In-flight upload progress strip */}
                {pickerUploads.length > 0 && (
                  <div className="mb-4 space-y-1.5">
                    {pickerUploads.map(u => (
                      <div key={u.id} className="bg-white border border-slate-200 rounded-lg px-3 py-2 flex items-center gap-3 text-xs">
                        {u.phase === 'uploading' && <Loader2 className="w-3.5 h-3.5 text-indigo-500 animate-spin shrink-0" />}
                        {u.phase === 'success' && <CheckSquare className="w-3.5 h-3.5 text-emerald-500 shrink-0" />}
                        {u.phase === 'error' && <AlertCircle className="w-3.5 h-3.5 text-rose-500 shrink-0" />}
                        <div className="flex-1 min-w-0">
                          <div className="font-bold text-slate-700 truncate">{u.name}</div>
                          {u.phase === 'uploading' && (
                            <>
                              <div className="h-1 bg-slate-100 rounded-full overflow-hidden mt-1">
                                <div className="h-full bg-indigo-500 transition-all" style={{ width: `${u.progress}%` }} />
                              </div>
                              <div className="text-[11px] text-slate-500 mt-0.5">
                                {t('directUpload.uploadingPct', { pct: u.progress })}
                                {u.note && <span className="block text-amber-700 font-semibold">{u.note}</span>}
                              </div>
                            </>
                          )}
                          {u.phase === 'error' && <div className="text-[11px] text-rose-600 font-medium">{u.error}</div>}
                          {u.phase === 'success' && <div className="text-[11px] text-emerald-600 font-medium">{t('playlistsPage.uploadedAdded')}</div>}
                        </div>
                        {u.phase === 'error' && (
                          <button
                            onClick={() => setPickerUploads(prev => prev.filter(x => x.id !== u.id))}
                            className="text-[10px] font-bold text-slate-400 hover:text-slate-600 px-1.5 py-0.5"
                          >
                            {tx('dismiss')}
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                {/* Folders */}
                {pickerCurrentFolderChildren.length > 0 && Array.isArray(pickerCurrentFolderChildren) && (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-6">
                    {pickerCurrentFolderChildren.map((f: any) => (
                      <button
                        key={f.id}
                        onClick={() => setPickerFolderId(f.id)}
                        className="group bg-white rounded-xl border border-slate-100 hover:border-indigo-200 hover:shadow-sm transition-all text-left flex items-center gap-2.5 p-3"
                      >
                        <FolderOpen className="w-6 h-6 text-amber-400 shrink-0" />
                        <div className="min-w-0">
                          <p className="text-[11px] font-bold text-slate-700 truncate">{f.name}</p>
                          <p className="text-[9px] font-medium text-slate-400">{tx('items2', { assets: f._count?.assets || 0 })}</p>
                        </div>
                      </button>
                    ))}
                  </div>
                )}
                
                {/* Assets */}
                {pickerAssets.length === 0 ? (
                  <div className="text-center py-12 text-sm text-slate-400">{t('playlistsPage.noAssetsInFolder')}</div>
                ) : (
                  <>
                    {/* The select-all box: the start of the line above the tiles, the same box
                        and place as the Media Library's — not a button of its own. */}
                    <div className="flex items-center gap-2 mb-3">
                      <span className="block -my-0.5 ml-[13px]">
                        <SelectionCheckbox
                          compact
                          checked={pickerShownState === 'all'}
                          indeterminate={pickerShownState === 'some'}
                          label={t('assetsLib.selectAllShown')}
                          title={selectAllTitle(pickerShownState, t('assetsLib.selectAllShown'), t('selection.clearSelection'))}
                          onChange={handleSelectAllPickerAssets}
                          testId="picker-select-all"
                        />
                      </span>
                      <h4 className="text-[11px] font-bold text-slate-600 uppercase tracking-wider">
                        {t('playlistsPage.pickerFiles')} <span className="text-slate-400 font-semibold">{pickerAssets.length}</span>
                      </h4>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                      {pickerAssets.map((asset: any) => {
                        const thumb = thumbUrl(asset);
                        const name = assetName(asset);
                        const isSelected = selectedPickerAssets.has(asset.id);

                        return (
                          <div
                            key={asset.id}
                            data-selected={isSelected ? 'true' : 'false'}
                            className={`relative rounded-xl border transition-all overflow-hidden group select-none w-full ${
                              isSelected ? SELECTED_TILE_CLASS : 'border-slate-200 hover:border-indigo-300 hover:shadow-md'
                            }`}
                          >
                            {/* The picture and the name still toggle the tile — a mouse convenience, out
                                of the tab order and hidden from assistive tech on purpose: the tile's
                                own checkbox below is the control a keyboard and a screen reader reach
                                (the same arrangement as the Playlists cards' PreviewOpener). */}
                            <button
                              type="button"
                              tabIndex={-1}
                              aria-hidden="true"
                              onClick={() => handleTogglePickerAsset(asset.id)}
                              className="block w-full text-left"
                            >
                              <div className={`aspect-video flex items-center justify-center relative overflow-hidden ${thumb ? 'bg-slate-900' : 'bg-slate-100'}`}>
                                {thumb ? (
                                  <PickerTileThumb asset={asset} />
                                ) : (
                                  mimeIcon(asset.mimeType, 'w-8 h-8')
                                )}
                              </div>
                              <div className={`p-2 transition-colors ${isSelected ? 'bg-indigo-50/50' : 'bg-white'}`}>
                                <p className={`text-[11px] font-bold truncate ${isSelected ? 'text-indigo-900' : 'text-slate-700'}`}>{name}</p>
                              </div>
                            </button>
                            <SelectionTileCheckbox
                              checked={isSelected}
                              anySelected={selectedPickerAssets.size > 0}
                              label={t('selection.selectItem', { name })}
                              onChange={() => handleTogglePickerAsset(asset.id)}
                            />
                          </div>
                        );
                      })}
                    </div>
                  </>
                )}
              </div>
            </div>
          </div>
        )}

        {/* ─── Submit for Review Modal (CONTRIBUTOR) ─── */}
        {showSubmitModal && (
          <div className="fixed inset-0 bg-black/50 backdrop-blur-sm z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label={t('playlistsPage.submitForReviewAria')}>
            <button className="absolute inset-0 cursor-default" aria-label={tx('closeDialog')} onClick={() => setShowSubmitModal(false)} />
            <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md flex flex-col p-6 relative z-10">
              <h3 className="text-lg font-bold text-slate-800 mb-1">{t('playlistsPage.submitForReview')}</h3>
              <p className="text-sm text-slate-500 mb-5">
                {tx('sendThisPlaylistToAnAdmin')}
              </p>
              <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1.5">{t('playlistsPage.notifyReviewers')}</label>
              <div className="max-h-40 overflow-y-auto rounded-lg border border-slate-200 mb-4">
                {tenantAdmins.length === 0 ? (
                  <div className="p-3 text-xs text-slate-400">{t('playlistsPage.noAdmins')}</div>
                ) : (
                  tenantAdmins.map((u: any) => {
                    const checked = submitReviewerIds.includes(u.id);
                    return (
                      <label key={u.id} className="flex items-center gap-2 px-3 py-2 hover:bg-slate-50 cursor-pointer text-xs border-b border-slate-100 last:border-b-0">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => setSubmitReviewerIds((p) => (checked ? p.filter((id) => id !== u.id) : [...p, u.id]))}
                          className="rounded text-indigo-600 focus:ring-indigo-400"
                        />
                        <span className="font-semibold text-slate-700">{u.email}</span>
                        <span className="text-[10px] text-slate-400 uppercase ml-auto">{u.role.replace('_', ' ')}</span>
                      </label>
                    );
                  })
                )}
              </div>
              <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1.5">{t('playlistsPage.noteForReviewer')}</label>
              <textarea
                value={submitNote}
                onChange={(e) => setSubmitNote(e.target.value)}
                placeholder={t('playlistsPage.notePlaceholder')}
                rows={3}
                className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-indigo-400 mb-4"
              />

              {/* 2026-05-26 P0-4 — Where + when to play (optional).
                  Mirrors the Publish modal's mental model but lighter
                  weight: just targets + always/scheduled. If picked,
                  draft Schedule rows are created with isActive=false
                  and ride along in the submission. Admin's approve
                  flips them live. Empty = admin picks on approval. */}
              <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1.5">
                {tx('whereShouldItPlay')}{' '}<span className="font-normal normal-case tracking-normal text-slate-400 lowercase">{tx('optionalAdminCanPick')}</span>
              </label>
              <div className="max-h-32 overflow-y-auto rounded-lg border border-slate-200 mb-3">
                {(!screens || screens.length === 0) && (!screenGroups || screenGroups.length === 0) ? (
                  <div className="p-3 text-xs text-slate-400">{t('playlistsPage.noScreensOrGroups')}</div>
                ) : (
                  <>
                    {(screenGroups || []).map((g: any) => (
                      <label key={`group-${g.id}`} className="flex items-center gap-2 px-3 py-2 hover:bg-slate-50 cursor-pointer text-xs border-b border-slate-100 last:border-b-0">
                        <input
                          type="checkbox"
                          checked={submitTargets.includes(`group-${g.id}`)}
                          onChange={() => toggleSubmitTarget(`group-${g.id}`)}
                          className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-400"
                        />
                        <span className="font-semibold text-slate-700">{g.name}</span>
                        <span className="text-[10px] text-slate-400 uppercase ml-auto">{t('playlistsPage.group')}</span>
                      </label>
                    ))}
                    {(screens || []).map((s: any) => (
                      <label key={`screen-${s.id}`} className="flex items-center gap-2 px-3 py-2 hover:bg-slate-50 cursor-pointer text-xs border-b border-slate-100 last:border-b-0">
                        <input
                          type="checkbox"
                          checked={submitTargets.includes(`screen-${s.id}`)}
                          onChange={() => toggleSubmitTarget(`screen-${s.id}`)}
                          className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-400"
                        />
                        <span className="font-semibold text-slate-700">{s.name}</span>
                        <span className="text-[10px] text-slate-400 uppercase ml-auto">{t('playlistsPage.screen')}</span>
                      </label>
                    ))}
                  </>
                )}
              </div>

              {submitTargets.length > 0 && (
                <>
                  <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1.5">{t('playlistsPage.whenLabel')}</label>
                  <div className="inline-flex rounded-md bg-slate-100 p-1 mb-3">
                    <button
                      type="button"
                      onClick={() => setSubmitSchedMode('always')}
                      className={`px-3 py-1 text-xs font-semibold rounded ${submitSchedMode === 'always' ? 'bg-white text-slate-700 shadow-sm' : 'text-slate-400'}`}
                    >
                      {tx('always')}
                    </button>
                    <button
                      type="button"
                      onClick={() => setSubmitSchedMode('scheduled')}
                      className={`px-3 py-1 text-xs font-semibold rounded ${submitSchedMode === 'scheduled' ? 'bg-white text-slate-700 shadow-sm' : 'text-slate-400'}`}
                    >
                      {tx('specificDaysHours')}
                    </button>
                  </div>
                  {submitSchedMode === 'scheduled' && (
                    <div className="mb-3 space-y-2">
                      <div className="flex flex-wrap">
                        {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((day) => (
                          <button
                            key={day}
                            type="button"
                            onClick={() => toggleSubmitDay(day)}
                            className={`mr-1 mb-1 px-2.5 py-1 text-[11px] font-semibold rounded ${
                              submitSchedDays.includes(day)
                                ? 'bg-indigo-600 text-white'
                                : 'bg-slate-100 text-slate-500 hover:bg-slate-200'
                            }`}
                          >
                            {words.day(day)}
                          </button>
                        ))}
                      </div>
                      <div className="flex items-center text-xs text-slate-600">
                        <span className="text-[10px] text-slate-500 uppercase font-bold tracking-wider mr-2">{t('playlistsPage.fromLabel')}</span>
                        <label className="sr-only" htmlFor="submit-sched-time-start">{t('playlistsPage.fromLabel')}</label>
                        {coarsePointer ? (
                          <input
                            id="submit-sched-time-start"
                            type="time"
                            value={submitSchedTimeStart}
                            onChange={(e) => setSubmitSchedTimeStart(e.target.value)}
                            className="min-h-[44px] px-2 py-1 rounded border border-slate-200 bg-white"
                          />
                        ) : (
                          <TimeField
                            id="submit-sched-time-start"
                            value={submitSchedTimeStart}
                            onChange={setSubmitSchedTimeStart}
                            ariaLabel={t('playlistsPage.fromLabel')}
                            className="flex-1 min-w-0"
                          />
                        )}
                        <span className="text-[10px] text-slate-500 uppercase font-bold tracking-wider mx-2">{t('playlistsPage.toLabel')}</span>
                        <label className="sr-only" htmlFor="submit-sched-time-end">{t('playlistsPage.toLabel')}</label>
                        {coarsePointer ? (
                          <input
                            id="submit-sched-time-end"
                            type="time"
                            value={submitSchedTimeEnd}
                            onChange={(e) => setSubmitSchedTimeEnd(e.target.value)}
                            className="min-h-[44px] px-2 py-1 rounded border border-slate-200 bg-white"
                          />
                        ) : (
                          <TimeField
                            id="submit-sched-time-end"
                            value={submitSchedTimeEnd}
                            onChange={setSubmitSchedTimeEnd}
                            ariaLabel={t('playlistsPage.toLabel')}
                            className="flex-1 min-w-0"
                          />
                        )}
                      </div>
                    </div>
                  )}
                </>
              )}
              <div className="mb-5" />
              <div className="flex gap-2">
                <button
                  onClick={() => setShowSubmitModal(false)}
                  className="flex-1 px-4 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-sm font-semibold rounded-lg"
                >
                  {tx('cancel')}
                </button>
                <button
                  onClick={handleSubmitForReview}
                  disabled={createSubmission.isPending || submitReviewerIds.length === 0 || isViewer}
                  title={isViewer ? tx('readOnlyViewerRole') : undefined}
                  className="flex-1 px-4 py-2.5 bg-violet-600 hover:bg-violet-700 disabled:opacity-50 disabled:cursor-not-allowed text-white text-sm font-bold rounded-lg shadow-sm"
                >
                  {createSubmission.isPending ? tx('submitting') : tx('submit')}
                </button>
              </div>
              {submitReviewerIds.length === 0 && tenantAdmins.length > 0 && (
                <p className="text-[10px] text-amber-600 mt-2 text-center">{t('playlistsPage.pickReviewer')}</p>
              )}
            </div>
          </div>
        )}

        {/* ─── Publish / Schedule Modal ─── */}
        {/* 2026-05-14 — operator: "when i try to schedule to the screen
            and i open the data and time picker it make the mobile app
            cut off thw cancel/save/publish buttons....also the top bar
            is sitting over top of the text on the mobile app".
            Three coordinated fixes:
            1. z-[100] (was z-50) — above the sticky top toolbar (z-20)
               so the toolbar can't paint over the modal header.
            2. flex items-end md:items-center — bottom-sheet on mobile,
               centered modal on desktop (same pattern as other modals
               in the app for consistency).
            3. Three-row layout: sticky header / scrollable body / sticky
               footer. Body has `overflow-y-auto`, footer stays glued to
               the bottom so Cancel / Save / Publish are always visible
               regardless of how tall the body content gets (date picker
               on iOS Safari renders a system sheet that pushes the
               modal taller). Footer also has pb-[env(safe-area-inset-
               bottom)] so it sits above the iPhone home-indicator. */}
        {showPublishModal && (
          <div className="fixed inset-0 bg-black/50 backdrop-blur-sm z-[100] flex items-end md:items-center justify-center md:p-4 overflow-hidden" role="dialog" aria-modal="true" aria-label={tx('publishToScreens')}>
            <button className="absolute inset-0 cursor-default" aria-label={tx('closeDialog')} onClick={() => setShowPublishModal(false)} />
            <div className="bg-white rounded-t-2xl md:rounded-2xl shadow-2xl w-full max-w-md flex flex-col max-h-[90dvh] relative z-10 pb-[env(safe-area-inset-bottom)] md:pb-0">
              {/* Drag handle hint on mobile — signals bottom-sheet */}
              <div className="md:hidden flex justify-center pt-2 pb-1" aria-hidden>
                <div className="w-10 h-1 rounded-full bg-slate-300" />
              </div>
              {/* Sticky header */}
              <div className="px-5 md:px-6 pt-4 md:pt-6 pb-3 border-b border-slate-100">
                <h3 className="text-lg font-bold text-slate-800 mb-1">{t('playlistsPage.publishToScreens')}</h3>
                <p className="text-sm text-slate-500">
                  {tx('schedule')}{' '}<span className="font-bold text-slate-800">{selectedPlaylist?.name}</span>{' '}{tx('toPlayOnAScreenOr')}
                </p>
              </div>

              {/* Scrollable body */}
              <div className="flex-1 overflow-y-auto px-5 md:px-6 py-4">

              <div className="mb-4">
                <p className="block text-xs font-semibold text-slate-600 mb-1.5">{t('playlistsPage.publishTargets')}</p>
                <div className="w-full max-h-48 overflow-y-auto px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-sm outline-none space-y-2">
                  {screenGroups && screenGroups.map((g: any) => (
                    <div key={`g-${g.id}`} className="flex flex-col">
                      <label className="flex items-center gap-2 px-1 py-1 hover:bg-slate-100 rounded cursor-pointer">
                        <input type="checkbox" checked={schedTargets.includes(`group-${g.id}`)} onChange={() => toggleTarget(`group-${g.id}`)} className="rounded border-slate-300 text-sky-600 focus:ring-sky-500" />
                        <span className="font-semibold text-slate-700">{tx('entireGroup', { name: g.name })}</span>
                      </label>
                      {g.screens && g.screens.length > 0 && (
                        <div className="ml-5 mt-1 flex flex-col gap-1 border-l-2 border-slate-200 pl-2">
                          {g.screens.map((s: any) => (
                            <label key={`s-${s.id}`} className="flex items-center gap-2 px-1 py-0.5 hover:bg-slate-100 rounded cursor-pointer">
                              <input type="checkbox" checked={schedTargets.includes(`screen-${s.id}`) || schedTargets.includes(`group-${g.id}`)} disabled={schedTargets.includes(`group-${g.id}`)} onChange={() => toggleTarget(`screen-${s.id}`)} className="rounded border-slate-300 text-sky-600 focus:ring-sky-500 disabled:opacity-50 disabled:cursor-not-allowed" />
                              <span className="text-slate-600">{s.name}</span>
                            </label>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                  {screens && screens.filter((s:any) => !s.screenGroupId).length > 0 && (
                    <div className="flex flex-col mt-2 pt-2 border-t border-slate-200">
                      <span className="px-1 text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">{t('playlistsPage.ungroupedScreens')}</span>
                      {screens.filter((s:any) => !s.screenGroupId).map((s: any) => (
                        <label key={`s-${s.id}`} className="flex items-center gap-2 px-1 py-1 hover:bg-slate-100 rounded cursor-pointer">
                          <input type="checkbox" checked={schedTargets.includes(`screen-${s.id}`)} onChange={() => toggleTarget(`screen-${s.id}`)} className="rounded border-slate-300 text-sky-600 focus:ring-sky-500" />
                          <span className="font-semibold text-slate-700">{s.name}</span>
                        </label>
                      ))}
                    </div>
                  )}
                  {(!screenGroups || screenGroups.length === 0) && (!screens || screens.length === 0) && (
                    <p className="text-[10px] text-amber-600 p-1">{t('playlistsPage.noScreensPairFirst')}</p>
                  )}
                </div>
                {/* Blast radius — ticking "Lobby (Entire Group)" reads as ONE
                    row in the list above but can be twelve screens. This says
                    so, in one line, with the names one tap away. What blocks
                    the buttons is deliberately NOT repeated here — it lives
                    inline beside the days and dates below, where it can be
                    fixed. */}
                <BlastRadiusSummary
                  className="mt-2"
                  radius={publishBlast}
                  warnings={publishReach.filter((w) => !w.blocking)}
                />
              </div>

              <div className="mb-4">
                <p className="block text-xs font-semibold text-slate-600 mb-1.5">{t('playlistsPage.whenToPlay')}</p>
                <div className="flex bg-slate-100 rounded-lg p-0.5">
                  <button
                    onClick={() => setSchedMode('always')}
                    className={`flex-1 px-3 py-2 text-xs font-semibold rounded-md transition-colors ${schedMode === 'always' ? 'bg-white text-slate-700 shadow-sm' : 'text-slate-400'}`}
                  >
                    {tx('always2472')}
                  </button>
                  <button
                    onClick={() => setSchedMode('scheduled')}
                    className={`flex-1 px-3 py-2 text-xs font-semibold rounded-md transition-colors ${schedMode === 'scheduled' ? 'bg-white text-slate-700 shadow-sm' : 'text-slate-400'}`}
                  >
                    {tx('scheduled')}
                  </button>
                </div>
              </div>

              {!editingScheduleId && (
                <div className="mb-4">
                  <p className="block text-xs font-semibold text-slate-600 mb-1.5">{t('playlistsPage.conflictResolution')}</p>
                  {!isBoard && (
                    <div className="flex bg-slate-100 rounded-lg p-0.5">
                      <button
                        onClick={() => setPublishMode('replace')}
                        className={`flex-1 px-3 py-2 text-xs font-semibold rounded-md transition-colors ${publishMode === 'replace' ? 'bg-white text-slate-700 shadow-sm' : 'text-slate-400'}`}
                      >
                        {t('playlistsPage.conflictReplaceAll')}
                      </button>
                      <button
                        onClick={() => setPublishMode('append')}
                        className={`flex-1 px-3 py-2 text-xs font-semibold rounded-md transition-colors ${publishMode === 'append' ? 'bg-white text-slate-700 shadow-sm' : 'text-slate-400'}`}
                      >
                        {t('playlistsPage.conflictCombine')}
                      </button>
                    </div>
                  )}
                  {sheetMode === 'replace' ? (
                    <p className="text-[10px] text-amber-600 mt-1.5 leading-tight">{t('playlistsPage.conflictReplace')}</p>
                  ) : (
                    <p className="text-[10px] text-sky-600 mt-1.5 leading-tight">{t('playlistsPage.conflictAppend')}</p>
                  )}
                </div>
              )}

              {/* 2026-05-05 — Operator: "there needs to be a section
                  when publishing the content to the screen, put it in
                  the same menu as overwrite or append, have mute
                  playback option on or off". Schedule-level audio
                  override — wins over per-PlaylistItem.muted at
                  manifest-resolve time. Lets operator publish the
                  same playlist muted in the lobby and unmuted in the
                  cafeteria without re-editing the source playlist. */}
              <div className="mb-4">
                <p className="block text-xs font-semibold text-slate-600 mb-1.5">{t('playlistsPage.mutePlayback')}</p>
                <div className="flex bg-slate-100 rounded-lg p-0.5">
                  <button
                    type="button"
                    onClick={() => setSchedMuted(true)}
                    className={`flex-1 px-3 py-2 text-xs font-semibold rounded-md transition-colors ${schedMuted ? 'bg-white text-slate-700 shadow-sm' : 'text-slate-400'}`}
                  >
                    {tx('onMuteVideos')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setSchedMuted(false)}
                    className={`flex-1 px-3 py-2 text-xs font-semibold rounded-md transition-colors ${!schedMuted ? 'bg-white text-slate-700 shadow-sm' : 'text-slate-400'}`}
                  >
                    {tx('offPlayWithSound')}
                  </button>
                </div>
                <p className="text-[10px] text-slate-500 mt-1.5 leading-tight">
                  {schedMuted ? t('playlistsPage.schedMutedHelp') : t('playlistsPage.schedSoundHelp')}
                </p>
              </div>

              {schedMode === 'scheduled' && (
                /* 2026-05-29 — consolidated onto the shared
                   <ScheduleWindowFields> (defined in PlaylistCreateWizard).
                   This sheet's hand-rolled days/time/date markup and the
                   wizard's Step-4 form were divergent copies of the same
                   concept; the wizard's copy clipped its end inputs off the
                   right edge on a phone. One component now backs both, so the
                   fix can't regress in only one place. Empty dates = "starts
                   now, no end" (legacy behavior); quick-picks + plain-English
                   summary preserved via props. */
                <div className="mb-4 p-4 bg-slate-50 rounded-xl border border-slate-100">
                  <ScheduleWindowFields
                    accent="indigo"
                    showQuickPicks
                    showDateHelp
                    alwaysLabel={tx('always247')}
                    days={schedDays}
                    onToggleDay={(day) => setSchedDays(prev => prev.includes(day) ? prev.filter(d => d !== day) : [...prev, day])}
                    onSetDays={setSchedDays}
                    timeStart={schedTimeStart}
                    setTimeStart={setSchedTimeStart}
                    timeEnd={schedTimeEnd}
                    setTimeEnd={setSchedTimeEnd}
                    startDate={schedStartDate}
                    setStartDate={setSchedStartDate}
                    endDate={schedEndDate}
                    setEndDate={setSchedEndDate}
                  />
                </div>
              )}

              </div>{/* /scrollable body */}

              {/* Sticky footer — always visible regardless of body
                  scroll position. Buttons stretch flex-1 on mobile so
                  thumb tap targets stay generous; revert to natural
                  width on desktop. */}
              <div className="border-t border-slate-100 bg-slate-50/40 px-5 md:px-6 py-3">
                {/* Why the buttons are dead — one short line, right where the
                    operator is looking. The full guidance is beside the days
                    and dates above (P7). */}
                {publishBlocked && (
                  <p className="text-[11px] font-semibold text-amber-700 mb-2 leading-snug" role="alert">
                    {publishBlockedText(tx('pickAtLeastOneDayAbove'))}
                  </p>
                )}
                <div className="flex items-center gap-2 md:gap-3">
                <button
                  onClick={() => setShowPublishModal(false)}
                  className="flex-1 md:flex-initial px-4 py-2.5 text-slate-500 hover:text-slate-800 text-sm font-semibold rounded-lg hover:bg-slate-100 active:bg-slate-200"
                >
                  {tx('cancel')}
                </button>
                {/* Save = persist schedule as DRAFT (isActive:false).
                    Operator can stage a schedule ahead of time and flip
                    it live later via the on/off toggle on the playlist
                    card. Schedule doesn't displace the currently-
                    running playlist on its target(s) until it's
                    activated. */}
                <button
                  disabled={schedTargets.length === 0 || publishSubmitting || isViewer || publishBlocked}
                  onClick={handleSaveDraft}
                  className="flex-1 md:flex-initial px-4 md:px-5 py-2.5 bg-white border border-slate-200 hover:border-slate-300 hover:bg-slate-50 disabled:opacity-50 disabled:cursor-not-allowed text-slate-700 text-sm font-bold rounded-lg shadow-sm flex items-center justify-center gap-2"
                  title={isViewer ? t('playlistsPage.readOnlyViewer') : publishBlockedText(tx('pickAtLeastOneDayOr')) ?? t('playlistsPage.saveScheduleHint')}
                >
                  {publishSubmitting ? (
                    <><Loader2 className="w-4 h-4 animate-spin" /> {t('playlistsPage.saving')}</>
                  ) : (
                    <><Save className="w-4 h-4" /> {t('playlistsPage.save')}</>
                  )}
                </button>
                <button
                  disabled={schedTargets.length === 0 || publishSubmitting || isViewer || publishBlocked}
                  onClick={handlePublish}
                  title={isViewer ? tx('readOnlyViewerRole') : publishBlockedText(tx('pickAtLeastOneDayOr'))}
                  className="flex-1 md:flex-initial px-4 md:px-5 py-2.5 bg-sky-600 hover:bg-sky-700 disabled:opacity-50 disabled:cursor-not-allowed text-white text-sm font-bold rounded-lg shadow-sm flex items-center justify-center gap-2"
                >
                  {publishSubmitting ? (
                    <><Loader2 className="w-4 h-4 animate-spin" /> {t('playlistsPage.publishing')}</>
                  ) : (
                    <><CalendarDays className="w-4 h-4" /> {t('playlistsPage.publish')}</>
                  )}
                </button>
                </div>
              </div>{/* /sticky footer */}
            </div>
          </div>
        )}

        {/* THE SCHEDULE DIALOG BELONGS IN *THIS* RETURN.
            Greg, 2026-09-16: "non of the buttons work and i did a hard refresh".
            He was right and the cause was mine. This component has TWO returns —
            the detail view (here) and the dashboard view below — and I mounted
            the dialog in the dashboard one, beside PublishToLocationsModal.
            The workspace embeds the DETAIL view, so its Add schedule and pencil
            buttons set state that nothing in the rendered tree ever read: no
            error, no crash, nothing to see. A hard refresh could not help, which
            is why that theory failed too.
            Mounted once per branch is wrong; mounted where the buttons live is
            right. The dashboard view keeps its own copy below for the standalone
            page, whose schedule rows call the same setter. */}
        <ScheduleDialog
          open={scheduleDialog.open}
          onClose={() => setScheduleDialog({ open: false, schedule: null })}
          playlistId={selectedId || ''}
          schedule={scheduleDialog.schedule}
          applyToIds={scheduleDialog.applyToIds}
          existingSchedules={playlistSchedules}
          replacementLists={replacementLists}
          playlistName={selectedPlaylist?.name ?? null}
          targetCount={playlistScreenMap[selectedId || '']?.screens?.length ?? 0}
          addTargets={{
            screenIds: Array.from(new Set(
              playlistSchedules.filter((s: any) => s.screenId && !s.screenGroupId).map((s: any) => s.screenId as string),
            )),
            groupIds: Array.from(new Set(
              playlistSchedules.filter((s: any) => s.screenGroupId).map((s: any) => s.screenGroupId as string),
            )),
          }}
          onDone={() => { queryClient.invalidateQueries({ queryKey: ['schedules'] }); }}
        />
      </div>
    );
  }

  // ─── DASHBOARD VIEW ───
  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-800">{t('playlistsPage.title')}</h1>
          <p className="text-sm text-slate-500 mt-0.5">{t('playlistsPage.subtitle')}</p>
        </div>
        <div className="flex items-center gap-2">
          {/* Tile / Line view toggle — tile shows per-playlist asset
              thumbs, line mode hides them so more rows fit on screen. */}
          <div className="flex border border-slate-200 rounded-lg overflow-hidden" role="group" aria-label={t('playlistsPage.viewModeAria')}>
            <button
              onClick={() => setPlaylistView('grid')}
              aria-pressed={playlistView === 'grid'}
              title={t('playlistsPage.tileView')}
              className={`px-2.5 py-1.5 text-[11px] font-bold uppercase tracking-wider transition-colors flex items-center gap-1.5 ${playlistView === 'grid' ? 'bg-slate-100 text-slate-800' : 'bg-white text-slate-400 hover:text-slate-600'}`}
            >
              <Layers className="w-3.5 h-3.5" />
              {t('playlistsPage.tile')}
            </button>
            <button
              onClick={() => setPlaylistView('list')}
              aria-pressed={playlistView === 'list'}
              title={t('playlistsPage.lineView')}
              className={`px-2.5 py-1.5 text-[11px] font-bold uppercase tracking-wider transition-colors flex items-center gap-1.5 border-l border-slate-200 ${playlistView === 'list' ? 'bg-slate-100 text-slate-800' : 'bg-white text-slate-400 hover:text-slate-600'}`}
            >
              <svg className="w-3.5 h-3.5" viewBox="0 0 16 16" fill="none" aria-hidden="true"><line x1="2" y1="4" x2="14" y2="4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/><line x1="2" y1="8" x2="14" y2="8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/><line x1="2" y1="12" x2="14" y2="12" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/></svg>
              {t('playlistsPage.line')}
            </button>
          </div>
          {isHQ && !isViewer && (
            <button
              onClick={() => setShowPublishToLocations(true)}
              title={t('playlistsPage.publishToLocations')}
              className="px-4 py-2 text-white text-sm font-semibold rounded-lg shadow-sm flex items-center gap-1.5"
              style={{ background: 'var(--brand-primary, #4f46e5)' }}
            >
              <Building2 className="w-4 h-4" /> Publish to locations
            </button>
          )}
          <button
            onClick={() => setShowCreate(true)}
            disabled={isViewer}
            title={isViewer ? 'Read-only — viewer role' : undefined}
            className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold rounded-lg shadow-sm flex items-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <Plus className="w-4 h-4" /> {t('playlistsPage.newPlaylist')}
          </button>
        </div>
      </div>

      {/* Quick Stats Bar */}
      {playlists && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="bg-white rounded-2xl border border-slate-100 px-4 py-3">
            <div className="flex items-center gap-2 mb-1">
              <div className="w-7 h-7 rounded-lg bg-indigo-100 flex items-center justify-center">
                <Play className="w-3.5 h-3.5 text-indigo-600" />
              </div>
              <span className="text-lg font-bold text-slate-800">{playlists.length}</span>
            </div>
            <p className="text-[10px] font-semibold text-slate-400 uppercase tracking-wider">Playlists</p>
          </div>
          <div className="bg-white rounded-2xl border border-slate-100 px-4 py-3">
            <div className="flex items-center gap-2 mb-1">
              <div className="w-7 h-7 rounded-lg bg-emerald-100 flex items-center justify-center">
                <Wifi className="w-3.5 h-3.5 text-emerald-600" />
              </div>
              <span className="text-lg font-bold text-slate-800">{totalScreensOnline}<span className="text-sm text-slate-400 font-normal">/{totalScreens}</span></span>
            </div>
            <p className="text-[10px] font-semibold text-slate-400 uppercase tracking-wider">{t('playlistsPage.screensOnline')}</p>
          </div>
          <div className="bg-white rounded-2xl border border-slate-100 px-4 py-3">
            <div className="flex items-center gap-2 mb-1">
              <div className="w-7 h-7 rounded-lg bg-sky-100 flex items-center justify-center">
                <CalendarDays className="w-3.5 h-3.5 text-sky-600" />
              </div>
              <span className="text-lg font-bold text-slate-800">{activeSchedules}</span>
            </div>
            <p className="text-[10px] font-semibold text-slate-400 uppercase tracking-wider">{t('playlistsPage.activeSchedules')}</p>
          </div>
          <div className="bg-white rounded-2xl border border-slate-100 px-4 py-3">
            <div className="flex items-center gap-2 mb-1">
              <div className={`w-7 h-7 rounded-lg ${unassignedPlaylists > 0 ? 'bg-amber-100' : 'bg-emerald-100'} flex items-center justify-center`}>
                <WifiOff className={`w-3.5 h-3.5 ${unassignedPlaylists > 0 ? 'text-amber-600' : 'text-emerald-600'}`} />
              </div>
              <span className="text-lg font-bold text-slate-800">{unassignedPlaylists}</span>
            </div>
            <p className="text-[10px] font-semibold text-slate-400 uppercase tracking-wider">{t('playlistsPage.unassigned')}</p>
          </div>
        </div>
      )}

      {/* Create form — step-based */}
      {playlists && playlists.length > 0 && (
        <div className="bg-white rounded-2xl border border-slate-100 px-4 py-3 flex flex-col gap-3">
          <div className="flex flex-col lg:flex-row gap-3">
            <label className="relative flex-1 min-w-0">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-300" />
              <input
                value={playlistSearch}
                onChange={(e) => setPlaylistSearch(e.target.value)}
                placeholder={t('playlistsPage.searchPlaceholder')}
                className="w-full pl-9 pr-3 py-2 text-sm border border-slate-200 rounded-lg outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </label>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-2 lg:w-[720px]">
              <select value={playlistSort} onChange={(e) => setPlaylistSort(e.target.value as PlaylistSort)} className="px-2 py-2 text-xs font-semibold border border-slate-200 rounded-lg bg-white text-slate-600 outline-none">
                <option value="latest">{t('playlistsPage.sortLatest')}</option>
                <option value="oldest">{t('playlistsPage.sortOldest')}</option>
                <option value="az">{t('playlistsPage.sortAz')}</option>
                <option value="za">{t('playlistsPage.sortZa')}</option>
                <option value="creator">{t('playlistsPage.sortCreator')}</option>
                <option value="modified">{t('playlistsPage.sortModified')}</option>
                <option value="assigned">{t('playlistsPage.sortAssigned')}</option>
              </select>
              <select value={creatorFilter} onChange={(e) => setCreatorFilter(e.target.value)} className="px-2 py-2 text-xs font-semibold border border-slate-200 rounded-lg bg-white text-slate-600 outline-none">
                <option value="all">{t('playlistsPage.creatorAll')}</option>
                <option value="me">{t('playlistsPage.creatorMe')}</option>
                <option value="others">{t('playlistsPage.creatorOthers')}</option>
                {creatorOptions.map(([id, email]) => (
                  <option key={id} value={`user:${id}`}>{email}</option>
                ))}
              </select>
              <select value={assignmentFilter} onChange={(e) => setAssignmentFilter(e.target.value as AssignmentFilter)} className="px-2 py-2 text-xs font-semibold border border-slate-200 rounded-lg bg-white text-slate-600 outline-none">
                <option value="all">{t('playlistsPage.assignAll')}</option>
                <option value="assigned">{t('playlistsPage.assignAssigned')}</option>
                <option value="unassigned">{t('playlistsPage.unassigned')}</option>
              </select>
              <select value={targetFilter} onChange={(e) => setTargetFilter(e.target.value)} className="px-2 py-2 text-xs font-semibold border border-slate-200 rounded-lg bg-white text-slate-600 outline-none">
                <option value="all">{t('playlistsPage.targetAll')}</option>
                {(screens || []).map((screen: any) => (
                  <option key={screen.id} value={`screen:${screen.id}`}>{screen.name}</option>
                ))}
                {(screenGroups || []).map((group: any) => (
                  <option key={group.id} value={`group:${group.id}`}>{group.name}</option>
                ))}
              </select>
            </div>
          </div>
          <div className="flex items-center justify-between text-[10px] font-semibold text-slate-400 uppercase tracking-wider">
            <span>{displayedPlaylists.length} of {playlists.length} shown</span>
            {(playlistSearch || creatorFilter !== 'all' || assignmentFilter !== 'all' || targetFilter !== 'all' || playlistSort !== 'latest') && (
              <button
                onClick={() => { setPlaylistSearch(''); setCreatorFilter('all'); setAssignmentFilter('all'); setTargetFilter('all'); setPlaylistSort('latest'); }}
                className="text-indigo-600 hover:text-indigo-700"
              >
                Reset
              </button>
            )}
          </div>
        </div>
      )}

      {/* 2026-05-26 — Mid-page card replaced with a proper centered
          modal wizard. See <PlaylistCreateWizard /> mount at the
          bottom of this component. Operator quote driving the change
          is in the showCreate-state comment block above. */}
      <PublishToLocationsModal
        open={showPublishToLocations}
        onClose={() => setShowPublishToLocations(false)}
      />
      {/* The Schedule tab's editor (2026-09-16). A NEW window applies to the
          screens this playlist already reaches — taken from its own rules, so
          the operator never re-picks a screen to say "also play it at 8am".
          Each target appears once: a rule scoped to a group contributes the
          group, not its members, matching how the rules were written. */}
      <ScheduleDialog
        open={scheduleDialog.open}
        onClose={() => setScheduleDialog({ open: false, schedule: null })}
        playlistId={selectedId || ''}
        schedule={scheduleDialog.schedule}
        applyToIds={scheduleDialog.applyToIds}
          existingSchedules={playlistSchedules}
          replacementLists={replacementLists}
          playlistName={selectedPlaylist?.name ?? null}
        targetCount={playlistScreenMap[selectedId || '']?.screens?.length ?? 0}
        addTargets={{
          screenIds: Array.from(new Set(
            playlistSchedules.filter((s: any) => s.screenId && !s.screenGroupId).map((s: any) => s.screenId as string),
          )),
          groupIds: Array.from(new Set(
            playlistSchedules.filter((s: any) => s.screenGroupId).map((s: any) => s.screenGroupId as string),
          )),
        }}
        onDone={() => { queryClient.invalidateQueries({ queryKey: ['schedules'] }); }}
      />
      <PlaylistCreateWizard
        open={showCreate}
        initialAssetIds={pendingAssetIds}
        // Same warning as the other three doors — see playlistOps.
        // KNOWN values: not loaded is not "nothing plays there".
        playlists={knownFromQuery(playlistsQuery, (d) => d as never)}
        allSchedules={knownFromQuery(schedulesQuery, (d) => d as never)}
        onClose={() => { setShowCreate(false); setPendingAssetIds(undefined); }}
        onCreated={(created) => {
          setShowCreate(false);
          setPendingAssetIds(undefined);
          // 2026-05-26 — operator: "when i hit create playlist, it
          // showed blank, its saving it but not refreshing the
          // window." Was passing `items: []` here which clobbered
          // anything the wizard handed back, so the editor opened
          // empty until React Query refetched the playlist on its
          // own schedule. Now: take items from the wizard payload
          // (built from the operator's just-picked, just-ordered,
          // just-timed list) so the editor renders populated
          // instantly. Server write is already in-flight; this is
          // optimistic + accurate.
          handleSelect({
            ...created,
            items: created.items ?? [],
          });
        }}
      />


      {isLoading && <div className="flex justify-center py-20"><Loader2 className="w-8 h-8 animate-spin text-indigo-500" /></div>}

      {/* Load error — surface the failure instead of falling through to
          the "No playlists yet" empty state, which would make an outage
          look like a tenant with no playlists. */}
      {isError && !isLoading && !showCreate && (
        <div className="flex flex-col items-center justify-center py-16 text-center bg-white rounded-2xl border border-slate-100">
          <AlertCircle className="w-12 h-12 text-rose-500 mb-4" />
          <h3 className="text-lg font-bold text-slate-900 mb-2">{t('playlistsPage.loadError')}</h3>
          <p className="text-sm text-slate-500 mb-5">{t('playlistsPage.loadErrorDesc')}</p>
          <button
            onClick={() => refetch()}
            className="px-4 py-2 rounded-xl bg-indigo-600 text-white text-sm font-bold hover:bg-indigo-700 transition-colors inline-flex items-center gap-1.5"
          >
            <RefreshCw className="w-4 h-4" /> Retry
          </button>
        </div>
      )}

      {/* ─── Playlist Dashboard — grid OR line layout ─── */}
      {playlists && playlists.length > 0 && displayedPlaylists.length > 0 && (
        <div className={playlistView === 'grid'
          ? 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4'
          : 'space-y-2'
        }>
          {displayedPlaylists.map((pl: any) => (
            <PlaylistCard
              key={pl.id}
              playlist={pl}
              screenMap={playlistScreenMap[pl.id] || { screens: [], groups: [], scheduleCount: 0, activeCount: 0 }}
              templateLookup={templateLookup}
              onOpen={() => handleSelect(pl)}
              onDelete={async () => {
                // 2026-05-13 — the old "click delete and pray" path
                // silently bounced when the server rejected (e.g.
                // protected emergency playlists return 403, or a
                // schedule constraint blocks it). Optimistic update
                // hid the card, server rejected, rollback popped it
                // back in, operator saw "delete didn't work" and had
                // no clue why. Now: confirm first, await the mutation,
                // surface any server error in an alert. The card only
                // stays gone if the API actually deleted.
                const ok = await appConfirm({
                  title: `Delete "${pl.name || 'playlist'}"?`,
                  message:
                    pl.scheduleCount && pl.scheduleCount > 0
                      ? `This playlist has ${pl.scheduleCount} scheduled screen(s). Deleting it will disable those schedules. This can't be undone.`
                      : "This can't be undone.",
                  confirmLabel: 'Delete',
                  tone: 'danger',
                });
                if (!ok) return;
                try {
                  await deletePlaylist.mutateAsync(pl.id);
                } catch (err: any) {
                  await appAlert({
                    title: "Couldn't delete playlist",
                    message:
                      err?.message ||
                      'The server rejected the delete. Refresh and try again.',
                    tone: 'danger',
                  });
                }
              }}
              onToggleActive={async (active: boolean) => {
                // Going INACTIVE — no conflict possible, just flip.
                if (!active) {
                  setPlaylistActive.mutate({ id: pl.id, active: false });
                  return;
                }
                // Going ACTIVE — find any OTHER playlist currently
                // live on a screen this playlist also targets, so we
                // can prompt the operator to replace it. Without this
                // both switches stayed green simultaneously and the
                // partner had to chase down the old toggle to flip it
                // off by hand. Reported verbatim:
                //   "i hit the one switch and if existing content is
                //   playing a get a quick warning that asks do you
                //   want to replace the existing playlist and i hit
                //   yes and my switch goes to green on the new one
                //   and off on the old one"
                // 2026-05-04 — operator: "when i turn on another playlist
                // it auto turns off the active playlist even if it for
                // different screens, it need to allow playing multiple
                // playlists just not two on the same screen".
                //
                // Take 3 (after take 1 produced false-positives and take 2
                // produced false-negatives + replaced way too much):
                //
                //   "tell me what screens its playing that will be replaced,
                //    also we are right back to where we were, it turned off
                //    the new url playlist as well for a screen that isnt
                //    included"
                //
                // The right level for this whole check is THE SCHEDULE,
                // not the playlist. Each schedule binds (playlist, screen
                // OR group). When pl turns on, every one of pl's schedules
                // becomes active. If ANOTHER schedule is currently active
                // on a screen pl is also targeting, THAT schedule needs
                // to flip off. Other schedules of the same other-playlist
                // (e.g. New URL on "The Den" while pl only targets G43+M43)
                // are NOT touched — they stay active.
                //
                // That requires per-schedule deactivation, not the
                // playlist-level PUT /playlists/:id/active false (which
                // nukes every schedule). PUT /schedules/:id/toggle does
                // the right thing — we already filtered to isActive=true,
                // so toggling flips them to inactive deterministically.
                //
                // For the dialog we collect the overlapping screen names
                // grouped per conflicting playlist so the operator sees
                // exactly which screens get displaced — no surprises.
                // 2026-09-16 — this derivation moved to playlistOps as
                // findScreenConflicts/describeScreenConflicts so the Add-screens
                // dialog asks the SAME question instead of a second hand-rolled
                // copy of it. Greg hit the gap from the other side: "the
                // playlist allowed me to add screens that already had an active
                // playlist...it needs to warn." Behaviour here is unchanged —
                // that is the point of extracting rather than rewriting.
                //
                // What does NOT move: the toggle below. This path flips a
                // PLAYLIST active, which is not a replace-mode schedule create,
                // so the server's displacement never runs for it and the
                // overlapping rules must be switched off from here. The dialog's
                // creates DO carry mode:'replace', so the server displaces for
                // those and it deliberately does not toggle.
                const myMap = playlistScreenMap[pl.id];
                const conflicts = findScreenConflicts({
                  // Turning a playlist ON activates EVERY rule it owns, and
                  // those can carry different windows — so all of them are
                  // checked. A rule of ours that can never be on at the same
                  // moment as someone else's is not a clash.
                  windows: (schedules || []).filter((s: any) => s.playlistId === pl.id),
                  targetScreenIds: (myMap?.screens || []).map((s: any) => s.id),
                  excludePlaylistId: pl.id,
                  playlists: (playlists || []) as any,
                  schedules: (schedules || []) as any,
                  screens: (screens || []) as any,
                  groups: (screenGroups || []) as any,
                });
                if (conflicts.length > 0) {
                  const prompt = describeScreenConflicts(conflicts, pl.name)!;
                  const ok = await appConfirm({
                    title: prompt.title,
                    message: prompt.message,
                    tone: 'warn',
                    confirmLabel: prompt.confirmLabel,
                  });
                  if (!ok) return;
                  // Deactivate ONLY the overlapping schedules. Other
                  // schedules belonging to the same other-playlist (on
                  // non-overlapping screens) stay active. We use
                  // PUT /schedules/:id/toggle which flips isActive — safe
                  // here because we filtered to isActive=true above.
                  // What the question said it keeps is left alone.
                  for (const c of conflicts) {
                    for (const sid of c.scheduleIds) {
                      if (!c.fallbackScheduleIds.includes(sid)) toggleSchedule.mutate(sid);
                    }
                  }
                }
                setPlaylistActive.mutate({ id: pl.id, active: true });
              }}
              togglePending={setPlaylistActive.isPending}
              layout={playlistView}
              isViewer={isViewer}
            />
          ))}
        </div>
      )}

      {playlists && playlists.length > 0 && displayedPlaylists.length === 0 && !showCreate && (
        <div className="flex flex-col items-center justify-center py-16 text-center bg-white rounded-2xl border border-slate-100">
          <Search className="w-12 h-12 text-slate-300 mb-4" />
          <h3 className="text-lg font-bold text-slate-900 mb-2">{t('playlistsPage.noMatch')}</h3>
          <p className="text-sm text-slate-500 mb-5">{t('playlistsPage.noMatchDesc')}</p>
          <button
            onClick={() => {
              setPlaylistSearch('');
              setCreatorFilter('all');
              setAssignmentFilter('all');
              setTargetFilter('all');
              setPlaylistSort('latest');
            }}
            className="px-4 py-2 rounded-xl bg-indigo-600 text-white text-sm font-bold hover:bg-indigo-700 transition-colors"
          >
            {t('playlistsPage.resetFilters')}
          </button>
        </div>
      )}

      {playlists && playlists.length === 0 && !showCreate && (
        <div className="flex flex-col items-center justify-center py-20 text-center">
          <div className="w-16 h-16 rounded-2xl bg-slate-100 flex items-center justify-center mb-4">
            <Play className="w-8 h-8 text-slate-300" />
          </div>
          <h3 className="text-base font-bold text-slate-600 mb-1">{t('playlistsPage.noPlaylists')}</h3>
          <p className="text-sm text-slate-400 mb-5 max-w-sm">{t('playlistsPage.noPlaylistsDesc')}</p>
          <button
            onClick={() => setShowCreate(true)}
            disabled={isViewer}
            title={isViewer ? 'Read-only — viewer role' : undefined}
            className="px-5 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold rounded-lg shadow-sm flex items-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <Plus className="w-4 h-4" /> {t('playlistsPage.createFirst')}
          </button>
        </div>
      )}
    </div>
  );
}

/**
 * "Download to USB" — one button on every playlist page (2026-10-22, Greg:
 * "open any existing playlist and Download to USB"). It used to be a dropdown
 * of "Desktop" vs "USB" with a "extract manually" fallback; the player now
 * reads the downloaded .zip straight off the stick, so there is one verb.
 * Chrome / Edge write straight onto the drive the operator picks; other
 * browsers download the .zip. Same code as the library menu (useUsbExport).
 * Exported so the Operations v1 workspace hoists it into its header.
 */
export function InlineDownloadButton({ playlistId, playlistName }: { playlistId: string; playlistName: string }) {
  const t = useTranslations('usbDelivery');
  const usb = useUsbExport();
  return (
    <>
      <button
        type="button"
        onClick={() => { if (!usb.busy) void usb.run({ playlistId, playlistName }); }}
        disabled={usb.busy}
        data-testid="playlist-download-usb"
        /* Pill audit 2026-11-02: an action is a rounded-lg button, never a pill. */
        className="h-10 px-4 bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-[13px] font-bold rounded-lg inline-flex items-center gap-1.5 shadow-sm disabled:opacity-50"
      >
        {usb.busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Usb className="w-3.5 h-3.5" />}
        {t('button')}
      </button>
      <UsbExportToast status={usb.status} onDismiss={usb.clear} />
    </>
  );
}
