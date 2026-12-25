/**
 * Geometry for turning a board picture INSIDE its frame.
 *
 * A board slot is a frame the board's designer drew (a rectangle with its own
 * borders, corners and neighbours). A saved rotation turns the picture inside
 * that rectangle; the rectangle itself never moves or grows. Everything here
 * is pure arithmetic so the companion that runs on screens
 * (`scripts/board-media-controls.ts`, compiled for Chromium 83 / Safari 12)
 * and Jest share one definition.
 *
 * Coordinates: the frame is `width × height`, centred on the origin. The
 * picture is a box `box.width × box.height` in its own (unturned) axes, placed
 * at `offset` (also in its own axes) from the frame's centre and then turned
 * clockwise by `angle` degrees about that centre — CSS `rotate()` direction.
 */
export type MediaFit = 'contain' | 'cover' | 'fill';
export type Size = { width: number; height: number };
export type Point = { x: number; y: number };

/** Any saved value becomes a turn in [0, 360); anything that is not a finite number is no turn. */
export function normalizeTurn(angle: unknown): number {
  if (typeof angle !== 'number' || !Number.isFinite(angle)) return 0;
  const turn = ((angle % 360) + 360) % 360;
  // 359.9999999 from float arithmetic is a full turn.
  return Math.abs(turn - 360) < 1e-9 ? 0 : turn;
}

/** cos/sin magnitudes with float noise at the quarter turns removed. */
function trig(angle: number) {
  const r = (angle * Math.PI) / 180;
  const c = Math.abs(Math.cos(r)); const s = Math.abs(Math.sin(r));
  return { c: c < 1e-12 ? 0 : c, s: s < 1e-12 ? 0 : s };
}

/**
 * The frame's bounding box measured along the picture's own axes. A picture
 * box this size, turned by `angle`, covers the frame exactly at 0/90/180/270°
 * and covers it with margin at any other angle.
 */
export function frameInPictureAxes(frame: Size, angle: number): Size {
  const t = trig(angle);
  return { width: frame.width * t.c + frame.height * t.s, height: frame.width * t.s + frame.height * t.c };
}

/**
 * The picture's box for a fit.
 *
 * With the source's natural size (`natural`), the box IS the picture
 * (`exact: true`): draw the source stretched to it.
 * - contain: the largest undistorted picture whose turned outline fits the frame;
 * - cover: the smallest undistorted picture whose turned outline covers the frame;
 * - fill: the frame's own box in the picture's axes (at a quarter turn, the
 *   frame with width and height exchanged) — a stretch, as Fill always is.
 *
 * Without it (an image not loaded yet, a video before its metadata), the box
 * is a safe container (`exact: false`): draw the source with the same fit
 * INSIDE the box and it stays inside the frame (contain) or covers it (cover,
 * fill). At a quarter turn that is already exact for every fit.
 */
export function pictureBox(frame: Size, angle: number, fit: MediaFit, natural?: Size | null): Size & { exact: boolean } {
  const turn = normalizeTurn(angle);
  const bounds = frameInPictureAxes(frame, turn);
  const t = trig(turn); const c = t.c; const s = t.s;
  const known = !!natural && natural.width > 0 && natural.height > 0;
  if (fit === 'fill') return { ...bounds, exact: true };
  if (fit === 'cover') {
    if (!known) return { ...bounds, exact: false };
    const k = Math.max(bounds.width / natural!.width, bounds.height / natural!.height);
    return { width: natural!.width * k, height: natural!.height * k, exact: true };
  }
  // contain
  const shape = known ? natural! : (Math.round(turn / 90) % 2 ? { width: frame.height, height: frame.width } : frame);
  const k = Math.min(frame.width / (shape.width * c + shape.height * s), frame.height / (shape.width * s + shape.height * c));
  return { width: shape.width * k, height: shape.height * k, exact: known };
}

/**
 * Where an exact picture sits inside the container box, from a CSS
 * `object-position` / `background-position` given as fractions (0.5 = centre).
 * Returned as the picture centre's offset from the box centre, in picture axes.
 */
export function positionOffset(box: Size, picture: Size, position: Point = { x: 0.5, y: 0.5 }): Point {
  return { x: (box.width - picture.width) * (position.x - 0.5), y: (box.height - picture.height) * (position.y - 0.5) };
}

/**
 * A board's alignment (`object-position` / `background-position`, as
 * fractions) is about the FRAME: a logo set to hug the left of its frame
 * still hugs the left after its picture is turned. Expressed in the turned
 * picture's own axes, for `positionOffset`, at a quarter turn. At any other
 * angle a turned picture has no edge parallel to the frame's, and it is
 * centred.
 */
