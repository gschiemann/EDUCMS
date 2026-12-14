/**
 * What the answer to POST /templates says about a copy, against a REAL
 * PostgreSQL database.
 *
 * The editor's "Save as copy" retries one operation with one idempotency key,
 * and a repeated create answers with the copy AS IT IS NOW
 * (copy-idempotency.ts). A defect found in review: a retry could write over
 * work another editor had saved into that copy since, because nothing in the
 * retry told "the copy as this operation made it" from "the copy after someone
 * else's save". The editor now writes over the copy only on a revision the
 * server gave the operation in answer to its own write
 * (apps/web/src/lib/copy-operation.ts). For the answer to a REPEATED create it
 * relies on one fact, proven here: a template nobody has written since it was
 * made answers `updatedAt === createdAt`, and every design write since moves
 * `updatedAt` strictly past it.
 *
 * It also pins what that fact does NOT cover: adding a page does not move the
 * revision, so the editor compares the copy's pages separately.
 *
 * Only runs against an explicitly supplied LOCAL scratch database:
 *   TEMPLATE_COPY_TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:5432/scratch \
 *     pnpm --filter api exec jest src/templates/template-copy-revision.postgres
 * (schema loaded with `prisma db push`). Skipped everywhere else, CI included.
 */
import { randomUUID } from 'crypto';
import { Test, TestingModule } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { PrismaClient, AppRole } from '@cms/database';
import { TemplatesController } from './templates.controller';
import { PrismaService } from '../prisma/prisma.service';
import { AiService } from '../ai/ai.service';
import { BrandingScraperService } from '../branding/branding-scraper.service';
import { SupabaseStorageService } from '../storage/supabase-storage.service';
import { RedisService } from '../realtime/redis.service';

const url = process.env.TEMPLATE_COPY_TEST_DATABASE_URL;
if (url && !['localhost', '127.0.0.1'].includes(new URL(url).hostname))
  throw new Error(
    'Template copy tests require an isolated local scratch database.',
  );
const suite = url ? describe : describe.skip;

/** As the browser receives it: the JSON answer, dates as ISO strings. */
const overHttp = (answer: unknown): any => JSON.parse(JSON.stringify(answer));
const ms = (iso: string) => Date.parse(iso);
const sleep = (n: number) => new Promise((r) => setTimeout(r, n));

