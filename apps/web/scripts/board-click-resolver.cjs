/**
 * EDUCMS-CLICK-RESOLVE-V1 — an ADDITIVE edit-mode click resolver for packaged
 * boards (2026-12-14), baked by `node apps/web/scripts/inject-click-resolver.cjs
 * <board paths>` into the boards that need it. It sits beside whichever click
 * shim a board already has — the baked board shim (`inject-shim-v2.cjs`), the
 * menu shim (`inject-click-shim.cjs`) or the kiosk `_edit-shim.js` — and
 * changes none of them, so a board on the V15 shim stays on V15.
 *
 * THE RULE: what an operator can see and read on a board, they can click to
 * edit. Each shim already reports the innermost editable element of the
 * element the browser dispatched the click to. That element is not always the
 * text under the pointer: an empty-photo placeholder label, a timeline dot or
 * a wrapper drawn over the words, a `pointer-events:none` wrapper the words
 * sit in, or the line box of a big headline that reaches over a small line.
 * In edit mode only, on a real pointer click, this resolver asks whether the
 * click is on the words of a text field (a `[data-field]` that is not a
 * picture and has its own text):
 *
 *  - "On its words" is geometry, not pixels: the point is inside the line box
 *    of one of the field's own text nodes (a nested field's text belongs to
 *    that field). The line box, not the text's content area — a headline set
 *    with `line-height` below 1 has a content area taller than its line, and
 *    that overhang is what reached over the line above it. Half the leading
 *    is taken off each side, as CSS lays the line out.
 *    Words that are not painted (`visibility` other than visible, or an
 *    opacity of the text or any ancestor that multiplies to under 5% — the
 *    hidden frames of a cross-fade) are not candidates.
 *  - Nothing changes when no field's words are at the point (a click plainly
 *    on a photo, a button or an action keeps it), or when the only words
 *    there are those of the element the click reached.
 *  - Otherwise the topmost painted words win, and only if nothing opaque is
 *    painted over them. The candidate words are made hit-testable for one
 *    synchronous `elementsFromPoint` call (their inline `pointer-events` is
 *    restored before anything paints) and the paint order is walked from the
 *    top: an element that is not painted, an image that has not loaded (and
 *    is not itself a picture slot), an element with no background, no own
 *    words at the point and that is not a replaced or SVG element or a picture
 *    slot, and an ANCESTOR of the candidate words are see-through and skipped; the first other element decides. (An ancestor
 *    paints its own background under its descendants; when it is reported
 *    above them it is for one of its `::before`/`::after` boxes — a 1 px rule
 *    through a schedule row, a tint over a photo card — which the hit test
 *    cannot tell apart from the element. A pseudo-element that hides the
 *    words completely is the one case this lets through.) If it belongs to a candidate field, that field
 *    is reported — so a headline's own glyphs keep the headline, never faint
 *    text behind it; anything else (a photo, an opaque card, a dot, another
 *    field's box) is painted over the words, and the click keeps its target.
 *  - The browser's choice is overruled only on the inner 60% of the winning
 *    line, where its capitals and lowercase are; a click on the outer edge of
 *    a line (above the capitals, below the baseline) keeps its target.
 *
 * Kiosk action buttons keep their rule: a click on the label's words edits the
 * label (it already did when the label took the click), a click on the rest of
 * the button configures the action. The innermost editable element still wins
 * whenever it is the text under the pointer.
 *
 * The block is written just before `</head>`, so its document listener is
 * registered before the shared media companion's (at the end of the body),
 * which stops any click on a photo. It follows `educms-edit-mode` from the
 * parent window itself and acts only while the panel has the board in edit
 * mode — the live player never sends that message — so the played board, its
 * timers and its touch behaviour are untouched: it adds two listeners that
 * return at once. Keyboard and scripted clicks (`detail === 0`) are left
 * alone: they have no pointer position. It reports with the same message the
 * shims send (`educms-field-click`, `kind` 'text', or 'action' for a text
 * that is also an action).
 *
 * Syntax: ES5, as conservative as the shims around it — the same code is
 * parsed by Chromium 83 LED controllers even though edit mode never runs there.
 */
