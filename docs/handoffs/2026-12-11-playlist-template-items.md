# Templates mixed into playlists as slides — 2026-12-11

Branch `claude/playlist-template-items`. It was cut from `claude/playlist-create-polish`, then origin/master was merged in (polish landed as #434), so the base is origin/master. Committed with hooks and **not pushed**: the coordinator pushes and opens the PR. Model: Claude Opus 5.5 (Claude Code, agent worktree).

## Situation

The owner asked: "templates should be able to be mixed in — a template mixed in with images and videos. Basically anything I want to do, I should be able to do there." Before this change, a playlist was either all files or one whole template. A template could not sit between images and videos, so the owner could not reorder it, time it or remove it alongside them.

## What changed

**Data**
- `PlaylistItem.templateId` was added. It is nullable, references `Template`, has `ON DELETE CASCADE` and an index.
- `PlaylistItem.assetId` is now nullable. Its FK is unchanged and stays `ON DELETE RESTRICT`.
- A database CHECK, `playlist_items_asset_or_template_check`, requires an asset or a template on every row.
- The migration is `packages/database/prisma/migrations/20261211130000_playlist_item_template/migration.sql`. It is additive and idempotent: `lock_timeout`, `IF NOT EXISTS`, `pg_constraint` guards, and a CHECK added `NOT VALID` and then `VALIDATE`d.

**API (`PUT /playlists/:id/items`)**
- Each row carries exactly one of `assetId` or `templateId`. Zod in `packages/api-types` enforces this.
- Every templateId is checked on every write. It must belong to the caller's tenant or be a system preset; anything else returns 404 `PLAYLIST_TEMPLATE_NOT_FOUND` and nothing is written.
- A protected (emergency) playlist refuses slides with 400 `PLAYLIST_TEMPLATE_ITEM_PROTECTED`.
- The audit row now records `templateIds`.
- List, get, create and reorder include the template's renderable fields.

**Manifest (`screens.controller.ts`, normal branch only)**
- A template slide is emitted with:
  - `kind: 'template'`, `url: ''`, `mime_type: 'application/x-venueos-template'`
  - no hash or size
  - `template_rev`, a sha1 of the payload
  - `template`, which uses the same serializer as the playlist-level template path. That serializer was moved verbatim into `screens/manifest-template.ts`, with the same key order, and a test proves the playlist-level payload is unchanged.
- Template, TemplateZone and TemplateScene are already in `MANIFEST_FED_MODELS`, so a template edit busts the manifest cache. A test proves this: the old ETag gets a 304 before the edit, and after the edit there is a new `template_rev` and a new ETag.
- Typed student names are redacted in slide templates, the same as in template playlists.

**Player (`apps/web/src/app/player/`)**
- New `TemplateSlide.tsx` renders the background, a scaled canvas and the zones of the template's start page through `LazyPlayerZoneWidget`.
- New `templateSlideRules.ts` holds the pure rules.
- `TemplateScaler` was moved verbatim into its own file.
- A slide is mounted like an image: while active or next, with the same transition classes. `markItemSucceeded` fires on the active edge.
- `contentSig` includes `template_rev`, so a template edit re-applies the playlist.
- An empty URL is never large media, so a slide is ready at once and never waits on the cache.

**Dashboard**
- New `components/playlists/TemplateSlideParts.tsx`, shared by both editors. It provides:
  - the picker, with search and poster thumbnails from `PlaylistPreviewThumb`
  - the preview
  - the wizard row
  - `playlistItemPayload`
- In the Content tab (`ClassicPlaylistsPage`), a slide row offers the same drag, seconds, transition and trash as an image, plus a "Template" pill and an Edit template button. Add template appears in the header and in the empty state. It is hidden on protected playlists.
- In the wizard (`PlaylistCreateWizard`), Add template sits above the media picker. Slide rows sit in the Selected media drawer and save `templateId`.
- New strings are in en, es and zh.

## Decisions

- **Touch inside a mixed playlist.** A slide of a touch template makes the playlist interactive.
  - In free-run, a press holds the rotation until the template's `idleResetMs` (default 60 s) passes with no touch. Then the playlist advances at once.
  - Under sync, a press never holds: the heartbeat that applies the hold is stood down while sync drives, so the group stays in lockstep.
  - A slide shows only its START page (the default scene, else the first). Goto-scene and zone tap actions are not dispatched. Widgets that take taps themselves, such as a web page, still get the pointer.
  - Template playlists keep their full touch behaviour, unchanged.
- **Sync.** A slide's timeline slot is its `duration_ms`. The conductor uses `durationMs`, so what is on screen stays a function of (manifest, syncedNow). The manifest gained no volatile field: the ETag is deterministic, and a test covers this.
- **Emergency is untouched.** No emergency file was edited.
  - The emergency manifest still filters `asset.status = PUBLISHED`. Staged boards and emergency-assets skip items with no `asset.fileUrl`.
  - Result: a slide never appears in an alert, and emergency logic still runs first in `applyManifest`.
  - The existing emergency suites pass unchanged: 152 API suites and the player emergency tests (see Validation).
- **Older consumers.** An old APK's `ContentItem.of` ignores an item with no sha. An old web bundle shows an `<img src="">` that fails, and its skip path moves on. The precache ignores an empty URL.
- **Fleet copies** (`playlist-distribution.service.ts`) copy slides of SYSTEM templates only. A child tenant cannot see the parent's custom template, so custom-template slides are left out of a location copy.

## Limitations (known, deliberate)

- USB export skips template slides. It only exports files.
- A slide shows only its start page.
- Old cached web bundles skip slides until they update.
- Analytics and screen-size publication ignore slides. A slide has no file to measure or prepare.

## Validation (what was run)

- API `tsc -p tsconfig.build.json`: PASS. Web `tsc --noEmit`: PASS. Both ran with 4096 MB after building api-types, scoreboard-cts and signage-design.
- New tests, all PASS:
  - API: `screens.template-items-manifest.spec.ts` (6), covering query shape, image → template → video payload, unchanged template-playlist key order, deterministic ETag, cache bust on template edit, and sync determinism.
  - API: `playlist-template-items.spec.ts` (7), covering mixed write, system preset, reorder, audit, other tenant 404 with no writes, protected refused, and the schema refusing both or neither.
  - Player: `templateSlideRules.test.ts` (15), covering the hold rule, the start page, `contentSig`, readiness, free-run image → template → video advance, the sync slot equal to the duration, and determinism.
  - UI: `PlaylistCreateWizard.template-slides.test.tsx` (5), covering add, reorder plus duration, delete, and `playlistItemPayload`.
- Existing suites, all PASS:
  - API: `src/emergency`, `src/screens`, `src/playlists`, emergency-defaults, media-publication, analytics: 152 suites, 2623 tests.
  - API: manifest-hot-cache, tenant-isolation, audit-immutability: 11 suites.
  - Web: player emergency*, contentSig, mediaReadiness, `sync/`, `components/playlists`: 36 suites, 501 tests.
  - Web: `app/[schoolId]/playlists`: 17 suites, 135 tests.
- Gates, all PASS or OK: i18n parity (8709 keys), inset serialization (0 landmines), inset and flex-gap grep on the new player files (no hits), tenant isolation (0 unscoped), request budget (timers unchanged at 44 and 8), rulebook, env-declared, mobile-perf.
  - Lint: no new jsx-a11y or rules-of-hooks errors. The hits in touched files are on pre-existing lines, confirmed by git blame.
  - schema-has-migration: OK after the commit (DDL changed and the migration ships with it).
- The migration was proven on a throwaway local Postgres 16 (port 55432, deleted afterwards):
  - `prisma migrate deploy` applied the full chain.
  - A second `psql -f` of the new migration succeeded (idempotent).
  - The CHECK refuses a row with neither column.
  - `prisma migrate diff` shows no drift on `playlist_items`.
- UI reachability, checked by walking the module graph from all 142 Next route entries through `@/` and relative imports:
  - Reachable: `TemplateSlideParts`, `PlaylistCreateWizard`, `ClassicPlaylistsPage`, `TemplateSlide`, `TemplateScaler`, `templateSlideRules`.
  - Controls: `VariantPicker` and `BuilderShell` came back reachable, and the walk still reports 8 non-test modules unreachable, so it is not answering "reachable" for everything.

## Unverified

- On-glass playback on a real screen: transitions, a touch slide, sync across two screens.
- WebKit.
- Chromium 83 / Taurus rendering of the slide.
- The APK's handling of a slide on hardware. Today this is reasoned from `ContentItem.of`, not run.
- The Playwright e2e suites were not run.

## Risk

- `assetId` is now nullable, so any server code that assumes `item.asset` could meet a null.
  - All API type errors were fixed: analytics, media-publication, emergency-defaults, screens.
  - Raw SQL or JSON consumers outside TypeScript were not audited.

## Rollback

Revert the PR. **Before redeploying the previous build**, run:

```sql
DELETE FROM "playlist_items" WHERE "asset_id" IS NULL;
```

The previous build includes `asset` as a required relation and throws on those rows. The column, index, FK and CHECK can stay, because they are additive.

## Decision

Review this with a different vendor: it touches the schema and the manifest. Then merge, and check one mixed playlist on a bench screen before telling the owner it is live.
