/**
 * free-space — the largest empty rectangle on a page (2026-12-11).
 *
 * A widget added from the palette (a click, no drop point) used to land to
 * the right of the LAST zone in the list, wrapping by rows and, once a row ran
 * off the bottom, back at (10, 10) on top of whatever was there. On a page
 * with a few widgets it routinely covered one. It now goes into the largest
 * free rectangle on the page that fits it; only when nothing fits does the old
 * placement apply.
 *
 * Pure, in template-percentage space (0–100 on both axes, top-left origin).
 * Coordinate compression: every box edge cuts the canvas into a grid of
 * cells; a cell is taken when a box covers it. For every band of rows the
 * free columns are scanned for runs, so each candidate is a maximal free
 * rectangle across that band. O(rows² × columns) with rows, columns ≤ 2n + 2.
 */

export interface FreeSpaceBox { x: number; y: number; width: number; height: number }
export interface FreeRect { x: number; y: number; w: number; h: number }

const clamp = (v: number) => Math.max(0, Math.min(100, v));

/**
 * The largest free rectangle (by area) that is at least `minW` × `minH`, or
 * null when none is. Ties go to the top-most, then left-most one.
 */
export function largestFreeRect(
  boxes: readonly FreeSpaceBox[],
  opts: { minW?: number; minH?: number } = {},
): FreeRect | null {
  const minW = Math.max(0, opts.minW ?? 0);
  const minH = Math.max(0, opts.minH ?? 0);
  const solid = boxes
    .map((b) => ({ x1: clamp(b.x), y1: clamp(b.y), x2: clamp(b.x + b.width), y2: clamp(b.y + b.height) }))
    .filter((b) => b.x2 > b.x1 && b.y2 > b.y1);
  const cuts = (pick: (b: (typeof solid)[number]) => number[]) =>
    Array.from(new Set([0, 100, ...solid.flatMap(pick)])).sort((a, b) => a - b);
  const xs = cuts((b) => [b.x1, b.x2]);
  const ys = cuts((b) => [b.y1, b.y2]);
  const nx = xs.length - 1;
  const ny = ys.length - 1;

  // taken[row][col]: does a box cover the middle of that cell?
  const taken: boolean[][] = [];
  for (let r = 0; r < ny; r++) {
    const cy = (ys[r] + ys[r + 1]) / 2;
    const row: boolean[] = [];
    for (let c = 0; c < nx; c++) {
      const cx = (xs[c] + xs[c + 1]) / 2;
      row.push(solid.some((b) => cx > b.x1 && cx < b.x2 && cy > b.y1 && cy < b.y2));
    }
    taken.push(row);
  }

  let best: FreeRect | null = null;
  for (let top = 0; top < ny; top++) {
    const free = new Array<boolean>(nx).fill(true);
    for (let bottom = top; bottom < ny; bottom++) {
      let any = false;
      for (let c = 0; c < nx; c++) {
        free[c] = free[c] && !taken[bottom][c];
        any = any || free[c];
      }
      if (!any) break; // every column is blocked from here down
      const h = ys[bottom + 1] - ys[top];
      if (h < minH) continue;
      for (let c = 0; c < nx; ) {
        if (!free[c]) { c++; continue; }
        let end = c;
        while (end + 1 < nx && free[end + 1]) end++;
        const w = xs[end + 1] - xs[c];
        if (w >= minW && (!best || w * h > best.w * best.h)) best = { x: xs[c], y: ys[top], w, h };
        c = end + 1;
      }
    }
  }
  return best;
}

/**
 * Where a `w` × `h` widget goes when it is added without a drop point: the
 * middle of the largest free rectangle that fits it, or null when nothing on
 * the page fits it (the caller keeps its older placement then).
 */
export function placeInFreeSpace(
  boxes: readonly FreeSpaceBox[],
  w: number,
  h: number,
): { x: number; y: number } | null {
  const rect = largestFreeRect(boxes, { minW: w, minH: h });
  if (!rect) return null;
  return { x: rect.x + (rect.w - w) / 2, y: rect.y + (rect.h - h) / 2 };
}
