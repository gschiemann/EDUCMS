import { create } from 'zustand';
import type { Zone, HistoryEntry, TemplateScene, BoardMediaField } from './types';
import { zoneMediaChanged } from './zone-media-keys';
import { DEFAULT_GRID_SIZE, widgetLabel } from './constants';
import { samePageSet, startPage, zonesAfterPageDelete, zoneVisibleInEditor } from './pages';
import { placeInFreeSpace } from './free-space';
import { visualBox } from './rotated-bounds';
import { minZoneSize } from './resize-math';
import { resolveDropSize } from './drop-sizes';
import { naturalMediaSize, type MediaDimensions } from './media-sizing';
import { nameAfterEdit, nameFollowsLabel, nameForNewZone } from './zone-naming';
import { withCanonicalCarouselFit } from './carousel-photos';
import { CAROUSEL_DEFAULT_FIT } from '../widgets/carousel-fit';
import { savedCopyKey } from './save-request';

const HISTORY_LIMIT = 50;

/**
 * Sensible starting config per widget type, so a freshly-placed zone renders
 * something visible instead of a transparent box.
 *
 * MODULE SCOPE, not a closure inside `addZone` (2026-09-11): the widgets panel
 * can now FILL an empty placeholder or REPLACE a zone's widget in place, and
 * both of those paths need the exact same seeds `addZone` uses. A second copy
 * of this switch is how a placeholder ends up filled with a TEXT widget that
 * has no `content` and renders blank.
 *
 * Seeds use the SAME config keys the widgets actually read in
 * WidgetRenderer.tsx — see the audit note that produced them.
 */
export function seedDefaultConfig(type: string): Record<string, any> {
    switch (type) {
      case 'TEXT':
      case 'RICH_TEXT':         return { content: 'Click to edit text' };
      case 'ANNOUNCEMENT':      return { message: 'Click to edit announcement' };
      case 'WEBPAGE':           return { url: 'https://example.com' };
      // 2026-09-28 — Website Tabs starts EMPTY on purpose: the canvas shows
      // "Paste your first website" and the panel does the rest. A sample
      // site here would be a site the operator never asked for on a kiosk.
      case 'WEBSITE_TABS':      return { tabs: [], barPosition: 'top', showHome: true, idleReturnSec: 120, idleWarnSec: 10, incognito: true };
      case 'TICKER':            return { messages: ['Click to edit ticker messages'] };
      case 'COUNTDOWN':         return { label: 'Countdown', targetDate: '' };
      case 'STAFF_SPOTLIGHT':   return { staffName: 'Staff Name', role: 'Role' };
      case 'QUOTE':             return { quote: 'Click to edit quote', author: 'Author' };
      // 2026-10-12 (owner) — background music is audio only until the
      // operator asks for a badge or a now-playing card.
      // A new carousel states the fit it draws (the shared default), so the
      // bar and Properties agree with the canvas from the first click.
      case 'IMAGE_CAROUSEL':    return { fitMode: CAROUSEL_DEFAULT_FIT };
      case 'MUSIC_PLAYER':      return { source: 'somafm', somafmStationId: 'groovesalad', defaultVolume: 70, autoResume: true, pauseDuringEmergency: true, display: 'hidden', hideOnScreen: true };
      // Phase D2.9 — Touch palette tiles. Each canonicalizes to
      // widgetType='TOUCH_POINT' (see below) with the variant in
      // defaultConfig. Variant drives the visual the renderer
      // paints; the tap-target behavior is identical across all.
      case 'TOUCH_HOTSPOT':     return { variant: 'hotspot' };
      case 'TOUCH_TAP_PROMPT':  return { variant: 'tap-prompt', label: 'Tap to continue' };
      case 'TOUCH_CIRCLE':      return { variant: 'circle' };
      case 'TOUCH_SQUARE':      return { variant: 'square', label: 'Tap' };
      case 'TOUCH_ARROW_RIGHT': return { variant: 'arrow-right' };
      case 'TOUCH_ARROW_LEFT':  return { variant: 'arrow-left' };
      case 'TOUCH_ARROW_UP':    return { variant: 'arrow-up' };
      case 'TOUCH_ARROW_DOWN':  return { variant: 'arrow-down' };
      // Phase D2.10 — kiosk nav button vocabulary. Each carries a
      // default label so the variant renders meaningfully even
      // before the operator edits it; labels are inline-editable
      // via the contentEditable hotspot pattern.
      case 'TOUCH_HOME':        return { variant: 'home' };
      case 'TOUCH_BACK':        return { variant: 'back', label: 'Back' };
      case 'TOUCH_NEXT':        return { variant: 'next', label: 'Next' };
      case 'TOUCH_CLOSE':       return { variant: 'close' };
      // 2026-12-02 — TOUCH_BUTTON / TOUCH_MENU are REAL widgets (a labelled
      // button, a list of buttons), not hotspot tiles: see canonicalWidgetType.
      // The hamburger hotspot is the `touch-menu` TOUCH_POINT variant.
      case 'TOUCH_BUTTON':      return { label: 'Button' };
      case 'TOUCH_MENU':        return { buttons: [{ label: 'Button 1' }, { label: 'Button 2' }, { label: 'Button 3' }] };
      case 'TOUCH_HELP':        return { variant: 'help' };
      case 'TOUCH_PLAY':        return { variant: 'play' };
      // Phase D2.11 — comm + engagement + utility touch widgets.
      // qrText is the placeholder URL the operator overrides in
      // Properties → it's also passed into the QR generator at
      // runtime once a QR library is wired up (v1 ships a visual
      // placeholder so the operator can position + size first).
      case 'TOUCH_QR':          return { variant: 'qr', qrText: 'https://example.com' };
      case 'TOUCH_INFO':        return { variant: 'info' };
      case 'TOUCH_PHONE':       return { variant: 'phone' };
      case 'TOUCH_EMAIL':       return { variant: 'email' };
      case 'TOUCH_SHARE':       return { variant: 'share' };
      case 'TOUCH_HEART':       return { variant: 'heart' };
      case 'TOUCH_STAR':        return { variant: 'star' };
      case 'TOUCH_SEARCH':      return { variant: 'search' };
      case 'TOUCH_VOLUME':      return { variant: 'volume' };
      case 'TOUCH_PRINT':       return { variant: 'print' };
      // Sprint 11h decorations — the palette ships eight tiles but
      // they all spawn `widgetType='DECORATION'` rows; the variant
      // is what differentiates them. Defaults are sane so a fresh
      // drop renders the right animation immediately.
      case 'DECORATION_CONFETTI':       return { variant: 'confetti', speed: 1, count: 60 };
      case 'DECORATION_RAINBOW_RIBBON': return { variant: 'rainbow-ribbon', speed: 1 };
      case 'DECORATION_BALLOONS':       return { variant: 'balloons', speed: 1, count: 8 };
      case 'DECORATION_CLOUDS':         return { variant: 'clouds', speed: 1 };
      case 'DECORATION_SPARKLES':       return { variant: 'sparkles', speed: 1, count: 24 };
      case 'DECORATION_TICKER':         return { variant: 'ticker', speed: 1, text: 'Welcome · Have a wonderful day · Stay curious' };
      case 'DECORATION_NEON_BUZZ':      return { variant: 'neon-buzz', text: 'OPEN', glowColor: '#f0abfc' };
      case 'DECORATION_PULSE_GLOW':     return { variant: 'pulse-glow', speed: 1, glowColor: '#fbbf24' };
      // Image/video/logo intentionally have NO config seeded — the
      // BuilderZone now renders an "Empty" placeholder badge over
      // every zone whose widget produces no visible output, so the
      // operator can SEE where they dropped it and click through.
      default:                  return {};
    }
}

/**
 * Palette tiles carry their own SCREAMING_SNAKE type (TOUCH_QR,
 * DECORATION_CONFETTI) but collapse to ONE canvas widget type with the
 * specific visual in `defaultConfig.variant`. Shared by `addZone` and
 * `setZoneWidget` so a filled placeholder canonicalises identically to a
 * dropped one.
 */
/**
 * `TOUCH_`-prefixed types that are widgets in their own right (their own
 * renderer and their own Properties editor). 2026-12-02: the prefix rule
 * below swallowed them, so the palette's "Touch Button" and "Touch Menu"
 * tiles produced an invisible, label-less hotspot.
 */
const REAL_TOUCH_WIDGETS: ReadonlySet<string> = new Set(['TOUCH_BUTTON', 'TOUCH_MENU']);

/** A palette tile that lands as a small TOUCH_POINT hotspot. */
export function isTouchPointTile(type: string): boolean {
  return type.startsWith('TOUCH_') && !REAL_TOUCH_WIDGETS.has(type);
}

export function canonicalWidgetType(type: string): string {
  if (isTouchPointTile(type)) return 'TOUCH_POINT';
  if (type.startsWith('DECORATION_')) return 'DECORATION';
  return type;
}

