/**
 * spatial-nav-shim.ts — the remote-control spatial-navigation runtime, injected
 * SERVER-SIDE into every `/api/v1/proxy/web` document.
 *
 * ─── WHY THIS MOVED SERVER-SIDE (security wave 2026-08-02, INJ-001a) ───────
 *
 * Until now the shim was injected from the React parent with
 * `iframe.contentWindow.eval(SHIM_JS)` (apps/web/.../webpage-spatial-nav.ts).
 * That call is only legal because the proxied frame was SAME-ORIGIN with the
 * dashboard/player — and that same-origin reachability IS the vulnerability:
 * any script the upstream page runs (or that an attacker injects into it) sits
 * in our origin, can read `parent.document`, our localStorage device token, and
 * can drive the player. We now ship the WEBPAGE proxy iframe with
 * `sandbox="allow-scripts allow-popups-to-escape-sandbox"` (NO
 * `allow-same-origin`), which makes the frame a null origin — and kills
 * `contentWindow.eval`.
 *
 * So the shim is baked into the proxied document here instead. No eval, no
 * same-origin requirement, and it works on the FIRST paint (before the parent's
 * `load` handler would even have fired).
 *
 * ─── THE PARENT <-> FRAME CHANNEL ─────────────────────────────────────────
 *
 * A null-origin sandboxed frame reports `event.origin === "null"` to its
 * parent, so on the PARENT side the load-bearing check is
 * `event.source === iframe.contentWindow` (see webpage-spatial-nav.ts).
 * On THIS side (inside the frame) the parent has a real origin, so we check
 * BOTH `event.source === window.parent` AND that `event.origin` is in the
 * server-baked allowlist (derived from ALLOWED_ORIGINS).
 *
 * Protocol — versioned namespace, FIXED command enum, nothing else accepted:
 *   parent -> frame  { vosnav: 'vosnav/1', cmd: 'arm'|'disarm'|'up'|'down'
 *                                             |'left'|'right'|'activate' }
 *   frame  -> parent { vosnav: 'vosnav/1', evt: 'ready'|'result',
 *                      cmd?: string, moved?: boolean }
 *
 * There is deliberately NO command that carries code, a selector, a URL, or any
 * other payload — the enum is the whole vocabulary. Never add one.
 *
 * ─── DORMANT UNTIL ARMED (keeps the 2026-06-08 two-click fix) ─────────────
 *
 * The shim auto-focuses an element and re-focuses via a MutationObserver. On a
 * TV kiosk that is the feature; on the DASHBOARD (template preview iframes,
 * which also route through this proxy) it continuously steals keyboard focus
 * and every sidebar click needed two clicks (the 2026-06-08 fire — see
 * WidgetRenderer's WEBPAGE onLoad comment). The old parent-side injector gated
 * on the parent's pathname; a server-injected shim cannot see the parent's
 * path, so instead it installs itself INERT and only wakes on an `arm` command
 * from an allowlisted parent. Display surfaces arm it; the dashboard never
 * does. Same outcome, enforced at the frame instead of the injector.
 *
 * Chromium-83 safe (NovaStar Taurus LED controllers): ES5 only — no
 * const/let, no arrow functions, no template literals, no `Array#includes`,
 * no optional chaining.
 */

/** Protocol namespace. Must stay byte-identical to PARENT `VOSNAV_NS`. */
export const VOSNAV_NS = 'vosnav/1';

/** The complete command vocabulary. Anything else is ignored by the shim. */
export const VOSNAV_COMMANDS = [
  'arm',
  'disarm',
  'up',
  'down',
  'left',
  'right',
  'activate',
] as const;

/**
 * Resolve the origins the shim will accept commands from. Source of truth is
 * ALLOWED_ORIGINS — the same allowlist the API's CORS layer uses, and the one
 * production refuses to boot without (main.ts:206). In dev (unset) we fall back
 * to the local Next dev server so spatial nav keeps working on localhost.
 */
export function resolveParentOrigins(rawEnv?: string): string[] {
  var raw = typeof rawEnv === 'string' ? rawEnv : process.env.ALLOWED_ORIGINS;
  var out: string[] = [];
  if (raw) {
    var parts = raw.split(',');
    for (var i = 0; i < parts.length; i++) {
      var candidate = parts[i].trim();
      if (!candidate) continue;
      try {
        // Normalise "https://x.com/" -> "https://x.com" so the shim's
        // strict `event.origin` equality can never fail on a stray slash.
        out.push(new URL(candidate).origin);
      } catch {
        /* malformed entry in ALLOWED_ORIGINS — skip, never throw at request time */
      }
    }
  }
  if (out.length === 0) {
    out.push('http://localhost:3000');
    out.push('http://127.0.0.1:3000');
  }
  // De-dupe without Set spread (keeps the ES target flexible).
  var seen: Record<string, boolean> = {};
  var uniq: string[] = [];
  for (var j = 0; j < out.length; j++) {
    if (!seen[out[j]]) {
      seen[out[j]] = true;
      uniq.push(out[j]);
    }
  }
  return uniq;
}

