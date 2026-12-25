/**
 * page-dom.ts — a page somebody else wrote, as a cheerio document, in linear time.
 *
 * cheerio's own parser and tree, with three things settled here:
 *   - a node is looked for among its siblings from the END. The parser only ever
 *     moves or inserts beside the newest ones, so the search ends at once however
 *     many siblings there are.
 *   - at most MAX_OPEN_ELEMENTS elements may be open inside one another
 *     (a browser stops nesting at 512), and
 *   - a page has at most MAX_NODES nodes, which bounds every later look at it too.
 *     A page that goes past either is read up to that point.
 *
 * `loadPageInTurns` gives the same document and lets the event loop turn while a
 * long page is read. `staysWithin` only says whether a text keeps to bounds of the
 * caller's own.
 */
import * as cheerio from 'cheerio';
import { adapter } from 'parse5-htmlparser2-tree-adapter';
import { TURN_MS } from './html-tag-walker';

export const MAX_OPEN_ELEMENTS = 1000;
/** Elements, texts and comments. A heavy real page has ten to twenty thousand. */
export const MAX_NODES = 50_000;

/** The most a text may come to once it is read. */
export interface MarkupBounds {
  /** Elements, texts and comments. */
  nodes: number;
  /** Elements open inside one another, <html> and <body> included. */
  open: number;
  attributes: number;
  attributesOfOne: number;
}
const PAGE: MarkupBounds = { nodes: MAX_NODES, open: MAX_OPEN_ELEMENTS, attributes: Infinity, attributesOfOne: Infinity };

/** How much of a page is read between two looks at the clock. */
const CHUNK = 16 * 1024;

type Tree = typeof adapter;
type PageDocument = ReturnType<Tree['createDocument']>;
export type PageElement = ReturnType<Tree['createElement']>;
export type PageNode = PageDocument | PageDocument['children'][number];

/** Thrown out of the parser when a page goes past a bound; never leaves this file. */
class Enough extends Error {}

/** One page's tree builder, and the document it has built so far. */
function pageTree(most = PAGE): { treeAdapter: Tree; soFar: () => PageDocument } {
  let document: PageDocument | undefined;
  let open = 0;
  let nodes = 0;
  let attributes = 0;
  let adopted = 0;
  const count = <T>(node: T): T => {
    if (++nodes > most.nodes) throw new Enough();
    return node;
  };
  const countAttributes = (added: number, onThisOne: number): void => {
    attributes += added;
    if (onThisOne > most.attributesOfOne || attributes > most.attributes) throw new Enough();
  };
  const treeAdapter: Tree = {
    ...adapter,
    createDocument() {
      const created = adapter.createDocument();
      document ??= created;
      return created;
    },
    createElement(name, namespace, attrs) {
      countAttributes(attrs.length, attrs.length);
      return count(adapter.createElement(name, namespace, attrs));
    },
    // A second <html> or <body> tag: its attributes go to the element that is there.
    adoptAttributes(element, attrs) {
      countAttributes(attrs.length, (adopted += attrs.length));
      adapter.adoptAttributes(element, attrs);
    },
    createCommentNode: (data) => count(adapter.createCommentNode(data)),
    createTextNode: (data) => count(adapter.createTextNode(data)),
    insertText(parent, text) {
      const last = parent.children[parent.children.length - 1];
      if (last && adapter.isTextNode(last)) last.data += text;
      else adapter.appendChild(parent, treeAdapter.createTextNode(text));
    },
    onItemPush() {
      if (++open > most.open) throw new Enough();
    },
    onItemPop() {
      open--;
    },
    insertBefore(parent, node, reference) {
      const { prev } = reference;
      if (prev) prev.next = node;
      node.prev = prev;
      node.next = reference;
      reference.prev = node;
      parent.children.splice(parent.children.lastIndexOf(reference), 0, node);
      node.parent = parent;
    },
    insertTextBefore(parent, text, reference) {
      const { prev } = reference;
      if (prev && adapter.isTextNode(prev)) prev.data += text;
      else treeAdapter.insertBefore(parent, treeAdapter.createTextNode(text), reference);
    },
    detachNode(node) {
      const { parent, prev, next } = node;
      if (!parent) return;
      if (prev) prev.next = next;
      if (next) next.prev = prev;
      node.prev = null;
      node.next = null;
      parent.children.splice(parent.children.lastIndexOf(node), 1);
      node.parent = null;
    },
  };
  return { treeAdapter, soFar: () => document ?? adapter.createDocument() };
}

/** `cheerio.load(html)`, bounded as the header says. */
export function loadPage(html: string): cheerio.CheerioAPI {
  const { treeAdapter, soFar } = pageTree();
  try {
    return cheerio.load(html, { treeAdapter });
  } catch (e) {
    if (e instanceof Enough) return cheerio.load(soFar());
    throw e;
  }
}

/**
 * Whether jsdom's tree of `html`, read as a page without scripts, keeps to these
 * bounds. The text is read no further than where it goes past one.
 */
export function staysWithin(html: string, most: MarkupBounds): boolean {
  const { treeAdapter } = pageTree(most);
  // jsdom makes a node of each piece of text that it moves out of a table.
  treeAdapter.insertTextBefore = (parent, text, table) =>
    treeAdapter.insertBefore(parent, treeAdapter.createTextNode(text), table);
  try {
    cheerio.load(html, { treeAdapter, scriptingEnabled: false });
    return true;
  } catch (e) {
    if (e instanceof Enough) return false;
    throw e;
  }
}

/** Let everything else that is waiting run. */
export const nextTurn = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

/** `loadPage`, stepping aside every few milliseconds. */
export async function loadPageInTurns(html: string): Promise<cheerio.CheerioAPI> {
  const { treeAdapter, soFar } = pageTree();
  let done!: ($: cheerio.CheerioAPI) => void;
  let failed!: (e: unknown) => void;
  const page = new Promise<cheerio.CheerioAPI>((resolve, reject) => {
    done = resolve;
    failed = reject;
  });
  const parser = cheerio.stringStream({ treeAdapter }, (err, $) => (err ? failed(err) : done($)));
  try {
    let since = performance.now();
    for (let at = 0; at < html.length; at += CHUNK) {
      parser.write(html.slice(at, at + CHUNK));
      if (performance.now() - since < TURN_MS) continue;
      await nextTurn();
      since = performance.now();
    }
    parser.end();
  } catch (e) {
    if (e instanceof Enough) return cheerio.load(soFar());
    throw e;
  }
  return page;
}
