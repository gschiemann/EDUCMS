/**
 * One pending retry of the manifest request, never a pile.
 *
 * Every failed manifest request used to arm its own retry timer and none was
 * ever cancelled. Each periodic trigger that failed (the 5 s fallback poll, a
 * sync message, the alert poll's full fetch) therefore started a retry chain
 * of its own that lived until the next success, so the request rate of a
 * screen that could not reach the API grew for as long as the outage lasted
 * (measured 2026-12-25: failed requests per 30 s of 6, 10, 16, 41, 66, with a
 * median gap of 262 ms after five minutes), and every chain fired once more
 * when the network came back. The rulebook's cost rule is the opposite: an
 * error slows a retry down, never speeds it up.
 *
 * The rule now: after a failure exactly one retry is pending, and it is the
 * one the LATEST failure armed. So an attempt always follows the last failure
 * within its delay (a screen is never left waiting for nothing), and a success
 * leaves nothing behind to fire. The periodic triggers are not touched: how
 * often a screen asks for its manifest and its alert state while all is well
 * is exactly what it was.
 *
 * Framework-free so it unit-tests without the player page.
 */
export interface SingleRetry {
  /** Arm the retry. One that is still pending is replaced: the latest failure decides. */
  arm(run: () => void, delayMs: number): void;
  /** A success: nothing is left to retry. */
  cancel(): void;
  /** True while a retry is waiting to fire. */
  pending(): boolean;
}

export function createSingleRetry(): SingleRetry {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const cancel = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };
  return {
    arm(run, delayMs) {
      cancel();
      timer = setTimeout(() => {
        // Cleared BEFORE the run, so a run that fails and arms again is kept.
        timer = null;
        run();
      }, delayMs);
    },
    cancel,
    pending: () => timer !== null,
  };
}
