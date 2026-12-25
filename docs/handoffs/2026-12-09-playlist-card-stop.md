# 2026-12-09 — Stop a playlist on one screen from its Playlists card

Branch `claude/playlist-card-stop` (local commit, not pushed). Model: Claude Opus 5.5, Claude Code.

## What changed

- The Playlists card's "On <screen>" line already opened a panel listing where
  the playlist plays. Each **screen** row in that panel now has a stop button
  ("Stop playing on <screen>"). It runs the Screens tab's own action: the same
  confirmation copy (`playlistsPage.removeScreen*`) and the same request
  (`useRemovePlaylistScreen` → `DELETE /playlists/:id/screens/:screenId`).
- A **group** row gets a "Manage screens in <group>" button that opens the
  playlist's Screens tab, where members are stopped one at a time. The card does
  not stop a whole group in one press.
- Role gate: the stop is offered only to `SUPER_ADMIN`, `DISTRICT_ADMIN` and
  `SCHOOL_ADMIN`, the roles the API route's `@RequireRoles` accepts. A viewer
  never sees it.
- The confirmation keeps both of the Screens tab's caveats: a 1080p copy being
  prepared is cancelled too, and a group rule that is still preparing holds the
  screen (an alert, with no request sent).
- **Outranked:** when another playlist's schedule wins on that screen right now,
  the dialog says so. It names that playlist and says whether the winning
  schedule is a group schedule, and it offers "Open “<playlist>” schedule"
  (`appChoose` alternate → `/playlists/<id>?tab=schedule`). This is computed in
  the browser by `deriveExpectedContent` (screens/v3/screenOps.ts), the
  dashboard's existing mirror of the manifest order. No new request is made.

## Files

- `apps/web/src/components/playlists/v2/stopOnScreen.ts` (new): `planStopOnScreen`
- `apps/web/src/components/playlists/v2/PlaylistGalleryV2.tsx`: `onStopOnScreen` prop, panel buttons
- `apps/web/src/app/[schoolId]/playlists/page.tsx`: handler and role gate
- `apps/web/src/i18n/messages/{en,es,zh}.json`: 6 new keys
- `apps/web/src/components/playlists/v2/__tests__/PlaylistCardStop.test.tsx`: card and plan tests.
  The two card tests failed against the old gallery and pass now.

## Reachability

`/[schoolId]/playlists/page.tsx` (a route entry) imports and renders
`<PlaylistGalleryV2>`, and the gallery's `PlaylistCard` renders `WhereLine`, which renders `WherePanel`.

## Gates run

web `tsc --noEmit` clean · jest `src/components/playlists` 27 suites / 473 tests pass ·
`check-i18n-parity` OK · `mobile-perf-guard` OK · `check-rulebook` OK.

## Not verified

- No browser run (WebKit or otherwise). The panel button and the dialog have not been checked on the glass.
- The "outranked" check only sees the schedules this tenant's `GET /schedules` returns. A
  district-level rule from another location that the list does not include would go unnamed.
- A pushed live game takes over a screen, but it is not a schedule and is deliberately not reported as one.