export function turnedPosition(position: Point, angle: number): Point {
  const turn = Math.round(normalizeTurn(angle) * 1e6) / 1e6;
  if (turn === 0) return position;
  // Screen +x expressed in picture axes is R⁻¹·(1, 0) = (cos, −sin);
  // screen +y is R⁻¹·(0, 1) = (sin, cos).
  if (turn === 90) return { x: position.y, y: 1 - position.x };
  if (turn === 180) return { x: 1 - position.x, y: 1 - position.y };
  if (turn === 270) return { x: 1 - position.y, y: position.x };
  return { x: 0.5, y: 0.5 };
}

/**
 * Parse a computed `object-position` / `background-position` (first layer)
 * into fractions. Percentages and the keywords are honoured; a length offset
 * cannot be carried into a box of another size and reads as the centre.
 */
export function parsePosition(value: string | null | undefined): Point {
  const words = String(value || '').split(',')[0].trim().split(/\s+/).filter(Boolean);
  const keyword: Record<string, number> = { left: 0, top: 0, center: 0.5, right: 1, bottom: 1 };
  const read = (word: string | undefined) => {
    if (!word) return 0.5;
    if (word in keyword) return keyword[word];
    const pct = /^(-?\d*\.?\d+)%$/.exec(word);
    return pct ? Number(pct[1]) / 100 : 0.5;
  };
  if (words.length === 1 && (words[0] === 'top' || words[0] === 'bottom')) return { x: 0.5, y: read(words[0]) };
  if (words.length >= 2 && (words[0] === 'top' || words[0] === 'bottom' || words[1] === 'left' || words[1] === 'right')) return { x: read(words[1]), y: read(words[0]) };
  return { x: read(words[0]), y: read(words[1]) };
}

/**
 * The transform that draws an element of size `element` (whose content is
 * stretched to its own box) as `picture` at `offset`, turned by `angle`,
 * about the element's centre: CSS applies the scale first, then the move,
 * then the turn.
 */
export function elementTransform(element: Size, picture: Size, angle: number, offset: Point = { x: 0, y: 0 }): string {
  const sx = picture.width / element.width; const sy = picture.height / element.height;
  return `rotate(${round(normalizeTurn(angle))}deg) translate(${round(offset.x)}px, ${round(offset.y)}px) scale(${round(sx, 6)}, ${round(sy, 6)})`;
}

/**
 * The frame's corners expressed in the element's own untransformed
 * coordinates (origin at its top-left), for a `clip-path: polygon()` that
 * keeps the transformed element inside its frame. The element's box is the
 * frame. Inverse of `elementTransform`: unturn, unmove, unscale.
 */
export function frameClipPolygon(element: Size, picture: Size, angle: number, offset: Point = { x: 0, y: 0 }): Point[] {
  const r = (normalizeTurn(angle) * Math.PI) / 180;
  const cos = Math.cos(r); const sin = Math.sin(r);
  const sx = picture.width / element.width; const sy = picture.height / element.height;
  const cx = element.width / 2; const cy = element.height / 2;
  return [[0, 0], [element.width, 0], [element.width, element.height], [0, element.height]].map(corner => {
    const qx = corner[0] - cx; const qy = corner[1] - cy;
    // R⁻¹ for a clockwise screen rotation (y down): [cos sin; -sin cos].
    const ux = cos * qx + sin * qy - offset.x; const uy = -sin * qx + cos * qy - offset.y;
    return { x: cx + ux / sx, y: cy + uy / sy };
  });
}

export function polygonCss(points: Point[]): string {
  return `polygon(${points.map(p => `${round(p.x, 3)}px ${round(p.y, 3)}px`).join(', ')})`;
}

function round(value: number, digits = 4) {
  const f = 10 ** digits;
  const v = Math.round(value * f) / f;
  return Object.is(v, -0) ? 0 : v;
}

/**
 * Points given in the frame's coordinates (the element's own box, untransformed,
 * origin top-left) expressed in the turned element's own coordinates — what a
 * `clip-path` on the turned element needs so that the clip stays put on the
 * screen. `frameClipPolygon` is this for the frame's four corners.
 */
export function frameToElement(element: Size, picture: Size, angle: number, offset: Point, points: Point[]): Point[] {
  const r = (normalizeTurn(angle) * Math.PI) / 180;
  const cos = Math.cos(r); const sin = Math.sin(r);
  const sx = picture.width / element.width; const sy = picture.height / element.height;
  const cx = element.width / 2; const cy = element.height / 2;
  return points.map(p => {
    const qx = p.x - cx; const qy = p.y - cy;
    const ux = cos * qx + sin * qy - offset.x; const uy = -sin * qx + cos * qy - offset.y;
    return { x: cx + ux / sx, y: cy + uy / sy };
  });
}

