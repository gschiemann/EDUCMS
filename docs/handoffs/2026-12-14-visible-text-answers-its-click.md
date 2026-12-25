# 2026-12-14 — Visible board text that a click did not reach

Owner-reported, still open after `2026-12-12-board-text-click-target.md`: in the template editor, a click on some visible text of a packaged board selected something else, or nothing. Branch `claude/visible-text-answers-its-click`, cut from `master` at `65dc04b`. Written and tested by Claude Opus 5.5 in a Claude Code cloud session; not reviewed by anyone yet.

No `apps/api`, schema, migration, CI workflow, baseline, alert-path or `apps/web/src` change. Board files change only by an injector run (commands at the end).

## What an operator sees

**Before.** On 26 packaged boards (17 in Chromium, all 26 in WebKit, with this container's fonts) some visible words did not answer their click:

| What took the click | Boards and fields (before) | What the editor opened |
|---|---|---|
| A box with nothing painted at that point, drawn over the words or wrapping them with `pointer-events:none` | `signage/bar/02-cocktail-menu` `feat.t1`, `feat.t2` · `signage/menus-pos/05-86-board` `out.0.when`, `out.1.when` · `signage/worship/giving-v3-one-more-seat` `brand.name` · `signage/gym/leaderboard-v1-champion-wall-landscape` `challengePeriod` · `signage/retail/04-endcap-object-study` `product.price` | nothing at all, or the board background |
| A `::before`/`::after` box of the row or photo the words sit in (a 1 px rule through a schedule row, a photo's tint over its label) | `school/ms-bell-rotation-radar` `period.N.{name,room,time}` (all seven rows, at every hour tried) · `school/elem-bell-sun-clock` `period.0.*` (the current period's row) · `kiosk/qsr` `deal.d{1,2,3}.save` · `hs/hall-bulletin` `photocard.initials` · `hs/zine` `polaroid.initials` | `board.background`, the deal photo, the photo |
| A decoration drawn over the words while a card flips (WebKit, two of three runs) | `hs/caf-today` `spot.harvest.m1v` (`div.dots` on top) | nothing |
| The invisible frame of a cross-fade (opacity 0) on top of the visible one | `signage/retail/02-storefront-aperture` `hours.today`, `hours.todayLabel`, `hours.saturday`, `hours.saturdayLabel` | `hours.sunday` / `hours.sundayLabel` |
| A big line's box reaching over a small line (the headline's own glyphs are not there) | `signage/church/{01-welcome-flagship,01-welcome-light}` `wel.pre` · `signage/church/{02-series,02-series-light}` `ser.pre` · `signage/bar/06-tonight-live` `feat.time` · `signage/gym/02-leaderboard` `champ.k` · `signage/menus-pos/05-86-board` `out.2.when` · WebKit only: `signage/church/{03-this-week,03-this-week-light}` `title.pre`, `hs/ath-standings` `title.sup`, `count.label` on `hs/bell-schedule-orbit`, `school/elem-bell-color-hop`, `school/elem-bell-sun-clock`, `school/ms-bell-locker-line`, `school/ms-bell-rotation-radar`, `signage/fashion/05-event-trunkshow` `brand.{mono,name,tag}`, `m2v`, `school/campus-pulse/02-digital-signal` `announcement.{label,message}` | the big line (`wel.t1`, `ser.t1`, `feat.t1`, `champ.name`, `count.value`, `ev.t`, `hero.deck`, …) |

**After.** On every packaged board, in both engines, every point of a text field's words that is visibly painted answers that field when clicked (or a field nested in it whose words are there, or — reported, never silent — another field whose painted words share that exact point). Nothing changes on a played board.

