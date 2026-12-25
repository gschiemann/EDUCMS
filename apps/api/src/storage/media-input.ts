/**
 * media-input.ts — WHAT ffmpeg AND ffprobe MAY OPEN when they read a file
 * somebody uploaded (2026-12-25).
 *
 * The rule: a media tool opens the ONE file it was given, and nothing else.
 * Every command that reads an upload takes its input from `mediaInputArgs`,
 * which sets two limits in front of `-i`:
 *
 *   • `-format_whitelist` — the READERS it may use (ffmpeg calls them demuxers):
 *     those of the types an upload may be, derived from UPLOAD_FORMATS, plus the
 *     recordings people give one of those names. Every reader on the list takes
 *     its picture and sound from the bytes of the file itself. A file that only
 *     names other files (a playlist, a manifest, a script) has no picture of its
 *     own; its reader is not on the list, so it ends like any file that cannot
 *     be read: refused at upload (`NOT_MEDIA` in upload-content-verdict.ts), and
 *     "couldn't be read as a video" everywhere after that.
 *   • `-protocol_whitelist` — HOW it may open things: `file` for a file on this
 *     machine; for our own storage address, what that address needs and no more.
 *
 * The limits are about what is OPENED, not about what is ACCEPTED: every type in
 * UPLOAD_FORMATS is read, previewed and converted exactly as it is without them.
 * media-input.spec.ts runs both, with real files of every type.
 *
 * A NEW UPLOAD TYPE needs its reader in READERS_BY_TYPE (the spec fails until it
 * has one): the name `ffprobe -show_entries format=format_name` prints for such a
 * file. Never add a reader that opens other files. A name this ffmpeg does not
 * know is ignored, so the list is the same on every build.
 *
 * Pure: no I/O, no Nest.
 */
import { UPLOAD_FORMATS } from '@cms/api-types';

/** The readers of each accepted type, by the type it is stored under (UPLOAD_FORMATS). */
export const READERS_BY_TYPE: Readonly<Record<string, readonly string[]>> = {
  // Pictures reach these tools only under a video's or a sound's name. Their
  // readers stay, so that such a file is still told apart: "This is a picture
  // saved with a video name", not "damaged".
  'image/jpeg': ['jpeg_pipe', 'mjpeg'],
  'image/png': ['png_pipe', 'apng'],
  'image/webp': ['webp_pipe'],
  'image/gif': ['gif'],
  'image/bmp': ['bmp_pipe'],
  'image/x-icon': ['ico'],
  'image/heic': ['mov'],

  'video/mp4': ['mov'],
  'video/x-m4v': ['mov', 'm4v'],
  'video/webm': ['matroska'],
  'video/quicktime': ['mov'],
  // An AVI may carry its subtitles as a small text file inside itself (srt, ass).
  'video/x-msvideo': ['avi', 'srt', 'ass'],
  'video/x-matroska': ['matroska'],
  'video/x-ms-wmv': ['asf'],
  // A .mpg is a programme stream, a bare MPEG picture stream, or (TV recorders) a transport stream.
  'video/mpeg': ['mpeg', 'mpegvideo', 'mpegts'],
  'video/3gpp': ['mov'],
  'video/mp2t': ['mpegts'],

  'audio/mpeg': ['mp3'],
  'audio/ogg': ['ogg'],
  'audio/wav': ['wav', 'w64'],
  'audio/mp4': ['mov', 'aac'],

  // Never read by a media tool (pdf-encryption.ts reads the bytes).
  'application/pdf': [],
};

/**
 * Recordings that arrive under one of those names although they are something
 * else: an FLV, MXF, DV or RealMedia export renamed .mp4, the recording of a
 * security camera or a TV recorder, the bare picture or sound stream of a camera
 * or an encoder, a FLAC called .mp3. They are taken as they always were, and a
 * video among them is converted like any other. These readers, too, read the file
 * itself and nothing else.
 */
export const READERS_OF_RENAMED_FILES: readonly string[] = [
  // whole recordings: downloads and streams; broadcast servers; camcorders,
  // security cameras (Dahua's .dav) and TV recorders (Windows Media Center)
  'flv',
  'live_flv',
  'rm',
  'mxf',
  'gxf',
  'dv',
  'dhav',
  'wtv',
  'ivf',
  'obu',
  // a bare picture stream
  'h264',
  'hevc',
  'vvc',
  'm4v',
  'mjpeg',
  // a bare sound stream, or a sound file of another kind
  'aac',
  'ac3',
  'eac3',
  'dts',
  'flac',
  'aiff',
  'caf',
  'amr',
  'au',
];

/** Every reader a media tool may use on an upload. */
export const MEDIA_READERS: readonly string[] = [
  ...new Set([
    ...UPLOAD_FORMATS.flatMap((f) => READERS_BY_TYPE[f.mimeType] ?? []),
    ...READERS_OF_RENAMED_FILES,
  ]),
];

/** How the tool may open this input: exactly what its own address needs. */
export function mediaInputProtocols(input: string): string {
  // httpproxy: how ffmpeg reaches an https address on a server that has an
  // outbound proxy (it follows the `http_proxy` variable by itself).
  if (/^https:\/\//i.test(input)) return 'https,tls,tcp,httpproxy';
  // A self-hosted storage can be plain http.
  if (/^http:\/\//i.test(input)) return 'http,tcp';
  return 'file';
}

/**
 * The input part of an ffmpeg or ffprobe command: the two limits, `-i` and the
 * input. It goes where `-i <input>` would go (both tools take `-i`); options for
 * the input, such as a seek, stand before it.
 */
export function mediaInputArgs(input: string): string[] {
  return [
    '-protocol_whitelist',
    mediaInputProtocols(input),
    '-format_whitelist',
    MEDIA_READERS.join(','),
    '-i',
    input,
  ];
}

/**
 * A tool's message without the list it repeats when it does not read a file
 * ("Format not on whitelist '<every reader>'"). A reason is stored and logged as
 * a short label, and the list would push out the words that say what happened.
 */
export function withoutReaderList(message: string): string {
  return message.replace(/(not on whitelist) '[^']*'/gi, '$1');
}