interface BuilderState {
  templateId: string;
  isSystem: boolean;
  zones: Zone[];
  meta: {
    name: string;
    description: string;
    screenWidth: number;
    screenHeight: number;
    bgColor: string;
    bgGradient: string;
    bgImage: string;
  };
  // Sprint 4 — touch-mode settings. Not part of HistoryEntry (toggle-only UX).
  isTouchEnabled: boolean;
  idleResetMs: number;
  /**
   * 2026-12-02 — touch mode as the template was OPENED (set by `init`, never
   * by an edit). A touch template gets its Home page made for it only when it
   * is blank or touch was switched on in this session; merely opening an
   * existing touch template must never write a page to the server.
   */
  touchOnAtOpen: boolean;
  // Phase D2.5 (2026-05-12) — multi-scene state. `scenes` mirrors the
  // server's TemplateScene rows; `activeSceneId` tracks which scene the
  // operator is currently editing. Zones with `sceneId === activeSceneId`
  // (or `sceneId == null` for shared zones) render on the canvas. Scene
  // CRUD goes through the API and refreshes this list; we DON'T put it
  // in History (undo) because scenes are a higher-order entity than the
  // canvas zones / meta you're snapshotting per action.
  scenes: TemplateScene[];
  activeSceneId: string | null;
  selectedIds: string[];
  /**
   * Bumped by every DELIBERATE "I want to work on this widget" gesture —
   * a canvas/layers click, or a picker tile that fills or replaces a zone.
   *
   * WHY A COUNTER AND NOT `selectedIds` (2026-09-11). BuilderShell flips the
   * left rail to Properties by diffing `selectedIds.join(',')`. A brand-new
   * template seeds ONE full-screen `EMPTY` placeholder which the bottom bar
   * auto-selects, so filling it with the operator's first widget keeps the
   * SAME zone id — the diff saw no change, the rail stayed on the widget
   * catalogue, and the widget the operator had just added had no visible
   * editor anywhere. Re-clicking it on the canvas didn't help either, for
   * the same reason. Operator, on the first widget of a customer demo:
   * "added the first widget and i cant edit anything on it."
   *
   * Identity is the wrong signal for intent: the same zone can be selected
   * twice in a row and mean it both times. Never part of a history snapshot.
   */
  selectionEpoch: number;
  /**
   * Where the current selection came from. 'canvas' (default) opens the
   * inspector; 'panel' (a Layers row, a Review "locate") keeps the operator in
   * the panel they are using — Codex T01, 2026-09-13.
   */
  selectionSource: 'canvas' | 'panel';
  /** Per-field text editing — set when operator focuses a sub-text on
   *  an HS widget (or any widget whose config carries a `__styles` map).
   *  Drives the BuilderBottomBar's per-field format toolbar. Cleared
   *  when selection changes or panel input blurs. 2026-05-08. */
  activeFieldName: string | null;
  activeMediaField: BoardMediaField | null;
  gridSize: number;
  snapEnabled: boolean;
  showGrid: boolean;
  showGuides: boolean;
  zoom: number;
  previewMode: boolean;
  past: HistoryEntry[];
  future: HistoryEntry[];
  isDirty: boolean;
  /**
   * Monotonic edit revision: bumped by EVERY change that dirties the template
   * (the store's `set` wrapper does it, and so does the wrapped public
   * `useBuilderStore.setState` — see the bottom of this file). A save captures it at start and marks
   * the template clean only if it is unchanged when the save completes, so an
   * edit made while a save was in flight can never be silently declared saved
   * (Codex T10, 2026-09-13).
   */
  editRev: number;
  /**
   * A2 (Wave A — "Crush Canva", 2026-07-02) — undo keystroke coalescing.
   * `true` for the duration of an open transaction (from beginTransaction()
   * to endTransaction()/cancelTransaction()). While open, any commit=true
   * call to updateZone/updateZones/setMeta is treated as "ensure a
   * snapshot exists for this session" rather than "push a new snapshot" —
   * beginTransaction already pushed the ONE snapshot the whole session
   * (e.g. a continuous typing burst in a Properties field) undoes to.
   * Mirrors the pattern the canvas drag already uses (beginTransaction
   * once at pointerdown, then commit=false updates for the rest of the
   * drag) so a field's whole edit — not each keystroke — is one Cmd-Z.
   */
  activeTransaction: boolean;
  /**
   * 2026-12-12 (owner-reported: clicking a text field destroyed Redo) — a
   * transaction no longer costs anything until something CHANGES inside it.
   * `txnOpened` turns true on the first dirtying write of the open
   * transaction: that write pushes the one opening snapshot and discards
   * redo. `txnFuture` is the redo chain as it was just before, so a cancelled
   * gesture — or a burst that ends exactly where it began — gets it back.
   * Bookkeeping only: never part of a history snapshot.
   */
  txnOpened: boolean;
  txnFuture: HistoryEntry[] | null;
  /**
   * 2026-12-13 (owner-reported) — text being typed on the canvas, not yet
   * committed (the caret is still in it). The zone's config WITH that text;
   * the autosave draft writes it so a reload offers what was typed. Never
   * part of a history snapshot and never sent by a save (a save commits the
   * text first). `textInProgressBase` is how the template stood when the
   * typing began, so cancelling it (Escape) can give back a clean state.
   * A Properties field that holds its text until you leave it reports its
   * typing with no zone and no config: the template is unsaved, but there is
   * no draftable value (the draft then carries the last written state).
   */
  textInProgress: { zoneId: string | null; config: Record<string, unknown> | null } | null;
  /**
   * `rev` is the edit revision as the latest keystroke left it. Any other
   * write that makes the template unsaved moves the revision past it, so
   * "the typing ended and nothing else was written" is decided by the
   * revision — whatever that other write touched (the idle return and touch
   * mode live outside `zones` and `meta`).
   */
  textInProgressBase: { wasDirty: boolean; zones: Zone[]; meta: BuilderState['meta']; rev: number } | null;
  /**
   * Wave C (2026-07-02) — the `updatedAt` the client currently believes
   * the server has for this template. Set on init() from the loaded
   * template, refreshed after every successful save. Two consumers:
   *   - C1 draft recovery: a localStorage draft is only worth offering
   *     to restore when it's NEWER than this (autosave-draft.ts
   *     isDraftNewer) — never a pure read, this field is just data.
   *   - C2 staleness guard: BuilderShell's handleSave sends this back
   *     to the server as `expectedUpdatedAt`; a 409 means someone else
   *     saved since we loaded/last-saved.
   * Pure metadata — never part of HistoryEntry, never touched by undo.
   */
  serverUpdatedAt: string | null;
  /**
   * 2026-12-15 (defect found in review) — the saved copy: the design exactly
   * as the server holds it (`savedCopyKey`, what a save sends) and the
   * revision it holds it at. Set when a design opens, when a save answers
   * (`noteSavedCopy`) and when the document is replaced by a server copy
   * (`replaceDocument` with `clean`). Undo and Redo compare with it: landing
   * on it is "nothing unsaved". `null` = not known, and then nothing is ever
   * declared clean by that comparison (fails toward "unsaved").
   */
  savedCopy: { key: string; rev: string | null } | null;
  /**
   * Advances each time Undo or Redo lands on the saved copy and the design
   * becomes clean by it — the shell then drops this session's draft (it holds
   * work that is no longer on the canvas, and is in the redo stack only).
   */
  cleanByHistory: number;
  /**
   * 2026-12-13 (owner-reported: a slow background upload overwrote a newer
   * choice) — intent tokens for upload-then-apply handlers. Monotonic, never
   * reset, never part of a history snapshot; read only by `upload-intent.ts`.
   *   - `bgIntent` advances on every explicit background choice (any setMeta
   *     that names a background field, even with the value already there),
   *     on any write that changes a background field (undo, redo, paste,
   *     draft restore), on starting a background upload, and on init().
   *   - `zoneIntent[id]` advances whenever that zone's picture/video changes
   *     (the keys in zone-media-keys.ts — by a pick, a removal, undo, redo,
   *     paste), when the zone appears, disappears or becomes another kind of
   *     widget, and on starting a replacement upload for it. It does NOT
   *     advance for anything else about the zone (fit, corner radius,
   *     rotation, position): those are not a competing choice of picture.
   *   - `loadEpoch` advances on every init() (opening a design, reloading it).
   * An upload captures the counter when it starts and applies its result
   * only if the counter has not moved: the newest explicit choice wins.
   */
  bgIntent: number;
  zoneIntent: Record<string, number>;
  loadEpoch: number;

