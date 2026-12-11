/**
 * The Foldable LED (2026-12-11): the bottom face mirrors the top face, rotated
 * 180°. Alerts included — the emergency renderer goes through the same canvas
 * (it is drawn into the top face) and the mirror copies whatever the top face
 * shows, without ever exposing a second `[data-edu-emergency-root]` to the
 * paint proof.
 */
import { startFoldMirror, morphChildren, keepMirrorAttribute, FOLD_MIRROR_ATTR, type DrawnPairs } from '../foldMirror';
import { foldedCanvasHeight, mirrorFaceStyle, objectFitRect, readStoredCanvasFold, writeStoredCanvasFold, LS_CANVAS_FOLD } from '../ledFold';
import { visibleEmergencyRoot } from '../emergencyPaintProof';

afterEach(() => {
  document.body.innerHTML = '';
  localStorage.clear();
});

describe('ledFold — one face, the bottom one rotated', () => {
  it('a stored physical height becomes one face only when folded', () => {
    expect(foldedCanvasHeight(1080, localStorage)).toBe(1080);
    writeStoredCanvasFold(localStorage, 'MIRRORED');
    expect(localStorage.getItem(LS_CANVAS_FOLD)).toBe('MIRRORED');
    expect(readStoredCanvasFold(localStorage)).toBe('MIRRORED');
    expect(foldedCanvasHeight(1080, localStorage)).toBe(540);
    writeStoredCanvasFold(localStorage, null);
    expect(foldedCanvasHeight(1080, localStorage)).toBe(1080);
  });

  it('the bottom face sits under the top face, rotated 180°, with two sides only', () => {
    const st = mirrorFaceStyle(320, 540);
    expect(st).toMatchObject({ top: '540px', left: '0px', width: '320px', height: '540px', transform: 'rotate(180deg)' });
    expect(st).not.toHaveProperty('right');
    expect(st).not.toHaveProperty('bottom');
  });

  it('object-fit is honoured when a video is drawn into the mirror', () => {
    expect(objectFitRect('contain', 1920, 1080, 320, 540)).toEqual({ dx: 0, dy: 180, dw: 320, dh: 180 });
    const cover = objectFitRect('cover', 1920, 1080, 320, 540);
    expect(cover.dh).toBe(540);
    expect(cover.dw).toBeCloseTo(960);
    expect(objectFitRect('fill', 1920, 1080, 320, 540)).toEqual({ dx: 0, dy: 0, dw: 320, dh: 540 });
  });
});