/**
 * Storage fallback for the opaque (sandboxed, null) origin.
 *
 * `localStorage` / `sessionStorage` THROW SecurityError in a null-origin
 * document. Plenty of ordinary sites touch them at the top of a bundle, and an
 * uncaught throw there takes the whole page's JS with it — which on a signage
 * screen looks like "the website loaded blank". Since a proxied page never had
 * access to the real upstream storage anyway (different origin, no cookies
 * relayed), an in-memory shim is strictly more functional than a throw and
 * strictly less powerful than real storage.
 *
 * Injected only in interactive mode (static mode strips the page's scripts, so
 * nothing would call it).
 */
export const OPAQUE_STORAGE_POLYFILL =
  '<script>/*VOS-OPAQUE-STORAGE*/(function(){try{' +
  'function mem(){var m={};return{getItem:function(k){k=String(k);return Object.prototype.hasOwnProperty.call(m,k)?m[k]:null;},' +
  'setItem:function(k,v){m[String(k)]=String(v);},removeItem:function(k){delete m[String(k)];},' +
  'clear:function(){m={};},key:function(i){var ks=Object.keys(m);return i<ks.length?ks[i]:null;},' +
  'get length(){return Object.keys(m).length;}};}' +
  'function ensure(name){var ok=false;try{var s=window[name];if(s){s.setItem("__vos_probe","1");s.removeItem("__vos_probe");ok=true;}}catch(e){ok=false;}' +
  'if(ok)return;try{Object.defineProperty(window,name,{configurable:true,writable:true,value:mem()});}catch(e){try{window[name]=mem();}catch(e2){}}}' +
  'ensure("localStorage");ensure("sessionStorage");' +
  '}catch(e){}})();</script>';

/**
 * The remote's OK — ONE behaviour, shared by this shim and the native web
 * overlay's shim in the APK
 * (apps/player/app/src/main/java/com/educms/player/SpatialNavigation.kt, raw
 * string `SHIM_JS`). The text between the BEGIN/END markers is identical in
 * both files; `spatial-nav-shim.spec.ts` fails on any drift.
 *
 * Owner (2026-12-14): a page's "No thanks" took the focus ring but "when you
 * click OK, nothing ever happens." That control listens to keypress only; the
 * shims cancelled the OK keydown (so the browser never sent the keypress) and
 * called `el.click()`. The core lets the page's own key handling run, sends a
 * synthetic keypress only when no trusted one followed, and clicks only when
 * nothing shows the page handled the key. Design and the Chromium source it
 * relies on: docs/handoffs/2026-12-15-remote-ok-presses-page-buttons.md.
 *
 * ES5, no dollar sign, no backtick (it is also a Kotlin raw string).
 */
export const REMOTE_OK_CORE_JS = String.raw`/*VOS-REMOTE-OK-CORE:BEGIN*/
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
/*VOS-REMOTE-OK-CORE:END*/`;

/**
 * Build the spatial-nav shim <script> for a given parent-origin allowlist.
 *
 * The allowlist is baked in as a JSON literal — it is server-controlled, never
 * derived from the request, so a hostile upstream page (or a crafted `?url=`)
 * cannot widen it.
 */
