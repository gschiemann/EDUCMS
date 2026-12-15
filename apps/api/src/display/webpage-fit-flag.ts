/**
 * THE WEBPAGE-FIT KILL SWITCH — `PLAYER_WEBPAGE_FIT`.
 *
 * The APK's native web overlay (a URL slide, Website Tabs) fits a page whose
 * content is wider than the screen to the screen's width: CSS zoom per
 * same-origin document, never up, never below half size, measured at load
 * and once after late layout (`apps/player/.../SpatialNavigation.kt`). The
 * owner asked for it; there is no setting (owner rule 2026-10-18). This env
 * is the lead's kill switch only, the vendor-backlight grammar — a token can
 * only REMOVE the behaviour, never force it:
 *
 *   PLAYER_WEBPAGE_FIT=off            (or 0 / false / no / -all) — fleet-wide off
 *   PLAYER_WEBPAGE_FIT=-<uuid>,-<uuid> — off for those screens
 *   PLAYER_WEBPAGE_FIT=all / <uuid>    — accepted, changes nothing
 *   anything else                      — ignored (a typo disables nothing)
 *
 * Carried on the manifest's `display` block as `webpageFit: false`, ONLY for a
 * screen the env names, so no other screen's payload hash moves
 * (packages/database/CLAUDE.md, the manifest cache). Off = the shim never runs
 * the fit code: today's page exactly.
 */

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const OFF_WORDS = new Set(['off', '0', 'false', 'no']);

export function webpageFitFlagFor(
  screenId: string,
  env: Record<string, string | undefined> = process.env,
): false | null {
  const raw = (env.PLAYER_WEBPAGE_FIT ?? '').trim();
  if (!raw) return null;
  if (OFF_WORDS.has(raw.toLowerCase())) return false;
  const id = String(screenId ?? '').toLowerCase();
  for (const t0 of raw.split(',')) {
    let t = t0.trim();
    if (!t.startsWith('-')) continue; // positive tokens are accepted and change nothing
    t = t.slice(1).trim();
    if (t.toLowerCase() === 'all') return false;
    if (UUID_RE.test(t) && UUID_RE.test(id) && t.toLowerCase() === id)
      return false;
  }
  return null;
}
