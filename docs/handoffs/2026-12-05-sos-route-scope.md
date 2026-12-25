# POST /emergency/sos refuses every caller

Date: 2026-12-05 · Branch: `claude/sos-route-scope` · Model: Claude Opus 5.5 (Claude Code) · Class: life safety, CHANGE (≤ L1, different-vendor review, the owner's merge, an on-glass drill)

## Situation

`POST /api/v1/emergency/sos` put a full-screen CRITICAL "SOS from <sender's email> — <free text>" message on every screen of the caller's organisation for 30 minutes. Its role list included `CONTRIBUTOR`, it did not require `canTriggerPanic`, and it had no route-level throttle. Nothing in the product calls it.

## Search: nothing calls the route

Run from the repository root on `origin/master` `bad67762a`:

```
grep -rnE "emergency/sos|/sos[\"'\`?]|triggerSos" \
  --include=*.ts --include=*.tsx --include=*.kt --include=*.kts --include=*.java \
  --include=*.js --include=*.cjs --include=*.mjs --include=*.md --include=*.sh \
  --include=*.json --include=*.yml --include=*.yaml --include=*.html --include=*.py \
  apps packages scripts docs .github *.md
```

Hits, all of them: the controller itself; its specs (`emergency.controller.spec.ts`, `emergency.success-path.spec.ts`); guard specs and a guard comment that name the path as one a guard must refuse (`jwt-auth.guard.ts`, `jwt-auth.guard.api-key.spec.ts`, `jwt-auth.guard.setup-gate.spec.ts`); `panic-device.scope.spec.ts`, which lists `triggerSos` as a handler panic phones must never reach; two archived beta-testing notes under `docs/archive/`. No web page or component, no player code, no APK (Kotlin/Java under `apps/player`), no renderer or edge code, no script and no workflow sends it. A second search for the word `sos` in `apps/player`, `apps/edge` and `apps/renderer` sources finds only a Kotlin test comment. The help article already said there was no button to send one, and `help-content.test.ts` walks `apps/web/src` for a caller.

## What changed

- `apps/api/src/emergency/emergency.controller.ts`: the handler throws `GoneException` (410, `code: 'SOS_DISABLED'`) before reading the body. It writes no `EmergencyMessage`, signs nothing, publishes nothing and bumps nothing. The decorators are unchanged (`@Post('sos')`, the same `@RequireRoles`, no `@AllowPanicBypass`), so an unauthenticated caller still gets 401 and a role outside the list 403. The now-unused `SosInputSchema` / `SosInput` imports are gone from the controller; the types stay in `@cms/api-types`.
- 410 rather than removing the route: the URL answers with a definite, documented refusal, the guard specs that name the path keep testing a live route, and bringing a staff SOS back later is an edit to one handler.
- Kept, so emergency rendering does not regress: the `SOS` message type, `GET /emergency/messages` and `GET /emergency/status` serving an SOS row, the player's SOS handling (push gate, pushed-message state, overlay label "Staff SOS", paint proof), and `POST messages/:messageId/all-clear` ending one. An SOS already on a screen when this deploys ends at its own expiry or by that all-clear.
- No other emergency route changed.
- Help (`emergency-broadcast` in en, es, zh): sending an SOS is turned off; screens still show one sent before; `SOS_TRIGGER` audit entries are from before. `help-content.test.ts` pins the wording and the 410.
- `apps/api/src/emergency/CLAUDE.md` lists the route and its rule.

## Authorization: nothing widened

The route now admits fewer outcomes, not more: every caller that passes the unchanged guards is refused. No other route, guard, decorator, role list or environment variable changed. Audit: the route writes nothing because nothing happens; the old `SOS_TRIGGER` rows stay in the immutable log. Every other trigger and all-clear writes its row exactly as before.

## Evidence

- `emergency.controller.spec.ts`: a contributor, a school admin, a super admin, a user with `canTriggerPanic` and a user with no tenant each get `GoneException` (410, `SOS_DISABLED`), and no transaction, message, audit row, signature or publish happens. A second test pins the route's role metadata and the absence of the panic bypass.
- `emergency.success-path.spec.ts`: the route throws and stores nothing; a stored SOS row (the shape the old route wrote) still reaches both the user-session `/status` and the device `/messages` poll and is cleared by its all-clear.
- `device-messages-rev.writers.spec.ts`: the pinned count of `EmergencyMessage` writers in the controller goes from 5 to 4.
- Red/green: with the controller restored from `origin/master`, the new SOS tests fail (6 failed; the metadata test passes, as it pins what did not change). With this branch, they pass.
- `jest src/emergency src/auth`: 1,769 passed, 3 failed in two MFA suites under a parallel run; those two suites pass when run alone (61 passed) and this branch does not touch them. API `tsc --noEmit` clean; `check-tenant-isolation`, `check-env-declared`, `check-rulebook`, `check-i18n-parity` clean; web help tests 29 passed.

## Risk

A deployment that relied on calling this route directly (outside this repository) gets 410. The search above found none, and the help article has said there was no way to send one.

## Validation (drill steps; a test tenant, bench screens, never a live alert)

1. On a test tenant, with a CONTRIBUTOR account's token, `POST /api/v1/emergency/sos` with `{"location":"bench test"}`: expect 410 `SOS_DISABLED`. The bench screen shows nothing new; Activity shows no new entry.
2. The same with a SCHOOL_ADMIN token: 410. Without a token: 401.
3. Send a WARN text broadcast to the bench screen from the Broadcast page, then end it: banner up, then gone, with `BROADCAST_TEXT` and `CLEAR_EMERGENCY_MESSAGE` in Activity (the shared message path is untouched).
4. Start and end a drill from `/panic` on the bench screen: the drill board, then the content, with `TRIGGER_EMERGENCY_DRILL` and `CLEAR_EMERGENCY_DRILL` in Activity.

## Rollback

Revert the pull request. No schema, data or configuration depends on it.

## Decision

The owner merges after a different vendor's review and the drill above. Bringing a staff SOS back is a separate decision: the same authority as `/trigger` (admin roles or `canTriggerPanic` through `@AllowPanicBypass`), the same audit row, a per-user throttle, and a surface that calls it.
