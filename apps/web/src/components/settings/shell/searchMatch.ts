/**
 * Settings search scoring (2026-12-04).
 *
 * The palette used to score a candidate only when the WHOLE query equalled,
 * started or was contained in one of its strings, so "add location" missed
 * "Add a location" and "remove user" missed everything. A query is now also
 * matched word by word, in any order:
 *
 *   100  one string equals the query
 *    80  one string starts with the query
 *    50  one string contains the query
 *    40  one string contains every word of the query
 *    30  every word of the query is found somewhere in the candidate's strings
 *     0  no match
 *
 * Pure and dependency-free so it is unit-tested without a DOM.
 */

/** Lower-case, strip accents (so "configuracion" finds "configuración"). */
export function normalizeSearchText(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .trim();
}

/** The words of a query. Punctuation separates; CJK text stays one word. */
export function searchTokens(query: string): string[] {
  return normalizeSearchText(query)
    .split(/[\s,，、.;:!?¿¡"“”'’()]+/)
    .filter(Boolean);
}

export function scoreSearchMatch(query: string, haystack: readonly string[]): number {
  const q = normalizeSearchText(query);
  if (!q) return 0;
  const hay = haystack.map(normalizeSearchText).filter(Boolean);
  let best = 0;
  for (const s of hay) {
    if (s === q) return 100;
    if (s.startsWith(q)) best = Math.max(best, 80);
    else if (s.includes(q)) best = Math.max(best, 50);
  }
  if (best > 0) return best;

  const tokens = searchTokens(query);
  if (tokens.length < 2) return 0;
  for (const s of hay) {
    if (tokens.every((tok) => s.includes(tok))) return 40;
  }
  return tokens.every((tok) => hay.some((s) => s.includes(tok))) ? 30 : 0;
}
