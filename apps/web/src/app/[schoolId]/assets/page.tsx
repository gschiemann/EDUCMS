"use client";

/**
 * Media Library — "Calm Assets v1".
 *
 * Design contract: scratch/design/assets-menu/MEDIA-LIBRARY-V1-DESIGN-HANDOFF.md
 * + media-library-v1-calm.png. This is an EVOLUTIONARY POLISH of the page that
 * was already here — same route, same folder-first mental model, same uncropped
 * square thumbnails, same destination-folder-first upload — not a second
 * "v2" library living beside the old one.
 *
 * The design principle it is built around:
 *
 *   Make everyday browsing visually quiet. Reveal management complexity only
 *   when the operator selects an asset or begins an action.
 *
 * What that changed, concretely:
 *   - the permanent red trash on every tile is gone (§11/§25) — destructive
 *     actions live in the card's overflow menu and the detail modal;
 *   - bulk actions moved out of the page header into a contextual selection
 *     bar (§13), so the header never grows to six buttons;
 *   - the oversized dashed drop zone became a compact strip and the WHOLE
 *     page is the drop target (§6);
 *   - the detail modal answers "where is this playing?" before it offers to
 *     delete anything (§15), and an in-use asset cannot be silently deleted
 *     (§16 — no force-delete affordance exists anywhere on this page);
 *   - the list is windowed with an explicit progress footer (§17) instead of
 *     silently truncating at the server's cap.
 *
 * TRUTH RULES (§22) that must survive any future edit here: never show a
 * usage count that didn't come from the usage endpoint; never call an asset
 * unused because only the loaded page was searched; never promise
 * restoration (there is no Trash backend yet); never print dimensions read
 * off a generated thumbnail.
 */

