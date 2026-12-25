/**
 * direct-upload — the browser half of 2 GB uploads (2026-09-23).
 *
 * Driven against an in-memory TUS server that behaves like Supabase's
 * (`/upload/resumable/sign`: create → 201 + Location, PATCH at the exact
 * Upload-Offset → 204 + new offset, HEAD → current offset, x-signature checked
 * on EVERY request including its expiry, 6 MB chunks). The presign / renew /
 * complete answers are cut from AssetsController's real responses.
 *
 * Pinned:
 *   • > 6 MB goes TUS in 6 MB chunks with the token as x-signature and the
 *     digit-only cacheControl Supabase needs for `max-age`;
 *   • a dropped connection RESUMES from the server's offset (bytes already
 *     accepted are never re-sent), and progress never goes backwards;
 *   • a token that expires mid-upload is renewed with the presign's ticket and
 *     the SAME chunk is resent;
 *   • TUS unreachable before a single byte → the single signed PUT;
 *   • ≤ 6 MB → the single PUT;
 *   • a 413 is "too-large" (never retried), an abort stops everything, and a
 *     connection that never comes back fails after the bounded retries;
 *   • an address takes one file (2026-12-25): an upload whose answer was lost
 *     still ends as one asset, and a person is told of a failure as before.
 */
import {
  uploadAssetDirect,
  DirectUploadError,
  RESUMABLE_CHUNK_BYTES,
  RESUME_DELAYS_MS,
  UPLOAD_IDLE_TIMEOUT_MS,
  tusMetadata,
  jwtExpiryMs,
  maxUploadBytesFor,
  formatUploadCap,
  DEFAULT_DIRECT_VIDEO_BYTES,
  DIRECT_VIDEO_CEILING_BYTES,
  noteServerUploadLimit,
  refuseBeforeUploadAboveBytes,
  resetServerUploadLimit,
  videoUploadLimitBytes,
  type DirectUploadDeps,
  type XhrResult,
} from '../direct-upload';
import { hasUnsavedWork } from '../unsaved-work';

const MB = 1024 * 1024;
const PATH = 'tenant-1/0f6b1c2d-3e4f-4a5b-8c9d-0e1f2a3b4c5d.mp4';
/** What the next presigns answer: every presign is a new address. */
const pathOf = (n: number) => (n === 1 ? PATH : PATH.replace('0f6b1c2d', `0f6b1c2${n}`));
const SUPA = 'https://proj.supabase.co';
const ENDPOINT = `${SUPA}/storage/v1/upload/resumable/sign`;

