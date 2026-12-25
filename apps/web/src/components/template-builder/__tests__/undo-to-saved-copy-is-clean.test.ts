/**
 * The unsaved flag is true exactly when the canvas differs from the saved copy
 * (2026-12-15, defect found in review; `apps/web/CLAUDE.md` editor invariant 9).
 *
 * Edit · Undo used to leave the design "unsaved", so Save sent the same design
 * again and advanced the revision — and after a version restore the API kept a
 * second copy of that version and pushed the oldest out. The comparison is
 * made on exactly what a save sends (`save-request.ts` `savedCopyKey`), so a
 * setting stored outside zones and meta (touch mode, the idle return) counts.
 */
import { useBuilderStore } from '../useBuilderStore';
import { savedCopyKey } from '../save-request';
import type { Zone } from '../types';

const zone = (text: string): Zone => ({
  id: 'z1', name: 'Text', widgetType: 'TEXT', x: 10, y: 10, width: 30, height: 10, zIndex: 0, sortOrder: 0,
  defaultConfig: { text },
} as unknown as Zone);

const meta = { name: 'Lobby', description: '', screenWidth: 1920, screenHeight: 1080, bgColor: '', bgGradient: '', bgImage: '' };

function open() {
  useBuilderStore.getState().init({ id: 'tpl-1', isSystem: false, zones: [zone('Welcome')], meta, updatedAt: '2026-12-15T10:00:00.000Z' });
}
const s = () => useBuilderStore.getState();
const editText = (text: string) => s().updateZone('z1', { defaultConfig: { text } }, true);

describe('Undo or Redo that lands on the saved copy is "nothing unsaved"', () => {
  beforeEach(open);

  it('edit · Undo is clean; Redo is unsaved again; an edit after the Undo is unsaved', () => {
    editText('Hello');
    expect(s().isDirty).toBe(true);
    s().undo();
    expect(s().isDirty).toBe(false);
    s().redo();
    expect(s().isDirty).toBe(true);
    s().undo();
    expect(s().isDirty).toBe(false);
    editText('Again');
    expect(s().isDirty).toBe(true);
  });

  it('two edits · one Undo is still unsaved (the canvas is not the saved copy)', () => {
    editText('One');
    editText('Two');
    s().undo();
    expect(s().isDirty).toBe(true);
    s().undo();
    expect(s().isDirty).toBe(false);
  });

  it('a setting stored outside zones and meta counts: touch on · edit · Undo the edit is still unsaved', () => {
    s().setTouchEnabled(true);
    editText('Hello');
    s().undo();
    expect(s().isTouchEnabled).toBe(true);
    expect(s().isDirty).toBe(true);
    s().undo();
    expect(s().isDirty).toBe(false);
  });

  it('a clean Undo still advances the edit revision (a save in flight never takes it for what it sent)', () => {
    editText('Hello');
    const rev = s().editRev;
    s().undo();
    expect(s().editRev).toBeGreaterThan(rev);
  });

  it('after a save answers, Undo back to the copy opened is unsaved (the server holds the saved edit)', () => {
    editText('Saved edit');
    s().markClean(s().editRev);
    s().setServerUpdatedAt('2026-12-15T10:05:00.000Z');
    s().noteSavedCopy(savedCopyKey(s()), s().serverUpdatedAt);
    s().undo();
    expect(s().isDirty).toBe(true);
    s().redo();
    expect(s().isDirty).toBe(false);
  });

  it('a save that answers after an Undo moved the canvas off what it sent marks the design unsaved again', () => {
    editText('Sent');
    const sent = savedCopyKey(s());
    s().undo(); // back to the opened copy while the save is out: clean by the old saved copy
    expect(s().isDirty).toBe(false);
    s().noteSavedCopy(sent, '2026-12-15T10:05:00.000Z');
    expect(s().isDirty).toBe(true);
  });

  it('a clean document replacement (a restore) is the saved copy: edit · Undo after it is clean', () => {
    s().replaceDocument({ zones: [zone('Version 3')], meta }, { clean: true, serverUpdatedAt: '2026-12-15T10:10:00.000Z' });
    editText('Edit');
    s().undo();
    expect(s().zones[0].defaultConfig).toEqual({ text: 'Version 3' });
    expect(s().isDirty).toBe(false);
  });
});
