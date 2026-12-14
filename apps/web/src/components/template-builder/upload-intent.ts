/**
 * Upload intent tokens — the newest explicit choice wins.
 *
 * Owner-reported bug (2026-12-13): start uploading a large background image on
 * a slow connection, choose the Sunset gradient (or a colour, Remove
 * background, Undo, or open another design) while it is still uploading — and
 * when the upload finished, the image replaced the newer choice.
 *
 * An upload-then-apply handler now takes a token when the upload STARTS and
 * applies its result only if no later choice has been made for the same
 * target since. The token is a counter in the builder store (`bgIntent`,
 * `zoneIntent`, `loadEpoch` — see useBuilderStore.ts): for the background,
 * choosing the same gradient again, or undoing back to the old background,
 * still counts as a later choice. Starting another upload for the same target
 * is a later choice too, so of two overlapping uploads only the newer one
 * applies.
 *
 * "The same target" is precise on purpose. For a zone it is the zone's
 * PICTURE (zone-media-keys.ts): an upload must not be thrown away because the
 * operator set the corner radius while it was running. And a photo dropped on
 * a carousel adds to the list — it is in competition with nothing.
 *
 * A result that lost is NOT deleted — it is already in the media library —
 * and the handler says so calmly (`builderPanel.bgUploadKeptInLibrary` /
 * `mediaUploadKeptInLibrary`).
 *
 * 2026-12-14 — every piece of work that finishes later than it started
 * (uploads, a picture's size being read, a board fetched, a QR drawn, an AI
 * design, a page created, a brand detected) goes through a token from this
 * file. `__tests__/async-writers-registry.test.ts` fails when a new one does
 * not. Three more rules:
 *  - A design that is CLOSED (the builder left it) takes nothing: work that
 *    lands afterwards never writes into the store of a design no longer on
 *    screen (`noteDesignClosed`).
 *  - "Save as copy" moves the operator's unsaved work to the copy, and work
 *    still running that FILLS A PLACE the design already has goes with it:
 *    when the copy opens, `noteCarriedToCopy` records the move, and a
 *    background or zone token taken on the source resolves to the same place
 *    on the copy (the background, the copy of that widget) — but only if that
 *    place has had no newer choice on either side. The source keeps what it
 *    last saved, as it does for every other unsaved edit.
 *  - Work that ADDS something new (a widget, a page, a brand restyle) lands
 *    only in the design it was started in (`beginDesignWork` /
 *    `designStillOpen`, strict); a carousel photo fills its carousel, so it
 *    follows the copy like any zone upload.
 */
import { useBuilderStore } from './useBuilderStore';

export interface BackgroundUploadToken { templateId: string; loadEpoch?: number; rev: number }
/** `rev` is null for an upload that ADDS to a zone (a carousel photo): it competes with nothing. */
export interface ZoneUploadToken { templateId: string; loadEpoch: number; zoneId: string; widgetType: string; rev: number | null }
/** Work that ADDS to the open design (a widget, a page): it competes with nothing, but needs its design. */
export interface DesignToken { templateId: string; loadEpoch: number; sceneId: string | null }

/**
 * The move of a design's unsaved work to a copy ("Save as copy"), recorded as
 * the copy opens. `from` holds the source's counters as it was left, `to` the
 * copy's as it opened: a token taken on the source
 * still applies on the copy only if its counter was the source's last, and the
 * copy has made no newer choice for that place since it opened.
 */
export interface CopyCarry {
  from: { templateId: string; loadEpoch: number; bgIntent: number; zoneIntent: Record<string, number> };
  to: { templateId: string; loadEpoch: number; bgIntent: number; zoneIntent: Record<string, number> };
  /** source zone id → the copy's zone id (identity when the copy opened with the source's zones). */
  zoneIds: ReadonlyMap<string, string>;
}

let closed: { templateId: string; loadEpoch: number } | null = null;
let carries: CopyCarry[] = [];

/** The builder stopped showing this design: nothing pending may write into it any more. */
export function noteDesignClosed(templateId: string): void {
  const st = useBuilderStore.getState();
  if (st.templateId === templateId) closed = { templateId, loadEpoch: st.loadEpoch };
}

/** A copy opened with the source's unsaved work (see CopyCarry). */
export function noteCarriedToCopy(carry: CopyCarry): void {
  carries = [...carries.slice(-3), carry];
}

/** Test seam: forget every close and carry. */
export function resetUploadIntentForTests(): void {
  closed = null;
  carries = [];
}

type Resolved =
  | { kind: 'same' }
  | { kind: 'carried'; carry: CopyCarry };

