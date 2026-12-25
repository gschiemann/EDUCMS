/**
 * The Foldable LED's bottom face — a 180°-rotated MIRROR of the top face
 * (2026-12-11). The pure geometry and the rationale are in `ledFold.ts`.
 *
 * HOW. The canvas is already one face (the pin pins the document to
 * `--led-w × faceH`). This module owns ONE element of its own, appended to
 * <body> (never a node React rendered — apps/web/CLAUDE.md rule 6), fixed
 * directly under the top face and rotated 180°. Into it, it keeps a COPY of
 * the body's rendered DOM in step:
 *
 *   • a MutationObserver on <body> (its own subtree ignored) schedules a
 *     re-sync, coalesced to one per animation frame and at most every
 *     SYNC_MIN_INTERVAL_MS. The sync is a MORPH, not a re-clone: a node of the
 *     same kind is patched in place, so an <iframe> or <img> is never
 *     re-created (no reload, no re-download) while its source is unchanged.
 *   • every <video> and <canvas> of the top face becomes a <canvas> in the
 *     mirror, drawn from the top face's OWN element on every animation frame
 *     (`object-fit` honoured). One decode; both faces show the same frame —
 *     a video cannot drift between faces because there is only one video.
 *   • `id`, `data-*`, `aria-*`, `role`, `tabindex` and `on*` attributes are
 *     NOT copied: the mirror is `aria-hidden`, inert to the pointer, and
 *     invisible to every `document.querySelector` the page uses for its own
 *     evidence — above all the emergency paint proof
 *     (`[data-edu-emergency-root]`, emergencyPaintProof.ts) and the video
 *     quality / readiness counters, which must keep measuring the one real
 *     surface. Styles and classes ARE copied, so it looks the same.
 *
 * WHAT IT CANNOT MIRROR (named, so nobody assumes otherwise):
 *   • the INSIDE of an <iframe>. A board / web page iframe is copied as an
 *     iframe with the same `src`/`srcdoc`, so the bottom face runs its own
 *     copy of that document: it is not frame-locked to the top face, its
 *     network reads happen twice, and anything the player posts into the top
 *     face's frame after load does not reach it;
 *   • a NATIVE (Android hardware) video surface. It sits under the WebView at
 *     the top face; the mirror shows black where it is;
 *   • scroll offsets of scrolled containers.
 *
 * NETWORK: none. No timer: the observer and one requestAnimationFrame loop
 * that runs only while the mirror holds a video/canvas.
 */

import { mirrorFaceStyle, objectFitRect } from './ledFold';

export const FOLD_MIRROR_ATTR = 'data-edu-fold-mirror';
export const SYNC_MIN_INTERVAL_MS = 100;

const SKIP_TAGS = new Set(['SCRIPT', 'NOSCRIPT', 'TEMPLATE', 'STYLE', 'LINK', 'META', 'TITLE', 'NEXT-ROUTE-ANNOUNCER']);
const DRAWN_TAGS = new Set(['VIDEO', 'CANVAS']);

/** Is this attribute kept on the mirror copy? */
export function keepMirrorAttribute(name: string): boolean {
  const n = name.toLowerCase();
  if (n === 'id' || n === 'role' || n === 'tabindex' || n === 'autofocus' || n === 'name' || n === 'for') return false;
  if (n.startsWith('data-') || n.startsWith('aria-') || n.startsWith('on')) return false;
  return true;
}

function isSkipped(node: Node, mirrorRoot: Element): boolean {
  if (node === mirrorRoot) return true;
  if (node.nodeType === 1) return SKIP_TAGS.has((node as Element).tagName.toUpperCase());
  return node.nodeType !== 3; // keep elements and text only
}

/** The tag the mirror uses for a source element. */
function mirrorTag(el: Element): string {
  const t = el.tagName.toUpperCase();
  return DRAWN_TAGS.has(t) ? 'CANVAS' : t;
}

