/**
 * M0-6 (2026-09-12) — version-restore fidelity helpers.
 *
 * `TemplateVersion.zones` is written by `snapshotVersion()` from the RAW
 * Prisma `TemplateZone` rows (`freshTemplate.zones`), so a snapshot row
 * carries EVERY persisted zone column — `sceneId` included, and
 * `defaultConfig` as the JSON **string** the column stores (the same shape
 * `assertZoneUrlsSafe` already documents itself as tolerating).
 *
 * `restoreVersion()` re-materialises those rows, and it used to lose two of
 * them on the way back in:
 *
 *  1. **`sceneId` was hard-coded to `null`** behind a comment claiming
 *     "scenes aren't captured in the snapshot". They are. Restoring ANY
 *     version of a multi-scene touch kiosk therefore collapsed every zone
 *     onto every scene — the navigation graph the operator built is gone
 *     and each scene renders the union of all of them.
 *  2. **`defaultConfig` was re-`JSON.stringify`'d** — a string in, a
 *     string-of-a-string out. `mapTemplate` then `JSON.parse`s that back to
 *     a *string*, not an object, so every widget config in the template
 *     became unreadable (blank widgets), and each further restore added
 *     another layer of escaping.
 *
 * Both fixes live here as pure functions so they can be unit-tested without
 * a Nest module, and so the "what does a snapshot zone actually carry"
 * question has exactly one answer in the codebase.
 */

import { randomUUID } from 'crypto';
import {
  remapSceneLinksInConfig,
  sceneLinkTargetsInConfig,
} from './scene-links';
import { remapTouchAction } from './template-copy';

/** The zone shape a version snapshot carries (a raw TemplateZone row). */
export interface SnapshotZone {
  name?: unknown;
  widgetType?: unknown;
  x?: unknown;
  y?: unknown;
  width?: unknown;
  height?: unknown;
  zIndex?: unknown;
  sortOrder?: unknown;
  defaultConfig?: unknown;
  touchAction?: unknown;
  sceneId?: unknown;
}

/** Minimal scene shape needed to resolve a snapshot's scene references. */
export interface LiveScene {
  id: string;
  isDefault?: boolean | null;
}

/**
 * `defaultConfig` for a zone about to be written back to the DB.
 *
 * The column is `String?` holding JSON. A snapshot row already carries that
 * string verbatim; a hand-built zone (the `replaceZones` request body) carries
 * a parsed object. Stringify ONLY the object shape — stringifying the string
 * shape is the double-encode bug described in this file's header.
 *
 * An unparseable string is passed through unchanged rather than rejected:
 * that is byte-identical to what the row held before the restore, and
 * `mapTemplate` already degrades a malformed config to `{}` with a warning.
 */
export function serializeSnapshotConfig(raw: unknown): string | null {
  if (raw == null) return null;
  if (typeof raw === 'string') return raw.length ? raw : null;
  return JSON.stringify(raw);
}

/**
 * Resolve a snapshot zone's `sceneId` against the template's scenes AS THEY
 * ARE NOW.
 *
 *  - `null`/absent  → stays shared-across-every-scene (an explicit operator
 *                     choice; `deleteScene` is careful to preserve it too).
 *  - still exists   → the zone goes back on its original scene. This is the
 *                     whole point of M0-6.
 *  - deleted since  → falls back to the template's DEFAULT scene, mirroring
 *                     `deleteScene()`'s own "re-point orphaned zones at the
 *                     default so they keep rendering" rule. Writing the
 *                     dangling id instead would be a foreign-key violation
 *                     that fails the entire restore; writing `null` would
 *                     re-create the collapse bug on a subset of zones.
 *  - no default     → `null`. A template with no scenes at all has nothing
 *                     to point at, and `null` is exactly "renders anyway".
 */
export function resolveSnapshotSceneId(
  raw: unknown,
  liveScenes: readonly LiveScene[],
): string | null {
  if (typeof raw !== 'string' || !raw) return null;
  if (liveScenes.some((s) => s.id === raw)) return raw;
  const fallback = liveScenes.find((s) => s.isDefault) ?? null;
  return fallback ? fallback.id : null;
}

/**
 * The exact `TemplateZone.create` payload for one snapshot zone (minus
 * `templateId`, which the caller owns). Every persisted column the snapshot
 * carries survives; `id` is deliberately NOT carried, because `replaceZones`
 * regenerates zone ids on every single save — they are ephemeral by design
 * and nothing references them across a save.
 */
