/**
 * direct-upload.ts — every media upload in the dashboard goes browser → Supabase
 * Storage DIRECTLY, never through the API (2026-09-23, 4K video).
 *
 *   1. POST /assets/presign        → a fresh object path + a token that can write ONLY it
 *   2. bytes → Supabase:
 *        • > 6 MB: TUS RESUMABLE (`/storage/v1/upload/resumable/sign`, 6 MB chunks, the token
 *          as `x-signature`). A dropped connection resumes from the last chunk the server
 *          acknowledged; a token about to expire is renewed mid-upload (POST
 *          /assets/presign/renew — bound to this user, tenant and path by a server ticket);
 *        • ≤ 6 MB, or when TUS is unreachable before a single byte landed: one signed PUT.
 *   3. POST /assets/complete-upload → the server re-checks the REAL stored size and type,
 *      creates the Asset and queues the signage transcode for a video. Idempotent for
 *      this user's own retry, so a lost response is safe to re-send.
 *
 * An address takes ONE file: storage keeps the first whole one and answers "already exists"
 * to a later one. So when storage's answer is lost on the way back, a resend cannot tell
 * whether the file arrived; step 3 can, and is asked (`Unconfirmed`).
 *
 * The API never holds the bytes (it used to buffer every upload in its RAM — the same
 * process that delivers lockdown alerts), so the ceiling is storage's. For video the code
 * allows up to 2 GB, but the storage bucket takes 500 MB today (the Supabase project's
 * upload limit), and that is what the API enforces and what this page says — see
 * `videoUploadLimitBytes`.
 * The service-role key never reaches the browser; the token authorises one object.
 *
 * XMLHttpRequest, not fetch: it is the only browser API with UPLOAD progress events, which
 * is what makes a 1.5 GB upload's bar move on a phone. Safari/iOS 12+ compatible.
 */
import { resolveUploadFormat } from '@cms/api-types';
import { apiFetch } from '@/lib/api-client';
import { registerUnsavedWork } from '@/lib/unsaved-work';

/** Supabase requires exactly 6 MB TUS chunks (the last one may be shorter). */
export const RESUMABLE_CHUNK_BYTES = 6 * 1024 * 1024;
/**
 * The most the API can EVER take for one video on the direct path: 2 GiB − 1 byte, all that
 * `Asset.fileSize` (an int4) can record. NOT what an upload can use today — see below.
 */
export const DIRECT_VIDEO_CEILING_BYTES = 2 * 1024 * 1024 * 1024 - 1;
/**
 * What storage takes for one video TODAY: 500 MB, the Supabase project's upload limit, which
 * the API clamps its 2 GB ceiling to (assets.controller.ts `directCeiling`). The page said
 * "video up to 2 GB" while the server answered "Max size is 500 MB" (media beta test
 * 2026-10-04, L6). This is only the default: every presign answers the real `maxFileSize`,
 * and a refusal for size carries it too, so the page follows the server (`noteServerUploadLimit`).
 */
export const DEFAULT_DIRECT_VIDEO_BYTES = 500 * 1024 * 1024;
/** Everything else keeps the old outer cap (the server applies the tighter per-type caps). */
export const MAX_DIRECT_OTHER_BYTES = 500 * 1024 * 1024;

/** The video limit the server last stated (presign `maxFileSize`); null until one has answered. */
let serverVideoLimit: number | null = null;

/**
 * A video by its type, or by its name in the shared upload-formats table — a
 * `.mkv` / `.ts` / `.mts` often arrives with no type at all (2026-10-05: MOV,
 * AVI, MKV, WMV, MPG, 3GP and MPEG-TS are accepted and converted to MP4).
 */
function isVideoUpload(file: { type?: string | null; name?: string | null }): boolean {
  const type = (file.type || '').toLowerCase();
  return type.startsWith('video/') || resolveUploadFormat(file.name, file.type).format?.kind === 'video';
}