describe('foldMirror — the bottom face', () => {
  it('copies the top face — an emergency takeover included — into a rotated element of its own', () => {
    document.body.innerHTML = `
      <div data-edu-player-root="media" style="position:fixed;top:0;left:0;width:var(--led-w);height:var(--led-h)"><img src="slide.png" data-slide-id="a"></div>
      <div data-edu-emergency-root="system" data-edu-emergency-identity="em:1" id="em" class="takeover" style="position:fixed;top:0;left:0;background:#dc2626"><h1>LOCKDOWN</h1><p>Stay in place</p></div>
      <script>window.x=1</script>`;
    const m = startFoldMirror(document, 320, 540)!;
    expect(m.root.getAttribute(FOLD_MIRROR_ATTR)).toBe('');
    expect(m.root.getAttribute('aria-hidden')).toBe('true');
    expect(m.root.style.transform).toBe('rotate(180deg)');
    // The alert's words and look are on the bottom face…
    expect(m.root.textContent).toContain('LOCKDOWN');
    expect(m.root.textContent).toContain('Stay in place');
    expect(m.root.querySelector('.takeover')?.getAttribute('style')).toContain('#dc2626');
    // …but the copy is invisible to the page's own evidence: one emergency
    // root in the document, no duplicate id, no slide id, no script copied.
    expect(document.querySelectorAll('[data-edu-emergency-root]')).toHaveLength(1);
    expect(document.querySelectorAll('#em')).toHaveLength(1);
    expect(m.root.querySelector('[data-slide-id]')).toBeNull();
    expect(m.root.querySelector('script')).toBeNull();
    expect(m.root.querySelector('img')?.getAttribute('src')).toBe('slide.png');
    m.stop();
    expect(document.querySelector(`[${FOLD_MIRROR_ATTR}]`)).toBeNull();
  });

  it('the paint proof still reads the REAL alert surface with the mirror up', () => {
    document.body.innerHTML = `<div data-edu-emergency-root="system" data-edu-emergency-identity="em:42" style="position:fixed;top:0;left:0;width:320px;height:540px;background:#dc2626">LOCKDOWN</div>`;
    const m = startFoldMirror(document, 320, 540)!;
    // Whatever the proof decides in jsdom (no layout), it sees only the one root.
    const roots = document.querySelectorAll('[data-edu-emergency-root][data-edu-emergency-identity]');
    expect(roots).toHaveLength(1);
    const found = visibleEmergencyRoot(document, 'em:42');
    if (found) expect(m.root.contains(found)).toBe(false);
    m.stop();
  });

  it('follows the top face: an alert raised after the mirror started appears on the bottom face; the all-clear removes it', async () => {
    document.body.innerHTML = `<div class="content">Menu</div>`;
    const m = startFoldMirror(document, 320, 540)!;
    expect(m.root.textContent).toBe('Menu');
    const em = document.createElement('div');
    em.setAttribute('data-edu-emergency-root', 'system');
    em.textContent = 'EVACUATE';
    document.body.insertBefore(em, m.root);
    m.sync();
    expect(m.root.textContent).toContain('EVACUATE');
    em.remove();
    m.sync();
    expect(m.root.textContent).not.toContain('EVACUATE');
    m.stop();
  });

  it('a video is ONE video: the mirror draws it into a canvas paired with the real element (no second decode)', () => {
    document.body.innerHTML = `<div><video src="clip.mp4" class="fit" style="width:100%" muted></video></div>`;
    const m = startFoldMirror(document, 320, 540)!;
    expect(m.root.querySelector('video')).toBeNull();
    const canvas = m.root.querySelector('canvas')!;
    expect(canvas.getAttribute('class')).toBe('fit');
    expect(canvas.getAttribute('src')).toBeNull();
    expect(m.pairs.get(canvas as HTMLCanvasElement)).toBe(document.querySelector('video'));
    expect(document.querySelectorAll('video')).toHaveLength(1);
    m.stop();
  });

  it('a morph keeps a node in place — an iframe is never re-created (no reload) while its src is unchanged', () => {
    document.body.innerHTML = `<div class="board"><iframe src="/board/1" sandbox="allow-scripts"></iframe><span>10:00</span></div>`;
    const m = startFoldMirror(document, 320, 540)!;
    const frame = m.root.querySelector('iframe');
    document.querySelector('span')!.textContent = '10:01';
    m.sync();
    expect(m.root.querySelector('iframe')).toBe(frame);
    expect(m.root.querySelector('span')!.textContent).toBe('10:01');
    document.querySelector('iframe')!.setAttribute('src', '/board/2');
    m.sync();
    expect(m.root.querySelector('iframe')).not.toBe(frame);
    m.stop();
  });

  it('drops identity and handler attributes, keeps the look', () => {
    expect(keepMirrorAttribute('id')).toBe(false);
    expect(keepMirrorAttribute('data-testid')).toBe(false);
    expect(keepMirrorAttribute('aria-live')).toBe(false);
    expect(keepMirrorAttribute('onclick')).toBe(false);
    expect(keepMirrorAttribute('role')).toBe(false);
    expect(keepMirrorAttribute('class')).toBe(true);
    expect(keepMirrorAttribute('style')).toBe(true);
    expect(keepMirrorAttribute('src')).toBe(true);
    const dst = document.createElement('div');
    const src = document.createElement('div');
    src.innerHTML = '<b id="x" class="y" role="alert">hi</b>';
    const pairs: DrawnPairs = new Map();
    morphChildren(dst, Array.from(src.childNodes), document.createElement('i'), pairs);
    expect(dst.innerHTML).toBe('<b class="y">hi</b>');
  });
});