function sameKind(dst: Node, src: Node): boolean {
  if (dst.nodeType !== src.nodeType) return false;
  if (src.nodeType === 3) return true;
  const d = dst as Element;
  const s = src as Element;
  if (d.namespaceURI !== s.namespaceURI) return false;
  if (d.tagName.toUpperCase() !== mirrorTag(s)) return false;
  if (s.tagName.toUpperCase() === 'IFRAME') {
    return d.getAttribute('src') === s.getAttribute('src') && d.getAttribute('srcdoc') === s.getAttribute('srcdoc');
  }
  // A drawn element and a copied <canvas> must stay paired with the same kind.
  return true;
}

function syncAttributes(dst: Element, src: Element): void {
  const drawn = DRAWN_TAGS.has(src.tagName.toUpperCase());
  const wanted = new Map<string, string>();
  for (const a of Array.from(src.attributes)) {
    if (!keepMirrorAttribute(a.name)) continue;
    // A drawn copy keeps only its look; its pixels come from the draw loop.
    if (drawn && a.name !== 'class' && a.name !== 'style') continue;
    wanted.set(a.name, a.value);
  }
  for (const a of Array.from(dst.attributes)) {
    if (!wanted.has(a.name)) dst.removeAttribute(a.name);
  }
  wanted.forEach((v, k) => {
    if (dst.getAttribute(k) !== v) dst.setAttribute(k, v);
  });
}

export type DrawnPairs = Map<HTMLCanvasElement, HTMLVideoElement | HTMLCanvasElement>;

function create(doc: Document, src: Node): Node {
  if (src.nodeType === 3) return doc.createTextNode(src.nodeValue ?? '');
  const s = src as Element;
  const tag = mirrorTag(s);
  return s.namespaceURI && s.namespaceURI !== 'http://www.w3.org/1999/xhtml'
    ? doc.createElementNS(s.namespaceURI, s.tagName)
    : doc.createElement(tag);
}

function patch(dst: Node, src: Node, mirrorRoot: Element, pairs: DrawnPairs): void {
  if (src.nodeType === 3) {
    if (dst.nodeValue !== src.nodeValue) dst.nodeValue = src.nodeValue;
    return;
  }
  const s = src as Element;
  const d = dst as Element;
  syncAttributes(d, s);
  const tag = s.tagName.toUpperCase();
  if (DRAWN_TAGS.has(tag)) {
    pairs.set(d as HTMLCanvasElement, s as HTMLVideoElement | HTMLCanvasElement);
    return;
  }
  if (tag === 'IFRAME') return; // its document is its own (see the header)
  morphChildren(d, Array.from(s.childNodes), mirrorRoot, pairs);
}

/**
 * Make `dst`'s children a copy of `src` (skipping scripts, styles, comments
 * and the mirror itself), reusing every node of the same kind in place.
 */
export function morphChildren(dst: Element, src: Node[], mirrorRoot: Element, pairs: DrawnPairs): void {
  const doc = dst.ownerDocument;
  const sources = src.filter((n) => !isSkipped(n, mirrorRoot));
  let i = 0;
  for (; i < sources.length; i++) {
    const s = sources[i];
    const existing = dst.childNodes[i] as Node | undefined;
    if (existing && sameKind(existing, s)) {
      patch(existing, s, mirrorRoot, pairs);
      continue;
    }
    const fresh = create(doc, s);
    patch(fresh, s, mirrorRoot, pairs);
    if (existing) dst.replaceChild(fresh, existing);
    else dst.appendChild(fresh);
  }
  while (dst.childNodes.length > i) dst.removeChild(dst.lastChild as Node);
}

