/**
 * restoreCodeRequest.ts — "Show code on screen" (2026-12-04).
 *
 * Restore trust on the dashboard needs the restore code this screen shows.
 * The repair chip that carries the code paints on operator surfaces (the
 * splash, the Back menu) and in the first minutes after boot; on public
 * content it stays off the glass (`repairChipPolicy.ts`). A screen with no
 * remote, or the second side of a double-sided unit, has no way to open an
 * operator surface, so the operator can ask for the code from the dashboard:
 * the manifest then carries `restoreCodeShownAt`, a stable column value set
 * only by that request.
 *
 * VALUE IDENTITY, NEVER A CLOCK COMPARISON. A NEW value opens a window of
 * `RESTORE_CODE_SHOW_MS` measured on this page's own monotonic clock from
 * the moment it first saw that value. The device's wall clock is never
 * compared with the server's. When a window runs out, its value is written
 * to storage so a later reload does not show it again; if storage cannot be
 * read or written the worst case is one more window after a reload — an
 * operator chip, never content loss.
 *
 * What it never does: show anything while an alert is up (the chip's one
 * gate, `repairChipPaints` in `repairChipPolicy.ts`, refuses on every path),
 * show anything without a restore code from the screen's own register
 * answer, or grant anything — the code only names this
 * screen's credential when an operator types it into Restore trust.
 *
 * PURE apart from the injected storage.
 */

/** How long the code stays on the glass after the screen first sees a new request. */
export const RESTORE_CODE_SHOW_MS = 10 * 60_000;

/** localStorage key: the last `restoreCodeShownAt` VALUE whose window ran out. */
export const LS_RESTORE_CODE_SHOWN_ACK = 'edu_restore_code_shown_ack';

export interface RestoreCodeRequestState {
  /** The manifest value this page last saw (null = none yet). */
  value: number | null;
  /** Monotonic ms when that value was first seen; null = not showing it. */
  openedAt: number | null;
}

export const NO_RESTORE_CODE_REQUEST: RestoreCodeRequestState = { value: null, openedAt: null };

type AckStore = Pick<Storage, 'getItem' | 'setItem'>;

function readAck(storage: () => AckStore): number | null {
  try {
    const v = storage().getItem(LS_RESTORE_CODE_SHOWN_ACK);
    const n = v == null ? NaN : Number(v);
    return Number.isFinite(n) ? n : null;
  } catch {
    return null;
  }
}

/**
 * Fold one applied manifest into the state. Returns the SAME object when
 * nothing changed, so a React setter bails out.
 */
export function foldRestoreCodeRequest(
  prev: RestoreCodeRequestState,
  manifest: unknown,
  nowMono: number,
  storage: () => AckStore,
): RestoreCodeRequestState {
  const raw = manifest && typeof manifest === 'object'
    ? (manifest as { restoreCodeShownAt?: unknown }).restoreCodeShownAt
    : undefined;
  const value = typeof raw === 'number' && Number.isFinite(raw) ? raw : null;
  if (value === prev.value) return prev;
  if (value === null) return NO_RESTORE_CODE_REQUEST;
  // A value whose window already ran out before a reload stays acknowledged.
  if (readAck(storage) === value) return { value, openedAt: null };
  return { value, openedAt: nowMono };
}

/** Is the window for the current request open? */
export function restoreCodeRequestOpen(state: RestoreCodeRequestState, nowMono: number): boolean {
  if (state.value === null || state.openedAt === null) return false;
  const elapsed = nowMono - state.openedAt;
  return elapsed >= 0 && elapsed < RESTORE_CODE_SHOW_MS;
}

/** Record that the current request's window ran out. Never throws. */
export function acknowledgeRestoreCodeRequest(state: RestoreCodeRequestState, storage: () => AckStore): void {
  if (state.value === null) return;
  try {
    storage().setItem(LS_RESTORE_CODE_SHOWN_ACK, String(state.value));
  } catch {
    /* storage unavailable: at worst one more window after a reload */
  }
}

/**
 * Is the operator's request asking for the code right now? Only with a code
 * from this screen's own register answer, only while the request's window is
 * open, never in an admin preview. Whether it PAINTS is `repairChipPaints`
 * (`repairChipPolicy.ts`), which refuses while an alert is up.
 */
export function shouldShowRequestedRestoreCode(opts: {
  repairRequired: boolean;
  restoreCode: string | null;
  requestOpen: boolean;
  preview: boolean;
}): boolean {
  return opts.repairRequired && !!opts.restoreCode && opts.requestOpen && !opts.preview;
}
