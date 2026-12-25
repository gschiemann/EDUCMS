# VenueOS — handover on one page

**What it is.** Digital signage and emergency alerts for schools and venues. Staff use a
web dashboard; screens on the wall show their content and, when someone triggers it, a
safety alert.

## The parts

| Part | Built with | Runs on today | To run it you need |
|---|---|---|---|
| **API** | TypeScript · NestJS 11 · Node 22 · Prisma · Docker image | Railway | A container host |
| **Renderer** | TypeScript · Node 22 · headless Chromium · Docker image | Railway | A private container |
| **Web app** | TypeScript · Next.js 16 · React 19 · dashboard + screen page | Vercel | Vercel, a container host, or any Node 22 host |
| **Screen app** | Kotlin · Android · the APK is built by GitHub Actions | On the screens | Nothing — screens follow DNS |
| **Database** | PostgreSQL 17 · 112 tables · migrations run at API start | Supabase | PostgreSQL 17 or newer |
| **File storage** | Supabase Storage (open source) · a few GB of media | Supabase | S3 bucket + 2 small containers |
| **Redis** | Live messages to screens · nothing to keep | Railway | Any Redis |
| **Code** | One repository · pnpm + Turborepo · GitHub Actions CI | GitHub | Transfer to your organisation |

## The move, in four steps

A single program, `venueos-handover.exe`, checks each step and says pass or fail. No
installer. It never shows a secret and never changes the old database.

1. **Tell us** the items under "What we need from you".
2. **Rehearse.** `venueos-handover rehearse --move --image venueos-api` runs the whole move
   on one machine with throwaway servers, then removes them.
3. **Move night.** Stop the old API. `venueos-handover db copy --from old.env --to venueos-api.env`
   copies the database and proves every row arrived. Start the API on your servers. We
   point `api.venue-os.app` at you.
4. **Check.** `venueos-handover verify --api URL --web URL`. If anything fails, we start the
   old API and point the name back.

The uploaded files move in a second, separate step.

## Two rules

1. **Copy the secrets; never create new ones.** The settings file marks which. A new one
   unpairs every screen.
2. **The app's database user must own its tables.** Otherwise it reads nothing, with no
   error. The tool checks this.

## What we need from you

- **Compute** — what runs your containers?
- **Database** — PostgreSQL 17+: host, an empty database, a user that owns it, your TLS CA certificate.
- **Files** — an S3 bucket with versioning, and room for two small containers.
- **Web** — keep Vercel, or your own Node host?
- **GitHub** — the organisation that receives `gschiemann/EDUCMS`.
- **DNS** — where `api.venue-os.app` and `storage.venue-os.app` should point.
- **Secrets** — where they are stored. The owner enters them there directly.
- **A date** — one evening outside school hours.

## Good to know

- **Nobody visits a screen.** Screens keep working because the names stay the same and the
  secrets are copied. Rehearsed with a simulated screen: 27 of 27 checks passed.
- **Not done yet:** no files have been copied (a copy tool exists, not yet run against a real
  server); the screens need one app update before the files move; the web app's Docker image
  has not served a real screen; the tool's Windows build has not been run on Windows.
- **GitHub first?** That is fine, and screens do not notice. The steps are in
  `docs/GITHUB-TRANSFER.md`.
- **Everything else** is in `docs/INFRASTRUCTURE-HANDOVER.md` (also inside the tool:
  `venueos-handover docs`).
