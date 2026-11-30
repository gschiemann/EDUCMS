# Launch runbooks: old guides archived, `docs/LAUNCH.md` written, staff steps for a stuck alert (2026-11-30)

Branch `claude/launch-runbooks`, cut from `origin/master` `2cd91e258`. Repository documents only: no product code, no emergency code, no schema, no configuration, no CI definition, no user-facing string. Not pushed; the Lead owns the pull request and the owner approves it.

Who: Claude Fable 5.2, a workflow subagent in Claude Code on the web (author). No review yet; see Review.

## Situation

Three documents in the repository could mislead a reader in launch week, and two that launch needs did not exist.

- `docs/CUSTOMER_PILOT_GUIDE.md`, `.html` and `.docx` were a customer-facing guide from before the rename. It told a new customer to raise a live lockdown from a phone as a first test, used the retired name "EDU CMS", gave the screen-pairing steps in the wrong order, and ended with four unfilled contact lines.
- `docs/spec/LAUNCH_STATUS.md` was a May 2026 snapshot that said "Code-side launch readiness: DONE" and told the reader to run `pnpm db:push` against the production database, which the rulebook forbids.
- There was no current launch document, and the incident runbook's false-alert section did not say what VenueOS staff do when the customer cannot clear the alert themselves.
- `docs/handoffs/2026-11-24-offhours-update-cold-start.md` named its reviewers with the wrong model.

## What changed

1. `git mv` of `docs/CUSTOMER_PILOT_GUIDE.md`, `.html`, `.docx` to `docs/archive/`. The `.md` and `.html` open with a "DO NOT SEND TO CUSTOMERS: superseded by `/guide/getting-started` (drill-first)" banner (the `.html` banner is a bordered block at the top of `<body>`). The body text of all three is unchanged. `docs/archive/README.md` is new and names the `.docx` the same way, because a Word file cannot carry a banner a reviewer can read in a diff.
2. `git mv` of `docs/spec/LAUNCH_STATUS.md` to `docs/archive/LAUNCH_STATUS.md`, with a banner: superseded by `docs/LAUNCH.md`; "readiness: DONE" is not a current claim; `db:push` is local-only and never runs against production. The body is unchanged.
3. `docs/LAUNCH.md` is new: seven go/no-go gates as yes/no questions with what counts as "yes"; a launch-day checklist; a one-page runbook for bringing one customer live (13 steps, a supervised drill on every screen before the customer is live, four operating rules).
4. `docs/spec/INCIDENT_RESPONSE.md` gains section 2a, "VenueOS staff: clearing a stuck or false alert on a customer's screens": the customer's administrator clears first; otherwise the owner console, break-glass with a reason (60 minutes), look at what is active, all-clear, verify on a screen and in the audit log, close the access.
5. `docs/handoffs/2026-11-24-offhours-update-cold-start.md`: the "Who" line now names the three round-1 reviewers as Claude Fable 5.2 and keeps the author as Claude Opus 5.5, with the date of the correction.
6. Links: `docs/handoffs/2026-11-10-mobile-remember-me-logout.md` pointed at the old pilot-guide path; it now points at the archived path. `AGENTS.md` ("Where the detail lives") gains two rows, for `docs/LAUNCH.md` and the incident runbook.

## Evidence

No behaviour changed, so there is no red/green test. What was checked, with the commands (run from the worktree root):

