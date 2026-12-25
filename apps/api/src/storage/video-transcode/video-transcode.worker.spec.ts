/**
 * VideoTranscodeWorker — claim discipline, lease loss, shutdown hand-back and
 * the ONLY destructive step in the feature: deleting a swapped-out original
 * (2026-09-23). The service and pipeline are fakes; the SQL itself is proven on
 * a real Postgres by scripts/verify-video-transcode-sql.ts.
 */
import {
  VideoTranscodeWorker,
  nextTranscodePollDelay,
  TRANSCODE_POLL_BASE_MS,
  TRANSCODE_POLL_IDLE_CEILING_MS,
  TRANSCODE_REPAIR_EVERY_MS,
  TRANSCODE_REPAIR_FIRST_MS,
} from './video-transcode.worker';
import {
  ORIGINAL_RECHECK_MS,
  ORIGINAL_UNKNOWN_RECHECK_MS,
  type ClaimedTranscodeJob,
  type TranscodeOutcome,
} from './video-transcode.service';

const JOB: ClaimedTranscodeJob = {
  id: 'job-1',
  tenantId: 'tenant-1',
  assetId: 'asset-1',
  sourceUrl:
    'https://example.supabase.co/storage/v1/object/public/assets/tenant-1/0f6b1c2d-3e4f-4a5b-8c9d-0e1f2a3b4c5d.mp4',
  sourceBytes: 1000,
  attempts: 1,
};

function makeJobs(over: Partial<Record<string, any>> = {}) {
  return {
    pendingWork: jest.fn(async () => ({
      queued: true,
      stale: false,
      originalDue: false,
    })),
    sweepStale: jest.fn(async () => ({ requeued: 0, failed: 0, expired: 0 })),
    claimNext: jest.fn(async () => JOB),
    heartbeat: jest.fn(async (_o: string, ids: string[]) => ids),
    saveProgress: jest.fn(async () => true),
    finish: jest.fn(async () => true),
    release: jest.fn(async () => 1),
    claimDueOriginal: jest.fn(async () => null),
    markOriginalDeleted: jest.fn(async () => undefined),
    deferOriginal: jest.fn(async () => undefined),
    finishedJobsWithPendingVerdict: jest.fn(async () => []),
    forgottenUploads: jest.fn(async () => []),
    enqueue: jest.fn(async () => true),
    onQueued: jest.fn(() => () => undefined),
    ...over,
  } as any;
}

function makeWorker(
  opts: {
    jobs?: any;
    process?: (job: ClaimedTranscodeJob, ctx: any) => Promise<TranscodeOutcome>;
    ffmpeg?: boolean;
    storage?: any;
  } = {},
) {
  const jobs = opts.jobs ?? makeJobs();
  const pipeline = {
    ffmpegAvailable: jest.fn(async () => opts.ffmpeg ?? true),
    remuxKeptOriginal: jest.fn(() => Promise.resolve()),
    process: jest.fn(
      opts.process ??
        (async () =>
          ({
            status: 'done',
            reason: 'swapped',
            outputUrl: 'u',
            outputBytes: 10,
          }) as TranscodeOutcome),
    ),
  } as any;
  const storage =
    opts.storage ??
    ({
      extractPath: (u: string) => u.split('/public/assets/')[1] ?? null,
      delete: jest.fn(async () => undefined),
      assertObjectExists: jest.fn(async () => {
        throw new Error('gone');
      }),
    } as any);
  const prisma = {
    client: { auditLog: { create: jest.fn(async () => ({})) } },
  } as any;
  const worker = new VideoTranscodeWorker(jobs, pipeline, storage, prisma);
  return { worker, jobs, pipeline, storage, prisma };
}

describe('nextTranscodePollDelay', () => {
  it('base after work, doubling while idle, capped', () => {
    expect(nextTranscodePollDelay(40_000, true)).toBe(TRANSCODE_POLL_BASE_MS);
    expect(nextTranscodePollDelay(TRANSCODE_POLL_BASE_MS, false)).toBe(
      TRANSCODE_POLL_BASE_MS * 2,
    );
    expect(nextTranscodePollDelay(50_000, false)).toBe(
      TRANSCODE_POLL_IDLE_CEILING_MS,
    );
  });
});

