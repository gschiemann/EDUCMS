import { beginInlineTextEdit } from '../inline-text-edit';

function field(text = 'Original wording') {
  const node = document.createElement('span'); node.textContent = text;
  node.style.outline = '1px solid red'; document.body.append(node); return node;
}
afterEach(() => { document.body.replaceChildren(); });
it('shares native Enter/blur commit behavior without changing the authored styling', () => {
  const node = field(); const commit = jest.fn(); const outline = node.style.outline;
  beginInlineTextEdit(node, commit); node.textContent = 'New wording';
  node.dispatchEvent(new KeyboardEvent('keydown', {key:'Enter',bubbles:true}));
  node.dispatchEvent(new Event('blur'));
  expect(commit).toHaveBeenCalledTimes(1); expect(commit).toHaveBeenCalledWith('New wording');
  expect(node.hasAttribute('contenteditable')).toBe(false); expect(node.style.outline).toBe(outline);
});
it('cancels with Escape and does not commit while an IME composition is active', () => {
  const node = field(); const commit = jest.fn(); beginInlineTextEdit(node, commit);
  node.textContent = 'Draft'; node.dispatchEvent(new KeyboardEvent('keydown', {key:'Enter',isComposing:true}));
  expect(commit).not.toHaveBeenCalled(); node.dispatchEvent(new KeyboardEvent('keydown', {key:'Escape'}));
  expect(node.textContent).toBe('Original wording'); expect(commit).not.toHaveBeenCalled();
});
it('pastes plain text without creating HTML elements and bounds directory field length', () => {
  const node = field(); const commit = jest.fn(); beginInlineTextEdit(node, commit, 40);
  const paste = new Event('paste', {bubbles:true,cancelable:true});
  Object.defineProperty(paste,'clipboardData',{value:{getData:(type:string)=>type==='text/plain'?'<img src=x onerror=alert(1)>':'<b>HTML</b>'}});
  node.dispatchEvent(paste); expect(node.querySelector('img,b')).toBeNull();
  node.dispatchEvent(new KeyboardEvent('keydown', {key:'Enter'}));
  expect(commit).toHaveBeenCalledWith('<img src=x onerror=alert(1)>');
});

// Owner-reported bug B03 (2026-12-12): Ctrl/Cmd+S with the caret still in the
// field sent no save and kept the old text — the editor swallowed the chord.
describe('Ctrl/Cmd+S while typing', () => {
  it('commits the in-progress text, then lets the save chord reach the builder once', () => {
    const node = field(); const order: string[] = [];
    const commit = jest.fn((v: string) => order.push(`commit:${v}`));
    const onWindowKey = jest.fn((e: KeyboardEvent) => { if (e.ctrlKey && e.key === 's') order.push('save'); });
    window.addEventListener('keydown', onWindowKey);
    try {
      beginInlineTextEdit(node, commit); node.textContent = 'Gates open at seven';
      node.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true, cancelable: true }));
      node.dispatchEvent(new Event('blur'));
      expect(order).toEqual(['commit:Gates open at seven', 'save']);
      expect(commit).toHaveBeenCalledTimes(1);
      expect(node.hasAttribute('contenteditable')).toBe(false);
    } finally { window.removeEventListener('keydown', onWindowKey); }
  });
  it('works with Cmd+S on a Mac too', () => {
    const node = field(); const commit = jest.fn(); const onWindowKey = jest.fn();
    window.addEventListener('keydown', onWindowKey);
    try {
      beginInlineTextEdit(node, commit); node.textContent = 'Mac wording';
      node.dispatchEvent(new KeyboardEvent('keydown', { key: 's', metaKey: true, bubbles: true, cancelable: true }));
      expect(commit).toHaveBeenCalledWith('Mac wording'); expect(onWindowKey).toHaveBeenCalledTimes(1);
    } finally { window.removeEventListener('keydown', onWindowKey); }
  });
  it('never commits mid-composition: the save waits for compositionend, then runs once', () => {
    const node = field(); const order: string[] = [];
    const commit = jest.fn((v: string) => order.push(`commit:${v}`));
    const onWindowKey = jest.fn((e: KeyboardEvent) => { if (e.ctrlKey && e.key === 's') order.push('save'); });
    window.addEventListener('keydown', onWindowKey);
    try {
      beginInlineTextEdit(node, commit); node.textContent = '七時';
      const chord = new KeyboardEvent('keydown', { key: 's', ctrlKey: true, isComposing: true, bubbles: true, cancelable: true });
      node.dispatchEvent(chord);
      expect(chord.defaultPrevented).toBe(true); // no browser "Save page" dialog
      expect(order).toEqual([]);
      expect(node.getAttribute('contenteditable')).toBe('true');
      node.textContent = '七時に開門';
      node.dispatchEvent(new Event('compositionend'));
      expect(order).toEqual(['commit:七時に開門', 'save']);
      expect(onWindowKey).toHaveBeenCalledTimes(1);
    } finally { window.removeEventListener('keydown', onWindowKey); }
  });
  it('other keys still stay inside the field (no builder shortcut runs while typing)', () => {
    const node = field(); const onWindowKey = jest.fn();
    window.addEventListener('keydown', onWindowKey);
    try {
      beginInlineTextEdit(node, jest.fn());
      node.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true }));
      node.dispatchEvent(new KeyboardEvent('keydown', { key: 'b', ctrlKey: true, bubbles: true }));
      expect(onWindowKey).not.toHaveBeenCalled();
    } finally { window.removeEventListener('keydown', onWindowKey); }
  });
});
