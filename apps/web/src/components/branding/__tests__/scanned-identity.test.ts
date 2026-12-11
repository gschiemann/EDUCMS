import { adoptedIdentityValue, scannedIdentityValue } from '../BrandingWizard';

jest.mock('dompurify', () => ({ sanitize: (s: string) => s }));

describe('a scan rebrands the name and tagline', () => {
  it('replaces the old brand name with the scanned one', () => {
    expect(scannedIdentityValue('Herbalife', 'Kodak Alaris', false)).toBe('Kodak Alaris');
  });
  it('keeps what the operator typed since opening the editor', () => {
    expect(scannedIdentityValue('Acme Stores', 'Starbucks', true)).toBe('Acme Stores');
  });
  it('leaves the field alone when the scan found nothing', () => {
    expect(scannedIdentityValue('Herbalife', null, false)).toBe('Herbalife');
    expect(scannedIdentityValue('Herbalife', '   ', false)).toBe('Herbalife');
  });
});

describe('an operator can choose no name and no tagline', () => {
  it('clearing the box after a scan saves empty (never the scanned value)', () => {
    // The scan filled the field...
    const afterScan = scannedIdentityValue('', 'Kodak Alaris', false);
    expect(afterScan).toBe('Kodak Alaris');
    // ...the operator cleared it (typing counts, clearing included)...
    const cleared = '';
    // ...and the adopt payload / preview carry the empty value.
    expect(adoptedIdentityValue(cleared)).toBe('');
  });
  it('a later scan keeps a field the operator cleared', () => {
    expect(scannedIdentityValue('', 'Kodak Alaris', true)).toBe('');
  });
  it('trims what is saved', () => {
    expect(adoptedIdentityValue('  Kodak  ')).toBe('Kodak');
    expect(adoptedIdentityValue('   ')).toBe('');
  });
});
