/**
 * zip-import.ts — a .zip dropped or picked into the Media Library is unpacked
 * IN THE BROWSER into ordinary files, and those files go through the same
 * `useLibraryUploads().start()` path as any other pick: the same type check,
 * the same size caps, the same direct-to-storage upload. The server never
 * sees a zip (its upload allow-list, `@cms/api-types` upload-formats.ts, does
 * not take one and must not).
 *
 * WHY THE CAPS ARE MEASURED, NOT DECLARED. A zip's central directory states
 * every entry's uncompressed size, and a crafted archive lies about it: a
 * sub-megabyte upload declaring a few bytes per entry was measured inflating
 * to hundreds of MB in the API's PPTX importer (see the MAX_MEDIA_BYTES note in
 * apps/api/src/imports/parsers/pptx-parser.ts). JSZip only notices the lie at
 * the END of an entry ("uncompressed data size mismatch") — after the bytes
 * are already in memory. So every entry is read through JSZip's chunked
 * `internalStream`, every chunk is charged to the per-entry and per-zip
 * budgets as it arrives, and the inflater is paused the moment either is
 * exceeded. A phone tab is the thing being protected here.
 *
 * Overshoot: one inflater chunk (JSZip feeds pako 16 KB of compressed input at
 * a time; at deflate's ~1000:1 ceiling that is at most ~16 MB transient) — it
 * is dropped, never kept.
 */
import type JSZip from 'jszip';
import { normaliseDeclaredType } from '@cms/api-types';
import { refuseBeforeUploadAboveBytes } from '@/lib/direct-upload';
import { uploadFormatOf, uploadProblemFor } from '@/lib/upload-accept';

/** Files one zip may add. More are skipped and named in the summary. */
export const ZIP_MAX_ENTRIES = 200;
/** Bytes ACTUALLY inflated from one zip, summed across its entries. */
export const ZIP_MAX_TOTAL_INFLATED_BYTES = 2 * 1024 * 1024 * 1024;
/** The archive itself: JSZip holds the whole zip in memory while it reads it. */
export const ZIP_MAX_ARCHIVE_BYTES = 500 * 1024 * 1024;
/** A folder name taken from a zip path is cut to this many characters. */
const FOLDER_NAME_MAX = 120;

export type ZipSkipReason =
  | 'unsafe-path'
  | 'nested-zip'
  | 'unsupported'
  | 'empty'
  | 'too-large'
  | 'too-many'
  | 'total-cap'
  | 'unreadable'
  | 'archive-too-large'
  | 'folder-failed';

export interface ZipSkip {
  /** The entry's path inside the zip, or the zip's own name for a whole-zip refusal. */
  name: string;
  reason: ZipSkipReason;
}

export interface ZipExpandedFile {
  file: File;
  /** Folder segments inside the zip ("Photos/2026/a.jpg" → ["Photos", "2026"]). */
  dirs: string[];
}

export interface ZipExpandResult {
  files: ZipExpandedFile[];
  skipped: ZipSkip[];
  /** __MACOSX, dotfiles, Thumbs.db … — dropped silently, counted only. */
  ignored: number;
}

export interface ZipLimits {
  maxEntries: number;
  maxTotalInflatedBytes: number;
  maxArchiveBytes: number;
  /** Per-entry cap; defaults to the same one `start()` refuses above. */
  perEntryCap: (file: { name: string; type: string }) => number;
}

export const DEFAULT_ZIP_LIMITS: ZipLimits = {
  maxEntries: ZIP_MAX_ENTRIES,
  maxTotalInflatedBytes: ZIP_MAX_TOTAL_INFLATED_BYTES,
  maxArchiveBytes: ZIP_MAX_ARCHIVE_BYTES,
  perEntryCap: refuseBeforeUploadAboveBytes,
};

const ZIP_TYPES = new Set(['application/zip', 'application/x-zip-compressed', 'application/x-zip', 'multipart/x-zip']);

export function isZipFile(file: { name?: string | null; type?: string | null }): boolean {
  return String(file.name || '').toLowerCase().endsWith('.zip') || ZIP_TYPES.has(normaliseDeclaredType(file.type));
}

const SYSTEM_BASENAMES = new Set(['thumbs.db', 'desktop.ini', 'ehthumbs.db']);

/**
 * What to do with one archive path (directories excluded): 'ignore' for OS
 * junk, a skip reason, or null to keep it. Pure — the order is the contract.
 */
