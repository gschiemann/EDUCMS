# Owner requests — the open ledger

One line per thing the owner asked for, and where it stands. Any session that picks up work reads this first and updates it in the same pull request that changes a status. An item leaves "Open" only with evidence: a merged PR plus a deploy whose `/api/v1/health` `commit` is at or after the merge, or a screenshot. "Built" without that evidence is **unverified**.

Status words: **open** (nobody on it) · **building** (an agent is on it; branch named) · **in PR** · **live** (merged and deployed, verified) · **owed** (needs something only the owner or a bench screen can give) · **decided-no** (with the owner's words).

## Content and assets

| Asked | Item | Status |
|---|---|---|
| 2026-12-11 | Upload a .zip and have it unpacked into assets | open — sizing in progress |
| 2026-12-11 | Some previews don't load after a multi-file upload (≈1 in 10; fine after refresh) | building — `claude/assets-upload-polish` |
| 2026-12-11 | Uploads window never closes after uploads finish | building — `claude/assets-upload-polish` |
| 2026-12-11 | Folders: most recently opened/touched first by default | building — `claude/assets-upload-polish` |
| 2026-12-11 | Assets filters: landscape / portrait, images / video | building — `claude/assets-upload-polish` |
| 2026-12-11 | URL content: refresh interval (30 min / 2 h / 24 h) — how do we handle it today? | open — investigation in progress |

## Playlists

| Asked | Item | Status |
|---|---|---|
| 2026-12-11 | Set image transitions while creating a playlist (never for video) | building — `claude/playlist-create-polish` |
| 2026-12-11 | Template items in a playlist: preview, info, reorder, timing, delete — same as images | building — `claude/playlist-create-polish` |
| 2026-12-11 | Playlist list sorted newest first | building — `claude/playlist-create-polish` |
| 2026-12-11 | "Keep screens in sync" not holding — owner may not have ticked it; verify the flag saves | building — `claude/playlist-create-polish` |

## Screens and the foldable LED poster

| Asked | Item | Status |
|---|---|---|
| 2026-12-11 | Restore trust used to be one click; now "Show code on screen" shows no code | open — investigation in progress (first priority) |
| 2026-12-11 | What is "Clear update quarantine"? | open — investigation in progress |
| 2026-12-11 | Screen reports .12 installed after a newer push | open — investigation in progress |
| 2026-12-11 | Too many screen settings — review with a before/after mock-up | building — design review |
| earlier | Foldable / double-sided LED poster: what shipped, what didn't | open — investigation in progress |

## Branding and sign-in

| Asked | Item | Status |
|---|---|---|
| 2026-12-11 | A scan should rebrand the name and tagline too | in PR #429 |
| 2026-12-11 | Kodak tenant still shows Herbalife branding | owed — rescan after #429 |
| 2026-12-11 | Sign-in: email first, next page knows passkey vs password | building — `claude/signin-passkey-step-two` |
| 2026-12-11 | Settings: one navigation instead of an overview page plus a different menu | building — `claude/settings-one-navigation` |

## Touch kiosk

| Asked | Item | Status |
|---|---|---|
| 2026-12-11 | Fix all touch issues | live — #426, #428 |
| 2026-12-11 | Fix everything the design review flagged | in PR #430 — bench drill owed (alert resets the visitor's language and contrast) |
| 2026-12-11 | Builder bottom bar on one row | building — `claude/builder-bar-one-row` |

## Owed by the owner or a bench screen

- Bench drill for #430 (non-default language + high contrast on, raise a drill, check the first frame and the all-clear).
- A different-vendor review of the life-safety-adjacent changes.
- Earlier decisions still open: alert-rule changes, Houston schedule, photo booth and visitor sign-in, `CUSTOMER_ALERT_EMAILS_MODE`, hardware qualification.