export function buildSpatialNavShim(parentOrigins: string[]): string {
  var originsJson = JSON.stringify(parentOrigins);
  var cmdsJson = JSON.stringify(VOSNAV_COMMANDS);
  var nsJson = JSON.stringify(VOSNAV_NS);

  return (
    '<script>/*VOS-SPATIAL-NAV*/(function(){' +
    'if(window.__eduCmsSpatialNav)return;window.__eduCmsSpatialNav=true;' +
    'try{\n' +
    REMOTE_OK_CORE_JS +
    '\n' +
    'var NS=' + nsJson + ';' +
    'var PARENTS=' + originsJson + ';' +
    'var CMDS=' + cmdsJson + ';' +
    'var armed=false;var mo=null;var initTimer=null;' +
    'var FOCUS_SEL=[' +
    "'a[href]'," +
    "'button:not([disabled])'," +
    '\'input:not([disabled]):not([type="hidden"])\',' +
    "'select:not([disabled])'," +
    "'textarea:not([disabled])'," +
    '\'[tabindex]:not([tabindex="-1"])\',' +
    '\'[role="button"]\',' +
    '\'[role="link"]\',' +
    '\'[role="menuitem"]\',' +
    '\'[role="tab"]\',' +
    '\'[contenteditable="true"]\'' +
    "].join(',');" +
    // ── focus ring ───────────────────────────────────────────────────────
    "function ring(){var id='__edu-cms-spatial-nav-style';if(document.getElementById(id))return;" +
    "var s=document.createElement('style');s.id=id;" +
    "s.textContent='*:focus, *:focus-visible {'+" +
    "'  outline: 3px solid #4f46e5 !important;'+" +
    "'  outline-offset: 2px !important;'+" +
    "'  box-shadow: 0 0 0 5px rgba(79, 70, 229, 0.35) !important;'+" +
    "'}';" +
    '(document.head||document.documentElement).appendChild(s);}' +
    // ── geometry helpers (identical maths to the pre-2026-08 shim) ───────
    'function isVisible(el){if(!el||!el.getBoundingClientRect)return false;' +
    'var r=el.getBoundingClientRect();if(r.width<=0||r.height<=0)return false;' +
    'if(r.bottom<0||r.right<0)return false;' +
    'var vh=window.innerHeight||document.documentElement.clientHeight;' +
    'var vw=window.innerWidth||document.documentElement.clientWidth;' +
    'if(r.top>vh||r.left>vw)return false;' +
    'var st=window.getComputedStyle(el);' +
    "if(st.visibility==='hidden'||st.display==='none')return false;" +
    'if(parseFloat(st.opacity)===0)return false;return true;}' +
    'function center(r){return {x:r.left+r.width/2,y:r.top+r.height/2};}' +
    'function candidates(){var nodes=document.querySelectorAll(FOCUS_SEL);var out=[];' +
    'for(var i=0;i<nodes.length;i++){if(isVisible(nodes[i]))out.push(nodes[i]);}return out;}' +
    'function score(curRect,candRect,dir){var cur=center(curRect),cand=center(candRect);' +
    'var dx=cand.x-cur.x,dy=cand.y-cur.y;var inCone=' +
    "(dir==='up'&&dy<-1&&Math.abs(dx)<=Math.abs(dy)+50)||" +
    "(dir==='down'&&dy>1&&Math.abs(dx)<=Math.abs(dy)+50)||" +
    "(dir==='left'&&dx<-1&&Math.abs(dy)<=Math.abs(dx)+50)||" +
    "(dir==='right'&&dx>1&&Math.abs(dy)<=Math.abs(dx)+50);" +
    'if(!inCone)return Infinity;' +
    "var primary=(dir==='up'||dir==='down')?Math.abs(dy):Math.abs(dx);" +
    "var secondary=(dir==='up'||dir==='down')?Math.abs(dx):Math.abs(dy);" +
    'return primary+secondary*3;}' +
    'function pickInitial(){var list=candidates();if(!list.length)return null;' +
    'list.sort(function(a,b){var ra=a.getBoundingClientRect(),rb=b.getBoundingClientRect();' +
    'if(Math.abs(ra.top-rb.top)>8)return ra.top-rb.top;return ra.left-rb.left;});return list[0];}' +
    'function scrollInDir(dir){' +
    "var amt=Math.round((dir==='up'||dir==='down'?(window.innerHeight||600):(window.innerWidth||800))*0.6);" +
    'var dx=0,dy=0;' +
    "if(dir==='up')dy=-amt;else if(dir==='down')dy=amt;else if(dir==='left')dx=-amt;else if(dir==='right')dx=amt;" +
    "try{window.scrollBy({top:dy,left:dx,behavior:'smooth'});return true;}catch(e){window.scrollBy(dx,dy);return true;}}" +
    'function move(dir){var active=document.activeElement;var list=candidates();' +
    'if(!list.length)return scrollInDir(dir);' +
    'if(!active||active===document.body||list.indexOf(active)===-1){var first=pickInitial();' +
    "if(first){first.focus();first.scrollIntoView({block:'nearest',inline:'nearest'});return true;}" +
    'return scrollInDir(dir);}' +
    'var curR=active.getBoundingClientRect();var best=null,bestScore=Infinity;' +
    'for(var i=0;i<list.length;i++){if(list[i]===active)continue;' +
    'var sc=score(curR,list[i].getBoundingClientRect(),dir);if(sc<bestScore){bestScore=sc;best=list[i];}}' +
    "if(best){best.focus();best.scrollIntoView({block:'nearest',inline:'nearest'});return true;}" +
    'return scrollInDir(dir);}' +
    // The OK forwarded by the parent (no key event reached this document):
    // nothing focused → focus the first control; otherwise the OK core.
    'function activate(){var el=document.activeElement;' +
    'if(!el||el===document.body||el===document.documentElement){var first=pickInitial();if(first){first.focus();return true;}return false;}' +
    'return vosOk.command();}' +
    // ── the FIXED command table. No dynamic dispatch, no eval. ───────────
    'function run(cmd){' +
    "if(cmd==='up')return move('up');" +
    "if(cmd==='down')return move('down');" +
    "if(cmd==='left')return move('left');" +
    "if(cmd==='right')return move('right');" +
    "if(cmd==='activate')return activate();" +
    'return false;}' +
    'function focusFirstIfIdle(){var ae=document.activeElement;' +
    'if(!ae||ae===document.body){var first=pickInitial();if(first)first.focus();}}' +
    // ── arm / disarm ─────────────────────────────────────────────────────
    'vosOk.install(function(){return armed;});' +
    'function arm(){if(armed)return;armed=true;ring();' +
    'var settle=null;' +
    'try{mo=new MutationObserver(function(){if(settle)clearTimeout(settle);' +
    'settle=setTimeout(function(){if(armed)focusFirstIfIdle();},250);});' +
    'mo.observe(document.documentElement,{childList:true,subtree:true});}catch(e){}' +
    'initTimer=setTimeout(function(){if(armed)focusFirstIfIdle();},100);}' +
    'function disarm(){if(!armed)return;armed=false;' +
    'try{if(mo)mo.disconnect();}catch(e){}mo=null;' +
    'if(initTimer){clearTimeout(initTimer);initTimer=null;}}' +
    // ── in-frame keydown: only when the frame itself holds focus ─────────
    "document.addEventListener('keydown',function(e){" +
    'if(!armed)return;' +
    'var ae=document.activeElement;' +
    "var aeTag=(ae&&ae.tagName||'').toLowerCase();" +
    "var isTyping=(aeTag==='input'||aeTag==='textarea'||(ae&&ae.isContentEditable));" +
    'if(isTyping)return;var k=e.key;' +
    "if(k==='ArrowUp'){if(move('up'))e.preventDefault();}" +
    "else if(k==='ArrowDown'){if(move('down'))e.preventDefault();}" +
    "else if(k==='ArrowLeft'){if(move('left'))e.preventDefault();}" +
    "else if(k==='ArrowRight'){if(move('right'))e.preventDefault();}" +
    // A real OK keydown on a page control is the OK core's and is never
    // cancelled here; with nothing focused it focuses the first control.
    'else if(vosOk.okCode(e)){if(!ae||ae===document.body||ae===document.documentElement){var first=pickInitial();if(first){first.focus();e.preventDefault();}}}' +
    '},true);' +
    // ── the hardened parent channel ──────────────────────────────────────
    "window.addEventListener('message',function(e){try{" +
    // 1. only our embedder, 2. only an allowlisted origin,
    // 3. only our versioned namespace, 4. only a command from the enum.
    'if(e.source!==window.parent)return;' +
    'if(PARENTS.indexOf(e.origin)===-1)return;' +
    'var d=e.data;' +
    "if(!d||typeof d!=='object')return;" +
    'if(d.vosnav!==NS)return;' +
    'var cmd=d.cmd;' +
    "if(typeof cmd!=='string')return;" +
    'if(CMDS.indexOf(cmd)===-1)return;' +
    'var moved=false;' +
    "if(cmd==='arm'){arm();}" +
    "else if(cmd==='disarm'){disarm();}" +
    'else if(armed){moved=run(cmd);}' +
    "try{e.source.postMessage({vosnav:NS,evt:'result',cmd:cmd,moved:!!moved},e.origin);}catch(_){}" +
    '}catch(_){}},false);' +
    // ── announce readiness to each allowlisted parent origin ─────────────
    'function announce(){for(var i=0;i<PARENTS.length;i++){' +
    "try{window.parent.postMessage({vosnav:NS,evt:'ready'},PARENTS[i]);}catch(_){}}}" +
    "if(document.readyState==='loading'){document.addEventListener('DOMContentLoaded',announce);}else{announce();}" +
    'setTimeout(announce,400);' +
    "}catch(err){try{console.warn('eduCmsSpatialNav init failed',err);}catch(e){}}" +
    '})();</script>'
  );
}
