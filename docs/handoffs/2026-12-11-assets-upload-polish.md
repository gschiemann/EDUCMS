# 2026-12-11 — Assets page: upload previews, uploads window, folder order, shape filter

Branch `claude/assets-upload-polish` (cut from `origin/master` c6a33078b). Author: Claude Opus 5.5, Claude Code (agent session). Not merged, and no PR is open. The Lead reviews and merges.

## Reachability (module graph, not grep)

Route `apps/web/src/app/[schoolId]/assets/page.tsx` (the page itself) imports `AssetThumbImage`, `useUploadAutoDismiss` and `lib/asset-library-view` directly. The tests mount the real page (`__tests__/media-library-upload-polish.test.tsx`). The uploads window edited here is the page's inline `data-testid="upload-queue"`. The app-wide tray `components/assets/UploadActivity.tsx` (mounted in `providers.tsx`) already hides once nothing is active, so it was left unchanged.

## 1. Missing preview after a multi-file upload: root cause

There are two parts, and both are needed.

1. **Server window.** `POST /assets/complete-upload` (`apps/api/src/assets/assets.controller.ts`, `completeUpload`) runs `asset.create` with `fileUrl` set to the original storage path. Then, for an image the optimizer re-encodes (`adoptsReencode`), it uploads the optimized copy to a new path, runs `storage.delete(original)`, and only then runs `asset.update({ fileUrl: newUrl })`. Uploads run 3 at a time (`upload-job-store` queue). Each completion calls `invalidateAssetLibrary`, so a list fetched while a sibling sits between create and update carries that sibling's original URL. That URL 404s a moment later.
2. **Client sticky hide.** The tile `<img onError={e => e.currentTarget.style.display = 'none'}>` hid the DOM node imperatively. React never resets that inline style. The refetch after the sibling's own completion delivered the correct URL, but the node stayed hidden until a remount (navigate away and back, or refresh). This matches the owner's report: 1 of about 10 is blank, and clicking away fixes it.

**Evidence.** A page-level test was written first and failed on the old code with `expect(img.style.display).not.toBe('none')`, received `"none"`. The test: the tile gets the original URL, then an `error` event, then a rerender with the optimized URL.

**Fix.** `components/assets/AssetThumbImage.tsx` (grid and list views):
- Its failure state is keyed on `src`, so a new URL gets a fresh attempt.
- A failed load is retried with bounded backoff (1 s, 3 s, 8 s) by remounting the `<img>`. This uses timers only, with no polling.
- After the last retry fails, it shows the type icon, never an empty box.

No API change for this. The final refetch after each completion already carries the final URL.

*Possible follow-up (not done):* create the Asset row only after the optimized re-upload, so the list never sees a pre-optimization URL. This was left out because it touches the claim/idempotency lookups in the upload path.

## 2. The uploads window tidies itself away

`hooks/use-upload-auto-dismiss.ts`: once every row is `success` or `pending-review`, those rows are cleared after 4 s. This is a single timer, cancelled by any change (a new file or a retry). Any failed row keeps the window open. A close button (`Close uploads`, X) shows whenever nothing is still active. "Clear done" and "Clear files" are unchanged.

## 3. Folders: most recently opened or touched first

There was no folder sort or manual reorder before this. Folders came alphabetical from `GET /assets/folders`; the only "sort" on the page is the file sort. Added:
- A `Folder order` select: **Recently used** (the default), Name A–Z, Name Z–A, Newest created.
- "Touched" is the later of two values:
  - the server's `AssetFolder.updatedAt`. A rename already bumps it, and the API now bumps it when content is uploaded into the folder (complete-upload, legacy upload, add URL) or moved into it (`PUT /assets/:id/move`). This is `touchFolder`: tenant-scoped `updateMany` on an existing column, best-effort.
  - this user's last open, or last upload or move into the folder. It is stored in `localStorage` under the key `venueos.assets.folderActivity.<tenant>.<user>`, wrapped in try/catch and capped at 200 entries.
- **No schema change and no migration.** `AssetFolder` is not a manifest-fed model, so the bump does not touch the manifest cache.

## 4. Filters

The type filter already existed (`MediaTypeTabs`: All, Images, Videos, Audio, URLs, Documents/PDF). Added a **Shape** select (Any shape, Landscape, Portrait, Square):
- It reads the server-measured `processingMeta.processedDimensions ?? originalDimensions`. Square means within 2 % of 1:1.
- An unmeasured file matches no shape.
- It combines with the type tabs, the search and the folder, and with select-all-N.
- It widens the window to a full scan, as the type filter does, and the empty state's "Clear filters" resets it.

All new strings ship in en, es and zh, under `assetsLibV2.*`.

## Gates

| Gate | Result |
|---|---|
| `npx tsc --noEmit -p apps/web` | pass |
| web jest (assets page suites, components/assets, upload, WizardMediaUpload), 19 suites / 312 tests, incl. new 16 | pass |
| `node apps/web/tools/check-i18n-parity.cjs` | pass |
| `node scripts/check-rulebook.cjs` | pass |
| `check-tenant-isolation.cjs` | pass (0 unscoped) |
| mobile-perf guard, request-budget | pass |
| API `tsc -p apps/api/tsconfig.build.json` | pass |
| API jest `src/assets` | 24/25 suites pass. `assets-accept-containers` fails the same 12 tests on unmodified `origin/master` (local ffmpeg transcode, `ffmpeg-failed`), so it is pre-existing and environmental |
| new `assets-folder-touch.controller.spec.ts` (4) | pass |

`tsc -p apps/api` (with specs) shows about 467 errors that were already there, none in the touched files.

## Unverified

- Not tried in a browser or WebKit, and not on a real Supabase render/image URL. The retry relies on the browser re-requesting a failed image when a fresh `<img>` is created.
- Not deployed.
