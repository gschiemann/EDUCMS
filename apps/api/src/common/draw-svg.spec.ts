import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { drawSvg, openPicture, runDrawing } from './draw-svg';
import sharp from './sharp';

jest.setTimeout(60_000);

const svg = (inner: string, size = 'width="300" height="80"') =>
  Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" ${size}>${inner}</svg>`);
const BAR = svg('<rect width="150" height="80" fill="#e8112d"/>');
const pixels = async (png: Buffer) => {
  const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const at = (x: number, y: number) => [...data.subarray((y * info.width + x) * 4, (y * info.width + x) * 4 + 4)];
  return { at, size: [info.width, info.height] };
};

describe('sharp in the API', () => {
  it.each([
    ['a drawing', BAR],
    ['a drawing with an XML header', Buffer.concat([Buffer.from('<?xml version="1.0"?>\n'), BAR])],
  ])('does not open %s', async (_what, file) => {
    await expect(sharp(file).metadata()).rejects.toThrow(/unsupported image format/);
    await expect(sharp(file, { failOn: 'none' }).png().toBuffer()).rejects.toThrow(/unsupported image format/);
  });

  it('is loaded in one place, where that is switched off', () => {
    const src = join(__dirname, '..');
    const loads = readdirSync(src, { recursive: true, encoding: 'utf8' })
      .filter((file) => file.endsWith('.ts') && !file.endsWith('.spec.ts'))
      .filter((file) => /(?:from|require\(|import\()\s*['"]sharp['"]/.test(readFileSync(join(src, file), 'utf8')));
    expect(loads.map((file) => relative('.', file))).toEqual([join('common', 'sharp.ts')]);
  });
});

describe('drawSvg', () => {
  it('fills the box, keeps the proportions and leaves the rest see-through', async () => {
    const drawn = (await drawSvg(BAR, { width: 600, height: 600 }))!;
    expect([drawn.width, drawn.height]).toEqual([600, 160]);
    const { at, size } = await pixels(drawn.png);
    expect(size).toEqual([600, 160]);
    expect(at(100, 80)).toEqual([0xe8, 0x11, 0x2d, 255]);
    expect(at(500, 80)[3]).toBe(0);
  });

  it('puts the background under it, and comes in its own size without a box', async () => {
    const [flat, own] = await Promise.all([
      drawSvg(BAR, { width: 300, height: 80, background: '#ffffff' }),
      drawSvg(BAR),
    ]);
    expect((await pixels(flat!.png)).at(250, 40)).toEqual([255, 255, 255, 255]);
    expect([own!.width, own!.height]).toEqual([300, 80]);
  });

  it('has no picture for what cannot be drawn', async () => {
    expect(await drawSvg(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><rect'))).toBeNull();
    expect(await drawSvg(Buffer.from('not a drawing'))).toBeNull();
  });

  it('outlives a process that ends, hangs or answers without end', async () => {
    const at = Date.now();
    expect(await runDrawing('process.abort()', BAR)).toBeNull();
    expect(await runDrawing('process.exit(0)', BAR)).toBeNull();
    expect(await runDrawing('setInterval(() => {}, 1000)', BAR, [], 1500)).toBeNull();
    expect(await runDrawing(`const part = Buffer.alloc(1 << 20); (function more() { process.stdout.write(part, more); })()`, BAR)).toBeNull();
    expect(Date.now() - at).toBeLessThan(30_000);
    expect(await drawSvg(BAR)).not.toBeNull();
  });

  it('hands that process none of our settings', async () => {
    process.env.DRAW_SVG_TEST_KEY = 'a key of the API';
    try {
      const seen = JSON.parse(String(await runDrawing('process.stdout.write(JSON.stringify(process.env))', BAR)));
      expect(seen.VIPS_CONCURRENCY).toBe('1');
      expect(seen).not.toHaveProperty('DRAW_SVG_TEST_KEY');
    } finally {
      delete process.env.DRAW_SVG_TEST_KEY;
    }
  });
});

describe('openPicture', () => {
  it('hands a picture back as it is', async () => {
    const png = await sharp({ create: { width: 7, height: 5, channels: 3, background: '#123456' } }).png().toBuffer();
    const opened = await openPicture(png);
    expect(opened.bytes).toBe(png);
    expect(opened.meta).toMatchObject({ format: 'png', width: 7, height: 5 });
  });

  it('draws a drawing that came under the name of a picture, and says what it was', async () => {
    const opened = await openPicture(BAR);
    expect(opened.meta).toMatchObject({ format: 'svg', width: 300, height: 80 });
    expect((await sharp(opened.bytes).metadata()).format).toBe('png');
  });

  it('gives sharp\'s own reason for anything else', async () => {
    await expect(openPicture(Buffer.from('<!doctype html><p>404'))).rejects.toThrow(/unsupported image format/);
    await expect(openPicture(svg('<rect'))).rejects.toThrow(/unsupported image format/);
  });
});
