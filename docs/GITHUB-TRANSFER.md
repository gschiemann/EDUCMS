# Moving the repository to ARC's GitHub organization

For the owner and whoever administers the receiving organization. Written 2026-12-24.
Nothing here has been run. What GitHub or Vercel says is from their documentation, read on
that day; what this repository needs was read from the repository.

**Use "Transfer ownership", not a fresh `git push`.** A transfer keeps the releases that
screens update from, the pull requests, the issues and the history. A push keeps only the code.

**Screens do not notice.** They fetch content and updates from the API, never from GitHub.
What can stop is *new* deployments, *new* player updates and the nightly jobs, until the
steps below are done.

## Before the day

| # | Step | Who | Why |
|---|---|---|---|
| 1 | Prove the offline copies exist: the Android signing keystore with its three passwords, and `BACKUP_ENC_KEY`. | Owner | GitHub never shows a secret again. Without the keystore, every screen would need a new app installed by hand. Without the key, old backups cannot be opened. |
| 2 | Choose the plan. A private repository on a **free** organization loses the merge rules. Team or Enterprise keeps them. | ARC | GitHub: a transfer to a free plan loses "features like protected branches". |
| 3 | Budget the build minutes, if private. | ARC | About 84,500 Linux minutes were used in the 30 days to 2026-12-24. At GitHub's $0.006 that is about $500 a month, or $170 to $220 with the repository variable `CI_LEAN=1` (`docs/DEPLOY.md`). Team includes $18 a month, Enterprise Cloud $300. |
| 4 | Let the owner's GitHub account create repositories in the organization. | ARC | GitHub requires it for a transfer. |
| 5 | Check that no repository called `EDUCMS`, and no fork of this one, exists there. | ARC | GitHub refuses the transfer otherwise. |
| 6 | Approve the Railway and Vercel GitHub apps for the organization. | ARC | Both deploy from GitHub through an app that must be installed where the repository lives. |
| 7 | Allow these publishers in the organization's Actions policy: `actions`, `pnpm`, `aquasecurity`, `google`, `gradle`, `android-actions`, `docker`, `softprops`, `gitleaks`. | ARC | The workflows use them. All runners are GitHub's standard Ubuntu machines. |
| 8 | Get a free Gitleaks key and store it as the secret `GITLEAKS_LICENSE`, passed to the scan step in `.github/workflows/secret-scan.yml`. | ARC | The scan action asks for a key when an organization owns the repository. |

Pick a quiet hour, with no open release and no player update in progress.

## The transfer

1. Repository → Settings → General → Danger Zone → **Transfer ownership** → the organization.
2. Do **not** change its visibility in the same hour. One change at a time.
3. Never create a repository or a fork at the old address `gschiemann/EDUCMS`. GitHub
   forwards the old address to the new one, and a new repository there ends that for good.

## The first hour after

| # | Do | Check |
|---|---|---|
| 1 | Railway: reconnect both services to the new repository, branch `master`. Change the two `github("gschiemann/EDUCMS", …)` lines in `.railway/railway.ts` in the first pull request. | A merge deploys, and `/api/v1/health` shows its commit. |
| 2 | Vercel: reconnect the project to the new repository. The person doing it must be an owner of the organization, or a member with write access to the repository. | The same merge has a production deployment. |
| 3 | Railway variable `PLAYER_APK_GITHUB_REPO` = `new-owner/EDUCMS`. If the repository is private, also set `GH_TOKEN`, created in the organization, with read access to contents and actions. **Do this before making it private.** | Signed in to the dashboard, `/api/v1/player/latest-version` names the current release. |
| 4 | Settings → Secrets: the nine names below are still there. | Run the workflows "DB Backup" and "Prod Smoke" by hand. Both pass. |
| 5 | Settings → Rules: "Master deploy safety" is there and active, with its nine required checks. If not, recreate it from `docs/governance/decisions/2026-10-31-required-checks-ruleset.md`. | A test pull request cannot be merged while a check is running. |
| 6 | Every computer with a copy: `git remote set-url origin https://github.com/NEW-OWNER/EDUCMS.git` | `git fetch` works. |
| 7 | Replace the old name where it is written down: `git grep -n "gschiemann/EDUCMS"`. | The search finds only history. |

**The secrets, by name:** `BACKUP_ENC_KEY`, `PROD_SMOKE_EMAIL`, `PROD_SMOKE_PASSWORD`,
`RELEASE_KEYSTORE_BASE64`, `RELEASE_KEY_ALIAS`, `RELEASE_KEY_PASSWORD`,
`RELEASE_STORE_PASSWORD`, `SUPABASE_DB_URL`, `SUPABASE_SERVICE_ROLE_KEY`. GitHub says secrets
"remain associated" after a transfer. Check anyway, and keep the offline copies.

The repository has no webhooks and no deploy keys. The workflows read the repository's name
from GitHub, so they need no edit.

## Making it private

A separate step, after everything above works for a day. The ordered list, with the reasons,
is in `docs/DEPLOY.md` ("Before the repository goes private"). In short:

1. `GH_TOKEN` is set on Railway and the update check still names the current release.
   Without it, screens are never offered an update.
2. The repository variable `CI_LEAN` = `1`, if the lower bill is wanted.
3. Settings → General → Change visibility → Private.
4. Merge one small pull request: Railway deploys it, Vercel deploys it, all nine checks ran.

GitHub's own code scanning and secret scanning are free only on public repositories.

What was public stays public: copies made before the change are not recalled. Passwords that
were ever in the history must be treated as known.

## Going back

Transfer it back the same way. Until Railway and Vercel are reconnected, the running service
is not affected: it keeps running the last build.

## Not verified

- That the update check follows GitHub's forwarding for a transferred repository. Step 3
  removes the question.
- That the ruleset travels with a transfer. GitHub's page does not say.
- What the Gitleaks step does without a key in an organization.
