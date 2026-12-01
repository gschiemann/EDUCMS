import { readNativeVideoDescriptor, type NativeVideoDescriptor } from './nativeSharedVideo';

/** Select native only for the bytes being committed, never a pending replacement. */
export function committedNativeVideo(
  raw: unknown,
  items: Array<{ asset?: { id?: string | null; fileHash?: string | null; fileUrl?: string | null } | null }>,
  emergency: boolean,
): NativeVideoDescriptor | null {
  if (emergency || !items.length) return null;
  const descriptor = readNativeVideoDescriptor(raw);
  if (!descriptor || !items.every(({ asset }) => asset?.id === descriptor.asset.id &&
      asset.fileHash === descriptor.asset.sha256 && asset.fileUrl === descriptor.asset.url)) return null;
  return descriptor;
}

/**
 * Is a media playlist being committed under a hold that takes regular content
 * OFF the glass (2026-11-27)?
 *
 * The manifest apply commits with "the hold in force now" so the descriptor is
 * withheld under an alert (React's alert ref is one render behind the manifest
 * at an all-clear). That hold is also raised for an INFO / WARN broadcast
 * banner, where content keeps playing under the banner and the engine decision
 * (`decideFaceEngine`, which does not count a banner as a raised hold) wants
 * the native engine. A playlist committed there with NO descriptor mounted the
 * web video, and the next same-content manifest restored the descriptor: the
 * glass then went from web to native for the same content. So a hold that is
 * ONLY a granted banner posture is not a takeover for this purpose.
 *
 * Everything else withholds the descriptor exactly as before: a manifest
 * alert, a full-screen pushed or polled message, a signed OVERRIDE being
 * confirmed, and a banner whose posture the app refused (the page then shows
 * the full broadcast and holds playback). Nothing here raises, releases or
 * re-postures a hold. PURE.
 */
export function commitUnderTakeover(i: {
  /** Any hold is in force for this manifest apply (`holdNow`). */
  held: boolean;
  /** The hold is banner-only: no manifest alert, no pending OVERRIDE, no full-screen message. */
  bannerOnly: boolean;
  /** The app refused banner posture for it. */
  bannerRefused: boolean;
}): boolean {
  return i.held && !(i.bannerOnly && !i.bannerRefused);
}