  // actions
  init(payload: { id: string; isSystem: boolean; zones: Zone[]; meta: BuilderState['meta']; isTouchEnabled?: boolean; idleResetMs?: number; scenes?: TemplateScene[]; updatedAt?: string | null }): void;
  setTouchEnabled(v: boolean): void;
  setIdleResetMs(n: number): void;
  /** Wave C — record the server's current updatedAt (post-save, or after
   *  a staleness-conflict "Reload theirs"). Pure metadata write: no
   *  history push, no isDirty change. */
  setServerUpdatedAt(updatedAt: string | null): void;
  /**
   * A save answered: the server holds `key` (what it sent) at `rev`. When the
   * canvas is no longer that design (an Undo landed while the save was out),
   * the design is unsaved again.
   */
  noteSavedCopy(key: string, rev: string | null): void;
  /** Phase D2.8 — add a TOUCH_POINT hotspot. Unlike addZone (which
   *  creates a content-bearing zone), this is a small, transparent
   *  tap target the operator drops on TOP of existing content. Starts
   *  at 15% × 15% so it doesn't blanket the canvas. The operator
   *  positions it over whatever they want tappable, then sets a
   *  Tap Action in the Properties panel. */
  addTouchPoint(dropAt?: { x: number; y: number }): string;
  /** Phase D2.5 — refresh scenes from server (called after CRUD ops). */
  setScenes(scenes: TemplateScene[]): void;
  /** Phase D2.5 — switch which scene the canvas shows + edits. Optimistic
   *  client-only state; doesn't dirty the template. */
  setActiveSceneId(sceneId: string | null): void;
  /** 2026-12-02 — a page was deleted on the server WITH its widgets: drop the
   *  page, its widgets, and every "Go to page" that pointed at it. Mirrors
   *  what the API just did, so it does not by itself make the template dirty. */
  removePage(sceneId: string): void;
  /** Phase D2.5 — assign one or more zones to a scene (or null = shared
   *  across every scene). Persists via the same updateZone path so the
   *  next zone-save flush picks it up. */
  assignZonesToScene(zoneIds: string[], sceneId: string | null, commit?: boolean): void;
  /**
   * Put zones on a page the builder just made for them (the Home page of a
   * blank touch board). Not an edit: no history entry, and for a blank board
   * the dirty flag is left as it was — opening one must not ask "Leave
   * without saving?", and the first Ctrl+Z must not take the placeholder off
   * Home. A real widget moved this way makes the design unsaved (the saved
   * copy has it on every page).
   */
  adoptZonesIntoPage(zoneIds: string[], sceneId: string): void;
  /** Clear the dirty flag — only if `rev` (from editRev at save start) is still current. */
  markClean(rev?: number): void;
  /**
   * 2026-12-12 (owner-reported: a version restore and a draft recovery each
   * replaced the whole design with no way back) — swap in a whole document as
   * ONE undoable step. Whatever is on the canvas now becomes the top of the
   * undo history, so Ctrl+Z after "Restore" returns exactly what was replaced,
   * unsaved edits included. Nothing else may replace the document wholesale
   * (init() is for opening a template: it starts a new history).
   *
   * `clean: true` — the new document IS the saved copy (a version restore the
   * server just wrote); `serverUpdatedAt` records that copy's revision.
   * Otherwise the document is unsaved work and the template is dirty.
   *
   * `scenes` (2026-12-13) — the pages that come WITH the document (a version
   * restore removes pages the version did not have and makes the ones it did
   * under new ids). They are adopted in the same step. Pages are saved the
   * moment they change and Undo cannot bring one back, so when the set of
   * page ids differs the replacement starts a FRESH undo history instead of
   * adding a step: no entry is left that could put a widget on a page that
   * no longer exists, or empty a page the restore just made. Returns whether
   * the history was kept, so the caller can say so where the operator sees it.
   * `undoBaseline` — the save baseline Undo puts back with the replaced
   * document (see HistoryEntry.baseline); omitted, Undo leaves it alone.
   */
  replaceDocument(
    doc: { zones: Zone[]; meta?: Partial<BuilderState['meta']>; isTouchEnabled?: boolean; idleResetMs?: number },
    opts?: { clean?: boolean; serverUpdatedAt?: string | null; scenes?: TemplateScene[]; undoBaseline?: string | null },
  ): { undoable: boolean };
  /**
   * `size` (percent-of-canvas w/h) — App Library smart-placement (world-class
   * build, 2026-07-01). Lets a caller (AppConfigForm) override the generic
   * 40x30 default with a widgetType-appropriate size (video fills 16:9,
   * QR drops as a small corner square, etc.) without touching the
   * palette/touch-tile paths, which keep their existing sizing untouched.
   */
  addZone(widgetType: string, dropAt?: { x: number; y: number }, size?: { w: number; h: number }, options?: { replacePlaceholder?: boolean }): string;
  /** Insert a picture/clip and its tight frame together as one undo step. */
  addMediaZone(kind: 'image' | 'video', url: string, dimensions: MediaDimensions | null, dropAt?: { x: number; y: number }): string;
  /**
   * Put a widget INTO an existing zone, keeping its position and size.
   *
   * Phase 2 (2026-09-11) — the widgets panel's ADD/REPLACE split. Two callers:
   *   - FILL: the operator clicks a widget while the untouched full-screen
   *     `EMPTY` placeholder a new template seeds is selected. Adding a 40x30
   *     box instead would leave that unexplained rectangle sitting behind the
   *     new widget forever, which is what a first-time operator actually saw.
   *   - REPLACE: the operator explicitly chose "Replace <zone>" in the panel.
   *     Never reachable by a plain click on a tile — a silent destructive swap
   *     is the behaviour this phase removed.
   *
   * Pushes one history entry, so Cmd/Ctrl+Z restores the previous widget.
   */
  setZoneWidget(id: string, widgetType: string, variantId?: string, variantConfig?: Record<string, any>): void;
  /**
   * Quick Layouts: replace the zones on the slice the operator is editing
   * with N pre-positioned zones (rects in 0-100 percentage space). Each zone
   * defaults to `defaultWidgetType` (IMAGE if not specified). The operator
   * then swaps widget type per-zone via the Properties panel or by dropping
   * a different widget into the zone.
   *
   * M0-6 — "the slice", not "every zone in the template": on a multi-scene
   * kiosk this replaces only the active scene's zones and the new ones join
   * that scene. See `layoutReplacementTargets`. On a one-scene (or
   * pre-scenes) template it still replaces everything, exactly as before.
   */
  applyLayout(rects: Array<{ x: number; y: number; width: number; height: number }>, defaultWidgetType?: string): void;
  duplicateZone(id: string): string | null;
  /**
   * 2026-12-12 (owner-reported) — duplicate every zone in `ids` as ONE edit:
   * one history entry (one Ctrl+Z restores the originals, one redo brings
   * every copy back) and the copies become the selection. Ctrl+D used to call
   * duplicateZone once per selected zone, which took one undo per copy and
   * left only the last copy selected. Returns the copies' ids in `ids` order.
   */
  duplicateZones(ids: string[]): string[];
  removeSelected(): void;
  updateZone(id: string, patch: Partial<Zone>, commit?: boolean): void;
  updateZones(ids: string[], patcher: (z: Zone) => Partial<Zone>, commit?: boolean): void;
  setMeta(patch: Partial<BuilderState['meta']>): void;
  select(ids: string[] | string | null, additive?: boolean, opts?: { source?: 'canvas' | 'panel' }): void;
  setActiveFieldName(name: string | null): void;
  setActiveMediaField(field: BoardMediaField | null): void;
  toggleLock(id: string): void;
  moveLayer(id: string, dir: 'up' | 'down' | 'top' | 'bottom'): void;
  flipCanvas(): void;
  setZoom(z: number): void;
  setGridSize(n: number): void;
  setSnapEnabled(v: boolean): void;
  setShowGrid(v: boolean): void;
  setShowGuides(v: boolean): void;
  setPreviewMode(v: boolean): void;
  undo(): void;
  redo(): void;
  /** Text is being typed on the canvas: the template is unsaved from the
   *  first keystroke. No history entry; the commit makes the one undo step. */
  noteTextInProgress(zoneId: string | null, config: Record<string, unknown> | null): void;
  /** The typing ended. `cancelled` = nothing was committed (Escape, or the
   *  text ended as it began): an edit that made the template unsaved on its
   *  own gives the clean state back. */
  endTextInProgress(cancelled: boolean): void;
  beginTransaction(): void;
  /** A2 — close an open transaction (e.g. field blur). No-op on history;
   *  just clears the `activeTransaction` flag so the NEXT commit=true
   *  call (a new edit session) pushes its own fresh snapshot again. */
  endTransaction(): void;
  cancelTransaction(): void;
}

/**
 * A Button's name follows its label until the operator renames it
 * (zone-naming.ts). Keeps object identity when nothing changes, which the
 * no-op checks in updateZones rely on.
 */
function withFollowedName(before: Zone, after: Zone): Zone {
  if (after === before) return after;
  const name = nameAfterEdit(before, after);
  return name === after.name ? after : { ...after, name };
}

/**
 * Stepping (undo or redo) onto `top`: the save baseline it carries, and the
 * entry that records the step back. See HistoryEntry.baseline.
 */
function stepBaseline(top: HistoryEntry, prev: BuilderState): { patch: Partial<BuilderState>; back: HistoryEntry } {
  const back = snapshot(prev);
  if (top.baseline === undefined || prev.serverUpdatedAt !== top.after) return { patch: {}, back };
  return { patch: { serverUpdatedAt: top.baseline }, back: { ...back, baseline: top.after, after: top.baseline } };
}

/**
 * 2026-12-15 (defect found in review) — the unsaved flag after an Undo or a
 * Redo: true exactly when what it landed on differs from the saved copy (what
 * a save would send, at the revision the server holds it). Landing on the
 * saved copy is clean: Save is disabled, the page leaves without asking and
 * the session's draft goes. The revision still advances either way, so a save
 * in flight never takes the landed state for the one it sent.
 */
function historyStepDirt(
  prev: BuilderState,
  landed: Pick<BuilderState, 'zones' | 'meta' | 'isTouchEnabled' | 'idleResetMs'> & { serverUpdatedAt?: string | null },
): Partial<BuilderState> {
  const rev = landed.serverUpdatedAt !== undefined ? landed.serverUpdatedAt : prev.serverUpdatedAt;
  const clean = !!prev.savedCopy && !prev.textInProgress && prev.savedCopy.rev === rev && savedCopyKey(landed) === prev.savedCopy.key;
  if (!clean) return { isDirty: true };
  return { isDirty: false, editRev: (prev.editRev ?? 0) + 1, cleanByHistory: (prev.cleanByHistory ?? 0) + 1 };
}

function snapshot(state: Pick<BuilderState, 'zones' | 'meta' | 'isTouchEnabled' | 'idleResetMs'>): HistoryEntry {
  return {
    zones: state.zones.map(z => ({ ...z })),
    meta: { ...state.meta },
    // C4 — captured alongside zones/meta so a snapshot fully describes
    // "what the operator would Save right now," touch settings included.
    isTouchEnabled: state.isTouchEnabled,
    idleResetMs: state.idleResetMs,
  };
}

/**
 * M0-6 (2026-09-12) — which zones a "Quick layout" is allowed to delete.
 *
 * A Quick Layout lays out ONE canvas. On a multi-scene touch kiosk the
 * canvas is the SCENE the operator is looking at, not the whole template:
 * the store holds every scene's zones at once (BuilderCanvas filters them
 * down for display), so a blanket `set({ zones: next })` silently deleted
 * every other scene's content. That is the same collapse class as the
 * server-side restore bug this ships with.
 *
 * The predicate is the one `ScenesPanel.zoneCountFor` already uses —
 * `(z.sceneId ?? null) === activeSceneId` — which means:
 *   - a real scene is active → only that scene's own zones are replaced;
 *     other scenes and deliberately-shared zones (sceneId null) survive;
 *   - the "Shared" pseudo-scene is active (activeSceneId null) → only the
 *     shared zones are replaced, per-scene content survives.
 *
 * `sceneCount <= 1` keeps the pre-M0-6 behaviour verbatim (replace
 * everything): with no second scene there is nothing to protect, and a
 * legacy template can hold a mix of null and default-scene zones that the
 * predicate would otherwise strand on the canvas.
 *
 * Exported so the confirm dialog can count exactly what it is about to
 * destroy instead of claiming a number that is no longer true.
 */
export function layoutReplacementTargets(
  zones: readonly Zone[],
  sceneCount: number,
  activeSceneId: string | null,
): Zone[] {
  if (sceneCount <= 1) return [...zones];
  return zones.filter((z) => (z.sceneId ?? null) === activeSceneId);
}

/**
 * The geometry a LOCKED zone refuses: its box, and its rotation (which lives
 * in `defaultConfig._zoneRotation`).
 *
 * "Lock" means the zone cannot be MOVED, RESIZED, ROTATED or DELETED. It does
 * NOT mean the zone is frozen against every edit: the operator can still
 * select it to read its properties, retype its content, apply a brand kit,
 * and — crucially — UNLOCK it. So the guard below is surgical: it puts exactly
 * this geometry back, and lets everything else (including `locked` itself,
 * which is what an unlock writes) straight through.
 */
const LOCKED_ZONE_FROZEN_KEYS = ['x', 'y', 'width', 'height'] as const;

function zoneRotationOf(z: Zone): unknown {
  const cfg = z.defaultConfig as Record<string, unknown> | null | undefined;
  return cfg && typeof cfg === 'object' ? cfg._zoneRotation : undefined;
}

function withLockedGeometry(before: Zone, after: Zone): Zone {
  let next = after;
  for (const k of LOCKED_ZONE_FROZEN_KEYS) {
    if (next[k] !== before[k]) next = { ...next, [k]: before[k] };
  }
  const was = zoneRotationOf(before);
  if (zoneRotationOf(next) !== was) {
    const cfg: Record<string, unknown> = { ...((next.defaultConfig as Record<string, unknown> | null | undefined) || {}) };
    if (was === undefined) delete cfg._zoneRotation;
    else cfg._zoneRotation = was;
    next = { ...next, defaultConfig: cfg };
  }
  return next;
}

/** Structural equality for plain document data (zones, config, meta). */
function sameValue(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  const aArr = Array.isArray(a);
  if (aArr !== Array.isArray(b)) return false;
  if (aArr) {
    const x = a as unknown[];
    const y = b as unknown[];
    if (x.length !== y.length) return false;
    for (let i = 0; i < x.length; i += 1) if (!sameValue(x[i], y[i])) return false;
    return true;
  }
  const x = a as Record<string, unknown>;
  const y = b as Record<string, unknown>;
  const keys = Object.keys(x);
  if (keys.length !== Object.keys(y).length) return false;
  for (const k of keys) {
    if (!Object.prototype.hasOwnProperty.call(y, k) || !sameValue(x[k], y[k])) return false;
  }
  return true;
}

