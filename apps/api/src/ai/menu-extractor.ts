/**
 * menu-extractor.ts — READ THE OPERATOR'S ACTUAL MENU OFF THEIR OWN WEBSITE.
 *
 * WHY THIS EXISTS (2026-09-22, operator incident). Greg pasted his restaurant's
 * website into the Signage Concierge and asked for a menu board. The Concierge
 * answered "I'll pull the menu items from your website" and wrote a brief that
 * said "Include all menu items from the website with their prices" — and then
 * the three generated boards showed `burger $2.99 / fries $3.00 / shake $5.00`
 * on a near-empty layout. Those are his tenant's TEST price book, pulled in by
 * the designer's auto-grounding because nothing had supplied any real content.
 *
 * The root cause was not the design engine. It was that NOTHING read the menu:
 * `POST concierge/reference/url` scraped BRANDING (name, tagline, palette,
 * fonts, logo, hero image) and nothing else, so the Concierge was promising a
 * capability the platform did not have. This module is that capability.
 *
 * ORDER OF ATTACK (deterministic first, model last):
 *   1. schema.org JSON-LD on the pasted page (`Menu` / `hasMenuSection` /
 *      `MenuSection` / `hasMenuItem` / `MenuItem` + `offers.price`), including
 *      `@graph` wrappers and arrays at every level.
 *   2. schema.org MICRODATA on the same page (`itemtype=".../MenuItem"`).
 *   3. DISCOVERY — if the pasted page carries neither, follow up to 2 same-host
 *      links whose text or href looks like a menu, and run 1+2 on each.
 *   4. LLM FALLBACK — on a page with no structured data at all, hand the model
 *      the page's visible text and ask for STRICT JSON. Every price it returns
 *      is then VERIFIED against the page text; an item whose price is not
 *      physically on the page is DROPPED. A model that invents a plausible
 *      "$12.95" must not be able to put it on a wall.
 *
 * PURE-ISH: every side effect is injected (`fetch`, `askModel`, `logger`,
 * `now`), so the whole thing unit-tests without network or a provider key. The
 * default fetcher is `safeFetch` — the SSRF/byte/timeout posture every
 * operator-supplied URL in this codebase must flow through. NEVER call
 * `fetch()` here.
 *
 * NEVER THROWS. Every failure mode — fetch error, `SsrfError`, a non-HTML
 * document, an empty page, a model that returns garbage — returns `null`, and
 * the caller behaves exactly as it did before this module existed.
 */

import type { CheerioAPI } from 'cheerio';
import { safeFetch } from '../branding/safe-fetch';
import { trimEndOf } from '../common/linear-text';
import { loadPage, loadPageInTurns, nextTurn, type PageElement, type PageNode } from '../common/page-dom';
import { pageText, plain } from '../common/page-text';

// ───────────────────────────────────────────────────────────────────────────
// Shape
// ───────────────────────────────────────────────────────────────────────────

export interface ExtractedMenuItem {
  name: string;
  /** Canonical price string, currency symbol preserved: "$12.50", "8", "£4". */
  price?: string;
  description?: string;
}

export interface ExtractedMenuSection {
  name: string;
  items: ExtractedMenuItem[];
}

export interface ExtractedMenu {
  sections: ExtractedMenuSection[];
  itemCount: number;
  /** `photo` = read by a vision model off a picture the operator uploaded;
   *  `url` is then a label (the file name), not a web address. */
  source: { url: string; method: 'jsonld' | 'llm' | 'photo' };
}

export interface MenuExtractorDeps {
  /** Injected for tests. Defaults to `safeFetch` — never plain `fetch`. */
  fetch?: typeof safeFetch;
  /**
   * The model call. OMIT IT and the extractor is deterministic-only (no LLM
   * fallback) — which is exactly what a tenant with no provider key gets.
   * Returns the model's raw text, or null when it could not be called.
   */
  askModel?: (args: { system: string; user: string }) => Promise<string | null>;
  logger?: { debug?: (msg: string) => void; warn?: (msg: string) => void };
  now?: () => number;
}

// ───────────────────────────────────────────────────────────────────────────
// Budgets + caps. These bound BOTH the operator's wait and what can ever reach
// a prompt: a 400-item catalogue on a board is not a board.
// ───────────────────────────────────────────────────────────────────────────

/** Whole-extraction wall-clock budget (fetches + discovery + the model call). */
export const MENU_BUDGET_MS = 8_000;
/** Whole-extraction byte budget across every page fetched. */
export const MENU_BYTE_BUDGET = 1_500_000;
/** Menu-page candidates followed when the pasted page has no structured data. */
export const MENU_MAX_CANDIDATE_PAGES = 2;
/** Visible page text handed to the model. */
export const MENU_LLM_TEXT_CAP = 12_000;
/** The model's output budget — a menu, not an essay. */
export const MENU_LLM_MAX_TOKENS = 1200;