- Old paths, before: `git grep -n -I -E "CUSTOMER_PILOT_GUIDE|LAUNCH_STATUS"` outside the files themselves found 1 link (the 2026-11-10 handoff) and 0 in `apps/` (including `apps/web/src/content/help/`). After: `git grep -n -I -E "docs/CUSTOMER_PILOT_GUIDE|docs/spec/LAUNCH_STATUS|spec/LAUNCH_STATUS"` finds 0.
- `node scripts/check-rulebook.cjs`: PASS, no offences (41 rule files scanned; `AGENTS.md` at 1,463 words of 1,800).
- Negative control for that gate: with the new `AGENTS.md` row pointed at a file that does not exist, the same command reports `FAIL - 1 offence(s): [dead-path]`; restored, it passes.
- `scripts/check-rulebook.cjs` scans the rule files, not `docs/LAUNCH.md`. So every backticked repository path in `docs/LAUNCH.md` and `docs/archive/README.md` was checked for existence by a scratch script (not committed): 28 paths checked, 0 missing.
- The runbook in section 2a was written from the code, read and not changed:
  - `apps/api/src/support-access/support-access.policy.ts`: `BREAK_GLASS_MAX_MINUTES = 60`; the reason is required and at most 1,000 characters.
  - `apps/api/src/support-access/support-access.service.ts` `breakGlass`: the grant is on the organisation root with an empty scope (the whole organisation); it is refused with 409 `SUPPORT_ACCESS_ALREADY_ACTIVE` when a grant is already active; it writes `SUPPORT_ACCESS_BREAK_GLASS` in the same transaction and then emails the customer's administrators.
  - `apps/api/src/support-access/super-support-access.controller.ts`: super admin only.
  - `apps/api/src/support-access/support-access.interceptor.ts`: under a grant, each mutating request writes `SUPPORT_ACCESS_ACTION` and every audit row of the request carries the grant id.
  - `apps/api/src/emergency/emergency.controller.ts`: the scope resolver calls `assertSupportReach`, so a super admin's all-clear on a customer's alert needs an active grant (or an internal organisation).
  - `apps/web/src/components/super/customers/SupportAccessCard.tsx` and `apps/web/src/i18n/messages/en.json`: the button names quoted in the runbook ("Emergency access (break glass)", "Open emergency access", "End our access", "Hold to send all-clear", "End Drill (All Clear)").
- No email address and no model id is in any added line.

## Investigation 1: why the product failed

The product did not fail. The documents did: a guide written for one early pilot and a status page written for one day stayed at top-level paths after the product, its name and its safety practice had moved on. Nothing marked them as historical, and the guide existed in two export formats (`.html`, `.docx`) that are made to be sent.

## Investigation 2: why our system let it ship

- `scripts/check-rulebook.cjs` guards the rule files (paths, counts, line pointers). It does not look at ordinary documents, so a stale customer-facing guide or a forbidden command in a status page is invisible to it.
- The destructive-database guard (`scripts/guard-destructive-db.cjs`) stops the command, but nothing stops a document from recommending it.
- There was no owner for "documents a customer could be handed", and no rule that an export (`.docx`, `.html`) of a document is retired with its source.
- The reviewer-model error in the 2026-11-24 handoff: the "Who" line was written by the author from memory of the dispatch, and nothing compares it with a record.

A proposal, not implemented here: a small check that fails when a document outside `docs/archive/` recommends `db:push` against a non-local database or contains "TODO: contact info". It is the Lead's and the owner's call whether it is worth a gate.

## Risk

Low: documents only. The risks are of wording:

- `docs/LAUNCH.md` gate 2 asks for a `/panic` check in the outside monitor; `docs/UPTIME_MONITORING.md` does not list one today. The gate says so. That document was not changed.
- Section 2a describes the staff console as the code is on `2cd91e258`. Nobody walked it on a real organisation for this change (an agent session never opens break-glass or sends an all-clear in production).
- A reader with a bookmark to the old paths gets a 404 on GitHub; the archive README explains where things went.

## Rollback

Revert the commit. Nothing else depends on it.

## Unverified

- Section 2a has not been walked end to end by a person on a bench organisation. The button names and the audit actions come from the source, not from a screen.
- The exact label of the customer page's "Access" tab was taken from the component's section key, not read off the rendered page.
- Item 5: the reviewer model in the 2026-11-24 handoff was corrected on the Lead's instruction for this track. Nothing in the repository records which model ran those reviewers; the commits prove only the author (Claude Opus 5.5).
- `docs/LAUNCH.md` gate 3 cites the customer help page on billing as the place the position shows; the decision itself is the owner's and is not written anywhere in the repository yet.
- Whether the weekly restore drill last passed: read it from the Actions run history, as the rulebook says.

## Owner decisions

1. Approve `docs/LAUNCH.md` as the launch document, or change the gates. In particular gate 2 (a monitor that phones a person, including `/panic`) and gate 6 (a second person with restart and rollback access) describe things only the owner can set up.
2. Approve section 2a as the staff procedure, and say who besides the owner may open break-glass.
3. Whether the archived pilot guide should be deleted outright instead of kept with a banner. It is kept here because the rulebook says history is not discarded.
4. Whether the two operating rules that are procedure today (the person who raises clears; a district phones the school first) should also be said in the in-product guide. That would be a user-facing change in three languages and is not part of this track.

## Review

No verifier has reviewed this change yet. Findings and their disposition are added here by the Lead as they arrive.

| # | Reviewer | Finding | Disposition |
|---|---|---|---|
| - | - | none yet | - |