describe('VideoTranscodeWorker.tick — one transcode per replica', () => {
  it('claims one job and runs it; a second tick while busy claims nothing', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const { worker, jobs, pipeline } = makeWorker({
      process: async () => {
        await gate;
        return { status: 'done', reason: 'swapped' };
      },
    });
    expect(await worker.tick()).toEqual({ claimed: true });
    expect(worker.busy).toBe(true);
    expect(await worker.tick()).toEqual({ claimed: false });
    expect(jobs.claimNext).toHaveBeenCalledTimes(1);
    release();
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));
    expect(pipeline.process).toHaveBeenCalledTimes(1);
    expect(jobs.finish).toHaveBeenCalledWith('job-1', worker.owner, {
      status: 'done',
      reason: 'swapped',
    });
    expect(worker.busy).toBe(false);
  });

  it('claims NOTHING on a replica without ffmpeg (the rows wait for one that has it)', async () => {
    const { worker, jobs } = makeWorker({ ffmpeg: false });
    expect(await worker.tick()).toEqual({ claimed: false });
    expect(await worker.tick()).toEqual({ claimed: false });
    expect(jobs.claimNext).not.toHaveBeenCalled();
  });

  it('looks for ffmpeg again after a look that found none, and never after one that did', async () => {
    const { worker, jobs, pipeline } = makeWorker({ process: async () => ({ status: 'failed', reason: 'aborted' }) });
    pipeline.ffmpegAvailable.mockResolvedValueOnce(false);
    expect(await worker.tick()).toEqual({ claimed: false });
    expect(await worker.tick()).toEqual({ claimed: true });
    await new Promise((r) => setImmediate(r));
    expect(await worker.tick()).toEqual({ claimed: true });
    expect(pipeline.ffmpegAvailable).toHaveBeenCalledTimes(2);
    expect(jobs.claimNext).toHaveBeenCalledTimes(2);
  });

  it('claims BEFORE it sweeps: back after a day-long outage, it converts what waited instead of giving it up', async () => {
    const order: string[] = [];
    const jobs = makeJobs({
      pendingWork: jest.fn(async () => ({ queued: true, stale: true, originalDue: false })),
      claimNext: jest.fn(async () => {
        order.push('claim');
        return JOB;
      }),
      sweepStale: jest.fn(async () => {
        order.push('sweep');
        return { requeued: 0, failed: 0, expired: 0 };
      }),
    });
    const { worker } = makeWorker({ jobs });
    await worker.tick();
    expect(order).toEqual(['claim', 'sweep']);
  });

  it('an idle replica pays one cheap read and nothing else', async () => {
    const jobs = makeJobs({
      pendingWork: jest.fn(async () => ({
        queued: false,
        stale: false,
        originalDue: false,
      })),
    });
    const { worker, pipeline } = makeWorker({ jobs });
    expect(await worker.tick()).toEqual({ claimed: false });
    expect(jobs.claimNext).not.toHaveBeenCalled();
    expect(jobs.sweepStale).not.toHaveBeenCalled();
    expect(pipeline.ffmpegAvailable).not.toHaveBeenCalled();
  });

  it('sweeps stale jobs when the probe says so', async () => {
    const jobs = makeJobs({
      pendingWork: jest.fn(async () => ({
        queued: false,
        stale: true,
        originalDue: false,
      })),
    });
    const { worker } = makeWorker({ jobs });
    await worker.tick();
    expect(jobs.sweepStale).toHaveBeenCalledTimes(1);
  });

  // 2026-10-05 — a job the sweep ENDS never reaches the pipeline's exit, which
  // is where every other job settles its upload's "converting" stamp.
  it('after a sweep that ENDED jobs, their assets’ "converting" stamps are settled through the pipeline', async () => {
    const jobs = makeJobs({
      pendingWork: jest.fn(async () => ({ queued: false, stale: true, originalDue: false })),
      sweepStale: jest.fn(async () => ({ requeued: 0, failed: 1, expired: 1 })),
      finishedJobsWithPendingVerdict: jest.fn(async () => [
        { id: 'job-9', tenantId: 'tenant-1', assetId: 'asset-9', reason: 'stalled' },
        { id: 'job-8', tenantId: 'tenant-2', assetId: 'asset-8', reason: 'expired' },
      ]),
    });
    const { worker, pipeline } = makeWorker({ jobs });
    pipeline.settlePendingVerdict = jest.fn(async () => 'settled');
    await worker.tick();
    expect(pipeline.settlePendingVerdict.mock.calls).toEqual([
      [{ id: 'job-9', tenantId: 'tenant-1', assetId: 'asset-9' }, { reason: 'stalled' }],
      [{ id: 'job-8', tenantId: 'tenant-2', assetId: 'asset-8' }, { reason: 'expired' }],
    ]);
  });

  it('a sweep that only RE-QUEUED (or found nothing) settles nothing — those jobs are still converting', async () => {
    const jobs = makeJobs({
      pendingWork: jest.fn(async () => ({ queued: false, stale: true, originalDue: false })),
      sweepStale: jest.fn(async () => ({ requeued: 2, failed: 0, expired: 0 })),
      finishedJobsWithPendingVerdict: jest.fn(async () => []),
    });
    const { worker } = makeWorker({ jobs });
    await worker.tick();
    expect(jobs.finishedJobsWithPendingVerdict).not.toHaveBeenCalled();
  });

  it('settles every verdict, however many: a full read is followed by another', async () => {
    let left = 450;
    const jobs = makeJobs({
      finishedJobsWithPendingVerdict: jest.fn(async (limit: number) =>
        Array.from({ length: Math.min(limit, left) }, (_, i) => ({
          id: `job-${left - i}`,
          tenantId: 'tenant-1',
          assetId: `asset-${left - i}`,
          status: 'failed',
          reason: 'expired',
        })),
      ),
    });
    const { worker, pipeline } = makeWorker({ jobs });
    pipeline.settlePendingVerdict = jest.fn(async () => {
      left -= 1;
      return 'settled';
    });
    expect(await worker.settleSweptVerdicts()).toBe(450);
    expect(left).toBe(0);
  });

  it('…and stops when a full read settles nothing (the database refuses the writes)', async () => {
    const jobs = makeJobs({
      finishedJobsWithPendingVerdict: jest.fn(async (limit: number) =>
        Array.from({ length: limit }, (_, i) => ({
          id: `job-${i}`,
          tenantId: 'tenant-1',
          assetId: `asset-${i}`,
          status: 'failed',
          reason: 'expired',
        })),
      ),
    });
    const { worker, pipeline } = makeWorker({ jobs });
    pipeline.settlePendingVerdict = jest.fn(async () => 'failed');
    expect(await worker.settleSweptVerdicts()).toBe(0);
    expect(jobs.finishedJobsWithPendingVerdict).toHaveBeenCalledTimes(1);
  });

  it('a CONVERTED video still marked "converting" is settled as ready, never as failed', async () => {
    const jobs = makeJobs({
      finishedJobsWithPendingVerdict: jest.fn(async () => [
        { id: 'job-7', tenantId: 'tenant-1', assetId: 'asset-7', status: 'done', reason: 'swapped' },
      ]),
    });
    const { worker, pipeline } = makeWorker({ jobs });
    pipeline.settlePendingVerdict = jest.fn(async () => 'settled');
    await worker.settleSweptVerdicts();
    expect(pipeline.settlePendingVerdict).toHaveBeenCalledWith(
      { id: 'job-7', tenantId: 'tenant-1', assetId: 'asset-7' },
      { reason: 'swapped' },
      [], // no issues left: `{ ready: true }`
    );
  });

  it('settling never throws out of the tick', async () => {
    const jobs = makeJobs({
      finishedJobsWithPendingVerdict: jest.fn(async () => {
        throw new Error('db down');
      }),
    });
    const { worker } = makeWorker({ jobs });
    await expect(worker.settleSweptVerdicts()).resolves.toBe(0);
  });

  it('a tick that throws never throws out of the loop', async () => {
    const jobs = makeJobs({
      pendingWork: jest.fn(async () => {
        throw new Error('db down');
      }),
    });
    const { worker } = makeWorker({ jobs });
    await expect(worker.tick()).resolves.toEqual({ claimed: false });
  });
});

