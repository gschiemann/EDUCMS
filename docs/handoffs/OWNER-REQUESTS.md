# Owner requests — the open ledger

One line per thing the owner asked for, and where it stands. **Every session reads this first**, adds each new owner request the moment it is made, and updates statuses in the same pull request that changes them. An item leaves "open" only with evidence: a merged PR plus a deploy whose `/api/v1/health` `commit` is at or after the merge, or a screenshot. "Built" without that evidence is **unverified**. Never delete a row; mark it.

Status words: **open** (nobody on it) · **building** (an agent is on it; branch named) · **in PR** · **live** (merged and deployed, verified) · **owed** (needs the owner or a bench screen) · **decided-no** (with the owner's words).

## Content and assets

| Asked | Item | Status |
|---|---|---|
| 2026-12-11 | Upload a .zip and have it unpacked into assets (browser unzip, caps, folders) | merged — #440, deployed (health commit e9cb765) |
| 2026-12-11 | Some previews don't load after a multi-file upload (≈1 in 10; fine after refresh) | merged — #437, deployed (health commit e9cb765) |
| 2026-12-11 | Uploads window never closes after uploads finish | merged — #437, deployed (health commit e9cb765) |
| 2026-12-11 | Folders: most recently opened/touched first by default | merged — #437, deployed (health commit e9cb765) |
| 2026-12-11 | Assets filters: landscape / portrait, images / video | merged — #437, deployed (health commit e9cb765) |
| 2026-12-11 | URL content refresh: Never / 30 min / 2 h / 24 h (a solo URL never reloads today) | merged — #439, deployed (health commit e9cb765) |

## Playlists

| Asked | Item | Status |
|---|---|---|
| 2026-12-11 | Set image transitions while creating a playlist (never for video) | merged — #434, deployed (health commit e9cb765) |
| 2026-12-11 | Template content shows a real preview and info | merged — #434, deployed (health commit e9cb765) |
| 2026-12-11 | **Templates mixed into playlists as slides among images and videos, with reorder, timing, delete — "anything I want to do, I should be able to do there"** | merged — #446, deployed (health commit e9cb765) — on-glass unverified |
| 2026-12-11 | Playlist list sorted newest first | merged — #434, deployed (health commit e9cb765) |
| 2026-12-11 | Attaching a schedule (publishing) should count as "newest" in that sort — schedules have no timestamp today | open |
| 2026-12-11 | "Keep screens in sync" — save failures were silent; now warned | merged — #434, deployed (health commit e9cb765) |

## Screens, the web player and the foldable LED

| Asked | Item | Status |
|---|---|---|
| 2026-12-11 | Never see "Web player update available"; updates must just happen | merged — #438, deployed (health commit e9cb765) |
| 2026-12-11 | 7 screens stuck on old web builds for days/weeks (no time zone set; never idle) | merged — #438, deployed (health commit e9cb765) |
| 2026-12-11 | Restore trust: the code paints off the lit strip on LED posters; screen must confirm it shows | merged — #441, deployed (health commit e9cb765) — on-glass unverified |
| 2026-12-11 | Foldable LED: "Folded — two faces" canvas (same content both faces, back face upright, alerts on both) | merged — #441, deployed (health commit e9cb765) — on-glass unverified |
| 2026-12-11 | Foldable LED: different content per face | open — large, life-safety CHANGE class |
| 2026-12-11 | Too many screen settings — redesign per Fable's before/after mock-up | merged — #444, deploy not yet verified |
| 2026-12-11 | "Clear update quarantine" shown on every screen — hide unless one is held back | merged — #444, deploy not yet verified |
| 2026-12-11 | The Foldable LED itself: press Refresh, then Show code; after trust, push the APK (expect a tap on the panel) | owed — owner at the screen |

## Branding and sign-in

| Asked | Item | Status |
|---|---|---|
| 2026-12-11 | A scan rebrands the name and tagline too | live — #429 (deploy unverified at time of writing) |
| 2026-12-11 | Name and tagline optional; blank means nothing on screens | merged — #436, deployed (health commit e9cb765) |
| 2026-12-11 | Kodak tenant still shows Herbalife branding | owed — rescan after #429 |
| 2026-12-11 | The scanned ACCENT colour is used nowhere in the dashboard — apply primary and accent across the whole tenant UI so it feels like the customer's own website | first pass merged — #445 (primary and accent through the tenant UI, emergency pages included); owner to confirm it goes far enough |
| 2026-12-11 | Logo-only brand: React widgets (LOGO v2, hallway) still show the name; menu-board scripts keep an empty box; boards change only after "Apply to templates" | open — follow-ups to `claude/branding-optional-name-tagline` |
| 2026-12-11 | Sign-in: email first, next page knows passkey vs password | merged — #432 (deploy unverified) |
| 2026-12-11 | Settings: one navigation instead of an overview page plus a different menu | merged — #443, deployed (health commit e9cb765) |

## Touch kiosk

| Asked | Item | Status |
|---|---|---|
| 2026-12-11 | Fix all touch issues | live — #426, #428 |
| 2026-12-11 | Fix everything the design review flagged | merged — #430 (deploy unverified; bench drill owed) |
| 2026-12-11 | "Larger text" removed (could not work without per-widget reflow) — a real version | open |
| 2026-12-11 | Builder bottom bar on one row | merged — #442, deployed (health commit e9cb765) |

## Added 2026-12-11 (evening)

| Asked | Item | Status |
|---|---|---|
| 2026-12-11 | Screen status chip and playlist panels still say "Re-pair required" — match the trust-code wording | open |
| 2026-12-11 | Settings one-navigation (#443) replaced the overview page the owner chose on 2026-12-04 — confirm or restore | owed — owner decision |
| 2026-12-11 | Per-playlist-item URL refresh override | open |
| 2026-12-11 | APK watchdog when a reload message is missed | open |
| 2026-12-11 | Different-vendor reviews owed: email-first sign-in #432, LED trust-code ack #441, touch fixes #430 | owed |

## Template editor — reported 2026-12-12

Verdict reported to the owner: hold a broad launch of the editor until the six defects below are fixed and checked on real screens.

| Asked | Item | Status |
|---|---|---|
| 2026-12-12 | Edits can disappear after the editor says "Saved" | merged — #454 |
| 2026-12-12 | Pasting a full-width element can break saving | merged — #454 |
| 2026-12-12 | Ctrl+S does nothing on starter templates | merged — #454 |
| 2026-12-12 | Duplicating an interactive (touch) template can lose pages and navigation | merged — #453 (API); different-vendor review owed |
| 2026-12-12 | Delete during Preview removes design elements | merged — #452 |
| 2026-12-12 | Rotated images can overlap neighbouring text | merged — #452 |
| 2026-12-12 | Layers can delete an object on another page you can't see | merged — #457 |
| 2026-12-12 | Paste puts the copy on the source page, not the page you are on | merged — #457 |
| 2026-12-12 | Bring forward / back spends a step on another page's layer | merged — #457 |
| 2026-12-12 | Ctrl+S while still typing in a text label doesn't save the text | merged — #459 |
| 2026-12-12 | Cleared text comes back as "Your text here" in Preview | merged — #459 (its editor hint broke the Taurus style check; repaired in #465) |
| 2026-12-12 | Alignment set in the bottom bar and in Properties disagree | merged — #459 |
| 2026-12-12 | Ctrl+B / I / U / Shift+X do nothing on a selected text widget | merged — #459 |
| 2026-12-12 | A square (1080×1080) design doesn't fit the canvas at 100% | merged — #458 |
| 2026-12-12 | Zooming in clips the canvas's left edge | merged — #458 |
| 2026-12-12 | Duplicating two objects needs several undos | merged — #458 |
| 2026-12-12 | Shift-click on a second image doesn't add it to the selection | merged — #458 |
| 2026-12-12 | Nudging a group collapses the spacing between objects | merged — #458 |
| 2026-12-12 | Locked + unlocked selection shows resize handles that do nothing | merged — #458 |
| 2026-12-12 | B14 — 12 text fields select the wrong photo when clicked | merged — #472 (2026-12-13), live. Reproduced first: on master 12 of 38 browser tests fail (ten boards: four menu boards and six kiosk boards, 29 text fields); with the fix 38 of 38 pass in Chromium and in WebKit. Posters for the 30 re-injected boards were not regenerated (they need a Mac for the fonts); the pixels on a screen do not change |
| 2026-12-12 | B15 — Delete removes content behind an open dialog (and B20 — Escape cancels a drag in progress) | merged — #462 |
| 2026-12-12 | B16 — Restoring a version silently destroys unsaved edits | live — #466, merged 2026-12-13. Found in review and fixed in the same batch: after a restore that changes the pages, Undo could put a removed page's widgets on the start page; such a restore now starts a fresh undo history and says so |
| 2026-12-12 | B17 — Draft recovery overwrites newer work with no Undo | live — #466, merged 2026-12-13 |
| 2026-12-12 | B18 — Saving in one tab erases another tab's recovery draft | live — #466, merged 2026-12-13 |
| 2026-12-12 | B21 — Retrying a failed copy creates duplicate templates | live — #466, merged 2026-12-13; different-vendor review of the copy idempotency (API) owed |
| 2026-12-12 | B22 — A locked layer can still be moved by Align left in Properties | live — #466, merged 2026-12-13 |
| 2026-12-12 | B23 — Image alt text never reaches the image (canvas, Preview, player) | live — #466, merged 2026-12-13. Reproduced first. Seven themed logo variants still carry a fixed alt text (follow-up) |
| 2026-12-12 | B24 — Clicking a text field without typing wipes Redo | live — #466, merged 2026-12-13 |
| 2026-12-12 | B25 — Text that overflows its box saves with no warning; offer fit/resize | live — #474, merged 2026-12-14 (the API and the web deploy report the merge commit); every diff read and every test run by the Lead on the pushed tree. Review measures every text box with the screen's own component and offers Shrink text / Make the box fit / Keep it cut off. Not covered yet: tickers, announcements, themed headlines, buttons, packaged boards; "Make the box fit" grows the height only |
| 2026-12-12 | B26 — Keyboard focus on a canvas object is invisible | live — #466, merged 2026-12-13. Reproduced first; Enter selects the focused object |
| 2026-12-12 | B27 — Dragging on a tablet (touch) does nothing | live — #466, merged 2026-12-13. Reproduced first with emulated touch in Chromium; real iPad/Android owed |
| 2026-12-12 | B28 — Opening a template while someone else's save is half-way can silently undo their change (two editors, different text boxes) | live — #466, merged 2026-12-13. Save is one request and one database transaction, with the conflict check at commit; a different-vendor review of the save path is owed |
| 2026-12-12 | B29 — Restoring a draft after a save conflict lets the next ordinary Save overwrite the other person's work | live — #466, merged 2026-12-13. Reproduced first |
| 2026-12-12 | B30 — A save that half-fails (settings saved, layout refused) hides the still-valid draft on reopen | live — #466, merged 2026-12-13. With one request there is no half-saved state to hide the draft |
| 2026-12-12 | B31 — Try again after a half-failed save wrongly reports a competing editor | live — #466, merged 2026-12-13 |
| 2026-12-12 | B32 — A slow "Reload theirs" replaces edits made after the click, with no Undo | live — #466, merged 2026-12-13. Reproduced first |
| 2026-12-12 | B33 — Edits made while a copy is being saved (starter or Save as copy) are missing from the copy | live — #474, merged 2026-12-14 (the API and the web deploy report the merge commit); every diff read and every test run by the Lead on the pushed tree. Known limit: a page added to the source while the copy is being made is not copied |
| 2026-12-12 | B34 — Text still being typed on the canvas has no draft and no reload warning | live — #474, merged 2026-12-14 (the API and the web deploy report the merge commit); every diff read and every test run by the Lead on the pushed tree. Known limit: typing inside a packaged board's own frame is not covered |
| 2026-12-12 | B35 — Clearing a template's description does not save | live — #466, merged 2026-12-13 |
| 2026-12-12 | B36 — Deleting a page the dialog calls empty can destroy a saved widget (an unsaved move off that page) | merged — #469, live (API and web at the merge commit). Reproduced first: 8 of 10 real-database tests failed on the old code, 10 of 10 pass. Different-vendor review owed (API) |
| 2026-12-12 | B37 — Export then import drops the touch setting, the idle timeout and a button's direct page link | merged — #469, live (API and web at the merge commit). Reproduced first: 8 of 10 real-database tests failed on the old code, 10 of 10 pass. Different-vendor review owed (API) |
| 2026-12-12 | B38 — Restoring a version after a page was deleted puts its content on Home and revives broken links | merged — #469, live (API and web at the merge commit). Reproduced first: 8 of 10 real-database tests failed on the old code, 10 of 10 pass. Different-vendor review owed (API) |
| 2026-12-12 | B39 — A screen can show nothing although a page has content (empty start page, touch off) | merged — #470, live on the web player. Reproduced first: 4 of 5 browser tests failed on the old code in WebKit, 5 of 5 pass in WebKit and Chromium. CI did not run this browser test (its shards were cancelled); bench check on a physical player owed |
| 2026-12-12 | B40 — Removing the page a visitor is on leaves only the shared footer until a reload | merged — #470, live on the web player. Reproduced first: 4 of 5 browser tests failed on the old code in WebKit, 5 of 5 pass in WebKit and Chromium. CI did not run this browser test (its shards were cancelled); bench check on a physical player owed |
| 2026-12-12 | B41 — Adding a second slide does not start rotation until the player restarts | merged — #470, live on the web player. Reproduced first: 4 of 5 browser tests failed on the old code in WebKit, 5 of 5 pass in WebKit and Chromium. CI did not run this browser test (its shards were cancelled); bench check on a physical player owed |
| 2026-12-12 | B42 — Preview invites taps and stays on Home while a touch-off screen rotates pages | merged — #473 (2026-12-13), live. Reproduced first; Preview now uses the player's own page rules instead of a copy of them |
| 2026-12-12 | B43 — Review misses pages that link only to each other and cannot be reached from the start | merged — #473 (2026-12-13), live. Reproduced first |
| 2026-12-12 | B44 — Review does not warn about a button-list row that does nothing | merged — #473 (2026-12-13), live. Reproduced first; a row marked "Just a label" is drawn as a label on the screen, not as a button |
| 2026-12-12 | B45 — Ctrl+S saves the previous position while the number field shows the new one (typed 35, saved 10) | live — #474, merged 2026-12-14 (the API and the web deploy report the merge commit); every diff read and every test run by the Lead on the pushed tree. Reproduced first. A save (Ctrl+S, the toolbar, Put on a screen) first commits the number still being typed, as one Undo step. Found in the Lead's review and fixed with a failing test first: a typed template-level number (the idle-return seconds) was handed back as "clean" on leaving the field |
| 2026-12-12 | B46 — Typing one coordinate and pressing Enter costs two Undo steps | closed as not reproduced — the guard tests are live in #474 (merged 2026-12-14): on the 2026-12-12 base Enter, Tab and a click away are each one Undo step (X, width, opacity, and X in pixels; Jest, Chromium, WebKit). The tests ship as a guard; a fresh check by the owner is asked |
| 2026-12-12 | B47 — Replace image on a carousel saves the new file but the old photo keeps playing | live — #474, merged 2026-12-14 (the API and the web deploy report the merge commit); every diff read and every test run by the Lead on the pushed tree. Reproduced first. Replace asks which photo when the carousel holds several |
| 2026-12-12 | B48 — Crop / fit: the toolbar, Properties and the screen disagree about which part of a carousel photo shows | live — #474, merged 2026-12-14 (the API and the web deploy report the merge commit); every diff read and every test run by the Lead on the pushed tree. Reproduced first. One reader answers the fit for the toolbar, Properties and the screen, and it answers what a screen already draws, value by value — no running screen changes its crop |
| 2026-12-12 | B49 — The carousel file chooser opens below the visible screen | live — #474, merged 2026-12-14 (the API and the web deploy report the merge commit); every diff read and every test run by the Lead on the pushed tree. Reproduced first; the chooser opens in view |
| 2026-12-12 | B50 — Align right on a rotated image clips it (45°: 162 px past the edge) or leaves a gap (90°: 276 px) | live — #474, merged 2026-12-14 (the API and the web deploy report the merge commit); every diff read and every test run by the Lead on the pushed tree for the 45° case (the visible corner stops at the edge). **Owed: the owner's decision on the 90° case** — it cannot end flush under today's save rule (the stored box must sit inside the canvas even when the rotated photo is narrower than it); changing that rule reaches the API validation, native-video overlap on screens and thumbnails |
| 2026-12-12 | B51 — Review's off-screen check misses the clipped corner of a rotated photo | live — #474, merged 2026-12-14 (the API and the web deploy report the merge commit); every diff read and every test run by the Lead on the pushed tree. Reproduced first; Review checks the rotated footprint |
| 2026-12-12 | B52 — Dragging several selected photos into an edge squeezes the spacing between them, and it saves that way | live — #474, merged 2026-12-14 (the API and the web deploy report the merge commit); every diff read and every test run by the Lead on the pushed tree. Reproduced first; a group dragged into an edge keeps its spacing |
| 2026-12-12 | B53 — Dragging a resize handle past the edge moves the opposite side | live — #474, merged 2026-12-14 (the API and the web deploy report the merge commit); every diff read and every test run by the Lead on the pushed tree. Reproduced first |
| 2026-12-12 | B54 — A tiny resize triples a thin banner's height (1% to 3%; typing 12 px gives 32) | live — #474, merged 2026-12-14 (the API and the web deploy report the merge commit); every diff read and every test run by the Lead on the pushed tree. Reproduced first |
| 2026-12-12 | B55 — The same drag distance lands in different places depending on how many mouse events arrive | live — #474, merged 2026-12-14 (the API and the web deploy report the merge commit); every diff read and every test run by the Lead on the pushed tree. Reproduced first; a drag lands by distance, whatever the number of mouse events |
| 2026-12-12 | B56 — Two selected photos snap differently depending on which one is dragged | live — #474, merged 2026-12-14 (the API and the web deploy report the merge commit); every diff read and every test run by the Lead on the pushed tree. Reproduced first; a selection snaps the same whichever member is dragged |
| 2026-12-12 | B57 — Resizing a selection sideways also changes its height when a member is rotated | live — #474, merged 2026-12-14 (the API and the web deploy report the merge commit); every diff read and every test run by the Lead on the pushed tree. Reproduced first |
| 2026-12-12 | B58 — Tab reaches group resize handles that are hidden from screen readers | live — #466, merged 2026-12-13. Reproduced first; the handles are labelled controls with arrow-key resizing. The single-object handles have no keyboard action yet (follow-up); screen-reader check owed |
| 2026-12-13 | B59 — Clicking into a canvas size field and leaving it without typing resizes the design (15360 wide becomes 10000; 128 high becomes 200) | live — #474, merged 2026-12-14 (the API and the web deploy report the merge commit); every diff read and every test run by the Lead on the pushed tree. Reproduced first. One size range (100–15360) for create, edit and Adapt; a field left unchanged never writes — proven by a sweep over every Properties field of every widget type |
| 2026-12-13 | B60 — A transparent PNG background makes dark text disappear on the screen (the editor shows light, Preview dark, the player black) | live — #474, merged 2026-12-14 (the API and the web deploy report the merge commit); every diff read and every test run by the Lead on the pushed tree. Reproduced first: choosing a picture cleared the saved colour, so the screen painted black under the transparent part (given the colour, the screen was already right). A picture now keeps the colour under it, and the canvas, Preview and the screen read one background rule. **Owed:** a check on a real screen and on a Taurus wall; a different-vendor review |
| 2026-12-13 | B61 — On a square display the background and the objects on it drift 210 px apart | live — #474, merged 2026-12-14 (the API and the web deploy report the merge commit); every diff read and every test run by the Lead on the pushed tree. Reproduced first. The background is painted on the same rectangle as the objects, so the two cannot drift on any display shape; a display that matches the design paints the same pixels as before (compared pixel by pixel at four sizes, both engines). **Owed:** the same checks as B60, plus a bench drill for a custom alert design with a picture or gradient background on a display of another shape — its bars beside the design are now the plain base colour instead of a stretched background |
| 2026-12-13 | B62 — A slow image upload replaces a background chosen after it started | live — #474, merged 2026-12-14 (the API and the web deploy report the merge commit); every diff read and every test run by the Lead on the pushed tree. Reproduced first. The newest choice wins; the losing file stays in the library and the editor says so. Lead's rule after review (failing tests first): an upload loses only to a later picture choice for the same place — not to an unrelated edit such as corner radius — and two photos dropped on a carousel both land |
| 2026-12-13 | B63 — Landscape Preview hides 32 px of the right edge in a 1440-wide window | live — #474, merged 2026-12-14 (the API and the web deploy report the merge commit); every diff read and every test run by the Lead on the pushed tree. Reproduced first |
| 2026-12-13 | B64 — Preview drops a background written as a CSS url(...) value that the canvas and the player show | live — #474, merged 2026-12-14 (the API and the web deploy report the merge commit); every diff read and every test run by the Lead on the pushed tree. Reproduced first; Preview reads the same background rule as the canvas and the screen |
| 2026-12-13 | B65 — Restoring a version in place brings back the old size but not its orientation (1920×1080 labelled portrait) | live — #474, merged 2026-12-14 (the API and the web deploy report the merge commit); every diff read and every test run by the Lead on the pushed tree. Reproduced against a real PostgreSQL (7 of 17 cases failed before the change). Restore in place writes the orientation that goes with the restored size. Production checked read-only on 2026-12-13: 0 of 696 templates have an orientation that disagrees with their size |
| 2026-12-13 | B66 — "Flip to portrait" on a square design marks it changed and does nothing | live — #474, merged 2026-12-14 (the API and the web deploy report the merge commit); every diff read and every test run by the Lead on the pushed tree. Reproduced first. A square design says "Square" and offers no flip (it is still stored as landscape) |
| 2026-12-13 | (found in the Lead's review, no report) A moved text on a photo board jumps back to where the board first drew it once the board has a replaced photo — in the editor and on a screen | live — #474, merged 2026-12-14 (the API and the web deploy report the merge commit); every diff read and every test run by the Lead on the pushed tree. Failing test first (9 of 13 cases; and in a real browser the saved offset read 0, 0). The board's text layout treated every picture, menu or live-data message as "no text styles"; only a message that carries text styles speaks for them now |
| 2026-12-13 | (found in the Lead's own browser runs, no report) A quick drag on a busy page — press, one move and the release arriving together — lost its release: the object landed late and the drag stayed open, so the next Escape threw the move away. Seen once as a WebKit miss under load, then reproduced on demand in both engines | live — #474, merged 2026-12-14: the drag is listening before the move that starts it returns (failing browser test first, both engines). Two browser specs that had not been run on the merged tree were also corrected (one read the background off the canvas element, one mocked the older save request) |
| 2026-12-14 | (found by the Lead reading the CI browser runs after the merge, no report) The board-text click test added in #472 fails in CI's WebKit for the real-estate kiosk board — three attempts of three, on the commit before the editor batch as well. It stayed hidden because that browser shard is cancelled at its 30-minute limit before it prints a failure, and the merge watcher tolerated the browser shards | in PR — pushed 2026-12-14: reproduced, and it is the test that was wrong, not the board — on all 330 boards, in both engines, a click on a text reports that text (11,139 clicks in WebKit and 11,168 in Chromium, each judged by the element the browser really pressed, no miss). The test's click recorder never ran in WebKit, so it judged by a point measured before the press and waited a second per click; with the fonts CI has, one label's centre sits on the line between two fields. The test now fails if it cannot see the real press. Not known until CI runs it: whether that browser shard now finishes inside its 30-minute limit. The merge watcher reads every page of a commit's checks (it read the first 100 of 164) |
| 2026-12-14 | (found by the Lead reading the code, no report, not reproduced yet) A rubber-band selection released in the same burst as its last move would select nothing — the same timing hole as the quick drag above, without data loss | in PR — pushed 2026-12-14: reproduced in both engines, failing browser test first — a band released right after its only move selected nothing. Three more defects of the same gesture found and fixed the same way: a cancelled touch left the band open on the canvas; a right-button press cleared the selection and drew a band; a second finger restarted the band and closed it. Owed: a touch check on a real tablet, a different-vendor review |
| 2026-12-13 | "Make sure u agree with every fix and test urself" | standing — the Lead reads every diff and runs every suite on the exact tree before a push; a builder's reported numbers are not evidence. In this batch that found four defects before they shipped: the idle-return number handed back as clean, an upload cancelled by an unrelated edit, a second carousel drop cancelling the first, and the board text above |
| 2026-12-13 | "Don't ever let these issue happen in our app again" | live — #474, merged 2026-12-14, and continuing — in that batch: the unchanged-field sweep over every Properties field, one background rule for canvas, Preview and screen with pixel comparisons, the newest-choice-wins suite, the board-message suite, and the editor invariants written into `apps/web/CLAUDE.md`. Next: the same sweep over the toolbar controls, and the newest-choice-wins suite through save, reload and copy |
| 2026-12-13 | (CI, not a report) One browser check missed once and passed on its retry: after reload and Restore, a photo board drew a moved text without its saved offset while the editor still held the offset | in PR — cause found and proven on 2026-12-14: the check was wrong, the product was right. A move reloads the board's frame; the check read its "moved" position in the new frame before the board's script had placed the text, so what it kept was the text's ORIGINAL position, and the comparison after the reload was off by exactly the drag. (The earlier note here, "the board lost the whole offset", had it backwards.) Proof: with that script held back 1.5 s the old check fails the same way while the text ends exactly where it was dragged. The corrected check waits for the reloaded frame, compares its baseline with the drag itself and the saved offsets with the drag in design pixels; it passed 10 of 10 in each engine, and 6 of 6 in each with the script held back |
| 2026-12-14 | (found while proving the row above; no report) A moved text on a photo board is drawn at its original place for a moment each time the board loads, then jumps to where it was moved — in the editor and on a screen | open — measured, not fixed. 4 frames (about 70 ms) on a fast local load; for as long as the board's layout script takes to arrive on a slow or first load (seen for 2 s with the script held back). 28 boards (the homebuilder and Brookfield sets), and only texts that were moved. Cause: saved positions are applied by the last script in the board, after the first paint. Recommended fix: place them before the first paint, behind a check that records every frame of a slow load. It changes what those boards draw in their first moment on a screen, so it gets its own branch, posters and a look on a bench screen |
| 2026-12-13 | Owner: "Make sure u agree with every fix and test urself" | in force — the Lead reads every change and runs every suite itself on the exact tree before a push: the whole API suite, the whole web suite, every check, the production build and the editor browser tests in Chromium and WebKit. A builder's reported numbers are not accepted as evidence |
| 2026-12-13 | Owner: "Don't ever let these issue happen in our app again" | in progress — (1) one local gate script now runs everything the required checks run, used before every push; (2) the two checks that went blind when widget defaults moved to their own files (the API identity test, the widget-truth guard) now follow the import and each has a test that fails without it; (3) three standing test suites are being designed for the bug classes found: looking at a field never changes a design; canvas, Preview and the player paint the same thing at every screen shape; the newest choice wins over a slow request |
| 2026-12-13 | Owner: "I started other agents" | noted — open pull requests and recent pushes are checked for overlap before every push from this session; none seen on 2026-12-13 18:00 UTC |
| 2026-12-13 | Owner's re-check: B36–B44 passed; B14 passed for 27 of 28 candidates per engine (one is still covered) | open — the one covered candidate in B14 to be found and fixed |
| 2026-12-13 | First push of #466 failed a required check: an API test read each scene widget's defaults from the renderer file, and the panel split had moved them next door (found by CI, not by the Lead, who had run only part of the API suite) | live — #466, merged 2026-12-13 (fixed in its second push) — the test follows the import; the whole API suite now runs locally before every push |
| 2026-12-13 | Found by the Lead while re-checking the same split: the widget-truth guard would have dropped 17 known findings from its baseline as "fixed" for the same reason | live — #466, merged 2026-12-13 (fixed in its second push) — the guard follows the import and reports the same 133 findings as before; pinned by a test |
| 2026-12-13 | Code scanning flagged the recovery draft's session id for a Math.random fallback (six notes on #466) | live — #466, merged 2026-12-13 (fixed in its second push) — crypto.getRandomValues, with a test |
| 2026-12-13 | Found while running every check: the pinned Node image is behind the 2026-12-07 security release (22.24.0); the same check is red on master | open — a Dockerfile change, which is infrastructure: for the owner or the infrastructure agent |
| 2026-12-12 | Canva parity gaps the owner named with these bugs: grouping that persists, and moving a photo inside its crop frame | open — roadmap (same items as "Group / ungroup" and "Drag-to-reposition image cropping" below) |
| 2026-12-12 | Owner's re-check of earlier fixes: three passed (Shift-click adds an image; nudging a group keeps its spacing; mixed lock selection). Alt text (B23) showed again on the build checked, which predates its fix | noted — the build checked was d0892f4, before #469 and #470; ask for a re-check once the held fixes are on master |
| 2026-12-12 | The editor's page ships a second copy of 47 scene widgets (found while unblocking the bundle-size check) | live — #466, merged 2026-12-13. The second copies are gone and six editors moved out of the properties panel to load on demand (five more were tried and put back: they cost total size for little gain). Measured on the whole batch: largest download 191,471 bytes compressed (20 KB under its ceiling, it was 468 bytes under), total 21,225,887 bytes (95 KB under its ceiling). The builder's report lists the twenty most duplicated modules in the build (about 6.4 MB is duplicate copies across chunks), the next place to find room |
| 2026-12-12 | The browser end-to-end suite has been red on every editor pull request since the first fixes (found in review) | live — #466, merged 2026-12-13: about fifty stale tests now assert the designs already merged, none skipped, no budget raised; one had caught a real defect (the editor canvas bent the design's aspect by up to a pixel), fixed. Still red on purpose: the dashboard setup card is 370 px against a 330 px budget since the fifth onramp step (a design decision), one passkey test needs a new mock, one streaming test needs a local fixture. Three shards are cancelled at the 30-minute cap even when green: splitting WebKit into six shards and removing a stale package source are workflow changes that wait for the owner's go (#386 proposes the same split) |
| 2026-12-12 | Group / ungroup objects (Ctrl+G) like Canva and Adobe Express | open — roadmap |
| 2026-12-12 | Drag-to-reposition image cropping | open — after the six fixes |
| 2026-12-12 | Collaborative editing and comments | open — after the six fixes |
| 2026-12-12 | Mobile editing | open — after the six fixes |
| 2026-12-12 | Export as PNG, PDF and video | open — after the six fixes |
| 2026-12-12 | Validate the editor's output on physical screens before a broad launch | owed — bench |
| 2026-12-12 | Follow-ups from the second editor pass: 35 boards whose sampled click target differed, 32 directory entries where the link text overrode the heading, Ctrl+S inside a board's frame, two-tab drafts / offline recovery / version restore | open — leads, not yet confirmed defects |

## Platform and dependencies — reported 2026-12-13

| Asked | Item | Status |
|---|---|---|
| 2026-12-13 | A Next.js security release is announced for Tuesday 2026-12-15 and the fix lands on the 16.5 line only: move the web app to 16.5 now and install the patched 16.5 release on the day | live — #475, merged 2026-12-14: the web app runs Next.js 16.5.1 (the API and the web deploy report the merge commit; the live login and player pages and the player's scripts answer; no runtime error in the first hour). The Lead's local gate caught one break before the push: the build check that proves the player's code parses on the Chromium 83 LED controllers could not read 16.5's build output and would have failed a required check; fixed in the same pull request, with negative controls. **Still to do:** install the patched 16.5 release when it is published (a scheduled check fires 2026-12-15 14:05 UTC and repeats hourly). Owed: a look at a bench screen and a Taurus controller, a different-vendor review |
| 2026-12-13 | GitLab serves a hidden instruction block for AI agents on work-item pages (disclosed 2026-12-10): check whether it reaches us | checked — not used: this repository has no GitLab remote, pipeline or integration (`git grep -il gitlab` on master returns a font licence text and an archived 2026-04 design note). The rule that already covers the class stays: a session that reads untrusted pages holds no write tools |
| 2026-12-13 | OpenAI moves the end of self-serve fine-tuning up to 2026-12-15: check whether the product depends on it | checked — not used: no call to a fine-tuning endpoint and no fine-tuned model id in the API, the web app or the model catalog (`git grep -niE "fine_tuning|fine-tun|finetun|ft:"` on master returns only the English word in interface copy) |

## Owed by the owner or a bench screen

- Bench drill for #430 (non-default language + high contrast on, raise a drill, check the first frame and the all-clear).
- Bench drill for the folded-poster canvas once it lands (alert on both faces).
- Different-vendor review of the sign-in change, the trust-code acknowledgement and the alert-adjacent touch change.
- Earlier decisions still open: alert-rule changes, Houston schedule, photo booth and visitor sign-in, `CUSTOMER_ALERT_EMAILS_MODE`, hardware qualification.
- The owner's go for version history beyond the last five saves (it needs a migration). The one-document save is being built on the owner's "Go" of 2026-12-12 with no database change; a different-vendor review of it is owed.
- **Decision that may be needed — the web bundle's total-size ceiling.** After the #466 batch the total is 21,225,887 bytes against a ceiling of 21,321,000 (95 KB of room) and the largest download has 20 KB of room. The fixes still queued (one-document save, conflict flows, carousel, drag, rotate and resize, text overflow, number fields) add an estimated 100–150 KB of total, so the last of them may not fit. Then the choice is the owner raising `totalBytes` in `apps/web/tools/bundle-budget-baseline.json` (last raised by the owner on 2026-12-11) or holding those fixes while duplicate copies are removed from the build. No ceiling has been raised by an agent.
- Staging-database and physical-player verification of the editor fixes (two real sessions against the target database; output on real screens) — and a bench check of the page-rotation fixes (B39, B40, B41) on a physical player.
- Different-vendor reviews owed for merged work: the page delete, import and version-restore change (#469, API) and the player page-rotation change (#470). Only one vendor's models are available in these sessions.
- 2026-12-12: every builder stopped for about seven and a half hours (16:15–23:45 UTC) when the account's five-hour usage limit was reached; nothing was lost, and the builders are resumed four at a time.
- 2026-12-13: the usage limit was reached again at about 01:00 UTC and nothing ran until the owner wrote at 16:29 UTC (three pull requests that were already being watched merged by themselves at about 01:03). An hourly self check now restarts the work after a limit stop (scheduled task "Editor fix queue: hourly resume check"; to be disabled, not deleted, when the queue is done).

## For the next session

Paused on 2026-12-11 for a demo, with unpushed work in local worktrees (lost if the container is reclaimed — rebuild from this table): web player update status, screen drawer redesign, LED trust code and folded faces, URL refresh, zip upload, templates as slides, Settings one navigation, builder bottom bar.


The branches above are open work. Each `building` branch ends in a pull request merged on green under the owner's standing approval ("merge everything as soon as it's green"); each agent writes its full report to `docs/handoffs/2026-12-11-<topic>.md` on its branch. Check `git ls-remote origin 'claude/*'` and the open pull requests against this table before starting anything new.

## Owner decisions recorded

- 2026-12-11: "Branding can be anywhere, even emergency stuff." Tenant brand colours (primary and accent) may appear on emergency settings pages in the dashboard (the weather alert chip, the drill card, focus outlines). Readability safeguards still apply (contrast-adjusted colours).
