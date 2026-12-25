/**
 * media-input.ts — what ffmpeg and ffprobe may open when they read an upload
 * (2026-12-25).
 *
 *   1. The two lists: the readers are derived from UPLOAD_FORMATS, the protocols
 *      from the input's own address.
 *   2. Every command that reads an upload carries both, right before its `-i`,
 *      and no other file hands these tools an input.
 *   3. REAL files of every accepted type: each command gives exactly what the same
 *      command gives without the limits, down to the last byte of the poster and
 *      of the converted video.
 *   4. A file that names other files is not read and nothing it names is opened.
 *      Each case also runs WITHOUT the limits and must then reach the other file:
 *      the control that shows the first half proves something.
 *   5. Such a file ends the way a broken one does, everywhere uploads are read.
 *
 * 3 to 5 need ffmpeg and ffprobe; they are skipped, with the reason logged, on a
 * box without them. A case whose encoder or reader this build lacks is named in
 * the log, never silently passed over.
 */
import {
  buildScreenStamp,
  readScreenStamp,
  UPLOAD_FORMATS,
} from '@cms/api-types';
import { execFileSync, spawn } from 'child_process';
import { promises as fs, readdirSync, readFileSync } from 'fs';
import * as http from 'http';
import * as https from 'https';
import * as net from 'net';
import * as path from 'path';
import sharp from 'sharp';
import {
  buildTailDecodeArgs,
  hasIndexedLayout,
} from '../assets/upload-content-verdict';
import {
  CorpusServer,
  ffmpegScript,
  hasMediaTools,
  HLS_TYPE,
  hlsPlaylist,
  makeCorpusDir,
} from '../assets/upload-corpus.fixture-spec';
import {
  MEDIA_READERS,
  mediaInputArgs,
  mediaInputProtocols,
  READERS_BY_TYPE,
  READERS_OF_RENAMED_FILES,
  withoutReaderList,
} from './media-input';
import { MediaOptimizationService } from './media-optimization.service';
import { buildPosterArgs, extractVideoPosterFromBuffer } from './video-poster';
import {
  buildProbeArgs as buildLibraryProbeArgs,
  probeVideoFromBuffer,
} from './video-probe';
import { buildRemuxArgs, remuxFastStart } from './video-remux';
import {
  buildProbeArgs as buildConversionProbeArgs,
  buildTranscodeArgs,
  RUNG_1080,
  type TranscodePlan,
} from './video-transcode/transcode-profile';
import { SpawnFfmpegRunner } from './video-transcode/transcode-runner';
import { VideoTranscodePipeline } from './video-transcode/video-transcode.pipeline';

// ── the commands, as production builds them ─────────────────────────────────

interface Command {
  name: string;
  tool: 'ffprobe' | 'ffmpeg';
  args: (input: string, out: string) => string[];
  /** The extension of the file it writes; none = it only prints. */
  writes?: string;
  /** Production also gives it our storage address, not only a local copy. */
  overHttp?: boolean;
}

const PLAN: TranscodePlan = {
  rung: RUNG_1080,
  width: 320,
  height: 240,
  fps: null,
  hasAudio: true,
};

/** The optimizer builds its command inside itself: take it from there, once. */
const optimizer = { args: [] as string[], input: '', out: '' };
const optimizerArgs = (input: string, out: string) =>
  optimizer.args.map((a) =>
    a === optimizer.input ? input : a === optimizer.out ? out : a,
  );
async function captureOptimizerCommand(): Promise<void> {
  const svc = new MediaOptimizationService() as any;
  svc.runFfmpeg = async (args: string[]) => {
    optimizer.args = args;
    optimizer.input = args[args.indexOf('-i') + 1];
    optimizer.out = args[args.length - 1];
    throw new Error('captured');
  };
  await svc
    .optimizeVideo(Buffer.from('x'), 'video/mp4', '.mp4')
    .catch(() => undefined);
}

const COMMANDS: Command[] = [
  {
    name: 'the upload check and the conversion: probe',
    tool: 'ffprobe',
    args: (input) => buildConversionProbeArgs(input),
    overHttp: true,
  },
  {
    name: 'the upload check: the end of the file',
    tool: 'ffmpeg',
    args: (input) => buildTailDecodeArgs(input, 0),
    overHttp: true,
  },
  {
    name: 'the library: probe',
    tool: 'ffprobe',
    args: (input) => buildLibraryProbeArgs(input),
    overHttp: true,
  },
  {
    name: 'the library: poster',
    tool: 'ffmpeg',
    args: (input, out) => buildPosterArgs(input, out, 0),
    writes: '.jpg',
    overHttp: true,
  },
  {
    name: 'the conversion',
    tool: 'ffmpeg',
    args: (input, out) =>
      buildTranscodeArgs(input, out, PLAN, { sizeLimitBytes: 50_000_000 }),
    writes: '.mp4',
  },
  {
    name: 'the index re-mux',
    tool: 'ffmpeg',
    args: (input, out) => buildRemuxArgs(input, out),
    writes: '.mp4',
  },
  {
    name: 'the optimizer',
    tool: 'ffmpeg',
    args: optimizerArgs,
    writes: '.mp4',
  },
];

const LIMITS = ['-protocol_whitelist', '-format_whitelist'];
/** The same command without the two limits (and their values). */
const withoutLimits = (args: string[]) =>
  args.filter((a, i) => !LIMITS.includes(a) && !LIMITS.includes(args[i - 1]));

beforeAll(captureOptimizerCommand);

// ── 1. the two lists ────────────────────────────────────────────────────────

describe('the readers: those of the types an upload may be', () => {
  it('every accepted type says which readers it needs — a new type fails here until it does', () => {
    const silent = UPLOAD_FORMATS.filter((f) => !READERS_BY_TYPE[f.mimeType]);
    expect(silent.map((f) => f.label)).toEqual([]);
    for (const f of UPLOAD_FORMATS) {
      if (f.kind === 'pdf') continue;
      expect({ type: f.label, readers: READERS_BY_TYPE[f.mimeType] }).toEqual({
        type: f.label,
        readers: expect.arrayContaining([expect.any(String)]),
      });
      for (const r of READERS_BY_TYPE[f.mimeType])
        expect(MEDIA_READERS).toContain(r);
    }
  });

  it('…and no reader stands there for a type that is not accepted any more', () => {
    const accepted = UPLOAD_FORMATS.map((f) => f.mimeType);
    expect(
      Object.keys(READERS_BY_TYPE).filter((t) => !accepted.includes(t)),
    ).toEqual([]);
  });

  it('no reader on the list opens anything but the file it was given', () => {
    for (const r of [
      // playlists, manifests and scripts
      'hls',
      'applehttp',
      'dash',
      'webm_dash_manifest',
      'concat',
      'imf',
      'avisynth',
      'vapoursynth',
      // a pattern of file names, a second file beside the first, a drawing that links pictures
      'image2',
      'vobsub',
      'svg_pipe',
      // network sessions and generated sources
      'sdp',
      'rtsp',
      'rtp',
      'sap',
      'lavfi',
    ])
      expect(MEDIA_READERS).not.toContain(r);
  });

  it('is a clean list: plain names, each once', () => {
    expect(new Set(MEDIA_READERS).size).toBe(MEDIA_READERS.length);
    for (const r of MEDIA_READERS) expect(r).toMatch(/^[a-z0-9_]+$/);
  });
});