export const MENU_MAX_SECTIONS = 8;
export const MENU_MAX_ITEMS = 60;
export const MENU_NAME_MAX = 80;
export const MENU_DESC_MAX = 140;
export const MENU_PRICE_MAX = 16;

const HTML_ACCEPT = 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8';

/**
 * Non-global (so `.test()` is stateless) — a currency amount anywhere. Before a
 * currency word the last digit is enough: whatever comes before it is part of
 * the same amount, and asking for it would read a long number once per digit.
 */
const HAS_MONEY_RE = /[$€£¥₹]\s?\d|\d,*\s?(?:USD|EUR|GBP|dollars?)\b/i;
/** Every number-ish run, for the "is this price actually on the page" check. */
const NUMBER_RUN_RE = /\d[\d,]*(?:[.,]\d{1,2})?/g;

/** Same-host links that look like a menu page. */
const MENU_LINK_RE = /\bmenus?\b|order(-| )online|food|drinks?/i;
/**
 * The UNAMBIGUOUS half of the admission regex. `food` / `drinks` let real menu
 * pages in ("/food", "Drinks") but also let "Food safety policy" in, so a match
 * on those alone ranks BELOW a match on "menu" / "order online". Admission is
 * still MENU_LINK_RE; this only decides which candidate we spend a fetch on
 * first, and we only ever fetch two.
 */
