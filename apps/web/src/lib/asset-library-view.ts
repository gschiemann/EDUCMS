/**
 * Media Library view helpers (2026-12-11): the orientation filter and the
 * folder order. Pure functions plus one guarded localStorage record, so the
 * page stays thin and the rules are testable without a browser.
 */

// ── Orientation ──────────────────────────────────────────────────────────

export type OrientationFilter = 'all' | 'landscape' | 'portrait' | 'square';
export const ORIENTATION_FILTERS: readonly OrientationFilter[] = ['all', 'landscape', 'portrait', 'square'];

/**
 * Within 2 % of 1:1 counts as square: a 1080×1080 Instagram post, and the
 * 1080×1072 a phone crop makes of it. Anything wider is landscape.
 */
const SQUARE_TOLERANCE = 0.02;

/**
 * The server-measured size of an asset — the same fields the tile's
 * metadata line prints (`processingMeta.processedDimensions`, else
 * `originalDimensions`; for a video that is the DISPLAY size, rotation
 * applied). Never read off a thumbnail (§22).
 */
export function assetDimensions(asset: unknown): { w: number; h: number } | null {
  const pm = (asset as { processingMeta?: Record<string, unknown> | null } | null)?.processingMeta;
  const d = (pm?.processedDimensions ?? pm?.originalDimensions) as { w?: unknown; h?: unknown } | null | undefined;
  if (!d || typeof d.w !== 'number' || typeof d.h !== 'number') return null;
  if (!(d.w > 0) || !(d.h > 0)) return null;
  return { w: d.w, h: d.h };
}

/** null = the server never measured it: it matches no shape (never a guess). */
export function assetOrientation(asset: unknown): Exclude<OrientationFilter, 'all'> | null {
  const d = assetDimensions(asset);
  if (!d) return null;
  if (Math.abs(d.w - d.h) / Math.max(d.w, d.h) <= SQUARE_TOLERANCE) return 'square';
  return d.w > d.h ? 'landscape' : 'portrait';
}

export function matchesOrientation(asset: unknown, filter: OrientationFilter): boolean {
  return filter === 'all' || assetOrientation(asset) === filter;
}

// ── Folder order ─────────────────────────────────────────────────────────

export type FolderOrder = 'recent' | 'nameAsc' | 'nameDesc' | 'newest';
export const FOLDER_ORDERS: readonly FolderOrder[] = ['recent', 'nameAsc', 'nameDesc', 'newest'];

/** folderId → ms of the last time THIS user opened (or put something in) it. */
export type FolderActivity = Record<string, number>;

const ACTIVITY_PREFIX = 'venueos.assets.folderActivity.';
/** Bounded so the record cannot grow without end in a tenant with thousands of folders. */
const ACTIVITY_MAX = 200;

const activityKey = (userId: string, tenantId: string) => `${ACTIVITY_PREFIX}${tenantId}.${userId}`;

/**
 * Per-user and per-tenant, in this browser only. Storage can be missing or
 * throw (private window, blocked site data); then the order falls back to the
 * server's `updatedAt` alone and nothing breaks.
 */
export function readFolderActivity(userId: string | undefined, tenantId: string | undefined): FolderActivity {
  if (!userId || !tenantId) return {};
  try {
    const raw = window.localStorage.getItem(activityKey(userId, tenantId));
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: FolderActivity = {};
    for (const [id, at] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof at === 'number' && Number.isFinite(at)) out[id] = at;
    }
    return out;
  } catch {
    return {};
  }
}

/** Returns the new record (also when it could not be saved). */
export function recordFolderActivity(
  userId: string | undefined,
  tenantId: string | undefined,
  folderId: string,
  previous: FolderActivity,
  at: number = Date.now(),
): FolderActivity {
  const next = { ...previous, [folderId]: at };
  const entries = Object.entries(next);
  const trimmed = entries.length > ACTIVITY_MAX
    ? Object.fromEntries(entries.sort((a, b) => b[1] - a[1]).slice(0, ACTIVITY_MAX))
    : next;
  if (userId && tenantId) {
    try { window.localStorage.setItem(activityKey(userId, tenantId), JSON.stringify(trimmed)); } catch { /* best effort */ }
  }
  return trimmed;
}

interface FolderLike { id: string; name?: string | null; createdAt?: string | null; updatedAt?: string | null }

const time = (value: string | null | undefined) => {
  const ms = value ? new Date(value).getTime() : 0;
  return Number.isFinite(ms) ? ms : 0;
};

/**
 * When a folder was last touched: the later of the server's `updatedAt`
 * (renamed, or content uploaded / moved in — the API bumps it) and this
 * user's own last open.
 */
export function folderTouchedAt(folder: FolderLike, activity: FolderActivity): number {
  return Math.max(time(folder.updatedAt), activity[folder.id] ?? 0);
}

export function sortFolders<T extends FolderLike>(folders: readonly T[], order: FolderOrder, activity: FolderActivity): T[] {
  const byName = (a: T, b: T) => (a.name ?? '').localeCompare(b.name ?? '', undefined, { sensitivity: 'base', numeric: true });
  const sorted = [...folders];
  if (order === 'nameAsc') sorted.sort(byName);
  else if (order === 'nameDesc') sorted.sort((a, b) => byName(b, a));
  else if (order === 'newest') sorted.sort((a, b) => time(b.createdAt) - time(a.createdAt) || byName(a, b));
  else sorted.sort((a, b) => folderTouchedAt(b, activity) - folderTouchedAt(a, activity) || byName(a, b));
  return sorted;
}
