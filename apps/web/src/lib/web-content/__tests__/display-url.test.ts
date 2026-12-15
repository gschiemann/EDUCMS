/**
 * webDisplayUrl — the play-time display form of a typed web address.
 * Every rule, every lookalike, and identity for everything else.
 */
import {
  webDisplayUrl,
  isGoogleDisplayForm,
  googleFitSource,
  playDisplayUrl,
  setWebDisplayFormsEnabled,
  webDisplayFormsEnabled,
  fitFrameLayout,
  FIT_LAYOUT_MIN_WIDTH,
  SLIDES_DEFAULT_DELAY_MS,
} from '../display-url';

const ID = '1AbC-dEf_GhIjKlMnOp';

describe('webDisplayUrl — Google Sheets', () => {
  it.each([
    [`https://docs.google.com/spreadsheets/d/${ID}/edit?usp=sharing`, `https://docs.google.com/spreadsheets/d/${ID}/preview`],
    [`https://docs.google.com/spreadsheets/d/${ID}/edit`, `https://docs.google.com/spreadsheets/d/${ID}/preview`],
    [`https://docs.google.com/spreadsheets/d/${ID}`, `https://docs.google.com/spreadsheets/d/${ID}/preview`],
    [`https://docs.google.com/spreadsheets/d/${ID}/`, `https://docs.google.com/spreadsheets/d/${ID}/preview`],
    [`https://docs.google.com/spreadsheets/d/${ID}/htmlview`, `https://docs.google.com/spreadsheets/d/${ID}/preview`],
    [`https://docs.google.com/spreadsheets/d/${ID}/htmlview?rm=minimal`, `https://docs.google.com/spreadsheets/d/${ID}/preview`],
    [`https://docs.google.com/spreadsheets/d/${ID}/preview`, `https://docs.google.com/spreadsheets/d/${ID}/preview`],
    [`https://docs.google.com/spreadsheets/u/0/d/${ID}/edit`, `https://docs.google.com/spreadsheets/d/${ID}/preview`],
    [`https://docs.google.com/spreadsheets/u/12/d/${ID}/edit`, `https://docs.google.com/spreadsheets/d/${ID}/preview`],
    [`https://DOCS.GOOGLE.COM/spreadsheets/d/${ID}/edit`, `https://docs.google.com/spreadsheets/d/${ID}/preview`],
  ])('%s → %s', (input, out) => {
    expect(webDisplayUrl(input)).toBe(out);
  });

  it('keeps the tab: gid from the hash', () => {
    expect(webDisplayUrl(`https://docs.google.com/spreadsheets/d/${ID}/edit#gid=123456`))
      .toBe(`https://docs.google.com/spreadsheets/d/${ID}/preview?gid=123456`);
    expect(webDisplayUrl(`https://docs.google.com/spreadsheets/d/${ID}/edit?usp=sharing#gid=7&range=A1:B2`))
      .toBe(`https://docs.google.com/spreadsheets/d/${ID}/preview?gid=7`);
  });

  it('keeps the tab: gid from the query (wins over the hash)', () => {
    expect(webDisplayUrl(`https://docs.google.com/spreadsheets/d/${ID}/edit?gid=0`))
      .toBe(`https://docs.google.com/spreadsheets/d/${ID}/preview?gid=0`);
    expect(webDisplayUrl(`https://docs.google.com/spreadsheets/d/${ID}/edit?gid=5#gid=9`))
      .toBe(`https://docs.google.com/spreadsheets/d/${ID}/preview?gid=5`);
  });

  it('drops a gid that is not a number', () => {
    expect(webDisplayUrl(`https://docs.google.com/spreadsheets/d/${ID}/edit#gid=abc`))
      .toBe(`https://docs.google.com/spreadsheets/d/${ID}/preview`);
    expect(webDisplayUrl(`https://docs.google.com/spreadsheets/d/${ID}/edit?gid=1%26x%3D2`))
      .toBe(`https://docs.google.com/spreadsheets/d/${ID}/preview`);
  });

  it('leaves a published link as published', () => {
    for (const u of [
      'https://docs.google.com/spreadsheets/d/e/2PACX-1vQabc/pubhtml',
      'https://docs.google.com/spreadsheets/d/e/2PACX-1vQabc/pubhtml?gid=0&single=true',
      'https://docs.google.com/spreadsheets/d/e/2PACX-1vQabc/pub?output=html',
      `https://docs.google.com/spreadsheets/d/${ID}/pubhtml?widget=true&headers=false`,
      `https://docs.google.com/spreadsheets/d/${ID}/pub?output=html`,
    ]) expect(webDisplayUrl(u)).toBe(u);
  });
});

