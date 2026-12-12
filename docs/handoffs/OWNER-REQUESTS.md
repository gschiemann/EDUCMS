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
| 2026-12-12 | Edits can disappear after the editor says "Saved" | building — `claude/editor-save-integrity` |
| 2026-12-12 | Pasting a full-width element can break saving | building — `claude/editor-save-integrity` |
| 2026-12-12 | Ctrl+S does nothing on starter templates | building — `claude/editor-save-integrity` |
| 2026-12-12 | Duplicating an interactive (touch) template can lose pages and navigation | building — `claude/template-duplicate-pages` |
| 2026-12-12 | Delete during Preview removes design elements | building — `claude/editor-preview-rotation` |
| 2026-12-12 | Rotated images can overlap neighbouring text | building — `claude/editor-preview-rotation` |
| 2026-12-12 | Layers can delete an object on another page you can't see | building — `claude/builder-pages-layers` |
| 2026-12-12 | Paste puts the copy on the source page, not the page you are on | building — `claude/builder-pages-layers` |
| 2026-12-12 | Bring forward / back spends a step on another page's layer | building — `claude/builder-pages-layers` |
| 2026-12-12 | Ctrl+S while still typing in a text label doesn't save the text | building — `claude/builder-text-fixes` |
| 2026-12-12 | Cleared text comes back as "Your text here" in Preview | building — `claude/builder-text-fixes` |
| 2026-12-12 | Alignment set in the bottom bar and in Properties disagree | building — `claude/builder-text-fixes` |
| 2026-12-12 | Ctrl+B / I / U / Shift+X do nothing on a selected text widget | building — `claude/builder-text-fixes` |
| 2026-12-12 | A square (1080×1080) design doesn't fit the canvas at 100% | building — `claude/builder-canvas-selection` |
| 2026-12-12 | Zooming in clips the canvas's left edge | building — `claude/builder-canvas-selection` |
| 2026-12-12 | Duplicating two objects needs several undos | building — `claude/builder-canvas-selection` |
| 2026-12-12 | Shift-click on a second image doesn't add it to the selection | building — `claude/builder-canvas-selection` |
| 2026-12-12 | Nudging a group collapses the spacing between objects | building — `claude/builder-canvas-selection` |
| 2026-12-12 | Locked + unlocked selection shows resize handles that do nothing | building — `claude/builder-canvas-selection` |
| 2026-12-12 | B14 — 12 text fields select the wrong photo when clicked | open — waiting on the field list from the owner's report |
| 2026-12-12 | B15 — Delete removes content behind an open dialog | building — `claude/builder-overlay-shortcuts` |
| 2026-12-12 | B16 — Restoring a version silently destroys unsaved edits | building — `claude/editor-recovery-safety` (Fable) |
| 2026-12-12 | B17 — Draft recovery overwrites newer work with no Undo | building — `claude/editor-recovery-safety` (Fable) |
| 2026-12-12 | B18 — Saving in one tab erases another tab's recovery draft | building — `claude/editor-recovery-safety` (Fable) |
| 2026-12-12 | B21 — Retrying a failed copy creates duplicate templates | building — `claude/editor-recovery-safety` (Fable) |
| 2026-12-12 | B22 — A locked layer can still be moved by Align left in Properties | building — `claude/builder-lock-redo` (Fable) |
| 2026-12-12 | B23 — Image alt text never reaches the image (canvas, Preview, player) | building — `claude/builder-a11y-touch` |
| 2026-12-12 | B24 — Clicking a text field without typing wipes Redo | building — `claude/builder-lock-redo` (Fable) |
| 2026-12-12 | B25 — Text that overflows its box saves with no warning; offer fit/resize | open — next after B14 |
| 2026-12-12 | B26 — Keyboard focus on a canvas object is invisible | building — `claude/builder-a11y-touch` |
| 2026-12-12 | B27 — Dragging on a tablet (touch) does nothing | building — `claude/builder-a11y-touch`; real iPad/Android owed |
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

## For the next session

Paused on 2026-12-11 for a demo, with unpushed work in local worktrees (lost if the container is reclaimed — rebuild from this table): web player update status, screen drawer redesign, LED trust code and folded faces, URL refresh, zip upload, templates as slides, Settings one navigation, builder bottom bar.


The branches above are open work. Each `building` branch ends in a pull request merged on green under the owner's standing approval ("merge everything as soon as it's green"); each agent writes its full report to `docs/handoffs/2026-12-11-<topic>.md` on its branch. Check `git ls-remote origin 'claude/*'` and the open pull requests against this table before starting anything new.

## Owner decisions recorded

- 2026-12-11: "Branding can be anywhere, even emergency stuff." Tenant brand colours (primary and accent) may appear on emergency settings pages in the dashboard (the weather alert chip, the drill card, focus outlines). Readability safeguards still apply (contrast-adjusted colours).
