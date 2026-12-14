// Where a moved text goes, and the one rule for putting it there.
//
// Shared by two scripts that run in the board's own document:
//  - homebuilder-text-first-paint.ts, inlined into the board, which places a
//    saved move before the board is first painted;
//  - homebuilder-text-layout.ts, in the board's last script
//    (_native-image-carousel.js), which places it again when the editor sends
//    new text styles and which runs the drag, arrow keys and Undo.
// Both must compose the offset with the SAME base transform, so the base is
// read once per element — by whichever script places it first — and kept on
// the element, where the other finds it.

export type AuthoredTransform = { value: string; priority: string; base: string };
type Placed = HTMLElement & { __educmsTextAuthored?: AuthoredTransform };

/** A saved offset in design pixels; anything that is not a finite number is no move. */
export function textOffset(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) ? Math.max(-16000, Math.min(16000, v)) : 0;
}

/** The texts an operator can move: every field on the stage except pictures, hidden blocks and controls. */
export function movableTextFields(stage: ParentNode): HTMLElement[] {
  return Array.from(stage.querySelectorAll<HTMLElement>("[data-field]"))
    .filter(el => !el.closest("[hidden],[data-controls]") && !el.hasAttribute("data-imgslot"));
}

/** The text styles a board was given in its address (`?textStyles=`, base64url JSON); {} when absent or unreadable. */
export function readTextStylesParam(search: string): Record<string, unknown> {
  try {
    const raw = new URLSearchParams(search).get("textStyles") || "";
    const parsed = JSON.parse(decodeURIComponent(escape(atob(raw.replace(/-/g, "+").replace(/_/g, "/")))));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

/** Only object entries are styles; anything else in the map is ignored. */
export function styleEntries(next: Record<string, unknown>): Record<string, Record<string, unknown>> {
  const styles: Record<string, Record<string, unknown>> = {};
  const map = (next || {}) as Record<string, unknown>;
  // Object.keys, not destructured entries: esbuild cannot lower destructuring
  // for the Safari 12 target this inline script is built for.
  for (const key of Object.keys(map)) {
    const value = map[key];
    if (value && typeof value === "object" && !Array.isArray(value)) styles[key] = value as Record<string, unknown>;
  }
  return styles;
}

export function isPlaced(el: HTMLElement): boolean {
  return !!(el as Placed).__educmsTextAuthored;
}

function computedBase(el: HTMLElement): string {
  const animation = el.style.getPropertyValue("animation");
  const animationPriority = el.style.getPropertyPriority("animation");
  el.style.setProperty("animation", "none", "important");
  const base = getComputedStyle(el).transform;
  if (animation) el.style.setProperty("animation", animation, animationPriority);
  else el.style.removeProperty("animation");
  return base === "none" ? "" : base;
}

/**
 * Read a placed text's base transform again, as it is now, with its authored
 * transform back in place for the reading. The first-paint placement reads the
 * base before the board's own scripts have sized and fitted it; the last
 * script calls this where it always read it, so the final transform is the one
 * it always computed. (No field on the photo boards has a base transform, so
 * today both readings are empty and nothing moves.)
 */
export function rereadBase(el: HTMLElement): void {
  const original = (el as Placed).__educmsTextAuthored;
  if (!original) return;
  const value = el.style.getPropertyValue("transform");
  const priority = el.style.getPropertyPriority("transform");
  if (original.value) el.style.setProperty("transform", original.value, original.priority);
  else el.style.removeProperty("transform");
  original.base = computedBase(el);
  if (value) el.style.setProperty("transform", value, priority);
  else el.style.removeProperty("transform");
}

/**
 * Put a text at (x, y) design pixels from where the board drew it. The
 * element's own inline transform and its computed base transform (read with
 * its animation switched off) are recorded the first time, so (0, 0) gives the
 * authored transform back and a move composes with the authored base.
 */
export function placeText(el: HTMLElement, x: number, y: number): void {
  const placed = el as Placed;
  if (!placed.__educmsTextAuthored) {
    const value = el.style.getPropertyValue("transform");
    const priority = el.style.getPropertyPriority("transform");
    placed.__educmsTextAuthored = { value, priority, base: computedBase(el) };
  }
  const original = placed.__educmsTextAuthored;
  if (x || y) {
    el.style.setProperty("transform", "translate(" + x + "px," + y + "px) " + original.base, "important");
    keepMoveOverOwnAnimations(el);
  }
  else if (original.value) el.style.setProperty("transform", original.value, original.priority);
  else el.style.removeProperty("transform");
}

/**
 * An important inline transform outranks a CSS animation of `transform` in
 * the cascade, and Chromium shows it so; WebKit lets the animation win while
 * it runs. A moved text with its own reveal animation (the photo boards'
 * `reveal`, 1.8 s, which slides a text up 18 px while it fades in) was then
 * drawn at its original place in WebKit until the animation ended, and
 * jumped. So `transform` is taken out of the element's own animations: what
 * Chromium shows already — the fade stays, the move holds. Needs Web
 * Animations (Safari 13.1+, Chromium 84+); without it nothing changes, which
 * is right on Chromium 83, where the cascade already holds.
 */
function keepMoveOverOwnAnimations(el: HTMLElement): void {
  if (typeof el.getAnimations !== "function") return;
  try {
    el.getAnimations().forEach(animation => {
      const effect = animation.effect as KeyframeEffect | null;
      if (!effect || typeof effect.getKeyframes !== "function" || typeof effect.setKeyframes !== "function") return;
      const frames = effect.getKeyframes();
      if (!frames.some(frame => "transform" in frame)) return;
      effect.setKeyframes(frames.map(frame => {
        const kept: Record<string, unknown> = {};
        Object.keys(frame).forEach(key => { if (key !== "transform" && key !== "computedOffset") kept[key] = frame[key]; });
        return kept as Keyframe;
      }));
    });
  } catch {
    /* an engine that refuses: the old behaviour */
  }
}