/**
 * THE ZONE MUTATION BOUNDARY (2026-12-12, owner-reported: a locked layer
 * moved through "Align left"; a click in a text field destroyed Redo).
 *
 * Every edit to an existing zone — one zone or many, from any surface —
 * passes through here, once:
 *   1. a locked zone keeps its geometry, whatever the patch asked for;
 *   2. an unlocked zone is clamped to the canvas;
 *   3. a Button's name follows its label (zone-naming.ts);
 *   4. an edit that changed nothing returns the SAME object, which is how the
 *      callers know not to spend a history entry, discard redo or mark the
 *      template unsaved.
 *
 * `updateZone` used to skip (1) and (4): only the bulk path honoured the
 * lock, so every single-zone control (the Position & size fields, the six
 * aligns, Fill Canvas, Fit Height) moved a locked layer.
 */
function guardZoneEdit(before: Zone, after: Zone): Zone {
  if (after === before) return before;
  // A locked zone is not re-clamped either: "fixing" one that sits slightly
  // out of bounds would be its own silent move.
  let next = before.locked ? withLockedGeometry(before, after) : clampZone(after);
  next = withFollowedName(before, next);
  return sameValue(before, next) ? before : next;
}

/** Run every changed zone through the boundary. Same array back = no edit. */
function guardZoneEdits(before: Zone[], after: Zone[]): Zone[] {
  let changed = false;
  const zones = after.map((z, i) => {
    const guarded = guardZoneEdit(before[i], z);
    if (guarded !== before[i]) changed = true;
    return guarded;
  });
  return changed ? zones : before;
}

function clampZone(z: Zone): Zone {
  // A small logo or a thin banner must retain its source proportions. The
  // generic 3% minimum on each axis independently stretched their frames.
  // One documented floor for every path (resize-math.ts `minZoneSize`).
  const minimum = minZoneSize(z.widgetType);
  const width = Math.max(minimum, Math.min(100, z.width));
  const height = Math.max(minimum, Math.min(100, z.height));
  const x = Math.max(0, Math.min(100 - width, z.x));
  const y = Math.max(0, Math.min(100 - height, z.y));
  return { ...z, x, y, width, height };
}

/**
 * What every dirtying write gets, wherever it comes from (the store's own
 * `set` and the public `setState` both run it):
 *   - `editRev` advances, so a save in flight can never declare it saved;
 *   - the FIRST dirtying write of an open transaction pushes the
 *     transaction's one opening snapshot and discards redo. Until then the
 *     transaction has cost nothing — focusing a field, or starting a drag
 *     that never moves, leaves undo and redo exactly as they were.
 * A write that carries its own `past` (an action that pushes its own entry)
 * is taken as having supplied the opening snapshot. Undo / redo mark
 * themselves with `txnOpened` and are left alone.
 */
function stageDirtyingWrite(prev: BuilderState, next: Partial<BuilderState>): Partial<BuilderState> {
  if (!next || typeof next !== 'object' || next.isDirty !== true) return next;
  const out: Partial<BuilderState> = { ...next, editRev: (prev.editRev ?? 0) + 1 };
  if (prev.activeTransaction && !prev.txnOpened && !('txnOpened' in next)) {
    out.txnOpened = true;
    out.txnFuture = prev.future;
    if (!('past' in next)) out.past = [...prev.past, snapshot(prev)].slice(-HISTORY_LIMIT);
    out.future = [];
  }
  return out;
}

const BG_KEYS = ['bgColor', 'bgGradient', 'bgImage'] as const;

/**
 * Advance the upload intent counters for a write (see `bgIntent`). Runs in
 * the store's own `set` and in the public `setState`, so undo, redo, paste and
 * draft restore count as later choices exactly like a click does.
 */
function stageIntent(prev: BuilderState, next: Partial<BuilderState>): Partial<BuilderState> {
  if (!next || typeof next !== 'object') return next;
  let out = next;
  const nm = next.meta;
  if (nm && nm !== prev.meta && !('bgIntent' in next) && BG_KEYS.some((k) => (nm[k] ?? '') !== (prev.meta[k] ?? ''))) {
    out = { ...out, bgIntent: (prev.bgIntent ?? 0) + 1 };
  }
  const nz = next.zones;
  if (nz && nz !== prev.zones) {
    const before = new Map<string, Zone>();
    for (const z of prev.zones) before.set(z.id, z);
    let bumped: Record<string, number> | null = null;
    const seen = new Set<string>();
    for (const z of nz) {
      seen.add(z.id);
      const was = before.get(z.id);
      // A later choice of PICTURE for this zone (or the zone is new, or became
      // another kind of widget). Fit, radius, rotation, position are not.
      if (!was || was.widgetType !== z.widgetType || zoneMediaChanged(was.defaultConfig, z.defaultConfig)) {
        bumped ??= { ...(prev.zoneIntent ?? {}) };
        bumped[z.id] = (bumped[z.id] ?? 0) + 1;
      }
    }
    for (const id of before.keys()) {
      if (!seen.has(id)) {
        bumped ??= { ...(prev.zoneIntent ?? {}) };
        bumped[id] = (bumped[id] ?? 0) + 1;
      }
    }
    if (bumped) out = { ...out, zoneIntent: bumped };
  }
  return out;
}

