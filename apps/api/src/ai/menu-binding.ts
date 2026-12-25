/**
 * menu-binding.ts — the SERVER decides which POS item each row of an AI board is.
 *
 * WHY (2026-09-22, Greg): "our AI needs to be super tuned into our POS
 * integrations so that when we ask for an integration it knows to ask what one
 * and ensures the template is created with perfect integrations into those
 * systems". Before this, an AI menu board was a picture of a menu: the model
 * typed the items in, the board saved as `{ html }`, and nothing tied a row to
 * the POS item it showed — a renamed item, a new price, a sold-out dish never
 * reached it.
 *
 * THE RULE: the model never copies an id. The server numbers every item it
 * hands the model (`[item.N]` in the REAL CONTENT block — pos-binding-plan.ts),
 * the model is asked to key each row by that number (`data-menu-row="N"`,
 * `data-field="item.N.name|price|desc"`), and after the board comes back this
 * module — not the model — writes the binding onto the row:
 *
 *   data-pos-item="<externalId>"  the catalog id, from the PLAN, never from the page
 *   data-seed="<catalog name>"    what the Super Taco style runtimes match by name
 *   data-menu-row="N"             normalized onto the row element it found
 *
 * and rewrites the row's name + price to the catalog's own values, so the
 * snapshot on the glass is the POS's words even if the model "tidied" them. The
 * board root carries `data-pos-connection` + `data-pos-provider` so keep /
 * "Edit with words" can re-derive the bindings from the HTML alone — and verify
 * every id against THIS tenant's catalog before saving (templates.controller).
 *
 * Finding a row: `data-menu-row="N"` when the model wrote one that holds only
 * row N's fields; otherwise the V14 rule (the highest element holding every
 * `item.N.*` field and nothing of any other row — `itemRowRoot` in fact-guard).
 * Numbers the plan does not have, and second copies of a number, are strays:
 * generation removes them (the board must be exactly the plan), "Edit with
 * words" only unbinds them (the operator may have asked for an extra row).
 *
 * ITEM PHOTOS (2026-09-23). A generation plan says which photo each row may
 * show (`plan.itemPhotos`): the POS's own photo of that dish, copied to our
 * bucket (designer-pos-binding.ts), or none. Then every image inside a bound
 * row — and every `item.N.photo` / `item.N.image` slot anywhere — shows ITS
 * row's photo or nothing: a swapped or invented `src` is replaced by the plan's
 * or removed, and the slot is keyed `item.<row>.photo`. A row with no photo
 * never borrows one. Keep and "Edit with words" build their plan from the
 * catalog alone, so they leave images exactly as they are.
 *
 * PURE — string in, string out; the parser is fact-guard's (one reading of the
 * board, one set of rules about what counts as a row). Unit-tested in
 * menu-binding.spec.ts; its cost follows the size of the board
 * (fact-guard.linear.spec.ts).
 */
import { applyTextEdits, type TextEdit } from '../common/html-scan';
import {
  Board,
  BoardKeys,
  itemFieldOfKey,
  itemNumberOfKey,
  ITEM_TEXT_MAX,
  normalizeAmount,
  tagAttr,
  type HtmlNode,
  type KeySite,
} from './fact-guard';

/** One catalog item the board must show, and the row number the model sees. */
export interface BindingPlanItem {
  /** The `[item.N]` number — the ONLY identity the model ever sees. */
  n: number;
  /** The POS item id (`MenuItem.externalId`). Never shown to the model. */
  externalId: string;
  /** The catalog's own name. */
  name: string;
  priceCents: number;
  /** "$14.50" — what the row's price must read. */
  priceText: string;
  /** The POS section (category) it came from. */
  section: string;
  description?: string | null;
  /**
   * The POS's own photo of this item (`MenuItem.imageUrl`). Never written to a
   * board or a prompt: it is only ever fetched, checked and copied.
   */
  sourceImageUrl?: string;
  /** OUR copy of that photo — the only photo this row may show. Absent = no photo. */
  imageUrl?: string;
}

