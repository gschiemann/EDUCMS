"use client";

import { useRef, useEffect, useState, useCallback } from 'react';
import { flushSync } from 'react-dom';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { uploadAssetDirect } from '@/lib/direct-upload';
import { isLibraryImageFile } from '@/lib/upload-accept';
import { useDroppable } from '@dnd-kit/core';
import { useBuilderStore } from './useBuilderStore';
import { beginDesignWork, designWorkPage } from './upload-intent';
import { zoneVisibleInEditor } from './pages';
import { useTemplate } from '@/hooks/use-api';
import { TEMPLATE_DEFAULT_BG } from '@cms/api-types';
import { appAlert } from '@/components/ui/app-dialog';
import { BuilderZone } from './BuilderZone';
import { SelectionChrome } from './SelectionChrome';
import { canvasFrameStyle, type CanvasArea } from './canvas-frame-style';
import { CANVAS_SCALE_VAR, canvasScale } from './canvas-scale';
import { templateBackground } from '@/lib/template-background';
import { snapResize } from './snap-engine';
import { dragThresholdCrossed, groupMoveDelta, pointerDeltaPct } from './drag-math';
import type { ResizeHandle, SnapLine, Zone } from './types';
import { readMediaDimensions } from './media-sizing';
import { rotateResizeFrame } from './zone-geometry';
import { visualBox, type CanvasSize } from './rotated-bounds';
import { scaleZoneInVisualBox } from './visual-bounds';
import { edgeResize, fitsCanvas, limitDrag, minZoneSize, snapRespectsMinimum } from './resize-math';

interface Rect { x: number; y: number; width: number; height: number }
// A rubber-band selection in progress, in canvas percent, and the pointer that drew it.
interface Marquee { pointerId: number; startX: number; startY: number; currX: number; currY: number }

/**
 * A3 — bounding box of a set of zones, in template-percentage space. With
 * `canvas` (2026-12-12) a rotated zone counts with its rotated bounds, so the
 * group box encloses what is on the glass; without it, the stored boxes.
 */
