/**
 * Guards for the builder's window-level keyboard shortcuts (BuilderShell).
 *
 * Owner-reported bug (2026-12-12): pressing Delete or Backspace while the
 * template was in Preview removed design elements — the shortcut handler kept
 * running behind the fullscreen Preview and acted on the selection carried
 * into it. In Preview no shortcut may change the design.
 */

/**
 * True when the key press belongs to something the operator is typing into:
 * a form field, or any node inside a contenteditable region (inline text
 * editing on the canvas). `isContentEditable` covers real browsers; the
 * `closest` walk also covers a nested node and environments without it.
 */
export function isTypingTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el || typeof el !== 'object' || typeof (el as { tagName?: unknown }).tagName !== 'string') return false;
  if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') return true;
  if (el.isContentEditable) return true;
  const editable = typeof el.closest === 'function'
    ? el.closest('[contenteditable]:not([contenteditable="false"]), [role="textbox"]')
    : null;
  return !!editable;
}

/**
 * True when the design must not be edited from the keyboard: the store's
 * preview mode, or the fullscreen Preview modal is open.
 */
export function designEditingLocked(state: { previewMode: boolean; previewOpen: boolean }): boolean {
  return state.previewMode || state.previewOpen;
}

/*
 * Owner-reported bug (2026-12-12): Delete, Backspace, arrows, Ctrl+D / V / Z /
 * Y and the text-format shortcuts edited the design BEHIND an open dialog,
 * menu or popover (Keyboard shortcuts, Version history, a confirm, the
 * right-click menu…): the window-level handler only knew about Preview. The
 * rule is now general and read from the DOM, so every overlay — the builder's
 * own and app-level ones floating over it — is covered without registering:
 *
 *  - a key whose target (or the focused element) is inside ANY overlay never
 *    edits the design;
 *  - while a BLOCKING overlay is open anywhere, no design shortcut acts, even
 *    with focus left on the page body.
 *
 * Elements inside the design itself (`[data-builder-canvas-frame]`, where a
 * widget preview may render its own role="dialog") are never overlays.
 */

/** Anything that owns input while it is open. */
export const OVERLAY_SELECTOR = [
  '[role="dialog"]', '[role="alertdialog"]', '[aria-modal="true"]', 'dialog[open]',
  '[role="menu"]', '[role="listbox"]', '[data-builder-overlay]',
].join(', ');

/**
 * Overlays that lock design editing wherever focus is. Non-modal popovers that
 * stay open while the operator goes back to the canvas (the bottom bar's
 * View / Arrange / Text popovers: `data-builder-overlay="popover"`) and inline
 * review cards (`data-overlay-inline`) only lock keys pressed inside them.
 */
const BLOCKING_SELECTOR = [
  '[aria-modal="true"]', 'dialog[open]', '[role="alertdialog"]',
  '[role="menu"]:not([data-overlay-inline])', '[role="listbox"]:not([data-overlay-inline])',
  '[role="dialog"]:not([data-overlay-inline])', '[data-builder-overlay="modal"]',
].join(', ');

const DESIGN_SELECTOR = '[data-builder-canvas-frame]';

function asElement(target: EventTarget | null | undefined): Element | null {
  const el = target as Element | null | undefined;
  return el && typeof el === 'object' && typeof (el as { closest?: unknown }).closest === 'function' ? el : null;
}

function isLiveOverlay(el: Element): boolean {
  if (el.closest(DESIGN_SELECTOR)) return false;
  if (el.closest('[hidden], [inert]')) return false;
  return true;
}

/** The overlay `target` sits inside, if any. */
export function overlayContaining(target: EventTarget | null | undefined): Element | null {
  const el = asElement(target);
  if (!el) return null;
  const overlay = el.closest(OVERLAY_SELECTOR);
  return overlay && isLiveOverlay(overlay) ? overlay : null;
}

function liveOverlays(doc: Document, selector: string): Element[] {
  return Array.from(doc.querySelectorAll(selector)).filter(isLiveOverlay);
}

/** True while an overlay that locks design editing is open anywhere. */
export function blockingOverlayOpen(doc: Document | null = typeof document !== 'undefined' ? document : null): boolean {
  return !!doc && liveOverlays(doc, BLOCKING_SELECTOR).length > 0;
}

function stackLevel(el: Element): number {
  let node: Element | null = el;
  let level = 0;
  while (node) {
    const view = node.ownerDocument?.defaultView;
    const z = view ? Number.parseInt(view.getComputedStyle(node).zIndex, 10) : NaN;
    if (Number.isFinite(z)) level = Math.max(level, z);
    node = node.parentElement;
  }
  return level;
}

/**
 * The overlay a person sees on top: the highest stacking level, then the last
 * in document order (portals and later mounts paint above earlier ones).
 * Includes popovers — Escape belongs to whichever overlay is on top.
 */
export function topmostOverlay(doc: Document | null = typeof document !== 'undefined' ? document : null): Element | null {
  if (!doc) return null;
  const all = liveOverlays(doc, OVERLAY_SELECTOR);
  let best: Element | null = null;
  let bestLevel = -Infinity;
  for (const el of all) {
    const level = stackLevel(el);
    if (level >= bestLevel) { best = el; bestLevel = level; }
  }
  return best;
}

/**
 * True when a design-editing shortcut must not act because of an overlay:
 * the key was pressed inside one (or focus is inside one), or a blocking
 * overlay is open.
 */
export function overlayLocksDesignEditing(event: { target: EventTarget | null }, doc: Document | null = typeof document !== 'undefined' ? document : null): boolean {
  if (overlayContaining(event.target)) return true;
  if (doc && overlayContaining(doc.activeElement)) return true;
  return blockingOverlayOpen(doc);
}
