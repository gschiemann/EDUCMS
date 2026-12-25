/*
 * The engine of the Guest Essentials boards and of the three older boards
 * redrawn with them. build-essentials.cjs writes it into each board.
 *
 * It turns the board to the screen, applies the theme, fits the text and keeps
 * the clock. Editing, pictures and carousels belong to the shared companions
 * that are injected beside it.
 *
 * Plain old JavaScript on purpose: an Android 9 screen draws these boards with
 * Chrome 66 (directory-boards-old-webview.test.ts holds every board to that).
 */
(function () {
  var doc = document, root = doc.documentElement, body = doc.body;
  var stage = doc.querySelector('.stage');
  var query = new URLSearchParams(location.search);
  var forced = query.get('o') || query.get('orientation');

  function list(selector, from) { return Array.prototype.slice.call((from || doc).querySelectorAll(selector)); }
  function has(map, key) { return Object.prototype.hasOwnProperty.call(map, key); }
  function fields(key) { return list('[data-field]').filter(function (el) { return el.getAttribute('data-field') === key; }); }
  function read(key) { var el = fields(key)[0]; return el ? el.textContent.trim() : ''; }
  function param(name) {
    try { return JSON.parse(decodeURIComponent(escape(atob((query.get(name) || '').replace(/-/g, '+').replace(/_/g, '/'))))) || {}; }
    catch (_) { return {}; }
  }

  // What the board ships with, read before any edit reaches it.
  var authored = {};
  list('[data-field]').forEach(function (el) {
    var key = el.getAttribute('data-field');
    if (!has(authored, key)) authored[key] = el.textContent;
  });
  var edits = { text: param('text'), textStyles: param('textStyles'), img: param('img') };

  /* ── The screen ─────────────────────────────────────────────────────── */

  function turn() {
    var portrait = forced === 'portrait' || (forced !== 'landscape' && innerHeight > innerWidth);
    var width = portrait ? 2160 : 3840, height = portrait ? 3840 : 2160;
    stage.setAttribute('data-orient', portrait ? 'portrait' : 'landscape');
    stage.style.setProperty('--stage-w', width + 'px');
    stage.style.setProperty('--stage-h', height + 'px');
    stage.style.setProperty('--stage-scale', Math.min(innerWidth / width, innerHeight / height));
  }

  /* ── The theme ──────────────────────────────────────────────────────── */

  // The drawn colours sit in :root and a brand kit replaces them there. A value
  // the operator picks for this board goes on <body>, so it wins over both, and
  // editing a text can never put the drawn colours back over a brand kit.
  var TOKENS = {
    bg: '--bg', ink: '--ink', brand: '--brand', brand2: '--brand2', accent: '--accent', accent2: '--accent2',
    pos: '--pos', neg: '--neg', fDisplay: '--f-display', fHead: '--f-head', fBody: '--f-body', fMono: '--f-mono', scale: '--scale',
  };
  function theme() {
    list('[data-widget="theme"] [data-field]').forEach(function (el) {
      var key = el.getAttribute('data-field'), token = key.slice(6), value = el.textContent.trim();
      if (!has(TOKENS, token)) return;
      if (value && value !== authored[key].trim()) {
        body.style.setProperty(TOKENS[token], token.charAt(0) === 'f' ? '"' + value.replace(/["\\]/g, '') + '"' : value);
      } else body.style.removeProperty(TOKENS[token]);
    });
    inks();
  }

  // Nobody checks a customer's palette against this layout, so the board does:
  // text on a coloured surface takes the first colour that can be read there.
  var probe = body.appendChild(doc.createElement('i'));
  probe.hidden = true;
  function light(colour) {
    probe.style.color = '#000';
    probe.style.color = colour;
    var parts = (getComputedStyle(probe).color.match(/[\d.]+/g) || [0, 0, 0]).slice(0, 3).map(function (n) {
      n = Number(n) / 255;
      return n <= 0.03928 ? n / 12.92 : Math.pow((n + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * parts[0] + 0.7152 * parts[1] + 0.0722 * parts[2];
  }
  function contrast(a, b) { a = light(a); b = light(b); return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05); }
  function readable(surface, wishes, least) {
    for (var i = 0; i < wishes.length; i++) if (contrast(surface, wishes[i]) >= least) return wishes[i];
    return contrast(surface, '#ffffff') >= contrast(surface, '#111111') ? '#ffffff' : '#111111';
  }
  function inks() {
    var css = getComputedStyle(body);
    function now(name) { return css.getPropertyValue('--' + name).trim(); }
    function set(name, value) { if (now(name) !== value) body.style.setProperty('--' + name, value); }
    ['brand', 'brand2', 'accent', 'accent2'].forEach(function (surface) {
      set('on-' + surface, readable(now(surface), [now('bg'), now('ink'), now('brand2')], 4));
    });
    // Coloured lettering keeps its colour only while it reads.
    [['accent', 'bg'], ['accent2', 'bg'], ['brand', 'bg'], ['accent', 'brand'], ['accent', 'brand2'], ['brand', 'brand2'], ['brand', 'accent2']].forEach(function (pair) {
      var surface = pair[1];
      set(pair.join('-on-'), readable(now(surface), [now(pair[0]), now(surface === 'bg' ? 'ink' : 'on-' + surface)], 3));
    });
  }

  /* ── The logo ───────────────────────────────────────────────────────── */

  // Most logos are wide. The slot takes the picture's own shape instead of
  // shrinking it into the monogram's circle.
  function logo() {
    list('[data-logo]').forEach(function (slot) {
      var src = '';
      try { src = [].concat(JSON.parse(read('media.' + slot.getAttribute('data-imgslot') + '.slides') || '[]'))[0] || ''; } catch (_) { src = ''; }
      if (slot.__logo === src) return;
      slot.__logo = src;
      slot.style.removeProperty('--logo-w');
      if (!src) return;
      var picture = new Image();
      picture.onload = function () {
        if (slot.__logo !== src || !picture.naturalHeight) return;
        var shape = Math.max(1, Math.min(3.4, picture.naturalWidth / picture.naturalHeight));
        slot.style.setProperty('--logo-w', Math.round(slot.offsetHeight * shape) + 'px');
        later();
      };
      picture.src = src;
    });
  }

  /* ── The text ───────────────────────────────────────────────────────── */
  //
  // data-fit         the text may give way, never below data-fit-min (px)
  //                  while its frame has room, and never below 50 at all
  // data-fit-lines   how many lines it was drawn for: it shrinks a little to
  //                  keep them, and takes one more line only past KEEP
  // data-fit-set     texts of one name always share one size
  // data-fit-box     a fixed frame: everything in it gives way together
  //
  // A size the operator chose is never touched. Each search below moves every
  // text at once, so a board costs some twenty layouts however much it holds.
  // A fitted text has no padding of its own (it would hide a word that sticks
  // out): the room around the letters of a tag belongs to the tag's frame.

  var KEEP = 0.62;
  function put(item, size) { item.size = size; if (!item.own) item.el.style.fontSize = size + 'px'; }
  function rows(item) { return Math.round(item.el.offsetHeight / (item.size * item.leading)); }
  function wide(item) { return !item.split && item.el.scrollWidth > item.el.clientWidth + 1; } // a word wider than its column
  function over(item) { return rows(item) > item.lines || wide(item); }
  function repeat(times, step) { for (var i = 0; i < times; i++) step(); }

  function tall(box) {
    var css = getComputedStyle(box), top = Infinity, bottom = -Infinity;
    Array.prototype.forEach.call(box.children, function (kid) {
      if (!kid.offsetHeight || /absolute|fixed/.test(getComputedStyle(kid).position)) return;
      top = Math.min(top, kid.offsetTop);
      bottom = Math.max(bottom, kid.offsetTop + kid.offsetHeight);
    });
    return bottom - top > box.clientHeight - parseFloat(css.paddingTop) - parseFloat(css.paddingBottom) + 1;
  }

  function keepLines(items) {
    var tight = items.filter(over);
    if (!tight.length) return;
    tight.forEach(function (it) { it.low = Math.max(it.floor, it.drawn * KEEP); it.high = it.drawn; put(it, it.low); });
    var tooLong = tight.filter(over);
    var can = tight.filter(function (it) { return tooLong.indexOf(it) < 0; });
    repeat(8, function () {
      can.forEach(function (it) { put(it, (it.low + it.high) / 2); });
      can.map(over).forEach(function (no, i) { if (no) can[i].high = can[i].size; else can[i].low = can[i].size; });
    });
    can.forEach(function (it) { put(it, Math.floor(it.low)); });
    // One more line, at full size again. Only a word that no line can hold is split.
    tooLong.map(wide).forEach(function (no, i) {
      var it = tooLong[i];
      if (no) { it.split = true; it.el.style.overflowWrap = 'break-word'; } else it.lines += 1;
      put(it, it.drawn);
    });
    keepLines(tooLong);
  }

  function level(items) {
    var least = {};
    items.forEach(function (it) { if (it.set) least[it.set] = Math.min(least[it.set] || Infinity, it.size); });
    items.forEach(function (it) { if (it.set && it.size !== least[it.set]) put(it, least[it.set]); });
  }

  function fillBoxes(items) {
    var boxes = list('[data-fit-box]', stage).map(function (el) {
      return { el: el, low: 0.3, high: 1, items: items.filter(function (it) { return el.contains(it.el); }) };
    }).filter(function (box) { return box.items.length && tall(box.el); });
    if (!boxes.length) return;
    boxes.forEach(function (box) { box.items.forEach(function (it) { it.full = it.size; }); });
    function shrink(box, k) { box.items.forEach(function (it) { put(it, Math.max(it.floor, Math.floor(it.full * k))); }); }
    repeat(7, function () {
      boxes.forEach(function (box) { box.k = (box.low + box.high) / 2; shrink(box, box.k); });
      boxes.map(function (box) { return tall(box.el); }).forEach(function (no, i) {
        if (no) boxes[i].high = boxes[i].k; else boxes[i].low = boxes[i].k;
      });
    });
    boxes.forEach(function (box) { shrink(box, box.low); });
  }

  // Lines of even length: "Settle in. / You're here.", not "Settle in. You're / here."
  function balance(items) {
    var many = items.filter(function (it) { it.rows = rows(it); return it.rows > 1 && it.rows < 6 && !wide(it) && !it.split; });
    many.forEach(function (it) { it.high = it.el.offsetWidth; it.low = it.high / it.rows / 2; it.height = it.el.offsetHeight; });
    repeat(9, function () {
      many.forEach(function (it) { it.width = (it.low + it.high) / 2; it.el.style.maxWidth = it.width + 'px'; });
      many.map(function (it) { return it.el.offsetHeight > it.height || wide(it); }).forEach(function (no, i) {
        if (no) many[i].low = many[i].width; else many[i].high = many[i].width;
      });
    });
    many.forEach(function (it) { it.el.style.maxWidth = Math.ceil(it.high + 2) + 'px'; });
  }

  function fit() {
    var scale = Number(getComputedStyle(stage).getPropertyValue('--scale')) || 1;
    var all = list('[data-fit]', stage).map(function (el) {
      var style = edits.textStyles[el.getAttribute('data-field')], own = style && style.fontSize;
      el.style.maxWidth = '';
      el.style.overflowWrap = '';
      el.style.fontSize = own ? (typeof own === 'number' ? own + 'px' : own) : '';
      return {
        el: el, own: !!own, set: el.getAttribute('data-fit-set'),
        floor: Number(el.getAttribute('data-fit-min')) || 50, lines: Number(el.getAttribute('data-fit-lines')) || 99,
      };
    }).filter(function (it) { return it.el.offsetWidth && it.el.textContent.trim(); });
    all.forEach(function (it) {
      var css = getComputedStyle(it.el);
      it.size = parseFloat(css.fontSize);
      it.leading = parseFloat(css.lineHeight) / it.size || 1.2;
      it.drawn = it.own ? it.size : Math.max(it.floor, it.size * scale);
    });
    var free = all.filter(function (it) { return !it.own; });
    free.forEach(function (it) { put(it, it.drawn); });
    keepLines(free);
    level(free);
    fillBoxes(free);
    // A frame that is still too full: down to the smallest size that reads across a room.
    free.forEach(function (it) { it.floor = Math.min(it.floor, 50); });
    fillBoxes(free);
    level(free);
    balance(all);
  }

  // A stop, a seal or a door plate without a single word left goes away with them.
  function frames() {
    list('[data-with-text]', stage).forEach(function (frame) {
      frame.hidden = !list(frame.getAttribute('data-with-text') || '[data-field]', frame).some(function (el) {
        var style = edits.textStyles[el.getAttribute('data-field')];
        return el.textContent.trim() && !(style && style.hidden);
      });
    });
  }

  /* ── The clock ──────────────────────────────────────────────────────── */

  // Only on a board that carries the clock settings. A text the operator typed
  // over the time is pinned by the shared shim (data-pin) and stays.
  function clock() {
    if (!read('clock.mode')) return;
    if (read('clock.mode') !== 'live') { // "Fixed text" in the editor, which saves it as clock.time
      list('[data-live]', stage).forEach(function (el) {
        var fixed = edits.text['clock.time'] || authored[el.getAttribute('data-field')];
        if (!el.hasAttribute('data-pin') && el.textContent !== fixed) el.textContent = fixed;
      });
      return;
    }
    var now = new Date(), locale = read('clock.locale') || 'en-US', zone = read('clock.timeZone');
    function say(moment, options, language) {
      if (zone) options.timeZone = zone;
      try { return new Intl.DateTimeFormat(language || locale, options).format(moment); } catch (_) { return ''; }
    }
    list('[data-live]', stage).forEach(function (el) {
      if (el.hasAttribute('data-pin')) return;
      var value = el.getAttribute('data-live') === 'clock'
        ? say(now, { hour: 'numeric', minute: '2-digit', hour12: !/^(no|off|false|0|24)/i.test(read('clock.hour12')) })
        : say(now, { weekday: 'long', month: 'long', day: 'numeric' });
      if (value && el.textContent !== value) el.textContent = value;
    });
    // Today's line of a week of hours. An evening that ends at 2 AM belongs to
    // the day it began, so the line moves on at 4 AM.
    var rowsOfDays = list('[data-day]', stage);
    if (!rowsOfDays.length) return;
    var names = [], today = -1, evening = new Date(now.getTime() - 4 * 3600000);
    for (var d = 0; d < 7; d++) {
      var day = new Date(Date.UTC(2024, 0, 7 + d, 12)); // a Sunday, at noon
      names.push([new Intl.DateTimeFormat('en-US', { weekday: 'long', timeZone: 'UTC' }).format(day).toLowerCase()]);
      try { names[d].push(new Intl.DateTimeFormat(locale, { weekday: 'long', timeZone: 'UTC' }).format(day).toLowerCase()); } catch (_) { /* the English name remains */ }
      if (names[d][0] === say(evening, { weekday: 'long' }, 'en-US').toLowerCase()) today = d;
    }
    function dayOf(word) {
      word = word.toLowerCase().replace(/[.\s]/g, '');
      for (var i = 0; i < 7; i++) if (word.length > 1 && names[i].some(function (name) { return name.indexOf(word) === 0; })) return i;
      return -1;
    }
    rowsOfDays.forEach(function (row) {
      var label = row.querySelector('[data-field]'), on = false;
      (label ? label.textContent : '').split(/[,&+\/]/).forEach(function (part) {
        var ends = part.split(/\s*[\u2010-\u2015-]\s*/).map(dayOf);
        if (ends[0] < 0 || ends.length > 2) return;
        var span = ends.length === 1 ? 0 : (ends[1] - ends[0] + 7) % 7;
        if (ends[1] !== -1 && (today - ends[0] + 7) % 7 <= span) on = true;
      });
      row.classList.toggle('is-today', on && today >= 0);
    });
  }

  /* ── Edits from the builder and the player ──────────────────────────── */

  // The shared shim applies what a message carries. This gives back what a
  // message no longer carries. A map that is absent says nothing; a map that is
  // empty means "everything as the board was drawn".
  var CSS = {
    color: 'color', fontSize: 'font-size', fontWeight: 'font-weight', bold: 'font-weight', fontStyle: 'font-style', italic: 'font-style',
    fontFamily: 'font-family', textDecoration: 'text-decoration', underline: 'text-decoration', strikethrough: 'text-decoration',
    textAlign: 'text-align', backgroundColor: 'background-color', lineHeight: 'line-height', hidden: 'display', visibility: 'visibility',
  };
  // A row added to a list begins as a copy of the last one that was drawn.
  function drawn(key) {
    var part = /^([\w-]+\.)(\d+)(\..+)$/.exec(key);
    for (var row = part ? Number(part[2]) : 0; part && row >= 0 && !has(authored, key); row--) key = part[1] + row + part[3];
    return authored[key];
  }
  var GIVE_BACK = {
    text: function (key) { var words = drawn(key); if (words !== undefined) fields(key).forEach(function (el) { el.textContent = words; }); },
    img: function (key) { ['slides', 'mode'].forEach(function (part) { GIVE_BACK.text('media.' + key + '.' + part); }); },
    textStyles: function (key, before, after) {
      Object.keys(before || {}).forEach(function (name) {
        if (!CSS[name] || Object.keys(after || {}).some(function (other) { return CSS[other] === CSS[name]; })) return;
        fields(key).forEach(function (el) { el.style.removeProperty(CSS[name]); });
      });
    },
  };
  addEventListener('message', function (event) {
    var data = event.data;
    if (event.source !== parent || !data || data.type !== 'educms-overrides') return;
    Object.keys(edits).forEach(function (map) {
      if (!has(data, map)) return;
      var next = data[map] || {}, before = edits[map];
      Object.keys(before).forEach(function (key) {
        if (map === 'textStyles' || !has(next, key)) GIVE_BACK[map](key, before[key], next[key]);
      });
      edits[map] = next;
    });
    later();
  });

  /* ── Drawing ────────────────────────────────────────────────────────── */

  var waiting = false;
  function draw() { theme(); clock(); frames(); fit(); }
  function later() {
    if (waiting) return;
    waiting = true;
    Promise.resolve().then(function () { waiting = false; draw(); });
  }
  function watch(target, options, then) { if (target) new MutationObserver(then).observe(target, options); }
  var WORDS = { subtree: true, childList: true, characterData: true };
  function isCarousel(node) {
    var el = node.nodeType === 1 ? node : node.parentNode;
    return !!(el && el.closest && el.closest('[data-native-carousel-host]'));
  }

  // Nothing is shown at a size that is about to change. The board waits for the
  // fonts it carries, never for the network: a font the operator chose swaps in.
  stage.setAttribute('data-wait', '');
  var carried = [];
  doc.fonts.forEach(function (face) { carried.push(face.load()); });
  function show() { draw(); stage.removeAttribute('data-wait'); window.__essentialsReady = true; }
  Promise.all(carried).then(show, show);

  turn();
  logo();
  draw();
  watch(stage, WORDS, function (changes) {
    if (!changes.every(function (change) { return isCarousel(change.target); })) later();
  });
  watch(doc.querySelector('[data-widget="theme"]'), WORDS, later);
  watch(doc.querySelector('[data-controls]'), WORDS, function () { logo(); later(); });
  watch(root, { attributes: true, attributeFilter: ['style'] }, later); // a brand kit
  addEventListener('resize', function () { turn(); later(); }); // also sent when a font the operator chose has arrived
  doc.fonts.addEventListener('loadingdone', later);
  setInterval(clock, 15000);
})();
