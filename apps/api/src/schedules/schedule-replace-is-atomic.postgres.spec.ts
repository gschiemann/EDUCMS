/**
 * Publishing a rule onto a screen is ONE database transaction — against a
 * REAL PostgreSQL, because a mocked client cannot show a rollback.
 *
 * POST /schedules switches off the screen's competing rules, deletes the
 * same-playlist rule it replaces, inserts the new rule and writes the audit
 * row. If any of those writes fails, none of them may stay: the screen keeps
 * exactly the rules it had (same ids, same isActive), no audit row is written
 * and no sync is sent. Two publishes racing for one screen must leave exactly
 * one active replacing rule. And the server — not the browser — refuses to
 * switch off a rule the operator was not shown
 * (`confirmedDisplacedScheduleIds`).
 *
 * Only runs against an explicitly supplied LOCAL scratch database (the same
 * variable the other *.postgres specs use; schema loaded with
 * `prisma migrate deploy`):
 *   TEMPLATE_COPY_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:5432/scratch \
 *     pnpm --filter api exec jest src/schedules/schedule-replace-is-atomic.postgres
 * Skipped everywhere else, CI included.
 *
 * The insert is made to fail by a trigger this file installs on the scratch
 * database: it raises for one marker priority only, so the failure is a real
 * database error arriving at the very last write, after the displacement and
 * the collapse have run.
 */
import { randomUUID } from 'crypto';
import { HttpException } from '@nestjs/common';
import { PrismaClient, AppRole } from '@cms/database';
import { SchedulesController } from './schedules.controller';
import { lockScheduleTargets } from './schedule-displacement';
import { FALLBACK_PRIORITY } from './schedule-window-overlap';
import { ZodValidationPipe } from '../security/zod-validation.pipe';
import { ScheduleCreateSchema } from '@cms/api-types';

const url = process.env.TEMPLATE_COPY_TEST_DATABASE_URL;
if (url && !['localhost', '127.0.0.1'].includes(new URL(url).hostname))
  throw new Error('Schedule transaction tests require an isolated local scratch database.');
const suite = url ? describe : describe.skip;

/** A publish with this priority fails at the INSERT (see the trigger below). */
const FAIL_INSERT_PRIORITY = 4242;
const RACE_ROUNDS = 25;

