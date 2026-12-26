/**
 * A publish that waits for its 1080p copy, against a REAL PostgreSQL. Runs only
 * with an explicitly supplied local scratch database:
 * `TEMPLATE_COPY_TEST_DATABASE_URL=postgresql://…@127.0.0.1:…/db`.
 *
 * The copy takes minutes, and then the publish goes live by itself. What the
 * operator published in between is the newer decision and has to win: until
 * 2026-12-26 the older one switched it off as soon as its video was ready.
 */
import { randomUUID } from 'crypto';
import { AppRole, PrismaClient } from '@cms/database';
import { orderRules } from '@cms/api-types';
import { SubmissionsController } from '../submissions/submissions.controller';
import { MediaPublicationService } from './media-publication.service';
import { cancelWaitingPublishes, lockScheduleTargets } from './schedule-displacement';
import { SchedulesController } from './schedules.controller';

const url = process.env.TEMPLATE_COPY_TEST_DATABASE_URL;
if (url && !['localhost', '127.0.0.1'].includes(new URL(url).hostname))
  throw new Error('The held-publish tests require an isolated local scratch database.');
const suite = url ? describe : describe.skip;

suite('a publish that waits for its copy — real Postgres', () => {
  let db: PrismaClient;
  let schedules: SchedulesController;
  let submissions: SubmissionsController;
  let worker: MediaPublicationService;
  let tenantId: string;
  let admin: any;
  let editor: any;
  let lobby: string;
  let hall: string;
  let group: string;

  const as = async (role: AppRole) => {
    const id = randomUUID();
    await db.user.create({ data: { id, tenantId, email: `${id}@example.test`, passwordHash: 'x', role } });
    return { user: { id, userId: id, tenantId, role } };
  };

  beforeAll(() => {
    db = new PrismaClient({ datasources: { db: { url } } });
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  beforeEach(async () => {
    tenantId = randomUUID();
    await db.tenant.create({ data: { id: tenantId, name: 'Diner', slug: `diner-${tenantId}` } });
    admin = await as(AppRole.SCHOOL_ADMIN);
    editor = await as(AppRole.CONTRIBUTOR);
    group = (await db.screenGroup.create({ data: { tenantId, name: 'Ground floor' } })).id;
    const screen = async (name: string) => (await db.screen.create({
      data: { tenantId, name, resolution: '1920x1080', screenGroupId: group, deviceFingerprint: randomUUID() },
    })).id;
    lobby = await screen('Lobby');
    hall = await screen('Hall');

    // The worker looks at every organisation. Other specs share this database,
    // so here it sees this one only.
    const client = db.$extends({
      query: { schedule: { findMany: ({ args, query }) => query({ ...args, where: { AND: [args.where ?? {}, { tenantId }] } }) } },
    });
    const prisma: any = { client };
    const redis: any = { publish: jest.fn().mockResolvedValue(undefined) };
    const signer: any = { signMessage: () => 'signed' };
    const notify: any = { notify: jest.fn().mockResolvedValue({}) };
    worker = new MediaPublicationService(
      prisma, { enqueueForRendition: jest.fn().mockResolvedValue(true) } as any, redis, signer,
      { extractPath: () => null } as any, {} as any,
    );
    (worker as any).lastLegacyBackfillAt = Date.now(); // the other half of the sweep is not under test
    schedules = new SchedulesController(prisma, redis, signer, notify, worker);
    submissions = new SubmissionsController(prisma, notify, worker);
  });

  const asset = (name: string, mimeType: string, w: number, h: number) => db.asset.create({
    data: {
      tenantId, uploadedByUserId: admin.user.id, fileUrl: `https://files.example.test/${tenantId}/${name}`,
      mimeType, originalName: name, status: 'PUBLISHED', processingMeta: { originalDimensions: { w, h } },
    },
  });
  /** A playlist with one 4K video (it has to wait for its copy) or one picture (it does not). */
  const playlist = async (name: string, kind: 'video' | 'picture') => {
    const file = kind === 'video' ? await asset(`${name}.mp4`, 'video/mp4', 3840, 2160) : await asset(`${name}.jpg`, 'image/jpeg', 1920, 1080);
    const made = await db.playlist.create({
      data: { tenantId, name, items: { create: [{ assetId: file.id, durationMs: 8000, sequenceOrder: 0 }] } },
    });
    return { id: made.id, name, fileId: file.id };
  };
  type Made = Awaited<ReturnType<typeof playlist>>;
  const publish = (p: Made, target: Record<string, string>, extra: Record<string, unknown> = {}, who = admin) =>
    schedules.create(who, {
      playlistId: p.id, ...target, startTime: new Date().toISOString(), mode: 'replace', ...extra,
    } as any) as Promise<any>;
  /** The copy is ready, and the worker comes round. */
  const copyReady = async (...playlists: Made[]) => {
    for (const p of playlists) {
      await db.asset.update({
        where: { id: p.fileId },
        data: { processingMeta: {
          originalDimensions: { w: 3840, h: 2160 },
          renditions: { '1080p': { url: 'https://files.example.test/copy.mp4', sha256: 'a'.repeat(64), size: 1000 } },
        } },
      });
    }
    await worker.sweep();
  };
  const rule = (id: string) => db.schedule.findUniqueOrThrow({ where: { id } });
  const stateOf = async (id: string) => {
    const r = await rule(id);
    return r.isActive ? 'on' : r.pendingMedia ? 'waiting' : 'off';
  };
  /** The playlists a screen gets, the one that goes first at the front. */
  const orderOn = async (screenId: string) => {
    const rules = await db.schedule.findMany({
      where: { tenantId, isActive: true, OR: [{ screenId }, { screenGroupId: group }] },
      include: { playlist: { select: { name: true } } },
    });
    return orderRules(rules).map((r) => r.playlist.name);
  };
  const days = (n: number) => new Date(Date.now() + n * 24 * 3_600_000).toISOString();

  describe('what was published since is the newer decision', () => {
    it('the same screen: the older one does not come on when its video is ready', async () => {
      const promo = await playlist('promo', 'video');
      const a = await publish(promo, { screenId: lobby });
      expect(await stateOf(a.id)).toBe('waiting');
      const b = await publish(await playlist('menu', 'picture'), { screenId: lobby });
      expect(await stateOf(b.id)).toBe('on');
      expect(await stateOf(a.id)).toBe('off');

      await copyReady(promo);
      expect(await orderOn(lobby)).toEqual(['menu']);
      const trail = await db.auditLog.findFirstOrThrow({ where: { tenantId, action: 'SCHEDULE_WAITING_CANCELLED' } });
      expect(trail.targetId).toBe(a.id);
      expect(JSON.parse(trail.details!)).toMatchObject({ screenId: lobby, playlistId: promo.id });
    });

    it('the same playlist published again, with other hours: one rule, not two', async () => {
      const promo = await playlist('promo', 'video');
      const first = await publish(promo, { screenId: lobby }, { timeStart: '08:00', timeEnd: '12:00' });
      const second = await publish(promo, { screenId: lobby }, { timeStart: '08:00', timeEnd: '18:00' });
      await copyReady(promo);
      expect(await db.schedule.findMany({ where: { tenantId, isActive: true }, select: { id: true } })).toEqual([{ id: second.id }]);
      expect(await db.schedule.findUnique({ where: { id: first.id } })).toBeNull();
    });

    it('a newer one that has to wait as well: the older is over at that moment, whichever copy is ready first', async () => {
      const [one, two] = [await playlist('promo', 'video'), await playlist('launch', 'video')];
      const a = await publish(one, { screenId: lobby });
      const b = await publish(two, { screenId: lobby });
      expect([await stateOf(a.id), await stateOf(b.id)]).toEqual(['off', 'waiting']);
      await copyReady(two);
      await copyReady(one);
      expect(await orderOn(lobby)).toEqual(['launch']);
    });

    it('a group publish ends what its screens still wait for; a publish on one screen does not end the group’s', async () => {
      const own = await playlist('own', 'video');
      const waiting = await publish(own, { screenId: hall });
      const everywhere = await playlist('everywhere', 'video');
      const g = await publish(everywhere, { screenGroupId: group });
      expect(await stateOf(waiting.id)).toBe('off');

      const b = await publish(await playlist('menu', 'picture'), { screenId: lobby });
      expect(await stateOf(g.id)).toBe('waiting');
      await copyReady(own, everywhere);
      expect([await stateOf(g.id), await stateOf(b.id)]).toEqual(['on', 'on']);
      expect(await orderOn(lobby)).toEqual(['menu', 'everywhere']);
      expect(await orderOn(hall)).toEqual(['everywhere']);
    });

    it('a special that keeps some of its time stays waiting, and leaves the newer one its hours', async () => {
      const day = await playlist('weekdays', 'video');
      const w = await publish(day, { screenId: lobby }, { daysOfWeek: 'Mon,Tue,Wed,Thu,Fri' });
      const lunch = await publish(await playlist('lunch', 'picture'), { screenId: lobby }, {
        daysOfWeek: 'Mon,Tue,Wed,Thu,Fri', timeStart: '11:00', timeEnd: '14:00',
      });
      expect(await stateOf(w.id)).toBe('waiting');
      await copyReady(day);
      expect([await stateOf(w.id), await stateOf(lunch.id)]).toEqual(['on', 'on']);
      expect(await orderOn(lobby)).toEqual(['lunch', 'weekdays']);
    });

    it('an always-on playlist that waits does not end the special booked beside it', async () => {
      const main = await playlist('main', 'video');
      const w = await publish(main, { screenId: lobby });
      const special = await publish(await playlist('special', 'picture'), { screenId: lobby }, { endTime: days(2) });
      expect(await stateOf(w.id)).toBe('waiting');
      await copyReady(main);
      expect([await stateOf(w.id), await stateOf(special.id)]).toEqual(['on', 'on']);
      expect(await orderOn(lobby)).toEqual(['special', 'main']);
    });

    it('both booked for the same first day: the newer one keeps its hours there too', async () => {
      const [startTime, endTime] = [days(7), days(12)];
      const week = await playlist('opening week', 'video');
      const w = await publish(week, { screenId: lobby }, { startTime, endTime });
      const lunch = await publish(await playlist('opening lunch', 'picture'), { screenId: lobby }, {
        startTime, endTime, timeStart: '11:00', timeEnd: '14:00',
      });
      await copyReady(week);
      expect([await stateOf(w.id), await stateOf(lunch.id)]).toEqual(['on', 'on']);
      expect(await orderOn(lobby)).toEqual(['opening lunch', 'opening week']);
    });

    it('switched on by its id counts as a decision as well', async () => {
      const promo = await playlist('promo', 'video');
      const menu = await publish(await playlist('menu', 'picture'), { screenId: lobby });
      await schedules.toggle(admin, menu.id);
      const a = await publish(promo, { screenId: lobby });
      await schedules.toggle(admin, menu.id);
      expect([await stateOf(menu.id), await stateOf(a.id)]).toEqual(['on', 'off']);

      const again = await publish(promo, { screenId: lobby });
      await schedules.toggle(admin, menu.id);
      await schedules.update(admin, menu.id, { isActive: true } as any);
      expect(await stateOf(again.id)).toBe('off');
    });

    it('an approved draft too', async () => {
      const promo = await playlist('promo', 'video');
      const a = await publish(promo, { screenId: lobby });
      const menu = await playlist('menu', 'picture');
      const draft = await publish(menu, { screenId: lobby }, {}, editor);
      expect(await stateOf(a.id)).toBe('waiting');
      const sub: any = await submissions.create(editor, { assetIds: [], playlistIds: [menu.id], scheduleIds: [draft.id], notifyUserIds: [admin.user.id] } as any);
      const seen: any = await submissions.get(admin, sub.id);
      await submissions.approve(admin, sub.id, { revision: seen.revision } as any);
      await copyReady(promo);
      expect([await stateOf(draft.id), await stateOf(a.id)]).toEqual(['on', 'off']);
    });
  });

  describe('two at the same moment', () => {
    it('the worker switches it on just as a newer publish cancels it: it is on, and the trail does not say otherwise', async () => {
      const w = await publish(await playlist('promo', 'video'), { screenId: lobby });
      await db.$transaction(async (tx) => {
        const findMany = async (q: any) => {
          const found = await tx.schedule.findMany(q);
          await db.schedule.update({ where: { id: w.id }, data: { isActive: true, pendingMedia: false } });
          return found;
        };
        const schedule = new Proxy(tx.schedule, { get: (t: any, k) => (k === 'findMany' ? findMany : t[k]) });
        await cancelWaitingPublishes(new Proxy(tx, { get: (t: any, k) => (k === 'schedule' ? schedule : t[k]) }), {
          tenantId, screenId: lobby, screenGroupId: null, incoming: { mode: 'replace', startTime: new Date() },
        });
      });
      expect(await stateOf(w.id)).toBe('on');
      expect(await db.auditLog.count({ where: { tenantId, action: 'SCHEDULE_WAITING_CANCELLED' } })).toBe(0);
    });

    // Each cancels the other one: without the screen lock they waited for each other's row.
    it('two that wait, both switched on by their id: one waits, one is off, 20 rounds', async () => {
      const wide = await playlist('promo', 'video');
      const other = await playlist('launch', 'video');
      for (let round = 0; round < 20; round++) {
        const held = (p: Made) => db.schedule.create({
          data: { tenantId, playlistId: p.id, screenId: hall, isActive: false, pendingMedia: true, startTime: new Date() },
        });
        const [a, b] = [await held(wide), await held(other)];
        const answers = await Promise.allSettled([a, b].map((r) => schedules.update(admin, r.id, { isActive: true } as any)));
        expect(answers.map((r) => (r.status === 'rejected' ? String(r.reason) : 'ok'))).toEqual(['ok', 'ok']);
        expect([await stateOf(a.id), await stateOf(b.id)].sort()).toEqual(['off', 'waiting']);
        await db.schedule.deleteMany({ where: { tenantId } });
      }
    });
  });

  describe('"Replace everything" on a publish that waits', () => {
    /** A screen with a loop (or a playlist for weekdays), and a lunch menu with that answer that has to wait. */
    const lunchOver = async (hours: Record<string, unknown>, who: any) => {
      const before = await publish(await playlist('before', 'picture'), { screenId: lobby }, hours);
      const menu = await playlist('lunch', 'video');
      const lunch = await publish(menu, { screenId: lobby }, { timeStart: '11:00', timeEnd: '14:00', replaceAlwaysOn: true }, who);
      if (who === editor) {
        const sub: any = await submissions.create(editor, { assetIds: [], playlistIds: [menu.id], scheduleIds: [lunch.id], notifyUserIds: [admin.user.id] } as any);
        const seen: any = await submissions.get(admin, sub.id);
        await submissions.approve(admin, sub.id, { revision: seen.revision } as any);
      }
      expect(await stateOf(lunch.id)).toBe('waiting');
      await copyReady(menu);
      return [await stateOf(lunch.id), await stateOf(before.id)];
    };
    const weekdays = { daysOfWeek: 'Mon,Tue,Wed,Thu,Fri' };

    it('an administrator’s answer counts', async () => {
      expect(await lunchOver(weekdays, admin)).toEqual(['on', 'off']);
    });

    // The approval keeps what fills the other hours, and so does the worker.
    it.each([['a loop', {}], ['a playlist for weekdays', weekdays]])(
      'an Editor’s does not, because the reviewer never saw it: %s stays on', async (_what, hours) => {
        expect(await lunchOver(hours, editor)).toEqual(['on', 'on']);
      },
    );
  });

  describe('the good path', () => {
    it('what the screen showed before the publish still makes room, and the rule begins when it was decided', async () => {
      const old = await publish(await playlist('old', 'picture'), { screenId: lobby });
      const promo = await playlist('promo', 'video');
      const a = await publish(promo, { screenId: lobby });
      const decided = Date.now();
      expect([await stateOf(old.id), await stateOf(a.id)]).toEqual(['on', 'waiting']);
      await copyReady(promo);
      expect([await stateOf(old.id), await stateOf(a.id)]).toEqual(['off', 'on']);
      expect(Math.abs((await rule(a.id)).startTime.getTime() - decided)).toBeLessThan(2_000);
    });

    it('a draft leaves a waiting publish of the same playlist alone', async () => {
      const promo = await playlist('promo', 'video');
      const a = await publish(promo, { screenId: lobby });
      await publish(promo, { screenId: lobby }, {}, editor);
      expect(await stateOf(a.id)).toBe('waiting');
      await copyReady(promo);
      expect(await stateOf(a.id)).toBe('on');
    });
  });

  describe('the worker reads the rule again behind the lock', () => {
    /** Something else changes the rule while the worker waits for this screen. */
    const whileTheWorkerWaits = async (p: Made, change: (tx: any) => Promise<unknown>) => {
      let sweeping: Promise<void> | null = null;
      await db.$transaction(async (tx) => {
        await lockScheduleTargets(tx, { tenantId, screenId: lobby });
        sweeping = copyReady(p);
        for (;;) {
          const [{ n }] = await db.$queryRaw<Array<{ n: number }>>`
            SELECT count(*)::int AS n FROM pg_locks l WHERE l.locktype = 'advisory' AND NOT l.granted
              AND l.objid = (hashtext(${`s:${lobby}`})::bigint & 4294967295)::oid`;
          if (n) break;
          await new Promise((r) => setTimeout(r, 20));
        }
        await change(tx);
      }, { timeout: 15_000 });
      await sweeping;
    };

    it('new hours are the ones it goes live with', async () => {
      const lunch = await publish(await playlist('lunch', 'picture'), { screenId: lobby }, { timeStart: '11:00', timeEnd: '14:00' });
      const day = await playlist('day', 'video');
      const w = await publish(day, { screenId: lobby }, { timeStart: '08:00', timeEnd: '18:00', confirmedDisplacedScheduleIds: [lunch.id] });
      await whileTheWorkerWaits(day, (tx) => tx.schedule.update({ where: { id: w.id }, data: { timeEnd: '10:00' } }));
      expect([await stateOf(w.id), await stateOf(lunch.id)]).toEqual(['on', 'on']);
    });

    it('moved to another screen meanwhile: it goes live there and changes nothing here', async () => {
      const here = await publish(await playlist('here', 'picture'), { screenId: lobby });
      const there = await publish(await playlist('there', 'picture'), { screenId: hall });
      const promo = await playlist('promo', 'video');
      const w = await publish(promo, { screenId: lobby });
      await whileTheWorkerWaits(promo, (tx) => tx.schedule.update({ where: { id: w.id }, data: { screenId: hall } }));
      await worker.sweep();
      expect([await stateOf(here.id), await stateOf(there.id), await stateOf(w.id)]).toEqual(['on', 'off', 'on']);
    });

    it('cancelled meanwhile: it stays off', async () => {
      const here = await publish(await playlist('here', 'picture'), { screenId: lobby });
      const promo = await playlist('promo', 'video');
      const w = await publish(promo, { screenId: lobby });
      await whileTheWorkerWaits(promo, (tx) => tx.schedule.update({ where: { id: w.id }, data: { pendingMedia: false } }));
      expect([await stateOf(here.id), await stateOf(w.id)]).toEqual(['on', 'off']);
    });
  });
});
