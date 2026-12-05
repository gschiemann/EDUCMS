import { isLedFolded, ledFoldManifestField, isValidLedFoldInput } from './screen-fold';

describe('screen-fold — the folded LED poster flag', () => {
  it('reads FOLDED only from an object config', () => {
    expect(isLedFolded({ ledFold: 'FOLDED' })).toBe(true);
    expect(isLedFolded({ ledFold: 'folded' })).toBe(false);
    expect(isLedFolded({})).toBe(false);
    expect(isLedFolded(null)).toBe(false);
    expect(isLedFolded(['FOLDED'])).toBe(false);
    expect(isLedFolded('FOLDED')).toBe(false);
  });

  it('puts the field on the manifest only when folded (no ETag change for any other screen)', () => {
    expect(ledFoldManifestField({ ledFold: 'FOLDED', wiring: {} })).toEqual({ ledFold: 'FOLDED' });
    expect(ledFoldManifestField({ wiring: {} })).toEqual({});
    expect(ledFoldManifestField(null)).toEqual({});
  });

  it('accepts only FOLDED or null as input', () => {
    expect(isValidLedFoldInput('FOLDED')).toBe(true);
    expect(isValidLedFoldInput(null)).toBe(true);
    expect(isValidLedFoldInput('UNFOLDED')).toBe(false);
    expect(isValidLedFoldInput(true)).toBe(false);
  });
});
