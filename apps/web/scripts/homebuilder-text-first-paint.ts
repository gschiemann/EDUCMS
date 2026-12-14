// A moved text is never drawn where the board first put it.
//
// The photo boards (homebuilder, brookfield) let an operator drag a text; the
// move travels in the board's address (`?textStyles=`) and used to be applied
// only by the board's LAST script, `_native-image-carousel.js`, loaded by
// `<script src>` at the end of the body. Until that file arrived and ran, the
// browser painted the text at its original place, then it jumped — on a
// screen, in Preview, and in the editor on every text-style edit (each edit
// loads the board's frame again).
//
// inject-text-first-paint.cjs bakes this into the board in two parts:
//  1. At the top of <head>, before any body is parsed: for every text with a
//     saved move, a style rule holds it unpainted (visibility only — layout
//     and the board's auto-fit measure exactly as before).
//  2. Placement — the texts are placed (homebuilder-text-place.ts, the same
//     rule the editing script uses) and the hold is released — at the
//     microtask checkpoint right after the board's first body script (the one
//     that sizes the stage, applies the theme and fits the text), observed
//     from the <head> script; an inline call right after that script is the
//     fallback. When the last script runs it reads each placed text's base
//     transform again where it always did (rereadBase), so the final
//     transform is the one it always computed.
// Nothing between the two parts loads from the network; the hold lasts only
// as long as the parser takes to read the body's markup and run the board's
// sizing script.
//
// Failure direction: a text is never left unpainted. Placement releases the
// hold even when it throws; if placement never runs (no observer and no
// inline call, or the document stalls before reaching them), the hold is released
// after HOLD_BOUND_MS and the text shows at its original place — the old
// behaviour — until the last script places it. Texts without a saved move are
// not touched: no rule names them, and without any move nothing is added at
// all. Runs on Chromium 83: transform (not the newer `translate` property),
// no `inset`, no flex `gap`; esbuild lowers syntax to chrome83/safari12.
import { movableTextFields, placeText, readTextStylesParam, styleEntries, textOffset } from "./homebuilder-text-place";

/** How long a moved text may stay unpainted if placement never runs. See the handoff for the reasoning. */
export const HOLD_BOUND_MS = 1500;

type Win = Window & { __educmsPlaceMovedText?: () => void };

(function () {
  try {
    const styles = styleEntries(readTextStylesParam(location.search));
    const moved = Object.keys(styles).filter(key => textOffset(styles[key].offsetX) || textOffset(styles[key].offsetY));
    if (!moved.length) return;
    const quote = (key: string) => '"' + key.replace(/["\\]/g, "\\$&").replace(/[\n\r\f]/g, "\\a ") + '"';
    const hold = document.createElement("style");
    hold.setAttribute("data-educms-text-hold", "");
    hold.textContent = moved.map(key => ".stage [data-field=" + quote(key) + "]").join(",") + "{visibility:hidden!important}";
    const release = () => { if (hold.parentNode) hold.parentNode.removeChild(hold); };
    // Set here, at the top of <head>, before the gallery's freeze mode wraps
    // (and later clears) every timer the board sets — and before the hold
    // exists, so there is never a hold without its release.
    window.setTimeout(release, HOLD_BOUND_MS);
    (document.head || document.documentElement).appendChild(hold);
    let placed = false;
    const place = () => {
      if (placed) return;
      placed = true;
      if (watch) watch.disconnect();
      try {
        const stage = document.querySelector<HTMLElement>(".stage");
        if (!stage) return;
        movableTextFields(stage).forEach(el => {
          const style = styles[el.dataset.field!];
          const x = textOffset(style && style.offsetX), y = textOffset(style && style.offsetY);
          if (x || y) placeText(el, x, y);
        });
      } finally {
        release();
      }
    };
    // Placed at the microtask checkpoint that follows the board's first body
    // script — the one that sizes the stage (`--stage-scale`), applies the
    // theme and fits the text — so nothing the parser could pause on sits
    // between that script and the placement. (A separate script placed before
    // the board's sizing script forced a layout there, and Chromium then
    // painted one frame of the unscaled stage.) The inline call the injector
    // puts after that script is the fallback; whichever comes first places.
    const watch = typeof MutationObserver === "function" ? new MutationObserver(() => {
      const stage = document.querySelector<HTMLElement>(".stage");
      if (stage && stage.style.getPropertyValue("--stage-scale")) place();
    }) : null;
    if (watch) watch.observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ["style"] });
    (window as Win).__educmsPlaceMovedText = place;
  } catch {
    /* no hold was set, or it is released by its timer */
  }
})();