export function materializeSnapshotZone(
  z: SnapshotZone,
  index: number,
  liveScenes: readonly LiveScene[],
): Record<string, unknown> {
  return {
    name: z.name,
    widgetType: z.widgetType,
    x: z.x,
    y: z.y,
    width: z.width,
    height: z.height,
    zIndex: (z.zIndex as number) ?? 0,
    sortOrder: (z.sortOrder as number) ?? index,
    defaultConfig: serializeSnapshotConfig(z.defaultConfig),
    touchAction: z.touchAction == null ? null : z.touchAction,
    sceneId: resolveSnapshotSceneId(z.sceneId, liveScenes),
  };
}

/**
 * M0-6 — does the template's CURRENT state already equal `candidate` (the
 * newest existing version row)?
 *
 * Why this exists: `restoreVersion` writes a safety snapshot of the current
 * state before it overwrites anything, so a bad restore is one more Restore
 * away from undone. That guarantee is worth keeping — but `snapshotVersion`
 * caps history at the 5 newest rows, so an unconditional safety snapshot
 * spends one of the operator's five slots and evicts their oldest real save
 * EVERY TIME they restore. Restore the oldest version and the very act of
 * restoring it deletes it from the list.
 *
 * In the normal flow that capture is pure waste: `snapshotVersion` runs at
 * the END of `replaceZones` against the POST-save row, so the newest version
 * IS the current state. Comparing them lets restore skip a duplicate write
 * and stay slot-neutral, while still capturing whenever the live row has
 * genuinely drifted from the newest snapshot (a brand-apply writes
 * `TemplateZone.defaultConfig` directly, `deleteScene` re-points `sceneId` —
 * neither goes through `snapshotVersion`).
 *
 * Comparison is a normalised deep-equal over exactly the fields a snapshot
 * round-trips. It fails SAFE: anything it cannot line up reads as "not
 * equal", which means a snapshot is taken — today's behaviour.
 */
export function snapshotMatchesLiveState(
  candidate: { zones?: unknown; meta?: unknown } | null | undefined,
  liveZones: readonly SnapshotZone[],
  liveMeta: Record<string, unknown>,
): boolean {
  if (!candidate) return false;
  const snapZones = candidate.zones;
  // Both sides have to BE arrays. `liveZones` comes from a Prisma include
  // that a caller could omit, and "I could not read the live zones" must
  // grade as "not equal" (→ take the safety snapshot), never as a match.
  if (!Array.isArray(snapZones) || !Array.isArray(liveZones)) return false;
  if (snapZones.length !== liveZones.length) return false;
  // 2026-12-14 — compared as a set, not position by position: each zone
  // carries its own sortOrder and zIndex, and two zones that share a sortOrder
  // come back from the database in no defined order. Position-by-position
  // read such a design as "changed" on every save.
  const snapKeys = snapZones.map(normalizeZoneForCompare).sort();
  const liveKeys = liveZones.map(normalizeZoneForCompare).sort();
  for (let i = 0; i < snapKeys.length; i++) {
    if (snapKeys[i] !== liveKeys[i]) return false;
  }
  return (
    normalizeMetaForCompare(candidate.meta) ===
    normalizeMetaForCompare(liveMeta)
  );
}

/** A design as a version records it: raw zone rows and the recorded settings (with `pages`). */
export interface VersionState {
  zones: readonly SnapshotZone[];
  meta: Record<string, unknown>;
}

/**
 * 2026-12-15 (defect found in review) — the version the live design was
 * restored from, read by state: the first of `newestFirst` that equals the
 * live design as it was BEFORE this write. After "restore version 3" the live
 * design is version 3, which is not the newest; nothing else in the schema
 * records the restore, and none is needed — a live design equal to a listed
 * version has that version as its way back. `null` when the live design
 * equals none of them (or could not be read: fails toward writing).
 */
export function versionRestoredFrom<
  T extends { zones?: unknown; meta?: unknown },
>(
  newestFirst: readonly T[],
  liveBefore: VersionState | null | undefined,
): T | null {
  if (!liveBefore || !Array.isArray(liveBefore.zones)) return null;
  return (
    newestFirst.find((v) =>
      snapshotMatchesLiveState(v, liveBefore.zones, liveBefore.meta),
    ) ?? null
  );
}

