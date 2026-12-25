# Backing up and moving the uploaded files

The database holds addresses; the files themselves are in storage. The database backup does
not include them. `scripts/storage-copy.mjs` backs them up, restores them, copies them to
another storage server and proves the result. It needs Node 22 and nothing else.

**Nothing here runs by itself.** A backup exists only when somebody has taken one.

## What is covered

| Bucket | Holds | Taken by default |
|---|---|---|
| `assets` | images, videos and documents customers uploaded | yes |
| `branding-logos` | brand logos | yes |
| `floor-plans` | building floor plans (private) | yes |
| `customer-invoices` | invoice PDFs (private) | yes |
| `apks` | player app files | yes |
| `import-staging`, `device-logs-private`, `bug-screenshots-private`, `bug-screenshots` | temporary and diagnostic files | no (`--all-buckets`, or `--bucket NAME`) |

Not covered: the database, secrets, code, and storage settings other than each bucket's
public/private switch, size limit and allowed types.

## Before the first run

Make a file, **outside the repository**, with the two values for the storage server:

```
SUPABASE_URL=https://...
SUPABASE_SERVICE_ROLE_KEY=...
```

It must be the service role key. Other lines are ignored. Delete the file, or keep it in a
password manager, when you are done.

The backup folder holds customers' files, including private ones. Keep it on an encrypted
disk and **never commit it** (the tool refuses a folder inside this repository). On a Mac:

```
hdiutil create -size 50g -type SPARSE -fs APFS -encryption AES-256 -volname venueos-files ~/venueos-files
hdiutil attach ~/venueos-files.sparseimage
```

## Take a backup now

```
node scripts/storage-copy.mjs inventory --from ~/prod-storage.env
node scripts/storage-copy.mjs copy   --from ~/prod-storage.env --to-dir /Volumes/venueos-files/2027-01-04
node scripts/storage-copy.mjs copy   --from ~/prod-storage.env --to-dir /Volumes/venueos-files/2027-01-04 --apply
node scripts/storage-copy.mjs verify --from ~/prod-storage.env --to-dir /Volumes/venueos-files/2027-01-04 --deep
```

- Without `--apply`, `copy` only says what it would do.
- Stopped or partly failed: run the same command again. It skips what is proven identical.
- Use a **new dated folder** for each backup. In an old folder, a file that has since changed
  on the server is left alone and reported unless you add `--replace-different`.
- Files are stored under scrambled names. The real names are in `manifest.jsonl`; without it
  and `buckets.json` the folder cannot be restored, so keep the folder whole.
- `verify` without `--deep` compares names and sizes only. `--deep` reads every file again,
  which counts as download traffic on the provider's bill.

**How often:** weekly, and before any move, clean-up or bulk delete. Anything uploaded after
the last backup is not in it.

## Restore

```
node scripts/storage-copy.mjs copy   --from-dir /Volumes/venueos-files/2027-01-04 --to ~/target.env
node scripts/storage-copy.mjs copy   --from-dir /Volumes/venueos-files/2027-01-04 --to ~/target.env --apply
node scripts/storage-copy.mjs verify --from ~/target.env --to-dir /Volumes/venueos-files/2027-01-04 --deep
```

In that last command the server is read and compared with the folder, so "EXTRA in the copy"
means the backup has a file the server lacks. Files that had already been deleted from the
server when the backup was last refreshed are not restored unless you add
`--include-removed`.

The database stores full addresses. Files restored to a **different** host also need
`venueos-handover db rehost` (`docs/INFRASTRUCTURE-HANDOVER.md`).

## Copy to ARC's storage and prove it

ARC's side must run the open-source `supabase/storage-api` (the same REST dialect), v1.77.1
or newer (`docs/INFRASTRUCTURE-HANDOVER.md` says why). Its upload limit must be at least as large as the largest file; the `assets` bucket asks for 2 GiB.

```
node scripts/storage-copy.mjs copy   --from ~/prod-storage.env --to ~/arc-storage.env
node scripts/storage-copy.mjs copy   --from ~/prod-storage.env --to ~/arc-storage.env --apply
node scripts/storage-copy.mjs verify --from ~/prod-storage.env --to ~/arc-storage.env --deep
```

Copy once days ahead. In the switch window, with uploads stopped, run `copy --apply` again
(it moves only what is new; add `--replace-different` if it reports files that changed, such
as a replaced logo), then `verify --deep`. Do not switch until it says **Same**. The private
key for ARC goes over `https`; `--allow-http` is for a private network only. Whole buckets
are copied, including files no record points to any more.

## Exit codes

`0` done and matching. `1` something failed or differs (every item is listed). `2` refused
before anything was touched (bad arguments, same server on both sides, unsafe path).

The source is only read. Nothing on a target or in a backup folder is deleted.

## What has not been proven

The tool has been tested only against a fake server written for its tests
(`scripts/__tests__/storage-copy.test.cjs`). It has **not** been run against Supabase or a
self-hosted storage server. Before relying on it, take one real backup and restore one
bucket into a throwaway storage server. In particular:

- that listing, headers and upload answers match what the tests assume;
- names with non-English letters, `#` or `%`: the real server may refuse them on upload, and
  folder names containing `%` or `_` may list oddly. Either shows up as a listed failure;
- very large files: each is uploaded in **one request** (no resumable upload). A server or
  proxy with a smaller limit answers 413 and the file is reported as failed;
- objects whose names contain `.`, `..` or `//` parts are reported and not copied;
- how long a full run takes.

Files added or deleted while a listing is in progress can be missed by that run; the next
`verify` shows it.
