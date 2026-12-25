/**
 * html-tag-walker.ts — one forward pass over an HTML document, tag by tag.
 *
 * The page proxy (`proxy/proxy-html.ts`) and the designer cleaner
 * (`ai/designer-prompt.ts`) edit HTML that somebody else wrote. They hand this
 * walker a visitor; it reads every tag once, asks the visitor what to do with
 * it, and writes the result.
 *
 * What it guarantees:
 *
 *  1. LINEAR TIME, BOUNDED TAGS. Each character is read a small, fixed number
 *     of times (once, plus once per level of quoting it sits in, and there are
 *     only two kinds of quote). One tag is read up to MAX_TAG_CHARS characters
 *     and MAX_TAG_ATTRS attributes. `rewriteHtmlInTurns` also gives the event
 *     loop a turn every few milliseconds, whatever the size of the document.
 *
 *  2. IT READS A TAG THE WAY A BROWSER DOES. A `>` inside a quoted value does
 *     not end the tag; `/` separates attributes; a comment ends where the HTML
 *     standard says; the content of <style>, <title>, <textarea> and the like
 *     is text and never swallows the markup after it.
 *
 *  3. EVERY "<" LEFT IN THE OUTPUT THAT COULD START A TAG IS A TAG THE VISITOR
 *     SAW, READ FROM THAT SAME "<". Text that only LOOKS like markup — inside a
 *     quoted value, a comment, a stylesheet — is walked too (the visitor is told
 *     it is `inert`), and a "<" there whose tag has no end is written as a
 *     literal "<". So the result does not depend on which parts a particular
 *     browser treats as text: there is no reading of the output in which a tag
 *     appears that the visitor did not see. (The one exception is the text of a
 *     <script> the visitor keeps: that is code, and only <meta> is looked at.)
 *
 * DEPENDENCY-FREE ON PURPOSE: `designer-prompt.ts` is loaded from source by the
 * web tests and nothing on its import graph may pull a package in
 * (`designer-prompt-purity.spec.ts`).
 */

/** The longest single tag that is read. Inline `data:` images make real tags of several MB. */
export const MAX_TAG_CHARS = 8 * 1024 * 1024;
/** The most attributes read on one tag; a tag with more is dropped. */
export const MAX_TAG_ATTRS = 4096;
/** How long `rewriteHtmlInTurns` works before it lets the event loop run. */
export const TURN_MS = 8;
/** Tags read between two looks at the clock. */
const TAGS_PER_STEP = 256;

/** One attribute, as written. All positions are offsets into the walked text. */
export interface HtmlAttr {
  /** Lower case. */
  name: string;
  /** The text between the quotes (entities not decoded), or null for an attribute without a value. */
  value: string | null;
  quote: '"' | "'" | '';
  /** Where the space before the attribute starts. */
  sep: number;
  /** The character right before the name is white space (and not a "/" or a quote). */
  spaced: boolean;
  start: number;
  valueStart: number;
  valueEnd: number;
  end: number;
  /** Set through the helpers below. */
  edit?: { from: number; to: number; text: string; cut: boolean };
}

export interface HtmlTag {
  /** Lower case. */
  name: string;
  /** `</name>` */
  closing: boolean;
  attrs: HtmlAttr[];
  /** Written right after the tag's name. */
  afterName?: string;
  /** Remember, under this key, where the output stands right after this tag (first one wins). */
  mark?: string;
}

/**
 * keep          write the tag (with any edits made to it);
 * drop          leave the tag out;
 * drop-element  leave out everything from this tag to its first end tag; when
 *               there is none, only the tag.
 */
export type TagVerdict = 'keep' | 'drop' | 'drop-element';

/**
 * Called once per tag, in document order. `inert` is true for markup that sits
 * inside text (a quoted value, a comment, a stylesheet…): there a visitor may
 * remove, but must not ADD anything — a quote written into a quoted value would
 * end it.
 */