describe('VideoTranscodeWorker.repairForgotten — no video stays "converting" when nothing will convert it', () => {
  const was = { off: process.env.VIDEO_TRANSCODE_DISABLED, env: process.env.NODE_ENV };
  afterEach(() => {
    jest.useRealTimers();
    if (was.off === undefined) delete process.env.VIDEO_TRANSCODE_DISABLED;
    else process.env.VIDEO_TRANSCODE_DISABLED = was.off;
    process.env.NODE_ENV = was.env;
  });

  it('a replica that converts gives nothing up; one without ffmpeg looks for what waited in vain, and settles it', async () => {
    const able = makeWorker();
    await able.worker.repairForgotten();
    expect(able.jobs.sweepStale).not.toHaveBeenCalled();
    expect(able.jobs.finishedJobsWithPendingVerdict).toHaveBeenCalledTimes(1);

    const unable = makeWorker({ ffmpeg: false });
    await unable.worker.repairForgotten();
    expect(unable.jobs.sweepStale).toHaveBeenCalledTimes(1);
    expect(unable.jobs.finishedJobsWithPendingVerdict).toHaveBeenCalledTimes(1);
  });

  it('an upload that never queued its conversion is queued now', async () => {
    const lost = { tenantId: 't1', assetId: 'a1', sourceUrl: 'https://x/a1.mp4', sourceBytes: 5 };
    const jobs = makeJobs({ forgottenUploads: jest.fn(async () => [lost]) });
    await makeWorker({ jobs }).worker.repairForgotten();
    expect(jobs.enqueue.mock.calls).toEqual([[lost]]);
  });

  it('never throws', async () => {
    const jobs = makeJobs({
      forgottenUploads: jest.fn(async () => {
        throw new Error('db down');
      }),
    });
    await expect(makeWorker({ jobs }).worker.repairForgotten()).resolves.toBeUndefined();
  });

  it('runs a minute after the start and then hourly, until shutdown', async () => {
    jest.useFakeTimers();
    process.env.NODE_ENV = 'production';
    const { worker, jobs } = makeWorker({ jobs: makeJobs({ claimNext: jest.fn(async () => null) }) });
    worker.onModuleInit();
    await jest.advanceTimersByTimeAsync(TRANSCODE_REPAIR_FIRST_MS - 1);
    expect(jobs.forgottenUploads).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(1);
    expect(jobs.forgottenUploads).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(2 * TRANSCODE_REPAIR_EVERY_MS);
    expect(jobs.forgottenUploads).toHaveBeenCalledTimes(3);
    await worker.onModuleDestroy();
    await jest.advanceTimersByTimeAsync(2 * TRANSCODE_REPAIR_EVERY_MS);
    expect(jobs.forgottenUploads).toHaveBeenCalledTimes(3);
  });

  it('switched off: this pass is all that runs — nothing is claimed, polled or converted', async () => {
    jest.useFakeTimers();
    process.env.NODE_ENV = 'production';
    process.env.VIDEO_TRANSCODE_DISABLED = '1';
    const { worker, jobs, pipeline } = makeWorker();
    worker.onModuleInit();
    await jest.advanceTimersByTimeAsync(TRANSCODE_REPAIR_FIRST_MS + TRANSCODE_REPAIR_EVERY_MS);
    expect(jobs.sweepStale).toHaveBeenCalledTimes(2);
    expect(jobs.pendingWork).not.toHaveBeenCalled();
    expect(jobs.claimNext).not.toHaveBeenCalled();
    expect(pipeline.ffmpegAvailable).not.toHaveBeenCalled();
    await worker.onModuleDestroy();
    await jest.advanceTimersByTimeAsync(2 * TRANSCODE_REPAIR_EVERY_MS);
    expect(jobs.sweepStale).toHaveBeenCalledTimes(2);
  });
});

