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
| 2026-12-12 | B14 — 12 text fields select the wrong photo when clicked | building — `claude/board-text-click-target` (a sweep of every board's text fields, since the field list was never published) |
| 2026-12-12 | B15 — Delete removes content behind an open dialog (and B20 — Escape cancels a drag in progress) | merged — #462 |
| 2026-12-12 | B16 — Restoring a version silently destroys unsaved edits | built and reviewed — #466, not merged yet: the bundle-size check failed, being split |
| 2026-12-12 | B17 — Draft recovery overwrites newer work with no Undo | built and reviewed — #466, not merged yet: the bundle-size check failed, being split |
| 2026-12-12 | B18 — Saving in one tab erases another tab's recovery draft | built and reviewed — #466, not merged yet: the bundle-size check failed, being split |
| 2026-12-12 | B21 — Retrying a failed copy creates duplicate templates | built and reviewed — #466, not merged yet: the bundle-size check failed, being split; different-vendor review of the copy idempotency (API) owed |
| 2026-12-12 | B22 — A locked layer can still be moved by Align left in Properties | built and reviewed — `claude/builder-lock-redo`, goes up right after #466 |
| 2026-12-12 | B23 — Image alt text never reaches the image (canvas, Preview, player) | building — `claude/builder-a11y-touch` |
| 2026-12-12 | B24 — Clicking a text field without typing wipes Redo | built and reviewed — `claude/builder-lock-redo`, goes up right after #466 |
| 2026-12-12 | B25 — Text that overflows its box saves with no warning; offer fit/resize | open — not started |
| 2026-12-12 | B26 — Keyboard focus on a canvas object is invisible | building — `claude/builder-a11y-touch` |
| 2026-12-12 | B27 — Dragging on a tablet (touch) does nothing | building — `claude/builder-a11y-touch`; real iPad/Android owed |
| 2026-12-12 | B28 — Opening a template while someone else's save is half-way can silently undo their change (two editors, different text boxes) | building — `claude/editor-atomic-save`: Save becomes one atomic request with the conflict check at commit (no database change) |
| 2026-12-12 | B29 — Restoring a draft after a save conflict lets the next ordinary Save overwrite the other person's work | building — `claude/editor-conflict-flows` |
| 2026-12-12 | B30 — A save that half-fails (settings saved, layout refused) hides the still-valid draft on reopen | building — `claude/editor-atomic-save` |
| 2026-12-12 | B31 — Try again after a half-failed save wrongly reports a competing editor | building — `claude/editor-atomic-save` |
| 2026-12-12 | B32 — A slow "Reload theirs" replaces edits made after the click, with no Undo | building — `claude/editor-conflict-flows` |
| 2026-12-12 | B33 — Edits made while a copy is being saved (starter or Save as copy) are missing from the copy | open — reproduce first |
| 2026-12-12 | B34 — Text still being typed on the canvas has no draft and no reload warning | open — reproduce first |
| 2026-12-12 | B35 — Clearing a template's description does not save | building — `claude/editor-atomic-save` |
| 2026-12-12 | B36 — Deleting a page the dialog calls empty can destroy a saved widget (an unsaved move off that page) | open — reproduce first |
| 2026-12-12 | B37 — Export then import drops the touch setting, the idle timeout and a button's direct page link | open — reproduce first |
| 2026-12-12 | B38 — Restoring a version after a page was deleted puts its content on Home and revives broken links | open — reproduce first |
| 2026-12-12 | B39 — A screen can show nothing although a page has content (empty start page, touch off) | open — reproduce first; player change, bench check owed |
| 2026-12-12 | B40 — Removing the page a visitor is on leaves only the shared footer until a reload | open — reproduce first; player change, bench check owed |
| 2026-12-12 | B41 — Adding a second slide does not start rotation until the player restarts | open — reproduce first; player change, bench check owed |
| 2026-12-12 | B42 — Preview invites taps and stays on Home while a touch-off screen rotates pages | open — reproduce first |
| 2026-12-12 | B43 — Review misses pages that link only to each other and cannot be reached from the start | open — reproduce first |
| 2026-12-12 | B44 — Review does not warn about a button-list row that does nothing | open — reproduce first |
| 2026-12-12 | The editor's page ships a second copy of 47 scene widgets (found while unblocking the bundle-size check) | building — `claude/builder-widget-defaults-split` |
| 2026-12-12 | The browser end-to-end suite has been red on every editor pull request since the first fixes (found in review) | building — `claude/e2e-suite-repair`: every failing test classified and repaired, none skipped |
| 2026-12-12 | Group / ungroup objects (Ctrl+G) like Canva and Adobe Express | open — roadmap |
| 2026-12-12 | Drag-to-reposition image cropping | open — after the six fixes |
| 2026-12-12 | Collaborative editing and comments | open — after the six fixes |
| 2026-12-12 | Mobile editing | open — after the six fixes |
| 2026-12-12 | Export as PNG, PDF and video | open — after the six fixes |
| 2026-12-12 | Validate the editor's output on physical screens before a broad launch | owed — bench |
| 2026-12-12 | Follow-ups from the second editor pass: 35 boards whose sampled click target differed, 32 directory entries where the link text overrode the heading, Ctrl+S inside a board's frame, two-tab drafts / offline recovery / version restore | open — leads, not yet confirmed defects |

## Owed by the owner or a bench screen

- Bench drill for #430 (non-default language + high contrast on, raise a drill, check the first frame and the all-clear).
- Bench drill for the folded-poster canvas once it lands (alert on both faces).
- Different-vendor review of the sign-in change, the trust-code acknowledgement and the alert-adjacent touch change.
- Earlier decisions still open: alert-rule changes, Houston schedule, photo booth and visitor sign-in, `CUSTOMER_ALERT_EMAILS_MODE`, hardware qualification.
- The owner's go for version history beyond the last five saves (it needs a migration). The one-document save is being built on the owner's "Go" of 2026-12-12 with no database change; a different-vendor review of it is owed.
- The web bundle is at both of its size ceilings (largest download and total). The cause of most of the total is being removed (the editor's second copy of the scene widgets); if a fix still cannot fit, raising the ceiling is the owner's decision.
- Staging-database and physical-player verification of the editor fixes (two real sessions against the target database; output on real screens) — and a bench check of the page-rotation fixes (B39, B40, B41) on a physical player.

## For the next session

Paused on 2026-12-11 for a demo, with unpushed work in local worktrees (lost if the container is reclaimed — rebuild from this table): web player update status, screen drawer redesign, LED trust code and folded faces, URL refresh, zip upload, templates as slides, Settings one navigation, builder bottom bar.


The branches above are open work. Each `building` branch ends in a pull request merged on green under the owner's standing approval ("merge everything as soon as it's green"); each agent writes its full report to `docs/handoffs/2026-12-11-<topic>.md` on its branch. Check `git ls-remote origin 'claude/*'` and the open pull requests against this table before starting anything new.

## Owner decisions recorded

- 2026-12-11: "Branding can be anywhere, even emergency stuff." Tenant brand colours (primary and accent) may appear on emergency settings pages in the dashboard (the weather alert chip, the drill card, focus outlines). Readability safeguards still apply (contrast-adjusted colours).
