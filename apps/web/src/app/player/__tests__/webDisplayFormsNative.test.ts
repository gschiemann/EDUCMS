/**
 * On an APK, a Google display form plays in the page's own fitted frame, so
 * the native website viewer must stay down for it — and only for it.
 */
import { nativeWebsiteTarget } from '../displayBlankSignal';
import { googleFitSource, setWebDisplayFormsEnabled } from '@/lib/web-content/display-url';

const base = {
  playing: true,
  playbackStopped: false,
  emergency: false,
  blanked: false,
  itemValid: true,
  apiRoot: 'https://api.example.test',
  inPage: (u: string) => googleFitSource(u) !== null,
};
const item = (fileUrl: string) => ({ asset: { mimeType: 'text/html', fileUrl } });
const SHEET = 'https://docs.google.com/spreadsheets/d/1AbCdEf-sample/edit?usp=sharing#gid=7';

describe('nativeWebsiteTarget with Google display forms', () => {
  afterEach(() => setWebDisplayFormsEnabled(true));

  it('a Google Sheets link does not go to the native viewer', () => {
    expect(nativeWebsiteTarget({ ...base, item: item(SHEET) })).toBeNull();
  });

  it('Docs, Drive and Slides links stay in the page too', () => {
    for (const u of [
      'https://docs.google.com/document/d/1AbCdEf-sample/edit',
      'https://drive.google.com/file/d/1AbCdEf-sample/view?usp=sharing',
      'https://docs.google.com/presentation/d/1AbCdEf-sample/edit#slide=id.p',
    ]) expect(nativeWebsiteTarget({ ...base, item: item(u) })).toBeNull();
  });

  it('any other site still goes to the native viewer, unchanged', () => {
    expect(nativeWebsiteTarget({ ...base, item: item('https://example.com/scoreboard') })).toBe('https://example.com/scoreboard');
    expect(nativeWebsiteTarget({ ...base, item: item('https://docs.google.com.evil.example/spreadsheets/d/x/edit') }))
      .toBe('https://docs.google.com.evil.example/spreadsheets/d/x/edit');
  });

  it('a published sheet keeps the native viewer (today\'s path)', () => {
    const pub = 'https://docs.google.com/spreadsheets/d/e/2PACX-1vQabc/pubhtml';
    expect(nativeWebsiteTarget({ ...base, item: item(pub) })).toBe(pub);
  });

  it('switched off: the Google link goes to the native viewer exactly as typed', () => {
    setWebDisplayFormsEnabled(false);
    expect(nativeWebsiteTarget({ ...base, item: item(SHEET) })).toBe(SHEET);
  });
});
