/**
 * Play, Stop, the per-screen switch and the playlist delete against another
 * door at the same moment. Against a REAL PostgreSQL; runs only with a local
 * scratch database: `TEMPLATE_COPY_TEST_DATABASE_URL=postgresql://…@127.0.0.1:…/db`.
 *
 * WHY (2026-12-26, an outside review). These doors read rules and then wrote,
 * without the per-screen lock that publishing and approving take. Two deletes
 * at once each saw the other's rule still on, both skipped the "never go dark"
 * recovery, and the screen was left with nothing although an older playlist
 * was there to come back.
 */
import { randomUUID } from 'crypto';
import { AppRole, PrismaClient } from '@cms/database';
import { PlaylistsController } from './playlists.controller';
import { SchedulesController } from '../schedules/schedules.controller';
import { lockScheduleTargets } from '../schedules/schedule-displacement';

const url = process.env.TEMPLATE_COPY_TEST_DATABASE_URL;
if (url && !['localhost', '127.0.0.1'].includes(new URL(url).hostname))
  throw new Error('The playlist door tests require an isolated local scratch database.');
const suite = url ? describe : describe.skip;
const ROUNDS = 20;

suite('the playlist doors take the screen lock — real Postgres', () => {
  let db: PrismaClient;
  let playlists: PlaylistsController;
  let schedules: SchedulesController;
  let tenantId: string;
  let admin: any;
  let fileId: string;

  beforeAll(() => {
    db = new PrismaClient({ datasources: { db: { url } } });
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  beforeEach(async () => {
    const prisma: any = { client: db, ensurePlaylistMetadataColumns: async () => undefined };
    const redis: any = { publish: jest.fn() };
    const signer: any = { signMessage: () => 'signed' };
    playlists = new PlaylistsController(prisma, redis, signer, {} as any);
    schedules = new SchedulesController(prisma, redis, signer, { notify: jest.fn().mockResolvedValue({}) } as any);
    tenantId = randomUUID();
    await db.tenant.create({ data: { id: tenantId, name: 'Diner', slug: `diner-${tenantId}` } });
    const id = randomUUID();
    await db.user.create({ data: { id, tenantId, email: `${id}@example.test`, passwordHash: 'x', role: AppRole.SCHOOL_ADMIN } });
    admin = { user: { id, userId: id, tenantId, role: AppRole.SCHOOL_ADMIN } };
    fileId = (await db.asset.create({
      data: { tenantId, uploadedByUserId: id, fileUrl: `https://files.example.test/${randomUUID()}.jpg`, mimeType: 'image/jpeg', originalName: 'menu.jpg', status: 'PUBLISHED' },
    })).id;
  });

  const screen = (name: string) => db.screen.create({ data: { tenantId, name, deviceFingerprint: randomUUID() } });
  const playlist = (name: string) =>
    db.playlist.create({ data: { tenantId, name, items: { create: [{ assetId: fileId, durationMs: 8000, sequenceOrder: 0 }] } } });
  const rule = (playlistId: string, screenId: string, isActive: boolean, hoursAgo: number) =>
    db.schedule.create({ data: { tenantId, playlistId, screenId, isActive, startTime: new Date(Date.now() - hoursAgo * 3_600_000) } });
  const on = async (screenId: string) =>
    (await db.schedule.findMany({ where: { tenantId, screenId, isActive: true }, orderBy: { startTime: 'asc' } }));

  it(`two playlists deleted at the same moment, ${ROUNDS} rounds: the older one that was off plays afterwards, every time`, async () => {
    for (let round = 0; round < ROUNDS; round++) {
      const s = await screen(`Counter ${round}`);
      const [older, a, b] = await Promise.all([playlist('Older menu'), playlist('Lunch'), playlist('Special')]);
      const fallback = await rule(older.id, s.id, false, 48);
      await rule(a.id, s.id, true, 2);
      await rule(b.id, s.id, true, 1);

      const results = await Promise.allSettled([playlists.remove(admin, a.id, 'in-use'), playlists.remove(admin, b.id, 'in-use')]);

      expect(results.map((r) => r.status)).toEqual(['fulfilled', 'fulfilled']);
      expect((await on(s.id)).map((r) => r.id)).toEqual([fallback.id]);
      expect(await db.schedule.count({ where: { tenantId, playlistId: { in: [a.id, b.id] } } })).toBe(0);
    }
  }, 180_000);

  it(`a playlist deleted while it is switched on, ${ROUNDS} rounds: no rule of it is left, and a screen it went on is not left with nothing`, async () => {
    for (let round = 0; round < ROUNDS; round++) {
      const s = await screen(`Patio ${round}`);
      const [older, a] = await Promise.all([playlist('Older menu'), playlist('Lunch')]);
      const fallback = await rule(older.id, s.id, false, 48);
      await rule(a.id, s.id, false, 2);

      const [deleted, played] = await Promise.allSettled([
        playlists.remove(admin, a.id, 'in-use'),
        playlists.setActive(admin, a.id, { active: true } as any),
      ]);

      expect(deleted.status).toBe('fulfilled');
      expect(await db.schedule.count({ where: { tenantId, playlistId: a.id } })).toBe(0);
      expect(await db.playlist.count({ where: { id: a.id } })).toBe(0);
      // Play said it switched the rule on: the delete then took a playing rule
      // away, so the older menu comes back.
      if (played.status === 'fulfilled' && (played.value as any).count > 0) {
        expect((await on(s.id)).map((r) => r.id)).toEqual([fallback.id]);
      }
    }
  }, 180_000);

  it(`"Play" on one playlist while another is published to the same screen, ${ROUNDS} rounds: as if one had come after the other`, async () => {
    for (let round = 0; round < ROUNDS; round++) {
      const s = await screen(`Door ${round}`);
      const [a, b] = await Promise.all([playlist('Lunch'), playlist('Special')]);
      const parked = await rule(a.id, s.id, false, 2);

      const [played, published] = await Promise.allSettled([
        playlists.setActive(admin, a.id, { active: true } as any),
        schedules.create(admin, { playlistId: b.id, screenId: s.id, startTime: new Date(Date.now() - 60_000).toISOString(), mode: 'replace' } as any),
      ]);

      expect([played.status, published.status]).toEqual(['fulfilled', 'fulfilled']);
      const live = await on(s.id);
      const ids = live.map((r) => r.id);
      const bRule = (published as PromiseFulfilledResult<any>).value.id;
      // Published last: the publish stood "Lunch" down. Played last: "Lunch"
      // began later and goes first. Never "Lunch" still on behind the special.
      expect(ids).toContain(bRule);
      if (ids.includes(parked.id)) expect(ids).toEqual([bRule, parked.id]);
      expect(live.length).toBeGreaterThan(0);
    }
  }, 180_000);

  it('a screen lock that is not free in time answers SCHEDULE_TARGET_BUSY and writes nothing', async () => {
    const s = await screen('Counter');
    const a = await playlist('Lunch');
    const parked = await rule(a.id, s.id, false, 2);
    const holder = new PrismaClient({ datasources: { db: { url } } });
    try {
      await holder.$transaction(async (tx) => {
        await lockScheduleTargets(tx, { tenantId, screenId: s.id });
        await expect(playlists.setActive(admin, a.id, { active: true } as any))
          .rejects.toMatchObject({ status: 503, response: { code: 'SCHEDULE_TARGET_BUSY' } });
      }, { timeout: 20_000 });
    } finally {
      await holder.$disconnect();
    }
    expect((await db.schedule.findUniqueOrThrow({ where: { id: parked.id } })).isActive).toBe(false);
  }, 30_000);
});