/** Where a token taken on (templateId, loadEpoch) lands now, if anywhere. */
function resolve(templateId: string, loadEpoch: number | undefined, followCopy = true): Resolved | null {
  const st = useBuilderStore.getState();
  const isClosed = (t: string, e: number) => !!closed && closed.templateId === t && closed.loadEpoch === e;
  if (st.templateId === templateId && (loadEpoch === undefined || st.loadEpoch === loadEpoch)) {
    return isClosed(st.templateId, st.loadEpoch) ? null : { kind: 'same' };
  }
  if (!followCopy || isClosed(st.templateId, st.loadEpoch)) return null;
  const carry = carries.find((c) => c.from.templateId === templateId
    && (loadEpoch === undefined || c.from.loadEpoch === loadEpoch)
    && c.to.templateId === st.templateId && c.to.loadEpoch === st.loadEpoch);
  return carry ? { kind: 'carried', carry } : null;
}

/** Call when a background upload starts. It supersedes any earlier pending one. */
export function beginBackgroundUpload(): BackgroundUploadToken {
  const st = useBuilderStore.getState();
  const rev = st.bgIntent + 1;
  useBuilderStore.setState({ bgIntent: rev });
  return { templateId: st.templateId, loadEpoch: st.loadEpoch, rev };
}

/** True when nothing has chosen a background for this design since the upload began. */
export function backgroundUploadStillWanted(token: BackgroundUploadToken): boolean {
  const st = useBuilderStore.getState();
  const where = resolve(token.templateId, token.loadEpoch);
  if (!where) return false;
  if (where.kind === 'same') return st.bgIntent === token.rev;
  return where.carry.from.bgIntent === token.rev && st.bgIntent === where.carry.to.bgIntent;
}

/**
 * Call when an upload for a zone starts.
 *  - 'replace' (an image, a logo, a staff photo): the result replaces the
 *    zone's picture, so it loses to any later choice of picture for that zone
 *    — another pick, removing the picture, undo/redo that changes it, or a
 *    newer upload. Changing something else about the zone (fit, radius,
 *    rotation, position) is not a competing choice.
 *  - 'add' (a photo dropped on a carousel): the result is added to the list
 *    as it stands when the upload finishes. Two drops both land.
 * Either way the result is dropped if the zone is gone, became another kind
 * of widget, or the design was reloaded, replaced or closed.
 */
export function beginZoneUpload(zoneId: string, mode: 'replace' | 'add' = 'replace'): ZoneUploadToken {
  const st = useBuilderStore.getState();
  const widgetType = st.zones.find((z) => z.id === zoneId)?.widgetType ?? '';
  if (mode === 'add') return { templateId: st.templateId, loadEpoch: st.loadEpoch, zoneId, widgetType, rev: null };
  const rev = (st.zoneIntent[zoneId] ?? 0) + 1;
  useBuilderStore.setState({ zoneIntent: { ...st.zoneIntent, [zoneId]: rev } });
  return { templateId: st.templateId, loadEpoch: st.loadEpoch, zoneId, widgetType, rev };
}

/**
 * The id of the zone the upload's result should be written to now, or null
 * when it should not be applied (see beginZoneUpload). Usually the zone it
 * started on; on a copy opened meanwhile, that zone's copy. Write to THIS id.
 */
export function zoneUploadTarget(token: ZoneUploadToken): string | null {
  const st = useBuilderStore.getState();
  const where = resolve(token.templateId, token.loadEpoch);
  if (!where) return null;
  let id = token.zoneId;
  if (where.kind === 'same') {
    if (token.rev !== null && (st.zoneIntent[id] ?? 0) !== token.rev) return null;
  } else {
    const mapped = where.carry.zoneIds.get(id);
    if (!mapped) return null;
    if (token.rev !== null && (where.carry.from.zoneIntent[id] ?? 0) !== token.rev) return null;
    if (token.rev !== null && (st.zoneIntent[mapped] ?? 0) !== (where.carry.to.zoneIntent[mapped] ?? 0)) return null;
    id = mapped;
  }
  return st.zones.some((z) => z.id === id && z.widgetType === token.widgetType) ? id : null;
}

/** True when the upload's result should still be applied (see beginZoneUpload). */
export function zoneUploadStillWanted(token: ZoneUploadToken): boolean {
  return zoneUploadTarget(token) !== null;
}

/** Call when work that ADDS to the open design starts (a widget, a page). */
export function beginDesignWork(): DesignToken {
  const st = useBuilderStore.getState();
  return { templateId: st.templateId, loadEpoch: st.loadEpoch, sceneId: st.activeSceneId };
}

/**
 * True when the design the work started on is still the one open: the same
 * design, the same load, not left. Strict — it never follows a copy: what
 * ADDS something (a widget, a page, a brand restyle) lands only where it was
 * asked for.
 */
export function designStillOpen(token: Pick<DesignToken, 'templateId' | 'loadEpoch'>): boolean {
  return resolve(token.templateId, token.loadEpoch, false) !== null;
}

/**
 * For work that lands on the PAGE it started on (a picture dropped on the
 * canvas): that page's id, or undefined when the design is no longer the one
 * open (strict, as designStillOpen) or another page is showing. null means
 * "shared / no pages".
 */
export function designWorkPage(token: DesignToken): string | null | undefined {
  if (!designStillOpen(token)) return undefined;
  return useBuilderStore.getState().activeSceneId === token.sceneId ? token.sceneId : undefined;
}