export function boundingBoxOf(zones: Zone[], canvas?: CanvasSize): Rect {
  const boxes = canvas ? zones.map((z) => visualBox(z, canvas)) : zones;
  const left = Math.min(...boxes.map((z) => z.x));
  const top = Math.min(...boxes.map((z) => z.y));
  const right = Math.max(...boxes.map((z) => z.x + z.width));
  const bottom = Math.max(...boxes.map((z) => z.y + z.height));
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/**
 * A3 — pure scaling math for group resize. Given a zone's rect AT DRAG
 * START (`orig`), the group's bounding box AT DRAG START (`origBox`), and
 * the group's NEW bounding box after the handle moved (`newBox`), returns
 * the zone's new x/y/w/h scaled proportionally relative to origBox's
 * origin. Extracted as a pure, exported function so the group-resize
 * gesture's core math is unit-testable without mounting the full
 * dnd-kit + React-Query BuilderCanvas tree.
 */
export function scaleZoneInBox(orig: Rect, origBox: Rect, newBox: Rect): Rect {
  const scaleX = origBox.width > 0 ? newBox.width / origBox.width : 1;
  const scaleY = origBox.height > 0 ? newBox.height / origBox.height : 1;
  return {
    x: newBox.x + (orig.x - origBox.x) * scaleX,
    y: newBox.y + (orig.y - origBox.y) * scaleY,
    width: orig.width * scaleX,
    height: orig.height * scaleY,
  };
}

/**
 * BONUS (Wave A) — canvas-level file drop. Uploads each dropped image
 * through the SAME direct-to-storage client BuilderZone's per-zone drop
 * uses (src/lib/direct-upload.ts), then places one IMAGE zone per file centered on
 * the drop point (staggered +3%/+3% per extra file so a multi-drop
 * doesn't stack invisibly). Exported for the file-drop regression spec.
 * Returns the new zone ids (empty on upload failure — the operator gets
 * the same "couldn't upload" dialog as the zone-drop path).
 */
export async function placeDroppedImageFiles(
  files: File[],
  dropAt?: { x: number; y: number },
  /** Told when a finished upload is not placed (page switched / reloaded); the file is in the library. */
  onKeptInLibrary?: () => void,
): Promise<string[]> {
  const newIds: string[] = [];
  // Owner-reported bug (2026-12-13): a drop lands on the design AND page it
  // was dropped on — never on another page opened, another design, a reload
  // or a design the builder has left (upload-intent.ts). A drop ADDS a
  // picture, so it does not follow "Save as copy" onto the copy either: the
  // file is in the library and the operator is told.
  const design = beginDesignWork();
  for (let i = 0; i < files.length; i++) {
    try {
      // 2026-09-23 — direct to storage; the created asset's `fileUrl` (the old
      // multipart response had no `url`, so zones got an undefined source).
      const { fileUrl: url } = await uploadAssetDirect(files[i]);
      const dimensions = await readMediaDimensions(url, 'image');
      const st = useBuilderStore.getState();
      if (designWorkPage(design) === undefined) {
        // The picture is in the library; say so rather than drop it silently.
        onKeptInLibrary?.();
        return newIds;
      }
      const at = dropAt
        ? { x: Math.min(100, dropAt.x + i * 3), y: Math.min(100, dropAt.y + i * 3) }
        : undefined;
      const id = st.addMediaZone('image', url, dimensions, at);
      newIds.push(id);
    } catch (err) {
      console.error('Canvas drop upload failed:', err);
      await appAlert({
        title: "Couldn't upload that image",
        message: 'The upload failed. Check your connection or try a smaller file (under 50 MB) and try again.',
        tone: 'danger',
      });
      break;
    }
  }
  return newIds;
}

/**
 * Fallback room to leave for the floating bottom bar, used only until it
 * has been measured (and if it is ever missing). The real value comes
 * from the bar itself — see useBottomBarClearance — because a constant
 * here silently goes stale the first time someone adds a control to the
 * bar, and the failure mode is the toolbar disappearing under a tall
 * canvas, which is exactly the bug this exists to fix.
 */
export const BOTTOM_BAR_CLEARANCE = 84;

/**
 * Reserve the tallest measured selection bar for the current editor width.
 * Switching between image and text controls must not enlarge a portrait
 * canvas underneath the pointer at the end of a drag. A real container
 * resize starts a new measurement; taller controls still receive room.
 */
/**
 * 2026-12-12 (owner-reported) — the canvas area's free content box (client
 * size minus padding), so the frame can be fitted on both axes in pixels
 * (canvas-frame-style.ts `fitFrameSize`). Re-measured whenever the area
 * resizes — window, side panels, the bottom bar's reserved padding.
 */
function useCanvasArea(ref: React.RefObject<HTMLDivElement | null>): CanvasArea | null {
  const [area, setArea] = useState<CanvasArea | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const measure = () => {
      const cs = window.getComputedStyle(el);
      const width = el.clientWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0);
      const height = el.clientHeight - (parseFloat(cs.paddingTop) || 0) - (parseFloat(cs.paddingBottom) || 0);
      if (!(width > 0) || !(height > 0)) return;
      setArea((prev) => (prev && prev.width === width && prev.height === height ? prev : { width, height }));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return area;
}

function useBottomBarClearance(previewMode: boolean): number {
  const [clearance, setClearance] = useState(BOTTOM_BAR_CLEARANCE);
  useEffect(() => {
    if (previewMode) return;
    const el = document.querySelector('[data-builder-bottom-bar]') as HTMLElement | null;
    if (!el) return;
    let measuredWidth: number | undefined;
    const measure = () => {
      const r = el.getBoundingClientRect();
      if (!r.height) return;
      const parent = el.offsetParent as HTMLElement | null;
      const parentRect = parent?.getBoundingClientRect();
      const gap = parentRect ? parentRect.bottom - r.bottom : 12;
      const width = parentRect?.width ?? window.innerWidth;
      const sameWidth = width === measuredWidth;
      measuredWidth = width;
      const needed = Math.ceil(r.height + Math.max(0, gap) * 2);
      setClearance(previous => sameWidth ? Math.max(previous, needed) : needed);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    window.addEventListener('resize', measure);
    return () => { ro.disconnect(); window.removeEventListener('resize', measure); };
  }, [previewMode]);
  return previewMode ? 0 : clearance;
}

/**
 * A7 — human-readable label for a snap guide line. Canvas anchors get
 * names (Center / Edge / Thirds), element matches get semantics
 * (Center match / Equal spacing / Grid), and plain element-edge snaps
 * get REAL PIXELS — the stored percent-of-canvas converted through the
 * template's own screenWidth/screenHeight (what Canva shows instead of
 * a meaningless raw percentage). Exported for the A7 regression spec.
 */
export function guideLabelFor(line: SnapLine, screenWidth: number, screenHeight: number): string {
  const isCenterCanvas = line.kind === 'canvas' && Math.abs(line.position - 50) < 0.05;
  const isEdgeCanvas = line.kind === 'canvas' && (line.position < 0.05 || line.position > 99.95);
  if (isCenterCanvas) return 'Center';
  if (isEdgeCanvas) return 'Edge';
  if (line.kind === 'canvas') return 'Thirds';
  if (line.kind === 'center') return 'Center match';
  if (line.kind === 'equal-gap') return 'Equal spacing';
  if (line.kind === 'grid') return 'Grid';
  const dimPx = line.orientation === 'v' ? screenWidth : screenHeight;
  return `${Math.round((line.position / 100) * (dimPx || 0))}px`;
}

/**
 * A5 — resize modifiers. Returns the constrained rect when a modifier
 * constraint applies, or null when none does (caller falls through to
 * the plain per-edge resize + snap path, byte-for-byte the pre-A5
 * behavior).
 *
 * Rules (muscle memory shared with Canva/Figma/PowerPoint):
 *  - CORNER handles on IMAGE/LOGO/VIDEO zones keep the zone's aspect
 *    ratio by DEFAULT; holding shift releases the lock.
 *  - Corner handles on every other widget type: shift = lock aspect.
 *  - Alt mirrors the delta around the zone center (both opposite edges
 *    move symmetrically; the center stays put) — any handle, any type.
 *  - While a constraint is active, edge snapping is skipped (the
 *    constraint owns the geometry); the caller clears the guide lines.
 */
const ASPECT_DEFAULT_TYPES = new Set(['IMAGE', 'LOGO', 'VIDEO']);

export function resizeWithModifiers(
  orig: Rect,
  widgetType: string,
  handle: ResizeHandle,
  dx: number,
  dy: number,
  mods: { shiftKey: boolean; altKey: boolean },
): Rect | null {
  const isCorner = handle.length === 2;
  const aspectByDefault = isCorner && ASPECT_DEFAULT_TYPES.has(widgetType);
  const aspectLock = isCorner && (aspectByDefault ? !mods.shiftKey : mods.shiftKey);
  const fromCenter = mods.altKey;
  if (!aspectLock && !fromCenter) return null;

  // Alt doubles the effective delta — the opposite edge mirrors it.
  const f = fromCenter ? 2 : 1;
  let rawW = orig.width;
  let rawH = orig.height;
  if (handle.includes('e')) rawW = orig.width + dx * f;
  if (handle.includes('w')) rawW = orig.width - dx * f;
  if (handle.includes('s')) rawH = orig.height + dy * f;
  if (handle.includes('n')) rawH = orig.height - dy * f;

  // One documented floor: 0.1 % for media, 3 % otherwise (resize-math.ts).
  const minimum = minZoneSize(widgetType);
  let nw = Math.max(minimum, rawW);
  let nh = Math.max(minimum, rawH);
  if (aspectLock) {
    // Dominant pointer axis drives the scale; the other follows the
    // original ratio. Floored so neither dimension collapses below the
    // 3% minimum while keeping the ratio intact.
    const scaleW = rawW / orig.width;
    const scaleH = rawH / orig.height;
    let scale = Math.abs(scaleW - 1) >= Math.abs(scaleH - 1) ? scaleW : scaleH;
    scale = Math.max(scale, minimum / orig.width, minimum / orig.height);
    nw = orig.width * scale;
    nh = orig.height * scale;
  }

  let nx: number;
  let ny: number;
  if (fromCenter) {
    nx = orig.x + orig.width / 2 - nw / 2;
    ny = orig.y + orig.height / 2 - nh / 2;
  } else {
    nx = handle.includes('w') ? orig.x + orig.width - nw : orig.x;
    ny = handle.includes('n') ? orig.y + orig.height - nh : orig.y;
  }
  return { x: nx, y: ny, width: nw, height: nh };
}

/**
 * A4 — alt/option-drag duplicate. Duplicates every zone in `sourceIds`
 * (via the store's existing duplicateZone), resets each copy back to its
 * source's exact x/y (duplicateZone offsets +2/+2 for the Cmd-D case,
 * but an alt-drag copy must start 1:1 under the cursor so the drag
 * doesn't visibly jump), and selects the copies. The whole thing runs
 * inside ONE beginTransaction so the gesture is a single undo step —
 * the caller (onZonePointerDown) starts the move drag on the copies and
 * pointerup's endTransaction() closes it. Exported so the gesture's
 * store mutation is unit-testable without mounting the dnd-kit tree.
 * Returns the new copies' ids in the same order as sourceIds (skipping
 * any id that couldn't be duplicated).
 */
export function altDragDuplicate(sourceIds: string[]): string[] {
  const store = useBuilderStore.getState();
  const sources = sourceIds
    .map((id) => store.zones.find((z) => z.id === id))
    .filter((z): z is Zone => !!z && !z.locked);
  if (sources.length === 0) return [];
  store.beginTransaction();
  const newIds: string[] = [];
  const origPos: Record<string, { x: number; y: number }> = {};
  for (const src of sources) {
    const nid = useBuilderStore.getState().duplicateZone(src.id);
    if (nid) {
      newIds.push(nid);
      origPos[nid] = { x: src.x, y: src.y };
    }
  }
  useBuilderStore.getState().updateZones(newIds, (z) => origPos[z.id] ?? {});
  useBuilderStore.getState().select(newIds);
  return newIds;
}

/**
 * 2026-05-04 — Build a `<style>` block that scopes the per-template
 * brand kit's CSS custom properties (`--brand-primary`, fonts, etc.)
 * to the canvas root. Widgets that reference `var(--brand-*)` then
 * read FROM THIS TEMPLATE'S brand kit, not the global tenant theme.
 *
 * Why scope rather than write to :root? Because the dashboard chrome
 * already paints the global tenant brand on :root via
 * BrandStyleInjector. Writing per-template vars to :root would bleed
 * into the chrome (sidebar, toolbar) — totally wrong. Scoping to
 * `[data-template-canvas]` means only widgets inside the canvas
 * pick up the per-template overrides.
 */
function buildCanvasBrandVarsCss(brandKit: any): string | null {
  if (!brandKit || typeof brandKit !== 'object') return null;
  const palette = (brandKit.palette || {}) as Record<string, string | undefined>;
  const HEX_RE = /^#[0-9a-fA-F]{3,8}$/;
  const FONT_RE = /^[a-zA-Z0-9 \-_,'"]{1,80}$/;
  const decls: string[] = [];
  const safeColor = (key: string, val?: string) => {
    if (val && HEX_RE.test(val)) decls.push(`${key}: ${val}`);
  };
  safeColor('--brand-primary', palette.primary);
  safeColor('--brand-primary-hover', palette.primaryHover);
  safeColor('--brand-primary-active', palette.primaryActive);
  safeColor('--brand-primary-soft', palette.primarySoft);
  safeColor('--brand-primary-ink', palette.primaryInk);
  safeColor('--brand-accent', palette.accent);
  safeColor('--brand-accent-hover', palette.accentHover);
  safeColor('--brand-accent-soft', palette.accentSoft);
  safeColor('--brand-accent-ink', palette.accentInk);
  safeColor('--brand-ink', palette.ink);
  safeColor('--brand-ink-muted', palette.inkMuted);
  safeColor('--brand-surface', palette.surface);
  safeColor('--brand-surface-alt', palette.surfaceAlt);
  safeColor('--brand-border', palette.border);
  if (typeof brandKit.fontHeading === 'string' && FONT_RE.test(brandKit.fontHeading)) {
    decls.push(`--brand-font-heading: "${brandKit.fontHeading}", ui-sans-serif, system-ui, sans-serif`);
  }
  if (typeof brandKit.fontBody === 'string' && FONT_RE.test(brandKit.fontBody)) {
    decls.push(`--brand-font-body: "${brandKit.fontBody}", ui-sans-serif, system-ui, sans-serif`);
  }
  if (decls.length === 0) return null;
  return `[data-template-canvas="true"] { ${decls.join('; ')} }`;
}

type BellPeriod = { label: string; start: string; end?: string };
type CalendarEvent = { title: string; date: string; color?: string };

const DEFAULT_BELL_PERIODS: BellPeriod[] = [
  { label: 'Period 1', start: '8:00', end: '8:50' },
  { label: 'Period 2', start: '8:55', end: '9:45' },
  { label: 'Period 3', start: '9:50', end: '10:40' },
  { label: 'Lunch', start: '10:45', end: '11:15' },
  { label: 'Period 4', start: '11:20', end: '12:10' },
  { label: 'Period 5', start: '12:15', end: '1:05' },
  { label: 'Period 6', start: '1:10', end: '2:00' },
];

const DEFAULT_MENU_LINES = [
  'Monday: Pizza, Garden Salad, Fruit Cup',
  'Tuesday: Chicken Tacos, Spanish Rice',
  'Wednesday: Pasta Bar, Garlic Bread',
  'Thursday: Grilled Chicken, Mashed Potatoes',
  'Friday: Burgers, Fries, Coleslaw',
];

const DEFAULT_EVENTS: CalendarEvent[] = [
  { title: 'Spring Assembly', date: 'Today, 10:00 AM', color: '#6366f1' },
  { title: 'PTA Meeting', date: 'Tomorrow, 6:30 PM', color: '#f59e0b' },
  { title: 'Science Fair', date: 'This Week', color: '#22c55e' },
  { title: 'Staff Development Day', date: 'Next Week', color: '#ec4899' },
  { title: 'Spring Break Begins', date: 'Soon', color: '#0ea5e9' },
];
const DEFAULT_STATS = [
  { value: '97%', label: 'ATTENDANCE' },
  { value: '4.2', label: 'AVG GPA' },
  { value: '84', label: 'CLUBS' },
];
const DEFAULT_PERIODS = [
  { num: '1', name: 'Homeroom', time: '8:00 - 8:15' },
  { num: '2', name: 'English', time: '8:20 - 9:15' },
  { num: '3', name: 'Math', time: '9:20 - 10:15' },
  { num: '4', name: 'Science', time: '10:20 - 11:15' },
  { num: '5', name: 'Lunch', time: '11:20 - 12:00' },
  { num: '6', name: 'History', time: '12:05 - 1:00' },
  { num: '7', name: 'PE', time: '1:05 - 2:00' },
  { num: '8', name: 'Art', time: '2:05 - 3:00' },
];
const DEFAULT_BIRTHDAYS = ['Morgan P.', 'Samir K.', 'Ava L.'];
const DEFAULT_STUDENTS = [
  { name: 'Jordan Lee', reason: 'Perfect attendance + top math score' },
  { name: 'Maria Santos', reason: 'Kindness award' },
  { name: 'Tyler Chen', reason: 'Band district selection' },
  { name: 'Ava Patel', reason: 'Essay contest' },
];

function parseBellLine(line: string): BellPeriod {
  const [labelPart, restPart = ''] = line.split(':');
  const [start = '', end = ''] = restPart.split('-').map((part) => part.trim());
  return {
    label: labelPart?.trim() || 'Period',
    start,
    end: end || undefined,
  };
}

function normalizeBellSchedule(value: unknown): BellPeriod[] {
  if (Array.isArray(value)) {
    return value.map((p, idx) => ({
      label: String((p as any)?.label || `Period ${idx + 1}`),
      start: String((p as any)?.start || ''),
      end: (p as any)?.end ? String((p as any).end) : undefined,
    }));
  }
  if (typeof value === 'string' && value.trim()) {
    return value.split('\n').filter(Boolean).map(parseBellLine);
  }
  return DEFAULT_BELL_PERIODS.map((p) => ({ ...p }));
}

function normalizeMenuLines(value: unknown): string[] {
  if (typeof value === 'string' && value.trim()) return value.split('\n').filter(Boolean);
  return DEFAULT_MENU_LINES.slice();
}

function normalizeEvents(value: unknown): CalendarEvent[] {
  if (Array.isArray(value) && value.length) {
    return value.map((ev, idx) => ({
      title: String((ev as any)?.title || 'Event'),
      date: String((ev as any)?.date || ''),
      color: (ev as any)?.color || DEFAULT_EVENTS[idx % DEFAULT_EVENTS.length]?.color,
    }));
  }
  return DEFAULT_EVENTS.map((ev) => ({ ...ev }));
}

function normalizeArrayObjects(value: unknown, defaults: Array<Record<string, string>>) {
  if (Array.isArray(value) && value.length) {
    return value.map((item, idx) => ({ ...defaults[idx % defaults.length], ...(item as any) }));
  }
  return defaults.map((item) => ({ ...item }));
}

function normalizeStringArray(value: unknown, defaults: string[]) {
  if (Array.isArray(value) && value.length) return value.map((item) => String(item));
  return defaults.slice();
}

function mergeInlineConfigPatch(widgetType: string, current: Record<string, unknown>, patch: Record<string, any>) {
  const next: Record<string, any> = { ...current };

  for (const [key, value] of Object.entries(patch)) {
    const scheduleMatch = widgetType === 'BELL_SCHEDULE'
      ? key.match(/^schedule\.(\d+)\.(label|start|end)$/)
      : null;
    if (scheduleMatch) {
      const idx = Number(scheduleMatch[1]);
      const field = scheduleMatch[2] as keyof BellPeriod;
      const schedule = normalizeBellSchedule(next.schedule);
      schedule[idx] = { ...(schedule[idx] || { label: `Period ${idx + 1}`, start: '' }), [field]: String(value) };
      next.schedule = schedule;
      continue;
    }

    const eventMatch = widgetType === 'CALENDAR'
      ? key.match(/^events\.(\d+)\.(title|date)$/)
      : null;
    if (eventMatch) {
      const idx = Number(eventMatch[1]);
      const field = eventMatch[2] as keyof CalendarEvent;
      const events = normalizeEvents(next.events);
      events[idx] = { ...(events[idx] || { title: 'Event', date: '' }), [field]: String(value) };
      next.events = events;
      continue;
    }

    const menuMatch = widgetType === 'LUNCH_MENU'
      ? key.match(/^menu\.(\d+)\.(day|items)$/)
      : null;
    if (menuMatch) {
      const idx = Number(menuMatch[1]);
      const field = menuMatch[2];
      const lines = normalizeMenuLines(next.menu);
      const [day = '', ...rest] = (lines[idx] || '').split(':');
      const items = rest.join(':').trim();
      lines[idx] = field === 'day'
        ? `${String(value)}${items ? `: ${items}` : ''}`
        : `${day.trim() || 'Day'}: ${String(value)}`;
      next.menu = lines.join('\n');
      continue;
    }

    if (widgetType === 'TICKER' && key === 'text') {
      const text = String(value);
      next.text = text;
      next.messages = text.split(/\n|\u2022/).map((part) => part.trim()).filter(Boolean);
      continue;
    }

    const statMatch = widgetType === 'STATS' ? key.match(/^stats\.(\d+)\.(value|label)$/) : null;
    if (statMatch) {
      const idx = Number(statMatch[1]);
      const field = statMatch[2];
      const stats = normalizeArrayObjects(next.stats, DEFAULT_STATS);
      stats[idx] = { ...(stats[idx] || DEFAULT_STATS[idx % DEFAULT_STATS.length]), [field]: String(value) };
      next.stats = stats;
      continue;
    }

    const periodMatch = widgetType === 'SCHEDULE_GRID' ? key.match(/^periods\.(\d+)\.(num|name|time)$/) : null;
    if (periodMatch) {
      const idx = Number(periodMatch[1]);
      const field = periodMatch[2];
      const periods = normalizeArrayObjects(next.periods, DEFAULT_PERIODS);
      periods[idx] = { ...(periods[idx] || DEFAULT_PERIODS[idx % DEFAULT_PERIODS.length]), [field]: String(value) };
      next.periods = periods;
      continue;
    }

    const birthdayMatch = widgetType === 'BIRTHDAYS' ? key.match(/^birthdays\.(\d+)$/) : null;
    if (birthdayMatch) {
      const idx = Number(birthdayMatch[1]);
      const birthdays = normalizeStringArray(next.birthdays, DEFAULT_BIRTHDAYS);
      birthdays[idx] = String(value);
      next.birthdays = birthdays;
      continue;
    }

    const studentMatch = widgetType === 'HONOR_ROLL' ? key.match(/^students\.(\d+)\.(name|reason)$/) : null;
    if (studentMatch) {
      const idx = Number(studentMatch[1]);
      const field = studentMatch[2];
      const students = normalizeArrayObjects(next.students, DEFAULT_STUDENTS);
      students[idx] = { ...(students[idx] || DEFAULT_STUDENTS[idx % DEFAULT_STUDENTS.length]), [field]: String(value) };
      next.students = students;
      continue;
    }

    if (widgetType === 'ATTENDANCE' && (key === 'presentPct' || key === 'totalStudents')) {
      const parsed = key === 'presentPct'
        ? Number.parseFloat(String(value).replace('%', ''))
        : Number.parseInt(String(value).replace(/[^\d]/g, ''), 10);
      next[key] = Number.isFinite(parsed) ? parsed : next[key];
      continue;
    }

    next[key] = value;
  }

  return next;
}

/**
 * B26 (owner-reported 2026-12-12) — the keyboard-focus ring for zones.
 *
 * A Tab-focused zone matched :focus-visible and drew nothing: the zone's
 * inline `outline` (none, or the selection ring) beats any stylesheet rule.
 * So the ring is its own layer — an `::after` drawn over the widget inside the
 * zone — and it is deliberately NOT the selection ring:
 *   selection = solid indigo, outside the zone (SelectionChrome / zone outline)
 *   focus     = dashed amber with a dark inner line, inside the zone edge
 * Both can show at once. Delete / arrows / Ctrl+D act on the SELECTION, never
 * on focus (Shortcuts dialog: "Remove selected"); Enter on a focused zone
 * selects it (Shift/Ctrl/Cmd+Enter adds it), so the two marks tell the
 * operator exactly what a key will act on.
 *
 * `!important` throughout: the app's reset styles every `::after` with a
 * specificity-boosted selector (`:not(#\#):not(#\#)::after { border: 0 solid }`)
 * that outranks any plain attribute selector — measured in Chromium.
 *
 * A focused group-resize handle gets the same amber, as an outline.
 *
 * Sizes are CSS pixels of the canvas frame, which is sized in real pixels at
 * every zoom (canvas-frame-style.ts), so the ring reads the same at 50 % and
 * 200 %. Editor-only: the player never renders BuilderCanvas.
 */
export const ZONE_FOCUS_RING_CSS = `
[data-template-canvas] [data-zone-id]:focus-visible::after {
  content: '' !important;
  position: absolute !important;
  top: 0 !important;
  left: 0 !important;
  width: 100% !important;
  height: 100% !important;
  box-sizing: border-box !important;
  border: 3px dashed #f59e0b !important;
  box-shadow: inset 0 0 0 2px #1e293b !important;
  border-radius: 2px !important;
  pointer-events: none !important;
  z-index: 2147483000 !important;
}
[data-template-canvas] [data-group-selection-box] button:focus-visible {
  outline: 3px solid #f59e0b !important;
  outline-offset: 2px !important;
}
`;

export function BuilderCanvas() {
  // dnd-kit drop target. BuilderShell.handleDragEnd checks
  // `over.id === 'builder-canvas'` to know whether to add a zone, but
  // before this fix the canvas wasn't registered as a droppable at all
  // â€” so palette / variant drags resolved to `over === null` and the
  // dropped widget never landed on the canvas. Operator could drag a
  // widget tile across the canvas surface and nothing would place.
  // Critical bug for the headline template-builder feature.
  const { setNodeRef: setDroppableRef } = useDroppable({ id: 'builder-canvas' });
  // Atomic selectors â€” BuilderCanvas paints every frame of every drag,
  // so subscribing to the whole store was forcing re-renders on every
  // unrelated state tick (e.g. isDirty flag flipping). Per-key lets
  // Zustand skip the render entirely when nothing this component cares
  // about changed.
  const allZones = useBuilderStore((s) => s.zones);
  const activeSceneId = useBuilderStore((s) => s.activeSceneId);
  // Phase D2.5 — only render zones belonging to the active scene plus
  // "shared" zones (sceneId == null). The store still holds every zone
  // across every scene; this is purely the editor's viewport filter so
  // hit-tests, multi-select, marquee, etc. all match what's visible.
  // When activeSceneId is itself null (operator clicked the "Shared"
  // pseudo-scene at the bottom of the panel) we render ONLY shared
  // zones — that's how the operator audits "always-on" content.
  const zones = allZones.filter((z) => zoneVisibleInEditor(z, activeSceneId));
  /**
   * "This template is still blank" — 2026-09-11.
   *
   * The builder's ONLY onboarding copy was gated on `zones.length === 0`, which
   * NEVER fired for the user it was written for: creating a template seeds one
   * full-screen `EMPTY` zone (templates/page.tsx), so a brand-new template has
   * `zones.length === 1`. A first-time operator got a white canvas, one
   * unexplained rectangle, and no guidance whatsoever — that is a real demo the
   * operator lost.
   *
   * Blank means "nothing has been placed yet": no zones at all, or exactly the
   * untouched placeholder the create path seeds.
   */
  const isBlankTemplate =
    zones.length === 0 ||
    (zones.length === 1 && (zones[0] as any)?.widgetType === 'EMPTY');
  const meta = useBuilderStore((s) => s.meta);
  const selectedIds = useBuilderStore((s) => s.selectedIds);
  const zoom = useBuilderStore((s) => s.zoom);
  const gridSize = useBuilderStore((s) => s.gridSize);
  const showGrid = useBuilderStore((s) => s.showGrid);
  const snapEnabled = useBuilderStore((s) => s.snapEnabled);
  const showGuides = useBuilderStore((s) => s.showGuides);
  const previewMode = useBuilderStore((s) => s.previewMode);
  const select = useBuilderStore((s) => s.select);
  const updateZone = useBuilderStore((s) => s.updateZone);
  const updateZones = useBuilderStore((s) => s.updateZones);
  const beginTransaction = useBuilderStore((s) => s.beginTransaction);
  // A2 — close the drag's transaction on pointerup so a subsequent,
  // unrelated commit=true call (e.g. typing in a Properties field right
  // after a drag) doesn't get silently coalesced into the drag's already-
  // closed history entry.
  const endTransaction = useBuilderStore((s) => s.endTransaction);
  // 2026-05-04 — per-template brand kit. Read here so the canvas can
  // inject `--brand-*` CSS vars that override the global tenant theme
  // FOR THIS TEMPLATE ONLY. Widgets read these vars and re-paint
  // automatically when the operator adopts a brand kit.
  const templateId = useBuilderStore((s) => s.templateId);
  const { data: template } = useTemplate(templateId);
  const brandKit = (template as any)?.brandKit ?? null;
  const brandVarsCss = buildCanvasBrandVarsCss(brandKit);

  const canvasRef = useRef<HTMLDivElement>(null);
  const [dragState, setDragState] = useState<
    | { mode: 'move'; zoneId: string; startX: number; startY: number; origs: Record<string, Zone> }
    | { mode: 'resize'; zoneId: string; handle: ResizeHandle; startX: number; startY: number; orig: Zone }
    | { mode: 'rotate'; zoneId: string; centerX: number; centerY: number; startAngle: number; rotation: number }
    // A3 — group resize. `box` is the selection's bounding rect at drag
    // start; `origs` holds every selected zone's own rect at drag start
    // so each one can be scaled proportionally relative to `box`'s
    // origin as the handle moves.
    | { mode: 'group-resize'; handle: ResizeHandle; startX: number; startY: number; box: Rect; origs: Record<string, Zone> }
    | null
  >(null);
  const [marqueeState, setMarqueeState] = useState<Marquee | null>(null);
  const [activeSnapLines, setActiveSnapLines] = useState<SnapLine[]>([]);
  const [hoverFromDrag, setHoverFromDrag] = useState(false);

  // Belt + suspenders for the Width / Height NumField crash:
  // when the operator clears Height and starts typing a new value,
  // the buffered string may briefly be empty (handled in NumField)
  // OR a small intermediate digit (e.g. "1" before "1920"). Either
  // path, `screenHeight: 0` would yield aspectRatio = Infinity and
  // some browsers crash the tab when CSS aspect-ratio churns
  // through Infinity / NaN. Guard here so the canvas always lays
  // out something sane while the operator is mid-edit.
  const bottomBarClearance = useBottomBarClearance(previewMode);
  const tCanvas = useTranslations('builderCanvas');
  const tUpload = useTranslations('builderPanel');
  const canvasAreaRef = useRef<HTMLDivElement>(null);
  const canvasArea = useCanvasArea(canvasAreaRef);

  const aspectRatio = meta.screenHeight > 0 && Number.isFinite(meta.screenWidth) && Number.isFinite(meta.screenHeight)
    ? meta.screenWidth / meta.screenHeight
    : 16 / 9;

  const gesturePointer = useRef<number | null>(null);
  // Move drags (2026-12-13, owner-reported bugs): has the press travelled past
  // the 4 px threshold yet, and the pointer position of the event that
  // started the drag, applied as soon as the move listeners are attached.
  const moveEngagedRef = useRef(false);
  const pendingMovePointerRef = useRef<{ x: number; y: number } | null>(null);
  const captureGesture = useCallback((e: React.PointerEvent) => {
    // The move drag starts from BuilderZone's 4 px threshold with a POINTERMOVE
    // event, whose `button` is -1 (only `buttons` carries the held key). Refusing
    // it left every widget unmovable after #175 (2026-10-27).
    const primaryHeld = e.button === 0 || (e.button === -1 && (e.buttons & 1) === 1);
    if (!primaryHeld || e.isPrimary === false) return false;
    gesturePointer.current = e.pointerId;
    // Capture on the stable canvas: crossing a directory iframe must not swallow release.
    try { canvasRef.current?.setPointerCapture?.(e.pointerId); } catch { /* detached pointer */ }
    return true;
  }, []);

  const onZonePointerDown = useCallback((e: React.PointerEvent, zoneId: string, _mode?: 'move', origin?: { x: number; y: number }) => {
    if (!captureGesture(e)) return;
    e.preventDefault();
    // A drag that BuilderZone starts after its 4 px threshold brings the press
    // position: measure from there (the threshold is already crossed) and
    // apply this event's position once the listeners are up. A press that
    // starts the drag directly gets the same threshold below, in onMove.
    const startX = origin ? origin.x : e.clientX;
    const startY = origin ? origin.y : e.clientY;
    moveEngagedRef.current = !!origin;
    pendingMovePointerRef.current = origin ? { x: e.clientX, y: e.clientY } : null;
    // A drag that BuilderZone starts from its threshold begins inside a
    // POINTERMOVE, which React renders as low-urgency work: the effect below
    // that listens for the release would attach in a later task. A busy page
    // delivers the queued press, move and release in one burst, and the
    // release then found nobody listening — the selection landed late and the
    // drag stayed open, so the next Escape threw the move away. Rendering this
    // one state change at once puts the listeners up before this returns.
    const startMove = (next: NonNullable<typeof dragState>) => {
      if (origin) flushSync(() => setDragState(next));
      else setDragState(next);
    };
    const additive = e.shiftKey || e.metaKey || e.ctrlKey;
    // 2026-12-12 (owner-reported) — read the selection FRESH. BuilderZone
    // starts a body drag from its 4 px threshold listener, which holds the
    // handler from before its own pointerdown selected the zone; with that
    // stale list a Shift-drag toggled the just-added zone back out.
    const selectedIds = useBuilderStore.getState().selectedIds;
    const alreadySelected = selectedIds.includes(zoneId);

    // A4 — alt/option-drag peels off a COPY and drags it, leaving the
    // original(s) in place — the fastest repetition gesture in every
    // design tool (menu rows, sponsor logos, stat tiles). If the pressed
    // zone is part of the current multi-selection, the whole selection
    // duplicates and drags together; otherwise just the pressed zone.
    // altDragDuplicate opens the transaction (single undo step for
    // duplicate + drag combined); pointerup's endTransaction closes it.
    if (e.altKey && !additive) {
      const sourceIds = alreadySelected && selectedIds.length > 0 ? selectedIds : [zoneId];
      const newIds = altDragDuplicate(sourceIds);
      if (newIds.length > 0) {
        const stateZones = useBuilderStore.getState().zones;
        const origs: Record<string, Zone> = {};
        for (const id of newIds) {
          const z = stateZones.find((zz) => zz.id === id);
          if (z) origs[id] = { ...z };
        }
        // The drag's primary zone is the COPY of the zone the operator
        // actually pressed; fall back to the first copy.
        const pressedIdx = sourceIds.indexOf(zoneId);
        const primaryId = (pressedIdx >= 0 && newIds[pressedIdx]) || newIds[0];
        startMove({ mode: 'move', zoneId: primaryId, startX, startY, origs });
        return;
      }
      // Nothing duplicable (all locked) — fall through to normal move.
    }

    // A modifier press ADDS an unselected zone; it never removes one here —
    // a press on a selected zone may be the start of a group drag, and the
    // click that follows a press without a drag does the toggle-off
    // (BuilderZone onClick). Toggling here as well removed the zone twice.
    if (!alreadySelected) select([zoneId], additive);
    beginTransaction();
    const selectionForDrag = alreadySelected ? selectedIds : additive ? Array.from(new Set([...selectedIds, zoneId])) : [zoneId];
    const origs: Record<string, Zone> = {};
    for (const id of selectionForDrag) {
      const z = zones.find(zz => zz.id === id);
      if (z && !z.locked) origs[id] = { ...z };
    }
    startMove({ mode: 'move', zoneId, startX, startY, origs });
  }, [zones, selectedIds, select, beginTransaction, captureGesture]);

  const onResizePointerDown = useCallback((e: React.PointerEvent, zoneId: string, handle: ResizeHandle) => {
    if (!captureGesture(e)) return;
    e.preventDefault();
    e.stopPropagation();
    // A3 — single-zone handles come from SelectionChrome, which BuilderCanvas
    // only mounts for a single selection, so this path stays single-zone
    // resize exactly as before. Previously this ALSO collapsed a multi-selection down
    // to one zone the instant a handle was touched; now the group case
    // is handled entirely by onGroupResizePointerDown below, so this
    // callback no longer needs to (and doesn't) reset selection when
    // it's already a single-zone selection.
    if (!selectedIds.includes(zoneId) || selectedIds.length !== 1) select([zoneId]);
    const orig = zones.find(z => z.id === zoneId);
    if (!orig) return;
    beginTransaction();
    setDragState({ mode: 'resize', zoneId, handle, startX: e.clientX, startY: e.clientY, orig: { ...orig } });
  }, [zones, selectedIds, select, beginTransaction, captureGesture]);

  const onRotatePointerDown = useCallback((e: React.PointerEvent, zoneId: string) => {
    if (!captureGesture(e)) return;
    e.preventDefault(); e.stopPropagation();
    const zone = zones.find(z => z.id === zoneId);
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!zone || zone.locked || !rect) return;
    const centerX = rect.left + (zone.x + zone.width / 2) / 100 * rect.width;
    const centerY = rect.top + (zone.y + zone.height / 2) / 100 * rect.height;
    const rotation = Number(zone.defaultConfig?._zoneRotation) || 0;
    beginTransaction();
    setDragState({ mode: 'rotate', zoneId, centerX, centerY, rotation, startAngle: Math.atan2(e.clientY - centerY, e.clientX - centerX) });
  }, [zones, beginTransaction, captureGesture]);

  // A3 — group resize. Fired from the ONE shared bounding-box handle
  // set BuilderCanvas renders when selectedIds.length > 1 (see the
  // groupBox render block below). Captures every selected zone's rect
  // at drag start plus the box itself so pointermove can scale each
  // zone proportionally relative to the box's anchor corner/edge.
  const onGroupResizePointerDown = useCallback((e: React.PointerEvent, handle: ResizeHandle) => {
    if (!captureGesture(e)) return;
    e.preventDefault();
    e.stopPropagation();
    const selected = zones.filter((z) => selectedIds.includes(z.id) && !z.locked);
    if (selected.length < 2) return;
    // Rotated members count with their rotated bounds — the same box the
    // group chrome draws.
    const box = boundingBoxOf(selected, { width: meta.screenWidth, height: meta.screenHeight });
    const origs: Record<string, Zone> = {};
    for (const z of selected) origs[z.id] = { ...z };
    beginTransaction();
    setDragState({ mode: 'group-resize', handle, startX: e.clientX, startY: e.clientY, box, origs });
  }, [zones, selectedIds, beginTransaction, captureGesture, meta.screenWidth, meta.screenHeight]);

  // Owner-reported bug (2026-12-12): the group handles were focusable buttons
  // inside an aria-hidden box — Tab landed on controls a screen reader could
  // not see. They are real controls now: arrow keys resize the group from the
  // focused handle (1 %, Shift 10 %, Alt 0.1 %), one undo step per press,
  // with the same edge rule, floor and rotated-footprint scaling as the
  // pointer path (one shared set of helpers). The press
  // is claimed so the shell's arrow-key nudge does not also move the group.
  const onGroupResizeKeyDown = useCallback((e: React.KeyboardEvent, handle: ResizeHandle) => {
    const dir = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as Record<string, [number, number]>)[e.key];
    if (!dir) return;
    e.preventDefault();
    e.stopPropagation();
    const st = useBuilderStore.getState();
    const selected = st.zones.filter((z) => st.selectedIds.includes(z.id));
    if (selected.length < 2 || selected.some((z) => z.locked)) return;
    const step = e.shiftKey ? 10 : e.altKey ? 0.1 : 1;
    // The pointer path's own math (resize-math.ts, visual-bounds.ts): the box
    // is the union of the members' ROTATED footprints, each footprint is what
    // scales, and the step is limited so no member leaves the canvas.
    const design = { width: meta.screenWidth, height: meta.screenHeight };
    const box = boundingBoxOf(selected, design);
    const membersIn = (b: Rect) => selected.map((z) => ({ id: z.id, ...scaleZoneInVisualBox(z, box, b, design, minZoneSize(z.widgetType)) }));
    const lim = limitDrag(dir[0] * step, dir[1] * step, (a, c) => membersIn(edgeResize(box, handle, a, c, 3)));
    const next = edgeResize(box, handle, lim.dx, lim.dy, 3);
    if (next.x === box.x && next.y === box.y && next.width === box.width && next.height === box.height) return;
    const byId = new Map(membersIn(next).map(({ id, ...geo }) => [id, geo]));
    updateZones(selected.map((z) => z.id), (z) => byId.get(z.id) ?? {}, true);
  }, [meta.screenWidth, meta.screenHeight, updateZones]);

  const onZoneSelect = useCallback((e: React.MouseEvent, zoneId: string) => {
    const additive = e.shiftKey || e.metaKey || e.ctrlKey;
    select([zoneId], additive);
  }, [select]);

  useEffect(() => {
    if (!dragState) return;
    let done = false;
    const finish = (cancel = false) => {
      // Once per gesture: after a cancel, the release (and any move queued
      // before React removes these listeners) must do nothing.
      if (done) return;
      done = true;
      const pointer = gesturePointer.current;
      gesturePointer.current = null;
      setDragState(null);
      setActiveSnapLines([]);
      // B20 (owner-requested 2026-12-12) — Escape CANCELS the gesture: the
      // transaction's opening snapshot (taken at pointerdown, before the
      // first change) comes back and is popped, so no undo entry is left.
      // An alt-drag copy made inside the same transaction goes with it.
      // Only while the gesture's own transaction is still open: otherwise the
      // top history entry belongs to something else and must not be undone.
      if (cancel && useBuilderStore.getState().activeTransaction) {
        useBuilderStore.getState().cancelTransaction();
        const st = useBuilderStore.getState();
        const live = st.selectedIds.filter((id) => st.zones.some((z) => z.id === id));
        if (live.length !== st.selectedIds.length) st.select(live);
      } else {
        endTransaction();
      }
      try { if (pointer != null && canvasRef.current?.hasPointerCapture?.(pointer)) canvasRef.current.releasePointerCapture(pointer); } catch { /* browser already released */ }
    };
    const end = () => finish(false);
    // 2026-12-13 (owner-reported bugs) — a move drag is measured from the
    // PRESS to the pointer, whatever the number of events in between; the
    // whole selection moves by ONE delta, snapped on its visible union and
    // clamped as a block (drag-math.ts), so spacing survives every edge and
    // the grabbed member does not change where the selection lands. Nothing
    // is written until the press travels past 4 px, nor when the delta
    // would leave every zone where it already is — a click is not an edit.
    const applyMove = (clientX: number, clientY: number) => {
      if (dragState.mode !== 'move') return;
      const canvas = canvasRef.current;
      if (!canvas) return;
      const origin = { x: dragState.startX, y: dragState.startY };
      const pointer = { x: clientX, y: clientY };
      if (!moveEngagedRef.current) {
        if (!dragThresholdCrossed(origin, pointer)) return;
        moveEngagedRef.current = true;
      }
      const ids = Object.keys(dragState.origs);
      if (ids.length === 0) return;
      const rect = canvas.getBoundingClientRect();
      const members = ids.map((id) => dragState.origs[id]);
      const others = zones.filter((z) => !ids.includes(z.id));
      const { dx, dy, lines } = groupMoveDelta(members, pointerDeltaPct(origin, pointer, rect), others, {
        gridSize,
        snapEnabled,
        snapGrid: showGrid,
        canvas: rect,
      });
      setActiveSnapLines(showGuides ? lines : []);
      // One block delta: if the first member is already there, all are.
      const first = dragState.origs[ids[0]];
      const now = useBuilderStore.getState().zones.find((z) => z.id === ids[0]);
      if (now && now.x === first.x + dx && now.y === first.y + dy) return;
      updateZones(ids, (z) => {
        const orig = dragState.origs[z.id];
        return { x: orig.x + dx, y: orig.y + dy };
      });
    };
    if (dragState.mode === 'move' && pendingMovePointerRef.current) {
      const p = pendingMovePointerRef.current;
      pendingMovePointerRef.current = null;
      applyMove(p.x, p.y);
    }
    const onMove = (e: PointerEvent) => {
      if (done || e.pointerId !== gesturePointer.current) return;
      // A release outside the window (or inside an iframe) may never deliver pointerup.
      if (e.pointerType !== 'touch' && !(e.buttons & 1)) { end(); return; }
      const canvas = canvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      const dx = dragState.mode === 'rotate' ? 0 : (e.clientX - dragState.startX) / rect.width * 100;
      const dy = dragState.mode === 'rotate' ? 0 : (e.clientY - dragState.startY) / rect.height * 100;

      if (dragState.mode === 'rotate') {
        const angle = Math.atan2(e.clientY - dragState.centerY, e.clientX - dragState.centerX);
        let degrees = ((dragState.rotation + (angle - dragState.startAngle) * 180 / Math.PI) % 360 + 360) % 360;
        const snap = e.shiftKey ? 15 : 90;
        if (e.shiftKey || Math.abs(degrees - Math.round(degrees / snap) * snap) < 3) degrees = Math.round(degrees / snap) * snap % 360;
        const zone = useBuilderStore.getState().zones.find(z => z.id === dragState.zoneId);
        if (zone && !zone.locked) updateZone(zone.id, { defaultConfig: { ...zone.defaultConfig, _zoneRotation: Math.round(degrees) } });
      } else if (dragState.mode === 'move') {
        applyMove(e.clientX, e.clientY);
      } else if (dragState.mode === 'resize') {
        // 2026-12-13 (owner-reported bugs) — every path below:
        //  - uses ONE minimum (resize-math.ts `minZoneSize`: 0.1 % for media,
        //    3 % otherwise) — a 2 px drag on a 1 % banner used to jump to 3 %;
        //  - limits the pointer travel against the canvas BEFORE the size is
        //    applied (`limitDrag`) — the store's bounds clamp used to slide the
        //    whole frame back, moving the opposite edge (or, with Alt, the
        //    centre) when a handle was dragged past the canvas edge.
        const o = dragState.orig;
        const h = dragState.handle;
        const minimum = minZoneSize(o.widgetType);
        const mods = { shiftKey: e.shiftKey, altKey: e.altKey };
        const rotation = Number(o.defaultConfig?._zoneRotation) || 0;
        if (rotation % 360 !== 0) {
          const angle = rotation * Math.PI / 180;
          const rotatedFrame = (ddx: number, ddy: number) => {
            const px = ddx / 100 * rect.width, py = ddy / 100 * rect.height;
            const localDx = (px * Math.cos(angle) + py * Math.sin(angle)) / rect.width * 100;
            const localDy = (-px * Math.sin(angle) + py * Math.cos(angle)) / rect.height * 100;
            const resized = resizeWithModifiers(o, o.widgetType, h, localDx, localDy, mods)
              ?? edgeResize(o, h, localDx, localDy, minimum);
            return rotateResizeFrame(o, resized, rotation, rect);
          };
          const lim = limitDrag(dx, dy, (a, b) => [rotatedFrame(a, b)]);
          setActiveSnapLines([]);
          updateZone(o.id, rotatedFrame(lim.dx, lim.dy));
          return;
        }
        // A5 — modifier-constrained resize (aspect-lock / from-center).
        // When a constraint is active it owns the geometry: no edge
        // snapping, no guide lines (matching how Canva relaxes snap
        // under modifier keys). Returns null when no modifier applies.
        const plain = { x: o.x, y: o.y, width: o.width, height: o.height };
        const constrainedAt = (a: number, b: number) => resizeWithModifiers(plain, o.widgetType, h, a, b, mods);
        if (constrainedAt(dx, dy)) {
          const lim = limitDrag(dx, dy, (a, b) => [constrainedAt(a, b)!]);
          setActiveSnapLines([]);
          updateZone(dragState.zoneId, constrainedAt(lim.dx, lim.dy)!);
          return;
        }
        const lim = limitDrag(dx, dy, (a, b) => [edgeResize(plain, h, a, b, minimum)]);
        const proposed = edgeResize(plain, h, lim.dx, lim.dy, minimum);
        const others = zones.filter(z => z.id !== dragState.zoneId);
        const snapResult = snapResize(proposed, others, h, {
          gridSize,
          snapEnabled,
          snapGrid: showGrid,
          canvas: rect,
        });
        const snapped = snapRespectsMinimum(proposed, snapResult);
        // A snap that would leave the canvas is dropped, not clamped (a clamp
        // would move the opposite edge).
        const useSnap = fitsCanvas(snapped);
        setActiveSnapLines(showGuides && useSnap ? snapResult.lines : []);
        updateZone(dragState.zoneId, useSnap ? { x: snapped.x, y: snapped.y, width: snapped.width, height: snapped.height } : proposed);
      } else {
        // A3 — group resize. Compute the new bounding-box rect using
        // the SAME per-handle edge math as single-zone resize (dragged
        // edge moves, opposite edge stays anchored), snap that box's
        // moving edge against sibling zones just like single resize
        // does, then scale every selected zone relative to the ORIGINAL
        // box — the classic "one corner-handle scales the whole group"
        // gesture.
        //
        // 2026-12-13 (owner-reported bug) — the box is the union of the
        // members' ROTATED footprints, so each member's footprint is what
        // scales (visual-bounds.ts `scaleZoneInVisualBox`): with a member at
        // 90°, a sideways drag used to scale its stored width — its visible
        // HEIGHT — and the group grew taller. The drag is also limited so no
        // member is pushed off the canvas (the clamp would shift it).
        const b = dragState.box;
        const h = dragState.handle;
        const ids = Object.keys(dragState.origs);
        const design = { width: meta.screenWidth, height: meta.screenHeight };
        const membersIn = (box: Rect) => ids.map((id) => {
          const orig = dragState.origs[id];
          return { id, ...scaleZoneInVisualBox(orig, b, box, design, minZoneSize(orig.widgetType)) };
        });
        const lim = limitDrag(dx, dy, (a, c) => membersIn(edgeResize(b, h, a, c, 3)));
        const proposed = edgeResize(b, h, lim.dx, lim.dy, 3);
        const others = zones.filter(z => !ids.includes(z.id));
        const snapped = snapResize(proposed, others, h, {
          gridSize,
          snapEnabled,
          snapGrid: showGrid,
          canvas: rect,
        });
        const snappedBox: Rect = { x: snapped.x, y: snapped.y, width: snapped.width, height: snapped.height };
        const snappedMembers = membersIn(snappedBox);
        const useSnap = snappedMembers.every(fitsCanvas);
        setActiveSnapLines(showGuides && useSnap ? snapped.lines : []);
        const members = useSnap ? snappedMembers : membersIn(proposed);
        const byId = new Map(members.map(({ id, ...geo }) => [id, geo]));
        updateZones(ids, (z) => byId.get(z.id) ?? {});
      }
    };
    const onUp = (e: PointerEvent) => {
      if (done || e.pointerId !== gesturePointer.current) return;
      // The release position is where the selection lands, even when no move
      // event reported it (a sparse event stream).
      if (e.type === 'pointerup' && dragState.mode === 'move') applyMove(e.clientX, e.clientY);
      end();
    };
    // B27 (owner-reported 2026-12-12) — a cancelled gesture (the OS or the
    // browser took the pointer: a palm, a system swipe, a lost touch) must not
    // COMMIT a half-made move as an undo step: it restores the pre-gesture
    // geometry, exactly like Escape (B20).
    const onCancel = (e: PointerEvent) => { if (e.pointerId === gesturePointer.current) finish(true); };
    // Only the CANVAS losing its capture ends the gesture. A touch or pen
    // pointer is implicitly captured by the element it went down on (the
    // zone body, a resize handle); captureGesture moves that capture to the
    // canvas, and the browser then fires `lostpointercapture` on the zone —
    // it bubbles here. Ending on it stopped every touch drag before its first
    // move (mouse has no implicit capture, which is why only tablets broke).
    const onLostCapture = (e: PointerEvent) => {
      if (e.pointerId === gesturePointer.current && e.target === canvasRef.current) end();
    };
    const onHidden = () => { if (document.hidden) end(); };
    // Capture phase, and the key is claimed (default prevented), so the
    // shell's Escape — deselect — does not also run for this press.
    const onEscape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || done) return;
      e.preventDefault();
      finish(true);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    window.addEventListener('lostpointercapture', onLostCapture);
    window.addEventListener('blur', end);
    window.addEventListener('keydown', onEscape, true);
    document.addEventListener('visibilitychange', onHidden);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      window.removeEventListener('lostpointercapture', onLostCapture);
      window.removeEventListener('blur', end);
      window.removeEventListener('keydown', onEscape, true);
      document.removeEventListener('visibilitychange', onHidden);
    };
  }, [dragState, zones, gridSize, snapEnabled, showGrid, showGuides, updateZone, updateZones, endTransaction, meta.screenWidth, meta.screenHeight]);

  // 2026-12-02 — the canvas is a scale model of the screen: publish
  // `canvas width ÷ design width`; each zone lays its widget out in screen
  // pixels and shrinks it by this factor (canvas-scale.ts, BuilderZone).
  // Written straight to the node — a resize or a zoom must not re-render
  // every zone.
  useEffect(() => {
    const node = canvasRef.current;
    if (!node) return;
    const apply = () => {
      const width = node.getBoundingClientRect().width;
      node.style.setProperty(CANVAS_SCALE_VAR, String(Math.round(canvasScale(width, meta.screenWidth) * 10000) / 10000));
    };
    apply();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(apply);
    observer.observe(node);
    return () => observer.disconnect();
  }, [meta.screenWidth, meta.screenHeight, zoom]);

  // Marquee (rubber-band) selection. The band's live rectangle is kept in a
  // ref, written in the same turn as the event that changes it; the state copy
  // only paints the band. React renders a `pointermove` in a later task, so a
  // release handled before that render used to read the band from its closure
  // as it was one move earlier — released right after its only move, an empty
  // band that selected nothing (2026-12-14).
  const marqueeRef = useRef<Marquee | null>(null);
  const marqueeActive = marqueeState !== null;
  const onCanvasPointerDown = useCallback((e: React.PointerEvent) => {
    if (previewMode) return;
    // Only the primary button of the primary pointer draws a band. The right
    // button is the browser's menu and a second finger is a pinch: either used
    // to clear the selection and start, or restart, a band of its own.
    if (e.button !== 0 || e.isPrimary === false) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const sx = (e.clientX - rect.left) / rect.width * 100;
    const sy = (e.clientY - rect.top) / rect.height * 100;
    if (!(e.shiftKey || e.metaKey || e.ctrlKey)) {
      select(null);
    }
    const band: Marquee = { pointerId: e.pointerId, startX: sx, startY: sy, currX: sx, currY: sy };
    marqueeRef.current = band;
    setMarqueeState(band);
  }, [select, previewMode]);

  useEffect(() => {
    if (!marqueeActive) return;
    // The band follows the pointer that drew it and no other.
    const mine = (e: PointerEvent) => marqueeRef.current?.pointerId === e.pointerId;
    // Moves the band's far corner to where this event is, and returns the band.
    const track = (e: PointerEvent) => {
      const canvas = canvasRef.current;
      const band = marqueeRef.current;
      if (!canvas || !band) return band;
      const rect = canvas.getBoundingClientRect();
      if (!(rect.width > 0 && rect.height > 0)) return band;
      const next = {
        ...band,
        currX: Math.max(0, Math.min(100, (e.clientX - rect.left) / rect.width * 100)),
        currY: Math.max(0, Math.min(100, (e.clientY - rect.top) / rect.height * 100)),
      };
      marqueeRef.current = next;
      return next;
    };
    const close = () => {
      marqueeRef.current = null;
      setMarqueeState(null);
    };
    const onMove = (e: PointerEvent) => {
      if (!mine(e)) return;
      const band = track(e);
      if (band) setMarqueeState(band);
    };
    const onUp = (e: PointerEvent) => {
      if (!mine(e)) return;
      // The release point is the band's last corner, whether or not a move
      // reported it first.
      const band = track(e);
      if (band) {
        const x1 = Math.min(band.startX, band.currX);
        const y1 = Math.min(band.startY, band.currY);
        const x2 = Math.max(band.startX, band.currX);
        const y2 = Math.max(band.startY, band.currY);
        if (x2 - x1 > 0.5 && y2 - y1 > 0.5) {
          select(zones.filter(z =>
            z.x < x2 && z.x + z.width > x1 && z.y < y2 && z.y + z.height > y1,
          ).map(z => z.id));
        }
      }
      close();
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    // A cancelled pointer (the browser takes a touch for its own gesture) never
    // sends a release: close the band rather than leave it open on the canvas.
    const onCancel = (e: PointerEvent) => { if (mine(e)) close(); };
    window.addEventListener('pointercancel', onCancel);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
    };
  }, [marqueeActive, zones, select]);

  // BONUS (Wave A) — while the builder is mounted, a stray file drop
  // must NEVER navigate the tab to the file (which unmounts the whole
  // builder mid-edit — the browser's default for an unhandled drop).
  // Window-level safety net: preventDefault dragover/drop for file
  // drags everywhere EXCEPT native file inputs (whose built-in
  // drop-to-pick behavior we keep). Zones that accept drops already
  // stopPropagation/preventDefault their own handling before this
  // bubble-phase listener runs.
  useEffect(() => {
    const isFileDrag = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files');
    const onWindowDragOver = (e: DragEvent) => {
      if (isFileDrag(e)) e.preventDefault();
    };
    const onWindowDrop = (e: DragEvent) => {
      if (!isFileDrag(e)) return;
      const t = e.target as HTMLElement | null;
      if (t?.closest?.('input[type="file"]')) return;
      e.preventDefault();
    };
    window.addEventListener('dragover', onWindowDragOver);
    window.addEventListener('drop', onWindowDrop);
    return () => {
      window.removeEventListener('dragover', onWindowDragOver);
      window.removeEventListener('drop', onWindowDrop);
    };
  }, []);

  // BONUS (Wave A) — dropping image file(s) on the canvas (missing any
  // image zone) uploads them and places one IMAGE zone per file at the
  // cursor, instead of doing nothing (or worse — navigating away).
  const [droppingFiles, setDroppingFiles] = useState(false);
  const onCanvasDrop = useCallback((e: React.DragEvent) => {
    setHoverFromDrag(false);
    if (previewMode) return;
    // A picture the Media Library takes, by its type OR its name (a HEIC dropped
    // on Windows has no type) — the shared upload-formats rule, 2026-10-05.
    const files = Array.from(e.dataTransfer?.files ?? []).filter((f) => isLibraryImageFile(f));
    if (files.length === 0) return;
    e.preventDefault();
    e.stopPropagation();
    const rect = canvasRef.current?.getBoundingClientRect();
    const dropAt = rect && rect.width > 0 && rect.height > 0
      ? { x: ((e.clientX - rect.left) / rect.width) * 100, y: ((e.clientY - rect.top) / rect.height) * 100 }
      : undefined;
    setDroppingFiles(true);
    void placeDroppedImageFiles(files, dropAt, () => toast(tUpload('mediaUploadKeptInLibrary'))).finally(() => setDroppingFiles(false));
  }, [previewMode, tUpload]);

  // The template's background — the SAME stack the screen and Preview paint
  // (lib/template-background.ts; owner-reported 2026-12-13: an image with no
  // base colour showed this editor's light workspace through its transparent
  // areas while the screen showed black). The empty fallback is the LAST
  // resort, not the design default: since 2026-09-15 the API writes an
  // explicit colour on any row that would state no background, so a saved
  // template answers this itself. Kept (and sourced from the shared constant)
  // for a row written before that, and because an unsaved draft has no row at
  // all. The player deliberately falls back to BLACK for that one case — see
  // `template-background.ts` in api-types for why both are right.
  const paint = templateBackground(meta, { emptyFallback: TEMPLATE_DEFAULT_BG });

  const gridStep = gridSize;
  const gridBg = showGrid && !previewMode ? {
    backgroundImage: `
      linear-gradient(to right, rgba(100,116,139,0.08) 1px, transparent 1px),
      linear-gradient(to bottom, rgba(100,116,139,0.08) 1px, transparent 1px)
    `,
    backgroundSize: `${gridStep}% ${gridStep}%`,
  } : {};

  return (
    // 2026-05-12 — reduced outer padding p-8 → p-4 so the canvas
    // fills more of the available area. Combined with the parent-
    // relative canvas-size fix below, builder ≈ preview at default
    // zoom for most viewports.
    // The bottom bar is a floating pill (`absolute bottom-3`) layered OVER
    // this area, and the canvas box below is `maxHeight: 100%` of it. A
    // 16:9 design is shorter than the area, so it never reaches the bar
    // and the overlap was invisible for years. A TALL design — 960x1080,
    // or any portrait — fills the height and runs underneath it, hiding
    // the toolbar the operator needs. Reserve the bar's footprint here so
    // the canvas is laid out in the space that is actually free.
    // Preview mode hides the bar, so it gets the height back.
    //
    // 2026-12-12 (owner-reported) — no `items-center justify-center` here.
    // Centring an item that overflows (zoom 150 % on a 1920×1080 design)
    // pushed its left edge 191 px into the negative overflow, which a scroll
    // container cannot reach. The frame centres itself with `margin: auto`,
    // which collapses to 0 when it overflows (canvas-frame-style.ts).
    <div
      ref={canvasAreaRef}
      data-builder-canvas-area="true"
      className="flex-1 overflow-auto bg-slate-200 p-4 flex min-h-0"
      style={{ paddingBottom: bottomBarClearance || undefined }}>
      <div
        className="shadow-2xl rounded-lg relative"
        data-builder-canvas-frame="true"
        style={{
          // 2026-05-12 — operator: "the template builder should already
          // be a representation of the final product... when i hit TV
          // preview the canvas is massive and nothing looks right." The
          // old `min(90vw, ${AR}*70vh)` math sized the canvas against
          // the VIEWPORT, ignoring the ~300px panel sidebar + 56px top
          // toolbar that eat horizontal/vertical space. Result: builder
          // canvas was ~30% smaller than the preview stage on the same
          // window, so hitting Preview felt like a sudden upscale.
          //
          // New math sizes against the PARENT (the .flex-1 canvas-area
          // wrapper) so the canvas fills whatever room the editor
          // chrome leaves behind. Same WYSIWYG promise the preview
          // modal uses, just with sidebar-aware bounds. `zoom` becomes
          // a deviation FROM that fit baseline (0.5 = half, 2 = double).
          //
          // 2026-05-14 — Operator hit this with a 320×1080 (aspect
          // 0.296) duplicate via Custom: setting `width: 100%` forced
          // the box to parent width, then aspect-ratio computed a
          // height that overflowed the parent, and the editor showed
          // a landscape-shaped canvas instead of a tall narrow strip.
          // Fix: when the design is portrait (aspect < 1), drive
          // sizing off HEIGHT — `height: 100%` + aspect-ratio yields
          // the right narrow strip. Landscape designs keep
          // width-driven sizing as before.
          // Sizing lives in canvas-frame-style.ts (unit-tested): fit clamps at
          // zoom ≤ 1, real overflow + scroll above it — "Zoom in" used to be a no-op.
          // 2026-12-12 — fitted on BOTH axes in pixels once the area is measured.
          ...canvasFrameStyle(aspectRatio, zoom, canvasArea),
        }}
      >
        {/* Per-template brand CSS vars. Widgets that use
            `var(--brand-primary)` etc. inside the canvas read FROM
            the per-template brand kit, not the global tenant theme.
            Scoped to `[data-template-canvas]` so dashboard chrome
            (sidebar, toolbar) keeps its tenant-global vars. Null
            brandKit → no <style> rendered → widgets fall back to
            the document-level :root vars from BrandStyleInjector. */}
        {brandVarsCss && <style>{brandVarsCss}</style>}
        {/* B26 — the keyboard-focus ring (editor chrome; never on a player). */}
        <style>{ZONE_FOCUS_RING_CSS}</style>
        <div
          // Compose refs: BuilderCanvas needs the DOM node for its own
          // pointer-drag math (canvasRef), and dnd-kit needs it as the
          // drop-target node (setDroppableRef). Both run on every drop.
          ref={(node) => {
            canvasRef.current = node;
            setDroppableRef(node);
          }}
          className="absolute inset-0 rounded-lg overflow-hidden"
          style={{ backgroundColor: paint.base }}
          data-template-canvas="true"
          onPointerDown={onCanvasPointerDown}
          onDragEnter={() => setHoverFromDrag(true)}
          onDragLeave={() => setHoverFromDrag(false)}
          onDrop={onCanvasDrop}
          role="application"
          aria-label="Template canvas"
        >
          {/* The background layer, keyed by its form: the forms use different
              CSS keys and React does not move one element between a shorthand
              and its longhands reliably. */}
          <div
            key={paint.form}
            data-template-backdrop={paint.form}
            className="absolute inset-0 pointer-events-none"
            style={paint.layer}
            aria-hidden
          />
          {showGrid && !previewMode && (
            <div className="absolute inset-0 pointer-events-none" style={gridBg} aria-hidden />
          )}

          {/* BONUS (Wave A) — feedback chip while a canvas-dropped file
              uploads, so the operator isn't left wondering whether the
              drop registered. */}
          {droppingFiles && !previewMode && (
            <div
              aria-hidden
              className="absolute top-3 right-3 z-50 px-3 py-1.5 rounded-full bg-indigo-600 text-white text-[10px] font-bold tracking-wider uppercase shadow-lg animate-pulse pointer-events-none"
            >
              Uploading image…
            </div>
          )}

          {/* Empty-canvas onboarding (C7 from Canva parity sweep). When
              the operator opens a fresh custom template, an arrow points
              left at the Widgets tab + a copy line nudges them to drag.
              Auto-hides as soon as the first zone lands. Hidden in
              previewMode so demo screenshots stay clean. Also hidden
              during drag-over to unblock drop target.
              2026-04-28 fix â€” operator: 'no fucking background get
              apploed to the canvas. it stays white that the entire
              issue.' Cause: this card was bg-white/85 and covered
              ~70% of the canvas surface, so the gradient WAS being
              applied to the canvas div underneath but the white card
              was hiding it. Two changes:
                a) Hide the card when the operator has set a background
                   â€” they've clearly moved past 'drag a widget here'
                   and we shouldn't fight them with a white tooltip.
                b) Drop the card to a small chip pinned to the top
                   so the canvas bg is fully visible. */}
          {isBlankTemplate && !previewMode && !hoverFromDrag && !meta.bgColor && !meta.bgGradient && !meta.bgImage && (
            <div
              aria-hidden
              className="absolute inset-0 pointer-events-none flex items-center justify-center"
            >
              <div className="flex items-center gap-4 px-8 py-6 rounded-2xl bg-white/85 backdrop-blur-sm shadow-lg border border-indigo-200/60 max-w-md">
                <svg viewBox="0 0 64 64" className="w-12 h-12 shrink-0 text-indigo-500" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M48 32 H10" />
                  <path d="M22 18 L8 32 L22 46" />
                </svg>
                <div>
                  <p className="text-sm font-bold text-slate-800">Pick a widget to start</p>
                  <p className="text-xs text-slate-500 mt-1">Click one in the <strong className="text-indigo-600">Widgets</strong> tab on the left — or drag it onto the canvas â€” Clock, Weather, Text, Image, Web page, and more.</p>
                </div>
              </div>
            </div>
          )}
          {/* Compact follow-up nudge â€” once the operator has painted
              a bg they're decorating, but if zones is still empty
              they may want a hint to add widgets. Small corner chip
              that doesn't obscure the canvas bg. */}
          {isBlankTemplate && !previewMode && !hoverFromDrag && (meta.bgColor || meta.bgGradient || meta.bgImage) && (
            <div
              aria-hidden
              className="absolute top-3 left-3 pointer-events-none px-3 py-1.5 rounded-full bg-white/80 backdrop-blur-sm shadow-md border border-indigo-200/60 text-[10px] font-bold text-indigo-700 tracking-wider uppercase"
            >
              Add an image, video, or text to get started
            </div>
          )}

          {zones.map(zone => (
            <BuilderZone
              key={zone.id}
              zone={zone}
              selected={selectedIds.includes(zone.id)}
              previewMode={previewMode}
              onPointerDown={onZonePointerDown}
              onResizePointerDown={onResizePointerDown}
              onSelect={onZoneSelect}
              // Inline-edit hook: when a widget's EditableText commits a
              // change, patch the zone's defaultConfig. `true` marks the
              // update dirty/undoable. Without this, double-clicking a
              // text node did nothing â€” the whole EditableText chain
              // short-circuits to read-only when onConfigChange is
              // undefined.
              onConfigChange={(zoneId, patch) => {
                const z = useBuilderStore.getState().zones.find(z => z.id === zoneId);
                if (!z) return;
                updateZone(zoneId, {
                  defaultConfig: mergeInlineConfigPatch(z.widgetType, (z.defaultConfig || {}) as Record<string, unknown>, patch),
                }, true);
              }}
            />
          ))}

          {/* Single selection: ring + resize handles as a top-layer overlay, so
              the selected zone keeps its own stacking order (see SelectionChrome —
              selecting a full-screen background must not hide the widgets on it). */}
          {!previewMode && selectedIds.length === 1 && (() => {
            const z = zones.find((zz) => zz.id === selectedIds[0]);
            return z ? <SelectionChrome zone={z} onResizePointerDown={onResizePointerDown} onRotatePointerDown={onRotatePointerDown} /> : null;
          })()}

          {/* A3 — group resize. One shared bounding box with corner
              handles when 2+ zones are selected, matching Canva's
              multi-select affordance. Dragging any handle scales every
              selected zone's x/y/w/h proportionally (see
              onGroupResizePointerDown + the group-resize pointermove
              branch above). Uses the LIVE (post-drag) zone rects each
              render so the box tracks the group during a drag/move too. */}
          {!previewMode && selectedIds.length > 1 && (() => {
            const selectedZones = zones.filter((z) => selectedIds.includes(z.id));
            if (selectedZones.length < 2) return null;
            const box = boundingBoxOf(selectedZones, { width: meta.screenWidth, height: meta.screenHeight });
            // 2026-12-12 (owner-reported) — a selection that includes a LOCKED
            // zone cannot be group-resized (the lock protects its geometry and
            // the gesture refuses a mixed group), so it must not offer handles
            // that do nothing. The dashed box stays to show the selection, and
            // a short note says why there are no handles.
            const anyLocked = selectedZones.some((z) => z.locked);
            const GROUP_HANDLES: ResizeHandle[] = anyLocked ? [] : ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
            const HANDLE_POS: Record<ResizeHandle, React.CSSProperties> = {
              nw: { top: -6, left: -6, cursor: 'nwse-resize' },
              n:  { top: -6, left: '50%', marginLeft: -6, cursor: 'ns-resize' },
              ne: { top: -6, right: -6, cursor: 'nesw-resize' },
              e:  { top: '50%', right: -6, marginTop: -6, cursor: 'ew-resize' },
              se: { bottom: -6, right: -6, cursor: 'nwse-resize' },
              s:  { bottom: -6, left: '50%', marginLeft: -6, cursor: 'ns-resize' },
              sw: { bottom: -6, left: -6, cursor: 'nesw-resize' },
              w:  { top: '50%', left: -6, marginTop: -6, cursor: 'ew-resize' },
            };
            const lockedNote = anyLocked ? (
              <div
                role="note"
                data-testid="group-resize-locked"
                className="absolute pointer-events-none px-2 py-1 rounded-md bg-slate-900/85 text-white text-[11px] font-semibold shadow-md"
                style={{
                  left: `${box.x}%`,
                  ...(box.y > 8
                    ? { bottom: `calc(${100 - box.y}% + 8px)` }
                    : { top: `calc(${box.y + box.height}% + 8px)` }),
                  maxWidth: 320,
                  zIndex: 1002,
                }}
              >
                {tCanvas('groupResizeLocked')}
              </div>
            ) : null;
            return (
              <>
              {lockedNote}
              <div
                data-group-selection-box="true"
                className="absolute pointer-events-none"
                style={{
                  left: `${box.x}%`,
                  top: `${box.y}%`,
                  width: `${box.width}%`,
                  height: `${box.height}%`,
                  zIndex: 1001,
                  outline: '2px dashed #6366f1',
                  outlineOffset: 2,
                }}
              >
                {GROUP_HANDLES.map((h) => (
                  <button
                    key={h}
                    type="button"
                    aria-label={`Resize group ${h}`}
                    title={tCanvas('groupResizeKeys')}
                    aria-keyshortcuts="ArrowUp ArrowDown ArrowLeft ArrowRight"
                    className="absolute w-3 h-3 rounded-sm bg-white border-2 border-indigo-500 shadow-sm hover:scale-125 transition-transform pointer-events-auto"
                    style={HANDLE_POS[h]}
                    onPointerDown={(e) => onGroupResizePointerDown(e, h)}
                    onKeyDown={(e) => onGroupResizeKeyDown(e, h)}
                  />
                ))}
              </div>
              </>
            );
          })()}

          {showGuides && activeSnapLines.map((line, i) => {
            const label = guideLabelFor(line, meta.screenWidth, meta.screenHeight);
            const lineColor = line.kind === 'equal-gap' ? '#ec4899' : line.kind === 'canvas' ? '#a855f7' : line.kind === 'grid' ? '#0ea5e9' : '#ec4899';
            return (
              <div
                key={i}
                aria-hidden
                className="absolute pointer-events-none"
                style={
                  line.orientation === 'v'
                    ? { left: `${line.position}%`, top: 0, bottom: 0, width: 1, background: lineColor, boxShadow: '0 0 4px rgba(168,85,247,0.6)' }
                    : { top: `${line.position}%`, left: 0, right: 0, height: 1, background: lineColor, boxShadow: '0 0 4px rgba(168,85,247,0.6)' }
                }
              >
                <span
                  style={{
                    position: 'absolute',
                    background: lineColor,
                    color: '#fff',
                    fontSize: 10,
                    fontWeight: 700,
                    padding: '2px 6px',
                    borderRadius: 4,
                    whiteSpace: 'nowrap',
                    boxShadow: '0 1px 3px rgba(0,0,0,0.2)',
                    ...(line.orientation === 'v'
                      ? { top: '50%', left: 4, transform: 'translateY(-50%)' }
                      : { left: '50%', top: 4, transform: 'translateX(-50%)' }
                    ),
                  }}
                >
                  {label}
                </span>
              </div>
            );
          })}

          {marqueeState && (
            <div
              aria-hidden
              data-marquee
              className="absolute border-2 border-indigo-500 bg-indigo-500/10 pointer-events-none"
              style={{
                left: `${Math.min(marqueeState.startX, marqueeState.currX)}%`,
                top: `${Math.min(marqueeState.startY, marqueeState.currY)}%`,
                width: `${Math.abs(marqueeState.currX - marqueeState.startX)}%`,
                height: `${Math.abs(marqueeState.currY - marqueeState.startY)}%`,
              }}
            />
          )}

          {/* Zone-context controls moved to the unified BuilderBottomBar
              in BuilderShell.tsx (operator request 2026-04-27 â€” one bar
              at the bottom, no floating bar over the canvas). */}
        </div>
      </div>
    </div>
  );
}
