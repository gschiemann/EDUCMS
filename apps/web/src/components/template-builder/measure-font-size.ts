/**
 * Measure the actual rendered font-size of a zone (or a specific
 * data-field hotspot inside a zone) on the canvas. Used by FontSizeField
 * to anchor the stepper on the visible size instead of a hardcoded 48.
 *
 * Returns null if the zone isn't on screen yet (template still loading,
 * preview mode hides the canvas, etc). The caller falls back to its
 * hardcoded default in that case.
 *
 * Note: getComputedStyle returns CSS px, which a transform does not change,
 * and a widget body on the canvas is laid out in SCREEN pixels and shrunk
 * with a transform (canvas-scale.ts) — so what we read IS the size the
 * screen draws, exactly what the operator should be stepping from.
 *
 * Only the widget's own body is measured (never the builder's chrome on the
 * zone), and only elements that hold text THEMSELVES: a wrapper that merely
 * contains the label is not the label, and its inherited 16 px was once
 * reported as a Button's size.
 */
export function measureZoneFontSize(zoneId: string, fieldKey?: string | null): number | null {
  if (typeof window === 'undefined' || typeof document === 'undefined') return null;
  const zoneSel = `[data-zone-id="${CSS.escape(zoneId)}"]`;
  const zone = document.querySelector(zoneSel) as HTMLElement | null;
  if (!zone) return null;
  const root = (zone.querySelector('[data-widget-content]') as HTMLElement | null) ?? zone;
  let target: HTMLElement | null = null;
  if (fieldKey) {
    target = root.querySelector(`[data-field="${CSS.escape(fieldKey)}"]`) as HTMLElement | null;
  }
  if (!target) {
    // No specific hotspot — find the largest text so we measure the headline
    // rather than a tiny caption that happens to come first in DOM order.
    // Falls back to the body itself when nothing inside has text of its own.
    const candidates = Array.from(root.querySelectorAll('*')) as HTMLElement[];
    let bestSize = 0;
    for (const el of candidates) {
      if (!hasOwnText(el)) continue;
      const fs = parseFloat(getComputedStyle(el).fontSize);
      if (Number.isFinite(fs) && fs > bestSize) {
        bestSize = fs;
        target = el;
      }
    }
    if (!target) target = root;
  }
  const fs = parseFloat(getComputedStyle(target).fontSize);
  return Number.isFinite(fs) ? fs : null;
}

/** True when the element has a non-blank text node of its own. */
function hasOwnText(el: Element): boolean {
  for (const node of Array.from(el.childNodes)) {
    if (node.nodeType === 3 && (node.textContent || '').trim()) return true;
  }
  return false;
}
