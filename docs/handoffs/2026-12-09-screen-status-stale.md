# 2026-12-09 — screen status derived from the last ping on every route

Branch `claude/screen-status-stale`. Model: Claude Opus 5.5 (Claude Code).

## Situation

`Screen.status` is written when a screen registers, pairs or pings; nothing
writes it back to OFFLINE when a player goes quiet. `GET /screens`, `/screens/fleet`,
floor plans, readiness and playlists already derive the shown status from
`lastPingAt` with the shared grace (`apps/api/src/telemetry/online-grace.ts`,
100 s). Four routes did not:

| Route | Before | After |
|---|---|---|
| `GET /screen-groups` (grouped list) | own 35 s window — shorter than the 60 s telemetry cadence, so healthy screens flickered OFFLINE | `liveScreenStatus` (shared 100 s rule) |
| `GET /api/v1/stats/overview` (public API) | counted the stored `ONLINE` column — a dead screen counted online forever | counts `lastPingAt > cutoff`, not revoked, tenant-scoped |
| `GET /sports/games/:id/screens` (game screen picker, health pills) | raw stored status | `liveScreenStatus` |
| scoreboard console setup view | `status === 'ONLINE'` | `isScreenOnline` |

## What was added

- `liveScreenStatus(screen, nowMs)` in `online-grace.ts`: REVOKED stays, fresh ping
  → ONLINE, stale and paired (or stored ONLINE) → OFFLINE, unpaired PENDING keeps its value.
  Same rule as the inline one in `screens.controller.ts` `list()`.
- `onlineScreensWhere(tenantId, nowMs)` in `stats.controller.ts`.
- `live-screen-status.spec.ts`; `online-rule.spec.ts` now also scans `screen-groups.controller.ts`
  for a private window.

No schema change, no new job, no new polling, no Screen writes.

## Already in place (not changed)

- The "online but nothing painted" state: `screenOps.ts` `deriveScreenStatus` →
  `not-painting` ("No picture confirmed" + age of the last proof), fed by the server's
  `renderHealth` on `GET /screens`. The Screens page shows it.
- The web counts online with `lib/screen-online.ts` from the server-stamped status;
  it does not re-derive with its own window (client clock skew), so no web change.

## Not covered

- The grouped list and the sports routes use the screen's own `lastPingAt`; the
  `GET /screens` list also treats a back face as alive while its unit is
  (`unitAliveByFace`). A double-sided back face may read OFFLINE on those two routes.
- Not verified on a live deployment.