describe('webDisplayUrl — Docs, Drive, Slides', () => {
  it('Docs → /preview', () => {
    expect(webDisplayUrl(`https://docs.google.com/document/d/${ID}/edit?usp=sharing`)).toBe(`https://docs.google.com/document/d/${ID}/preview`);
    expect(webDisplayUrl(`https://docs.google.com/document/u/1/d/${ID}/edit#heading=h.x`)).toBe(`https://docs.google.com/document/d/${ID}/preview`);
    expect(webDisplayUrl(`https://docs.google.com/document/d/${ID}`)).toBe(`https://docs.google.com/document/d/${ID}/preview`);
  });
  it('a published Doc stays published', () => {
    const u = 'https://docs.google.com/document/d/e/2PACX-1vRabc/pub';
    expect(webDisplayUrl(u)).toBe(u);
    expect(webDisplayUrl(`https://docs.google.com/document/d/${ID}/pub`)).toBe(`https://docs.google.com/document/d/${ID}/pub`);
  });
  it('Drive file → /preview', () => {
    expect(webDisplayUrl(`https://drive.google.com/file/d/${ID}/view?usp=sharing`)).toBe(`https://drive.google.com/file/d/${ID}/preview`);
    expect(webDisplayUrl(`https://drive.google.com/file/u/0/d/${ID}/view`)).toBe(`https://drive.google.com/file/d/${ID}/preview`);
    expect(webDisplayUrl(`https://drive.google.com/file/d/${ID}`)).toBe(`https://drive.google.com/file/d/${ID}/preview`);
  });
  it('Drive folders and other Drive pages are untouched', () => {
    for (const u of [
      `https://drive.google.com/drive/folders/${ID}`,
      `https://drive.google.com/open?id=${ID}`,
      'https://drive.google.com/',
    ]) expect(webDisplayUrl(u)).toBe(u);
  });
  it('a /file path on docs.google.com is untouched (Drive host only)', () => {
    const u = `https://docs.google.com/file/d/${ID}/view`;
    expect(webDisplayUrl(u)).toBe(u);
  });
  it('Slides → self-advancing, looping /embed', () => {
    expect(webDisplayUrl(`https://docs.google.com/presentation/d/${ID}/edit#slide=id.p`))
      .toBe(`https://docs.google.com/presentation/d/${ID}/embed?start=true&loop=true&delayms=${SLIDES_DEFAULT_DELAY_MS}`);
    expect(webDisplayUrl(`https://docs.google.com/presentation/u/0/d/${ID}/preview`))
      .toBe(`https://docs.google.com/presentation/d/${ID}/embed?start=true&loop=true&delayms=${SLIDES_DEFAULT_DELAY_MS}`);
  });
  it('Slides keeps the operator\'s own slide time', () => {
    expect(webDisplayUrl(`https://docs.google.com/presentation/d/${ID}/embed?start=true&loop=true&delayms=5000`))
      .toBe(`https://docs.google.com/presentation/d/${ID}/embed?start=true&loop=true&delayms=5000`);
    expect(webDisplayUrl(`https://docs.google.com/presentation/d/${ID}/pub?start=false&loop=false&delayms=3000`))
      .toBe(`https://docs.google.com/presentation/d/${ID}/embed?start=true&loop=true&delayms=3000`);
  });
  it('Slides refuses a nonsense slide time', () => {
    for (const d of ['0', '-5', 'abc', '99999999999']) {
      expect(webDisplayUrl(`https://docs.google.com/presentation/d/${ID}/embed?delayms=${d}`))
        .toBe(`https://docs.google.com/presentation/d/${ID}/embed?start=true&loop=true&delayms=${SLIDES_DEFAULT_DELAY_MS}`);
    }
  });
  it('a published deck stays published', () => {
    const u = 'https://docs.google.com/presentation/d/e/2PACX-1vSabc/pub?start=true&loop=true&delayms=3000';
    expect(webDisplayUrl(u)).toBe(u);
  });
});

describe('webDisplayUrl — identity for everything else', () => {
  it.each([
    [`http://docs.google.com/spreadsheets/d/${ID}/edit`],
    [`https://docs.google.com.evil.example/spreadsheets/d/${ID}/edit`],
    [`https://evil.example/docs.google.com/spreadsheets/d/${ID}/edit`],
    [`https://evildocs.google.com/spreadsheets/d/${ID}/edit`],
    [`https://sheets.google.com/spreadsheets/d/${ID}/edit`],
    [`https://docs.google.com:8443/spreadsheets/d/${ID}/edit`],
    [`https://user:pw@docs.google.com/spreadsheets/d/${ID}/edit`],
    [`https://docs.google.com/forms/d/${ID}/viewform`],
    [`https://docs.google.com/spreadsheets/d/../edit`],
    [`https://docs.google.com/spreadsheets/x/${ID}/edit`],
    ['https://example.com/scoreboard'],
    ['https://www.icloud.com/numbers/0abc#Sheet'],
    ['/board/abc'],
    ['example.com'],
    [''],
    ['not a url at all'],
    ['javascript:alert(1)'],
  ])('%s is returned byte-identical', (u) => {
    expect(webDisplayUrl(u)).toBe(u);
  });
  it('non-strings come back unchanged', () => {
    expect(webDisplayUrl(undefined as unknown as string)).toBe(undefined);
    expect(webDisplayUrl(null as unknown as string)).toBe(null);
  });
});