import { WebsitePreviewThumb } from '@/components/assets/WebsitePreviewThumb';
import { websitePreviewUrl } from '@/lib/website-preview';
import { useState, useRef, useCallback, useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { useLocale, useTranslations } from 'next-intl';
import { LOCALE_HTML_LANG, isAppLocale } from '@/i18n/config';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { appConfirm, appAlert } from '@/components/ui/app-dialog';
import { UploadCloud, Globe, X, CheckCircle2, File, Link2, Grid3X3, List, Search, Image as ImageIcon, Video, Music, FileText, Download, Clock, HardDrive, Maximize2, Info, FolderPlus, Folder, FolderOpen, ChevronRight, Pencil, MoreVertical, Trash2, AlertCircle, RefreshCw, ChevronDown, Sparkles, Loader2, ListPlus, ChevronsRight, ExternalLink, Home } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import {
  useAssets, useAddWebUrl, useDeleteAsset, useAssetFolders, useCreateAssetFolder,
  useRenameAssetFolder, useDeleteAssetFolder, useMoveAsset, useGenerateAltText,
  useUpdateAltText, useUpdateWebRefresh, useAssetUsage, normalizeAssetList, assetUsageQueryKey, fetchAssetUsage, useCheckAssetPlayback, useAssetStorageSummary,
  useAssetStorageUsage,
  type AssetUsage,
} from '@/hooks/use-api';
import { useUIStore } from '@/store/ui-store';
import { clog } from '@/lib/client-logger';
import { FolderDeleteDialog } from '@/components/assets/FolderDeleteDialog';
import type { AssetDeleteResult } from '@/lib/asset-bulk-delete';
import { FolderPicker } from '@/components/assets/FolderPicker';
import { AnchoredMenu } from '@/components/ui/anchored-menu';
import { useIsMobile } from '@/hooks/use-mobile';
import { formatMediaBytes as fmtSize } from '@/lib/media-bytes';
import { useLibraryUploads } from '@/hooks/use-library-uploads';
import { useZipAwareUploads } from '@/hooks/use-zip-import';
import { useFilePicker } from '@/hooks/use-file-picker';
import type { UploadPhase } from '@/lib/upload-job-store';
import { PdfHoverThumb } from '@/components/assets/PdfHoverThumb';
import { AssetThumbImage } from '@/components/assets/AssetThumbImage';
import { useUploadAutoDismiss, uploadsSettled } from '@/hooks/use-upload-auto-dismiss';
import { clearUploadJobs } from '@/lib/upload-job-store';
import {
  ORIENTATION_FILTERS, FOLDER_ORDERS, matchesOrientation, readFolderActivity, recordFolderActivity, sortFolders,
  type OrientationFilter, type FolderOrder, type FolderActivity,
} from '@/lib/asset-library-view';
import { AssetActionsMenu, buildAssetMenuActions } from '@/components/assets/AssetActionsMenu';
import { AssetSelectionToolbar, AssetSelectionDock } from '@/components/assets/AssetSelectionActions';
import { MediaTypeTabs } from '@/components/assets/MediaTypeTabs';
import { SelectionCheckbox, SelectionTileCheckbox, SELECTED_TILE_CLASS, selectAllTitle, selectionState } from '@/components/common/SelectionCheckbox';
import { AssetUsageSection, AssetInUseBlock } from '@/components/assets/AssetUsageSection';
import { askFilesRemoval, useRemovalWords, withLines } from '@/components/playlists/v1/removalPreview';
import { AiImageModal, useAiImageAvailable } from '@/components/ai/AiImageGenerateButton';
import { useOverlayLock } from '@/hooks/use-overlay-lock';
import { transformedImageUrl } from '@/lib/asset-image';
import { assetDownloadUrl, AssetDownloadError } from '@/lib/asset-download';
import { apiFetch, getApiUrl } from '@/lib/api-client';
import { AssetEncodeBadge, VideoEncodeCard } from '@/components/assets/VideoEncode';
import { useEncodeTarget } from '@/hooks/use-encode-target';
import { encodeSuggestions, encodeWarnings, encodeNotes, describeEncodeReason, libraryPollMs, type VideoEncodeState } from '@/lib/video-encode-copy';
import { uploadFormatForType } from '@cms/api-types';
import {
  formatUploadCap,
  videoUploadLimitBytes,
} from '@/lib/direct-upload';
import { useVideoOptimizationStatus, optimizationOf } from '@/hooks/use-video-optimization';
import { VideoOptimizationNote } from '@/components/assets/VideoOptimizationNote';
import { PdfPagesNote } from '@/components/assets/PdfPagesNote';
import { screenReadinessOf } from '@/lib/screen-readiness-copy';
import { LIBRARY_ZIP_ACCEPT, uploadFormatsCopy } from '@/lib/upload-accept';
import { formatStorageBytes } from '@/lib/storage-bytes';

// Match the server limit (apps/api/src/assets/assets.controller.ts).
// 200MB was rejecting any reasonably-sized video before it even tried to
// upload — partner reported "added a video and i get a network error and
// it never loads" but the actual error was the client-side guard.
// 2026-09-23 — per file now (`maxUploadBytesFor`): uploads go browser →
// storage directly; everything else keeps the 500 MB outer cap (the server
// applies the tighter per-type caps with its own friendly message).
// 2026-10-05 — video is 500 MB TODAY, not 2 GB: 2 GB is the code's ceiling,
// but the storage bucket takes 500 MB (the Supabase project's upload limit)
// and the server enforces that. The page used to promise "video up to 2 GB"
// and then refuse a 700 MB file with "Max size is 500 MB". The hint now shows
// what the server last stated (`videoUploadLimitBytes`, 500 MB by default), and
// a file over it is refused before a byte moves (`refuseBeforeUploadAboveBytes`).
// WHAT CAN BE UPLOADED (2026-10-05): the picker's `accept`, the drag-drop
// pre-check and the strip's "Photos (…), video (…)" line all read ONE table —
// `@cms/api-types` upload-formats.ts via lib/upload-accept.ts — the same one
// the API and the storage bucket read. 2026-05-13 dropped .mov and .avi here
// (an iPhone IMG_*.mov uploaded fine, then a screen's WebView refused it);
// they are back, with MKV, WMV, MPG, 3GP, MPEG-TS and HEIC, because the server
// now converts them (MP4 after upload, JPEG before the asset exists). SVG stays
// out: the library uploads straight to storage, so the server never sees the
// bytes and can't sanitize an SVG (a stored-XSS vector) — logos take SVG via
// Settings → Branding, and the pre-check says so.
//
// §6 — the strip's supported-file line is generated from the SAME rule the
// uploader enforces, so it can never advertise a format the picker rejects
// (rendered through `assetsLib.supportedCopy` with the real video ceiling).

// §17 — first window. Small enough that a big library paints fast, and the
// footer always says how much of the library that is. Opening a folder,
// searching or filtering widens the window to FULL_SCAN_TAKE first (see
// the effect below) so those views are never answered from a partial list.
// 2026-12-11 — how often a web-URL asset reloads on screen. The API accepts
// exactly these (apps/api/src/assets/web-refresh.ts); null = never.
const WEB_REFRESH_CHOICES = [
  { minutes: null, labelKey: 'assetsLib.webRefreshNever' },
  { minutes: 30, labelKey: 'assetsLib.webRefresh30' },
  { minutes: 120, labelKey: 'assetsLib.webRefresh120' },
  { minutes: 1440, labelKey: 'assetsLib.webRefresh1440' },
] as const;

const PAGE_SIZE = 50;
const FULL_SCAN_TAKE = 500;



type ViewMode = 'grid' | 'list';
type FilterType = 'all' | 'images' | 'videos' | 'audio' | 'urls' | 'documents';
type SortKey = 'newest' | 'oldest' | 'nameAsc' | 'nameDesc' | 'largest' | 'smallest';

/** The words for each sort are `assetsLib.sort.*`. */
const SORT_KEYS: SortKey[] = ['newest', 'oldest', 'nameAsc', 'nameDesc', 'largest', 'smallest'];

// §14 — the operator-facing name of each upload phase. "Ready" is only
// stamped after the server registered the asset, never after the storage
// PUT alone.
// The words are `assetsLib.phase.*`.
const UPLOAD_PHASE_KEY: Record<UploadPhase, string> = {
  idle: 'waiting',
  uploading: 'uploading',
  processing: 'processing',
  success: 'ready',
  'pending-review': 'pendingReview',
  error: 'failed',
};


function getAssetType(mime: string): FilterType {
  if (mime?.startsWith('image/')) return 'images';
  if (mime?.startsWith('video/')) return 'videos';
  if (mime?.startsWith('audio/')) return 'audio';
  if (mime === 'text/html') return 'urls';
  if (mime === 'application/pdf') return 'documents';
  return 'all';
}

function typeIcon(mime: string, size = 'w-5 h-5') {
  if (mime?.startsWith('video/')) return <Video className={`${size} text-violet-500`} />;
  if (mime?.startsWith('audio/')) return <Music className={`${size} text-amber-500`} />;
  if (mime?.startsWith('image/')) return <ImageIcon className={`${size} text-sky-500`} />;
  if (mime === 'text/html') return <Globe className={`${size} text-emerald-500`} />;
  if (mime === 'application/pdf') return <FileText className={`${size} text-rose-500`} />;
  return <File className={`${size} text-slate-400`} />;
}

/** Short, human file-kind token for the card's metadata line ("JPG", "MP4"). */
function shortType(mime: string): string {
  if (mime === 'text/html') return 'LINK';
  // 2026-10-05 — the shared upload-formats table names every stored type the
  // way an operator does: an AVI still converting reads "AVI", not "X-MS", and
  // an MPEG-2 video "MPG", not "MP3".
  const known = uploadFormatForType(mime);
  if (known) return known.label.toUpperCase();
  const ext = mime?.split('/')[1]?.toUpperCase() || 'FILE';
  return ext === 'JPEG' ? 'JPG' : ext === 'QUICKTIME' ? 'MOV' : ext === 'MPEG' ? 'MP3' : ext.substring(0, 4);
}

function typeBadge(mime: string, opts?: { onImage?: boolean }) {
  const short = shortType(mime);
  const type = getAssetType(mime);
  // 2026-06-16 — `onImage` variant: a translucent tint (bg-*/10 + *-600 text)
  // is unreadable when the badge sits OVER a thumbnail (the grid tile). There
  // it uses a dark scrim + a light type-tinted ink — legible on ANY image and
  // visually consistent with the resolution badge's dark pill. The default
  // (translucent tint) is kept for the list view, which is on a white row.
  if (opts?.onImage) {
    const ink: Record<string, string> = { images: 'text-sky-200', videos: 'text-violet-200', audio: 'text-amber-200', urls: 'text-emerald-200', documents: 'text-rose-200' };
    return <span className={`text-[9px] font-black px-1.5 py-0.5 rounded bg-slate-900/70 ${ink[type] || 'text-slate-100'}`}>{short}</span>;
  }
  const c: Record<string, string> = { images: 'bg-sky-500/10 text-sky-700', videos: 'bg-violet-500/10 text-violet-700', audio: 'bg-amber-500/10 text-amber-700', urls: 'bg-emerald-500/10 text-emerald-700', documents: 'bg-rose-500/10 text-rose-700' };
  return <span className={`text-[9px] font-black px-1.5 py-0.5 rounded ${c[type] || 'bg-slate-100 text-slate-600'}`}>{short}</span>;
}


function fmtDate(d: string, locale?: string) {
  return new Date(d).toLocaleDateString(locale, { month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

/** "Updated 2 days ago" for the folder cards (§9). Unknown → null, never a fake date. */
function fmtRelative(iso: string | null | undefined, locale: string, justNow: string): string | null {
  if (!iso) return null;
  const then = new Date(iso).getTime();
  if (!Number.isFinite(then)) return null;
  const secs = Math.max(0, Math.round((Date.now() - then) / 1000));
  if (secs < 90) return justNow;
  // The operator's UI language, not the browser's (2026-12-05).
  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: 'always' });
  const mins = Math.round(secs / 60);
  if (mins < 60) return rtf.format(-mins, 'minute');
  const hours = Math.round(mins / 60);
  if (hours < 24) return rtf.format(-hours, 'hour');
  const days = Math.round(hours / 24);
  if (days < 7) return rtf.format(-days, 'day');
  const weeks = Math.round(days / 7);
  if (weeks < 5) return rtf.format(-weeks, 'week');
  const months = Math.round(days / 30);
  if (months < 12) return rtf.format(-months, 'month');
  return rtf.format(-Math.max(1, Math.round(days / 365)), 'year');
}

// Detect image dimensions client-side for the detail panel
function useImageDimensions(url: string | null) {
  const [dims, setDims] = useState<{ w: number; h: number } | null>(null);
  useEffect(() => {
    if (!url) { setDims(null); return; }
    const img = new window.Image();
    img.onload = () => setDims({ w: img.naturalWidth, h: img.naturalHeight });
    img.onerror = () => setDims(null);
    img.src = url;
  }, [url]);
  return dims;
}

// True stored dimensions, measured server-side by sharp at upload time
// (processing_meta.processedDimensions = the file we actually store and
// serve to screens). THE BUG THIS FIXES (2026-07-09): the grid badge and
// the detail panel both stamped `naturalWidth×naturalHeight` of the
// ~320px TRANSFORMED thumbnail (`/render/image/…?width=320`), so the UI
// showed the thumbnail's size, not the asset's — operator: "i upload
// images in our system and its not the same as every other CMS." Always
// prefer these server-measured dims; only fall back to client measuring
// when meta is missing (legacy pre-transcoder uploads), and then ONLY
// against the ORIGINAL file URL, never a transformed thumbnail.
function metaDims(a: any): { w: number; h: number } | null {
  const pm = a?.processingMeta;
  const d = pm?.processedDimensions ?? pm?.originalDimensions;
  return d && typeof d.w === 'number' && typeof d.h === 'number'
    ? { w: d.w, h: d.h }
    : null;
}

// A video's duration, from the same server-side ffprobe pass that writes its
// dimensions (processing_meta.durationMs — VideoPosterService, 2026-09-24).
// Unknown → null and the UI prints nothing for it; never a guess (§22).
function metaDurationMs(a: any): number | null {
  const ms = a?.processingMeta?.durationMs;
  return typeof ms === 'number' && Number.isFinite(ms) && ms > 0 ? ms : null;
}

/**
 * `useAssets` refetchInterval: 5 s while any video in the window is still
 * being probed, or its automatic fast-start fix may still land (the API
 * re-muxes a moov-last MP4 in the background — the icon flips on its own
 * instead of waiting for a reload); else off.
 */
function libraryRefetchInterval(raw: unknown): number | false {
  return libraryPollMs(normalizeAssetList(raw).assets);
}

/** 75_400 → "1:15"; 3_725_000 → "1:02:05" — media-player style. */
function fmtDuration(ms: number): string {
  const total = Math.round(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

/** Card status pill — only rendered when the state CHANGES what the operator can do (§11). */
function statusBadge(a: any): { /** catalogue key */ label: string; className: string } | null {
  // Server-declared only. This page never infers protection.
  if (a?.protectedEmergency === true) return { label: 'assetsLib.badge.protected', className: 'bg-rose-100 text-rose-900 border border-rose-300' };
  const s = a?.status;
  if (s === 'PENDING_APPROVAL') return { label: 'assetsLib.phase.pendingReview', className: 'bg-amber-100 text-amber-900 border border-amber-300' };
  if (s === 'ARCHIVED') return { label: 'assetsLib.badge.archived', className: 'bg-slate-200 text-slate-700 border border-slate-300' };
  return null;
}

export default function AssetsPage() {
  const tx = useTranslations('assetsLib.page');
  const t = useTranslations();
  const uiLocale = useLocale();
  const dateLocale = isAppLocale(uiLocale) ? LOCALE_HTML_LANG[uiLocale] : 'en';
  const isMobile = useIsMobile();
  // Sticky toolbar: shadow only once it is actually stuck (desktop).
  const [toolbarEl, setToolbarEl] = useState<HTMLDivElement | null>(null);
  const [toolbarStuck, setToolbarStuck] = useState(false);
  useEffect(() => {
    if (isMobile) { setToolbarStuck(false); return; }
    const scroller = document.getElementById('main-content');
    const el = toolbarEl;
    if (!scroller || !el) return;
    let raf = 0;
    const update = () => {
      raf = 0;
      const stuck = scroller.scrollTop > 0 && el.getBoundingClientRect().top <= scroller.getBoundingClientRect().top + (parseFloat(getComputedStyle(scroller).paddingTop) || 0) + 0.5;
      setToolbarStuck((prev) => (prev === stuck ? prev : stuck));
    };
    const onScroll = () => { if (!raf) raf = requestAnimationFrame(update); };
    update();
    scroller.addEventListener('scroll', onScroll, { passive: true });
    return () => { scroller.removeEventListener('scroll', onScroll); if (raf) cancelAnimationFrame(raf); };
  }, [isMobile, toolbarEl]);
  // The two outcomes the browser itself reports are translated here; a
  // refusal from the server keeps the server's own sentence.
  const deleteFailureText = (item: AssetDeleteResult) =>
    item.code === 'DELETE_NOT_CONFIRMED' ? t('assetsLib.deleteNotConfirmed')
      : item.code === 'DELETE_NOT_STARTED' ? t('assetsLib.deleteNotStarted')
        : item.message || '';
  const userRole = useUIStore((s) => s.user?.role);
  // Upload, add-by-URL, move, rename/create folder, alt text and
  // create-playlist all carry CONTRIBUTOR in their `@RequireRoles`, so
  // RESTRICTED_VIEWER is the only role they lock out.
  const isViewer = userRole === 'RESTRICTED_VIEWER';
  const readOnlyReason = tx('readOnlyAccess');
  // Deletion does NOT. `DELETE /assets/:id` and `DELETE /assets/folders/:id`
  // are `@RequireRoles(SUPER_ADMIN, DISTRICT_ADMIN, SCHOOL_ADMIN)` — a
  // CONTRIBUTOR is neither an admin nor a viewer, so gating Delete on
  // `isViewer` rendered it enabled for them and the API answered 403.
  const canDelete =
    userRole === 'SUPER_ADMIN' || userRole === 'DISTRICT_ADMIN' || userRole === 'SCHOOL_ADMIN';
  const deleteDeniedReason = tx('onlyAnAdminCanDeleteFiles');
  const [viewMode, setViewMode] = useState<ViewMode>('grid');
  const [filter, setFilter] = useState<FilterType>('all');
  const [sort, setSort] = useState<SortKey>('newest');
  // 2026-12-11 — shape filter (server-measured dimensions; an unmeasured file
  // matches no shape). Combines with the type tabs and the search box.
  const [orientation, setOrientation] = useState<OrientationFilter>('all');
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [showUrlForm, setShowUrlForm] = useState(false);
  const [webUrl, setWebUrl] = useState('');
  // 2026-12-11 — how often the new web page reloads on screen (null = never).
  const [webUrlRefresh, setWebUrlRefresh] = useState<number | null>(null);
  const [selectedAsset, setSelectedAsset] = useState<any>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  // When the tabs and the search do not fit on one line the toolbar is two
  // lines tall; the selection bar that replaces it keeps that height, so
  // ticking a file never moves the page.
  const [toolbarRow, setToolbarRow] = useState<HTMLDivElement | null>(null);
  const [toolbarRowHeight, setToolbarRowHeight] = useState<number>();
  const selecting = selectedIds.length > 0;
  useEffect(() => {
    if (!toolbarRow || selecting || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => setToolbarRowHeight(toolbarRow.offsetHeight || undefined));
    ro.observe(toolbarRow);
    return () => ro.disconnect();
  }, [toolbarRow, selecting]);
  const [selectingAll, setSelectingAll] = useState(false);
  const [allSelected, setAllSelected] = useState(false);
  const selectionRequest = useRef(0);
  const [deletingCount, setDeletingCount] = useState(0);
  const deletePending = useRef(false);
  const [folderDelete, setFolderDelete] = useState<{ id: string; name: string } | null>(null);
  const [downloadPending, setDownloadPending] = useState(false);
  const downloadPendingRef = useRef(false);
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  // "Generate image with AI" is a row in the Add asset menu, but its modal is
  // mounted at PAGE level (see the JSX below the header). It used to live
  // inside the menu, so the click that opened it also closed the menu and
  // unmounted the modal — the item did nothing (2026-09-14).
  const [aiImageOpen, setAiImageOpen] = useState(false);
  const aiImageAvailable = useAiImageAvailable();
  const [windowSize, setWindowSize] = useState(PAGE_SIZE);
  // §16 — the "this asset is currently in use" block. Set from a pre-flight
  // usage check OR from the server's 409, and it offers Review usage /
  // Cancel only. There is deliberately no force-delete path.
  const [inUseBlock, setInUseBlock] = useState<{ asset: any; usage: AssetUsage } | null>(null);
  // NOTE (2026-07-09): a hover-triggered "Quick Look" full-image overlay
  // shipped briefly and was reverted same-day — operator: "if i move my
  // mouse it freezes the entire screen… hover need to just go back to a
  // click for preview." Preview = CLICK → detail panel (large uncropped
  // render). Do not re-add hover-triggered overlays here.
  const router = useRouter();

  // "Create playlist" from a selection (or a single card's menu): stash the
  // ids in sessionStorage, then jump to Playlists with ?newPlaylist=1 — the
  // playlists page opens the wizard pre-seeded with these files (Step 2),
  // saving the operator the re-pick step.
  const startPlaylistFrom = (ids: string[]) => {
    if (ids.length === 0) return;
    try { sessionStorage.setItem('edu_new_playlist_assets', JSON.stringify(ids)); } catch { /* ignore */ }
    const base = window.location.pathname.replace(/\/assets(?:\/.*)?$/, '');
    router.push(`${base}/playlists?newPlaylist=1`);
    setSelectedIds([]);
  };
  const [dragOver, setDragOver] = useState(false);
  // The asset detail modal is a full-viewport overlay with its own action
  // footer; hide the mobile tab bar while it's open. (FolderPicker registers
  // its own overlay lock, so it's not gated here.)
  useOverlayLock(!!selectedAsset || !!inUseBlock);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const picker = useFilePicker(fileInputRef, LIBRARY_ZIP_ACCEPT);
  const urlInputRef = useRef<HTMLInputElement>(null);
  const newFolderInputRef = useRef<HTMLInputElement>(null);
  const addMenuRef = useRef<HTMLDivElement>(null);
  const addMenuButtonRef = useRef<HTMLButtonElement>(null);
  const detailRef = useRef<HTMLDivElement>(null);
  const detailOpenerRef = useRef<HTMLElement | null>(null);
  const dragDepth = useRef(0);
  const queryClient = useQueryClient();

  // Folder state
  const [currentFolderId, setCurrentFolderId] = useState<string | null>(null);
  const [newFolderName, setNewFolderName] = useState('');
  const [showNewFolder, setShowNewFolder] = useState(false);
  const [renamingFolder, setRenamingFolder] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [folderMenuOpen, setFolderMenuOpen] = useState<string | null>(null);
  // 2026-05-26 — operator: "the folders are bleeding into the content
  // ... when I have 100 folders how will I be able to see them all?"
  // §9 keeps that answer but calms it down: one row of compact cards by
  // default, "View all folders" reveals the rest inside a capped scroll
  // region, and the Files section below has its own heading.
  const [showAllFolders, setShowAllFolders] = useState(false);
  const FOLDERS_PREVIEW_LIMIT = 5;
  // Searchable folder picker state:
  //   - showFolderPicker: 'upload' | 'bulk-move' | 'single-move' | null
  //   - pendingFiles: the phone's selected batch or files dropped on the page.
  //     Keep the File objects until the operator confirms Upload and a folder.
  //     Desktop clicks choose the destination before opening the native picker.
  const [showFolderPicker, setShowFolderPicker] = useState<'upload' | 'bulk-move' | 'single-move' | null>(null);
  const [pendingFiles, setPendingFiles] = useState<File[]>([]);
  const [moveTargetId, setMoveTargetId] = useState<string | null>(null);
  const { data: folders } = useAssetFolders();
  const createFolder = useCreateAssetFolder();
  const renameFolder = useRenameAssetFolder();
  const deleteFolderMut = useDeleteAssetFolder();
  const moveAsset = useMoveAsset();
  const addWebUrl = useAddWebUrl();
  const deleteAsset = useDeleteAsset();
  const checkPlayback = useCheckAssetPlayback();
  const storage = useAssetStorageSummary();
  // 2026-09-24 — the organisation's storage ALLOWANCE ("Storage: 2.3 GB of
  // 50 GB", amber from 80 %): max(10 GB, 5 GB × paired screens), pooled at the
  // organisation. `GET /assets/storage` is admin-only — the same role set that
  // may delete — so a CONTRIBUTOR's page never asks and keeps the plain "used"
  // line below. No poll; it rides the ['assets'] invalidation every upload and
  // delete already issues.
  const storageUsage = useAssetStorageUsage(canDelete);
  // Audit P1-2 (2026-05-28) — AI alt-text generator + manual override.
  const generateAltText = useGenerateAltText();
  const updateAltText = useUpdateAltText();
  const updateWebRefresh = useUpdateWebRefresh();
  // Local edit buffer for the alt-text field — keeps typing snappy
  // without re-running the parent's mutation on every keystroke.
  const [altTextDraft, setAltTextDraft] = useState<string>('');
  const [altTextDirty, setAltTextDirty] = useState(false);

  // §7 — debounce the SERVER query. Typing stays instant against what is
  // already loaded; the network only moves once the operator pauses.
  useEffect(() => {
    const id = setTimeout(() => setDebouncedSearch(search.trim()), 300);
    return () => clearTimeout(id);
  }, [search]);

  // Does this API search server-side? We find out by asking once. Until we
  // know, `q` rides along; the moment a response comes back that carried a
  // query the server didn't echo, we stop sending it — otherwise every
  // distinct search term would re-request the whole window from an endpoint
  // that ignores it, and the answer was already in the client's hands.
  const [serverQuerySupported, setServerQuerySupported] = useState<boolean | null>(null);
  const sentQuery = serverQuerySupported === false ? undefined : (debouncedSearch || undefined);

  const { data: assetsRaw, isLoading, isError, refetch, isFetching } = useAssets({
    take: windowSize,
    q: sentQuery,
    // A video's ffprobe pass + poster land a few seconds AFTER the upload
    // response (VideoPosterService.kickOff is fire-and-forget). While any row
    // in the window still reads "Checking the encoding…", poll so the grade
    // and the poster appear on their own — no manual refresh. Stops the
    // moment nothing is checking (the state times out on its own after ten
    // minutes, so a probe that never lands cannot poll forever).
    refetchInterval: libraryRefetchInterval,
  });
  const page = useMemo(() => normalizeAssetList(assetsRaw), [assetsRaw]);
  const assets = page.assets;

  const encodeTarget = useEncodeTarget();
  const { uploads, setUploads, start: startUploads, retry: retryUpload, clear: clearUploads } = useLibraryUploads(encodeTarget);
  const startUploadsOrZips = useZipAwareUploads(startUploads); // a .zip is unpacked in the browser first
  // 2026-12-11 — a batch that all went through tidies itself away a few
  // seconds later; one failure keeps the window (and its close button) up.
  useUploadAutoDismiss(uploads, clearUploadJobs);
  // 2026-09-23 — videos still being optimized for screens: polled (visible
  // tab only) until they finish, then the list refetches once.
  const liveOptimization = useVideoOptimizationStatus(assets);
  // A refused / failed upload in the operator's words (server messages pass through).
  /** true once the server answered a query it actually applied itself. */
  const serverSearched = !!debouncedSearch && page.appliedQuery === debouncedSearch;

  useEffect(() => {
    // `isFetching` matters: with placeholderData the previous page's rows are
    // still on screen while the next request is in flight, and judging the
    // server's capability off stale data would answer the wrong question.
    if (!sentQuery || isFetching || assetsRaw === undefined) return;
    if (page.appliedQuery === sentQuery) setServerQuerySupported(true);
    else if (serverQuerySupported === null) setServerQuerySupported(false);
  }, [assetsRaw, sentQuery, isFetching, page.appliedQuery, serverQuerySupported]);
  /**
   * Do we hold the WHOLE library? With a `total` that's arithmetic; without
   * one (legacy API) the proof is "the server returned fewer rows than the
   * window we asked for", which can only mean it ran out.
   */
  const allLoaded = page.total !== null ? assets.length >= page.total : assets.length < windowSize;
  const libraryTotal = page.total ?? assets.length;

  // Any view that answers a QUESTION about the library — inside a folder, a
  // type filter, or a search the server didn't run — must not be answered
  // from a 50-row window, or an operator opens a folder full of files and is
  // told it is empty. Widen once, to the size this page always used to load.
  const needsFullScan =
    currentFolderId !== null || filter !== 'all' || orientation !== 'all' || (!!debouncedSearch && !serverSearched);
  useEffect(() => {
    if (needsFullScan) setWindowSize((w) => (w < FULL_SCAN_TAKE ? FULL_SCAN_TAKE : w));
  }, [needsFullScan]);

  // Reset the draft each time the operator opens a different asset.
  useEffect(() => {
    setAltTextDraft(selectedAsset?.altText ?? '');
    setAltTextDirty(false);
  }, [selectedAsset?.id, selectedAsset?.altText]);

  // Usage for the OPEN asset (§15). Its own query so the modal can show
  // loading / known / unknown without the page caring.
  const usageQuery = useAssetUsage(selectedAsset?.id ?? null);

  const apiBase = (process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8080/api/v1').replace('/api/v1', '');

  // Folder helpers
  const allFolders: any[] = useMemo(() => folders || [], [folders]);
  // 2026-12-11 — folders most recently opened or touched come first by
  // default. "Touched" on the server = renamed, or content uploaded / moved
  // in (the API bumps `updatedAt`); "opened" is this user's own, kept in
  // this browser (localStorage, guarded — lib/asset-library-view.ts).
  const [folderOrder, setFolderOrder] = useState<FolderOrder>('recent');
  const [folderActivity, setFolderActivity] = useState<FolderActivity>({});
  const activityUserId = useUIStore((s) => s.user?.id);
  const activityTenantId = useUIStore((s) => s.user?.tenantId);
  useEffect(() => {
    setFolderActivity(readFolderActivity(activityUserId, activityTenantId));
  }, [activityUserId, activityTenantId]);
  const noteFolderActivity = useCallback((folderId: string | null) => {
    if (!folderId) return;
    setFolderActivity((prev) => recordFolderActivity(activityUserId, activityTenantId, folderId, prev));
  }, [activityUserId, activityTenantId]);
  useEffect(() => { noteFolderActivity(currentFolderId); }, [currentFolderId, noteFolderActivity]);
  const currentFolderChildren = useMemo(
    () => sortFolders(allFolders.filter((f: any) => f.parentId === currentFolderId), folderOrder, folderActivity),
    [allFolders, currentFolderId, folderOrder, folderActivity],
  );
  const currentFolder = currentFolderId ? allFolders.find((f: any) => f.id === currentFolderId) : null;

  // Build breadcrumb trail
  const breadcrumbs: { id: string | null; name: string }[] = [{ id: null, name: t('assetsLib.allFiles') }];
  if (currentFolder) {
    const trail: any[] = [];
    let f = currentFolder;
    while (f) {
      trail.unshift(f);
      f = f.parentId ? allFolders.find((x: any) => x.id === f.parentId) : null;
    }
    trail.forEach((seg: any) => breadcrumbs.push({ id: seg.id, name: seg.name }));
  }
  // §8 — long paths truncate from the MIDDLE, preserving root and the
  // folder the operator is standing in.
  const crumbsToRender: Array<{ id: string | null; name: string } | 'ellipsis'> =
    breadcrumbs.length > 4
      ? [breadcrumbs[0], 'ellipsis', breadcrumbs[breadcrumbs.length - 2], breadcrumbs[breadcrumbs.length - 1]]
      : breadcrumbs;

  const handleCreateFolder = async () => {
    const name = newFolderName.trim();
    if (!name) return;
    let created: unknown;
    try {
      created = await createFolder.mutateAsync({
        name,
        parentId: currentFolderId || undefined,
      });
    } catch (e: any) {
      // Without this the input sat there with the name still in it and
      // nothing said why nothing happened.
      toast.error(e?.message || tx('couldntCreateThatFolderTryA'));
      return;
    }
    setNewFolderName('');
    setShowNewFolder(false);
    // Open the folder we just made. Creating one is how an operator says
    // "I have something to put here", and uploads target the folder they
    // are standing in — so landing anywhere else means finding it again
    // before they can use it.
    const id = (created as { id?: unknown } | null)?.id;
    if (typeof id === 'string' && id) setCurrentFolderId(id);
  };

  const handleRenameFolder = async (id: string) => {
    if (!renameValue.trim()) return;
    await renameFolder.mutateAsync({ id, name: renameValue.trim() });
    setRenamingFolder(null);
    setRenameValue('');
  };

  const handleDeleteFolder = (id: string) => {
    if (deletePending.current) return;
    const folder = allFolders.find((value: { id: string }) => value.id === id);
    if (folder) setFolderDelete({ id, name: folder.name });
  };

  const deleteFolderSelection = async (assetIds: string[] | null) => {
    const folder = folderDelete;
    if (!folder || deletePending.current) return;
    setFolderDelete(null);
    deletePending.current = true;
    setDeletingCount(assetIds?.length || 1);
    try {
      if (assetIds?.length) {
        const reply = await deleteAsset.mutateAsync({ ids: assetIds, confirmInUse: true });
        const failed = ((reply?.results || []) as AssetDeleteResult[]).filter(item => !item.deleted);
        if (failed.length) {
          await appAlert({ title: t('assetsLib.folderKeptTitle'), message: t('assetsLib.folderKeptMsg', { deleted: assetIds.length - failed.length, total: assetIds.length, detail: deleteFailureText(failed[0]) }), tone: 'warn' });
          return;
        }
      }
      if (assetIds !== null) {
        await apiFetch(`/assets/folders/${encodeURIComponent(folder.id)}?mode=empty-tree`, { method: 'DELETE', _noRetry: true });
        void queryClient.invalidateQueries({ queryKey: ['asset-folders'] });
      } else await deleteFolderMut.mutateAsync(folder.id);
      if (currentFolderId === folder.id) setCurrentFolderId(null);
      void queryClient.invalidateQueries({ queryKey: ['assets'] });
    } catch (error) {
      await appAlert({ title: t('assetsLib.folderRemoveFailedTitle'), message: (error as Error).message || t('assetsLib.folderRemoveFailedMsg'), tone: 'warn' });
    } finally { deletePending.current = false; setDeletingCount(0); }
  };

  const handleMoveAssetToFolder = async (assetId: string, folderId: string | null) => {
    noteFolderActivity(folderId);
    await moveAsset.mutateAsync({ id: assetId, folderId });
  };

  // ─── Deletion (§16) ────────────────────────────────────────────────
  //
  // The old flow was a generic "will be permanently deleted" confirm that
  // told the operator nothing about blast radius. Now: ask the usage
  // endpoint FIRST, then warn about known usage before removal. Emergency
  // content remains protected.

  const loadUsage = async (id: string): Promise<AssetUsage | null> => {
    try {
      return await queryClient.fetchQuery({
        queryKey: assetUsageQueryKey(id),
        queryFn: () => fetchAssetUsage(id),
        staleTime: 15_000,
        retry: false,
      });
    } catch {
      return null; // UNKNOWN — never treated as "unused"
    }
  };

  const usageInUse = (u: AssetUsage | null) =>
    !!u && (u.totals?.playlists ?? u.playlists?.length ?? 0) > 0;

  const alertProtectedEmergency = () =>
    appAlert({
      title: t('assetsLib.protectedTitle'),
      message: t('assetsLib.protectedMsg'),
      tone: 'warn',
      confirmLabel: 'OK',
    });

  /**
   * DELETE the asset. `confirmInUse` is true ONLY from the in-use warning's
   * Delete button, after the operator has seen which playlists it is in: the
   * server deletes an in-use asset only with that confirmation (2026-09-26)
   * and otherwise keeps it and answers 409 ASSET_IN_USE with the real usage.
   * That answer is how a stale or unknown pre-flight is caught — it opens the
   * in-use warning with the server's usage instead of deleting anything.
   */
  const deleteAssetNow = async (a: any, confirmInUse: boolean) => {
    try {
      await deleteAsset.mutateAsync({ id: a.id, confirmInUse });
      setSelectedIds((p) => p.filter((id) => id !== a.id));
      if (selectedAsset?.id === a.id) closeDetail();
    } catch (e: any) {
      const serverUsage: AssetUsage | undefined = e?.body?.usage;
      if (!confirmInUse && e?.code === 'ASSET_IN_USE' && Array.isArray(serverUsage?.playlists)) {
        if (serverUsage.protectedEmergency) {
          await alertProtectedEmergency();
          return;
        }
        if (usageInUse(serverUsage)) {
          setInUseBlock({ asset: a, usage: { ...serverUsage, removal: await askFilesRemoval([a.id]) } });
          return;
        }
      }
      clog.error('upload', 'Delete failed', { id: a.id, msg: e?.message });
      await appAlert({
        title: t('assetsLib.deleteFailedTitle'),
        message: e?.message || t('assetsLib.deleteFailedMsg'),
        tone: 'danger',
        confirmLabel: 'OK',
      });
    }
  };

  const requestDeleteAsset = async (a: any) => {
    const name = assetName(a);
    const usage = await loadUsage(a.id);

    if (usage?.protectedEmergency) {
      await alertProtectedEmergency();
      return;
    }
    if (usageInUse(usage)) {
      setInUseBlock({ asset: a, usage: usage as AssetUsage });
      return;
    }

    const ok = await appConfirm({
      title: t('assetsLib.deleteOneTitle', { name }),
      message: usage ? t('assetsLib.deleteOneUnused') : t('assetsLib.deleteOneUnknown'),
      tone: 'danger',
      confirmLabel: t('assetsLib.delete'),
    });
    if (!ok) return;

    // Neither of those dialogs showed any usage (one said there is none, the
    // other that it is unknown), so this is NOT an in-use confirmation.
    await deleteAssetNow(a, false);
  };

  const removalWords = useRemovalWords();
  const askingRemoval = useRef(false);
  const handleBulkDelete = async () => {
    if (selectedIds.length === 0 || askingRemoval.current) return;
    // The playlists these leave empty lose their schedules (2026-12-26).
    askingRemoval.current = true;
    const removal = await askFilesRemoval(selectedIds);
    askingRemoval.current = false;
    const ok = await appConfirm({
      title: t('assetsLib.deleteManyTitle', { count: selectedIds.length }),
      message: withLines(t('assetsLib.deleteManyMsg'), removalWords.files(removal)),
      tone: 'danger',
      confirmLabel: t('assetsLib.delete'),
    });
    if (!ok) return;

    if (deletePending.current) return;
    const ids = [...selectedIds];
    deletePending.current = true;
    setDeletingCount(ids.length);
    setSelectedIds([]);
    try {
      const reply = await deleteAsset.mutateAsync({ ids, confirmInUse: true });
      const failures = ((reply?.results || []) as AssetDeleteResult[]).filter(item => !item.deleted);
      if (failures.length) {
        setSelectedIds(current => [...new Set([...current, ...failures.map(item => item.id)])]);
        const protectedCount = failures.filter(item => item.code?.startsWith('ASSET_IN_') && item.code !== 'ASSET_IN_USE').length;
        await appAlert({ title: t('assetsLib.assetsKeptTitle'), message: t('assetsLib.assetsKeptMsg', { deleted: ids.length - failures.length, total: ids.length }) + ' ' +
          (protectedCount ? t('assetsLib.assetsKeptProtected', { count: protectedCount }) + ' ' : '') + deleteFailureText(failures[0]), tone: 'warn', confirmLabel: 'OK' });
      }
    } catch (error) {
      setSelectedIds(current => [...new Set([...current, ...ids])]);
      await appAlert({ title: t('assetsLib.deleteUnconfirmedTitle'), message: (error as Error).message || t('assetsLib.deleteUnconfirmedMsg'), tone: 'warn' });
    } finally { deletePending.current = false; setDeletingCount(0); }
  };

  // Bulk-move handler — fed by the searchable FolderPicker. Replaces
  // the old flat dropdown that stopped being usable past ~20 folders.
  const handleBulkMove = async (targetFolderId: string | null) => {
    if (selectedIds.length === 0) return;
    noteFolderActivity(targetFolderId);
    await Promise.all(
      selectedIds.map((id) => moveAsset.mutateAsync({ id, folderId: targetFolderId }).catch((e) => clog.error('upload', 'Move failed', { id, msg: e?.message }))),
    );
    setSelectedIds([]);
    queryClient.invalidateQueries({ queryKey: ['assets'] });
  };

  // Called by FolderPicker on confirm. Three flows:
  //   - 'upload' with pendingFiles: user dropped files, we retain them
  //     across the picker so they don't have to select again.
  //   - 'upload' WITHOUT pendingFiles: user clicked Upload files. Open the
  //     native file chooser with the chosen folder as the destination.
  //   - 'bulk-move' / 'single-move': apply the folder to the selection.
  const handleFolderPicked = (folderId: string | null) => {
    const mode = showFolderPicker;
    const single = moveTargetId;
    setShowFolderPicker(null);
    setMoveTargetId(null);
    if (mode === 'upload') {
      if (pendingFiles.length > 0) {
        handleFiles(pendingFiles, folderId);
        setPendingFiles([]);
      } else {
        // Button flow: no files yet. Stash the destination on the hidden
        // input via a data attribute the onChange handler reads, then pop
        // the file chooser.
        const input = fileInputRef.current;
        if (input) {
          input.dataset.overrideFolderId = folderId === null ? '__root__' : folderId;
          picker.open();
        }
      }
    } else if (mode === 'bulk-move') {
      void handleBulkMove(folderId);
    } else if (mode === 'single-move' && single) {
      void handleMoveAssetToFolder(single, folderId);
      if (selectedAsset?.id === single) {
        setSelectedAsset({ ...selectedAsset, folderId, folder: allFolders.find((f: any) => f.id === folderId) ?? null });
      }
    }
  };

  const handleFiles = (files: FileList | File[] | null, targetFolderIdOverride?: string | null) => {
    if (!files) return;
    const destination = targetFolderIdOverride === undefined ? currentFolderId : targetFolderIdOverride;
    noteFolderActivity(destination);
    startUploadsOrZips(Array.from(files), destination);
  };

  const handleAddUrl = async () => {
    if (!webUrl.trim()) return;
    // HONESTY GATE (2026-07-10 — operator pushed a peacocktv.com playback
    // URL to an LED wall and got "browser isn't supported"): DRM-protected
    // streaming services can NEVER play inside a signage iframe/proxy —
    // Widevine/FairPlay refuse unrecognized embedded browsers by design,
    // on every signage CMS. Blocking with a clear explanation beats
    // letting the operator publish a guaranteed-black screen.
    const DRM_STREAMING = /(^|\.)(peacocktv|netflix|hulu|disneyplus|max|primevideo|paramountplus|fubo|sling)\.com$|(^|\.)tv\.apple\.com$/i;
    try {
      const host = new URL(webUrl.trim().startsWith('http') ? webUrl.trim() : `https://${webUrl.trim()}`).hostname;
      if (DRM_STREAMING.test(host)) {
        await appAlert({
          title: t('assetsLib.drmTitle'),
          message: t('assetsLib.drmMsg', { host }),
          tone: 'danger',
          confirmLabel: t('assetsLib.gotIt'),
        });
        return;
      }
    } catch { /* unparseable URL — let the backend validate */ }
    // Route to the current folder so the newly-added URL appears
    // where the operator is standing, not at root (the old behavior
    // made the asset "vanish" for anyone inside a folder).
    await addWebUrl.mutateAsync({ url: webUrl.trim(), folderId: currentFolderId, webRefreshMinutes: webUrlRefresh });
    setWebUrl('');
    setWebUrlRefresh(null);
    setShowUrlForm(false);
  };

  // ─── Derived list ─────────────────────────────────────────────────
  const searchLower = search.trim().toLowerCase();
  const folderNameById = useMemo(() => {
    const m = new Map<string, string>();
    allFolders.forEach((f: any) => m.set(f.id, f.name));
    return m;
  }, [allFolders]);

  const matchesSearch = (a: any) => {
    if (!searchLower) return true;
    // §7 — name, folder path, media type, uploader, alt text.
    const haystack = [
      a.originalName,
      a.fileUrl,
      a.mimeType,
      a.altText,
      a.uploadedBy?.email,
      a.folderId ? folderNameById.get(a.folderId) : '',
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    return haystack.includes(searchLower);
  };

  // Root (`currentFolderId === null`) is the DEFAULT full-library view — the
  // `narrowed` flag above already treats it as unnarrowed. Filtering to
  // `folderId === null` here instead showed only UNFOLDERED assets at root,
  // so a library organized into folders (Greg's: 112 assets / 12 folders)
  // rendered almost empty while the footer honestly reported the real
  // window size ("Showing 50 of 112" next to 3 visible cards). Only an
  // explicit folder narrows the grid.
  const folderAssets = currentFolderId === null
    ? assets
    : assets.filter((a: any) => a.folderId === currentFolderId);
  const filtered = useMemo(() => {
    const rows = folderAssets.filter((a: any) => {
      if (filter !== 'all' && getAssetType(a.mimeType) !== filter) return false;
      if (!matchesOrientation(a, orientation)) return false;
      return matchesSearch(a);
    });
    const byName = (a: any) => (a.originalName || a.fileUrl || '').toLowerCase();
    const byDate = (a: any) => new Date(a.createdAt || 0).getTime();
    const bySize = (a: any) => a.fileSize || 0;
    const sorted = [...rows];
    if (sort === 'newest') sorted.sort((a, b) => byDate(b) - byDate(a));
    else if (sort === 'oldest') sorted.sort((a, b) => byDate(a) - byDate(b));
    else if (sort === 'nameAsc') sorted.sort((a, b) => byName(a).localeCompare(byName(b)));
    else if (sort === 'nameDesc') sorted.sort((a, b) => byName(b).localeCompare(byName(a)));
    else if (sort === 'largest') sorted.sort((a, b) => bySize(b) - bySize(a));
    else if (sort === 'smallest') sorted.sort((a, b) => bySize(a) - bySize(b));
    return sorted;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [assets, currentFolderId, filter, orientation, sort, searchLower, folderNameById]);

  // Leaving the view a "Select all" was made in drops that selection too
  // (2026-10-04): it covers every matching file, including pages never loaded,
  // and it used to survive into the next folder — where Delete then removed
  // files that were no longer on screen. A hand-picked selection is kept, as
  // before, so files can still be gathered across folders.
  const allSelectedRef = useRef(false);
  allSelectedRef.current = allSelected;
  useEffect(() => {
    selectionRequest.current++;
    if (allSelectedRef.current) setSelectedIds([]);
    setAllSelected(false);
    setSelectingAll(false);
  }, [currentFolderId, filter, orientation, searchLower]);

  // ── Selection (2026-10-04: one pattern across the app — see
  // components/common/SelectionCheckbox.tsx) ────────────────────────────────
  // The box in the table header / above the tiles is tri-state over the rows
  // SHOWN. "Select all N" lives in the bulk bar and reaches every matching file,
  // loaded or not. There is no stand-alone "Select all" button.
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const anySelected = selectedIds.length > 0;
  const shownSelectedCount = filtered.reduce((n: number, a: { id: string }) => n + (selectedSet.has(a.id) ? 1 : 0), 0);
  const shownState = selectionState(shownSelectedCount, filtered.length);
  // The tooltip of the box above the list: what a click will do — it clears once every file shown is selected.
  const shownTitle = selectAllTitle(shownState, t('assetsLib.selectAllShown'), t('selection.clearSelection'));

  // A select-everything selection that has been emptied (cleared, deleted,
  // moved away) is no longer one — drop the flag with it, so a hand-picked
  // selection made afterwards is not mistaken for it.
  useEffect(() => {
    if (selectedIds.length === 0) setAllSelected(false);
  }, [selectedIds.length]);

  const toggleAsset = (id: string) =>
    setSelectedIds((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));

  const clearSelection = () => {
    selectionRequest.current++; // a "Select all" still on its way must not fill the selection back in
    setSelectingAll(false);
    setSelectedIds([]);
    setAllSelected(false);
  };

  /**
   * The header / heading box. From empty or "some" it selects every row SHOWN;
   * from "all" it clears them. A select-everything selection also holds files
   * that are not on screen, so un-ticking the box clears ALL of it — leaving the
   * unseen remainder selected would be a selection nobody can see.
   */
  const toggleShown = () => {
    if (deletePending.current) return;
    if (shownState === 'all' && allSelected) { clearSelection(); return; }
    const shownIds: string[] = filtered.map((a: { id: string }) => a.id);
    if (shownState === 'all') {
      const gone = new Set(shownIds);
      setSelectedIds((p) => p.filter((id) => !gone.has(id)));
    } else {
      setSelectedIds((p) => {
        const have = new Set(p);
        return [...p, ...shownIds.filter((id) => !have.has(id))];
      });
    }
  };

  const selectAllFiles = async () => {
    if (selectingAll || deletePending.current) return;
    const request = ++selectionRequest.current;
    setSelectingAll(true);
    try {
      const ids = new Set<string>();
      let skip = 0;
      for (;;) {
        const result = normalizeAssetList(await apiFetch(`/assets?take=1000&skip=${skip}`));
        for (const asset of result.assets) {
          if ((currentFolderId === null || asset.folderId === currentFolderId) && (filter === 'all' || getAssetType(asset.mimeType) === filter) && matchesOrientation(asset, orientation) && matchesSearch(asset)) ids.add(asset.id);
        }
        skip += result.assets.length;
        if (!result.assets.length || (result.total !== null ? skip >= result.total : result.assets.length < 1000)) break;
      }
      if (request === selectionRequest.current) { setSelectedIds([...ids]); setAllSelected(ids.size > 0); }
    } catch (error) {
      toast.error((error as Error).message || t('assetsLib.selectAllFailed'));
    } finally { if (request === selectionRequest.current) setSelectingAll(false); }
  };

  // §7 — chip counts must describe the COMPLETE library, so they only
  // render once we know we hold it. The All chip can always show the true
  // total because the server hands that number back.
  const typeCounts = useMemo(() => ({
    // Inside a folder this counts the FOLDER, the way every other chip
    // does. It used to read the whole library, so a folder that said
    // "This folder is empty" sat under a chip claiming 13 files while
    // Images/Videos/Audio all read 0. At root the two are the same
    // scope, except that the server's total survives a paged load.
    all: currentFolderId === null ? libraryTotal : folderAssets.length,
    images: folderAssets.filter((a: any) => a.mimeType?.startsWith('image/')).length,
    videos: folderAssets.filter((a: any) => a.mimeType?.startsWith('video/')).length,
    audio: folderAssets.filter((a: any) => a.mimeType?.startsWith('audio/')).length,
    urls: folderAssets.filter((a: any) => a.mimeType === 'text/html').length,
    documents: folderAssets.filter((a: any) => a.mimeType === 'application/pdf').length,
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [assets, currentFolderId, libraryTotal]);

  const thumbUrl = (a: any) => {
    // URL assets: render a homepage screenshot so the library tile
    // shows something meaningful instead of a generic globe icon.
    // WordPress's free mshots service has been running since ~2010,
    // requires no API key, is same-origin-safe, and serves through
    // their CDN. First request against a new URL can return a
    // placeholder while it warms — the second hit has the real
    // screenshot. We don't cache it ourselves; the browser + CDN
    // handle that for us.
    //
    // The URL comes from the one shared builder: the same string as before
    // for a public site, and null — so the tile falls to the globe — for a
    // URL that must not be handed to a third party (credentials, localhost,
    // a private-network host). See lib/website-preview.ts.
    if (a.mimeType === 'text/html' && a.fileUrl) {
      return websitePreviewUrl(a.fileUrl);
    }
    if (!a.mimeType?.startsWith('image/') && !a.mimeType?.startsWith('video/')) return null;
    const raw = a.fileUrl?.startsWith('http') ? a.fileUrl : `${apiBase}${a.fileUrl}`;
    // 2026-05-30 — EGRESS FIX: use Supabase render/image transform for
    // image thumbnails (~320 px tiles) to avoid downloading full-res
    // assets for every grid cell. Video thumbnails skip transforms.
    if (a.mimeType?.startsWith('image/')) {
      return transformedImageUrl(raw, { width: 320, quality: 60 });
    }
    return raw;
  };
  const isVideo = (a: any) => a.mimeType?.startsWith('video/');
  const isUrl = (a: any) => a.mimeType === 'text/html';
  // 2026-05-26 — operator: "the PDF still doesnt have a preview under
  // the asset section but it does now under the playlist section".
  const isPdf = (a: any) => {
    if (!a) return false;
    const m = a.mimeType || '';
    if (m === 'application/pdf' || m === 'application/x-pdf') return true;
    const url = String(a.fileUrl || '').split('?')[0].split('#')[0].toLowerCase();
    return url.endsWith('.pdf');
  };
  const assetName = (a: any) => a.originalName || (a.mimeType === 'text/html' ? a.fileUrl : a.fileUrl?.split('/').pop()) || tx('untitled');
  const absoluteUrl = (a: any) =>
    a?.fileUrl?.startsWith('http') ? a.fileUrl : `${apiBase}${a?.fileUrl || ''}`;

  /** §11 metadata line — type, then real dimensions (and a video's duration) when we have them. */
  const metaLine = (a: any) => {
    const dims = metaDims(a);
    if (isUrl(a)) {
      let host = '';
      try { host = new URL(a.fileUrl).hostname.replace(/^www\./, ''); } catch { host = ''; }
      return host ? `LINK · ${host}` : 'LINK';
    }
    const dur = metaDurationMs(a);
    return [
      shortType(a.mimeType),
      dims ? `${dims.w} × ${dims.h}` : null,
      dur ? fmtDuration(dur) : null,
    ].filter(Boolean).join(' · ');
  };

  const openDetail = (a: any, opener?: HTMLElement | null) => {
    detailOpenerRef.current = opener ?? (document.activeElement as HTMLElement | null);
    setSelectedAsset(a);
  };
  const closeDetail = () => {
    setSelectedAsset(null);
    const opener = detailOpenerRef.current;
    detailOpenerRef.current = null;
    if (opener?.isConnected) requestAnimationFrame(() => opener.focus());
  };

  const downloadAsset = (a: any) => {
    try {
      const { url, filename } = assetDownloadUrl(a, apiBase);
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      link.rel = 'noreferrer';
      document.body.appendChild(link);
      link.click();
      link.remove();
    } catch (error) {
      toast.error(error instanceof AssetDownloadError ? t(`assetsLib.downloadErrors.${error.code}`) : error instanceof Error ? error.message : t('assetsLib.downloadFailed'));
    }
  };

  const downloadSelectedAssets = async () => {
    if (downloadPendingRef.current || !selectedIds.length) return;
    const ids = [...selectedIds];
    if (ids.length === 1) {
      // Selection survives filters; use the loaded library, not its visible
      // subset. A multi-file ZIP always asks the API for ALL selected IDs.
      const asset = assets.find(a => a.id === ids[0]);
      if (asset) downloadAsset(asset);
      else toast.error(t('assetsLib.downloadReselect'));
      return;
    }
    downloadPendingRef.current = true;
    setDownloadPending(true);
    try {
      const grant = await apiFetch<{ ticket: string; filename: string }>('/assets/download-archive', {
        method: 'POST', body: JSON.stringify({ assetIds: ids }),
      });
      if (!/^[A-Za-z0-9_-]{43}$/.test(grant.ticket)) throw new Error(t('assetsLib.zipFailed'));
      const link = document.createElement('a');
      link.href = `${getApiUrl().replace(/\/$/, '')}/assets/download-archive/${grant.ticket}`;
      link.download = grant.filename;
      link.rel = 'noreferrer';
      document.body.appendChild(link);
      link.click();
      link.remove();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('assetsLib.zipFailed'));
    } finally {
      downloadPendingRef.current = false;
      setDownloadPending(false);
    }
  };

  const copyAssetLink = async (a: any) => {
    const url = absoluteUrl(a);
    try {
      await navigator.clipboard.writeText(url);
      toast.success(tx('assetLinkCopied'));
    } catch {
      toast.error(tx('couldntCopyTheLinkSelectThe'));
    }
  };

  const menuActionsFor = (a: any) =>
    buildAssetMenuActions({
      say: (key) => t(`assetsLib.menu.${key}`),
      onViewDetails: () => openDetail(a),
      onCreatePlaylist: () => startPlaylistFrom([a.id]),
      onMoveToFolder: () => { setMoveTargetId(a.id); setShowFolderPicker('single-move'); },
      onDownload: () => downloadAsset(a),
      onCopyLink: () => void copyAssetLink(a),
      onDelete: () => void requestDeleteAsset(a),
      disabled: isViewer,
      disabledReason: readOnlyReason,
      deleteDisabled: !canDelete,
      deleteDisabledReason: deleteDeniedReason,
    });

  // Server-measured dims first (see metaDims). Legacy assets without
  // processing meta fall back to client measuring — against the ORIGINAL
  // file URL, never the 320px transformed thumbnail (measuring the thumb
  // was the "wrong resolution vs every other CMS" bug, 2026-07-09).
  // The detail panel holds a SNAPSHOT of the row (openDetail copies it). The
  // playback card must read the LIVE row instead: a video opened seconds
  // after upload reads "Checking…" until the probe lands, and the poll
  // above only refreshes the list — the snapshot would say "Checking…"
  // forever. Falls back to the snapshot when the row left the window.
  const selectedLive = selectedAsset
    ? (assets.find((a) => a?.id === selectedAsset.id) ?? selectedAsset)
    : null;
  const selectedMetaDims = selectedLive ? metaDims(selectedLive) : null;
  const selectedRawUrl =
    selectedAsset?.fileUrl && selectedAsset.mimeType?.startsWith('image/')
      ? absoluteUrl(selectedAsset)
      : null;
  const measuredDims = useImageDimensions(selectedMetaDims ? null : selectedRawUrl);
  const selectedDims = selectedMetaDims ?? measuredDims;
  // Video only — the probe writes it beside the dimensions; images have none.
  const selectedDurationMs = selectedLive ? metaDurationMs(selectedLive) : null;

  // Close folder context menu on outside click
  useEffect(() => {
    if (!folderMenuOpen) return;
    const handler = () => setFolderMenuOpen(null);
    document.addEventListener('click', handler);
    return () => document.removeEventListener('click', handler);
  }, [folderMenuOpen]);

  // Close the "Add asset" menu on outside click / Escape
  useEffect(() => {
    if (!addMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (!addMenuRef.current?.contains(e.target as Node) && !(e.target as Element)?.closest?.('[data-asset-add-menu]')) setAddMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setAddMenuOpen(false); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [addMenuOpen]);

  // Focus URL input when the URL form opens
  useEffect(() => {
    if (showUrlForm) urlInputRef.current?.focus();
  }, [showUrlForm]);

  // Focus new-folder input when the folder form opens
  useEffect(() => {
    if (showNewFolder) newFolderInputRef.current?.focus();
  }, [showNewFolder]);

  // §21 — detail modal: Escape closes, Tab is trapped, background is inert
  // (the scrim button covers it), focus returns to the originating card via
  // closeDetail().
  useEffect(() => {
    if (!selectedAsset) return;
    const node = detailRef.current;
    requestAnimationFrame(() => {
      node?.querySelector<HTMLElement>('[data-detail-initial-focus]')?.focus();
    });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); closeDetail(); return; }
      if (e.key !== 'Tab' || !node) return;
      const focusables = Array.from(
        node.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'),
      ).filter((el) => el.offsetParent !== null || el === document.activeElement);
      if (focusables.length === 0) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      else if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedAsset?.id]);

  // ─── Page-level drag target (§6) ───────────────────────────────────
  const onPageDragEnter = (e: React.DragEvent) => {
    if (isViewer) return;
    if (!Array.from(e.dataTransfer?.types || []).includes('Files')) return;
    dragDepth.current += 1;
    setDragOver(true);
  };
  const onPageDragLeave = () => {
    if (isViewer) return;
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setDragOver(false);
  };
  const onPageDrop = (e: React.DragEvent) => {
    if (isViewer) return;
    const files = Array.from(e.dataTransfer?.files || []);
    dragDepth.current = 0;
    setDragOver(false);
    if (files.length === 0) return;
    e.preventDefault();
    // Retain the dropped files across the destination picker (§14).
    setPendingFiles(files);
    setShowFolderPicker('upload');
  };

  const openUploadPicker = (source: 'files' | 'photos' = 'files') => {
    setPendingFiles([]);
    // Open synchronously from the tap; Safari's native picker needs user activation.
    // On a phone the selected batch is then confirmed with an explicit Upload button.
    if (isMobile) picker.open(source);
    else setShowFolderPicker('upload');
  };

  // §10 — "Recent files" for the default Newest view; a neutral heading or
  // the active filter's label once anything is narrowing the list.
  const narrowed = filter !== 'all' || orientation !== 'all' || !!search;
  const filesHeading =
    filter !== 'all'
      ? t(`assetsLib.filter${filter.charAt(0).toUpperCase() + filter.slice(1)}` as any)
      : search
      ? tx('searchResults')
      : sort === 'newest'
      ? tx('recentFiles')
      : tx('files');
  // The count beside that heading describes the SCOPE it names: the whole
  // library when nothing is narrowing it (the footer says how much of that
  // is loaded), the matches when something is.
  const filesHeadingCount = narrowed || currentFolderId !== null ? filtered.length : libraryTotal;
  // "Select all N" in the bulk bar: N is the number printed beside that heading,
  // and the offer is made only while more than that is still unselected. After a
  // select-everything the selection IS the library, so the comparison is against
  // everything selected; otherwise against the matching files on screen.
  const selectAllOffer = filesHeadingCount > (allSelected ? selectedIds.length : shownSelectedCount) ? filesHeadingCount : null;

  const folderCount = allFolders.length;
  const showFolderSection = currentFolderChildren.length > 0;
  const visibleFolders = showAllFolders ? currentFolderChildren : currentFolderChildren.slice(0, FOLDERS_PREVIEW_LIMIT);

  // The shape filter, beside Sort: one native select (phone-friendly, no new chrome).
  const renderOrientation = (mobile: boolean) => (
    <select
      value={orientation}
      onChange={(e) => setOrientation(e.target.value as OrientationFilter)}
      aria-label={t('assetsLibV2.orientation')}
      data-testid="orientation-filter"
      className={mobile
        ? 'h-11 max-w-[7.5rem] bg-transparent border-0 px-1 text-sm font-semibold text-slate-700 outline-none'
        : 'bg-transparent border-0 py-1 pr-1 text-xs font-semibold text-slate-800 outline-none cursor-pointer focus-visible:ring-2 focus-visible:ring-indigo-500 rounded'}
    >
      {ORIENTATION_FILTERS.map((k) => (
        <option key={k} value={k}>{t(`assetsLibV2.orientation${k.charAt(0).toUpperCase() + k.slice(1)}` as never)}</option>
      ))}
    </select>
  );

  // ONE search box, placed by width: its own row on a phone, inside the
  // toolbar row on desktop. Rendering both (CSS-hidden) duplicated the control
  // for assistive tech and for every test that finds it by label.
  const renderSearch = (mobile: boolean) => (
    <div className={mobile ? 'relative flex-1' : 'relative w-56 shrink-0'}>
      <Search className={`absolute top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400 ${mobile ? 'left-3' : 'left-2.5'}`} aria-hidden />
      <input
        value={search}
        onChange={e => setSearch(e.target.value)}
        onKeyDown={e => { if (e.key === 'Escape') { setSearch(''); } }}
        aria-label={t('assetsLib.searchAria')}
        placeholder={t('assetsLib.searchPlaceholder')}
        className={mobile
          ? 'w-full min-h-11 pl-9 pr-9 bg-white border border-slate-200 rounded-lg text-sm text-slate-800 placeholder-slate-400 outline-none focus:ring-2 focus:ring-indigo-500'
          : 'w-full h-8 pl-8 pr-8 bg-slate-100/80 border border-transparent rounded-md text-xs text-slate-800 placeholder-slate-400 outline-none focus:bg-white focus:border-slate-300'}
      />
      {search && (
        <button
          type="button"
          onClick={() => setSearch('')}
          aria-label={t('assetsLib.clearSearch')}
          className="absolute right-1 top-1/2 -translate-y-1/2 w-8 h-8 flex items-center justify-center rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-100"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      )}
    </div>
  );

  return (
    // The page-wide drop target (§6). Drag-and-drop has no keyboard
    // equivalent by nature; the keyboard/AT path to the same flow is the
    // focusable upload strip below and the header's Add asset menu,
    // so this wrapper deliberately carries drag handlers only.
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions
    <div
      className="space-y-5 relative"
      onDragEnter={onPageDragEnter}
      onDragOver={(e) => { if (!isViewer && Array.from(e.dataTransfer?.types || []).includes('Files')) e.preventDefault(); }}
      onDragLeave={onPageDragLeave}
      onDrop={onPageDrop}
    >
      {/* ── Header (§5) — ONE control. Bulk actions never live here.
          2026-09-14 (Greg): "add assets, url, and generate from AI should be
          under one button, not multiple buttons" — the separate Upload files
          button is gone; it is the first row of the Add asset menu. */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">{t('assetsLib.title')}</h1>
          <p className="text-sm text-slate-600 mt-0.5" data-testid="library-subtitle">
            {t('assetsLib.subtitleScope', { assets: libraryTotal, folders: folderCount })}
            {/* Storage (2026-09-24). Greg: "where do i see my total storage
                and amount used?" — for an admin, the organisation's allowance:
                "Storage: 2.3 GB of 50 GB", amber and "almost full" from 80 %
                (the API refuses the upload that would pass 100 %). For anyone
                the allowance endpoint refuses, the plain number by kind. */}
            {storageUsage.data ? (
              <span
                data-testid="library-storage"
                data-storage-warn={storageUsage.data.warn ? 'true' : undefined}
                className={`block sm:inline sm:before:content-['·'] sm:before:mx-1.5 sm:before:text-slate-400 ${storageUsage.data.warn ? 'text-amber-700 font-semibold' : ''}`}
              >
                {t(storageUsage.data.warn ? 'assetsLib.storageUsageWarn' : 'assetsLib.storageUsage', {
                  used: formatStorageBytes(storageUsage.data.usedBytes),
                  total: formatStorageBytes(storageUsage.data.includedBytes),
                })}
                {storage.data && storage.data.videos.files > 0 && (
                  <span className="text-slate-500 font-normal"> · {t('assetsLib.storageVideos', { size: fmtSize(storage.data.videos.bytes), count: storage.data.videos.files })}</span>
                )}
              </span>
            ) : storage.data && storage.data.totalFiles > 0 ? (
              <span data-testid="library-storage" className="block sm:inline sm:before:content-['·'] sm:before:mx-1.5 sm:before:text-slate-400">
                {t('assetsLib.storageUsed', { total: fmtSize(storage.data.totalBytes) })}
                {storage.data.videos.files > 0 && (
                  <span className="text-slate-500"> · {t('assetsLib.storageVideos', { size: fmtSize(storage.data.videos.bytes), count: storage.data.videos.files })}</span>
                )}
              </span>
            ) : null}
          </p>
          {/* v2: the upload hint is ONE quiet line; the full format list is
              the tooltip, and the drop overlay appears only while dragging. */}
          {!isViewer && (
            <p
              className="hidden md:block text-xs text-slate-500 mt-1"
              data-testid="upload-hint"
              title={t('assetsLib.supportedCopy', { video: formatUploadCap(videoUploadLimitBytes()), ...uploadFormatsCopy() })}
            >
              {t('assetsLibV2.uploadHint', { video: formatUploadCap(videoUploadLimitBytes()) })}
            </p>
          )}
        </div>
        <div className="flex gap-2 items-center">
          <div className="relative" ref={addMenuRef}>
            <button
              ref={addMenuButtonRef}
              type="button"
              aria-haspopup="menu"
              aria-expanded={addMenuOpen}
              onClick={() => setAddMenuOpen((v) => !v)}
              disabled={isViewer}
              /* 2026-05-29 (mobile P1) — min-h-11 on touch (was 34px). */
              className="min-h-11 sm:min-h-0 px-4 py-2 bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold rounded-lg shadow-sm transition-colors flex items-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed"
              title={isViewer ? readOnlyReason : t('assetsLib.addAssetTitle')}
            >
              <UploadCloud className="w-4 h-4" />
              {t('assetsLib.addAsset')} <ChevronDown className="w-3.5 h-3.5 opacity-80" />
            </button>
            <AnchoredMenu anchorRef={addMenuButtonRef} open={addMenuOpen} width={228} align="left">
              <div
                data-asset-add-menu
                role="menu"
                tabIndex={-1}
                aria-label={t('assetsLib.addAsset')}
                className="py-1"
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => { setAddMenuOpen(false); openUploadPicker(); }}
                  title={t('assetsLib.uploadFilesTitle')}
                  className="w-full px-3 py-2 min-h-11 sm:min-h-0 text-left text-xs font-medium text-slate-700 hover:bg-slate-50 flex items-center gap-2"
                >
                  <UploadCloud className="w-3.5 h-3.5 text-indigo-500" /> {t('assetsLib.uploadFiles')}
                </button>
                {picker.ios && <button type="button" role="menuitem" onClick={() => { setAddMenuOpen(false); openUploadPicker('photos'); }} className="w-full px-3 py-2 min-h-11 text-left text-xs font-medium text-slate-700 hover:bg-slate-50">{t('assetsLib.photoLibrary')}</button>}
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => { setAddMenuOpen(false); setShowUrlForm(true); }}
                  className="w-full px-3 py-2 min-h-11 sm:min-h-0 text-left text-xs font-medium text-slate-700 hover:bg-slate-50 flex items-center gap-2"
                >
                  <Link2 className="w-3.5 h-3.5 text-emerald-500" /> {t('assetsLib.addWebUrl')}
                </button>
                {/* Absent (not disabled) when no AI provider is configured, so
                    the menu never offers an option that can't work (§5). The
                    modal this opens is mounted at page level, below. */}
                {aiImageAvailable && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => { setAddMenuOpen(false); setAiImageOpen(true); }}
                    title={t('assetsLib.aiImageTitle')}
                    className="w-full px-3 py-2 min-h-11 sm:min-h-0 text-left text-xs font-medium text-slate-700 hover:bg-slate-50 flex items-center gap-2"
                    data-testid="ai-image-generate-button"
                  >
                    <Sparkles className="w-3.5 h-3.5 text-violet-500" /> {t('assetsLib.aiImage')}
                  </button>
                )}
              </div>
            </AnchoredMenu>
          </div>
          <input
            type="file"
            multiple
            className="hidden"
            ref={fileInputRef}
            accept={LIBRARY_ZIP_ACCEPT}
            onChange={e => {
              // The FolderPicker stashes the chosen destination on a
              // data attribute before popping the file chooser:
              //   - undefined = no picker fired, use currentFolderId
              //   - '__root__' = explicit root
              //   - <folderId> = specific folder
              const raw = e.currentTarget.dataset.overrideFolderId;
              e.currentTarget.dataset.overrideFolderId = '';
              const override: string | null | undefined =
                raw === undefined || raw === ''
                  ? undefined
                  : raw === '__root__'
                  ? null
                  : raw;
              const selectedFiles = Array.from(e.currentTarget.files || []);
              if (isMobile && selectedFiles.length > 0) {
                setPendingFiles(selectedFiles);
                setShowFolderPicker('upload');
              } else handleFiles(selectedFiles, override);
              // Reset so re-selecting the same file fires onChange.
              e.currentTarget.value = '';
            }}
          />
        </div>
      </div>

      {aiImageOpen && (
        <AiImageModal
          onClose={() => setAiImageOpen(false)}
          onGenerated={() => setAiImageOpen(false)}
        />
      )}

      {/* Add web URL — a compact inline panel, opened from the menu, never a
          permanent form (§5). */}
      {showUrlForm && (
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4 flex gap-3">
          <input
            spellCheck={false}
            ref={urlInputRef}
            value={webUrl}
            onChange={e => setWebUrl(e.target.value)}
            aria-label={t('assetsLib.webAddressAria')}
            placeholder="https://docs.google.com/presentation/d/..."
            className="flex-1 px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs outline-none focus:ring-2 focus:ring-indigo-500"
            onKeyDown={e => { if (e.key === 'Enter') handleAddUrl(); if (e.key === 'Escape') setShowUrlForm(false); }}
          />
          <select
            value={webUrlRefresh ?? ''}
            onChange={e => setWebUrlRefresh(e.target.value === '' ? null : Number(e.target.value))}
            aria-label={t('assetsLib.webRefresh')}
            title={t('assetsLib.webRefreshHint')}
            className="px-2 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs outline-none focus:ring-2 focus:ring-indigo-500"
          >
            {WEB_REFRESH_CHOICES.map(c => (
              <option key={c.labelKey} value={c.minutes ?? ''}>{t('assetsLib.webRefresh')}: {t(c.labelKey)}</option>
            ))}
          </select>
          <button
            onClick={handleAddUrl}
            disabled={addWebUrl.isPending || isViewer}
            title={isViewer ? readOnlyReason : undefined}
            className="px-4 py-2 min-h-11 sm:min-h-0 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-bold rounded-lg"
          >{addWebUrl.isPending ? t('assetsLib.adding') : t('assetsLib.addUrl')}</button>
          <button onClick={() => setShowUrlForm(false)} aria-label={t('assetsLib.close')} className="px-2 text-slate-400 hover:text-slate-600"><X className="w-4 h-4" /></button>
        </div>
      )}

      {/* ── Drop overlay (§6, redesigned 2026-11-02). The whole page is the
          drop target; the hint is one quiet line under the title, and this
          full overlay appears only while files are being dragged. */}
      {dragOver && !isViewer && createPortal(
        // pointer-events-none: the drag/drop events keep landing on the page
        // wrapper underneath, so the existing drop handler does the work.
        // Portalled to <body> so no shell ancestor can clip the fixed layer.
        <div
          data-testid="drop-overlay"
          className="fixed top-0 right-0 bottom-0 left-0 z-[70] pointer-events-none flex items-center justify-center bg-indigo-50/90 p-6 animate-in fade-in duration-100"
        >
          <div className="w-full max-w-xl rounded-2xl border-2 border-dashed border-indigo-400 bg-white px-8 py-12 text-center shadow-lg">
            <UploadCloud className="w-10 h-10 mx-auto text-indigo-500" aria-hidden />
            <p className="mt-3 text-lg font-bold text-slate-900">{t('assetsLibV2.dropTitle')}</p>
            <p className="mt-1 text-sm text-slate-500">{t('assetsLibV2.dropSub')}</p>
          </div>
        </div>,
        document.body,
      )}


      {picker.ios && <p className="text-xs text-slate-500">{t('assetsLib.iosVideoHint')}</p>}

      {/* ── Upload queue (§14) ───────────────────────────────────────── */}
      {uploads.length > 0 && (
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden" data-testid="upload-queue">
          <div className="px-4 py-2.5 border-b border-slate-100 flex justify-between items-center bg-slate-50/70">
            <span className="text-[10px] font-bold text-slate-600 uppercase tracking-wider">{t('assetsLib.uploads')}</span>
            <button onClick={() => setUploads(p => p.filter(u => u.phase === 'uploading' || u.phase === 'processing' || u.phase === 'idle'))} className="text-[11px] text-indigo-700 hover:text-indigo-900 font-bold">{t('assetsLib.clearDone')}</button>
            <button type="button" onClick={clearUploads} className="min-h-11 text-[11px] font-bold text-slate-600">{t('assetsLib.clearFiles')}</button>
            {uploadsSettled(uploads) && (
              <button
                type="button"
                onClick={clearUploads}
                aria-label={t('assetsLibV2.closeUploads')}
                data-testid="upload-queue-close"
                className="min-h-11 min-w-11 -mr-2 flex items-center justify-center text-slate-500 hover:text-slate-800"
              >
                <X className="w-4 h-4" aria-hidden />
              </button>
            )}
          </div>
          <div className="divide-y divide-slate-100 max-h-64 overflow-y-auto" aria-live="polite">
            {uploads.map(u => {
              // Fast start is handled by the upload pipeline. Keep warnings for
              // problems that still need attention instead of alarming the
              // operator about a change we already prepare automatically.
              const fastStartWillBePrepared = u.encode?.verdict.reasons.some((reason) => reason.code === 'fast-start') ?? false;
              const remainingVerdict = u.encode && {
                ...u.encode.verdict,
                reasons: u.encode.verdict.reasons.filter((reason) => reason.code !== 'fast-start'),
              };
              const remainingWarnings = remainingVerdict ? encodeWarnings(remainingVerdict) : [];
              const remainingNotes = remainingVerdict ? encodeNotes(remainingVerdict) : [];
              const warningStatus = remainingWarnings.some((reason) => reason.severity === 'red') ? 'red' : 'amber';
              return (
              <div key={u.id} className="px-4 py-2">
                <div className="flex items-center gap-3">
                  {typeIcon(u.file.type, 'w-3.5 h-3.5')}
                  <span className="flex-1 text-[11px] font-medium text-slate-700 truncate" title={u.file.name}>{u.file.name}</span>
                  <span className="text-[10px] text-slate-500 shrink-0">{fmtSize(u.file.size)}</span>
                  <span
                    className={`text-[10px] font-bold shrink-0 ${
                      u.phase === 'error' ? 'text-rose-700'
                      : u.phase === 'success' ? 'text-emerald-700'
                      : u.phase === 'pending-review' ? 'text-amber-700'
                      : 'text-slate-500'
                    }`}
                  >
                    {t(`assetsLib.phase.${UPLOAD_PHASE_KEY[u.phase]}`)}
                  </span>
                  {(u.phase === 'uploading' || u.phase === 'processing') && (
                    <div className="w-20 h-1.5 bg-slate-100 rounded-full overflow-hidden">
                      <div className="h-full bg-indigo-500 transition-all rounded-full" style={{ width: `${u.progress}%` }} />
                    </div>
                  )}
                  {u.phase === 'success' && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />}
                  {u.phase === 'error' && <X className="w-3.5 h-3.5 text-rose-600 shrink-0" />}
                </div>
                {u.phase === 'error' && u.canRetry && (
                  <button type="button" className="mt-1 min-h-11 px-3 text-xs font-bold text-indigo-700" onClick={() => {
                    retryUpload(u);
                  }}>
                    {t('assetsLib.retryUpload')}
                  </button>
                )}
                {/* Error reason on its own row so long messages (export-as-MP4
                    guidance, file-too-large, server validation errors) can
                    wrap and stay legible. Title attribute preserves the full
                    text on hover so even if it's clipped by vertical
                    scrolling the operator can still read it. */}
                {u.phase === 'uploading' && (
                  // Per-file, on its own line so it stays readable on a phone:
                  // "Uploading… 42% · 612 MB of 1.4 GB" (and why it paused).
                  <p className="text-[10px] text-slate-600 leading-snug mt-1 ml-6 pr-2" data-testid="upload-progress-text">
                    {t('directUpload.uploadingPct', { pct: u.progress })}
                    {typeof u.sent === 'number' && u.file.size > 0 && (
                      <> · {t('directUpload.sentOfTotal', { sent: fmtSize(u.sent), total: fmtSize(u.file.size) })}</>
                    )}
                    {u.note && <span className="block text-amber-700 font-semibold">{u.note}</span>}
                  </p>
                )}
                {u.phase === 'processing' && (
                  <p className="text-[10px] text-slate-600 leading-snug mt-1 ml-6 pr-2">{t('directUpload.finishing')}</p>
                )}
                {u.phase === 'error' && u.error && (
                  <p className="text-[10px] text-rose-700 font-medium leading-snug mt-1 ml-6 pr-2" title={u.error}>{u.error}</p>
                )}
                {/* Keep the upload queue compact; full probe facts remain in file details. */}
                {u.phase !== 'success' && u.phase !== 'pending-review' && u.phase !== 'error' && u.encode && u.encode.status !== 'checking' && u.encode.status !== 'unknown' && (fastStartWillBePrepared || remainingWarnings.length > 0 || remainingNotes.length > 0) && (
                  <div className="mt-1 ml-6 pr-2" data-testid="upload-encode" data-encode-status={remainingWarnings.length > 0 ? warningStatus : 'optimizing'}>
                    {remainingWarnings.length > 0 && (
                      <p className={`text-[10px] font-bold leading-snug ${warningStatus === 'red' ? 'text-rose-700' : 'text-amber-700'}`}>
                        {t(`assetsLib.encode.${warningStatus}`)}
                      </p>
                    )}
                    {fastStartWillBePrepared && (
                      <p className="text-[10px] font-medium leading-snug text-indigo-700" data-testid="upload-auto-optimize">
                        {t('assetsLib.encode.uploadFastStart')}
                      </p>
                    )}
                    {(remainingWarnings.length > 0 || remainingNotes.length > 0) && remainingVerdict && (
                      <details className="text-[10px] text-slate-600 leading-snug mt-0.5">
                        <summary className="cursor-pointer font-semibold text-indigo-700">{t('assetsLib.encode.technicalDetails')}</summary>
                        <div className="mt-1 space-y-0.5">
                          {remainingWarnings.map((r) => <p key={r.code}>{describeEncodeReason(t, r)}</p>)}
                          {remainingNotes.map((r) => <p key={r.code}>{describeEncodeReason(t, r)}</p>)}
                          <p>{encodeSuggestions(t, remainingVerdict)}</p>
                        </div>
                      </details>
                    )}
                  </div>
                )}
                {u.encode?.status === 'checking' && (
                  <p className="text-[10px] text-slate-400 leading-snug mt-1 ml-6">{t('assetsLib.encode.checking')}</p>
                )}
              </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ── Search / type tabs / sort / view (§7, redesigned 2026-11-02) ─
          Filters are not buttons: an underlined tab row for media type and a
          plain Sort dropdown. On desktop the SAME row becomes the selection
          bar while files are selected (the page never grows); on a phone the
          selection lives in the bottom bar (`AssetSelectionDock`). */}
        <div
          ref={setToolbarEl}
          data-testid="library-toolbar-sticky"
          data-stuck={toolbarStuck ? 'true' : undefined}
          // Desktop: sticks to the top of <main> (the real scroll container,
          // DashboardLayout `overflow-y-auto`; the app header sits outside it,
          // so top-0; it sticks inside main's md:p-8 padding, so while stuck a ::before covers the 2rem gutter above). Solid bg = main's slate-50, no blur. z-30 is above the
          // cards (their menu is z-20) and below menus/dialogs (z-50+). On a
          // phone it scrolls away: the ActionDock already holds the actions.
          className={`space-y-3 md:sticky md:top-0 md:z-30 md:bg-slate-50 transition-shadow ${toolbarStuck ? 'md:shadow-[0_6px_12px_-8px_rgba(15,23,42,0.18)] md:before:content-[\'\'] md:before:absolute md:before:left-0 md:before:right-0 md:before:-top-8 md:before:h-8 md:before:bg-slate-50' : ''}`}
        >
          {isMobile && <div className="flex gap-2 items-center">
            {renderSearch(true)}
            {renderOrientation(true)}
            <select
              value={sort}
              onChange={(e) => setSort(e.target.value as SortKey)}
              aria-label={t('assetsLibV2.sort')}
              className="h-11 max-w-[7.5rem] bg-transparent border-0 px-1 text-sm font-semibold text-slate-700 outline-none"
            >
              {SORT_KEYS.map((k) => (
                <option key={k} value={k}>{t(`assetsLib.sort.${k}`)}</option>
              ))}
            </select>
          </div>}
          {/* Too narrow for one line: the search and its neighbours take a line
              ABOVE (`wrap-reverse`), so every tab stays whole and on the rule. */}
          <div
            ref={setToolbarRow}
            style={selecting && !isMobile ? { minHeight: toolbarRowHeight } : undefined}
            className="flex flex-wrap-reverse items-center gap-x-4 min-h-12 border-b border-slate-200"
            data-testid="library-toolbar"
          >
            {selectedIds.length > 0 && !isMobile ? (
              <div className="flex-1 h-12 self-end">
                <AssetSelectionToolbar
                  count={selectedIds.length}
                  selectAllCount={selectAllOffer}
                  selectingAll={selectingAll}
                  selectAllDisabled={deletingCount > 0}
                  onSelectAll={() => void selectAllFiles()}
                  disabled={isViewer}
                  disabledReason={readOnlyReason}
                  deleteDisabled={!canDelete || deletingCount > 0}
                  deleteDisabledReason={deleteDeniedReason}
                  onCreatePlaylist={() => startPlaylistFrom(selectedIds)}
                  onMoveToFolder={() => setShowFolderPicker('bulk-move')}
                  downloadPending={downloadPending}
                  onDownload={downloadSelectedAssets}
                  onDelete={handleBulkDelete}
                  onClear={clearSelection}
                />
              </div>
            ) : (
              <>
                <div className="grow shrink-0 max-w-full md:h-12">
                  <MediaTypeTabs value={filter} onChange={setFilter} counts={typeCounts} showCounts={allLoaded} />
                </div>
                {!isMobile && <div className="ml-auto flex items-center gap-4 h-12">
                {renderSearch(false)}
                {renderOrientation(false)}
                <label className="flex items-center gap-1 text-xs text-slate-500 shrink-0">
                  <span>{t('assetsLibV2.sort')}:</span>
                  <select
                    value={sort}
                    onChange={(e) => setSort(e.target.value as SortKey)}
                    className="bg-transparent border-0 py-1 pr-1 text-xs font-semibold text-slate-800 outline-none cursor-pointer focus-visible:ring-2 focus-visible:ring-indigo-500 rounded"
                  >
                    {SORT_KEYS.map((k) => (
                      <option key={k} value={k}>{t(`assetsLib.sort.${k}`)}</option>
                    ))}
                  </select>
                </label>
                <div className="hidden md:flex items-center shrink-0">
                  <button onClick={()=>setViewMode('grid')} aria-label={t('assetsLib.gridView')} aria-pressed={viewMode==='grid'} className={`w-8 h-8 rounded-md flex items-center justify-center ${viewMode==='grid'?'text-slate-900 bg-slate-100':'text-slate-400 hover:text-slate-700'}`}><Grid3X3 className="w-4 h-4" /></button>
                  <button onClick={()=>setViewMode('list')} aria-label={t('assetsLib.listView')} aria-pressed={viewMode==='list'} className={`w-8 h-8 rounded-md flex items-center justify-center ${viewMode==='list'?'text-slate-900 bg-slate-100':'text-slate-400 hover:text-slate-700'}`}><List className="w-4 h-4" /></button>
                </div>
                </div>}
              </>
            )}
          </div>
        </div>

      {/* ── Breadcrumb + New folder (§8) ─────────────────────────────── */}
      <div className="flex flex-col sm:flex-row gap-3 items-start sm:items-center justify-between">
        <nav aria-label={t('assetsLib.folderPath')} className="flex items-center gap-1 text-xs flex-wrap">
          {crumbsToRender.map((bc, i) =>
            bc === 'ellipsis' ? (
              <span key="ellipsis" className="flex items-center gap-1 text-slate-400">
                <ChevronRight className="w-3 h-3" aria-hidden />
                <ChevronsRight className="w-3 h-3" aria-label={t('assetsLib.skippedFolders')} />
              </span>
            ) : (
              <span key={bc.id ?? 'root'} className="flex items-center gap-1">
                {i > 0 && <ChevronRight className="w-3 h-3 text-slate-300" aria-hidden />}
                {i === crumbsToRender.length - 1 ? (
                  <span aria-current="page" className="px-2 py-1 rounded-md font-bold text-slate-900 bg-slate-100 flex items-center gap-1">
                    {bc.id === null && <Home className="w-3 h-3" aria-hidden />}
                    {bc.name}
                  </span>
                ) : (
                  <button
                    onClick={() => setCurrentFolderId(bc.id)}
                    className="px-2 py-1 rounded-md text-slate-600 hover:text-indigo-700 hover:bg-indigo-50 transition-colors flex items-center gap-1"
                  >
                    {bc.id === null && <Home className="w-3 h-3" aria-hidden />}
                    {bc.name}
                  </button>
                )}
              </span>
            ),
          )}
        </nav>
        <button
          onClick={() => setShowNewFolder(true)}
          disabled={isViewer}
          title={isViewer ? readOnlyReason : undefined}
          /* A secondary action is quiet text, no pill outline. */
          className="min-h-11 sm:min-h-0 px-2.5 py-1.5 rounded-lg text-xs font-semibold text-slate-600 hover:text-slate-900 hover:bg-slate-100 transition-colors flex items-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed"
        >
          <FolderPlus className="w-3.5 h-3.5" /> {t('assetsLib.newFolder')}
        </button>
      </div>

      {/* New folder input */}
      {showNewFolder && (
        <div className="flex gap-2 items-center bg-white rounded-xl border border-indigo-200 shadow-sm p-3">
          <Folder className="w-5 h-5 text-indigo-400 shrink-0" aria-hidden />
          <input
            ref={newFolderInputRef}
            value={newFolderName}
            onChange={e => setNewFolderName(e.target.value)}
            aria-label={t('assetsLib.newFolderAria')}
            placeholder={t('assetsLib.folderNamePlaceholder')}
            className="flex-1 px-2 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs outline-none focus:ring-2 focus:ring-indigo-400"
            onKeyDown={e => { if (e.key === 'Enter') handleCreateFolder(); if (e.key === 'Escape') { setShowNewFolder(false); setNewFolderName(''); } }}
          />
          <button
            onClick={handleCreateFolder}
            disabled={createFolder.isPending || isViewer}
            title={isViewer ? readOnlyReason : undefined}
            className="px-3 py-1.5 min-h-11 sm:min-h-0 bg-indigo-600 hover:bg-indigo-500 text-white text-[11px] font-bold rounded-lg disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {createFolder.isPending ? t('assetsLib.creating') : t('assetsLib.create')}
          </button>
          <button onClick={() => { setShowNewFolder(false); setNewFolderName(''); }} aria-label={t('assetsLib.cancelNewFolder')} className="p-1 text-slate-400 hover:text-slate-600"><X className="w-4 h-4" /></button>
        </div>
      )}

      {/* ── Selection bar (§13) — contextual, never in the header ────── */}
      {deletingCount > 0 && <p role="status" className="rounded-xl border border-indigo-200 bg-indigo-50 p-3 text-sm text-indigo-800">{t('assetsLib.deletingFiles', { count: deletingCount })}</p>}

      {isMobile && (
        <AssetSelectionDock
          count={selectedIds.length}
          selectAllCount={selectAllOffer}
          selectingAll={selectingAll}
                  selectAllDisabled={deletingCount > 0}
          onSelectAll={() => void selectAllFiles()}
          disabled={isViewer}
          disabledReason={readOnlyReason}
          deleteDisabled={!canDelete || deletingCount > 0}
          deleteDisabledReason={deleteDeniedReason}
          onCreatePlaylist={() => startPlaylistFrom(selectedIds)}
          onMoveToFolder={() => setShowFolderPicker('bulk-move')}
          downloadPending={downloadPending}
          onDownload={downloadSelectedAssets}
          onDelete={handleBulkDelete}
          onClear={clearSelection}
        />
      )}


      {/* ── Folders (§9) ────────────────────────────────────────────── */}
      {showFolderSection && (
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-800 flex items-center gap-2">
              {t('assetsLib.folders')} <span className="text-slate-400 font-semibold">{currentFolderChildren.length}</span>
            </h2>
            <select
              value={folderOrder}
              onChange={(e) => setFolderOrder(e.target.value as FolderOrder)}
              aria-label={t('assetsLibV2.folderOrder')}
              data-testid="folder-order"
              className="ml-auto mr-3 h-11 sm:h-auto bg-transparent border-0 py-1 pr-1 text-xs font-semibold text-slate-700 outline-none cursor-pointer focus-visible:ring-2 focus-visible:ring-indigo-500 rounded"
            >
              {FOLDER_ORDERS.map((k) => (
                <option key={k} value={k}>{t(`assetsLibV2.folderOrder${k.charAt(0).toUpperCase() + k.slice(1)}` as never)}</option>
              ))}
            </select>
            {currentFolderChildren.length > FOLDERS_PREVIEW_LIMIT && (
              <button
                onClick={() => setShowAllFolders(v => !v)}
                aria-expanded={showAllFolders}
                className="min-h-11 sm:min-h-0 px-2 -mr-2 text-xs font-bold text-indigo-700 hover:text-indigo-900 flex items-center gap-1"
              >
                {showAllFolders ? t('assetsLib.showFewerFolders') : t('assetsLib.viewAllFolders')}
                <ChevronRight className="w-3 h-3" aria-hidden />
              </button>
            )}
          </div>
          <ul
            /* One column on a phone: a folder card carries a name, a count
               and a timestamp, and squeezing two of those into 165px turned
               every name into "Cam…". Breakpoints stay in the arbitrary
               bucket so they sort by width — mixing them with md:/lg: puts
               the named variant LAST in the sheet and it wins at every
               size (caught in the 1440px verification run). */
            className={`grid grid-cols-1 min-[560px]:grid-cols-2 min-[768px]:grid-cols-3 min-[1200px]:grid-cols-4 min-[1440px]:grid-cols-5 gap-3 list-none p-0 m-0 ${
              showAllFolders && currentFolderChildren.length > FOLDERS_PREVIEW_LIMIT
                ? 'max-h-[420px] overflow-y-auto pr-1'
                : ''
            }`}
          >
            {visibleFolders.map((f: any) => {
              const updated = fmtRelative(f.updatedAt, dateLocale, t('assetsLib.justNow'));
              return (
                // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
                <li
                  key={f.id}
                  className="group bg-white rounded-xl border border-slate-200 hover:border-indigo-300 hover:shadow-sm transition-all relative"
                  onDragOver={e => { e.preventDefault(); e.currentTarget.classList.add('ring-2', 'ring-indigo-400'); }}
                  onDragLeave={e => { e.currentTarget.classList.remove('ring-2', 'ring-indigo-400'); }}
                  onDrop={e => {
                    e.preventDefault();
                    e.stopPropagation();
                    e.currentTarget.classList.remove('ring-2', 'ring-indigo-400');
                    const assetId = e.dataTransfer.getData('assetId');
                    if (assetId) handleMoveAssetToFolder(assetId, f.id);
                  }}
                >
                  <div className="flex items-center gap-2.5 px-3 py-2.5">
                    <button
                      className="flex items-center gap-2.5 flex-1 min-w-0 text-left"
                      onClick={() => setCurrentFolderId(f.id)}
                      aria-label={t('assetsLib.openFolder', { name: f.name })}
                    >
                      <FolderOpen className="w-7 h-7 text-amber-400 shrink-0" aria-hidden />
                      <span className="flex-1 min-w-0 block">
                        {renamingFolder === f.id ? (
                          <input
                            value={renameValue}
                            onChange={e => setRenameValue(e.target.value)}
                            onBlur={() => handleRenameFolder(f.id)}
                            aria-label={t('assetsLib.renameFolder', { name: f.name })}
                            onKeyDown={e => { if (e.key === 'Enter') handleRenameFolder(f.id); if (e.key === 'Escape') setRenamingFolder(null); }}
                            className="w-full px-1 py-0.5 text-xs font-semibold bg-indigo-50 border border-indigo-300 rounded outline-none"
                            onClick={e => e.stopPropagation()}
                          />
                        ) : (
                          <span className="block text-[13px] font-semibold text-slate-800 truncate">{f.name}</span>
                        )}
                        <span className="block text-[11px] text-slate-500 mt-0.5">
                          {t('assetsLib.filesCount', { count: f._count?.assets ?? 0 })}{f._count?.children ? ` · ${t('assetsLib.foldersCount', { count: f._count.children })}` : ''}
                        </span>
                        {updated && <span className="block text-[11px] text-slate-400">{t('assetsLib.updatedAgo', { ago: updated })}</span>}
                      </span>
                    </button>
                    {/* Folder context menu */}
                    <div className="relative">
                      <button
                        onClick={e => { e.stopPropagation(); setFolderMenuOpen(folderMenuOpen === f.id ? null : f.id); }}
                        aria-haspopup="menu"
                        aria-expanded={folderMenuOpen === f.id}
                        aria-label={t('assetsLib.folderActions', { name: f.name })}
                        /* 44px tap target on touch (§19), compact once a
                           pointer is available. */
                        className="w-11 h-11 sm:w-7 sm:h-7 flex items-center justify-center rounded-md opacity-100 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100 [@media(hover:hover)]:group-focus-within:opacity-100 hover:bg-slate-100 text-slate-500 hover:text-slate-800 transition-all"
                      >
                        <MoreVertical className="w-3.5 h-3.5" />
                      </button>
                      {folderMenuOpen === f.id && (
                        <div role="menu" tabIndex={-1} aria-label={t('assetsLib.folderActions', { name: f.name })} className="absolute right-0 top-7 z-20 bg-white border border-slate-200 rounded-lg shadow-lg py-1 min-w-[140px]" onClick={e => e.stopPropagation()} onKeyDown={e => e.stopPropagation()}>
                          <button
                            role="menuitem"
                            onClick={() => { setRenamingFolder(f.id); setRenameValue(f.name); setFolderMenuOpen(null); }}
                            disabled={isViewer}
                            title={isViewer ? readOnlyReason : undefined}
                            className="w-full px-3 py-1.5 min-h-11 sm:min-h-0 text-left text-xs text-slate-700 hover:bg-slate-50 flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
                          >
                            <Pencil className="w-3 h-3" /> {t('assetsLib.rename')}
                          </button>
                          <button
                            role="menuitem"
                            onClick={() => { handleDeleteFolder(f.id); setFolderMenuOpen(null); }}
                            disabled={!canDelete}
                            title={!canDelete ? deleteDeniedReason : undefined}
                            className="w-full px-3 py-1.5 min-h-11 sm:min-h-0 text-left text-xs text-rose-700 hover:bg-rose-50 flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
                          >
                            <Trash2 className="w-3 h-3" /> {t('assetsLib.deleteFolder')}
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {/* ── Files (§10) ─────────────────────────────────────────────── */}
      {!isLoading && !isError && (
        <div className="flex items-center gap-2">
          {/* Tiles: the one select-all box sits at the START of this line, at the
              same x as the list view's header box (table card border 1 px + header
              cell padding 12 px), so switching views never moves it. The list view
              carries it in its table header instead. A SIBLING of the heading, not
              inside it, so the heading's own name stays "Recent files 36". */}
          {viewMode === 'grid' && filtered.length > 0 && (
            <span className="block -my-0.5 ml-[13px]">
              <SelectionCheckbox
                compact
                checked={shownState === 'all'}
                indeterminate={shownState === 'some'}
                label={t('assetsLib.selectAllShown')}
                title={shownTitle}
                onChange={toggleShown}
                disabled={selectingAll || deletingCount > 0}
                testId="select-shown"
              />
            </span>
          )}
          <h2 className="text-sm font-bold text-slate-800 flex items-center gap-2">
            {filesHeading} <span className="text-slate-400 font-semibold">{filesHeadingCount}</span>
          </h2>
        </div>
      )}

      {isLoading ? (
        // §20 — thumbnail-card skeletons matching the final grid, not a
        // page-swallowing spinner.
        <ul className="grid grid-cols-2 min-[768px]:grid-cols-3 min-[1200px]:grid-cols-4 min-[1440px]:grid-cols-5 gap-4 list-none p-0 m-0" aria-busy="true" aria-label={t('assetsLib.loadingAria')}>
          {Array.from({ length: 10 }).map((_, i) => (
            <li key={i} className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
              <div className="aspect-square bg-slate-100 animate-pulse motion-reduce:animate-none" />
              <div className="p-3 space-y-2">
                <div className="h-2.5 w-3/4 rounded bg-slate-100 animate-pulse motion-reduce:animate-none" />
                <div className="h-2 w-1/2 rounded bg-slate-100 animate-pulse motion-reduce:animate-none" />
              </div>
            </li>
          ))}
        </ul>
      ) : isError ? (
        /* Load error — show the failure instead of falling through to
           the "Empty library" state, which would make an outage look
           like a tenant with no assets. */
        <div className="text-center py-16 bg-white rounded-2xl border border-slate-200">
          <AlertCircle className="w-10 h-10 text-rose-500 mx-auto mb-3" aria-hidden />
          <p className="text-sm font-bold text-slate-800">{t('assetsLib.loadErrorTitle')}</p>
          <p className="text-xs text-slate-600 mt-1">{t('assetsLib.loadErrorBody')}</p>
          <button
            onClick={() => refetch()}
            className="mt-4 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold inline-flex items-center gap-1.5"
          >
            <RefreshCw className="w-4 h-4" /> {t('assetsLib.retry')}
          </button>
        </div>
      ) : filtered.length === 0 ? (
        <EmptyState
          searching={!!search}
          filtered={filter !== 'all' || orientation !== 'all'}
          inFolder={!!currentFolderId}
          allLoaded={allLoaded}
          loadedCount={assets.length}
          onUpload={openUploadPicker}
          onAddUrl={() => setShowUrlForm(true)}
          onClearFilters={() => { setSearch(''); setFilter('all'); setOrientation('all'); }}
          onLoadMore={() => setWindowSize((w) => w + FULL_SCAN_TAKE)}
          disabled={isViewer}
        />
      ) : viewMode === 'grid' ? (
        // 2026-07-09 — UNIFORM grid with SQUARE, object-contain tiles.
        // v1 (16:9 + object-cover) zoom-cropped portrait signage into
        // unrecognizable bands; v2 (masonry, native-aspect tiles) fixed the
        // crop but read as chaos — operator: "the images are all over the
        // place based on different resolutions". v3: tidy uniform rows,
        // square media boxes, whole image contained (no crop, no zoom) on
        // a soft neutral backdrop. Orderly AND recognizable.
        <ul data-testid="files-grid" className="grid grid-cols-2 min-[768px]:grid-cols-3 min-[1200px]:grid-cols-4 min-[1440px]:grid-cols-5 gap-4 list-none p-0 m-0">
          {filtered.map((a: any) => {
            const thumb = thumbUrl(a);
            const name = assetName(a);
            const isSelected = selectedSet.has(a.id);
            const status = statusBadge(a);
            return (
              // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
              <li
                key={a.id}
                draggable={!isViewer}
                onDragStart={e => { if (isViewer) { e.preventDefault(); return; } e.dataTransfer.setData('assetId', a.id); e.dataTransfer.effectAllowed = 'move'; }}
                className={`bg-white rounded-2xl overflow-hidden group transition-all relative border ${
                  isSelected ? SELECTED_TILE_CLASS : 'border-slate-200 hover:border-slate-300 hover:shadow-md'
                }`}
              >
                {/* The tile's own box — the shared one (Playlists uses the same).
                    Hover or keyboard focus reveals it on a device that can hover;
                    a phone has no hover, so there it is always drawn (2026-05-29,
                    mobile P1); and once ANYTHING is selected every tile shows its
                    box, so the next pick is a single tap (2026-10-04). */}
                <SelectionTileCheckbox
                  checked={isSelected}
                  anySelected={anySelected}
                  label={t('selection.selectItem', { name })}
                  onChange={() => toggleAsset(a.id)}
                />

                {/* §11/§25 — no permanent destructive control on the card.
                    Everything management-shaped lives behind this menu. */}
                <div className="absolute top-2 right-2 z-20">
                  <AssetActionsMenu
                    assetName={name}
                    actions={menuActionsFor(a)}
                    className="bg-white/90 rounded-md shadow-sm [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100 [@media(hover:hover)]:group-focus-within:opacity-100 [&:has([aria-expanded=true])]:opacity-100"
                  />
                </div>

                <button
                  onClick={(e) => openDetail(a, e.currentTarget)}
                  aria-label={t('assetsLib.viewDetails', { name })}
                  className="w-full text-left cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-indigo-500"
                >
                  {/* Square media box + object-contain: every image shows in
                      full (portrait, landscape, banner) inside a tidy uniform
                      tile — no zoom-crop, no ragged masonry. */}
                  <span className="aspect-square bg-slate-100 flex items-center justify-center relative overflow-hidden">
                    {thumb && isVideo(a) ? (
                      // 2026-06-16 — show a real first-frame POSTER on load
                      // (operator: "videos dont have previews"). preload
                      // "metadata" + a #t=0.1 media fragment paints the first
                      // frame with a SMALL fetch, not the whole file.
                      <video
                        src={`${thumb}#t=0.1`}
                        muted
                        playsInline
                        preload="metadata"
                        className="w-full h-full object-contain"
                        onMouseEnter={(e) => { try { e.currentTarget.play(); } catch { /* ignore */ } }}
                        onMouseLeave={(e) => { try { e.currentTarget.pause(); e.currentTarget.currentTime = 0.1; } catch {} }}
                      />
                    ) : a.mimeType === 'text/html' && a.fileUrl ? (
                      <WebsitePreviewThumb url={a.fileUrl} name={name} className="w-full h-full" />
                    ) : thumb ? (
                      // A failed load retries a few times and then falls back
                      // to the type icon, and a NEW url is a fresh attempt —
                      // it used to hide the node for good, so a tile that
                      // first saw a pre-optimization URL mid-upload stayed
                      // blank until a remount (2026-12-11, AssetThumbImage).
                      <AssetThumbImage
                        src={thumb}
                        loading="lazy"
                        className="w-full h-full object-contain"
                        fallback={typeIcon(a.mimeType, 'w-8 h-8')}
                      />
                    ) : isPdf(a) ? (
                      // PDF tile: a real first-page preview, mounted once the
                      // tile nears the viewport, with Chrome's PDFium toolbar
                      // masked out (the operator wanted the preview AND no
                      // viewer chrome — see PdfHoverThumb's own history).
                      <PdfHoverThumb fileUrl={a.fileUrl} title={name} />
                    ) : (
                      typeIcon(a.mimeType, 'w-8 h-8')
                    )}
                    {/* No type chip on the stage: the metadata line directly
                        below already says "JPG · 1920 × 1080", and §11 reserves
                        tile overlays for states that change what the operator
                        can do. (List view keeps a Type column.) */}
                    {isVideo(a) && (
                      <span className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-slate-900/55 flex items-center justify-center" aria-hidden>
                        <Video className="w-4 h-4 text-white" />
                      </span>
                    )}
                    {/* Encode grade (2026-09-24) — the one overlay that DOES
                        change what the operator should do: a video that may
                        stutter on the wall gets a small mark before it is
                        scheduled anywhere (bottom-left: the checkbox owns the
                        top-left, the menu the top-right). Hover for the
                        reasons; the tile's own click opens the card. Green
                        and unknown stay quiet. */}
                    <AssetEncodeBadge asset={a} variant="onImage" className="absolute bottom-1.5 left-1.5" />
                    {status && (
                      <span className={`absolute bottom-1.5 right-1.5 text-[9px] font-black px-1.5 py-0.5 rounded ${status.className}`}>
                        {t(status.label)}
                      </span>
                    )}
                  </span>
                  <span className="block p-3">
                    <span className="block text-[13px] font-semibold text-slate-800 truncate" title={name}>{name}</span>
                    <span className="block text-[11px] text-slate-500 mt-0.5">{metaLine(a)}</span>
                    <span className="block text-[11px] text-slate-500">{fmtSize(a.fileSize)}</span>
                    {isVideo(a) && (
                      <span className="block">
                        {/* 2026-10-05 — `screen`: converting / can't play on screens (the manifest gate's verdict). */}
                        <VideoOptimizationNote
                          optimization={optimizationOf(a, liveOptimization)}
                          screen={screenReadinessOf(a, optimizationOf(a, liveOptimization))}
                          variant="card"
                          fmtSize={fmtSize}
                        />
                      </span>
                    )}
                    {/* 2026-10-05 — a PDF reaches screens as its pages: say where that stands. */}
                    <span className="block">
                      <PdfPagesNote asset={a} variant="card" />
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        // ── List view (§12) ────────────────────────────────────────
        <div className="bg-white rounded-2xl border border-slate-200 overflow-x-auto">
          <table className="w-full min-w-[720px] text-left border-collapse">
            <caption className="sr-only">{t('assetsLib.tableCaption')}</caption>
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70">
                {/* The select-all box — the Playlists table's header box, in this
                    table's first column. Tri-state over the rows shown. */}
                <th scope="col" className="w-10 px-3 py-2">
                  <span className="block -my-1">
                    <SelectionCheckbox
                      compact
                      checked={shownState === 'all'}
                      indeterminate={shownState === 'some'}
                      label={t('assetsLib.selectAllShown')}
                      title={shownTitle}
                      onChange={toggleShown}
                      disabled={selectingAll || deletingCount > 0}
                      testId="select-shown"
                    />
                  </span>
                </th>
                <th scope="col" className="px-3 py-2 text-[10px] font-bold uppercase tracking-wider text-slate-500">{t('assetsLib.colFile')}</th>
                <th scope="col" className="px-3 py-2 text-[10px] font-bold uppercase tracking-wider text-slate-500">{t('assetsLib.colType')}</th>
                <th scope="col" className="hidden lg:table-cell px-3 py-2 text-[10px] font-bold uppercase tracking-wider text-slate-500">{t('assetsLib.colFolder')}</th>
                <th scope="col" className="px-3 py-2 text-[10px] font-bold uppercase tracking-wider text-slate-500">{t('assetsLib.colSize')}</th>
                <th scope="col" className="hidden md:table-cell px-3 py-2 text-[10px] font-bold uppercase tracking-wider text-slate-500">{t('assetsLib.colUploaded')}</th>
                <th scope="col" className="hidden xl:table-cell px-3 py-2 text-[10px] font-bold uppercase tracking-wider text-slate-500">{t('assetsLib.colUploader')}</th>
                <th scope="col" className="w-12 px-3 py-2"><span className="sr-only">{t('assetsLib.colActions')}</span></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.map((a: any) => {
                const thumb = thumbUrl(a);
                const name = assetName(a);
                const isSelected = selectedSet.has(a.id);
                const status = statusBadge(a);
                return (
                  <tr
                    key={a.id}
                    draggable={!isViewer}
                    onDragStart={e => { if (isViewer) { e.preventDefault(); return; } e.dataTransfer.setData('assetId', a.id); e.dataTransfer.effectAllowed = 'move'; }}
                    className={`group ${isSelected ? 'bg-indigo-50/60' : 'hover:bg-slate-50'}`}
                  >
                    <td className="px-3 py-2">
                      <SelectionCheckbox
                        compact
                        checked={isSelected}
                        label={t('selection.selectItem', { name })}
                        onChange={() => toggleAsset(a.id)}
                      />
                    </td>
                    <td className="px-3 py-2 max-w-[340px]">
                      <button
                        onClick={(e) => openDetail(a, e.currentTarget)}
                        aria-label={t('assetsLib.viewDetails', { name })}
                        className="flex items-center gap-3 w-full min-w-0 text-left"
                      >
                        <span className="w-11 h-11 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-center overflow-hidden shrink-0">
                          {thumb && isVideo(a) ? (
                            <video src={`${thumb}#t=0.1`} muted playsInline preload="metadata" className="w-full h-full object-cover" />
                          ) : a.mimeType === 'text/html' && a.fileUrl ? (
                            <WebsitePreviewThumb url={a.fileUrl} name={name} className="w-full h-full" />
                          ) : thumb ? (
                            <AssetThumbImage src={thumb} className="w-full h-full object-cover" fallback={typeIcon(a.mimeType)} />
                          ) : typeIcon(a.mimeType)}
                        </span>
                        <span className="min-w-0">
                          <span className="block text-xs font-semibold text-slate-800 truncate" title={name}>{name}</span>
                          {status && <span className={`inline-block mt-0.5 text-[9px] font-black px-1.5 py-0.5 rounded ${status.className}`}>{t(status.label)}</span>}
                          <AssetEncodeBadge asset={a} className="mt-0.5 ml-1" />
                        </span>
                      </button>
                    </td>
                    <td className="px-3 py-2">{typeBadge(a.mimeType)}</td>
                    <td className="hidden lg:table-cell px-3 py-2 text-[11px] text-slate-600 truncate max-w-[160px]">
                      {a.folder?.name || (a.folderId ? folderNameById.get(a.folderId) : null) || t('assetsLib.allFiles')}
                    </td>
                    <td className="px-3 py-2 text-[11px] text-slate-600 whitespace-nowrap">
                      {fmtSize(a.fileSize)}
                      {isVideo(a) && (
                        <span className="block">
                          <VideoOptimizationNote
                            optimization={optimizationOf(a, liveOptimization)}
                            screen={screenReadinessOf(a, optimizationOf(a, liveOptimization))}
                            variant="row"
                            fmtSize={fmtSize}
                          />
                        </span>
                      )}
                      <span className="block">
                        <PdfPagesNote asset={a} variant="row" />
                      </span>
                    </td>
                    <td className="hidden md:table-cell px-3 py-2 text-[11px] text-slate-600 whitespace-nowrap">{fmtRelative(a.createdAt, dateLocale, t('assetsLib.justNow')) || '—'}</td>
                    <td className="hidden xl:table-cell px-3 py-2 text-[11px] text-slate-600 truncate max-w-[180px]">{a.uploadedBy?.email || '—'}</td>
                    <td className="px-3 py-2">
                      <AssetActionsMenu assetName={name} actions={menuActionsFor(a)} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* ── Progressive-loading footer (§17) ─────────────────────────── */}
      {!isLoading && !isError && filtered.length > 0 && (
        <LibraryFooter
          loaded={assets.length}
          total={page.total}
          visible={filtered.length}
          narrowed={narrowed}
          allLoaded={allLoaded}
          busy={isFetching}
          onLoadMore={() => setWindowSize((w) => w + FULL_SCAN_TAKE)}
        />
      )}

      {/* ── Asset detail (§15) ──────────────────────────────────────── */}
      {selectedAsset && (
        <div className="fixed top-0 right-0 bottom-0 left-0 z-50 flex">
          {/* Solid scrim — §15 explicitly prefers this over backdrop-blur:
              cheaper to paint and just as legible. */}
          <button aria-label={t('assetsLib.closeDetail')} className="absolute top-0 right-0 bottom-0 left-0 bg-slate-900/60 cursor-default" onClick={closeDetail} />
          {/* 2026-07-09 — centered two-column detail modal (operator:
              "center the preview, enlarge it a little and use some of the
              extra wasted space"). Preview owns the full-height left stage;
              metadata is a fixed column on the right. On phones it stacks. */}
          <div
            ref={detailRef}
            role="dialog"
            aria-modal="true"
            aria-label={t('assetsLib.detailsAria', { name: assetName(selectedAsset) })}
            className="m-auto w-full h-full md:h-[86vh] md:max-w-[1060px] bg-white shadow-2xl relative z-10 flex flex-col md:flex-row overflow-hidden md:rounded-2xl"
          >
            {/* Preview stage */}
            <div className="h-[45vh] shrink-0 md:h-auto md:flex-1 bg-slate-900 flex items-center justify-center relative overflow-hidden">
              {selectedAsset.mimeType?.startsWith('image/') ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={absoluteUrl(selectedAsset)} alt={selectedAsset.altText || ''} className="max-w-full max-h-full object-contain" />
              ) : selectedAsset.mimeType?.startsWith('video/') ? (
                <video src={absoluteUrl(selectedLive)} controls autoPlay className="max-w-full max-h-full" />
              ) : selectedAsset.mimeType?.startsWith('audio/') ? (
                <div className="text-center px-8 w-full">
                  {typeIcon(selectedAsset.mimeType, 'w-12 h-12 mx-auto mb-4')}
                  <audio src={absoluteUrl(selectedAsset)} controls autoPlay className="w-full" />
                </div>
              ) : selectedAsset.mimeType === 'text/html' ? (
                // Lane-1 P1: sandbox uploaded HTML assets. Any CONTRIBUTOR
                // can upload text/html; without sandbox the page runs same-
                // origin and can read the operator's session storage /
                // cookies. `allow-scripts` keeps interactive previews; no
                // `allow-same-origin` blocks document.cookie / localStorage.
                <iframe
                  src={selectedAsset.fileUrl}
                  title={t('assetsLib.previewOf', { name: assetName(selectedAsset) })}
                  sandbox="allow-scripts"
                  className="w-full h-full border-0 bg-white"
                />
              ) : isPdf(selectedAsset) ? (
                // The detail stage is the one place a PDF gets room to be
                // read, so mount the document itself (the GRID tile stays
                // hover-only — see PdfHoverThumb).
                <iframe
                  src={`${absoluteUrl(selectedAsset)}#view=Fit&navpanes=0`}
                  title={t('assetsLib.previewOf', { name: assetName(selectedAsset) })}
                  className="w-full h-full border-0 bg-white"
                />
              ) : (
                <div className="text-center text-white">{typeIcon(selectedAsset.mimeType, 'w-16 h-16 mx-auto')}<p className="mt-3 text-xs opacity-70">{t('assetsLib.previewNotAvailable')}</p></div>
              )}
            </div>

            <button
              onClick={closeDetail}
              aria-label={t('assetsLib.close')}
              data-detail-initial-focus
              className="absolute top-3 right-3 z-20 w-11 h-11 sm:w-9 sm:h-9 bg-slate-900/60 hover:bg-slate-900/80 rounded-full flex items-center justify-center text-white transition-colors"
            >
              <X className="w-4 h-4" />
            </button>

            {/* Metadata column — order per §15 */}
            <div className="flex-1 md:flex-none md:w-[400px] md:border-l md:border-slate-200 overflow-y-auto p-6 space-y-5">
              <div>
                <h2 className="text-base font-bold text-slate-900 break-all">{assetName(selectedAsset)}</h2>
                <p className="text-xs text-slate-500 mt-1">{t('assetsLib.uploadedAt', { date: fmtDate(selectedAsset.createdAt, dateLocale) })}</p>
              </div>

              {/* 3. Usage and impact — before any destructive control. */}
              <AssetUsageSection
                usage={usageQuery.data as AssetUsage | undefined}
                isLoading={usageQuery.isLoading}
                isError={usageQuery.isError}
                onRetry={() => void usageQuery.refetch()}
              />

              {/* 4. Type / size / dimensions */}
              <div className="grid grid-cols-2 gap-3">
                <div className="bg-slate-50 rounded-lg p-3">
                  <div className="flex items-center gap-1.5 mb-1">
                    <Info className="w-3 h-3 text-slate-400" aria-hidden />
                    <span className="text-[10px] font-bold text-slate-500 uppercase">{t('assetsLib.labelType')}</span>
                  </div>
                  <p className="text-xs font-semibold text-slate-800">{selectedAsset.mimeType}</p>
                </div>
                <div className="bg-slate-50 rounded-lg p-3">
                  <div className="flex items-center gap-1.5 mb-1">
                    <HardDrive className="w-3 h-3 text-slate-400" aria-hidden />
                    <span className="text-[10px] font-bold text-slate-500 uppercase">{t('assetsLib.labelSize')}</span>
                  </div>
                  <p className="text-xs font-semibold text-slate-800">{fmtSize(selectedLive.fileSize)}</p>
                </div>
                <div className="bg-slate-50 rounded-lg p-3">
                  <div className="flex items-center gap-1.5 mb-1">
                    <Maximize2 className="w-3 h-3 text-slate-400" aria-hidden />
                    <span className="text-[10px] font-bold text-slate-500 uppercase">{t('assetsLib.labelResolution')}</span>
                  </div>
                  {/* §20 — unknown metadata is an em dash, never a fabricated size.
                      A video that was probed also shows its duration beside the size. */}
                  <p className="text-xs font-semibold text-slate-800">
                    {selectedDims
                      ? `${selectedDims.w} × ${selectedDims.h} px${selectedDurationMs ? ` · ${fmtDuration(selectedDurationMs)}` : ''}`
                      : '—'}
                  </p>
                </div>
                <div className="bg-slate-50 rounded-lg p-3">
                  <div className="flex items-center gap-1.5 mb-1">
                    <Clock className="w-3 h-3 text-slate-400" aria-hidden />
                    <span className="text-[10px] font-bold text-slate-500 uppercase">{t('assetsLib.labelUploaded')}</span>
                  </div>
                  <p className="text-xs font-semibold text-slate-800">{fmtDate(selectedAsset.createdAt, dateLocale)}</p>
                </div>
              </div>

              {/* 4b. Playback on screens (2026-09-24) — the encode grade for a
                  video: will this file play smoothly on signage hardware, and
                  if not, exactly why and what export settings fix it. After a
                  signage transcode swap the API re-probes the NEW file, so this
                  card and the "Screen version" row below describe the same bytes. */}
              <VideoEncodeCard
                asset={selectedLive}
                checking={checkPlayback.isPending && checkPlayback.variables === selectedAsset.id}
                onCheck={() => {
                  checkPlayback.mutate(selectedAsset.id, {
                    onSuccess: (data) => { if (data?.asset?.id === selectedAsset.id) setSelectedAsset((cur: { id?: string } | null) => (cur?.id === data.asset.id ? { ...cur, ...data.asset } : cur)); },
                    onError: (e: Error & { body?: { message?: string } }) => toast.error(e?.body?.message || e?.message || t('assetsLib.encode.checkFailed')),
                  });
                }}
              />

              {/* 4c. The signage transcode (2026-09-23) — what screens actually download.
                  2026-10-05: also whenever the screen-ready verdict has something
                  to say (converting / could not be converted / converted from …),
                  job row or not — it is what decides whether screens get the file. */}
              {isVideo(selectedAsset) && (optimizationOf(selectedLive, liveOptimization) || (selectedLive?.processingMeta as { renditions?: { '1080p'?: unknown } } | null)?.renditions?.['1080p'] || screenReadinessOf(selectedLive, optimizationOf(selectedLive, liveOptimization))) && (
                <div className="bg-slate-50 rounded-lg p-3" data-testid="asset-screen-version">
                  <div className="flex items-center gap-1.5 mb-1">
                    <Video className="w-3 h-3 text-slate-400" aria-hidden />
                    <span className="text-[10px] font-bold text-slate-500 uppercase">{t('assetsLib.labelScreenVersion')}</span>
                  </div>
                  <VideoOptimizationNote
                    optimization={optimizationOf(selectedLive, liveOptimization)}
                    rendition={(selectedLive?.processingMeta as { renditions?: { '1080p'?: { url?: string; sha256?: string; width?: number; height?: number; size?: number } } } | null)?.renditions?.['1080p']}
                    screen={screenReadinessOf(selectedLive, optimizationOf(selectedLive, liveOptimization))}
                    variant="detail"
                    fmtSize={fmtSize}
                  />
                </div>
              )}

              {/* 4d. A PDF's pages (2026-10-05) — what screens are handed instead of the PDF. */}
              {selectedLive?.processingMeta?.pdfPages && (
                <div className="bg-slate-50 rounded-lg p-3" data-testid="asset-pdf-pages">
                  <div className="flex items-center gap-1.5 mb-1">
                    <FileText className="w-3 h-3 text-slate-400" aria-hidden />
                    <span className="text-[10px] font-bold text-slate-500 uppercase">{t('assetsLib.labelScreenVersion')}</span>
                  </div>
                  <PdfPagesNote asset={selectedLive} variant="detail" />
                </div>
              )}

              {/* 5. Folder + uploader */}
              <div className="flex items-center justify-between bg-slate-50 rounded-lg p-3">
                <span className="text-[10px] font-bold text-slate-500 uppercase">{t('assetsLib.labelFolder')}</span>
                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold text-slate-700 flex items-center gap-1">
                    <Folder className="w-3 h-3 text-amber-400" aria-hidden />
                    {selectedAsset.folder?.name || (selectedAsset.folderId ? folderNameById.get(selectedAsset.folderId) : null) || t('assetsLib.allFiles')}
                  </span>
                  <button
                    onClick={() => { setMoveTargetId(selectedAsset.id); setShowFolderPicker('single-move'); }}
                    disabled={isViewer}
                    title={isViewer ? readOnlyReason : undefined}
                    className="min-h-11 min-w-11 sm:min-h-0 sm:min-w-0 px-3 sm:px-0 text-[10px] text-indigo-700 hover:text-indigo-900 font-bold disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {t('assetsLib.move')}
                  </button>
                </div>
              </div>

              <div className="flex items-center gap-3 bg-slate-50 rounded-lg p-3">
                <div className="w-8 h-8 rounded-lg bg-indigo-600 flex items-center justify-center text-white text-[10px] font-bold" aria-hidden>
                  {selectedAsset.uploadedBy?.email?.substring(0, 2).toUpperCase() || '??'}
                </div>
                <div>
                  <p className="text-xs font-semibold text-slate-800">{selectedAsset.uploadedBy?.email || t('assetsLib.system')}</p>
                  <p className="text-[10px] text-slate-500">{t('assetsLib.labelUploader')}</p>
                </div>
              </div>

              {/* 6. Status */}
              <div className="flex items-center justify-between bg-slate-50 rounded-lg p-3">
                <span className="text-[10px] font-bold text-slate-500 uppercase">{t('assetsLib.labelStatus')}</span>
                <span className={`text-[10px] font-black px-2 py-0.5 rounded-full ${
                  selectedLive.status === 'PENDING_APPROVAL'
                    ? 'bg-amber-100 text-amber-900'
                    : selectedLive.status === 'ARCHIVED'
                    ? 'bg-slate-200 text-slate-700'
                    : 'bg-emerald-100 text-emerald-800'
                }`}>
                  {t(selectedLive.status === 'PUBLISHED' ? 'assetsLib.statusReady' : selectedLive.status === 'PENDING_APPROVAL' ? 'assetsLib.statusPending' : selectedLive.status === 'ARCHIVED' ? 'assetsLib.statusArchived' : 'assetsLib.statusUnavailable')}
                </span>
              </div>

              {/* 7. Alt text — Audit P1-2 (2026-05-28). Only for image assets.
                  Auto-populated by AI at upload time; operator can edit or
                  regenerate from here. Screen readers read this when the image
                  is rendered; also indexed by the library search. */}
              {(selectedAsset.mimeType || '').startsWith('image/') && (
                <div className="bg-slate-50 rounded-lg p-3 space-y-2">
                  <div className="flex items-center justify-between">
                    <label htmlFor="asset-alt-text" className="text-[10px] font-bold text-slate-500 uppercase">{t('assetsLib.altText')}</label>
                    <span className={`text-[10px] font-bold ${altTextDraft.length > 125 ? 'text-amber-700' : 'text-slate-500'}`}>
                      {altTextDraft.length}/160
                    </span>
                  </div>
                  <textarea
                    id="asset-alt-text"
                    value={altTextDraft}
                    onChange={(e) => {
                      const v = e.target.value.slice(0, 160);
                      setAltTextDraft(v);
                      setAltTextDirty(v !== (selectedAsset.altText ?? ''));
                    }}
                    placeholder={selectedAsset.altText === null || selectedAsset.altText === undefined ? t('assetsLib.altPlaceholder') : ''}
                    disabled={isViewer}
                    rows={2}
                    maxLength={160}
                    className="w-full text-xs px-2 py-1.5 bg-white border border-slate-300 rounded text-slate-800 placeholder-slate-500 focus:outline-none focus:ring-1 focus:ring-indigo-500 focus:border-indigo-500 disabled:opacity-50 disabled:cursor-not-allowed resize-none"
                  />
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          const result = await generateAltText.mutateAsync(selectedAsset.id);
                          setAltTextDraft(result.altText);
                          setAltTextDirty(false);
                          setSelectedAsset({ ...selectedAsset, altText: result.altText });
                        } catch (e: any) {
                          // Surface structured errors clearly so the operator
                          // knows whether to add credit or configure an AI key.
                          const code = e?.code;
                          if (code === 'AI_QUOTA_EXHAUSTED') {
                            await appAlert({
                              title: t('assetsLib.aiQuotaExhausted'),
                              message: e?.body?.message || e?.message || tx('addCreditToYourAiProvider'),
                              tone: 'warn',
                              confirmLabel: 'OK',
                            });
                          } else if (code === 'AI_ALT_TEXT_UNAVAILABLE') {
                            await appAlert({
                              title: t('assetsLib.aiNotConfigured'),
                              message: t('assetsLib.aiConfigureHint'),
                              tone: 'warn',
                              confirmLabel: 'OK',
                            });
                          } else if (code === 'ASSET_ALT_TEXT_GENERATION_FAILED') {
                            await appAlert({ title: t('assetsLib.altText'), message: t('directUpload.altTextFailed'), tone: 'warn', confirmLabel: 'OK' });
                          } else {
                            clog.error('upload', 'alt-text generate failed', { msg: e?.message });
                          }
                        }
                      }}
                      disabled={isViewer || generateAltText.isPending}
                      title={isViewer ? t('assetsLib.readOnlyViewer') : t('assetsLib.generateAltTitle')}
                      className="flex-1 px-2 py-1.5 min-h-11 sm:min-h-0 bg-indigo-50 hover:bg-indigo-100 text-indigo-800 text-[11px] font-bold rounded flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      {generateAltText.isPending ? (
                        <>
                          <Loader2 className="w-3 h-3 animate-spin motion-reduce:animate-none" />
                          {t('assetsLib.generating')}
                        </>
                      ) : (
                        <>
                          <Sparkles className="w-3 h-3" />
                          {selectedAsset.altText ? t('assetsLib.regenerate') : t('assetsLib.generateAlt')}
                        </>
                      )}
                    </button>
                    {altTextDirty && (
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            const next = altTextDraft.trim() === '' ? null : altTextDraft.trim();
                            await updateAltText.mutateAsync({ id: selectedAsset.id, altText: next });
                            setSelectedAsset({ ...selectedAsset, altText: next });
                            setAltTextDirty(false);
                          } catch (e: any) {
                            clog.error('upload', 'alt-text save failed', { msg: e?.message });
                          }
                        }}
                        disabled={isViewer || updateAltText.isPending}
                        className="px-3 py-1.5 min-h-11 sm:min-h-0 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-[11px] font-bold rounded transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        {t('assetsLib.save')}
                      </button>
                    )}
                  </div>
                  <p className="text-[10px] text-slate-500 leading-relaxed">
                    {t('assetsLib.altTextHint')}
                  </p>
                </div>
              )}

              {/* 7b. Web page refresh (2026-12-11). Only for web-URL assets:
                  how often screens reload the page while it stays on screen. */}
              {selectedAsset.mimeType === 'text/html' && (
                <div className="bg-slate-50 rounded-lg p-3 space-y-2">
                  <label htmlFor="asset-web-refresh" className="text-[10px] font-bold text-slate-500 uppercase">{t('assetsLib.webRefresh')}</label>
                  <select
                    id="asset-web-refresh"
                    value={selectedAsset.webRefreshMinutes ?? ''}
                    disabled={isViewer || updateWebRefresh.isPending}
                    title={isViewer ? readOnlyReason : undefined}
                    onChange={async (e) => {
                      const next = e.target.value === '' ? null : Number(e.target.value);
                      const prev = selectedAsset.webRefreshMinutes ?? null;
                      setSelectedAsset({ ...selectedAsset, webRefreshMinutes: next });
                      try {
                        await updateWebRefresh.mutateAsync({ id: selectedAsset.id, webRefreshMinutes: next });
                      } catch (err: any) {
                        setSelectedAsset((cur: any) => (cur?.id === selectedAsset.id ? { ...cur, webRefreshMinutes: prev } : cur));
                        clog.error('upload', 'web-refresh save failed', { msg: err?.message });
                        toast.error(t('assetsLib.webRefreshSaveFailed'));
                      }
                    }}
                    className="w-full px-2 py-2 h-11 sm:h-auto bg-white border border-slate-200 rounded-lg text-xs outline-none focus:ring-2 focus:ring-indigo-500 disabled:opacity-50"
                  >
                    {WEB_REFRESH_CHOICES.map(c => (
                      <option key={c.labelKey} value={c.minutes ?? ''}>{t(c.labelKey)}</option>
                    ))}
                  </select>
                  <p className="text-[10px] text-slate-500 leading-relaxed">{t('assetsLib.webRefreshHint')}</p>
                </div>
              )}

              {/* 8. Actions — safe row first, destructive separated (§15). */}
              <div className="space-y-2 pt-1">
                <div className="flex gap-2">
                  <button
                    onClick={() => downloadAsset(selectedAsset)}
                    className="flex-1 px-4 py-2.5 min-h-11 sm:min-h-0 bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold rounded-lg text-center flex items-center justify-center gap-1.5 transition-colors"
                  >
                    <Download className="w-3.5 h-3.5" /> {t('assetsLib.download')}
                  </button>
                  {isUrl(selectedAsset) ? (
                    <a
                      href={selectedAsset.fileUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex-1 px-4 py-2.5 min-h-11 sm:min-h-0 bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold rounded-lg text-center flex items-center justify-center gap-1.5 transition-colors"
                    >
                      <ExternalLink className="w-3.5 h-3.5" /> {t('assetsLib.openUrl')}
                    </a>
                  ) : (
                    <button
                      onClick={() => void copyAssetLink(selectedAsset)}
                      className="flex-1 px-4 py-2.5 min-h-11 sm:min-h-0 bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold rounded-lg text-center flex items-center justify-center gap-1.5 transition-colors"
                    >
                      <Link2 className="w-3.5 h-3.5" /> {t('assetsLib.copyLink')}
                    </button>
                  )}
                </div>
                <button
                  onClick={() => startPlaylistFrom([selectedAsset.id])}
                  disabled={isViewer}
                  title={isViewer ? readOnlyReason : undefined}
                  className="w-full px-4 py-2.5 min-h-11 sm:min-h-0 bg-indigo-50 hover:bg-indigo-100 text-indigo-800 text-xs font-bold rounded-lg flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <ListPlus className="w-3.5 h-3.5" /> {t('assetsLib.createPlaylist')}
                </button>
                <div className="pt-2 border-t border-slate-200">
                  <button
                    onClick={() => void requestDeleteAsset(selectedAsset)}
                    disabled={!canDelete}
                    title={!canDelete ? deleteDeniedReason : undefined}
                    className="w-full px-4 py-2.5 min-h-11 sm:min-h-0 bg-white border border-rose-200 hover:bg-rose-50 text-rose-700 text-xs font-bold rounded-lg flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    <Trash2 className="w-3.5 h-3.5" /> {t('assetsLib.deleteAsset')}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {folderDelete && <FolderDeleteDialog folder={folderDelete} onCancel={() => setFolderDelete(null)} onConfirm={ids => { void deleteFolderSelection(ids); }} />}

      {/* ── In-use deletion warning (§16) ────────────────────────────── */}
      {inUseBlock && (
        <div className="fixed top-0 right-0 bottom-0 left-0 z-[60] flex items-center justify-center p-4">
          <button aria-label={t('assetsLib.cancel')} className="absolute top-0 right-0 bottom-0 left-0 bg-slate-900/50 cursor-default" onClick={() => setInUseBlock(null)} />
          <div className="relative z-10 w-full max-w-md">
            <AssetInUseBlock
              assetName={assetName(inUseBlock.asset)}
              usage={inUseBlock.usage}
              onCancel={() => setInUseBlock(null)}
              onReviewUsage={() => {
                const a = inUseBlock.asset;
                setInUseBlock(null);
                openDetail(a);
              }}
              onDelete={() => {
                const a = inUseBlock.asset;
                setInUseBlock(null);
                // The operator just saw where it is used and chose Delete:
                // the one place a single delete carries the confirmation.
                void deleteAssetNow(a, true);
              }}
            />
          </div>
        </div>
      )}

      {/* Searchable folder picker — one component, three flows:
          - 'upload'      : destination before the file chooser (or before
                            uploading retained pendingFiles)
          - 'bulk-move'   : destination for selectedIds
          - 'single-move' : destination for one asset (card menu / details) */}
      {showFolderPicker && (
        <FolderPicker
          folders={allFolders.map((f: any) => ({
            id: f.id,
            name: f.name,
            parentId: f.parentId ?? null,
          }))}
          initialSelectedId={showFolderPicker === 'upload' ? currentFolderId : null}
          disabledIds={[]}
          title={
            showFolderPicker === 'upload'
              ? (pendingFiles.length > 0
                  ? t('assetsLib.uploadToFolder', { count: pendingFiles.length })
                  : t('assetsLib.uploadWhichFolder'))
              : t('assetsLib.moveToWhichFolder', { count: showFolderPicker === 'single-move' ? 1 : selectedIds.length })
          }
          subtitle={
            showFolderPicker === 'upload' && pendingFiles.length > 0
              ? pendingFiles.slice(0, 3).map(f => f.name).join(', ')
                + (pendingFiles.length > 3 ? tx('more', { count: pendingFiles.length - 3 }) : '')
              : undefined
          }
          confirmLabel={showFolderPicker === 'upload' && pendingFiles.length > 0 ? t('assetsLib.uploadSelected', { count: pendingFiles.length }) : undefined}
          onConfirm={handleFolderPicked}
          onClose={() => { setShowFolderPicker(null); setPendingFiles([]); setMoveTargetId(null); }}
          onCreateFolder={async (name, parentId) => {
            try {
              const created = await createFolder.mutateAsync({ name, parentId: parentId || undefined });
              // Force the asset-folders query to refresh so the tree
              // shows the new node on the very next render of the
              // picker's memoized structures.
              await queryClient.invalidateQueries({ queryKey: ['asset-folders'] });
              return { id: (created as any)?.id };
            } catch (e: any) {
              clog.error('upload', 'Inline folder create failed', { name, msg: e?.message });
              return null;
            }
          }}
        />
      )}
    </div>
  );
}

/**
 * §17 footer. Two honest modes:
 *   - the server told us the TOTAL → "Showing X of TOTAL assets" / "All
 *     TOTAL assets loaded";
 *   - it didn't (older API) → we only ever claim what we actually hold.
 */
function LibraryFooter({
  loaded,
  total,
  visible,
  narrowed,
  allLoaded,
  busy,
  onLoadMore,
}: {
  loaded: number;
  total: number | null;
  visible: number;
  narrowed: boolean;
  allLoaded: boolean;
  busy: boolean;
  onLoadMore: () => void;
}) {
  const t = useTranslations('assetsLib');
  const main =
    total !== null
      ? allLoaded
        ? t('footerAllLoaded', { count: total })
        : t('footerShowing', { loaded, total })
      : allLoaded
      ? t('footerAllLoaded', { count: loaded })
      : t('footerSoFar', { count: loaded });
  return (
    <div className="flex flex-col items-center gap-2 pt-2 pb-1" data-testid="library-footer">
      <p className="text-[11px] text-slate-500">
        {main}
        {narrowed && <span> · {t('footerMatch', { count: visible })}</span>}
      </p>
      {!allLoaded && (
        <button
          type="button"
          onClick={onLoadMore}
          disabled={busy}
          className="min-h-11 sm:min-h-0 px-5 py-2 rounded-lg bg-white border border-slate-300 hover:border-indigo-300 text-slate-700 text-xs font-bold shadow-sm disabled:opacity-60"
        >
          {busy ? t('loadingMore') : t('loadMore')}
        </button>
      )}
    </div>
  );
}

/** §20 — every empty state says which empty it is, and never claims the
 *  library is empty when we only looked at part of it. */
function EmptyState({
  searching,
  filtered,
  inFolder,
  allLoaded,
  loadedCount,
  onUpload,
  onAddUrl,
  onClearFilters,
  onLoadMore,
  disabled,
}: {
  searching: boolean;
  filtered: boolean;
  inFolder: boolean;
  allLoaded: boolean;
  loadedCount: number;
  onUpload: () => void;
  onAddUrl: () => void;
  onClearFilters: () => void;
  onLoadMore: () => void;
  disabled?: boolean;
}) {
  const t = useTranslations();
  // Not everything is loaded — we do NOT know this is empty. Say that.
  if (!allLoaded) {
    return (
      <div className="text-center py-14 bg-white rounded-2xl border border-slate-200" data-testid="empty-partial">
        <Loader2 className="w-8 h-8 text-slate-300 mx-auto mb-3" aria-hidden />
        <p className="text-sm font-bold text-slate-800">{t('assetsLib.emptyPartialTitle', { count: loadedCount })}</p>
        <p className="text-xs text-slate-600 mt-1">{t('assetsLib.emptyPartialBody')}</p>
        <button onClick={onLoadMore} className="mt-4 px-4 py-2 min-h-11 sm:min-h-0 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold">
          {t('assetsLib.loadMore')}
        </button>
      </div>
    );
  }
  if (searching || filtered) {
    return (
      <div className="text-center py-14 bg-white rounded-2xl border border-slate-200" data-testid="empty-search">
        <Search className="w-8 h-8 text-slate-300 mx-auto mb-3" aria-hidden />
        <p className="text-sm font-bold text-slate-800">{t('assetsLib.noMatchTitle')}</p>
        <p className="text-xs text-slate-600 mt-1">{t('assetsLib.noMatchBody')}</p>
        <button onClick={onClearFilters} className="mt-4 px-4 py-2 min-h-11 sm:min-h-0 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold">
          {t('assetsLib.clearFilters')}
        </button>
      </div>
    );
  }
  if (inFolder) {
    return (
      <div className="text-center py-14 bg-white rounded-2xl border border-slate-200" data-testid="empty-folder">
        <FolderOpen className="w-8 h-8 text-slate-300 mx-auto mb-3" aria-hidden />
        <p className="text-sm font-bold text-slate-800">{t('assetsLib.folderEmptyTitle')}</p>
        <p className="text-xs text-slate-600 mt-1">{t('assetsLib.folderEmptyBody')}</p>
        <button onClick={onUpload} disabled={disabled} className="mt-4 px-4 py-2 min-h-11 sm:min-h-0 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold disabled:opacity-50">
          {t('assetsLib.uploadFiles')}
        </button>
      </div>
    );
  }
  return (
    <div className="text-center py-14 bg-white rounded-2xl border border-slate-200" data-testid="empty-library">
      <UploadCloud className="w-8 h-8 text-slate-300 mx-auto mb-3" aria-hidden />
      <p className="text-sm font-bold text-slate-800">{t('assetsLib.emptyTitle')}</p>
      <p className="text-xs text-slate-600 mt-1">{t('assetsLib.emptyBody')}</p>
      <div className="mt-4 flex items-center justify-center gap-2">
        <button onClick={onUpload} disabled={disabled} className="px-4 py-2 min-h-11 sm:min-h-0 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold disabled:opacity-50">
          {t('assetsLib.uploadFiles')}
        </button>
        <button onClick={onAddUrl} disabled={disabled} className="px-4 py-2 min-h-11 sm:min-h-0 rounded-lg bg-white border border-slate-300 text-slate-700 text-xs font-bold disabled:opacity-50">
          {t('assetsLib.addWebUrl')}
        </button>
      </div>
    </div>
  );
}