const MARKER = 'EDUCMS-CLICK-RESOLVE-V1';

const RESOLVER_JS = `function _veResolverInstall(isEditing,report){
var SEL='[data-field],[data-mediafield],[data-imgslot],[data-img],[data-slot],[data-action],[data-videoslot],[data-posterslot]';
var MEDIA='[data-imgslot],[data-img],[data-slot],[data-videoslot],[data-posterslot],[data-widget="image-slot"]';
var REPLACED={IMG:1,VIDEO:1,CANVAS:1,IFRAME:1,OBJECT:1,EMBED:1,INPUT:1,TEXTAREA:1,SELECT:1,PICTURE:1};
function editableOf(n){var e=n&&n.closest?n.closest(SEL):null;if(e&&e.closest('#venueos-fields'))e=null;return e;}
function ownTexts(f){var out=[];var w=document.createTreeWalker(f,4,null,false);var t;while((t=w.nextNode())){if(!t.nodeValue||!/\\S/.test(t.nodeValue))continue;if(!t.parentElement||editableOf(t.parentElement)!==f)continue;out.push(t);}return out;}
function scaleOf(el){var b=el;while(b&&b.nodeType===1&&!(b.offsetWidth>0))b=b.parentElement;if(!b||b.nodeType!==1)return 1;var r=b.getBoundingClientRect();return r.width>0?r.width/b.offsetWidth:1;}
// Where (x,y) sits in a text node's line: 0 on the middle of the line, 1 on its
// edge, -1 off it. The line is the text's box with half the leading taken off
// each side (CSS centres the content area on the line).
function lineAt(t,x,y){var r=document.createRange();r.selectNodeContents(t);var q=r.getClientRects();if(!q.length)return -1;var p=t.parentElement;var lh=parseFloat(getComputedStyle(p).lineHeight);var s=lh>0?scaleOf(p):1;var best=-1;for(var i=0;i<q.length;i++){var a=q[i];if(x<a.left||x>=a.right)continue;var h=a.bottom-a.top;var core=lh>0?Math.min(h,lh*s):h;if(!(core>0))continue;var top=a.top+(h-core)/2;if(y<top||y>=top+core)continue;var d=Math.abs(y-(top+core/2))/(core/2);if(best<0||d<best)best=d;}return best;}
function painted(e){var cs=getComputedStyle(e);if(cs.visibility!=='visible')return false;var o=1;for(var n=e;n&&n.nodeType===1;n=n.parentElement){o*=parseFloat(getComputedStyle(n).opacity);if(o<0.05)return false;}return true;}
function textField(f){var k=f.getAttribute('data-field');if(!k||k.indexOf('theme.')===0)return false;if(f.matches(MEDIA))return false;return !f.closest('#venueos-fields');}
function candidates(x,y){var out=[];var all=document.querySelectorAll('[data-field]');for(var i=0;i<all.length;i++){var f=all[i];if(!textField(f))continue;var ts=ownTexts(f);var d=-1;for(var j=0;j<ts.length;j++){var dj=lineAt(ts[j],x,y);if(dj>=0&&(d<0||dj<d)&&painted(ts[j].parentElement))d=dj;}if(d>=0)out.push({f:f,d:d,owners:ts.map(function(n){return n.parentElement;})});}return out;}
// A box that paints nothing of its own at the point: no background colour or
// picture, not a replaced or SVG element; an image that has not loaded. A
// picture slot itself is never see-through, empty or not: a click on an empty
// logo is how a logo is chosen, even with the initials drawn under it.
function clearBox(e){if(e.tagName==='IMG'&&!(e.complete&&e.naturalWidth>0))return true;if(REPLACED[e.tagName]||e instanceof SVGElement)return false;var cs=getComputedStyle(e);if(cs.backgroundImage&&cs.backgroundImage!=='none')return false;var m=/rgba?\\(([^)]*)\\)/.exec(cs.backgroundColor||'');if(m){var v=m[1].split(',');return v.length>=4&&parseFloat(v[3])<=0.05;}return !cs.backgroundColor||cs.backgroundColor==='transparent';}
function seeThrough(e,x,y){if(!painted(e))return true;if(e.matches(MEDIA))return false;if(!clearBox(e))return false;for(var c=e.firstChild;c;c=c.nextSibling){if(c.nodeType===3&&c.nodeValue&&/\\S/.test(c.nodeValue)&&lineAt(c,x,y)>=0)return false;}return true;}
function resolve(ev){var cur=editableOf(ev.target);var x=ev.clientX,y=ev.clientY;var cs=candidates(x,y);if(!cs.length)return cur;if(cs.length===1&&cs[0].f===cur)return cur;
var saved=[];for(var a=0;a<cs.length;a++){var os=cs[a].owners;for(var b=0;b<os.length;b++){var o=os[b];if(o.__veHit)continue;o.__veHit=1;saved.push([o,o.style.getPropertyValue('pointer-events'),o.style.getPropertyPriority('pointer-events')]);o.style.setProperty('pointer-events','auto','important');}}
var list;try{list=document.elementsFromPoint(x,y);}finally{for(var s=0;s<saved.length;s++){var so=saved[s][0];so.__veHit=0;if(saved[s][1])so.style.setProperty('pointer-events',saved[s][1],saved[s][2]);else so.style.removeProperty('pointer-events');}}
function holdsWords(e){for(var c=0;c<cs.length;c++){var os=cs[c].owners;for(var d=0;d<os.length;d++){if(os[d]!==e&&e.contains(os[d]))return true;}}return false;}
function candOf(e){var ed=editableOf(e);for(var c=0;c<cs.length;c++){if(cs[c].f===ed)return cs[c];}return null;}
// The candidates in paint order, top first, down to the first box that hides
// what is under it.
var order=[];for(var k=0;k<list.length;k++){var e=list[k];var c=candOf(e);if(c){if(order.indexOf(c)<0)order.push(c);if(painted(e)&&!clearBox(e))break;continue;}if(holdsWords(e)||seeThrough(e,x,y))continue;break;}
if(!order.length)return cur;
// The topmost words win, unless the point is on the outer edge of their line
// (where a line has no capital or x-height ink: the overhang of a big line over
// a small one) and well inside another painted line there.
var pick=order[0];if(pick.d>0.6){var first=pick;for(var n=1;n<order.length;n++){if(order[n].d<first.d-0.3&&order[n].d<0.6&&order[n].d<pick.d)pick=order[n];}}
// Only on the inner part of a line does the resolver overrule the browser: on
// a line's outer edge there is no ink to have aimed at.
if(pick.f!==cur&&pick.d>0.6)return cur;
return pick.f;}
document.addEventListener('click',function(ev){if(!isEditing()||!ev.isTrusted||ev.detail===0)return;var cur,res;try{cur=editableOf(ev.target);res=resolve(ev);}catch(_){return;}if(!res||res===cur)return;ev.preventDefault();ev.stopImmediatePropagation();report(res);},true);
}`;

// The baked block: the resolver, its own edit-mode flag, and the report.
const BLOCK = `<script>/*${MARKER}*/(function(){try{
var editing=false;
addEventListener('message',function(e){try{if(e.source!==parent)return;var d=e.data;if(d&&typeof d==='object'&&d.type==='educms-edit-mode')editing=!!d.on;}catch(_){}});
${RESOLVER_JS}
_veResolverInstall(function(){return editing;},function(el){var act=el.getAttribute('data-action');try{parent.postMessage({type:'educms-field-click',key:act||el.getAttribute('data-field')||'',kind:act?'action':'text'},'*');}catch(_){}});
}catch(e){}})();</script>`;

module.exports = { MARKER, RESOLVER_JS, BLOCK };