/** Remember the video ceiling the server stated for a file of this type. Anything else is ignored. */
export function noteServerUploadLimit(mimeType: string | null | undefined, maxFileSize: unknown): void {
  const n = Number(maxFileSize);
  if (!isVideoUpload({ type: mimeType }) || !Number.isFinite(n) || n <= 0) return;
  serverVideoLimit = Math.min(Math.floor(n), DIRECT_VIDEO_CEILING_BYTES);
}

/** Test seam: forget what the server said. */
export function resetServerUploadLimit(): void {
  serverVideoLimit = null;
}

/** The video limit to SHOW: what the server last said, else what storage takes today (500 MB). */
export function videoUploadLimitBytes(): number {
  return serverVideoLimit ?? DEFAULT_DIRECT_VIDEO_BYTES;
}

/** The limit to TELL the operator for this file — the page's hint and a refusal's numbers. */
export function maxUploadBytesFor(file: { type?: string; name?: string }): number {
  return isVideoUpload(file) ? videoUploadLimitBytes() : MAX_DIRECT_OTHER_BYTES;
}

/**
 * Above this a picker refuses the file before any network call. A video over the limit the
 * server has STATED is refused at once. A video the server has not been asked about yet, up
 * to the 2 GB code ceiling, goes to presign — which answers before a single byte moves
 * ("File is too large. Max size is 500 MB.") — so the day the storage limit is raised the
 * page never turns away a file the server would take.
 */
export function refuseBeforeUploadAboveBytes(file: { type?: string; name?: string }): number {
  return isVideoUpload(file) ? (serverVideoLimit ?? DIRECT_VIDEO_CEILING_BYTES) : MAX_DIRECT_OTHER_BYTES;
}

/** "2 GB" / "500 MB" — binary units, the way the rest of the app formats sizes. */
export function formatUploadCap(bytes: number): string {
  const GiB = 1024 * 1024 * 1024;
  if (bytes >= GiB - 1024 * 1024) return `${Math.round((bytes / GiB) * 10) / 10} GB`;
  return `${Math.round(bytes / (1024 * 1024))} MB`;
}

export interface DirectUploadProgress {
  loaded: number;
  total: number;
  /** 0–1 of the bytes sent to storage. */
  fraction: number;
}
export type DirectUploadPhase = 'preparing' | 'uploading' | 'reconnecting' | 'finalizing';

/** What `POST /assets/complete-upload` answers (AssetsController.completeUpload). */
export interface CompletedAsset {
  id: string;
  fileUrl: string;
  mimeType: string;
  fileSize: number | null;
  fileHash: string | null;
  originalName: string | null;
  status: string;
  altText: string | null;
  posterUrl: string | null;
}

export type DirectUploadErrorCode = 'too-large' | 'unsupported' | 'network' | 'storage' | 'server' | 'aborted' | 'expired' | 'empty'
  /** The picked file could not be read on this device (iOS Files provider, a moved file). */
  | 'unreadable'
  /** Storage answered but did not confirm the bytes it was sent. */
  | 'unconfirmed';

export class DirectUploadError extends Error {
  constructor(
    readonly code: DirectUploadErrorCode,
    message: string,
    readonly status?: number,
    /**
     * 'api' = our server refused it (presign / complete-upload) and `message`
     * is its specific, operator-facing explanation; 'client' = storage or the
     * network, and the message is ours to translate.
     */
    readonly source: 'api' | 'client' = 'client',
    /**
     * The API's machine code (`err.code` as api-client attaches it — e.g.
     * `STORAGE_QUOTA_EXCEEDED`) when `source` is 'api'. Lets a picker translate a
     * refusal that carries numbers instead of passing the English message through.
     */
    readonly apiCode?: string,
    /** The API's whole error body (the numbers such a message needs) when `source` is 'api'. */
    readonly apiBody?: unknown,
  ) {
    super(message);
    this.name = 'DirectUploadError';
  }
}

