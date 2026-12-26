# VenueOS: handover on one page

**What it is.** Digital signage and emergency alerts for schools and venues. Staff use a web
dashboard. Screens on the wall show their content and, when someone raises an alert, the alert.
A late or forged alert is the failure to prevent; everything else is ordinary software.

**Start here:** `docs/HANDOVER-FIRST-WEEK.md` (days 1 to 5, and the page for auditors). The full
plan is `docs/INFRASTRUCTURE-HANDOVER.md`.

## What runs where

| Part | Built with | Runs on today |
|---|---|---|
| API (and the screens' live connection) | NestJS 11, Node 22, one replica, Docker | Railway |
| Renderer (board previews) | headless Chromium, Docker | Railway, private |
| Redis (live messages; nothing to keep) | stock Redis | Railway, private |
| Web app and the screens' web page | Next.js 16, React 19 | Vercel, `https://venue-os.app` |
| Database | PostgreSQL 17; migrations run at API start | Supabase |
| Uploaded files | Supabase Storage (REST, not S3) | Supabase |
| Screen app | Kotlin, Android APK | on the screens; built by GitHub Actions |
| Code, checks, backups, app releases | one repository, pnpm + Turborepo | GitHub |
| Mail, card billing, error reports | Resend, Stripe, Sentry | those providers |

## Three rules

1. **Copy the secrets; never create new ones** (the list: §5.1 of the infrastructure handover).
   A new device secret unpairs every screen.
2. **The app's database user must own its tables.** Otherwise it reads nothing, with no error.
3. **Alerts are never tested live.** Proof is a drill on a bench screen, with schools closed.

**Before the first move:** offline copies of the Android signing keystore (with its passwords) and
`BACKUP_ENC_KEY` are proven, because GitHub never shows a secret again; and the API has its own
name, `api.venue-os.app` (step zero, §8.1), so that later moves are DNS changes.

## The moves, in order

Each one in its own window, finished and checked before the next. "Owner" holds the accounts
today. Times are estimates; none of these moves has been done for real.

| # | Move | Who must be there | How long | If done wrong | Proof it worked | Way back |
|---|---|---|---|---|---|---|
| 1 | **Code** (GitHub "Transfer ownership", never a fresh push) | Owner, an admin of the new organisation | not timed; a quiet hour | no new deploys, app updates or nightly backups | a merge deploys; "DB Backup" and "Prod Smoke" pass by hand | transfer back |
| 2 | **Web** (only if leaving Vercel) | Owner, web engineer | days | dashboard or screens' page fails; sign-ins fail | kit `verify`, Safari, a bench screen | DNS back to Vercel |
| 3 | **API**, renderer, Redis | Owner, operations engineer | a day, after a rehearsal | alerts late or not raisable; screens offline | `verify --expect-commit`, then a drill | DNS back, start the old API |
| 4 | **Database and files** | Owner, database and storage engineers | database: a day after two rehearsals; files: weeks (an app release first) | data lost; screens look unpaired; missing pictures | `db copy` matches every row; `storage-copy.mjs verify --deep` says Same | old database address and old buckets, kept untouched |
| 5 | **Mail** (Resend account and sending domain) | Owner, whoever runs DNS | not timed | invitations, password resets and alert copies do not arrive | a test invitation arrives | the old `RESEND_API_KEY` |
| 6 | **Player signing key** | Owner in person, one engineer | not timed | lost key: every screen needs a manual reinstall | a build signed with it installs as an update on a bench screen | keep the old copies; never generate a new key |
| 7 | **Domain** (registrar and DNS; the name stays) | Owner, whoever runs DNS | not timed | screens, sign-in and mail all stop | every record unchanged after; `verify` passes | point the name servers back |

Links: move 1 `docs/GITHUB-TRANSFER.md` · 2 `docs/WEB-CONTAINER.md` · 3 and 4
`docs/INFRASTRUCTURE-HANDOVER.md` §8 and §14, files `docs/STORAGE-BACKUP.md` · 5
`docs/ENVIRONMENT.md` (`EMAIL_FROM`, `APP_PUBLIC_URL`) · 6 `apps/player/RELEASE_SIGNING.md`.
Changing the domain **name** is a separate later project (§14.5).

## The tool for moves 3 and 4

`venueos-handover` (source `tools/handover-kit/`, built with `node tools/handover-kit/build.cjs`)
never shows a secret and never changes the old database.

```bash
venueos-handover docs                                         # this document set, offline
venueos-handover rehearse --move --image venueos-api          # the whole move on one machine
venueos-handover env check venueos-api.env                    # settings before the night
venueos-handover db copy --from old.env --to venueos-api.env  # on the night, old API stopped
venueos-handover verify --api <URL> --web <URL>               # after
```

## What we need from the receiving team

A container host; an empty PostgreSQL 17+ database with a user that owns it, and its TLS
certificate; an S3 bucket with versioning and room for two small containers; the GitHub
organisation; who will run DNS; where secrets will be stored; an evening outside school hours.

## Not proven yet

No uploaded file has been copied (the copy tool has only met a stand-in server); the screens need
an app release before files can move; the web container has not served a real screen; the kit's
Windows build has not been run on Windows; no hardware class has a bench qualification pass for
the current player release (it shipped on a logged override).
