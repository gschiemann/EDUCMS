/**
 * playback-config — the per-screen playback switches the manifest carries.
 *
 * `loopMode` picks how a SOLO, muted video repeats:
 *   - `continuous` — the standard for every existing and newly paired screen.
 *                 One advancing MSE stream, fragmented from verified local MP4
 *                 bytes, with no seek at cycle boundaries. The player checks
 *                 eligibility and falls back to native on unsupported media,
 *                 missing capabilities or a failed attempt.
 *   - `native`  — the browser's own `loop` (a seek back to 0), the fallback.
 *   - `twodeck` — a prepared second `<video>` takes over just before the end so
 *                 the repeat is a hand-off, not a seek (video-loop audit F1). The
 *                 player measures the seam either way and falls back to `native`
 *                 on its own if the hand-off ever misbehaves.
 *
 * `PLAYER_LOOP_CONTINUOUS` is an operational override, not a pairing step:
 *   unset / empty / `all` — continuous for every screen (default)
 *   `off` / `0` / `false` / `no` — use the legacy selection below
 *   `id1,id2,…` — restrict continuous to named screens for diagnosis/rollback
 * Continuous takes precedence over PLAYER_LOOP_TWODECK. Audio, emergency,
 * sync, mixed playlists and unsupported formats remain on their existing
 * player paths; this switch does not bypass those gates.
 * `PLAYER_LOOP_NATIVE=id1,id2,...` pins only those named screens to native,
 * ahead of both selectors, for a same-file comparison or scoped rollback.
 * Empty/unset changes nothing; `all` is not a wildcard. Media selection and
 * integrity are independent of the loop backend and remain unchanged.
 *
 * `PLAYER_LOOP_TWODECK` (Railway env) decides who gets `twodeck`:
 *   unset / `off` / `0`  — nobody (default)
 *   `all`                — every screen
 *   `id1,id2,…`          — exactly those screens (a staged rollout)
 * Anything else — including a typo — reads as `off`, the direction a
 * misconfiguration has to fail here.
 *
 * MEASURED ON REAL HARDWARE (2026-09-29, `lastVideoReport.loop`) — why this is a
 * legacy two-deck switch and not `all`:
 *   - Amlogic T982 / Android 13 / WebView 101 (Brookfield "M43", 4K clip): the
 *     hand-off works. Native loop seam held 156-200 ms every lap; two-deck: first
 *     lap after a page load 1009 ms (cold decoder), then hold 0 ms with the resume
 *     lead still converging (skip <= 600 ms, shrinking).
 *   - Amlogic T982 / Android 11 / WebView 95 (RIOT Cleveland "Pro Series 86\"",
 *     1080p clip): the SECOND <video> `play()`ed while the first plays stays at
 *     t=0 (readyState 4, not paused) for the whole 1.5 s window, twice in a row —
 *     `fallbackReason: handoff-timeout:rs4p0t0`. The second decode session failed in this test; the engine gave up by itself, blocked the path for 24 h and
 *     left the native loop playing. It is the safety net working, not a failure.
 * The value is part of the hashed manifest,
 * so a change reaches a screen on its next poll after the API restarts (Railway
 * restarts the API on a variable change, which also clears the in-process
 * manifest cache).
 */
export type LoopMode = 'native' | 'twodeck' | 'continuous';

