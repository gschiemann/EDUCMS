# VenueOS — moving to your infrastructure, on one page

VenueOS puts everyday signage and emergency alerts on the same screens. It is five
ordinary pieces, one tool that checks the move, and three rules. The full runbook is
`docs/INFRASTRUCTURE-HANDOVER.md`; this page is all most people need.

## What you are receiving

| Piece | What it is | Today | What we need from you |
|---|---|---|---|
| **API** | One Docker image (Node 22, NestJS). One replica. HTTPS + WebSockets. | Railway | Anywhere that runs a container |
| **Web app** | Next.js 16 dashboard and the page screens load | Vercel | Keep Vercel, or any Node 22 host (`next start`) |
| **Database** | PostgreSQL, 112 tables, a few hundred MB | Supabase Postgres 17 | PostgreSQL 17+, one empty database, **one role that owns it** |
| **Files** | Uploaded media, about 7 GB | Supabase Storage | Your disk or S3 bucket, with one open-source storage container in front |
| **Redis** | Live fan-out. Holds nothing that must survive. | Railway | Any Redis; it starts empty |
| **Screens** | Android app + browser player | In the field | Nothing. They follow DNS names we point at you |
| **GitHub** | Code, CI, and the releases screens update from | `gschiemann/EDUCMS` | Accept a repository **transfer** (keeps releases and history) |

## The tool: `venueos-handover.exe`

One file, no installer, no dependencies (Windows, macOS, Linux). It is a small Go program
built from the repository by `node tools/handover-kit/build.cjs`; the build reads the API's
own list of settings, so the tool cannot disagree with the code. It carries the documents,
never prints a secret, and only ever writes to the **new** database. Double-click for a
menu, or:

| Step | Command | What you get |
|---|---|---|
| 1. Is our host fit? | `venueos-handover preflight` | CPU, memory, disk, Docker, outbound access — pass or fail, with the fix |
| 2. What are the settings? | `venueos-handover env template --mode migrate` then `env check FILE` | A settings file with every line explained; about thirty mistakes caught before boot |
| 3. Will it work here? | `venueos-handover rehearse --move --image venueos-api` | The whole move on one machine against throwaway servers: 27 checks, then it cleans up |
| 4. Move the data | `venueos-handover db copy --from old.env --to new.env` | Copies the database and proves every table and every row arrived |
| 5. Did it work? | `venueos-handover verify --api URL --web URL` | Health, certificates, WebSocket, CORS, the alert path — pass or fail |

Cut-over night is: stop the old API → step 4 → change two settings (`DATABASE_URL`,
`DIRECT_URL`) → start the API on your side → step 5. Roll back by pointing the two settings
at the old database, which is never modified.

## The three rules

1. **Copy four secrets exactly; never generate new ones.** `DEVICE_JWT_SECRET`,
   `DEVICE_SECRET_KEY`, `JWT_SECRET`, `SESSION_SECRET`. A new value unpairs every screen or
   makes stored data unreadable. `venueos-handover env compare OLD NEW` proves none changed.
2. **The app's database role must own the tables.** Otherwise it reads zero rows, with no
   error. Step 4 checks this for you.
3. **Screens find us by name.** We keep `venue-os.app`. We point `api.venue-os.app` and
   `storage.venue-os.app` at your servers. Nobody visits a screen.

## What is already proven (run on 2026-12-09, not assumed)

- The API image boots from an empty database: 175 of 175 migrations, 15 of 15 checks.
- A paired screen **stays paired** across a move to a different database server: 27 of 27.
  Every row identical, audit log still tamper-proof, no pairing code needed.
- The unmodified API runs against file storage that is not Supabase.

## What we need you to tell us

- **Compute:** what runs your containers (Kubernetes, a VM with Docker, a platform)?
- **Database:** host, an empty database, the owner role, and your TLS CA certificate.
- **Files:** disk or S3 — and may we run one storage container in front of it?
- **Web:** stay on Vercel, or your own Node host?
- **GitHub:** the organisation that receives the repository, and its admins.
- **DNS:** the addresses for `api.venue-os.app` and `storage.venue-os.app`.
- **Secrets:** where they live. The owner enters them there directly — never by email or chat.
- **A window:** about an hour, on an evening. Screens keep playing throughout.

## Still open — so nothing surprises you

The files have not been moved yet (the method is proven; the copy needs your storage). The
screens need one routine app update that trusts `storage.venue-os.app` before the files
move. The web app has no container image (it runs on Vercel or plain Node). The Windows
build of the tool has not yet been run on Windows. Details: §16 of the handover document.
