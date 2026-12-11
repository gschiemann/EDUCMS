/**
 * Which zones the operator's "Background" colour fills edge to edge.
 *
 * The zone-wide background rule (player, builder canvas, Preview) paints the
 * zone box and every element inside it. A visible tap tile (TOUCH_POINT)
 * already paints that colour on its OWN shape — the disc of a Home / Close /
 * icon tile, the pill of a Back / Next / labelled tile (WidgetRenderer,
 * `bgColor`). With the zone rule on top, a coloured round tile showed as a
 * filled rectangle with a disc in it (2026-12-11). For those tiles the zone
 * rule stays off. An invisible hotspot (no shape of its own) and every other
 * widget are unchanged.
 */
export function zoneBackgroundFillsBox(widgetType: string | null | undefined, config?: unknown): boolean {
  if (String(widgetType || '').toUpperCase() !== 'TOUCH_POINT') return true;
  const raw = config && typeof config === 'object' ? (config as { variant?: unknown }).variant : undefined;
  const variant = String(raw || 'hotspot').toLowerCase().replace(/^touch-/, '');
  return variant === 'hotspot';
}
