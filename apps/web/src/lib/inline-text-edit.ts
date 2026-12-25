import { editorChromePx } from '@/components/widgets/editor-chrome';

/** Optional observers of one edit (the builder uses them to count text being
 *  typed as unsaved work). All are called synchronously. */
export interface InlineTextEditHooks {
  /** Once, as the edit starts: commits the text as it stands now (the same
   *  as Enter), for a save that must not leave typed text behind. */
  onStart?: (commitNow: () => void) => void;
  /** After every keystroke / paste that changes the text, with the text. */
  onInput?: (text: string) => void;
  /** As the edit ends; `committed` = onCommit ran with a changed value. */
  onFinish?: (committed: boolean) => void;
}

/** Shared canvas typing behavior for native widgets and sandboxed directory fields. */
export function beginInlineTextEdit(target: HTMLElement, onCommit: (value: string) => void, maxLength = Infinity, hooks?: InlineTextEditHooks) {
  if (target.isContentEditable) return;
  const doc = target.ownerDocument;
  const original = target.innerText ?? target.textContent ?? '';
  const properties = ['outline', 'outline-offset', 'background', 'border-radius', 'cursor', 'user-select', '-webkit-user-select', 'caret-color'];
  const before = properties.map(key => [key, target.style.getPropertyValue(key), target.style.getPropertyPriority(key)]);
  const pause = target.closest<HTMLElement>('[data-inline-edit-pause]');
  const paused = pause?.style.animationPlayState ?? '';
  let finished = false;
  target.setAttribute('contenteditable', 'true');
  // UI pixels: inside a builder zone the widget body is drawn through the
  // canvas transform (editor-chrome.ts); anywhere else these are plain px.
  target.style.outline = `${editorChromePx(2)} solid #6366f1`;
  target.style.outlineOffset = editorChromePx(2);
  target.style.background = 'rgba(99,102,241,0.08)';
  target.style.borderRadius = editorChromePx(3);
  target.style.cursor = 'text';
  target.style.userSelect = 'text';
  target.style.setProperty('-webkit-user-select', 'text');
  target.style.caretColor = 'auto';
  if (pause) pause.style.animationPlayState = 'paused';
  function finish(commit: boolean) {
    if (finished) return;
    finished = true;
    target.removeEventListener('blur', blur);
    target.removeEventListener('keydown', key);
    target.removeEventListener('paste', paste);
    target.removeEventListener('drop', drop);
    target.removeEventListener('compositionend', compositionEnd);
    target.removeEventListener('input', input);
    const value = (target.innerText ?? target.textContent ?? '').replace(/\u00a0/g, ' ').slice(0, maxLength);
    target.removeAttribute('contenteditable');
    before.forEach(([name, value, priority]) => value ? target.style.setProperty(name, value, priority) : target.style.removeProperty(name));
    if (pause) pause.style.animationPlayState = paused;
    // Flatten pasted content into text nodes; never carry markup into saved content.
    target.textContent = commit ? value : original;
    const committed = commit && value !== original;
    if (committed) onCommit(value);
    hooks?.onFinish?.(committed);
  }
  function currentText() { return (target.innerText ?? target.textContent ?? '').replace(/\u00a0/g, ' ').slice(0, maxLength); }
  function input() { if (!finished) hooks?.onInput?.(currentText()); }
  // A Ctrl/Cmd+S pressed while an IME composition is still open: the save
  // waits for compositionend so a half-composed word is never committed.
  let saveAfterComposition: KeyboardEvent | null = null;
  function blur() { finish(true); }
  function isSaveChord(event: KeyboardEvent) {
    return (event.ctrlKey || event.metaKey) && !event.altKey && (event.key === 's' || event.key === 'S');
  }
  function key(event: KeyboardEvent) {
    // Owner-reported bug (2026-12-12): Ctrl/Cmd+S with the caret still in the
    // field did nothing — this handler swallowed every key, so the builder's
    // window-level save never ran and the typed text was never committed.
    // Commit the in-progress text FIRST, then let the same key event bubble
    // on to the builder, which saves once from the now-current store.
    if (isSaveChord(event)) {
      if (event.isComposing) {
        event.preventDefault(); event.stopPropagation();
        saveAfterComposition = event;
        return;
      }
      finish(true);
      return;
    }
    event.stopPropagation();
    if (event.isComposing) return;
    if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); finish(true); }
    else if (event.key === 'Escape') { event.preventDefault(); finish(false); }
  }
  function insert(text: string) {
    const selection = doc.defaultView?.getSelection();
    if (!selection?.rangeCount) return;
    const range = selection.getRangeAt(0);
    if (!target.contains(range.commonAncestorContainer)) return;
    range.deleteContents();
    const node = doc.createTextNode(text.slice(0, maxLength));
    range.insertNode(node); range.setStartAfter(node); range.collapse(true);
    selection.removeAllRanges(); selection.addRange(range);
  }
  function paste(event: ClipboardEvent) { event.preventDefault(); insert(event.clipboardData?.getData('text/plain') || ''); input(); }
  function drop(event: DragEvent) { event.preventDefault(); }
  function compositionEnd() {
    const pending = saveAfterComposition;
    if (!pending) return;
    saveAfterComposition = null;
    finish(true);
    // Hand the deferred save to the builder exactly as if it were pressed now.
    target.dispatchEvent(new KeyboardEvent('keydown', {
      key: pending.key, code: pending.code, ctrlKey: pending.ctrlKey, metaKey: pending.metaKey,
      shiftKey: pending.shiftKey, bubbles: true, cancelable: true,
    }));
  }
  target.addEventListener('blur', blur);
  target.addEventListener('compositionend', compositionEnd);
  target.addEventListener('keydown', key);
  target.addEventListener('paste', paste);
  target.addEventListener('drop', drop);
  target.addEventListener('input', input);
  hooks?.onStart?.(() => finish(true));
  target.focus();
  const range = doc.createRange(); range.selectNodeContents(target);
  const selection = doc.defaultView?.getSelection();
  selection?.removeAllRanges(); selection?.addRange(range);
  return () => finish(false);
}
