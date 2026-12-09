# VenueOS — moving to your infrastructure, on one page

VenueOS puts everyday signage and emergency alerts on the same screens. It is seven
ordinary pieces, one tool that checks the move, and three rules. The full runbook is
`docs/INFRASTRUCTURE-HANDOVER.md`.

## What you are receiving

| Piece | What it is | Today | What we need from you |
|---|---|---|---|
| **API** | Two Docker images: the API (Node 22, NestJS; HTTPS + WebSockets, one replica) and a small renderer it calls | Railway | Anywhere that runs containers |
| **Web app** | Next.js 16: the admin dashboard, plus the web page each screen displays | Vercel | Keep Vercel, or any Node 22 host (`next start`) |
| **Database** | PostgreSQL, 112 tables, a few hundred MB | Supabase (Postgres 17) | PostgreSQL 17+, one empty database, **one role that owns it** |
| **Files** | Uploaded media, a few GB | Supabase Storage | An S3-compatible bucket (versioning on), with one open-source storage container in front |
| **Redis** | Pushes live updates and alerts to screens. Holds nothing that must survive. | Railway | Any Redis; it starts empty |
| **Screens** | Android app + browser player | In the field | Nothing. They follow DNS names we point at you |
| **GitHub** | Code, CI, and the releases screens update from | `gschiemann/EDUCMS` | Accept a repository **transfer** (keeps releases and history) |

## The tool

`venueos-handover.exe` — one file, no installer (macOS and Linux builds are named
`venueos-handover-<os>-<arch>`). It is built from the repository with
`node tools/handover-kit/build.cjs`, and the documents are inside it (`docs`). It never
prints a secret. The only database it changes is the new one; the old one is only read.
Steps 3 and 4 use Docker. Double-click for a menu, or:

| Step | Command | What you get |
|---|---|---|
| 1. Is your host ready? | `venueos-handover preflight` | Pass or fail on CPU, memory, disk, Docker, outbound access |
| 2. What are the settings? | `venueos-handover env template --mode migrate` then `venueos-handover env check venueos-api.env` | A settings file with every line explained; about thirty mistakes caught before boot |
| 3. Will it work here? | `docker build -t venueos-api .` then `venueos-handover rehearse --move --image venueos-api` | The whole move rehearsed on this one machine, with throwaway servers it starts and removes: 27 checks |
| 4. Move the data | `venueos-handover db copy --from old.env --to venueos-api.env` | Copies the database and proves every table and every row arrived |
| 5. Did it work? | `venueos-handover verify --api URL --web URL` | Health, certificates, WebSocket, CORS, the alert path — pass or fail |

**Cut-over night:** stop the old API → step 4 → start the API on your side with the
settings file → point `api.venue-os.app` at you → step 5. The owner runs step 4 with you:
only the owner holds the old database's address. **Roll back** before operators sign in
again: start the old API and point the name back. The old database is never modified.

## The three rules

1. **Carry the secrets; never generate new ones.** Every value marked
   `<<COPY UNCHANGED…>>` in the settings file is copied exactly. A new
   `DEVICE_JWT_SECRET` unpairs every screen; a new `DEVICE_SECRET_KEY` makes stored data
   unreadable. `venueos-handover env compare OLD NEW` proves none changed.
2. **The app's database role must own the tables.** Otherwise it reads zero rows, with no
   error. Step 4 checks this for you.
3. **Screens find the servers by DNS name.** The domain stays `venue-os.app`;
   `api.venue-os.app` and `storage.venue-os.app` are pointed at your servers. Nobody
   visits a screen.

## What is already proven (run on 2026-12-09, not assumed)

- The API image boots from an empty database: 175 of 175 migrations, 15 of 15 checks.
- In rehearsal, a simulated paired screen **stays paired** across a move to a different
  database server: 27 of 27. Every row identical, audit log still append-only, no pairing
  code needed.
- The unmodified API runs against a self-hosted open-source storage server
  (`supabase/storage-api`) instead of Supabase.

## What we need you to tell us

- **Compute:** what runs your containers (Kubernetes, a VM with Docker, a platform)?
- **Database:** host, an empty database, the owner role, and your TLS CA certificate.
- **Files:** an S3-compatible bucket with versioning and a backup, plus room for two small
  containers in front of it (the storage server and its image resizer). The storage server
  keeps its index in a small PostgreSQL schema of its own.
- **Web:** stay on Vercel, or your own Node host?
- **GitHub:** the organisation that receives the repository, and its admins.
- **DNS:** the addresses for `api.venue-os.app` and `storage.venue-os.app`.
- **Secrets:** where they live. The owner enters them there directly — never by email or chat.
- **A window:** an evening outside school hours; a practice copy measures how long.
  Screens keep playing, but no new alert can be raised while the API is stopped.

## Still open — so nothing surprises you

**Ours, before the move:** `api.venue-os.app` goes live on today's servers first, so
screens already use the name; and one player release that trusts `storage.venue-os.app`.
**Yours:** your database's CA certificate is mounted into the API container (today's image
carries only the current provider's). **Not done yet:** no file has been copied and the
copy method is untested — only the API running on the new storage is proven. The web app
has no container image. The tool's Windows build has not been run on Windows. Details: §16
of the handover document.
