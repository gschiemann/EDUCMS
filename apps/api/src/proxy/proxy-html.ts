/**
 * proxy-html.ts — what the page proxy changes in a page before a screen shows it.
 *
 * The page is walked once (`common/html-tag-walker.ts`): linear time, tags read
 * the way a browser reads them, and the event loop runs between two stretches
 * of work. Every rule below looks at one tag at a time.
 */
import {
  removeAttr,
  replaceAttr,
  rewriteHtmlInTurns,
  setAttrValue,
  type HtmlAttr,
  type HtmlRewrite,
  type HtmlTag,
  type TagVerdict,
} from '../common/html-tag-walker';

/** The largest page (decompressed) that is rewritten; above it the visitor sees the error page. Real pages reach 6-7 MB. */
export const MAX_PAGE_BYTES = 12 * 1024 * 1024;

/**
 * Most characters of link addresses resolved for one page (each link counts its
 * own address plus the page's). Links past it stay as the page wrote them: the
 * click guard in the interactive shim still routes them when they are tapped.
 */
export const MAX_LINK_CHARS = 8 * 1024 * 1024;

export interface ProxiedPage {
  /** The page's address, for links that are relative. */
  baseUrl: string;
  /** The page's own scripts stay and run. */
  interactive: boolean;
  /** The page came as its server sent it, not out of a browser that already ran it. */
  promoteLazy: boolean;
}

export async function rewriteProxiedHtml(html: string, page: ProxiedPage): Promise<HtmlRewrite> {
  const links = new Links(page.baseUrl);
  return rewriteHtmlInTurns(html, (tag, inert): TagVerdict | void => {
    // Static mode: no script of the page runs, so none stays — neither the
    // elements nor the on* handlers — and what it kept for browsers without
    // scripts is shown. This is for page stability (half-running pages break
    // their own layout); the sandbox CSP on the response is the security
    // boundary. Interactive mode keeps all of it: the operator wants the live page.
    if (!page.interactive) {
      if (tag.name === 'script' && !tag.closing) return 'drop-element';
      if (tag.name === 'noscript') return 'drop';
      for (const attr of tag.attrs) {
        if (attr.value !== null && /^on[a-z]/.test(attr.name)) removeAttr(attr);
      }
    }
    if (tag.closing) return;
    if (tag.name === 'meta' && isBlockedMeta(tag)) return 'drop';
    // What follows writes attributes, which text inside a value or a comment cannot take.
    if (inert) return;

    if (page.promoteLazy) showLazyMedia(tag);
    if (page.interactive && tag.name === 'a') links.keepInFrame(tag);
    if (tag.name === 'html') tag.mark = 'html';
    else if (tag.name === 'head') tag.mark = tag.attrs.length ? 'head' : 'bare head';
    else if (tag.name.startsWith('head')) tag.mark = 'head…';
  });
}

/** Puts `injection` first in the page's <head>, or as close to it as the page allows. */
export function injectIntoHead({ html, marks }: HtmlRewrite, injection: string): string {
  const insert = (at: number, text: string) => html.slice(0, at) + text + html.slice(at);
  const bare = marks.get('bare head');
  if (bare !== undefined) return insert(bare, `\n${injection}`);
  const head = marks.get('head') ?? marks.get('head…');
  if (head !== undefined) return insert(head, injection);
  const root = marks.get('html');
  if (root !== undefined) return insert(root, `<head>${injection}</head>`);
  return injection + html;
}

/**
 * The metas a proxied page must not bring along, in both modes:
 *  - `refresh` would take the frame to the site itself, where X-Frame-Options blanks it;
 *  - `content-security-policy` / `x-frame-options` would block what the matching
 *    headers, which the proxy already leaves out, would have blocked;
 *  - `color-scheme` would override the "light only" one the proxy adds.
 */
