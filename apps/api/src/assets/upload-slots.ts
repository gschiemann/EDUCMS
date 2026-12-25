/**
 * upload-slots.ts: how many uploads this process holds in memory at once
 * (2026-12-24).
 *
 * `POST /assets/upload` and `POST /assets/emergency-upload` read the whole file
 * into this process's memory, up to 500 MB each, and this is also the process
 * that delivers alerts. What may be held at one time is therefore small and
 * fixed, and it is decided BEFORE a byte of the body is read:
 *
 *   library: 2 files at once, 1 per person (or per API key), 500 MB in all.
 *   alert:   the same again, counted separately. A library upload never takes a
 *            place that alert media could use, and never makes it wait.
 *
 * Why there is a size as well as a number: while a file is being saved it costs
 * about five times its size in memory (measured 2026-12-24, three at once), and
 * the container has 8 GB. Two lanes of 500 MB keep the whole process inside
 * that; two lanes of two 500 MB files would not. A lane with nothing in it takes
 * any file, so the 500 MB limit for one file is unchanged.
 *
 * Everyone else is answered at once with 503 `UPLOAD_BUSY` and `Retry-After`;
 * nothing waits in this process. Node discards the refused body as it arrives.
 * The dashboard's own library pickers are not affected: they send files straight
 * to storage (presign), so only alert media and API callers come through here.
 *
 * A place is handed back when the request has finished, whichever way it ends:
 * saved, refused, failed, or the client gone before its file had arrived. A
 * client that leaves AFTER its file arrived keeps the place until the save has
 * ended, because until then the bytes are still here.
 *
 * Failure direction: open. The count lives in this process's memory, so there is
 * nothing to be unavailable. A client that goes silent is cut off after
 * `UPLOAD_STALL_MS`, and a place that was somehow never handed back is taken as
 * free after `UPLOAD_LEASE_MS`, so uploads can be delayed but never blocked for
 * good. `UPLOAD_SLOTS_DISABLED=1` switches the limit off.
 */
import {
  HttpException,
  HttpStatus,
  Logger,
  type CallHandler,
  type ExecutionContext,
  type NestInterceptor,
} from '@nestjs/common';
import { AppRole } from '@cms/database';
import type { Request } from 'express';
import { catchError, finalize, type Observable } from 'rxjs';
import { ServiceBusyException } from '../common/service-busy.exception';

export type UploadLane = 'library' | 'alert';

const LANE_BYTES = 500 * 1024 * 1024;

export const UPLOAD_LANES: Readonly<
  Record<UploadLane, { files: number; perPerson: number; bytes: number }>
> = {
  library: { files: 2, perPerson: 1, bytes: LANE_BYTES },
  alert: { files: 2, perPerson: 1, bytes: LANE_BYTES },
};

/** A client that sends nothing at all for this long is taken as gone. */
export const UPLOAD_STALL_MS = 60_000;
/** The hosting proxy ends a request at 15 minutes, so nothing real lasts this long. */
export const UPLOAD_LEASE_MS = 20 * 60_000;
export const UPLOAD_RETRY_AFTER_SECONDS = 10;

export interface UploadLease {
  readonly lane: UploadLane;
  readonly person: string;
  /** What the request says it is sending; the whole lane when it does not say. */
  readonly bytes: number;
  readonly expiresAt: number;
}

/** Why there was no place: this person already has one in use, or the lane is full. */
export type UploadBusy = 'person' | 'lane';

export class UploadSlots {
  private readonly held = new Set<UploadLease>();

  constructor(
    private readonly lanes = UPLOAD_LANES,
    private readonly now: () => number = () => Date.now(),
  ) {}

  acquire(
    lane: UploadLane,
    person: string,
    bytes: number,
  ): UploadLease | UploadBusy {
    const now = this.now();
    for (const lease of this.held) {
      if (lease.expiresAt <= now) this.held.delete(lease);
    }
    const limit = this.lanes[lane];
    const inLane = [...this.held].filter((l) => l.lane === lane);
    const theirs = inLane.filter((l) => l.person === person);
    if (theirs.length >= limit.perPerson) return 'person';
    const heldBytes = inLane.reduce((sum, l) => sum + l.bytes, 0);
    if (
      inLane.length > 0 &&
      (inLane.length >= limit.files || heldBytes + bytes > limit.bytes)
    )
      return 'lane';
    const lease = { lane, person, bytes, expiresAt: now + UPLOAD_LEASE_MS };
    this.held.add(lease);
    return lease;
  }

  /** Safe to call twice, and only ever frees the place this caller was given. */
  release(lease: UploadLease): void {
    this.held.delete(lease);
  }

  active(lane: UploadLane): number {
    return [...this.held].filter((l) => l.lane === lane).length;
  }

  /** Specs only. */
  reset(): void {
    this.held.clear();
  }
}

/** The one count for this process. */
export const uploadSlots = new UploadSlots();

type UploadRequest = Request & {
  user?: {
    id?: string | null;
    kind?: string;
    role?: string;
    apiKeyId?: string;
    tenantId?: string;
  };
};

