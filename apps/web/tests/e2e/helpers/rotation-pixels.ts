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

const PAIRS = (() => {
  const list = Object.values(TEST_COLOURS); const out: [readonly number[], readonly number[]][] = [];
  for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) out.push([list[i], list[j]]);
  return out;
})();
/**
 * Part of the picture: a test colour, or a blend of two of them (a scaled
 * picture filters across the boundary between two bands, and the boundary
 * pixel is neither colour).
 */
export function isPicture(r: number, g: number, b: number, tolerance = 45): boolean {
  if (classify(r, g, b)) return true;
  for (const [a, c] of PAIRS) {
    const d = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const len = d[0] * d[0] + d[1] * d[1] + d[2] * d[2];
    const t = Math.max(0, Math.min(1, ((r - a[0]) * d[0] + (g - a[1]) * d[1] + (b - a[2]) * d[2]) / len));
    const e = [a[0] + t * d[0] - r, a[1] + t * d[1] - g, a[2] + t * d[2] - b];
    if (e[0] * e[0] + e[1] * e[1] + e[2] * e[2] <= tolerance * tolerance) return true;
  }
  return false;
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
  /** Test-colour pixels outside the frame's own painted shape (`shape.allowed`). */
  outsideShape: number;
  outsideShapeBox: Box | null;
  /** Share of the pixels of `interior` that are the picture (a test colour or a blend of two). */
  interiorCover: number;
};

/**
 * `frame` and `interior` are in the screenshot's own pixels. `slack` is the
 * allowance for antialiasing at the frame's edge: one device pixel.
 * `tolerance` is how far (per channel) a pixel may be from a test colour and
 * still count as one; a board whose own artwork is close to a test colour
 * passes a tighter value.
 */
export function readPicture(png: Buffer, frame: Box, interior: Box | null, slack = 1, ignore: Box[] = [], shape?: { interior: Uint8Array; allowed: Uint8Array }, tolerance = 70): PictureReading {
  const image = PNG.sync.read(png);
  let outsideShape = 0; let outsideShapeBox: Box | null = null;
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
      const colour = classify(image.data[i], image.data[i + 1], image.data[i + 2], tolerance);
      const inInterior = shape ? shape.interior[y * image.width + x] === 1 : interior && inBox(interior, x + 0.5, y + 0.5);
      if (inInterior) { interiorTotal++; if (colour || isPicture(image.data[i], image.data[i + 1], image.data[i + 2])) interiorHits++; }
      if (!colour) continue;
      if (shape && !shape.allowed[y * image.width + x]) { outsideShape++; outsideShapeBox = grow(outsideShapeBox, x, y); }
      const stats = colours[colour];
      stats.count++; stats.cx += x + 0.5; stats.cy += y + 0.5; stats.box = grow(stats.box, x, y);
      if (x + 0.5 < frame.left - slack || x + 0.5 > frame.right + slack || y + 0.5 < frame.top - slack || y + 0.5 > frame.bottom + slack) {
        if (ignore.some(b => inBox(b, x + 0.5, y + 0.5))) continue;
        outside++; outsideBox = grow(outsideBox, x, y);
      } else picture = grow(picture, x, y);
    }
  }
  for (const stats of Object.values(colours)) if (stats.count) { stats.cx /= stats.count; stats.cy /= stats.count; }
  return { width: image.width, height: image.height, colours, picture, outside, outsideBox, outsideShape, outsideShapeBox, interiorCover: interiorTotal ? interiorHits / interiorTotal : 1 };
}

/**
 * Serve a test-media fixture the way a media server does: byte ranges
 * answered with 206. Linux WebKit's media loader asks for ranges; answered
 * with a whole-file 200 it sometimes reports a network error, and a board
 * then hides its video by design — a capture with no picture in it.
 */
export function fixtureResponse(file: Buffer, contentType: string, range: string | undefined): { status: number; contentType: string; headers: Record<string, string>; body: Buffer } {
  const m = range && /bytes=(\d*)-(\d*)/.exec(range);
  if (!m) return { status: 200, contentType, headers: { 'accept-ranges': 'bytes', 'content-length': String(file.length) }, body: file };
  const start = m[1] ? Number(m[1]) : Math.max(0, file.length - Number(m[2]));
  const end = m[1] && m[2] ? Math.min(Number(m[2]), file.length - 1) : file.length - 1;
  return { status: 206, contentType, headers: { 'accept-ranges': 'bytes', 'content-range': `bytes ${start}-${end}/${file.length}`, 'content-length': String(end - start + 1) }, body: file.subarray(start, end + 1) };
}

/**
 * Where a frame paints its picture: every pixel of a capture that is the test
 * picture (or a blend of two of its colours). Taken from the slot's own,
 * unturned picture drawn with Fill, it is the shape the designer gave the
 * frame — a rectangle, rounded corners, a pentagon clip, a tilted polaroid.
 */