describe('VideoTranscodeWorker.run — lease discipline', () => {
  it('an aborted run (shutdown / lease lost) writes NO outcome — the row was already handed back', async () => {
    const { worker, jobs } = makeWorker({
      process: async () => ({ status: 'failed', reason: 'aborted' }),
    });
    await worker.run(JOB);
    expect(jobs.finish).not.toHaveBeenCalled();
  });

  it('a lost heartbeat aborts the running transcode', async () => {
    let seenSignal: AbortSignal | null = null;
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const jobs = makeJobs({ heartbeat: jest.fn(async () => []) });
    const { worker } = makeWorker({
      jobs,
      process: async (_j, ctx) => {
        seenSignal = ctx.signal;
        await gate;
        return { status: 'failed', reason: 'aborted' };
      },
    });
    const running = worker.run(JOB);
    await worker.heartbeatNow();
    expect(seenSignal!.aborted).toBe(true);
    release();
    await running;
  });

  it('progress writes are throttled and a "not ours" answer aborts the run', async () => {
    let seenSignal: AbortSignal | null = null;
    const jobs = makeJobs({ saveProgress: jest.fn(async () => false) });
    const { worker } = makeWorker({
      jobs,
      process: async (_j, ctx) => {
        seenSignal = ctx.signal;
        ctx.onProgress(10);
        ctx.onProgress(11); // inside the 5 s gap — not written
        ctx.onProgress(12);
        await new Promise((r) => setImmediate(r));
        return { status: 'failed', reason: 'aborted' };
      },
    });
    await worker.run(JOB);
    expect(jobs.saveProgress).toHaveBeenCalledTimes(1);
    expect(jobs.saveProgress).toHaveBeenCalledWith('job-1', worker.owner, 10);
    expect(seenSignal!.aborted).toBe(true);
  });

  it('shutdown hands the running job back FIRST, then aborts ffmpeg', async () => {
    const order: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const jobs = makeJobs({
      release: jest.fn(async () => {
        order.push('release');
        return 1;
      }),
    });
    const { worker } = makeWorker({
      jobs,
      process: async (_j, ctx) => {
        ctx.signal.addEventListener('abort', () => order.push('abort'));
        await gate;
        return { status: 'failed', reason: 'aborted' };
      },
    });
    const running = worker.run(JOB);
    await worker.onModuleDestroy();
    expect(order).toEqual(['release', 'abort']);
    release();
    await running;
    expect(jobs.finish).not.toHaveBeenCalled();
  });
});

