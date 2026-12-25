/**
 * The version an in-flight update is actually installing (1.1.46).
 *
 * The splash / Stop-menu update surfaces labelled the build with
 * `latest-version-public` — the STABLE release (v1.1.29) — while the screen was
 * installing a pushed field build (v1.1.45-field.1). The APK names the build it
 * is working on in every OTA state message it reports ("…tap Install for
 * v1.1.45-field.1…", "v1.1.45-field.1" while downloading), so that is the
 * source of truth while an OTA state is live; the public latest version is only
 * the fallback.
 *
 * 2026-12-04 — a stored OTA message outlives the build it names. LED Poster 3
 * kept a 2026-10-26 push of v1.1.54-field.1 (held FAILED, never cancelled) and
 * its message; after a clean install of v1.1.68 the screen announced "Install
 * v1.1.54-field.1" — an older build. When the running version is known, a
 * version that is not newer than it is never offered: the message's version
 * falls through to the public latest, and that too only when it is newer.
 */
const VERSION_IN_MESSAGE = /\bv(\d+\.\d+\.\d+(?:-[A-Za-z0-9]+(?:\.[A-Za-z0-9]+)*)?)/;

/** The version a stored OTA message names, or null. */
export function versionInOtaMessage(otaMessage: string | null | undefined): string | null {
  if (!otaMessage) return null;
  const m = VERSION_IN_MESSAGE.exec(otaMessage);
  return m ? m[1].replace(/\.$/, '') : null;
}

function base(v: string): number[] {
  return v.replace(/^v/i, '').split('-')[0].split('.').map((n) => parseInt(n, 10) || 0);
}

/**
 * Is `candidate` an update for a screen running `running`? Compared on the
 * x.y.z the versionCode is derived from (a field candidate `x.y.z-field.N`
 * carries x.y.z's code). An equal x.y.z counts as newer only when the full
 * names differ (a different field candidate of the same line), never when it
 * is the very build already running. Unknown running version → true (we
 * cannot prove it stale).
 */
export function isNewerThanRunning(candidate: string, running: string | null | undefined): boolean {
  const r = (running || '').trim().replace(/^v/i, '');
  if (!r) return true;
  const c = candidate.trim().replace(/^v/i, '');
  const a = base(c);
  const b = base(r);
  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i++) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    if (x > y) return true;
    if (x < y) return false;
  }
  return c !== r;
}

/**
 * Does the stored OTA message name a build that is not an update for this
 * screen (older than, or the same as, what it runs)? Such a message is a
 * leftover of an earlier attempt and must not raise the "update" card.
 */
export function isStaleOtaMessage(otaMessage: string | null | undefined, running: string | null | undefined): boolean {
  const v = versionInOtaMessage(otaMessage);
  return !!v && !isNewerThanRunning(v, running);
}

export function otaTargetVersion(
  otaMessage: string | null | undefined,
  fallback: string | null,
  running?: string | null,
): string | null {
  const fromMessage = versionInOtaMessage(otaMessage);
  if (fromMessage && isNewerThanRunning(fromMessage, running)) return fromMessage;
  if (fallback && isNewerThanRunning(fallback, running)) return fallback;
  // No running version known: keep the old answer (the fallback as given).
  return running ? null : fallback;
}
