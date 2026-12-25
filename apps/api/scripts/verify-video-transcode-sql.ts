/**
 * verify-video-transcode-sql.ts — prove the video-transcode SQL on a REAL Postgres (2026-09-23).
 *
 * The jest specs pin statement SHAPES with mocked clients; they cannot prove Postgres agrees. This
 * does, on a throwaway database that already has the schema (`prisma db push` of this branch, or
 * master + the 20260923203000_video_transcode_jobs migration):
 *
 *   VIDEO_TRANSCODE_SQL_URL='postgresql://me@127.0.0.1:55432/vt_scratch' \
 *     npx ts-node --transpile-only scripts/verify-video-transcode-sql.ts
 *
 * REFUSES to run unless the database name contains "scratch" or "sandbox" AND the host is local.
 * It never reads DATABASE_URL, so a developer's .env pointed at production cannot be picked up.
 * It creates its own tenants/users/assets under a random run id and deletes them at the end.
 * Exit 0 = every check passed.
 *
 * What it proves:
 *   1. enqueue is idempotent per asset (the unique asset_id + ON CONFLICT DO NOTHING);
 *   2. two concurrent claims never take the same row (FOR UPDATE SKIP LOCKED), and every write
 *      after the claim is lease-conditional (another owner cannot finish it);
 *   3. the stale sweep re-queues once, then fails; a waiting row is given up after 24 h only when
 *      no conversion started for anybody in that time — with the naive-UTC clock agreeing with
 *      Prisma's timestamps;
 *   4. release() hands a running job back and returns the attempt;
 *   5. deleting an ASSET keeps its job row (asset_id → NULL) so a retained original is not orphaned;
 *   6. statusForAssets never returns another tenant's job;
 *   7. the emergency-content SQL catches a protected playlist, a tenant's emergency playlist, a
 *      screen's per-type emergency playlist and a screen's emergency media URL — and nothing else;
 *   8. the pipeline's conditional swap write matches NOTHING for an asset in a protected playlist;
 *   9. the whole-database reference scan finds a URL embedded in a template zone's config, in a
 *      template background and in another asset row; ignores the excluded history tables; and
 *      reports "unreferenced" once those references are gone;
 *  10. the retention claim leases a due original exactly once;
 *  11. (2026-10-05) a finished job whose asset still carries the upload's "converting" stamp is
 *      found by its JSON path (queued jobs, alert media and settled stamps are not), and
 *      settlePendingVerdict writes the finished verdict through Prisma, keeping the other keys;
 *  12. customers take turns: a video uploaded behind another customer's forty is next but one, a
 *      district and its schools are one customer, the order inside a customer is upload order,
 *      and two replicas claiming together serve two different customers;
 *  13. no video stays "converting" when nothing will convert it: an upload that never queued its
 *      conversion is found and queued, and with conversions switched off every waiting video is
 *      given up after 24 h and says so — while a worker back after an outage converts instead.
 */
import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'crypto';
import {
  VideoTranscodeService,
  TRANSCODE_STALE_MS,
  TRANSCODE_QUEUED_EXPIRY_MS,
} from '../src/storage/video-transcode/video-transcode.service';
import { VideoTranscodePipeline } from '../src/storage/video-transcode/video-transcode.pipeline';
import { VideoTranscodeWorker } from '../src/storage/video-transcode/video-transcode.worker';
import {
  scanForObjectReference,
  objectNeedle,
} from '../src/storage/video-transcode/object-references';

const url = process.env.VIDEO_TRANSCODE_SQL_URL || '';

function refuse(why: string): never {
  console.error(`REFUSING: ${why}`);
  process.exit(2);
}

let failures = 0;
function check(name: string, ok: boolean, detail?: unknown) {
  if (ok) console.log(`  ok   ${name}`);
  else {
    failures += 1;
    console.error(
      `  FAIL ${name}${detail === undefined ? '' : ` — ${JSON.stringify(detail)}`}`,
    );
  }
}