/** Draw every paired source into its mirror canvas once. Never throws. */
export function drawPairs(pairs: DrawnPairs, win: { getComputedStyle: (el: Element) => CSSStyleDeclaration }): number {
  let drawn = 0;
  pairs.forEach((src, canvas) => {
    try {
      if (!src.isConnected || !canvas.isConnected) return;
      const w = Math.round(src.clientWidth);
      const h = Math.round(src.clientHeight);
      if (!(w > 0) || !(h > 0)) return;
      if (canvas.width !== w) canvas.width = w;
      if (canvas.height !== h) canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.clearRect(0, 0, w, h);
      if (src.tagName.toUpperCase() === 'VIDEO') {
        const v = src as HTMLVideoElement;
        if (v.readyState < 2 || !(v.videoWidth > 0)) return;
        const r = objectFitRect(win.getComputedStyle(v).objectFit, v.videoWidth, v.videoHeight, w, h);
        ctx.drawImage(v, r.dx, r.dy, r.dw, r.dh);
      } else {
        const c = src as HTMLCanvasElement;
        if (!(c.width > 0) || !(c.height > 0)) return;
        ctx.drawImage(c, 0, 0, w, h);
      }
      drawn++;
    } catch {
      /* a frame we could not draw is a black frame in the mirror, never a crash */
    }
  });
  return drawn;
}

export interface FoldMirror {
  root: HTMLElement;
  /** Re-copy now (tests; the observer calls it for the page). */
  sync(): void;
  /** Resize to a new face. */
  resize(faceW: number, faceH: number): void;
  stop(): void;
  readonly pairs: DrawnPairs;
}

/**
 * Start the bottom face. `faceW × faceH` is ONE face (the pinned canvas).
 * Returns null when there is no <body> yet.
 */
export function startFoldMirror(doc: Document, faceW: number, faceH: number): FoldMirror | null {
  const body = doc.body;
  const win = doc.defaultView;
  if (!body || !win) return null;
  const root = doc.createElement('div');
  root.setAttribute(FOLD_MIRROR_ATTR, '');
  root.setAttribute('aria-hidden', 'true');
  const applyBox = (w: number, h: number) => {
    const st = mirrorFaceStyle(w, h);
    for (const k of Object.keys(st)) (root.style as unknown as Record<string, string>)[k] = st[k];
  };
  applyBox(faceW, faceH);
  body.appendChild(root);

  let pairs: DrawnPairs = new Map();
  let stopped = false;
  let syncQueued = false;
  let lastSyncAt = -Infinity;
  let rafId: number | null = null;
  let timerId: number | null = null;
  const now = () => (win.performance ? win.performance.now() : Date.now());
  const raf = (cb: () => void): number =>
    typeof win.requestAnimationFrame === 'function' ? win.requestAnimationFrame(cb) : (win.setTimeout(cb, 16) as unknown as number);
  const caf = (id: number) => {
    if (typeof win.cancelAnimationFrame === 'function') win.cancelAnimationFrame(id);
    else win.clearTimeout(id);
  };

  const sync = () => {
    if (stopped) return;
    const next: DrawnPairs = new Map();
    morphChildren(root, Array.from(body.childNodes), root, next);
    pairs = next;
    lastSyncAt = now();
    ensureDrawLoop();
  };

  const drawLoop = () => {
    rafId = null;
    if (stopped || pairs.size === 0) return;
    drawPairs(pairs, win);
    rafId = raf(drawLoop);
  };
  const ensureDrawLoop = () => {
    if (!stopped && pairs.size > 0 && rafId === null) rafId = raf(drawLoop);
  };

  const scheduleSync = () => {
    if (stopped || syncQueued) return;
    syncQueued = true;
    const wait = Math.max(0, SYNC_MIN_INTERVAL_MS - (now() - lastSyncAt));
    timerId = win.setTimeout(() => {
      timerId = null;
      raf(() => {
        syncQueued = false;
        sync();
      });
    }, wait);
  };

  const observer = new win.MutationObserver((records) => {
    for (const r of records) {
      if (r.target === root || root.contains(r.target)) continue;
      scheduleSync();
      return;
    }
  });
  observer.observe(body, { subtree: true, childList: true, attributes: true, characterData: true });
  sync();

  return {
    root,
    get pairs() { return pairs; },
    sync,
    resize: (w, h) => applyBox(w, h),
    stop: () => {
      stopped = true;
      observer.disconnect();
      if (rafId !== null) caf(rafId);
      if (timerId !== null) win.clearTimeout(timerId);
      if (root.parentNode) root.parentNode.removeChild(root);
    },
  };
}
