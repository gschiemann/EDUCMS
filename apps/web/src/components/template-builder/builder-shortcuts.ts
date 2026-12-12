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
