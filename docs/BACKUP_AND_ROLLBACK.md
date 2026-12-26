# Backup & Rollback Runbook

The first section is the **production** recovery procedure. Everything under
"Local / development backups" is about the code on the Lead's laptop and is not a
production recovery path.

---

## 1. Production recovery — read this first

### What is backed up, and how much can be lost

Figures as of 2026-12-05. "RPO" is how much recent data a restore can lose; "RTO" is how
long it takes to be serving again.

| Data | Copies | RPO (worst case) | RTO |
|---|---|---|---|
| **Database** (every tenant's records) | 1. **Supabase provider backups.** The Supabase organization is on the **Pro** plan (confirmed 2026-12-05), which keeps daily backups; retention is whatever the plan gives. Whether the point-in-time recovery (PITR) add-on is on is **unknown** — check Project → Database → Backups before counting on it. 2. **The GitHub copy**, `.github/workflows/db-backup.yml`: an encrypted `pg_dump`, kept 30 days as an Actions artifact (section 2). | **About a day** from the Supabase daily backup; **up to about 36 h** from the GitHub copy, because its scheduled runs drift and a day can be skipped (`node scripts/ops-sweep.mjs` reports red past 36 h). With PITR on, minutes. | **Untimed.** No restore-to-serving rehearsal has been timed. The weekly restore drill proves the GitHub dump restores into a throwaway Postgres; it does not measure how long production takes to come back. |
| **Uploaded media** (Supabase Storage buckets: the `assets` bucket, floor plans, brand logos, customer invoices, design imports) | **One copy, in Supabase Storage.** It is **not** in the GitHub backup, and no workflow copies it anywhere else. A manual backup tool exists (`scripts/storage-copy.mjs`, `docs/STORAGE-BACKUP.md`); check that a recent backup actually exists before relying on one. It relies on Supabase Storage's own durability. | Nothing is lost while the Supabase project exists. Project deletion, account loss or a bad delete loses it **permanently**. | n/a |
| **Code** | git on GitHub, plus each `backup/*` tag | the last push | a redeploy (section A) |
| **Secrets** | the password manager and the Railway / Vercel / GitHub variable stores (`docs/SECRET-ROTATION.md`) | never in any backup, by design | n/a |

A database restored into a **new** Supabase project comes back without its media: the
rows point at files that stay in the old project's Storage.

### A) Roll back a bad change: revert the PR, or redeploy the previous build

`master` is never rewound. Two safe paths:

1. **Revert the PR.** On a branch `<vendor>/revert-<topic>` run `git revert -m 1 <merge-commit-sha>`
   (a merge commit; a squash merge takes no `-m`), open a pull request in the decision
   format, watch its checks (`gh pr checks <PR> --watch`), and the Lead merges it on the
   owner's written go (or a standing approval in `docs/governance/AUTONOMY-REGISTER.md`).
   A merge to `master` deploys, so a revert is a deploy.
2. **Redeploy the previous build** (no code change — the quickest way to stop an
   outage): Railway → Deployments → the last healthy deployment → redeploy it; Vercel →
   Deployments → promote the previous production deployment. Then check
   `https://<railway-api>/api/v1/health`: its `commit` must be the SHA you meant to
   restore. Do this first when production is down, then revert the PR properly so
   `master` and production agree again.

Do **not** `git reset --hard` or force-push `master`: the ruleset forbids non-fast-forward
pushes (its admin bypass is not a rollback tool), the Foundry Standard forbids pushing to
the main branch at all, and a reset discards every commit after the target. A
`backup/*` tag is for **comparison** (section L3), not for moving `master`.

#### Rolling back across EMG-01 (tenant alert identity), then forward again

The EMG-01 migration adds `tenants.emergency_alert_id` / `emergency_triggered_at`; a build
from before it ignores both. It neither writes them on a trigger nor nulls them on an
all-clear, so a tenant that raises an alert while that build runs keeps the id of an
**older** alert. After the roll-forward, `GET /emergency/active` lists that stored (old) id,
and the dashboard and `/panic` send it back, so they clear normally. A client that does not
read the list (an old cached dashboard tab whose alert list is down, sending the id it
received when it triggered) gets "All clear failed: 409" every time. The alert stays on
the screens, which is the safe direction, but that tab cannot end it.

Before rolling forward over such a window, do one of these:

- **Recommended:** roll forward with `EMERGENCY_ALERT_IDENTITY_DISABLED=1` (kill switch,
  `docs/ENVIRONMENT.md`). Unset it once every alert raised during the window has been
  cleared.
- **Owner-run:** just before the roll-forward deploy, while the previous build is still the
  one running, null the two columns on every tenant:

  ```sql
  UPDATE tenants SET emergency_alert_id = NULL, emergency_triggered_at = NULL
  WHERE emergency_alert_id IS NOT NULL;
  ```

  Every alert that is up then counts as raised before identity, so it clears exactly as
  it did before EMG-01. Do not run this after the roll-forward: it would also drop the
  identity of alerts the new build raised.

Detail: `docs/handoffs/2026-11-21-emg-01-alert-identity.md`.

### B) Restore the production database

A database restore is a destructive operation on production: **the owner runs it**, never an
agent (`AGENTS.md`, hard stops). Order of preference:

1. **Is it data at all?** A bad deploy is section A, not a restore. A few wrong rows are
   usually fixed forward from `audit_logs` and a targeted correction, not by rolling every
   tenant back a day.
2. **Supabase backup (first choice).** Supabase dashboard → the production project →
   Database → Backups: pick the newest daily backup before the damage (or a PITR timestamp,
   if the add-on is on). Prefer restoring to a **new** project when the old one must be kept
   for comparison or for its media. A new project has new connection strings, so the owner
   updates `DATABASE_URL` / `DIRECT_URL` on the Railway api service, keeping the rules in the
   `DATABASE_URL` row of `docs/ENVIRONMENT.md` (Supavisor session mode, port 5432,
   `connection_limit=10`).
3. **The GitHub copy (when Supabase cannot help).** Download the newest successful
   `DB Backup` run's artifact, take `BACKUP_ENC_KEY` from the password manager (the GitHub
   secret cannot be read back), then decrypt and `pg_restore` into an empty PostgreSQL 17
   database with the recipe in the header of `.github/workflows/db-backup.yml`. Point the API
   at it as in step 2.
