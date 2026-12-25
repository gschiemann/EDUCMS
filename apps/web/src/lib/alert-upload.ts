/**
 * alert-upload.ts: sending alert media, one file at a time, and waiting by
 * itself while the server is busy (2026-12-25).
 *
 * Alert media goes THROUGH the API, which holds each file in its memory and so
 * takes a few at once, one per person (apps/api/src/assets/upload-slots.ts). An
 * operator should never have to know that, so:
 *   - several files picked together are sent one after another;
 *   - "busy" (503 UPLOAD_BUSY: someone else is saving) is tried again on its own
 *     for about two minutes before anyone is asked to do anything.
 * Every other answer goes straight back to the caller, which words it.
 */

/** Tells the API that a file sent to /assets/upload is alert media, which has places of its own. */
export const ALERT_UPLOAD_QUERY = '?for=alert';

export interface AlertUploadAnswer {
  status: number;
  /** The parsed JSON body, or null when there was none. */
  body: any;
}

export function isUploadBusy(answer: AlertUploadAnswer): boolean {
  return answer.status === 503 && answer.body?.code === 'UPLOAD_BUSY';
}

/** The pauses between tries. A busy answer costs the whole file again, so they grow. */
export const BUSY_PAUSES_MS = [5_000, 10_000, 15_000, 20_000, 30_000, 30_000, 30_000];

/** The end of this tab's line. Shared by every alert content card and screen panel. */
let lineEnd: Promise<unknown> = Promise.resolve();

/**
 * Run `send` when it is this file's turn, and again after a pause while the
 * server is busy. Resolves with the server's last answer, still "busy" if it
 * never got in; rejects only when `send` does (no connection). `onWaiting` runs
 * before each pause.
 */
export function sendAlertUpload<T extends AlertUploadAnswer>(
  send: () => Promise<T>,
  onWaiting?: () => void,
): Promise<T> {
  const turn = lineEnd.then(async () => {
    for (const pause of BUSY_PAUSES_MS) {
      const answer = await send();
      if (!isUploadBusy(answer)) return answer;
      onWaiting?.();
      await new Promise((r) => setTimeout(r, pause));
    }
    return send();
  });
  lineEnd = turn.catch(() => undefined);
  return turn;
}