describe('VideoTranscodeWorker.run — the deferred fast-start pass (2026-09-24)', () => {
  const settle = async () => {
    for (let i = 0; i < 4; i++) await new Promise((r) => setImmediate(r));
  };
  /** The harness, with the one pipeline method these tests read typed. */
  const remuxWorker = (opts: {
    outcome: TranscodeOutcome;
    finish?: () => Promise<boolean>;
  }) =>
    makeWorker({
      jobs: opts.finish
        ? (makeJobs({ finish: jest.fn(opts.finish) }) as unknown)
        : undefined,
      process: () => Promise.resolve(opts.outcome),
    }) as {
      worker: VideoTranscodeWorker;
      pipeline: {
        remuxKeptOriginal: jest.Mock<Promise<void>, [ClaimedTranscodeJob]>;
      };
    };

  it('a job that KEPT the original hands the file to the fast-start pass, AFTER the job is stored terminal', async () => {
    const order: string[] = [];
    const w = remuxWorker({
      outcome: { status: 'skipped', reason: 'not-smaller' },
      finish: () => {
        order.push('finish');
        return Promise.resolve(true);
      },
    });
    w.pipeline.remuxKeptOriginal.mockImplementation(() => {
      order.push('remux');
      return Promise.resolve();
    });
    await w.worker.tick();
    await settle();
    expect(w.pipeline.remuxKeptOriginal).toHaveBeenCalledTimes(1);
    expect(w.pipeline.remuxKeptOriginal.mock.calls[0][0]).toMatchObject({
      id: 'job-1',
    });
    expect(order).toEqual(['finish', 'remux']);
  });

  it('a swap, an outcome discarded as re-queued elsewhere, and the no-touch reasons never start it — a kept original (incl. one that only gained its 1080p copy) does', async () => {
    const cases: Array<[TranscodeOutcome, boolean]> = [
      [
        { status: 'done', reason: 'swapped', outputUrl: 'u', outputBytes: 10 },
        false,
      ],
      [{ status: 'skipped', reason: 'emergency-content' }, false],
      [{ status: 'skipped', reason: 'source-changed' }, false],
      [{ status: 'skipped', reason: 'asset-deleted' }, false],
      [{ status: 'failed', reason: 'ffmpeg-failed', error: 'x' }, true],
      [{ status: 'skipped', reason: 'already-optimal' }, true],
      // The 1080p copy was made NEXT TO the original (it is still what the row
      // serves), so the fast-start pass that was deferred while the job ran is due.
      [
        {
          status: 'done',
          reason: 'rendition-created',
          outputUrl: 'u',
          outputBytes: 10,
        },
        true,
      ],
    ];
    for (const [outcome, expected] of cases) {
      const w = remuxWorker({ outcome });
      await w.worker.tick();
      await settle();
      expect(w.pipeline.remuxKeptOriginal).toHaveBeenCalledTimes(
        expected ? 1 : 0,
      );
    }
    // Stored=false: another replica re-queued it; this run's outcome is
    // discarded, and so is the pass.
    const w = remuxWorker({
      outcome: { status: 'skipped', reason: 'not-smaller' },
      finish: () => Promise.resolve(false),
    });
    await w.worker.tick();
    await settle();
    expect(w.pipeline.remuxKeptOriginal).not.toHaveBeenCalled();
  });
});