function isBlockedMeta(tag: HtmlTag): boolean {
  return tag.attrs.some(({ name, value }) => {
    if (value === null) return false;
    // No http-equiv keyword is written with an entity.
    if (name === 'http-equiv')
      return /^\s*(?:refresh|content-security-policy|x-frame-options)|&/i.test(value);
    return name === 'name' && /^\s*color-scheme/i.test(value);
  });
}

/** Lazy-loading attributes and the real one each of them stands for. */
const LAZY_ATTRS: ReadonlyMap<string, 'src' | 'srcset'> = new Map([
  ['data-lazy-src', 'src'],
  ['data-src', 'src'],
  ['data-lazyload', 'src'],
  ['data-original', 'src'],
  ['data-srcset', 'srcset'],
  ['data-lazy-srcset', 'srcset'],
]);
const LAZY_TAGS = new Set(['img', 'source', 'video', 'audio', 'iframe']);

/** A quoted value with no quote of either kind inside: it can be written between any quotes. */
const isPlainQuoted = (attr: HtmlAttr): attr is HtmlAttr & { value: string } =>
  attr.value !== null && attr.quote !== '' && !/["']/.test(attr.value);

/**
 * Media that a script would have loaded on scroll is loaded now: the script is
 * gone (static mode), and a wall screen never scrolls. Then the tiny
 * placeholder image such plugins put in `src` goes, or it would paint over the
 * real one.
 */
function showLazyMedia(tag: HtmlTag): void {
  if (!LAZY_TAGS.has(tag.name)) return;
  const seen = new Set<string>();
  let placeholder = tag.name !== 'img' && tag.name !== 'source';
  for (const attr of tag.attrs) {
    if (!attr.spaced || !isPlainQuoted(attr)) continue;
    let name = attr.name;
    const real = LAZY_ATTRS.get(name);
    if (real && !seen.has(name)) {
      seen.add(name);
      name = real;
      replaceAttr(attr, ` ${real}="${attr.value}"`);
    }
    if (!placeholder && name === 'src' && /^data:image\//i.test(attr.value)) {
      placeholder = true;
      replaceAttr(attr, '');
    }
  }
}

/** Interactive mode: every link stays inside the frame and goes through the proxy. */
class Links {
  private chars = 0;

  constructor(private readonly baseUrl: string) {}

  keepInFrame(tag: HtmlTag): void {
    const href = tag.attrs.find((a) => a.name === 'href' && a.spaced && a.value && isPlainQuoted(a));
    this.chars += this.baseUrl.length + (href?.value?.length ?? 0) + 64;
    if (this.chars > MAX_LINK_CHARS) return;
    if (href) this.route(href);

    // `target="_self"` on every link, whatever its address looks like: inside an
    // Android WebView `_blank` asks for a window it cannot show, which is a blank
    // screen or an "open with…" dialog.
    const targets = tag.attrs.filter((a) => a.value !== null && /(?:^|[^0-9a-z_])target$/.test(a.name));
    if (!targets.length) tag.afterName = ' target="_self"';
    for (const attr of targets) if (isPlainQuoted(attr)) setAttrValue(attr, '_self', '"');
  }

  private route(href: HtmlAttr): void {
    const trimmed = String(href.value).trim();
    // The scheme test is case-insensitive and tolerates the control characters
    // and white space a URL parser strips (`JavaScript:`, `java\tscript:`).
    const scheme = trimmed.replace(/[\u0000-\u0020]+/g, '').toLowerCase();
    if (
      !trimmed ||
      trimmed.startsWith('#') ||
      /^(?:javascript|vbscript|data|mailto|tel):/.test(scheme) ||
      trimmed.includes('/api/v1/proxy/web')
    ) {
      return;
    }
    try {
      const absolute = new URL(trimmed, this.baseUrl).toString();
      const proxied = `/api/v1/proxy/web?url=${encodeURIComponent(absolute)}&v=2&interactive=true`;
      // encodeURIComponent leaves "'" alone, which would end a single-quoted value.
      setAttrValue(href, href.quote === "'" ? proxied.replace(/'/g, '%27') : proxied);
    } catch {
      /* not an address: left as it is */
    }
  }
}
