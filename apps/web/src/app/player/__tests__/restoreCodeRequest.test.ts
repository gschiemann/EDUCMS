/**
 * "Show code on screen" (2026-12-04): a screen with no remote, or the second
 * side of a double-sided unit, shows its restore code when an operator asks,
 * for a bounded time, acknowledged by value — and never over an alert.
 */
import {
  RESTORE_CODE_SHOW_MS,
  LS_RESTORE_CODE_SHOWN_ACK,
  NO_RESTORE_CODE_REQUEST,
  foldRestoreCodeRequest,
  restoreCodeRequestOpen,
  acknowledgeRestoreCodeRequest,
  shouldShowRequestedRestoreCode,
} from '../restoreCodeRequest';

function memoryStore() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => (m.has(k) ? m.get(k)! : null), setItem: (k: string, v: string) => void m.set(k, v), m };
}

describe('restoreCodeRequest', () => {
  it('no request in the manifest: nothing opens', () => {
    const s = memoryStore();
    const st = foldRestoreCodeRequest(NO_RESTORE_CODE_REQUEST, { restoreCodeShownAt: null }, 1000, () => s);
    expect(st).toBe(NO_RESTORE_CODE_REQUEST);
    expect(restoreCodeRequestOpen(st, 1000)).toBe(false);
  });

  it('a new value opens a window of RESTORE_CODE_SHOW_MS on the page’s own clock', () => {
    const s = memoryStore();
    const st = foldRestoreCodeRequest(NO_RESTORE_CODE_REQUEST, { restoreCodeShownAt: 1_700_000_000_000 }, 5000, () => s);
    expect(restoreCodeRequestOpen(st, 5000)).toBe(true);
    expect(restoreCodeRequestOpen(st, 5000 + RESTORE_CODE_SHOW_MS - 1)).toBe(true);
    expect(restoreCodeRequestOpen(st, 5000 + RESTORE_CODE_SHOW_MS)).toBe(false);
  });

  it('the same value on later polls keeps the window where it opened (value identity)', () => {
    const s = memoryStore();
    const a = foldRestoreCodeRequest(NO_RESTORE_CODE_REQUEST, { restoreCodeShownAt: 42 }, 5000, () => s);
    const b = foldRestoreCodeRequest(a, { restoreCodeShownAt: 42 }, 9000, () => s);
    expect(b).toBe(a);
    expect(b.openedAt).toBe(5000);
  });

  it('a value acknowledged before a reload does not show again; a newer request does', () => {
    const s = memoryStore();
    const a = foldRestoreCodeRequest(NO_RESTORE_CODE_REQUEST, { restoreCodeShownAt: 42 }, 0, () => s);
    acknowledgeRestoreCodeRequest(a, () => s);
    expect(s.m.get(LS_RESTORE_CODE_SHOWN_ACK)).toBe('42');
    const reloaded = foldRestoreCodeRequest(NO_RESTORE_CODE_REQUEST, { restoreCodeShownAt: 42 }, 10, () => s);
    expect(restoreCodeRequestOpen(reloaded, 10)).toBe(false);
    const asked = foldRestoreCodeRequest(reloaded, { restoreCodeShownAt: 43 }, 20, () => s);
    expect(restoreCodeRequestOpen(asked, 20)).toBe(true);
  });

  it('unreadable storage still shows the request (fails toward showing the operator chip)', () => {
    const throwing = () => { throw new Error('blocked'); };
    const st = foldRestoreCodeRequest(NO_RESTORE_CODE_REQUEST, { restoreCodeShownAt: 7 }, 0, throwing as any);
    expect(restoreCodeRequestOpen(st, 0)).toBe(true);
    expect(() => acknowledgeRestoreCodeRequest(st, throwing as any)).not.toThrow();
  });

  it('ignores a non-number value', () => {
    const s = memoryStore();
    for (const v of ['42', {}, NaN, undefined]) {
      expect(restoreCodeRequestOpen(foldRestoreCodeRequest(NO_RESTORE_CODE_REQUEST, { restoreCodeShownAt: v }, 0, () => s), 0)).toBe(false);
    }
  });

  describe('shouldShowRequestedRestoreCode', () => {
    const base = { repairRequired: true, restoreCode: 'ABC123', requestOpen: true, alertUp: false, preview: false };
    it('shows the code while the request is open', () => {
      expect(shouldShowRequestedRestoreCode(base)).toBe(true);
    });
    it('never while an alert is up', () => {
      expect(shouldShowRequestedRestoreCode({ ...base, alertUp: true })).toBe(false);
    });
    it('never without a code from the screen’s own register answer, or a repair state', () => {
      expect(shouldShowRequestedRestoreCode({ ...base, restoreCode: null })).toBe(false);
      expect(shouldShowRequestedRestoreCode({ ...base, repairRequired: false })).toBe(false);
    });
    it('never once the window closes, and never in an admin preview', () => {
      expect(shouldShowRequestedRestoreCode({ ...base, requestOpen: false })).toBe(false);
      expect(shouldShowRequestedRestoreCode({ ...base, preview: true })).toBe(false);
    });
  });
});