describe('isGoogleDisplayForm / googleFitSource', () => {
  afterEach(() => setWebDisplayFormsEnabled(true));

  it('only the measured display forms are fitted in the page', () => {
    expect(isGoogleDisplayForm(`https://docs.google.com/spreadsheets/d/${ID}/preview`)).toBe(true);
    expect(isGoogleDisplayForm(`https://docs.google.com/spreadsheets/d/${ID}/preview?gid=3`)).toBe(true);
    expect(isGoogleDisplayForm(`https://docs.google.com/document/d/${ID}/preview`)).toBe(true);
    expect(isGoogleDisplayForm(`https://drive.google.com/file/d/${ID}/preview`)).toBe(true);
    expect(isGoogleDisplayForm(`https://docs.google.com/presentation/d/${ID}/embed?start=true`)).toBe(true);
    expect(isGoogleDisplayForm('https://docs.google.com/presentation/d/e/2PACX-1vSabc/embed?start=true')).toBe(true);
    // Not fitted (today's path): edit pages, published HTML, lookalikes.
    expect(isGoogleDisplayForm(`https://docs.google.com/spreadsheets/d/${ID}/edit`)).toBe(false);
    expect(isGoogleDisplayForm('https://docs.google.com/spreadsheets/d/e/2PACX-1vQabc/pubhtml')).toBe(false);
    expect(isGoogleDisplayForm(`http://docs.google.com/spreadsheets/d/${ID}/preview`)).toBe(false);
    expect(isGoogleDisplayForm(`https://docs.google.com.evil.example/spreadsheets/d/${ID}/preview`)).toBe(false);
    expect(isGoogleDisplayForm('https://example.com/preview')).toBe(false);
  });

  it('googleFitSource maps then decides', () => {
    expect(googleFitSource(`https://docs.google.com/spreadsheets/d/${ID}/edit#gid=7`))
      .toBe(`https://docs.google.com/spreadsheets/d/${ID}/preview?gid=7`);
    expect(googleFitSource('https://example.com/scoreboard')).toBeNull();
    expect(googleFitSource('')).toBeNull();
  });

  it('the kill switch restores today exactly: no mapping, no in-page fit', () => {
    const typed = `https://docs.google.com/spreadsheets/d/${ID}/edit#gid=7`;
    expect(webDisplayFormsEnabled()).toBe(true);
    setWebDisplayFormsEnabled(false);
    expect(webDisplayFormsEnabled()).toBe(false);
    expect(playDisplayUrl(typed)).toBe(typed);
    expect(googleFitSource(typed)).toBeNull();
    setWebDisplayFormsEnabled(true);
    expect(playDisplayUrl(typed)).toBe(`https://docs.google.com/spreadsheets/d/${ID}/preview?gid=7`);
  });
});

describe('fitFrameLayout', () => {
  it('lays out at 1280 and scales down a narrower zone', () => {
    expect(FIT_LAYOUT_MIN_WIDTH).toBe(1280);
    expect(fitFrameLayout(960, 540)).toEqual({ layoutW: 1280, layoutH: 720, scale: 0.75 });
    expect(fitFrameLayout(640, 1080)).toEqual({ layoutW: 1280, layoutH: 2160, scale: 0.5 });
  });
  it('never scales up: a zone at or above 1280 is laid out at its own width', () => {
    expect(fitFrameLayout(1280, 720)).toEqual({ layoutW: 1280, layoutH: 720, scale: 1 });
    expect(fitFrameLayout(1920, 1080)).toEqual({ layoutW: 1920, layoutH: 1080, scale: 1 });
    expect(fitFrameLayout(3840, 2160)).toEqual({ layoutW: 3840, layoutH: 2160, scale: 1 });
  });
  it('fills the zone height in virtual pixels (no letterbox)', () => {
    const f = fitFrameLayout(1000, 333)!;
    expect(f.layoutW * f.scale).toBeCloseTo(1000, 6);
    expect(Math.abs(f.layoutH * f.scale - 333)).toBeLessThan(f.scale);
  });
  it('an unmeasured or broken zone gives no layout', () => {
    for (const [w, h] of [[0, 540], [960, 0], [NaN, 540], [960, Infinity], [-1, 5]]) {
      expect(fitFrameLayout(w, h)).toBeNull();
    }
  });
});