export type TagVisitor = (tag: HtmlTag, inert: boolean) => TagVerdict | void;

export interface HtmlRewrite {
  html: string;
  /** `tag.mark` → offset in `html` right after that tag. */
  marks: Map<string, number>;
}

/** Leaves the attribute out, with the space before it. */
export function removeAttr(attr: HtmlAttr): void {
  attr.edit = { from: attr.sep, to: attr.end, text: '', cut: true };
}

/** Writes `text` instead of the attribute and the one space before it (`attr.spaced`). */
export function replaceAttr(attr: HtmlAttr, text: string): void {
  attr.edit = { from: attr.start - 1, to: attr.end, text, cut: false };
}

/**
 * Changes the value and keeps the quotes around it, or writes it between
 * `quote`s. `text` must not contain the quote that ends up around it.
 */
export function setAttrValue(attr: HtmlAttr, text: string, quote?: '"' | "'"): void {
  const old = quote && attr.quote ? 1 : 0;
  attr.edit = {
    from: attr.valueStart - old,
    to: attr.valueEnd + old,
    text: quote ? quote + text + quote : text,
    cut: false,
  };
}

/** Rewrites a document in one go. */
export function rewriteHtml(html: string, visit: TagVisitor): HtmlRewrite {
  const marks = new Map<string, number>();
  const run = walk(html, visit, MARKUP, { tags: 0 }, marks);
  let step = run.next();
  while (!step.done) step = run.next();
  return { html: step.value, marks };
}

/** Rewrites a document in short turns; timers and sockets are served between them. */
export async function rewriteHtmlInTurns(
  html: string,
  visit: TagVisitor,
): Promise<HtmlRewrite> {
  const marks = new Map<string, number>();
  const run = walk(html, visit, MARKUP, { tags: 0 }, marks);
  let since = performance.now();
  for (;;) {
    const step = run.next();
    if (step.done) return { html: step.value, marks };
    if (performance.now() - since < TURN_MS) continue;
    await new Promise<void>((resolve) => setImmediate(resolve));
    since = performance.now();
  }
}

// ───────────────────────────────────────────────────────────────────────────

const LT = 60;
const GT = 62;
const SLASH = 47;
const EQUALS = 61;
const DQUOTE = 34;
const SQUOTE = 39;
const BANG = 33;

const isLetter = (c: number) => (c >= 97 && c <= 122) || (c >= 65 && c <= 90);
/** Tab, line feed, form feed, carriage return, space: what separates attributes. */
const isSpace = (c: number) =>
  c === 32 || c === 10 || c === 9 || c === 13 || c === 12;

/** What kind of text is being walked. */
interface Where {
  /** Markup inside text: the visitor may only remove. */
  inert: boolean;
  /** How a "<" is written so that it cannot start a tag here. */
  lt: string;
  /** Kept script text: only `<meta>` is looked at, everything else stays as it is. */
  script?: boolean;
}
const MARKUP: Where = { inert: false, lt: '&lt;' };
/** Quoted values, comments, <title>, <textarea>: `&lt;` reads as "<" (or is not shown). */
const INERT_TEXT: Where = { inert: true, lt: '&lt;' };
/** <style> and the other elements whose text has no entities: a space does it, and CSS does not mind. */
const INERT_RAW: Where = { inert: true, lt: '< ' };
const SCRIPT_TEXT: Where = { inert: true, lt: '<', script: true };

/** Elements whose content a browser reads as text. (`<style/>` in an SVG is empty.) */
const TEXT_ELEMENTS: ReadonlyMap<string, Where> = new Map([
  ['script', SCRIPT_TEXT],
  ['title', INERT_TEXT],
  ['textarea', INERT_TEXT],
  ['style', INERT_RAW],
  ['noscript', INERT_RAW],
  ['iframe', INERT_RAW],
  ['noframes', INERT_RAW],
  ['noembed', INERT_RAW],
  ['xmp', INERT_RAW],
]);

