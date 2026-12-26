# Launch gates: where each one stands (2026-12-25)

The seven gates of `docs/LAUNCH.md` §1, answered with what can be looked at today. The owner
decides; a gate marked **not met** needs the step named beside it, or the owner's written reason to
go ahead without it.

| # | Gate | State | Evidence | What is left |
|---|---|---|---|---|
| 1 | Hardware qualification for the player in the field (1.1.68) | **Override** | Owner's named override of 2026-12-03 for every class: `apps/player/HARDWARE-QUALIFICATION.md`, "Release: player 1.1.68" | A real pass for each class a customer will use |
| 2 | An outside monitor that phones a person | **Not met** | GitHub checks the service on a schedule and opens an issue; nothing phones anyone | Create the monitor (`docs/UPTIME_MONITORING.md`) with the owner's number and let it ring once |
| 3 | Billing position | **Met** | Owner, 2026-12-24: customers are invoiced for 12 months, no card payments. "Paid 12 months" and renewal are in the customer console (#510) | Which company signs and invoices |
| 4 | Public claims match the product | **Met, lawyer pending** | Promises, prices and dates removed (#514); help pages corrected (#518); `public-copy-claims` tests keep them out | A lawyer's reading of the terms, privacy and licence pages |
| 5 | Smoke test green on the live commit | **Met on each release** | Production Smoke and Emergency Path pass on the merge commit; `/api/v1/health` reports it | Repeat on the last release before launch |
| 6 | A second person can restart or roll back | **Waived for now** | Owner, 2026-12-24: no second person yet | Name one before the first customer who depends on alerts |
| 7 | Fleet size held | **Met** | No new hardware class and no fleet-wide update planned | - |

**Backups.** The nightly database backup passed on 2026-12-24 and the weekly restore drill on
2026-12-20 (Actions history of `db-backup.yml` and `db-restore-drill.yml`). Uploaded files are
copied with `scripts/storage-copy.mjs` (`docs/STORAGE-BACKUP.md`); that copy has not been run yet.

**The supervised drill** on a real screen (`docs/LAUNCH.md` §2) was set aside by the owner on
2026-12-24. It is still the last proof before a customer relies on alerts.

**Since this table (2026-12-26).** The releases up to #538 are on `master`. The drill the owner
approved for the alert release is still owed, so gate 5's last line and gate 2 are unchanged.

**Handing the system over.** Start at `docs/HANDOVER-ONE-PAGE.md`. The web app's container is built,
started and scanned by `web-container.yml`, the handover kit is tested and built by
`handover-kit.yml`, and the order for moving the code is in `docs/GITHUB-TRANSFER.md`.
