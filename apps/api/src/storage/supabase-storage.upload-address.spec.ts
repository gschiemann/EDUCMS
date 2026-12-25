/**
 * SupabaseStorageService.createSignedUploadUrl (2026-12-25): an upload address
 * takes one file. The rule travels inside the token storage signs, so what counts
 * is what the INSTALLED library asks storage for. Driven against a local http
 * stand-in for the sign endpoint; the same rule against the real storage server is
 * upload-address.storage.spec.ts.
 */
import * as http from 'http';
import type { AddressInfo } from 'net';
import {
  SupabaseStorageService,
  UploadAlreadyStoredError,
} from './supabase-storage.service';

const PATH = 'tenant-1/0f6b1c2d-3e4f-4a5b-8c9d-0e1f2a3b4c5d.jpg';

describe('createSignedUploadUrl', () => {
  let server: http.Server;
  let answer: { status: number; body: unknown };
  const seen: Array<{ method: string; url: string; upsert?: string }> = [];
  const env = {
    url: process.env.SUPABASE_URL,
    key: process.env.SUPABASE_SERVICE_ROLE_KEY,
  };

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      seen.push({
        method: req.method || '',
        url: req.url || '',
        upsert: req.headers['x-upsert'] as string | undefined,
      });
      res.statusCode = answer.status;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify(answer.body));
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    process.env.SUPABASE_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-key';
  });

  afterAll(async () => {
    process.env.SUPABASE_URL = env.url;
    process.env.SUPABASE_SERVICE_ROLE_KEY = env.key;
    if (env.url === undefined) delete process.env.SUPABASE_URL;
    if (env.key === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    server.closeAllConnections?.();
    await new Promise<void>((r) => server.close(() => r()));
  });

  beforeEach(() => {
    seen.length = 0;
    answer = {
      status: 200,
      body: { url: `/object/upload/sign/assets/${PATH}?token=tok-1` },
    };
  });

  it('asks storage for an address that takes one file', async () => {
    const signed = await new SupabaseStorageService().createSignedUploadUrl(
      PATH,
    );
    expect(signed).toEqual({
      path: PATH,
      token: 'tok-1',
      signedUrl: `${process.env.SUPABASE_URL}/storage/v1/object/upload/sign/assets/${PATH}?token=tok-1`,
      publicUrl: `${process.env.SUPABASE_URL}/storage/v1/object/public/assets/${PATH}`,
    });
    expect(seen).toEqual([
      {
        method: 'POST',
        url: `/storage/v1/object/upload/sign/assets/${PATH}`,
        upsert: undefined,
      },
    ]);
  });

  it('says so when storage already holds the file of this address', async () => {
    // The storage server's own words for an address that has its file.
    answer = {
      status: 400,
      body: {
        statusCode: '409',
        code: 'KeyAlreadyExists',
        error: 'Duplicate',
        message: 'The resource already exists',
      },
    };
    await expect(
      new SupabaseStorageService().createSignedUploadUrl(PATH),
    ).rejects.toBeInstanceOf(UploadAlreadyStoredError);
  });

  it.each([
    [
      400,
      {
        statusCode: '404',
        error: 'Bucket not found',
        message: 'Bucket not found',
      },
    ],
    [
      500,
      {
        statusCode: '500',
        error: 'Internal',
        message: 'Internal Server Error',
      },
    ],
  ])(
    'any other refusal (%s) stays an ordinary failure',
    async (status, body) => {
      answer = { status, body };
      const failed = await new SupabaseStorageService()
        .createSignedUploadUrl(PATH)
        .catch((e: Error) => e);
      expect(failed).toBeInstanceOf(Error);
      expect(failed).not.toBeInstanceOf(UploadAlreadyStoredError);
      expect((failed as Error).message).toBe(
        `Signed upload URL failed: ${body.message}`,
      );
    },
  );
});
