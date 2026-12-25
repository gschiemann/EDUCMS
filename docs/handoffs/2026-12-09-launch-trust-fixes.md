# 2026-12-09 — trust fixes: status page, Live video strings, support page, webhook events

Branch `claude/launch-trust-fixes`, cut from `origin/master` d87dbd91f. Local commits only (not pushed).
Model: Claude Opus 5.5, Claude Code (workflow subagent).

## What changed

1. **Status page, Emergency alert path row** (`apps/web/src/app/status/StatusBoard.tsx`).
   `/api/v1/health/emergency-path` answers 200 when the instant push channel is lost and reports it in the
   body (`status: 'degraded'`, `checks.push: 'degraded'`); 503 only for a database or signer failure. The
   board read only the HTTP status, so that state showed green. It now shows amber with the new key
   `publicSite.status.emergencyDegraded` (en, es, zh). The API endpoint and its status codes are unchanged.
   Test: `apps/web/src/app/status/__tests__/StatusBoard.emergency.test.tsx` (red before the fix, 3 cases).

2. **Settings > Live video strings** (`apps/web/src/app/[schoolId]/settings/streaming/page.tsx`, a route).
   Five keys the page calls were missing from all three catalogs, so raw key names showed:
   `streamingSso.licensedHlsHelp`, `licensedHlsRequired`, `consumerUrlBlocked`, `blockedLegacyConnection`,
   `channelTitlePlaceholder`. Added in en, es, zh. Test
   `apps/web/src/app/[schoolId]/settings/streaming/__tests__/streaming-i18n-keys.test.ts` scans every
   `t('...')` literal in the page and checks each exists as a non-empty string in each catalog (with a
   negative control that the scan finds the keys).

3. **Getting Started guide, Support page** (`apps/web/src/app/guide/getting-started/page.tsx`,
   `SupportPage`). Removed the phone line, reply-time targets, video walkthroughs, per-region status and the
   onboarding manager. It now lists: the in-dashboard Report a problem button (mounted in
   `apps/web/src/app/layout.tsx`), email support (support@venue-os.app), the help center
   (venue-os.app/help) and the public status page (venue-os.app/status). The guide is English page copy,
   not catalog-driven, so no es/zh change. Pinned in `__tests__/guide-facts.test.ts`.
   The email card no longer states a reply time; if the owner wants a stated response target, that is a
   service promise for the owner to set.

4. **Webhook event `emergency.cleared`** — nothing dispatches it.
   - API: `apps/api/src/webhooks/webhooks.service.ts` — `ALLOWED_EVENTS` is now `['emergency.triggered']`;
     `NOT_DELIVERED_EVENTS` holds `emergency.cleared`, and `create()` refuses it with
     "emergency.cleared is not delivered yet, so a webhook cannot subscribe to it." `list()` is unchanged,
     so webhooks saved with it still read back. Spec: `webhooks.service.events.spec.ts`.
   - Web: `apps/web/src/app/[schoolId]/settings/developer/page.tsx` no longer offers the checkbox; a saved
     webhook that lists it shows it struck through with `settings.cc.developer.eventNotDelivered`
     (en, es, zh). Test: `__tests__/webhook-events.test.ts`.
   - Help article `apps/web/src/content/help/api-and-webhooks.md` updated; the existing
     `help-content.test.ts` assertion still holds.
   - No emergency code touched (the stale comment in `emergency.controller.ts` that mentions
     emergency-cleared webhooks was left alone on purpose). The key `eventCleared` stays in the catalogs
     for when delivery is built.

## Gates run (in the worktree)

- web `tsc --noEmit`: clean (after building `@cms/api-types` and `@cms/scoreboard-cts`).
- API `tsc --noEmit -p tsconfig.build.json`: clean (after building `@cms/signage-design`).
- Targeted jest: web status, streaming, developer, guide, help content, i18n — 131 passed; API
  `src/webhooks/` — 53 passed.
- `check-i18n-parity.cjs` OK (8368 keys), `pnpm mobile-perf-guard` OK, `scripts/check-rulebook.cjs` PASS,
  `check-tenant-isolation.cjs` OK.

## Unverified

- Nothing was seen in a browser (no dev server or WebKit run). The status page amber state, the Live video
  copy and the Developer settings list were checked by tests only.
- No CI run; branch not pushed.
- The new strings in es and zh were written by the model, not reviewed by a native speaker.
