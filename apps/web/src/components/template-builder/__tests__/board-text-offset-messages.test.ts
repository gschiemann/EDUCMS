/**
 * A text the operator moved on a packaged board keeps its place.
 *
 * The board's text layout (scripts/homebuilder-text-layout.ts, bundled into
 * public/templates/_native-image-carousel.js) listens to the same
 * `educms-overrides` message the renderer uses for pictures, videos, live
 * menus and live data. It used to read every one of those messages as "these
 * are the text styles now" — and a message that carried none as "there are no
 * text styles", which put every moved text back where the board first drew
 * it. On a board with a replaced photo the renderer posts a picture message on
 * every frame load, so a moved text never stayed moved, in the editor or on a
 * screen.
 *
 * The rule: only a message that carries `textStyles` speaks for text styles.
 */
import { initTextLayout } from '../../../../scripts/homebuilder-text-layout';

const CAPTION = 'tour.photoCaption';
const TITLE = 'tour.title';

function board() {
  document.body.innerHTML =
    '<main class="stage">' +
    `<p data-field="${CAPTION}">Picture your everyday here.</p>` +
    `<h1 data-field="${TITLE}">Keep exploring.</h1>` +
    '</main>';
  return {
    caption: document.querySelector<HTMLElement>(`[data-field="${CAPTION}"]`)!,
    title: document.querySelector<HTMLElement>(`[data-field="${TITLE}"]`)!,
  };
}

/** A message from the window that renders the board (in jsdom, `parent` is the window itself). */
function fromParent(data: unknown) {
  window.dispatchEvent(new MessageEvent('message', { data, source: window }));
}

const moved = (el: HTMLElement) => el.style.getPropertyValue('transform');

/** Every shape the renderer posts that is NOT about text styles (WidgetRenderer.tsx). */
const MESSAGES_WITHOUT_TEXT_STYLES: Array<[string, Record<string, unknown>]> = [
  ['replaced pictures', { img: { 'tour.image': '/a.jpg' }, video: {}, mediaStyles: {} }],
  ['a picture fit or focus change', { img: {}, video: {}, mediaStyles: { 'tour.image': { fit: 'contain' } } }],
  ['a replaced video', { img: {}, video: { 'tour.film': '/a.mp4' }, mediaStyles: {} }],
  ['live text from a bound source', { text: { 'tour.eyebrow': 'Open today' } }],
  ['a live menu', { menu: { items: [], configured: true, bindings: {} } }],
  ['live gym media', { media: { state: 'idle' } }],
  ['bound point-of-sale values', { pos: { fields: {} } }],
  ['nothing but the type', {}],
];

describe('a moved board text keeps its place when other overrides arrive', () => {
  it('starts where it was saved', () => {
    const { caption, title } = board();
    initTextLayout({ [CAPTION]: { offsetX: 157, offsetY: -67 } });
    expect(moved(caption)).toContain('translate(157px,-67px)');
    expect(moved(title)).toBe('');
  });

  it.each(MESSAGES_WITHOUT_TEXT_STYLES)('%s: the text stays where it was saved', (_name, payload) => {
    const { caption } = board();
    initTextLayout({ [CAPTION]: { offsetX: 157, offsetY: -67 } });
    fromParent({ type: 'educms-overrides', ...payload });
    expect(moved(caption)).toContain('translate(157px,-67px)');
  });

  it('a message that carries text styles still moves the text', () => {
    const { caption, title } = board();
    initTextLayout({ [CAPTION]: { offsetX: 157, offsetY: -67 } });
    fromParent({ type: 'educms-overrides', textStyles: { [CAPTION]: { offsetX: 20, offsetY: 30 }, [TITLE]: { offsetX: -5, offsetY: 0 } } });
    expect(moved(caption)).toContain('translate(20px,30px)');
    expect(moved(title)).toContain('translate(-5px,0px)');
  });

  it('a message whose text styles no longer hold an offset puts the text back', () => {
    const { caption } = board();
    initTextLayout({ [CAPTION]: { offsetX: 157, offsetY: -67 } });
    fromParent({ type: 'educms-overrides', textStyles: {} });
    expect(moved(caption)).toBe('');
  });

  it('a later picture message does not undo a move that arrived by message', () => {
    const { caption } = board();
    initTextLayout({});
    fromParent({ type: 'educms-overrides', textStyles: { [CAPTION]: { offsetX: 40, offsetY: 12 } } });
    fromParent({ type: 'educms-overrides', img: { 'tour.image': ['/a.jpg', '/b.jpg'] }, video: {}, mediaStyles: {} });
    expect(moved(caption)).toContain('translate(40px,12px)');
  });

  it('ignores a message from any window but the one that renders the board', () => {
    const { caption } = board();
    initTextLayout({ [CAPTION]: { offsetX: 157, offsetY: -67 } });
    window.dispatchEvent(new MessageEvent('message', { data: { type: 'educms-overrides', textStyles: {} }, source: null }));
    expect(moved(caption)).toContain('translate(157px,-67px)');
  });
});