interface PresignResponse {
  uploadUrl?: string;
  signedUrl?: string;
  token?: string;
  storagePath: string;
  fileUrl: string;
  mimeType?: string;
  maxFileSize?: number;
  resumable?: {
    endpoint: string;
    bucketName: string;
    objectName: string;
    chunkSize: number;
    cacheControl: string;
  } | null;
  renewTicket?: string;
}

interface RenewResponse {
  token: string;
  signedUrl: string;
  uploadUrl?: string;
}

/** A minimal XHR result. `status` 0 = network / CORS failure. */
export interface XhrResult {
  status: number;
  header(name: string): string | null;
  body: string;
}

/** Test seams. Production uses the real API client, XMLHttpRequest and timers. */
export interface DirectUploadDeps {
  postJson<T>(path: string, body: Record<string, unknown>): Promise<T>;
  request(
    method: 'POST' | 'PATCH' | 'HEAD' | 'PUT',
    url: string,
    headers: Record<string, string>,
    body: Blob | ArrayBuffer | null,
    onUploadProgress?: (loaded: number) => void,
    signal?: AbortSignal,
  ): Promise<XhrResult>;
  sleep(ms: number, signal?: AbortSignal): Promise<void>;
  now(): number;
  readChunk(blob: Blob, signal?: AbortSignal): Promise<ArrayBuffer>;
}

export interface DirectUploadOptions {
  folderId?: string | null;
  signal?: AbortSignal;
  onProgress?: (p: DirectUploadProgress) => void;
  onPhase?: (phase: DirectUploadPhase) => void;
  deps?: Partial<DirectUploadDeps>;
}

/** Backoff between attempts that made NO progress (reset whenever the server accepts bytes). */
export const RESUME_DELAYS_MS = [1_000, 2_000, 5_000, 10_000, 20_000, 30_000, 30_000, 30_000];
/** A stalled connection retries; a slow upload with byte progress is never timed out. */
export const UPLOAD_IDLE_TIMEOUT_MS = 90_000;
/** Renew the storage token when it has less than this left. */
const RENEW_MARGIN_MS = 5 * 60_000;

function xhrRequest(
  method: 'POST' | 'PATCH' | 'HEAD' | 'PUT',
  url: string,
  headers: Record<string, string>,
  body: Blob | ArrayBuffer | null,
  onUploadProgress?: (loaded: number) => void,
  signal?: AbortSignal,
): Promise<XhrResult> {
  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    let finished = false;
    let idleTimer: ReturnType<typeof setTimeout>;
    let stalled = false;
    const abort = () => xhr.abort();
    const keepAlive = () => {
      if (finished) return;
      clearTimeout(idleTimer);
      idleTimer = setTimeout(() => { stalled = true; xhr.abort(); }, UPLOAD_IDLE_TIMEOUT_MS);
    };
    const done = (status: number) => {
      if (finished) return;
      finished = true;
      clearTimeout(idleTimer);
      signal?.removeEventListener('abort', abort);
      resolve({
        status,
        header: (n) => {
          try {
            return xhr.getResponseHeader(n);
          } catch {
            return null;
          }
        },
        body: typeof xhr.responseText === 'string' ? xhr.responseText : '',
      });
    };
    xhr.open(method, url);
    for (const [k, v] of Object.entries(headers)) xhr.setRequestHeader(k, v);
    if (xhr.upload) {
      xhr.upload.onprogress = (e) => {
        keepAlive();
        if (e.lengthComputable || e.loaded) onUploadProgress?.(e.loaded);
      };
    }
    xhr.onprogress = keepAlive;
    xhr.onload = () => done(xhr.status);
    xhr.onerror = () => done(0);
    xhr.ontimeout = () => done(0);
    xhr.onabort = () => done(stalled ? 0 : -1);
    if (signal) {
      if (signal.aborted) {
        done(-1);
        return;
      }
      signal.addEventListener('abort', abort, { once: true });
    }
    keepAlive();
    try { xhr.send(body); } catch { done(0); }
  });
}

/** iOS file-provider Blobs can send an empty body after earlier chunks succeeded.
 * Materialize only the current 6 MB chunk, so XHR owns bytes rather than a lazy
 * file handle. FileReader also works on the oldest supported Safari versions. */
