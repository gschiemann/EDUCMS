// eslint-disable-next-line @typescript-eslint/no-require-imports
const { PNG } = require('pngjs') as { PNG: { sync: { read(data: Buffer): { width: number; height: number; data: Buffer } } } };

/**
 * Reads a screenshot of a board that shows one of the rotation test pictures
 * (`fixtures/rotation-{portrait,landscape}.{png,webm,mp4}`): a magenta field
 * with a red top band, a lime right band, a blue bottom band, a yellow left
 * band (each a tenth of the short side) and a cyan centre square (a quarter of
 * the short side). Every measurement here is a count of those six colours, so
 * it says where the PICTURE was drawn, whatever element drew it.
 */
export const TEST_COLOURS = {
  magenta: [255, 0, 255], red: [255, 0, 0], lime: [0, 255, 0], blue: [0, 0, 255], yellow: [255, 255, 0], cyan: [0, 255, 255],
} as const;
export type TestColour = keyof typeof TEST_COLOURS;
export type Box = { left: number; top: number; right: number; bottom: number };
export type ColourStats = { count: number; box: Box | null; cx: number; cy: number };

/** A pixel is a test colour only when every channel is within `tolerance` of it. */
export function classify(r: number, g: number, b: number, tolerance = 70): TestColour | null {
  for (const [name, [cr, cg, cb]] of Object.entries(TEST_COLOURS) as [TestColour, readonly number[]][]) {
    if (Math.abs(r - cr) <= tolerance && Math.abs(g - cg) <= tolerance && Math.abs(b - cb) <= tolerance) return name;
  }
  return null;
}

export type PictureReading = {
  width: number; height: number;
  colours: Record<TestColour, ColourStats>;
  /** Union box of every test-colour pixel. */
  picture: Box | null;
  /** Test-colour pixels outside `frame` grown by `slack` pixels. */
  outside: number;
  /** Where the outside pixels lie (for the failure message). */
  outsideBox: Box | null;
  /** Share of the pixels of `interior` that are test colours. */
  interiorCover: number;
};

/**
 * `frame` and `interior` are in the screenshot's own pixels. `slack` is the
 * allowance for antialiasing at the frame's edge: one device pixel.
 */
export function readPicture(png: Buffer, frame: Box, interior: Box | null, slack = 1, ignore: Box[] = []): PictureReading {
  const image = PNG.sync.read(png);
  const colours = Object.fromEntries(Object.keys(TEST_COLOURS).map(k => [k, { count: 0, box: null, cx: 0, cy: 0 }])) as unknown as Record<TestColour, ColourStats>;
  let picture: Box | null = null;
  let outside = 0; let outsideBox: Box | null = null;
  let interiorHits = 0; let interiorTotal = 0;
  const grow = (box: Box | null, x: number, y: number): Box => box
    ? { left: Math.min(box.left, x), top: Math.min(box.top, y), right: Math.max(box.right, x + 1), bottom: Math.max(box.bottom, y + 1) }
    : { left: x, top: y, right: x + 1, bottom: y + 1 };
  const inBox = (b: Box, x: number, y: number) => x >= b.left && x < b.right && y >= b.top && y < b.bottom;
  for (let y = 0; y < image.height; y++) {
    for (let x = 0; x < image.width; x++) {
      const i = (y * image.width + x) * 4;
      const colour = classify(image.data[i], image.data[i + 1], image.data[i + 2]);
      const inInterior = interior && inBox(interior, x + 0.5, y + 0.5);
      if (inInterior) interiorTotal++;
      if (!colour) continue;
      if (inInterior) interiorHits++;
      const stats = colours[colour];
      stats.count++; stats.cx += x + 0.5; stats.cy += y + 0.5; stats.box = grow(stats.box, x, y);
      if (x + 0.5 < frame.left - slack || x + 0.5 > frame.right + slack || y + 0.5 < frame.top - slack || y + 0.5 > frame.bottom + slack) {
        if (ignore.some(b => inBox(b, x + 0.5, y + 0.5))) continue;
        outside++; outsideBox = grow(outsideBox, x, y);
      } else picture = grow(picture, x, y);
    }
  }
  for (const stats of Object.values(colours)) if (stats.count) { stats.cx /= stats.count; stats.cy /= stats.count; }
  return { width: image.width, height: image.height, colours, picture, outside, outsideBox, interiorCover: interiorTotal ? interiorHits / interiorTotal : 1 };
}
