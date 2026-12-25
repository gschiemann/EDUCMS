/**
 * page-text.ts — what a page says, and which part of it each element says.
 *
 * Asking element after element for its text reads the same words again at every
 * level they are nested in. Here the page is read once, and an element's text is
 * the stretch between where the element begins and where it ends.
 */
import type { PageElement, PageNode } from './page-dom';

/** Stands for more than one white space in a row, so that `\s?` still means one at most. */
const WIDE = '\0';

export interface PageText {
  /** The elements that were read, in the order of the page. */
  elements: PageElement[];
  /** No less than the length of an element's text. */
  sizeOf(node: PageNode): number;
  /** An element's text as it stands, except that a run of white space is one character. */
  of(node: PageNode): string;
}

/** Text from `PageText.of`, for people: a run of white space is a space, none at the ends. */
export const plain = (text: string): string => text.replaceAll(WIDE, ' ').trim();

/**
 * Reads the page once. The text of an element is what cheerio's `.text()` gives,
 * or, with `apart`, its parts with a space between each two.
 *
 * @param skip names of elements that are left out, with all they hold
 */
export function pageText(root: PageNode, { apart = false, skip }: { apart?: boolean; skip?: ReadonlySet<string> } = {}): PageText {
  const elements: PageElement[] = [];
  const spans = new Map<PageNode, { from: number; to: number }>();
  const written: string[] = [];
  let length = 0;
  /** White space read since the last word. It is written, as one character, when the next word comes. */
  let gap = 0;

  const say = (data: string): void => {
    const words = data.trim();
    if (!words) {
      gap += data.length;
      return;
    }
    gap += data.length - data.trimStart().length;
    const tidy = words.replace(/\s/g, ' ').replace(/ {2,}/g, WIDE);
    if (gap) written.push(gap > 1 ? WIDE : ' ');
    written.push(tidy);
    length += (gap ? 1 : 0) + tidy.length;
    gap = data.length - data.trimEnd().length;
  };
  const here = (): number => length + (gap ? 1 : 0);

  const read = (node: PageNode): void => {
    if (node.type === 'text') return say(node.data);
    if (!('children' in node)) return;
    if ('attribs' in node) elements.push(node);
    const span = { from: here(), to: 0 };
    spans.set(node, span);
    let parts = 0;
    for (const child of node.children) {
      if (skip && 'name' in child && skip.has(child.name)) continue;
      if (apart && parts++) gap++;
      read(child);
    }
    span.to = here();
  };
  read(root);

  const text = written.join('');
  const spanOf = (node: PageNode) => spans.get(node) ?? { from: 0, to: 0 };
  return {
    elements,
    sizeOf(node) {
      const { from, to } = spanOf(node);
      return to - from;
    },
    of(node) {
      const { from, to } = spanOf(node);
      return text.slice(from, to);
    },
  };
}
