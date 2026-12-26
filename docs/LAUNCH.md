# Launching VenueOS: gates, launch day, and bringing a customer live

**Status:** current. Written 2026-11-30. It replaces the May snapshot now at `docs/archive/LAUNCH_STATUS.md`.

This document has three parts: the go/no-go gates, the launch-day checklist, and the one-page runbook for bringing one customer live. It states procedure only. The detail of each step lives in the document cited beside it, and that document wins where the two differ.

Two rules apply to everything below:

- **A first test of the alert system is always a supervised DRILL.** Nobody raises a live alert to try the product: not VenueOS staff, not a customer, not an agent session.
- **An answer is "yes" only with evidence** someone can look at: a file, a run, a screenshot, a phone that rang. "It should be" is "no".

## 1. Go / no-go gates

Each gate is a yes/no question. The owner answers them; one "no" is a no-go unless the owner writes down why launch proceeds anyway and who carries the risk.

| # | Question | What counts as "yes" | Where |
|---|---|---|---|
| 1 | Does every REQUIRED hardware class have a qualification PASS for the player release in the field, or a named, dated override? | The release's section of the matrix has a PASS, or an override with a name and a reason, for every REQUIRED class (a row of the matrix), on every check (its columns). An empty cell is "no". | `apps/player/HARDWARE-QUALIFICATION.md`, `docs/player/HARDWARE-QUAL-CHECKLIST.md` |
| 2 | Does a monitor outside our own hosting phone a person when the service fails? | Four checks exist: `/api/v1/health/ready`, `/api/v1/health/emergency-path`, the home page, and `/panic` (the guide adds a fifth, plain liveness). A test failure has made a named person's phone ring, not only sent an email. | `docs/UPTIME_MONITORING.md`, `docs/SLO_AND_ONCALL.md` |
| 3 | Is the billing position decided? | The owner has written down which plans are sold, how a customer pays on day one, and what happens to screens when a payment fails. | `apps/web/src/content/help/billing.md` |
| 4 | Do our public claims match the product? | Every statement on the public site, in the help pages and in sales material has been read against what the product does today, and anything not yet true has been removed or reworded. Copy claims only what the evidence proves. | `CLAUDE.md` (the player section) |
| 5 | Is the post-deploy smoke green on the commit that is live? | `/api/v1/health` reports a `commit` equal to the merge SHA, CI is green on it, and the production smoke run for it passed. | `docs/DEPLOY.md` |
| 6 | Can a second person restart or roll back the service? | Someone other than the owner has signed in to the hosting consoles, knows the rollback steps and has walked through them once. | `docs/BACKUP_AND_ROLLBACK.md` |
| 7 | Is the fleet size held? | No new hardware class, no fleet-wide app update and no bulk screen onboarding is planned inside the launch window. Live screens on launch day are only screens of hardware classes that pass gate 1. | `apps/player/CLAUDE.md` |

Also confirm, before answering gate 6, that the newest nightly database backup exists and the weekly restore drill last passed; both are read from their Actions run history (`docs/BACKUP_AND_ROLLBACK.md`).

## 2. Launch-day checklist

Before opening:

- [ ] All seven gates answered, in writing, today.
- [ ] `node scripts/venueos.cjs status` shows local HEAD, the deployed commit and CI in agreement.
- [ ] `/api/v1/health/ready` and `/api/v1/health/emergency-path` answer 200 with `"status":"ok"`.
- [ ] The outside monitor shows all four checks up, and its phone contact is the person on call today.
- [ ] Every configuration value the launch depends on is set as `docs/ENVIRONMENT.md` describes, and no kill switch is left on by accident.
- [ ] No deploy, schema change or app update is scheduled for the day. A change that must go out goes through a pull request as on any other day.
- [ ] The owner and the second person (gate 6) each know they are on call and how to reach the other.
- [ ] One supervised drill on a bench screen has passed today: the screen showed the drill board with its "THIS IS A DRILL" banner, confirmed it, and returned to content after the all-clear.

During the day:

- [ ] Watch the monitor, the error tracker and the support inbox. A customer report of a wrong, missing or stuck alert is a SEV-1: follow `docs/spec/INCIDENT_RESPONSE.md`.
- [ ] Bring customers live one at a time with section 3. Do not start the next one until the previous one's drill has passed.
- [ ] If the service is down: restart or roll back first (`docs/BACKUP_AND_ROLLBACK.md`), investigate second.

At close:

- [ ] Record what was launched, which customers went live, each drill result and anything left open in `docs/handoffs/`.
- [ ] Write an incident file for anything a customer saw go wrong (`docs/incidents/README.md`).

