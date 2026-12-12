# 2026-12-12 — Duplicating an interactive template lost its pages and navigation

Owner-reported bug: duplicating a touch-kiosk (multi-page) template could silently lose pages and page-to-page navigation.
Branch `claude/template-duplicate-pages`, not pushed. Author: Claude Opus 5.5 (Claude Code, agent worktree).

## Root cause

Three copy paths, two server-side and one in the builder:

1. **`POST /templates/:id/duplicate`** (the Templates list "Duplicate", bulk duplicate, "Adapt for LED", and "Use this template" on the Touch Kiosks tab) read the source with `include: { zones }` only and wrote `template.create({ zones: { create } })`. So the copy got:
   - **no `TemplateScene` rows** (no pages);
   - **no `sceneId` on any zone**, so every widget of every page became a shared widget, stacked on one page;
   - **no `touchAction`** (a zone's own "Go to page", and every other tap action) and **no `locked`**;
   - every page link inside a widget (Button list rows, Directory search entries, Floor map pins) **cleared on purpose** (`remapSceneLinksInConfig(cfg, NO_PAGES)`), because the copy had no pages to point at;
   - a zone whose stored `defaultConfig` did not parse was **written empty** (`applyBrandToZoneConfig` returns `{}` on a parse error).
   Nothing reported any of it: the copy opened as if it were whole.
2. **`POST /templates/from-preset/:presetId`, the database branch** (a system template stored in the DB): the same zone-only copy, and it also dropped `isTouchEnabled` / `idleResetMs`.
3. **Builder "Save as copy" / "Save to my templates"** (`BuilderShell.handleSaveAs`): it did copy pages, but every page failure was swallowed ("pages are best-effort"): a page that could not be made was skipped, its widgets became shared, links to it were cleared, and the copy was opened as if it were whole. Also, `isTouchEnabled` / `idleResetMs` rode only on the background PUT, which ran only when the board had a background, so a kiosk with no background came out as passive signage.

The export/import path already carried pages by name (2026-09-15, 2026-12-11) and was not changed.

## Fix

- New `apps/api/src/templates/template-copy.ts`: `planTemplateCopy` builds the whole copy in memory before any write: new page ids (and the template id) chosen up front, every zone placed on the copy of its page, `touchAction` "Go to page" remapped (`remapTouchAction`: Back and non-page actions kept; a link to a page the source no longer has is cleared, since it already went nowhere), in-widget links remapped through the existing `remapSceneLinksInConfig` with the real page map, `locked` carried. A zone whose config cannot be read makes the plan throw `422 TEMPLATE_DUPLICATE_INCOMPLETE` naming the widgets, before anything is written.
- `TemplatesController.writeTemplateCopy`: one nested `template.create` (template + `scenes.create[].zones.create` + shared `zones.create`), so the copy is atomic. `assertCopyComplete` checks the returned page/zone counts; a short copy is deleted (`deleteMany` where `{ id, tenantId }`) and the request fails. `duplicate` and the DB branch of `createFromPreset` both use it; both reads now `include: { scenes }` and keep their existing tenant scope (`OR: [{ tenantId }, { isSystem: true }]` / `isSystem: true`). The audit row now records `pagesCopied`, `zonesCopied`, `pageLinksRemapped`, `pageLinksCleared`. The response is still the raw Prisma row, now also carrying `scenes`.
- Builder: page copying moved to `copyPagesToTemplate` in `apps/web/src/components/template-builder/pages.ts`; it returns the pages it could not copy (a failed or id-less create; a start page that could not be marked when it is not first in order). `handleSaveAs` now deletes the half copy and fails the save with `builderPages.copyMissingPages` (or `copyMissingPagesKept` naming the copy if the delete also fails) — en + es + zh. The touch-settings PUT runs for any touch/multi-page board, not only one with a background.
- No schema change, no migration.

## Tests

- `apps/api/src/templates/template-duplicate-pages.spec.ts` (new, 8 tests). Against the old controller 4 failed (pages lost, unreadable config silently emptied, short copy not caught, from-preset DB kiosk lost pages); all 8 pass with the fix.
- `apps/web/src/components/template-builder/__tests__/save-as-copy-pages.test.tsx`: 3 new tests (touch mode kept without a background; a page failure fails loudly, deletes the half copy, writes no zones, does not navigate; the message names the copy when the delete fails too). Against the old `BuilderShell.tsx` the 3 new tests failed; all 6 pass now.
- `pages.test.ts`: 4 new unit tests for `copyPagesToTemplate`.
- Runs: API `jest --maxWorkers=2 src/templates src/tenant-isolation` 52 suites / 1237 tests pass; web `jest --maxWorkers=2 src/components/template-builder` 96 suites / 921 tests pass. API `tsc -p tsconfig.build.json` clean; web `tsc --noEmit` clean; `check-tenant-isolation.cjs` OK; `check-i18n-parity.cjs` OK. ESLint problem count on the touched web files is unchanged from master (pre-existing).
- `scene-links-copy.spec.ts`: only its header comment changed (it described the old "copy gets no pages" behaviour); its duplicate test still passes unchanged.
- Local real-database check: a throwaway spec ran `duplicate()` against a local Postgres 16 (`prisma db push` into a scratch database, then dropped) and confirmed the nested create writes pages before their zones, every zone lands on the copied page, and `touchAction` / in-widget links point at the copy's page ids. The spec was not committed.

## Unverified

- Not run in CI, not deployed, not tried on glass or in a browser (WebKit included). Not pushed.
- Not checked against Supabase/Supavisor; only local Postgres 16.
- `vertical` and `schoolLevel` are still not copied by Duplicate (unchanged behaviour; not part of this bug — worth an owner decision).
- In-memory presets (`SYSTEM_TEMPLATE_PRESETS`, `FITNESS_TEMPLATE_PRESETS`) carry no pages or tap actions today, so that branch of `from-preset` was left as it was.
- EXTERNAL_HTML board data lives in the zone's `defaultConfig`, which is copied whole (pinned by the new spec); no separate board storage was found to copy.