export const useBuilderStore = create<BuilderState>((rawSet, get) => {
  // Every patch that dirties the template also advances editRev (see the
  // interface). Wrapping `set` here means no mutation site can forget it.
  const set: typeof rawSet = ((partial: Parameters<typeof rawSet>[0], replace?: boolean) => {
    const next = (typeof partial === 'function' ? partial(get()) : partial) as Partial<BuilderState>;
    (rawSet as (p: Partial<BuilderState>, r?: boolean) => void)(stageIntent(get(), stageDirtyingWrite(get(), next)), replace);
  }) as typeof rawSet;
  /**
   * Commit an edit to EXISTING zones (`zones` is `prev.zones` mapped, same
   * order). The one place such an edit becomes state: the boundary above
   * decides what survives, and an edit that leaves nothing changed is
   * dropped whole — no history entry, redo intact, not unsaved.
   */
  const commitZoneEdits = (prev: BuilderState, zones: Zone[], commit: boolean): boolean => {
    const guarded = guardZoneEdits(prev.zones, zones);
    if (guarded === prev.zones) return false;
    const base: Partial<BuilderState> = { zones: guarded, isDirty: true, future: [] };
    // A commit inside an open transaction does not push a second snapshot:
    // the transaction's opening snapshot covers the whole burst.
    if (commit && !prev.activeTransaction) base.past = [...prev.past, snapshot(prev)].slice(-HISTORY_LIMIT);
    set(base as BuilderState);
    return true;
  };
  return ({
  templateId: '',
  isSystem: false,
  zones: [],
  meta: {
    name: '',
    description: '',
    screenWidth: 3840,
    screenHeight: 2160,
    bgColor: '',
    bgGradient: '',
    bgImage: '',
  },
  isTouchEnabled: false,
  idleResetMs: 60000,
  touchOnAtOpen: false,
  scenes: [],
  activeSceneId: null,
  selectedIds: [],
  selectionEpoch: 0,
  selectionSource: 'canvas',
  editRev: 0,
  activeFieldName: null,
  activeMediaField: null,
  gridSize: DEFAULT_GRID_SIZE,
  snapEnabled: true,
  showGrid: true,
  showGuides: true,
  zoom: 1,
  previewMode: false,
  past: [],
  future: [],
  isDirty: false,
  activeTransaction: false,
  txnOpened: false,
  txnFuture: null,
  textInProgress: null,
  textInProgressBase: null,
  serverUpdatedAt: null,
  savedCopy: null,
  cleanByHistory: 0,
  bgIntent: 0,
  zoneIntent: {},
  loadEpoch: 0,

  init: ({ id, isSystem, zones, meta, isTouchEnabled, idleResetMs, scenes, updatedAt }) => {
    // Pick the default scene (or first by sort order) so the canvas
    // mounts on a known-good slice. Falls back to null (= show ALL
    // zones, legacy behavior) when the template has no scenes — which
    // shouldn't happen post-migration but is safer than blanking the
    // canvas if the include() ever changes server-side.
    const sceneList = scenes ?? [];
    const defaultScene = sceneList.find((s) => s.isDefault) || sceneList[0] || null;
    // A carousel's fit is read through the one shared reader as the design
    // opens, so Properties (which shows `fitMode`) reports what is drawn.
    const openedZones = zones.map(z => withCanonicalCarouselFit({ ...z }));
    set({
      templateId: id,
      isSystem,
      zones: openedZones,
      // What was opened is the saved copy, as the canvas holds it (a canonical
      // carousel fit is not an edit: the design opens clean, as before).
      savedCopy: {
        key: savedCopyKey({ zones: openedZones, meta, isTouchEnabled: isTouchEnabled ?? false, idleResetMs: idleResetMs ?? 60000 }),
        rev: updatedAt ?? null,
      },
      meta,
      isTouchEnabled: isTouchEnabled ?? false,
      touchOnAtOpen: isTouchEnabled ?? false,
      idleResetMs: idleResetMs ?? 60000,
      scenes: sceneList,
      activeSceneId: defaultScene?.id ?? null,
      selectedIds: [],
      activeFieldName: null,
      activeMediaField: null,
      past: [],
      future: [],
      isDirty: false,
      activeTransaction: false,
      txnOpened: false,
      txnFuture: null,
      textInProgress: null,
      textInProgressBase: null,
      serverUpdatedAt: updatedAt ?? null,
      // A pending upload from before this load never applies to it.
      bgIntent: get().bgIntent + 1,
      loadEpoch: get().loadEpoch + 1,
    });
  },

  noteTextInProgress: (zoneId, config) => {
    const prev = get();
    // Written with the raw setter: typing is not a history event (the commit
    // is), so no snapshot, no redo discard, no transaction bookkeeping. The
    // revision still advances so a save in flight cannot mark this clean.
    const rev = (prev.editRev ?? 0) + 1;
    const base = prev.textInProgressBase ?? { wasDirty: prev.isDirty, zones: prev.zones, meta: prev.meta, rev };
    (rawSet as (p: Partial<BuilderState>) => void)({
      // A field with no draftable value never replaces canvas text's.
      textInProgress: zoneId && config ? { zoneId, config } : (prev.textInProgress ?? { zoneId: null, config: null }),
      // A write that landed between two keystrokes stays counted: the base
      // follows the revision only while typing is the only thing moving it.
      textInProgressBase: prev.textInProgressBase && prev.editRev !== prev.textInProgressBase.rev ? base : { ...base, rev },
      isDirty: true,
      editRev: rev,
    });
  },

  endTextInProgress: (cancelled) => {
    const prev = get();
    if (!prev.textInProgress && !prev.textInProgressBase) return;
    const base = prev.textInProgressBase;
    const patch: Partial<BuilderState> = { textInProgress: null, textInProgressBase: null };
    // Clean again only when the typing alone made it unsaved and nothing else
    // was written meanwhile — to the zones, the canvas settings or anything
    // else that a save carries (the revision moves on every such write).
    if (cancelled && base && !base.wasDirty && prev.editRev === base.rev && prev.zones === base.zones && prev.meta === base.meta) patch.isDirty = false;
    (rawSet as (p: Partial<BuilderState>) => void)(patch);
  },

  // C4 (Wave C, 2026-07-02) — "undo silently skips whole classes of
  // edits: touch mode, idle-reset" (05-EDITOR-CRUSH-LENSES.md). Both
  // actions previously wrote isDirty with NO history push at all, so
  // Cmd-Z right after flipping touch mode reverted an unrelated earlier
  // zone/meta edit instead of the toggle itself. Now they snapshot
  // BEFORE the change (same "commit the prior state" pattern as every
  // other mutator), respecting an open transaction exactly like
  // updateZone/setMeta — if a caller ever wraps a burst of idle-reset
  // changes in begin/endTransaction (e.g. a future slider control),
  // the whole burst still collapses to one undo step instead of one
  // snapshot per tick.
  setTouchEnabled: (v) => {
    const prev = get();
    if (prev.isTouchEnabled === v) return; // no-op guard: don't spend a history slot on a redundant call
    const base: Partial<BuilderState> = { isTouchEnabled: v, isDirty: true, future: [] };
    if (!prev.activeTransaction) base.past = [...prev.past, snapshot(prev)].slice(-HISTORY_LIMIT);
    set(base as BuilderState);
  },
  setIdleResetMs: (n) => {
    const prev = get();
    const clamped = Math.max(5000, Math.min(600000, n));
    if (prev.idleResetMs === clamped) return;
    const base: Partial<BuilderState> = { idleResetMs: clamped, isDirty: true, future: [] };
    if (!prev.activeTransaction) base.past = [...prev.past, snapshot(prev)].slice(-HISTORY_LIMIT);
    set(base as BuilderState);
  },

  // Phase D2.8 (2026-05-12) — operator: "i dont like how the initial
  // touch point is the full screen and you need to shrink it down...
  // just have an option to add touch point and keep adding smaller
  // squares i can resize across the entire teamplate."
  //
  // addTouchPoint creates an overlay-style hotspot — a small (15%×15%
  // default), transparent, named tap target the operator drops on
  // top of existing content. It's a zone like any other, but the
  // widget renders invisibly at runtime (player shows nothing; only
  // the tap is consumed). The builder paints a distinctive dashed
  // outline so the operator can see and reposition it.
  addTouchPoint: (dropAt) => {
    const id = crypto.randomUUID();
    const past = [...get().past, snapshot(get())].slice(-HISTORY_LIMIT);
    const zones = get().zones;
    // Smaller default than addZone's 40×30. Touch points are meant
    // to overlay specific UI, not blanket-cover content.
    const w = 15;
    const h = 15;
    let x: number, y: number;
    if (dropAt) {
      x = Math.max(0, Math.min(100 - w, dropAt.x - w / 2));
      y = Math.max(0, Math.min(100 - h, dropAt.y - h / 2));
    } else {
      // Stagger so the 2nd / 3rd / 4th touch point doesn't stack on
      // top of the previous one. Walk in a 5%-offset diagonal until
      // we'd run off canvas, then reset to (10, 10).
      const tpCount = zones.filter((z) => z.widgetType === 'TOUCH_POINT').length;
      const offset = (tpCount * 5) % 60;
      x = 10 + offset;
      y = 10 + offset;
      if (x + w > 100 || y + h > 100) { x = 10; y = 10; }
    }
    const activeSceneId = get().activeSceneId;
    const next: Zone = clampZone({
      id,
      name: `Touch point ${zones.filter((z) => z.widgetType === 'TOUCH_POINT').length + 1}`,
      widgetType: 'TOUCH_POINT',
      x, y, width: w, height: h,
      zIndex: zones.reduce((m, z) => Math.max(m, z.zIndex), 0) + 1,
      sortOrder: zones.length,
      defaultConfig: {},
      sceneId: activeSceneId,
    });
    set({
      zones: [...zones, next],
      past,
      future: [],
      selectedIds: [id],
      // Auto-enable touch mode the first time the operator drops a
      // touch point — if they're adding a hotspot, the template is
      // by definition touch-interactive. Saves a step.
      isTouchEnabled: true,
      isDirty: true,
    });
    return id;
  },

  setZoneWidget: (id, widgetType, variantId, variantConfig) => {
    const prev = get();
    const zone = prev.zones.find((z) => z.id === id);
    if (!zone) return;
    const canonical = canonicalWidgetType(widgetType);
    // Website Tabs flips touch mode on exactly like a TOUCH_ tile (see addZone).
    const isTouchTile = widgetType.startsWith('TOUCH_') || widgetType === 'WEBSITE_TABS';
    // The zone's NAME is the operator's if they renamed it; auto-generated
    // names ("Clock 3", and the seeded placeholder) must follow the widget or
    // the layers panel ends up labelling a photo "Clock 3" forever.
    const autoName = `${widgetLabel(zone.widgetType)} `;
    const looksAuto =
      zone.widgetType === 'EMPTY' ||
      !zone.name ||
      nameFollowsLabel(zone) ||
      new RegExp(`^${autoName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\d+$`).test(zone.name);
    const index = prev.zones.findIndex((z) => z.id === id) + 1;
    // 2026-12-02 — a button is not a full-screen thing. Filling the seeded
    // full-screen placeholder with a touch widget used to make a button the
    // size of the whole screen (the very first thing a touch builder adds);
    // it now lands at the size a dropped one gets, near the top. Every other
    // widget still takes the placeholder's box, as before — and so does a
    // touch widget filling a slot the user placed and sized themselves: only
    // the full-screen one is re-boxed.
    const { screenWidth: sw, screenHeight: sh } = prev.meta;
    const fullScreenSlot = zone.x <= 0.5 && zone.y <= 0.5 && zone.width >= 99.5 && zone.height >= 99.5;
    const natural = zone.widgetType === 'EMPTY' && fullScreenSlot && widgetType.startsWith('TOUCH_')
      ? (resolveDropSize(widgetType, variantId) ?? { w: 15, h: sw > 0 && sh > sw ? Math.round((15 * sw / sh) * 10) / 10 : 15 })
      : null;
    const box = natural ? { x: (100 - natural.w) / 2, y: 12, width: natural.w, height: natural.h } : {};
    // Through the boundary: filling or replacing a LOCKED zone swaps its
    // widget where it stands — it is not moved, resized or un-rotated.
    const zones = guardZoneEdits(prev.zones, prev.zones.map((z) =>
      z.id === id
        ? ({
            ...z,
            ...box,
            widgetType: canonical,
            name: looksAuto ? nameForNewZone(canonical, { ...seedDefaultConfig(widgetType), ...(variantConfig || {}) }, index) : z.name,
            // The SAME seeds addZone uses, then the variant's own config, then
            // the variant id last so it can never be shadowed.
            defaultConfig: {
              ...seedDefaultConfig(widgetType),
              ...(variantConfig || {}),
              ...(variantId ? { variant: variantId } : {}),
            },
          })
        : z,
    ));
    set({
      zones,
      past: [...prev.past, snapshot(prev)].slice(-HISTORY_LIMIT),
      future: [],
      isDirty: true,
      selectedIds: [id],
      // Filling the seeded placeholder keeps the SAME zone id, so without
      // this the left rail never opened the editor for the operator's very
      // first widget. See selectionEpoch.
      selectionEpoch: prev.selectionEpoch + 1,
      activeFieldName: null,
      activeMediaField: null,
      ...(isTouchTile && !prev.isTouchEnabled ? { isTouchEnabled: true } : {}),
    });
  },

  setScenes: (scenes) => {
    const state = get();
    const prev = state.activeSceneId;
    const stillThere = prev && scenes.find((s) => s.id === prev);
    const fallback = scenes.find((s) => s.isDefault) || scenes[0] || null;
    // Codex T04 (2026-09-13): `null` is the operator's EXPLICIT "Shared" view —
    // a refetch must not bounce them to the default scene. Only a selected
    // scene that no longer exists falls back.
    const activeSceneId = prev === null ? null : stillThere ? prev : (fallback?.id ?? null);
    // A deleted scene's zones: the API re-homes SAVED ones to the default scene;
    // do the same for the local copies (including unsaved ones) so nothing is
    // sent with a dead sceneId or vanishes from every view. Reconciliation, not
    // an edit: no history entry; dirty only if something actually moved.
    const known = new Set(scenes.map((s) => s.id));
    let moved = 0;
    const zones = state.zones.map((z) => {
      if (z.sceneId && !known.has(z.sceneId)) { moved += 1; return { ...z, sceneId: fallback?.id ?? null }; }
      return z;
    });
    set(moved > 0 ? { scenes, activeSceneId, zones, isDirty: true } : { scenes, activeSceneId });
  },

  removePage: (sceneId) => {
    const prev = get();
    const scenes = prev.scenes.filter((s) => s.id !== sceneId);
    set({
      scenes,
      zones: zonesAfterPageDelete(prev.zones, sceneId),
      // The page is already gone on the server and the dialog says the delete
      // cannot be undone. Undo history from before it would bring back
      // widgets on a page that no longer exists (and the next Save would be
      // refused for a dead page id), so it ends here.
      past: [],
      future: [],
      selectedIds: [],
      activeFieldName: null,
      activeMediaField: null,
      activeSceneId: prev.activeSceneId === sceneId ? (startPage(scenes)?.id ?? null) : prev.activeSceneId,
    });
  },

  setActiveSceneId: (sceneId) => {
    // Drop selection when switching scenes — selecting a zone that's
    // not visible on the current scene is a UX dead-end.
    set({ activeSceneId: sceneId, selectedIds: [], activeFieldName: null, activeMediaField: null });
  },

  assignZonesToScene: (zoneIds, sceneId, commit = true) => {
    const prev = get();
    if (zoneIds.length === 0) return;
    const ids = new Set(zoneIds);
    commitZoneEdits(prev, prev.zones.map((z) => (ids.has(z.id) ? { ...z, sceneId: sceneId ?? null } : z)), commit);
  },

  adoptZonesIntoPage: (zoneIds, sceneId) => {
    if (zoneIds.length === 0) return;
    const ids = new Set(zoneIds);
    const prev = get();
    const zones = prev.zones.map((z) => (ids.has(z.id) ? { ...z, sceneId } : z));
    // Also re-home the same zones in the undo history, so undoing a later
    // edit never drops them back off the page (pages cannot be undone).
    const rehome = (e: HistoryEntry): HistoryEntry => ({ ...e, zones: e.zones.map((z) => (ids.has(z.id) ? { ...z, sceneId } : z)) });
    // 2026-12-14 (found in review) — a blank board's placeholder is nothing
    // to save, and the board stays "saved". A REAL widget that moves onto the
    // page is different: the saved copy still has it on every page, so the
    // design is unsaved, and a save already on its way must not call it saved
    // (the edit revision advances with the flag). This matters since a save
    // with nothing unsaved sends nothing: touch switched on, Save pressed
    // while Home was still being made, and the widgets' page was never sent.
    // `txnOpened` is passed as it is, so a gesture open at that moment keeps
    // its own undo step (stageDirtyingWrite leaves it alone).
    const real = prev.zones.some((z) => ids.has(z.id) && z.widgetType !== 'EMPTY' && z.sceneId !== sceneId);
    set({ zones, past: prev.past.map(rehome), future: prev.future.map(rehome), ...(real ? { isDirty: true, txnOpened: prev.txnOpened } : {}) });
  },

  markClean: (rev) => {
    if (rev !== undefined && get().editRev !== rev) return; // edits landed after that save started
    set({ isDirty: false });
  },

  replaceDocument: (doc, opts = {}) => {
    const prev = get();
    const scenes = opts.scenes ?? prev.scenes;
    const undoable = !opts.scenes || samePageSet(prev.scenes, scenes);
    // Last line of defence only: a caller applying a stored document fits it
    // to the pages first and tells the operator (pages.ts fitZonesToPages),
    // and a restore brings its own pages. A page id that still slipped
    // through must not be saved (the Save would be refused for it).
    const pages = new Set(scenes.map((s) => s.id));
    const zones = doc.zones.map((z) => ({
      ...z,
      sceneId: z.sceneId && pages.has(z.sceneId) ? z.sceneId : null,
    }));
    const clean = opts.clean === true;
    const view = prev.activeSceneId;
    const after = opts.serverUpdatedAt !== undefined ? opts.serverUpdatedAt : prev.serverUpdatedAt;
    const replaced: HistoryEntry = opts.undoBaseline !== undefined
      ? { ...snapshot(prev), baseline: opts.undoBaseline, after }
      : snapshot(prev);
    set({
      zones,
      ...(opts.scenes
        ? { scenes, activeSceneId: view === null || scenes.some((s) => s.id === view) ? view : (startPage(scenes)?.id ?? null) }
        : {}),
      meta: { ...prev.meta, ...(doc.meta ?? {}) },
      isTouchEnabled: doc.isTouchEnabled ?? prev.isTouchEnabled,
      idleResetMs: doc.idleResetMs ?? prev.idleResetMs,
      past: undoable ? [...prev.past, replaced].slice(-HISTORY_LIMIT) : [],
      future: [],
      selectedIds: [],
      activeFieldName: null,
      activeMediaField: null,
      // Replacing the document ends any open edit burst; this write carries
      // its own undo entry, so the burst's bookkeeping is closed with it.
      activeTransaction: false,
      txnOpened: false,
      txnFuture: null,
      isDirty: !clean,
      // Always a new revision, clean or not: a save that was in flight when
      // the document was replaced must not mark THIS document saved.
      ...(clean ? { editRev: (prev.editRev ?? 0) + 1 } : {}),
      ...(opts.serverUpdatedAt !== undefined ? { serverUpdatedAt: opts.serverUpdatedAt } : {}),
      // A clean replacement IS the server's copy (a restore, Reload theirs).
      ...(clean
        ? {
          savedCopy: {
            key: savedCopyKey({
              zones,
              meta: { ...prev.meta, ...(doc.meta ?? {}) },
              isTouchEnabled: doc.isTouchEnabled ?? prev.isTouchEnabled,
              idleResetMs: doc.idleResetMs ?? prev.idleResetMs,
            }),
            rev: after,
          },
        }
        : {}),
    } as Partial<BuilderState> as BuilderState);
    return { undoable };
  },

  addMediaZone: (kind, url, dimensions, dropAt) => {
    const before = get();
    const size = dimensions ? naturalMediaSize(dimensions, { width: before.meta.screenWidth, height: before.meta.screenHeight }) : { w: 40, h: 40 };
    const count = before.zones.filter(z => z.widgetType !== 'EMPTY').length;
    const at = dropAt ?? { x: 50 + (count % 5) * 3, y: 50 + (count % 5) * 3 };
    const id = get().addZone(kind === 'image' ? 'IMAGE' : 'VIDEO', at, size, { replacePlaceholder: true });
    set({
      zones: get().zones.map(z => z.id === id ? {
        ...z,
        defaultConfig: { assetUrl: url, fit: 'contain', fitMode: 'contain', ...(dimensions ? { _mediaWidth: dimensions.width, _mediaHeight: dimensions.height } : {}) },
      } : z),
      isDirty: true,
    });
    return id;
  },

  addZone: (widgetType, dropAt, size, options) => {
    const id = crypto.randomUUID();
    const existing = get().zones;
    const replaceBlank = options?.replacePlaceholder && existing.length === 1 && existing[0].widgetType === 'EMPTY' && !existing[0].locked;
    const zones = replaceBlank ? [] : existing;
    const past = [...get().past, snapshot(get())].slice(-HISTORY_LIMIT);
    // App Library smart-placement (world-class build, 2026-07-01) — a
    // generic 40x30 box for every widget was wrong for both a full-bleed
    // video and a tiny QR code alike. `size` is opt-in and ONLY ever passed
    // by the App Library's AppConfigForm (keyed off the app's `defaultSize`,
    // with its own widgetType-keyed fallback for apps that didn't specify
    // one — see AppConfigForm.tsx). The plain Widgets palette / touch-tile
    // click-to-add path (VariantPicker, BuilderShell drag/drop) NEVER passes
    // `size`, so their existing 40x30 / 15x15 sizing is completely
    // unaffected — this parameter is additive, not a behavior change to the
    // pre-existing paths.
    const w = size?.w ?? 40;
    const h = size?.h ?? 30;
    // Center the new zone on the drop point if one was provided
    // (caller resolves the drop x/y in template-percentage space).
    // Without this, every drop landed at the fixed default 10,10 so
    // every new zone stacked on top of the previous one — partner
    // reported it ditto: "i drag and drop to certain places on the
    // canvas but it drops it right on top of the other one."
    //
    // 2026-04-29: When no dropAt (click from the palette sidebar),
    // stagger each new zone by 5% from the previous zone so click-
    // added widgets land visibly offset rather than all stacking at
    // (10, 10). Wraps back to (10, 10) when we'd hit the canvas edge.
    let x: number, y: number;
    if (dropAt) {
      x = Math.max(0, Math.min(100 - w, dropAt.x - w / 2));
      y = Math.max(0, Math.min(100 - h, dropAt.y - h / 2));
    } else {
      // 2026-05-03 — operator: "one widget overwrites the next 6 widgets
      // in the same category." Each new zone now goes to the right of
      // the previous one (no overlap), wrapping to a new row when it
      // would exceed the canvas width, and resetting to (10,10) when
      // it would exceed canvas height. This way clicking 6 widget
      // tiles in a row produces 6 visually distinct zones laid out in
      // a sensible reading order — not a stack of cascading rectangles
      // pretending to be six separate widgets but mostly hidden.
      const gap = 2; // 2% gap between zones so borders don't touch
      const last = zones.length > 0 ? zones[zones.length - 1] : null;
      if (!last) {
        x = 10;
        y = 10;
      } else {
        const tryX = last.x + last.width + gap;
        if (tryX + w <= 100) {
          // Same row, just to the right of the previous zone
          x = tryX;
          y = last.y;
        } else {
          // Wrap to next row at left edge, below the previous zone
          x = 10;
          y = last.y + last.height + gap;
          if (y + h > 100) {
            // Canvas full — reset to top-left, accept overlap with row 1
            y = 10;
          }
        }
      }
    }
    // Seed a sensible defaultConfig per widget type so freshly
    // dropped zones render visibly instead of as a transparent box
    // — partner reported "when i drag and drop it doesnt keep any
    // of the UI, its just a transparent box." Most widget renderers
    // gracefully fall back when their config is empty (e.g. CLOCK
    // shows the live time), but TEXT/RICH_TEXT/WEBPAGE/etc. need a
    // placeholder string so the operator sees SOMETHING and knows
    // where to click to edit.
    // Seeds use the SAME config keys the widgets actually read from
    // WidgetRenderer.tsx. Earlier version seeded e.g. `text` for TEXT
    // but TextWidget reads `config.content`, so the seed had no
    // effect and the widget rendered the bare "Your text here"
    // fallback (or nothing for image/video/logo widgets which have
    // no fallback at all). Audited every key against WidgetRenderer.

    // Sprint 11h — decorations all collapse to widgetType='DECORATION'
    // with their variant in defaultConfig. The palette tile keeps a
    // distinct DECORATION_* type so it can carry its own label / icon
    // / desc; once it lands as a zone, the type folds into the canonical
    // DECORATION dispatch in WidgetRenderer.
    // Phase D2.9 — touch palette tiles (TOUCH_HOTSPOT, TOUCH_ARROW_*,
    // TOUCH_CIRCLE, etc.) all canonicalize to widgetType='TOUCH_POINT'
    // with their variant carried in defaultConfig. The seedDefault
    // switch above already sets the variant key.
    const isTouchTile = isTouchPointTile(widgetType);
    // 2026-09-28 — Website Tabs is a touch surface too: dropping it turns the
    // template's touch mode on, same as any TOUCH_ tile — but it is NOT a
    // touch TILE: it is the whole screen, so it must not take the 15×15
    // hotspot drop size below. (Nor is it a `TOUCH_` type — that prefix
    // canonicalises to TOUCH_POINT.)
    const enablesTouch = widgetType.startsWith('TOUCH_') || widgetType === 'WEBSITE_TABS';
    const canonical = canonicalWidgetType(widgetType);
    // A full-canvas drop (Website Tabs asks for 100×100 through drop-sizes)
    // belongs at the origin; the stagger above would push it off the canvas
    // and clampZone would then shrink it.
    if (w >= 100) x = 0;
    if (h >= 100) y = 0;
    // Phase D2.5 — new zones inherit the currently-active scene so the
    // operator's mental model holds: "I clicked Add while editing
    // Scene B, the new widget belongs to Scene B." Shared zones (those
    // that render in every scene) are an explicit operator choice via
    // the properties panel.
    const activeSceneId = get().activeSceneId;

    // Phase D2.9 — touch tiles drop SMALLER than regular content zones
    // (15% × 15% vs the 40% × 30% default) so the operator doesn't
    // have to shrink them every time. Most touch widgets sit on top
    // of other content as tap hotspots; making them blanket-cover the
    // canvas by default was the "i dont like how the inital touch
    // point is the full screen and you need to shrink it down" issue.
    // 2026-12-02 — on a PORTRAIT canvas 15% × 15% is a tall sliver (162 × 288 px
    // on 1080 × 1920); keep the tile square there. Landscape is unchanged.
    const { screenWidth: sw, screenHeight: sh } = get().meta;
    const portraitH = sw > 0 && sh > sw ? Math.round((15 * sw / sh) * 10) / 10 : 15;
    const touchSize = isTouchTile ? { w: 15, h: portraitH } : null;
    const finalW = touchSize?.w ?? w;
    const finalH = touchSize?.h ?? h;
    // Recenter if we shrank — the original drop point should still be
    // the visual center of the smaller zone.
    if (touchSize && dropAt) {
      x = Math.max(0, Math.min(100 - finalW, dropAt.x - finalW / 2));
      y = Math.max(0, Math.min(100 - finalH, dropAt.y - finalH / 2));
    }
    // 2026-12-11 — no drop point (a palette click): the widget goes into the
    // largest free rectangle on the page being edited that fits it, so it
    // does not land on top of one already there. The row-by-row placement
    // above is kept for a page with no room left. The placeholder (EMPTY) is
    // not an obstacle: it is a slot meant to be covered.
    if (!dropAt) {
      const onPage = activeSceneId
        ? zones.filter((z) => !z.sceneId || z.sceneId === activeSceneId)
        : zones;
      // 2026-12-12 — a rotated zone is an obstacle with its ROTATED bounds
      // (what is on the glass), so a new widget never lands on its corners.
      const spot = placeInFreeSpace(
        onPage.filter((z) => z.widgetType !== 'EMPTY').map((z) => visualBox(z, { width: sw, height: sh })),
        finalW,
        finalH,
      );
      if (spot) { x = spot.x; y = spot.y; }
    }

    const next: Zone = clampZone({
      id,
      // A Button is named after its label ("Lunch menu"), every other widget
      // "<Type> <n>" as before — see zone-naming.ts.
      name: nameForNewZone(canonical, seedDefaultConfig(widgetType), zones.length + 1),
      widgetType: canonical,
      x,
      y,
      width: finalW,
      height: finalH,
      zIndex: zones.reduce((m, z) => Math.max(m, z.zIndex), 0) + 1,
      sortOrder: zones.length,
      defaultConfig: seedDefaultConfig(widgetType),
      sceneId: activeSceneId,
    });
    set({
      zones: [...zones, next],
      past,
      future: [],
      selectedIds: [id],
      isDirty: true,
      // Phase D2.9 — dropping ANY touch tile auto-enables the
      // template's touch mode. The big "Make this template
      // interactive" CTA in Properties becomes superfluous once
      // widgets carry the intent themselves.
      ...(enablesTouch && !get().isTouchEnabled ? { isTouchEnabled: true } : {}),
    });
    return id;
  },

  // 2026-05-09 — Quick Layouts. Operator: "i need to add multiple
  // items to the same screen, add images, video, url, splits the
  // screen into multiple areas." The builder already supports
  // multi-zone (drop N widgets, position each) but doing 4 quadrants
  // by hand is fiddly. This action clears the zones on the slice being
  // edited and lays out N zones at preset positions. Each zone defaults to IMAGE
  // (operator can swap widget type via Properties panel or by
  // dragging a different widget into the zone). Mirrors the "split
  // screen" wizard pattern in Yodeck / Rise Vision / OptiSigns.
  //
  // rects are in template-percentage space (0-100, top-left origin).
  //
  // M0-6 (2026-09-12) — scene-aware. Before this, applyLayout wiped
  // `zones` wholesale and created replacements with NO sceneId, so on a
  // multi-scene touch kiosk one Quick Layout deleted every other scene's
  // content AND left the new zones shared-across-every-scene. Both halves
  // are fixed by `layoutReplacementTargets` (see its doc comment): only
  // the slice the operator is editing is replaced, and the new zones join
  // that slice — exactly like `addZone` already does.
  applyLayout: (rects, defaultWidgetType = 'IMAGE') => {
    const prev = get();
    const past = [...prev.past, snapshot(prev)].slice(-HISTORY_LIMIT);
    const activeSceneId = prev.activeSceneId;
    const doomed = new Set(
      layoutReplacementTargets(prev.zones, prev.scenes.length, activeSceneId).map((z) => z.id),
    );
    const kept = prev.zones.filter((z) => !doomed.has(z.id));
    // Stack the new zones ABOVE whatever survived rather than restarting at
    // 1 — a kept SHARED zone (a logo) renders on the active scene alongside
    // them, so colliding zIndex/sortOrder would make the stacking order
    // ambiguous. With nothing kept (the single-scene path) this is exactly
    // the old `i + 1` / `i`.
    const baseZ = kept.reduce((m, z) => Math.max(m, z.zIndex), 0);
    const baseOrder = kept.length;
    const next: Zone[] = rects.map((r, i) => clampZone({
      id: crypto.randomUUID(),
      name: `Zone ${i + 1}`,
      widgetType: defaultWidgetType,
      x: r.x, y: r.y, width: r.width, height: r.height,
      zIndex: baseZ + i + 1,
      sortOrder: baseOrder + i,
      defaultConfig: {},
      sceneId: activeSceneId,
    }));
    set({ zones: [...kept, ...next], past, future: [], selectedIds: next.length ? [next[0].id] : [], isDirty: true });
  },

  duplicateZone: (id) => {
    const ids = get().duplicateZones([id]);
    return ids[0] ?? null;
  },

  duplicateZones: (ids) => {
    const prev = get();
    const originals = ids
      .map((id) => prev.zones.find((z) => z.id === id))
      .filter((z): z is Zone => !!z);
    if (originals.length === 0) return [];
    // A4 — respect an open transaction: alt-drag-duplicate wraps N
    // duplicateZone calls (one per selected zone) in a single
    // beginTransaction so the whole gesture is ONE undo step. Outside a
    // transaction (Cmd-D, bottom-bar button, context menu) each call
    // pushes its own snapshot exactly as before.
    // Inside a transaction (Alt-drag duplicate) the transaction's opening
    // snapshot is the undo step; outside one this pushes its own.
    const history: Partial<BuilderState> = prev.activeTransaction
      ? {}
      : { past: [...prev.past, snapshot(prev)].slice(-HISTORY_LIMIT) };
    const copies: Zone[] = originals.map((original, i) => clampZone({
      ...original,
      id: crypto.randomUUID(),
      name: `${original.name} copy`,
      x: original.x + 2,
      y: original.y + 2,
      zIndex: original.zIndex + 1,
      sortOrder: prev.zones.length + i,
      // M0-7 (2026-09-12) — the COPY always lands unlocked, even when its
      // source was locked. `...original` used to carry the flag through, which
      // was harmless while the lock enforced nothing; now it would hand the
      // operator a brand-new zone at +2/+2 that refuses to move. Matches what
      // pasteClipboard already does for ⌘V, so ⌘D and ⌘V agree.
      locked: false,
    }));
    const newIds = copies.map((c) => c.id);
    set({ zones: [...prev.zones, ...copies], ...history, future: [], selectedIds: newIds, isDirty: true });
    return newIds;
  },

  // M0-7 (2026-09-12) — a LOCKED zone is not deletable.
  //
  // This is the choke point every delete affordance funnels through (Del /
  // Backspace, the right-click menu, the layers-panel trash, the bottom
  // bar), so the filter lives HERE rather than at four call sites — the
  // reported bug was "marquee-select-all, press Delete, the locked zone
  // goes with everything else", and a per-call-site fix leaves the next
  // delete path someone adds unprotected.
  removeSelected: () => {
    const { selectedIds, zones, activeSceneId } = get();
    if (selectedIds.length === 0) return;
    const selected = new Set(selectedIds);
    // 2026-12-12 (owner-reported) — never delete what the operator cannot
    // see: a selected zone on another page (the Layers panel used to list,
    // and select, every page's widgets) survives. Same filter as the canvas.
    const doomed = new Set(zones.filter(z => selected.has(z.id) && !z.locked && zoneVisibleInEditor(z, activeSceneId)).map(z => z.id));
    const filtered = zones.filter(z => !doomed.has(z.id));
    // Nothing actually removed (empty selection of survivors, or every
    // selected zone is locked) — no history entry, no isDirty, no selection
    // change. A Delete that deletes nothing must not cost an undo step.
    if (filtered.length === zones.length) return;
    const past = [...get().past, snapshot(get())].slice(-HISTORY_LIMIT);
    set({
      zones: filtered,
      past,
      future: [],
      // Keep the locked survivors selected so the operator can SEE what
      // refused to go (and reach the Unlock control on it). With nothing
      // locked this is `[]` — byte-identical to the previous behaviour.
      selectedIds: selectedIds.filter(id => !doomed.has(id)),
      isDirty: true,
    });
  },

  // Both go through commitZoneEdits — the zone mutation boundary. Every
  // geometry path in the editor ends in one of these two calls: the
  // Position & size fields, the single- and multi-select aligns, Distribute,
  // Fill Canvas / Fit Height, canvas drag / resize / rotate, arrow-key nudge,
  // the rotation inputs, Fit frame, Review auto-fixes and chat-to-edit. A
  // locked zone keeps its geometry on all of them; CONTENT edits (retyping,
  // brand-apply, paste-style, POS / custom-data auto-map) still land, because
  // a lock is not a reason to leave one widget off-brand.
  updateZone: (id, patch, commit = false) => {
    const prev = get();
    commitZoneEdits(prev, prev.zones.map(z => (z.id === id ? { ...z, ...patch } : z)), commit);
  },

  updateZones: (ids, patcher, commit = false) => {
    const prev = get();
    const idSet = new Set(ids);
    commitZoneEdits(prev, prev.zones.map(z => (idSet.has(z.id) ? { ...z, ...patcher(z) } : z)), commit);
  },

  setMeta: (patch) => {
    const prev = get();
    // A write of the values already there is not an edit — but naming a
    // background field is still an explicit background CHOICE: a pending
    // upload must not overwrite it (see `bgIntent`).
    if ((Object.keys(patch) as Array<keyof BuilderState['meta']>).every((k) => sameValue(prev.meta[k], patch[k]))) {
      if (BG_KEYS.some((k) => k in patch)) set({ bgIntent: prev.bgIntent + 1 });
      return;
    }
    const meta = { ...prev.meta, ...patch };
    const base: Partial<BuilderState> = { meta, isDirty: true, future: [] };
    // A2 — same coalescing as updateZone/updateZones. setMeta previously
    // snapshotted on EVERY call, which is what made typing a template
    // Name/Description or dragging a background gradient/color input
    // evict the 50-deep history one character at a time.
    if (!prev.activeTransaction) base.past = [...prev.past, snapshot(prev)].slice(-HISTORY_LIMIT);
    set(base as BuilderState);
  },

  select: (ids, additive = false, opts) => {
    const selectionSource = opts?.source ?? 'canvas';
    if (ids === null) {
      set({ selectedIds: [], activeFieldName: null, activeMediaField: null, selectionSource });
      return;
    }
    const arr = Array.isArray(ids) ? ids : [ids];
    if (additive) {
      const curr = new Set(get().selectedIds);
      arr.forEach(id => curr.has(id) ? curr.delete(id) : curr.add(id));
      set({ selectedIds: Array.from(curr), activeMediaField: null, selectionEpoch: get().selectionEpoch + 1, selectionSource });
    } else {
      // A re-click on the already-selected zone bumps the epoch so the editor
      // re-opens (see selectionEpoch); the active field survives it.
      const prev = get().selectedIds;
      const sameSelection = prev.length === arr.length && prev.every((id) => arr.includes(id));
      set({
        selectedIds: arr,
        selectionEpoch: get().selectionEpoch + 1,
        selectionSource,
        activeFieldName: sameSelection ? get().activeFieldName : null,
        activeMediaField: sameSelection ? get().activeMediaField : null,
      });
    }
  },

  setActiveFieldName: (name) => set({ activeFieldName: name, ...(name ? { activeMediaField: null } : {}) }),
  setActiveMediaField: (field) => set({ activeMediaField: field, ...(field ? { activeFieldName: null } : {}) }),

  toggleLock: (id) => {
    const prev = get();
    const past = [...prev.past, snapshot(prev)].slice(-HISTORY_LIMIT);
    set({
      zones: prev.zones.map(z => z.id === id ? { ...z, locked: !z.locked } : z),
      past,
      future: [],
      isDirty: true,
    });
  },

  moveLayer: (id, dir) => {
    const prev = get();
    const idx = prev.zones.findIndex(z => z.id === id);
    if (idx === -1) return;
    // 2026-09-13 (Codex T03) — "Bring forward" used to be zIndex + 1: bringing a
    // zone at 1 forward past one at 2 produced TWO zones at 2, and which one the
    // browser painted on top then depended on DOM order. Reorder against the
    // actual neighbouring stack entry instead, then normalise every zIndex to
    // its stacking position so ties can never come back. Stacking order =
    // zIndex ascending, array order as the stable tie-breaker.
    const order = prev.zones.map((z, i) => ({ z, i })).sort((a, b) => (a.z.zIndex - b.z.zIndex) || (a.i - b.i));
    const pos = order.findIndex(o => o.z.id === id);
    // 2026-12-12 (owner-reported) — the stack is ONE list for every page, so
    // stepping to the adjacent entry could swap with a widget on another page:
    // the step was spent and nothing on the glass changed. A step now moves
    // past the next layer the operator can SEE (this page + the shared layer,
    // the canvas's filter); other pages' widgets keep their relative order.
    // A zone that is not on the canvas (an API call, never the UI) is ordered
    // among its own page's peers.
    const active = prev.activeSceneId;
    const self = prev.zones[idx];
    const viewOf = zoneVisibleInEditor(self, active) ? active : (self.sceneId ?? null);
    const peers = order.map((o, r) => (zoneVisibleInEditor(o.z, viewOf) ? r : -1)).filter(r => r >= 0);
    const k = peers.indexOf(pos);
    let anchor = -1;          // stack position of the visible layer to step past
    let after = true;         // land just above (true) or just below (false) it
    if (dir === 'up' && k < peers.length - 1) anchor = peers[k + 1];
    else if (dir === 'down' && k > 0) { anchor = peers[k - 1]; after = false; }
    else if (dir === 'top' && k < peers.length - 1) anchor = peers[peers.length - 1];
    else if (dir === 'bottom' && k > 0) { anchor = peers[0]; after = false; }
    if (anchor === -1) return; // already there: no history entry, nothing dirtied
    const anchorId = order[anchor].z.id;
    const [moved] = order.splice(pos, 1);
    const at = order.findIndex(o => o.z.id === anchorId);
    order.splice(after ? at + 1 : at, 0, moved);
    const rank = new Map(order.map((o, r) => [o.z.id, r]));
    const past = [...prev.past, snapshot(prev)].slice(-HISTORY_LIMIT);
    const zones = prev.zones.map(z => (z.zIndex === rank.get(z.id) ? z : { ...z, zIndex: rank.get(z.id) as number }));
    set({ zones, past, future: [], isDirty: true });
  },

  flipCanvas: () => {
    const prev = get();
    // Owner-reported bug (2026-12-13): on a square canvas the swap changes
    // nothing, yet it pushed an undo entry and marked the design changed. A
    // true no-op now — the toolbar also disables the control for a square.
    if (prev.meta.screenWidth === prev.meta.screenHeight) return;
    const past = [...prev.past, snapshot(prev)].slice(-HISTORY_LIMIT);
    set({
      meta: { ...prev.meta, screenWidth: prev.meta.screenHeight, screenHeight: prev.meta.screenWidth },
      past,
      future: [],
      isDirty: true,
    });
  },

  setZoom: (z) => set({ zoom: Math.max(0.25, Math.min(3, z)) }),
  setGridSize: (n) => set({ gridSize: Math.max(1, Math.min(25, n)) }),
  setSnapEnabled: (v) => set({ snapEnabled: v }),
  setShowGrid: (v) => set({ showGrid: v }),
  setShowGuides: (v) => set({ showGuides: v }),
  setPreviewMode: (v) => set({ previewMode: v, selectedIds: v ? [] : get().selectedIds }),

  undo: () => {
    const prev = get();
    const top = prev.past[prev.past.length - 1];
    if (!top) return;
    const step = stepBaseline(top, prev);
    const landed = {
      ...step.patch,
      zones: top.zones.map(z => ({ ...z })),
      meta: { ...top.meta },
      // C4 — restore the touch scalars from the snapshot. `??` falls
      // back to the CURRENT value (not a hardcoded default) so a
      // snapshot taken before this field existed is a true no-op for
      // these two keys rather than silently resetting them.
      isTouchEnabled: top.isTouchEnabled ?? prev.isTouchEnabled,
      idleResetMs: top.idleResetMs ?? prev.idleResetMs,
    };
    set({
      ...landed,
      past: prev.past.slice(0, -1),
      future: [step.back, ...prev.future].slice(0, HISTORY_LIMIT),
      ...historyStepDirt(prev, landed),
      txnOpened: prev.txnOpened, // history navigation is not a transaction's first edit
    });
  },

  redo: () => {
    const prev = get();
    const top = prev.future[0];
    if (!top) return;
    const step = stepBaseline(top, prev);
    const landed = {
      ...step.patch,
      zones: top.zones.map(z => ({ ...z })),
      meta: { ...top.meta },
      isTouchEnabled: top.isTouchEnabled ?? prev.isTouchEnabled,
      idleResetMs: top.idleResetMs ?? prev.idleResetMs,
    };
    set({
      ...landed,
      past: [...prev.past, step.back].slice(-HISTORY_LIMIT),
      future: prev.future.slice(1),
      ...historyStepDirt(prev, landed),
      txnOpened: prev.txnOpened,
    });
  },

  beginTransaction: () => {
    const prev = get();
    // A2 — a nested / re-entrant beginTransaction (a field re-focusing while
    // one is already open) is a no-op.
    if (prev.activeTransaction) return;
    // 2026-12-12 (owner-reported) — opening a transaction is NOT an edit.
    // This used to push the snapshot and clear redo right here, so merely
    // clicking into a text field (focus → beginTransaction) threw away the
    // whole redo chain. The snapshot is now pushed, and redo discarded, by
    // the first write that actually changes something (stageDirtyingWrite).
    set({ activeTransaction: true, txnOpened: false, txnFuture: null });
  },

  endTransaction: () => {
    const prev = get();
    if (!prev.activeTransaction && !prev.txnOpened) return;
    const closed = { activeTransaction: false, txnOpened: false, txnFuture: null };
    const top = prev.past[prev.past.length - 1];
    // A burst that ends exactly where it began (typed a character and
    // deleted it, dragged a zone back to its start) is not an undo step and
    // must not cost the redo chain. `isDirty` is deliberately left alone: a
    // save may have gone out mid-burst with the intermediate state.
    if (prev.txnOpened && top && sameValue(top, snapshot(prev))) {
      set({ ...closed, past: prev.past.slice(0, -1), future: prev.txnFuture ?? prev.future });
      return;
    }
    set(closed);
  },

  cancelTransaction: () => {
    const prev = get();
    const closed = { activeTransaction: false, txnOpened: false, txnFuture: null };
    const top = prev.past[prev.past.length - 1];
    // Nothing changed inside it (or none is open): there is no snapshot of
    // ours on the stack, so there is nothing to roll back.
    if (!prev.txnOpened || !top) {
      if (prev.activeTransaction || prev.txnOpened) set(closed);
      return;
    }
    set({
      ...closed,
      zones: top.zones.map(z => ({ ...z })),
      meta: { ...top.meta },
      isTouchEnabled: top.isTouchEnabled ?? prev.isTouchEnabled,
      idleResetMs: top.idleResetMs ?? prev.idleResetMs,
      past: prev.past.slice(0, -1),
      // A cancelled edit never happened: redo is what it was before it.
      future: prev.txnFuture ?? prev.future,
    });
  },

  setServerUpdatedAt: (updatedAt) => set({ serverUpdatedAt: updatedAt }),

  noteSavedCopy: (key, rev) => {
    const prev = get();
    const differs = !!prev.textInProgress || savedCopyKey(prev) !== key;
    set({ savedCopy: { key, rev }, ...(differs && !prev.isDirty ? { isDirty: true } : {}) });
  },
});
});