export function classifyZipEntry(rawPath: string): 'ignore' | ZipSkipReason | null {
  const path = rawPath.replace(/\\/g, '/');
  if (path.startsWith('/') || /^[a-zA-Z]:/.test(path)) return 'unsafe-path';
  const segs = path.split('/');
  if (segs.some(s => s === '..')) return 'unsafe-path';
  const parts = segs.filter(s => s !== '' && s !== '.');
  if (parts.length === 0) return 'ignore';
  if (parts.some(s => s.toLowerCase() === '__macosx' || s.startsWith('.'))) return 'ignore';
  const base = parts[parts.length - 1];
  if (SYSTEM_BASENAMES.has(base.toLowerCase())) return 'ignore';
  if (isZipFile({ name: base })) return 'nested-zip';
  if (uploadProblemFor({ name: base })) return 'unsupported';
  return null;
}

/** "Photos/2026/a.jpg" → { dirs: ["Photos", "2026"], base: "a.jpg" }. */
export function splitZipPath(rawPath: string): { dirs: string[]; base: string } {
  const parts = rawPath.replace(/\\/g, '/').split('/').filter(s => s !== '' && s !== '.');
  const base = parts.pop() || '';
  return { dirs: parts.map(s => s.trim().slice(0, FOLDER_NAME_MAX)).filter(Boolean), base };
}

// `internalStream` is JSZip's documented chunked reader, present at runtime on
// every JSZipObject but missing from the bundled typings (same note as the
// API's pptx-parser).
type StreamableZipObject = JSZip.JSZipObject & {
  internalStream(type: 'uint8array'): JSZip.JSZipStreamHelper<Uint8Array>;
  unsafeOriginalName?: string;
};

class BudgetExceeded extends Error {
  constructor(readonly reason: 'too-large' | 'total-cap') { super(reason); }
}

/** Inflate one entry, charging every chunk as it arrives; reject the moment a cap is passed. */
function inflateBounded(entry: StreamableZipObject, entryCap: number, budget: { left: number }): Promise<Uint8Array[]> {
  return new Promise((resolve, reject) => {
    const chunks: Uint8Array[] = [];
    let bytes = 0;
    let settled = false;
    const stream = entry.internalStream('uint8array');
    const stop = (error: Error) => {
      settled = true;
      stream.pause(); // JSZip pulls nothing further once paused
      chunks.length = 0;
      reject(error);
    };
    stream.on('data', (chunk: Uint8Array) => {
      if (settled) return;
      bytes += chunk.length;
      budget.left -= chunk.length;
      if (bytes > entryCap) return stop(new BudgetExceeded('too-large'));
      if (budget.left < 0) return stop(new BudgetExceeded('total-cap'));
      chunks.push(chunk);
    });
    stream.on('error', (error: Error) => { if (!settled) { settled = true; reject(error); } });
    stream.on('end', () => { if (!settled) { settled = true; resolve(chunks); } });
    stream.resume();
  });
}

/**
 * Unpack one zip into Files. Never throws: a zip that cannot be read comes
 * back as one skip with the zip's own name.
 */
export async function expandZip(zipFile: File, limits: ZipLimits = DEFAULT_ZIP_LIMITS): Promise<ZipExpandResult> {
  const result: ZipExpandResult = { files: [], skipped: [], ignored: 0 };
  if (zipFile.size > limits.maxArchiveBytes) {
    result.skipped.push({ name: zipFile.name, reason: 'archive-too-large' });
    return result;
  }
  let zip: JSZip;
  try {
    const JSZipCtor = (await import('jszip')).default;
    zip = await JSZipCtor.loadAsync(zipFile, { createFolders: false });
  } catch {
    result.skipped.push({ name: zipFile.name, reason: 'unreadable' });
    return result;
  }
  const budget = { left: limits.maxTotalInflatedBytes };
  const entries = Object.values(zip.files) as StreamableZipObject[];
  for (const entry of entries) {
    if (entry.dir) continue;
    const path = entry.unsafeOriginalName ?? entry.name;
    const verdict = classifyZipEntry(path);
    if (verdict === 'ignore') { result.ignored++; continue; }
    if (verdict) { result.skipped.push({ name: path, reason: verdict }); continue; }
    if (budget.left <= 0) { result.skipped.push({ name: path, reason: 'total-cap' }); continue; }
    if (result.files.length >= limits.maxEntries) { result.skipped.push({ name: path, reason: 'too-many' }); continue; }
    const { dirs, base } = splitZipPath(path);
    const type = uploadFormatOf({ name: base })?.mimeType ?? '';
    try {
      const chunks = await inflateBounded(entry, limits.perEntryCap({ name: base, type }), budget);
      const file = new File(chunks as BlobPart[], base, { type, lastModified: entry.date?.getTime?.() || Date.now() });
      if (!file.size) { result.skipped.push({ name: path, reason: 'empty' }); continue; }
      result.files.push({ file, dirs });
    } catch (error) {
      result.skipped.push({ name: path, reason: error instanceof BudgetExceeded ? error.reason : 'unreadable' });
    }
  }
  return result;
}

