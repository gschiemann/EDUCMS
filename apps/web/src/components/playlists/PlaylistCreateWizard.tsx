"use client";

import { SelectionCheckbox } from '@/components/common/SelectionCheckbox';
import { StatusPill } from '@/components/ui/status-pill';
import { Segmented } from '@/components/ui/segmented';
import { TabRow } from '@/components/ui/tab-row';

/**
 * PlaylistCreateWizard — operator's primary creation flow.
 *
 * Replaces the legacy "mid-page card with two tiles" pattern. The whole
 * playlist setup happens in one centered modal dialog with 5 well-marked
 * steps:
 *
 *   1. Name + Type    ("Media Playlist" vs "From Template")
 *   2. Pick content   (assets to drop in, OR a single template)
 *   3. Pick screens   (multi-select; can skip)
 *   4. Publish        (Activate immediately OR pick a schedule window)
 *   5. Review + Create
 *
 * Operator quote that drove the spec:
 *   "i dont like how hitting new playlist just pops open a menu in the
 *    middle of the playlist dashboard, it should open a window inside
 *    the dashboard area where i do all of my playlist configuration,
 *    so i click new playlist popup comes up, i name it, i pick asset
 *    or template, then it takes me to select the media, then it take
 *    me to select the screen or screens, then it take me to the
 *    publishing section....just flows through so clean it makes sense
 *    to everyone"
 *
 * UX notes:
 *   - Step indicator at the top so the operator always knows where
 *     they are and what's next. Click an already-visited dot to jump
 *     back without losing data.
 *   - Back/Next in the footer; final step swaps Next for "Create
 *     Playlist" with a loading state.
 *   - Escape closes the wizard. If the operator has made progress
 *     (non-empty name or a content/screen selection) we confirm
 *     before nuking.
 *   - Fade + scale animation on mount (~150ms). Subtle, not flashy.
 *   - No `inset-0` Tailwind / no flex `gap-*` — Chromium 83 safe
 *     (NovaStar Taurus rule, apps/web/CLAUDE.md #10). Uses explicit margins
 *     and longhand top/right/bottom/left.
 *
 * Wiring:
 *   - createPlaylist  : POST /playlists       { name, templateId? }
 *   - saveItems       : PUT  /playlists/:id/items (for Media type)
 *   - createSchedule  : POST /schedules       (one per screen, or
 *                       one tenant-wide row if no screens picked)
 *
 * Public API:
 *   <PlaylistCreateWizard
 *     open={boolean}
 *     onClose={() => void}
 *     onCreated={(playlist: {id, name, templateId?: string|null}) => void}
 *   />
 *
 * onCreated fires AFTER the playlist row exists and all items +
 * schedules have been written. The parent typically uses it to
 * navigate into the new playlist's detail view.
 */

