/**
 * THE UPLOAD PLACES, OVER REAL HTTP (2026-12-25).
 *
 * `POST /assets/upload` and `POST /assets/emergency-upload` hold the whole file
 * in this process's memory, so only a few run at once (upload-slots.ts). What is
 * proved here, on the REAL AssetsController with its real interceptors and file
 * parser, over sockets whose bodies stall half way:
 *
 *   1. one too many is answered 503 + Retry-After while its own body has not
 *      arrived, and nothing of it is stored;
 *   2. a library upload never takes a place from alert media;
 *   3. a place comes back when an upload finishes, is refused, fails, is
 *      abandoned by its client, or goes silent;
 *   4. one person sending file after file is never refused.
 */
import 'reflect-metadata';
import * as http from 'http';
import type { AddressInfo } from 'net';
import {
  Controller,
  Post,
  UploadedFile,
  UseInterceptors,
  type ExecutionContext,
  type INestApplication,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { memoryStorage } from 'multer';

jest.mock('@sentry/nestjs', () => ({
  withScope: jest.fn(),
  captureException: jest.fn(),
}));
// eslint-disable-next-line @typescript-eslint/no-require-imports
const sentry = require('@sentry/nestjs') as { withScope: jest.Mock };

import { AiAltTextService } from '../ai/ai-alt-text.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RbacGuard } from '../auth/rbac.guard';
import { AllExceptionsFilter } from '../common/all-exceptions.filter';
import { EmailService } from '../email/email.service';
import { PrismaService } from '../prisma/prisma.service';
import { MediaOptimizationService } from '../storage/media-optimization.service';
import { SupabaseStorageService } from '../storage/supabase-storage.service';
import { VideoPosterService } from '../storage/video-poster.service';
import { AssetsController } from './assets.controller';
import {
  UPLOAD_LEASE_MS,
  UploadSlotInterceptor,
  UploadSlots,
  uploadSlots,
  type UploadLease,
} from './upload-slots';

const MB = 1024 * 1024;
const LIBRARY = '/api/v1/assets/upload';
const ALERT = '/api/v1/assets/emergency-upload';
const BOUNDARY = 'upload-slots-spec';

/** Held open by a test to keep a save running; answers at once otherwise. */
let saving: Promise<void> = Promise.resolve();
const stored: string[] = [];
const storage = {
  toSafeBuffer: (b: Buffer) => b,
  upload: jest.fn(async (p: string) => {
    await saving;
    stored.push(p);
    return `https://files.test/${p}`;
  }),
};

/** How long the sign-in check takes; a test makes it slow to leave during it. */
let signInMs = 0;
let app: INestApplication;
let port: number;

/** The signed-in person comes from two headers, in place of a real session. */
const session = {
  canActivate: async (ctx: ExecutionContext) => {
    const req = ctx.switchToHttp().getRequest<any>();
    if (signInMs) await new Promise((r) => setTimeout(r, signInMs));
    const who = String(req.headers['x-test-user']);
    req.user = who.startsWith('key-')
      ? { id: null, kind: 'api-key', apiKeyId: who, role: 'SCHOOL_ADMIN' }
      : { id: who, role: req.headers['x-test-role'] ?? 'CONTRIBUTOR' };
    req.user.tenantId = 'tenant-1';
    return true;
  },
};

/** One stand-in route with a short silence limit; the real one is a minute. */
const quickSlots = new UploadSlots();
@Controller('quick')
class QuickController {
  @Post()
  @UseInterceptors(
    new UploadSlotInterceptor(() => 'library', quickSlots, 400),
    FileInterceptor('file', { storage: memoryStorage() }),
  )
  save(@UploadedFile() file: Express.Multer.File) {
    return { size: file.size };
  }
}

beforeAll(async () => {
  const asset = {
    create: jest.fn(({ data }: any) => Promise.resolve({ id: 'a-1', ...data })),
  };
  const moduleRef = await Test.createTestingModule({
    controllers: [AssetsController, QuickController],
    providers: [
      {
        provide: PrismaService,
        useValue: {
          client: { asset, auditLog: { create: () => Promise.resolve({}) } },
        },
      },
      { provide: SupabaseStorageService, useValue: storage },
      { provide: EmailService, useValue: {} },
      {
        provide: MediaOptimizationService,
        useValue: { isUploadOptimizableImage: () => false },
      },
      {
        provide: AiAltTextService,
        useValue: { generateImageAltText: () => Promise.resolve(null) },
      },
      { provide: VideoPosterService, useValue: { kickOff: () => undefined } },
    ],
  })
    .overrideGuard(JwtAuthGuard)
    .useValue(session)
    .overrideGuard(RbacGuard)
    .useValue({ canActivate: () => true })
    .compile();
  app = moduleRef.createNestApplication({ logger: false });
  app.useGlobalFilters(new AllExceptionsFilter());
  await app.listen(0, '127.0.0.1');
  port = (app.getHttpServer().address() as AddressInfo).port;
});

afterAll(() => app.close());

const open = new Set<http.ClientRequest>();
beforeEach(() => {
  saving = Promise.resolve();
  signInMs = 0;
  stored.length = 0;
  storage.upload.mockClear();
  sentry.withScope.mockClear();
});
afterEach(async () => {
  for (const r of open) r.destroy();
  open.clear();
  delete process.env.UPLOAD_SLOTS_DISABLED;
  await until(() => uploadSlots.active('library') === 0);
  await until(() => uploadSlots.active('alert') === 0);
});

async function until(cond: () => boolean, ms = 3000): Promise<void> {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error('timed out waiting');
    await new Promise((r) => setTimeout(r, 5));
  }
}