export function pictureMask(png: Buffer): { width: number; height: number; mask: Uint8Array } {
  const image = PNG.sync.read(png);
  const mask = new Uint8Array(image.width * image.height);
  for (let i = 0; i < mask.length; i++) if (isPicture(image.data[i * 4], image.data[i * 4 + 1], image.data[i * 4 + 2])) mask[i] = 1;
  return { width: image.width, height: image.height, mask };
}
/** Grow (r > 0) or shrink (r < 0) a mask by |r| pixels (a square neighbourhood). */
export function morph(mask: Uint8Array, width: number, height: number, r: number): Uint8Array {
  const out = new Uint8Array(mask.length); const k = Math.abs(r); const grow = r > 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    let v = grow ? 0 : 1;
    for (let dy = -k; dy <= k && (grow ? !v : v); dy++) for (let dx = -k; dx <= k; dx++) {
      const yy = y + dy; const xx = x + dx;
      const m = yy < 0 || yy >= height || xx < 0 || xx >= width ? 0 : mask[yy * width + xx];
      if (grow && m) { v = 1; break; }
      if (!grow && !m) { v = 0; break; }
    }
    out[y * width + x] = v;
  }
  return out;
}

/**
 * How a board slot's turn is drawn, read in the board: the slot's own turn
 * (the frame — it must stay 0) and the picture's (the media element's
 * transform, or the inner layer that paints a background slot's picture).
 */
export async function slotTurn(slot: { evaluate<R>(fn: (el: Element) => R): Promise<R> }): Promise<{ frame: number; picture: number | null }> {
  return slot.evaluate(el => {
    const deg = (t: string) => {
      const m = /matrix\(([^)]+)\)/.exec(t);
      if (!m) return 0;
      const v = m[1].split(',').map(Number);
      return Math.round((((Math.atan2(v[1], v[0]) * 180) / Math.PI) + 360) % 360) % 360;
    };
    const layer = el.querySelector(':scope > [data-educms-turned-picture] > div');
    const media = el.matches('img,video') ? [el] : Array.from(el.querySelectorAll('img,video'));
    const shown = media.find(m => getComputedStyle(m).opacity !== '0') || media[0];
    const target = layer || shown;
    // An <img>/<video> that IS the slot carries the picture's turn itself; its
    // frame is its own box, held in place by the clip-path drawn with the turn.
    const self = el.matches('img,video');
    const frame = self ? (/polygon\(/.test((el as HTMLElement).style.getPropertyValue('clip-path')) || deg(getComputedStyle(el).transform) === 0 ? 0 : deg(getComputedStyle(el).transform)) : deg(getComputedStyle(el).transform);
    return { frame, picture: target ? deg(getComputedStyle(target).transform) : null };
  });
}

/**
 * The picture a board slot draws, wherever it is drawn: the <img> (the slot
 * itself or inside it), else — for a background-painted slot — the inner layer
 * that paints it while a turn is saved, else the slot's own background.
 */
export function slotPicture(slot: { evaluate<R>(fn: (el: Element) => R): Promise<R> }): Promise<string> {
  return slot.evaluate(el => {
    const img = (el.matches('img') ? el : el.querySelector('img'))?.getAttribute('src');
    if (img) return img;
    const layer = el.querySelector(':scope > [data-educms-turned-picture] > div');
    return (layer && getComputedStyle(layer).backgroundImage !== 'none' ? getComputedStyle(layer).backgroundImage : '') || getComputedStyle(el).backgroundImage;
  });
}

/**
 * The fit a slot's picture is drawn with. Unturned: the media element's
 * object-fit, or the slot's background-size. Turned: a background slot's inner
 * layer keeps the fit as its background-size; a turned <img>/<video> is drawn
 * stretched to the box its fit computed, so the fit is read from that box —
 * the picture's own shape (not distorted) and whether its turned outline fits
 * inside the frame (contain) or covers it (cover).
 */
export function slotFit(slot: { evaluate<R>(fn: (el: Element) => R): Promise<R> }): Promise<string> {
  return slot.evaluate(el => {
    const layer = el.querySelector<HTMLElement>(':scope > [data-educms-turned-picture] > div');
    if (layer) { const size = getComputedStyle(layer).backgroundSize; return size === '100% 100%' ? 'fill' : size.split(',')[0].trim(); }
    const media = (el.matches('img,video') ? el : el.querySelector('img,video')) as HTMLImageElement | HTMLVideoElement | null;
    if (!media) return getComputedStyle(el).backgroundSize.split(',')[0].trim();
    const cs = getComputedStyle(media);
    const m = /matrix\(([^)]+)\)/.exec(cs.transform);
    if (cs.objectFit !== 'fill' || !m) return cs.objectFit;
    const v = m[1].split(',').map(Number);
    const sx = Math.hypot(v[0], v[1]); const sy = Math.hypot(v[2], v[3]);
    const w = media.offsetWidth * sx; const h = media.offsetHeight * sy;
    const nw = media instanceof HTMLImageElement ? media.naturalWidth : media.videoWidth;
    const nh = media instanceof HTMLImageElement ? media.naturalHeight : media.videoHeight;
    if (!nw || !nh || Math.abs(w / h - nw / nh) > 0.02 * (nw / nh)) return 'fill';
    const turn = Math.atan2(v[1], v[0]); const c = Math.abs(Math.cos(turn)); const s = Math.abs(Math.sin(turn));
    const ow = w * c + h * s; const oh = w * s + h * c;
    return ow <= media.offsetWidth + 1 && oh <= media.offsetHeight + 1 ? 'contain' : 'cover';
  });
}
