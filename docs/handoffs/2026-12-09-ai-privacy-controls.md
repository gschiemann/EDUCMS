# AI privacy controls — handoff (2026-12-09)

Branch `claude/ai-privacy-controls`, cut from `origin/master` 2438949ec. Local commits only; not pushed.
Model: Claude Opus 5.5 (claude-opus-5-5), Claude Code agent in an isolated worktree.

## 1. Automatic image descriptions on upload: kill switch (done); per-organization toggle (not done, needs a migration)

- New env var `AI_AUTO_ALT_TEXT_DISABLED` (`1 | true | yes`), declared in `apps/api/src/config/env-schema.ts`,
  rendered into `docs/ENVIRONMENT.md` and `.env.example`. Unset = today's behaviour: automatic descriptions stay ON.
  Set = `kickOffAltTextGeneration` in `apps/api/src/assets/assets.controller.ts` returns before any vendor call.
  The operator's own "Generate alt text" button (`POST /assets/:id/generate-alt-text`) is unaffected.
- Reader: `isAutoAltTextDisabled` in `apps/api/src/ai/ai-alt-text.service.ts`.
- Test: `apps/api/src/assets/assets-auto-alt-text-kill-switch.spec.ts` (red with the check commented out: 4 failed; green after).
- **Per-organization "Describe uploaded images automatically" toggle: NOT built.** The `Tenant` model has no JSON
  settings column (checked every field of `model Tenant` in `packages/database/prisma/schema.prisma`; the only `Json`
  fields on tenant-related models are branding data on `TenantBranding` and per-screen `DesiredDeviceSettings.settings`,
  neither of which is an organization setting). Storing it needs an additive column such as
  `tenants.auto_alt_text_enabled BOOLEAN NOT NULL DEFAULT true` plus a migration — a schema change, so it needs the
  owner's go. Once it exists: read it in `kickOffAltTextGeneration` beside the env check, add the switch to
  Settings > AI with en/es/zh strings.

## 2. Problem-report analyzer no longer sends the reporter's email or user id (done)

- `apps/api/src/bugs/bug-analyzer.service.ts` `buildUserPrompt`: the Reporter section now carries role, organisation id,
  slug and vertical only. The email and user id stay on our own `Bug` row (`userId`, `capturedContext.reporter`).
- Test: `apps/api/src/bugs/bug-analyzer.service.spec.ts` "what the AI vendor is sent about the reporter" (red first, then green).
- Not changed: the server-enrichment audit-log lines (`reporterAuditLog`, `tenantAuditLog`) send each row's
  `details` text; whether any row's details contain an email address was not checked. The operator's own typed
  description is sent as written.

## 3. Translate board to Arabic now lays out right to left (done)

- `apps/web/src/lib/board-text-direction.ts`: `translationDirectionPatch(code)` → `{ textLang, textDir }`
  (`rtl` for ar / he / fa / ur, `ltr` otherwise); `readTextDirection(cfg)` validates both before use.
- `TranslateBoardButton.tsx` stamps every translated element; translating back to English stamps `ltr` / `en`.
- `WidgetPreview` (`WidgetRenderer.tsx`) wraps a stamped element in `<div dir lang style="display: contents">`.
  No box is added, so layout is unchanged; an unstamped element renders exactly as before.
- Reachability: route `app/[schoolId]/templates/builder/[id]/page.tsx` → `BuilderShell` → `BuilderToolbar` →
  `TranslateBoardButton`; `WidgetPreview` is rendered by the player page.
- Tests: `components/widgets/__tests__/translated-text-direction.test.tsx`, two new cases in
  `components/ai/__tests__/TranslateBoardButton.test.tsx`.
- **Unverified:** not looked at on glass or in WebKit. `display: contents` is supported from Chromium 65, so the
  Chromium 83 floor is covered in principle, but no Taurus run. Some themed announcement layouts may mirror
  (icon and accent bar move to the right), which is the expected RTL layout but has not been reviewed visually.
  The translate menu's labels are still English only (separate open item).

## Gates run

API `tsc -p tsconfig.build.json` 0 errors (after building api-types, scoreboard-cts, signage-design);
`generate-env-docs.cjs --check` ok; `check-env-declared.cjs` 0 errors; `check-tenant-isolation.cjs` OK;
web `tsc --noEmit` 0 errors; jest: API alt-text/assets/bugs suites green, web `components/widgets` + `components/ai`
78 suites / 1631 tests green; `check-i18n-parity.cjs` OK (no new strings); `check-inset-serialization.cjs` OK;
`check-taurus-safety.cjs` within baseline; `mobile-perf-guard` OK; `check-rulebook.cjs` PASS.

## Owner decisions left

- Whether to add the per-organization toggle column (item 1), and the privacy / DPA "when" wording.
