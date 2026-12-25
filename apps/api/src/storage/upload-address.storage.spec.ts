/**
 * An upload address takes one file (2026-12-25) — against the REAL storage server.
 *
 * createSignedUploadUrl asks for an address where storage keeps the first whole file.
 * The storage server keeps that rule, not our code, so it is checked on the published
 * server. As in production, the service makes the buckets and the addresses through the
 * installed library. The bytes go up the way apps/web/src/lib/direct-upload.ts sends
 * them: one signed PUT, or 6 MB resumable chunks with the token as `x-signature`. The
 * answers pinned here are the ones it reads (the same words are in its own test,
 * apps/web/src/lib/__tests__/direct-upload.test.ts).
 *
 * Runs in .github/workflows/storage-upload.yml. By hand, against a LOCAL throwaway server
 * (that workflow shows how to start one):
 *   STORAGE_SERVER_TEST_URL=http://127.0.0.1:5000 STORAGE_SERVER_TEST_JWT_SECRET=... \
 *     pnpm --filter api exec jest src/storage/upload-address.storage
 * Skipped everywhere else, the required CI job included.
 */
import { createHmac, randomBytes, randomUUID } from 'crypto';
import * as http from 'http';
import type { AddressInfo } from 'net';
import { createClient } from '@supabase/supabase-js';
import {
  RESUMABLE_CHUNK_BYTES,
  SupabaseStorageService,
  UploadAlreadyStoredError,
} from './supabase-storage.service';

const server = process.env.STORAGE_SERVER_TEST_URL;
if (server && !['localhost', '127.0.0.1'].includes(new URL(server).hostname))
  throw new Error('This check needs a local throwaway storage server.');
const suite = server ? describe : describe.skip;

const MB = 1024 * 1024;
const TUS = { 'Tus-Resumable': '1.0.0' };

interface Answer {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: string;
}

/**
 * One request, answered as a browser sees it: status 0 = the connection failed.
 * With `cutAfter` it drops after that many bytes of the body.
 */
function send(
  method: string,
  to: string,
  headers: Record<string, string>,
  body: Buffer = Buffer.alloc(0),
  cutAfter?: number,
): Promise<Answer> {
  return new Promise((resolve) => {
    const req = http.request(
      to,
      {
        method,
        headers: { ...headers, 'Content-Length': String(body.length) },
      },
      (res) => {
        const parts: Buffer[] = [];
        res.on('data', (d: Buffer) => parts.push(d));
        res.on('end', () =>
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(parts).toString('utf8'),
          }),
        );
      },
    );
    req.on('error', (e) =>
      resolve({ status: 0, headers: {}, body: e.message }),
    );
    if (cutAfter === undefined) req.end(body);
    else req.write(body.subarray(0, cutAfter), () => req.destroy());
  });
}

function serviceKey(secret: string): string {
  const part = (o: object) =>
    Buffer.from(JSON.stringify(o)).toString('base64url');
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const body = `${part({ alg: 'HS256', typ: 'JWT' })}.${part({ role: 'service_role', exp })}`;
  return `${body}.${createHmac('sha256', secret).update(body).digest('base64url')}`;
}