async function main() {
  if (!url) refuse('set VIDEO_TRANSCODE_SQL_URL to a scratch database');
  const parsed = new URL(url);
  const db = decodeURIComponent(parsed.pathname.replace(/^\//, ''));
  const local = ['localhost', '127.0.0.1', '::1', '[::1]'].includes(
    parsed.hostname,
  );
  if (!/scratch|sandbox/i.test(db))
    refuse(`database "${db}" is not a scratch/sandbox database`);
  if (!local) refuse(`host "${parsed.hostname}" is not local`);

  const client = new PrismaClient({ datasources: { db: { url } } });
  const [{ current_database: current }] = await client.$queryRawUnsafe<
    Array<{ current_database: string }>
  >('SELECT current_database()');
  if (current !== db) refuse(`connected to "${current}", expected "${db}"`);
  const [{ version }] =
    await client.$queryRawUnsafe<Array<{ version: string }>>(
      'SELECT version()',
    );
  const [{ tz }] = await client.$queryRawUnsafe<Array<{ tz: string }>>(
    `SELECT current_setting('TimeZone') AS tz`,
  );
  console.log(
    `database ${current} — ${version.split(',')[0]} — session TimeZone ${tz}`,
  );

  const prisma = { client } as any;
  const svc = new VideoTranscodeService(prisma);
  const pipeline = new VideoTranscodePipeline(prisma, {} as any);
  const run = randomUUID().slice(0, 8);
  const T = (n: string) => `vt-${run}-${n}`;
  // a, b, c: three customers. d: a district (d) with two schools (d1, d2).
  const tenants = [T('a'), T('b'), T('c'), T('d'), T('d1'), T('d2')];
  for (const id of tenants)
    await client.tenant.create({
      data: { id, name: id, slug: id, parentId: /-d\d$/.test(id) ? T('d') : null },
    });
  const users: Record<string, string> = {};
  for (const t of tenants) {
    const u = await client.user.create({
      data: {
        tenantId: t,
        email: `${t}@example.test`,
        passwordHash: 'x',
        role: 'SCHOOL_ADMIN' as any,
      },
    });
    users[t] = u.id;
  }
  const SUPA = 'https://example.supabase.co/storage/v1/object/public/assets/';
  const mkAsset = async (tenantId: string, n: string) => {
    const p = `${tenantId}/${randomUUID()}.mp4`;
    const a = await client.asset.create({
      data: {
        tenantId,
        uploadedByUserId: users[tenantId],
        fileUrl: `${SUPA}${p}`,
        mimeType: 'video/mp4',
        status: 'PUBLISHED',
        originalName: `${n}.mp4`,
        fileSize: 1000,
      },
    });
    return { ...a, path: p };
  };

  try {
    // ── 1. enqueue idempotent per asset ─────────────────────────────────────
    const a1 = await mkAsset(tenants[0], 'a1');
    await svc.enqueue({
      tenantId: tenants[0],
      assetId: a1.id,
      sourceUrl: a1.fileUrl,
      sourceBytes: 1000,
    });
    await svc.enqueue({
      tenantId: tenants[0],
      assetId: a1.id,
      sourceUrl: a1.fileUrl,
      sourceBytes: 1000,
    });
    check(
      'enqueue twice for one asset → exactly one row',
      (await client.videoTranscodeJob.count({ where: { assetId: a1.id } })) ===
        1,
    );

    // ── 2. concurrent claims never collide; writes are lease-conditional ────
    const a2 = await mkAsset(tenants[0], 'a2');
    await svc.enqueue({
      tenantId: tenants[0],
      assetId: a2.id,
      sourceUrl: a2.fileUrl,
      sourceBytes: 1000,
    });
    const [c1, c2, c3] = await Promise.all([
      svc.claimNext('owner-1'),
      svc.claimNext('owner-2'),
      svc.claimNext('owner-3'),
    ]);
    const claimed = [c1, c2, c3].filter(Boolean).map((c) => c!.id);
    check(
      'three concurrent claims over two queued rows → two distinct rows, one null',
      claimed.length === 2 && new Set(claimed).size === 2,
      claimed,
    );
    // Which two of the three won is up to Postgres; track each claim with its owner.
    const won = (
      [
        [c1, 'owner-1'],
        [c2, 'owner-2'],
        [c3, 'owner-3'],
      ] as const
    ).filter(([c]) => !!c) as unknown as Array<
      [NonNullable<typeof c1>, string]
    >;
    const [mine, owner] = won[0];
    check(
      'claim returns the asset + source it was queued with',
      [a1.id, a2.id].includes(mine.assetId!) && mine.sourceUrl.startsWith(SUPA),
    );
    check(
      'another owner cannot write progress on it',
      (await svc.saveProgress(mine.id, 'intruder', 50)) === false,
    );
    check(
      'another owner cannot finish it',
      (await svc.finish(mine.id, 'intruder', {
        status: 'failed',
        reason: 'x',
      })) === false,
    );
    check(
      'the owner can',
      (await svc.saveProgress(mine.id, owner, 50)) === true,
    );
    check(
      'heartbeat returns only rows this owner holds',
      (await svc.heartbeat(owner, [mine.id, 'nope'])).join() === mine.id,
    );

    // ── 3. stale sweep: re-queue once, then fail; queued expiry ─────────────
    const staleAt = new Date(Date.now() - TRANSCODE_STALE_MS - 60_000);
    await client.videoTranscodeJob.update({
      where: { id: mine.id },
      data: { heartbeatAt: staleAt },
    });
    let pw = await svc.pendingWork();
    check(
      'pendingWork sees the stale row (naive-UTC clock agrees with Prisma)',
      pw.stale === true,
      pw,
    );
    await svc.sweepStale();
    let row = await client.videoTranscodeJob.findUnique({
      where: { id: mine.id },
    });
    check(
      'first stall → re-queued',
      row?.status === 'queued' && row?.leaseOwner === null,
      row,
    );
    const again = await svc.claimNext('owner-9');
    check(
      're-claimed (attempt 2)',
      again?.id === mine.id && again?.attempts === 2,
      again,
    );
    await client.videoTranscodeJob.update({
      where: { id: mine.id },
      data: { heartbeatAt: staleAt },
    });
    await svc.sweepStale();
    row = await client.videoTranscodeJob.findUnique({ where: { id: mine.id } });
    check(
      'second stall → failed (stalled), asset untouched',
      row?.status === 'failed' && row?.reason === 'stalled',
      row,
    );
    const fresh = await client.asset.findUnique({
      where: { id: mine.assetId! },
    });
    check(
      'a failed job never changed the asset',
      fresh?.fileUrl === mine.sourceUrl,
    );

    const a3 = await mkAsset(tenants[0], 'a3');
    await svc.enqueue({
      tenantId: tenants[0],
      assetId: a3.id,
      sourceUrl: a3.fileUrl,
      sourceBytes: 1000,
    });
    await client.videoTranscodeJob.update({
      where: { assetId: a3.id },
      data: {
        createdAt: new Date(Date.now() - TRANSCODE_QUEUED_EXPIRY_MS - 60_000),
      },
    });
    await svc.sweepStale();
    row = await client.videoTranscodeJob.findUnique({
      where: { assetId: a3.id },
    });
    check(
      'a queued row older than 24 h is KEPT while the queue moves (conversions started today)',
      row?.status === 'queued',
      row,
    );
    const anHourTooLong = new Date(
      Date.now() - TRANSCODE_QUEUED_EXPIRY_MS - 60 * 60_000,
    );
    await client.videoTranscodeJob.updateMany({
      where: { startedAt: { not: null } },
      data: { startedAt: anHourTooLong },
    });
    await svc.sweepStale();
    row = await client.videoTranscodeJob.findUnique({
      where: { assetId: a3.id },
    });
    check(
      '…and expires once no conversion has started for anybody in 24 h',
      row?.status === 'failed' && row?.reason === 'expired',
      row,
    );

    // ── 4. release hands back + returns the attempt ─────────────────────────
    const [other, otherOwner] = won[1];
    const released = await svc.release(otherOwner);
    row = await client.videoTranscodeJob.findUnique({
      where: { id: other.id },
    });
    check(
      'release() → queued, attempt given back',
      released === 1 && row?.status === 'queued' && row?.attempts === 0,
      row,
    );

    // ── 5. deleting the asset keeps the job row ─────────────────────────────
    const a4 = await mkAsset(tenants[0], 'a4');
    await svc.enqueue({
      tenantId: tenants[0],
      assetId: a4.id,
      sourceUrl: a4.fileUrl,
      sourceBytes: 1000,
    });
    const j4 = await client.videoTranscodeJob.findUnique({
      where: { assetId: a4.id },
    });
    await client.asset.delete({ where: { id: a4.id } });
    row = await client.videoTranscodeJob.findUnique({ where: { id: j4!.id } });
    check(
      'asset deleted → job row survives with asset_id NULL (ON DELETE SET NULL)',
      !!row && row.assetId === null,
      row,
    );

    // ── 6. statusForAssets is tenant-bound ──────────────────────────────────
    const b1 = await mkAsset(tenants[1], 'b1');
    await svc.enqueue({
      tenantId: tenants[1],
      assetId: b1.id,
      sourceUrl: b1.fileUrl,
      sourceBytes: 1000,
    });
    const seenByA = await svc.statusForAssets(tenants[0], [a1.id, b1.id]);
    check(
      'tenant A asking for its asset AND tenant B’s gets only its own',
      seenByA.length === 1 && seenByA[0].assetId === a1.id,
      seenByA,
    );

    // ── 7. emergency-content SQL ────────────────────────────────────────────
    const e = await Promise.all(
      [
        'protected',
        'tenantEmergency',
        'screenPlaylist',
        'screenUrl',
        'plain',
      ].map((n) => mkAsset(tenants[0], n)),
    );
    const [pProt, pTen, pScr, pPlain] = await Promise.all(
      ['prot', 'ten', 'scr', 'plain'].map((n, i) =>
        client.playlist.create({
          data: {
            tenantId: tenants[0],
            name: `${n}-${run}`,
            isProtected: i === 0,
          },
        }),
      ),
    );
    await client.playlistItem.createMany({
      data: [
        {
          playlistId: pProt.id,
          assetId: e[0].id,
          durationMs: 1000,
          sequenceOrder: 0,
        },
        {
          playlistId: pTen.id,
          assetId: e[1].id,
          durationMs: 1000,
          sequenceOrder: 0,
        },
        {
          playlistId: pScr.id,
          assetId: e[2].id,
          durationMs: 1000,
          sequenceOrder: 0,
        },
        {
          playlistId: pPlain.id,
          assetId: e[4].id,
          durationMs: 1000,
          sequenceOrder: 0,
        },
      ],
    });
    await client.tenant.update({
      where: { id: tenants[1] },
      data: { emergencyPlaylistId: pTen.id },
    }); // another tenant names it
    const screen = await client.screen.create({
      data: {
        tenantId: tenants[0],
        name: `scr-${run}`,
        deviceFingerprint: `fp-${run}`,
        emergencyWeatherPlaylistId: pScr.id,
        emergencyLockdownAssetUrl: e[3].fileUrl,
      } as any,
    });
    const verdicts = await Promise.all(
      e.map((a) => pipeline.isEmergencyContent(a.id, a.fileUrl)),
    );
    check(
      'emergency SQL: protected playlist item → emergency',
      verdicts[0] === true,
    );
    check(
      'emergency SQL: item of a playlist a TENANT (even another one) names → emergency',
      verdicts[1] === true,
    );
    check(
      'emergency SQL: item of a screen’s per-type emergency playlist → emergency',
      verdicts[2] === true,
    );
    check(
      'emergency SQL: a screen’s emergency media URL → emergency',
      verdicts[3] === true,
    );
    check(
      'emergency SQL: an item of an ordinary playlist → NOT emergency',
      verdicts[4] === false,
    );

    // ── 8. the conditional swap write refuses a protected-playlist asset ────
    const swapProt = await client.asset.updateMany({
      where: {
        id: e[0].id,
        tenantId: tenants[0],
        fileUrl: e[0].fileUrl,
        playlistItems: { none: { playlist: { isProtected: true } } },
      },
      data: { fileUrl: `${SUPA}${tenants[0]}/optimized/x.mp4` },
    });
    const swapPlain = await client.asset.updateMany({
      where: {
        id: e[4].id,
        tenantId: tenants[0],
        fileUrl: e[4].fileUrl,
        playlistItems: { none: { playlist: { isProtected: true } } },
      },
      data: { fileSize: 999 },
    });
    check(
      'swap write on a protected-playlist asset matches NOTHING',
      swapProt.count === 0,
    );
    check('swap write on an ordinary asset matches it', swapPlain.count === 1);
    const swapStale = await client.asset.updateMany({
      where: {
        id: e[4].id,
        tenantId: tenants[0],
        fileUrl: 'https://elsewhere/old.mp4',
        playlistItems: { none: { playlist: { isProtected: true } } },
      },
      data: { fileSize: 1 },
    });
    check(
      'swap write whose source URL no longer matches → nothing',
      swapStale.count === 0,
    );

    // ── 9. the whole-database reference scan ────────────────────────────────
    const orig = await mkAsset(tenants[0], 'orig');
    const needle = objectNeedle(orig.path)!;
    let scan = await scanForObjectReference(prisma, needle);
    check(
      'the asset row itself references its own file (sanity)',
      scan.status === 'referenced' && scan.table === 'assets',
      scan,
    );
    // Swap it away, as the pipeline does.
    await client.asset.update({
      where: { id: orig.id },
      data: { fileUrl: `${SUPA}${tenants[0]}/optimized/${randomUUID()}.mp4` },
    });
    await client.auditLog.create({
      data: {
        tenantId: tenants[0],
        action: 'ASSET_VIDEO_OPTIMIZED',
        targetType: 'Asset',
        targetId: orig.id,
        details: JSON.stringify({ originalUrl: orig.fileUrl }),
      },
    });
    await client.videoTranscodeJob.create({
      data: {
        tenantId: tenants[0],
        assetId: orig.id,
        sourceUrl: orig.fileUrl,
        status: 'done',
      },
    });
    scan = await scanForObjectReference(prisma, needle);
    check(
      'only history tables (audit_logs, video_transcode_jobs) name it → UNREFERENCED',
      scan.status === 'unreferenced',
      scan,
    );
    const tpl = await client.template.create({
      data: { name: `tpl-${run}`, tenantId: tenants[0] } as any,
    });
    const zone = await client.templateZone.create({
      data: {
        templateId: tpl.id,
        name: 'Video',
        widgetType: 'VIDEO',
        defaultConfig: JSON.stringify({ assetUrl: orig.fileUrl, muted: true }),
      } as any,
    });
    scan = await scanForObjectReference(prisma, needle);
    check(
      'a template zone that embedded the URL BY VALUE → referenced (template_zones.default_config)',
      scan.status === 'referenced' &&
        scan.table === 'template_zones' &&
        scan.column === 'default_config',
      scan,
    );
    await client.templateZone.delete({ where: { id: zone.id } });
    await client.template.update({
      where: { id: tpl.id },
      data: {
        bgImage: `https://example.supabase.co/storage/v1/render/image/public/assets/${orig.path}?width=1920`,
      } as any,
    });
    scan = await scanForObjectReference(prisma, needle);
    check(
      'a transformed-image URL of the object in templates.bg_image → referenced',
      scan.status === 'referenced' && scan.table === 'templates',
      scan,
    );
    await client.template.delete({ where: { id: tpl.id } });
    await client.screen.update({
      where: { id: screen.id },
      data: { emergencyHoldPortraitAssetUrl: orig.fileUrl } as any,
    });
    scan = await scanForObjectReference(prisma, needle);
    check(
      'a screen’s emergency media column → referenced',
      scan.status === 'referenced' && scan.table === 'screens',
      scan,
    );
    await client.screen.update({
      where: { id: screen.id },
      data: { emergencyHoldPortraitAssetUrl: null } as any,
    });
    scan = await scanForObjectReference(prisma, needle);
    check(
      'references removed → UNREFERENCED again',
      scan.status === 'unreferenced',
      scan,
    );
    const bad = await scanForObjectReference(prisma, 'short');
    check(
      'a non-unique needle is refused (unknown), never "unreferenced"',
      bad.status === 'unknown',
      bad,
    );

    // ── 10. retention claim ─────────────────────────────────────────────────
    await client.videoTranscodeJob.updateMany({
      where: { assetId: orig.id },
      data: { originalDeleteAfter: new Date(Date.now() - 60_000) },
    });
    pw = await svc.pendingWork();
    check('pendingWork sees a due original', pw.originalDue === true, pw);
    const [d1, d2] = await Promise.all([
      svc.claimDueOriginal(),
      svc.claimDueOriginal(),
    ]);
    const dueClaims = [d1, d2].filter((d) => d && d.assetId === orig.id);
    check(
      'two concurrent retention claims → the due original is leased once',
      dueClaims.length === 1,
      [d1, d2],
    );
    row = await client.videoTranscodeJob.findUnique({
      where: { assetId: orig.id },
    });
    check(
      'the lease pushed original_delete_after into the future',
      !!row?.originalDeleteAfter &&
        row.originalDeleteAfter.getTime() > Date.now(),
      row,
    );
    await svc.markOriginalDeleted(row!.id);
    row = await client.videoTranscodeJob.findUnique({
      where: { assetId: orig.id },
    });
    check('markOriginalDeleted stamps it', !!row?.originalDeletedAt, row);

    // ── 11. (2026-10-05) the upload's "converting" stamp never outlives a finished job ──
    // The stale sweep ends jobs (stalled / expired) that never reach the pipeline's
    // exit, so the worker asks finishedJobsWithPendingVerdict() — a JSON-path filter
    // on assets.processing_meta joined by id AND tenant — and settles each one.
    const PENDING = {
      version: 1,
      ready: false,
      pending: true,
      issues: ['codec', 'hdr'],
      checkedAt: new Date().toISOString(),
    };
    const withJob = async (
      n: string,
      screen: unknown,
      job: { status: string; reason: string | null },
    ) => {
      const a = await mkAsset(tenants[1], n);
      await client.asset.update({
        where: { id: a.id },
        data: { processingMeta: { probe: { codec: 'hevc' }, screen } as any },
      });
      await client.videoTranscodeJob.create({
        data: {
          tenantId: tenants[1],
          assetId: a.id,
          sourceUrl: a.fileUrl,
          status: job.status,
          reason: job.reason,
          finishedAt: job.status === 'queued' ? null : new Date(),
        },
      });
      return a;
    };
    const stalled = await withJob('stalled', PENDING, { status: 'failed', reason: 'stalled' });
    const stillQueued = await withJob('queued', PENDING, { status: 'queued', reason: null });
    const alert = await withJob('alert', PENDING, { status: 'skipped', reason: 'emergency-content' });
    const settledAlready = await withJob(
      'settled',
      { ...PENDING, pending: undefined, error: 'ffmpeg-failed' },
      { status: 'failed', reason: 'ffmpeg-failed' },
    );
    const pendingRows = (await svc.finishedJobsWithPendingVerdict(500)).filter((r) =>
      [stalled.id, stillQueued.id, alert.id, settledAlready.id].includes(r.assetId),
    );
    check(
      'finishedJobsWithPendingVerdict finds the FINISHED job whose asset still says "converting" — and only it',
      pendingRows.length === 1 && pendingRows[0].assetId === stalled.id && pendingRows[0].reason === 'stalled',
      pendingRows,
    );
    const outcome = await pipeline.settlePendingVerdict(
      { id: pendingRows[0]?.id ?? 'none', tenantId: tenants[1], assetId: stalled.id },
      { reason: 'stalled' },
    );
    const settledRow = await client.asset.findUnique({ where: { id: stalled.id } });
    const verdict = (settledRow?.processingMeta as any)?.screen;
    check(
      'settlePendingVerdict writes the finished verdict through Prisma: not ready, the issues, the reason, NO pending — the probe facts kept',
      outcome === 'settled' &&
        verdict?.ready === false &&
        verdict?.pending === undefined &&
        verdict?.error === 'stalled' &&
        JSON.stringify(verdict?.issues) === JSON.stringify(['codec', 'hdr']) &&
        (settledRow?.processingMeta as any)?.probe?.codec === 'hevc',
      { outcome, meta: settledRow?.processingMeta },
    );
    check(
      '…and the next query no longer finds it (idempotent)',
      !(await svc.finishedJobsWithPendingVerdict(500)).some((r) => r.assetId === stalled.id),
    );
    check(
      'an asset whose job is still QUEUED is left "converting" (the job will stamp it)',
      (await pipeline.settlePendingVerdict(
        { id: 'some-other-job', tenantId: tenants[1], assetId: stillQueued.id },
        { reason: 'stalled' },
      )) === 'job-active',
    );

    // ── 12. customers take turns ────────────────────────────────────────────
    const clearJobs = () =>
      client.videoTranscodeJob.deleteMany({
        where: { tenantId: { in: tenants } },
      });
    const [A, B, C, , D1, D2] = tenants;
    let minute = 0;
    /** Queue one more video, a minute after the one before it. */
    const queue = async (tenantId: string, n: string) => {
      const a = await mkAsset(tenantId, n);
      await client.videoTranscodeJob.create({
        data: {
          tenantId,
          assetId: a.id,
          sourceUrl: a.fileUrl,
          createdAt: new Date(Date.now() - 600 * 60_000 + ++minute * 60_000),
        },
      });
      names.set(a.id, n);
    };
    const names = new Map<string, string>();
    /** Convert everything that waits, one after the other; the order it ran in. */
    const drain = async () => {
      const ran: string[] = [];
      for (;;) {
        const job = await svc.claimNext('drain');
        if (!job) return ran;
        ran.push(names.get(job.assetId!)!);
        await svc.finish(job.id, 'drain', { status: 'done', reason: 'swapped' });
      }
    };

    await clearJobs();
    for (let i = 1; i <= 20; i++) await queue(D1, `d1-${i}`);
    for (let i = 1; i <= 20; i++) await queue(D2, `d2-${i}`);
    await queue(B, 'b-only');
    let ran = await drain();
    check(
      'one video behind a district’s forty is converted second, not forty-first',
      ran.length === 41 && ran[1] === 'b-only',
      ran.slice(0, 4),
    );
    check(
      '…and the district’s own videos, both schools together, keep their upload order',
      ran.filter((n) => n !== 'b-only').join() ===
        [
          ...Array.from({ length: 20 }, (_, i) => `d1-${i + 1}`),
          ...Array.from({ length: 20 }, (_, i) => `d2-${i + 1}`),
        ].join(),
      ran,
    );

    await clearJobs();
    for (const n of ['a1', 'a2', 'a3']) await queue(A, n);
    for (const n of ['b1', 'b2', 'b3']) await queue(B, n);
    await queue(C, 'c1');
    ran = await drain();
    check(
      'three customers waiting → one each in turn, whoever was served longest ago first',
      ran.join() === 'a1,b1,c1,a2,b2,a3,b3',
      ran,
    );
    await queue(B, 'b4');
    await queue(C, 'c2');
    await queue(A, 'a4');
    ran = await drain();
    check(
      '…and the turn carries over: c was served longest ago, then a, then b',
      ran.join() === 'c2,a4,b4',
      ran,
    );

    // Bad data on purpose: two locations that name each other as the account above.
    const parents = (a: string | null, b: string | null) =>
      Promise.all([
        client.tenant.update({ where: { id: A }, data: { parentId: a } }),
        client.tenant.update({ where: { id: B }, data: { parentId: b } }),
      ]);
    await parents(B, A);
    await queue(A, 'a5');
    ran = await drain();
    await parents(null, null);
    check('a location that no account tree holds is still converted', ran.join() === 'a5', ran);

    let together = 0;
    let sameCustomer = 0;
    for (let round = 0; round < 25; round++) {
      await clearJobs();
      for (const n of ['a1', 'a2', 'a3']) await queue(A, n);
      await queue(B, 'b1');
      const pair = await Promise.all([
        svc.claimNext('replica-1'),
        svc.claimNext('replica-2'),
      ]);
      const got = pair.map((j) => names.get(j?.assetId ?? '') ?? 'nothing').sort();
      if (got.join() === 'a1,b1') together += 1;
      await clearJobs();
      for (const n of ['a1', 'a2', 'a3']) await queue(A, n);
      const own = await Promise.all([
        svc.claimNext('replica-1'),
        svc.claimNext('replica-2'),
      ]);
      const gotOwn = own.map((j) => names.get(j?.assetId ?? '') ?? 'nothing').sort();
      if (gotOwn.join() === 'a1,a2') sameCustomer += 1;
    }
    check(
      'two replicas claiming together, two customers waiting → the first video of each (25 of 25 rounds)',
      together === 25,
      together,
    );
    check(
      '…only one customer waiting → its first two videos, never the same one (25 of 25 rounds)',
      sameCustomer === 25,
      sameCustomer,
    );

    // ── 13. no "converting" without a conversion ────────────────────────────
    await clearJobs();
    const stamped = async (n: string, screen: unknown, ageMs: number) => {
      const a = await mkAsset(C, n);
      await client.asset.update({
        where: { id: a.id },
        data: {
          processingMeta: { screen } as any,
          createdAt: new Date(Date.now() - ageMs),
        },
      });
      return a;
    };
    const HOUR = 60 * 60_000;
    const lost = await stamped('lost', PENDING, HOUR);
    const justNow = await stamped('just-now', PENDING, 60_000);
    const safe = await stamped('safe', { version: 1, ready: true, checkedAt: 'x' }, HOUR);
    const mineOnly = (rows: Array<{ assetId: string }>) =>
      rows.map((r) => r.assetId).filter((id) => [lost.id, justNow.id, safe.id].includes(id));
    check(
      'an upload marked "converting" an hour ago with no job → found; a minute ago, or screen-safe → not',
      mineOnly(await svc.forgottenUploads()).join() === lost.id,
    );
    const worker = new VideoTranscodeWorker(svc, pipeline, {} as any, prisma);
    await worker.repairForgotten();
    row = await client.videoTranscodeJob.findUnique({ where: { assetId: lost.id } });
    check(
      '…the worker queues it, once',
      row?.status === 'queued' &&
        row.tenantId === C &&
        row.sourceUrl === lost.fileUrl &&
        mineOnly(await svc.forgottenUploads()).length === 0,
      row,
    );

    // More waiting videos than one settling read returns.
    const waiting: string[] = [];
    for (let i = 0; i < 230; i++) waiting.push((await stamped(`w${i}`, PENDING, 30 * HOUR)).id);
    await client.videoTranscodeJob.createMany({
      data: waiting.map((assetId) => ({
        tenantId: C,
        assetId,
        sourceUrl: 'https://example.test/w.mp4',
        createdAt: new Date(Date.now() - 30 * HOUR),
      })),
    });
    const saying = async () => {
      const rows = await client.asset.findMany({ where: { id: { in: waiting } } });
      const screens = rows.map((r) => (r.processingMeta as any)?.screen);
      return {
        converting: screens.filter((s) => s?.pending).length,
        couldNotRun: screens.filter((s) => s?.ready === false && s?.error === 'expired').length,
      };
    };
    const back = new VideoTranscodeWorker(
      svc,
      {
        ffmpegAvailable: async () => true,
        // Handed back to the queue: this proof converts nothing.
        process: async () => ({ status: 'failed', reason: 'aborted' }),
      } as any,
      {} as any,
      prisma,
    );
    const { claimed: first } = await back.tick();
    await svc.sweepStale();
    check(
      'a worker back after 30 h of outage claims a video, and gives none of the others up',
      first && (await saying()).converting === 230,
      await saying(),
    );
    const switchWas = process.env.VIDEO_TRANSCODE_DISABLED;
    process.env.VIDEO_TRANSCODE_DISABLED = '1';
    try {
      await worker.repairForgotten();
      check(
        'conversions switched off an hour ago → nothing given up yet',
        (await saying()).converting === 230,
        await saying(),
      );
      await svc.release(back.owner);
      await client.videoTranscodeJob.updateMany({
        where: { startedAt: { not: null } },
        data: { startedAt: anHourTooLong },
      });
      await worker.repairForgotten();
      const after = await saying();
      check(
        '…for 24 h → every one of the 230 waiting videos says it could not be converted, none says "converting"',
        after.converting === 0 && after.couldNotRun === 230,
        after,
      );
    } finally {
      if (switchWas === undefined) delete process.env.VIDEO_TRANSCODE_DISABLED;
      else process.env.VIDEO_TRANSCODE_DISABLED = switchWas;
    }
  } finally {
    // Clean up everything this run made (audit rows are append-only by trigger in prod; best effort).
    await client.videoTranscodeJob
      .deleteMany({ where: { tenantId: { in: tenants } } })
      .catch(() => undefined);
    await client.screen
      .deleteMany({ where: { tenantId: { in: tenants } } })
      .catch(() => undefined);
    await client.playlistItem
      .deleteMany({ where: { playlist: { tenantId: { in: tenants } } } })
      .catch(() => undefined);
    await client.playlist
      .deleteMany({ where: { tenantId: { in: tenants } } })
      .catch(() => undefined);
    await client.template
      .deleteMany({ where: { tenantId: { in: tenants } } as any })
      .catch(() => undefined);
    await client.asset
      .deleteMany({ where: { tenantId: { in: tenants } } })
      .catch(() => undefined);
    await client.auditLog
      .deleteMany({ where: { tenantId: { in: tenants } } })
      .catch(() => undefined);
    await client.user
      .deleteMany({ where: { tenantId: { in: tenants } } })
      .catch(() => undefined);
    for (const where of [{ parentId: { not: null } }, {}])
      await client.tenant
        .deleteMany({ where: { id: { in: tenants }, ...where } })
        .catch(() => undefined);
    await client.$disconnect();
  }
  if (failures) {
    console.error(`\n${failures} check(s) FAILED`);
    process.exit(1);
  }
  console.log('\nall checks passed');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
