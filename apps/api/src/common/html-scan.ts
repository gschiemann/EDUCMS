/**
 * html-scan.ts — plain passes over the text of an HTML document: find a "<",
 * find the next ">", go on from there.
 *
 * For the places that only need to know where the tags are, or what is left
 * without them. (`html-tag-walker.ts` is the one that reads and rewrites
 * attributes for safety; what comes out of here is text to look at, not markup
 * to render.)
 *
 * Each character is read a fixed number of times, whatever the text is. When an
 * end is missing ("-->", "</style>", ">") it is missing for every later start
 * too, so it is looked for once. No dependencies.
 */

/** Elements that are taken out, or passed over, with all they hold. */
export type RawElement = 'style' | 'script' | 'iframe' | 'object' | 'embed';

const startOf = (names: readonly RawElement[]) => new RegExp(`<(${names.join('|')})\\b`, 'gi');
const RAW_END: Record<RawElement, RegExp> = {
  style: /<\/style\b/gi,
  script: /<\/script\b/gi,
  iframe: /<\/iframe\b/gi,
  object: /<\/object\b/gi,
  embed: /<\/embed\b/gi,
};

/** Where `pattern` (a global one) is found from `from` on, and where that ends. */
function search(pattern: RegExp, text: string, from: number): { start: number; end: number } | null {
  pattern.lastIndex = from;
  const m = pattern.exec(text);
  return m && { start: m.index, end: m.index + m[0].length };
}

/** Where the element whose start tag was read up to `from` is over: after the ">" of its end tag, or -1. */
function endOfRaw(html: string, name: RawElement, from: number): number {
  const close = search(RAW_END[name], html, from);
  return close ? html.indexOf('>', close.end) + 1 || -1 : -1;
}

/** Each `<…>` becomes `by`. A "<" with no ">" after it is text and stays. */
export function dropTags(html: string, by = ' '): string {
  let out = '';
  let from = 0;
  for (;;) {
    const lt = html.indexOf('<', from);
    const gt = lt < 0 ? -1 : html.indexOf('>', lt);
    if (gt < 0) return from ? out + html.slice(from) : html;
    out += html.slice(from, lt) + by;
    from = gt + 1;
  }
}

/** Each `<name …>…</name>` becomes `by`, its content included. One that never ends stays. */
export function dropBlocks(html: string, name: RawElement | readonly RawElement[], by = ' '): string {
  return withoutBlocks(html, startOf(typeof name === 'string' ? [name] : name), false, () => by);
}

/**
 * Each element of `names` becomes what `by` makes of it, `<name …>…</name …>`. Its
 * start tag is read first, up to the ">", and its end looked for after that (for
 * `dropBlocks` any `</name` after the name will do). One that never ends stays.
 */
export function replaceBlocks(html: string, names: readonly RawElement[], by: (block: string) => string): string {
  return withoutBlocks(html, startOf(names), true, by);
}

function withoutBlocks(html: string, start: RegExp, startTagFirst: boolean, by: (block: string) => string): string {
  const endless = new Set<RawElement>();
  let out = '';
  let from = 0;
  let gt = 0;
  for (let open = start.exec(html); open; open = start.exec(html)) {
    const name = open[1].toLowerCase() as RawElement;
    if (startTagFirst && gt < start.lastIndex) gt = html.indexOf('>', start.lastIndex);
    if (gt < 0) break;
    const end = endless.has(name) ? -1 : endOfRaw(html, name, startTagFirst ? gt + 1 : start.lastIndex);
    if (end < 0) {
      endless.add(name);
      continue;
    }
    out += html.slice(from, open.index) + by(html.slice(open.index, end));
    from = start.lastIndex = end;
  }
  return from ? out + html.slice(from) : html;
}

/** Each `<!-- … -->` becomes `by`. One that never ends stays. */
export function dropComments(html: string, by = ' '): string {
  let out = '';
  let from = 0;
  for (;;) {
    const open = html.indexOf('<!--', from);
    const close = open < 0 ? -1 : html.indexOf('-->', open + 4);
    if (close < 0) return from ? out + html.slice(from) : html;
    out += html.slice(from, open) + by;
    from = close + 3;
  }
}

/**
 * Each tag that begins the way `start` says (a global pattern: "<" and a name),
 * up to the next ">", becomes what `by` makes of it. A "<" with no ">" after it
 * is text and stays.
 */
export function replaceTags(html: string, start: RegExp, by: (tag: string, begins: RegExpExecArray) => string): string {
  let out = '';
  let from = 0;
  for (;;) {
    start.lastIndex = from;
    const begins = start.exec(html);
    const gt = begins ? html.indexOf('>', start.lastIndex) : -1;
    if (!begins || gt < 0) return from ? out + html.slice(from) : html;
    out += html.slice(from, begins.index) + by(html.slice(begins.index, gt + 1), begins);
    from = gt + 1;
  }
}

export interface ScannedTag {
  /** Lower case. */
  name: string;
  closing: boolean;
  /** Of the "<". */
  start: number;
  /** After the ">". */
  end: number;
}

/**
 * Calls `visit` for each start and end tag in turn. A tag is a "<" and a name,
 * up to the next ">". Comments are passed over, and so are style and script
 * elements with all they hold — unless they never end, then what follows is read
 * as markup.
 */
export function forEachTag(html: string, visit: (tag: ScannedTag) => void): void {
  const start = /<!--|<(\/?)([a-zA-Z][a-zA-Z0-9-]*)\b/g;
  const endless = new Set<string>();
  for (let m = start.exec(html); m; m = start.exec(html)) {
    if (m[2] === undefined) {
      const end = endless.has('') ? -1 : html.indexOf('-->', start.lastIndex);
      if (end < 0) endless.add('');
      else start.lastIndex = end + 3;
      continue;
    }
    const end = html.indexOf('>', start.lastIndex) + 1;
    if (!end) return;
    start.lastIndex = end;
    const name = m[2].toLowerCase();
    if (name === 'style' || name === 'script') {
      if (m[1] || endless.has(name)) continue;
      const over = endOfRaw(html, name, end);
      if (over < 0) endless.add(name);
      else start.lastIndex = over;
      continue;
    }
    visit({ name, closing: m[1] !== '', start: m.index, end });
  }
}

export interface TextEdit {
  start: number;
  end: number;
  text: string;
}

/**
 * The text with each [start, end) replaced, by positions in the original. An
 * edit that starts inside one already kept is dropped: the outer edit decided
 * that span.
 */
export function applyTextEdits(text: string, edits: readonly TextEdit[]): string {
  const ordered = [...edits].sort((a, b) => a.start - b.start || b.end - a.end);
  let out = '';
  let from = 0;
  for (const e of ordered) {
    if (e.start < from) continue;
    out += text.slice(from, e.start) + e.text;
    from = e.end;
  }
  return out + text.slice(from);
}
