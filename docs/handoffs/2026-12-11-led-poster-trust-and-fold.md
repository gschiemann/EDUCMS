# 2026-12-11 — LED poster: restore-code chip on the glass + ack, and "Folded — two faces"

Branch `claude/led-poster-trust-and-fold` (Claude Opus 5.5, Claude Code). Owner's go: "just keep going... do it" (2026-12-11).

## Item 1 — the restore-code chip on the lit strip, acknowledged by value

- **Anchoring.** `apps/web/src/app/player/ledCornerChip.ts` (pure): the repair chip and the unsigned-WS banner are LEFT-anchored from `var(--led-w)` (width = min(design, lit width − 2 gutters)); the bottom banner hangs from `var(--led-h)` with `translateY(-100%)` instead of `bottom:` of the window. At most one vertical side + left + width (never `inset`). On a 1920 LCD the chip lands exactly where it did.
- **Ack field: `restoreCodeShownAck`.** The player, after the commit that should paint the code, checks the code element is laid out inside the lit area (`restoreCodeAck.ts`, `elementOnLitGlass`), never while an alert is up, then carries the `restoreCodeShownAt` VALUE on its next `POST /screens/register` as `restoreCodeShownAck` and asks for that register now via the existing single-flight `attemptCredentialRecovery` (one retry after its 60 s cooldown). No new endpoint: register is the route the repair-required credential already reaches; the SEC-001 inventory (no `allowUnproven` anywhere) is unchanged.
- **Server guard** (`decideRestoreCodeAck`, `packages/api-types/src/restore-code-ack.ts`): writes ONE column `Screen.trustRestoreCodeShownAck` only when the value equals the row's live `trustRestoreCodeShownAt`, the caller presented a device JWT signed by us for THIS screen (`priorClaimsIgnoringExpiry`) that carries a restore code (`rc`), not on a proven renewal, and not twice. A token for another screen is the existing 401 `SCREEN_TOKEN_MISMATCH`. Audit row `SCREEN_RESTORE_CODE_ON_GLASS` in the same transaction. Cleared with the request on renewal and pair. Column is in `SCREEN_TELEMETRY_ONLY_FIELDS`.
- **Fleet row** (`GET /screens`): `restoreCodeShownAt` (ms), `restoreCodeShownAck` (ms), `restoreCodeOnGlass` (boolean — true only while ack == live request → "Showing on the screen"). Dashboard drawer UI NOT changed (another agent owns `ScreenDetailDrawer.tsx`).
- Residual: the ack's trust is "holds a temporary credential of this screen carrying a code" — the same grade register already trusts for telemetry. It can only claim the code reached the glass, never grant anything.

## Item 2 — "Folded — two faces" (mirrored-first)

- **Setting:** `Screen.canvasFold` (`NULL` flat | `'MIRRORED'`), `PUT /screens/:id/canvas` accepts `canvasFold` (absent = unchanged, null = flat, other = 400), audited in `SCREEN_CANVAS_CHANGED`. Manifest carries `canvasFold: 'MIRRORED'` only when set (flat screens' manifests/ETags unchanged), spread into all four canvas-carrying branches including the emergency one. Dashboard: "Fold: Flat / Folded — two faces" row in the LED canvas section (`ScreenSettingsMenu.tsx`), en + es + zh.
- **Player:** the canvas becomes ONE face (`ledFold.ts`): pin script (`layout.tsx`) and the manifest canvas block halve the pinned height/`--led-h` and set `data-led-fold`; physical size stays in `edu_canvasW/H` (+ `edu_canvasFold`); the storage readers that size alerts (`EmergencyOverlay` `useLedCanvas`, crash board, `ScaledWebFrame`) use `foldedCanvasHeight`. So content, templates and the emergency takeover all draw into the top 320×540 face through the same canvas — emergency code paths, ordering, interlock and signatures untouched. A fold change is a canvas change (reload under cover on the APK shell, as for any canvas change).
- **Bottom face** (`foldMirror.ts`): one element of its own on `<body>`, fixed under the top face, `rotate(180deg)`, a DOM MORPH of the body kept in step by a MutationObserver (≤ 10 Hz, rAF-coalesced). `<video>`/`<canvas>` become canvases drawn every frame from the top face's own element (one decode — the faces cannot drift). `id`/`data-*`/`aria-*`/`role` are not copied, so the emergency paint proof and video counters still see only the real surface. No network, no timer.
- **Not mirrored (say so on the bench):** inside an `<iframe>` (boards) the bottom face runs its own copy of the document — not frame-locked, network reads twice, data posted into the frame after load reaches the top face only; a NATIVE video surface shows black on the bottom face; scroll offsets.

## Migration
`packages/database/prisma/migrations/20261211120000_screen_restore_ack_canvas_fold` — two nullable columns, `IF NOT EXISTS`, `lock_timeout 5s`. Not yet applied twice to a scratch Postgres (no Postgres on this box) — owed.

## Gates run here
API `tsc -p tsconfig.build.json` clean; web `tsc` clean; jest: api-types new spec, API `screens.restore-code-ack`, `screens.canvas-fold`, restore-trust, device-route-inventory, register/credential/manifest/screen-groups/device-identity suites; web `src/app/player` (147 suites) + EmergencyOverlay/ScreenSettingsMenu/components-player suites — all pass. i18n parity, inset serialization, taurus safety, request budget, tenant isolation, rulebook — pass. Schema-has-migration re-run after commit.

## Bench checks owed (unverified until done)
1. On a bench NovaStar poster in repair-required state: dashboard "Show code on screen" → the code appears on the lit 320 px strip; `GET /screens` row shows `restoreCodeOnGlass: true` within ~1 min.
2. Folded canvas on a bench poster: both faces upright; a video plays on both faces in step; a board template on both faces (note any iframe drift).
3. A DRILL on the folded bench poster: the takeover / staged board fills the top face and appears rotated on the bottom face; paint proof still reports `PLAYER_EMERGENCY_PAINTED`.
4. Confirm on Chromium 83 that the fixed mirror at y = faceH is painted (the viewport meta keeps the physical size).
5. Migration applied twice on a scratch Postgres.
