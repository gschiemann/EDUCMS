# 2026-12-09 — One name per thing in the customer dashboard

Branch `claude/one-name-per-thing`, cut from `origin/master` at `d87dbd91f`. Local commits only; not pushed.

## Rule applied

For each concept the customer sees under several names, the name used by the main navigation wins (sidebar `Sidebar.tsx`, phone tab bar `MobileTabBar.tsx` / `MobileNavV1.tsx`, Settings navigation `settings.shell.*`). Labels and copy only: no routes, API fields, catalog keys or test ids changed.

| Concept | Navigation name (en / es / zh) | Replaced |
|---|---|---|
| Uploaded files section | Assets / Medios / 素材 | "Media Library", "Library", "Media" (phone tab), "media library" in hints |
| Content review queue | Reviews / Revisiones / 审核 | "Pending Approvals", "Awaiting Approval" on the dashboard |
| Places screens are grouped under | Locations / Ubicaciones / 地点 | "Sites" on the dashboard tile and its list link; AI settings hint |
| Adding a person | Invite (People → "Invite user") | "Add user" submit, "Invite Teammate" dashboard shortcut |

The verb "approve" on review actions, and "media" as a generic noun (media player, media type, unused media, media playlist) are unchanged: they are not the name of a section.

## Commits

1. `web: call the files section "Assets" everywhere customers see it` — catalogs; `MobileNavV1` now reads `nav.assets`; the playlist editor's two hard-coded "Add Media" buttons now read `playlistsPage.addMedia`; hard-coded English in the builder (`PropertiesPanel`, `TouchPropertyEditor`, `constants.ts`), `AiImageGenerateButton`, `lib/asset-download.ts` and the getting-started guide. Jest and e2e assertions moved to the new text.
2. `web: call the content review queue "Reviews" on the dashboard`
3. `test: follow the dashboard's Assets tile label` — `local-dashboard-layout.spec.ts`, scoped to `#main-content` so it does not match the sidebar link.
4. `web: call screen groups on the dashboard "Locations"`
5. `web: one verb for adding a person: "Invite"`

## Reachability

`[schoolId]/layout.tsx` → `DashboardLayout` → `MobileTabBar` → `MobileNavV1`; `[schoolId]/templates/builder/[id]/page.tsx` → `BuilderShell` → `PropertiesPanel` → `TouchPropertyEditor`; `[schoolId]/assets/page.tsx` → `AiImageGenerateButton`; `[schoolId]/playlists/[playlistId]/page.tsx` → `ClassicPlaylistsPage` (dynamic import); `[schoolId]/settings/people/page.tsx` → `PeopleAccessEditor`. The dashboard, assets and guide files are routes themselves.

## Left alone

- Alert-media upload copy (`uploadFormats.convertInLibrary`, `uploadFormats.notAlertMedia`) still says "Media Library" — emergency copy, out of scope.
- `dashboard.assetsInLibrary` ("Assets in library") is used only by `components/dashboard/MobileDashboard.tsx`, which no route imports.
- `settings.shell.sections.locations.description` ("The schools, stores or sites in your organization") defines a location; kept.
- `tests/e2e/launch-qa-decisions.local-stack.spec.ts` clicks a "Create user" button in the password mode of the People form; the form's submit was already "Add user" on master, so that local-stack spec looked stale before this change. Not touched.
- Settings shell keyword lists (search synonyms like "add user", "teammate") are kept on purpose so old words still find the page.

## Gates (run locally)

Web `tsc --noEmit`: 0 errors (after building `@cms/api-types` and `@cms/scoreboard-cts` in the worktree). Jest: assets, playlists editor, screen drawer, layout, template-builder, assets components, upload-accept, settings/people suites — all pass. `check-i18n-parity`: OK. `check-rulebook`: PASS. `mobile-perf-guard`: OK. Playwright specs edited but not run (unverified).
