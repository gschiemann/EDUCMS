import { ledCornerChipStyle, ledCornerChipBox } from '../ledCornerChip';
import { elementOnLitGlass, restoreCodeAckDue } from '../restoreCodeAck';

const chip = { edge: 'top' as const, maxWidthPx: 384, gutterPx: 24 };

describe('ledCornerChipStyle — the repair chip lands on the LIT area', () => {
  it('never carries four sides (no `inset` serialization) and never a right/bottom offset of the window', () => {
    for (const edge of ['top', 'bottom'] as const) {
      const st = ledCornerChipStyle({ ...chip, edge }) as Record<string, string>;
      const sides = ['top', 'right', 'bottom', 'left'].filter((k) => k in st);
      expect(sides.length).toBeLessThanOrEqual(2);
      expect(st).not.toHaveProperty('right');
      expect(st).not.toHaveProperty('bottom');
      expect(st.left).toContain('var(--led-w, 100vw)');
      expect(st.width).toContain('var(--led-w, 100vw)');
    }
  });

  it('the bottom chip hangs from the lit area’s bottom (`--led-h`), lifted by its own height', () => {
    const st = ledCornerChipStyle({ ...chip, edge: 'bottom' }) as Record<string, string>;
    expect(st.top).toContain('var(--led-h, 100vh)');
    expect(st.transform).toBe('translateY(-100%)');
  });

  it('on a 320 px poster inside a 1920 frame buffer the chip fits the strip', () => {
    const box = ledCornerChipBox(chip, 320);
    expect(box.left).toBeGreaterThanOrEqual(0);
    expect(box.right).toBeLessThanOrEqual(320);
    expect(box.width).toBe(272);
  });

  it('on a 1920 LCD it sits where it always did: 24 px in from the right, 384 wide', () => {
    expect(ledCornerChipBox(chip, 1920)).toEqual({ left: 1920 - 24 - 384, right: 1920 - 24, width: 384 });
  });
});

describe('restoreCodeAckDue — acknowledge by value, only what is on the glass', () => {
  const base = { value: 1765445400000, requested: true, alertUp: false, codeOnGlass: true, lastReported: null };
  it('reports the value once the code is on the lit glass', () => {
    expect(restoreCodeAckDue(base)).toBe(base.value);
  });
  it('never while an alert is up (the chip does not paint over an alert)', () => {
    expect(restoreCodeAckDue({ ...base, alertUp: true })).toBeNull();
  });
  it('never when the code is not actually on the glass, or the request is not open', () => {
    expect(restoreCodeAckDue({ ...base, codeOnGlass: false })).toBeNull();
    expect(restoreCodeAckDue({ ...base, requested: false })).toBeNull();
    expect(restoreCodeAckDue({ ...base, value: null })).toBeNull();
  });
  it('once per value; a new request is a new value', () => {
    expect(restoreCodeAckDue({ ...base, lastReported: base.value })).toBeNull();
    expect(restoreCodeAckDue({ ...base, lastReported: base.value - 1 })).toBe(base.value);
  });
  it('elementOnLitGlass: off the strip (the old right-anchored chip at x≈1500) is NOT on the glass', () => {
    const rect = (left: number, width: number) => ({ left, top: 24, right: left + width, bottom: 124, width, height: 100 });
    expect(elementOnLitGlass(rect(24, 272), 320, 1080)).toBe(true);
    expect(elementOnLitGlass(rect(1512, 384), 320, 1080)).toBe(false);
    expect(elementOnLitGlass(rect(24, 0), 320, 1080)).toBe(false);
    expect(elementOnLitGlass(null, 320, 1080)).toBe(false);
  });
});
