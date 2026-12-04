import { render } from '@testing-library/react';
import type { ReactElement } from 'react';

const renderToStaticMarkup = (el: ReactElement) => render(el).container.innerHTML;
import { FoldedHalves, LS_LED_FOLD, manifestSaysFolded, readLedFold, writeLedFold } from '../ledFold';

function memStore() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => (m.has(k) ? (m.get(k) as string) : null),
    setItem: (k: string, v: string) => { m.set(k, v); },
    removeItem: (k: string) => { m.delete(k); },
    m,
  };
}

describe('ledFold — folded LED poster flag (2026-12-05)', () => {
  it('only the exact FOLDED word folds', () => {
    expect(manifestSaysFolded({ ledFold: 'FOLDED' })).toBe(true);
    expect(manifestSaysFolded({ ledFold: 'folded' })).toBe(false);
    expect(manifestSaysFolded({})).toBe(false);
    expect(manifestSaysFolded(null)).toBe(false);
  });

  it('persists and clears, reporting a change only when the value moves', () => {
    const st = memStore();
    expect(readLedFold(st)).toBe(false);
    expect(writeLedFold(true, st)).toBe(true);
    expect(st.m.get(LS_LED_FOLD)).toBe('1');
    expect(readLedFold(st)).toBe(true);
    expect(writeLedFold(true, st)).toBe(false);
    expect(writeLedFold(false, st)).toBe(true);
    expect(st.m.has(LS_LED_FOLD)).toBe(false);
  });

  it('never throws when storage does', () => {
    const bad = { getItem: () => { throw new Error('x'); }, setItem: () => { throw new Error('x'); }, removeItem: () => { throw new Error('x'); } };
    expect(readLedFold(bad)).toBe(false);
    expect(writeLedFold(true, bad)).toBe(false);
  });
});

describe('FoldedHalves', () => {
  it('unfolded renders the content once, with no wrappers', () => {
    expect(renderToStaticMarkup(<FoldedHalves folded={false}><b>LOCKDOWN</b></FoldedHalves>)).toBe('<b>LOCKDOWN</b>');
  });

  it('folded renders it twice: top half upright, bottom half rotated 180° and hidden from assistive tech', () => {
    const html = renderToStaticMarkup(<FoldedHalves folded><b>LOCKDOWN</b></FoldedHalves>);
    expect(html.match(/LOCKDOWN/g)).toHaveLength(2);
    expect(html).toContain('data-edu-fold-half="a"');
    expect(html).toMatch(/data-edu-fold-half="b" aria-hidden="true" style="[^"]*top: 50%[^"]*transform: rotate\(180deg\)/);
    // Taurus: never the `inset` shorthand.
    expect(html).not.toMatch(/inset/);
  });

  it('a render function lets the side-B copy leave out what must happen once', () => {
    const html = renderToStaticMarkup(
      <FoldedHalves folded>{(side) => <>{'TEXT'}{side === 'a' && <audio src="a.mp3" />}</>}</FoldedHalves>,
    );
    expect(html.match(/TEXT/g)).toHaveLength(2);
    expect(html.match(/<audio/g)).toHaveLength(1);
  });
});
