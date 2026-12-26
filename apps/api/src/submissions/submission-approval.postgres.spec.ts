/**
 * Send for review → approve, against a REAL PostgreSQL. Runs only with an
 * explicitly supplied local scratch database:
 * `TEMPLATE_COPY_TEST_DATABASE_URL=postgresql://…@127.0.0.1:…/db`.
 *
 * The case it was written for (2026-12-26): an Editor's playlist holds a photo
 * of their own that still waits for approval. "Approve & publish" switched the
 * running menu off and the new playlist on, and left the photo waiting, so the
 * screen went black while the Editor read "Content is now live." The other half
 * of the same visit: one "Send for review" left two rows in the queue.
 */
import { randomUUID } from 'crypto';
import { AppRole, PrismaClient } from '@cms/database';
import { SchedulesController } from '../schedules/schedules.controller';
import { SubmissionsController } from './submissions.controller';

const url = process.env.TEMPLATE_COPY_TEST_DATABASE_URL;
if (url && !['localhost', '127.0.0.1'].includes(new URL(url).hostname))
  throw new Error('The approval tests require an isolated local scratch database.');
const suite = url ? describe : describe.skip;

suite('send for review and approve — real Postgres', () => {
  let db: PrismaClient;
  let submissions: SubmissionsController;
  let schedules: SchedulesController;
  let notify: jest.Mock;
  let tenantId: string;
  let admin: any;
  let editor: any;
  let running: { id: string };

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
    notify = jest.fn().mockResolvedValue({});
    const prisma: any = { client: db };
    submissions = new SubmissionsController(prisma, { notify } as any);
    schedules = new SchedulesController(
      prisma, { publish: jest.fn() } as any, { signMessage: () => 'signed' } as any, { notify } as any,
    );
    tenantId = randomUUID();
    await db.tenant.create({ data: { id: tenantId, name: 'Diner', slug: `diner-${tenantId}`, requireContentApproval: true } });
    admin = await as(AppRole.SCHOOL_ADMIN);
    editor = await as(AppRole.CONTRIBUTOR);
  });

  const photo = (name: string, status = 'PENDING_APPROVAL') =>
    db.asset.create({
      data: { tenantId, uploadedByUserId: editor.user.id, fileUrl: `https://files.example.test/${name}`, mimeType: 'image/jpeg', originalName: name, status },
    });
  const playlist = (name: string, assetIds: string[]) =>
    db.playlist.create({
      data: { tenantId, name, items: { create: assetIds.map((assetId, sequenceOrder) => ({ assetId, durationMs: 8000, sequenceOrder })) } },
    });
  const screen = (name: string) => db.screen.create({ data: { tenantId, name, deviceFingerprint: randomUUID() } });
  const send = (playlistId: string, screenId: string, extra: Record<string, unknown> = {}) =>
    schedules.create(editor, { playlistId, screenId, startTime: new Date(Date.now() - 60_000).toISOString(), mode: 'replace', ...extra } as any) as Promise<any>;

  /** A screen that plays the menu, and an Editor's playlist with these files sent for review. */
  async function sentForReview(files: Array<{ id: string }>) {
    const counter = await screen('Counter');
    const menu = await playlist('Lunch menu', [(await photo('menu.jpg', 'PUBLISHED')).id]);
    running = await db.schedule.create({
      data: { tenantId, playlistId: menu.id, screenId: counter.id, startTime: new Date(Date.now() - 3_600_000), isActive: true },
    });
    const special = await playlist('Patio special', files.map((f) => f.id));
    const draft = await send(special.id, counter.id);
    const [sub] = await db.submission.findMany({ where: { tenantId } });
    return { counter, special, draft, sub };
  }

  /** Everything a refused approval must have left alone. */
  const state = async (subId: string) => ({
    submission: (await db.submission.findUniqueOrThrow({ where: { id: subId } })).status,
    rules: (await db.schedule.findMany({ where: { tenantId }, orderBy: { startTime: 'asc' } })).map((r) => [r.playlistId, r.isActive]),
    files: (await db.asset.findMany({ where: { tenantId }, orderBy: { originalName: 'asc' } })).map((a) => [a.originalName, a.status]),
    audits: (await db.auditLog.findMany({ where: { tenantId, action: { startsWith: 'SUBMISSION_' } } })).map((a) => a.action),
  });

  const refusedWith = (code: string) => ({ status: 409, response: { code } });

  it('approving a playlist approves the waiting photo in it: the screen shows it, the old menu stops, the trail names the file', async () => {
    const patio = await photo('patio.jpg');
    const { draft, sub } = await sentForReview([patio]);

    const seen: any = await submissions.get(admin, sub.id);
    expect(seen.playlists[0].items[0].asset).toMatchObject({ originalName: 'patio.jpg', status: 'PENDING_APPROVAL' });
    expect(seen.nothingToShowPlaylistIds).toEqual([]);

    const decided = await submissions.approve(admin, sub.id, { revision: seen.revision, reviewerNote: '' } as any);
    expect(decided).toMatchObject({ status: 'APPROVED', outcome: 'LIVE' });

    expect((await db.asset.findUniqueOrThrow({ where: { id: patio.id } })).status).toBe('PUBLISHED');
    expect((await db.schedule.findUniqueOrThrow({ where: { id: draft.id } })).isActive).toBe(true);
    const audit = await db.auditLog.findFirstOrThrow({ where: { tenantId, action: 'SUBMISSION_APPROVED' } });
    expect(JSON.parse(audit.details!)).toMatchObject({ approvedAssetIds: [patio.id], scheduleCount: 1 });
    expect(notify).toHaveBeenLastCalledWith(expect.objectContaining({
      userId: editor.user.id, body: 'Content is now live.', link: `/reviews?id=${sub.id}`,
    }));
  });

  it('a photo added after the reviewer opened the request: refused, and nothing at all is written', async () => {
    const { special, sub } = await sentForReview([await photo('patio.jpg')]);
    const seen: any = await submissions.get(admin, sub.id);
    await db.playlistItem.create({
      data: { playlistId: special.id, assetId: (await photo('surprise.jpg')).id, durationMs: 8000, sequenceOrder: 1 },
    });
    const before = await state(sub.id);

    await expect(submissions.approve(admin, sub.id, { revision: seen.revision } as any)).rejects.toMatchObject(refusedWith('SUBMISSION_CHANGED'));

    expect(await state(sub.id)).toEqual(before);
    expect(before.rules).toContainEqual([expect.any(String), true]);
    // The next look shows both, and that one can be approved.
    const again: any = await submissions.get(admin, sub.id);
    expect(again.playlists[0].items).toHaveLength(2);
    await submissions.approve(admin, sub.id, { revision: again.revision } as any);
    expect((await state(sub.id)).files.filter(([, status]) => status !== 'PUBLISHED')).toEqual([]);
  });

  it('an approval that does not say what the reviewer saw is refused, also when no file waits', async () => {
    const { sub } = await sentForReview([await photo('patio.jpg')]);
    for (const status of ['PENDING_APPROVAL', 'PUBLISHED']) {
      await db.asset.updateMany({ where: { tenantId }, data: { status } });
      const before = await state(sub.id);
      await expect(submissions.approve(admin, sub.id, {} as any)).rejects.toMatchObject(refusedWith('SUBMISSION_CHANGED'));
      expect(await state(sub.id)).toEqual(before);
    }
  });

  it('one more screen sent while the request is being approved is not approved with it: it waits in a request of its own', async () => {
    const { special, draft, sub } = await sentForReview([await photo('patio.jpg')]);
    const door = await screen('Door');
    const { revision }: any = await submissions.get(admin, sub.id);
    // The Editor's click lands at every stage of the approval in turn.
    const late: Promise<any>[] = [];
    const real = (submissions as any).recordDecision.bind(submissions);
    jest.spyOn(submissions as any, 'recordDecision').mockImplementationOnce(async (...args: any[]) => {
      late.push(send(special.id, door.id));
      await new Promise((r) => setTimeout(r, 300));
      return real(...args);
    });

    await submissions.approve(admin, sub.id, { revision } as any);
    const [extra] = await Promise.all(late);

    const requests = await db.submission.findMany({ where: { tenantId }, orderBy: { createdAt: 'asc' } });
    expect(requests.map((r) => [r.status, r.scheduleIds])).toEqual([['APPROVED', draft.id], ['PENDING', extra.id]]);
    expect((await db.schedule.findUniqueOrThrow({ where: { id: extra.id } })).isActive).toBe(false);
  });

  it('a playlist whose only photo was rejected would leave the screen black: refused, the menu keeps playing', async () => {
    const { sub } = await sentForReview([await photo('blurred.jpg', 'ARCHIVED')]);
    const seen: any = await submissions.get(admin, sub.id);
    expect(seen.nothingToShowPlaylistIds).toHaveLength(1);
    const before = await state(sub.id);

    await expect(submissions.approve(admin, sub.id, { revision: seen.revision } as any)).rejects.toMatchObject(refusedWith('SUBMISSION_NOTHING_TO_SHOW'));

    expect(await state(sub.id)).toEqual(before);
    expect((await db.schedule.findUniqueOrThrow({ where: { id: running.id } })).isActive).toBe(true);
  });

  it('two reviewers at the same moment: one decision, one line in the trail', async () => {
    const { sub } = await sentForReview([await photo('patio.jpg')]);
    const other = await as(AppRole.SCHOOL_ADMIN);
    const { revision }: any = await submissions.get(admin, sub.id);

    const results = await Promise.allSettled([
      submissions.approve(admin, sub.id, { revision } as any),
      submissions.reject(other as any, sub.id, { reviewerNote: 'No' } as any),
    ]);

    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.find((r) => r.status === 'rejected')).toMatchObject({ reason: refusedWith('SUBMISSION_ALREADY_DECIDED') });
    expect(await db.auditLog.count({ where: { tenantId, action: { in: ['SUBMISSION_APPROVED', 'SUBMISSION_REJECTED'] } } })).toBe(1);
  });

  it('one "Send for review" to three screens is ONE request, also when the page files its own, and the reviewer hears of it once', async () => {
    const special = await playlist('Patio special', [(await photo('patio.jpg')).id]);
    const screens = await Promise.all(['Counter', 'Patio', 'Door'].map(screen));

    const drafts = await Promise.all(screens.map((s) => send(special.id, s.id)));
    await submissions.create(editor, { playlistIds: [special.id], scheduleIds: drafts.map((d) => d.id), note: 'For Saturday' } as any);

    const queue = await db.submission.findMany({ where: { tenantId } });
    expect(queue).toHaveLength(1);
    expect(queue[0]).toMatchObject({ note: 'For Saturday', playlistIds: special.id });
    expect(queue[0].scheduleIds.split(',').sort()).toEqual(drafts.map((d) => d.id).sort());
    expect(new Set(notify.mock.calls.map(([n]) => n.dedupeKey))).toEqual(new Set([`sub-create-${queue[0].id}-${admin.user.id}`]));
    expect(await db.auditLog.count({ where: { tenantId, action: 'SUBMISSION_CREATED' } })).toBe(1);

    const { revision }: any = await submissions.get(admin, queue[0].id);
    await submissions.approve(admin, queue[0].id, { revision } as any);
    expect(await db.schedule.count({ where: { tenantId, isActive: true } })).toBe(3);
  });

  it('sent again while it waits: still one request, holding only what still exists; another playlist or person gets their own', async () => {
    const { counter, special, sub } = await sentForReview([await photo('patio.jpg')]);
    const resent = await send(special.id, counter.id);
    expect((await db.submission.findUniqueOrThrow({ where: { id: sub.id } })).scheduleIds).toBe(resent.id);

    const second = await playlist('Soup', [(await photo('soup.jpg')).id]);
    await send(second.id, counter.id);
    editor = await as(AppRole.CONTRIBUTOR);
    await send(special.id, (await screen('Door')).id);
    expect(await db.submission.count({ where: { tenantId, status: 'PENDING' } })).toBe(3);
  });

  it('a rejected request is closed: sending again opens a new one', async () => {
    const { counter, special, sub } = await sentForReview([await photo('patio.jpg')]);
    await submissions.reject(admin, sub.id, { reviewerNote: 'Too dark' } as any);
    expect(notify).toHaveBeenLastCalledWith(expect.objectContaining({ body: 'Too dark', link: `/reviews?id=${sub.id}` }));
    await send(special.id, counter.id);
    expect((await db.submission.findMany({ where: { tenantId }, orderBy: { createdAt: 'asc' } })).map((s) => s.status)).toEqual(['REJECTED', 'PENDING']);
  });

  it('taking the running menu off the screen never puts a request on it that waits or was rejected', async () => {
    const { draft, sub } = await sentForReview([await photo('patio.jpg', 'PUBLISHED')]);
    await submissions.reject(admin, sub.id, {} as any);
    await schedules.remove(admin, running.id);
    expect((await db.schedule.findUniqueOrThrow({ where: { id: draft.id } })).isActive).toBe(false);

    // One the page never got to send (the switch is off, the second request failed).
    await db.tenant.update({ where: { id: tenantId }, data: { requireContentApproval: false } });
    const loose = await playlist('Loose', [(await photo('loose.jpg', 'PUBLISHED')).id]);
    const door = await screen('Door');
    const live = await schedules.create(admin, { playlistId: loose.id, screenId: door.id, startTime: new Date(Date.now() - 60_000).toISOString() } as any) as any;
    const unsent = await send((await playlist('Never sent', [(await photo('unsent.jpg', 'PUBLISHED')).id])).id, door.id);
    await schedules.remove(admin, live.id);
    expect((await db.schedule.findUniqueOrThrow({ where: { id: unsent.id } })).isActive).toBe(false);
  });

  it('the queue names the playlist each request is about, and an Editor reads only their own requests', async () => {
    const { sub } = await sentForReview([await photo('patio.jpg')]);
    const colleague = await as(AppRole.CONTRIBUTOR);
    const counter = await screen('Bar');
    const other = await playlist('Bar specials', [(await photo('bar.jpg')).id]);
    await schedules.create(colleague, { playlistId: other.id, screenId: counter.id, startTime: new Date().toISOString(), mode: 'replace' } as any);

    const queue: any[] = await submissions.list(admin);
    expect(queue.map((r) => r.playlistNames)).toEqual([['Bar specials'], ['Patio special']]);
    const mine: any[] = await submissions.list(editor);
    expect(mine).toMatchObject([{ id: sub.id, playlistNames: ['Patio special'] }]);
    await expect(submissions.get(colleague, sub.id)).rejects.toMatchObject({ status: 404 });
  });

  it('says what happened: nothing on a screen, or only at the chosen times', async () => {
    const files = await submissions.create(editor, { assetIds: [(await photo('logo.png')).id] } as any) as any;
    const approve = async (id: string) => submissions.approve(admin, id, { revision: ((await submissions.get(admin, id)) as any).revision } as any);
    expect(await approve(files.id)).toMatchObject({ outcome: 'FILES_ONLY' });
    expect(notify).toHaveBeenLastCalledWith(expect.objectContaining({ body: 'The files can be used now. Nothing was put on a screen.' }));

    const lunch = await playlist('Lunch', [(await photo('lunch.jpg', 'PUBLISHED')).id]);
    await send(lunch.id, (await screen('Counter')).id, { daysOfWeek: 'mon,tue', timeStart: '11:00', timeEnd: '14:00' });
    const waiting = await db.submission.findFirstOrThrow({ where: { tenantId, status: 'PENDING' } });
    expect(await approve(waiting.id)).toMatchObject({ outcome: 'AT_ITS_TIMES' });
    expect(notify).toHaveBeenLastCalledWith(expect.objectContaining({ body: 'It plays on the screens and at the times you chose.' }));
  });
});
