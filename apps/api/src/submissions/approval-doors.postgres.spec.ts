/**
 * What the reviewer approved is what plays, also when somebody else writes at
 * the same moment. Against a REAL PostgreSQL; runs only with a local scratch
 * database: `TEMPLATE_COPY_TEST_DATABASE_URL=postgresql://…@127.0.0.1:…/db`.
 *
 * Two findings of an outside review (2026-12-26):
 *   • an Editor's save of the playlist passed the "is it live?" question just
 *     before the approval committed and was written just after: on the wall,
 *     seen by nobody;
 *   • a screen sent for review while the request was being decided could be
 *     named in the approved request without having been looked at.
 */
import { randomUUID } from 'crypto';
import { AppRole, PrismaClient } from '@cms/database';
import { PlaylistsController } from '../playlists/playlists.controller';
import { SchedulesController } from '../schedules/schedules.controller';
import { SubmissionsController } from './submissions.controller';
import { fromCsv } from './submission-bundle';

const url = process.env.TEMPLATE_COPY_TEST_DATABASE_URL;
if (url && !['localhost', '127.0.0.1'].includes(new URL(url).hostname))
  throw new Error('The approval tests require an isolated local scratch database.');
const suite = url ? describe : describe.skip;

suite('approval against writers at the same moment — real Postgres', () => {
  let db: PrismaClient;
  let submissions: SubmissionsController;
  let schedules: SchedulesController;
  let playlists: PlaylistsController;
  let tenantId: string;
  let admin: any;
  let editor: any;

  beforeAll(() => {
    db = new PrismaClient({ datasources: { db: { url } } });
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  const as = (role: AppRole) => {
    const id = randomUUID();
    return db.user
      .create({ data: { id, tenantId, email: `${id}@example.test`, passwordHash: 'x', role } })
      .then(() => ({ user: { id, userId: id, tenantId, role } }));
  };

  beforeEach(async () => {
    const notify = jest.fn().mockResolvedValue({});
    const prisma: any = { client: db, ensurePlaylistMetadataColumns: async () => undefined };
    const redis: any = { publish: jest.fn() };
    const signer: any = { signMessage: () => 'signed' };
    submissions = new SubmissionsController(prisma, { notify } as any);
    schedules = new SchedulesController(prisma, redis, signer, { notify } as any);
    playlists = new PlaylistsController(prisma, redis, signer, {} as any);
    tenantId = randomUUID();
    await db.tenant.create({ data: { id: tenantId, name: 'Diner', slug: `diner-${tenantId}`, requireContentApproval: true } });
    admin = await as(AppRole.SCHOOL_ADMIN);
    editor = await as(AppRole.CONTRIBUTOR);
  });

  const photo = (name: string) =>
    db.asset.create({
      data: { tenantId, uploadedByUserId: editor.user.id, fileUrl: `https://files.example.test/${randomUUID()}/${name}`, mimeType: 'image/jpeg', originalName: name, status: 'PUBLISHED' },
    });
  const screen = (name: string) => db.screen.create({ data: { tenantId, name, deviceFingerprint: randomUUID() } });
  const send = (playlistId: string, screenId: string) =>
    schedules.create(editor, { playlistId, screenId, startTime: new Date(Date.now() - 60_000).toISOString(), mode: 'replace' } as any) as Promise<any>;
  const shows = async (playlistId: string) =>
    (await db.playlistItem.findMany({ where: { playlistId }, orderBy: { sequenceOrder: 'asc' } })).map((i) => i.assetId);
  const save = (who: any, playlistId: string, assetIds: string[]) =>
    playlists.reorderItems(who, playlistId, { items: assetIds.map((assetId, sequenceOrder) => ({ assetId, durationMs: 8000, sequenceOrder })) } as any);

  /** An Editor's playlist with one approved picture, sent for review for one screen. */
  async function sentForReview() {
    const counter = await screen('Counter');
    const seen = await photo('seen.jpg');
    const unseen = await photo('unseen.jpg');
    const special = await db.playlist.create({
      data: { tenantId, name: 'Patio special', items: { create: [{ assetId: seen.id, durationMs: 8000, sequenceOrder: 0 }] } },
    });
    const draft = await send(special.id, counter.id);
    const [sub] = await db.submission.findMany({ where: { tenantId } });
    const opened: any = await submissions.get(admin, sub.id);
    return { counter, seen, unseen, special, draft, sub, revision: opened.revision as string };
  }

  it("the Editor's save that passed the check just before the approval committed is refused, not written", async () => {
    const t = await sentForReview();
    // The review's own steps: the first check passes (nothing is live yet),
    // the approval commits, then the save reaches its write.
    const check = (playlists as any).assertContributorMayEditLivePlaylist.bind(playlists);
    jest.spyOn(playlists as any, 'assertContributorMayEditLivePlaylist').mockImplementation(async (...args: any[]) => {
      await check(...args);
      await submissions.approve(admin, t.sub.id, { revision: t.revision } as any);
    });

    await expect(save(editor, t.special.id, [t.unseen.id])).rejects.toMatchObject({ status: 403, response: { code: 'REQUIRES_APPROVAL' } });

    expect((await db.schedule.findUniqueOrThrow({ where: { id: t.draft.id } })).isActive).toBe(true);
    expect(await shows(t.special.id)).toEqual([t.seen.id]);
    expect(await db.auditLog.count({ where: { tenantId, action: 'CONTENT_EDIT_BLOCKED_REQUIRES_APPROVAL' } })).toBe(1);
    expect(await db.auditLog.count({ where: { tenantId, action: 'PLAYLIST_ITEMS_REPLACED' } })).toBe(0);
  });

  it('save and approval at the same moment, 12 rounds: never both, and what plays is what was approved', async () => {
    for (let round = 0; round < 12; round++) {
      const t = await sentForReview();
      const [approved, saved] = await Promise.allSettled([
        submissions.approve(admin, t.sub.id, { revision: t.revision } as any),
        save(editor, t.special.id, [t.unseen.id]),
      ]);
      const live = (await db.schedule.findUniqueOrThrow({ where: { id: t.draft.id } })).isActive;
      const items = await shows(t.special.id);
      expect([approved.status, saved.status]).not.toEqual(['fulfilled', 'fulfilled']);
      if (approved.status === 'fulfilled') {
        expect(saved).toMatchObject({ status: 'rejected', reason: { response: { code: 'REQUIRES_APPROVAL' } } });
        expect([live, items]).toEqual([true, [t.seen.id]]);
      } else {
        expect(approved.reason).toMatchObject({ response: { code: 'SUBMISSION_CHANGED' } });
        expect([live, items]).toEqual([false, [t.unseen.id]]);
      }
      await db.schedule.deleteMany({ where: { tenantId } });
      await db.submission.deleteMany({ where: { tenantId } });
    }
  }, 120_000);

  it('the Editor saves a draft that is not live, and an administrator saves a live playlist, exactly as before', async () => {
    const t = await sentForReview();
    await save(editor, t.special.id, [t.seen.id, t.unseen.id]);
    expect(await shows(t.special.id)).toEqual([t.seen.id, t.unseen.id]);
    // Another look, then the approval; afterwards the administrator edits it live.
    const again: any = await submissions.get(admin, t.sub.id);
    await submissions.approve(admin, t.sub.id, { revision: again.revision } as any);
    await save(admin, t.special.id, [t.unseen.id]);
    expect(await shows(t.special.id)).toEqual([t.unseen.id]);
    await save(admin, t.special.id, []);
    expect(await shows(t.special.id)).toEqual([]);
  });

  it('approve, reject and one more screen sent, all at the same moment, 12 rounds: one decision, and an approved request names only rules that play', async () => {
    for (let round = 0; round < 12; round++) {
      const t = await sentForReview();
      const door = await screen(`Door ${round}`);
      const results = await Promise.allSettled([
        submissions.approve(admin, t.sub.id, { revision: t.revision } as any),
        submissions.reject(admin, t.sub.id, { reviewerNote: 'not yet' } as any),
        send(t.special.id, door.id),
      ]);
      expect(results[2].status).toBe('fulfilled');
      const late = (results[2] as PromiseFulfilledResult<any>).value;
      const subs = await db.submission.findMany({ where: { tenantId } });
      const decisions = await db.auditLog.findMany({ where: { tenantId, action: { in: ['SUBMISSION_APPROVED', 'SUBMISSION_REJECTED'] } } });
      // The request the reviewer opened is decided once.
      expect(decisions.filter((d) => d.targetId === t.sub.id).length).toBeLessThanOrEqual(1);
      expect(results.slice(0, 2).filter((r) => r.status === 'fulfilled').length).toBeLessThanOrEqual(1);
      const rules = new Map((await db.schedule.findMany({ where: { tenantId } })).map((r) => [r.id, r.isActive]));
      for (const sub of subs.filter((s) => s.status === 'APPROVED')) {
        // Nothing joined an approved request unseen: every rule it names plays.
        for (const id of fromCsv(sub.scheduleIds)) expect([id, rules.get(id)]).toEqual([id, true]);
      }
      // The late screen plays only if a request naming it was approved, and
      // nobody was shown it: so it is off and waits somewhere.
      if (rules.get(late.id)) {
        throw new Error(`round ${round}: the late screen went live without a look`);
      }
      expect(subs.some((s) => s.status !== 'APPROVED' && fromCsv(s.scheduleIds).includes(late.id))).toBe(true);
      await db.schedule.deleteMany({ where: { tenantId } });
      await db.submission.deleteMany({ where: { tenantId } });
      await db.auditLog.count({ where: { tenantId } });
    }
  }, 120_000);
});
