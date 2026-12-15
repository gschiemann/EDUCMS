package com.educms.player

import android.webkit.WebView
import com.educms.player.display.DisplayConfigStore
import com.educms.player.logging.PlayerLogger

/**
 * Remote-control navigation for the URL overlay WebView (third-party pages).
 *
 * Operator (2026-05-07): "when I use the Goodview CMS player and push a URL,
 * the remote control is able to essentially tab around the website so I can
 * select buttons without a mouse or keyboard ... Our player doesn't do that at
 * all." Android System WebView does not honour Chromium's spatial-navigation
 * flag for us, so a JS shim is injected after each page load. It:
 *
 *   1. moves focus geometrically among visible focusable elements on the
 *      D-pad (direction cone + axis bias), with a visible focus ring;
 *   2. when no focusable target lies in that direction, scrolls the page's
 *      overflowing scroller instead — the focused element's own scroller
 *      first, else the largest one, including inside a same-origin iframe
 *      (a spreadsheet's sheet viewport);
 *   3. hands the remote's OK to the shared OK core (`vosOk`, byte-identical
 *      to the proxy shim's copy in `apps/api/src/proxy/spatial-nav-shim.ts`,
 *      pinned by `spatial-nav-shim.spec.ts`):
 *        - a real OK keydown on a page control is NEVER cancelled. A cancelled
 *          keydown makes the browser skip the keypress, and some controls
 *          listen to keypress only — Google's "No thanks" (a
 *          `span[role=button]` with keypress and touch listeners, no click
 *          listener) ignored OK for exactly that reason while this shim
 *          cancelled the keydown and called `el.click()`;
 *        - when no trusted keypress follows the keydown, one synthetic
 *          keypress (Enter, keyCode/which/charCode 13) goes to the focused
 *          element;
 *        - `el.click()` is the last resort, only when nothing shows the page
 *          handled the key (keydown/keypress/keyup default prevented,
 *          propagation stopped before our last window listener, a DOM change
 *          made by the page's handler, the element removed, focus moved, a
 *          click already dispatched, navigation started);
 *        - links, buttons, input buttons and summary take the browser's own
 *          activation (a click is added only when none happened);
 *          checkbox / radio are toggled once (their Enter keydown is the one
 *          OK keydown that is cancelled — Enter on a checkbox would submit its
 *          form); a select and every text field are left to the browser.
 *      Chromium (WebView 95) turns DPAD_CENTER into keydown key "Enter",
 *      keyCode 13, then a keypress with charCode 13 unless the keydown was
 *      cancelled — the source lines are in
 *      docs/handoffs/2026-12-15-remote-ok-presses-page-buttons.md;
 *   4. fits a page that is wider than the screen to its width (CSS zoom on the
 *      document, per same-origin document; never up; never below half size;
 *      measured twice: at injection and once after late layout). Kill switch:
 *      the manifest's `display.webpageFit: false` (`PLAYER_WEBPAGE_FIT` on the
 *      API) — the fit code then never runs, today's behaviour exactly;
 *   5. Back is left to the Activity (unchanged).
 *
 * Idempotent: the script bails if `window.__eduCmsSpatialNav` is set.
 * Targeted ONLY at the URL overlay — never the player's own page.
 */
object SpatialNavigation {

    /** The literal the kill switch replaces. Present exactly once in [SHIM_JS]. */
    internal const val FIT_ON_TOKEN = "var FIT_ON = true; /*VOS-FIT-FLAG*/"
    internal const val FIT_OFF_TOKEN = "var FIT_ON = false; /*VOS-FIT-FLAG*/"

