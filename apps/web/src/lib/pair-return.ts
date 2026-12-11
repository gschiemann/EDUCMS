/**
 * "Pair a screen, then come back" (2026-12-11).
 *
 * "Put on a screen" with no screen paired ends in the Add-screens dialog
 * saying "You have no screens yet" with a "Pair a screen" link. That link
 * used to drop the operator on the Screens page with nothing to bring them
 * back, so the template they were putting on a screen was left half-done.
 * The link now carries where it came from; the Screens page opens the pair
 * dialog, and once a screen is paired goes back there to finish.
 *
 * `returnTo` is untrusted (it is in the URL), so it is only ever honoured as
 * a same-site path inside the operator's own location: it must start with
 * `/<schoolId>/`, and nothing that a browser could read as another origin
 * (`//host`, `/\host`, a scheme) gets through.
 */

export const PAIR_PARAM = 'pair';
export const RETURN_PARAM = 'returnTo';

/** The Screens page with the pair dialog open and a way back. */
export function pairThenReturnHref(schoolId: string, returnTo: string): string {
  const q = new URLSearchParams({ [PAIR_PARAM]: '1', [RETURN_PARAM]: returnTo });
  return `/${schoolId}/screens?${q.toString()}`;
}

/** A path safe to send the operator back to, or null. */
export function safeReturnTo(raw: string | null | undefined, schoolId: string): string | null {
  if (!raw || !schoolId || raw.length > 512) return null;
  if (/[\\\s]/.test(raw) || /^[a-z][a-z0-9+.-]*:/i.test(raw) || raw.startsWith('//')) return null;
  if (!raw.startsWith(`/${schoolId}/`)) return null;
  if (hasDotSegment(raw)) return null;
  return raw;
}

/**
 * Whether the path part of `raw` holds a `.` or `..` segment, in any
 * spelling a browser or server might resolve: plain, percent-encoded
 * (`%2e`, any case) and double-encoded (`%252e`), including an encoded
 * slash that would make one (`..%2f`). A path that cannot be decoded is
 * treated as unsafe. `/lincoln/../other/` would otherwise resolve to
 * another school's page even though it starts with `/lincoln/`.
 */
function hasDotSegment(raw: string): boolean {
  let path = raw.split(/[?#]/, 1)[0];
  for (let i = 0; i < 4; i++) {
    if (path.split('/').some((seg) => seg === '.' || seg === '..')) return true;
    if (!/%/.test(path)) return false;
    let next: string;
    try { next = decodeURIComponent(path); } catch { return true; }
    if (next === path) return false;
    path = next;
  }
  // Still encoded after four rounds: nothing legitimate looks like that.
  return true;
}

/** Where "Put on a screen" should come back to: this playlist, screen picker open. */
export function addScreensReturnPath(pathname: string): string {
  return `${pathname}?addScreens=1`;
}

/** Leave for `path` (a full navigation, as "Put on a screen" itself does).
 *  Its own function so tests can watch it. */
export function goBackAfterPair(path: string): void {
  window.location.assign(path);
}