suite('an upload address takes one file — real storage server', () => {
  jest.setTimeout(120_000);

  let gateway: http.Server;
  let storage: SupabaseStorageService;
  const env = {
    url: process.env.SUPABASE_URL,
    key: process.env.SUPABASE_SERVICE_ROLE_KEY,
  };

  beforeAll(async () => {
    // Supabase serves storage under /storage/v1; the server on its own answers at the root.
    gateway = http.createServer((req, res) => {
      const { hostname, port } = new URL(server!);
      const path = (req.url || '').replace(/^\/storage\/v1/, '');
      const on = http.request(
        { hostname, port, method: req.method, path, headers: req.headers },
        (answer) => {
          res.writeHead(answer.statusCode ?? 502, answer.headers);
          answer.pipe(res);
        },
      );
      on.on('error', () => res.destroy());
      req.on('close', () => {
        if (!req.complete) on.destroy(); // a dropped connection drops for storage too
      });
      req.pipe(on);
    });
    await new Promise<void>((r) => gateway.listen(0, '127.0.0.1', () => r()));
    process.env.SUPABASE_URL = `http://127.0.0.1:${(gateway.address() as AddressInfo).port}`;
    process.env.SUPABASE_SERVICE_ROLE_KEY = serviceKey(
      process.env.STORAGE_SERVER_TEST_JWT_SECRET || '',
    );
    storage = new SupabaseStorageService();
    await storage.onModuleInit();
  });

  afterAll(async () => {
    process.env.SUPABASE_URL = env.url;
    process.env.SUPABASE_SERVICE_ROLE_KEY = env.key;
    if (env.url === undefined) delete process.env.SUPABASE_URL;
    if (env.key === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    gateway.closeAllConnections?.();
    await new Promise<void>((r) => gateway.close(() => r()));
  });

  const newPath = (ext: string) => `tenant-1/${randomUUID()}.${ext}`;

  const put = (signedUrl: string, bytes: Buffer, cutAfter?: number) =>
    send(
      'PUT',
      signedUrl,
      {
        'Content-Type': 'image/jpeg',
        'Cache-Control': 'public, max-age=31536000, immutable',
      },
      bytes,
      cutAfter,
    );

  /** Begins a resumable upload; answers its own address. */
  const begin = async (path: string, token: string, length: number) => {
    const meta = {
      bucketName: 'assets',
      objectName: path,
      contentType: 'video/mp4',
      cacheControl: '31536000',
    };
    const endpoint = storage.resumableUploadEndpoint();
    const answer = await send('POST', endpoint, {
      ...TUS,
      'x-signature': token,
      'Upload-Length': String(length),
      'Upload-Metadata': Object.entries(meta)
        .map(([k, v]) => `${k} ${Buffer.from(v).toString('base64')}`)
        .join(','),
    });
    expect(answer.status).toBe(201);
    return new URL(String(answer.headers.location), endpoint).toString();
  };

  const chunk = (
    to: string,
    token: string,
    file: Buffer,
    at: number,
    cutAfter?: number,
  ) =>
    send(
      'PATCH',
      to,
      {
        ...TUS,
        'x-signature': token,
        'Upload-Offset': String(at),
        'Content-Type': 'application/offset+octet-stream',
      },
      file.subarray(at, at + RESUMABLE_CHUNK_BYTES),
      cutAfter,
    );

  /** The rest of the file from `at`, chunk by chunk; answers the last answer. */
  const finish = async (to: string, token: string, file: Buffer, at = 0) => {
    for (;;) {
      const answer = await chunk(to, token, file, at);
      at += RESUMABLE_CHUNK_BYTES;
      if (answer.status !== 204 || at >= file.length) return answer;
    }
  };

  /** How far storage got. It holds the upload for a moment after a dropped connection (423). */
  const offset = async (to: string, token: string) => {
    for (let i = 0; i < 40; i++) {
      const head = await send('HEAD', to, { ...TUS, 'x-signature': token });
      if (head.status === 200) return Number(head.headers['upload-offset']);
      await new Promise((r) => setTimeout(r, 500));
    }
    throw new Error('storage never said how far the upload got');
  };

  const stored = async (path: string) => (await storage.download(path))!;

  it('PUT: the first file is taken; a second one is told that the address has its file, and changes nothing', async () => {
    const path = newPath('jpg');
    const first = randomBytes(64 * 1024);
    const second = randomBytes(2 * 1024);
    const { signedUrl, token } = await storage.createSignedUploadUrl(path);

    expect((await put(signedUrl, first)).status).toBe(200);

    const refused = await put(signedUrl, second);
    expect(refused.status).toBe(400);
    expect(JSON.parse(refused.body)).toMatchObject({
      statusCode: '409',
      message: 'The resource already exists',
    });
    // The same through the installed library; what counts is the address, not the request.
    const { error } = await createClient(
      process.env.SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!,
    )
      .storage.from('assets')
      .uploadToSignedUrl(path, token, second, {
        contentType: 'image/jpeg',
        upsert: true,
      });
    expect(error?.message).toBe('The resource already exists');
    // A whole photo is refused while it is still on its way up, so its sender may hear only
    // a dropped connection. The uploader then asks complete-upload what is stored.
    const photo = await put(signedUrl, randomBytes(6 * MB));
    expect([400, 0]).toContain(photo.status);

    expect((await stored(path)).equals(first)).toBe(true);
    expect(await storage.getObjectInfo(path)).toEqual({
      size: first.length,
      contentType: 'image/jpeg',
    });
  });

  it('asking again for the address of a stored file says that it is stored', async () => {
    const path = newPath('jpg');
    const { signedUrl } = await storage.createSignedUploadUrl(path);
    await put(signedUrl, randomBytes(1024));
    await expect(storage.createSignedUploadUrl(path)).rejects.toBeInstanceOf(
      UploadAlreadyStoredError,
    );
  });

  it('PUT: a connection that drops on the way leaves nothing behind; the next try is taken', async () => {
    const path = newPath('jpg');
    const file = randomBytes(4 * MB);
    const { signedUrl } = await storage.createSignedUploadUrl(path);

    expect((await put(signedUrl, file, 2 * MB)).status).toBe(0);
    expect(await storage.getObjectInfo(path)).toBeNull();

    expect((await put(signedUrl, file)).status).toBe(200);
    expect((await stored(path)).equals(file)).toBe(true);
  });

  it('resumable: the first upload to finish is kept; another one for the address is told so at its end, and changes nothing', async () => {
    const path = newPath('mp4');
    const first = randomBytes(13 * MB);
    const second = randomBytes(13 * MB);
    const { signedUrl, token } = await storage.createSignedUploadUrl(path);

    const one = await begin(path, token, first.length);
    const two = await begin(path, token, second.length); // both begun before either ends
    expect((await finish(one, token, first)).status).toBe(204);

    const refused = await finish(two, token, second);
    expect([refused.status, refused.body]).toEqual([
      409,
      'The resource already exists',
    ]);
    const three = await begin(path, token, second.length); // and one begun afterwards
    expect((await finish(three, token, second)).status).toBe(409);
    expect((await put(signedUrl, randomBytes(1024))).status).toBe(400);

    expect((await stored(path)).equals(first)).toBe(true);
    // What a browser asks when the answer to its last chunk was lost: the file is whole.
    expect(await offset(one, token)).toBe(first.length);
  });

  it('resumable: an upload that was cut goes on from where storage stands, with a renewed token, and finishes', async () => {
    const path = newPath('mp4');
    const file = randomBytes(13 * MB);
    const { token } = await storage.createSignedUploadUrl(path);
    const to = await begin(path, token, file.length);

    expect((await chunk(to, token, file, 0)).status).toBe(204);
    const cut = await chunk(to, token, file, RESUMABLE_CHUNK_BYTES, 2 * MB);
    expect(cut.status).toBe(0);

    const renewed = (await storage.createSignedUploadUrl(path)).token;
    const at = await offset(to, renewed);
    expect(at).toBeGreaterThanOrEqual(RESUMABLE_CHUNK_BYTES);
    expect(at).toBeLessThanOrEqual(RESUMABLE_CHUNK_BYTES + 2 * MB);
    expect((await finish(to, renewed, file, at)).status).toBe(204);
    expect((await stored(path)).equals(file)).toBe(true);
  });

  it('resumable: an upload begun again is not held up by the unfinished one', async () => {
    const path = newPath('mp4');
    const file = randomBytes(7 * MB);
    const { token } = await storage.createSignedUploadUrl(path);

    const left = await begin(path, token, file.length);
    expect((await chunk(left, token, file, 0)).status).toBe(204);

    const again = await begin(path, token, file.length);
    expect((await finish(again, token, file)).status).toBe(204);
    expect((await stored(path)).equals(file)).toBe(true);
  });
});
