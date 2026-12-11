/**
 * The only hosts native video may fetch media from. Matched exactly, never by
 * suffix: a look-alike (`storage.venue-os.app.evil.com`), a sibling or a deeper
 * name is refused.
 *
 * The first is the storage project in use today. The second is our own name
 * for the storage service, so storage can move to another provider without
 * taking screens off native video.
 *
 * The APK holds the same list (`SharedVideoSourcePolicy.MEDIA_HOSTS` in
 * apps/player/.../media/SharedVideoPolicy.kt). `nativeMediaHosts.test.ts`
 * reads the Kotlin and fails on drift. An APK older than the one that learned
 * the second name refuses it and the web engine plays that file instead.
 */
export const NATIVE_MEDIA_HOSTS: readonly string[] = [
  "bhdaxzfalaycfopvcopm.supabase.co",
  "storage.venue-os.app",
];

export function isNativeMediaHost(hostname: string): boolean {
  return NATIVE_MEDIA_HOSTS.indexOf(hostname) !== -1;
}