const MENU_LINK_STRONG_RE = /\bmenus?\b|order(-| )online/i;
/** Links we can never parse as HTML — a menu PDF is a real thing, just not ours. */
const NON_HTML_HREF_RE = /\.(pdf|jpe?g|png|gif|webp|svg|avif|mp4|mov|zip|docx?|xlsx?)(\?|#|$)/i;

const CURRENCY_SYMBOL_BY_CODE: Record<string, string> = {
  USD: '$', CAD: '$', AUD: '$', NZD: '$', MXN: '$', SGD: '$', HKD: '$',
  EUR: '€', GBP: '£', JPY: '¥', CNY: '¥', INR: '₹',
};

// ───────────────────────────────────────────────────────────────────────────
// Public entry point
// ───────────────────────────────────────────────────────────────────────────

/**
 * Read the menu off a public website. Returns `null` — never throws — when the
 * site has no menu we can read, when it cannot be fetched, or when the model
 * returned nothing we can verify.
 */
export async function extractMenuFromSite(
  url: string,
  deps: MenuExtractorDeps = {},
): Promise<ExtractedMenu | null> {
  const fetchFn = deps.fetch ?? safeFetch;
  const now = deps.now ?? (() => Date.now());
  const debug = (msg: string) => { try { deps.logger?.debug?.(`[menu-extractor] ${msg}`); } catch { /* logging must never break extraction */ } };

  const deadline = now() + MENU_BUDGET_MS;
  let bytesLeft = MENU_BYTE_BUDGET;

  /** Fetch and parse one page inside the shared time + byte budget. Never throws. */
  const grab = async (target: string): Promise<{ url: string; $: CheerioAPI } | null> => {
    const msLeft = deadline - now();
    if (msLeft <= 250 || bytesLeft <= 2048) {
      debug(`budget exhausted before ${safeLabel(target)}`);
      return null;
    }
    try {
      const res = await fetchFn(target, {
        timeoutMs: Math.min(msLeft, 6_000),
        maxBytes: Math.min(bytesLeft, MENU_BYTE_BUDGET),
        accept: HTML_ACCEPT,
      });
      bytesLeft -= res.body.length;
      if (!/html|xml/i.test(res.contentType || '')) {
        debug(`not HTML (${res.contentType}) at ${safeLabel(target)}`);
        return null;
      }
      const html = res.body.toString('utf-8');
      if (!html.trim()) {
        debug(`empty document at ${safeLabel(target)}`);
        return null;
      }
      return { url: res.finalUrl || target, $: await loadPageInTurns(html) };
    } catch (e: any) {
      // SsrfError / FetchTooLargeError / timeouts / DNS — all the same answer.
      debug(`fetch failed for ${safeLabel(target)}: ${e?.name || 'Error'}`);
      return null;
    }
  };

  const first = await grab(url);
  if (!first) return null;

  const structured = menuFromPage(first.$);
  if (structured) {
    const out = finalizeMenu(structured, first.url, 'jsonld');
    if (out) { debug(`structured menu on ${safeLabel(first.url)}: ${out.itemCount} items`); return out; }
  }

  // No structured data on the pasted page — go looking for the menu page.
  const candidates = menuLinksOn(first.$, first.url).slice(0, MENU_MAX_CANDIDATE_PAGES);
  let llmPage = first;
  for (const candidate of candidates) {
    const page = await grab(candidate);
    if (!page) continue;
    llmPage = page; // the most menu-looking page we actually hold
    const found = menuFromPage(page.$);
    if (found) {
      const out = finalizeMenu(found, page.url, 'jsonld');
      if (out) { debug(`structured menu on ${safeLabel(page.url)}: ${out.itemCount} items`); return out; }
    }
  }

  // Deterministic paths exhausted. A tenant with no provider key stops here.
  if (!deps.askModel) { debug('no structured menu and no model available'); return null; }

  await nextTurn();
  const menuText = menuTextOf(llmPage.$);
  if (!menuText || !HAS_MONEY_RE.test(menuText)) {
    debug(`no priced text to read on ${safeLabel(llmPage.url)}`);
    return null;
  }
  if (deadline - now() <= 500) { debug('budget exhausted before the model call'); return null; }

  let raw: string | null = null;
  try {
    raw = await deps.askModel({
      system: MENU_EXTRACTION_SYSTEM_PROMPT,
      user: buildMenuExtractionUserPrompt(menuText),
    });
  } catch (e: any) {
    debug(`model call failed: ${e?.message || 'error'}`);
    return null;
  }
  if (!raw || !raw.trim()) { debug('model returned nothing'); return null; }

  const parsed = parseModelMenu(raw);
  if (!parsed) { debug('model reply was not usable JSON'); return null; }

  // THE GUARD: a price the model produced must physically appear on the page.
  const verified = dropUnverifiedPrices(parsed, menuText);
  const out = finalizeMenu(verified, llmPage.url, 'llm');
  if (!out) { debug('nothing survived price verification'); return null; }
  debug(`model-read menu on ${safeLabel(out.source.url)}: ${out.itemCount} items`);
  return out;
}

/**
 * One line the Concierge (and the reference chip) can read: what we found and
 * where. Prepended to the reference summary so the model cannot miss it.
 */
export function describeExtractedMenu(menu: ExtractedMenu): string {
  const names = menu.sections.map((s) => s.name).filter(Boolean).slice(0, 8);
  const sectionList = names.length ? ` (${names.join(', ')})` : '';
  const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
  const counts = `${plural(menu.itemCount, 'item')} in ${plural(menu.sections.length, 'section')}${sectionList}`;
  if (menu.source.method === 'photo') {
    // Read by a vision model off the operator's own picture — no page text to
    // verify prices against, so the operator is the check: say so.
    return (
      `Menu read off the uploaded photo: ${counts}. USE THESE EXACT items and prices, ` +
      `and tell the customer to double-check the prices on the board, since they were read from a picture.`
    );
  }
  return `Menu found on ${pathOf(menu.source.url)}: ${counts}. USE THESE EXACT items and prices.`;
}

/**
 * Prepended to a website reference's summary when the site was read but no
 * menu with prices could be (2026-09-22). Without it the Concierge only saw
 * brand facts and happily told the operator "I'll pull the menu items from
 * your website" — then the board fell back to whatever the account's price
 * book held (Greg's: three hand-typed test rows). The commonest causes are
 * named so the model can explain it in plain words.
 */
export const SITE_MENU_NOT_FOUND_NOTE =
  'NO MENU COULD BE READ ON THIS SITE — no item with a price was found on it or on its menu page ' +
  '(a menu inside an online-ordering app such as Toast, Square or DoorDash, a PDF or a photo cannot be read from a website).';

/**
 * A menu a vision model READ OFF A PHOTO the operator uploaded (2026-09-22).
 *
 * Runs the model's `{ sections: [...] }` through exactly the same parse,
 * normalisation, caps and de-duplication as a website menu, so the rest of the
 * pipeline (the Concierge's menu block, the designer's REAL CONTENT, the chip)
 * cannot tell the two apart. There is no page text to verify prices against —
 * the operator's own picture is the source — which is why `describeExtractedMenu`
 * asks the Concierge to have them double-check. Returns null for anything that
 * is not a usable menu. Never throws.
 */
export function menuFromPhotoReading(rawMenu: unknown, label: string): ExtractedMenu | null {
  if (!rawMenu || typeof rawMenu !== 'object') return null;
  let sections: RawSection[] | null = null;
  try {
    sections = parseModelMenu(JSON.stringify(rawMenu));
  } catch {
    return null;
  }
  if (!sections) return null;
  return finalizeMenu(sections, clampText(label || 'uploaded photo', 200) || 'uploaded photo', 'photo');
}

// ───────────────────────────────────────────────────────────────────────────
// 1 + 2. Structured data — JSON-LD, then microdata.
// ───────────────────────────────────────────────────────────────────────────

interface RawItem { name: string; price?: string; description?: string }
interface RawSection { name: string; items: RawItem[] }

/** Sections in the order they were found, each name once whatever its case. */
class SectionList {
  readonly all: RawSection[] = [];
  private readonly byName = new Map<string, RawSection>();

  named(name: string): RawSection {
    const key = name.trim().toLowerCase();
    let section = this.byName.get(key);
    if (!section) {
      section = { name, items: [] };
      this.byName.set(key, section);
      this.all.push(section);
    }
    return section;
  }
}

function menuFromPage($: CheerioAPI): RawSection[] | null {
  return menuFromJsonLd($) ?? menuFromMicrodata($);
}

function menuFromJsonLd($: CheerioAPI): RawSection[] | null {
  const sections = new SectionList();
  const looseItems: RawItem[] = [];

  $('script[type="application/ld+json"]').each((_i, el) => {
    const text = $(el).contents().text() || $(el).text();
    const roots = parseJsonLoose(text);
    for (const root of roots) walkLd(root, null, sections, looseItems, 0);
  });

  if (looseItems.length) sections.all.push({ name: 'Menu', items: looseItems });
  return sections.all.length ? sections.all : null;
}

/** Parse a JSON-LD block into the list of top-level nodes it carries. */
function parseJsonLoose(text: string): any[] {
  const trimmed = String(text || '')
    .replace(/^\s*<!\[CDATA\[/i, '')
    .replace(/\]\]>\s*$/i, '')
    .trim();
  if (!trimmed) return [];
  let parsed: any;
  try { parsed = JSON.parse(trimmed); } catch { return []; }
  return Array.isArray(parsed) ? parsed : [parsed];
}

/** True when a node's `@type` (string OR array) names `want`, case-insensitively. */
function isType(node: any, want: string): boolean {
  const t = node?.['@type'];
  const list = Array.isArray(t) ? t : [t];
  return list.some((x) => typeof x === 'string' && x.trim().toLowerCase().replace(/^.*\//, '') === want.toLowerCase());
}

function asArray(v: any): any[] {
  if (v == null) return [];
  return Array.isArray(v) ? v : [v];
}

/**
 * Walk a JSON-LD node tree collecting sections + items. Handles `@graph`
 * wrappers, arrays at every level, `Restaurant.hasMenu`, `Menu.hasMenuSection`,
 * nested `MenuSection.hasMenuSection`, and items hung directly off a `Menu`.
 */
function walkLd(
  node: any,
  sectionName: string | null,
  sections: SectionList,
  looseItems: RawItem[],
  depth: number,
): void {
  if (!node || typeof node !== 'object' || depth > 8) return;
  if (Array.isArray(node)) {
    for (const n of node) walkLd(n, sectionName, sections, looseItems, depth + 1);
    return;
  }
  if (node['@graph']) {
    for (const n of asArray(node['@graph'])) walkLd(n, sectionName, sections, looseItems, depth + 1);
  }

  if (isType(node, 'MenuItem')) {
    const item = itemFromLd(node);
    if (item) {
      (sectionName ? sections.named(sectionName).items : looseItems).push(item);
    }
    return;
  }

  if (isType(node, 'MenuSection')) {
    const name = cleanText(node.name) || sectionName || 'Menu';
    const bucket = sections.named(name);
    for (const raw of asArray(node.hasMenuItem)) {
      if (isType(raw, 'MenuSection')) { walkLd(raw, name, sections, looseItems, depth + 1); continue; }
      const item = itemFromLd(raw);
      if (item) bucket.items.push(item);
    }
    // Nested sub-sections become their own flat sections (their own names).
    for (const sub of asArray(node.hasMenuSection)) walkLd(sub, name, sections, looseItems, depth + 1);
    return;
  }

  if (isType(node, 'Menu')) {
    const menuName = cleanText(node.name) || null;
    for (const sub of asArray(node.hasMenuSection)) walkLd(sub, menuName, sections, looseItems, depth + 1);
    // A Menu may hang items directly, with no sections at all.
    const direct = asArray(node.hasMenuItem);
    if (direct.length) {
      const bucket = sections.named(menuName || 'Menu');
      for (const raw of direct) {
        const item = itemFromLd(raw);
        if (item) bucket.items.push(item);
      }
    }
    return;
  }

  // Anything else that can CARRY a menu (Restaurant / FoodEstablishment /
  // LocalBusiness) — `hasMenu` is often a bare URL string, which we ignore.
  for (const sub of asArray(node.hasMenu)) {
    if (typeof sub === 'object') walkLd(sub, sectionName, sections, looseItems, depth + 1);
  }
  for (const sub of asArray(node.hasMenuSection)) walkLd(sub, sectionName, sections, looseItems, depth + 1);
  for (const sub of asArray(node.hasPart)) walkLd(sub, sectionName, sections, looseItems, depth + 1);
  for (const sub of asArray(node.mainEntity)) walkLd(sub, sectionName, sections, looseItems, depth + 1);
}

function itemFromLd(node: any): RawItem | null {
  if (!node || typeof node !== 'object') return null;
  if (!isType(node, 'MenuItem') && node.name == null) return null;
  const name = cleanText(node.name);
  if (!name) return null;
  const item: RawItem = { name };
  const description = cleanText(node.description);
  if (description) item.description = description;
  const price = priceFromLdOffers(node.offers) ?? normalizeMenuPrice(node.price, node.priceCurrency);
  if (price) item.price = price;
  return item;
}

/** `offers` can be one Offer, an array of Offers, or carry a priceSpecification. */
function priceFromLdOffers(offers: any): string | null {
  for (const offer of asArray(offers)) {
    if (!offer || typeof offer !== 'object') continue;
    const direct = normalizeMenuPrice(offer.price, offer.priceCurrency);
    if (direct) return direct;
    for (const spec of asArray(offer.priceSpecification)) {
      const fromSpec = normalizeMenuPrice(spec?.price, spec?.priceCurrency);
      if (fromSpec) return fromSpec;
    }
  }
  return null;
}

/** A `.../MenuItem` or `.../MenuSection` element and the first element inside it for each `itemprop`. */
interface MicroScope { isItem: boolean; section: MicroScope | null; props: Map<string, PageElement> }

/** How much of one property is read: far more than a name, a price or a description keeps. */
const MICRO_PROP_MAX = 1000;

/** schema.org MICRODATA — `itemtype=".../MenuItem"` inside `.../MenuSection`, in one walk. */
function menuFromMicrodata($: CheerioAPI): RawSection[] | null {
  const items: MicroScope[] = [];
  const walkDocument = (root: { children: readonly PageNode[] }): void => {
    // Per property, the open scopes that have not met it yet, innermost last.
    const waiting = new Map<string, MicroScope[]>(['name', 'description', 'price', 'priceCurrency'].map((prop) => [prop, []]));
    const walk = (nodes: readonly PageNode[], section: MicroScope | null): void => {
      for (const el of nodes) {
        if (!('children' in el)) continue;
        if (!('attribs' in el)) {
          walkDocument(el); // what a <template> holds is a document of its own
          continue;
        }
        const prop = el.attribs.itemprop;
        for (const scope of waiting.get(prop)?.splice(0) ?? []) scope.props.set(prop, el);
        const type = /\/menu(item|section)$/i.exec((el.attribs.itemtype ?? '').trim());
        const scope = type && { isItem: type[1].toLowerCase() === 'item', section, props: new Map<string, PageElement>() };
        if (scope) for (const open of waiting.values()) open.push(scope);
        if (scope?.isItem) items.push(scope);
        walk(el.children, scope && !scope.isItem ? scope : section);
        if (scope) for (const open of waiting.values()) if (open.at(-1) === scope) open.pop();
      }
    };
    walk(root.children, null);
  };
  walkDocument($.root()[0]);
  if (!items.length) return null;

  const text = pageText($.root()[0]);
  /** The property, preferring its `content` attribute. */
  const read = (scope: MicroScope | null, prop: string): string => {
    const hit = scope?.props.get(prop);
    if (!hit) return '';
    return cleanText(hit.attribs.content?.trim() || plain(text.of(hit).slice(0, MICRO_PROP_MAX)));
  };
  const sections = new SectionList();
  for (const scope of items) {
    const name = read(scope, 'name');
    if (!name) continue;
    const item: RawItem = { name };
    const description = read(scope, 'description');
    if (description) item.description = description;
    const price = normalizeMenuPrice(read(scope, 'price'), read(scope, 'priceCurrency'));
    if (price) item.price = price;
    sections.named(read(scope.section, 'name') || 'Menu').items.push(item);
  }
  return sections.all.length ? sections.all : null;
}

// ───────────────────────────────────────────────────────────────────────────
// 3. Menu-page discovery
// ───────────────────────────────────────────────────────────────────────────

/** How much of a link's text is read. */
const LINK_TEXT_MAX = 2000;

/**
 * Same-host links whose TEXT or HREF looks like a menu page, ranked by how
 * confident the signal is: an unambiguous TEXT match ("Our Menu") beats an
 * unambiguous HREF match ("/order-online"), which beats the loose `food` /
 * `drinks` matches ("Food safety policy" is admitted, but last). Document
 * order within each tier.
 */
export function discoverMenuLinks(html: string, baseUrl: string): string[] {
  return menuLinksOn(loadPage(html), baseUrl);
}

function menuLinksOn($: CheerioAPI, baseUrl: string): string[] {
  let base: URL;
  try { base = new URL(baseUrl); } catch { return []; }
  const said = pageText($.root()[0]);
  const here = normalizedKey(base.toString());
  const seen = new Set<string>([here]);
  const strongText: string[] = [];
  const strongHref: string[] = [];
  const weakText: string[] = [];
  const weakHref: string[] = [];

  $('a[href]').each((_i, el) => {
    const href = String($(el).attr('href') || '').trim();
    if (!href || href.startsWith('#') || /^(mailto|tel|javascript):/i.test(href)) return;
    let abs: URL;
    try { abs = new URL(href, base); } catch { return; }
    if (abs.protocol !== 'http:' && abs.protocol !== 'https:') return;
    if (abs.host !== base.host) return;                 // same host only
    if (NON_HTML_HREF_RE.test(abs.pathname)) return;    // we cannot read a PDF menu
    const key = normalizedKey(abs.toString());
    if (seen.has(key)) return;

    const text = plain(said.of(el).slice(0, LINK_TEXT_MAX));
    const textMatch = !!text && MENU_LINK_RE.test(text);
    const hrefMatch = MENU_LINK_RE.test(abs.pathname);
    if (!textMatch && !hrefMatch) return;

    seen.add(key);
    const target = abs.toString();
    if (textMatch && MENU_LINK_STRONG_RE.test(text)) strongText.push(target);
    else if (hrefMatch && MENU_LINK_STRONG_RE.test(abs.pathname)) strongHref.push(target);
    else if (textMatch) weakText.push(target);
    else weakHref.push(target);
  });

  return [...strongText, ...strongHref, ...weakText, ...weakHref];
}

function normalizedKey(url: string): string {
  try {
    const u = new URL(url);
    u.hash = '';
    return `${u.host}${trimEndOf(u.pathname, '/')}${u.search}`.toLowerCase();
  } catch {
    return url.toLowerCase();
  }
}

// ───────────────────────────────────────────────────────────────────────────
// 4. LLM fallback
// ───────────────────────────────────────────────────────────────────────────

export const MENU_EXTRACTION_SYSTEM_PROMPT = [
  'You read the VISIBLE TEXT of one restaurant / bar / cafe web page and return the menu it contains as STRICT JSON.',
  '',
  'RULES — these are absolute:',
  '- Copy every item name and every price VERBATIM from the text. Do not reword, translate, title-case, pluralize, or "clean up" a name.',
  '- INVENT NOTHING. If the text does not state a price for an item, omit the "price" field entirely — never estimate one, never carry a price down from another item.',
  '- Never add an item, a section, a combo, or a deal that is not written in the text.',
  '- Group items under the section headings the page itself uses (e.g. "Tacos", "Burritos", "Drinks"). If the page has no headings, use one section named "Menu".',
  '- Skip navigation, cookie notices, hours, addresses, phone numbers, reviews and marketing copy. Items only.',
  '- A price is the amount as written, without the currency symbol (e.g. "12.50", "8").',
  '',
  'OUTPUT CONTRACT — return ONLY this JSON object, no prose, no markdown, no code fences:',
  '{ "sections": [ { "name": "…", "items": [ { "name": "…", "price": "12.50", "description": "…" } ] } ] }',
  'If the page contains no menu at all, return { "sections": [] }.',
].join('\n');

export function buildMenuExtractionUserPrompt(pageText: string): string {
  return [
    'VISIBLE TEXT OF THE PAGE:',
    '---',
    String(pageText || '').slice(0, MENU_LLM_TEXT_CAP),
    '---',
    'Return the menu as the JSON object described above, and nothing else.',
  ].join('\n');
}

/** What never holds a menu row. */
const NOT_MENU: ReadonlySet<string> = new Set(['script', 'style', 'noscript', 'template', 'svg', 'iframe', 'form', 'nav', 'footer', 'header', 'aside']);
/** What a row, a heading or a paragraph is written in, and what a hand-made price grid is. */
const LINE_TAGS: ReadonlySet<string> = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'li', 'tr', 'dt', 'dd', 'p', 'figcaption']);
const PRICE_TAGS: ReadonlySet<string> = new Set(['div', 'span', 'td', 'th', 'b', 'strong', 'em']);
/** Text longer than this is a page, not a row. */
const ROW_TEXT_MAX = 400;

/**
 * The page's visible text, shaped for menu reading: headings, list items, table
 * rows and definition lists (what a real menu is built from) plus any element
 * that carries a currency amount (hand-rolled `<div>` price grids match none of
 * the structural selectors). Script/style/nav/footer/header/aside are dropped.
 */
export function visibleMenuText(html: string): string {
  return menuTextOf(loadPage(html));
}

function menuTextOf($: CheerioAPI): string {
  // Text content with a SPACE at every element boundary: `.text()` has no
  // separator, so `<div class=row><div>Al Pastor</div><div>$4.25</div></div>`
  // would come out as `Al Pastor$4.25`.
  const page = pageText($.root()[0], { apart: true, skip: NOT_MENU });
  /** An element's text as it stands; nothing when it is too long for a row (white space at its two ends does not count). */
  const rowOf = (node: PageNode): string => (page.sizeOf(node) > ROW_TEXT_MAX + 2 ? '' : page.of(node));

  const lines: string[] = [];
  const seen = new Set<string>();
  let total = 0;
  const push = (raw: string): boolean => {
    if (total >= MENU_LLM_TEXT_CAP) return false;
    const t = plain(raw);
    if (!t || t.length > ROW_TEXT_MAX) return true;
    const key = t.toLowerCase();
    if (seen.has(key)) return true;
    seen.add(key);
    lines.push(t);
    total += t.length + 1;
    return total < MENU_LLM_TEXT_CAP;
  };

  /**
   * From an innermost priced element, climb to the smallest ancestor that adds
   * real content — i.e. the ROW: the item name, its description, and the price.
   * Stops at 5 hops, at `<body>`, or as soon as an ancestor grows past a row's
   * worth of text (that is the page, not a row).
   */
  const rowAround = (el: PageElement): string => {
    const own = plain(rowOf(el));
    let cur = el.parent;
    for (let hops = 0; cur && 'name' in cur && hops < 5; hops++, cur = cur.parent) {
      if (cur.name === 'body' || cur.name === 'html') break;
      const text = plain(rowOf(cur));
      if (!text || text.length > ROW_TEXT_MAX) break;
      if (text.length > own.length) return text;
    }
    return own;
  };

  let room = page.elements.every((el) => !LINE_TAGS.has(el.name) || push(rowOf(el)));
  if (room) {
    // Innermost money-bearing elements only — otherwise a page wrapper
    // re-emits the whole document on every match.
    const priced = (node: PageNode): boolean => HAS_MONEY_RE.test(rowOf(node));
    room = page.elements.every((el) => !PRICE_TAGS.has(el.name) || !priced(el) || el.children.some((c) => 'attribs' in c && priced(c)) || push(rowAround(el)));
  }
  return lines.join('\n').slice(0, MENU_LLM_TEXT_CAP);
}

/** Defensive parse of the model's reply (fences, preamble, junk) into sections. */
function parseModelMenu(raw: string): RawSection[] | null {
  const text = String(raw || '').trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/```$/, '')
    .trim();
  let obj: any = null;
  try { obj = JSON.parse(text); } catch {
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    if (start >= 0 && end > start) { try { obj = JSON.parse(text.slice(start, end + 1)); } catch { obj = null; } }
  }
  if (!obj || typeof obj !== 'object' || !Array.isArray(obj.sections)) return null;

  const sections: RawSection[] = [];
  for (const rawSection of obj.sections) {
    if (!rawSection || typeof rawSection !== 'object') continue;
    const name = cleanText(rawSection.name) || 'Menu';
    const items: RawItem[] = [];
    for (const rawItem of Array.isArray(rawSection.items) ? rawSection.items : []) {
      if (!rawItem || typeof rawItem !== 'object') continue;
      const itemName = cleanText(rawItem.name);
      if (!itemName) continue;
      const item: RawItem = { name: itemName };
      const description = cleanText(rawItem.description);
      if (description) item.description = description;
      const price = normalizeMenuPrice(rawItem.price);
      if (price) item.price = price;
      items.push(item);
    }
    if (items.length) sections.push({ name, items });
  }
  return sections.length ? sections : null;
}

/**
 * THE ANTI-FABRICATION GUARD. A price the MODEL produced only survives if that
 * amount physically appears in the page text. An item whose price fails is
 * dropped entirely — a menu row with a wrong price is worse than no row, and
 * "this item exists but we could not read its price" is not something we can
 * assert either.
 */
export function dropUnverifiedPrices(sections: RawSection[], pageText: string): RawSection[] {
  const onPage = new Set<string>();
  for (const run of String(pageText || '').match(NUMBER_RUN_RE) || []) {
    const key = amountKey(run);
    if (key) onPage.add(key);
  }
  const out: RawSection[] = [];
  for (const section of sections) {
    const items = section.items.filter((item) => {
      if (!item.price) return true;               // no claim, nothing to verify
      const key = amountKey(item.price);
      return !!key && onPage.has(key);
    });
    if (items.length) out.push({ name: section.name, items });
  }
  return out;
}

// ───────────────────────────────────────────────────────────────────────────
// Normalisation
// ───────────────────────────────────────────────────────────────────────────

/**
 * Canonical price string. Keeps the currency SYMBOL seen (or the one implied by
 * a `priceCurrency` code) and normalises the amount: `$4.5` → `$4.50`,
 * `"24.00"`+USD → `$24`, `12,50` (European decimal comma) → `12.50`, `8` → `8`.
 */
export function normalizeMenuPrice(raw: unknown, currency?: unknown): string | null {
  if (raw == null) return null;
  const s = typeof raw === 'number' ? String(raw) : String(raw).trim();
  if (!s) return null;
  const run = s.match(/\d[\d,]*(?:[.,]\d{1,2})?/);
  if (!run) return null;

  let digits = run[0];
  if (/,\d{1,2}$/.test(digits) && !digits.includes('.')) {
    digits = digits.replace(/\./g, '').replace(',', '.');   // 1.299,50 → 1299.50
  } else {
    digits = digits.replace(/,/g, '');                      // 1,299.50 → 1299.50
  }
  const n = Number.parseFloat(digits);
  if (!Number.isFinite(n) || n < 0) return null;

  const symbolInRaw = s.match(/[$€£¥₹]/);
  const code = typeof currency === 'string' ? currency.trim().toUpperCase() : '';
  const symbol = symbolInRaw ? symbolInRaw[0] : (CURRENCY_SYMBOL_BY_CODE[code] || '');
  const amount = Number.isInteger(n) ? String(n) : n.toFixed(2);
  return `${symbol}${amount}`.slice(0, MENU_PRICE_MAX);
}

/** "$4.50" → "4.5" — the comparable key both sides of the price check use. */
function amountKey(raw: string): string | null {
  const normalized = normalizeMenuPrice(raw);
  if (!normalized) return null;
  const n = Number.parseFloat(normalized.replace(/[^\d.]/g, ''));
  return Number.isFinite(n) ? String(n) : null;
}

function cleanText(v: unknown): string {
  if (v == null) return '';
  if (typeof v === 'number') return String(v);
  if (typeof v !== 'string') return '';
  return v.replace(/\s+/g, ' ').trim();
}

function clampText(v: string, max: number): string {
  const t = cleanText(v);
  return t.length > max ? t.slice(0, max).trim() : t;
}

/** Trim, cap, de-duplicate by (section, name), and enforce the section/item caps. */
function finalizeMenu(
  raw: RawSection[],
  url: string,
  method: ExtractedMenu['source']['method'],
): ExtractedMenu | null {
  const sections: ExtractedMenuSection[] = [];
  const seen = new Set<string>();
  let itemCount = 0;

  for (const rawSection of raw) {
    if (sections.length >= MENU_MAX_SECTIONS || itemCount >= MENU_MAX_ITEMS) break;
    const name = clampText(rawSection.name || 'Menu', MENU_NAME_MAX) || 'Menu';
    const items: ExtractedMenuItem[] = [];
    for (const rawItem of rawSection.items || []) {
      if (itemCount >= MENU_MAX_ITEMS) break;
      const itemName = clampText(rawItem.name || '', MENU_NAME_MAX);
      if (!itemName) continue;
      const key = `${name.toLowerCase()}\u0000${itemName.toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const item: ExtractedMenuItem = { name: itemName };
      if (rawItem.price) item.price = clampText(rawItem.price, MENU_PRICE_MAX);
      const description = clampText(rawItem.description || '', MENU_DESC_MAX);
      if (description) item.description = description;
      items.push(item);
      itemCount++;
    }
    if (items.length) sections.push({ name, items });
  }

  if (!itemCount) return null;
  return { sections, itemCount, source: { url, method } };
}

/** Path for the operator-facing "found on …" line — `/menu`, `/`, … */
function pathOf(url: string): string {
  try { return new URL(url).pathname || '/'; } catch { return '/'; }
}

/** A URL is operator input — log its shape, never its query string. */
function safeLabel(url: string): string {
  try { const u = new URL(url); return `${u.host}${u.pathname}`; } catch { return '(unparseable url)'; }
}
