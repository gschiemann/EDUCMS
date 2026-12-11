# 2026-12-11 — Zip upload into the Media Library (branch `claude/zip-upload`)

Model: Claude Opus 5.5 (claude-opus-5-5), Claude Code agent. Owner approved the feature.

## What shipped

An operator can pick or drop a `.zip` into the asset library. The browser unpacks it, and each entry goes
through the same `useLibraryUploads().start()` path as a picked file: the same type check, the same size
caps and the same direct upload. The zip itself never reaches the uploader. The server allow-list
(`packages/api-types/src/upload-formats.ts`) is **unchanged** and still refuses zips.

- `apps/web/src/lib/zip-import.ts` holds the logic: `classifyZipEntry`, `expandZip`, `ensureZipFolders`,
  `importUploadBatch`. It loads jszip by dynamic `import('jszip')` only when a batch contains a zip.
- `apps/web/src/hooks/use-zip-import.ts` (`useZipAwareUploads`) wraps `start` and shows one toast:
  "Added N files · skipped M", with up to 6 skipped names and their reasons (en/es/zh under
  `assetsLib.zipImport`). It makes one-shot requests only (`GET`/`POST /assets/folders`) and never polls.
- The assets page hook-in is limited to `handleFiles`, where the picker, the drop and the phone flow all end,
  plus the picker accept string (`LIBRARY_ZIP_ACCEPT`, through a new optional `accept` argument on
  `useFilePicker`).
- **Deviation from the brief:** `.zip` was **not** added to `LIBRARY_ACCEPT` itself. That constant also feeds
  the playlist wizard and the classic playlists picker, and neither one unpacks zips, so a zip picked there
  would only fail. Only the library page uses `LIBRARY_ZIP_ACCEPT`.

## Limits chosen

| Limit | Value | Measured how |
|---|---|---|
| Archive size | 500 MB | `file.size`, checked before JSZip reads it |
| Files per zip | 200 | Accepted entries; any beyond that are skipped as `too-many` |
| Total inflated | 2 GB | Bytes actually produced, counted per chunk from JSZip `internalStream` |
| Per entry | `refuseBeforeUploadAboveBytes` (the cap `start()` uses: 500 MB non-video, server/2 GB video) | Same per-chunk count |

When a cap is passed, the inflater is paused at once. Overshoot is at most one inflater chunk, which is dropped.
JSZip itself checks the declared size only at the end of an entry, which is why the caps are counted on real
output (see the `MAX_MEDIA_BYTES` note in `pptx-parser.ts`).

Entries that are ignored silently and only counted: `__MACOSX/`, dotfiles, `Thumbs.db`, `desktop.ini`.
Entries that are skipped and listed with a reason: `..` / absolute / drive paths (`unsafeOriginalName` is
checked), nested zips, unsupported types (SVG included), empty files, entries over a cap, and files whose
folder could not be created.

Folders: each subfolder becomes an asset folder under the folder the operator is in, parents first. A
same-named folder under the same parent is reused (trimmed, case-insensitive). When a folder cannot be created,
its files are skipped rather than put in the parent folder.

## Gates (run after merging origin/master)

- web `tsc --noEmit`: PASS
- jest (zip-import, use-zip-import, the assets page suites, upload-accept, WizardMediaUpload; `--maxWorkers=2`): PASS, 198 tests
- The two bomb tests were checked against a naive whole-entry read and fail there, so they do detect the bomb.
- i18n parity: PASS. mobile-perf-guard: PASS. check-rulebook: PASS.
- ESLint on the touched files: no new errors compared with master (the page and `use-file-picker.ts` already had errors on master).
- Bundle budget: **UNVERIFIED**. `next build` was OOM-killed on this shared box.

## Unverified

- Bundle budget, which needs a build.
- WebKit/Safari and a real phone, including memory on a large zip in iOS Safari.
- Live behaviour of folder creation against the API (it is covered only by mocked tests).

## Merge note

The merge with origin/master conflicted with `claude/assets-upload-polish` (`useUploadAutoDismiss`,
`noteFolderActivity`). Both sides were kept: `handleFiles` calls `noteFolderActivity(destination)` and then
`startUploadsOrZips`.
