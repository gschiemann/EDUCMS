# 2026-12-11 — Web-URL refresh interval

Branch `claude/url-refresh-interval` (from `origin/master` c6a33078b, then master merged in). Author: Claude Opus 5.5 (Claude Code, agent session). Built on the owner's go, relayed by the Lead. Not merged, and no PR is open.

## What it does

An operator can set **Refresh: Never / Every 30 minutes / Every 2 hours / Every 24 hours** on a web-URL asset. The choice appears in the library's "Add URL" form and in the asset detail panel (only for `text/html` assets). It is the default everywhere that asset is used. A screen reloads the page on that interval while the page stays on the glass. That includes a playlist whose only item is the URL, which before this change never reloaded.

## Where

| Layer | Change |
|---|---|
| Schema | `Asset.webRefreshMinutes Int?` (`web_refresh_minutes`). NULL = never. |
| Migration | `packages/database/prisma/migrations/20261211120000_asset_web_refresh_minutes/migration.sql`. Additive and idempotent (`ADD COLUMN IF NOT EXISTS`), with `lock_timeout 5s`. SQL generated with `prisma migrate diff`. |
| API validation | `apps/api/src/assets/web-refresh.ts`: `parseWebRefreshMinutes` accepts only null/0/''/'never' or 30/120/1440, and returns 400 `ASSET_WEB_REFRESH_INVALID` for anything else. |
| API routes | `POST /assets/url` takes an optional `webRefreshMinutes`. New `PUT /assets/:id/web-refresh` is tenant-scoped (`findFirst {id, tenantId}`, `update where {id, tenantId}`), accepts text/html assets only, writes audit row `ASSET_WEB_REFRESH_EDITED` and goes through `prisma.client`, so the manifest hot cache invalidates. |
| Manifest | `screens.controller.ts` normal branch: `...manifestWebRefresh(pi.asset)` adds `web_refresh_minutes` **only** to text/html items with a value. Every other manifest serialises byte-identically, so no ETag or contentRev moves on deploy. The emergency branch (`emergency-boards.ts`) is untouched and never carries the field. |
| Player | `apps/web/src/app/player/webRefresh.ts`: the floor is 30 min (`WEB_REFRESH_FLOOR_MS`). The `useWebRefreshEpoch` one-shot timer is armed while the web slide on glass has an interval. Its epoch is folded into that slide's React key, so the ScaledWebFrame iframe remounts. The timer is paused when the phase is not `playing`, on stop, on soft blank, under `activeEmergency`, `nativeFirstHoldRaised`, a pushed emergency message, or an emergency playlist. An error never shortens the interval: the timer runs from mount and only re-arms after it fires. |
| Native overlay | No APK change. The APK ignores a repeat `showUrlOverlay` of the visible URL, so when the epoch moves for the same item the page fires `hideUrlOverlay` and then `showUrlOverlay` (the existing bridge methods). This gives a brief blank while the page reloads. |
| Apply signature | `contentSig.ts` appends `\|r<minutes>` only when an interval is set, so an interval edit re-applies. Items without an interval keep their exact old signature. |
| Cost | `apps/web/tools/request-budget.json` has a new row "web page refresh" (`GET /api/v1/proxy/web`, floor 1 800 000 ms, mode both). Both ceilings rose by 48 (20448 / 53568). |
| Dashboard | `apps/web/src/app/[schoolId]/assets/page.tsx` (select in the URL form, plus a section in the detail panel) and `useUpdateWebRefresh` in `hooks/use-api.ts`. Strings are in en + es + zh under `assetsLib.webRefresh*`. |

## Emergency

During a takeover the web slide is not mounted: `page.tsx` returns the takeover surface early (`emergencySurface === 'takeover' || holdOnly) && !playlist?.isEmergency`). In addition, the timer pauses under any alert state, and an alert playlist never carries the field.

## Tests

- `apps/api/src/assets/web-refresh.spec.ts` covers validation: only the allowed values pass, everything else is a 400. It also covers the `manifestWebRefresh` shape.
- `apps/api/src/screens/screens.pdf-pages-manifest.spec.ts` has a new block that runs the real manifest handler. A web item carries the field; a NULL value adds no key; an emergency manifest never carries it.
- `apps/api/src/tenant-isolation/two-tenant-role-matrix.spec.ts` has a new row for `updateWebRefresh` against another tenant's asset.
- `apps/web/src/app/player/__tests__/webRefresh.test.ts` uses fake timers. A solo item refreshes at 30 min and 2 h, giving 48 reloads a day from one timer. "Never" never refreshes. Pause and resume never fires early. A value under the floor is held at 30. A new slide restarts the interval.
- `apps/web/src/app/player/__tests__/contentSig.test.ts`: the signature is unchanged without an interval and changes with one.
- The asset-library test mocks gained `useUpdateWebRefresh`.

## Not covered / unverified

- **No per-playlist-item override.** The asset setting applies everywhere the asset is used. An item override would need a `PlaylistItem` column and changes to the editor, and the editor (`ClassicPlaylistsPage.tsx`) is being changed on `claude/playlist-create-polish`.
- Nothing has been seen on glass. The native-overlay hide-then-show has not run on an APK; it is expected to show a short blank while the page reloads.
- Sync: in a sync-on playlist, each screen keeps its own refresh timer. The remount does not change which slide is shown, but the timers are not aligned to `syncedNow`.
- Cost: one reload is one proxied HTML request, plus the page's subresources, which the proxy also relays. The budget row counts only the HTML request.
- The migration has not been applied to a scratch Postgres; there was none on the box.
- The dashboard UI was checked by tsc and the existing library tests only. It was not rendered in a browser or in WebKit.