4. **Prove it is serving.** After the API redeploys: `GET /api/v1/health` shows `db:"ok"`,
   `/api/v1/health/ready` is 200, `/api/v1/health/emergency-path` is 200
   (`docs/DEPLOY.md`), and a test screen fetches its manifest.
5. **Write down what was lost.** Everything written after the backup's timestamp is gone.
   Record the window and the elapsed time in an incident file (`docs/incidents/`); the
   elapsed time is the first real RTO figure.

> **⚠️ SCALING CONSTRAINT (written 2026-04-19) — READ BEFORE SCALING API.** Since then the
> emergency fan-out moved to signed Redis pub/sub and the background workers took leader
> leases (`docs/DEPLOY.md`, "Multi-replica"); re-check that section and
> `apps/api/src/emergency/CLAUDE.md` before acting on the paragraph below. It is kept
> because scaling is still a decision, not a setting.
>
> **Superseded in part:** the fan-out below now goes through Redis. Today's rule is exactly one
> replica, or more than one only with Redis (`docs/INFRASTRUCTURE-HANDOVER.md` §6).
>
> **Do not scale the API above 1 replica** until a Redis-backed
> WebSocket adapter is added. The NestJS WebSocket gateway is
> currently single-pod: signed emergency messages published by
> one pod won't fan out to clients connected to another pod,
> which silently breaks the emergency system across replicas.
>
> `railway.json` pins `numReplicas: 1` to enforce this. If
> Railway ever rejects that key, leave the service configured
> to 1 replica in the Railway dashboard instead. (2026-04-19.)

---

## 2. The database backups in detail

### The GitHub copy — `.github/workflows/db-backup.yml`