/** Which POS items a board shows, in the order the model was given them. */
export interface BindingPlan {
  providerId: string;
  providerName: string;
  connectionId: string;
  items: BindingPlanItem[];
  /**
   * True when each item's `imageUrl` (or its absence) is the whole truth about
   * that row's photo — a generation plan. The binder then enforces it (see the
   * header). Absent / false: images are left alone.
   */
  itemPhotos?: boolean;
}

export interface BindResult {
  html: string;
  /** Row numbers found on the board and stamped. */
  bound: number[];
  /** Plan rows the board has no row for. */
  missing: number[];
  /** Stray rows (unknown or repeated numbers) taken off the board. */
  removedStrays: number;
}

/** The bindings a saved board carries — what keep / "Edit with words" read back. */
export interface ReadBindings {
  connectionId: string | null;
  providerId: string | null;
  /** `{ 'item.N': '<externalId>' }` — Codex's slot-map convention (posItemBindings). */
  slots: Record<string, string>;
}

/** Attributes only the server may write. */
const BINDING_ATTRS = ['data-pos-item', 'data-seed', 'data-menu-row'] as const;
const ROOT_ATTRS = ['data-pos-connection', 'data-pos-provider'] as const;
const STRUCTURAL = new Set(['html', 'head', 'body', 'style', 'title']);