export function readUploadChunk(blob: Blob, signal?: AbortSignal): Promise<ArrayBuffer> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    let finished = false;
    const finish = (error?: DirectUploadError) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      if (error) reject(error);
      else if (reader.result instanceof ArrayBuffer && reader.result.byteLength === blob.size) resolve(reader.result);
      else reject(new DirectUploadError('unreadable', 'The selected file could not be read. Select it again from Files.'));
    };
    const abort = () => {
      finish(new DirectUploadError('aborted', 'Upload cancelled.'));
      if (reader.readyState === FileReader.LOADING) reader.abort();
    };
    const timer = setTimeout(() => {
      finish(new DirectUploadError('unreadable', 'The selected file could not be read. Select it again from Files.'));
      if (reader.readyState === FileReader.LOADING) reader.abort();
    }, UPLOAD_IDLE_TIMEOUT_MS);
    reader.onload = () => finish();
    reader.onerror = () => finish(new DirectUploadError('unreadable', 'The selected file could not be read. Select it again from Files.'));
    reader.onabort = () => finish(new DirectUploadError('aborted', 'Upload cancelled.'));
    if (signal?.aborted) { abort(); return; }
    signal?.addEventListener('abort', abort, { once: true });
    try { reader.readAsArrayBuffer(blob); }
    catch { finish(new DirectUploadError('unreadable', 'The selected file could not be read. Select it again from Files.')); }
  });
}

const realDeps: DirectUploadDeps = {
  postJson: <T,>(path: string, body: Record<string, unknown>) =>
    apiFetch<T>(path, { method: 'POST', body: JSON.stringify(body) }),
  request: xhrRequest,
  sleep: (ms, signal) =>
    new Promise((resolve) => {
      const t = setTimeout(resolve, ms);
      signal?.addEventListener('abort', () => {
        clearTimeout(t);
        resolve();
      }, { once: true });
    }),
  now: () => Date.now(),
  readChunk: readUploadChunk,
};

/** `exp` (ms) of a JWT, unverified — only to know when to renew. null = unreadable. */
export function jwtExpiryMs(token: string | undefined | null): number | null {
  try {
    const part = String(token || '').split('.')[1];
    if (!part) return null;
    const json = atob(part.replace(/-/g, '+').replace(/_/g, '/'));
    const exp = JSON.parse(json)?.exp;
    return typeof exp === 'number' ? exp * 1000 : null;
  } catch {
    return null;
  }
}

/** TUS Upload-Metadata: comma-separated `key base64(utf8 value)`. */
export function tusMetadata(meta: Record<string, string>): string {
  return Object.entries(meta)
    .map(([k, v]) => {
      // UTF-8 bytes as a binary string (no TextEncoder dependency), then base64.
      const bin = encodeURIComponent(v).replace(/%([0-9A-F]{2})/gi, (_, h: string) => String.fromCharCode(parseInt(h, 16)));
      return `${k} ${btoa(bin)}`;
    })
    .join(',');
}

const isSignatureProblem = (r: XhrResult) =>
  (r.status === 400 || r.status === 401 || r.status === 403) && /signature|jwt|expired|jws|unauthori[sz]ed/i.test(r.body || '');

/** This address has its file: storage keeps the first whole one. */
const isAlreadyStored = (r: XhrResult) => (r.status === 400 || r.status === 409) && /already exists/i.test(r.body || '');

/**
 * Storage never told this browser that the file arrived, but it may be there: `stored` = storage
 * says the address has its file; otherwise a first try got no answer and the resend failed. (A
 * browser that is still sending when storage refuses may see only a dropped connection: Safari
 * does.) complete-upload looks. `failure` is what the person is told when the file is not there.
 */
class Unconfirmed extends Error {
  constructor(readonly failure: DirectUploadError, readonly stored: boolean) {
    super(failure.message);
  }
}

