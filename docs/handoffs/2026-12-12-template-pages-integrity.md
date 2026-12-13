# 2026-12-12 — A template's pages: delete, import, restore (three owner-reported bugs)

Branch `claude/template-pages-integrity`, cut from `origin/master` at `d0892f441`. No Prisma schema change, no migration (a version's pages go into the existing JSON column `TemplateVersion.meta`). The Save endpoints (`update`, `replaceZones`, `handleSave`) were not edited. The one shared helper touched is `snapshotVersion` (it now also records pages); `replaceZones` calls it, so a merge with the Save-endpoint branch may need a look there.

## Bug 1 — deleting a page the dialog called empty destroyed a saved widget

**Reproduced: yes.** Real PostgreSQL 16, on master: `deleteScene(…, 'delete', '0')` with Concert stored on Events resolved `{"ok": true}` and Concert was gone. In the browser (Chromium, master client): no "save first" message, and the DELETE carried no count.

**Cause, as found:** the reading in the report is right. `usePages.deletePage` counts `zonesOnPage(st.zones, …)` — the editor's copy, which includes an unsaved "move to Shared" — and `DELETE /templates/:id/scenes/:sceneId?zones=delete` deletes the zones the database has on the page. Nothing compared the two.

**Fix:**
- Server (`templates.controller.ts` `deleteScene`): new query `expectZones`. With `zones=delete` the delete goes ahead only when the stored count equals `expectZones`; otherwise `409 TEMPLATE_SCENE_DELETE_COUNT_MISMATCH` with `storedZoneCount` / `expectedZoneCount`, and nothing is written. A client that sends no count cannot delete a page that still holds widgets (an empty page still deletes). Inside the transaction the zone delete is also scoped to `sceneId` and its row count is re-checked, so a save that lands between the read and the write rolls the whole delete back. Move mode (no `zones=delete`) is unchanged — it loses nothing. Audit row unchanged.
- Client (`usePages.ts`, `use-api.ts` `useDeleteScene`): with unsaved changes the page is not deleted and the operator reads "Save your changes first, then delete the page. …" (no dialog, no request). Otherwise the dialog's count is sent as `expectZones`; on a 409 the editor keeps the page and the widgets and says how many saved widgets the page really holds.

**What the operator now sees:** in the reported sequence, the delete is refused before the dialog with the save-first message; Concert stays where it is saved. A failed move-save followed by a delete, a discard and a reopen still finds Concert on Events (real-database test).

## Bug 2 — export then import dropped Touch, the idle timeout and a button's direct page link

**Reproduced: yes.** Real PostgreSQL, on master: after export → import, `isTouchEnabled` was `false` (test expected `true`); `importReport` did not exist.

**Cause, as found:** the reading in the report is right, and one more: import called the flat `create()` (which writes no `isTouchEnabled`, `idleResetMs` or `touchAction`) and then created pages and re-pointed zones in separate, non-atomic writes. Export wrote a zone's own `touchAction` with the source board's page id, which means nothing on the importing board.

**Fix:**
- Export writes a zone's own "Go to page" by page NAME (like widget-config links and `sceneName`); a link to a page the board does not have is not carried; Back and other actions are kept.
- Import is now one nested create (template, pages, zones — all or nothing) planned by the same planner the duplicate uses (`template-copy.ts` `planTemplateCopy`), with the same validation as create (zone bounds, URL schemes, school-safe text) and the same brand fill. It persists `isTouchEnabled`, `idleResetMs` (clamped to update()'s 5 s–600 s window), every zone's `touchAction`, page membership, shared zones (null page) and `locked`. New page ids; every link type (zone tap, Button list rows, older row/Button actions, Directory entries, Floor map pins) points at them.
- Anything the file cannot resolve is reported, never silently dropped: the response carries `importReport { pages, zones, pageLinksRestored, unresolvedLinks: [{ widget, count }], widgetsOnUnknownPage }`, the audit row carries `pageLinksUnresolved`, and the import page (`/[schoolId]/templates/imports`, the reachable import route) shows a note naming the widgets to re-link. Old export files still import: their direct targets (old ids) are reported as unresolved. A zone naming a page the file does not define now goes on the start page (it used to become shared on every page) and is reported.

**Note (render-tree rule):** the gallery's `handleImportFile`/`handleImportClick` in `templates/page.tsx` are never called (as the import page's own comment says); the report UI went into `templates/imports/page.tsx`, which is what operators reach.

## Bug 3 — restoring a version after a page was deleted put its content on Home and revived broken links

**Reproduced: yes.** Real PostgreSQL, on master: after save → delete Events → restore, the template had only Home; Concert's `sceneId` was Home's id (on top of the Home button), and the button's `touchAction` and the list row's `goToPage` pointed at the deleted page id.

**Cause, as found:** the reading in the report is right: `restoreVersion` resolved membership against today's pages with a fallback to the default page (`resolveSnapshotSceneId`), copied actions and configs unchanged, and the snapshot carried no pages.

**Fix:**
- `snapshotVersion` records `meta.pages` (id, name, order, start page) in the same transaction as the version row. `snapshotMatchesLiveState` compares pages too (a changed page list earns a safety snapshot).
- `restoreVersion` plans first (`version-snapshot.ts` `planVersionRestore`), then writes in one transaction: pages the version does not have are removed; kept pages get their name, order and start flag back (through a temporary name so swapped names never trip the unique index); deleted pages are made again under NEW ids (an id is never reused); every zone goes on its own page and every link (tap and in-widget) points at the restored pages. Audit row adds `pagesRestored`, `pagesRecreated`, `pagesRemoved`.
- A version written before this change has no pages. If every page its widgets and links name still exists it restores as before. Otherwise the restore is refused BEFORE anything is written (no safety snapshot spent): `409 TEMPLATE_VERSION_PAGES_MISSING` with `impact { missingPages, widgetsOnMissingPages, linksToMissingPages }`. The builder shows that impact and offers **Restore as a copy**: new endpoint `POST /templates/:id/versions/:versionId/restore-copy` (same roles and gates as restore) makes a separate template — the template's current pages plus one "Recovered page N" per missing page, each widget on its own page, every link pointed at the copy's pages — and opens it. The original is not touched. Old snapshots never produce a zone pointing at a page id that does not exist.

## Tests — red on master, green on this branch

| Suite | Master | Branch |
|---|---|---|
| `apps/api/src/templates/template-pages-integrity.postgres.spec.ts` (real PostgreSQL 16, `TEMPLATE_COPY_TEST_DATABASE_URL`, local scratch cluster) | 7 failed, 2 passed of 9 | 10 passed of 10 (one case added after: swapped names + a page added after the version) |
| `apps/web/.../__tests__/delete-page-unsaved-move.test.tsx` (jest, real `usePages` + store) | 3 failed of 3 | 3 passed |
| `apps/web/tests/e2e/builder-pages-integrity.spec.ts` — Chromium | 4 failed of 4 | 4 passed |
| same — WebKit | not run on master | 4 passed |

Red output on master, abbreviated: delete — "Received promise resolved instead of rejected · Resolved to value: {"ok": true}"; import — "expect(row.isTouchEnabled).toBe(true) · Received: false"; restore — scenes `[['Home', true]]` instead of `[['Home', true], ['Events', false]]`, and the old-snapshot restore resolved with Concert on Home and both links on the deleted id; jest — "deleteScene expected 0 calls, received 1", "Expected {expectZones: 1, sceneId: 'events'} · Received 'events'"; browser — save-first message and impact dialog not found, `expectZones` null.

Existing tests updated to the new contracts (none skipped or loosened): `scene-delete-with-zones.spec.ts` (delete calls now state the count; 5 new cases: refused counts, no count, in-transaction rollback, move mode), `m0-6-restore-preserves-scenes.spec.ts` (the two cases that asserted the old fallback-to-default — the bug itself — now assert the refusal and nothing written; one new case brings a recorded page back under a new id; the "version equals live state" fixture records pages as `snapshotVersion` now does), `c3-version-history.spec.ts` (mock gains `templateScene.findMany`), `scene-links-copy.spec.ts` (import assertions read the nested create).

## Checks

- `pnpm --filter @cms/api-types build && pnpm --filter @cms/scoreboard-cts build` — OK. (`@cms/signage-design` also had to be built for API jest to resolve it.)
- `pnpm --filter api build` — exit 0.
- API jest `src/templates --maxWorkers=2` — 45 suites passed, 1 skipped (the real-database spec without its env var); 469 passed, 10 skipped of 479.
- Real-database spec with `TEMPLATE_COPY_TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:54329/venueos_review` — 10 / 10.
- `NODE_OPTIONS=--max-old-space-size=4096 npx tsc --noEmit -p apps/web` — exit 0.
- Web jest `src/components/template-builder` — 108 suites, 1017 tests passed.
- Browser specs against one dev server (`next dev -p 3111`), `builder-pages-integrity.spec.ts` + the existing `builder-pages-strip.spec.ts`: Chromium 7 / 7, WebKit 7 / 7. Chromium ran through a throwaway, uncommitted config that only set `executablePath: /opt/pw-browsers/chromium` (the repo pins Playwright 1.59.1, whose own Chromium build is not in the container). WebKit 26.4 (Playwright 1.59.1's) was installed in the container with `npx playwright install webkit` + `install-deps webkit` and run with the committed `playwright.sandbox.config.ts`.
- `node apps/web/tools/check-i18n-parity.cjs` — OK, 8979 keys in en / es / zh (new keys: `builderPages.deleteSaveFirst`, `deleteCountChanged`, `restoreMissingTitle`, `restoreMissingBody`, `restoreAsCopy`, `restoreCopyFailed`; `templateImport.reviewTitle`, `unresolved`, `unknownPage`).
- `node apps/api/tools/check-tenant-isolation.cjs` — 0 unscoped accesses, 0 grandfathered. Every new tenant-owned query keeps `tenantId` in its `where`; page writes are scoped by `templateId` after the template's ownership check.
- `node apps/api/tools/check-env-declared.cjs` — 0 errors (no variable read).
- `pnpm --filter web build` then `node apps/web/tools/check-bundle-budget.cjs` — "Bundle budget: 2181 chunks, total 20.31 MB, largest 0.84 MB (0s6a4szqa7sc5.js), largest gzipped 206 KB (0s6a4szqa7sc5.js). OK: bundle sizes within the ratcheted ceiling."
- ESLint on the touched web files: 0 `jsx-a11y` errors (the CI-gated rule). New API code is Prettier-formatted.

## Unverified

- The production database was not touched or tested; nothing here ran against a non-local database.
- No physical kiosk: what a screen does with a restored or imported board was not checked on glass (the player reads the same `sceneId` / `touchAction` / config links it always has).
- Behaviour choices the Lead may want to review: (1) deleting a page is blocked by ANY unsaved change, not only a page move — the simplest rule that keeps the confirmed count equal to the saved one without touching `handleSave`; committing the move and the delete together would need `handleSave`. (2) Restore with recorded pages removes pages added after the version (the pre-restore safety snapshot, which now records pages, keeps that reversible). (3) An imported zone naming an unknown page goes on the start page instead of every page.
