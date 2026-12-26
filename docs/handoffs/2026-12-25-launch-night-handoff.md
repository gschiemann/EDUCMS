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

No release up to #524 changed how an alert is sent, delivered or shown, and none changed the
database schema. The alert changes came one night later, with the owner's written yes: see below.

## Open on purpose: do not merge without the owner's written go

| Pull request | Why it waits |
|---|---|
| #380, #384 | Player changes on the alert path. They need a drill |
| #528 | A screen reads its manifest once more after a failed read. That read carries the alert backstop |

## Owed

- **One drill on one bench screen** for the alert release (#534). The owner approved it; it needs their
  sign-in, because an agent never triggers anything with its own credentials.
- **A review by a different vendor's model** of the releases up to #533. #534 had one.
- **A look at a real screen** for the brand colors of #521.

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
| #530, #531, #532 | Languages; a plan that has ended is visible to the owner and to the customer; a location with paired screens is not removed; a district's Activity lists its schools' alerts; the link in alert e-mails; live menus reach the screens |
| #533 | Owner console: the tools that did not work (customers, plans, invoices, bug reports, screen updates) |
| #534 | The changes the owner approved in writing on 2026-12-25, a merge commit each, so one part can be reverted alone: the alert dialog, the alert page (with #522), the drill board and the organization an address opens; sign-in codes and wrong passwords (#525); setting up a customer that has no administrator yet. A second vendor's model reviewed it in six passes before the release |
| #536 | Owner console: the app's menu, the page of one customer, small repairs |
| #537 | Owner console after a walk on a real server: the first page counts customers (not locations) and only real outages; customer cards on a phone |
| #538 | A new customer is asked to accept the agreement at the first sign-in; the first-customer walk runs as one command (`node scripts/venueos.cjs rehearsal`) |

After #534 went live on 2026-12-26, all 37 screens that report were heard again within four minutes,
36 of them with a painted picture. A screen takes a new page in its own quiet hours.

Built and tested, not merged: `claude/board-offline-restart` (a ready-made board that did not load
because the network was away is loaded again by itself). It changes the page every screen runs, so it
waits for the owner's yes and one try on a bench screen.

Not published: four more outside services for Annex B of the DPA. That list promises a contract and
notice; those are public services without one, so a lawyer reads the text first.

The dependency scanner shows three moderate advisories (`glob`, `minimatch`). The versions concerned
belong to test and build tools only (Jest 30, the Nest command line, Sentry's build plugin, ESLint);
nothing that runs in production loads them. The fixes are new major versions of those tools.

The rehearsal copy is one command since December 26: `node scripts/venueos.cjs rehearsal`
(`scripts/rehearsal.sh`, described in `docs/DEPLOY.md`). It needs PostgreSQL 16 and Redis on the machine.

Findings that describe a weakness are not listed here: this repository is public. They are in the
private standard repository and in the lead's `docs/research/`.