function mapApiError(e: unknown): DirectUploadError {
  if (e instanceof DirectUploadError) return e;
  const err = (e ?? {}) as { status?: unknown; message?: unknown; code?: unknown; body?: unknown };
  const status = typeof err.status === 'number' ? err.status : undefined;
  const message = typeof err.message === 'string' && err.message ? err.message : 'Upload failed.';
  // api-client attaches the API's envelope: `code` (the machine code) and `body`.
  const apiCode = typeof err.code === 'string' && err.code ? err.code : undefined;
  const apiBody = err.body && typeof err.body === 'object' ? err.body : undefined;
  if (status === 413) return new DirectUploadError('too-large', message, status, 'api', apiCode, apiBody);
  if (status === 415) return new DirectUploadError('unsupported', message, status, 'api', apiCode, apiBody);
  return new DirectUploadError('server', message, status, 'api', apiCode, apiBody);
}

// A transfer in progress lives only in this tab: a reload would end it, so it
// counts as unsaved work (lib/unsaved-work) until it settles, whichever page
// started it.
let uploadsInFlight = 0;
registerUnsavedWork(() => uploadsInFlight > 0);

/**
 * Upload one file to the media library, directly to storage. Resolves with the
 * created asset; rejects with a DirectUploadError whose `code` a component maps
 * to its own (translated) words.
 */
export async function uploadAssetDirect(file: File, opts: DirectUploadOptions = {}): Promise<CompletedAsset> {
  uploadsInFlight += 1;
  try {
    return await uploadOneFile(file, opts);
  } finally {
    uploadsInFlight -= 1;
  }
}