describe('the protocols: what the address of the input needs, and no more', () => {
  it.each([
    ['/tmp/edu-poster-in-x/in.mp4', 'file'],
    ['in.mp4', 'file'],
    [
      'https://proj.supabase.co/storage/v1/object/public/assets/t/a.mp4',
      'https,tls,tcp,httpproxy',
    ],
    ['HTTPS://proj.supabase.co/a.mp4', 'https,tls,tcp,httpproxy'],
    // a self-hosted storage without TLS
    [
      'http://storage.local:8000/storage/v1/object/public/assets/t/a.mp4',
      'http,tcp',
    ],
  ])('%s → %s', (input, protocols) => {
    expect(mediaInputProtocols(input)).toBe(protocols);
    expect(mediaInputArgs(input)).toEqual([
      '-protocol_whitelist',
      protocols,
      '-format_whitelist',
      MEDIA_READERS.join(','),
      '-i',
      input,
    ]);
  });
});

it('withoutReaderList keeps what happened and drops the list the tool repeats', () => {
  expect(
    withoutReaderList(
      `[concat @ 0x1] Format not on whitelist '${MEDIA_READERS.join(',')}'\n/tmp/in.mp4: Invalid argument\n`,
    ),
  ).toBe(
    '[concat @ 0x1] Format not on whitelist\n/tmp/in.mp4: Invalid argument\n',
  );
  expect(withoutReaderList("it's not 'on' a list")).toBe(
    "it's not 'on' a list",
  );
});

// ── 2. every command ────────────────────────────────────────────────────────

