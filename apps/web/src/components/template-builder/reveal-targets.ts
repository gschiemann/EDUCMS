/**
 * The choices for "Show a widget when tapped" on a Room finder row and a
 * Wayfinding map hotspot (2026-12-11). The field used to be a free-text
 * "Map zone id (optional)" — an internal id nobody can see in the builder.
 * It is now a list of the widgets on this template, by name. The stored
 * value is unchanged (the zone id the screen's `show` action reveals), so
 * boards saved with a typed id keep working; an id that no longer matches a
 * widget stays selectable under a plain "not on this template" label instead
 * of silently vanishing.
 */
export interface RevealZone { id: string; name?: string | null; widgetType?: string }

export function revealTargetOptions(
  zones: readonly RevealZone[],
  selfId: string,
  currentValues: readonly unknown[],
  words: { none: string; missing: (id: string) => string; unnamed: string },
): [string, string][] {
  const out: [string, string][] = [['', words.none]];
  const seen = new Set<string>(['']);
  for (const z of zones) {
    if (!z?.id || z.id === selfId || z.widgetType === 'EMPTY' || seen.has(z.id)) continue;
    seen.add(z.id);
    out.push([z.id, (z.name || '').trim() || words.unnamed]);
  }
  for (const v of currentValues) {
    if (typeof v !== 'string' || seen.has(v)) continue;
    seen.add(v);
    out.push([v, words.missing(v)]);
  }
  return out;
}