## 3. Bringing one customer live (one page)

Do the steps in order with the customer's administrator present. Stop at the first step that fails; a customer is not live until step 10 has passed on every screen.

1. **Organisation.** Create the organisation and its locations with the right names, addresses and time zone. The address sets the time zone that clocks, schedules and overnight updates follow.
2. **Licence.** In the owner console, set the number of screens the customer has bought, add the invoice, and press **Paid – 12 months** when it is paid (gate 3).
3. **Administrator sign-in.** Send the customer's own administrator their one-time set-up link and have them finish it: they choose their sign-in and accept the agreement. They invite their own staff; VenueOS does not hold a standing sign-in to a customer's organisation.
4. **IT allowlist.** Send the customer's IT contact the network requirements and have them confirm, from the screens' network, that the API host and the push (real-time) host are reachable on outbound 443, that those hosts are exempt from TLS inspection, and that time sync works. The hosts are listed in `apps/web/src/content/help/network-requirements.md`.
5. **Pair each screen.** The code is shown on the screen and typed into the dashboard, one screen at a time, each with a name that says where it hangs (`apps/web/src/content/help/pair-a-screen.md`). Then, standing at each screen, **check its clock and its time zone** against a phone. A screen with the wrong time shows schedules at the wrong hour.
6. **Content.** Publish the customer's real content. **Fill in or remove every sample-content widget**: no placeholder name, menu, score, date or stock photograph stays on a live screen.
7. **Emergency content, per alert type.** In Settings → Emergency, set the live content and the drill content for every alert type the customer will use. Do not finish until the readiness panel reports every screen ready.
8. **Who may raise an alert.** With the administrator, list the people who hold emergency authority and give it only to them (`apps/web/src/content/help/panic-delegation.md`).
9. **`/panic` on the customer's own phones.** Each person from step 8 opens `/panic` on the phone they will carry, signs in once, and sees the trigger buttons. The page opens on LIVE every time and returns to LIVE after each send, so in this step nobody holds a button; each phone is proven by sending a drill in step 10.
10. **A supervised DRILL on every screen.** With the building told in advance, send a drill (the switch set to DRILL, never LIVE; read the word DRILL on the page before holding the button) to every screen, and end it with the all-clear. Repeat once from each phone in step 9, one person at a time, so every phone has sent a drill and every person has cleared one. Walk the building on the first drill. For every screen check all four:
    - the drill board is on the glass with the "THIS IS A DRILL" banner;
    - **the paint proof**: the dashboard reports the alert showing on that screen. A screen still marked "waiting for this screen to confirm" after a minute has not passed, even if it looks right;
    - after the all-clear, the screen is back on its normal content;
    - the drill and its all-clear are in the drill log with the right person's name.

    A screen that fails is fixed and drilled again before the customer is live.
11. **Alert emails.** Confirm the right people receive the alert emails (a screen offline, a screen not showing content, a record copy of each alert and all-clear), that each has the setting turned on, and that the drill in step 10 produced the emails they expected.
12. **Operating rules.** Read these four to the administrator and leave them in writing:
    - **The person who raises an alert clears it**, or hands it over out loud to a named person.
    - **Look at what is active before clearing.** Read the list of active alerts; clear the one you mean.
    - **A district phones the school first** before sending an alert over a school that already has its own live alert, and before clearing anything at that school.
    - **Do not delete media that is in use.** A file used by a playlist, a schedule or emergency content is replaced first and deleted afterwards.
13. **Hand over.** Give the administrator the in-product guide (`/guide/getting-started`), the support contact, and what to do if an alert is wrong or stuck: clear it themselves first, then phone VenueOS (`docs/spec/INCIDENT_RESPONSE.md`, section 2a).

Never give a customer anything from `docs/archive/`.

## 4. Related documents

| Topic | Document |
|---|---|
| Deploying, health endpoints, proving a deploy | `docs/DEPLOY.md` |
| Backup, restore drill, rollback | `docs/BACKUP_AND_ROLLBACK.md` |
| Every configuration variable and kill switch | `docs/ENVIRONMENT.md` |
| Outside monitoring | `docs/UPTIME_MONITORING.md` |
| Service levels and who is on call | `docs/SLO_AND_ONCALL.md` |
| Incidents, including a false or stuck alert | `docs/spec/INCIDENT_RESPONSE.md` |
| Hardware qualification | `apps/player/HARDWARE-QUALIFICATION.md` |
| The emergency system as the customer sees it | `apps/web/src/content/help/emergency-system.md` |
