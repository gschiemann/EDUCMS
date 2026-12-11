/**
 * The tap that answers "Are you still there?" must not also tap the tile
 * under the notice. The window pointerdown listener used to hide the notice
 * at once; React re-rendered before the click, and the click (a fresh hit
 * test on a touch screen) landed on whatever was underneath — a Back or a
 * Go-to-page tile fired on the visitor's "I'm still here" tap.
 */
import * as fs from 'fs';
import * as path from 'path';
import { pointerDownHidesStillThere } from '../touchPageHistory';

describe('pointerDownHidesStillThere', () => {
  function tree() {
    document.body.innerHTML = `
      <div id="tile" data-zone-id="z1"><span id="tile-label">Menu</span></div>
      <div data-touch-still-there="true"><div><button id="keep">I'm still here</button></div></div>`;
    return {
      tileLabel: document.getElementById('tile-label'),
      notice: document.querySelector('[data-touch-still-there]'),
      keep: document.getElementById('keep'),
    };
  }

  it('leaves a tap on the notice (or its button) to the notice itself', () => {
    const { notice, keep } = tree();
    expect(pointerDownHidesStillThere(notice)).toBe(false);
    expect(pointerDownHidesStillThere(keep)).toBe(false);
  });

  it('hides it for a pointerdown anywhere else, or with no element target', () => {
    const { tileLabel } = tree();
    expect(pointerDownHidesStillThere(tileLabel)).toBe(true);
    expect(pointerDownHidesStillThere(null)).toBe(true);
    expect(pointerDownHidesStillThere(window)).toBe(true);
  });

  it('the player pointerdown listener goes through it (keys still hide the notice)', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'page.tsx'), 'utf8');
    const start = src.indexOf('const onTouch = (e?: Event) => {');
    expect(start).toBeGreaterThan(-1);
    const body = src.slice(start, src.indexOf('reset();', start));
    expect(body).toContain("e.type !== 'pointerdown' || pointerDownHidesStillThere(e.target)");
    expect(src).toContain("window.addEventListener('pointerdown', onTouch, { passive: true });");
    // The notice hides itself on its own click, which swallows that click.
    // (It moved to touchVisitNotices.tsx on 2026-12-11; the behaviour is
    // rendered and tested in touchStillThereNotice.test.tsx.)
    const notices = fs.readFileSync(path.join(__dirname, '..', 'touchVisitNotices.tsx'), 'utf8');
    const notice = notices.slice(notices.indexOf('data-touch-still-there="true"') - 1200, notices.indexOf('data-touch-still-there="true"'));
    expect(notice).toContain('onClick={(e) => { e.stopPropagation(); dismiss(); }}');
    expect(src).toContain('onDismiss={() => setStillThere(false)}');
  });
});
