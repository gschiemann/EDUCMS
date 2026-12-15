/**
 * The App Library's Google Sheets app: an ordinary share link becomes the
 * sheet's display form (no publishing needed for a link-shared sheet, and the
 * tab is kept); a published link stays published.
 */
import { toGoogleSheetsEmbedUrl } from '../url-transforms';
import { APP_REGISTRY } from '../app-registry';

const ID = '1FakeSheetId-for_tests0000';

describe('toGoogleSheetsEmbedUrl', () => {
  it('an unpublished share link → /preview', () => {
    expect(toGoogleSheetsEmbedUrl(`https://docs.google.com/spreadsheets/d/${ID}/edit?usp=sharing`))
      .toBe(`https://docs.google.com/spreadsheets/d/${ID}/preview`);
  });
  it('keeps the tab (gid from the hash or the query)', () => {
    expect(toGoogleSheetsEmbedUrl(`https://docs.google.com/spreadsheets/d/${ID}/edit#gid=42`))
      .toBe(`https://docs.google.com/spreadsheets/d/${ID}/preview?gid=42`);
    expect(toGoogleSheetsEmbedUrl(`https://docs.google.com/spreadsheets/d/${ID}/edit?gid=3`))
      .toBe(`https://docs.google.com/spreadsheets/d/${ID}/preview?gid=3`);
  });
  it('a published link stays published', () => {
    for (const u of [
      'https://docs.google.com/spreadsheets/d/e/2PACX-1vQabc/pubhtml',
      'https://docs.google.com/spreadsheets/d/e/2PACX-1vQabc/pubhtml?gid=0&single=true&widget=true&headers=false',
      'https://docs.google.com/spreadsheets/d/e/2PACX-1vQabc/pub?output=html',
      `https://docs.google.com/spreadsheets/d/${ID}/pubhtml`,
    ]) expect(toGoogleSheetsEmbedUrl(u)).toBe(u);
  });
  it('trims, and passes anything unrecognised through', () => {
    expect(toGoogleSheetsEmbedUrl(`  https://docs.google.com/spreadsheets/d/${ID}/edit  `))
      .toBe(`https://docs.google.com/spreadsheets/d/${ID}/preview`);
    expect(toGoogleSheetsEmbedUrl('')).toBe('');
    expect(toGoogleSheetsEmbedUrl('https://example.com/x')).toBe('https://example.com/x');
    expect(toGoogleSheetsEmbedUrl(`https://docs.google.com.evil.example/spreadsheets/d/${ID}/edit`))
      .toBe(`https://docs.google.com.evil.example/spreadsheets/d/${ID}/edit`);
  });
});

describe('the Google Sheets app', () => {
  const app = APP_REGISTRY.find((a) => a.id === 'google-sheets')!;
  it('builds a WEBPAGE zone on the display form', () => {
    const built = app.build({ url: `https://docs.google.com/spreadsheets/d/${ID}/edit#gid=9` });
    expect(built.widgetType).toBe('WEBPAGE');
    expect((built.defaultConfig as { url: string }).url).toBe(`https://docs.google.com/spreadsheets/d/${ID}/preview?gid=9`);
  });
  it('still recognises what it builds', () => {
    const built = app.build({ url: `https://docs.google.com/spreadsheets/d/${ID}/edit` });
    expect(app.expects!.recognises!(built)).toBe(true);
  });
});