describe('every command that reads an upload', () => {
  it.each(COMMANDS.map((c) => [c.name, c] as const))(
    '%s: one input, with both limits right before it',
    (_name, c) => {
      const inputs = ['/tmp/in.mp4', 'https://x.example/a/in.mp4'];
      for (const input of c.overHttp ? inputs : inputs.slice(0, 1)) {
        const args = c.args(input, '/tmp/out.mp4');
        const at = args.indexOf('-i');
        expect(args.filter((a) => a === '-i')).toHaveLength(1);
        expect(args.slice(at - 4, at + 2)).toEqual(mediaInputArgs(input));
        expect(args.filter((a) => a === input)).toHaveLength(1);
      }
    },
  );

  it('no other file gives these tools an input: a new command takes it from mediaInputArgs', () => {
    const root = path.join(__dirname, '..');
    const sources = (readdirSync(root, { recursive: true }) as string[])
      .filter((f) => f.endsWith('.ts') && !f.endsWith('spec.ts'))
      .map((f) => ({ f, text: readFileSync(path.join(root, f), 'utf8') }));
    const naming = (pattern: RegExp) =>
      sources
        .filter((s) => pattern.test(s.text))
        .map((s) => s.f.split(path.sep).join('/'))
        .sort();
    expect(naming(/['"]-i['"]/)).toEqual(['storage/media-input.ts']);
    // Where a tool is started. A new place belongs in this list AND in COMMANDS above.
    expect(naming(/['"]ff(?:mpeg|probe)['"]/)).toEqual([
      'assets/upload-content-check.service.ts',
      'storage/media-optimization.service.ts',
      'storage/video-poster.ts',
      'storage/video-probe.ts',
      'storage/video-remux.ts',
      'storage/video-transcode/transcode-runner.ts',
    ]);
  });
});

// ── real files ──────────────────────────────────────────────────────────────

if (!hasMediaTools)
  console.warn(
    '[media-input.spec] ffmpeg/ffprobe not found — the real-file cases are SKIPPED (the production image ships both).',
  );

/** The names in the first or second column of `ffmpeg -encoders` / `-demuxers`. */
function namesOf(list: '-encoders' | '-demuxers'): Set<string> {
  if (!hasMediaTools) return new Set();
  const out = execFileSync('ffmpeg', ['-hide_banner', list], {
    stdio: ['ignore', 'pipe', 'ignore'],
  }).toString();
  return new Set(
    out
      .split('\n')
      .map((l) => l.trim().split(/\s+/)[1])
      .filter(Boolean)
      .flatMap((n) => n.split(',')),
  );
}

interface Ran {
  code: number | null;
  stdout: string;
  stderr: string;
  written: Buffer | null;
}

/** Run one command to its end (or kill it after `timeoutMs`: code null). */
async function run(
  tool: string,
  args: string[],
  out: string | null,
  timeoutMs = 60_000,
  env: NodeJS.ProcessEnv = process.env,
): Promise<Ran> {
  const r = await new Promise<Omit<Ran, 'written'>>((resolve, reject) => {
    const proc = spawn(tool, args, { stdio: ['ignore', 'pipe', 'pipe'], env });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => proc.kill('SIGKILL'), timeoutMs);
    proc.stdout.on('data', (d: Buffer) => (stdout += d.toString('latin1')));
    proc.stderr.on('data', (d: Buffer) => (stderr += d.toString()));
    proc.on('error', reject);
    proc.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    });
  });
  const written = out ? await fs.readFile(out).catch(() => null) : null;
  return { ...r, written: written && written.length > 0 ? written : null };
}

const describeReal = hasMediaTools ? describe : describe.skip;

describeReal('with real files', () => {
  jest.setTimeout(240_000);
  let dir = '';
  const server = new CorpusServer();
  const encoders = namesOf('-encoders');
  const readers = namesOf('-demuxers');
  let n = 0;

  beforeAll(async () => {
    dir = await makeCorpusDir();
    await server.start();
  });
  afterAll(async () => {
    await server.stop();
    await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
  });

  const ff = (args: string[]) =>
    execFileSync(
      'ffmpeg',
      ['-hide_banner', '-loglevel', 'error', '-y', ...args],
      {
        stdio: ['ignore', 'ignore', 'pipe'],
      },
    );

  /** One command on one input, as production runs it or without the limits. */
  async function runCommand(
    c: Command,
    input: string,
    limits: boolean,
    timeoutMs?: number,
  ): Promise<Ran> {
    const out = path.join(dir, `out-${++n}${c.writes ?? '.none'}`);
    const args = c.args(input, out);
    const r = await run(
      c.tool,
      limits ? args : withoutLimits(args),
      c.writes ? out : null,
      timeoutMs,
    );
    await fs.rm(out, { force: true });
    // Comparable: no memory addresses, no output name, no progress line (it is all timings).
    const stderr = r.stderr
      .replace(/0x[0-9a-f]+/gi, '0x')
      .split(out)
      .join('<out>')
      .split(/[\r\n]+/)
      .filter((l) => !/^(?:frame|size)=/.test(l))
      .sort()
      .join('\n');
    return { ...r, stderr };
  }

  // ── 3. everything accepted is read exactly as before ──────────────────────

  const V = (size = '320x240') => [
    '-f',
    'lavfi',
    '-i',
    `testsrc2=size=${size}:rate=25`,
  ];
  const A = ['-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000'];
  const H264 = [
    '-c:v',
    'libx264',
    '-preset',
    'ultrafast',
    '-pix_fmt',
    'yuv420p',
  ];
  const AAC = ['-c:a', 'aac'];

  interface Sample {
    /** The type it is uploaded as; null = a recording under another one's name. */
    type: string | null;
    file: string;
    /** What ffprobe calls it. */
    reader: string;
    /** Encoders this ffmpeg must have to make it. */
    needs?: string[];
    make: string[] | (() => Promise<Buffer>);
  }

  // One line per file, to be read as a table.
  // prettier-ignore
  const SAMPLES: Sample[] = [
    { type: 'video/mp4', file: 'index-first.mp4', reader: 'mov', needs: ['libx264'], make: [...V(), ...A, '-t', '1.2', ...H264, ...AAC, '-movflags', '+faststart'] },
    { type: 'video/mp4', file: 'index-last.mp4', reader: 'mov', needs: ['libx264'], make: [...V(), ...A, '-t', '1.2', ...H264, ...AAC] },
    { type: 'video/mp4', file: 'fragmented.mp4', reader: 'mov', needs: ['libx264'], make: [...V(), ...A, '-t', '1.2', ...H264, ...AAC, '-movflags', 'frag_keyframe+empty_moov'] },
    { type: 'video/mp4', file: 'hevc.mp4', reader: 'mov', needs: ['libx265'], make: [...V(), ...A, '-t', '1', '-c:v', 'libx265', '-preset', 'ultrafast', '-x265-params', 'log-level=error', '-tag:v', 'hvc1', '-pix_fmt', 'yuv420p', ...AAC] },
    { type: 'video/x-m4v', file: 'clip.m4v', reader: 'mov', needs: ['libx264'], make: [...V(), ...A, '-t', '1.2', ...H264, ...AAC] },
    { type: 'video/webm', file: 'vp9.webm', reader: 'matroska', needs: ['libvpx-vp9', 'libopus'], make: [...V(), ...A, '-t', '1.2', '-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-c:a', 'libopus'] },
    { type: 'video/webm', file: 'vp8.webm', reader: 'matroska', needs: ['libvpx'], make: [...V(), '-t', '1.2', '-c:v', 'libvpx', '-deadline', 'realtime'] },
    { type: 'video/quicktime', file: 'phone.mov', reader: 'mov', needs: ['libx264'], make: [...V(), ...A, '-t', '1.2', ...H264, ...AAC] },
    { type: 'video/quicktime', file: 'prores.mov', reader: 'mov', needs: ['prores_ks'], make: [...V(), ...A, '-t', '1', '-c:v', 'prores_ks', '-c:a', 'pcm_s16le'] },
    { type: 'video/x-msvideo', file: 'mpeg4.avi', reader: 'avi', needs: ['libmp3lame'], make: [...V(), ...A, '-t', '1.2', '-c:v', 'mpeg4', '-c:a', 'libmp3lame'] },
    { type: 'video/x-msvideo', file: 'mjpeg.avi', reader: 'avi', make: [...V(), ...A, '-t', '1.2', '-c:v', 'mjpeg', '-pix_fmt', 'yuvj420p', '-c:a', 'pcm_s16le'] },
    { type: 'video/x-msvideo', file: 'camcorder-dv.avi', reader: 'avi', make: [...V('720x576'), ...A, '-t', '0.6', '-target', 'pal-dv', '-f', 'avi'] },
    { type: 'video/x-msvideo', file: 'subtitles-inside.avi', reader: 'avi', make: () => aviWithSubtitles('subs.srt', '1\r\n00:00:00,100 --> 00:00:00,900\r\nHello\r\n\r\n') },
    { type: 'video/x-msvideo', file: 'styled-subtitles-inside.avi', reader: 'avi', make: () => aviWithSubtitles('subs.ass', '[Script Info]\r\nScriptType: v4.00+\r\n\r\n[Events]\r\nFormat: Layer, Start, End, Style, Text\r\nDialogue: 0,0:00:00.10,0:00:00.90,Default,Hello\r\n') },
    { type: 'video/x-matroska', file: 'recording.mkv', reader: 'matroska', needs: ['libx264'], make: [...V(), ...A, '-t', '1.2', ...H264, ...AAC] },
    { type: 'video/x-ms-wmv', file: 'clip.wmv', reader: 'asf', make: [...V(), ...A, '-t', '1.2', '-c:v', 'wmv2', '-c:a', 'wmav2'] },
    { type: 'video/mpeg', file: 'programme.mpg', reader: 'mpeg', make: [...V(), ...A, '-t', '1.2', '-c:v', 'mpeg2video', '-c:a', 'mp2'] },
    { type: 'video/mpeg', file: 'mpeg1.mpeg', reader: 'mpeg', make: [...V(), ...A, '-t', '1.2', '-c:v', 'mpeg1video', '-c:a', 'mp2'] },
    { type: 'video/mpeg', file: 'dvd.mpg', reader: 'mpeg', make: [...V(), ...A, '-t', '1.2', '-c:v', 'mpeg2video', '-c:a', 'ac3', '-f', 'vob'] },
    { type: 'video/mpeg', file: 'picture-stream.mpg', reader: 'mpegvideo', make: [...V(), '-t', '1.2', '-c:v', 'mpeg2video', '-f', 'mpeg2video'] },
    { type: 'video/mpeg', file: 'tv-recorder.mpg', reader: 'mpegts', make: [...V(), ...A, '-t', '1.2', '-c:v', 'mpeg2video', '-c:a', 'mp2', '-f', 'mpegts'] },
    { type: 'video/3gpp', file: 'old-phone.3gp', reader: 'mov', make: [...V('352x288'), ...A, '-t', '1.2', '-c:v', 'h263', ...AAC] },
    { type: 'video/mp2t', file: 'broadcast.ts', reader: 'mpegts', needs: ['libx264'], make: [...V(), ...A, '-t', '1.2', ...H264, ...AAC, '-f', 'mpegts'] },
    { type: 'video/mp2t', file: 'camcorder.m2ts', reader: 'mpegts', needs: ['libx264'], make: [...V(), ...A, '-t', '1.2', ...H264, '-c:a', 'ac3', '-f', 'mpegts', '-mpegts_m2ts_mode', '1'] },
    { type: 'video/mp2t', file: 'camcorder.mts', reader: 'mpegts', needs: ['libx264'], make: [...V(), ...A, '-t', '1.2', ...H264, '-c:a', 'ac3', '-f', 'mpegts', '-mpegts_m2ts_mode', '1'] },

    { type: 'audio/mpeg', file: 'song.mp3', reader: 'mp3', needs: ['libmp3lame'], make: [...A, '-t', '1', '-c:a', 'libmp3lame'] },
    { type: 'audio/mpeg', file: 'bare-frames.mp3', reader: 'mp3', needs: ['libmp3lame'], make: [...A, '-t', '1', '-c:a', 'libmp3lame', '-id3v2_version', '0', '-write_xing', '0'] },
    { type: 'audio/ogg', file: 'opus.ogg', reader: 'ogg', needs: ['libopus'], make: [...A, '-t', '1', '-c:a', 'libopus'] },
    { type: 'audio/ogg', file: 'vorbis.ogg', reader: 'ogg', make: [...A, '-t', '1', '-c:a', 'vorbis', '-strict', '-2', '-ac', '2'] },
    { type: 'audio/wav', file: 'pcm.wav', reader: 'wav', make: [...A, '-t', '1', '-c:a', 'pcm_s16le'] },
    { type: 'audio/wav', file: 'rf64.wav', reader: 'wav', make: [...A, '-t', '1', '-c:a', 'pcm_s16le', '-rf64', 'always'] },
    { type: 'audio/wav', file: 'studio-w64.wav', reader: 'w64', make: [...A, '-t', '1', '-c:a', 'pcm_s16le', '-f', 'w64'] },
    { type: 'audio/mp4', file: 'aac.m4a', reader: 'mov', make: [...A, '-t', '1', ...AAC] },
    { type: 'audio/mp4', file: 'lossless.m4a', reader: 'mov', make: [...A, '-t', '1', '-c:a', 'alac'] },
    { type: 'audio/mp4', file: 'bare-aac.m4a', reader: 'aac', make: [...A, '-t', '1', ...AAC, '-f', 'adts'] },

    // recordings under another one's name
    { type: null, file: 'flash.mp4', reader: 'flv', needs: ['libx264'], make: [...V(), ...A, '-t', '1.2', ...H264, ...AAC, '-f', 'flv'] },
    { type: null, file: 'broadcast-mxf.mp4', reader: 'mxf', make: [...V(), ...A, '-t', '1.2', '-c:v', 'mpeg2video', '-c:a', 'pcm_s16le', '-f', 'mxf'] },
    { type: null, file: 'broadcast-server.mp4', reader: 'gxf', make: [...V('720x576'), ...A, '-t', '1.2', '-c:v', 'mpeg2video', '-c:a', 'pcm_s16le', '-ac', '1', '-f', 'gxf'] },
    { type: null, file: 'security-camera.mp4', reader: 'dhav', make: securityCameraRecording },
    { type: null, file: 'tv-recording.mp4', reader: 'wtv', make: [...V(), ...A, '-t', '1.2', '-c:v', 'mpeg2video', '-c:a', 'mp2', '-f', 'wtv'] },
    { type: null, file: 'raw-dv.mp4', reader: 'dv', make: [...V('720x576'), ...A, '-t', '0.6', '-target', 'pal-dv', '-f', 'dv'] },
    { type: null, file: 'realmedia.mp4', reader: 'rm', make: [...V('352x288'), '-t', '1.2', '-c:v', 'rv10', '-f', 'rm'] },
    { type: null, file: 'raw-vp8.mp4', reader: 'ivf', needs: ['libvpx'], make: [...V(), '-t', '1.2', '-c:v', 'libvpx', '-deadline', 'realtime', '-f', 'ivf'] },
    { type: null, file: 'raw-av1.mp4', reader: 'obu', needs: ['libsvtav1'], make: [...V(), '-t', '0.6', '-c:v', 'libsvtav1', '-preset', '12', '-f', 'obu'] },
    { type: null, file: 'raw-h264.mp4', reader: 'h264', needs: ['libx264'], make: [...V(), '-t', '1.2', ...H264, '-f', 'h264'] },
    { type: null, file: 'raw-hevc.mp4', reader: 'hevc', needs: ['libx265'], make: [...V(), '-t', '1', '-c:v', 'libx265', '-preset', 'ultrafast', '-x265-params', 'log-level=error', '-pix_fmt', 'yuv420p', '-f', 'hevc'] },
    { type: null, file: 'raw-mpeg4.mp4', reader: 'm4v', make: [...V(), '-t', '1.2', '-c:v', 'mpeg4', '-f', 'm4v'] },
    { type: null, file: 'flac.mp3', reader: 'flac', make: [...A, '-t', '1', '-c:a', 'flac', '-f', 'flac'] },
    { type: null, file: 'aac.mp3', reader: 'aac', make: [...A, '-t', '1', ...AAC, '-f', 'adts'] },
    { type: null, file: 'dolby.mp3', reader: 'ac3', make: [...A, '-t', '1', '-c:a', 'ac3', '-f', 'ac3'] },
    { type: null, file: 'dolby-plus.mp3', reader: 'eac3', make: [...A, '-t', '1', '-c:a', 'eac3', '-f', 'eac3'] },
    { type: null, file: 'dts.mp3', reader: 'dts', make: [...A, '-t', '1', '-ac', '2', '-c:a', 'dca', '-strict', '-2', '-f', 'dts'] },
    { type: null, file: 'aiff.wav', reader: 'aiff', make: [...A, '-t', '1', '-c:a', 'pcm_s16be', '-f', 'aiff'] },
    { type: null, file: 'voice-memo-caf.wav', reader: 'caf', make: [...A, '-t', '1', '-c:a', 'pcm_s16le', '-f', 'caf'] },
    { type: null, file: 'au.wav', reader: 'au', make: [...A, '-t', '1', '-c:a', 'pcm_s16be', '-f', 'au'] },
  ];

  // Two kinds no encoder here writes are put together from ffmpeg's own pictures.
  const [w, h, fps, count] = [160, 120, 10, 12];
  async function motionJpeg(): Promise<Buffer[]> {
    const own = await fs.mkdtemp(path.join(dir, 'jpeg-'));
    ff([
      '-f',
      'lavfi',
      '-i',
      `testsrc2=size=${w}x${h}:rate=${fps}`,
      '-frames:v',
      String(count),
      '-pix_fmt',
      'yuvj420p',
      path.join(own, 'f%03d.jpg'),
    ]);
    return Promise.all(
      (await fs.readdir(own)).sort().map((f) => fs.readFile(path.join(own, f))),
    );
  }
  const u32 = (...v: number[]) => {
    const b = Buffer.alloc(4 * v.length);
    v.forEach((x, i) => b.writeUInt32LE(x >>> 0, 4 * i));
    return b;
  };
  const u16 = (...v: number[]) => {
    const b = Buffer.alloc(2 * v.length);
    v.forEach((x, i) => b.writeUInt16LE(x, 2 * i));
    return b;
  };

  /** A security camera's own recording (Dahua's .dav): each picture in a chunk of its own. */
  async function securityCameraRecording(): Promise<Buffer> {
    const time = (25 << 26) | (12 << 22) | (25 << 17) | (9 << 12); // 2025-12-25 09:00:00
    return Buffer.concat(
      (await motionJpeg()).map((f, i) => {
        // The picture's size in steps of 8; MJPEG (3) and the pictures per second.
        const about = Buffer.from([0x80, 0, w / 8, h / 8, 0x81, 0, 3, fps]);
        const size = u32(24 + about.length + f.length + 8);
        return Buffer.concat([
          Buffer.from('DHAV\xfd\0\0\0', 'latin1'),
          u32(i),
          size,
          u32(time + Math.floor(i / fps)),
          u16((i * 1000) / fps),
          Buffer.from([about.length, 0]),
          about,
          f,
          Buffer.from('dhav', 'latin1'),
          size,
        ]);
      }),
    );
  }

  /**
   * An AVI that carries its subtitles as a small file inside itself, the way
   * AVI-Mux writes it (a `GAB2` chunk). It is the one accepted type whose reader
   * starts another reader, for the part inside.
   */
  async function aviWithSubtitles(name: string, text: string): Promise<Buffer> {
    const frames = await motionJpeg();
    const chunk = (id: string, d: Buffer) =>
      Buffer.concat([
        Buffer.from(id, 'latin1'),
        u32(d.length),
        d,
        Buffer.alloc(d.length & 1),
      ]);
    const list = (id: string, ...d: Buffer[]) =>
      chunk('LIST', Buffer.concat([Buffer.from(id, 'latin1'), ...d]));
    const title = Buffer.from(`${name}\0`, 'utf16le');
    const inside = Buffer.concat([
      Buffer.from('GAB2\0', 'latin1'),
      u16(2),
      u32(title.length),
      title,
      u16(4),
      u32(text.length),
      Buffer.from(text, 'latin1'),
    ]);
    const biggest = Math.max(...frames.map((f) => f.length));
    const picture = list(
      'strl',
      chunk(
        'strh',
        Buffer.concat([
          Buffer.from('vidsMJPG', 'latin1'),
          u32(0),
          u16(0, 0),
          u32(0, 1, fps, 0, frames.length, biggest, 0xffffffff, 0),
          u16(0, 0, w, h),
        ]),
      ),
      chunk(
        'strf',
        Buffer.concat([
          u32(40, w, h),
          u16(1, 24),
          Buffer.from('MJPG', 'latin1'),
          u32(w * h * 3, 0, 0, 0, 0),
        ]),
      ),
    );
    const subtitle = list(
      'strl',
      chunk(
        'strh',
        Buffer.concat([
          Buffer.from('txts\0\0\0\0', 'latin1'),
          u32(0),
          u16(0, 0),
          u32(0, 1, 1, 0, 1, inside.length, 0xffffffff, 0),
          u16(0, 0, 0, 0),
        ]),
      ),
      chunk('strf', Buffer.alloc(0)),
    );
    const header = list(
      'hdrl',
      chunk(
        'avih',
        u32(
          1_000_000 / fps,
          0,
          0,
          0x10,
          frames.length,
          0,
          2,
          0,
          w,
          h,
          0,
          0,
          0,
          0,
        ),
      ),
      picture,
      subtitle,
    );
    const parts: Array<[string, Buffer]> = [
      ['01tx', inside],
      ...frames.map((f): [string, Buffer] => ['00dc', f]),
    ];
    let at = 4;
    const index = Buffer.concat(
      parts.map(([id, d]) => {
        const entry = Buffer.concat([
          Buffer.from(id, 'latin1'),
          u32(16, at, d.length),
        ]);
        at += 8 + d.length + (d.length & 1);
        return entry;
      }),
    );
    return chunk(
      'RIFF',
      Buffer.concat([
        Buffer.from('AVI ', 'latin1'),
        header,
        list('movi', ...parts.map(([id, d]) => chunk(id, d))),
        chunk('idx1', index),
      ]),
    );
  }

  describe('every accepted type: the same answer with the limits as without', () => {
    const missing = SAMPLES.flatMap((s) =>
      (s.needs ?? [])
        .filter((e) => !encoders.has(e))
        .map((e) => `${s.file} (no ${e})`),
    );
    const made = SAMPLES.filter((s) =>
      (s.needs ?? []).every((e) => encoders.has(e)),
    );
    if (missing.length)
      console.warn(
        `[media-input.spec] samples this ffmpeg cannot make, NOT checked: ${missing.join('; ')}`,
      );

    it('the samples cover every video and sound type an upload may be', () => {
      const covered = new Set(SAMPLES.map((s) => s.type));
      expect(
        UPLOAD_FORMATS.filter((f) => f.kind === 'video' || f.kind === 'audio')
          .filter((f) => !covered.has(f.mimeType))
          .map((f) => f.label),
      ).toEqual([]);
    });

    it.each(
      made.map(
        (s) => [s.file, s.type ?? 'another kind under that name', s] as const,
      ),
    )('%s (%s)', async (_file, _type, s) => {
      const file = path.join(dir, s.file);
      if (Array.isArray(s.make)) ff([...s.make, file]);
      else await fs.writeFile(file, await s.make());

      const probe = await runCommand(COMMANDS[0], file, true);
      const doc = JSON.parse(probe.stdout);
      const readAs = String(doc.format.format_name).split(',');
      expect(readAs).toContain(s.reader);
      expect(
        s.type ? READERS_BY_TYPE[s.type] : READERS_OF_RENAMED_FILES,
      ).toContain(s.reader);

      const hasPicture = doc.streams.some((x: any) => x.codec_type === 'video');
      const url = server.publicUrlForPath(`t/${s.file}`);
      server.objects.set(`t/${s.file}`, await fs.readFile(file));
      for (const c of COMMANDS) {
        // Sound files are only ever probed; only an MP4 / MOV has its index moved.
        if (!hasPicture && c.tool === 'ffmpeg') continue;
        if (c.name === 'the index re-mux' && !readAs.includes('mov')) continue;
        for (const input of c.overHttp ? [file, url] : [file]) {
          const [limited, free] = await Promise.all([
            runCommand(c, input, true),
            runCommand(c, input, false),
          ]);
          const said = (r: Ran) => ({
            command: c.name,
            input,
            code: r.code,
            stderr: r.stderr,
          });
          expect(said(limited)).toEqual(said(free));
          // An MP4 cannot hold ProRes or H.263, so the re-mux of those says no, both ways.
          const refusesBothWays =
            c.name === 'the index re-mux' &&
            ['prores.mov', 'old-phone.3gp'].includes(s.file);
          expect([c.name, limited.code === 0]).toEqual([
            c.name,
            !refusesBothWays,
          ]);
          if (!c.writes) {
            expect(limited.stdout).toBe(free.stdout);
          } else if (!refusesBothWays) {
            // The answer is the file; what is printed meanwhile is the progress.
            expect(limited.written).not.toBeNull();
            expect(limited.written!.equals(free.written!)).toBe(true);
          }
        }
      }
      // The whole end-of-file read (the picture AND the rest of the data) agrees too.
      if (hasPicture) {
        const tail = buildTailDecodeArgs(
          url,
          0,
          hasIndexedLayout(doc.format.format_name),
        );
        const [limited, free] = await Promise.all([
          run('ffmpeg', tail, null),
          run('ffmpeg', withoutLimits(tail), null),
        ]);
        expect([limited.code, limited.stdout]).toEqual([0, free.stdout]);
      }
    });

    it('a picture under a video’s name is still read as the picture it is', async () => {
      const png = await sharp({
        create: { width: 64, height: 48, channels: 3, background: '#225588' },
      })
        .png()
        .toBuffer();
      const still = [
        '-f',
        'lavfi',
        '-i',
        'testsrc2=size=64x48',
        '-frames:v',
        '1',
      ];
      const moving = [
        '-f',
        'lavfi',
        '-i',
        'testsrc2=size=64x48:rate=5',
        '-t',
        '1',
      ];
      const pictures: Array<[string, string, string[] | Buffer]> = [
        ['image/jpeg', 'jpeg_pipe', [...still, '-f', 'mjpeg']],
        ['image/png', 'png_pipe', png],
        ['image/png', 'apng', [...moving, '-f', 'apng']],
        ['image/webp', 'webp_pipe', await sharp(png).webp().toBuffer()],
        ['image/gif', 'gif', [...moving, '-f', 'gif']],
        [
          'image/bmp',
          'bmp_pipe',
          [...still, '-c:v', 'bmp', '-f', 'image2pipe'],
        ],
        ['image/x-icon', 'ico', [...still, '-f', 'ico']],
      ];
      for (const [type, reader, make] of pictures) {
        const file = path.join(dir, `${reader}.mp4`);
        if (Buffer.isBuffer(make)) await fs.writeFile(file, make);
        else ff([...make, file]);
        const [limited, free] = await Promise.all([
          runCommand(COMMANDS[0], file, true),
          runCommand(COMMANDS[0], file, false),
        ]);
        expect([reader, limited.code]).toEqual([reader, 0]);
        expect(limited.stdout).toBe(free.stdout);
        expect(JSON.parse(limited.stdout).format.format_name).toBe(reader);
        expect(READERS_BY_TYPE[type]).toContain(reader);
      }
    });

    it('our storage address over https: the protocols are enough, behind an outbound proxy too', async () => {
      const [key, cert] = ['key.pem', 'cert.pem'].map((f) => path.join(dir, f));
      try {
        // A certificate for this one test, made here and thrown away with `dir`.
        execFileSync(
          'openssl',
          [
            'req',
            '-x509',
            '-newkey',
            'rsa:2048',
            '-nodes',
            '-keyout',
            key,
            '-out',
            cert,
            '-days',
            '2',
            '-subj',
            '/CN=127.0.0.1',
            '-addext',
            'subjectAltName=IP:127.0.0.1',
          ],
          { stdio: 'ignore' },
        );
      } catch {
        console.warn(
          '[media-input.spec] no openssl here — the https case was NOT checked',
        );
        return;
      }
      const file = path.join(dir, 'over-https.mp4');
      ff([
        ...V('64x48'),
        '-t',
        '1',
        '-c:v',
        'mpeg4',
        '-movflags',
        '+faststart',
        file,
      ]);
      const body = await fs.readFile(file);
      const tls = https.createServer(
        { key: await fs.readFile(key), cert: await fs.readFile(cert) },
        (_req, res) => {
          res.setHeader('Content-Length', String(body.length));
          res.end(body);
        },
      );
      // The proxy opens the connection it is asked for, and keeps what was asked.
      const asked = new Set<string>();
      const proxy = http.createServer();
      proxy.on('connect', (req, near) => {
        asked.add(req.url!);
        const far = net.connect(Number(req.url!.split(':')[1]), '127.0.0.1');
        far.once('connect', () => {
          near.write('HTTP/1.1 200 Connection established\r\n\r\n');
          near.pipe(far).pipe(near);
        });
        for (const [a, b] of [
          [near, far],
          [far, near],
        ]) {
          a.on('error', () => b.destroy());
          a.on('close', () => b.destroy());
        }
      });
      const portOf = async (s: http.Server | https.Server) => {
        await new Promise<void>((r) => s.listen(0, '127.0.0.1', () => r()));
        return (s.address() as net.AddressInfo).port;
      };
      try {
        const at = `127.0.0.1:${await portOf(tls)}`;
        const way = `http://127.0.0.1:${await portOf(proxy)}`;
        for (const http_proxy of [undefined, way]) {
          const probe = await run(
            'ffprobe',
            buildConversionProbeArgs(`https://${at}/a.mp4`),
            null,
            20_000,
            {
              ...process.env,
              SSL_CERT_FILE: cert,
              http_proxy,
              no_proxy: undefined,
            },
          );
          expect([probe.code, probe.stderr]).toEqual([0, '']);
          expect(JSON.parse(probe.stdout).streams[0].width).toBe(64);
          expect([...asked]).toEqual(http_proxy ? [at] : []);
        }
      } finally {
        for (const s of [tls, proxy]) {
          s.closeAllConnections();
          await new Promise<void>((r) => s.close(() => r()));
        }
      }
    });
  });

  // ── 4. a file that names other files ──────────────────────────────────────

  describe('a file that names other files: not read, and nothing it names is opened', () => {
    /** On disk and on the server: a script, a playlist and a manifest, each beside the file it names. */
    let onDisk: Array<{ what: string; reader: string; file: string }> = [];
    let onServer: Array<{
      what: string;
      reader: string;
      object: string;
      names: string;
    }> = [];

    beforeAll(async () => {
      const own = path.join(dir, 'names');
      await fs.mkdir(own);
      const at = (f: string) => path.join(own, f);
      ff([
        ...V(),
        ...A,
        '-t',
        '1',
        '-c:v',
        'mpeg4',
        ...AAC,
        '-movflags',
        '+faststart',
        at('second.mp4'),
      ]);
      ff([
        ...V(),
        ...A,
        '-t',
        '1',
        '-c:v',
        'mpeg2video',
        '-c:a',
        'mp2',
        '-f',
        'mpegts',
        at('segment.ts'),
      ]);
      // ffmpeg writes the manifest itself: `manifest.mpd`, which names `manifest-stream0.mp4`.
      ff([
        ...V(),
        '-t',
        '1',
        '-c:v',
        'mpeg4',
        '-f',
        'dash',
        '-single_file',
        '1',
        at('manifest.mpd'),
      ]);
      expect(await fs.readFile(at('manifest.mpd'), 'utf8')).toContain(
        '<BaseURL>manifest-stream0.mp4</BaseURL>',
      );

      await fs.writeFile(at('script.mp4'), ffmpegScript('second.mp4'));
      // ffmpeg 8 knows a playlist on disk only by its own name; an older one reads it under any.
      await fs.writeFile(at('playlist.m3u8'), hlsPlaylist('segment.ts'));
      await fs.copyFile(at('manifest.mpd'), at('manifest.mp4'));
      onDisk = [
        { what: 'an ffmpeg script', reader: 'concat', file: at('script.mp4') },
        { what: 'an HLS playlist', reader: 'hls', file: at('playlist.m3u8') },
        { what: 'a DASH manifest', reader: 'dash', file: at('manifest.mp4') },
      ];

      for (const f of ['second.mp4', 'segment.ts', 'manifest-stream0.mp4'])
        server.objects.set(`n/${f}`, await fs.readFile(at(f)));
      server.objects.set('n/script.mp4', ffmpegScript('second.mp4'));
      // The full address of the file it names, on this server.
      server.objects.set(
        'n/playlist.mp4',
        hlsPlaylist(server.publicUrlForPath('n/segment.ts')),
      );
      server.types.set('n/playlist.mp4', HLS_TYPE);
      server.objects.set(
        'n/manifest.mp4',
        await fs.readFile(at('manifest.mpd')),
      );
      server.types.set('n/manifest.mp4', 'application/dash+xml');
      onServer = [
        {
          what: 'an ffmpeg script',
          reader: 'concat',
          object: 'n/script.mp4',
          names: 'n/second.mp4',
        },
        {
          what: 'an HLS playlist',
          reader: 'hls',
          object: 'n/playlist.mp4',
          names: 'n/segment.ts',
        },
        {
          what: 'a DASH manifest',
          reader: 'dash',
          object: 'n/manifest.mp4',
          names: 'n/manifest-stream0.mp4',
        },
      ];
      for (const r of ['concat', 'hls', 'dash'])
        if (!readers.has(r))
          console.warn(
            `[media-input.spec] this ffmpeg has no "${r}" reader — its refusal is checked, its control is NOT`,
          );
    });

    /** Not on the list; or, where this build does not know the kind at all, not media. */
    const REFUSED =
      /Format not on whitelist|Invalid data found when processing input/;

    it.each(COMMANDS.map((c) => [c.name, c] as const))(
      '%s: a second file on this machine',
      async (_name, c) => {
        for (const f of onDisk) {
          const limited = await runCommand(c, f.file, true);
          expect([f.what, limited.code === 0, limited.written]).toEqual([
            f.what,
            false,
            null,
          ]);
          expect(limited.stderr).toMatch(REFUSED);

          if (!readers.has(f.reader)) continue;
          expect(limited.stderr).toContain('Format not on whitelist');
          // CONTROL: without the limits it takes its picture from the second file.
          const free = await runCommand(c, f.file, false);
          expect([f.what, free.code]).toEqual([f.what, 0]);
          if (c.writes) expect(free.written).not.toBeNull();
          else expect(free.stdout).toMatch(/320|0,\s+0,/);
        }
      },
    );

    it.each(
      COMMANDS.filter((c) => c.overHttp).map((c) => [c.name, c] as const),
    )(
      '%s: a web address, in a file read from our storage address',
      async (_name, c) => {
        for (const f of onServer) {
          const url = server.publicUrlForPath(f.object);
          server.requested.length = 0;
          const limited = await runCommand(c, url, true);
          expect([f.what, limited.code === 0, limited.written]).toEqual([
            f.what,
            false,
            null,
          ]);
          expect(limited.stderr).toMatch(REFUSED);
          expect([...new Set(server.requested)]).toEqual([f.object]);

          if (!readers.has(f.reader)) continue;
          expect(limited.stderr).toContain('Format not on whitelist');
          // CONTROL: without the limits the request arrives.
          server.requested.length = 0;
          await runCommand(c, url, false);
          expect(server.requested).toContain(f.names);
        }
      },
    );

    it('each of the two limits holds on its own: a playlist on disk that names a web address', async () => {
      if (!readers.has('hls')) return; // logged above
      const file = path.join(dir, 'web.m3u8');
      await fs.writeFile(
        file,
        hlsPlaylist(server.publicUrlForPath('n/segment.ts')),
      );
      const [, protocols, , list] = mediaInputArgs(file);
      const asked = async (limits: string[]) => {
        server.requested.length = 0;
        const bare = withoutLimits(buildConversionProbeArgs(file));
        const at = bare.indexOf('-i');
        await run(
          'ffprobe',
          [...bare.slice(0, at), ...limits, ...bare.slice(at)],
          null,
          20_000,
        );
        return [...server.requested];
      };
      const everyProtocol = ['-protocol_whitelist', 'file,http,tcp'];
      expect(await asked(['-protocol_whitelist', protocols])).toEqual([]);
      expect(
        await asked([...everyProtocol, '-format_whitelist', list]),
      ).toEqual([]);
      // CONTROL: with neither of them the request arrives.
      expect(await asked(everyProtocol)).toContain('n/segment.ts');
    });

    it('the second file is not even opened: a pipe nobody writes to would hold the tool for ever', async () => {
      const own = path.join(dir, 'pipe');
      await fs.mkdir(own);
      try {
        execFileSync('mkfifo', [path.join(own, 'second.mp4')], {
          stdio: 'ignore',
        });
      } catch {
        console.warn(
          '[media-input.spec] no mkfifo here — the pipe case was NOT checked',
        );
        return;
      }
      const script = path.join(own, 'script.mp4');
      await fs.writeFile(script, ffmpegScript('second.mp4'));
      for (const c of COMMANDS) {
        const limited = await runCommand(c, script, true, 20_000);
        // A code of its own: it ended, nobody had to stop it (null).
        expect([c.name, limited.code]).toEqual([c.name, expect.any(Number)]);
        expect(limited.code).not.toBe(0);
      }
      // CONTROL: without the limits it opens the pipe, waits, and has to be stopped.
      const free = await runCommand(COMMANDS[0], script, false, 1_500);
      expect(free.code).toBeNull();
    });
  });

  // ── 5. what becomes of such a file ────────────────────────────────────────

  describe('such a file ends the way a broken one does', () => {
    const broken = Buffer.from('this is a text file, not a video at all\n');
    const naming = ffmpegScript('second.mp4');

    it('probe, poster and re-mux say no, and never throw', async () => {
      for (const bytes of [broken, naming]) {
        const probe = await probeVideoFromBuffer(bytes, '.mp4');
        const poster = await extractVideoPosterFromBuffer(bytes, '.mp4');
        const remux = await remuxFastStart({ buffer: bytes, ext: '.mp4' });
        expect([probe.ok, poster.ok, remux.ok]).toEqual([false, false, false]);
      }
    });

    it('the stored reason names the refusal, not the list', async () => {
      const probe = await probeVideoFromBuffer(naming, '.mp4');
      expect(probe).toEqual({
        ok: false,
        reason: expect.stringMatching(
          /^ffprobe exited 1: \[concat @ 0x[0-9a-f]+\] Format not on whitelist\n.*in\.mp4: Invalid argument$/,
        ),
      });
    });

    it('the conversion’s probe rejects, with a reason that fits the job row', async () => {
      const file = path.join(dir, 'naming.mp4');
      await fs.writeFile(file, naming);
      await expect(new SpawnFfmpegRunner().probe(file)).rejects.toThrow(
        /^ffprobe exited 1: \[concat @ 0x[0-9a-f]+\] Format not on whitelist\n.*naming\.mp4: Invalid argument\n$/,
      );
    });

    it('the conversion job ends, and a video that was "converting" is marked unreadable', async () => {
      const prefix = server.publicUrlForPath('');
      for (const bytes of [broken, naming]) {
        const asset: any = {
          id: 'asset-1',
          tenantId: 'tenant-1',
          fileUrl: `${prefix}t/clip.mp4`,
          mimeType: 'video/mp4',
          status: 'PUBLISHED',
          fileHash: null,
          processingMeta: {
            screen: buildScreenStamp(
              { ready: false, pending: true, issues: ['container'] },
              Date.now(),
            ),
          },
        };
        const prisma = {
          client: {
            asset: {
              findFirst: async () => asset,
              updateMany: async ({ data }: any) => {
                Object.assign(asset, data);
                return { count: 1 };
              },
            },
            auditLog: { create: async () => ({}) },
            $queryRawUnsafe: async () => [{ emergency: false }],
          },
        } as any;
        const storage = {
          extractPath: (url: string) => url.slice(prefix.length),
          getObjectInfo: async () => ({
            size: bytes.length,
            contentType: 'video/mp4',
          }),
          downloadObjectToFile: async (_path: string, dest: string) => {
            await fs.writeFile(dest, bytes);
            return {
              bytes: bytes.length,
              sha256: 'sha-original',
              contentType: 'video/mp4',
            };
          },
          uploadFileFromDisk: jest.fn(),
          delete: jest.fn(),
        } as any;
        const pipeline = new VideoTranscodePipeline(prisma, storage, {
          processVideo: jest.fn(async () => ({
            probed: true,
            posterUrl: null,
          })),
        } as any);
        const outcome = await pipeline.process({
          id: 'job-1',
          tenantId: 'tenant-1',
          assetId: asset.id,
          sourceUrl: asset.fileUrl,
          sourceBytes: bytes.length,
          attempts: 1,
        });
        expect(outcome).toMatchObject({
          status: 'failed',
          reason: 'probe-failed',
        });
        expect(readScreenStamp(asset.processingMeta)).toMatchObject({
          ready: false,
          pending: false,
          issues: ['unreadable'],
          error: 'probe-failed',
        });
        expect(storage.uploadFileFromDisk).not.toHaveBeenCalled();
        expect(storage.delete).not.toHaveBeenCalled();
      }
    });

    it('the optimizer keeps the file it was given', async () => {
      const svc = new MediaOptimizationService();
      for (const bytes of [broken, naming]) {
        const out = await svc.optimize(bytes, 'video/mp4', '.mp4');
        expect([out.optimized, out.buffer === bytes]).toEqual([false, true]);
      }
    });
  });
});
