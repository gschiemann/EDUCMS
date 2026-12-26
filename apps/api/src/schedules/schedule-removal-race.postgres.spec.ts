/**
 * Two rules taken off one screen at the same moment, against a REAL PostgreSQL.
 * Runs only with an explicitly supplied local scratch database:
 * `TEMPLATE_COPY_TEST_DATABASE_URL=postgresql://…@127.0.0.1:…/db`.
 *
 * Each removal looked whether something else still covers the screen, saw the
 * other one's rule still on, and nobody brought the older playlist back: the
 * screen was dark (review of 2026-12-26, finding 19). Every door that takes a
 * rule off now waits for the screen first and then reads again.
 */
import { randomUUID } from 'crypto';
import { AppRole, PrismaClient } from '@cms/database';
import { AssetsController } from '../assets/assets.controller';
import { lockScheduleTargets } from './schedule-displacement';
import { SchedulesController } from './schedules.controller';

const url = process.env.TEMPLATE_COPY_TEST_DATABASE_URL;
if (url && !['localhost', '127.0.0.1'].includes(new URL(url).hostname))
  throw new Error('The removal-race tests require an isolated local scratch database.');
const suite = url ? describe : describe.skip;
const ROUNDS = 25;

suite('two rules taken off a screen at once — real Postgres', () => {
  let db: PrismaClient;
  let schedules: SchedulesController;
  let assets: AssetsController;
  let tenantId: string;
  let req: any;
  let screenId: string;

  beforeAll(() => {
    db = new PrismaClient({ datasources: { db: { url } } });
  });
  afterAll(async () => {
    await db.$disconnect();
  });
  beforeEach(async () => {
    const prisma: any = { client: db };
    const redis: any = { publish: jest.fn().mockResolvedValue(undefined) };
    const signer: any = { signMessage: () => 'signed' };
    schedules = new SchedulesController(prisma, redis, signer, { notify: jest.fn().mockResolvedValue({}) } as any);
    assets = new AssetsController(
      prisma, { extractPath: () => null, delete: jest.fn() } as any, {} as any, {} as any, {} as any,
      { kickOff: () => {} } as any, undefined, undefined, redis, signer,
    );
    tenantId = randomUUID();
    await db.tenant.create({ data: { id: tenantId, name: 'Diner', slug: `diner-${tenantId}` } });
    const id = randomUUID();
    await db.user.create({ data: { id, tenantId, email: `${id}@example.test`, passwordHash: 'x', role: AppRole.SCHOOL_ADMIN } });
    req = { user: { id, userId: id, tenantId, role: AppRole.SCHOOL_ADMIN } };
  });

  /** A screen with breakfast and lunch on, and the loop they replaced switched off. */
  const screenWithTwo = async () => {
    screenId = (await db.screen.create({ data: { tenantId, name: 'Counter', deviceFingerprint: randomUUID() } })).id;
    const rule = async (name: string, isActive: boolean, hoursAgo: number, hours: Record<string, string> = {}) => {
      const file = await db.asset.create({
        data: { tenantId, uploadedByUserId: req.user.id, fileUrl: `https://files.example.test/${randomUUID()}.jpg`, mimeType: 'image/jpeg', status: 'PUBLISHED' },
      });
      const playlist = await db.playlist.create({
        data: { tenantId, name, items: { create: [{ assetId: file.id, durationMs: 8000, sequenceOrder: 0 }] } },
      });
      const made = await db.schedule.create({
        data: { tenantId, playlistId: playlist.id, screenId, isActive, startTime: new Date(Date.now() - hoursAgo * 3_600_000), ...hours },
      });
      return { id: made.id, fileId: file.id };
    };
    return {
      loop: await rule('loop', false, 72),
      breakfast: await rule('breakfast', true, 48, { timeStart: '06:00', timeEnd: '10:00' }),
      lunch: await rule('lunch', true, 24, { timeStart: '11:00', timeEnd: '14:00' }),
    };
  };
  const on = () => db.schedule.count({ where: { tenantId, screenId, isActive: true } });

  type Two = Awaited<ReturnType<typeof screenWithTwo>>;
  const doors: Array<[string, (two: Two) => Array<Promise<unknown>>]> = [
    ['deleted and deleted', (two) => [schedules.remove(req, two.breakfast.id), schedules.remove(req, two.lunch.id)]],
    ['switched off and switched off', (two) => [schedules.toggle(req, two.breakfast.id), schedules.toggle(req, two.lunch.id)]],
    ['switched off by PUT and deleted', (two) => [
      schedules.update(req, two.breakfast.id, { isActive: false } as any), schedules.remove(req, two.lunch.id),
    ]],
    ['its only file deleted, and deleted', (two) => [assets.remove(req, two.breakfast.fileId, 'in-use'), schedules.remove(req, two.lunch.id)]],
    ['the only files of both deleted', (two) => [
      assets.remove(req, two.breakfast.fileId, 'in-use'), assets.remove(req, two.lunch.fileId, 'in-use'),
    ]],
  ];

  it.each(doors)('%s: the screen is never dark afterwards', async (_how, act) => {
    let dark = 0;
    for (let i = 0; i < ROUNDS; i++) {
      const answers = await Promise.allSettled(act(await screenWithTwo()));
      expect(answers.map((a) => (a.status === 'rejected' ? String(a.reason) : 'ok'))).toEqual(['ok', 'ok']);
      if (!(await on())) dark++;
    }
    expect(dark).toBe(0);
  }, 60_000);

  it('the same rule deleted twice: once done, once "not found", and the loop is back once', async () => {
    for (let i = 0; i < 10; i++) {
      const two = await screenWithTwo();
      await schedules.remove(req, two.breakfast.id);
      const answers = await Promise.allSettled([schedules.remove(req, two.lunch.id), schedules.remove(req, two.lunch.id)]);
      expect(answers.map((a) => a.status).sort()).toEqual(['fulfilled', 'rejected']);
      const refused: any = answers.find((a) => a.status === 'rejected');
      expect(refused.reason).toMatchObject({ status: 404, response: { code: 'SCHEDULE_NOT_FOUND' } });
      expect(await db.auditLog.count({ where: { tenantId, action: 'SCHEDULE_AUTO_REACTIVATED', targetId: two.loop.id } })).toBe(1);
    }
  });

  it('a screen somebody else is changing for long: nothing changes, and the answer says to try again', async () => {
    const two = await screenWithTwo();
    await db.$transaction(async (tx) => {
      await lockScheduleTargets(tx, { tenantId, screenId });
      await expect(schedules.remove(req, two.lunch.id)).rejects.toMatchObject({ status: 503, response: { code: 'SCHEDULE_TARGET_BUSY' } });
    }, { timeout: 15_000 });
    expect(await on()).toBe(2);
  }, 30_000);
});