**Deliberately unchanged: an empty logo over the initials.** On six news boards (`school/{elem-news-mailroom,elem-news-storybook,elem-news-tv-cart,ms-news-locker-channel,ms-news-notebook-cut,ms-news-studio-switcher}`) the school's initials are drawn under a sibling logo `<img data-imgslot="school.logo">` that has no picture yet. The initials are visible; a click there opens `school.logo`, and keeps doing so. A first version of this change gave that click to the initials, and `external-html-clickedit.spec.ts` failed on `school/elem-news-storybook` (and, for a different reason fixed by the inner-60% rule below, on `hs/caf-today`) in both engines: a click on an empty picture slot is how its picture is chosen, so a picture slot is never see-through. The sweep records such points as "empty picture slot on top" (only these six boards' `school.initials`; named in the report), not as misses — and only when the slot does not contain the words: text nested inside a picture slot still has to answer. Whether the initials should be clickable on the board there is an owner's call; the panel still lists them. Those six boards are not baked.

### The leads in the brief, reproduced or not

- `signage/bar/05-now-pouring` `hero.eye` — **did not reproduce** here, in either engine: the eyebrow's centre box is under the empty-photo placeholder, but every visible point of its words (11 in each engine) answered `hero.eye` on master. The owner's twelfth field is still most likely this one with the owner's fonts (wider glyphs reach under the placeholder label); the new block is not baked into this board, because nothing failed here. See "Not covered".
- `signage/bar/02-cocktail-menu` `feat.t1`, `feat.t2` — reproduced (nothing answered).
- `church/01-welcome-*`, `02-series*`, `bar/06-tonight-live` `feat.time` — reproduced. `signage/hospitality/07-group-welcome` `hero.t2` — **did not reproduce**: 19 visible points answered in Chromium; in WebKit its centre answered.
- `signage/worship/weekly-v2-weekline` `event.2.day`, `event.4.day` — **did not reproduce** as a miss once the sweep clicks the words' own ink: the dot covers the middle of the word, and each visible point beside it answers (10 points each, both engines).
- `hs/caf-today`, `hs/ath-broadcast` `ticker.tag` — **not a board defect**: the scrolling message passes over the tag; when it does, the message's words are on top there. The sweep now re-reads the pixels after a miss and records such a point as "moved" (see the report).
- `kiosk/qsr` `deal.d{1,2,3}.save` — reproduced (the deal photo's tint box is on top of the "Save $4" pill).
- `school/ms-bell-rotation-radar` `period.*` — reproduced on the words themselves: each row draws a 1 px rule (`.slot:before`, `top:50%`) through the middle of its text.
- "About a dozen per engine never classified" — all classified now; see the excused list in the report.

## The rule the board applies (in edit mode only)

`apps/web/scripts/board-click-resolver.cjs` — an additive block, `EDUCMS-CLICK-RESOLVE-V1`, baked before `</head>` of the boards that need it. It sits beside the board's existing click shim (V15/V16, the menu `CLICK-V3`, or the kiosk `_edit-shim.js`) and changes none of them.

On a real pointer click while the editor has the board in edit mode:

1. **Which words are at the point.** A text field (a `[data-field]` that is not a picture and has its own text) has words at the point when the point is inside the line of one of its own text nodes — the text's box with half the leading taken off each side, because CSS centres the font's content area on the line. So the part of a headline's box that hangs above or below its line (line-height under 1) is not the headline. Words that are not painted (`visibility`, or the opacity of the text and its ancestors multiplying to under 5%) do not count.
2. **Nothing to decide.** No field's words at the point: the click keeps its target (a click plainly on a photo, a button or an action stays there). The only words there are those of the element that took the click: nothing changes.
3. **Paint order.** The candidate words are made hit-testable for one synchronous `elementsFromPoint` call (their inline `pointer-events` is put back before anything paints), and the list is walked from the top. See-through, and skipped: an element that is not painted; an image that has not loaded and is not itself a picture slot; an element with no background colour or picture, no own words at the point, that is not an image, video, canvas, frame, form control, SVG or picture slot; and an ancestor of the candidate words (it paints its own background under them — when it is listed above them, it is for one of its `::before`/`::after` boxes). The first other element ends the walk: whatever is under it is hidden. A candidate field met on the way joins the list; a candidate with its own background also ends the walk.
4. **Which words win.** The topmost candidate wins — so a click on a headline's own glyphs keeps the headline, never faint text behind it — unless the point is on the outer edge of the topmost line (more than 60% of the way from its middle to its edge: where a line has no capital or lowercase ink) and well inside another painted line there (at least 0.3 nearer its middle, and inside 60%). That is the big line's overhang over a small line. And the block overrules the browser's choice only when the point is on the inner 60% of the winning line: on a line's outer edge (above the capitals, below the baseline) there is no ink to have aimed at, and the click keeps its target. (This is what keeps `external-html-clickedit.spec.ts` green on `hs/caf-today`: its click on the centre of the logo slot falls on the very bottom edge of the initials' line, nested in the slot; the browser gives it to the slot's wrapper, and so does the block.)
5. The chosen field is reported with the message every shim sends (`educms-field-click`, `kind: 'text'`, or `'action'` for a text that is also an action) and the click stops there (`stopImmediatePropagation`). Its document listener is registered while the page loads, before the shared media companion's, which otherwise stops any click on a photo.

**Deliberately not taken:**
- A click on an opaque thing over the words (a photo, a card with a background, a dot, a picture that has loaded) keeps that thing. So does a picture slot with no picture yet (the empty logo above).
- The innermost editable element still wins whenever it is the text under the pointer; a kiosk action button's label edits the label, the rest of the button configures the action — the block only acts when the element that took the click is not the words.
- A `::before`/`::after` of an ancestor that hides the words completely is the one cover the block cannot see: the hit test cannot tell a pseudo-element from its element, so the block treats it as see-through and would give the click to the hidden words. **Not measured**: the sweep clicks only visible words, so it would not notice this.
- Keyboard and scripted clicks (`detail === 0`, untrusted events) are left alone.
- The live player never sends `educms-edit-mode`, so the block's two listeners return at once there. It is ES5 and has no `inset` or `gap` (checked with acorn `ecmaVersion: 5` and grep).

## The test — `apps/web/tests/e2e/board-text-click-sweep.spec.ts`

What it adds to the 2026-12-12 sweep:

- The centre click is a fast path. A field whose centre does not answer (covered, empty, off-screen, moving, invisible because an ancestor's opacity is ~0, or another field answered) is judged by **pixels**: candidate points every ~14 px along each line of its own words (at most 24 per field); the field is hidden (`visibility:hidden !important`) between two captures with it shown; where the two shown captures agree and hiding the field changes the 11 × 11 px box, its words are visible there, and the point clicked is the **changed pixel nearest the candidate, deepest in the ink** (so a word half under a card is clicked where it shows). Every such point must report the field, or a field nested in it whose own words are at that point.
- **Shared points**, accepted and reported: the answering field's line (half-leading off) holds the point and its words are painted there — its ink changes within 2 px when it is hidden, or it is on top at the point, painted (opacity, visibility), and the point is on the inner 60% of its line.
- **Moved points**, reported and not asserted: after a miss, the pixels are read again; if the words are no longer visible there (a ticker passed over), the point is "moved"; if they are, the click is made again.
- **Paused**: a field whose words never hold still (a scrolling ticker message) is read again with the board's CSS animations paused (`document.getAnimations()`), clicked while paused, and the animations resumed.
- **Excused**, with the reason in the report: `zero-size` (no box), `hidden` (its own `visibility`/opacity), `off-screen`, `not-painted` (hiding it changes no pixel at any candidate point), `never-still` (no stable pair of captures even paused). The 2026-12-12 sweep did not count fields with no box or hidden at all; they are now counted as excused.
- `BOARD_TEXT_SWEEP_NOW=2026-12-14T10:30:00` starts every board's clock at that time (bell boards draw the current period differently).
- Pins in the default sample: one board per cause (`VISIBLE_TEXT_PINS`).
- `apps/web/tools/summarize-board-text-sweep.cjs <report.jsonl> [--fields]` prints the numbers, misses, shared and moved points, and every excused field.

The report from the final full runs is committed: `docs/handoffs/2026-12-14-visible-text-sweep-report.txt`.

## Results

All runs: this container (4 cores, Linux fonts; the spec blocks external font requests), `next dev` on :3100 (the real server, with its frame headers), `playwright.sandbox.config.ts`, three workers, Playwright 1.59.1's own Chromium and WebKit. "Fields" are all `[data-field]` text fields found (15,028); the 2026-12-12 sweep did not count those with no box or hidden at all, so its numbers are not comparable one for one. These are the last runs, with the final spec and the final block.

**Full corpus, `BOARD_TEXT_SWEEP=all`** (330 boards + the discovery test = 331 tests per engine). "Before" = master's boards with this branch's spec; "after" = this branch.

| | Chromium before | Chromium after | WebKit before | WebKit after |
|---|---|---|---|---|
| tests | 17 failed, 314 passed (4.7 min) | **331 passed (2.9 min)** | 26 failed, 305 passed (8.2 min) | **331 passed (5.7 min)** |
| asserted fields | 11,250 | 11,246 | 11,257 | 11,251 |
| — by their centre | 11,163 | 11,162 | 11,155 | 11,145 |
| — by visible points of their words (points clicked) | 87 (828) | 84 (802) | 102 (972) | 106 (1,013) |
| — points shared with another field's painted words | 8 | 8 | 21 | 20 |
| **misses** | **48** | **0** | **62** | **0** |
| excused: zero-size | 3,480 | 3,480 | 3,480 | 3,480 |
| excused: hidden | 59 | 59 | 59 | 59 |
| excused: off-screen | 157 | 157 | 156 | 155 |
| excused: not-painted | 82 | 86 | 76 | 83 |
| excused: never-still / replaced | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 |
| read with the board's animations paused | 8 | 8 | 8 | 12 |

The boards that failed "before" are exactly the 26 baked boards: 17 in Chromium, all 26 in WebKit (every Chromium one is among them). Small run-to-run differences in the excused, shared and paused counts are animated boards caught at different moments. Every excused field, every shared point, every "moved" point and every "empty picture slot on top" point of the "after" runs is named in `docs/handoffs/2026-12-14-visible-text-sweep-report.txt`.

Earlier full runs, with earlier forms of the spec and block, agree in kind (all recorded in this session, not repeated here): with the clock fixed at 08:10, 11:00 and 13:40 (`BOARD_TEXT_SWEEP_NOW`, Chromium only), "before" failed on the same boards at each hour and "after" passed 331 of 331 at each hour. Those time runs predate the last three changes (the empty-picture rule, the inner-60% rule, the "replaced" record); they were not repeated with the final code.

**Default sample** (no `BOARD_TEXT_SWEEP`: 10 + 6 pins and the first board of every family, 40 boards + discovery): 41 passed in each engine — Chromium 27 s, WebKit 40 s.

**The assertion can fail.** The block baked into the 26 boards with `resolve()` made to return the click's own target (`return cur;` — the rule switched off), on a scratch copy of master's boards served by a static server: Chromium 17 of 26 boards failed (9 passed), 48 misses; WebKit 25 of 26 failed, 61 misses — the fields of the "before" runs, each named with what answered (e.g. `signage/bar/02-cocktail-menu.html  feat.t1  8/8 visible points -> (nothing)  [on top: section.feature]`). A different break — picking the bottom-most painted words instead of the topmost — was tried on an earlier form of the block and was NOT caught in Chromium (31 of 31 passed): no point on these boards has two painted candidates where the order decides. So the "topmost words win" half of the rule is not proven by the sweep.

**Played boards unchanged.** `node apps/web/tools/compare-played-boards.cjs http://127.0.0.1:3201 http://127.0.0.1:3202 <the 26 boards>` (3201 = a copy of master's `apps/web/public`, 3202 = this branch's), Chromium and WebKit, never in edit mode, Playwright's fake clock, videos paused on frame one. Up to four rounds of before/after renders per board; a board passes when an "after" render equals a "before" render on pixels (byte for byte at 3840×2160, kiosks 1920×1080), on the whole document with every computed style (the added block left out), and — on the kiosk — on its text after five taps. Result: **51 of 52 board × engine pairs exactly equal** (47 in round 1, 4 in rounds 2–4: two renders of the *same* copy can differ by a photo or font decoding late); **1 decided by the document only** — `school/ms-bell-rotation-radar` in WebKit, whose four "before" renders themselves gave four different pictures; its document and computed styles equal a "before" load. `kiosk/qsr`: equal, including after five taps, in both engines. Exit 0. Run on the block one step before its final form (the inner-60% line, which runs only in edit mode); not repeated. Earlier forms of this tool (single captures, the document read while CSS animations ran, custom properties in Chromium's unstable order) reported differences that two "before" renders also showed; that was fixed in the tool, not the boards.

**Other checks (this branch):**
- `node apps/web/tools/check-board-editability.cjs` — OK, 332 boards click-editable.
- `node apps/web/tools/check-inset-serialization.cjs` — clean (744 files, 0 landmines). The block has no `inset` or `gap`; it parses as ES5 (acorn, `ecmaVersion: 5`) and is ASCII.
- `node scripts/check-rulebook.cjs` — PASS (counts unchanged: the shim is still V16).
- `node apps/web/tests/cross-browser/kiosk-edit-shim.cjs` — 5 passed (WebKit).
- Web typecheck: `npx tsc --noEmit -p apps/web/tsconfig.json` — 0 errors, after building the workspace packages this container lacked (`pnpm --filter "./packages/*" build`). `next build` was not run.
- Jest `apps/web/src/components/template-builder` — 137 suites, 1,452 tests passed.
- `external-html-clickedit.spec.ts` + `builder-media-editing.spec.ts` + `board-text-click-target.spec.ts`, both engines, three workers: 238 passed, 2 failed — WebKit `builder-media-editing` "holiday photos replace, rotate, restore, undo and save (landscape)" and "live information portrait reuses native controls…". Neither touches a changed board; run alone, both pass on this branch and on master. A load flake, not this change. `external-html-clickedit` passed in full, including `hs/caf-today` and `school/elem-news-storybook`, which failed on a first version of the block (see "Deliberately unchanged").
- `homebuilder-image-controls.spec.ts`: 4 tests fail in both engines on this branch AND on master in this container (`[data-imgslot="tour.image"] img` never appears). Environment; the photo boards are not touched here.
- `node apps/web/tools/check-poster-freshness.cjs 65dc04b` — OK, 26 boards changed, every poster updated (by provenance).
- `node apps/api/scripts/build-designer-exemplars.cjs --check` — **STALE, left for you** (out of my scope: `apps/api`). `signage/retail/02-storefront-aperture` is an AI-designer exemplar (landscape and portrait). Its compiled exemplar HTML is unchanged (scripts are stripped); only `sourceSha256` (×2) and `strippedRuntimes` (×2, gains `EDUCMS-CLICK-RESOLVE-V1`) change in `apps/api/src/ai/designer-exemplars.generated.ts` — 4 lines, checked by writing to a scratch path with `DESIGNER_EXEMPLARS_OUT`. Run `node apps/api/scripts/build-designer-exemplars.cjs` on the merged tree; `designer-exemplars.spec.ts` will fail until you do.
- Lint: the spec lints clean; the new `.cjs` scripts trip `@typescript-eslint/no-require-imports` exactly as every existing `.cjs` script in `apps/web/scripts` does.

## Boards changed, and by which command

Only by the injector, from `apps/web`:

```
node scripts/inject-click-resolver.cjs \
  hs/ath-standings.html hs/bell-schedule-orbit.html hs/caf-today.html hs/hall-bulletin.html \
  hs/zine.html kiosk/qsr.html school/campus-pulse/02-digital-signal.html \
  school/elem-bell-color-hop.html school/elem-bell-sun-clock.html school/ms-bell-locker-line.html \
  school/ms-bell-rotation-radar.html signage/bar/02-cocktail-menu.html \
  signage/bar/06-tonight-live.html signage/church/01-welcome-flagship.html \
  signage/church/01-welcome-light.html signage/church/02-series-light.html \
  signage/church/02-series.html signage/church/03-this-week-light.html \
  signage/church/03-this-week.html signage/fashion/05-event-trunkshow.html \
  signage/gym/02-leaderboard.html signage/gym/leaderboard-v1-champion-wall-landscape.html \
  signage/menus-pos/05-86-board.html signage/retail/02-storefront-aperture.html \
  signage/retail/04-endcap-object-study.html signage/worship/giving-v3-one-more-seat.html
node scripts/inject-click-resolver.cjs --list    # prints exactly these 26
```

Each board gains one `<script>` block before `</head>` and nothing else (`git diff --numstat` on `apps/web/public/templates`: 26 boards with only added lines). A second run changes nothing. No existing shim was re-baked: `inject-shim-v2.cjs`, `inject-click-shim.cjs` and `inject-media-controls.cjs` were not run, `_edit-shim.js` is unchanged, and the 212 boards on V15 stay on V15 (V16 also changes how saved overrides are applied, so re-baking them would change played boards). If the other builder's branch changes any of these 26 files, re-run the command on the merged tree.

Then the posters' provenance (`_thumbs/poster-manifest.json`, the 26 entries only), from `apps/web`:

```
node -e 'const fs=require("fs"),c=require("crypto"),M="public/templates/_thumbs/poster-manifest.json",m=JSON.parse(fs.readFileSync(M,"utf8"));for(const b of process.argv.slice(1)){m[b.replace(/\.html$/,"")]=c.createHash("sha256").update(fs.readFileSync("public/templates/"+b)).digest("hex").slice(0,16)}fs.writeFileSync(M,JSON.stringify(Object.fromEntries(Object.entries(m).sort()),null,2)+"\n")' $(node scripts/inject-click-resolver.cjs --list)
```

(the hash `gen-template-posters.cjs` records: sha256 of the served HTML, first 16 hex). The PNGs are not regenerated and `POSTER_VERSION` is not bumped: the posters were captured on macOS with fonts this container lacks, the poster capture never sends edit mode, and the played-board proof shows the rendered boards are unchanged.

## Not covered

- **The owner's remaining field.** `signage/bar/05-now-pouring` `hero.eye` does not fail here; it is not baked. If it still fails on the owner's machine (macOS fonts), it is the placeholder label (`.ph`, inside the photo panel, transparent) over the words: the block would take that click to the words, so baking this board is one command — but I could not reproduce the failure, so I did not change it.
- **Fonts.** The set of failing boards depends on fonts: WebKit here fails on 9 boards Chromium does not — eight of them lines laid over lines, and `hs/caf-today`'s flip card. With CI's or the owner's fonts other boards may fail; the sweep will name them, and baking one is one command.
- **The clock.** Bell boards draw the current period differently; I tried three hours in Chromium only. WebKit was run at the machine's time only.
- **Boards that draw two texts over each other** (`signage/fashion/05-event-trunkshow`: the title over "Trunk show" in WebKit; `school/campus-pulse/02-digital-signal`: the hero deck over the alert in WebKit). The block gives each point to the line it is on; the overlap itself is a board layout problem with these fallback fonts. Not changed: a layout fix would change the played board.
- A pseudo-element that hides words completely (see above): the block would hand such a click to the hidden words; the sweep cannot see that.
- **Moving boards.** A point the board moved over between reading and clicking is reported as "moved" and not asserted (one to four points per run: tickers and a flip card); text moved by script, not CSS, is not paused.
- **The real builder.** The sweep loads each board in a sandboxed frame as the builder does; `board-text-click-target.spec.ts` (the real builder route, Now Pouring and Beverages) passed in both engines; no builder-route test drives the 26 boards.
- **The AI designer's shim** (`apps/api/src/ai/designer-edit-shim.ts`) has neither the innermost rule nor this block. Out of scope; noted only.
- **Domino's** (`signage/qsr/11-dominos-pizza-board`) has a hand-crafted click handler; it passed here and is not baked.

## Owed

- `node apps/api/scripts/build-designer-exemplars.cjs` (apps/api, yours) — see above.
- Posters on a Mac only if you want them regenerated literally: `node apps/web/scripts/gen-template-posters.cjs http://localhost:8910 $(node apps/web/scripts/inject-click-resolver.cjs --list)` and bump `POSTER_VERSION`; they should come out identical.
- A look at `kiosk/qsr` on a real kiosk is not needed for markup (none changed), but the block does register a document click listener there that returns at once outside edit mode; the played proof includes five taps in both engines.
- A different vendor's review.

