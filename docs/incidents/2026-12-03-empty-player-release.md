# The empty player release: the Player download answered 503 for about three hours (2026-12-03)

**Date:** 2026-12-03

## What happened

`player-v1.1.68` was tagged on the merged release commit at about 01:01 UTC. The Android Player APK run built and signed both APKs and its publish job reported success at 01:11, but the GitHub Release it created carried no files. From then on `/api/v1/player/apk/latest` (the dashboard's "Download the Player app" link and the `/download/player` hotlink) answered `503 "No player APK is published yet"`, `/api/v1/player/apk/v/10168` answered 404, and every update check answered "up to date". Screens kept playing; no screen was offered a file that did not exist. It was found at 04:04 UTC by the post-release check in the release recipe (does `/apk/latest` redirect to the new version code?).

## Root cause

The build job passed the two APK file names to the publish job as job outputs. GitHub dropped both outputs as possibly secret-bearing (`Skip output 'player_apk_name' since it may contain secret`), so the publish job's paths collapsed to the directories `dist/player/` and `dist/manager/`. Its file check used `[ -s ]`, which is true for a non-empty directory; the release action matched no file (`Pattern 'dist/player/' does not match any files`), warned, and published the release anyway. The API's resolver took the newest `player-v*` release as "latest" without checking that it carried a Player APK, so an empty release replaced a working one.

## Why our system let it reach a customer

- The publish path runs only on a release tag. The last release before this one, `player-v1.1.29` (2026-10-12), predates the 2026-11-08 rename of the APK files, so nothing exercised the publish job with the new names for seven weeks.
- Three checks that could each have stopped it did not: the artifact check tested `-s` instead of `-f`; the release action only warns on an unmatched pattern; and nothing read the release back after publishing.
- The resolver trusted "newest" over "usable": one empty release removed the download for everyone, and it would have done the same for a few minutes after every release while the files upload.
- Nothing watches `/api/v1/player/apk/latest`, so a 503 there was invisible until someone looked.

## What pins it

- `scripts/__tests__/android-apk-publish.test.cjs`
- `apps/api/src/player-ota/latest-release-has-apk.spec.ts`

## What worked

- The release recipe's post-release check (does `/apk/latest` serve the new version code?) found it.
- The fleet failed safe: with no usable "latest", update checks answered "up to date" and no screen was sent after a missing file.
- The build artifacts were kept (30 days), so the signed APKs could be attached to the release without a rebuild, and their signing certificate matched `player-v1.1.29`'s, so screens update in place.

## The rule it produced

`apps/player/CLAUDE.md` → Rule 13, "The release must carry its files".

## Evidence

- Android Player APK run 47008002042 (tag `player-v1.1.68`): the build job's warnings `Skip output 'player_apk_name' since it may contain secret` and `Skip output 'manager_apk_name' since it may contain secret`; the publish job's `Pattern 'dist/player/' does not match any files` followed by `Release ready`.
- `GET /api/v1/player/apk/latest` → 503 and `GET /api/v1/player/apk/v/10168` → 404 at 04:04 UTC; `GET /api/v1/player/apk/v/10129` → 200.
- The fix's negative controls: the new gate test fails 4/4 against the old workflow, and the new spec fails 3/7 against the old resolver.