interface Answer {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: any;
}

interface Upload {
  /** The server's answer; `null` if the connection ended without one. */
  answer: Promise<Answer | null>;
  finish: () => void;
  leave: () => void;
  write: (bytes: string) => void;
}

/**
 * Start an upload and stop half way through its body. `declaredBytes` is the
 * Content-Length it claims, so a test can stand for a big file without sending
 * one; `finish()` is for the ones that claim exactly what they send.
 */
function start(
  path: string,
  who: string,
  opts: { role?: string; declaredBytes?: number; svg?: boolean } = {},
): Upload {
  const head =
    `--${BOUNDARY}\r\nContent-Disposition: form-data; name="file"; ` +
    `filename="${opts.svg ? 'logo.svg' : 'clip.mp4'}"\r\n` +
    `Content-Type: ${opts.svg ? 'image/svg+xml' : 'video/mp4'}\r\n\r\nfirst half `;
  const tail = `second half\r\n--${BOUNDARY}--\r\n`;
  const req = http.request({
    port,
    host: '127.0.0.1',
    method: 'POST',
    path,
    agent: false,
    headers: {
      'content-type': `multipart/form-data; boundary=${BOUNDARY}`,
      'content-length': opts.declaredBytes ?? head.length + tail.length,
      'x-test-user': who,
      ...(opts.role ? { 'x-test-role': opts.role } : {}),
    },
  });
  open.add(req);
  const answer = new Promise<Answer | null>((resolve) => {
    req.on('error', () => resolve(null));
    req.on('response', (res) => {
      let text = '';
      res.on('data', (d) => (text += d));
      res.on('end', () =>
        resolve({
          status: res.statusCode ?? 0,
          headers: res.headers,
          body: JSON.parse(text),
        }),
      );
    });
  });
  req.write(head);
  return {
    answer,
    finish: () => req.end(tail),
    leave: () => req.destroy(),
    write: (bytes) => req.write(bytes),
  };
}

const send = (
  path: string,
  who: string,
  opts?: Parameters<typeof start>[2],
) => {
  const u = start(path, who, opts);
  u.finish();
  return u.answer;
};

/** Start one and wait until it holds its place. */
async function startAndHold(
  path: string,
  who: string,
  opts?: Parameters<typeof start>[2],
): Promise<Upload> {
  const lane =
    path === ALERT || path.includes('for=alert') ? 'alert' : 'library';
  const before = uploadSlots.active(lane);
  const u = start(path, who, opts);
  await until(() => uploadSlots.active(lane) === before + 1);
  return u;
}

