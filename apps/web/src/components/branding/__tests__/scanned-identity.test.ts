import { scannedIdentityValue } from '../BrandingWizard';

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