/** A polygon clipped to the rectangle 0..width × 0..height (Sutherland–Hodgman). */
export function clipToBox(points: Point[], width: number, height: number): Point[] {
  const edges: [(p: Point) => boolean, (a: Point, b: Point) => Point][] = [
    [p => p.x >= 0, (a, b) => ({ x: 0, y: a.y + (b.y - a.y) * (0 - a.x) / (b.x - a.x) })],
    [p => p.x <= width, (a, b) => ({ x: width, y: a.y + (b.y - a.y) * (width - a.x) / (b.x - a.x) })],
    [p => p.y >= 0, (a, b) => ({ x: a.x + (b.x - a.x) * (0 - a.y) / (b.y - a.y), y: 0 })],
    [p => p.y <= height, (a, b) => ({ x: a.x + (b.x - a.x) * (height - a.y) / (b.y - a.y), y: height })],
  ];
  let out = points;
  for (const edge of edges) {
    const inside = edge[0]; const cross = edge[1];
    const input = out; out = [];
    for (let i = 0; i < input.length; i++) {
      const a = input[(i + input.length - 1) % input.length]; const b = input[i];
      if (inside(b)) { if (!inside(a)) out.push(cross(a, b)); out.push(b); } else if (inside(a)) out.push(cross(a, b));
    }
  }
  return out;
}

/**
 * A computed `clip-path` basic shape as a polygon in the box's own pixels:
 * polygon(), inset() (rounded corners approximated), circle(), ellipse().
 * `null` for none, a box keyword (the box itself) or anything this cannot
 * read (url(), path()): the caller clips to the frame alone.
 */
export function clipShapePolygon(value: string | null | undefined, width: number, height: number): Point[] | null {
  const text = String(value || '').trim();
  const m = /^(polygon|inset|circle|ellipse)\((.*)\)/.exec(text);
  if (!m) return null;
  const kind = m[1]; const body = m[2].trim();
  const len = (v: string, of: number) => /%$/.test(v) ? (parseFloat(v) / 100) * of : parseFloat(v) || 0;
  const ring = (cx: number, cy: number, rx: number, ry: number, from = 0, to = 2 * Math.PI, steps = 64): Point[] => {
    const pts: Point[] = [];
    for (let i = 0; i <= steps; i++) { const t = from + ((to - from) * i) / steps; pts.push({ x: cx + rx * Math.cos(t), y: cy + ry * Math.sin(t) }); }
    return pts;
  };
  const at = (s: string): Point => {
    const w = s.trim().split(/\s+/);
    const pos = parsePosition(w.join(' '));
    const px = (word: string | undefined, of: number, fallback: number) => word && /px$/.test(word) ? parseFloat(word) : fallback * of;
    return { x: px(w[0], width, pos.x), y: px(w[1], height, pos.y) };
  };
  if (kind === 'polygon') {
    const list = body.replace(/^(nonzero|evenodd)\s*,/, '').split(',').map(pair => pair.trim().split(/\s+/));
    return list.map(p => ({ x: len(p[0], width), y: len(p[1], height) }));
  }
  if (kind === 'inset') {
    const parts = body.split(/\s+round\s+/);
    const v = parts[0].trim().split(/\s+/);
    const t = len(v[0], height); const r = len(v[1] ?? v[0], width); const b = len(v[2] ?? v[0], height); const l = len(v[3] ?? v[1] ?? v[0], width);
    const box = { left: l, top: t, right: width - r, bottom: height - b };
    const radius = parts[1] ? len(parts[1].trim().split(/[\s/]+/)[0], Math.min(width, height)) : 0;
    const k = Math.max(0, Math.min(radius, (box.right - box.left) / 2, (box.bottom - box.top) / 2));
    if (!k) return [{ x: box.left, y: box.top }, { x: box.right, y: box.top }, { x: box.right, y: box.bottom }, { x: box.left, y: box.bottom }];
    return [
      ...ring(box.right - k, box.top + k, k, k, -Math.PI / 2, 0, 8),
      ...ring(box.right - k, box.bottom - k, k, k, 0, Math.PI / 2, 8),
      ...ring(box.left + k, box.bottom - k, k, k, Math.PI / 2, Math.PI, 8),
      ...ring(box.left + k, box.top + k, k, k, Math.PI, 1.5 * Math.PI, 8),
    ];
  }
  const split = body.split(/\s+at\s+/);
  const centre = split[1] ? at(split[1]) : { x: width / 2, y: height / 2 };
  const radii = split[0].trim() ? split[0].trim().split(/\s+/) : [];
  const side = (word: string | undefined, axis: 'x' | 'y' | 'r') => {
    const dx = [centre.x, width - centre.x]; const dy = [centre.y, height - centre.y];
    const pick = (list: number[], far: boolean) => far ? Math.max(...list) : Math.min(...list);
    if (!word || word === 'closest-side' || word === 'farthest-side') {
      const far = word === 'farthest-side';
      if (axis === 'x') return pick(dx, far);
      if (axis === 'y') return pick(dy, far);
      return pick([...dx, ...dy], far);
    }
    const of = axis === 'x' ? width : axis === 'y' ? height : Math.sqrt((width * width + height * height) / 2);
    return len(word, of);
  };
  if (kind === 'circle') { const r = side(radii[0], 'r'); return ring(centre.x, centre.y, r, r); }
  return ring(centre.x, centre.y, side(radii[0], 'x'), side(radii[1], 'y'));
}