    /**
     * Inject the shim. Call from `WebViewClient.onPageFinished`. The fit is on
     * unless the manifest's display block switched it off on this screen;
     * an unreadable config leaves it on (the fit can only shrink a page that
     * overflows, never hide content).
     */
    fun inject(webView: WebView) {
        try {
            val fitDisabled = runCatching { DisplayConfigStore.load(webView.context).webpageFitDisabled }.getOrDefault(false)
            webView.evaluateJavascript(script(fitEnabled = !fitDisabled), null)
        } catch (ex: Exception) {
            PlayerLogger.w("SpatialNavigation", "inject failed: ${ex.message}")
        }
    }

    /** The script for one injection. Pure, so the kill switch has a JVM test. */
    fun script(fitEnabled: Boolean): String =
        if (fitEnabled) SHIM_JS else SHIM_JS.replace(FIT_ON_TOKEN, FIT_OFF_TOKEN)

    /**
     * The JS shim: ES5, no dependencies, no fetches. It is extracted verbatim
     * from this file by `apps/web/tests/e2e/remote-ok-page-controls.spec.ts`
     * and run in Chromium and WebKit, so keep it ONE raw string literal, with
     * no dollar sign and no backtick in it.
     */
    internal val SHIM_JS = """
(function() {
  if (window.__eduCmsSpatialNav) return;
  window.__eduCmsSpatialNav = true;
  try {
    var FIT_ON = true; /*VOS-FIT-FLAG*/
/*VOS-REMOTE-OK-CORE:BEGIN*/
// The remote's OK, one behaviour for every web page on our screens.
// The page's own key handling runs first: a real OK keydown on a page control
// is never cancelled (a cancelled keydown means the browser sends no keypress,
// and some controls listen to keypress only). When no trusted keypress follows,
// one synthetic keypress goes to the focused element. A click is the last
// resort, only when nothing shows the page handled the key. Native controls
// take the browser's own activation. Text fields are never touched.
// ES5 only (Chromium 83 / old system WebViews). No dollar sign, no backtick.
var vosOk = (function () {
  var NAMED = { 'Enter': 13, 'NumpadEnter': 13, 'Select': 13, 'Accept': 13, ' ': 32, 'Spacebar': 32 };
  var cyc = null;
  var mo = null;
  var enabled = function () { return true; };
  var DECIDE_MS = 800;

  function okCode(e) {
    if (!e) return 0;
    var k = e.key;
    var c = e.keyCode || e.which || 0;
    if (k && Object.prototype.hasOwnProperty.call(NAMED, k)) return NAMED[k];
    if (!k || k === 'Unidentified') {
      if (c === 13 || c === 23 || c === 66) return 13;
    }
    return 0;
  }

  // text: never touched. select: the browser's own. check: toggled once by us.
  // native: the browser activates it on Enter. custom: everything else.
  function kind(el) {
    if (!el || el.nodeType !== 1) return 'none';
    if (el.isContentEditable) return 'text';
    var tag = (el.tagName || '').toLowerCase();
    if (tag === 'textarea') return 'text';
    if (tag === 'select') return 'select';
    if (tag === 'input') {
      var t = (el.getAttribute('type') || 'text').toLowerCase();
      if (t === 'checkbox' || t === 'radio') return 'check';
      if (t === 'button' || t === 'submit' || t === 'reset' || t === 'image') return 'native';
      return 'text';
    }
    if (tag === 'button' || tag === 'summary') return 'native';
    if ((tag === 'a' || tag === 'area') && el.hasAttribute('href')) return 'native';
    return 'custom';
  }

  function isOurs(node) {
    var n = node;
    while (n && n.nodeType !== 1) n = n.parentNode;
    return !!(n && n.id && String(n.id).indexOf('__edu-cms-') === 0);
  }

  // A DOM change made while the page handled the key is evidence it acted.
  // Class, style and data-* changes are not: focus-visible helpers make them
  // on every keydown.
  function significant(records) {
    for (var i = 0; i < records.length; i++) {
      var r = records[i];
      if (isOurs(r.target)) continue;
      if (r.type === 'attributes') {
        var a = r.attributeName || '';
        if (a === 'class' || a === 'style' || a.indexOf('data-') === 0) continue;
      }
      return true;
    }
    return false;
  }

  // Records reach the observer's callback at each microtask checkpoint (after
  // every page listener), so the callback keeps them until we look.
  var seen = [];
  function drain() {
    var out = seen;
    seen = [];
    try { if (mo) out = out.concat(mo.takeRecords()); } catch (e) {}
    return out;
  }
  function discard() { drain(); }
  function collect(c) {
    try { if (significant(drain())) c.mutated = true; } catch (e) {}
  }

  function handled(c) {
    if (c.down && (c.down.defaultPrevented || !c.downReached)) return true;
    if (c.press && (c.press.defaultPrevented || !c.pressReached)) return true;
    if (c.up && (c.up.defaultPrevented || !c.upReached)) return true;
    if (c.synthPrevented || c.mutated || c.clicked || c.navigated) return true;
    if (!c.el.isConnected) return true;
    if (document.activeElement !== c.el) return true;
    if (String(location.href) !== c.href) return true;
    return false;
  }

  // Keep our bubble listeners last on window, so a page listener added after
  // ours still runs before we look.
  function relast(type, fn) {
    window.removeEventListener(type, fn, false);
    window.addEventListener(type, fn, false);
  }

  function makeKey(type, code) {
    var key = code === 32 ? ' ' : 'Enter';
    var ev;
    try {
      ev = new KeyboardEvent(type, { key: key, code: code === 32 ? 'Space' : 'Enter', bubbles: true, cancelable: true, view: window });
    } catch (e) {
      ev = document.createEvent('Event');
      ev.initEvent(type, true, true);
      try { ev.key = key; } catch (e2) {}
    }
    var props = { keyCode: code, which: code, charCode: type === 'keypress' ? code : 0 };
    for (var p in props) {
      try { Object.defineProperty(ev, p, { get: (function (v) { return function () { return v; }; })(props[p]) }); } catch (e3) {}
    }
    return ev;
  }

  function finish(c) {
    if (!c || c.done) return;
    c.done = true;
    if (c.timer) { clearTimeout(c.timer); c.timer = null; }
    if (cyc === c) cyc = null;
    collect(c);
    if (c.kind === 'check') return;
    if (!handled(c)) {
      try { c.el.click(); } catch (e) {}
    }
  }

  function afterDown(c) {
    if (c.done || c.press || c.kind !== 'custom') return;
    if (handled(c)) return;
    // No trusted keypress followed the keydown: deliver one.
    var ev = makeKey('keypress', c.code);
    discard();
    c.synth = true;
    try { if (!c.el.dispatchEvent(ev)) c.synthPrevented = true; } catch (e) {}
    c.synth = false;
    collect(c);
  }

  function onDownBubble(e) { if (cyc && e === cyc.down) { cyc.downReached = true; collect(cyc); } }
  function onPressBubble(e) { if (cyc && e === cyc.press) { cyc.pressReached = true; collect(cyc); } }
  function onUpBubble(e) {
    if (cyc && e === cyc.up) {
      cyc.upReached = true;
      collect(cyc);
      var c = cyc;
      setTimeout(function () { finish(c); }, 0);
    }
  }

  function onKeydown(e) {
    if (!e.isTrusted || !enabled()) return;
    var code = okCode(e);
    if (!code) return;
    var el = document.activeElement;
    if (!el || el === document.body || el === document.documentElement) return;
    var k = kind(el);
    if (k === 'text' || k === 'select' || k === 'none') return;
    if (e.repeat) {
      if (cyc && cyc.kind === 'check') e.preventDefault();
      return;
    }
    if (cyc) finish(cyc);
    var c = { el: el, kind: k, code: code, down: e, href: String(location.href) };
    cyc = c;
    if (k === 'check') {
      // Enter on a checkbox would submit its form; the remote's OK means toggle.
      e.preventDefault();
      try { el.click(); } catch (e1) {}
      c.timer = setTimeout(function () { finish(c); }, DECIDE_MS);
      return;
    }
    discard();
    relast('keydown', onDownBubble);
    relast('keypress', onPressBubble);
    relast('keyup', onUpBubble);
    setTimeout(function () { afterDown(c); }, 0);
    c.timer = setTimeout(function () { finish(c); }, DECIDE_MS);
  }

  function onKeypress(e) {
    if (!cyc || cyc.synth || !e.isTrusted || cyc.press || cyc.kind === 'check') return;
    if (!okCode(e) && e.charCode !== 13 && e.charCode !== 32) return;
    cyc.press = e;
    discard();
    relast('keypress', onPressBubble);
  }

  function onKeyup(e) {
    if (!cyc || !e.isTrusted || !okCode(e)) return;
    if (cyc.kind === 'check') {
      e.preventDefault();
      finish(cyc);
      return;
    }
    cyc.up = e;
    collect(cyc);
    discard();
    relast('keyup', onUpBubble);
  }

  function onClick() { if (cyc && !cyc.done) cyc.clicked = true; }
  function onLeave() { if (cyc) cyc.navigated = true; }

  // The OK forwarded by a parent page (no real key event reached this
  // document): the same evidence rules, with synthetic key events.
  function command() {
    var el = document.activeElement;
    if (!el || el === document.body || el === document.documentElement) return false;
    var k = kind(el);
    if (k === 'text' || k === 'select' || k === 'none') return false;
    if (cyc) finish(cyc);
    if (k === 'native' || k === 'check') {
      try { el.click(); } catch (e) {}
      return true;
    }
    var c = { el: el, kind: k, code: 13, href: String(location.href), downReached: true, pressReached: true, upReached: true };
    cyc = c;
    discard();
    c.synth = true;
    var types = ['keydown', 'keypress', 'keyup'];
    for (var i = 0; i < types.length; i++) {
      try { if (!el.dispatchEvent(makeKey(types[i], 13))) c.synthPrevented = true; } catch (e2) {}
      collect(c);
      if (handled(c)) break;
    }
    c.synth = false;
    setTimeout(function () { finish(c); }, 0);
    return true;
  }

  function install(isEnabled) {
    if (typeof isEnabled === 'function') enabled = isEnabled;
    try {
      mo = new MutationObserver(function (records) {
        if (cyc && seen.length < 500) seen = seen.concat(records);
      });
      mo.observe(document.documentElement, { childList: true, subtree: true, attributes: true, characterData: true });
    } catch (e) { mo = null; }
    window.addEventListener('keydown', onKeydown, true);
    window.addEventListener('keypress', onKeypress, true);
    window.addEventListener('keyup', onKeyup, true);
    window.addEventListener('keydown', onDownBubble, false);
    window.addEventListener('keypress', onPressBubble, false);
    window.addEventListener('keyup', onUpBubble, false);
    window.addEventListener('click', onClick, true);
    window.addEventListener('beforeunload', onLeave, true);
    window.addEventListener('pagehide', onLeave, true);
  }

  return { install: install, okCode: okCode, kind: kind, command: command };
})();
/*VOS-REMOTE-OK-CORE:END*/

    var FOCUS_SEL = [
      'a[href]',
      'button:not([disabled])',
      'input:not([disabled]):not([type="hidden"])',
      'select:not([disabled])',
      'textarea:not([disabled])',
      '[tabindex]:not([tabindex="-1"])',
      '[role="button"]',
      '[role="link"]',
      '[role="menuitem"]',
      '[role="tab"]',
      '[contenteditable="true"]'
    ].join(',');

    // Visible focus ring, inserted once.
    var styleId = '__edu-cms-spatial-nav-style';
    if (!document.getElementById(styleId)) {
      var s = document.createElement('style');
      s.id = styleId;
      s.textContent = ''
        + '*:focus, *:focus-visible {'
        + '  outline: 3px solid #4f46e5 !important;'
        + '  outline-offset: 2px !important;'
        + '  box-shadow: 0 0 0 5px rgba(79, 70, 229, 0.35) !important;'
        + '}';
      (document.head || document.documentElement).appendChild(s);
    }

    function isVisible(el) {
      if (!el || !el.getBoundingClientRect) return false;
      var r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return false;
      if (r.bottom < 0 || r.right < 0) return false;
      var vh = window.innerHeight || document.documentElement.clientHeight;
      var vw = window.innerWidth || document.documentElement.clientWidth;
      if (r.top > vh || r.left > vw) return false;
      var st = window.getComputedStyle(el);
      if (st.visibility === 'hidden' || st.display === 'none') return false;
      if (parseFloat(st.opacity) === 0) return false;
      return true;
    }

    function center(r) { return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }

    function candidates() {
      var nodes = document.querySelectorAll(FOCUS_SEL);
      var out = [];
      for (var i = 0; i < nodes.length; i++) {
        if (isVisible(nodes[i])) out.push(nodes[i]);
      }
      return out;
    }

    // Lower = better. Must lie in the direction's cone; secondary axis
    // weighted x3 so up/down do not swing diagonal.
    function score(curRect, candRect, dir) {
      var cur = center(curRect), cand = center(candRect);
      var dx = cand.x - cur.x, dy = cand.y - cur.y;
      var inCone =
        (dir === 'up'    && dy < -1 && Math.abs(dx) <= Math.abs(dy) + 50) ||
        (dir === 'down'  && dy >  1 && Math.abs(dx) <= Math.abs(dy) + 50) ||
        (dir === 'left'  && dx < -1 && Math.abs(dy) <= Math.abs(dx) + 50) ||
        (dir === 'right' && dx >  1 && Math.abs(dy) <= Math.abs(dx) + 50);
      if (!inCone) return Infinity;
      var primary = (dir === 'up' || dir === 'down') ? Math.abs(dy) : Math.abs(dx);
      var secondary = (dir === 'up' || dir === 'down') ? Math.abs(dx) : Math.abs(dy);
      return primary + secondary * 3;
    }

    function pickInitial() {
      var list = candidates();
      if (!list.length) return null;
      list.sort(function(a, b) {
        var ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect();
        if (Math.abs(ra.top - rb.top) > 8) return ra.top - rb.top;
        return ra.left - rb.left;
      });
      return list[0];
    }

    function move(dir) {
      var active = document.activeElement;
      var list = candidates();
      if (!list.length) return false;
      if (!active || active === document.body || list.indexOf(active) === -1) {
        var first = pickInitial();
        if (first) { first.focus(); first.scrollIntoView({block:'nearest', inline:'nearest'}); return true; }
        return false;
      }
      var curR = active.getBoundingClientRect();
      var best = null, bestScore = Infinity;
      for (var i = 0; i < list.length; i++) {
        if (list[i] === active) continue;
        var sc = score(curR, list[i].getBoundingClientRect(), dir);
        if (sc < bestScore) { bestScore = sc; best = list[i]; }
      }
      if (best) {
        best.focus();
        best.scrollIntoView({block:'nearest', inline:'nearest'});
        return true;
      }
      return false;
    }

    // ── same-origin documents (this one, then its iframes, 3 deep) ─────────
    function docsOf(doc, depth) {
      var out = [doc];
      if (depth >= 3) return out;
      var frames = doc.getElementsByTagName('iframe');
      for (var i = 0; i < frames.length; i++) {
        try {
          var d = frames[i].contentDocument;
          if (d && d.documentElement) out = out.concat(docsOf(d, depth + 1));
        } catch (e) {}
      }
      return out;
    }

    // ── D-pad scroll when no focusable target lies in that direction ──────
    function canScroll(el, dir, doc) {
      var vertical = (dir === 'up' || dir === 'down');
      var root = doc.scrollingElement || doc.documentElement;
      if (el !== root) {
        var st = doc.defaultView.getComputedStyle(el);
        var o = vertical ? st.overflowY : st.overflowX;
        if (o !== 'auto' && o !== 'scroll') return false;
      }
      if (vertical) {
        if (el.scrollHeight <= el.clientHeight + 1) return false;
        return dir === 'down' ? (el.scrollTop + el.clientHeight < el.scrollHeight - 1) : (el.scrollTop > 0);
      }
      if (el.scrollWidth <= el.clientWidth + 1) return false;
      return dir === 'right' ? (el.scrollLeft + el.clientWidth < el.scrollWidth - 1) : (el.scrollLeft > 0);
    }

    function findScroller(dir) {
      var doc = document, ae = document.activeElement;
      while (ae && (ae.tagName || '').toLowerCase() === 'iframe') {
        try { doc = ae.contentDocument; ae = doc && doc.activeElement; } catch (e) { break; }
      }
      if (ae && doc && ae !== doc.body && ae !== doc.documentElement) {
        for (var n = ae; n && n.nodeType === 1; n = n.parentNode) {
          if (canScroll(n, dir, doc)) return { el: n, doc: doc };
        }
      }
      var best = null, bestArea = 0;
      var docs = docsOf(document, 0);
      for (var d = 0; d < docs.length; d++) {
        var dd = docs[d];
        var root = dd.scrollingElement || dd.documentElement;
        var list = [root];
        var all = dd.body ? dd.body.getElementsByTagName('*') : [];
        for (var i = 0; i < all.length && i < 4000; i++) list.push(all[i]);
        for (var j = 0; j < list.length; j++) {
          var el = list[j];
          if (!el || !canScroll(el, dir, dd)) continue;
          var area = el === root ? (dd.defaultView.innerWidth * dd.defaultView.innerHeight) : (el.clientWidth * el.clientHeight);
          if (area > bestArea) { bestArea = area; best = { el: el, doc: dd }; }
        }
      }
      return best;
    }

    function scrollDir(dir) {
      var t = findScroller(dir);
      if (!t) return false;
      var el = t.el, doc = t.doc, win = doc.defaultView;
      var root = doc.scrollingElement || doc.documentElement;
      var vertical = (dir === 'up' || dir === 'down');
      var size = el === root ? (vertical ? win.innerHeight : win.innerWidth) : (vertical ? el.clientHeight : el.clientWidth);
      var amt = Math.max(40, Math.round(size * 0.6));
      var dx = 0, dy = 0;
      if (dir === 'up') dy = -amt; else if (dir === 'down') dy = amt; else if (dir === 'left') dx = -amt; else dx = amt;
      try {
        if (el === root) win.scrollBy({ top: dy, left: dx, behavior: 'smooth' });
        else el.scrollBy({ top: dy, left: dx, behavior: 'smooth' });
      } catch (e) {
        if (el === root) win.scrollBy(dx, dy);
        else { el.scrollTop += dy; el.scrollLeft += dx; }
      }
      return true;
    }

    // ── fit a page wider than the screen to its width ─────────────────────
    // Per same-origin document: the narrowest ratio of visible width to
    // content width among the document itself and its wide horizontal
    // scrollers. A scroller narrower than half the screen, or one that
    // would need more than 2x, is not a page that can be fitted (a
    // carousel); the document itself is clamped at half size instead.
    function fitDoc(doc) {
      var root = doc.documentElement;
      if (!root) return 1;
      var cur = parseFloat(root.style.zoom) || 1;
      var vw = root.clientWidth;
      if (!vw) return cur;
      var ratio = 1;
      var se = doc.scrollingElement || root;
      if (se.scrollWidth > vw + 1) ratio = vw / se.scrollWidth;
      var all = doc.body ? doc.body.getElementsByTagName('*') : [];
      var win = doc.defaultView;
      for (var i = 0; i < all.length && i < 4000; i++) {
        var el = all[i];
        if (el.clientWidth < vw * 0.5) continue;
        if (el.scrollWidth <= el.clientWidth + 1) continue;
        var ox = win.getComputedStyle(el).overflowX;
        if (ox !== 'auto' && ox !== 'scroll') continue;
        var r = el.clientWidth / el.scrollWidth;
        if (r < 0.5) continue;
        if (r < ratio) ratio = r;
      }
      if (ratio >= 0.98) return cur;
      var z = Math.max(0.5, cur * ratio);
      if (z >= cur - 0.005) return cur;
      root.style.zoom = String(Math.round(z * 1000) / 1000);
      return z;
    }

    function fitAll(pass) {
      var docs = docsOf(document, 0);
      var scales = [];
      for (var i = 0; i < docs.length; i++) {
        var z = 1;
        try { z = fitDoc(docs[i]); } catch (e) {}
        scales.push(z);
      }
      var top = scales[0];
      window.__vosFit = { scale: top, frames: scales.slice(1), passes: pass };
      try { console.log('eduCmsSpatialNav fit pass=' + pass + ' scale=' + top + ' frames=' + scales.slice(1).join(',')); } catch (_) {}
    }

    if (FIT_ON) {
      fitAll(1);
      setTimeout(function() { fitAll(2); }, 1200);
    }

    // Robust key resolution: OEM WebViews report the modern key ('ArrowUp'),
    // the legacy key ('Up'), the DOM keyCode, or the Android DPAD codes.
    function dirFor(e) {
      var k = e.key, c = e.keyCode || e.which || 0;
      if (k === 'ArrowUp'    || k === 'Up'    || c === 38 || c === 19) return 'up';
      if (k === 'ArrowDown'  || k === 'Down'  || c === 40 || c === 20) return 'down';
      if (k === 'ArrowLeft'  || k === 'Left'  || c === 37 || c === 21) return 'left';
      if (k === 'ArrowRight' || k === 'Right' || c === 39 || c === 22) return 'right';
      return null;
    }

    vosOk.install();

    document.addEventListener('keydown', function(e) {
      var ae = document.activeElement;
      var aeTag = (ae && ae.tagName || '').toLowerCase();
      var isTyping = (aeTag === 'input' || aeTag === 'textarea' || (ae && ae.isContentEditable));
      // Diagnostic — logcat tag "UrlOverlayWeb" (MainActivity onConsoleMessage).
      try { console.log('eduCmsSpatialNav key="' + e.key + '" code=' + (e.keyCode || e.which || 0) + ' typing=' + isTyping); } catch (_) {}
      var dir = dirFor(e);
      if (dir) {
        if (!isTyping && (move(dir) || scrollDir(dir))) { e.preventDefault(); e.stopPropagation(); }
        return;
      }
      // OK with nothing focused: focus the first control. Anything focused
      // is the OK core's (vosOk) — never cancelled here.
      if (vosOk.okCode(e) && (!ae || ae === document.body || ae === document.documentElement)) {
        var first = pickInitial();
        if (first) { first.focus(); e.preventDefault(); }
      }
    }, true);

    // SPA route change: re-pick an initial focus when the DOM settles
    // (debounced; only when nothing is focused).
    var settleTimer = null;
    var mo = new MutationObserver(function() {
      if (settleTimer) clearTimeout(settleTimer);
      settleTimer = setTimeout(function() {
        var ae = document.activeElement;
        if (!ae || ae === document.body) {
          var first = pickInitial();
          if (first) first.focus();
        }
      }, 250);
    });
    mo.observe(document.documentElement, { childList: true, subtree: true });
  } catch (err) {
    try { console.warn('eduCmsSpatialNav init failed', err); } catch (e) {}
  }
})();
""".trimIndent()
}