/** The roles that may manage alert content (panic-content.controller.ts). */
const ALERT_CONTENT_ROLES: readonly string[] = [
  AppRole.SUPER_ADMIN,
  AppRole.DISTRICT_ADMIN,
  AppRole.SCHOOL_ADMIN,
];

/**
 * `/assets/upload` serves both. The alert content editor says so with
 * `?for=alert`: a query parameter, because the body has not been read yet and a
 * new request header would need a CORS change first. It counts only for a signed-
 * in person who may manage alert content; from anyone else it is ignored.
 */
export function uploadLaneOf(req: UploadRequest): UploadLane {
  const asksAlert = req.query?.for === 'alert';
  const user = req.user;
  return asksAlert &&
    user?.kind !== 'api-key' &&
    ALERT_CONTENT_ROLES.includes(user?.role ?? '')
    ? 'alert'
    : 'library';
}

function personOf(req: UploadRequest): string {
  const user = req.user;
  if (user?.apiKeyId) return `key:${user.apiKeyId}`;
  return `user:${user?.id ?? 'unknown'}`;
}

/** The HTTP parser holds a client to its Content-Length, so this is a real ceiling. */
function declaredBytes(req: UploadRequest): number {
  const n = Number(req.headers['content-length']);
  return Number.isFinite(n) && n > 0 ? n : LANE_BYTES;
}

/** The client left before its file had arrived. Nobody reads this, and it is not a fault of ours. */
const cancelled = () =>
  new HttpException(
    { code: 'UPLOAD_CANCELLED', message: 'The upload was cancelled.' },
    HttpStatus.BAD_REQUEST,
  );

const BUSY_MESSAGE: Record<UploadBusy, string> = {
  person:
    'Your other file is still uploading. Try this one again when it has finished.',
  lane: 'Other files are being saved right now. Wait a few seconds and try again.',
};

/**
 * Takes a place before the file interceptor reads the body. MUST be listed
 * before `FileInterceptor` in `@UseInterceptors`.
 */
export class UploadSlotInterceptor implements NestInterceptor {
  private readonly logger = new Logger('UploadSlots');

  constructor(
    private readonly laneOf: (req: UploadRequest) => UploadLane,
    private readonly slots: UploadSlots = uploadSlots,
    private readonly stallMs: number = UPLOAD_STALL_MS,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (process.env.UPLOAD_SLOTS_DISABLED === '1') return next.handle();

    const req = context.switchToHttp().getRequest<UploadRequest>();
    // Gone while the sign-in was being checked: the file parser would wait for
    // this body for ever.
    if (req.destroyed) throw cancelled();

    const lane = this.laneOf(req);
    const lease = this.slots.acquire(lane, personOf(req), declaredBytes(req));
    if (typeof lease === 'string') {
      this.logger.warn(
        `${lane} upload refused for tenant ${req.user?.tenantId ?? 'unknown'}: ` +
          `${lease === 'person' ? 'one of theirs is still running' : 'the lane is full'}`,
      );
      throw new ServiceBusyException(
        'UPLOAD_BUSY',
        BUSY_MESSAGE[lease],
        UPLOAD_RETRY_AFTER_SECONDS,
      );
    }

    const stopWatching = this.endIfSilent(req, lane);
    const release = () => {
      stopWatching();
      this.slots.release(lease);
    };
    // The file parser reports a client that went away as an error, which ends the
    // stream below. This is for the day it does not.
    const onClose = () => {
      if (!req.complete) release();
    };
    req.once('close', onClose);
    return next.handle().pipe(
      catchError((err: unknown) => {
        throw req.destroyed && !req.complete ? cancelled() : err;
      }),
      finalize(() => {
        req.off('close', onClose);
        release();
      }),
    );
  }

  /**
   * End an upload whose client has sent nothing for `stallMs` (a laptop closed,
   * Wi-Fi gone): the connection can stay open for minutes, and it is holding a
   * place someone else could use. Counted in checks without a single new byte,
   * not in clock time, so a busy process is never mistaken for a silent client.
   * Returns a stop function; once the whole body is here there is nothing to watch.
   */
  private endIfSilent(req: UploadRequest, lane: UploadLane): () => void {
    const checks = 4;
    let seen = req.socket.bytesRead;
    let silent = 0;
    const timer = setInterval(() => {
      if (req.complete || req.destroyed) {
        clearInterval(timer);
        return;
      }
      if (req.socket.bytesRead !== seen) {
        seen = req.socket.bytesRead;
        silent = 0;
        return;
      }
      silent += 1;
      if (silent < checks) return;
      clearInterval(timer);
      this.logger.warn(
        `${lane} upload ended for tenant ${req.user?.tenantId ?? 'unknown'}: nothing received for ${Math.round(this.stallMs / 1000)} s`,
      );
      req.destroy();
    }, this.stallMs / checks);
    timer.unref();
    return () => clearInterval(timer);
  }
}