const TAG_START = /<[a-z]/i;

/** A tag's name inside a pattern: it may hold any character except white space, "/" and ">". */
const literally = (name: string) => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The text of an attribute's value, inside `where`. */
function valueOf(attr: HtmlAttr, where: Where): Where {
  const text = where.inert ? where : INERT_TEXT;
  // The value of srcdoc is a document: its entities are read once more there.
  return attr.name === 'srcdoc'
    ? { inert: true, lt: text.lt.replace(/&/g, '&amp;') }
    : text;
}

interface ReadTag extends HtmlTag {
  nameEnd: number;
  /** One past the `>`; for a `broken` tag, where the next "<" stands. */
  end: number;
  selfClosing: boolean;
  /** Inert text only: another "<" came before this tag ended. */
  broken: boolean;
  /** More than MAX_TAG_ATTRS attributes. */
  crowded: boolean;
}

/**
 * Reads the tag that starts at `lt`, or null when it has no end (the text or
 * the limit ends first).
 */
function readTag(text: string, lt: number, inert: boolean): ReadTag | null {
  const limit = Math.min(text.length, lt + MAX_TAG_CHARS);
  const closing = text.charCodeAt(lt + 1) === SLASH;
  const nameStart = lt + (closing ? 2 : 1);
  const tag: ReadTag = {
    name: '',
    closing,
    attrs: [],
    nameEnd: nameStart,
    end: 0,
    selfClosing: false,
    broken: false,
    crowded: false,
  };
  const breakAt = (at: number): ReadTag => {
    tag.end = at;
    tag.broken = true;
    return tag;
  };

  let i = nameStart;
  let c = 0;
  for (; i < limit; i++) {
    c = text.charCodeAt(i);
    if (isSpace(c) || c === SLASH || c === GT) break;
    if (c === LT && inert) return breakAt(i);
  }
  tag.name = text.slice(nameStart, i).toLowerCase();
  tag.nameEnd = i;

  for (;;) {
    const sep = i;
    for (; i < limit; i++) {
      c = text.charCodeAt(i);
      if (!isSpace(c) && c !== SLASH) break;
    }
    if (i >= limit) return null;
    if (c === GT) {
      tag.end = i + 1;
      tag.selfClosing = i > sep && text.charCodeAt(i - 1) === SLASH;
      return tag;
    }
    if (c === LT && inert) return breakAt(i);

    // The first character always belongs to the name, even a "=".
    const start = i++;
    for (; i < limit; i++) {
      c = text.charCodeAt(i);
      if (isSpace(c) || c === SLASH || c === GT || c === EQUALS) break;
      if (c === LT && inert) return breakAt(i);
    }
    const attr: HtmlAttr = {
      name: text.slice(start, i).toLowerCase(),
      value: null,
      quote: '',
      sep,
      spaced: isSpace(text.charCodeAt(start - 1)),
      start,
      valueStart: i,
      valueEnd: i,
      end: i,
    };

    let v = i;
    while (v < limit && isSpace(text.charCodeAt(v))) v++;
    if (v < limit && text.charCodeAt(v) === EQUALS) {
      v++;
      while (v < limit && isSpace(text.charCodeAt(v))) v++;
      if (v >= limit) return null;
      c = text.charCodeAt(v);
      if (c === DQUOTE || c === SQUOTE) {
        attr.quote = c === DQUOTE ? '"' : "'";
        const close = text.indexOf(attr.quote, v + 1);
        if (close < 0 || close >= limit) return null;
        attr.valueStart = v + 1;
        attr.valueEnd = close;
        i = close + 1;
      } else {
        for (i = v; i < limit; i++) {
          c = text.charCodeAt(i);
          if (isSpace(c) || c === GT) break;
          if (c === LT && inert) return breakAt(i);
        }
        attr.valueStart = v;
        attr.valueEnd = i;
      }
      attr.value = text.slice(attr.valueStart, attr.valueEnd);
      attr.end = i;
    }
    if (tag.attrs.length < MAX_TAG_ATTRS) tag.attrs.push(attr);
    else tag.crowded = true;
  }
}