describe('one too many', () => {
  it('a third library upload is answered 503 before its body has arrived, and nothing of it is stored', async () => {
    const a = await startAndHold(LIBRARY, 'ana');
    const b = await startAndHold(LIBRARY, 'ben');

    // `start` never sends the rest: the answer comes while the body is stalled.
    const c = await start(LIBRARY, 'cho').answer;
    expect(c).toMatchObject({
      status: 503,
      body: {
        error: true,
        code: 'UPLOAD_BUSY',
        message:
          'Other files are being saved right now. Wait a few seconds and try again.',
      },
    });
    expect(c?.headers['retry-after']).toBe('10');
    expect(storage.upload).not.toHaveBeenCalled();
    // A limit doing its job is not an error report.
    expect(sentry.withScope).not.toHaveBeenCalled();

    a.finish();
    expect((await a.answer)?.status).toBe(201);
    expect((await send(LIBRARY, 'cho'))?.status).toBe(201);
    b.finish();
    expect((await b.answer)?.status).toBe(201);
    expect(stored).toHaveLength(3);
  });

  it('a second upload by the same person is refused in words that say why', async () => {
    await startAndHold(LIBRARY, 'ana');
    const second = await start(LIBRARY, 'ana').answer;
    expect(second?.status).toBe(503);
    expect(second?.body).toMatchObject({
      code: 'UPLOAD_BUSY',
      message:
        'Your other file is still uploading. Try this one again when it has finished.',
    });
  });

  it('an API key counts as one person, apart from every signed-in one', async () => {
    await startAndHold(LIBRARY, 'key-1');
    expect((await start(LIBRARY, 'key-1').answer)?.status).toBe(503);
    expect((await send(LIBRARY, 'ana'))?.status).toBe(201);
  });

  it('two at once only while they are 500 MB together; one of 500 MB always gets in', async () => {
    const big = await startAndHold(LIBRARY, 'ana', { declaredBytes: 500 * MB });
    expect(
      (await start(LIBRARY, 'ben', { declaredBytes: MB }).answer)?.status,
    ).toBe(503);
    big.leave();
    await until(() => uploadSlots.active('library') === 0);

    await startAndHold(LIBRARY, 'ana', { declaredBytes: 400 * MB });
    expect(
      (await start(LIBRARY, 'ben', { declaredBytes: 200 * MB }).answer)?.status,
    ).toBe(503);
    await startAndHold(LIBRARY, 'ben', { declaredBytes: 60 * MB });
  });

  it('UPLOAD_SLOTS_DISABLED=1 takes the limit away', async () => {
    process.env.UPLOAD_SLOTS_DISABLED = '1';
    const uploads = ['ana', 'ana', 'ana', 'ben'].map((who) =>
      start(LIBRARY, who),
    );
    for (const u of uploads) u.finish();
    for (const u of uploads) expect((await u.answer)?.status).toBe(201);
  });
});

describe('alert media has places of its own', () => {
  it('is saved while the library is full, on both routes that take it', async () => {
    await startAndHold(LIBRARY, 'ana', { declaredBytes: 250 * MB });
    await startAndHold(LIBRARY, 'ben', { declaredBytes: 250 * MB });

    const admin = { role: 'SCHOOL_ADMIN' };
    expect((await send(ALERT, 'dee', admin))?.status).toBe(201);
    expect((await send(`${LIBRARY}?for=alert`, 'dee', admin))?.status).toBe(
      201,
    );
    // …and the same person's library upload does not hold it up either.
    expect((await send(ALERT, 'ana', admin))?.status).toBe(201);
  });

  it('two people save alert media at once; the third is told to try again', async () => {
    const admin = { role: 'DISTRICT_ADMIN' };
    await startAndHold(ALERT, 'dee', admin);
    await startAndHold(`${LIBRARY}?for=alert`, 'eli', admin);
    const third = await start(ALERT, 'fay', admin).answer;
    expect(third).toMatchObject({
      status: 503,
      body: { code: 'UPLOAD_BUSY' },
    });
    expect(third?.headers['retry-after']).toBe('10');
    // Full alert places leave the library's alone.
    expect((await send(LIBRARY, 'ana'))?.status).toBe(201);
  });

  it.each([
    ['a contributor', 'cho', 'CONTRIBUTOR'],
    ['an API key', 'key-1', undefined],
  ])(
    '?for=alert from %s counts as a library upload',
    async (_name, who, role) => {
      await startAndHold(LIBRARY, 'ana');
      await startAndHold(LIBRARY, 'ben');
      const res = await start(`${LIBRARY}?for=alert`, who, { role }).answer;
      expect(res?.status).toBe(503);
      expect(uploadSlots.active('alert')).toBe(0);
    },
  );
});