import {
  useState,
  useEffect,
  useMemo,
  useRef,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { useLocale, useTranslations } from 'next-intl';
import { AddTemplateSlideButton, SortableTemplateSlideRow, TemplateSlidePicker, type SlideTemplate } from './TemplateSlideParts';
import { clampItemSeconds, MAX_ITEM_SECONDS, MIN_ITEM_SECONDS } from '@/lib/duration-clamp';
import {
  X,
  Play,
  LayoutTemplate,
  Check,
  Search,
  Image as ImageIcon,
  Video,
  Music,
  Globe,
  File as FileIcon,
  FileText,
  Folder,
  FolderOpen,
  Home,
  Monitor,
  Wifi,
  WifiOff,
  Loader2,
  Calendar,
  Sparkles,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Layers,
} from 'lucide-react';
import {
  useAssets,
  useAssetFolders,
  useTemplates,
  useScreens,
  useScreenGroups,
  useCreatePlaylist,
  useReorderPlaylistItems,
  useCreateSchedule,
  type ScheduleCreateBody,
  useCreateSubmission,
  useSetPlaylistSync,
  useSetScreenFaceMode,
  useFleetOperations,
  usePublishToFleet,
} from '@/hooks/use-api';
import { WizardMediaUpload } from '@/components/playlists/WizardMediaUpload';
import { playlistCanPlay } from '@/components/playlists/playlistMedia';
import {
  DEFAULT_IMAGE_TRANSITION, TRANSITION_LABEL_KEY, WIZARD_TRANSITIONS, isWizardTransition, itemTransitionToSave, takesTransition,
  type WizardTransition,
} from '@/components/playlists/wizardTransitions';
import type { CompletedAsset } from '@/lib/direct-upload';
import { LocationFilter } from '@/components/screens/LocationFilter';
// 2026-09-16 — double-sided displays. The API models one face as one Screen
// row; the operator installed ONE display. This folds the flat list back into
// displays so Step 3 can ask one question instead of showing two rows that
// look like two screens.
import {
  groupScreensIntoUnits,
  publishTargetsForSides,
  unitSelection,
  type DisplayUnit,
  type FaceAwareScreenRef,
} from '@/lib/screen-faces';
import { useUIStore } from '@/store/ui-store';
import { exportPlaylistToUsb } from '@/lib/usb-export';
import { usbFailureLabel } from './UsbExport';
import { Usb } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { ScaledTemplateThumbnail } from '@/components/templates/ScaledTemplateThumbnail';
import { PdfHoverThumb } from '@/components/assets/PdfHoverThumb';
// 2026-05-26 — operator: "keep all the same editing components we
// have in the main area like dragging and dropping in order".
// Same dnd-kit primitives the main playlist editor uses, so a drag
// in the wizard feels identical to a drag in the editor.
import {
  DndContext,
  closestCenter,
  MouseSensor,
  TouchSensor,
  KeyboardSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  useSortable,
  verticalListSortingStrategy,
  arrayMove,
  sortableKeyboardCoordinates,
} from '@dnd-kit/sortable';
import { CSS as DndCss } from '@dnd-kit/utilities';
import { GripVertical } from 'lucide-react';
import { appConfirm, appAlert } from '@/components/ui/app-dialog';
// One screen, two playlists — the shared rule, so the wizard asks the same
// question as the Add-screens dialog, the publish sheet and the on/off toggle
// rather than growing a fourth hand-rolled copy of it.
import { usePlaylistWords } from '@/components/playlists/v1/playlistWords';
import { describeScreenConflicts, findScreenConflicts, isTimeLimited } from '@/components/playlists/v1/playlistOps';
import { askScreenConflicts } from '@/components/playlists/v1/conflictPrompt';
import {
  allKnown,
  confirmedIdsFor,
  conflictsFromRefusal,
  knownFromQuery,
  predictDisplaced,
  sendReplacingRules,
  type Known,
} from '@/components/playlists/v1/replacingRules';
import { useOverlayLock } from '@/hooks/use-overlay-lock';
import { transformedImageUrl } from '@/lib/asset-image';
import { websitePreviewUrl } from '@/lib/website-preview';
import { AssetPreviewOverlay } from './AssetPreviewOverlay';
import { assetPosterUrl } from './VideoPreviewThumb';
import { AssetEncodeBadge } from '@/components/assets/VideoEncode';
import { ScreenReadinessPill } from '@/components/assets/ScreenReadinessPill';
import { publicationOptimizationNotice } from '@/components/playlists/publish-media-notice';
import { imageShape, type ImageShape } from '@/lib/image-shape';
import { isTouchTemplate } from '@/lib/template-relevance';
// Typed-or-picked schedule fields (2026-09-21). Desktop Safari's native date
// popup is tiny and unstyleable and its native time input has no menu at all.
import { TimeField } from '@/components/ui/time-field';
import { DateField } from '@/components/ui/date-field';
import { toLocalIsoDate } from '@/lib/date-time-entry';
import {
  computeBlastRadius,
  reachWarnings,
  isReachBlocked,
  type BlastRadius,
  type ReachWarning,
} from '@/lib/blast-radius';
import { BlastRadiusSummary } from '@/components/playlists/BlastRadiusSummary';

// ─── Shared constants ──────────────────────────────────────────────────

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;
const apiBase = (process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8080/api/v1').replace('/api/v1', '');

type PlaylistKind = 'media' | 'template';

interface WizardScreen extends FaceAwareScreenRef {
  sourceTenant?: { id: string; name: string } | null;
  screenGroupId?: string | null;
}
interface WizardScreenGroup {
  id: string;
  name?: string | null;
  tenantId?: string;
  screens?: WizardScreen[];
}

// 2026-05-26 — `items` is what the wizard JUST wrote to the server in
// `PUT /playlists/:id/items`. The parent's editor view reads from this
// to render the dropped-into-editor state IMMEDIATELY without waiting
// for a refetch round-trip. Operator: "when i hit create playlist, it
// showed blank, its saving it but not refreshing the window."
export interface PlaylistCreatedItem {
  id: string;
  /** A file item's asset; null for a template slide (2026-12-11). */
  assetId: string | null;
  durationMs: number;
  sequenceOrder: number;
  asset: {
    id: string;
    fileUrl: string;
    mimeType: string;
    originalName: string;
  } | null;
  /** A template slide (templates mixed into playlists, 2026-12-11). */
  templateId?: string | null;
  template?: SlideTemplate | null;
}

interface Props {
  open: boolean;
  onClose: () => void;
  onCreated: (playlist: {
    id: string;
    name: string;
    templateId?: string | null;
    items?: PlaylistCreatedItem[];
  }) => void;
  /** Pre-seed the content step with these asset IDs (in order) as a Media
   *  playlist, then land on Step 1 so the operator names it first (the
   *  content step is already filled — naming is the only thing left).
   *  Powers "select assets → Create playlist" from the Assets page. Items
   *  resolve once the asset library loads; unknown IDs are skipped. */
  initialAssetIds?: string[];
  /**
   * Every playlist + EVERY playlist's rules, for the one-screen-two-playlists
   * warning on Step 3 (Greg, 2026-09-16: it must catch "building a new
   * playlist", not just adding screens to an existing one).
   *
   * KNOWN values, required: a list that has not loaded (or failed to) is not
   * an empty list. Until both have really arrived the wizard publishes to no
   * screen — it used to treat "omitted" and "not loaded" as "nothing plays
   * there" and replace in silence.
   */
  playlists: Known<Array<{ id: string; name?: string | null }>>;
  allSchedules: Known<Array<{
    id: string; playlistId: string;
    screenId?: string | null; screenGroupId?: string | null; isActive?: boolean | null;
    daysOfWeek?: string | null; timeStart?: string | null; timeEnd?: string | null;
    // 2026-10-24 (U15) — the fallback tier (always-on at a negative priority)
    // is never a conflict, and only replace-mode always-on rules are kept.
    priority?: number | null; mode?: string | null;
  }>>;
}

/**
 * The id a playlist that does not exist YET is checked under (launch QA U14):
 * the conflict question is asked before the playlist row is created, so
 * nothing can be "this playlist" — and no real row has this id.
 */
const NEW_PLAYLIST_ID = '__new-playlist__';

// ─── Small helpers ─────────────────────────────────────────────────────

function assetThumbUrl(asset: any, width = 320): string | null {
  if (!asset) return null;
  // The shared builder (lib/website-preview.ts): the same string as before for
  // a public site; null — so the picker tile draws its globe — for a URL that
  // must not be handed to a third party.
  if (asset.mimeType === 'text/html' && asset.fileUrl) {
    return websitePreviewUrl(asset.fileUrl);
  }
  if (!asset.mimeType?.startsWith('image/') && !asset.mimeType?.startsWith('video/')) {
    return null;
  }
  const raw = asset.fileUrl?.startsWith('http') ? asset.fileUrl : `${apiBase}${asset.fileUrl}`;
  // 2026-05-30 — EGRESS FIX: transform image thumbnails to the requested
  // width via Supabase's render/image endpoint. Video URLs pass through.
  if (asset.mimeType?.startsWith('image/')) {
    return transformedImageUrl(raw, { width, quality: 60 });
  }
  return raw;
}

/**
 * The URL the full-size preview loads. Images go through the same Supabase
 * transform the thumbnails use, capped at 1600px — a slide shot straight off a
 * phone is several MB, and a preview exists to IDENTIFY a slide, not to ship
 * the original (the 2026-05-30 egress rule). Everything else passes through.
 */
function assetPreviewUrl(asset: any): string | null {
  if (!asset?.fileUrl) return null;
  const raw = asset.fileUrl.startsWith('http') ? asset.fileUrl : `${apiBase}${asset.fileUrl}`;
  if (asset.mimeType?.startsWith('image/')) return transformedImageUrl(raw, { width: 1600, quality: 75 });
  return raw;
}

function mimeIcon(mimeType?: string) {
  if (!mimeType) return FileIcon;
  if (mimeType.startsWith('image/')) return ImageIcon;
  if (mimeType.startsWith('video/')) return Video;
  if (mimeType.startsWith('audio/')) return Music;
  if (mimeType === 'text/html') return Globe;
  return FileIcon;
}

function MiniAssetThumb({ asset, showOrientation = false }: { asset: any; showOrientation?: boolean }) {
  // 2026-05-26 round 4 — operator screenshot showed Chrome's PDFium
  // floating toolbar leaking through the wizard's PDF tile despite
  // the masks in PdfHoverThumb. The wizard tiles are tiny
  // (~150×85px aspect-video) so Chrome's toolbar lands inside the
  // visible window AND blocks the checkbox click target. Different
  // problem than the asset library where tiles are big enough for
  // the masks to catch the toolbar.
  //
  // Decision: in the wizard's tight picker grid, render PDFs as a
  // static rose-gradient + FileText icon. No iframe = no toolbar
  // possible. Operators can preview the actual page content from
  // the asset library (where tiles are bigger + masks work) or
  // from the asset detail panel. Picking a PDF for a playlist
  // doesn't need a full first-page render — name + PDF badge is
  // enough context to identify it.
  if (asset?.mimeType === 'application/pdf' || (asset?.fileUrl || '').toLowerCase().endsWith('.pdf')) {
    return (
      <div className="w-full h-full relative overflow-hidden flex flex-col items-center justify-center bg-gradient-to-br from-rose-50 to-rose-100">
        <FileText className="w-7 h-7 text-rose-500" aria-hidden="true" />
        <span className="mt-1 text-[10px] font-bold text-rose-700/80 uppercase tracking-wider">
          PDF
        </span>
      </div>
    );
  }
  const url = assetThumbUrl(asset);
  if (!url) {
    const Icon = mimeIcon(asset?.mimeType);
    return (
      <div className="w-full h-full flex items-center justify-center bg-slate-100">
        <Icon className="w-8 h-8 text-slate-300" />
      </div>
    );
  }
  if (asset?.mimeType?.startsWith('video/')) {
    // 2026-05-30 — EGRESS FIX: no <video> here, so wizard picker tiles never
    // download video bytes. 2026-09-24: a video that has its server-made
    // poster (Asset.posterUrl, a small JPEG) shows that still — the same
    // frame the Media Library and the playlist rows show — under the play
    // glyph; one without it keeps the dark box.
    const poster = assetPosterUrl(asset);
    return (
      <div className="w-full h-full bg-slate-800 flex items-center justify-center relative overflow-hidden">
        {poster && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={poster} alt="" loading="lazy" decoding="async" className="absolute top-0 right-0 bottom-0 left-0 w-full h-full object-contain" />
        )}
        <div className="relative" style={{ width: 28, height: 28, borderRadius: '50%', background: 'rgba(255,255,255,0.25)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <Play style={{ width: 12, height: 12, color: '#fff' }} fill="#fff" aria-hidden="true" />
        </div>
      </div>
    );
  }
  return <MiniImageThumb url={url} showOrientation={showOrientation} />;
}

/**
 * An image tile that shows the WHOLE picture (2026-09-21).
 *
 * It used to be `object-cover` in a fixed 16:9 box, which crops a portrait
 * slide down to a landscape-shaped middle slice — so a wall of tiles all had
 * the same shape and the operator, picking slides for a playlist, wrote:
 *   "i cant tell whats is landscap vs porterait because you made them all
 *    look identical in the preview here"
 * It is also the thing he ruled out on 2026-09-16: no cropped previews.
 *
 * `object-contain` on a dark mat lets the file's own shape show: a landscape
 * slide fills the tile, a portrait one stands tall in the middle of it. The
 * tag says it in a word as well. The Asset row stores no dimensions, so the
 * shape is MEASURED from the loaded image (naturalWidth/Height) — never
 * guessed from the filename — and nothing is drawn until it is known.
 */
function MiniImageThumb({ url, showOrientation }: { url: string; showOrientation: boolean }) {
  const [shape, setShape] = useState<ImageShape | null>(null);
  return (
    <div className="relative w-full h-full bg-slate-900">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={url}
        alt=""
        className="w-full h-full object-contain"
        onLoad={(e) => {
          setShape(imageShape(e.currentTarget.naturalWidth, e.currentTarget.naturalHeight));
        }}
      />
      {showOrientation && shape && (
        <span
          data-testid="asset-orientation"
          className="absolute bottom-1.5 right-1.5 rounded-md bg-black/70 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider text-white"
        >
          {shape}
        </span>
      )}
    </div>
  );
}

// ─── Step indicator ────────────────────────────────────────────────────

/** `playlistsPage.create.steps.*`, in order. */
const STEPS = ['name', 'content', 'screens', 'publishing', 'review'] as const;

function StepIndicator({
  step,
  highestVisited,
  onJump,
}: {
  step: number;
  highestVisited: number;
  onJump: (n: number) => void;
}) {
  const tx = useTranslations('playlistsPage.create');
  return (
    <div className="px-6 pt-5 pb-4 border-b border-slate-100">
      <div className="flex items-center justify-between mb-2">
        <p className="text-xs font-bold text-slate-400 uppercase tracking-wider">
          {tx('stepOf5', { step })}
        </p>
        <p className="text-sm font-semibold text-slate-700">{tx(`steps.${STEPS[step - 1]}`)}</p>
      </div>
      <div className="flex items-center">
        {STEPS.map((key, i) => {
          const label = tx(`steps.${key}`);
          const n = i + 1;
          const visited = n <= highestVisited;
          const current = n === step;
          const passed = n < step;
          // Dot
          const dot = (
            <button
              key={`dot-${n}`}
              type="button"
              onClick={() => visited && onJump(n)}
              disabled={!visited}
              aria-label={tx('goToStep', { n, label })}
              aria-current={current ? 'step' : undefined}
              className={`relative shrink-0 w-7 h-7 rounded-full flex items-center justify-center transition-all ${
                current
                  ? 'bg-indigo-600 ring-4 ring-indigo-100 text-white'
                  : passed
                    ? 'bg-indigo-600 text-white hover:bg-indigo-700 cursor-pointer'
                    : visited
                      ? 'bg-indigo-100 text-indigo-600 hover:bg-indigo-200 cursor-pointer'
                      : 'bg-slate-100 text-slate-300 cursor-not-allowed'
              }`}
              style={{ fontSize: 11, fontWeight: 700 }}
            >
              {passed ? <Check className="w-3.5 h-3.5" /> : n}
            </button>
          );
          if (i === STEPS.length - 1) {
            return dot;
          }
          // Dot + connector
          return (
            <div key={`seg-${n}`} className="flex items-center" style={{ flex: 1 }}>
              {dot}
              <div
                aria-hidden
                className="flex-1 h-0.5 mx-1.5 transition-colors"
                style={{
                  backgroundColor: n < step ? 'rgb(79 70 229)' : 'rgb(226 232 240)',
                }}
              />
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ─── Main component ────────────────────────────────────────────────────

export function PlaylistCreateWizard({ open, onClose, onCreated, initialAssetIds, playlists, allSchedules }: Props) {
  const tx = useTranslations('playlistsPage.create');
  // Hide the mobile tab bar while the wizard is open so its footer
  // (Back / Next / Create — bottom row) isn't occluded by the tab bar.
  // Gate on `open` since this component stays mounted across open/close.
  useOverlayLock(open);
  // Wizard state
  const [step, setStep] = useState<number>(1);
  const [highestVisited, setHighestVisited] = useState<number>(1);
  const [name, setName] = useState('');
  const [kind, setKind] = useState<PlaylistKind | null>(null);

  // Step 2 — content
  // 2026-05-26 — operator: "i didnt see where i could update the order
  // of the content and set the timing of each asset in the carousel,
  // that need to be part of the wizard." selectedAssetIds was a Set
  // — no order, no per-item duration. Replaced with an ordered array
  // of { assetId, durationMs }. A derived Set drives the picker's
  // selection check; the array drives the new "Selected media" panel
  // below the picker grid (reorder + duration controls + remove).
  //
  // 2026-12-11 — `transitionType` is a per-image OVERRIDE of the playlist's
  // "Image transition" default (wizardTransitions.ts); undefined = follow it.
  //
  // 2026-12-11 — templates mixed into playlists: a row may be a TEMPLATE
  // slide. Its `assetId` is then only the row key (`template:<id>:<n>`, never
  // sent) and `templateId` names the template — so reorder, seconds and
  // remove, which all key on `assetId`, work for a slide unchanged.
  type WizardItem = { assetId: string; durationMs: number; transitionType?: WizardTransition; templateId?: string };
  const [selectedAssetItems, setSelectedAssetItems] = useState<WizardItem[]>([]);
  const [imageTransition, setImageTransition] = useState<WizardTransition>(DEFAULT_IMAGE_TRANSITION);
  const selectedAssetIds = useMemo(
    () => new Set(selectedAssetItems.map((i) => i.assetId)),
    [selectedAssetItems],
  );
  const [selectedTemplateId, setSelectedTemplateId] = useState<string | null>(null);
  const [showTemplateSlidePicker, setShowTemplateSlidePicker] = useState(false);
  const [assetSearch, setAssetSearch] = useState('');
  const [assetFilter, setAssetFilter] = useState<'all' | 'images' | 'videos' | 'urls'>('all');
  // 2026-05-26 — operator: "when i get to step two you need to show
  // the folders as well so i can select a folder if i want to find my
  // content." Tracks the folder the operator is currently browsing.
  // null = root (top-level assets + top-level folders).
  const [currentFolderId, setCurrentFolderId] = useState<string | null>(null);
  const [templateFilter, setTemplateFilter] = useState<'all' | 'custom' | 'system'>('all');
  const [templateSearch, setTemplateSearch] = useState('');
  // 2026-07-01 — operator: "the drop down list of templates to choose
  // from is stupid and includes our touch menu's...we should only show
  // options that really work for...the screen we are selecting it for."
  // A playlist plays on passive displays — touch kiosk templates (tap
  // menus, check-in flows) aren't a sensible playlist item, so they're
  // hidden by default here. "Show touch kiosks too" is the escape hatch
  // (some operators DO want to schedule a kiosk template into rotation).
  const [includeTouchTemplates, setIncludeTouchTemplates] = useState(false);

  // Step 3 — screens
  const [selectedScreenIds, setSelectedScreenIds] = useState<Set<string>>(new Set());
  // Groups explicitly picked → each becomes ONE group-scoped schedule that
  // fans out to every member (fixes "publish reaches only 1 of N screens").
  const [selectedGroupIds, setSelectedGroupIds] = useState<Set<string>>(new Set());
  const [screenSearch, setScreenSearch] = useState('');
  const [localScreensOnly, setLocalScreensOnly] = useState(false);
  const [screenLocations, setScreenLocations] = useState<string[]>([]);
  // USB drive as a destination (2026-10-22, Greg: "wherever you choose where a
  // playlist goes … add USB drive"). On Create the playlist package downloads
  // as a .zip the operator copies onto a stick — no key, PIN or setting.
  const [usbDestination, setUsbDestination] = useState(false);

  // Step 4 — publish
  const [activateImmediately, setActivateImmediately] = useState<boolean>(true);
  const [schedStartDate, setSchedStartDate] = useState<string>('');
  const [schedEndDate, setSchedEndDate] = useState<string>('');
  const [schedTimeStart, setSchedTimeStart] = useState<string>('08:00');
  const [schedTimeEnd, setSchedTimeEnd] = useState<string>('15:00');
  const [schedDays, setSchedDays] = useState<string[]>(['Mon', 'Tue', 'Wed', 'Thu', 'Fri']);

  // Submit lifecycle
  const [creating, setCreating] = useState(false);
  // The "one screen, two playlists" question is open (launch QA U14): the
  // wizard stays busy (nothing behind the question is clickable) but the
  // Create button keeps its own label — nothing is being created yet, and a
  // "Creating…" spinner behind the question read as if Cancel came too late.
  const [askingConflict, setAskingConflict] = useState(false);
  const [enterAnim, setEnterAnim] = useState(false);

  // Hooks
  const { data: fetchedAssets } = useAssets();
  const [uploadedAssets, setUploadedAssets] = useState<CompletedAsset[]>([]);
  const [uploadBusy, setUploadBusy] = useState(false);
  const assets = useMemo(() => [...new Map([...uploadedAssets, ...(fetchedAssets ?? [])].map(asset => [asset.id, asset])).values()], [fetchedAssets, uploadedAssets]);
  const { data: folders } = useAssetFolders();
  const { data: templates } = useTemplates();
  // The wizard stays mounted while closed; its screen/group reads poll only
  // while it is open (closed, they read the host page's cache). 2026-12-09.
  const localScreensQuery = useScreens({ enabled: open });
  const localGroupsQuery = useScreenGroups({ enabled: open });
  const { data: localScreens } = localScreensQuery;
  const { data: localGroups } = localGroupsQuery;
  const user = useUIStore((s) => s.user);
  const canPublishCompany = user?.role === 'SUPER_ADMIN' || user?.role === 'DISTRICT_ADMIN';
  const tc = useTranslations('companyPublish');
  // The "one screen, two playlists" question, in the operator's language.
  const tConflict = useTranslations('playlistConflict');
  const tDialogs = useTranslations('playlistDialogs');
  const tPl = useTranslations('playlistsPage');
  const tReach = useTranslations('playlistsPage.reach');
  const fleetQuery = useFleetOperations({ enabled: open && canPublishCompany });
  const publishToFleet = usePublishToFleet();
  // Never reuse a previous tenant's cached company payload during a switch.
  const fleet = canPublishCompany && fleetQuery.data?.root?.id === user?.tenantId ? fleetQuery.data : undefined;
  const isCorporate = (fleet?.locations?.length ?? 0) > 1;
  const companyScope = isCorporate && !localScreensOnly;
  const screens: WizardScreen[] = (companyScope ? fleet?.screens : localScreens) ?? [];
  const screenGroups: WizardScreenGroup[] = (companyScope
    ? (fleet?.operations?.groups ?? []).map((group) => ({
        ...group,
        name: `${group.sourceTenant?.name ?? tc('locationFallback')} · ${group.name}`,
        screens: (fleet?.screens ?? []).filter((screen) => screen.screenGroupId === group.id),
      }))
    : localGroups) ?? [];
  const createPlaylist = useCreatePlaylist();
  const saveItems = useReorderPlaylistItems();
  const createSchedule = useCreateSchedule();
  const createSubmission = useCreateSubmission();
  /**
   * "Keep screens in sync" at creation time (Greg, 2026-09-16: "keep screens in
   * sync needs to be an option when creating a new playlist as well in the
   * wizard...include it in the menu when picking what screens your adding").
   *
   * It has to be a SECOND call: useCreatePlaylist posts only { name, templateId },
   * so a sync flag handed to it would be dropped without a word.
   */
  const setPlaylistSync = useSetPlaylistSync();
  const [syncPlayback, setSyncPlayback] = useState(false);
  // Double-sided displays (2026-09-16). "Same on both sides" / "Different per
  // side" is a property of the DISPLAY, so choosing it here writes to the
  // screen, not to this playlist — and the card says so.
  //
  // Both of these live here on purpose: sync is a property of the PLAYLIST and
  // face mode is a property of the DISPLAY. They answer different questions on
  // the same step, so the merge keeps both rather than picking a side.
  const setFaceMode = useSetScreenFaceMode();
  const qc = useQueryClient();

  // An Editor (CONTRIBUTOR) can build + stage but can't publish to screens
  // directly — picking screens routes the final step to Submit-for-Review
  // instead of going live. Admins publish immediately.
  const isContributor = user?.role === 'CONTRIBUTOR';
  const tUsb = useTranslations('usbDelivery');
  const authToken = useUIStore((s) => s.token);
  // A USB stick is a publish an admin makes; an editor's publishes go through
  // review, so the destination is not offered to them (the API is admin-only).
  const canUsb = !isContributor && user?.role !== 'RESTRICTED_VIEWER';
  const willSubmitForReview = isContributor && selectedScreenIds.size > 0;

  const nameInputRef = useRef<HTMLInputElement>(null);
  // Seed-once guard for the "create playlist from selected assets" handoff.
  const seededRef = useRef(false);

  // Reset state whenever the modal opens — operator expects a clean slate.
  useEffect(() => {
    if (!open) { seededRef.current = false; return; }
    seededRef.current = false;
    setStep(1);
    setHighestVisited(1);
    setName('');
    setKind(null);
    setSelectedAssetItems([]);
    setImageTransition(DEFAULT_IMAGE_TRANSITION);
    setUploadedAssets([]);
    setUploadBusy(false);
    setSelectedTemplateId(null);
    setAssetSearch('');
    setAssetFilter('all');
    setCurrentFolderId(null);
    setTemplateFilter('all');
    setTemplateSearch('');
    setIncludeTouchTemplates(false);
    setSelectedScreenIds(new Set());
    setSelectedGroupIds(new Set());
    // Sync is a per-playlist decision, so it resets with the rest. Left out,
    // it would silently carry into the NEXT playlist the operator creates —
    // a video wall today quietly syncing an unrelated playlist tomorrow.
    setSyncPlayback(false);
    setScreenSearch('');
    setLocalScreensOnly(false);
    setScreenLocations([]);
    setUsbDestination(false);
    setActivateImmediately(true);
    setSchedStartDate('');
    setSchedEndDate('');
    setSchedTimeStart('08:00');
    setSchedTimeEnd('15:00');
    setSchedDays(['Mon', 'Tue', 'Wed', 'Thu', 'Fri']);
    setCreating(false);
    // Trigger enter animation on next frame.
    setEnterAnim(false);
    requestAnimationFrame(() => setEnterAnim(true));
  }, [open]);

  // ── "Create playlist from selected assets" seed ──────────────────
  // Opened with initialAssetIds (Assets page → Create playlist): pre-fill
  // the content step from the asset library once it's loaded and mark it a
  // Media playlist, but LAND ON STEP 1 so the operator can NAME it first.
  // (Jumping straight to step 2 skipped the only name field and produced
  // unnamed playlists — reported 2026-06-01.) The content step is already
  // populated, so naming is the only thing left before Next. Unknown ids
  // are skipped; seeds once per open (runs after the reset effect).
  useEffect(() => {
    if (!open || seededRef.current) return;
    if (!initialAssetIds || initialAssetIds.length === 0) return;
    const lib = (assets as any[]) || [];
    if (lib.length === 0) return; // wait for the library to load
    const byId = new Map<string, any>(lib.map((a) => [a.id, a]));
    const seeded: WizardItem[] = [];
    for (const id of initialAssetIds) {
      const a = byId.get(id);
      if (!a || !playlistCanPlay(a.mimeType)) continue;
      const mime = typeof a.mimeType === 'string' ? a.mimeType : '';
      const isAV = mime.startsWith('video/');
      seeded.push({ assetId: id, durationMs: isAV ? 30000 : 10000 });
    }
    if (seeded.length === 0) return;
    seededRef.current = true;
    setKind('media');
    setSelectedAssetItems(seeded);
    setStep(1);
    // Stay at step 1 (don't bump highestVisited) so the operator can't skip
    // past the name step via the stepper — they name it, then Next advances
    // to the already-populated content step.
    setHighestVisited(1);
  }, [open, assets, initialAssetIds]);

  // Focus the name field on Step 1
  useEffect(() => {
    if (!open) return;
    if (step === 1) {
      // Give the modal a tick to mount.
      const id = setTimeout(() => nameInputRef.current?.focus(), 50);
      return () => clearTimeout(id);
    }
  }, [open, step]);

  // Did the operator type something / make any selection? Used to gate
  // the "confirm before nuking" prompt on close.
  const hasProgress = useMemo(() => {
    if (name.trim()) return true;
    if (kind) return true;
    if (selectedAssetItems.length > 0) return true;
    if (selectedTemplateId) return true;
    if (selectedScreenIds.size > 0) return true;
    return false;
  }, [name, kind, selectedAssetItems, selectedTemplateId, selectedScreenIds]);

  const tryClose = async () => {
    if (creating) return; // can't bail mid-creation
    if (!hasProgress) {
      onClose();
      return;
    }
    const ok = await appConfirm({
      title: tx('discardNewPlaylist'),
      message: tx('yourSelectionsSoFarWontBe'),
      confirmLabel: tx('discard'),
      cancelLabel: tx('keepEditing'),
      tone: 'warn',
    });
    if (ok) onClose();
  };

  // Escape closes the wizard.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        void tryClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, hasProgress, creating]);

  if (!open) return null;

  // ─── Derived data ──────────────────────────────────────────────────

  const filteredAssets = (assets || []).filter((a: any) => {
    if (!playlistCanPlay(a.mimeType)) return false;
    // 2026-05-26 — when the operator picks a folder we scope assets to
    // that folder. When they search we span ALL folders so they can
    // find content without first finding the right folder. Root level
    // (currentFolderId === null) shows assets with `folderId === null`
    // OR undefined (legacy rows).
    if (!assetSearch) {
      const aFolder = a.folderId ?? null;
      if (aFolder !== currentFolderId) return false;
    }
    if (assetFilter === 'images' && !a.mimeType?.startsWith('image/')) return false;
    if (assetFilter === 'videos' && !a.mimeType?.startsWith('video/')) return false;
    if (assetFilter === 'urls' && a.mimeType !== 'text/html') return false;
    if (assetSearch) {
      const needle = assetSearch.toLowerCase();
      const hay = `${a.originalName || ''} ${a.title || ''}`.toLowerCase();
      if (!hay.includes(needle)) return false;
    }
    return true;
  });

  // 2026-05-26 — folders visible at the current level. Used by Step2Media
  // to render folder tiles above the asset grid. Top-level when
  // currentFolderId is null; otherwise children of the open folder.
  const visibleFolders = (folders || []).filter((f: any) => {
    if (assetSearch) return false; // search mode flattens folders
    return (f.parentId ?? null) === currentFolderId;
  });

  // Breadcrumb chain from root → currentFolderId. Used in Step2Media
  // header so the operator always knows where they are + can hop back.
  const folderBreadcrumb: Array<{ id: string | null; name: string }> = (() => {
    const out: Array<{ id: string | null; name: string }> = [];
    let cursor: any = currentFolderId
      ? (folders || []).find((x: any) => x.id === currentFolderId)
      : null;
    while (cursor) {
      out.unshift({ id: cursor.id, name: cursor.name || tx('folder') });
      cursor = cursor.parentId
        ? (folders || []).find((x: any) => x.id === cursor.parentId)
        : null;
    }
    return out;
  })();

  const visibleTemplates = (templates || []).filter((t: any) => {
    if (templateFilter === 'custom' && t.isSystem) return false;
    if (templateFilter === 'system' && !t.isSystem) return false;
    if (!includeTouchTemplates && isTouchTemplate(t)) return false;
    if (templateSearch) {
      const needle = templateSearch.toLowerCase();
      const hay = `${t.name || ''} ${t.description || ''}`.toLowerCase();
      if (!hay.includes(needle)) return false;
    }
    return true;
  });

  const matchingScreens = screens.filter((s) => {
    if (companyScope && screenLocations.length > 0 && !screenLocations.includes(s.sourceTenant?.id ?? '')) return false;
    if (!screenSearch) return true;
    const needle = screenSearch.toLowerCase();
    const hay = `${s.name || ''} ${s.id} ${s.sourceTenant?.name ?? ''}`.toLowerCase();
    return hay.includes(needle);
  });
  const matchingIds = new Set(matchingScreens.map((s) => s.id));
  // Keep a whole display together when a search matches one of its sides.
  const filteredScreens = companyScope
    ? groupScreensIntoUnits(screens)
        .filter((unit) => unit.sides.some((side) => matchingIds.has(side.screen.id)))
        .flatMap((unit) => unit.sides.map((side) => side.screen))
    : matchingScreens;
  const visibleGroups = screenGroups.filter((group) =>
    !companyScope || screenLocations.length === 0 || screenLocations.includes(group.tenantId ?? ''),
  );

  const selectedTemplate = (templates || []).find((t: any) => t.id === selectedTemplateId);
  const resolvedScreenIds = new Set(selectedScreenIds);
  for (const group of screenGroups || []) {
    if (selectedGroupIds.has(group.id)) {
      (group.screens || []).forEach((s) => { if (s?.id) resolvedScreenIds.add(s.id); });
    }
  }
  // A mirroring side plays through its front; it must never get a dead rule.
  const fleetTargetIds = screens
    .filter((s) => resolvedScreenIds.has(s.id) && (!s.faceOfScreenId || s.faceContentMode === 'OWN'))
    .map((s) => s.id);
  const fleetTargets = new Set(fleetTargetIds);
  const fleetPublish = companyScope && screens.some((s) =>
    fleetTargets.has(s.id) && s.sourceTenant?.id !== fleet?.root?.id,
  );
  const effectiveActivate = fleetPublish || activateImmediately;
  const fleetTemplateBlocked = fleetPublish && kind === 'template' && !selectedTemplate?.isSystem;

  // ─── Blast radius ──────────────────────────────────────────────────
  //
  // "Exactly which screens will this hit?" answered from data already
  // loaded (screens + screenGroups + the operator's Step-3 selection) —
  // no extra fetch. Resolved with the SAME fan-out rules handleCreate
  // uses below (a picked group reaches every member and those members
  // are never also counted as loose screens), so the number the
  // operator reads on Review is the number that actually publishes.
  //
  // Plain calls, not useMemo: everything here lives BELOW the
  // `if (!open) return null` guard above, so a hook would flip the hook
  // count between closed and open renders → React error #310 (see the
  // note on probeVideoDuration).
  const blastRadius = computeBlastRadius({
    screens: screens || [],
    groups: fleetPublish
      ? (fleet?.locations ?? []).map((location) => ({ ...location, screens: screens.filter((s) => s.sourceTenant?.id === location.id) }))
      : screenGroups || [],
    selectedScreenIds: fleetPublish ? fleetTargetIds : selectedScreenIds,
    selectedGroupIds: fleetPublish ? [] : selectedGroupIds,
    groupMode: fleetPublish ? 'containing' : 'picked',
  });
  const reach = reachWarnings(blastRadius, {
    windowed: !effectiveActivate,
    days: schedDays,
    alwaysLabel: tx('activateImmediately'),
  });
  // P7 (live-test finding): a windowed schedule with no days picked runs
  // zero days. Review used to render "No days picked" beside a confident
  // "Create Playlist". Now it blocks.
  const reachBlocked = isReachBlocked(reach);
  // The last button's words; the publishing step names that button.
  const finishLabel = fleetPublish ? tx('createPublish')
    : willSubmitForReview ? tx('createSendForReview')
      : blastRadius.screenCount > 0 ? tx('createPlaylist')
        : usbDestination && canUsb ? tUsb('createForUsb') : tx('createWontDisplayYet');

  // ─── Step navigation gates ─────────────────────────────────────────

  const canAdvanceFromStep1 = name.trim().length > 0 && kind !== null;
  const canAdvanceFromStep2 = kind === 'media'
    ? selectedAssetItems.length > 0 && !uploadBusy
    : selectedTemplateId !== null;
  // Step 3 always advanceable — "Skip" is a valid choice.
  // Step 4 always advanceable.

  const goNext = () => {
    setStep((s) => {
      const next = Math.min(5, s + 1);
      setHighestVisited((h) => Math.max(h, next));
      return next;
    });
  };
  const goBack = () => setStep((s) => Math.max(1, s - 1));
  const jumpTo = (n: number) => {
    if (n <= highestVisited && !(uploadBusy && n > 2)) setStep(n);
  };

  // ─── Step toggles ──────────────────────────────────────────────────

  // 2026-05-26 — toggleAsset now appends to / removes from the ordered
  // items array. Default per-item duration: 30s for video/audio, 10s
  // for everything else (same defaults the editor uses post-create).
  // 2026-05-26 round 2 — auto-detect ACTUAL video duration via a
  // hidden <video preload="metadata"> probe on add. Operator: "auto
  // timing for videos". When the metadata loads (typically <500ms
  // for cached + small clips), update the row's durationMs in place
  // so the playlist plays the full video, not an arbitrary 30s clip.
  // Fallback to 30s default if probe fails (CORS / offline / not a
  // real video file).
  // 2026-05-27 — NOT useCallback. These three helpers live BELOW the
  // `if (!open) return null;` guard at line 472. If they were hooks,
  // they'd flip the hook count between closed (return-null) and open
  // (full render) renders → minified React error #310 ("Rendered more
  // hooks than during the previous render") → caught by [schoolId]/
  // error.tsx → operator sees "This page couldn't load" the moment
  // they click "New Playlist". setSelectedAssetItems is already a
  // stable state setter, so useCallback bought us nothing structural
  // here — drop the wrappers to keep the hook count constant across
  // open=false/open=true renders.
  const probeVideoDuration = (assetId: string, src: string) => {
    if (typeof document === 'undefined') return;
    try {
      const v = document.createElement('video');
      v.preload = 'metadata';
      v.muted = true;
      v.crossOrigin = 'anonymous';
      const onMeta = () => {
        v.removeEventListener('loadedmetadata', onMeta);
        v.removeEventListener('error', onErr);
        const dur = v.duration;
        if (isFinite(dur) && dur > 0.1) {
          setSelectedAssetItems((prev) =>
            prev.map((i) =>
              i.assetId === assetId && i.durationMs === 30000
                ? // Only overwrite if still at the default 30s — if
                  // the operator already typed a custom value, respect it.
                  { ...i, durationMs: Math.round(dur * 1000) }
                : i,
            ),
          );
        }
      };
      const onErr = () => {
        v.removeEventListener('loadedmetadata', onMeta);
        v.removeEventListener('error', onErr);
        // Default 30s already set — nothing more to do.
      };
      v.addEventListener('loadedmetadata', onMeta);
      v.addEventListener('error', onErr);
      v.src = src;
    } catch {
      /* noop */
    }
  };

  const acceptUploadedAsset = (asset: CompletedAsset) => {
    setUploadedAssets(previous => previous.some(item => item.id === asset.id) ? previous : [...previous, asset]);
    const av = /^(video|audio)\//.test(asset.mimeType);
    setSelectedAssetItems(previous => previous.some(item => item.assetId === asset.id) ? previous : [...previous, { assetId: asset.id, durationMs: av ? 30000 : 10000 }]);
    if (asset.mimeType.startsWith('video/') && asset.fileUrl) {
      probeVideoDuration(asset.id, asset.fileUrl.startsWith('http') ? asset.fileUrl : `${apiBase}${asset.fileUrl}`);
    }
  };

  const toggleAsset = (id: string) =>
    setSelectedAssetItems((prev) => {
      const existing = prev.findIndex((i) => i.assetId === id);
      if (existing >= 0) {
        return prev.filter((_, i) => i !== existing);
      }
      const a = (assets || []).find((x: any) => x.id === id);
      const isVideo = a?.mimeType?.startsWith('video/');
      const isAV = isVideo || a?.mimeType?.startsWith('audio/');
      // Fire the metadata probe for videos. State update lands later
      // when loadedmetadata fires.
      if (isVideo && a?.fileUrl) {
        const src = a.fileUrl.startsWith('http') ? a.fileUrl : `${apiBase}${a.fileUrl}`;
        // Tick out so the setState completes before probe writes.
        setTimeout(() => probeVideoDuration(id, src), 0);
      }
      return [...prev, { assetId: id, durationMs: isAV ? 30000 : 10000 }];
    });

  // A template as one slide among the media (2026-12-11), 10 s like an image.
  const addTemplateSlide = (template: SlideTemplate) =>
    setSelectedAssetItems((prev) => [
      ...prev,
      { assetId: `template:${template.id}:${prev.length}-${Math.random().toString(36).slice(2, 7)}`, templateId: template.id, durationMs: 10_000 },
    ]);

  const moveAssetItem = (assetId: string, dir: -1 | 1) =>
    setSelectedAssetItems((prev) => {
      const idx = prev.findIndex((i) => i.assetId === assetId);
      if (idx < 0) return prev;
      const target = idx + dir;
      if (target < 0 || target >= prev.length) return prev;
      const next = prev.slice();
      const tmp = next[idx];
      next[idx] = next[target];
      next[target] = tmp;
      return next;
    });

  // 2026-05-26 — dnd-kit reorder handler. Same drag-end pattern the
  // main editor uses (arrayMove on the active vs. over ids).
  // 2026-05-27 — NOT useCallback. See probeVideoDuration above for
  // the hook-count rationale (lives below the early return).
  const reorderAssets = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    setSelectedAssetItems((prev) => {
      const oldIdx = prev.findIndex((i) => i.assetId === String(active.id));
      const newIdx = prev.findIndex((i) => i.assetId === String(over.id));
      if (oldIdx < 0 || newIdx < 0) return prev;
      return arrayMove(prev, oldIdx, newIdx);
    });
  };

  const removeAssetItem = (assetId: string) =>
    setSelectedAssetItems((prev) => prev.filter((i) => i.assetId !== assetId));

  const setAssetDuration = (assetId: string, seconds: number) =>
    setSelectedAssetItems((prev) =>
      prev.map((i) =>
        i.assetId === assetId
          ? // clamp to 1s..600s — anything below 1s flickers, anything
            // above 600s is almost certainly a typo and the editor caps
            // there too. Default to 10s if NaN sneaks through.
            { ...i, durationMs: clampItemSeconds(seconds).seconds * 1000 }
          : i,
      ),
    );

  // 2026-05-26 — bulk "set all to N seconds". Operator: "applying
  // the seconds to everything".
  // 2026-05-27 — NOT useCallback. See probeVideoDuration above for
  // the hook-count rationale (lives below the early return).
  const setAllDurations = (seconds: number) => {
    const clamped = clampItemSeconds(seconds).seconds;
    const lib = (assets as any[]) || [];
    setSelectedAssetItems((prev) =>
      prev.map((i) => {
        // Video / audio play their own full length, then the playlist
        // advances (or loops) — "Set all" is an image-duration control
        // and must NOT clobber a clip's natural length. (2026-06-16)
        const a = lib.find((x) => x.id === i.assetId);
        const mime = typeof a?.mimeType === 'string' ? a.mimeType : '';
        if (mime.startsWith('video/') || mime.startsWith('audio/')) return i;
        return { ...i, durationMs: clamped * 1000 };
      }),
    );
  };

  const toggleScreen = (id: string) => {
    setSelectedScreenIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    // Hand-editing a member of a picked group downgrades that group to
    // per-screen selection (the operator is now curating screens directly),
    // so we don't publish a whole-group schedule that ignores their edit.
    setSelectedGroupIds((prev) => {
      if (!prev.size) return prev;
      const next = new Set(prev);
      for (const g of (screenGroups || [])) {
        if (next.has(g.id) && (g.screens || []).some((s: any) => s?.id === id)) next.delete(g.id);
      }
      return next.size === prev.size ? prev : next;
    });
  };

  const toggleDay = (day: string) =>
    setSchedDays((prev) => (prev.includes(day) ? prev.filter((d) => d !== day) : [...prev, day]));

  // ─── Create + wire ────────────────────────────────────────────────

  const handleCreate = async () => {
    if (creating) return;
    // Belt-and-braces for the P7 gate — the Create button is already
    // disabled while a blocking reach warning stands (windowed schedule,
    // zero days picked), but never let a keyboard/Enter path around it.
    if (reachBlocked || fleetTemplateBlocked) return;
    setCreating(true);
    let savedForRecovery: Parameters<Props['onCreated']>[0] | null = null;

    // The rule's dates and window, decided once: the conflict question below
    // and the schedules written later must describe the SAME rule.
    const computeStartTime = (): string => {
      if (!schedStartDate) return new Date().toISOString();
      const tod = activateImmediately ? '00:00' : schedTimeStart || '00:00';
      return new Date(`${schedStartDate}T${tod}:00`).toISOString();
    };
    const computeEndTime = (): string | undefined => {
      if (!schedEndDate) return undefined;
      const tod = activateImmediately ? '23:59' : schedTimeEnd || '23:59';
      return new Date(`${schedEndDate}T${tod}:59`).toISOString();
    };
    const ruleStartTime = computeStartTime();
    const ruleEndTime = computeEndTime();
    const ruleWindow = activateImmediately
      ? {}
      : { daysOfWeek: schedDays.join(','), timeStart: schedTimeStart, timeEnd: schedTimeEnd };
    // Screens covered by a picked group publish via the GROUP schedule, so
    // don't ALSO emit a per-screen row for them (avoids double-scheduling).
    const coveredScreenIds = new Set<string>();
    for (const g of (screenGroups || [])) {
      if (selectedGroupIds.has(g.id)) {
        (g.screens || []).forEach((s: any) => { if (s?.id) coveredScreenIds.add(s.id); });
      }
    }

    // ── One screen, two playlists — asked BEFORE anything is written ──────
    // (launch QA U14, 2026-10-24). This used to run AFTER the playlist row was
    // created, so "Cancel" on "Replace on N screens?" left an unassigned
    // playlist behind — three cancels, three orphan "QA Replace Cancel"
    // playlists — while the button read as "nothing happened". Now Cancel
    // returns to Review with nothing created; the playlist does not exist yet,
    // so nothing can conflict with it (NEW_PLAYLIST_ID matches no row).
    //
    // The rule is time-aware (Greg, 2026-09-16: "breakfast, lunch, dinner with
    // different schedules but they cant be on at the same time"): a dinner
    // playlist beside a breakfast one is silent; an overlap asks. And since
    // launch QA U15: a TIME-LIMITED playlist (a window, an end date or a later
    // start) landing on a screen that plays an ALWAYS-ON one asks "Keep both"
    // (the default — the always-on one fills the other hours) or "Replace
    // everything".
    let replaceAlwaysOn = false;
    /** The active rules the operator was shown and agreed to switch off. */
    let confirmedDisplaced: string[] = [];
    const ask = async (...args: Parameters<typeof askScreenConflicts>) => {
      setAskingConflict(true);
      try {
        return await askScreenConflicts(...args);
      } finally {
        setAskingConflict(false);
      }
    };
    if (fleetPublish) {
      const conflicts = findScreenConflicts({
        targetScreenIds: fleetTargetIds,
        windows: [{}],
        excludePlaylistId: NEW_PLAYLIST_ID,
        playlists: (fleet?.operations?.playlists ?? []) as never,
        schedules: (fleet?.operations?.schedules ?? []) as never,
        screens: (screens || []) as never,
        groups: (screenGroups || []) as never,
      });
      const answer = await ask(
        describeScreenConflicts(conflicts, name.trim() || 'this playlist', 'add-screens', { t: tConflict }),
        { cancelLabel: tConflict('cancel') },
      );
      if (!answer.proceed) { setCreating(false); return; }
    } else if (selectedScreenIds.size > 0 || selectedGroupIds.size > 0) {
      // Every list the question reads must really have arrived. Unknown is
      // not "nothing plays there": say so, refetch what failed, write nothing.
      const known = allKnown({
        playlists,
        schedules: allSchedules,
        screens: companyScope ? knownFromQuery(fleetQuery, () => screens) : knownFromQuery(localScreensQuery, () => screens),
        groups: companyScope ? knownFromQuery(fleetQuery, () => screenGroups) : knownFromQuery(localGroupsQuery, () => screenGroups),
      });
      if (known.state !== 'ready') {
        if (known.state === 'failed') known.retry();
        setCreating(false);
        await appAlert({
          title: tDialogs('wizardUncheckedTitle'),
          message: known.state === 'failed' ? tDialogs('checkFailed') : tDialogs('checking'),
          tone: 'warn',
        });
        return;
      }
      const conflicts = findScreenConflicts({
        targetScreenIds: [...coveredScreenIds, ...Array.from(selectedScreenIds)],
        windows: [ruleWindow],
        limited: isTimeLimited({ ...ruleWindow, startTime: ruleStartTime, endTime: ruleEndTime ?? null }),
        excludePlaylistId: NEW_PLAYLIST_ID,
        playlists: known.data.playlists as never,
        schedules: known.data.schedules as never,
        screens: (screens || []) as never,
        groups: (screenGroups || []) as never,
      });
      confirmedDisplaced = confirmedIdsFor(conflicts, predictDisplaced({
        targets: [
          ...Array.from(selectedGroupIds).map((screenGroupId) => ({ screenGroupId })),
          ...Array.from(selectedScreenIds).filter((id) => !coveredScreenIds.has(id)).map((screenId) => ({ screenId })),
        ],
        window: { daysOfWeek: null, timeStart: null, timeEnd: null, ...ruleWindow },
        schedules: known.data.schedules as never,
        screens: (screens || []) as never,
        groups: (screenGroups || []) as never,
      }));
      const answer = await ask(
        describeScreenConflicts(conflicts, name.trim() || 'this playlist', 'add-screens', { t: tConflict }),
        // An Editor's publish is a draft; its approval always keeps the
        // always-on playlist, so "Replace everything" is not offered there.
        { cancelLabel: tConflict('cancel'), allowReplaceEverything: !willSubmitForReview },
      );
      if (!answer.proceed) { setCreating(false); return; }
      replaceAlwaysOn = answer.replaceAlwaysOn;
    }

    try {
      // 1. Create the playlist row.
      const body: { name: string; templateId?: string } = { name: name.trim() };
      if (kind === 'template' && selectedTemplateId) {
        body.templateId = selectedTemplateId;
      }
      const created: any = await createPlaylist.mutateAsync(body);
      const playlistId = created?.id;
      if (!playlistId) {
        throw new Error('Playlist created without an id');
      }
      // From here on the playlist EXISTS. Any later failure (a screen copy
      // that cannot be prepared, a 5xx on schedules) must hand the operator
      // the saved playlist — never leave "Create" enabled on the same form,
      // where every retry POSTed another identical playlist (QA 2026-10-23:
      // three tries, three "QA Media retry" rows). The fleet path below
      // already did this; now every path does.
      savedForRecovery = { id: playlistId, name: created.name || name.trim(), templateId: created.templateId ?? null, items: [] };

      // 1b. Sync, if the operator asked for it on the screen step. A separate
      //     call because create takes only { name, templateId }.
      //
      //     Deliberately NOT allowed to fail the creation: the playlist, its
      //     media and its schedules are the operator's work, and losing all of
      //     it because a follow-up setting did not stick would be the worse
      //     outcome. A sync that silently failed is recoverable in one click
      //     from the playlist's Screens tab; a discarded playlist is not.
      //
      //     2026-12-11 — but never SILENTLY. This used to end at console.error,
      //     so an operator who ticked the switch and hit a 403 / 5xx saw a
      //     playlist with sync off and every reason to think he had forgotten
      //     to tick it. The failure is now said, once the rest is saved.
      let syncDidNotSave = false;
      if (syncPlayback && !fleetPublish && !isContributor) {
        try {
          await setPlaylistSync.mutateAsync({ id: playlistId, sync: true });
        } catch (e) {
          console.error('[wizard] keep-screens-in-sync did not save:', e);
          syncDidNotSave = true;
        }
      }

      // 2. For Media playlists, push the picked assets into the playlist.
      //    saveItems is the bulk reorder endpoint (PUT /playlists/:id/items)
      //    which is what the legacy editor uses — same code path, fewer
      //    surprises in audit logs.
      //
      // 2026-05-26 — operator now picks the order + per-item duration
      // in Step 2's "Selected media" panel. selectedAssetItems carries
      // both. The items array preserves THAT order (not asset library
      // order) and uses the operator's durations.
      let editorItems: PlaylistCreatedItem[] = [];
      if (kind === 'media' && selectedAssetItems.length > 0) {
        const items = selectedAssetItems.map((sel, i) => {
          // A template slide: its template, the slide's seconds, and the
          // playlist's image transition (unless the row changed it).
          if (sel.templateId) {
            return {
              templateId: sel.templateId,
              durationMs: sel.durationMs,
              sequenceOrder: i,
              daysOfWeek: null,
              timeStart: null,
              timeEnd: null,
              transitionType: itemTransitionToSave(null, sel.transitionType, imageTransition),
              muted: true,
            };
          }
          const a = (assets || []).find((x: any) => x.id === sel.assetId);
          return {
            assetId: sel.assetId,
            durationMs: sel.durationMs,
            sequenceOrder: i,
            daysOfWeek: null,
            timeStart: null,
            timeEnd: null,
            // Images: the row's own choice, else the playlist's "Image
            // transition". Video and audio: null, as before — the player
            // never transitions a normal-playlist video (wizardTransitions.ts).
            transitionType: itemTransitionToSave(a?.mimeType, sel.transitionType, imageTransition),
            muted: a?.mimeType?.startsWith('video/') ? true : true,
          };
        });
        await saveItems.mutateAsync({ playlistId, items });
        // Build the parent-shaped items so the editor renders the
        // dropped-into-state instantly. Without this, the wizard's
        // onCreated handed back an empty items[] and the editor went
        // blank until React Query refetched on its own schedule.
        // Operator: "it showed blank, its saving it but not refreshing
        // the window."
        editorItems = selectedAssetItems
          .map((sel, i): PlaylistCreatedItem | null => {
            if (sel.templateId) {
              const tpl = (templates || []).find((x: any) => x.id === sel.templateId) ?? null;
              return {
                id: `pending-${i}-${sel.templateId}`,
                assetId: null,
                asset: null,
                templateId: sel.templateId,
                template: tpl,
                durationMs: sel.durationMs,
                sequenceOrder: i,
              };
            }
            const a = (assets || []).find((x: any) => x.id === sel.assetId);
            if (!a) return null;
            return {
              id: `pending-${i}-${sel.assetId}`,
              assetId: sel.assetId,
              durationMs: sel.durationMs,
              sequenceOrder: i,
              asset: {
                id: a.id,
                fileUrl: a.fileUrl || '',
                mimeType: a.mimeType || '',
                originalName: a.originalName || a.title || tx('untitled'),
              },
            };
          })
          .filter((x): x is PlaylistCreatedItem => x !== null);
      }

      savedForRecovery = { id: playlistId, name: created.name || name.trim(), templateId: created.templateId ?? null, items: editorItems };

      // 3. Build schedules.
      //    - If screens are picked: one schedule per screen, isActive based
      //      on the operator's "Activate immediately" toggle.
      //    - If no screens picked: skip schedule creation (operator chose
      //      to assign later from the playlist detail view).
      let draftScheduleIds: string[] = [];
      if (fleetPublish) {
        savedForRecovery = { id: playlistId, name: created.name || name.trim(), templateId: created.templateId ?? null, items: editorItems };
        const result = await publishToFleet.mutateAsync({ playlistId, screenIds: fleetTargetIds });
        qc.invalidateQueries({ queryKey: ['schedules'] });
        qc.invalidateQueries({ queryKey: ['screens', 'fleet'] });
        qc.invalidateQueries({ queryKey: ['screens', 'fleet-operations'] });
        const failures = [
          ...(result.failures ?? []).map((failure) => `${failure.tenantName}: ${failure.error}`),
          ...result.perLocation.flatMap((location) => (location.screenFailures ?? []).map((failure) => `${location.tenantName} · ${failure.screenName}: ${failure.error}`)),
        ];
        const scheduled = result.screensScheduled ?? result.perLocation.reduce((n, location) => n + location.screensScheduled, 0);
        const pending = result.screensPending ?? 0;
        const deliveredLocations = new Set(result.perLocation.map((location) => location.tenantId));
        const failedIds = new Set(result.perLocation.flatMap((location) => (location.screenFailures ?? []).map((failure) => failure.screenId)));
        const pendingIds = new Set(result.perLocation.flatMap((location) => location.pendingScreenIds ?? []));
        const liveIds = screens.filter((screen) => fleetTargets.has(screen.id) && deliveredLocations.has(screen.sourceTenant?.id ?? '') && !failedIds.has(screen.id) && !pendingIds.has(screen.id)).map((screen) => screen.id);
        // Report panes of glass, including mirrored sides, just as Review does.
        // Older responses without held IDs fall back to their server totals.
        const liveCount = pending > pendingIds.size ? scheduled : computeBlastRadius({ screens, selectedScreenIds: liveIds }).screenCount;
        const pendingCount = pendingIds.size ? computeBlastRadius({ screens, selectedScreenIds: pendingIds }).screenCount : pending;
        await appAlert({
          title: failures.length ? tc('publishedWithIssuesTitle') : tc('publishedTitle'),
          message: tc('publishedLive', { live: liveCount, locations: result.perLocation.length }) +
            (pendingCount ? ` ${tc('publishedPending', { pending: pendingCount })}` : '') +
            (failures.length ? ` ${tc('publishedFailures', { failures: failures.join('; ') })}` : ''),
          tone: failures.length ? 'warn' : 'info',
        });
      } else if (selectedScreenIds.size > 0 || selectedGroupIds.size > 0) {
        const base = {
          playlistId,
          startTime: ruleStartTime,
          endTime: ruleEndTime,
          daysOfWeek: !activateImmediately ? schedDays.join(',') : undefined,
          timeStart: !activateImmediately ? schedTimeStart : undefined,
          timeEnd: !activateImmediately ? schedTimeEnd : undefined,
          priority: 0,
          mode: 'replace' as const,
          // A windowed schedule is still ACTIVE — startTime/endTime + the
          // day/time fields gate WHEN it plays. isActive:false would disable it
          // entirely (the "scheduled a window but it never plays" bug). An
          // Editor's rows are still staged inactive server-side by the
          // publish-review gate regardless of this flag.
          isActive: true,
          // Launch QA U15 — only when the operator chose "Replace everything";
          // the default keeps an always-on playlist as the fallback.
          ...(replaceAlwaysOn ? { replaceAlwaysOn: true } : {}),
        };
        const groupSchedules = Array.from(selectedGroupIds).map((screenGroupId) => ({ ...base, screenGroupId }));
        // Double-sided displays (2026-09-16): never write a schedule row for
        // a side that MIRRORS its front. Such a side resolves the front's
        // schedules, so a row pointed at it would be written, stored and
        // ignored forever — the "editable field that reaches nothing" trap.
        // It still displays the content; it just does so through the front.
        //
        // This matters because a picked GROUP fans out to every member, and
        // a mirroring back panel is a member of its front's group.
        const publishableScreenIds = new Set(
          groupScreensIntoUnits((screens || []) as any[]).flatMap((u) =>
            publishTargetsForSides(u.sides),
          ),
        );
        const screenSchedules = Array.from(selectedScreenIds)
          .filter((screenId) => !coveredScreenIds.has(screenId))
          // An id we do not recognise is still published to — it is real
          // reach, and the wizard must not silently drop a target just
          // because the loaded list did not carry it.
          .filter(
            (screenId) =>
              publishableScreenIds.has(screenId) ||
              !(screens || []).some((s: any) => s?.id === screenId),
          )
          .map((screenId) => ({ ...base, screenId }));
        const schedules = [...groupSchedules, ...screenSchedules];
        // Run in parallel — schedules are independent, no cross-row deps.
        // For an Editor these are staged INACTIVE server-side (the publish
        // gate); capture their ids to bundle into the review submission.
        // The "one screen, two playlists" question was asked before the
        // playlist was created (launch QA U14) — see the top of handleCreate.
        // Each rule carries the ids the operator agreed to; a rule the server
        // finds would switch off something else is put back to them with the
        // server's own list, and is not sent unless they agree.
        const outcome = await sendReplacingRules<(typeof schedules)[number], ScheduleCreateBody>({
          targets: schedules,
          confirmed: confirmedDisplaced,
          create: (body) => createSchedule.mutateAsync(body),
          bodyFor: (rule, ids) => ({ ...rule, confirmedDisplacedScheduleIds: ids }),
          askAgain: async (displaced) => (await ask(
            describeScreenConflicts(
              conflictsFromRefusal(displaced, (screens || []) as never, (screenGroups || []) as never),
              name.trim() || 'this playlist', 'add-screens', { t: tConflict },
            ),
            { cancelLabel: tConflict('cancel') },
          )).proceed,
        });
        draftScheduleIds = outcome.added
          .map((a) => (a.result as { id?: string } | null)?.id)
          .filter((id): id is string => typeof id === 'string');
        if (outcome.failed.length > 0 || outcome.declined.length > 0) {
          // Honest about each target: which went on, which did not, and why.
          const nameOf = (rule: { screenId?: string; screenGroupId?: string }) =>
            rule.screenGroupId
              ? (screenGroups || []).find((g) => g.id === rule.screenGroupId)?.name || rule.screenGroupId
              : (screens || []).find((sc) => sc.id === rule.screenId)?.name || rule.screenId || '';
          const notAdded = [
            ...outcome.failed.map((f) => `${nameOf(f.target)} (${(f.error as { message?: string } | null)?.message || tDialogs('genericError')})`),
            ...outcome.declined.map((d) => `${nameOf(d)} (${tDialogs('rowDeclined')})`),
          ];
          throw new Error(tDialogs('wizardPartial', {
            added: outcome.added.length,
            total: schedules.length,
            names: notAdded.join('; '),
          }));
        }
      }

      // 3b. Editor (CONTRIBUTOR) publishing → Submit for Review instead of
      //     going live. The schedules just created are inactive drafts;
      //     bundle them + the playlist into a submission. An admin's approval
      //     flips the schedules to isActive=true (publishes). Admins skip
      //     this — their schedules already went live above.
      if (willSubmitForReview) {
        await createSubmission.mutateAsync({
          playlistIds: [playlistId],
          scheduleIds: draftScheduleIds,
          note: `Requesting publish of "${name.trim()}" to ${selectedScreenIds.size} screen${selectedScreenIds.size === 1 ? '' : 's'}.`,
          // notifyUserIds omitted → backend notifies every admin in the tenant.
        });
        qc.invalidateQueries({ queryKey: ['playlists'] });
        setCreating(false);
        await appAlert({
          title: tx('sentForReview'),
          message:
            tx('yourPlaylistWasCreatedAndSent'),
          tone: 'info',
        });
        onClose();
        return;
      }

      // 4. Refresh the playlists dashboard cache + the per-id cache so
      //    the parent page re-renders with the new row. The mutation
      //    hooks already invalidate on success, but we add explicit
      //    refetches here so the dashboard list is up to date the
      //    moment the wizard hands control back to the parent — no
      //    stale "loading…" or "blank list" flash.
      qc.invalidateQueries({ queryKey: ['playlists'] });
      qc.refetchQueries({ queryKey: ['playlists'] });
      qc.invalidateQueries({ queryKey: ['playlists', playlistId] });

      // 4b. USB drive destination: build the signed package and download it.
      //     The .zip goes onto the stick as-is (the player reads it without
      //     unzipping). A failure here never undoes the playlist — it is saved,
      //     and "Download to USB" on its page retries.
      if (usbDestination && canUsb) {
        const usbName = created.name || name.trim();
        try {
          await exportPlaylistToUsb({
            token: authToken,
            playlistId,
            playlistName: usbName,
            allowFolder: false,
            schedule: activateImmediately ? null : { daysOfWeek: schedDays.join(','), timeStart: schedTimeStart, timeEnd: schedTimeEnd },
          });
          await appAlert({ title: tUsb('destinationTitle'), message: tUsb('doneZip', { name: usbName }), tone: 'info' });
        } catch (usbErr) {
          await appAlert({ title: tUsb('destinationTitle'), message: usbFailureLabel(tUsb, usbErr), tone: 'danger' });
        }
      }

      if (syncDidNotSave) {
        await appAlert({
          title: tPl('syncNotSavedTitle'),
          message: tPl('syncNotSaved', { name: created.name || name.trim() }),
          tone: 'warn',
        });
      }

      // 5. Hand the operator back to the dashboard with the new playlist
      //    selected — INCLUDING the items just saved. The parent's
      //    handleSelect uses `pl.items` to seed its localItems state;
      //    when items is empty the editor renders blank until React
      //    Query refetches. By passing the items here the editor opens
      //    populated immediately — no flash of empty state.
      onCreated({
        id: playlistId,
        name: created.name || name.trim(),
        templateId: created.templateId ?? null,
        items: editorItems,
      });
      // Don't call onClose() here — onCreated is expected to either
      // dismiss or take over (deep-link into the playlist editor).
    } catch (err: any) {
      setCreating(false);
      await appAlert({
        title: savedForRecovery ? tx('playlistSavedPublishingFailed') : tx('couldntCreatePlaylist'),
        message: err?.message || tx('somethingWentWrongTryAgainOr'),
        tone: 'danger',
      });
      // A failed distribution leaves the saved source available for retry;
      // don't leave Create enabled to produce another duplicate playlist.
      if (savedForRecovery) onCreated(savedForRecovery);
    }
  };

  // ─── Animation styles ──────────────────────────────────────────────

  const scrimStyle: CSSProperties = {
    position: 'fixed',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: 'rgba(15, 23, 42, 0.4)',
    zIndex: 100,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 16,
    overflow: 'hidden',
    opacity: enterAnim ? 1 : 0,
    transition: 'opacity 150ms ease-out',
  };

  const panelStyle: CSSProperties = {
    position: 'relative',
    zIndex: 1,
    width: '100%',
    maxWidth: 800, // ~max-w-3xl
    maxHeight: '90vh',
    display: 'flex',
    flexDirection: 'column',
    backgroundColor: 'white',
    borderRadius: 20,
    boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.25)',
    transform: enterAnim ? 'scale(1)' : 'scale(0.96)',
    opacity: enterAnim ? 1 : 0,
    transition: 'opacity 150ms ease-out, transform 150ms ease-out',
  };

  // ─── Footer ────────────────────────────────────────────────────────

  const isLastStep = step === 5;
  // Step 1: Next disabled until name + type picked
  // Step 2: Next disabled until content picked
  // Steps 3/4: always enabled
  const nextDisabled =
    (step === 1 && !canAdvanceFromStep1) ||
    (step === 2 && !canAdvanceFromStep2) ||
    (step === 3 && fleetTemplateBlocked);

  // ─── Render ────────────────────────────────────────────────────────

  // 2026-05-26 — operator: "new playlist popup doesnt center when the
  // screen isnt maximized". Cause: inline mount + an ancestor with
  // `transform`/`filter`/`backdrop-filter` makes `position: fixed`
  // containing-block-relative to that ancestor instead of the
  // viewport. Standard React modal fix is to portal to document.body
  // so the dialog escapes any DashboardLayout / sidebar transform.
  if (typeof window === 'undefined') return null; // SSR guard
  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={tx('createNewPlaylist')}
      style={scrimStyle}
      onClick={(e) => {
        if (e.target === e.currentTarget) void tryClose();
      }}
    >
      <div style={panelStyle}>
        {/* Header */}
        <div className="px-6 pt-5 pb-4 flex items-start justify-between border-b border-slate-100">
          <div>
            <h2 className="text-xl font-bold text-slate-900">{tx('newPlaylist')}</h2>
            <p className="text-sm text-slate-500 mt-0.5">
              {tx('setUpAPlaylistTheScreens')}
            </p>
          </div>
          <button
            type="button"
            onClick={() => void tryClose()}
            disabled={creating}
            aria-label={tx('closeWizard')}
            className="text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg p-1.5 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Step indicator */}
        <StepIndicator step={step} highestVisited={highestVisited} onJump={jumpTo} />

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5 min-h-0">
          {step === 1 && (
            <Step1NameAndType
              name={name}
              setName={setName}
              kind={kind}
              setKind={setKind}
              nameInputRef={nameInputRef}
              onEnter={() => {
                if (canAdvanceFromStep1) goNext();
              }}
            />
          )}
          {step === 2 && kind === 'media' && (
            // Templates mixed into playlists (2026-12-11): a template can sit
            // among the media as one slide.
            <div className="flex items-center justify-end gap-2 mb-2" data-testid="wizard-add-template-slide">
              <span className="text-[11px] text-slate-500 hidden sm:inline">{tPl('addTemplateSlideHint')}</span>
              <AddTemplateSlideButton onClick={() => setShowTemplateSlidePicker(true)} />
            </div>
          )}
          {step === 2 && kind === 'media' && showTemplateSlidePicker && (
            <TemplateSlidePicker
              templates={templates as SlideTemplate[] | undefined}
              onPick={addTemplateSlide}
              onClose={() => setShowTemplateSlidePicker(false)}
            />
          )}
          {step === 2 && kind === 'media' && (
            <Step2Media
              assets={filteredAssets}
              folders={visibleFolders}
              breadcrumb={folderBreadcrumb}
              currentFolderId={currentFolderId}
              onFolderOpen={setCurrentFolderId}
              search={assetSearch}
              setSearch={setAssetSearch}
              filter={assetFilter}
              setFilter={setAssetFilter}
              selectedIds={selectedAssetIds}
              onToggle={toggleAsset}
              canUpload={user?.role !== 'RESTRICTED_VIEWER'}
              onUploaded={acceptUploadedAsset}
              onUploadBusy={setUploadBusy}
            />
          )}
          {step === 2 && kind === 'template' && (
            <Step2Template
              templates={visibleTemplates}
              search={templateSearch}
              setSearch={setTemplateSearch}
              filter={templateFilter}
              setFilter={setTemplateFilter}
              selectedId={selectedTemplateId}
              onSelect={setSelectedTemplateId}
              onName={(tName: string) => {
                if (!name.trim()) setName(tName);
              }}
              includeTouchTemplates={includeTouchTemplates}
              setIncludeTouchTemplates={setIncludeTouchTemplates}
              touchHiddenCount={(templates || []).filter(
                (t: any) =>
                  isTouchTemplate(t) &&
                  (templateFilter === 'all' ||
                    (templateFilter === 'custom' && !t.isSystem) ||
                    (templateFilter === 'system' && t.isSystem)),
              ).length}
            />
          )}
          {step === 3 && (
            <>
            {canPublishCompany && fleetQuery.isLoading && (
              <p role="status" className="mb-3 text-sm text-slate-500">{tc('loading')}</p>
            )}
            {canPublishCompany && fleetQuery.isError && (
              <div role="alert" className="mb-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
                {tc('loadFailed')}
                <button type="button" onClick={() => void fleetQuery.refetch()} className="ml-2 underline font-bold">{tc('tryAgain')}</button>
              </div>
            )}
            {isCorporate && (
              <div className="mb-4 flex flex-wrap items-center gap-2">
                <Segmented<'all' | 'local'>
                  ariaLabel={tc('scopeLabel')}
                  value={localScreensOnly ? 'local' : 'all'}
                  options={[{ value: 'all', label: tc('scopeAll') }, { value: 'local', label: tc('scopeLocal') }]}
                  onChange={(next) => {
                    const local = next === 'local';
                    if (localScreensOnly === local) return;
                    setLocalScreensOnly(local);
                    setScreenLocations([]);
                    setScreenSearch('');
                    setSelectedScreenIds(new Set());
                    setSelectedGroupIds(new Set());
                  }}
                />
              </div>
            )}
            {fleetTemplateBlocked && (
              <p role="alert" className="mb-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
                {tc('templateBlocked')}
              </p>
            )}
            <Step3Screens
              screens={filteredScreens}
              total={(screens || []).length}
              groups={visibleGroups}
              search={screenSearch}
              setSearch={setScreenSearch}
              locationFilter={companyScope ? <LocationFilter locations={fleet?.locations ?? []} value={screenLocations} onChange={setScreenLocations} /> : undefined}
              selectedIds={selectedScreenIds}
              selectedCount={blastRadius.screenCount}
              onToggleAll={companyScope ? () => {
                const ids = filteredScreens.filter((s) => !s.faceOfScreenId || s.faceContentMode === 'OWN').map((s) => s.id);
                const clearing = ids.length > 0 && ids.every((id) => selectedScreenIds.has(id));
                setSelectedScreenIds((previous) => {
                  const next = new Set(previous);
                  ids.forEach((id) => clearing ? next.delete(id) : next.add(id));
                  return next;
                });
                // Select-all is an explicit set of screens, not a future group fan-out.
                setSelectedGroupIds(new Set());
              } : undefined}
              canSetFaceMode={companyScope ? (screen) => screen.sourceTenant?.id === fleet?.root?.id : undefined}
              onToggle={toggleScreen}
              onPickGroup={(group: any) => {
                const ids: string[] = (group.screens || [])
                  .map((s: any) => s.id)
                  .filter(Boolean);
                if (!ids.length) return;
                // If every screen in the group is already selected → toggle off.
                // Otherwise → select all members. Operator gets one-click "all".
                const turningOff = ids.every((id) => selectedScreenIds.has(id));
                setSelectedScreenIds((prev) => {
                  const next = new Set(prev);
                  if (turningOff) ids.forEach((id) => next.delete(id));
                  else ids.forEach((id) => next.add(id));
                  return next;
                });
                // Track the GROUP itself so handleCreate emits ONE group-scoped
                // schedule (the manifest fans it out to every member) instead of
                // N per-screen rows that drift apart — the 1-of-N publish bug.
                setSelectedGroupIds((prev) => {
                  const next = new Set(prev);
                  if (turningOff) next.delete(group.id);
                  else next.add(group.id);
                  return next;
                });
              }}
              onSetFaceMode={(faceScreenId: string, mode: 'MIRROR' | 'OWN') => {
                setFaceMode.mutate({ id: faceScreenId, mode });
                // Switching a side back to "same as the front" retires any
                // selection it had: a mirroring side cannot carry its own
                // schedule, so leaving it ticked would promise a publish that
                // this wizard will (correctly) never write.
                if (mode === 'MIRROR') {
                  setSelectedScreenIds((prev) => {
                    if (!prev.has(faceScreenId)) return prev;
                    const next = new Set(prev);
                    next.delete(faceScreenId);
                    return next;
                  });
                }
              }}
              faceModePending={setFaceMode.isPending}
              onSkip={() => {
                setSelectedScreenIds(new Set());
                setSelectedGroupIds(new Set());
                goNext();
              }}
            />
            </>
          )}
          {/* Sync belongs beside the screen pick, because it is a statement
              ABOUT those screens — Greg asked for it here rather than only on
              the playlist afterwards. It lives at the wizard's mount rather
              than inside Step3Screens, because that component is also the Add
              screens dialog's picker, where there is no new playlist to sync.
              Only offered once at least one screen is picked: syncing nothing
              is a setting with no subject. */}
          {/* Not offered to an Editor (CONTRIBUTOR), 2026-12-11: PUT
              /playlists/:id/sync is admin-only, so the switch could only ever
              be refused — the admin who approves the draft turns it on. */}
          {step === 3 && !fleetPublish && !isContributor && selectedScreenIds.size + selectedGroupIds.size > 0 && (
            <div className="mt-4 rounded-xl border border-slate-200 p-3.5 flex items-start justify-between gap-4">
              <div className="min-w-0">
                <p className="text-sm font-bold text-slate-800">{tx('keepScreensInSync')}</p>
                <p className="text-xs text-slate-500 mt-0.5 leading-snug">
                  {tx('forAVideoWallOrSide')}
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={syncPlayback}
                aria-label={tx('keepScreensInSync')}
                onClick={() => setSyncPlayback((v) => !v)}
                className={`shrink-0 relative h-7 w-12 rounded-full transition-colors ${
                  syncPlayback ? 'bg-emerald-600' : 'bg-slate-300'
                }`}
              >
                <span
                  aria-hidden
                  className={`absolute top-1 h-5 w-5 rounded-full bg-white shadow transition-[left] ${
                    syncPlayback ? 'left-6' : 'left-1'
                  }`}
                />
              </button>
            </div>
          )}
          {step === 3 && canUsb && (
            <div className="mt-4 rounded-xl border border-slate-200 p-3.5 flex items-start justify-between gap-4" data-testid="wizard-usb-destination">
              <div className="min-w-0 flex items-start gap-3">
                <Usb className="w-5 h-5 mt-0.5 text-indigo-600 flex-shrink-0" aria-hidden />
                <div className="min-w-0">
                  <p className="text-sm font-bold text-slate-800">{tUsb('destinationTitle')}</p>
                  <p className="text-xs text-slate-500 mt-0.5 leading-snug">{tUsb('destinationBody')}</p>
                  {usbDestination && selectedScreenIds.size + selectedGroupIds.size === 0 && (
                    <p className="text-xs text-indigo-700 mt-1 leading-snug">{tUsb('destinationOnlyHint')}</p>
                  )}
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={usbDestination}
                aria-label={tUsb('destinationTitle')}
                onClick={() => setUsbDestination((v) => !v)}
                className={`shrink-0 relative h-7 w-12 rounded-full transition-colors ${
                  usbDestination ? 'bg-emerald-600' : 'bg-slate-300'
                }`}
              >
                <span
                  aria-hidden
                  className={`absolute top-1 h-5 w-5 rounded-full bg-white shadow transition-[left] ${
                    usbDestination ? 'left-6' : 'left-1'
                  }`}
                />
              </button>
            </div>
          )}
          {step === 4 && (
            <Step4Publish
              activate={effectiveActivate}
              companyPublish={fleetPublish}
              finishLabel={finishLabel}
              setActivate={setActivateImmediately}
              startDate={schedStartDate}
              setStartDate={setSchedStartDate}
              endDate={schedEndDate}
              setEndDate={setSchedEndDate}
              timeStart={schedTimeStart}
              setTimeStart={setSchedTimeStart}
              timeEnd={schedTimeEnd}
              setTimeEnd={setSchedTimeEnd}
              days={schedDays}
              toggleDay={toggleDay}
              // Resolved reach, not raw checkbox count — a picked group of 3
              // must not read as "1 screen" here either.
              screensPicked={blastRadius.screenCount}
              optimizationNotice={publicationOptimizationNotice(
                (assets ?? []).filter((asset: any) => selectedAssetIds.has(asset.id)),
                (screens ?? []).filter((screen: any) => selectedScreenIds.has(screen.id) ||
                  (screen.screenGroupId && selectedGroupIds.has(screen.screenGroupId))),
                tReach,
              )}
            />
          )}
          {step === 5 && (
            <Step5Review
              name={name.trim()}
              kind={kind!}
              itemCount={kind === 'media' ? selectedAssetItems.length : 0}
              template={selectedTemplate}
              blastRadius={blastRadius}
              reach={reach}
              activate={effectiveActivate}
              companyPublish={fleetPublish}
              schedDays={schedDays}
              schedTimeStart={schedTimeStart}
              schedTimeEnd={schedTimeEnd}
              schedStartDate={schedStartDate}
              schedEndDate={schedEndDate}
              willSubmitForReview={willSubmitForReview}
            />
          )}
        </div>

        {/* 2026-05-26 round 4 — Selected media drawer. Lives as a
            SIBLING of the body div so it pins to the bottom of the
            MODAL frame (not the body's scroll container). Operator:
            "your floating the bar and i can see below it, pin it to
            the bottom so the scrolling top section just scrolls into
            the editing area". Only renders during Step 2 / media kind
            / when items are picked. Footer below stays put. */}
        {step === 2 && kind === 'media' && selectedAssetItems.length > 0 && (
          <SelectedMediaDrawer
            items={selectedAssetItems}
            allAssets={assets || []}
            allTemplates={(templates as SlideTemplate[] | undefined) || []}
            onReorder={reorderAssets}
            onRemove={removeAssetItem}
            onDuration={setAssetDuration}
            onSetAll={setAllDurations}
            imageTransition={imageTransition}
            onImageTransition={(value) => {
              // The default applies to EVERY image, like "Set all": a row's
              // own pick is cleared so the list never disagrees with the menu
              // the operator just changed. A row can be changed again after.
              setImageTransition(value);
              setSelectedAssetItems((prev) => prev.map((i) => ({ assetId: i.assetId, durationMs: i.durationMs })));
            }}
            onItemTransition={(assetId, value) =>
              setSelectedAssetItems((prev) => prev.map((i) => (i.assetId === assetId ? { ...i, transitionType: value } : i)))}
          />
        )}

        {/* Footer */}
        <div className="px-6 py-4 border-t border-slate-100 flex items-center justify-between">
          <div>
            {step > 1 && (
              <button
                type="button"
                onClick={goBack}
                disabled={creating}
                className="inline-flex items-center px-3 py-2 text-sm font-semibold text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <ChevronLeft className="w-4 h-4 mr-1" />
                {tx('back')}
              </button>
            )}
          </div>
          <div className="flex items-center">
            <button
              type="button"
              onClick={() => void tryClose()}
              disabled={creating}
              className="px-3 py-2 text-sm font-semibold text-slate-500 hover:text-slate-800 hover:bg-slate-100 rounded-lg transition-colors mr-2 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {tx('cancel')}
            </button>
            {!isLastStep && (
              <button
                type="button"
                onClick={goNext}
                disabled={nextDisabled || creating}
                className="inline-flex items-center px-4 py-2 text-sm font-bold text-white bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-200 disabled:text-slate-400 disabled:cursor-not-allowed rounded-lg shadow-sm transition-colors"
              >
                {/* Selection count chip — pinned in the footer so the operator
                    always sees how many they've picked WITHOUT scrolling down to
                    the SelectedMediaDrawer (mobile bug: count below the fold,
                    2026-06-27). Only on Step 2 / media kind, only once they've
                    picked something. */}
                {step === 2 && kind === 'media' && selectedAssetItems.length > 0 && (
                  <span className="inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 mr-1.5 rounded-full bg-white/25 text-white text-[11px] font-bold leading-none">
                    {selectedAssetItems.length}
                  </span>
                )}
                {tx('next')}
                <ChevronRight className="w-4 h-4 ml-1" />
              </button>
            )}
            {isLastStep && (
              <button
                type="button"
                onClick={handleCreate}
                disabled={creating || reachBlocked || fleetTemplateBlocked}
                title={reachBlocked ? tx('pickAtLeastOneDayOr') : undefined}
                className="inline-flex items-center px-5 py-2 text-sm font-bold text-white bg-indigo-600 hover:bg-indigo-700 disabled:bg-indigo-400 disabled:cursor-not-allowed rounded-lg shadow-sm transition-colors"
              >
                {creating && !askingConflict ? (
                  <>
                    <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                    {willSubmitForReview ? tx('sending') : tx('creating')}
                  </>
                ) : (
                  <>
                    <Sparkles className="w-4 h-4 mr-2" />
                    {/* Honest label. A playlist created with no screens is a
                        real, useful outcome — but the button must not imply
                        it went live. (willSubmitForReview already implies
                        ≥1 screen, so those two never collide.) */}
                    {finishLabel}
                  </>
                )}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

// ─── Step 1 — Name + Type ──────────────────────────────────────────────

function Step1NameAndType({
  name,
  setName,
  kind,
  setKind,
  nameInputRef,
  onEnter,
}: {
  name: string;
  setName: (s: string) => void;
  kind: PlaylistKind | null;
  setKind: (k: PlaylistKind) => void;
  nameInputRef: React.RefObject<HTMLInputElement | null>;
  onEnter: () => void;
}) {
  const tx = useTranslations('playlistsPage.create');
  return (
    <div>
      <div className="mb-6">
        <label
          htmlFor="wizard-playlist-name"
          className="block text-xs font-bold text-slate-500 uppercase tracking-wider mb-2"
        >
          {tx('playlistName')}
        </label>
        <input
          ref={nameInputRef}
          id="wizard-playlist-name"
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value.slice(0, 64))}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              onEnter();
            }
          }}
          maxLength={64}
          placeholder={tx('eGCafeteriaLunchMenuFriday')}
          className="w-full px-4 py-3 text-base bg-white border-2 border-slate-200 rounded-xl outline-none focus:ring-4 focus:ring-indigo-100 focus:border-indigo-400 transition-shadow"
        />
        <div className="flex items-center justify-between mt-1.5">
          <p className="text-xs text-slate-400">{tx('aFriendlyNameYourTeamWill')}</p>
          <p className={`text-xs ${name.length >= 60 ? 'text-amber-600' : 'text-slate-400'}`}>
            {name.length}/64
          </p>
        </div>
      </div>

      <div>
        <p className="block text-xs font-bold text-slate-500 uppercase tracking-wider mb-3">
          {tx('whatKindOfPlaylist')}
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-2">
          <button
            type="button"
            onClick={() => setKind('media')}
            aria-pressed={kind === 'media'}
            className={`text-left p-5 rounded-2xl border-2 transition-all mr-0 sm:mr-3 mb-3 sm:mb-0 ${
              kind === 'media'
                ? 'border-indigo-500 bg-indigo-50 shadow-md ring-4 ring-indigo-100'
                : 'border-slate-200 bg-white hover:border-indigo-300 hover:bg-indigo-50/50'
            }`}
          >
            <div className="flex items-start">
              <div
                className={`w-12 h-12 rounded-xl flex items-center justify-center shrink-0 mr-4 transition-colors ${
                  kind === 'media' ? 'bg-indigo-600 text-white' : 'bg-indigo-100 text-indigo-600'
                }`}
              >
                <Play className="w-6 h-6" />
              </div>
              <div className="min-w-0">
                <p className="text-base font-bold text-slate-800 mb-1 flex items-center">
                  {tx('mediaPlaylist')}
                  {kind === 'media' && (
                    <CheckCircle2 className="w-4 h-4 ml-2 text-indigo-600" />
                  )}
                </p>
                <p className="text-xs text-slate-500 leading-relaxed">
                  {tx('aRollingSlideshowOfYourImages')}
                </p>
              </div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => setKind('template')}
            aria-pressed={kind === 'template'}
            className={`text-left p-5 rounded-2xl border-2 transition-all ${
              kind === 'template'
                ? 'border-violet-500 bg-violet-50 shadow-md ring-4 ring-violet-100'
                : 'border-slate-200 bg-white hover:border-violet-300 hover:bg-violet-50/50'
            }`}
          >
            <div className="flex items-start">
              <div
                className={`w-12 h-12 rounded-xl flex items-center justify-center shrink-0 mr-4 transition-colors ${
                  kind === 'template' ? 'bg-violet-600 text-white' : 'bg-violet-100 text-violet-600'
                }`}
              >
                <LayoutTemplate className="w-6 h-6" />
              </div>
              <div className="min-w-0">
                <p className="text-base font-bold text-slate-800 mb-1 flex items-center">
                  {tx('fromTemplate')}
                  {kind === 'template' && (
                    <CheckCircle2 className="w-4 h-4 ml-2 text-violet-600" />
                  )}
                </p>
                <p className="text-xs text-slate-500 leading-relaxed">
                  {tx('useALayoutWithLiveWidgets')}
                </p>
              </div>
            </div>
          </button>
        </div>
      </div>
    </div>
  );
}

// ─── Step 2 — Media ─────────────────────────────────────────────────────

function Step2Media({
  assets,
  folders,
  breadcrumb,
  currentFolderId,
  onFolderOpen,
  search,
  setSearch,
  filter,
  setFilter,
  selectedIds,
  onToggle,
  canUpload,
  onUploaded,
  onUploadBusy,
}: {
  assets: any[];
  folders: any[];
  breadcrumb: Array<{ id: string | null; name: string }>;
  currentFolderId: string | null;
  onFolderOpen: (id: string | null) => void;
  search: string;
  setSearch: (s: string) => void;
  filter: 'all' | 'images' | 'videos' | 'urls';
  setFilter: (f: 'all' | 'images' | 'videos' | 'urls') => void;
  selectedIds: Set<string>;
  onToggle: (id: string) => void;
  canUpload: boolean;
  onUploaded: (asset: CompletedAsset) => void;
  onUploadBusy: (busy: boolean) => void;
}) {
  const tx = useTranslations('playlistsPage.create');
  const tp = useTranslations('pillWavePlaylists');
  const filterChips: { id: typeof filter; label: string }[] = [
    { id: 'all', label: tx('all') },
    { id: 'images', label: tx('images') },
    { id: 'videos', label: tx('videos') },
    { id: 'urls', label: tx('urls') },
  ];
  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <div>
          <p className="text-base font-bold text-slate-800">{tx('pickTheMediaToPlay')}</p>
          <p className="text-xs text-slate-500 mt-0.5">
            {tx('tapAnyTileToAddIt')}
          </p>
        </div>
        <StatusPill tone="brand" icon={<Check className="w-3 h-3" aria-hidden />}>
          {tx('selected', { size: selectedIds.size })}
        </StatusPill>
      </div>

      {canUpload && <WizardMediaUpload folderId={currentFolderId} folderName={breadcrumb[breadcrumb.length - 1]?.name ?? tx('allFiles')} onUploaded={onUploaded} onBusy={onUploadBusy} />}

      {/* 2026-05-26 — Folder breadcrumb. Always shows "All folders"
          (root) at the start. Click any segment to hop back. Search
          mode hides the breadcrumb because search spans every folder.
          Operator: "you need to show the folders as well so i can
          select a folder if i want to find my content." */}
      {!search && (
        <div className="flex items-center flex-wrap text-xs text-slate-500 mb-3">
          <button
            type="button"
            onClick={() => onFolderOpen(null)}
            className={`inline-flex items-center px-2 py-1 rounded-md mr-1 transition-colors ${
              currentFolderId === null
                ? 'bg-indigo-100 text-indigo-700 font-bold'
                : 'hover:bg-slate-100 text-slate-500 font-semibold'
            }`}
          >
            <Home className="w-3.5 h-3.5 mr-1" />
            {tx('allFolders')}
          </button>
          {breadcrumb.map((b) => (
            <span key={b.id} className="inline-flex items-center">
              <ChevronRight className="w-3 h-3 text-slate-300 mr-1" aria-hidden />
              <button
                type="button"
                onClick={() => onFolderOpen(b.id)}
                className={`px-2 py-1 rounded-md mr-1 transition-colors ${
                  b.id === currentFolderId
                    ? 'bg-indigo-100 text-indigo-700 font-bold'
                    : 'hover:bg-slate-100 text-slate-500 font-semibold'
                }`}
              >
                {b.name}
              </button>
            </span>
          ))}
        </div>
      )}

      <div className="flex items-center mb-3">
        <div className="relative flex-1 mr-3">
          <Search className="absolute top-1/2 left-3 -translate-y-1/2 w-4 h-4 text-slate-300" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={search ? tx('searchingAllFolders') : tx('searchEveryFolder')}
            className="w-full pl-9 pr-3 py-2 text-sm border border-slate-200 rounded-lg outline-none focus:ring-2 focus:ring-indigo-400"
          />
        </div>
      </div>

      <div className="h-11 border-b border-slate-200 mb-4">
        <TabRow
          ariaLabel={tp('mediaKind')}
          value={filter}
          onChange={setFilter}
          tabs={filterChips.map((c) => ({ key: c.id, label: c.label }))}
        />
      </div>

      {/* Folder tiles — sit above the asset grid. Click opens the folder
          (recursive). Hidden in search mode (flat results). */}
      {!search && folders.length > 0 && (
        <div className="mb-4">
          <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-2">
            {tx('folders')}
          </p>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4">
            {folders.map((f: any) => (
              <button
                key={f.id}
                type="button"
                onClick={() => onFolderOpen(f.id)}
                className="text-left rounded-xl border-2 border-slate-200 hover:border-amber-300 hover:bg-amber-50/30 transition-all p-3 mr-2 mb-2"
              >
                <div className="flex items-start">
                  <div className="w-10 h-10 rounded-lg bg-amber-100 text-amber-700 flex items-center justify-center shrink-0 mr-3">
                    <Folder className="w-5 h-5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-bold text-slate-800 truncate">
                      {f.name || tx('untitledFolder')}
                    </p>
                    <p className="text-[10px] text-slate-400 mt-0.5">
                      {tx('openFolder')}
                    </p>
                  </div>
                </div>
              </button>
            ))}
          </div>
        </div>
      )}

      {assets.length === 0 ? (
        <div className="text-center py-12 border-2 border-dashed border-slate-200 rounded-xl">
          <ImageIcon className="w-12 h-12 text-slate-300 mx-auto mb-3" />
          <p className="text-sm font-semibold text-slate-600">
            {folders.length > 0 && !search
              ? tx('noFilesInThisFolder')
              : tx('noMatchingAssets')}
          </p>
          <p className="text-xs text-slate-400 mt-1">
            {folders.length > 0 && !search
              ? tx('openAFolderAboveOrUpload')
              : tx('tryClearingTheFilterOrUploading')}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4">
          {assets.map((a: any) => {
            const selected = selectedIds.has(a.id);
            const Icon = mimeIcon(a.mimeType);
            const name = a.originalName || a.title || tx('untitled');
            return (
              // 2026-05-26 — operator: "add the check boxes to the
              // assets so i know i cant select multipl units, just
              // match what we do on the main area already with the
              // little check boxes on the asset previews." Mirrors
              // the asset library's tile pattern (apps/web/src/app/
              // [schoolId]/assets/page.tsx line 939) — top-left
              // checkbox that's visible on hover OR when selected,
              // checked-state = filled indigo with Check icon. The
              // whole tile still clicks to toggle (familiar from the
              // previous wizard behavior), the checkbox is a visual
              // affordance.
              <div
                key={a.id}
                onClick={() => onToggle(a.id)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onToggle(a.id);
                  }
                }}
                aria-pressed={selected}
                aria-label={selected ? tx('deselect', { name }) : tx('select', { name })}
                className={`group relative text-left rounded-xl overflow-hidden border-2 transition-all mr-2 mb-2 cursor-pointer focus:outline-none focus:ring-2 focus:ring-indigo-400 ${
                  selected
                    ? 'border-indigo-500 shadow-md ring-2 ring-indigo-200'
                    : 'border-slate-200 hover:border-indigo-300'
                }`}
              >
                {/* Top-left checkbox — matches the asset library tile
                    style exactly. Hidden until hover OR selected (so
                    the grid doesn't look cluttered when nothing is
                    picked). */}
                <span
                  aria-hidden="true"
                  className={`absolute top-2 left-2 z-20 w-5 h-5 rounded flex items-center justify-center transition-all pointer-events-none ${
                    selected
                      ? 'bg-indigo-500 border border-indigo-500 opacity-100 scale-100'
                      : 'bg-white border border-slate-300 opacity-0 scale-90 group-hover:opacity-100 group-hover:scale-100 shadow-sm'
                  }`}
                >
                  {selected && <Check className="w-3.5 h-3.5 text-white" />}
                </span>

                <div className="aspect-video bg-slate-100 relative">
                  <MiniAssetThumb asset={a} showOrientation />
                  {/* Encode grade (2026-09-24): a video that will stutter on
                      the wall says so before it is picked. */}
                  <AssetEncodeBadge asset={a} variant="onImage" className="absolute top-2 right-2 z-20" />
                  {/* 2026-10-05 — not playing on screens yet / can't play. */}
                  <ScreenReadinessPill asset={a} variant="onImage" className="absolute bottom-1.5 left-1.5 z-20 max-w-[60%]" />
                </div>
                <div className="px-2 py-1.5 bg-white">
                  <div className="flex items-center">
                    <Icon className="w-3 h-3 text-slate-400 mr-1.5 shrink-0" />
                    <p className="text-[11px] font-semibold text-slate-700 truncate">
                      {name}
                    </p>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* 2026-05-26 round 4 — the Selected drawer left this component
          and now lives ALONGSIDE the modal body so it pins to the
          true bottom of the modal frame (not the body's scroll
          container). See <SelectedMediaDrawer /> rendered as a
          sibling of the body div in the wizard's main render. */}
    </div>
  );
}

// ─── Step 2 — Selected media drawer (pinned to modal bottom) ──────────

/**
 * SelectedMediaDrawer — the always-visible "what have I picked" panel
 * that lives below the modal body and above the footer. Operator:
 * "your floating the bar and i can see below it, pin it to the
 * bottom so the scrolling top section just scrolls into the editing
 * area, also keep all the same editing components we have in the
 * main area like dragging and dropping in order, applying the
 * seconds to everything, auto timing for videos, etc...we are
 * essentially moving the editing area into the wizard now".
 *
 * Mirrors the main playlist editor's row UX:
 *  - dnd-kit drag-drop reorder (same DndContext / SortableContext /
 *    arrayMove pattern as apps/web/src/app/[schoolId]/playlists/page.tsx
 *    line 1082)
 *  - Per-item duration input (seconds, 1-600 clamp)
 *  - Bulk "Set all to N sec" control at the top
 *  - Auto-detect video duration on add (probeVideoDuration in parent)
 *  - Remove button per row
 *
 * Mounted as a SIBLING of the body div in the wizard so it pins to
 * the bottom of the MODAL frame, not the body's scroll container.
 * The body div above shrinks to fit, drawer is fixed-height (capped
 * via max-h on inner ol), footer below stays put.
 */
export function SelectedMediaDrawer({
  items,
  allAssets,
  allTemplates = [],
  onReorder,
  onRemove,
  onDuration,
  onSetAll,
  imageTransition = DEFAULT_IMAGE_TRANSITION,
  onImageTransition,
  onItemTransition,
}: {
  items: Array<{ assetId: string; durationMs: number; transitionType?: WizardTransition; templateId?: string }>;
  allAssets: any[];
  /** Templates mixed into playlists (2026-12-11): what a slide row draws from. */
  allTemplates?: SlideTemplate[];
  onReorder: (event: DragEndEvent) => void;
  onRemove: (assetId: string) => void;
  onDuration: (assetId: string, seconds: number) => void;
  onSetAll: (seconds: number) => void;
  /** The playlist's default for images (2026-12-11). Omitted → no transition controls. */
  imageTransition?: WizardTransition;
  onImageTransition?: (value: WizardTransition) => void;
  onItemTransition?: (assetId: string, value: WizardTransition) => void;
}) {
  const tx = useTranslations('playlistsPage.create');
  // Bulk-set input state. Default 10 (image default); operator can
  // type any value 1-600 then hit Apply.
  const [bulkSeconds, setBulkSeconds] = useState<number>(10);
  // DEV-026 (Muse beta): a duration outside 1–600 s used to be clamped
  // silently. The clamp stays; now it is SAID, next to the inputs.
  const tDur = useTranslations('playlistsPage');
  const [clampNote, setClampNote] = useState<string | null>(null);
  const noteClamp = (raw: number) => {
    const r = clampItemSeconds(raw);
    setClampNote(r.clamped ? tDur('durationClamped', { min: MIN_ITEM_SECONDS, max: MAX_ITEM_SECONDS, seconds: r.seconds }) : null);
    return r.seconds;
  };
  const onRowDuration = (assetId: string, raw: number) => onDuration(assetId, noteClamp(raw));
  // The transition menu is offered only when at least one picked item is a
  // still slide — a videos-only playlist has nothing it would apply to.
  const anyStill = items.some((sel) => {
    if (sel.templateId) return true; // a template slide takes the image transition
    const a = (allAssets as Array<{ id?: string; mimeType?: string }>).find((x) => x.id === sel.assetId);
    return !!a && takesTransition(a.mimeType);
  });
  const showTransitions = !!onImageTransition && !!onItemTransition && anyStill;

  // Sensors mirror the main editor (page.tsx:1069). 2026-05-29 — this used
  // to be a single PointerSensor, which on iOS loses the race against
  // Safari's built-in long-press (text-select + copy/lookup menu fires
  // before dnd-kit can start the drag). Split into Mouse (distance:8,
  // desktop unchanged) + Touch (delay:150, tolerance:6, wins vs iOS
  // long-press) + Keyboard (a11y), matching the detail-page editor exactly.
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 8 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 150, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const itemIds = items.map((i) => i.assetId);

  // Full-size preview of one selected item (2026-09-21). Six slides named
  // "ChatGPT Image … (5).png" behind 48px thumbnails cannot be told apart, and
  // this list exists to get their ORDER right. Tracked by asset id, not index,
  // so a drag or a remove while it is open can never show the wrong slide.
  const [previewId, setPreviewId] = useState<string | null>(null);
  const previewable = items
    .map((sel) => allAssets.find((x: any) => x.id === sel.assetId))
    .filter(Boolean) as any[];
  const previewPos = previewId ? previewable.findIndex((a) => a.id === previewId) : -1;
  const previewAsset = previewPos >= 0 ? previewable[previewPos] : null;

  return (
    <div className="border-t-2 border-indigo-100 bg-white shadow-[0_-6px_16px_-6px_rgba(15,23,42,0.12)] px-6 pt-3 pb-3 shrink-0">
      {/* Header row with count + bulk-set control */}
      <div className="flex items-center justify-between gap-3 mb-2 flex-wrap">
        <p className="text-sm font-bold text-slate-800 inline-flex items-center gap-2">
          {tx('selectedMedia')}
          <StatusPill tone="brand">{items.length}</StatusPill>
          <span className="text-[11px] font-medium text-slate-500">{tx('dragToReorderPlaysTopTo')}</span>
        </p>
        {/* Bulk "Set all" control */}
        <div className="inline-flex items-center gap-1.5 bg-slate-50 border border-slate-200 rounded-lg px-2 py-1">
          <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">
            {tx('setAll')}
          </span>
          <input
            type="number"
            min={1}
            max={600}
            value={bulkSeconds}
            onChange={(e) => {
              const n = parseInt(e.target.value, 10);
              if (!isNaN(n)) setBulkSeconds(noteClamp(n));
            }}
            aria-label={tx('setDurationForEverySelectedItem')}
            className="w-14 text-xs text-right px-1.5 py-0.5 border border-slate-200 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-indigo-300"
          />
          <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
            {tx('sec')}
          </span>
          <button
            type="button"
            onClick={() => onSetAll(bulkSeconds)}
            className="ml-1 inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-bold bg-indigo-600 text-white hover:bg-indigo-700 transition-colors"
            title={tx('applyThisDurationToEveryImage')}
          >
            {tx('apply')}
          </button>
        </div>
      </div>

      {showTransitions && (
        <div className="flex items-center gap-2 mb-2 flex-wrap" data-testid="wizard-image-transition">
          <label htmlFor="wizard-image-transition" className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">
            {tDur('imageTransition')}
          </label>
          <select
            id="wizard-image-transition"
            value={imageTransition}
            onChange={(e) => { if (isWizardTransition(e.target.value)) onImageTransition!(e.target.value); }}
            className="min-h-9 text-xs font-semibold text-slate-700 bg-white border border-slate-200 rounded-md px-2 py-1 focus:outline-none focus:ring-2 focus:ring-indigo-300"
          >
            {WIZARD_TRANSITIONS.map((k) => <option key={k} value={k}>{tDur(TRANSITION_LABEL_KEY[k])}</option>)}
          </select>
          <span className="text-[11px] text-slate-500 leading-snug min-w-0 flex-1">{tDur('imageTransitionHelp')}</span>
        </div>
      )}

      {clampNote && (
        <p role="status" data-testid="duration-clamp-note" className="mb-1.5 text-[11px] font-semibold text-amber-700">
          {clampNote}
        </p>
      )}

      {/* dnd-kit sortable list — capped height with internal scroll
          so 20+ items don't push the picker grid off the modal. */}
      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onReorder}>
        <SortableContext items={itemIds} strategy={verticalListSortingStrategy}>
          <ol className="space-y-1.5 max-h-32 sm:max-h-44 overflow-y-auto pr-1">
            {items.map((sel, idx) => {
              if (sel.templateId) {
                return (
                  <SortableTemplateSlideRow
                    key={sel.assetId}
                    index={idx}
                    item={sel}
                    template={allTemplates.find((x) => x.id === sel.templateId) ?? null}
                    onDuration={onRowDuration}
                    onRemove={onRemove}
                  />
                );
              }
              const a = allAssets.find((x: any) => x.id === sel.assetId);
              if (!a) return null;
              return (
                <SortableMediaRow
                  key={sel.assetId}
                  index={idx}
                  item={sel}
                  asset={a}
                  onDuration={onRowDuration}
                  onRemove={onRemove}
                  onPreview={() => setPreviewId(a.id)}
                  slideTransition={showTransitions && takesTransition(a.mimeType)
                    ? { value: sel.transitionType ?? imageTransition, onChange: (v) => onItemTransition!(sel.assetId, v) }
                    : undefined}
                />
              );
            })}
          </ol>
        </SortableContext>
      </DndContext>
      {previewAsset && (
        <AssetPreviewOverlay
          url={assetPreviewUrl(previewAsset)}
          mimeType={previewAsset.mimeType}
          name={previewAsset.originalName || previewAsset.title || 'Untitled'}
          position={`${previewPos + 1} of ${previewable.length}`}
          onClose={() => setPreviewId(null)}
          onPrev={previewPos > 0 ? () => setPreviewId(previewable[previewPos - 1].id) : undefined}
          onNext={previewPos < previewable.length - 1 ? () => setPreviewId(previewable[previewPos + 1].id) : undefined}
        />
      )}
    </div>
  );
}

/**
 * SortableMediaRow — a single draggable row inside the drawer.
 * Uses dnd-kit's useSortable hook for transform + listeners.
 */
function SortableMediaRow({
  index,
  item,
  asset,
  onDuration,
  onRemove,
  onPreview,
  slideTransition,
}: {
  index: number;
  item: { assetId: string; durationMs: number };
  asset: any;
  onDuration: (assetId: string, seconds: number) => void;
  onRemove: (assetId: string) => void;
  onPreview: () => void;
  /** Still slides only; never passed for a video or audio row. */
  slideTransition?: { value: WizardTransition; onChange: (value: WizardTransition) => void };
}) {
  const tx = useTranslations('playlistsPage.create');
  const tRow = useTranslations('playlistsPage');
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: item.assetId,
  });
  const style: CSSProperties = {
    transform: DndCss.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.55 : 1,
    zIndex: isDragging ? 10 : 'auto',
  };
  const Icon = mimeIcon(asset.mimeType);
  const seconds = Math.round((item.durationMs || 0) / 1000);
  const isVideo = asset.mimeType?.startsWith('video/');
  const isAudio = asset.mimeType?.startsWith('audio/');
  // Video & audio play their full length, then advance/loop — the operator
  // can't truncate them, so the per-item row shows a read-only "Full length"
  // instead of an editable seconds box. (2026-06-16 operator feedback)
  const isAV = isVideo || isAudio;
  const mmss = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

  return (
    <li
      ref={setNodeRef}
      style={style}
      className={`flex items-center bg-slate-50 border border-slate-200 rounded-lg p-1.5 ${
        isDragging ? 'shadow-md ring-2 ring-indigo-200 bg-white' : ''
      }`}
    >
      {/* Drag handle — pointer cursor + grip icon. Listeners attached
          only here so the rest of the row's controls still work
          normally (input clicks, remove button, etc.). */}
      <button
        type="button"
        {...attributes}
        {...listeners}
        aria-label={tx('dragToReorder')}
        className="min-w-[44px] min-h-[44px] flex items-center justify-center text-slate-400 hover:text-slate-700 cursor-grab active:cursor-grabbing shrink-0 -ml-1 mr-0.5 touch-none"
      >
        <GripVertical className="w-5 h-5" />
      </button>
      <span className="inline-flex items-center justify-center w-5 h-5 rounded-md bg-indigo-100 text-indigo-700 text-[10px] font-bold shrink-0 mr-2">
        {index + 1}
      </span>
      {/* The thumbnail IS the preview button. The drag listeners live on the
          grip alone, so a click here is never the start of a drag. */}
      <button
        type="button"
        onClick={onPreview}
        aria-label={tx('previewItem', { name: asset.originalName || asset.title || tx('item'), n: index + 1 })}
        title={tx('clickToPreview')}
        className="w-12 h-8 rounded-md overflow-hidden bg-slate-100 shrink-0 mr-2 cursor-zoom-in ring-offset-1 hover:ring-2 hover:ring-indigo-300 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
      >
        <MiniAssetThumb asset={asset} />
      </button>
      <div className="min-w-0 flex-1 mr-2">
        <div className="flex items-center">
          <Icon className="w-3 h-3 text-slate-400 mr-1.5 shrink-0" />
          <p className="text-[11px] font-semibold text-slate-700 truncate">
            {asset.originalName || asset.title || tx('untitled')}
          </p>
          <AssetEncodeBadge asset={asset} interactive className="ml-1.5 shrink-0" />
          {isAV && (
            <span
              className="ml-1.5 text-[9px] font-bold text-indigo-600 bg-indigo-50 border border-indigo-100 rounded-sm px-1 leading-tight"
              title={tx('playsItsFullLengthDurationAuto')}
            >
              {tx('auto')}
            </span>
          )}
        </div>
        {/* 2026-10-05 — screens skip a video that is converting / can't play. */}
        <ScreenReadinessPill asset={asset} className="mt-0.5" />
        {/* 2026-12-11 — this slide's transition: the playlist's "Image
            transition" unless changed here. Under the name so it fits the
            row on a phone. Never rendered for video or audio. */}
        {slideTransition && (
          <select
            value={slideTransition.value}
            onChange={(e) => { if (isWizardTransition(e.target.value)) slideTransition.onChange(e.target.value); }}
            aria-label={tRow('itemTransitionAria', { name: asset.originalName || asset.title || 'item' })}
            className="mt-0.5 max-w-full text-[11px] font-medium text-slate-600 bg-white border border-slate-200 rounded px-1 py-0.5 focus:outline-none focus:ring-2 focus:ring-indigo-300"
          >
            {WIZARD_TRANSITIONS.map((k) => <option key={k} value={k}>{tRow(TRANSITION_LABEL_KEY[k])}</option>)}
          </select>
        )}
      </div>
      <div className="flex items-center mr-1">
        {isAV ? (
          // Read-only: a clip plays in full, the playlist then advances or
          // loops — there's no operator-set duration to edit.
          <span
            className="inline-flex items-center gap-1 whitespace-nowrap rounded-md bg-slate-100 px-2 py-1.5 text-[11px] font-semibold text-slate-500"
            title={tx('videoAudioPlayTheirFullLength')}
          >
            {tx('fullLength')}
            <span className="text-[10px] tabular-nums text-slate-400">{mmss}</span>
          </span>
        ) : (
          <>
            <input
              type="number"
              min={1}
              max={600}
              value={seconds || 1}
              onChange={(e) => {
                const n = parseInt(e.target.value, 10);
                if (!isNaN(n)) onDuration(item.assetId, n);
              }}
              aria-label={tx('durationFor', { name: asset.originalName || tx('item') })}
              className="w-12 text-xs text-right px-1.5 py-2 border border-slate-200 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-indigo-300"
            />
            <span className="text-[10px] font-bold text-slate-400 ml-1 uppercase tracking-wider">
              {tx('sec')}
            </span>
          </>
        )}
      </div>
      <button
        type="button"
        onClick={() => onRemove(item.assetId)}
        aria-label={tx('removeItem')}
        className="w-10 h-10 rounded-md flex items-center justify-center text-slate-400 hover:text-rose-600 hover:bg-rose-50"
      >
        <X className="w-4 h-4" />
      </button>
    </li>
  );
}

// ─── Step 2 — Template ──────────────────────────────────────────────────

function Step2Template({
  templates,
  search,
  setSearch,
  filter,
  setFilter,
  selectedId,
  onSelect,
  onName,
  includeTouchTemplates,
  setIncludeTouchTemplates,
  touchHiddenCount,
}: {
  templates: any[];
  search: string;
  setSearch: (s: string) => void;
  filter: 'all' | 'custom' | 'system';
  setFilter: (f: 'all' | 'custom' | 'system') => void;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onName: (name: string) => void;
  /** 2026-07-01 — touch kiosk templates (tap menus, check-in flows) are
   *  hidden by default since a playlist plays on a passive display. */
  includeTouchTemplates: boolean;
  setIncludeTouchTemplates: (v: boolean) => void;
  /** How many touch templates are currently hidden by the filter above —
   *  drives whether the "Show touch kiosks too" toggle is worth showing. */
  touchHiddenCount: number;
}) {
  const tx = useTranslations('playlistsPage.create');
  const tp = useTranslations('pillWavePlaylists');
  const filterChips: { id: typeof filter; label: string }[] = [
    { id: 'all', label: tx('all') },
    { id: 'custom', label: tx('myTemplates') },
    { id: 'system', label: tx('builtIn') },
  ];
  return (
    <div>
      <div className="flex items-center justify-between mb-3">
        <div>
          <p className="text-base font-bold text-slate-800">{tx('pickATemplate')}</p>
          <p className="text-xs text-slate-500 mt-0.5">
            {tx('layoutsComeWithLiveWidgetsClock')}
          </p>
        </div>
        {selectedId && (
          <StatusPill tone="brand" icon={<Check className="w-3 h-3" aria-hidden />}>{tx('templateSelected')}</StatusPill>
        )}
      </div>

      <div className="flex items-center mb-3">
        <div className="relative flex-1 mr-3">
          <Search className="absolute top-1/2 left-3 -translate-y-1/2 w-4 h-4 text-slate-300" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={tx('searchTemplates')}
            className="w-full pl-9 pr-3 py-2 text-sm border border-slate-200 rounded-lg outline-none focus:ring-2 focus:ring-violet-400"
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3 mb-4">
        <Segmented<typeof filter>
          ariaLabel={tp('templateKind')}
          value={filter}
          onChange={setFilter}
          options={[
            { value: filterChips[0].id, label: filterChips[0].label },
            { value: filterChips[1].id, label: filterChips[1].label },
            { value: filterChips[2].id, label: filterChips[2].label },
          ]}
        />
        {/* 2026-07-01 — touch kiosk templates (tap menus, check-in flows)
            are hidden by default: a playlist plays on a passive display,
            so mixing in touch-only experiences was the operator's exact
            complaint ("includes our touch menu's"). Escape hatch, not a
            hard exclusion — some operators DO want a kiosk template in
            rotation. */}
        {(includeTouchTemplates || touchHiddenCount > 0) && (
          <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-500 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={includeTouchTemplates}
              onChange={(e) => setIncludeTouchTemplates(e.target.checked)}
              className="w-3.5 h-3.5 accent-violet-500"
            />
            {tx('showTouchKiosksToo')}{touchHiddenCount > 0 && !includeTouchTemplates ? ` (${touchHiddenCount})` : ''}
          </label>
        )}
      </div>

      {templates.length === 0 ? (
        <div className="text-center py-12 border-2 border-dashed border-slate-200 rounded-xl">
          <LayoutTemplate className="w-12 h-12 text-slate-300 mx-auto mb-3" />
          <p className="text-sm font-semibold text-slate-600">{tx('noMatchingTemplates')}</p>
          <p className="text-xs text-slate-400 mt-1">
            {tx('createOneFromTheTemplatesPage')}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3">
          {templates.map((t: any) => {
            const selected = selectedId === t.id;
            const zoneCount = t._count?.zones || t.zones?.length || 0;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  onSelect(t.id);
                  onName(t.name);
                }}
                aria-pressed={selected}
                className={`relative text-left rounded-xl overflow-hidden border-2 transition-all mr-2 mb-2 bg-white ${
                  selected
                    ? 'border-violet-500 shadow-md ring-2 ring-violet-200'
                    : 'border-slate-200 hover:border-violet-300'
                }`}
              >
                <div className="bg-slate-50 flex items-center justify-center" style={{ minHeight: 110 }}>
                  {t.zones && t.zones.length > 0 ? (
                    <ScaledTemplateThumbnail
                      zones={t.zones}
                      screenWidth={t.screenWidth || 1920}
                      screenHeight={t.screenHeight || 1080}
                      bgImage={t.bgImage}
                      bgGradient={t.bgGradient}
                      bgColor={t.bgColor}
                      maxHeight={110}
                      freeze
                    />
                  ) : (
                    <LayoutTemplate className="w-10 h-10 text-slate-300" />
                  )}
                </div>
                {selected && (
                  <div className="absolute top-2 right-2 w-6 h-6 rounded-full bg-violet-600 flex items-center justify-center shadow-md">
                    <Check className="w-4 h-4 text-white" />
                  </div>
                )}
                <div className="px-3 py-2 border-t border-slate-100">
                  <p className="text-xs font-bold text-slate-700 truncate">{t.name}</p>
                  <div className="flex items-center mt-0.5">
                    <Layers className="w-3 h-3 text-slate-300 mr-1" />
                    <p className="text-[10px] text-slate-400">
                      {tx('zones', { screenWidth: t.screenWidth || 1920, screenHeight: t.screenHeight || 1080, zoneCount })}
                      {t.isSystem ? tx('builtIn2') : ''}
                    </p>
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ─── Step 3 — Screens ──────────────────────────────────────────────────

/**
 * One double-sided display, as ONE card (2026-09-16).
 *
 * Greg: "when creating the playlist for double sided it should be very easy
 * to say you want individual content and then assign the content to each side
 * of the display or say you want them combined."
 *
 * So the card asks exactly that, once, in two words each:
 *
 *   Same on both sides  →  tap the display. One tap, done. The back mirrors
 *                          the front, so nothing is scheduled for it and
 *                          nothing needs to be.
 *   Different per side  →  the card opens into Front and Back, each its own
 *                          tap target with its own content.
 *
 * ⚠️ THE MODE IS A PROPERTY OF THE DISPLAY, NOT OF THIS PLAYLIST, and the
 * copy says so out loud. Switching to "Different per side" changes what that
 * back panel shows from then on — it is not scoped to whatever the operator
 * happens to be publishing right now. Saying this in the card is the
 * difference between a control an operator trusts and one that surprises
 * them next week.
 */
function DoubleSidedUnitCard({
  unit,
  selectedIds,
  onToggle,
  onSetFaceMode,
  pending,
  readOnlyMode,
}: {
  unit: DisplayUnit<any>;
  selectedIds: Set<string>;
  onToggle: (id: string) => void;
  onSetFaceMode: (faceScreenId: string, mode: 'MIRROR' | 'OWN') => void;
  pending?: boolean;
  readOnlyMode?: boolean;
}) {
  const tx = useTranslations('playlistsPage.create');
  const combined = unit.sidesAreCombined;
  const selection = unitSelection(unit, selectedIds);
  const faces = unit.sides.filter((s) => s.index > 0);
  const primarySelected = selectedIds.has(unit.primary.id);

  const setAll = (mode: 'MIRROR' | 'OWN') => {
    for (const f of faces) onSetFaceMode(f.screen.id, mode);
  };

  return (
    <div
      className={`text-left rounded-xl border-2 transition-all p-3 mr-2 mb-2 ${
        selection === 'none'
          ? 'border-slate-200 bg-white'
          : 'border-emerald-500 bg-emerald-50/40 ring-2 ring-emerald-100'
      }`}
    >
      <div className="flex items-start">
        <div
          className={`w-10 h-10 rounded-lg flex items-center justify-center shrink-0 mr-3 ${
            selection === 'none' ? 'bg-slate-100 text-slate-500' : 'bg-emerald-600 text-white'
          }`}
        >
          <Layers className="w-5 h-5" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-bold text-slate-800 truncate">
            {unit.primary.name || tx('untitledScreen')}
          </p>
          {unit.primary.sourceTenant?.name && <p className="text-xs text-slate-500 mt-0.5">{unit.primary.sourceTenant.name}</p>}
          <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mt-1">
            {tx('doubleSidedSides', { count: unit.sides.length })}
          </p>
        </div>
      </div>

      {/* The one question. */}
      <div className="flex mt-2.5" role="group" aria-label={tx('howTheSidesGetContent')}>
        {(
          [
            { mode: 'MIRROR' as const, label: tx('sameOnBothSides') },
            { mode: 'OWN' as const, label: tx('differentPerSide') },
          ]
        ).map((opt, i) => {
          const active = combined === (opt.mode === 'MIRROR');
          return (
            <button
              key={opt.mode}
              type="button"
              aria-pressed={active}
              disabled={pending || readOnlyMode}
              title={readOnlyMode ? tx('sideSettingsAreManagedAtThis') : undefined}
              onClick={() => setAll(opt.mode)}
              className={`flex-1 min-h-[44px] px-2 py-2 text-[11px] font-bold ${
                i === 0 ? 'rounded-l-lg' : 'rounded-r-lg'
              } ${
                active ? 'bg-slate-800 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              } disabled:opacity-50`}
            >
              {opt.label}
            </button>
          );
        })}
      </div>

      {combined ? (
        <>
          <button
            type="button"
            aria-pressed={primarySelected}
            onClick={() => onToggle(unit.primary.id)}
            className={`w-full min-h-[44px] mt-2 rounded-lg border-2 px-3 py-2 text-xs font-bold ${
              primarySelected
                ? 'border-emerald-500 bg-emerald-600 text-white'
                : 'border-slate-200 bg-white text-slate-700 hover:border-emerald-300'
            }`}
          >
            {primarySelected ? (
              <span className="inline-flex items-center justify-center">
                <Check className="w-4 h-4 mr-1.5" />
                {tx('playingOnBothSides')}
              </span>
            ) : (
              tx('playThisOnBothSides')
            )}
          </button>
          <p className="text-[10px] text-slate-400 mt-1.5">
            {readOnlyMode ? tx('bothSidesShowThisPlaylistSide') : tx('bothSidesShowThisSwitchTo')}
          </p>
        </>
      ) : (
        <>
          <div className="mt-2">
            {unit.sides.map((side) => {
              const sel = selectedIds.has(side.screen.id);
              return (
                <button
                  key={side.screen.id}
                  type="button"
                  aria-pressed={sel}
                  // Named "<side> side", not just "Front"/"Back": the wizard
                  // footer already has a Back button, and a screen-reader
                  // user hearing two unqualified "Back"s cannot tell the
                  // navigation control from the panel they are assigning.
                  aria-label={tx('side', { label: side.label })}
                  onClick={() => onToggle(side.screen.id)}
                  className={`w-full min-h-[44px] mb-1.5 rounded-lg border-2 px-3 py-2 text-left ${
                    sel
                      ? 'border-emerald-500 bg-emerald-50'
                      : 'border-slate-200 bg-white hover:border-emerald-300'
                  }`}
                >
                  <span className="flex items-center">
                    <Monitor
                      className={`w-4 h-4 mr-2 ${sel ? 'text-emerald-600' : 'text-slate-400'}`}
                    />
                    <span className="text-xs font-bold text-slate-800 flex-1">{side.label}</span>
                    {sel && <Check className="w-4 h-4 text-emerald-600" />}
                  </span>
                </button>
              );
            })}
          </div>
          {selection !== 'all' && (
            // Honest, not alarming: a side left out is not broken, it just
            // keeps whatever it already had. Saying nothing here is how an
            // operator discovers a blank panel later.
            <p className="text-[10px] text-amber-700 mt-0.5">
              {selection === 'none'
                ? tx('neitherSideIsInThisPlaylist')
                : tx('theSideYouDidntPickKeeps')}
            </p>
          )}
        </>
      )}
    </div>
  );
}

/**
 * Exported 2026-09-16. Greg, pointing at this exact step: "when i hit add
 * screens it should pull up this menu for me to add more screens to my
 * playlist". The Screens tab's own picker is now THIS component rather than a
 * second one built beside it — same precedent as ScheduleWindowFields below,
 * which was extracted for the same reason (two hand-rolled copies of one
 * concept, one of them broken).
 *
 * THE `export` IS LOAD-BEARING: PlaylistDialogs imports this and Step4Publish
 * for the Screens tab's Add-screens dialog and the Schedule dialog. The
 * double-sided branch reintroduced this line unexported, so taking its side of
 * the conflict wholesale would have compiled and then broken both dialogs.
 *
 * Pure presentational: the parent owns search + selection.
 */
export function Step3Screens({
  screens,
  total,
  groups,
  search,
  setSearch,
  selectedIds,
  selectedCount,
  locationFilter,
  onToggleAll,
  canSetFaceMode,
  onToggle,
  onPickGroup,
  onSetFaceMode,
  faceModePending,
  onSkip,
}: {
  screens: any[];
  total: number;
  groups: any[];
  search: string;
  setSearch: (s: string) => void;
  selectedIds: Set<string>;
  selectedCount?: number;
  locationFilter?: ReactNode;
  onToggleAll?: () => void;
  canSetFaceMode?: (screen: WizardScreen) => boolean;
  onToggle: (id: string) => void;
  onPickGroup: (group: any) => void;
  onSetFaceMode: (faceScreenId: string, mode: 'MIRROR' | 'OWN') => void;
  faceModePending?: boolean;
  onSkip: () => void;
}) {
  const tx = useTranslations('playlistsPage.create');
  // 2026-05-26 — operator: "make sure the screen groups are visible
  // form the wizard." Filter to groups that have at least one screen
  // member — empty groups create no schedules so showing them is just
  // noise. Status counts drive the per-group "online" pill below.
  const groupsWithScreens = (groups || []).filter(
    (g: any) => Array.isArray(g.screens) && g.screens.length > 0,
  );
  // One physical display = one card, even when it is two Screen rows.
  // Ordinary screens come back as one-sided units, so the double-sided
  // feature is invisible on a fleet that has none.
  const units = groupScreensIntoUnits(screens as WizardScreen[]);
  const byLocation = new Map<string, { id: string; name: string | null; units: typeof units }>();
  for (const unit of units) {
    const location = unit.primary.sourceTenant;
    const key = location?.id ?? 'local';
    const section = byLocation.get(key) ?? { id: key, name: location?.name ?? null, units: [] };
    section.units.push(unit);
    byLocation.set(key, section);
  }
  const locationSections = [...byLocation.values()].sort((a, b) => (a.name ?? '').localeCompare(b.name ?? ''));
  const selectable = screens.filter((screen: WizardScreen) => !screen.faceOfScreenId || screen.faceContentMode === 'OWN');
  const allSelected = selectable.length > 0 && selectable.every((screen: WizardScreen) => selectedIds.has(screen.id));
  const someSelected = !allSelected && selectable.some((screen: WizardScreen) => selectedIds.has(screen.id));
  return (
    <div>
      <div className="flex flex-wrap items-start justify-between gap-3 mb-3">
        <div>
          <p className="text-base font-bold text-slate-800">{tx('whereShouldItPlay')}</p>
          <p className="text-xs text-slate-500 mt-0.5">
            {tx('pickAScreenGroupOneClick')}
          </p>
        </div>
        <div className="flex items-center gap-3 shrink-0">
          {onToggleAll && (
            <div className="inline-flex items-center gap-1 text-xs font-bold text-slate-700 min-h-[44px]">
              <SelectionCheckbox checked={allSelected} indeterminate={someSelected} label={tx('selectAll')} onChange={onToggleAll} disabled={!selectable.length} />
              <button type="button" onClick={onToggleAll} disabled={!selectable.length} className="min-h-[44px] disabled:opacity-50">{tx('selectAll')}</button>
            </div>
          )}
        <StatusPill tone="success" icon={<Monitor className="w-3 h-3" aria-hidden />}>
          {tx('ofScreens', { size: selectedCount ?? selectedIds.size, total })}
        </StatusPill>
        </div>
      </div>

      {/* Screen groups — sit above the individual screens grid. Click
          a group → selects every screen it contains (toggle behavior:
          if every screen in the group is already selected, clicking
          deselects them all). Layers icon + status counts match the
          /screens page card UI so it feels familiar. Operator:
          "make sure the screen groups are visible form the wizard." */}
      {groupsWithScreens.length > 0 && (
        <div className="mb-4">
          <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-2">
            {tx('screenGroups')}
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2">
            {groupsWithScreens.map((g: any) => {
              const memberIds = (g.screens || []).map((s: any) => s.id).filter(Boolean);
              const onlineCount = (g.screens || []).filter((s: any) => s.status === 'ONLINE').length;
              const allMembersSelected = memberIds.length > 0 && memberIds.every((id: string) => selectedIds.has(id));
              const someMembersSelected = !allMembersSelected && memberIds.some((id: string) => selectedIds.has(id));
              return (
                <button
                  key={g.id}
                  type="button"
                  onClick={() => onPickGroup(g)}
                  aria-pressed={allMembersSelected}
                  className={`text-left rounded-xl border-2 transition-all p-3 mr-2 mb-2 ${
                    allMembersSelected
                      ? 'border-emerald-500 bg-emerald-50/40 ring-2 ring-emerald-100'
                      : someMembersSelected
                        ? 'border-emerald-300 bg-emerald-50/20'
                        : 'border-slate-200 bg-white hover:border-emerald-300 hover:bg-emerald-50/30'
                  }`}
                >
                  <div className="flex items-start">
                    <div
                      className={`w-10 h-10 rounded-lg flex items-center justify-center shrink-0 mr-3 ${
                        allMembersSelected ? 'bg-emerald-600 text-white' : 'bg-emerald-100 text-emerald-700'
                      }`}
                    >
                      <Layers className="w-5 h-5" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-bold text-slate-800 truncate">{g.name || tx('group')}</p>
                      <div className="flex items-center mt-1">
                        <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">
                          {tx('screens', { count: memberIds.length })}
                        </span>
                        {onlineCount > 0 && (
                          <span className="text-[10px] text-emerald-600 ml-2 font-semibold">
                            {tx('online', { onlineCount })}
                          </span>
                        )}
                      </div>
                    </div>
                    {allMembersSelected && (
                      <div className="w-6 h-6 rounded-full bg-emerald-600 flex items-center justify-center shadow-sm shrink-0 ml-2">
                        <Check className="w-4 h-4 text-white" />
                      </div>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {total > 0 && (
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[180px]">
          <Search className="absolute top-1/2 left-3 -translate-y-1/2 w-4 h-4 text-slate-300" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={tx('searchIndividualScreens')}
            className="w-full pl-9 pr-3 py-2 text-sm border border-slate-200 rounded-lg outline-none focus:ring-2 focus:ring-emerald-400"
          />
          </div>
          {locationFilter}
        </div>
      )}

      {total > 0 && groupsWithScreens.length > 0 && (
        <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-2">
          {tx('individualScreens')}
        </p>
      )}

      {total === 0 ? (
        <div className="text-center py-12 border-2 border-dashed border-slate-200 rounded-xl">
          <Monitor className="w-12 h-12 text-slate-300 mx-auto mb-3" />
          <p className="text-sm font-semibold text-slate-600">{tx('noScreensPairedYet')}</p>
          <p className="text-xs text-slate-400 mt-1 mb-4">
            {tx('pairAScreenFirstFromThe')}
          </p>
          <button
            type="button"
            onClick={onSkip}
            className="px-4 py-2 text-xs font-bold text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors"
          >
            {tx('skipAssignLater')}
          </button>
        </div>
      ) : screens.length === 0 ? (
        <div className="text-center py-10 border-2 border-dashed border-slate-200 rounded-xl">
          <Search className="w-10 h-10 text-slate-300 mx-auto mb-3" />
          <p className="text-sm font-semibold text-slate-600">{tx('noScreensMatchTheSearch')}</p>
        </div>
      ) : (
        <>
          {locationSections.map((location) => (
          <section key={location.id} aria-label={location.name ? tx('screens2', { name: location.name }) : tx('individualScreens')} className="mb-4">
            {location.name && <h3 className="text-sm font-bold text-slate-700 mb-2">{location.name}</h3>}
          <div className="grid grid-cols-1 sm:grid-cols-2">
            {location.units.map((unit) => {
              // A double-sided display is ONE card that asks one question.
              if (unit.isMultiSided) {
                return (
                  <DoubleSidedUnitCard
                    key={unit.primary.id}
                    unit={unit}
                    selectedIds={selectedIds}
                    onToggle={onToggle}
                    onSetFaceMode={onSetFaceMode}
                    pending={faceModePending}
                    readOnlyMode={canSetFaceMode ? !canSetFaceMode(unit.primary) : false}
                  />
                );
              }
              const s = unit.primary as any;
              const selected = selectedIds.has(s.id);
              const online = s.status === 'ONLINE';
              return (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => onToggle(s.id)}
                  aria-pressed={selected}
                  className={`relative text-left rounded-xl border-2 transition-all p-3 mr-2 mb-2 ${
                    selected
                      ? 'border-emerald-500 bg-emerald-50/40 shadow-sm ring-2 ring-emerald-100'
                      : 'border-slate-200 bg-white hover:border-emerald-300 hover:bg-emerald-50/30'
                  }`}
                >
                  <div className="flex items-start">
                    <div
                      className={`w-10 h-10 rounded-lg flex items-center justify-center shrink-0 mr-3 ${
                        selected ? 'bg-emerald-600 text-white' : 'bg-slate-100 text-slate-500'
                      }`}
                    >
                      <Monitor className="w-5 h-5" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-bold text-slate-800 truncate">
                        {s.name || tx('untitledScreen')}
                      </p>
                      {s.sourceTenant?.name && <p className="text-xs text-slate-500 mt-0.5">{s.sourceTenant.name}</p>}
                      <div className="flex items-center mt-1">
                        {online ? (
                          <>
                            <Wifi className="w-3 h-3 text-emerald-500 mr-1" />
                            <span className="text-[10px] font-bold text-emerald-600 uppercase tracking-wider">
                              {tx('online2')}
                            </span>
                          </>
                        ) : (
                          <>
                            <WifiOff className="w-3 h-3 text-slate-300 mr-1" />
                            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                              {tx('offline')}
                            </span>
                          </>
                        )}
                        {s.resolution && (
                          <span className="text-[10px] text-slate-400 ml-2">{s.resolution}</span>
                        )}
                      </div>
                    </div>
                    {selected && (
                      <div className="w-6 h-6 rounded-full bg-emerald-600 flex items-center justify-center shadow-sm shrink-0 ml-2">
                        <Check className="w-4 h-4 text-white" />
                      </div>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
          </section>
          ))}
          <div className="text-center mt-2">
            <button
              type="button"
              onClick={onSkip}
              className="text-xs font-semibold text-slate-400 hover:text-slate-700"
            >
              {tx('skipAssignScreensLater')}
            </button>
          </div>
        </>
      )}
    </div>
  );
}

// ─── Shared schedule fields ───────────────────────────────────────────
//
// 2026-05-29 — extracted so the wizard's Step-4 schedule sub-form and the
// playlist-detail "Publish to Screens" bottom sheet share ONE markup. Before
// this, the two were hand-rolled separately: the detail sheet stacked its
// date/time inputs responsively (sm:flex-row) while the wizard packed them in
// a fixed non-wrapping row that sheared the end-time/end-date off the right
// edge at phone widths. Same concept, two code paths, one broken — now one.
//
// Pure presentational: parent owns all state. Every interactive control is a
// legitimate sibling (no nesting inside a <button>) so this can drop into a
// non-interactive container without hydration errors.
//
// Responsive rule (the actual fix): date + time rows are
// `flex-col sm:flex-row` with each input `flex-1 min-w-0`, so on a phone they
// stack and on desktop they sit side-by-side — never clipped.
// No `inset-*` / no flex `gap-*` collapse risk here (this surface is admin-
// only, but we follow the longhand convention regardless).
//
// 2026-09-21 — the four date/time controls are now split by POINTER TYPE, for
// the operator's report: "the date picker in schedule is kinda tiny...also i
// think we should have time picker menu but also be able to type it in".
//   • Fine pointer (desktop): our own TimeField / DateField. Safari's native
//     date popup is small and cannot be styled, and its native time input has
//     NO menu at all — there was nothing to pick from.
//   • Coarse pointer (phone / tablet): the NATIVE inputs stay. iOS and Android
//     already draw a big, well-tuned wheel, and a text field would pop the
//     on-screen keyboard over the dialog the operator is filling in.
// The value contract is identical on both paths ('' or HH:MM / '' or
// YYYY-MM-DD), so the three hosts of this component never see the difference.

const SCHED_ACCENT = {
  indigo: {
    dayOn: 'bg-indigo-600 text-white shadow-sm',
    dayOff: 'bg-white text-slate-400 border border-slate-200 hover:border-indigo-300',
    ring: 'focus:ring-indigo-500',
    quick: 'text-indigo-600',
  },
  sky: {
    dayOn: 'bg-sky-600 text-white shadow-sm',
    dayOff: 'bg-slate-100 text-slate-500 hover:bg-slate-200',
    ring: 'focus:ring-sky-500',
    quick: 'text-sky-600',
  },
} as const;

export function ScheduleWindowFields({
  days,
  onToggleDay,
  onSetDays,
  timeStart,
  setTimeStart,
  timeEnd,
  setTimeEnd,
  startDate,
  setStartDate,
  endDate,
  setEndDate,
  accent = 'indigo',
  showQuickPicks = false,
  showDateHelp = false,
  alwaysLabel = 'always-on',
  className = '',
}: {
  days: string[];
  onToggleDay: (d: string) => void;
  onSetDays?: (d: string[]) => void;
  timeStart: string;
  setTimeStart: (s: string) => void;
  timeEnd: string;
  setTimeEnd: (s: string) => void;
  startDate: string;
  setStartDate: (s: string) => void;
  endDate: string;
  setEndDate: (s: string) => void;
  accent?: keyof typeof SCHED_ACCENT;
  /** Weekdays / Weekends / Every-day shortcut row (detail Publish sheet). */
  showQuickPicks?: boolean;
  /** Plain-English "Active Mon→Fri" summary under the date range. */
  showDateHelp?: boolean;
  /** How the host surface labels its always-on option, for the P7 hint. */
  alwaysLabel?: string;
  className?: string;
}) {
  const tx = useTranslations('playlistsPage.create');
  const a = SCHED_ACCENT[accent];
  // LOCAL today, not `toISOString().slice(0,10)` — that is the UTC date, so
  // after ~5pm Pacific the floor jumped to tomorrow and the operator could not
  // schedule anything for the current day.
  const today = toLocalIsoDate(new Date());
  // Which control set to draw. Lazy, read once: these fields only ever mount
  // inside a dialog the operator has already opened on the client, so there is
  // no SSR pass to mismatch. jsdom has no matchMedia at all → the custom path,
  // which is what the component tests assert against.
  const [coarsePointer] = useState(
    () => typeof window !== 'undefined' && !!window.matchMedia?.('(pointer: coarse)').matches,
  );
  const { day: dayWord } = usePlaylistWords();
  const locale = useLocale();
  const fmtDate = (d: string) =>
    new Date(d + 'T00:00:00').toLocaleDateString(locale === 'en' ? undefined : locale, {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
    });

  return (
    <div className={className}>
      {/* Days of week — buttons wrap on narrow widths, ≥40px tall touch
          targets (was 24–29px). */}
      <p className="text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1.5">
        {tx('daysOfWeek')}
      </p>
      <div className="flex flex-wrap mb-1">
        {DAYS.map((d) => (
          <button
            key={d}
            type="button"
            onClick={() => onToggleDay(d)}
            aria-pressed={days.includes(d)}
            className={`mr-1 mb-1 px-3 min-h-[40px] text-[11px] font-bold rounded-lg transition-all ${
              days.includes(d) ? a.dayOn : a.dayOff
            }`}
          >
            {dayWord(d)}
          </button>
        ))}
      </div>
      {showQuickPicks && onSetDays && (
        <div className="flex flex-wrap mb-3 -mt-0.5">
          <button type="button" onClick={() => onSetDays(['Mon', 'Tue', 'Wed', 'Thu', 'Fri'])} className={`mr-3 mb-1 text-[11px] font-semibold ${a.quick} hover:underline`}>{tx('weekdays')}</button>
          <button type="button" onClick={() => onSetDays(['Sat', 'Sun'])} className={`mr-3 mb-1 text-[11px] font-semibold ${a.quick} hover:underline`}>{tx('weekends')}</button>
          <button type="button" onClick={() => onSetDays([...DAYS])} className={`mb-1 text-[11px] font-semibold ${a.quick} hover:underline`}>{tx('everyDay')}</button>
        </div>
      )}
      {/* P7 (live-test finding) — a window with no days picked is a schedule
          that runs ZERO days. Both hosts of this component (the wizard's
          Step-4 and the detail Publish sheet) also block their commit button
          while this stands; this is the inline guidance that says why, right
          where the operator can fix it. */}
      {days.length === 0 && (
        <div className="flex items-start rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-2 mb-3 mt-0.5">
          <span className="text-amber-600 font-bold mr-1.5 leading-none text-sm" aria-hidden>!</span>
          <p className="text-[11px] text-amber-800 leading-snug">
            {tx('noDaysPickedThisWindowWould')}{onSetDays ? tx('orUseAShortcut') : ''}{tx('orSwitchTo', { alwaysLabel })}
          </p>
        </div>
      )}
      {!showQuickPicks && days.length > 0 && <div className="mb-2" />}

      {/* Time of day — stacks on phone, row on sm:. flex-1 inputs never
          clip. */}
      <p className="text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1.5">
        {tx('timeOfDay')}
      </p>
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center mb-3">
        <label className="sr-only" htmlFor="swf-time-start">{tx('startTime')}</label>
        {coarsePointer ? (
          <input
            id="swf-time-start"
            type="time"
            value={timeStart}
            onChange={(e) => setTimeStart(e.target.value)}
            className={`flex-1 min-w-0 min-h-[44px] px-3 py-2 border border-slate-200 rounded-lg bg-white text-sm text-slate-700 outline-none focus:ring-2 ${a.ring}`}
          />
        ) : (
          <TimeField
            id="swf-time-start"
            value={timeStart}
            onChange={setTimeStart}
            ariaLabel={tx('startTime')}
            accent={accent}
            className="flex-1 min-w-0"
          />
        )}
        <span className="my-1 sm:my-0 sm:mx-2 text-[10px] font-bold text-slate-400 uppercase tracking-wider text-center">
          {tx('to')}
        </span>
        <label className="sr-only" htmlFor="swf-time-end">{tx('endTime')}</label>
        {coarsePointer ? (
          <input
            id="swf-time-end"
            type="time"
            value={timeEnd}
            onChange={(e) => setTimeEnd(e.target.value)}
            className={`flex-1 min-w-0 min-h-[44px] px-3 py-2 border border-slate-200 rounded-lg bg-white text-sm text-slate-700 outline-none focus:ring-2 ${a.ring}`}
          />
        ) : (
          <TimeField
            id="swf-time-end"
            value={timeEnd}
            onChange={setTimeEnd}
            ariaLabel={tx('endTime')}
            accent={accent}
            className="flex-1 min-w-0"
          />
        )}
      </div>

      {/* Date range (optional) — same stacked pattern. */}
      <p className="text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1.5">
        {tx('dateRange')}{' '}<span className="font-normal text-slate-400 normal-case italic">{tx('optional')}</span>
      </p>
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center">
        <label className="sr-only" htmlFor="swf-date-start">{tx('startDate')}</label>
        {coarsePointer ? (
          <input
            id="swf-date-start"
            type="date"
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
            min={today}
            className={`flex-1 min-w-0 min-h-[44px] px-3 py-2 border border-slate-200 rounded-lg bg-white text-sm text-slate-700 outline-none focus:ring-2 ${a.ring}`}
          />
        ) : (
          <DateField
            id="swf-date-start"
            value={startDate}
            onChange={setStartDate}
            min={today}
            ariaLabel={tx('startDate')}
            placeholder={tx('startDate')}
            accent={accent}
            className="flex-1 min-w-0"
          />
        )}
        <span className="my-1 sm:my-0 sm:mx-2 text-[10px] font-bold text-slate-400 uppercase tracking-wider text-center">
          {tx('through')}
        </span>
        <label className="sr-only" htmlFor="swf-date-end">{tx('endDate')}</label>
        {coarsePointer ? (
          <input
            id="swf-date-end"
            type="date"
            value={endDate}
            onChange={(e) => setEndDate(e.target.value)}
            min={startDate || today}
            className={`flex-1 min-w-0 min-h-[44px] px-3 py-2 border border-slate-200 rounded-lg bg-white text-sm text-slate-700 outline-none focus:ring-2 ${a.ring}`}
          />
        ) : (
          <DateField
            id="swf-date-end"
            value={endDate}
            onChange={setEndDate}
            min={startDate || today}
            ariaLabel={tx('endDate')}
            placeholder={tx('endDate')}
            accent={accent}
            className="flex-1 min-w-0"
          />
        )}
      </div>
      {showDateHelp ? (
        <p className="text-[10px] text-slate-500 mt-1.5 leading-tight">
          {!startDate && !endDate
            ? tx('startsImmediatelyAndRunsUntilYou')
            : startDate && !endDate
              ? tx('startsAndRunsUntilYouTurn', { startDate: fmtDate(startDate) })
              : !startDate && endDate
                ? tx('startsImmediatelyAndStopsOn', { endDate: fmtDate(endDate) })
                : tx('active', { startDate: fmtDate(startDate), endDate: fmtDate(endDate) })}
        </p>
      ) : (
        <p className="text-[10px] text-slate-400 mt-1">
          {tx('leaveTheDatesBlankToStart')}
        </p>
      )}
    </div>
  );
}

// ─── Step 4 — Publish ─────────────────────────────────────────────────

/**
 * Exported 2026-09-16. Greg: "the schedule should not show any screen, it
 * should show the current active schulde and if i hit edit or add schcule it
 * pulls up this screen" — this one. The Schedule tab's edit/add now opens it
 * instead of the Publish-to-Screens sheet, which was a screen picker wearing
 * the word Schedule.
 *
 * Pure presentational: the parent owns every value.
 */
export function Step4Publish({
  activate,
  setActivate,
  startDate,
  setStartDate,
  endDate,
  setEndDate,
  timeStart,
  setTimeStart,
  timeEnd,
  setTimeEnd,
  days,
  toggleDay,
  screensPicked,
  optimizationNotice,
  companyPublish,
  finishLabel,
}: {
  activate: boolean;
  setActivate: (b: boolean) => void;
  startDate: string;
  setStartDate: (s: string) => void;
  endDate: string;
  setEndDate: (s: string) => void;
  timeStart: string;
  setTimeStart: (s: string) => void;
  timeEnd: string;
  setTimeEnd: (s: string) => void;
  days: string[];
  toggleDay: (d: string) => void;
  screensPicked: number;
  optimizationNotice?: string | null;
  companyPublish?: boolean;
  /** What the button that finishes this reads: the sentence names it. */
  finishLabel: string;
}) {
  const tx = useTranslations('playlistsPage.create');
  const tc = useTranslations('companyPublish');
  if (companyPublish) return (
    <div>
      <p className="text-base font-bold text-slate-800 mb-1">{tc('stepTitle')}</p>
      <p className="text-sm text-slate-600 mb-3">{tc('stepBody')}</p>
      <p className="text-xs text-slate-500">{tc('stepNote')}</p>
      {optimizationNotice && <p role="status" className="mt-4 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-2 text-sm text-indigo-950">{optimizationNotice}</p>}
    </div>
  );
  return (
    <div>
      <p className="text-base font-bold text-slate-800 mb-1">{tx('publishing')}</p>
      <p className="text-xs text-slate-500 mb-4">
        {screensPicked === 0
          ? tx('noScreensWerePickedTheseSettings')
          : tx('theseRulesApplyToAllScreens', { screensPicked })}
      </p>
      {optimizationNotice && (
        <p role="status" className="mb-4 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-2 text-sm text-indigo-950">
          {optimizationNotice}
        </p>
      )}

      <button
        type="button"
        onClick={() => setActivate(true)}
        aria-pressed={activate}
        className={`w-full text-left p-4 rounded-xl border-2 transition-all mb-3 ${
          activate
            ? 'border-emerald-500 bg-emerald-50/40 ring-2 ring-emerald-100'
            : 'border-slate-200 hover:border-emerald-300'
        }`}
      >
        <div className="flex items-start">
          <div
            className={`w-10 h-10 rounded-lg flex items-center justify-center shrink-0 mr-3 ${
              activate ? 'bg-emerald-600 text-white' : 'bg-slate-100 text-slate-500'
            }`}
          >
            <Play className="w-5 h-5" />
          </div>
          <div className="flex-1">
            <p className="text-sm font-bold text-slate-800">{tx('activateImmediately2')}</p>
            <p className="text-xs text-slate-500 mt-0.5">
              {tx('startsTheMomentYouClickCreate', { button: finishLabel })}
            </p>
            {activate && (
              <div className="flex flex-wrap mt-2">
                <StatusPill tone="success" className="mr-2 mb-1" icon={<Play className="w-2.5 h-2.5" aria-hidden />}>
                  {tx('startsNow')}
                </StatusPill>
                <StatusPill tone="neutral" className="mr-2 mb-1">{tx('endsNever')}</StatusPill>
              </div>
            )}
          </div>
          {activate && (
            <div className="w-6 h-6 rounded-full bg-emerald-600 flex items-center justify-center shadow-sm shrink-0">
              <Check className="w-4 h-4 text-white" />
            </div>
          )}
        </div>
      </button>

      {/* 2026-05-29 — P0-6 fix: this card used to be a single <button> with
          the day-picker buttons + time/date inputs nested INSIDE it, which is
          invalid HTML (<button> in <button>) and threw a React hydration error
          on every load — hence the e.stopPropagation() on every control. Now
          the card is a <div role="radio">; the header is its own selector
          <button>, and the schedule controls are legitimate siblings via
          <ScheduleWindowFields>. No nesting, no stopPropagation band-aids. */}
      <div
        role="radio"
        aria-checked={!activate}
        className={`w-full rounded-xl border-2 transition-all ${
          !activate
            ? 'border-sky-500 bg-sky-50/40 ring-2 ring-sky-100'
            : 'border-slate-200 hover:border-sky-300'
        }`}
      >
        <button
          type="button"
          onClick={() => setActivate(false)}
          className="w-full text-left p-4 rounded-xl focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
        >
          <div className="flex items-start">
            <div
              className={`w-10 h-10 rounded-lg flex items-center justify-center shrink-0 mr-3 ${
                !activate ? 'bg-sky-600 text-white' : 'bg-slate-100 text-slate-500'
              }`}
            >
              <Calendar className="w-5 h-5" />
            </div>
            <div className="flex-1">
              <p className="text-sm font-bold text-slate-800">{tx('scheduleAWindow')}</p>
              <p className="text-xs text-slate-500 mt-0.5">
                {tx('pickSpecificDaysAndTimesThe')}
              </p>
            </div>
            {!activate && (
              <div className="w-6 h-6 rounded-full bg-sky-600 flex items-center justify-center shadow-sm shrink-0">
                <Check className="w-4 h-4 text-white" />
              </div>
            )}
          </div>
        </button>

        {!activate && (
          <ScheduleWindowFields
            accent="sky"
            className="px-4 pb-4 -mt-1"
            alwaysLabel={tx('activateImmediately')}
            days={days}
            onToggleDay={toggleDay}
            timeStart={timeStart}
            setTimeStart={setTimeStart}
            timeEnd={timeEnd}
            setTimeEnd={setTimeEnd}
            startDate={startDate}
            setStartDate={setStartDate}
            endDate={endDate}
            setEndDate={setEndDate}
          />
        )}
      </div>
    </div>
  );
}

// ─── Step 5 — Review ──────────────────────────────────────────────────

function Step5Review({
  name,
  kind,
  itemCount,
  template,
  blastRadius,
  reach,
  activate,
  schedDays,
  schedTimeStart,
  schedTimeEnd,
  schedStartDate,
  schedEndDate,
  willSubmitForReview,
  companyPublish,
}: {
  name: string;
  kind: PlaylistKind;
  itemCount: number;
  template: any;
  blastRadius: BlastRadius;
  reach: ReachWarning[];
  activate: boolean;
  schedDays: string[];
  schedTimeStart: string;
  schedTimeEnd: string;
  schedStartDate: string;
  schedEndDate: string;
  willSubmitForReview?: boolean;
  companyPublish?: boolean;
}) {
  const tx = useTranslations('playlistsPage.create');
  const tc = useTranslations('companyPublish');
  const { day: dayWord } = usePlaylistWords();
  const scheduleLabel = (() => {
    if (activate) {
      if (blastRadius.screenCount === 0) return tx('activateImmediatelyWhenScreensAreAssigned');
      return tx('startsNowEndsNever');
    }
    const parts: string[] = [];
    if (schedDays.length === 7) parts.push(tx('everyDay'));
    else if (schedDays.length > 0) parts.push(schedDays.map(dayWord).join(', '));
    else parts.push(tx('noDaysPicked'));
    parts.push(`${schedTimeStart}–${schedTimeEnd}`);
    if (schedStartDate || schedEndDate) {
      parts.push(`(${schedStartDate || tx('now')} → ${schedEndDate || tx('never')})`);
    }
    return parts.join(' · ');
  })();

  return (
    <div>
      <div className="flex items-center mb-4">
        <div className="w-10 h-10 rounded-xl bg-indigo-100 flex items-center justify-center mr-3">
          <Sparkles className="w-5 h-5 text-indigo-600" />
        </div>
        <div>
          <p className="text-base font-bold text-slate-800">{willSubmitForReview ? tx('readyToSendForReview') : companyPublish ? tc('reviewTitle') : tx('readyToCreate')}</p>
          <p className="text-xs text-slate-500">{willSubmitForReview ? tx('doubleCheckTheSummaryThenSend') : companyPublish ? tc('reviewBody') : tx('doubleCheckTheSummaryBelowThen')}</p>
        </div>
      </div>

      <div className="rounded-2xl border border-slate-200 overflow-hidden">
        <ReviewRow label={tx('name')} value={name || <em className="text-amber-600">{tx('noNameSet')}</em>} />
        <ReviewRow
          label={tx('type')}
          value={
            kind === 'media' ? (
              <span className="inline-flex items-center">
                <Play className="w-3.5 h-3.5 text-indigo-500 mr-1.5" />
                {tx('mediaPlaylist')}
              </span>
            ) : (
              <span className="inline-flex items-center">
                <LayoutTemplate className="w-3.5 h-3.5 text-violet-500 mr-1.5" />
                {tx('fromTemplate')}
              </span>
            )
          }
        />
        {kind === 'media' && (
          <ReviewRow
            label={tx('content')}
            value={tx('assets', { count: itemCount })}
          />
        )}
        {kind === 'template' && (
          <ReviewRow
            label={tx('template')}
            value={
              template ? (
                <span>
                  <span className="font-semibold">{template.name}</span>
                  <span className="text-slate-400">
                    {' '}· {template.screenWidth || 1920}×{template.screenHeight || 1080}
                  </span>
                </span>
              ) : (
                <em className="text-amber-600">{tx('notPicked')}</em>
              )
            }
          />
        )}
        <ReviewRow
          label={tx('schedule')}
          value={
            <span
              className={activate ? 'inline-flex items-center text-emerald-700' : 'inline-flex items-center text-sky-700'}
            >
              {activate ? (
                <Play className="w-3.5 h-3.5 mr-1.5" />
              ) : (
                <Calendar className="w-3.5 h-3.5 mr-1.5" />
              )}
              {scheduleLabel}
            </span>
          }
          last
        />
      </div>

      {/* Blast radius — replaces the old one-line "Screens" review row.
          Before commit the operator sees the REAL reach (a group of 3
          used to read as "1 selected"), can expand the actual names, and
          gets an amber warning the moment the selection resolves to
          nothing. Information, not a nag: no typed-confirm, no hold. */}
      <BlastRadiusSummary
        className="mt-3"
        radius={blastRadius}
        warnings={reach}
        requesting={willSubmitForReview}
        groupNoun={companyPublish ? 'location' : 'group'}
      />
      {blastRadius.screenCount === 0 && (
        <p className="text-xs text-slate-500 mt-2 text-center">
          {tx('youCanStillCreateItNow')}
        </p>
      )}

      <p className="text-xs text-slate-400 mt-3 text-center">
        {tx('youCanEditAnyOfThis')}
      </p>
    </div>
  );
}

function ReviewRow({
  label,
  value,
  last,
}: {
  label: string;
  value: React.ReactNode;
  last?: boolean;
}) {
  return (
    <div
      className={`flex items-start px-4 py-3 ${last ? '' : 'border-b border-slate-100'}`}
    >
      <div className="w-24 shrink-0">
        <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mt-0.5">
          {label}
        </p>
      </div>
      <div className="flex-1 text-sm text-slate-700 min-w-0">{value}</div>
    </div>
  );
}

export default PlaylistCreateWizard;
