/**
 * rotated-bounds — the box a rotated zone really covers (2026-12-12).
 *
 * Owner-reported bug: a rotated image could overlap the text beside it. A
 * zone's rotation (`defaultConfig._zoneRotation`) is drawn as
 * `transform: rotate(deg)` about the zone's centre — in the builder
 * (BuilderZone), Preview (TemplatePreviewModal) and on the player
 * (TemplateSlide) alike — so on the glass a rotated zone covers MORE than its
 * stored x/y/width/height. Snapping, the group box, free-space placement and
 * the align / distribute buttons all used the stored (unrotated) box, so an
 * image snapped "flush" against a text zone poked its corners into it.
 *
 * This module gives the axis-aligned bounding box of the rotated zone. It is
 * editor-only geometry: it never changes what is stored or how a saved design
 * renders.
 *
 * Units: zones live in template percentages (0–100 on each axis) but rotation
 * happens in pixels, so the canvas aspect matters. `canvas` is any width /
 * height pair with the template's aspect (screen pixels or the on-screen
 * canvas rect).
 */

export interface Box { x: number; y: number; width: number; height: number }
export interface CanvasSize { width: number; height: number }

/** The zone's rotation in degrees (0 when none or not a finite number). */
export function zoneRotationDeg(zone: { defaultConfig?: unknown }): number {
  const cfg = (zone.defaultConfig ?? null) as Record<string, unknown> | null;
  const r = cfg && typeof cfg === 'object' ? Number(cfg._zoneRotation) : 0;
  return Number.isFinite(r) ? r : 0;
}

function validCanvas(canvas: CanvasSize | undefined | null): canvas is CanvasSize {
  return !!canvas && canvas.width > 0 && canvas.height > 0 && Number.isFinite(canvas.width) && Number.isFinite(canvas.height);
}

/**
 * Axis-aligned bounds of `box` rotated by `degrees` about its centre, in the
 * same percentage space. Unrotated (or a multiple of 180°) returns the box.
 */
export function rotatedBounds(box: Box, degrees: number, canvas: CanvasSize | undefined | null): Box {
  const plain = { x: box.x, y: box.y, width: box.width, height: box.height };
  if (!degrees || !validCanvas(canvas)) return plain;
  const a = (degrees * Math.PI) / 180;
  const cos = Math.abs(Math.cos(a));
  const sin = Math.abs(Math.sin(a));
  // Float dust: rotate(180deg) is exactly the box again.
  if (sin < 1e-9) return plain;
  const wPx = (box.width / 100) * canvas.width;
  const hPx = (box.height / 100) * canvas.height;
  const width = ((wPx * cos + hPx * sin) / canvas.width) * 100;
  const height = ((wPx * sin + hPx * cos) / canvas.height) * 100;
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  return { x: cx - width / 2, y: cy - height / 2, width, height };
}

/** The box a zone covers on the glass (its rotated bounds). */
export function visualBox<Z extends Box & { defaultConfig?: unknown }>(zone: Z, canvas: CanvasSize | undefined | null): Box {
  return rotatedBounds(zone, zoneRotationDeg(zone), canvas);
}

/**
 * The zone with its geometry swapped for its visual box — for code that reads
 * `x/y/width/height` off a zone (snap targets, free-space obstacles).
 */
export function withVisualBox<Z extends Box & { defaultConfig?: unknown }>(zone: Z, canvas: CanvasSize | undefined | null): Z {
  const v = visualBox(zone, canvas);
  if (v.x === zone.x && v.y === zone.y && v.width === zone.width && v.height === zone.height) return zone;
  return { ...zone, ...v };
}

/**
 * How far the visual box's top-left sits from the stored top-left. Rotation is
 * about the centre, so moving the zone moves its visual box by the same
 * amount: stored = visual − offset.
 */
export function visualOffset<Z extends Box & { defaultConfig?: unknown }>(zone: Z, canvas: CanvasSize | undefined | null): { dx: number; dy: number } {
  const v = visualBox(zone, canvas);
  return { dx: v.x - zone.x, dy: v.y - zone.y };
}

export type AlignMode = 'left' | 'centerX' | 'right' | 'top' | 'centerY' | 'bottom';

/**
 * The align buttons for a multi-selection, on what is on the glass: each
 * zone's rotated bounds are lined up against the selection's rotated extent,
 * and the result is returned as the STORED x or y to write per zone id.
 * Unrotated zones get exactly the old answer.
 */
export function alignSelection<Z extends Box & { id: string; defaultConfig?: unknown }>(
  zones: readonly Z[],
  mode: AlignMode,
  canvas: CanvasSize | undefined | null,
): Record<string, { x: number } | { y: number }> {
  const out: Record<string, { x: number } | { y: number }> = {};
  if (zones.length === 0) return out;
  const vis = zones.map((z) => ({ z, v: visualBox(z, canvas) }));
  const left = Math.min(...vis.map(({ v }) => v.x));
  const right = Math.max(...vis.map(({ v }) => v.x + v.width));
  const top = Math.min(...vis.map(({ v }) => v.y));
  const bottom = Math.max(...vis.map(({ v }) => v.y + v.height));
  for (const { z, v } of vis) {
    const dx = v.x - z.x;
    const dy = v.y - z.y;
    switch (mode) {
      case 'left': out[z.id] = { x: left - dx }; break;
      case 'centerX': out[z.id] = { x: (left + right) / 2 - v.width / 2 - dx }; break;
      case 'right': out[z.id] = { x: right - v.width - dx }; break;
      case 'top': out[z.id] = { y: top - dy }; break;
      case 'centerY': out[z.id] = { y: (top + bottom) / 2 - v.height / 2 - dy }; break;
      case 'bottom': out[z.id] = { y: bottom - v.height - dy }; break;
    }
  }
  return out;
}