suite('POST /schedules is one transaction — real Postgres', () => {
  let db: PrismaClient;
  let ctrl: SchedulesController;
  let publish: jest.Mock;
  let tenantId: string;
  let otherTenantId: string;
  let userId: string;
  let screenId: string;
  let otherScreenId: string;
  let groupId: string;
  let memberScreenId: string;

  const req = (role: AppRole = AppRole.SCHOOL_ADMIN) => ({
    user: { id: userId, userId, tenantId, role },
  });
  const body = (playlistId: string, extra: Record<string, unknown> = {}) =>
    ({
      playlistId,
      screenId,
      startTime: new Date(Date.now() - 60_000).toISOString(),
      mode: 'replace',
      ...extra,
    }) as any;

  const makePlaylist = async (name: string, tenant = tenantId, extra: Record<string, unknown> = {}) =>
    (await db.playlist.create({ data: { tenantId: tenant, name, ...extra } as any })).id;
  const makeRule = async (playlistId: string, extra: Record<string, unknown> = {}) =>
    (
      await db.schedule.create({
        data: {
          tenantId,
          playlistId,
          screenId,
          startTime: new Date(Date.now() - 3_600_000),
          isActive: true,
          ...extra,
        } as any,
      })
    ).id;
  const rulesOn = async (where: Record<string, unknown> = { screenId }) =>
    db.schedule.findMany({
      where: { tenantId, ...where },
      select: { id: true, playlistId: true, isActive: true, priority: true },
      orderBy: { id: 'asc' },
    });
  const auditRows = () =>
    db.auditLog.findMany({ where: { tenantId, action: { in: ['SCHEDULE_CREATED', 'SUBMISSION_CREATED'] } } });

  /** The HttpException a call threw (or fails the test if it resolved). */
  const refusal = async (p: Promise<unknown>): Promise<HttpException> => {
    try {
      await p;
    } catch (e) {
      return e as HttpException;
    }
    throw new Error('expected the request to be refused');
  };

  beforeAll(async () => {
    db = new PrismaClient({ datasources: { db: { url } } });
    await db.$executeRawUnsafe(`
      CREATE OR REPLACE FUNCTION test_fail_schedule_insert() RETURNS trigger AS $$
      BEGIN
        IF NEW.priority = ${FAIL_INSERT_PRIORITY} THEN
          RAISE EXCEPTION 'forced insert failure (test trigger)';
        END IF;
        RETURN NEW;
      END $$ LANGUAGE plpgsql`);
    await db.$executeRawUnsafe(`DROP TRIGGER IF EXISTS test_fail_schedule_insert ON schedules`);
    await db.$executeRawUnsafe(`
      CREATE TRIGGER test_fail_schedule_insert BEFORE INSERT ON schedules
      FOR EACH ROW EXECUTE FUNCTION test_fail_schedule_insert()`);
  });

  afterAll(async () => {
    await db?.$executeRawUnsafe(`DROP TRIGGER IF EXISTS test_fail_schedule_insert ON schedules`);
    await db?.$executeRawUnsafe(`DROP FUNCTION IF EXISTS test_fail_schedule_insert()`);
    await db?.$disconnect();
  });

  beforeEach(async () => {
    tenantId = randomUUID();
    otherTenantId = randomUUID();
    userId = randomUUID();
    for (const id of [tenantId, otherTenantId]) {
      await db.tenant.create({ data: { id, name: `Schedule tx ${id}`, slug: `sched-tx-${id}` } });
    }
    await db.user.create({
      data: {
        id: userId,
        tenantId,
        email: `${userId}@example.test`,
        passwordHash: 'scratch-only-placeholder',
        role: AppRole.SCHOOL_ADMIN,
      },
    });
    groupId = (await db.screenGroup.create({ data: { tenantId, name: 'Hallway' } })).id;
    const screen = async (tenant: string, name: string, screenGroupId?: string) =>
      (
        await db.screen.create({
          data: { tenantId: tenant, name, deviceFingerprint: randomUUID(), screenGroupId } as any,
        })
      ).id;
    screenId = await screen(tenantId, 'Lobby');
    memberScreenId = await screen(tenantId, 'Hallway 1', groupId);
    otherScreenId = await screen(otherTenantId, 'Their lobby');

    publish = jest.fn().mockResolvedValue(1);
    ctrl = new SchedulesController(
      { client: db } as any,
      { publish } as any,
      { signMessage: jest.fn(() => 'signed') } as any,
      { notify: jest.fn().mockResolvedValue(undefined) } as any,
    );
  });

  describe('a failed insert leaves the screen exactly as it was', () => {
    it('keeps the competing rule on and the same-playlist rule in place, writes no audit row, sends no sync', async () => {
      const morning = await makePlaylist('Morning');
      const lunch = await makePlaylist('Lunch');
      const competing = await makeRule(morning);
      const samePlaylist = await makeRule(lunch);
      const before = await rulesOn();

      const err = await refusal(ctrl.create(req(), body(lunch, { priority: FAIL_INSERT_PRIORITY })));
      expect(String((err as any)?.message ?? err)).toMatch(/forced insert failure/);

      const after = await rulesOn();
      expect(after).toEqual(before);
      expect(after.filter((r) => r.isActive).map((r) => r.id).sort()).toEqual([competing, samePlaylist].sort());
      expect(await auditRows()).toHaveLength(0);
      expect(publish).not.toHaveBeenCalled();
    });

    it('a time-limited publish that fails does not leave the always-on rule demoted to the fallback tier', async () => {
      const always = await makePlaylist('Always');
      const lunch = await makePlaylist('Lunch');
      const alwaysRule = await makeRule(always);
      const before = await rulesOn();

      await refusal(
        ctrl.create(
          req(),
          body(lunch, { daysOfWeek: 'Mon,Tue,Wed,Thu,Fri', timeStart: '11:00', timeEnd: '13:00', priority: FAIL_INSERT_PRIORITY }),
        ),
      );

      const after = await rulesOn();
      expect(after).toEqual(before);
      expect(after.find((r) => r.id === alwaysRule)?.priority).not.toBe(FALLBACK_PRIORITY);
      expect(await auditRows()).toHaveLength(0);
      expect(publish).not.toHaveBeenCalled();
    });

    it('a group publish that fails keeps the member screens’ own rules on', async () => {
      const pinned = await makePlaylist('Pinned');
      const group = await makePlaylist('Group');
      const memberPin = await makeRule(pinned, { screenId: memberScreenId });
      const before = await rulesOn({ screenId: memberScreenId });

      await refusal(
        ctrl.create(req(), body(group, { screenId: undefined, screenGroupId: groupId, priority: FAIL_INSERT_PRIORITY })),
      );

      expect(await rulesOn({ screenId: memberScreenId })).toEqual(before);
      expect((await rulesOn({ screenId: memberScreenId }))[0]).toMatchObject({ id: memberPin, isActive: true });
      expect(await rulesOn({ screenGroupId: groupId })).toHaveLength(0);
      expect(publish).not.toHaveBeenCalled();
    });

    it('an Editor draft routed for review that fails leaves no draft, no submission and no audit row', async () => {
      await db.tenant.update({ where: { id: tenantId }, data: { requireContentApproval: true } as any });
      const lunch = await makePlaylist('Lunch');
      const draft = await makeRule(lunch, { isActive: false });

      await refusal(ctrl.create(req(AppRole.CONTRIBUTOR), body(lunch, { priority: FAIL_INSERT_PRIORITY })));

      expect((await rulesOn()).map((r) => r.id)).toEqual([draft]);
      expect(await db.submission.count({ where: { tenantId } })).toBe(0);
      expect(await auditRows()).toHaveLength(0);
    });
  });

  describe('a publish that succeeds', () => {
    it('switches off the competing rule, replaces the same-playlist rule, audits once and syncs after commit', async () => {
      const morning = await makePlaylist('Morning');
      const lunch = await makePlaylist('Lunch');
      const competing = await makeRule(morning);
      const samePlaylist = await makeRule(lunch);

      const res: any = await ctrl.create(req(), body(lunch));

      const after = await rulesOn();
      expect(after.find((r) => r.id === competing)?.isActive).toBe(false);
      expect(after.find((r) => r.id === samePlaylist)).toBeUndefined();
      expect(after.filter((r) => r.isActive).map((r) => r.id)).toEqual([res.id]);
      const audits = await auditRows();
      expect(audits).toHaveLength(1);
      expect(audits[0]).toMatchObject({ action: 'SCHEDULE_CREATED', targetId: res.id, userId });
      expect(publish).toHaveBeenCalledTimes(1);
    });

    it('an Editor draft routed for review commits the draft, the submission and both audit rows together', async () => {
      await db.tenant.update({ where: { id: tenantId }, data: { requireContentApproval: true } as any });
      const lunch = await makePlaylist('Lunch');
      const res: any = await ctrl.create(req(AppRole.CONTRIBUTOR), body(lunch));
      expect(res.pendingReview).toBe(true);
      expect(res.isActive).toBe(false);
      const subs = await db.submission.findMany({ where: { tenantId } });
      expect(subs).toHaveLength(1);
      expect(subs[0].scheduleIds).toBe(res.id);
      expect((await auditRows()).map((a) => a.action).sort()).toEqual(['SCHEDULE_CREATED', 'SUBMISSION_CREATED']);
      expect(publish).not.toHaveBeenCalled(); // a draft wakes no screen
    });
  });

  describe('a special for one day (2026-12-26)', () => {
    const DAY = 24 * 3_600_000;
    const inDays = (n: number) => new Date(Date.now() + n * DAY);
    const bookedFor = (n: number) => ({ startTime: inDays(n).toISOString(), endTime: inDays(n + 1).toISOString() });
    const EVERY_DAY = 'Mon,Tue,Wed,Thu,Fri,Sat,Sun';

    it('leaves the daily menus on, asks about nothing, and a second date is a second booking', async () => {
      const [lunch, dinner, special] = [await makePlaylist('Lunch'), await makePlaylist('Dinner'), await makePlaylist('Special')];
      const kept = [
        await makeRule(lunch, { daysOfWeek: EVERY_DAY, timeStart: '11:00', timeEnd: '14:00' }),
        await makeRule(dinner, { daysOfWeek: EVERY_DAY, timeStart: '17:00', timeEnd: '22:00' }),
      ];
      await ctrl.create(req() as any, body(special, { ...bookedFor(3), confirmedDisplacedScheduleIds: [] }));
      await ctrl.create(req() as any, body(special, { ...bookedFor(10), confirmedDisplacedScheduleIds: [] }));
      const rules = await rulesOn();
      expect(rules.filter((r) => kept.includes(r.id)).every((r) => r.isActive && r.priority === 0)).toBe(true);
      expect(rules.filter((r) => r.playlistId === special)).toHaveLength(2);
      expect(rules.every((r) => r.isActive)).toBe(true);
    });

    it('a group booking made after a screen’s own for the same first day begins a second later: it goes first there', async () => {
      const [own, groups, last] = [await makePlaylist('Own'), await makePlaylist('Group'), await makePlaylist('Last')];
      const startTime = inDays(5);
      const lunch = { timeStart: '11:00', timeEnd: '14:00', startTime: startTime.toISOString() };
      await ctrl.create(req() as any, body(own, { ...lunch, screenId: memberScreenId }));
      await ctrl.create(req() as any, body(groups, { screenId: undefined, screenGroupId: groupId, startTime: startTime.toISOString(), daysOfWeek: 'Mon,Tue' }));
      // And the other way round: the screen's own, made last, after its group's.
      await ctrl.create(req() as any, body(last, { ...lunch, timeStart: '12:00', timeEnd: '13:00', daysOfWeek: 'Mon', screenId: memberScreenId }));
      const starts = await db.schedule.findMany({
        where: { tenantId, isActive: true }, select: { playlistId: true, startTime: true }, orderBy: { startTime: 'asc' },
      });
      expect(starts.map((r) => [r.playlistId, r.startTime.getTime() - startTime.getTime()])).toEqual([[own, 0], [groups, 1000], [last, 2000]]);
    });

    it('a later publish for the same hours leaves the booked date alone and stores its own start', async () => {
      const [special, lunch] = [await makePlaylist('Special'), await makePlaylist('Lunch')];
      await ctrl.create(req() as any, body(special, bookedFor(3)));
      const before = Date.now();
      const made: any = await ctrl.create(req() as any, body(lunch, { startTime: inDays(-1).toISOString(), confirmedDisplacedScheduleIds: [] }));
      expect(made.startTime.getTime()).toBeGreaterThanOrEqual(before - 1);
      const rules = await rulesOn();
      expect(rules).toHaveLength(2);
      expect(rules.every((r) => r.isActive)).toBe(true);
    });
  });

  describe('two publishes racing for one screen', () => {
    it(`leave exactly one active replacing rule (${RACE_ROUNDS} rounds)`, async () => {
      const a = await makePlaylist('A');
      const b = await makePlaylist('B');
      const outcomes: number[] = [];
      for (let round = 0; round < RACE_ROUNDS; round++) {
        await db.schedule.deleteMany({ where: { tenantId } });
        await makeRule(a); // what the screen plays before the race
        const results = await Promise.allSettled([ctrl.create(req(), body(a)), ctrl.create(req(), body(b))]);
        expect(results.filter((r) => r.status === 'rejected')).toEqual([]);
        outcomes.push((await rulesOn()).filter((r) => r.isActive).length);
      }
      // Every round: one rule on the glass — never two, never none.
      expect(outcomes).toEqual(Array(RACE_ROUNDS).fill(1));
    });

    it(`a group publish racing a member-screen publish leaves the member screen with exactly one active pin or the group rule (${RACE_ROUNDS} rounds)`, async () => {
      const pin = await makePlaylist('Pin');
      const grp = await makePlaylist('Group');
      for (let round = 0; round < RACE_ROUNDS; round++) {
        await db.schedule.deleteMany({ where: { tenantId } });
        const results = await Promise.allSettled([
          ctrl.create(req(), body(grp, { screenId: undefined, screenGroupId: groupId })),
          ctrl.create(req(), body(pin, { screenId: memberScreenId })),
        ]);
        expect(results.filter((r) => r.status === 'rejected')).toEqual([]);
        const groupActive = (await rulesOn({ screenGroupId: groupId })).filter((r) => r.isActive).length;
        const pinActive = (await rulesOn({ screenId: memberScreenId })).filter((r) => r.isActive).length;
        expect(groupActive).toBe(1); // a screen publish never displaces its group's rule
        expect(pinActive).toBeLessThanOrEqual(1);
      }
    });
  });

  describe('a screen another change is holding', () => {
    it('answers 503 SCHEDULE_TARGET_BUSY after the wait, writes nothing, and goes through once the screen is free', async () => {
      const a = await makePlaylist('A');
      const b = await makePlaylist('B');
      const playing = await makeRule(a);
      const before = await rulesOn();

      // A second connection holds this screen's lock, as a publish that is
      // still being saved would.
      const holder = new PrismaClient({ datasources: { db: { url } } });
      let release!: () => void;
      const held = new Promise<void>((r) => (release = r));
      let taken!: () => void;
      const locked = new Promise<void>((r) => (taken = r));
      const holding = holder.$transaction(
        async (tx) => {
          await lockScheduleTargets(tx, { tenantId, screenId });
          taken();
          await held;
        },
        { timeout: 30_000 },
      );
      try {
        await locked;
        const started = Date.now();
        const e = await refusal(ctrl.create(req(), body(b)));
        expect(e.getStatus()).toBe(503);
        expect((e.getResponse() as any).code).toBe('SCHEDULE_TARGET_BUSY');
        // It waited for the lock; it did not give up at once.
        expect(Date.now() - started).toBeGreaterThanOrEqual(4_000);
        expect(await rulesOn()).toEqual(before);
        expect(await auditRows()).toEqual([]);
        expect(publish).not.toHaveBeenCalled();
      } finally {
        release();
        await holding;
        await holder.$disconnect();
      }

      // Free again: the same request now replaces what was playing.
      await ctrl.create(req(), body(b));
      const after = await rulesOn();
      expect(after.find((r) => r.id === playing)?.isActive).toBe(false);
      expect(after.filter((r) => r.isActive).map((r) => r.playlistId)).toEqual([b]);
    }, 30_000);
  });

  describe('confirmedDisplacedScheduleIds — the server half of "asks before replacing"', () => {
    let morning: string;
    let evening: string;
    let lunch: string;
    let competingA: string;
    let competingB: string;
    let samePlaylist: string;

    beforeEach(async () => {
      morning = await makePlaylist('Morning');
      evening = await makePlaylist('Evening');
      lunch = await makePlaylist('Lunch');
      competingA = await makeRule(morning);
      competingB = await makeRule(evening, { priority: 1 });
      samePlaylist = await makeRule(lunch);
    });

    it('absent: today’s behaviour — the publish goes ahead and switches both off', async () => {
      const res: any = await ctrl.create(req(), body(lunch));
      const after = await rulesOn();
      expect(after.filter((r) => r.isActive).map((r) => r.id)).toEqual([res.id]);
    });

    it('present and complete: the publish goes ahead', async () => {
      const res: any = await ctrl.create(req(), body(lunch, { confirmedDisplacedScheduleIds: [competingB, competingA] }));
      expect((await rulesOn()).filter((r) => r.isActive).map((r) => r.id)).toEqual([res.id]);
      expect(publish).toHaveBeenCalledTimes(1);
    });

    it('empty: 409 naming both rules, and nothing is written', async () => {
      const before = await rulesOn();
      const err = await refusal(ctrl.create(req(), body(lunch, { confirmedDisplacedScheduleIds: [] })));
      expect(err).toBeInstanceOf(HttpException);
      expect(err.getStatus()).toBe(409);
      const answer = err.getResponse() as any;
      expect(answer.code).toBe('SCHEDULE_DISPLACEMENT_UNCONFIRMED');
      expect(answer.displaced.map((d: any) => d.id).sort()).toEqual([competingA, competingB].sort());
      expect(answer.displaced.find((d: any) => d.id === competingA)).toEqual({
        id: competingA,
        playlistId: morning,
        playlistName: 'Morning',
        screenId,
        screenGroupId: null,
      });
      // The rule of the playlist being published is replaced by itself — not listed.
      expect(answer.displaced.map((d: any) => d.id)).not.toContain(samePlaylist);
      expect(await rulesOn()).toEqual(before);
      expect(await auditRows()).toHaveLength(0);
      expect(publish).not.toHaveBeenCalled();
    });

    it('partial: 409 (the whole set is named), nothing is written', async () => {
      const before = await rulesOn();
      const err = await refusal(ctrl.create(req(), body(lunch, { confirmedDisplacedScheduleIds: [competingA] })));
      expect(err.getStatus()).toBe(409);
      expect((err.getResponse() as any).displaced.map((d: any) => d.id).sort()).toEqual([competingA, competingB].sort());
      expect(await rulesOn()).toEqual(before);
      expect(await auditRows()).toHaveLength(0);
    });

    it('another organisation’s id is ignored and never named in the answer', async () => {
      const theirPlaylist = await makePlaylist('Theirs', otherTenantId);
      const theirRule = (
        await db.schedule.create({
          data: { tenantId: otherTenantId, playlistId: theirPlaylist, screenId: otherScreenId, startTime: new Date(), isActive: true },
        })
      ).id;
      // Their id cannot stand in for one of ours…
      const err = await refusal(
        ctrl.create(req(), body(lunch, { confirmedDisplacedScheduleIds: [competingA, theirRule] })),
      );
      expect(err.getStatus()).toBe(409);
      expect(JSON.stringify(err.getResponse())).not.toContain(theirRule);
      expect(JSON.stringify(err.getResponse())).not.toContain(theirPlaylist);
      // …and alongside a complete list it changes nothing, on either side.
      const res: any = await ctrl.create(
        req(),
        body(lunch, { confirmedDisplacedScheduleIds: [competingA, competingB, theirRule] }),
      );
      expect((await rulesOn()).filter((r) => r.isActive).map((r) => r.id)).toEqual([res.id]);
      const theirs = await db.schedule.findUnique({ where: { id: theirRule } });
      expect(theirs?.isActive).toBe(true);
    });

    it('an always-on rule kept as the fallback is not "switched off", so it is not asked about', async () => {
      await db.schedule.deleteMany({ where: { tenantId } });
      const always = await makeRule(morning);
      const res: any = await ctrl.create(
        req(),
        body(lunch, { daysOfWeek: 'Mon,Tue,Wed,Thu,Fri', timeStart: '11:00', timeEnd: '13:00', confirmedDisplacedScheduleIds: [] }),
      );
      const after = await rulesOn();
      expect(after.find((r) => r.id === always)).toMatchObject({ isActive: true, priority: FALLBACK_PRIORITY });
      expect(after.find((r) => r.id === res.id)?.isActive).toBe(true);
    });

    it('"Replace everything" lists the always-on rule it switches off', async () => {
      await db.schedule.deleteMany({ where: { tenantId } });
      const always = await makeRule(morning);
      const err = await refusal(
        ctrl.create(
          req(),
          body(lunch, {
            daysOfWeek: 'Mon,Tue,Wed,Thu,Fri', timeStart: '11:00', timeEnd: '13:00',
            replaceAlwaysOn: true, confirmedDisplacedScheduleIds: [],
          }),
        ),
      );
      expect(err.getStatus()).toBe(409);
      expect((err.getResponse() as any).displaced.map((d: any) => d.id)).toEqual([always]);
      expect((await rulesOn())[0]).toMatchObject({ id: always, isActive: true, priority: 0 });
    });

    it('a draft switches nothing off, so an empty list is enough', async () => {
      const res: any = await ctrl.create(req(), body(lunch, { isActive: false, confirmedDisplacedScheduleIds: [] }));
      expect(res.isActive).toBe(false);
      const after = await rulesOn();
      expect(after.find((r) => r.id === competingA)?.isActive).toBe(true);
      expect(after.find((r) => r.id === competingB)?.isActive).toBe(true);
    });

    it('a malformed list is refused by validation before anything is read', async () => {
      const pipe = new ZodValidationPipe(ScheduleCreateSchema);
      const base = body(lunch);
      expect(() => pipe.transform({ ...base, confirmedDisplacedScheduleIds: 'x' }, { type: 'body' } as any)).toThrow();
      expect(() => pipe.transform({ ...base, confirmedDisplacedScheduleIds: [1] }, { type: 'body' } as any)).toThrow();
      expect(() =>
        pipe.transform({ ...base, confirmedDisplacedScheduleIds: Array(1001).fill('a') }, { type: 'body' } as any),
      ).toThrow();
      expect(() => pipe.transform({ ...base, confirmedDisplacedScheduleIds: [competingA] }, { type: 'body' } as any)).not.toThrow();
    });
  });

  describe('emergency content', () => {
    it('a publish — committed or rolled back — never touches the tenant’s alert bindings or the protected playlist', async () => {
      const panic = await makePlaylist('Lockdown board', tenantId, { isProtected: true, protectedKind: 'PANIC_LOCKDOWN' });
      await db.tenant.update({
        where: { id: tenantId },
        data: { emergencyPlaylistId: panic, panicLockdownPlaylistId: panic } as any,
      });
      const tenantBefore = await db.tenant.findUnique({ where: { id: tenantId } });
      const panicBefore = await db.playlist.findUnique({ where: { id: panic } });
      const lunch = await makePlaylist('Lunch');

      await refusal(ctrl.create(req(), body(lunch, { priority: FAIL_INSERT_PRIORITY })));
      await ctrl.create(req(), body(lunch));

      const tenantAfter = await db.tenant.findUnique({ where: { id: tenantId } });
      expect(tenantAfter).toEqual(tenantBefore);
      expect(await db.playlist.findUnique({ where: { id: panic } })).toEqual(panicBefore);
    });

    it('a protected playlist’s rule on the screen is restored exactly by a rolled-back publish', async () => {
      const panic = await makePlaylist('Lockdown board', tenantId, { isProtected: true, protectedKind: 'PANIC_LOCKDOWN' });
      const lunch = await makePlaylist('Lunch');
      const panicRule = await makeRule(panic);
      await refusal(ctrl.create(req(), body(lunch, { priority: FAIL_INSERT_PRIORITY })));
      expect(await rulesOn()).toEqual([{ id: panicRule, playlistId: panic, isActive: true, priority: 0 }]);
    });

    it('TODAY a committed replace-mode publish switches a protected playlist’s rule off like any other — and the confirmation names it', async () => {
      // Pinned, not endorsed: this handler has never exempted protected
      // playlists from displacement (alerts ride the tenant's emergency
      // bindings, not Schedule rows). Changing it is an owner decision.
      const panic = await makePlaylist('Lockdown board', tenantId, { isProtected: true, protectedKind: 'PANIC_LOCKDOWN' });
      const lunch = await makePlaylist('Lunch');
      const panicRule = await makeRule(panic);
      const err = await refusal(ctrl.create(req(), body(lunch, { confirmedDisplacedScheduleIds: [] })));
      expect((err.getResponse() as any).displaced.map((d: any) => d.id)).toEqual([panicRule]);
      await ctrl.create(req(), body(lunch, { confirmedDisplacedScheduleIds: [panicRule] }));
      expect((await db.schedule.findUnique({ where: { id: panicRule } }))?.isActive).toBe(false);
    });
  });
});