Git backs up code, not Postgres. The database is backed up by
**`.github/workflows/db-backup.yml`**: a daily `pg_dump` of the production database
(cron 09:17 UTC; GitHub delays scheduled runs, so they land anywhere from about 07:00 to
23:00 UTC and a day can be skipped), AES-256-encrypted (PBKDF2, key = the `BACKUP_ENC_KEY` repo secret) and kept 30
days as an Actions artifact. Only the encrypted blob is ever uploaded — the repo is public.
The restore recipe is in the workflow's header. A failed run opens an `ops` issue
(`scheduled-failure-issue.yml`), and `node scripts/ops-sweep.mjs` checks that the newest
successful backup is under 36 hours old.

**Restore drill: automated, weekly; check its run history.** `.github/workflows/db-restore-drill.yml`
(weekly, Sundays 19:47 UTC, since 2026-11-01) takes the newest successful DB Backup
artifact, decrypts it, `pg_restore`s it into a Postgres service container on the runner
(never production), and asserts that five application tables came back with rows; a red
run opens an `ops` issue through `scheduled-failure-issue.yml`. That the workflow exists
is not evidence that it passes: whether the backup is restorable is answered only by the
workflow's run history in GitHub Actions (`gh run list --workflow db-restore-drill.yml`),
which this file cannot show. Check the latest run there before relying on the backup.
It is tracked in `docs/governance/MECHANISMS.md` (row #29 "rollback"; Phase 1 item 10).

### The Supabase copy

The organization is on the **Pro** plan (confirmed by the Lead, 2026-12-05). Pro keeps
daily backups for the plan's retention period; read the current period in the dashboard
rather than trusting a number written here. The PITR add-on is a separate purchase, and
whether it is on is unknown. (The header of `db-backup.yml`, written 2026-07-30, says the
organization was moving to the Free plan, which has no daily backups; as of 2026-12-05
it is on Pro.)

> Neither copy protects against application-level corruption you do not notice in time
> (a bad migration, a rogue delete): once every retained backup postdates the damage,
> no backup can undo it.

### A hand-run `pg_dump` (optional; the GitHub workflow does this daily)

Only for when the workflow cannot run (for example, GitHub Actions is refused) or a
copy is needed before a risky change. Store it off-Supabase and encrypted.

**Command** (run from any box with `pg_dump` 15+ and `DIRECT_URL` set):

```bash
# Use DIRECT_URL (not the pgbouncer pooler) — pg_dump needs session state.
TS=$(date -u +%Y%m%d-%H%M%SZ)
OUT="educms-${TS}.dump"
pg_dump \
  --format=custom \
  --no-owner \
  --no-privileges \
  --compress=9 \
  --file="${OUT}" \
  "${DIRECT_URL}"

# Restore (into an empty DB):
# pg_restore --clean --if-exists --no-owner --no-privileges -d "$TARGET_URL" "$OUT"
```

**Storage:** upload to a private S3-compatible bucket (Backblaze B2,
Cloudflare R2, or Wasabi — all cheap / free-tier for weekly dumps).
Do **not** commit dumps to git and do **not** leave them on the
laptop long-term (PII risk). Retain 12 weekly + 12 monthly dumps.

A copy of the dump in a bucket outside GitHub, and a scheduled copy of the media buckets,
are open follow-ups; both are CI/CD changes that need the owner's go.

---

## 3. Local / development backups (the Lead's laptop, not production)

These protect the working tree on the development machine. They hold no database and no
media, and they are not a production recovery path.

> **Platform note (2026-05-30):** development moved from a Windows box to
> **macOS**. The live working tree is now `/Users/gschiemann/Desktop/EDU CMS`.
> All command examples below use macOS/zsh paths. The original Sprint-0
> tarball (the `C:\Users\gschi\OneDrive\...` row) was created on the retired
> Windows machine and is **not** on this Mac — the durable Sprint-0 backup is
> the **git tag** `backup/pre-sprint-0-20260416-170111` on `origin`, which is
> machine-independent. Recreate the tarball on macOS before the next risky
> change (see "Future backups").

### Sprint 0 baseline backup

Created: 2026-04-16

#### What was backed up

| Layer | Location | Contents |
|---|---|---|
| **Git tag (offsite)** | `origin` on GitHub — tag `backup/pre-sprint-0-20260416-170111` | Full committed history at HEAD commit `b934d39`. **This is the authoritative Sprint-0 backup** and is machine-independent. |
| **Local tarball (historical)** | `C:\Users\gschi\OneDrive\Desktop\EDU-CMS-backups\edu-cms-backup-20260416-170111.tar.gz` (220 MB) — **on the retired Windows box, not on this Mac** | Entire working tree at the time including `.git` and a few uncommitted template/web edits. Superseded by the git tag for any restore done from macOS. |

Uncommitted files preserved in tarball only (not pushed to remote):
- `apps/api/src/templates/system-presets.ts` (modified)
- `apps/api/src/templates/templates.controller.ts` (modified)
- `apps/web/src/app/layout.tsx` (modified)
- `apps/web/src/components/widgets/WidgetRenderer.tsx` (modified)
- `sunny-meadow-preview.html` (untracked)

### Local recovery procedures

#### L1) Recover uncommitted files from a tarball (non-destructive, one file)

```bash
# Point BACKUP at whichever macOS tarball you're restoring from
# (see "Future backups" for where new ones land).
BACKUP="$HOME/EDU-CMS-backups/edu-cms-backup-YYYYMMDD-HHMMSS.tar.gz"
cd /tmp
mkdir -p edu-recover && cd edu-recover
tar -xzf "$BACKUP" "EDU CMS/apps/web/src/app/layout.tsx"
# then copy out the file you need
```

> The Sprint-0 tarball is on the retired Windows box. For anything still in
> git history, prefer `git checkout <ref> -- <path>` over a tarball extract.

#### L2) Full restore from a tarball (nuclear option, rebuilds everything)

```bash
BACKUP="$HOME/EDU-CMS-backups/edu-cms-backup-YYYYMMDD-HHMMSS.tar.gz"
cd "/Users/gschiemann/Desktop"
# move the live copy aside first — never delete
mv "EDU CMS" "EDU CMS.broken-$(date +%Y%m%d-%H%M%S)"
tar -xzf "$BACKUP"
cd "EDU CMS"
pnpm install  # rebuild node_modules
```

> A tarball contains **no secrets by design** (see "Future backups"): no `.env`,
> `apps/api/.env`, `apps/web/.env.local` or any `*.env*` file. After a restore, put
> them back from the password manager and the Railway / Vercel variables
> (`docs/SECRET-ROTATION.md` lists every store) — never from a backup.

#### L3) Inspect the tag without checking it out

```bash
git show backup/pre-sprint-0-20260416-170111 --stat
git diff backup/pre-sprint-0-20260416-170111..master
```

### Future backups

Before each sprint, the Lead (or any model on request) should:

1. `git tag "backup/pre-sprint-N-$(date +%Y%m%d-%H%M%S)"` then push **that one tag**
   (`git push origin <tag>`) — never `git push --tags`, which republishes every local tag.
2. Re-run the tarball command (macOS):
   ```bash
   mkdir -p "$HOME/EDU-CMS-backups"
   cd "/Users/gschiemann/Desktop/EDU CMS"
   # Options go BEFORE the path: macOS bsdtar reads anything after it as a file name.
   # Secrets never go in a tarball: .env, apps/api/.env, apps/web/.env.local and every
   # *.env* file are excluded (the patterns match at any depth).
   tar -czf "$HOME/EDU-CMS-backups/edu-cms-backup-$(date +%Y%m%d-%H%M%S).tar.gz" \
     --exclude=node_modules --exclude=.git/objects \
     --exclude='.env' --exclude='*.env*' \
     .
   ```
   (matches the CLAUDE.md "Backup & Rollback" recipe; `scripts/backup.sh` does
   not exist yet — wrap the above in it when you make it).
3. Append a row to the "What was backed up" table above

Keep the 3 most recent tarballs (now under `$HOME/EDU-CMS-backups`); older ones
can be deleted since the git tag covers committed history.
