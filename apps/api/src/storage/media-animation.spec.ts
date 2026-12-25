import sharp from 'sharp';
import { crc32 } from 'node:zlib';
import { MediaOptimizationService } from './media-optimization.service';

/** Two 64×64 frames as an animated WebP. */
async function animatedWebp(): Promise<Buffer> {
  const raw = Buffer.alloc(64 * 128 * 3);
  raw.fill(200, 0, 64 * 64 * 3);
  return sharp(raw, { raw: { width: 64, height: 128, channels: 3, pageHeight: 64 } })
    .webp({ lossless: true, loop: 0 })
    .toBuffer();
}

/** A real PNG carrying the APNG control chunk ahead of its image data. */
async function apng(): Promise<Buffer> {
  const png = await sharp({ create: { width: 64, height: 64, channels: 3, background: '#225588' } })
    .png({ compressionLevel: 0 })
    .toBuffer();
  const body = Buffer.alloc(12);
  body.write('acTL');
  body.writeUInt32BE(2, 4);
  const length = Buffer.from([0, 0, 0, 8]);
  const check = Buffer.alloc(4);
  check.writeUInt32BE(crc32(body));
  const at = 33; // signature + IHDR
  return Buffer.concat([png.subarray(0, at), length, body, check, png.subarray(at)]);
}

describe('animated uploads keep their frames', () => {
  const service = new MediaOptimizationService();

  it.each([
    ['image/webp', '.webp', animatedWebp],
    ['image/png', '.png', apng],
  ])('%s is stored as uploaded', async (mime, ext, make) => {
    const source = await make();
    const uploaded = await service.optimizeImageForUpload(source, mime, ext);
    expect(uploaded.buffer.equals(source)).toBe(true);
    expect(uploaded.originalDimensions).toEqual({ w: 64, h: 64 });
    const published = await service.optimizeImageForUpload(source, mime, ext, 32, 32);
    expect(published.buffer.equals(source)).toBe(true);
  });

  it('a still PNG is still re-encoded', async () => {
    const still = await sharp({ create: { width: 64, height: 64, channels: 3, background: '#225588' } })
      .png({ compressionLevel: 0 })
      .toBuffer();
    expect((await service.optimizeImageForUpload(still, 'image/png', '.png')).optimized).toBe(true);
  });
});