describe('a place comes back', () => {
  it('one person sending twenty files one after another is never refused', async () => {
    for (let i = 0; i < 20; i++) {
      expect((await send(LIBRARY, 'ana'))?.status).toBe(201);
    }
    expect(stored).toHaveLength(20);
  });

  it('when the file is refused', async () => {
    const res = await send(LIBRARY, 'ana', { svg: true });
    expect(res?.status).toBe(400);
    expect(uploadSlots.active('library')).toBe(0);
  });

  it('when storage fails', async () => {
    storage.upload.mockRejectedValueOnce(new Error('storage is down'));
    expect((await send(LIBRARY, 'ana'))?.status).toBe(500);
    expect(uploadSlots.active('library')).toBe(0);
    expect((await send(LIBRARY, 'ana'))?.status).toBe(201);
  });

  it('when the client leaves half way through its body', async () => {
    const a = await startAndHold(LIBRARY, 'ana');
    const b = await startAndHold(ALERT, 'dee', { role: 'SCHOOL_ADMIN' });
    a.leave();
    b.leave();
    await until(() => uploadSlots.active('library') === 0);
    await until(() => uploadSlots.active('alert') === 0);
    expect((await send(LIBRARY, 'ana'))?.status).toBe(201);
    expect((await send(ALERT, 'dee', { role: 'SCHOOL_ADMIN' }))?.status).toBe(
      201,
    );
    // Someone closing a page is not an error report.
    expect(sentry.withScope).not.toHaveBeenCalled();
  });

  it('when the client leaves while its sign-in is being checked', async () => {
    signInMs = 60;
    const a = start(LIBRARY, 'ana');
    await new Promise((r) => setTimeout(r, 20));
    a.leave();
    await new Promise((r) => setTimeout(r, 120));
    expect(uploadSlots.active('library')).toBe(0);
    signInMs = 0;
    expect((await send(LIBRARY, 'ana'))?.status).toBe(201);
  });

  it('only when the save has ended, if the client leaves after its file arrived', async () => {
    let saved: () => void = () => undefined;
    saving = new Promise((r) => (saved = r));
    const a = start(LIBRARY, 'ana');
    a.finish();
    await until(() => storage.upload.mock.calls.length === 1);
    a.leave();
    await new Promise((r) => setTimeout(r, 50));
    // The bytes are still in memory, so the place is still taken.
    expect(uploadSlots.active('library')).toBe(1);
    saved();
    await until(() => uploadSlots.active('library') === 0);
    expect(stored).toHaveLength(1);
  });

  it('when a client goes silent; a slow one that keeps sending is left alone', async () => {
    const silent = start('/quick', 'ana');
    await until(() => quickSlots.active('library') === 1);
    expect(await silent.answer).toBeNull();
    expect(quickSlots.active('library')).toBe(0);

    const slow = start('/quick', 'ana', { declaredBytes: 100_000 });
    await until(() => quickSlots.active('library') === 1);
    const drip = setInterval(() => slow.write('.'), 40);
    await new Promise((r) => setTimeout(r, 1200));
    clearInterval(drip);
    expect(quickSlots.active('library')).toBe(1);
    slow.leave();
    await until(() => quickSlots.active('library') === 0);
  });
});

describe('the text fields beside the file are bounded too', () => {
  const withFields = (fields: [string, string][]) =>
    new Promise<number>((resolve, reject) => {
      const part = (name: string, value: string) =>
        `--${BOUNDARY}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`;
      const body =
        fields.map(([k, v]) => part(k, v)).join('') +
        `--${BOUNDARY}\r\nContent-Disposition: form-data; name="file"; filename="a.mp4"\r\n` +
        `Content-Type: video/mp4\r\n\r\nbytes\r\n--${BOUNDARY}--\r\n`;
      const req = http.request(
        {
          port,
          host: '127.0.0.1',
          method: 'POST',
          path: LIBRARY,
          agent: false,
          headers: {
            'content-type': `multipart/form-data; boundary=${BOUNDARY}`,
            'content-length': Buffer.byteLength(body),
            'x-test-user': 'ana',
          },
        },
        (res) => {
          res.resume();
          resolve(res.statusCode ?? 0);
        },
      );
      req.on('error', reject);
      req.end(body);
    });

  it('takes the few a caller sends, refuses a flood or a huge one', async () => {
    expect(
      await withFields([
        ['folderId', ''],
        ['note', 'x'.repeat(1000)],
      ]),
    ).toBe(201);
    expect(
      await withFields(Array.from({ length: 21 }, (_, i) => [`f${i}`, 'x'])),
    ).toBe(400);
    expect(await withFields([['note', 'x'.repeat(65 * 1024)]])).toBe(400);
    expect(uploadSlots.active('library')).toBe(0);
  });
});

describe('UploadSlots', () => {
  it('takes a place that was never handed back as free after its lease, and a late release frees only its own', () => {
    let now = 1_000;
    const slots = new UploadSlots(undefined, () => now);
    const lost = slots.acquire('library', 'user:ana', 10) as UploadLease;
    expect(slots.acquire('library', 'user:ana', 10)).toBe('person');

    now += UPLOAD_LEASE_MS;
    const next = slots.acquire('library', 'user:ana', 10) as UploadLease;
    expect(typeof next).toBe('object');
    slots.release(lost);
    expect(slots.active('library')).toBe(1);
    slots.release(next);
    slots.release(next);
    expect(slots.active('library')).toBe(0);
  });
});
