/**
 * Owner-reported bug (2026-12-12): a text box whose text does not fit saved
 * with no warning, and the screen showed cut-off lines. The pure half of the
 * check: which widgets are checked, what the two one-click corrections write,
 * how a locked or dismissed widget is treated. The measuring half needs a
 * real layout and is covered in the browser (tests/e2e/text-fit.spec.ts).
 */
import {
  TEXT_FIT_KEEP_KEY, boxFitPatch, effectiveFontSizeKey, isTextFitCandidate, keepCutOffPatch,
  textFitSuggestions, withFontSize,
} from '../text-fit';
import type { Zone } from '../types';

const zone = (over: Partial<Zone> = {}): Zone => ({
  id: 'z1', name: 'Doors', widgetType: 'TEXT', x: 10, y: 85, width: 28, height: 10, zIndex: 1, sortOrder: 0,
  defaultConfig: { content: 'Doors open at 6 PM\nWest entrance only', fontSize: 72 }, sceneId: null, ...over,
} as Zone);

describe('which widgets are checked', () => {
  it('plain text and rich text are; a widget that scrolls or fits itself is not', () => {
    expect(isTextFitCandidate(zone())).toBe(true);
    expect(isTextFitCandidate(zone({ widgetType: 'RICH_TEXT' }))).toBe(true);
    expect(isTextFitCandidate(zone({ widgetType: 'TICKER' }))).toBe(false);
    expect(isTextFitCandidate(zone({ widgetType: 'TEXT', defaultConfig: { content: 'x', sizeMode: 'absolute' } }))).toBe(false);
  });
  it('a widget whose cut-off text the operator chose to keep is not checked', () => {
    expect(isTextFitCandidate(zone({ defaultConfig: { content: 'x', [TEXT_FIT_KEEP_KEY]: true } }))).toBe(false);
  });
});

describe('"Shrink text to fit" writes the size the screen uses', () => {
  it('the widget\'s own size', () => {
    expect(withFontSize({ content: 'a', fontSize: 72 }, 40)).toEqual({ content: 'a', fontSize: 40 });
    expect(effectiveFontSizeKey({ fontSize: 72 })).toBe('fontSize');
  });
  it('a size set on the text field itself wins on the screen, so that one changes', () => {
    const cfg = { content: 'a', fontSize: 30, _styles: { content: { fontSize: 72, color: 'red' } } };
    expect(effectiveFontSizeKey(cfg)).toBe('_styles.content.fontSize');
    expect(withFontSize(cfg, 40)).toEqual({ content: 'a', fontSize: 30, _styles: { content: { fontSize: 40, color: 'red' } } });
  });
});

describe('"Make the box fit" grows the box inside the screen', () => {
  it('grows downward when there is room', () => {
    expect(boxFitPatch(zone({ y: 20 }), { width: 28, height: 40 })).toEqual({ x: 10, y: 20, width: 28, height: 40 });
  });
  it('moves up when growing would leave the screen', () => {
    expect(boxFitPatch(zone(), { width: 28, height: 40 })).toEqual({ x: 10, y: 60, width: 28, height: 40 });
  });
  it('moves left when it has to grow wider', () => {
    expect(boxFitPatch(zone({ x: 90, width: 10 }), { width: 30, height: 10 })).toEqual({ x: 70, y: 85, width: 30, height: 10 });
  });
  it('says no when even the whole screen is too small', () => {
    expect(boxFitPatch(zone(), { width: 28, height: 101 })).toBeNull();
    expect(boxFitPatch(zone(), null)).toBeNull();
  });
});

describe('the Review finding', () => {
  const cut = { zoneId: 'z1', cut: true, fitFontSize: 30, fitBox: { width: 28, height: 40 } };

  it('names the widget and offers both corrections', () => {
    const [s] = textFitSuggestions([zone()], [cut]);
    expect(s).toMatchObject({
      id: 'textfit:z1', zoneId: 'z1', severity: 'warn', locked: false,
      title: 'Text is cut off: Doors',
      i18n: { title: 'reviewTextCutTitle', detail: 'reviewTextCutBody', values: { name: 'Doors' } },
    });
    expect(s.shrink).toEqual({ defaultConfig: { content: 'Doors open at 6 PM\nWest entrance only', fontSize: 30 } });
    expect(s.grow).toEqual({ x: 10, y: 60, width: 28, height: 40 });
    expect(s.keep).toEqual({ defaultConfig: { content: 'Doors open at 6 PM\nWest entrance only', fontSize: 72, [TEXT_FIT_KEEP_KEY]: true } });
  });

  it('a locked widget is reported and never changed: no correction, no dismissal', () => {
    const [s] = textFitSuggestions([zone({ locked: true } as Partial<Zone>)], [cut]);
    expect(s.locked).toBe(true);
    expect(s.shrink).toBeUndefined();
    expect(s.grow).toBeUndefined();
    expect(s.keep).toBeUndefined();
  });

  it('when no box inside the screen fits, it says so instead of offering a box that overflows', () => {
    const [s] = textFitSuggestions([zone()], [{ ...cut, fitBox: null }]);
    expect(s.grow).toBeUndefined();
    expect(s.growImpossible).toBe(true);
  });

  it('when no text size fits, the shrink correction is not offered', () => {
    const [s] = textFitSuggestions([zone()], [{ ...cut, fitFontSize: null }]);
    expect(s.shrink).toBeUndefined();
  });

  it('text that fits, a dismissed widget and a widget that is gone are not reported', () => {
    expect(textFitSuggestions([zone()], [{ ...cut, cut: false }])).toEqual([]);
    expect(textFitSuggestions([zone({ defaultConfig: { content: 'x', [TEXT_FIT_KEEP_KEY]: true } })], [cut])).toEqual([]);
    expect(textFitSuggestions([], [cut])).toEqual([]);
  });

  it('the dismissal is plain widget config: it survives a save and reopen (a JSON round trip)', () => {
    const kept = JSON.parse(JSON.stringify(keepCutOffPatch(zone().defaultConfig)));
    expect(isTextFitCandidate(zone({ defaultConfig: kept }))).toBe(false);
  });

  it('a finding on another page opens that page', () => {
    const [s] = textFitSuggestions([zone({ sceneId: 'events' })], [cut]);
    expect(s.sceneId).toBe('events');
  });
});