/** Looks a pattern up going forward only: each stretch of text is searched once. */
class Finder {
  private at = -1;
  constructor(
    private readonly text: string,
    private readonly pattern: RegExp,
  ) {}
  /** The first match at or after `i`, or -1. */
  from(i: number): number {
    if (this.at < i) {
      this.pattern.lastIndex = i;
      const m = this.pattern.exec(this.text);
      this.at = m ? m.index : Infinity;
    }
    return this.at === Infinity ? -1 : this.at;
  }
}

/** The output, built from stretches of the input and the edits between them. */
class Output {
  length = 0;
  private from = 0;
  private pieces: string[] = [];
  private touched = false;

  constructor(
    private readonly text: string,
    private readonly lt: string,
  ) {}

  /** Copies the input as it is, up to `at`. */
  copyTo(at: number): void {
    if (at > this.from) this.push(this.text.slice(this.from, at));
    this.from = Math.max(this.from, at);
  }

  /** Writes `text` in place of the input between `from` and `to`. */
  replace(from: number, to: number, text: string): void {
    this.copyTo(from);
    this.touched = true;
    // What follows the edit must not turn a "<" that was text into a tag or a comment.
    const last = this.pieces.length - 1;
    const open = last < 0 ? -1 : this.pieces[last].slice(-3).search(/<(?:[/?]|!-?)?$/);
    if (open >= 0) {
      const piece = this.pieces[last];
      const at = Math.max(0, piece.length - 3) + open;
      this.pieces[last] = piece.slice(0, at) + this.lt + piece.slice(at + 1);
      this.length += this.lt.length - 1;
    }
    this.push(text);
    this.from = to;
  }

  /** The rest of the input is not written. */
  dropRest(): void {
    this.touched = true;
    this.from = this.text.length;
  }

  finish(): string {
    if (!this.touched) return this.text;
    this.copyTo(this.text.length);
    return this.pieces.join('');
  }

  private push(piece: string): void {
    if (!piece) return;
    // Joined now and then, so that a page of tiny tags does not keep a string object per tag.
    if (this.pieces.length >= 8192) this.pieces = [this.pieces.join('')];
    this.pieces.push(piece);
    this.length += piece.length;
  }
}

