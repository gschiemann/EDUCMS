/**
 * An SVG as a PNG, drawn by a process of its own: one that hangs or dies over a
 * drawing takes nothing with it, and the caller is told that there is no picture.
 */
import { execFile } from 'node:child_process';
import { Logger } from '@nestjs/common';
import { CheckSlots } from '../assets/tool-runner';
import { buildWorkerEnv } from '../proxy/render-worker-protocol';
import sharp from './sharp';

const TIMEOUT_MS = 10_000;
const MAX_PNG_BYTES = 64 * 1024 * 1024;
/** Two drawings at a time; the next one waits, no longer than it may take itself. */
const slots = new CheckSlots(2);
const logger = new Logger('draw-svg');

export interface SvgBox {
  width: number;
  height: number;
  /** What shows through where the drawing has nothing. */
  background?: string;
}

/**
 * What the process runs. It loads the package itself, because ours has the loader
 * switched off. In a box the drawing fills it: it has no size of its own worth
 * keeping. Without one it comes in the size it names.
 */
const DRAW = `
const sharp = require(process.argv[1]);
const box = JSON.parse(process.argv[2]);
const input = [];
process.stdin.on('data', (part) => input.push(part)).on('end', async () => {
  const svg = Buffer.concat(input);
  const open = { failOn: 'error', limitInputPixels: 100e6 };
  let density = 72;
  if (box) {
    const own = await sharp(svg, open).metadata();
    const scale = Math.min(box.width / (own.width || box.width), box.height / (own.height || box.height));
    density = Math.max(36, Math.min(2400, Math.round(72 * scale)));
  }
  let picture = sharp(svg, { ...open, density });
  if (box) picture = picture.resize({ width: box.width, height: box.height, fit: 'inside', withoutEnlargement: true });
  if (box && box.background) picture = picture.flatten({ background: box.background });
  process.stdout.write(await picture.png({ compressionLevel: 9 }).toBuffer());
});`;

/** Runs `script` with the file on its standard input. Null when it gives no answer. Exported for the tests. */
export async function runDrawing(
  script: string,
  file: Buffer,
  args: string[] = [],
  timeoutMs = TIMEOUT_MS,
): Promise<Buffer | null> {
  const release = await slots.acquire(Date.now() + timeoutMs);
  if (!release) return null;
  try {
    return await new Promise((resolve) => {
      const child = execFile(
        process.execPath,
        ['--max-old-space-size=128', '-e', script, ...args],
        {
          encoding: 'buffer',
          // None of the API's own settings: they hold its keys.
          env: buildWorkerEnv(process.env, { VIPS_CONCURRENCY: '1' }),
          timeout: timeoutMs,
          killSignal: 'SIGKILL',
          maxBuffer: MAX_PNG_BYTES,
        },
        (error, stdout) => {
          if (error?.signal) logger.warn(`a drawing ended its process (${error.signal})`);
          resolve(error || !stdout.length ? null : stdout);
        },
      );
      // A process that is gone before it has read everything.
      child.stdin?.on('error', () => undefined);
      child.stdin?.end(file);
    });
  } finally {
    release();
  }
}

export async function drawSvg(
  svg: Buffer,
  box?: SvgBox,
): Promise<{ png: Buffer; width: number; height: number } | null> {
  const png = await runDrawing(DRAW, svg, [require.resolve('sharp'), JSON.stringify(box ?? null)]);
  if (!png) return null;
  const { width, height } = await sharp(png).metadata();
  return { png, width, height };
}

/** As sharp itself tells a drawing: an <svg tag near the start, or a zipped file. */
const mayBeSvg = (file: Buffer) =>
  /<svg/i.test(file.toString('latin1', 0, 1000)) || (file[0] === 0x1f && file[1] === 0x8b);

/**
 * What sharp says of a picture (its header is read, no more). An SVG under a
 * picture's name is drawn first: `bytes` is then its PNG, and `meta` says 'svg'.
 * Throws sharp's own error for anything else that is no picture.
 */
export async function openPicture(file: Buffer): Promise<{ bytes: Buffer; meta: sharp.Metadata }> {
  try {
    return { bytes: file, meta: await sharp(file, { failOn: 'none' }).metadata() };
  } catch (e) {
    const drawn = mayBeSvg(file) ? await drawSvg(file) : null;
    if (!drawn) throw e;
    return { bytes: drawn.png, meta: { ...(await sharp(drawn.png).metadata()), format: 'svg' } };
  }
}