export interface FolderRow { id: string; name: string; parentId: string | null }

/**
 * Resolve every distinct folder path in `dirPaths` to an asset folder id under
 * `baseFolderId`, reusing a same-named folder (trimmed, case-insensitive) under
 * the same parent and creating the rest, parents first. A path whose folder
 * could not be created maps to `undefined` (its files are skipped, not dumped
 * into the parent).
 */
export async function ensureZipFolders(
  dirPaths: string[][],
  baseFolderId: string | null,
  existing: FolderRow[],
  createFolder: (name: string, parentId: string | null) => Promise<FolderRow>,
): Promise<Map<string, string | null | undefined>> {
  const known = [...existing];
  const resolved = new Map<string, string | null | undefined>([['', baseFolderId]]);
  const unique = Array.from(new Set(dirPaths.map(d => d.join('/')))).filter(Boolean);
  // Include every ancestor so parents resolve before children.
  for (const key of [...unique]) {
    const segs = key.split('/');
    for (let i = 1; i < segs.length; i++) unique.push(segs.slice(0, i).join('/'));
  }
  const ordered = Array.from(new Set(unique)).sort((a, b) => a.split('/').length - b.split('/').length || a.localeCompare(b));
  for (const key of ordered) {
    const segs = key.split('/');
    const parentKey = segs.slice(0, -1).join('/');
    const parentId = resolved.get(parentKey);
    if (parentId === undefined) { resolved.set(key, undefined); continue; }
    const name = segs[segs.length - 1];
    const match = known.find(f => (f.parentId ?? null) === parentId && f.name.trim().toLowerCase() === name.toLowerCase());
    if (match) { resolved.set(key, match.id); continue; }
    try {
      const created = await createFolder(name, parentId);
      known.push({ id: created.id, name: created.name ?? name, parentId: created.parentId ?? parentId });
      resolved.set(key, created.id);
    } catch {
      resolved.set(key, undefined);
    }
  }
  return resolved;
}

export interface ZipImportSummary {
  zips: string[];
  added: number;
  skipped: ZipSkip[];
  ignored: number;
}

export interface ZipImportDeps {
  /** `useLibraryUploads().start` — the only way a file reaches the uploader. */
  start: (files: File[], folderId: string | null) => unknown;
  listFolders: () => Promise<FolderRow[]>;
  createFolder: (name: string, parentId: string | null) => Promise<FolderRow>;
  expand?: (zip: File) => Promise<ZipExpandResult>;
}

/**
 * Split a picked/dropped batch: plain files go to `start` untouched, each zip
 * is expanded and its files go to `start` grouped by destination folder. A zip
 * itself never reaches `start`. Returns null when the batch had no zip.
 */
export async function importUploadBatch(files: File[], folderId: string | null, deps: ZipImportDeps): Promise<ZipImportSummary | null> {
  const zips = files.filter(f => isZipFile(f));
  const plain = files.filter(f => !isZipFile(f));
  if (plain.length) deps.start(plain, folderId);
  if (!zips.length) return null;
  const expand = deps.expand ?? (zip => expandZip(zip));
  const summary: ZipImportSummary = { zips: zips.map(z => z.name), added: 0, skipped: [], ignored: 0 };
  let folders: FolderRow[] | null = null;
  for (const zip of zips) {
    const result = await expand(zip);
    summary.skipped.push(...result.skipped);
    summary.ignored += result.ignored;
    let folderFor = new Map<string, string | null | undefined>([['', folderId]]);
    if (result.files.some(f => f.dirs.length)) {
      if (!folders) {
        try { folders = await deps.listFolders(); } catch { folders = []; }
      }
      folderFor = await ensureZipFolders(result.files.map(f => f.dirs), folderId, folders, async (name, parentId) => {
        const created = await deps.createFolder(name, parentId);
        folders!.push({ id: created.id, name: created.name ?? name, parentId: created.parentId ?? parentId });
        return created;
      });
    }
    const groups = new Map<string | null, File[]>();
    for (const { file, dirs } of result.files) {
      const target = folderFor.get(dirs.join('/'));
      if (target === undefined) { summary.skipped.push({ name: [...dirs, file.name].join('/'), reason: 'folder-failed' }); continue; }
      const group = groups.get(target) ?? [];
      group.push(file);
      groups.set(target, group);
    }
    for (const [target, group] of groups) {
      deps.start(group, target);
      summary.added += group.length;
    }
  }
  return summary;
}
