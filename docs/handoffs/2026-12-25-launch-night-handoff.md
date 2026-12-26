# Launch night: what changed, what waits, what comes next (2026-12-25)

For whoever continues: ARC's team, or the next model. The launch gates are in
`2026-12-25-launch-gates.md`; moving the system starts at `docs/HANDOVER-ONE-PAGE.md`.

## Released, all live and checked

| Release | What it holds |
|---|---|
| #514 | Copy tool for uploaded files, database certificate for another host, public wording without promises |
| #515 | The website reader and the board designer read a page once, with a size limit |
| #518 | Playlist and editor fixes, sample kiosks, corrected help pages, the web app as a container |
| #520 | Account and invitation limits, update check, handover kit |
| #521 | Brand colors on screens, turns in the video queue, library updates |
| #523 | An upload address takes one file; an upload whose answer was lost finishes by itself |
| #524 | Google Slides plays, the approved templates for hotels, offices, gyms and clinics, and the last corrections of the night |
| #525 | A sign-in code works once, and adding an authenticator app asks for the password |

No release of this night changed how an alert is sent, delivered or shown, and none changed the
database schema.

## Open on purpose: do not merge without the owner's written go

| Pull request | Why it waits |
|---|---|
| #522, alert page: finish a sign-in without leaving it | The alert page. Needs a review by a different vendor's model and a drill on one screen; the steps are in its description |
| #380, #384 | Player changes on the alert path. They need a drill |

The owner approved #522 in writing on 2026-12-25; it is in the release with the approved changes, below.

## Owed

- **A review by a different vendor's model** of the releases above. One vendor's model wrote and read
  them. The other vendor's tool runs on the owner's own account, so it waits for the owner's word.
- **A look at a real screen** for the brand colors of #521 and for what the last release adds.

## After launch

1. The template boards: five lines that the injectors copy into every board make up nearly all of the
   code scanner's open notes. Change the injectors, run them, render the posters again.
2. Small pictures of websites come from an outside service. Our own renderer can take them.
3. Some widgets show example values until somebody fills them in. The owner decides whether they stay.
4. In Safari some 40 dashboard files still use the browser's plain drop-down, which is lower than the
   buttons beside it. Settings has the right one (`SelectInput` in the settings kit).
5. Some 390 template files load their fonts from Google at the screen. A copy we serve ourselves would
   also work on a network that does not reach Google.
6. Two tests in `emergency-trigger-keyboard.spec.ts` press the plain Tab key. Safari's engine on a Mac
   passes over buttons then, so they fail on a Mac and pass on Linux, where CI runs them. Option+Tab
   (`Alt+Tab` in Playwright) works on both.
7. `docs/handoffs/` on the lead's machine holds ten older papers that were never committed.

## Afternoon of 2026-12-25: the first-customer rehearsal

A full copy of the product (API, database, cache and the web build) ran on the lead's machine, and
the journeys of a first customer, their staff and the owner were walked in real browsers. What that
found was fixed in batches, one pull request each:

| Pull request | What it holds |
|---|---|
| #526 | Unfinished accounts open by their set-up link only |
| #527 | A release read that never comes back no longer holds the update check |
| #529 | Day parts and schedules, invoice billing (one payment gives 12 months), set-up, guide and help |
| the one that adds this section | Languages; a plan that has ended is visible to the owner and to the customer; a location with paired screens is not removed; a district's Activity lists its schools' alerts; the link in alert e-mails |
| The release with the approved changes (branch `claude/owner-yes-train`) | The alert changes with #522, sign-in (#525), setting up a customer nobody has signed in to yet, and four more outside services in Annex B of the DPA |

The owner approved these in writing on 2026-12-25. They are one release, a merge commit each, so one
part can be reverted alone:

- `claude/alert-bundle-2`: the alert dialog, the alert page (with #522), the drill board, and which
  organization a signed-in person works in when they open an address. Alert path: a second vendor's
  review comes before the release, and a drill on one screen is owed; the steps are in #522.
- `claude/sign-in-hardening` (#525): sign-in codes and wrong passwords.
- `claude/unclaimed-customer-setup`: setting up a customer that has no administrator yet.

Built and tested, not merged; it waits for the owner's written go: #528 (a screen reads its manifest
once more after a failed read).

Held back on purpose: `claude/live-menu-on-screens` (a menu widget's live feed on a real screen).
It was confirmed in a browser, and it waits for two follow-ups in the same area.

The rehearsal copy is not in this repository. It needs a local PostgreSQL and Redis, the API and
web builds made with the local API address, and no mail, storage, payment or AI key.

Findings that describe a weakness are not listed here: this repository is public. They are in the
private standard repository and in the lead's `docs/research/`.
