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
| The release that holds this page | Google Slides plays, the approved templates for hotels, offices, gyms and clinics, and the last corrections of the night |

No release of this night changed how an alert is sent, delivered or shown, and none changed the
database schema.

## Open on purpose: do not merge without the owner's written go

| Pull request | Why it waits |
|---|---|
| #522, alert page: finish a sign-in without leaving it | The alert page. Needs a review by a different vendor's model and a drill on one screen; the steps are in its description |
| The sign-in hardening pull request | It changes how everyone signs in. Its last commit can be left out |
| #380, #384 | Player changes on the alert path. They need a drill |

## Owed

- **A review by a different vendor's model** of the releases above. None was available on the
  machine they were made on; one person's assistant wrote and read them.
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

Findings that describe a weakness are not listed here: this repository is public. They are in the
private standard repository and in the lead's `docs/research/`.