describe('VideoTranscodeWorker.sweepOneOriginal — the only destructive step', () => {
  const due = {
    id: 'job-9',
    tenantId: 'tenant-1',
    assetId: 'asset-1',
    sourceUrl: JOB.sourceUrl,
  };

  it('an unreferenced original is deleted, PROVEN gone, stamped and audited', async () => {
    const jobs = makeJobs({ claimDueOriginal: jest.fn(async () => due) });
    const { worker, storage, prisma } = makeWorker({ jobs });
    worker.scanReferences = jest.fn(
      async () => ({ status: 'unreferenced', tablesScanned: 54 }) as const,
    );
    expect(await worker.sweepOneOriginal()).toBe('deleted');
    expect(worker.scanReferences).toHaveBeenCalledWith(
      '0f6b1c2d-3e4f-4a5b-8c9d-0e1f2a3b4c5d.mp4',
    );
    expect(storage.delete).toHaveBeenCalledWith(
      'tenant-1/0f6b1c2d-3e4f-4a5b-8c9d-0e1f2a3b4c5d.mp4',
    );
    expect(jobs.markOriginalDeleted).toHaveBeenCalledWith('job-9');
    expect(prisma.client.auditLog.create.mock.calls[0][0].data.action).toBe(
      'ASSET_VIDEO_ORIGINAL_DELETED',
    );
  });

  it('NEGATIVE CONTROL: a referenced original (a template embedded its URL) is KEPT and re-checked in a week', async () => {
    const jobs = makeJobs({ claimDueOriginal: jest.fn(async () => due) });
    const { worker, storage } = makeWorker({ jobs });
    worker.scanReferences = jest.fn(
      async () =>
        ({
          status: 'referenced',
          table: 'template_zones',
          column: 'default_config',
        }) as const,
    );
    expect(await worker.sweepOneOriginal()).toBe('kept');
    expect(storage.delete).not.toHaveBeenCalled();
    expect(jobs.deferOriginal).toHaveBeenCalledWith(
      'job-9',
      ORIGINAL_RECHECK_MS,
      'kept: referenced by template_zones.default_config',
    );
  });

  it('a scan that cannot finish keeps the original (fail closed) and retries tomorrow', async () => {
    const jobs = makeJobs({ claimDueOriginal: jest.fn(async () => due) });
    const { worker, storage } = makeWorker({ jobs });
    worker.scanReferences = jest.fn(async () => {
      throw new Error('statement timeout');
    });
    expect(await worker.sweepOneOriginal()).toBe('kept');
    expect(storage.delete).not.toHaveBeenCalled();
    expect(jobs.deferOriginal.mock.calls[0][1]).toBe(
      ORIGINAL_UNKNOWN_RECHECK_MS,
    );
  });

  it('a delete that did not take is never recorded as deleted', async () => {
    const jobs = makeJobs({ claimDueOriginal: jest.fn(async () => due) });
    const storage = {
      extractPath: (u: string) => u.split('/public/assets/')[1] ?? null,
      delete: jest.fn(async () => undefined),
      assertObjectExists: jest.fn(async () => undefined), // still there
    };
    const { worker } = makeWorker({ jobs, storage });
    worker.scanReferences = jest.fn(
      async () => ({ status: 'unreferenced', tablesScanned: 54 }) as const,
    );
    expect(await worker.sweepOneOriginal()).toBe('kept');
    expect(jobs.markOriginalDeleted).not.toHaveBeenCalled();
    expect(jobs.deferOriginal.mock.calls[0][2]).toBe(
      'kept: storage delete did not take',
    );
  });

  it('nothing due → nothing scanned', async () => {
    const { worker } = makeWorker();
    worker.scanReferences = jest.fn();
    expect(await worker.sweepOneOriginal()).toBe('none');
    expect(worker.scanReferences).not.toHaveBeenCalled();
  });
});