/** A token that is a real JWT shape with an `exp` (seconds). */
function jwt(expSec: number, tag = 't'): string {
  const b64 = (o: object) => btoa(JSON.stringify(o)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
  return `${b64({ alg: 'HS256' })}.${b64({ url: `assets/${PATH}`, exp: expSec, tag })}.sig`;
}

function file(bytes: number, type = 'video/mp4', name = 'gym-4k.mp4'): File {
  return new File([new Uint8Array(bytes)], name, { type });
}

const res = (status: number, headers: Record<string, string> = {}, body = ''): XhrResult => ({
  status,
  header: (n) => headers[n] ?? headers[n.toLowerCase()] ?? null,
  body,
});

/** The storage server's two ways of saying that an address has its file: the ordinary routes, the resumable one. */
const STORED_PUT = res(400, {}, '{"statusCode":"409","code":"KeyAlreadyExists","error":"Duplicate","message":"The resource already exists"}');
const STORED_TUS = res(409, {}, 'The resource already exists');

interface Server {
  /** Bytes held, by address. Storage keeps the first whole file and refuses the next. */
  stored: Map<string, number>;
  /** The n-th PUT: the bytes storage keeps of it (null = none) and what the browser hears (0 = nothing). */
  put?: (n: number, bytes: number) => { kept: number | null; answer: XhrResult } | null;
  offset: number;
  created: number;
  patches: Array<{ offset: number; bytes: number; token: string }>;
  heads: number;
  puts: number;
  validTokens: Set<string>;
  /** Called before each PATCH; return a status to fail it instead. */
  failPatch?: (n: number) => number | null;
  /** For a failed PATCH: did the server take the bytes before the response was lost? */
  acceptedDespiteFailure?: (n: number) => boolean;
  createStatus?: number;
  putStatus?: number;
  metadata?: string;
}

function harness(opts: { now?: () => number; server?: Partial<Server>; presignToken?: string; noResumable?: boolean } = {}) {
  let clock = 1_700_000_000_000;
  const now = opts.now ?? (() => clock);
  const firstToken = opts.presignToken ?? jwt(Math.floor(clock / 1000) + 7200, 'first');
  const server: Server = {
    stored: new Map(),
    offset: 0,
    created: 0,
    patches: [],
    heads: 0,
    puts: 0,
    validTokens: new Set([firstToken]),
    ...opts.server,
  };
  const calls: string[] = [];
  let presignN = 0;
  let renewN = 0;
  const refuse = (status: number, code: string, message: string) => Object.assign(new Error(message), { status, code, body: { code, message } });
  const postJson = jest.fn(async (path: string, body: any) => {
    calls.push(`POST ${path}`);
    if (path === '/assets/presign') {
      const storagePath = pathOf(++presignN);
      // Cut from AssetsController.presignUpload's return.
      return {
        uploadUrl: `${SUPA}/storage/v1/object/upload/sign/assets/${storagePath}?token=${firstToken}`,
        signedUrl: `${SUPA}/storage/v1/object/upload/sign/assets/${storagePath}?token=${firstToken}`,
        token: firstToken,
        storagePath,
        fileUrl: `${SUPA}/storage/v1/object/public/assets/${storagePath}`,
        mimeType: body.contentType,
        // What the API answers today for a video: the bucket's 500 MB (assets.controller.ts directCeiling).
        maxFileSize: DEFAULT_DIRECT_VIDEO_BYTES,
        resumable: opts.noResumable
          ? null
          : { endpoint: ENDPOINT, bucketName: 'assets', objectName: storagePath, chunkSize: 6 * MB, cacheControl: '31536000' },
        renewTicket: 'ur1.ticket',
        renewTicketExpiresAt: clock + 86_400_000,
      };
    }
    if (path === '/assets/presign/renew') {
      expect(body).toEqual({ storagePath: PATH, renewTicket: 'ur1.ticket' });
      // Cut from AssetsController.renewPresign: storage has the file of this address.
      if (server.stored.has(PATH)) throw refuse(409, 'ASSET_UPLOAD_ALREADY_STORED', 'The file is already in storage.');
      renewN += 1;
      const t = jwt(Math.floor(now() / 1000) + 7200, `renewed-${renewN}`);
      server.validTokens.add(t);
      return { token: t, signedUrl: `${SUPA}/sign?token=${t}`, uploadUrl: `${SUPA}/sign?token=${t}`, storagePath: PATH };
    }
    if (path === '/assets/complete-upload') {
      // Cut from AssetsController.completeUpload: nothing there, or only part of an unconfirmed upload.
      const kept = server.stored.get(body.storagePath);
      if (kept === undefined) throw refuse(400, 'ASSET_UPLOAD_INCOMPLETE', 'Upload did not finish in storage.');
      if (body.unconfirmed === true && kept !== body.size) {
        server.stored.delete(body.storagePath);
        throw refuse(400, 'ASSET_UPLOAD_PARTIAL', 'Only part of the file is in storage.');
      }
      // …and its return.
      return {
        id: 'asset-new',
        fileUrl: `${SUPA}/storage/v1/object/public/assets/${body.storagePath}`,
        mimeType: body.contentType,
        fileSize: body.size,
        fileHash: null,
        originalName: body.filename,
        status: 'PUBLISHED',
        altText: null,
        posterUrl: null,
      };
    }
    throw new Error(`unexpected ${path}`);
  });

  let patchN = 0;
  let length = 0;
  /** Bytes of the resumable upload that arrived; the last of them make the file. */
  const take = (bytes: number) => {
    server.offset += bytes;
    if (server.offset === length) server.stored.set(PATH, length);
  };
  const request = jest.fn(async (method: string, url: string, headers: Record<string, string>, body: Blob | ArrayBuffer | null, onUp?: (n: number) => void) => {
    const bytes = body instanceof ArrayBuffer ? body.byteLength : body?.size ?? 0;
    calls.push(`${method} ${url.replace(SUPA, '')}`);
    if (method === 'PUT') {
      server.puts += 1;
      if (server.putStatus) return res(server.putStatus);
      const address = url.match(/tenant-1\/[^?]+/)?.[0] ?? PATH;
      const said = server.put?.(server.puts, bytes);
      if (said) {
        if (said.kept !== null) server.stored.set(address, said.kept);
        return said.answer;
      }
      if (server.stored.has(address)) return STORED_PUT;
      onUp?.(bytes);
      server.offset = bytes;
      server.stored.set(address, bytes);
      return res(200, {}, '{"Key":"assets/x"}');
    }
    const token = headers['x-signature'];
    const sigOk = server.validTokens.has(token) && (jwtExpiryMs(token) ?? 0) > now();
    if (method === 'POST') {
      if (server.createStatus !== undefined) return res(server.createStatus);
      if (!sigOk) return res(403, {}, '{"statusCode":"403","error":"Unauthorized","message":"jwt expired"}');
      server.created += 1;
      length = Number(headers['Upload-Length']);
      server.metadata = headers['Upload-Metadata'];
      return res(201, { Location: `${ENDPOINT}/dXBsb2FkLWlk` });
    }
    if (method === 'HEAD') {
      server.heads += 1;
      if (!sigOk) return res(403, {}, 'invalid signature');
      return res(200, { 'Upload-Offset': String(server.offset) });
    }
    if (method === 'PATCH') {
      patchN += 1;
      const forced = server.failPatch?.(patchN);
      if (forced !== null && forced !== undefined) {
        // A drop can happen AFTER the server accepted the bytes (response lost).
        if (server.acceptedDespiteFailure?.(patchN) && Number(headers['Upload-Offset']) === server.offset) take(bytes);
        return res(forced);
      }
      if (!sigOk) return res(403, {}, '{"message":"jwt expired"}');
      const off = Number(headers['Upload-Offset']);
      if (off !== server.offset) return res(409);
      onUp?.(Math.floor(bytes / 2));
      onUp?.(bytes);
      take(bytes);
      server.patches.push({ offset: off, bytes, token });
      return res(204, { 'Upload-Offset': String(server.offset) });
    }
    return res(500);
  });

  const deps: Partial<DirectUploadDeps> = {
    postJson: postJson as any,
    request: request as any,
    sleep: jest.fn(async (ms: number) => {
      clock += ms;
    }),
    now,
    readChunk: jest.fn(async (blob: Blob) => new ArrayBuffer(blob.size)),
  };
  return { deps, server, calls, postJson, request, advance: (ms: number) => (clock += ms) };
}

beforeEach(() => resetServerUploadLimit());

describe('uploadAssetDirect — TUS resumable for large files', () => {
  it('a 20 MB video goes up in 6 MB chunks with the token as x-signature, then registers', async () => {
    const h = harness();
    const progress: number[] = [];
    const phases: string[] = [];
    const asset = await uploadAssetDirect(file(20 * MB), {
      deps: h.deps,
      onProgress: (p) => progress.push(p.loaded),
      onPhase: (p) => phases.push(p),
    });
    expect(asset.id).toBe('asset-new');
    expect(h.server.created).toBe(1);
    expect(h.server.patches.map((p) => p.bytes)).toEqual([6 * MB, 6 * MB, 6 * MB, 2 * MB]);
    expect(h.server.offset).toBe(20 * MB);
    expect(h.server.puts).toBe(0);
    expect(progress[progress.length - 1]).toBe(20 * MB);
    for (let i = 1; i < progress.length; i++) expect(progress[i]).toBeGreaterThanOrEqual(progress[i - 1]);
    expect(phases[0]).toBe('preparing');
    expect(phases[phases.length - 1]).toBe('finalizing');
    // Supabase only turns DIGITS into `max-age=…`; anything else is stored no-cache.
    expect(h.server.metadata).toBe(
      tusMetadata({ bucketName: 'assets', objectName: PATH, contentType: 'video/mp4', cacheControl: '31536000' }),
    );
    const complete = h.postJson.mock.calls.find(([p]) => p === '/assets/complete-upload')![1];
    expect(complete).toEqual({ storagePath: PATH, filename: 'gym-4k.mp4', contentType: 'video/mp4', size: 20 * MB, folderId: null });
  });

  it('RESUMES after a dropped connection from the server offset — accepted bytes are never re-sent', async () => {
    // PATCH #2 drops after the server took it (response lost); #3 drops before.
    const h = harness({ server: { failPatch: (n) => (n === 2 || n === 3 ? 0 : null), acceptedDespiteFailure: (n) => n === 2 } });
    const phases: string[] = [];
    await uploadAssetDirect(file(20 * MB), { deps: h.deps, onPhase: (p) => phases.push(p) });
    expect(h.server.offset).toBe(20 * MB);
    expect(h.server.heads).toBeGreaterThanOrEqual(1);
    const sentAt = h.server.patches.map((p) => p.offset);
    expect(new Set(sentAt).size).toBe(sentAt.length); // no offset uploaded twice
    expect(phases).toContain('reconnecting');
  });

  it('sends materialized chunk bytes, including after recovering a lost response', async () => {
    const h = harness({ server: { failPatch: n => n === 2 ? 0 : null, acceptedDespiteFailure: n => n === 2 } });
    await uploadAssetDirect(file(20 * MB), { deps: h.deps });
    const patches = h.request.mock.calls.filter(([method]) => method === 'PATCH');
    expect(patches.every(call => call[3] instanceof ArrayBuffer && call[3].byteLength > 0)).toBe(true);
    expect(h.server.offset).toBe(20 * MB);
  });

  it('never invents progress or loops forever when 204 accepts zero bytes then HEAD confirms no progress', async () => {
    const h = harness();
    const original = h.deps.request!;
    h.deps.request = jest.fn(async (...args: Parameters<DirectUploadDeps['request']>) => {
      if (args[0] === 'PATCH') return res(204, { 'Upload-Offset': '0' });
      return original(...args);
    });
    const progress: number[] = [];
    await expect(uploadAssetDirect(file(20 * MB), { deps: h.deps, onProgress: p => progress.push(p.loaded) }))
      .rejects.toMatchObject({ code: 'network' });
    expect(progress.every(n => n === 0)).toBe(true);
    expect((h.deps.sleep as jest.Mock).mock.calls).toHaveLength(RESUME_DELAYS_MS.length);
    expect(h.postJson.mock.calls.some(([path]) => path === '/assets/complete-upload')).toBe(false);
  });

  it.each([null, 'garbage', '999999999'])('rejects an unconfirmed chunk offset (%s) without registering', async value => {
    const h = harness();
    const original = h.deps.request!;
    h.deps.request = jest.fn(async (...args: Parameters<DirectUploadDeps['request']>) => args[0] === 'PATCH'
      ? res(204, value === null ? {} : { 'Upload-Offset': value }) : original(...args));
    await expect(uploadAssetDirect(file(20 * MB), { deps: h.deps })).rejects.toMatchObject({ code: 'unconfirmed' });
    expect(h.postJson.mock.calls.some(([path]) => path === '/assets/complete-upload')).toBe(false);
  });

  it('does not send an unreadable chunk to storage', async () => {
    const h = harness();
    h.deps.readChunk = async () => new ArrayBuffer(0);
    await expect(uploadAssetDirect(file(20 * MB), { deps: h.deps })).rejects.toMatchObject({ code: 'unreadable' });
    expect(h.request.mock.calls.some(([method]) => method === 'PATCH')).toBe(false);
    expect(h.postJson.mock.calls.some(([path]) => path === '/assets/complete-upload')).toBe(false);
  });

  it('a token that expires MID-UPLOAD is renewed with the ticket and the same chunk resent', async () => {
    const h = harness();
    let call = 0;
    const realRequest = h.deps.request!;
    h.deps.request = jest.fn(async (...args: Parameters<DirectUploadDeps['request']>) => {
      // After the 2nd chunk, time jumps past the first token's expiry (a slow link).
      if (args[0] === 'PATCH' && ++call === 3) h.advance(3 * 3600_000);
      return realRequest(...args);
    }) as any;
    await uploadAssetDirect(file(20 * MB), { deps: h.deps });
    expect(h.postJson.mock.calls.filter(([p]) => p === '/assets/presign/renew').length).toBeGreaterThanOrEqual(1);
    expect(h.server.offset).toBe(20 * MB);
    const tokens = new Set(h.server.patches.map((p) => p.token));
    expect(tokens.size).toBe(2); // first token, then the renewed one
  });

  it('renews PROACTIVELY when the token is about to expire, before the server has to refuse', async () => {
    const soon = jwt(Math.floor(1_700_000_000_000 / 1000) + 60, 'short'); // 60 s left
    const h = harness({ presignToken: soon });
    await uploadAssetDirect(file(8 * MB), { deps: h.deps });
    expect(h.calls.indexOf('POST /assets/presign/renew')).toBeLessThan(h.calls.findIndex((c) => c.startsWith('POST /storage')));
    expect(h.server.patches.every((p) => p.token !== soon)).toBe(true);
  });

  it('TUS unreachable before any byte (CORS / blocked host) → falls back to the single signed PUT', async () => {
    const h = harness({ server: { createStatus: 0 } });
    const asset = await uploadAssetDirect(file(20 * MB), { deps: h.deps });
    expect(asset.id).toBe('asset-new');
    expect(h.server.puts).toBe(1);
    expect(h.server.patches).toEqual([]);
  });

  it('413 at create is TOO-LARGE — no retry, no fallback, nothing registered', async () => {
    const h = harness({ server: { createStatus: 413 } });
    const err = await uploadAssetDirect(file(20 * MB), { deps: h.deps }).catch((e) => e);
    expect(err).toBeInstanceOf(DirectUploadError);
    expect(err.code).toBe('too-large');
    expect(h.server.puts).toBe(0);
    expect(h.postJson.mock.calls.some(([p]) => p === '/assets/complete-upload')).toBe(false);
  });

  it('a connection that never comes back fails after the bounded retries', async () => {
    const h = harness({ server: { failPatch: () => 0 } });
    const err = await uploadAssetDirect(file(20 * MB), { deps: h.deps }).catch((e) => e);
    expect(err.code).toBe('network');
    expect((h.deps.sleep as jest.Mock).mock.calls.length).toBe(RESUME_DELAYS_MS.length);
    expect(h.postJson.mock.calls.some(([p]) => p === '/assets/complete-upload')).toBe(false);
  });

  it('an abort stops the upload and registers nothing', async () => {
    const h = harness();
    const ac = new AbortController();
    const realRequest = h.deps.request!;
    h.deps.request = jest.fn(async (...args: Parameters<DirectUploadDeps['request']>) => {
      if (args[0] === 'PATCH') ac.abort();
      return realRequest(...args);
    }) as any;
    const err = await uploadAssetDirect(file(20 * MB), { deps: h.deps, signal: ac.signal }).catch((e) => e);
    expect(err.code).toBe('aborted');
    expect(h.postJson.mock.calls.some(([p]) => p === '/assets/complete-upload')).toBe(false);
  });
});

describe('uploadAssetDirect — small files and server refusals', () => {
  it('≤ 6 MB takes the single signed PUT (with the immutable cache header)', async () => {
    const h = harness();
    await uploadAssetDirect(file(RESUMABLE_CHUNK_BYTES, 'image/jpeg', 'a.jpg'), { deps: h.deps });
    expect(h.server.puts).toBe(1);
    expect(h.server.created).toBe(0);
    const put = h.request.mock.calls.find(([m]) => m === 'PUT')!;
    expect(put[2]).toEqual({ 'Content-Type': 'image/jpeg', 'Cache-Control': 'public, max-age=31536000, immutable' });
    const complete = h.postJson.mock.calls.find(([p]) => p === '/assets/complete-upload')![1];
    expect(complete).toEqual({ storagePath: PATH, filename: 'a.jpg', contentType: 'image/jpeg', size: RESUMABLE_CHUNK_BYTES, folderId: null });
  });

  it('an API without the resumable descriptor still works (single PUT)', async () => {
    const h = harness({ noResumable: true });
    await uploadAssetDirect(file(20 * MB), { deps: h.deps });
    expect(h.server.puts).toBe(1);
  });

  it('the presign 413 / 415 map to too-large / unsupported with the server message', async () => {
    const h = harness();
    h.postJson.mockImplementationOnce(async () => {
      const e: any = new Error('Video is too large for signage (2.5 GB). Max is 2 GB');
      e.status = 413;
      throw e;
    });
    const err = await uploadAssetDirect(file(10), { deps: h.deps }).catch((e) => e);
    expect(err.code).toBe('too-large');
    expect(err.message).toContain('Max is 2 GB');
    expect(err.apiCode).toBeUndefined();
    expect(err.apiBody).toBeUndefined();
  });

  it("a refusal's machine code and body ride on the error (2026-09-24 — the storage allowance 413 carries numbers)", async () => {
    // Cut from the producer: storageQuotaError() in apps/api/src/assets/storage-quota.service.ts,
    // 10 screens (50 GB), 49.6 GB stored, a 0.9 GB file — exactly what api-client attaches as
    // err.code / err.body when the API answers 413.
    const body = {
      code: 'STORAGE_QUOTA_EXCEEDED',
      message: 'This file needs 0.9 GB; 0.4 GB of your 50 GB is left — delete unused media or add screens.',
      usedBytes: 53257594470,
      includedBytes: 53687091200,
      neededBytes: 966367642,
    };
    const h = harness();
    h.postJson.mockImplementationOnce(async () => {
      const e = new Error(body.message) as Error & { status?: number; code?: string; body?: unknown };
      e.status = 413;
      e.code = body.code;
      e.body = body;
      throw e;
    });
    const err = await uploadAssetDirect(file(10), { deps: h.deps }).catch((e) => e);
    expect(err).toBeInstanceOf(DirectUploadError);
    expect(err.code).toBe('too-large');
    expect(err.source).toBe('api');
    expect(err.apiCode).toBe('STORAGE_QUOTA_EXCEEDED');
    expect(err.apiBody).toEqual(body);
    // Nothing was sent and nothing registered: the refusal came before a byte moved.
    expect(h.server.puts).toBe(0);
  });
});

describe('uploadAssetDirect — an address takes one file, and a lost answer still ends well (2026-12-25)', () => {
  const picture = () => file(2 * MB, 'image/jpeg', 'wall.jpg');
  const LOST = res(0);
  const completes = (h: ReturnType<typeof harness>) => h.postJson.mock.calls.filter(([p]) => p === '/assets/complete-upload');
  const presigns = (h: ReturnType<typeof harness>) => h.postJson.mock.calls.filter(([p]) => p === '/assets/presign').length;

  it('PUT: the file arrived, its answer did not — the resend is told so, and it is registered once', async () => {
    const h = harness({ server: { put: (n, bytes) => (n === 1 ? { kept: bytes, answer: LOST } : null) } });
    const phases: string[] = [];
    const asset = await uploadAssetDirect(picture(), { deps: h.deps, onPhase: (p) => phases.push(p) });
    expect(asset.id).toBe('asset-new');
    expect(h.server.puts).toBe(2);
    expect(phases).toEqual(['preparing', 'uploading', 'reconnecting', 'uploading', 'finalizing']);
    expect(completes(h).map(([, body]) => body)).toEqual([
      { storagePath: PATH, filename: 'wall.jpg', contentType: 'image/jpeg', size: 2 * MB, folderId: null, unconfirmed: true },
    ]);
    expect(presigns(h)).toBe(1);
  });

  it('PUT: the first answer already says so (the browser sent it again by itself)', async () => {
    const h = harness({ server: { put: (_n, bytes) => ({ kept: bytes, answer: STORED_PUT }) } });
    const asset = await uploadAssetDirect(picture(), { deps: h.deps });
    expect(asset.id).toBe('asset-new');
    expect(h.server.puts).toBe(1);
    expect(presigns(h)).toBe(1);
  });

  it.each([0, 502])('PUT: the file arrived and the resend fails without a readable answer (%s) — the server finds it', async (status) => {
    const h = harness({ server: { put: (n, bytes) => (n === 1 ? { kept: bytes, answer: LOST } : { kept: null, answer: res(status) }) } });
    const asset = await uploadAssetDirect(picture(), { deps: h.deps });
    expect(asset.id).toBe('asset-new');
    expect(h.server.puts).toBe(2);
    expect(completes(h)).toHaveLength(1);
    expect(completes(h)[0][1]).toMatchObject({ unconfirmed: true });
    expect(presigns(h)).toBe(1);
  });

  it.each([
    [0, 'network'],
    [502, 'storage'],
  ])('PUT: nothing arrived and the resend fails too (%s) — the same "%s" as before, once the server has looked', async (status, code) => {
    const h = harness({ server: { put: (n) => ({ kept: null, answer: res(n === 1 ? 0 : status) }) } });
    const phases: string[] = [];
    const err = await uploadAssetDirect(picture(), { deps: h.deps, onPhase: (p) => phases.push(p) }).catch((e) => e);
    // `source: 'client'` is what gives the Media Library its Retry button (use-library-uploads).
    expect(err).toMatchObject({ code, status, source: 'client', message: `Storage upload failed (${status}).` });
    expect(phases).not.toContain('finalizing');
    expect(completes(h)).toHaveLength(1);
    expect(presigns(h)).toBe(1);
  });

  it('PUT: a server that stays silent as well is given up like any silent step, with the same message', async () => {
    const h = harness({ server: { put: () => ({ kept: null, answer: LOST }) } });
    const answers = h.postJson.getMockImplementation()!;
    h.postJson.mockImplementation((path, body) => (path === '/assets/complete-upload' ? new Promise<never>(() => undefined) : answers(path, body)));
    await expect(uploadAssetDirect(picture(), { deps: h.deps })).rejects.toMatchObject({ code: 'network', source: 'client' });
    // Long enough for the server to read, check and convert the file.
    expect(h.deps.sleep).toHaveBeenLastCalledWith(UPLOAD_IDLE_TIMEOUT_MS, undefined);
  });

  it.each([undefined, 429, 503])('PUT: a server that cannot look (%s) leaves the message and its Retry as they were', async (status) => {
    const h = harness({ server: { put: () => ({ kept: null, answer: LOST }) } });
    const answers = h.postJson.getMockImplementation()!;
    h.postJson.mockImplementation(async (path, body) => {
      if (path !== '/assets/complete-upload') return answers(path, body);
      throw Object.assign(new Error('no'), { status, code: 'ANY' });
    });
    await expect(uploadAssetDirect(picture(), { deps: h.deps })).rejects.toMatchObject({ code: 'network', source: 'client' });
  });

  it('PUT: a refusal on the first try is told at once, without a question', async () => {
    const h = harness({ server: { putStatus: 500 } });
    await expect(uploadAssetDirect(picture(), { deps: h.deps })).rejects.toMatchObject({ code: 'storage', status: 500 });
    expect(completes(h)).toHaveLength(0);
  });

  it.each([
    ['is told that the address has its file', null],
    ['is dropped before it can read that', { kept: null, answer: LOST }],
  ])('PUT: storage kept only part of the file and the resend %s — it goes up whole at a new address, without a word to the person', async (_, resend) => {
    const h = harness({ server: { put: (n, bytes) => (n === 1 ? { kept: bytes / 2, answer: LOST } : n === 2 ? resend : null) } });
    const asset = await uploadAssetDirect(picture(), { deps: h.deps });
    expect(asset.fileUrl).toContain(pathOf(2));
    expect(h.server.stored).toEqual(new Map([[pathOf(2), 2 * MB]]));
    expect(completes(h).map(([, body]) => [body.storagePath, body.unconfirmed])).toEqual([[PATH, true], [pathOf(2), undefined]]);
  });

  it('…once: when the second address goes the same way, the person is told and can retry', async () => {
    const h = harness({ server: { put: (_n, bytes) => ({ kept: bytes / 2, answer: STORED_PUT }) } });
    await expect(uploadAssetDirect(picture(), { deps: h.deps })).rejects.toMatchObject({ code: 'storage', source: 'client' });
    expect(presigns(h)).toBe(2);
  });

  it.each([
    ['said that the file is there', STORED_PUT],
    ['never answered', LOST],
  ])('PUT: storage %s — what the server refuses about the file is what the person reads', async (_, answer) => {
    const h = harness({ server: { put: (_n, bytes) => ({ kept: bytes, answer }) } });
    const answers = h.postJson.getMockImplementation()!;
    h.postJson.mockImplementation(async (path, body) => {
      if (path !== '/assets/complete-upload') return answers(path, body);
      throw Object.assign(new Error('This picture cannot be read.'), { status: 422, code: 'ASSET_IMAGE_UNREADABLE' });
    });
    await expect(uploadAssetDirect(picture(), { deps: h.deps })).rejects.toMatchObject({ source: 'api', apiCode: 'ASSET_IMAGE_UNREADABLE' });
    expect(presigns(h)).toBe(1);
  });

  it('a cancel while the server is asked is a cancel', async () => {
    const ac = new AbortController();
    const h = harness({ server: { put: () => ({ kept: null, answer: LOST }) } });
    const answers = h.postJson.getMockImplementation()!;
    h.postJson.mockImplementation((path, body) => {
      if (path === '/assets/complete-upload') ac.abort();
      return answers(path, body);
    });
    await expect(uploadAssetDirect(picture(), { deps: h.deps, signal: ac.signal })).rejects.toMatchObject({ code: 'aborted' });
  });

  it('resumable: the last chunk arrived, its answer did not, and the token is about to end — registered, nothing sent again', async () => {
    // 8 MB = two chunks. The answer to the last one is lost while the token runs down to its last minute.
    const h = harness({ server: { failPatch: (n) => (n === 2 ? 0 : null), acceptedDespiteFailure: () => true } });
    const original = h.deps.request!;
    h.deps.request = jest.fn(async (...args: Parameters<DirectUploadDeps['request']>) => {
      const answer = await original(...args);
      if (args[0] === 'PATCH' && answer.status === 0) h.advance(7200_000 - 60_000);
      return answer;
    });
    const asset = await uploadAssetDirect(file(8 * MB), { deps: h.deps });
    expect(asset.id).toBe('asset-new');
    expect(h.calls.filter((c) => c.startsWith('PATCH'))).toHaveLength(2);
    expect(completes(h).map(([, body]) => body.unconfirmed)).toEqual([true]);
    expect(presigns(h)).toBe(1);
  });

  it('resumable: the last chunk is told that the file is there — registered', async () => {
    const h = harness({ server: { acceptedDespiteFailure: () => true, failPatch: (n) => (n === 2 ? 0 : null) } });
    const original = h.deps.request!;
    h.deps.request = jest.fn(async (...args: Parameters<DirectUploadDeps['request']>) => {
      const answer = await original(...args);
      return args[0] === 'PATCH' && answer.status === 0 ? STORED_TUS : answer;
    });
    const asset = await uploadAssetDirect(file(8 * MB), { deps: h.deps });
    expect(asset.id).toBe('asset-new');
    expect(h.server.heads).toBe(0);
    expect(completes(h).map(([, body]) => body.unconfirmed)).toEqual([true]);
  });
});

describe('the honest size limit (2026-10-05) — the page says what the server takes', () => {
  /** A file-shaped stand-in: allocating 700 MB in a test is not the point. */
  const bigVideo = (bytes: number) => ({ size: bytes, type: 'video/mp4', name: 'gym-4k.mp4' }) as unknown as File;
  /** Cut from AssetsController.assertUploadIntent: the outer-cap 413 for a 700 MB video, bucket at 500 MB. */
  const PRESIGN_413 = { code: 'ASSET_FILE_TOO_LARGE', message: 'File is too large. Max size is 500 MB.', maxFileSize: 524288000 };

  it('before any server answer: video SHOWS 500 MB (what storage takes), the rest 500 MB', () => {
    expect(videoUploadLimitBytes()).toBe(500 * MB);
    expect(maxUploadBytesFor({ type: 'video/mp4' })).toBe(500 * MB);
    expect(maxUploadBytesFor({ name: 'clip.webm' })).toBe(500 * MB);
    expect(maxUploadBytesFor({ type: 'image/png' })).toBe(500 * MB);
    expect(formatUploadCap(maxUploadBytesFor({ type: 'video/mp4' }))).toBe('500 MB');
    expect(formatUploadCap(2 ** 31 - 1)).toBe('2 GB');
  });

  it('…but nothing under the 2 GB code ceiling is turned away locally until the server has stated its limit', () => {
    expect(refuseBeforeUploadAboveBytes({ type: 'video/mp4' })).toBe(DIRECT_VIDEO_CEILING_BYTES);
    expect(refuseBeforeUploadAboveBytes({ type: 'image/jpeg' })).toBe(500 * MB);
  });

  it('a MOV / MKV / AVCHD clip is a VIDEO for its limit even with no type, by the shared table (2026-10-05)', () => {
    // A .mkv / .mts often arrives with no type, or a wrong one (model/vnd.mts).
    for (const f of [
      { name: 'IMG_0001.MOV', type: 'video/quicktime' },
      { name: 'match.mkv', type: '' },
      { name: '00012.MTS', type: 'model/vnd.mts' },
      { name: 'talk.wmv', type: '' },
    ]) {
      expect(refuseBeforeUploadAboveBytes(f)).toBe(DIRECT_VIDEO_CEILING_BYTES);
      expect(maxUploadBytesFor(f)).toBe(500 * MB);
    }
    // NEGATIVE CONTROL: a HEIC photo is a picture, with the picture limit.
    expect(refuseBeforeUploadAboveBytes({ name: 'IMG_0002.HEIC', type: '' })).toBe(500 * MB);
  });

  it('a 700 MB video is refused by presign BEFORE a byte moves, with the server\'s words — and the page learns the limit', async () => {
    const h = harness();
    h.postJson.mockImplementationOnce(async () => {
      const e = new Error(PRESIGN_413.message) as Error & { status?: number; code?: string; body?: unknown };
      e.status = 413;
      e.code = PRESIGN_413.code;
      e.body = PRESIGN_413;
      throw e;
    });
    const err = await uploadAssetDirect(bigVideo(700_000_000), { deps: h.deps }).catch((e) => e);
    expect(err).toBeInstanceOf(DirectUploadError);
    expect(err.code).toBe('too-large');
    expect(err.message).toBe('File is too large. Max size is 500 MB.');
    expect(h.request).not.toHaveBeenCalled(); // no PUT, no TUS: not a byte sent
    // The next file over it is refused locally, and the hint says 500 MB.
    expect(refuseBeforeUploadAboveBytes({ type: 'video/mp4' })).toBe(524288000);
    expect(videoUploadLimitBytes()).toBe(524288000);
  });

  it('the day the storage limit is raised, the page follows the server instead of refusing what it would take', async () => {
    const h = harness();
    h.postJson.mockImplementationOnce((async (_p: string, body: any) => ({
      uploadUrl: 'x', signedUrl: 'x', token: 't', storagePath: PATH, fileUrl: 'u', mimeType: body.contentType,
      maxFileSize: DIRECT_VIDEO_CEILING_BYTES, resumable: null, renewTicket: 'r',
    })) as any);
    await uploadAssetDirect(file(1 * MB), { deps: h.deps });
    expect(videoUploadLimitBytes()).toBe(DIRECT_VIDEO_CEILING_BYTES);
    expect(formatUploadCap(maxUploadBytesFor({ type: 'video/mp4' }))).toBe('2 GB');
  });

  it('noteServerUploadLimit learns only a video\'s limit, and only a real number', () => {
    noteServerUploadLimit('image/jpeg', 25 * MB);
    noteServerUploadLimit('video/mp4', 'lots');
    noteServerUploadLimit('video/mp4', -1);
    expect(videoUploadLimitBytes()).toBe(DEFAULT_DIRECT_VIDEO_BYTES);
    noteServerUploadLimit('video/mp4', 10 * 1024 ** 3);
    expect(videoUploadLimitBytes()).toBe(DIRECT_VIDEO_CEILING_BYTES); // never above the code ceiling
  });

  it('a 0-byte file is "empty" before any network call', async () => {
    const h = harness();
    const err = await uploadAssetDirect(file(0), { deps: h.deps }).catch((e) => e);
    expect(err).toBeInstanceOf(DirectUploadError);
    expect(err.code).toBe('empty');
    expect(h.postJson).not.toHaveBeenCalled();
  });
});

describe('helpers', () => {
  it('jwtExpiryMs reads exp without verifying; garbage is null', () => {
    expect(jwtExpiryMs(jwt(1234))).toBe(1_234_000);
    expect(jwtExpiryMs('nope')).toBeNull();
    expect(jwtExpiryMs(undefined)).toBeNull();
  });
  it('tusMetadata base64-encodes UTF-8 values', () => {
    expect(tusMetadata({ objectName: 'a/b.mp4', name: 'é' })).toBe(`objectName ${btoa('a/b.mp4')},name ${btoa('\xc3\xa9')}`);
  });
});

describe('uploadAssetDirect and unsaved work', () => {
  it('counts as unsaved work while a transfer is in flight, and not once it settles', async () => {
    const answers: Array<{ resolve: (v: unknown) => void; reject: (e: unknown) => void }> = [];
    const postJson = <T,>() => new Promise<T>((resolve, reject) => { answers.push({ resolve: resolve as (v: unknown) => void, reject }); });
    expect(hasUnsavedWork()).toBe(false);
    const first = uploadAssetDirect(file(1024, 'image/png', 'a.png'), { deps: { postJson } });
    const second = uploadAssetDirect(file(1024, 'image/png', 'b.png'), { deps: { postJson } });
    await Promise.resolve();
    expect(hasUnsavedWork()).toBe(true);
    answers[0].reject(new Error('offline'));
    await expect(first).rejects.toBeDefined();
    expect(hasUnsavedWork()).toBe(true); // the other one is still going
    answers[1].reject(new Error('offline'));
    await expect(second).rejects.toBeDefined();
    expect(hasUnsavedWork()).toBe(false);
  });
});