/**
 * Is `state` already held by History, so a version write would only spend a
 * place on a copy? True when it equals the newest version, or the version the
 * live design was restored from (`versionRestoredFrom`). History → restore
 * version 3 · edit · Undo · Save used to write a second copy of version 3 and
 * push the oldest out. Equal to an OLDER version the live design was not
 * restored from is a real save (A, B, A are three).
 */
export function stateHeldByHistory(
  newestFirst: readonly { zones?: unknown; meta?: unknown }[],
  state: VersionState,
  liveBefore?: VersionState | null,
): boolean {
  if (!Array.isArray(state.zones)) return false;
  if (snapshotMatchesLiveState(newestFirst[0], state.zones, state.meta))
    return true;
  const from = versionRestoredFrom(newestFirst, liveBefore);
  return !!from && snapshotMatchesLiveState(from, state.zones, state.meta);
}

/** How many versions a template keeps. */
export const VERSION_HISTORY_LIMIT = 5;

/**
 * 2026-12-14 (owner-reported defect) — which versions leave when the history
 * is over its limit.
 *
 * `newestFirst` is every version id of ONE template (the caller has already
 * scoped the read to that template and tenant), newest first. The newest
 * `limit` stay — except that `keepId`, when it is one of them, is never the
 * one that leaves: the oldest OTHER version goes in its place. That is how
 * "Save, then restore" on the oldest of five versions keeps the version it is
 * about to restore. A `keepId` that is not in the list changes nothing (it is
 * never an error, never a way to keep more than `limit`, never a way to reach
 * another template's rows: only ids from `newestFirst` are ever returned).
 */
export function versionIdsToEvict(
  newestFirst: readonly string[],
  keepId?: string | null,
  limit: number = VERSION_HISTORY_LIMIT,
): string[] {
  if (newestFirst.length <= limit) return [];
  const kept = newestFirst.slice(0, limit);
  if (keepId && limit > 0 && !kept.includes(keepId) && newestFirst.includes(keepId)) {
    kept[limit - 1] = keepId;
  }
  const keep = new Set(kept);
  return newestFirst.filter((id) => !keep.has(id));
}

/** Stable, order-independent JSON for the zone fields a snapshot carries. */
function normalizeZoneForCompare(z: unknown): string {
  const zone = (z ?? {}) as SnapshotZone;
  return stableStringify({
    name: zone.name ?? null,
    widgetType: zone.widgetType ?? null,
    x: zone.x ?? null,
    y: zone.y ?? null,
    width: zone.width ?? null,
    height: zone.height ?? null,
    zIndex: zone.zIndex ?? null,
    sortOrder: zone.sortOrder ?? null,
    defaultConfig: serializeSnapshotConfig(zone.defaultConfig),
    touchAction: zone.touchAction ?? null,
    sceneId:
      typeof zone.sceneId === 'string' && zone.sceneId ? zone.sceneId : null,
    // 2026-12-14 — the lock is saved with the zone and restored from the
    // version (restoreVersion reads `locked` off each snapshot zone), so a
    // save that only locks a widget is a change. Absent (a version written
    // before the column existed) reads as unlocked, as the column defaults.
    locked: (zone as { locked?: unknown }).locked === true,
  });
}

/** Same for the builder-editable scalar subset `snapshotVersion` stores. */
function normalizeMetaForCompare(meta: unknown): string {
  const m = (meta ?? {}) as Record<string, unknown>;
  return stableStringify({
    name: m.name ?? null,
    description: m.description ?? null,
    screenWidth: m.screenWidth ?? null,
    screenHeight: m.screenHeight ?? null,
    bgColor: m.bgColor ?? null,
    bgGradient: m.bgGradient ?? null,
    bgImage: m.bgImage ?? null,
    isTouchEnabled: m.isTouchEnabled ?? null,
    idleResetMs: m.idleResetMs ?? null,
    // 2026-12-12 — a version records its pages; a live page list that differs
    // from the newest version's is drift like any other (absent = none).
    pages: (readSnapshotPages(m) ?? []).map((p) => [
      p.id,
      p.name,
      p.sortOrder,
      p.isDefault,
    ]),
  });
}

