/**
 * Pure zone geometry helpers for the Properties panel's one-tap layout buttons.
 *
 * "Fit Height" (Codex T07, 2026-09-13): the old formula set the width to
 * `height × canvasAspect` — it ignored the zone's own width entirely, so a
 * narrow logo and a wide banner got the same result. Fit to the full canvas
 * height while keeping the zone's OWN aspect ratio (all values are canvas
 * percentages, so width% / height% is the aspect in canvas units); a zone
 * wider than the canvas at full height is clamped to 100% (cropped), never
 * pushed off-canvas.
 */
export function fitHeightGeometry(zone: { width: number; height: number }): { x: number; y: number; width: number; height: number } {
  const h = Math.max(zone.height, 0.01);
  const width = Math.max(3, Math.min(100, (zone.width / h) * 100));
  return { x: (100 - width) / 2, y: 0, width, height: 100 };
}

/** Resize in the selection's local axes, keeping the opposite rotated edge anchored. */
export function rotateResizeFrame(
  original: { x: number; y: number; width: number; height: number },
  resized: { x: number; y: number; width: number; height: number },
  degrees: number,
  canvas: { width: number; height: number },
) {
  const angle = degrees * Math.PI / 180;
  const dx = (resized.x + resized.width / 2 - original.x - original.width / 2) / 100 * canvas.width;
  const dy = (resized.y + resized.height / 2 - original.y - original.height / 2) / 100 * canvas.height;
  return {
    ...resized,
    x: original.x + original.width / 2 + (dx * Math.cos(angle) - dy * Math.sin(angle)) / canvas.width * 100 - resized.width / 2,
    y: original.y + original.height / 2 + (dx * Math.sin(angle) + dy * Math.cos(angle)) / canvas.height * 100 - resized.height / 2,
  };
}

/**
 * Where a pasted copy of a zone lands (owner-reported bug, 2026-12-12).
 *
 * Paste nudges a copy +3/+3 so it does not sit exactly on its source — but it
 * used to cap x/y at 95 without looking at the width, so a full-width zone
 * (x=0, w=100) pasted at x=3, w=100. The API refuses any zone with
 * x+w > 100 (TEMPLATE_ZONE_OVERFLOWS_CANVAS), and the whole Save failed.
 *
 * The copy keeps its source's size (clamped into 0..100) and moves by the
 * offset only as far as the canvas allows: a full-width copy stays at x=0,
 * a right-aligned one stays flush right. Non-finite values (never expected,
 * but a NaN would fail the API's number check) fall back to the canvas edge.
 */
export const PASTE_OFFSET = 3;
export function pastedZoneGeometry(
  src: { x: number; y: number; width: number; height: number },
  minSize: number,
): { x: number; y: number; width: number; height: number } {
  const finite = (v: number, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
  const width = Math.max(minSize, Math.min(100, finite(src.width, 100)));
  const height = Math.max(minSize, Math.min(100, finite(src.height, 100)));
  const x = Math.max(0, Math.min(100 - width, finite(src.x, 0) + PASTE_OFFSET));
  const y = Math.max(0, Math.min(100 - height, finite(src.y, 0) + PASTE_OFFSET));
  return { x, y, width, height };
}