/** `again`: the second and last address for this file, after the first one was left with only part of it. */
async function uploadOneFile(file: File, opts: DirectUploadOptions, again = false): Promise<CompletedAsset> {
  const deps: DirectUploadDeps = { ...realDeps,
    postJson: <T,>(path: string, body: Record<string, unknown>) => {
      if (opts.signal?.aborted) return Promise.reject(new DirectUploadError('aborted', 'Upload cancelled.'));
      return apiFetch<T>(path, { method: 'POST', body: JSON.stringify(body), signal: opts.signal });
    },
    ...(opts.deps || {}) };
  const total = file.size;
  const report = (loaded: number) =>
    opts.onProgress?.({ loaded: Math.min(loaded, total), total, fraction: total > 0 ? Math.min(1, loaded / total) : 1 });
  const aborted = () => {
    if (opts.signal?.aborted) throw new DirectUploadError('aborted', 'Upload cancelled.');
  };
  const contentType = file.type || 'application/octet-stream';

  // A 0-byte file has nothing to show; say so before any network call (the API
  // refuses it too: ASSET_FILE_EMPTY). It used to read "File size is required."
  if (file.size === 0) throw new DirectUploadError('empty', 'This file is empty.');

  opts.onPhase?.('preparing');
  let presign: PresignResponse;
  try {
    presign = await deps.postJson<PresignResponse>('/assets/presign', {
      filename: file.name,
      contentType,
      size: file.size,
      folderId: opts.folderId ?? null,
    });
  } catch (e) {
    const mapped = mapApiError(e);
    // A refusal for size states the real ceiling: remember it for the next file and the hint.
    if (mapped.code === 'too-large') {
      noteServerUploadLimit(contentType, (mapped.apiBody as { maxFileSize?: unknown } | undefined)?.maxFileSize);
    }
    throw mapped;
  }
  aborted();
  const storedType = presign.mimeType || contentType;
  noteServerUploadLimit(storedType, presign.maxFileSize);

  // ── token lifecycle (TUS re-checks it on every chunk) ────────────────────
  let token = presign.token || '';
  let signedUrl = presign.uploadUrl || presign.signedUrl || '';
  let tokenExpiry = jwtExpiryMs(token) ?? deps.now() + 50 * 60_000;
  let renewing: Promise<boolean> | null = null;
  const renew = (): Promise<boolean> => {
    if (!presign.renewTicket) return Promise.resolve(false);
    if (!renewing) {
      renewing = deps
        .postJson<RenewResponse>('/assets/presign/renew', { storagePath: presign.storagePath, renewTicket: presign.renewTicket })
        .then((r) => {
          if (!r?.token) return false;
          token = r.token;
          signedUrl = r.uploadUrl || r.signedUrl || signedUrl;
          tokenExpiry = jwtExpiryMs(token) ?? deps.now() + 50 * 60_000;
          return true;
        })
        .catch((e) => {
          if ((e as { code?: unknown } | null)?.code === 'ASSET_UPLOAD_ALREADY_STORED') {
            throw new Unconfirmed(new DirectUploadError('storage', 'The file is already in storage.', 409), true);
          }
          return false;
        })
        .finally(() => {
          renewing = null;
        });
    }
    return renewing;
  };
  const freshToken = async () => {
    if (tokenExpiry - deps.now() < RENEW_MARGIN_MS) await renew();
  };

  // ── single signed PUT ─────────────────────────────────────────────────────
  const putOnce = async (): Promise<void> => {
    let attempt = 0;
    let unanswered = false;
    for (;;) {
      aborted();
      report(0);
      const r = await deps.request(
        'PUT',
        signedUrl,
        {
          'Content-Type': storedType,
          // SUPABASE EGRESS FIX (2026-05-23): without it a signed-URL upload is
          // stored `no-cache` and every screen re-downloads it on every play.
          'Cache-Control': 'public, max-age=31536000, immutable',
        },
        file,
        report,
        opts.signal,
      );
      if (r.status === -1) throw new DirectUploadError('aborted', 'Upload cancelled.');
      if (r.status >= 200 && r.status < 300) {
        report(total);
        return;
      }
      if (r.status === 413) throw new DirectUploadError('too-large', 'Storage refused the file as too large.', 413);
      if (r.status === 415 || /mime type/i.test(r.body)) throw new DirectUploadError('unsupported', 'Storage refused this file type.', r.status);
      if (isSignatureProblem(r) && attempt === 0 && (await renew())) {
        attempt += 1;
        continue;
      }
      if (r.status === 0 && attempt < 1) {
        attempt += 1;
        unanswered = true;
        opts.onPhase?.('reconnecting');
        await deps.sleep(2_000, opts.signal);
        opts.onPhase?.('uploading');
        continue;
      }
      const failure = new DirectUploadError(r.status === 0 ? 'network' : 'storage', `Storage upload failed (${r.status}).`, r.status);
      const stored = isAlreadyStored(r);
      throw stored || unanswered ? new Unconfirmed(failure, stored) : failure;
    }
  };

  // ── TUS resumable ─────────────────────────────────────────────────────────
  /** Returns 'fallback' when TUS was unusable before a single byte landed. */
  const tus = async (): Promise<'done' | 'fallback'> => {
    const r = presign.resumable!;
    const chunk = r.chunkSize > 0 ? r.chunkSize : RESUMABLE_CHUNK_BYTES;
    const base = { 'Tus-Resumable': '1.0.0' };
    await freshToken();
    // 1. create
    let create = await deps.request(
      'POST',
      r.endpoint,
      {
        ...base,
        'x-signature': token,
        'Upload-Length': String(total),
        'Upload-Metadata': tusMetadata({
          bucketName: r.bucketName,
          objectName: r.objectName,
          contentType: storedType,
          cacheControl: r.cacheControl || '31536000',
        }),
      },
      null,
      undefined,
      opts.signal,
    );
    if (create.status === -1) throw new DirectUploadError('aborted', 'Upload cancelled.');
    if (isSignatureProblem(create) && (await renew())) {
      create = await deps.request(
        'POST',
        r.endpoint,
        {
          ...base,
          'x-signature': token,
          'Upload-Length': String(total),
          'Upload-Metadata': tusMetadata({
            bucketName: r.bucketName,
            objectName: r.objectName,
            contentType: storedType,
            cacheControl: r.cacheControl || '31536000',
          }),
        },
        null,
        undefined,
        opts.signal,
      );
    }
    if (create.status === 413) throw new DirectUploadError('too-large', 'Storage refused the file as too large.', 413);
    if (create.status === 415 || /mime type/i.test(create.body)) throw new DirectUploadError('unsupported', 'Storage refused this file type.', create.status);
    const location = create.status === 201 ? create.header('Location') : null;
    if (!location) return 'fallback'; // TUS unreachable or refused before any byte — use the single PUT
    const uploadUrl = new URL(location, r.endpoint).toString();

    // 2. send chunks; resume from the server's offset after any failure
    let offset = 0;
    let accepted = 0;
    let stalls = 0;
    report(0);
    // SMOOTH PROGRESS (2026-10-12, Greg: "it goes 6 MB at a time then pauses").
    // The browser hands a whole 6 MB chunk to the socket buffer at once, so
    // the XHR's own upload events jump to the chunk's end in a blink and the
    // real transfer then happens during the "pause" while storage confirms
    // the chunk. Shown instead: confirmed bytes plus the measured average
    // rate times the time this chunk has been in flight, never past the
    // chunk's end. Nothing is claimed beyond the chunk being sent, and the
    // confirmed offset still lands exactly when storage acknowledges it.
    const startedAt = deps.now();
    let shown = 0;
    const show = (n: number) => {
      const v = Math.max(shown, Math.min(n, total));
      if (v !== shown) { shown = v; report(v); }
    };
    // READ-AHEAD: the next chunk is read from disk while this one uploads.
    let nextRead: { at: number; end: number; p: Promise<ArrayBuffer> } | null = null;
    const readAt = (at: number, end: number): Promise<ArrayBuffer> => {
      if (nextRead && nextRead.at === at && nextRead.end === end) {
        const p = nextRead.p;
        nextRead = null;
        return p;
      }
      nextRead = null;
      return deps.readChunk(file.slice(at, end), opts.signal);
    };
    while (offset < total) {
      aborted();
      await freshToken();
      const end = Math.min(offset + chunk, total);
      const bytes = await readAt(offset, end);
      aborted();
      if (end < total) {
        const nEnd = Math.min(end + chunk, total);
        const p = deps.readChunk(file.slice(end, nEnd), opts.signal);
        p.catch(() => undefined); // surfaced when awaited
        nextRead = { at: end, end: nEnd, p };
      }
      if (bytes.byteLength !== end - offset) throw new DirectUploadError('unreadable', 'The selected file could not be read. Select it again from Files.');
      opts.onPhase?.('uploading');
      const chunkFrom = offset;
      const chunkStart = deps.now();
      const ticker: ReturnType<typeof setInterval> | null =
        accepted > 0 && typeof setInterval === 'function'
          ? setInterval(() => {
              const rate = accepted / Math.max(1, chunkStart - startedAt);
              show(Math.min(end - 1, chunkFrom + rate * (deps.now() - chunkStart)));
            }, 200)
          : null;
      const res = await deps.request(
        'PATCH',
        uploadUrl,
        {
          ...base,
          'x-signature': token,
          'Upload-Offset': String(offset),
          'Content-Type': 'application/offset+octet-stream',
        },
        bytes,
        (loaded) => {
          // First chunk: no measured rate yet, so the XHR's events are all we have.
          if (accepted === 0) show(offset + loaded);
        },
        opts.signal,
      ).finally(() => {
        if (ticker) clearInterval(ticker);
      });
      if (res.status === -1) throw new DirectUploadError('aborted', 'Upload cancelled.');
      if (res.status === 204 || res.status === 200) {
        const value = res.header('Upload-Offset');
        const next = value && /^\d+$/.test(value) ? Number(value) : NaN;
        if (!Number.isSafeInteger(next) || next < offset || next > end) {
          throw new DirectUploadError('unconfirmed', 'Storage did not confirm the uploaded bytes.', res.status);
        }
        if (next > offset) {
          offset = next;
          // A 204 without new bytes must never reset the retry budget or
          // manufacture progress (the iOS empty-body / 409 loop).
          if (offset > accepted) { accepted = offset; stalls = 0; }
          show(offset);
          continue;
        }
      }
      if (res.status === 413) throw new DirectUploadError('too-large', 'Storage refused the file as too large.', 413);
      if (res.status === 404 || res.status === 410) throw new DirectUploadError('expired', 'The upload expired on the storage side.', res.status);
      if (isAlreadyStored(res)) throw new Unconfirmed(new DirectUploadError('storage', `Storage upload failed (${res.status}).`, res.status), true);
      if (isSignatureProblem(res)) {
        // The token expired mid-upload: renew and resend this chunk at once.
        if (await renew()) continue;
        throw new DirectUploadError('expired', 'The upload could not be continued.', res.status);
      }
      // Network drop, 409 (offset mismatch), 423 (locked), 429, 5xx: back off, then ask
      // the server where it got to and carry on from there.
      stalls += 1;
      if (stalls > RESUME_DELAYS_MS.length) {
        throw new DirectUploadError('network', 'The connection dropped and the upload could not resume.', res.status);
      }
      opts.onPhase?.('reconnecting');
      await deps.sleep(RESUME_DELAYS_MS[stalls - 1], opts.signal);
      aborted();
      await freshToken();
      const head = await deps.request('HEAD', uploadUrl, { ...base, 'x-signature': token }, null, undefined, opts.signal);
      if (head.status === -1) throw new DirectUploadError('aborted', 'Upload cancelled.');
      if (head.status === 404 || head.status === 410) throw new DirectUploadError('expired', 'The upload expired on the storage side.', head.status);
      const headOffset = head.header('Upload-Offset');
      const at = headOffset && /^\d+$/.test(headOffset) ? Number(headOffset) : NaN;
      if ((head.status === 200 || head.status === 204) && Number.isFinite(at) && at >= 0 && at <= total) {
        // Bytes that landed before the connection dropped count as progress.
        if (at > accepted) { accepted = at; stalls = 0; }
        offset = at;
        report(offset);
      }
    }
    return 'done';
  };

  opts.onPhase?.('uploading');
  const useTus = !!presign.resumable?.endpoint && total > RESUMABLE_CHUNK_BYTES;
  const send = async (): Promise<Unconfirmed | null> => {
    try {
      if (!useTus || (await tus()) === 'fallback') await putOnce();
      return null;
    } catch (e) {
      if (e instanceof Unconfirmed) return e;
      throw e;
    }
  };
  const lost = await send();
  aborted();

  // ── register (idempotent for this user's own retry) ────────────────────────
  const unsure = !!lost && !lost.stored;
  opts.onPhase?.(unsure ? 'reconnecting' : 'finalizing');
  try {
    const registered = deps.postJson<CompletedAsset>('/assets/complete-upload', {
      storagePath: presign.storagePath,
      filename: file.name,
      contentType: storedType,
      size: file.size,
      folderId: opts.folderId ?? null,
      // Then the server takes the stored file only if it is exactly `size` bytes.
      ...(lost ? { unconfirmed: true } : {}),
    });
    // Both sends failed, so this call may meet the same dead line: its silence ends like theirs.
    return await (unsure
      ? Promise.race([registered, deps.sleep(UPLOAD_IDLE_TIMEOUT_MS, opts.signal).then(() => { throw lost.failure; })])
      : registered);
  } catch (e) {
    const refused = mapApiError(e);
    if (!lost) throw refused;
    aborted();
    const partial = refused.apiCode === 'ASSET_UPLOAD_PARTIAL';
    const nothing = refused.apiCode === 'ASSET_UPLOAD_INCOMPLETE';
    if (!again && (partial || (nothing && lost.stored))) return uploadOneFile(file, opts, true);
    // What the server says about the file goes first; otherwise the person hears of the failed send.
    const judged = refused.status !== undefined && refused.status < 500 && refused.status !== 429;
    throw partial || nothing || (unsure && !judged) ? lost.failure : refused;
  }
}