/**
 * `JSON.stringify` with sorted keys at every level, so two structurally
 * equal objects that were built in a different key order still compare
 * equal. `undefined` is normalised to `null` by the callers above.
 */
function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    // `undefined` has no JSON form; normalise it to null so an absent key
    // and an explicit null compare equal.
    return JSON.stringify(value) ?? 'null';
  }
  if (Array.isArray(value)) {
    return `[${value.map((v) => stableStringify(v)).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  return `{${Object.keys(obj)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`)
    .join(',')}}`;
}

// ─────────────────────────────────────────────────────────────────────────
// Pages in a version (owner-reported bug, 2026-12-12)
//
// A version used to carry only zones and a few template fields. Its zones name
// their page by id, and their links ("Go to page", Button list rows, Directory
// entries, Floor map pins) name pages by id too, but the pages themselves were
// not in it. So restoring a version after one of its pages was deleted put
// that page's widgets on the start page (on top of whatever was there) and
// brought back links to the deleted page id, which on a screen open nothing.
//
// `snapshotVersion` now stores the pages in `meta.pages` (the column is JSON,
// so no migration). A restore puts back the pages, the start page, the order,
// every widget on its own page and every link pointing at those pages, in one
// transaction. A version written before this change has no pages: when its
// widgets or links need a page the template no longer has, the restore is
// refused with the impact, and a separate recovery copy is offered instead.
// ─────────────────────────────────────────────────────────────────────────

/** A page as a version records it. */
export interface SnapshotPage {
  id: string;
  name: string;
  sortOrder: number;
  isDefault: boolean;
}

/**
 * The pages a version's `meta` recorded, or `null` when it recorded none (a
 * version written before pages were kept). An empty array is a real answer:
 * the template had no pages.
 */
export function readSnapshotPages(meta: unknown): SnapshotPage[] | null {
  const raw = (meta as { pages?: unknown } | null | undefined)?.pages;
  if (!Array.isArray(raw)) return null;
  const pages: SnapshotPage[] = [];
  const seen = new Set<string>();
  for (const [i, p] of raw.entries()) {
    const id = typeof p?.id === 'string' ? p.id : '';
    const name = typeof p?.name === 'string' ? p.name : '';
    if (!id || !name || seen.has(id)) continue;
    seen.add(id);
    pages.push({
      id,
      name,
      sortOrder: Number.isFinite(p?.sortOrder) ? Number(p.sortOrder) : i,
      isDefault: p?.isDefault === true,
    });
  }
  return pages.sort((a, b) => a.sortOrder - b.sortOrder);
}

/** What a restore would lose if it ran against today's pages. */
export interface RestoreImpact {
  /** Pages the version's widgets or links name that the template no longer has. */
  missingPages: number;
  /** Widgets that sat on those pages. */
  widgetsOnMissingPages: number;
  /** Links (a zone's own tap, or one inside a widget) that open those pages. */
  linksToMissingPages: number;
}

function gotoTarget(action: unknown): string {
  const a = action as { type?: unknown; target?: unknown } | null | undefined;
  return a &&
    typeof a === 'object' &&
    a.type === 'goto-scene' &&
    typeof a.target === 'string'
    ? a.target.trim()
    : '';
}

function parseConfig(raw: unknown): { parsed: unknown; ok: boolean } {
  if (raw == null || raw === '') return { parsed: null, ok: false };
  if (typeof raw !== 'string') return { parsed: raw, ok: true };
  try {
    return { parsed: JSON.parse(raw), ok: true };
  } catch {
    return { parsed: null, ok: false };
  }
}

/** Page ids a snapshot zone needs: its own page, its tap, its widget links. */
function pagesNamedBy(z: SnapshotZone): { page: string; links: string[] } {
  const page = typeof z.sceneId === 'string' ? z.sceneId : '';
  const links: string[] = [];
  const tap = gotoTarget(z.touchAction);
  if (tap && tap !== '__previous__') links.push(tap);
  const cfg = parseConfig(z.defaultConfig);
  if (cfg.ok) links.push(...sceneLinkTargetsInConfig(cfg.parsed));
  return { page, links };
}

/**
 * The impact of restoring `zones` when only `available` page ids exist.
 * Zero everywhere means nothing is lost.
 */
export function restoreImpact(
  zones: readonly SnapshotZone[],
  available: ReadonlySet<string>,
): RestoreImpact {
  const missing = new Set<string>();
  let widgets = 0;
  let links = 0;
  for (const z of zones) {
    const named = pagesNamedBy(z);
    if (named.page && !available.has(named.page)) {
      missing.add(named.page);
      widgets += 1;
    }
    for (const l of named.links) {
      if (!available.has(l)) {
        missing.add(l);
        links += 1;
      }
    }
  }
  return {
    missingPages: missing.size,
    widgetsOnMissingPages: widgets,
    linksToMissingPages: links,
  };
}

/** One zone of a version, its page and every link pointed through `pageIds`. */
export function remapSnapshotZone(
  z: SnapshotZone,
  index: number,
  pageIds: ReadonlyMap<string, string>,
  fallbackPage: string | null,
): Record<string, unknown> {
  const base = materializeSnapshotZone(z, index, []);
  const page =
    typeof z.sceneId === 'string' && z.sceneId
      ? (pageIds.get(z.sceneId) ?? fallbackPage)
      : null;
  const tap = remapTouchAction(z.touchAction, pageIds).action;
  let defaultConfig = base.defaultConfig as string | null;
  const cfg = parseConfig(z.defaultConfig);
  if (cfg.ok) {
    const out = remapSceneLinksInConfig(cfg.parsed, pageIds);
    if (out.changed > 0) defaultConfig = JSON.stringify(out.config);
  }
  return { ...base, defaultConfig, touchAction: tap ?? null, sceneId: page };
}

export type VersionRestorePlan =
  | { kind: 'refuse'; impact: RestoreImpact }
  | {
      kind: 'apply';
      /** Live pages the version does not have: deleted (their zones are replaced anyway). */
      removePageIds: string[];
      /** Live pages the version has: name, order and start page set to the version's. */
      keepPages: SnapshotPage[];
      /** Pages the version has that were deleted since: made again (new ids). */
      createPages: SnapshotPage[];
      /** The zones to create (minus templateId / locked, which the caller adds). */
      zones: Record<string, unknown>[];
      /** Whether the page list itself is restored (false for an older version). */
      pagesRestored: boolean;
    };

/**
 * How to restore a version against the template's pages as they are now.
 *
 * With pages recorded: every page comes back. A page that still exists keeps
 * its id (so screens and other links that know it keep working); a page that
 * was deleted comes back under a NEW id (an id is never reused), and every
 * widget on it and every link to it is pointed at that id. Pages added after
 * the version are removed. Exactly one start page, as the version had it (its
 * first page when it marked none).
 *
 * Without pages recorded (an older version): if every page its widgets and
 * links name still exists, it restores onto today's pages as before;
 * otherwise it is refused with the impact. It never puts a widget on another
 * page or keeps a link to a page that does not exist.
 */
export function planVersionRestore(
  zones: readonly SnapshotZone[],
  meta: unknown,
  livePages: readonly LiveScene[],
  newId: () => string = randomUUID,
): VersionRestorePlan {
  const recorded = readSnapshotPages(meta);
  const liveIds = new Set(livePages.map((p) => p.id));
  if (recorded === null) {
    const impact = restoreImpact(zones, liveIds);
    if (impact.missingPages > 0) return { kind: 'refuse', impact };
    const identity = new Map(livePages.map((p) => [p.id, p.id]));
    return {
      kind: 'apply',
      removePageIds: [],
      keepPages: [],
      createPages: [],
      zones: zones.map((z, i) => remapSnapshotZone(z, i, identity, null)),
      pagesRestored: false,
    };
  }
  const startId = recorded.find((p) => p.isDefault)?.id ?? recorded[0]?.id;
  const pageIds = new Map<string, string>();
  const keepPages: SnapshotPage[] = [];
  const createPages: SnapshotPage[] = [];
  for (const p of recorded) {
    const id = liveIds.has(p.id) ? p.id : newId();
    pageIds.set(p.id, id);
    const page = {
      id,
      name: p.name,
      sortOrder: p.sortOrder,
      isDefault: p.id === startId,
    };
    (liveIds.has(p.id) ? keepPages : createPages).push(page);
  }
  const recordedIds = new Set(recorded.map((p) => p.id));
  const removePageIds = livePages
    .filter((p) => !recordedIds.has(p.id))
    .map((p) => p.id);
  // A zone whose page the version did not record cannot happen (the FK), but
  // if it does it goes on the start page, never on a page id that is gone.
  const fallback = startId ? (pageIds.get(startId) ?? null) : null;
  return {
    kind: 'apply',
    removePageIds,
    keepPages,
    createPages,
    zones: zones.map((z, i) => remapSnapshotZone(z, i, pageIds, fallback)),
    pagesRestored: true,
  };
}

/** A live page, as the template holds it now. */
export interface LivePage {
  id: string;
  name: string;
  sortOrder: number;
  isDefault?: boolean | null;
}

/** The template settings a restore writes, each only when the version records it. */
const RESTORED_SETTINGS: ReadonlyArray<[string, (v: unknown) => boolean]> = [
  ['name', (v) => typeof v === 'string'],
  ['description', (v) => v !== undefined],
  ['screenWidth', (v) => typeof v === 'number'],
  ['screenHeight', (v) => typeof v === 'number'],
  ['bgColor', (v) => v !== undefined],
  ['bgGradient', (v) => v !== undefined],
  ['bgImage', (v) => v !== undefined],
  ['isTouchEnabled', (v) => typeof v === 'boolean'],
  ['idleResetMs', (v) => typeof v === 'number'],
];

/**
 * 2026-12-19 (the sibling of the 2026-12-15 defect found in review) — does
 * the template hold exactly what restoring `version` writes?
 *
 * The builder asks this after a restore whose answer was lost: the template
 * moved and holds the version → the restore landed (its answer is the read);
 * moved and holds something else → changed elsewhere (it asks). It mirrors
 * `restoreVersion`: the settings the version records, the pages it records
 * (a page made again by the restore has a NEW id, so a recorded page is
 * matched by its id, else by its name among pages the version did not know),
 * and every zone materialised with its page and links pointed at those pages
 * (`remapSnapshotZone`, the restore's own materialiser), compared as a set
 * (`normalizeZoneForCompare`). Anything it cannot line up reads as "does not
 * hold": the builder then asks, it never adopts a guess.
 */
export function liveHoldsVersion(
  version: { zones?: unknown; meta?: unknown } | null | undefined,
  live: {
    zones: readonly SnapshotZone[];
    scenes: readonly LivePage[];
    meta: Record<string, unknown>;
  },
): boolean {
  if (!version || !Array.isArray(version.zones)) return false;
  if (!Array.isArray(live.zones) || !Array.isArray(live.scenes)) return false;
  const snapZones = version.zones as SnapshotZone[];
  const meta = (version.meta ?? {}) as Record<string, unknown>;

  for (const [key, recorded] of RESTORED_SETTINGS) {
    if (!recorded(meta[key])) continue;
    if ((live.meta[key] ?? null) !== (meta[key] ?? null)) return false;
  }

  const recordedPages = readSnapshotPages(meta);
  const pageIds = new Map<string, string>();
  let fallback: string | null = null;
  if (recordedPages === null) {
    for (const p of live.scenes) pageIds.set(p.id, p.id);
  } else {
    if (recordedPages.length !== live.scenes.length) return false;
    const recordedIds = new Set(recordedPages.map((p) => p.id));
    const startId =
      recordedPages.find((p) => p.isDefault)?.id ?? recordedPages[0]?.id;
    const taken = new Set<string>();
    for (const p of recordedPages) {
      const match =
        live.scenes.find((s) => s.id === p.id) ??
        live.scenes.find(
          (s) => s.name === p.name && !recordedIds.has(s.id) && !taken.has(s.id),
        );
      if (!match || taken.has(match.id)) return false;
      if (match.name !== p.name || match.sortOrder !== p.sortOrder) return false;
      if ((match.isDefault === true) !== (p.id === startId)) return false;
      taken.add(match.id);
      pageIds.set(p.id, match.id);
    }
    fallback = startId ? (pageIds.get(startId) ?? null) : null;
  }

  if (snapZones.length !== live.zones.length) return false;
  const want = snapZones
    .map((z, i) =>
      normalizeZoneForCompare({
        ...remapSnapshotZone(z, i, pageIds, fallback),
        locked: (z as { locked?: unknown }).locked === true,
      }),
    )
    .sort();
  const have = live.zones.map(normalizeZoneForCompare).sort();
  return want.every((k, i) => k === have[i]);
}