// 2026-12-12 (owner-reported: "my edits disappeared after it said Saved") —
// the `set` wrapper above only covers mutations made INSIDE the store. Paste
// and draft-restore in BuilderShell wrote with `useBuilderStore.setState`,
// which skipped the editRev bump, so a paste that landed while a save was in
// flight looked like "nothing changed during the save": the save marked the
// template clean, cleared the local draft and showed "Saved" for a state that
// did not contain the paste. Wrapping the public setState the same way means
// no caller, inside or outside the store, can dirty the template without
// advancing editRev. (The store's own `set` calls the raw setter, so nothing
// is bumped twice.)
{
  const rawPublicSetState = useBuilderStore.setState;
  useBuilderStore.setState = ((partial: Parameters<typeof rawPublicSetState>[0], replace?: boolean) => {
    const next = (typeof partial === 'function' ? partial(useBuilderStore.getState()) : partial) as Partial<BuilderState>;
    // Same staging as the store's own `set`: an outside write that dirties the
    // template inside an open transaction (paste) opens it too.
    const cur = useBuilderStore.getState();
    (rawPublicSetState as (p: Partial<BuilderState>, r?: boolean) => void)(stageIntent(cur, stageDirtyingWrite(cur, next)), replace);
  }) as typeof rawPublicSetState;
}
