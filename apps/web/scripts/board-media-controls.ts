// Additive companion to all three packaged-board shims. No changes to a
// board's layout or playback until the operator saves a media style override.
import { installBoardFontControls } from './board-font-controls';
import { clipShapePolygon, clipToBox, elementTransform, frameInPictureAxes, frameToElement, normalizeTurn, parsePosition, pictureBox, polygonCss, positionOffset, turnedPosition, type MediaFit, type Size } from '../src/lib/board-media-rotation';
installBoardFontControls();
type MediaStyle = { fit?: string; rotation?: number; hidden?: boolean };
export {};
const selector = '[data-imgslot],[data-posterslot],[data-img],[data-widget="image-slot"],[data-videoslot]';
const authored = new WeakMap<HTMLElement, { transform: string; priority: string; base: string; display: string; size: string; sizePriority: string; position: string; repeat: string }>();
const styledNodes = new WeakSet<HTMLElement>();
const originalFits = new WeakMap<HTMLElement, { value: string; priority: string }>();
const sourceDefaults = new Map<string, string | string[]>();
const paintedSourceNodes = new WeakSet<HTMLElement>();
const seenSources = { img: new Set<string>(), video: new Set<string>() };
let mediaStyles: Record<string, MediaStyle> = {};
const currentSources: { img?: Record<string, unknown>; video?: Record<string, unknown> } = {};
let editing = false;
let reapplyQueued = false;
function settleMedia() {
  // WebKit may flush microtasks between capture and bubble listeners. A
  // later legacy image painter can otherwise reset a saved contain fit to
  // cover. Reapply after the whole message dispatch, using the latest state.
  if (reapplyQueued) return;
  reapplyQueued = true;
  setTimeout(() => {
    reapplyQueued = false;
    paintSources(currentSources);
    apply();
  }, 0);
}
function keyOf(el: HTMLElement) {
  return el.getAttribute('data-videoslot') || el.getAttribute('data-imgslot') || el.getAttribute('data-posterslot') || el.getAttribute('data-slot') || el.getAttribute('data-img') || '';
}
function slots() {
  return Array.from(document.querySelectorAll<HTMLElement>(selector)).filter(el => keyOf(el) && !el.closest('#venueos-fields,[data-controls]'));
}
function rememberSources() {
  slots().forEach(el => {
    const key = keyOf(el);
    if (!el.getClientRects().length) return;
    // A video has two distinct keys: its source and its poster image.
    const posterKey = el.getAttribute('data-posterslot');
    if (posterKey && !sourceDefaults.has(posterKey)) sourceDefaults.set(posterKey, el.getAttribute('poster') || '');
    if (sourceDefaults.has(key)) return;
    const media = el.matches('img,video') ? el : el.querySelector('img,video');
    const slides = Array.from(document.querySelectorAll<HTMLElement>('[data-field]')).find(field => field.dataset.field === `media.${key}.slides`);
    if (slides) { try { sourceDefaults.set(key, JSON.parse(slides.textContent || '[]')); return; } catch { /* use the element's source */ } }
    sourceDefaults.set(key, media?.getAttribute('src') || media?.querySelector('source')?.getAttribute('src') || /url\(["']?([^"')]+)["']?\)/.exec(getComputedStyle(el).backgroundImage)?.[1] || '');
  });
}
// Snapshot before a legacy painter handles saved sources or the first edit.
// Keep the snapshot separate from painting so untouched/carousel slots retain
// their own runtime behavior.
function rememberAuthoredStyles() {
  slots().forEach(el => {
    if (!authored.has(el)) authored.set(el, { transform: el.style.transform, priority: el.style.getPropertyPriority('transform'), base: getComputedStyle(el).transform, display: el.style.display, size: el.style.backgroundSize, sizePriority: el.style.getPropertyPriority('background-size'), position: el.style.backgroundPosition, repeat: el.style.backgroundRepeat });
    const children = el.matches('img,video') ? [el] : Array.from(el.querySelectorAll<HTMLElement>('img,video'));
    children.forEach(child => {
      if (!originalFits.has(child)) originalFits.set(child, { value: child.style.objectFit, priority: child.style.getPropertyPriority('object-fit') });
    });
  });
}
function announce() {
  parent.postMessage({ type: 'educms-media-ready', slots: slots().map(el => {
    const video = el.hasAttribute('data-videoslot');
    const child = el.matches('img,video') ? el as HTMLImageElement | HTMLVideoElement : el.querySelector<HTMLImageElement | HTMLVideoElement>('img,video');
    const fit = child ? getComputedStyle(child).objectFit : getComputedStyle(el).backgroundSize;
    return { key: keyOf(el), kind: video ? 'video' : 'image', defaultFit: fit === 'contain' ? 'contain' : 'cover',
      hasSource: !!(child?.getAttribute('src') || child?.querySelector('source')?.getAttribute('src') || /url\(/.test(getComputedStyle(el).backgroundImage)) };
  }) }, '*');
}
function apply() {
  rememberAuthoredStyles();
  slots().forEach(el => {
    const style = mediaStyles[keyOf(el)];
    const children = el.matches('img,video') ? [el] : Array.from(el.querySelectorAll<HTMLElement>('img,video'));
    if (!style && !styledNodes.has(el)) return;
    if (style) styledNodes.add(el);
    if (!authored.has(el)) authored.set(el, { transform: el.style.transform, priority: el.style.getPropertyPriority('transform'), base: getComputedStyle(el).transform, display: el.style.display, size: el.style.backgroundSize, sizePriority: el.style.getPropertyPriority('background-size'), position: el.style.backgroundPosition, repeat: el.style.backgroundRepeat });
    const original = authored.get(el)!;
    if (style?.fit === 'contain' || style?.fit === 'cover' || style?.fit === 'fill') {
      children.forEach(child => {
        if (!originalFits.has(child)) originalFits.set(child, { value: child.style.objectFit, priority: child.style.getPropertyPriority('object-fit') });
        child.style.setProperty('object-fit', style.fit!, 'important');
      });
      // Some legacy logo rules use !important. A saved operator choice must
      // take precedence, while Undo restores the authored declaration.
      el.style.setProperty('background-size', style.fit === 'fill' ? '100% 100%' : style.fit, 'important');
      el.style.backgroundRepeat = 'no-repeat';
      el.style.backgroundPosition = 'center';
    } else {
      children.forEach(child => {
        const fit = originalFits.get(child);
        if (fit) child.style.setProperty('object-fit', fit.value, fit.priority);
      });
      el.style.setProperty('background-size', original.size, original.sizePriority); el.style.backgroundPosition = original.position; el.style.backgroundRepeat = original.repeat;
    }
    el.style.display = style?.hidden === true ? 'none' : original.display;
    // After the fit above: a turn reads the fit it has to honour.
    turnPicture(el, children, normalizeTurn(style?.rotation));
  });
  turnObserver.takeRecords();
}
// ── Turning a picture inside its frame ─────────────────────────────────────
// A saved rotation turns the PICTURE; the slot — the frame the board's
// designer drew, with its borders, corners, shadow, children and neighbours —
// is never transformed. (Turning the slot element made a non-square frame
// stick out of its place by half the difference of its sides.)
//  • An <img>/<video> (the slot itself, or a picture inside a container slot,
//    including the native carousel's layers) is drawn as the turned picture
//    with a transform, and clipped to its own box with clip-path, so not one
//    pixel paints outside the box it had.
//  • A slot painted with background-image gets one inner layer, clipped to the
//    slot's padding box and its rounded corners, that paints the same image
//    turned; the slot's own background image is set aside while it is turned.
// With no saved rotation nothing here touches the slot, and removing a
// rotation restores every inline declaration this code changed.
type Inline = [string, string];
function readInline(el: HTMLElement, prop: string): Inline { return [el.style.getPropertyValue(prop), el.style.getPropertyPriority(prop)]; }
function writeInline(el: HTMLElement, prop: string, value: string, priority = 'important') {
  if (el.style.getPropertyValue(prop) === value && el.style.getPropertyPriority(prop) === priority) return;
  if (value) el.style.setProperty(prop, value, priority); else el.style.removeProperty(prop);
}
const turnedMedia = new WeakMap<HTMLElement, { transform: Inline; clip: Inline; webkitClip: Inline; transition: Inline; base: string; shape: string }>();
const turnedLayers = new WeakMap<HTMLElement, { paint: boolean; layer: HTMLElement; inner: HTMLElement; position: Inline; isolation: Inline }>();
const naturalSizes = new Map<string, Size | null>();
// Board scripts repaint pictures by writing src / poster / style (carousels,
// kiosk screens, legacy painters). A turned element is watched so the turn
// follows the new picture; our own writes are dropped after each apply().
let turnQueued = false;
const stillTurned = (el: Node) => turnedMedia.has(el as HTMLElement) || turnedLayers.has(el as HTMLElement) || pendingMedia.has(el as HTMLElement);
const turnObserver = new MutationObserver(records => {
  // A watched element whose turn was removed is left to the board.
  if (turnQueued || !records.some(r => stillTurned(r.target))) return;
  turnQueued = true;
  Promise.resolve().then(() => { turnQueued = false; apply(); });
});
// A turn is drawn in pixels of the frame's size: a frame that is laid out
// later (shown by a class on an ancestor) or resized (board fitting, a
// portrait switch) is turned again. ResizeObserver where the engine has it
// (Chromium 64+, Safari 13.1+); without it the other triggers still apply.
const RO = (window as unknown as { ResizeObserver?: new (cb: (entries: { target: Element }[]) => void) => { observe(el: Element): void; unobserve(el: Element): void } }).ResizeObserver;
const pendingMedia = new WeakSet<HTMLElement>(); // turned, but not laid out yet
const resized = RO ? new RO((entries: { target: Element }[]) => {
  if (turnQueued || !entries.some(e => stillTurned(e.target))) return;
  turnQueued = true; Promise.resolve().then(() => { turnQueued = false; apply(); });
}) : null;
function watchTurned(el: HTMLElement) {
  turnObserver.observe(el, { attributes: true, attributeFilter: ['style', 'class', 'src', 'poster'] });
  if (resized) resized.observe(el);
}
// A video shows its poster until it first plays or seeks after a load (the
// HTML "show poster" flag); paused at 0:00 later, it shows a frame. The
// picture's shape follows what is drawn.
const startedVideos = new WeakSet<HTMLElement>();
// A picture's natural size arrives later than the turn (load, metadata).
for (const type of ['load', 'loadedmetadata', 'loadeddata', 'play', 'seeking', 'emptied']) document.addEventListener(type, event => {
  const target = event.target as HTMLElement | null;
  if (!target || target.nodeType !== 1) return;
  if (type === 'play' || type === 'seeking') startedVideos.add(target);
  if (type === 'emptied') startedVideos.delete(target);
  if (turnedMedia.has(target) || pendingMedia.has(target)) apply();
}, true);
function imageSize(url: string): Size | null {
  if (!url) return null;
  if (naturalSizes.has(url)) return naturalSizes.get(url)!;
  naturalSizes.set(url, null);
  const probe = new Image();
  probe.onload = () => { if (probe.naturalWidth && probe.naturalHeight) { naturalSizes.set(url, { width: probe.naturalWidth, height: probe.naturalHeight }); apply(); } };
  probe.src = url;
  return null;
}
function fitOf(value: string): MediaFit {
  const first = value.split(',')[0].trim();
  if (first === 'cover' || first === 'fill') return first;
  if (first === '100% 100%') return 'fill';
  if (first === 'contain' || first === 'none' || first === 'scale-down') return 'contain';
  return 'cover'; // background-size auto / lengths: the board's slots fill their frame
}
function naturalOf(media: HTMLElement): Size | null {
  if (media instanceof HTMLImageElement) return media.naturalWidth && media.naturalHeight ? { width: media.naturalWidth, height: media.naturalHeight } : null;
  if (media instanceof HTMLVideoElement) {
    const poster = media.getAttribute('poster');
    // Playing, or moved past the start, before this companion was listening.
    if (!media.paused || media.currentTime > 0) startedVideos.add(media);
    const showingPoster = !!poster && (media.readyState < 2 || !startedVideos.has(media));
    if (showingPoster) return imageSize(new URL(poster!, location.href).href);
    return media.videoWidth && media.videoHeight ? { width: media.videoWidth, height: media.videoHeight } : null;
  }
  return null;
}
function turnMedia(media: HTMLElement, turn: number) {
  const saved = turnedMedia.get(media);
  if (!turn) {
    pendingMedia.delete(media);
    if (!saved) { if (resized) resized.unobserve(media); return; }
    writeInline(media, 'transform', saved.transform[0], saved.transform[1]);
    writeInline(media, 'clip-path', saved.clip[0], saved.clip[1]);
    writeInline(media, '-webkit-clip-path', saved.webkitClip[0], saved.webkitClip[1]);
    writeInline(media, 'transition', saved.transition[0], saved.transition[1]);
    turnedMedia.delete(media);
    if (resized) resized.unobserve(media);
    return;
  }
  // Not laid out (offsetWidth 0): nothing is drawn yet. Turned when it is (watched for size).
  if (!media.offsetWidth || !media.offsetHeight) { pendingMedia.add(media); if (resized) resized.observe(media); return; }
  pendingMedia.delete(media);
  const element = layoutSize(media, getComputedStyle(media));
  // The board's own transform and clip-path, read before the first turn: the
  // clip-path is the frame's SHAPE (a chamfer, a circle) and stays on screen.
  const before = getComputedStyle(media);
  const state = saved || { transform: readInline(media, 'transform'), clip: readInline(media, 'clip-path'), webkitClip: readInline(media, '-webkit-clip-path'), transition: readInline(media, 'transition'), base: before.transform, shape: before.clipPath || before.getPropertyValue('-webkit-clip-path') };
  if (!saved) { turnedMedia.set(media, state); watchTurned(media); }
  // The fit code above has just written the operator's fit, or put the
  // authored one back, so the computed value is the fit to honour.
  const computed = getComputedStyle(media);
  const fit = fitOf(computed.objectFit);
  const box = pictureBox(element, turn, fit, naturalOf(media));
  let picture: Size = box; let offset = { x: 0, y: 0 };
  if (box.exact) {
    // The box IS the picture: draw the source stretched to it.
    media.style.setProperty('object-fit', 'fill', 'important');
    // The board's alignment stays an alignment in the frame (turnedPosition).
    if (turn % 90 === 0) offset = positionOffset(frameInPictureAxes(element, turn), box, turnedPosition(parsePosition(computed.objectPosition), turn));
  } else {
    // Natural size unknown: keep the source's own fit and scale the element
    // uniformly, so its content stays undistorted, inside (contain) or
    // covering (cover) the frame.
    const outline = frameInPictureAxes(element, turn);
    const k = fit === 'contain' ? Math.min(element.width / outline.width, element.height / outline.height) : Math.max(outline.width / element.width, outline.height / element.height);
    picture = { width: element.width * k, height: element.height * k };
  }
  let transform = elementTransform(element, picture, turn, offset);
  // Our transform is about the element's centre; compose it with a board's
  // own transform origin and with the element's authored transform.
  const origin = computed.transformOrigin.split(' ').map(parseFloat);
  const dx = element.width / 2 - (origin[0] || 0); const dy = element.height / 2 - (origin[1] || 0);
  if (Math.abs(dx) > 0.01 || Math.abs(dy) > 0.01) transform = `translate(${dx}px, ${dy}px) ${transform} translate(${-dx}px, ${-dy}px)`;
  if (state.base && state.base !== 'none') transform = `${state.base} ${transform}`;
  // A board's own transition on transform would animate the picture through
  // in-between turns, which the clip below (made for the final turn) does not
  // hold inside the frame: suspended while a turn is drawn, restored after.
  writeInline(media, 'transition', withoutTransformTransition(computed));
  writeInline(media, 'transform', transform);
  // Clip to the frame — the element's own box, or the shape its clip-path
  // gave it — held where it is on the screen while the picture turns.
  const corners = [{ x: 0, y: 0 }, { x: element.width, y: 0 }, { x: element.width, y: element.height }, { x: 0, y: element.height }];
  const shape = clipShapePolygon(state.shape, element.width, element.height);
  const clip = polygonCss(frameToElement(element, picture, turn, offset, shape ? clipToBox(shape, element.width, element.height) : corners));
  writeInline(media, 'clip-path', clip);
  writeInline(media, '-webkit-clip-path', clip);
}
// `paint`: the slot's background IS its picture — draw it turned in a layer.
// Without it (a container whose picture elements are turned), a picture the
// slot also carries as its own background — a board's legacy painter writes
// one under the native carousel — is only set aside, so no unturned copy
// shows around the turned one.
// The slot's own background picture is set aside by a marker attribute and
// one rule, never by rewriting its inline style: whatever the board writes
// there meanwhile (a painter's new picture, a carousel adapter's `none`)
// stands, and removing the marker leaves exactly that.
const ASIDE = 'data-educms-turned-frame';
function asideRule() {
  if (document.getElementById('educms-turned-frame-rule')) return;
  const rule = document.createElement('style');
  rule.id = 'educms-turned-frame-rule';
  rule.textContent = `[${ASIDE}]{background-image:none!important}`;
  (document.head || document.documentElement).appendChild(rule);
}
function turnBackground(el: HTMLElement, turn: number, paint = true) {
  const saved = turnedLayers.get(el);
  if (!turn || (saved && saved.paint !== paint)) {
    if (!saved) return;
    el.removeAttribute(ASIDE);
    writeInline(el, 'position', saved.position[0], saved.position[1]);
    writeInline(el, 'isolation', saved.isolation[0], saved.isolation[1]);
    if (saved.layer.parentNode === el) el.removeChild(saved.layer);
    turnedLayers.delete(el);
    if (resized) resized.unobserve(el);
    if (!turn) return;
  }
  let state = turnedLayers.get(el);
  if (!state) {
    const layer = document.createElement('div'); const inner = document.createElement('div');
    layer.setAttribute('data-educms-turned-picture', ''); layer.setAttribute('aria-hidden', 'true');
    layer.appendChild(inner);
    state = { paint, layer, inner, position: readInline(el, 'position'), isolation: readInline(el, 'isolation') };
    turnedLayers.set(el, state);
    watchTurned(el);
  }
  // Read the slot's picture with the marker lifted (synchronous: no paint between).
  asideRule();
  el.removeAttribute(ASIDE);
  const computed = getComputedStyle(el);
  const image = computed.backgroundImage;
  if (!paint) {
    if (/url\(/.test(image)) el.setAttribute(ASIDE, '');
    return;
  }
  el.setAttribute(ASIDE, '');
  const fit = fitOf(computed.backgroundSize);
  const position = computed.backgroundPosition;
  if (computed.position === 'static') writeInline(el, 'position', 'relative');
  writeInline(el, 'isolation', 'isolate');
  // As the browser paints a background: positioned in the background-origin
  // box, drawn within the background-clip box and its curve.
  const area = boxes(el, computed);
  const origin = area[firstLayer(computed.backgroundOrigin, 'padding-box')];
  const clipBox = firstLayer(computed.backgroundClip, 'border-box');
  const clipArea = area[clipBox];
  const frame = { width: origin.width, height: origin.height };
  const url = /url\(["']?([^"')]+)["']?\)/.exec(image)?.[1];
  const box = pictureBox(frame, turn, fit, url ? imageSize(new URL(url, location.href).href) : null);
  const aligned = turnedPosition(parsePosition(position), turn);
  const offset = box.exact && turn % 90 === 0 ? positionOffset(frameInPictureAxes(frame, turn), box, aligned) : { x: 0, y: 0 };
  const layer = state.layer; const inner = state.inner;
  const outer = layoutSize(el, computed);
  const radii = cornerRadii(computed, outer.width, outer.height, clipBox);
  // The picture's centre, in the layer's own coordinates.
  const cx = origin.left + origin.width / 2 - clipArea.left; const cy = origin.top + origin.height / 2 - clipArea.top;
  // Under the slot's content (z-index -1 in the slot's own stacking context).
  // Every declaration important and inline: a board's own rules for a slot's
  // children (`.seal.has-img>div{display:none}`) must not reach the picture.
  layer.style.cssText = important(`display:block;visibility:inherit;opacity:1;transform:none;filter:none;clip-path:none;float:none;transition:none;animation:none;`
    + `position:absolute;left:${clipArea.left}px;top:${clipArea.top}px;width:${clipArea.width}px;height:${clipArea.height}px;min-width:0;min-height:0;max-width:none;max-height:none;margin:0;padding:0;border:0;box-sizing:border-box;background:none;overflow:hidden;pointer-events:none;z-index:-1;`
    + `border-radius:${radii.map(r => `${r[0]}px`).join(' ')} / ${radii.map(r => `${r[1]}px`).join(' ')};`);
  inner.style.cssText = important(`display:block;visibility:inherit;opacity:1;filter:none;clip-path:none;float:none;transition:none;animation:none;min-width:0;min-height:0;max-width:none;max-height:none;`
    + `position:absolute;left:${cx - box.width / 2}px;top:${cy - box.height / 2}px;margin:0;padding:0;border:0;box-sizing:border-box;`
    + `width:${box.width}px;height:${box.height}px;`
    + `transform:rotate(${turn}deg) translate(${offset.x}px, ${offset.y}px);`
    + `background-color:transparent;background-repeat:no-repeat;background-size:${fit === 'fill' ? '100% 100%' : fit};background-position:${box.exact ? 'center' : `${aligned.x * 100}% ${aligned.y * 100}%`};`);
  if (image !== 'none') inner.style.setProperty('background-image', image, 'important');
  if (layer.parentNode !== el) el.insertBefore(layer, el.firstChild);
}
type Area = { left: number; top: number; width: number; height: number };
/** The element's transitions less any on transform or clip-path ('all' keeps its opacity fade). */
function withoutTransformTransition(computed: CSSStyleDeclaration) {
  const list = (v: string) => String(v || '').split(',').map(x => x.trim());
  const props = list(computed.transitionProperty); const durations = list(computed.transitionDuration);
  const timings = String(computed.transitionTimingFunction || '').split(/,(?![^(]*\))/).map(x => x.trim()); const delays = list(computed.transitionDelay);
  const kept: string[] = [];
  props.forEach((prop, i) => {
    const name = prop === 'all' ? 'opacity' : prop;
    if (!name || name === 'none' || /transform|clip-path/.test(name)) return;
    kept.push(`${name} ${durations[i % durations.length] || '0s'} ${timings[i % timings.length] || 'ease'} ${delays[i % delays.length] || '0s'}`);
  });
  return kept.length ? kept.join(', ') : 'none';
}
/** `a:b;c:d;` → `a:b !important;c:d !important;` (values here never contain `;`). */
function important(css: string) { return css.split(';').filter(Boolean).map(d => `${d} !important`).join(';') + ';'; }
/** The border box's layout size with its fractions (offsetWidth rounds; a transform does not count). */
function layoutSize(el: HTMLElement, computed: CSSStyleDeclaration): Size {
  const w = parseFloat(computed.width); const h = parseFloat(computed.height);
  if (!(w >= 0) || !(h >= 0)) return { width: el.offsetWidth, height: el.offsetHeight };
  if (computed.boxSizing === 'border-box') return { width: w, height: h };
  const b = sides(computed, 'border-', '-width'); const p = sides(computed, 'padding-', '');
  return { width: w + b.left + b.right + p.left + p.right, height: h + b.top + b.bottom + p.top + p.bottom };
}
type BoxName = 'border-box' | 'padding-box' | 'content-box';
function firstLayer(value: string, fallback: BoxName): BoxName {
  const first = String(value || '').split(',')[0].trim();
  return first === 'border-box' || first === 'padding-box' || first === 'content-box' ? first : fallback;
}
function sides(computed: CSSStyleDeclaration, prefix: string, suffix: string) {
  const px = (side: string) => parseFloat(computed.getPropertyValue(`${prefix}${side}${suffix}`)) || 0;
  return { top: px('top'), right: px('right'), bottom: px('bottom'), left: px('left') };
}
/** The slot's three boxes in layout pixels, relative to its padding box (where an absolute child's 0,0 is). */
function boxes(el: HTMLElement, computed: CSSStyleDeclaration): Record<BoxName, Area> {
  const b = sides(computed, 'border-', '-width'); const p = sides(computed, 'padding-', '');
  const size = layoutSize(el, computed);
  const padding = { left: 0, top: 0, width: Math.max(0, size.width - b.left - b.right), height: Math.max(0, size.height - b.top - b.bottom) };
  return {
    'border-box': { left: -b.left, top: -b.top, width: size.width, height: size.height },
    'padding-box': padding,
    'content-box': { left: p.left, top: p.top, width: Math.max(0, padding.width - p.left - p.right), height: Math.max(0, padding.height - p.top - p.bottom) },
  };
}
/** A box's corner radii: the outer radii less the borders (and padding) between (CSS backgrounds §5.3), percentages resolved. */
function cornerRadii(computed: CSSStyleDeclaration, width: number, height: number, box: BoxName): [number, number][] {
  const length = (value: string | undefined, of: number) => !value ? 0 : /%$/.test(value) ? (parseFloat(value) / 100) * of : parseFloat(value) || 0;
  const b = sides(computed, 'border-', '-width'); const p = sides(computed, 'padding-', '');
  const less = (side: 'top' | 'right' | 'bottom' | 'left') => box === 'border-box' ? 0 : b[side] + (box === 'content-box' ? p[side] : 0);
  return [['top', 'left'], ['top', 'right'], ['bottom', 'right'], ['bottom', 'left']].map(corner => {
    const v = corner[0] as 'top' | 'bottom'; const h = corner[1] as 'left' | 'right';
    const parts = computed.getPropertyValue(`border-${v}-${h}-radius`).trim().split(/\s+/);
    const rx = length(parts[0], width); const ry = parts.length > 1 ? length(parts[1], height) : length(parts[0], height);
    return [Math.max(0, rx - less(h)), Math.max(0, ry - less(v))];
  });
}
function turnPicture(el: HTMLElement, media: HTMLElement[], turn: number) {
  // Container slots: a picture element inside wins over the slot's own
  // background (the native carousel sets the slot's background aside itself).
  const pictures = media.filter(m => !m.closest('[data-educms-turned-picture]'));
  if (pictures.length) {
    turnBackground(el, turn, false);
    pictures.forEach(m => turnMedia(m, turn));
  } else turnBackground(el, turn);
}
function readInitial() {
  try {
    const params = new URLSearchParams(location.search);
    for (const key of ['mediaStyles', 'img', 'video'] as const) {
      const encoded = params.get(key);
      if (!encoded) continue;
      const value = JSON.parse(decodeURIComponent(escape(atob(encoded.replace(/-/g, '+').replace(/_/g, '/')))));
      if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
      if (key === 'mediaStyles') mediaStyles = value;
      else { currentSources[key] = value; Object.keys(value).forEach(slot => seenSources[key].add(slot)); }
    }
  } catch { /* Keep the authored design when an override cannot be decoded. */ }
}
function safeMediaSource(value: unknown): string | undefined {
  const raw = typeof value === 'string' ? value : Array.isArray(value) && typeof value[0] === 'string' ? value[0] : '';
  if (!raw.trim()) return '';
  // Checked as an absolute address, written as given: the boards on screens
  // were built before this check and write the address as given (a relative
  // authored poster stays relative on Undo) — the check must not change that.
  try {
    const url = new URL(raw.trim(), location.href);
    if (url.protocol === 'https:' || url.protocol === 'http:' || url.protocol === 'blob:') return raw;
    if (url.protocol === 'data:' && /^data:(image|video)\//i.test(url.href)) return raw;
    if (url.protocol === 'file:' && location.protocol === 'file:') return raw;
  } catch { /* Invalid media cannot replace the authored image. */ }
  return undefined;
}
function paintSources(data: { img?: Record<string, unknown>; video?: Record<string, unknown> }, newNodesOnly = false) {
  slots().forEach(el => {
    if (newNodesOnly && paintedSourceNodes.has(el)) return;
    const posterKey = el.getAttribute('data-posterslot');
    if (posterKey && data.img && posterKey in data.img) {
      const poster = safeMediaSource(data.img[posterKey]);
      if (poster === undefined) return;
      if (poster) el.setAttribute('poster', poster); else el.removeAttribute('poster');
      paintedSourceNodes.add(el);
    }
    const video = el.hasAttribute('data-videoslot');
    const map = video ? data.video : data.img;
    const key = keyOf(el);
    if (!map || !(key in map)) return;
    // The native carousel adapter owns its roots, playlists and timers.
    if (!video && document.documentElement.dataset.nativeCarousels === 'true') return;
    const source = safeMediaSource(map[key]);
    if (source === undefined) return;
    const media = video ? (el.matches('video') ? el as HTMLVideoElement : el.querySelector('video')) : el.matches('img') ? el as HTMLImageElement : el.querySelector('img');
    if (media) {
      if (media.getAttribute('src') !== source) { if (source) media.setAttribute('src', source); else media.removeAttribute('src'); if (media instanceof HTMLVideoElement) media.load(); }
    } else if (!video) el.style.backgroundImage = source ? `url(${JSON.stringify(source)})` : '';
    if (!video) { el.classList.toggle('has-img', !!source); if (source) el.setAttribute('data-has-image', 'true'); else el.removeAttribute('data-has-image'); }
    paintedSourceNodes.add(el);
  });
}
addEventListener('message', event => {
  if (event.source !== parent || !event.data || typeof event.data !== 'object') return;
  const data = event.data;
  if (data.type === 'educms-media-request') announce();
  if (data.type === 'educms-edit-mode') editing = data.on === true;
  if (data.type === 'educms-overrides') {
    // Existing shims interpret a missing key as "leave it alone". Expand
    // keys removed by Undo to the authored source before those handlers run.
    rememberSources();
    for (const map of ['img', 'video'] as const) {
      if (!data[map] || typeof data[map] !== 'object') continue;
      Object.keys(data[map]).forEach(key => seenSources[map].add(key));
      for (const key of seenSources[map]) if (!(key in data[map])) data[map][key] = sourceDefaults.get(key) || '';
      currentSources[map] = { ...data[map] };
    }
    paintSources(currentSources);
    if (data.mediaStyles && typeof data.mediaStyles === 'object') mediaStyles = data.mediaStyles;
    apply();
    Promise.resolve().then(() => { paintSources(currentSources); apply(); }); // after legacy source painters
    settleMedia();
  }
}, true);
// This runs before legacy element handlers. Keep their click-to-edit message
// for the panel, and announce our typed selection even on older menu shims.
document.addEventListener('click', event => {
  if (!editing) return;
  const target = (event.target as Element | null)?.closest<HTMLElement>(selector);
  if (!target || !slots().includes(target)) return;
  const nestedField = (event.target as Element | null)?.closest('[data-field],[data-action]');
  if (nestedField && nestedField !== target && target.contains(nestedField)) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  parent.postMessage({ type: 'educms-media-select', key: keyOf(target) }, '*');
  parent.postMessage({ type: 'educms-field-click', key: keyOf(target), kind: target.hasAttribute('data-videoslot') ? 'video' : 'img' }, '*');
}, true);
function ready() {
  rememberAuthoredStyles(); rememberSources(); readInitial(); paintSources(currentSources); apply(); announce();
  Promise.resolve().then(() => { paintSources(currentSources); apply(); });
  settleMedia();
  // Kiosk screen swaps and native carousels create new media nodes later.
  new MutationObserver(() => {
    rememberAuthoredStyles(); rememberSources();
    // Repaint new kiosk screens, without resetting an existing carousel's
    // current slide on every unrelated clock/text DOM update.
    paintSources(currentSources, true);
    if (Object.keys(mediaStyles).length) apply();
    if (editing) announce();
  }).observe(document.body, { childList: true, subtree: true });
}
// The injected companion follows the authored body, before DOMContentLoaded
// listeners apply URL overrides. Also retry at ready for dynamically born slots.
rememberAuthoredStyles(); rememberSources();
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', ready, true); else ready();