export interface PlaybackConfig {
  loopMode: LoopMode;
  /** Keep the fitting decision explicit for already-running web bundles. */
  mediaFit: 'fill';
  /**
   * The playlist-fallback kill switch (2026-11-14, player rule 20):
   * `PLAYLIST_FALLBACK_DISABLED` set → `'off'`, and the web player always
   * shows the schedule's first choice (its card when that cannot play) and
   * reports no episode. ABSENT otherwise — so the default adds nothing to the
   * hashed manifest and no screen's ETag moves.
   */
  playlistFallback?: 'off';
  /**
   * The takeover → banner transition kill switch (2026-11-23):
   * `EMERGENCY_BANNER_RESTORE_DISABLED` set → `'off'`, and the web player
   * never sends the app `displayEmergencyHold(true, true, true)` ("the
   * takeover ended, only the banner remains") — the app keeps a full takeover
   * after an all-clear for as long as a broadcast lasts, as before. ABSENT
   * otherwise, so the default adds nothing to the hashed manifest.
   */
  bannerRestore?: 'off';
  /**
   * The Google display-forms kill switch (2026-12-15):
   * `WEB_DISPLAY_FORMS_DISABLED` set → `'off'`, and the web player shows a
   * Google Sheets / Docs / Drive / Slides link exactly as typed, through the
   * proxy or the APK's native viewer, as before — no display-form mapping, no
   * direct fitted frame (apps/web/src/lib/web-content/display-url.ts). ABSENT
   * otherwise, so the default adds nothing to the hashed manifest.
   */
  webDisplayForms?: 'off';
}

/** `EMERGENCY_BANNER_RESTORE_DISABLED` = 1 / true / yes (any case) turns the transition off; anything else leaves it on. */
export function bannerRestoreDisabled(env: Record<string, string | undefined> = process.env): boolean {
  return /^(1|true|yes)$/i.test((env.EMERGENCY_BANNER_RESTORE_DISABLED ?? '').trim());
}

/** `WEB_DISPLAY_FORMS_DISABLED` = 1 / true / yes (any case) turns the display forms off; anything else leaves them on. */
export function webDisplayFormsDisabled(env: Record<string, string | undefined> = process.env): boolean {
  return /^(1|true|yes)$/i.test((env.WEB_DISPLAY_FORMS_DISABLED ?? '').trim());
}

/** `PLAYLIST_FALLBACK_DISABLED` = 1 / true / yes (any case) turns the fallback off; anything else leaves it on. */
export function playlistFallbackDisabled(env: Record<string, string | undefined> = process.env): boolean {
  return /^(1|true|yes)$/i.test((env.PLAYLIST_FALLBACK_DISABLED ?? '').trim());
}

export function resolveLoopMode(
  screenId: string | null | undefined,
  env: Record<string, string | undefined> = process.env,
): LoopMode {
  // No enrollment record or per-screen allowlist is needed: the same default
  // covers a screen that paired years ago and one added tomorrow. Content and
  // device eligibility are evaluated in the player, with a per-file fallback.
  if (!screenId?.trim()) return 'native';
  const nativeIds = (env.PLAYER_LOOP_NATIVE ?? '').split(',').map(x => x.trim()).filter(Boolean);
  if (nativeIds.includes(screenId)) return 'native';
  const continuous = (env.PLAYER_LOOP_CONTINUOUS ?? '').trim();
  if (!continuous || continuous.toLowerCase() === 'all') return 'continuous';
  if (continuous.split(',').some((x) => x.trim() === screenId))
    return 'continuous';
  const raw = (env.PLAYER_LOOP_TWODECK ?? '').trim();
  if (!raw) return 'native';
  const v = raw.toLowerCase();
  if (v === 'off' || v === '0' || v === 'false' || v === 'no') return 'native';
  if (v === 'all') return 'twodeck';
  if (!screenId) return 'native';
  const ids = raw
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);
  return ids.includes(screenId) ? 'twodeck' : 'native';
}

export function resolvePlaybackConfig(
  screenId: string | null | undefined,
  env: Record<string, string | undefined> = process.env,
): PlaybackConfig {
  // API and web deploy independently. Older running pages read this field;
  // omitting it would reset their fit before the new default bundle loads.
  return {
    loopMode: resolveLoopMode(screenId, env),
    mediaFit: 'fill',
    ...(playlistFallbackDisabled(env) ? { playlistFallback: 'off' as const } : {}),
    ...(bannerRestoreDisabled(env) ? { bannerRestore: 'off' as const } : {}),
    ...(webDisplayFormsDisabled(env) ? { webDisplayForms: 'off' as const } : {}),
  };
}
