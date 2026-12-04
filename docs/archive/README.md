# docs/archive

Documents kept for history. Nothing in this directory describes the product as it is today, and nothing here is a procedure to follow. The current documents are listed in `AGENTS.md` ("Where the detail lives").

## Do not send to customers

| File | Status |
|---|---|
| `CUSTOMER_PILOT_GUIDE.md` | **Do not send to customers: superseded by `/guide/getting-started` (drill-first).** Carries a banner saying so. |
| `CUSTOMER_PILOT_GUIDE.html` | **Do not send to customers: superseded by `/guide/getting-started` (drill-first).** Carries a banner saying so. |
| `CUSTOMER_PILOT_GUIDE.docx` | **Do not send to customers: superseded by `/guide/getting-started` (drill-first).** A Word file cannot carry a repository banner, so this line is its banner. Do not attach, print or forward it. |

Why the old pilot guide was withdrawn (archived 2026-11-30): it walks a new customer through raising a live lockdown from a phone, where a first test is always a supervised drill; it uses the retired product name "EDU CMS"; its screen-pairing steps are in the wrong order; and its contact section was never filled in. What a new customer is given instead is the in-product guide at `/guide/getting-started` and the onboarding runbook in `docs/LAUNCH.md`.

## Superseded status documents

| File | Status |
|---|---|
| `LAUNCH_STATUS.md` | A May 2026 snapshot, moved here from `docs/spec/` on 2026-11-30. **Superseded by `docs/LAUNCH.md`.** Its "launch readiness: DONE" line is not a current claim, and its instruction to run `pnpm db:push` against production is forbidden: `db:push` is local-only (`packages/database/CLAUDE.md`). |

## Everything else

The remaining files and the `2026-04-original-design/` and `beta-testing/` directories are earlier designs and plans. Read them for background only; where one disagrees with `CLAUDE.md`, a nested rulebook or a document under `docs/`, the current document wins.
