# Ops docs say what is actually running; the sweep catches a stopped schedule

**Status.** Branch `claude/ops-docs-honest`, cut from `origin/master` `bad67762a`. One commit: docs plus `scripts/ops-sweep.mjs`. Not pushed, no pull request. Model: Claude Opus 5.5 (Claude Code). No product code changed. No workflow file changed. Nothing here touches the emergency path.

## What changed

| File | Change |
|---|---|
| `docs/SLO_AND_ONCALL.md` | §3: keep-warm is described as best-effort warmth that runs about 1 to 4 times a day, not monitoring. The external monitor row says **unconfirmed, owner action**. `PLATFORM_ALERT_EMAILS` is recorded as confirmed set on the Railway api service. A new capacity row records `CAPACITY_LIMITS={"pairedScreens":150}` and the onboarding pause at about 150 screens. The availability SLO row says nothing measures it until the external monitor exists. §4 and §5 detection wording follows. |
| `docs/UPTIME_MONITORING.md` | The intro says keep-warm is not a substitute for an external monitor and why. Provisioning is unconfirmed, and confirming it is an owner action. |
| `docs/DEPLOY.md` | Health-endpoint and deploy-verification text no longer calls keep-warm monitoring. New **launch-week merge rule**: merges that touch `apps/api`, `scripts/` or any `package.json` land outside customer hours unless they fix a live incident; the Lead waits for the full suite; no admin bypass of the ruleset. The stale "only four required checks / nothing requires a PR" paragraph now points at `CLAUDE.md` §10. The backup pointer no longer says "no restore drill has run yet". |
| `docs/BACKUP_AND_ROLLBACK.md` | Restructured. Section 1 is the production recovery: an RPO/RTO table, rollback (section A, unchanged text), and a new database restore procedure (section B: Supabase first, then the GitHub copy). The figures are: database RPO about a day from Supabase Pro daily backups (retention per plan, PITR unknown) and up to about 36 h from the GitHub artifact; RTO untimed; uploaded media not in the GitHub backup and relying on Supabase Storage durability. Section 2 covers the two database copies. The stale Free/Pro PITR figures are gone. Section 3 is the old laptop procedure, labelled local/dev (old B/C/D are now L1/L2/L3). |
| `docs/ENVIRONMENT.md` | The hand-written `CAPACITY_LIMITS` row records the production value and the pause point. The generated section is untouched. |
| `scripts/ops-sweep.mjs` | New section 1b. For DB Restore Drill (weekly), Emergency Path, Prod Smoke, Keep API warm and Ops sweep, it reads only `event=schedule` runs and reports red when the newest one is older than twice the period. Section 1 reads the latest run of any event, so a dead schedule used to hide behind a green push run. Keep-warm's period is set to what GitHub delivers (a day), not its 5-minute cron; at 10 minutes it would always be red. The DB Backup keeps its own 36 h check in section 2. |

## Evidence

- Keep-warm scheduled runs per day, 2026-11-15 to 2026-12-04, from the Actions API: 1 to 5 a day, usually 3; only one run a day on 2026-12-01, 12-02 and 12-03.
- `node scripts/ops-sweep.mjs` was run locally (read-only: `gh api` GETs and anonymous health GETs) on 2026-12-05. It reported 1 red, 1 amber and 40 ok, and all five new `schedule` rows were green. The single red is older and unrelated: the latest run of "E2E DPR experiment (temporary)" failed about 1,148 h ago.
- `node scripts/check-rulebook.cjs`: PASS, no offences.
- Not run: `apps/api/tools/generate-env-docs.cjs --check`, because `zod` is not installed in this worktree. Only the hand-written table was edited, outside the generated markers. CI's `Build, Lint & Test` runs the check.
- The script has no unit test (`scripts/__tests__/` has none for it), and none was added because the brief was one script and docs. The new check was proven by the live run above.

## Follow-ups that need the owner's go (CI definitions)

- **`.github/workflows/keep-warm.yml` header:** it still says "Keep-warm + EXTERNAL health sweep, every 5 minutes" and "Outside-in monitoring". Reword it to match `docs/SLO_AND_ONCALL.md` §3: best-effort warmth that runs about 1 to 4 times a day, not monitoring. This is a comment-only change, but it is a workflow file.
- `scheduled-failure-issue.yml`: add `Request budget` to its list, and drop the names that have no workflow.
- `db-backup.yml`: copy the dump to a private bucket outside GitHub, use an authenticated cipher, and fail unless `BACKUP_ENC_KEY` is 64 hex characters. Also add a scheduled copy of the Supabase Storage buckets.

## Owner items still open

1. **External monitor and phone alert contact.** Confirm whether UptimeRobot (or another monitor) watches `/api/v1/health` (keyword `"db":"ok"`), `/api/v1/health/ready`, `/api/v1/health/emergency-path` and the web root, as in `docs/UPTIME_MONITORING.md`. Confirm an alert contact reaches a phone, and send a test alert. Then record the date in `docs/SLO_AND_ONCALL.md` §3.
2. **Vercel Skew Protection and the server-actions key.** Check that Skew Protection is on with the longest max age the plan allows. Pin `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` for Production and Preview, generated locally, then redeploy once.
3. **`BACKUP_ENC_KEY` checks.** Confirm it is a random 64-hex key, not a passphrase. Confirm a copy exists outside GitHub (password manager plus one other place), because the GitHub secret cannot be read back. In the Supabase dashboard, confirm the backup retention and whether PITR is on, and record both in `docs/BACKUP_AND_ROLLBACK.md`.
4. **On-call routine secrets.** `ROUTINE_FIRE_URL` and `ROUTINE_FIRE_TOKEN` (`docs/SLO_AND_ONCALL.md` §5) are still unset, so a failed workflow only opens an issue.
5. **GitHub notification settings.** Set Actions notifications to failed workflows. Watch the repository for issues, with push in the mobile app, so a new `ops` issue reaches the phone.
6. **Ruleset bypass.** The admin role can still bypass "Master deploy safety" at any time. Consider "for pull requests only". The launch-week rule in `docs/DEPLOY.md` forbids using the bypass meanwhile.

Already done, per the Lead on 2026-12-05: `PLATFORM_ALERT_EMAILS` is set. `CAPACITY_LIMITS={"pairedScreens":150}` is set and takes effect at the next API deploy. The Supabase organization is on Pro.