function* walk(
  text: string,
  visit: TagVisitor,
  where: Where,
  /** Shared by the document and every text inside it. */
  steps: { tags: number },
  marks?: Map<string, number>,
): Generator<undefined, string, undefined> {
  const out = new Output(text, where.lt);
  const finders = new Map<string, Finder>();
  const find = (key: string, pattern: () => RegExp): Finder => {
    let f = finders.get(key);
    if (!f) finders.set(key, (f = new Finder(text, pattern())));
    return f;
  };
  /** Where the end tag of a text element (or a dropped one) starts. */
  const endTagOf = (name: string, i: number): number =>
    find(name, () => new RegExp(`</${literally(name)}(?=[\\t\\n\\f\\r />])`, 'gi')).from(i);

  let i = 0;

  for (;;) {
    const lt = where.script
      ? find('<meta', () => /<meta(?=[\t\n\f\r />])/gi).from(i)
      : text.indexOf('<', i);
    if (lt < 0) break;
    if (++steps.tags % TAGS_PER_STEP === 0) yield;

    const c = text.charCodeAt(lt + 1);
    if (c === BANG && !where.inert && text.startsWith('<!--', lt)) {
      const body = lt + 4;
      let close = find('-->', () => /--!?>/g).from(body);
      let end = close < 0 ? text.length : text.indexOf('>', close) + 1;
      // `<!-->` and `<!--->` are whole, empty comments.
      if (text.startsWith('>', body)) [close, end] = [body, body + 1];
      else if (text.startsWith('->', body)) [close, end] = [body, body + 2];
      else if (close < 0) close = text.length;
      const inside = text.slice(body, close);
      if (TAG_START.test(inside)) {
        const clean = yield* walk(inside, visit, INERT_TEXT, steps);
        if (clean !== inside) out.replace(body, close, clean);
      }
      i = end;
      continue;
    }
    if (!isLetter(c === SLASH ? text.charCodeAt(lt + 2) : c)) {
      i = lt + 1;
      continue;
    }

    const tag = readTag(text, lt, where.inert);
    if (!tag || (tag.crowded && where.inert)) {
      if (where.script) break;
      // The tag has no end. A browser shows nothing from here on; text keeps
      // its characters, with every "<" that could start a tag written so that
      // it cannot. (End tags stay: one of them may close this very text.)
      if (where.inert) {
        out.replace(lt, text.length, text.slice(lt).replace(/<(?=[a-z])/gi, where.lt));
      } else {
        out.copyTo(lt);
        out.dropRest();
      }
      break;
    }
    i = tag.end;
    if (tag.crowded || (tag.name.includes('<') && !tag.broken)) {
      out.replace(lt, tag.end, '');
      continue;
    }

    // Values first: the visitor sees them clean.
    if (!where.script) {
      for (const attr of tag.attrs) {
        if (attr.value !== null && TAG_START.test(attr.value)) {
          const clean = yield* walk(attr.value, visit, valueOf(attr, where), steps);
          if (clean !== attr.value) {
            attr.value = clean;
            setAttrValue(attr, clean);
          }
        }
      }
    }
    if (tag.broken) {
      if (!where.script && !tag.closing) out.replace(lt, lt + 1, where.lt);
      writeEdits(out, text, tag);
      continue;
    }

    const verdict = visit(tag, where.inert) || 'keep';
    if (verdict !== 'keep') {
      if (verdict === 'drop-element' && !tag.closing) {
        const close = endTagOf(tag.name, tag.end);
        if (close >= 0) i = readTag(text, close, false)?.end ?? text.length;
      }
      out.replace(lt, i, '');
      continue;
    }

    if (tag.afterName) out.replace(tag.nameEnd, tag.nameEnd, tag.afterName);
    writeEdits(out, text, tag);
    if (tag.mark && marks && !marks.has(tag.mark)) {
      out.copyTo(tag.end);
      marks.set(tag.mark, out.length);
    }

    if (where.inert || tag.closing || tag.selfClosing) continue;
    const inner = TEXT_ELEMENTS.get(tag.name);
    if (!inner) continue;
    const close = endTagOf(tag.name, tag.end);
    const stop = close < 0 ? text.length : close;
    const inside = text.slice(tag.end, stop);
    if (TAG_START.test(inside)) {
      const clean = yield* walk(inside, visit, inner, steps);
      if (clean !== inside) out.replace(tag.end, stop, clean);
    }
    i = stop;
  }
  return out.finish();
}

/** Writes the edits made to a tag's attributes, in order. */
function writeEdits(out: Output, text: string, tag: ReadTag): void {
  let unquoted = false;
  for (const attr of tag.attrs) {
    // A name with "<" in it, or one that starts with "=", is a slip of the pen:
    // no page means it, and what it stands next to must not pick it up.
    if (!tag.broken && (attr.name.includes('<') || attr.name.startsWith('='))) removeAttr(attr);
    const edit = attr.edit;
    if (edit) {
      let after = edit.text;
      if (edit.cut) {
        // Keep the neighbours apart.
        const next = text.charCodeAt(edit.to);
        if (!isSpace(next) && next !== GT && (next !== SLASH || unquoted)) after = ' ';
      }
      out.replace(edit.from, edit.to, after);
      if (edit.cut) continue;
    }
    unquoted = attr.value !== null && attr.quote === '';
  }
}