suite('template copy revision — real Postgres', () => {
  let db: PrismaClient;
  let ctrl: TemplatesController;
  let tenantId: string;
  let userId: string;
  const req = () => ({
    user: { id: userId, tenantId, role: AppRole.SCHOOL_ADMIN },
  });

  beforeAll(async () => {
    db = new PrismaClient({ datasources: { db: { url } } });
    const module: TestingModule = await Test.createTestingModule({
      controllers: [TemplatesController],
      providers: [
        { provide: PrismaService, useValue: { client: db } },
        { provide: AiService, useValue: {} },
        { provide: BrandingScraperService, useValue: {} },
        { provide: SupabaseStorageService, useValue: {} },
        {
          provide: JwtService,
          useValue: { sign: jest.fn(), verifyAsync: jest.fn() },
        },
        {
          provide: RedisService,
          useValue: { sismember: jest.fn().mockResolvedValue(false) },
        },
      ],
    }).compile();
    ctrl = module.get(TemplatesController);
  });

  afterAll(async () => {
    await db?.$disconnect();
  });

  beforeEach(async () => {
    tenantId = randomUUID();
    userId = randomUUID();
    await db.tenant.create({
      data: { id: tenantId, name: `Rev test ${tenantId}`, slug: `rev-${tenantId}` },
    });
    await db.user.create({
      data: {
        id: userId,
        tenantId,
        email: `${userId}@example.test`,
        passwordHash: 'scratch-only-placeholder',
        role: AppRole.SCHOOL_ADMIN,
      },
    });
  });

  const clock = (x: number) => ({
    name: 'Clock',
    widgetType: 'CLOCK',
    x,
    y: 20,
    width: 20,
    height: 20,
    zIndex: 1,
    sortOrder: 0,
    defaultConfig: {},
  });
  const createBody = (key?: string) => ({
    name: 'Lobby copy',
    screenWidth: 1920,
    screenHeight: 1080,
    zones: [clock(10)],
    ...(key ? { idempotencyKey: key } : {}),
  });
  const create = async (key?: string) =>
    overHttp(await ctrl.create(req(), createBody(key) as any));
  const saveDocument = async (id: string, x: number, expectedUpdatedAt?: string) =>
    overHttp(
      await ctrl.saveDocument(req(), id, {
        name: 'Lobby copy',
        screenWidth: 1920,
        screenHeight: 1080,
        zones: [clock(x)],
        ...(expectedUpdatedAt ? { expectedUpdatedAt } : {}),
      } as any),
    );

  it('a fresh create answers updatedAt === createdAt, with or without a key, and both are in the answer', async () => {
    for (const key of [randomUUID(), undefined]) {
      const made = await create(key);
      expect(typeof made.createdAt).toBe('string');
      expect(typeof made.updatedAt).toBe('string');
      expect(ms(made.updatedAt)).toBe(ms(made.createdAt));
    }
  });

  it('a repeated create of a copy nobody has written since still answers updatedAt === createdAt, the same revision as the first answer', async () => {
    const key = randomUUID();
    const first = await create(key);
    await sleep(15); // a later clock must not leak into the answer
    const again = await create(key);
    expect(again.id).toBe(first.id);
    expect(ms(again.updatedAt)).toBe(ms(again.createdAt));
    expect(ms(again.updatedAt)).toBe(ms(first.updatedAt));
  });

  it('after a design write by anyone, a repeated create answers updatedAt > createdAt — and a write guarded on the create revision is refused', async () => {
    const key = randomUUID();
    const first = await create(key);
    // "The second tab": opens the copy and saves it, guarded, at 18 %.
    const theirs = await saveDocument(first.id, 18, first.updatedAt);
    expect(ms(theirs.updatedAt)).toBeGreaterThan(ms(first.createdAt));

    const again = await create(key);
    expect(again.id).toBe(first.id);
    expect(ms(again.updatedAt)).toBeGreaterThan(ms(again.createdAt));
    expect(again.zones[0].x).toBe(18); // the answer is the copy as it is now

    // The first tab, still holding the create revision, is refused…
    await expect(saveDocument(first.id, 10, first.updatedAt)).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'TEMPLATE_STALE' }),
    });
    const row = await db.template.findUnique({
      where: { id: first.id },
      include: { zones: true },
    });
    expect(row!.zones[0].x).toBe(18);
  });

  it('every kind of design write moves updatedAt off createdAt: settings, legacy layout, document', async () => {
    const a = await create();
    const settings = overHttp(await ctrl.update(req(), a.id, { name: 'Renamed' } as any));
    expect(ms(settings.updatedAt)).toBeGreaterThan(ms(settings.createdAt));

    const b = await create();
    const layout = overHttp(
      await ctrl.replaceZones(req(), b.id, { zones: [clock(30)] } as any),
    );
    expect(ms(layout.updatedAt)).toBeGreaterThan(ms(layout.createdAt));

    const c = await create();
    const doc = await saveDocument(c.id, 40);
    expect(ms(doc.updatedAt)).toBeGreaterThan(ms(doc.createdAt));
  });

  it('the answer to a design write is the revision the next guarded write must name: a chain of guarded writes succeeds, a skipped link is refused', async () => {
    const made = await create(randomUUID());
    const w1 = await saveDocument(made.id, 11, made.updatedAt);
    const w2 = await saveDocument(made.id, 12, w1.updatedAt);
    expect(ms(w2.updatedAt)).toBeGreaterThan(ms(w1.updatedAt));
    await expect(saveDocument(made.id, 13, w1.updatedAt)).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'TEMPLATE_STALE' }),
    });
  });

  it('what the revision does not cover: adding or renaming a page leaves updatedAt === createdAt', async () => {
    const made = await create(randomUUID());
    const page: any = await ctrl.createScene(req(), made.id, { name: 'Menu' } as any);
    await ctrl.updateScene(req(), made.id, page.id, { name: 'Menu 2' } as any);
    const again = overHttp(await ctrl.get(req(), made.id));
    expect(ms(again.updatedAt)).toBe(ms(again.createdAt));
    expect(again.scenes.map((s: any) => s.name)).toEqual(['Menu 2']);
  });
});