function escapeText(s: string): string {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function escapeAttr(s: string): string {
  return escapeText(s).replace(/"/g, '&quot;');
}

/** An opening tag without the attribute `name` (one of ours), nor the white space before it. */
function withoutTagAttr(tagText: string, name: string): string {
  const re = new RegExp(`\\s${name}(?:\\s*=\\s*(?:"[^"]*"|'[^']*'|[^\\s"'>]+))?(?=[\\s/>])`, 'gi');
  let out = '';
  let from = 0;
  for (let m = re.exec(tagText); m; m = re.exec(tagText)) {
    out += tagText.slice(from, m.index).trimEnd();
    from = re.lastIndex;
  }
  return out + tagText.slice(from);
}

/** Rewrite an opening tag: remove each named attribute, then append the non-null ones. */
export function setTagAttrs(tagText: string, attrs: Record<string, string | null>): string {
  let out = tagText;
  for (const name of Object.keys(attrs)) out = withoutTagAttr(out, name);
  const add = Object.entries(attrs)
    .filter(([, v]) => v !== null)
    .map(([k, v]) => ` ${k}="${escapeAttr(String(v))}"`)
    .join('');
  if (!add) return out;
  if (!out.endsWith('/>')) return out.slice(0, -1) + add + '>';
  const body = out.slice(0, -2).trimEnd();
  return body + add + out.slice(body.length);
}

/** Replace the text an element shows. Nested editable fields (a desc inside the name) are kept. */
class RowText {
  /**
   * What follows an element that is never closed belongs to every element around
   * it. That is looked at again for each of them, up to this many characters in all.
   */
  private left: number;

  constructor(
    private readonly board: Board,
    private readonly keys: BoardKeys,
  ) {
    this.left = 4 * board.html.length;
  }

  edits(idx: number, value: string): TextEdit[] {
    const { nodes } = this.board;
    const node = nodes[idx];
    if (!node.closed) return [];
    const esc = escapeText(value);
    if (!this.keys.nested(idx)) return [{ start: node.openEnd, end: node.closeStart, text: esc }];
    // Keep the children (a nested `item.N.desc`), rewrite only the element's OWN text runs.
    const runs: Array<[number, number]> = [];
    let cursor = node.openEnd;
    let toTheEnd = true;
    for (const c of node.children) {
      const child = nodes[c];
      this.addRuns(runs, cursor, child.openStart);
      cursor = child.closed ? child.closeEnd : child.openEnd;
      if (!child.closed) toTheEnd = (this.left -= node.closeStart - cursor) >= 0;
    }
    if (toTheEnd) this.addRuns(runs, cursor, node.closeStart);
    const edits = runs.map(([start, end], i): TextEdit => {
      if (i > 0) return { start, end, text: '' };
      const run = this.board.html.slice(start, end);
      const lead = run.slice(0, run.length - run.trimStart().length);
      return { start, end, text: lead + esc + run.slice(run.trimEnd().length) };
    });
    return edits.length ? edits : [{ start: node.openEnd, end: node.openEnd, text: esc }];
  }

  /** Where text (not only white space) stands between the tags of [from, to). */
  private addRuns(runs: Array<[number, number]>, from: number, to: number): void {
    const { html } = this.board;
    let gt = -1;
    for (let at = from; at < to; ) {
      if (html[at] === '<') {
        if (gt < at) gt = html.indexOf('>', at);
        at = gt >= 0 && gt < to ? gt + 1 : at + 1;
        continue;
      }
      const lt = html.indexOf('<', at);
      const end = lt < 0 || lt > to ? to : lt;
      if (html.slice(at, end).trim()) runs.push([at, end]);
      at = end;
    }
  }
}

/** A row-number attribute value as an integer, or null. */
function rowNumber(v: string | null): number | null {
  if (v == null || !/^\s*\d{1,4}\s*$/.test(v)) return null;
  return Number(v.trim());
}

/** The element that carries the board-level bindings: <body>, else <html>, else the first element. */
function rootIndex(nodes: HtmlNode[]): number {
  const body = nodes.findIndex((n) => n.tag === 'body');
  if (body >= 0) return body;
  const htmlIdx = nodes.findIndex((n) => n.tag === 'html');
  return htmlIdx >= 0 ? htmlIdx : nodes.length ? 0 : -1;
}

interface Instance {
  n: number;
  /** The element that carries the binding (-1 when there is none to stamp). */
  row: number;
  /** Further elements of the same row (a price the model split into its own column). */
  fragments: number[];
  sites: KeySite[];
  explicit: boolean;
  start: number;
}

/**
 * Stamp the plan onto a sanitized board. See the file header for the rules.
 * `removeStrays` (default true) takes unknown / repeated rows off the board;
 * false only unbinds them ("Edit with words").
 */
export function bindMenuRows(
  html: string,
  plan: BindingPlan,
  opts: { removeStrays?: boolean } = {},
): BindResult {
  const removeStrays = opts.removeStrays !== false;
  const empty: BindResult = { html, bound: [], missing: plan.items.map((i) => i.n), removedStrays: 0 };
  if (typeof html !== 'string' || !html) return empty;
  const board = new Board(html);
  const { nodes, stage, sites: allSites } = board;
  if (!nodes.length) return empty;

  // With a photo plan, a photo slot never decides WHICH row an element is: a
  // model that copied row 5's photo key into row 3's card must not split row 3
  // (the photo pass below re-keys it to row 3).
  const rowSites = plan.itemPhotos ? allSites.filter((s) => itemPhotoNumber(s.key) == null) : allSites;
  const rowKeys = new BoardKeys(board, rowSites);
  const itemSites = rowSites.filter((s) => itemNumberOfKey(s.key) != null);
  const planByN = new Map(plan.items.map((i) => [i.n, i]));
  const attrChanges = new Map<number, Record<string, string | null>>();
  const setAttrs = (idx: number, attrs: Record<string, string | null>) => {
    attrChanges.set(idx, { ...(attrChanges.get(idx) || {}), ...attrs });
  };
  const unbind = (idx: number) => setAttrs(idx, { 'data-pos-item': null, 'data-seed': null, 'data-menu-row': null });

  // 1. Explicit rows the model marked — trusted only when they hold ONE row's fields.
  const instances: Instance[] = [];
  const explicitOf = new Map<number, Instance>();
  const claimed = new Set<KeySite>();
  /** Where the last accepted row ends: a marked element that ends no later is inside it. */
  let acceptedEnd = -1;
  for (let i = 0; i < nodes.length; i++) {
    const attr = board.attr(i, 'data-menu-row');
    if (attr == null) continue;
    const node = nodes[i];
    const nestedInAccepted = node.closeEnd <= acceptedEnd;
    if (!node.closed || STRUCTURAL.has(node.tag) || i === stage || nestedInAccepted) { unbind(i); continue; }
    // Spans several rows, holds a board field (headline, section title), or two
    // copies of one row: not a row — its fields are found by the V14 rule below.
    const shown = rowKeys.rowOf(i);
    const n = shown === undefined ? rowNumber(attr) : shown;
    if (n == null) { unbind(i); continue; }
    const within = rowKeys.within(i);
    within.forEach((s) => claimed.add(s));
    acceptedEnd = node.closeEnd;
    const inst: Instance = { n, row: i, fragments: [], sites: within, explicit: true, start: node.openStart };
    instances.push(inst);
    if (!explicitOf.has(n)) explicitOf.set(n, inst);
  }

  // 2. Everything else: group each row's fields under their V14 row element.
  const byN = new Map<number, Map<number, KeySite[]>>();
  for (const site of itemSites) {
    if (claimed.has(site)) continue;
    const n = itemNumberOfKey(site.key)!;
    const root = rowKeys.itemRowRoot(site.around, n);
    const byRoot = byN.get(n) ?? new Map<number, KeySite[]>();
    byN.set(n, byRoot);
    const rootSites = byRoot.get(root);
    if (rootSites) rootSites.push(site);
    else byRoot.set(root, [site]);
  }
  for (const [n, byRoot] of byN) {
    // One instance per row element that shows a NAME; name-less fragments (a
    // price split into its own column) belong to the row before them — or to
    // the row the model marked explicitly.
    let last: Instance | undefined = explicitOf.get(n);
    for (const [root, rootSites] of byRoot) {
      const hasName = rootSites.some((s) => itemFieldOfKey(s.key) === 'name');
      const start = root >= 0 ? nodes[root].openStart : rootSites[0].start;
      if (hasName || !last) {
        const nameSite = rootSites.find((s) => itemFieldOfKey(s.key) === 'name' && s.node >= 0);
        const row = root >= 0 ? root : nameSite ? nameSite.node : rootSites.find((s) => s.node >= 0)?.node ?? -1;
        last = { n, row, fragments: [], sites: rootSites, explicit: false, start };
        instances.push(last);
      } else {
        // Each root comes once, so no fragment is listed twice.
        const frag = root >= 0 ? root : rootSites.find((s) => s.node >= 0)?.node ?? -1;
        if (frag >= 0 && frag !== last.row) last.fragments.push(frag);
        for (const s of rootSites) last.sites.push(s);
      }
    }
  }

  // 3. One row per number: an explicit row wins, else the first in the document.
  instances.sort((a, b) => a.start - b.start);
  const rowOf = new Map<number, Instance>();
  for (const inst of instances) if (inst.explicit && !rowOf.has(inst.n)) rowOf.set(inst.n, inst);
  for (const inst of instances) if (!rowOf.has(inst.n)) rowOf.set(inst.n, inst);

  const edits: TextEdit[] = [];
  const rowText = new RowText(board, rowSites === allSites ? rowKeys : new BoardKeys(board));
  const removals: number[] = [];
  const stamped = new Set<number>();
  const bound: number[] = [];
  const missing: number[] = [];

  for (const item of plan.items) {
    const inst = rowOf.get(item.n);
    if (!inst || inst.row < 0) { missing.push(item.n); continue; }
    setAttrs(inst.row, {
      'data-menu-row': String(item.n),
      'data-pos-item': item.externalId,
      'data-seed': item.name,
    });
    stamped.add(inst.row);
    // The catalog's own words on the glass.
    for (const s of inst.sites) {
      if (s.node < 0) continue;
      const field = itemFieldOfKey(s.key);
      const words = field === 'name' ? item.name : field === 'price' ? item.priceText : null;
      if (words !== null) for (const e of rowText.edits(s.node, words)) edits.push(e);
    }
    bound.push(item.n);
  }

  // 4. Strays: a number the plan does not have, or a second copy of one.
  for (const inst of instances) {
    if (planByN.has(inst.n) && rowOf.get(inst.n) === inst) continue;
    const elements = [inst.row, ...inst.fragments].filter((r) => r >= 0);
    const canRemove =
      removeStrays &&
      elements.length > 0 &&
      elements.every((r) => {
        const node = nodes[r];
        return node.closed && !STRUCTURAL.has(node.tag) && r !== stage && board.text(r).length <= ITEM_TEXT_MAX;
      });
    elements.forEach((r) => (canRemove ? void removals.push(r) : unbind(r)));
  }

  // 5. Ids are never taken from the page: any binding attribute we did not
  //    just write goes, and the board root carries the connection.
  for (let i = 0; i < nodes.length; i++) {
    if (stamped.has(i)) continue;
    for (const a of BINDING_ATTRS) {
      if (board.attr(i, a) != null) { unbind(i); break; }
    }
    for (const a of ROOT_ATTRS) {
      if (board.attr(i, a) != null) setAttrs(i, { [a]: null });
    }
  }
  const root = rootIndex(nodes);
  if (root >= 0 && bound.length) {
    setAttrs(root, { 'data-pos-connection': plan.connectionId, 'data-pos-provider': plan.providerId });
  }

  // 5b. Item photos — each row shows its own photo from the plan, or none.
  let photoTagEdits: TextEdit[] = [];
  if (plan.itemPhotos) {
    const rows = new Map<number, Instance>();
    for (const item of plan.items) {
      const inst = rowOf.get(item.n);
      if (inst && inst.row >= 0) rows.set(item.n, inst);
    }
    photoTagEdits = itemPhotoEdits(board, planByN, rows, setAttrs);
  }

  // 6. Apply. A removed row swallows every edit inside it.
  const finalRemovals = board.outermost(removals);
  const all: TextEdit[] = finalRemovals.map((r) => ({ start: nodes[r].openStart, end: nodes[r].closeEnd, text: '' }));
  for (const [idx, attrs] of attrChanges) {
    const n = nodes[idx];
    all.push({ start: n.openStart, end: n.openEnd, text: setTagAttrs(html.slice(n.openStart, n.openEnd), attrs) });
  }

  return {
    html: applyTextEdits(html, all.concat(edits, photoTagEdits)),
    bound,
    missing,
    removedStrays: finalRemovals.length,
  };
}

/** `item.N.photo` / `item.N.image` — a menu item's photo slot. */
const ITEM_PHOTO_KEY_RE = /^item\.(\d{1,4})\.(?:photo|image)$/i;

/** The row an item photo slot key names, or null. */
export function itemPhotoNumber(key: string | null | undefined): number | null {
  const m = ITEM_PHOTO_KEY_RE.exec(String(key || '').trim());
  return m ? Number(m[1]) : null;
}

/** An attribute value as the browser reads it (the five entities a tag can carry). */
function decodeAttr(v: string): string {
  return v
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&amp;/gi, '&');
}

/** Split an inline style into declarations — `;` inside url(…) or quotes (a data: URL) does not split. */
function styleDeclarations(style: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let quote = '';
  let cur = '';
  for (const ch of style) {
    if (quote) {
      if (ch === quote) quote = '';
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '(') {
      depth += 1;
    } else if (ch === ')') {
      depth = Math.max(0, depth - 1);
    } else if (ch === ';' && depth === 0) {
      if (cur.trim()) out.push(cur.trim());
      cur = '';
      continue;
    }
    cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

/** Every url(…) a declaration names, unquoted. `url(#gradient)` references are not images and are skipped. */
function declarationUrls(decl: string): string[] {
  const urls: string[] = [];
  const opening = /url\(\s*(["']?)/gi;
  /** Per quote, the last place its `")` was found (-1: there is none any more). */
  const closing: Record<string, number> = {};
  const endOf = (quote: string, from: number): number => {
    let at = closing[quote] ?? 0;
    if (at < 0 || at >= from) return at;
    for (at = decl.indexOf(quote, from); at >= 0; at = decl.indexOf(quote, at + 1)) {
      if (/^\s*\)/.test(decl.slice(at + 1, at + 200))) break;
    }
    return (closing[quote] = at);
  };
  for (let m = opening.exec(decl); m; m = opening.exec(decl)) {
    const from = opening.lastIndex;
    let end = m[1] ? endOf(m[1], from) : -1;
    let start = from;
    if (end < 0) {
      // Not quoted, or a quote that is never closed: up to the next ")".
      start = from - m[1].length;
      end = decl.indexOf(')', from);
      if (end < 0) break;
    }
    const u = decl.slice(start, end).trim();
    if (u && !u.startsWith('#')) urls.push(u);
    opening.lastIndex = end + 1;
  }
  return urls;
}

/**
 * Photo edits for a board whose plan says which photo each row may show.
 * `<img>` / `<source>` tags are void (not parsed nodes), so they come back as
 * tag rewrites; every other element's changes go through `setAttrs`, so they
 * merge with the binding attributes the same open tag may be getting.
 *
 *   • <img>: src = the row's photo (srcset dropped); with no photo for the
 *     row, the src is removed. An item-keyed one is keyed `item.<row>.photo`.
 *   • <source>: src / srcset removed — the <img> beside it carries the photo.
 *   • any other element: a url() in its inline style that is not the row's
 *     photo is dropped; an item-keyed slot whose row HAS a photo shows it as a
 *     cover background (the frame the reference boards draw) and is marked
 *     `data-has-image="true"`; one whose row has none loses that mark.
 *
 * The owner of an image is the innermost bound row around it; outside every
 * row, an item-keyed slot belongs to the row its key names. Anything else —
 * the hero, the venue logo (`data-imgslot="logo"`, wherever it sits), a
 * decoration — is not a menu photo and is never touched.
 */
function itemPhotoEdits(
  board: Board,
  planByN: Map<number, BindingPlanItem>,
  rows: Map<number, Instance>,
  setAttrs: (idx: number, attrs: Record<string, string | null>) => void,
): TextEdit[] {
  const { html, nodes } = board;
  const rowOfElement = new Map<number, number>();
  for (const [n, inst] of rows) {
    for (const r of [inst.row, ...inst.fragments]) if (r >= 0 && !rowOfElement.has(r)) rowOfElement.set(r, n);
  }
  /** Per element, the row it is or is in; and the row of what stands inside it (an element that is never closed holds nothing). */
  const owners: Array<number | null> = [];
  const inside: Array<number | null> = [];
  nodes.forEach((node, i) => {
    const outer = node.parent >= 0 ? inside[node.parent] : null;
    owners.push(rowOfElement.get(i) ?? outer);
    inside.push(node.closed ? owners[i] : outer);
  });
  const photoOf = (n: number): string | null => planByN.get(n)?.imageUrl || null;
  const isLogo = (slot: string | null) => (slot || '').trim().toLowerCase() === 'logo';

  // Void image tags. Text that merely looks like a tag (in a comment, a <style>
  // or a <script>) is not one of the board's elements, so it is never rewritten.
  const edits: TextEdit[] = [];
  for (const image of board.voids) {
    if (image.tag !== 'img' && image.tag !== 'source') continue;
    const { openStart: start, openEnd: end } = image;
    const tagText = html.slice(start, end);
    const slot = tagAttr(tagText, 'data-imgslot');
    if (isLogo(slot)) continue;
    const keyed = itemPhotoNumber(slot);
    const owner = (image.inside >= 0 ? inside[image.inside] : null) ?? keyed;
    if (owner == null) continue;
    const photo = photoOf(owner);
    const src = tagAttr(tagText, 'src');
    const want: Record<string, string | null> = {};
    if (tagAttr(tagText, 'srcset') != null) want.srcset = null;
    if (image.tag === 'img' && photo) {
      if (src == null || decodeAttr(src) !== photo) want.src = photo;
      if (slot !== `item.${owner}.photo`) want['data-imgslot'] = `item.${owner}.photo`;
    } else {
      if (src != null) want.src = null;
      // The slot stays (the operator can still put a photo there), keyed to its row.
      if (keyed != null && slot !== `item.${owner}.photo`) want['data-imgslot'] = `item.${owner}.photo`;
    }
    if (Object.keys(want).length) edits.push({ start, end, text: setTagAttrs(tagText, want) });
  }

  // Everything else: item-keyed frames and inline url() backgrounds.
  for (let i = 0; i < nodes.length; i++) {
    const slot = board.attr(i, 'data-imgslot');
    if (isLogo(slot)) continue;
    const keyed = itemPhotoNumber(slot);
    const rawStyle = board.attr(i, 'style');
    const style = rawStyle == null ? null : decodeAttr(rawStyle);
    const hasUrl = !!style && /url\(/i.test(style);
    if (keyed == null && !hasUrl) continue;
    const owner = owners[i] ?? keyed;
    if (owner == null) continue;
    const photo = photoOf(owner);
    const decls = style == null ? [] : styleDeclarations(style);
    const kept = decls.filter((d) => declarationUrls(d).every((u) => u === photo));
    if (keyed != null && photo && !kept.some((d) => declarationUrls(d).includes(photo))) {
      kept.push(`background-image:url('${photo}')`, 'background-size:cover', 'background-position:center');
    }
    const want: Record<string, string | null> = {};
    const nextStyle = kept.join(';');
    if (style != null ? nextStyle !== decls.join(';') : !!nextStyle) want.style = nextStyle || null;
    if (keyed != null && slot !== `item.${owner}.photo`) want['data-imgslot'] = `item.${owner}.photo`;
    const dataImg = board.attr(i, 'data-img');
    if (keyed != null && itemPhotoNumber(dataImg) != null && dataImg !== `item.${owner}.photo`) {
      want['data-img'] = `item.${owner}.photo`;
    }
    if (keyed != null) {
      // The edit shim's own convention (applyImages): a filled frame says so, so
      // a board's fallback glyph (`.dish-photo[data-has-image="true"] .glyph
      // {display:none}` — the reference boards' card frame) steps aside for the
      // photo; a frame whose row has none never claims one.
      const has = board.attr(i, 'data-has-image');
      if (photo && has !== 'true') want['data-has-image'] = 'true';
      else if (!photo && has != null) want['data-has-image'] = null;
    }
    if (Object.keys(want).length) setAttrs(i, want);
  }
  return edits;
}

/** Read the bindings a board carries (keep / "Edit with words"). Never trusts them — callers verify. */
export function readMenuBindings(html: string): ReadBindings {
  return typeof html === 'string' && html
    ? bindingsOf(new Board(html))
    : { connectionId: null, providerId: null, slots: {} };
}

function bindingsOf(board: Board): ReadBindings {
  const out: ReadBindings = { connectionId: null, providerId: null, slots: {} };
  const { nodes } = board;
  if (!nodes.length) return out;
  const root = rootIndex(nodes);
  if (root >= 0) {
    out.connectionId = board.attr(root, 'data-pos-connection') || null;
    out.providerId = board.attr(root, 'data-pos-provider') || null;
  }
  const itemKeys = new BoardKeys(board, board.sites.filter((s) => itemNumberOfKey(s.key) != null));
  for (let i = 0; i < nodes.length; i++) {
    const id = board.attr(i, 'data-pos-item');
    if (!id || id.length > 200) continue;
    const n = rowNumber(board.attr(i, 'data-menu-row')) ?? itemNumberOfKey(board.attr(i, 'data-field')) ?? itemKeys.onlyRow(i);
    if (n == null) continue;
    const key = `item.${n}`;
    if (!(key in out.slots)) out.slots[key] = id;
  }
  return out;
}

/**
 * Does the board still show every planned item — bound, with a name, and with
 * its catalog price — after the price guard ran? `missing` names the rows that
 * do not.
 */
export function validateBoundBoard(html: string, plan: BindingPlan): { ok: boolean; missing: number[] } {
  const board = new Board(typeof html === 'string' ? html : '');
  const shown = new Map<string, string[]>();
  for (const s of board.sites) {
    if (s.node < 0) continue;
    const key = s.key.toLowerCase();
    const texts = shown.get(key);
    const text = board.text(s.node, ITEM_TEXT_MAX);
    if (texts) texts.push(text);
    else shown.set(key, [text]);
  }
  const read = bindingsOf(board);
  const missing: number[] = [];
  for (const item of plan.items) {
    if (read.slots[`item.${item.n}`] !== item.externalId) { missing.push(item.n); continue; }
    const nameOk = shown.get(`item.${item.n}.name`)?.some((t) => t.length > 0);
    const want = normalizeAmount(item.priceText);
    const priceOk = shown.get(`item.${item.n}.price`)?.some((t) => normalizeAmount(t) === want);
    if (!nameOk || !priceOk) missing.push(item.n);
  }
  return { ok: missing.length === 0, missing };
}
